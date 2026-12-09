from __future__ import annotations

import json
import logging
import re
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Sequence

import httpx
import numpy as np

from app.config import settings

logger = logging.getLogger("vfinal.rag")


@dataclass
class Chunk:
    id: str
    source: str
    chunk_index: int
    text: str


@dataclass
class SearchResult:
    chunk: Chunk
    score: float
    dense_score: float
    lexical_score: float


def _tokenize_for_lexical(text: str) -> set[str]:
    """Mixed Chinese character bigram + English/number word tokenizer for lexical boost."""
    lowered = text.lower()
    words = set(re.findall(r"[a-z0-9_]+", lowered))
    cjk_chars = re.findall(r"[\u4e00-\u9fff]", lowered)
    bigrams = {cjk_chars[i] + cjk_chars[i + 1] for i in range(len(cjk_chars) - 1)}
    return words | bigrams | set(cjk_chars)


def split_text(text: str, chunk_size: int = 450, overlap: int = 80) -> list[str]:
    """Paragraph-aware text splitter with overlap."""
    normalized = text.replace("\r\n", "\n").strip()
    if not normalized:
        return []

    paragraphs = [p.strip() for p in re.split(r"\n{2,}", normalized) if p.strip()]
    chunks: list[str] = []
    current = ""

    for para in paragraphs:
        if len(para) > chunk_size:
            if current:
                chunks.append(current)
                current = ""
            # Split long paragraph by sentences or hard slice
            sentences = re.split(r"(?<=[。！？.!?\n])", para)
            buf = ""
            for sent in sentences:
                if not sent:
                    continue
                if len(buf) + len(sent) <= chunk_size:
                    buf += sent
                else:
                    if buf:
                        chunks.append(buf.strip())
                    if len(sent) > chunk_size:
                        step = max(1, chunk_size - overlap)
                        for i in range(0, len(sent), step):
                            part = sent[i : i + chunk_size].strip()
                            if part:
                                chunks.append(part)
                        buf = ""
                    else:
                        tail = buf[-overlap:] if overlap > 0 and buf else ""
                        buf = (tail + sent).strip()
            if buf:
                chunks.append(buf.strip())
            continue

        if not current:
            current = para
        elif len(current) + 2 + len(para) <= chunk_size:
            current = f"{current}\n\n{para}"
        else:
            chunks.append(current)
            tail = current[-overlap:] if overlap > 0 else ""
            current = f"{tail}\n{para}".strip() if tail else para

    if current:
        chunks.append(current)

    return chunks


class LocalRAGStore:
    def __init__(
        self,
        index_dir: Path | None = None,
        ollama_base_url: str | None = None,
        embed_model: str | None = None,
    ) -> None:
        self.index_dir = index_dir or settings.rag_index_dir
        self.ollama_base_url = (ollama_base_url or settings.ollama_base_url).rstrip("/")
        self.embed_model = embed_model or settings.embed_model

        self.chunks_path = self.index_dir / "rag_chunks.json"
        self.vectors_path = self.index_dir / "rag_embeddings.npz"

        self.chunks: list[Chunk] = []
        self.embeddings: np.ndarray | None = None  # shape: (N, D), L2-normalized
        self.load()

    def load(self) -> None:
        if not self.chunks_path.exists() or not self.vectors_path.exists():
            self.chunks = []
            self.embeddings = None
            return

        raw = json.loads(self.chunks_path.read_text(encoding="utf-8"))
        self.chunks = [Chunk(**item) for item in raw]
        data = np.load(self.vectors_path)
        self.embeddings = data["embeddings"].astype(np.float32)
        if len(self.chunks) != self.embeddings.shape[0]:
            logger.warning("RAG index mismatch; clearing in-memory state.")
            self.chunks = []
            self.embeddings = None

    def save(self) -> None:
        self.index_dir.mkdir(parents=True, exist_ok=True)
        self.chunks_path.write_text(
            json.dumps([asdict(c) for c in self.chunks], ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        if self.embeddings is not None and len(self.chunks) > 0:
            np.savez_compressed(self.vectors_path, embeddings=self.embeddings)
        elif self.vectors_path.exists():
            self.vectors_path.unlink()

    async def embed_texts(self, texts: Sequence[str]) -> np.ndarray:
        if not texts:
            return np.zeros((0, 0), dtype=np.float32)

        async with httpx.AsyncClient(timeout=120.0) as client:
            # Batch in groups of 16 to avoid memory spikes
            all_vecs: list[list[float]] = []
            batch_size = 16
            for start in range(0, len(texts), batch_size):
                batch = list(texts[start : start + batch_size])
                resp = await client.post(
                    f"{self.ollama_base_url}/api/embed",
                    json={"model": self.embed_model, "input": batch},
                )
                if resp.status_code == 404:
                    # Fallback for older Ollama versions
                    for item in batch:
                        r2 = await client.post(
                            f"{self.ollama_base_url}/api/embeddings",
                            json={"model": self.embed_model, "prompt": item},
                        )
                        r2.raise_for_status()
                        all_vecs.append(r2.json()["embedding"])
                else:
                    resp.raise_for_status()
                    payload = resp.json()
                    all_vecs.extend(payload["embeddings"])

        matrix = np.asarray(all_vecs, dtype=np.float32)
        norms = np.linalg.norm(matrix, axis=1, keepdims=True)
        norms = np.where(norms == 0, 1.0, norms)
        return matrix / norms

    async def rebuild(self, chunks: list[Chunk]) -> int:
        if not chunks:
            self.chunks = []
            self.embeddings = None
            self.save()
            return 0

        vectors = await self.embed_texts([c.text for c in chunks])
        self.chunks = chunks
        self.embeddings = vectors
        self.save()
        return len(chunks)

    async def search(
        self,
        query: str,
        top_k: int | None = None,
        min_score: float | None = None,
    ) -> list[SearchResult]:
        if not query.strip() or not self.chunks or self.embeddings is None:
            return []

        top_k = top_k or settings.rag_top_k
        min_score = settings.rag_min_score if min_score is None else min_score

        try:
            q_vec = (await self.embed_texts([query]))[0]
        except Exception as exc:
            logger.warning("RAG embedding failed (%s); skipping retrieval.", exc)
            return []

        dense_scores = self.embeddings @ q_vec  # cosine similarity in [-1, 1]
        q_tokens = _tokenize_for_lexical(query)

        results: list[SearchResult] = []
        for idx, chunk in enumerate(self.chunks):
            dense = float(dense_scores[idx])
            if q_tokens:
                c_tokens = _tokenize_for_lexical(chunk.text)
                overlap = len(q_tokens & c_tokens) / max(1, len(q_tokens))
            else:
                overlap = 0.0
            combined = 0.85 * dense + 0.15 * overlap
            if combined >= min_score:
                results.append(
                    SearchResult(
                        chunk=chunk,
                        score=combined,
                        dense_score=dense,
                        lexical_score=overlap,
                    )
                )

        results.sort(key=lambda r: r.score, reverse=True)
        return results[:top_k]

    def stats(self) -> dict[str, object]:
        sources = sorted({c.source for c in self.chunks})
        return {
            "total_chunks": len(self.chunks),
            "total_sources": len(sources),
            "sources": sources,
            "embed_model": self.embed_model,
            "index_dir": str(self.index_dir),
        }
