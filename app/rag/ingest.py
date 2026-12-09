from __future__ import annotations

import argparse
import asyncio
import json
import logging
import re
from pathlib import Path

from pypdf import PdfReader

from app.config import settings
from app.rag.store import Chunk, LocalRAGStore, split_text

logger = logging.getLogger("vfinal.rag.ingest")

SUPPORTED_EXTENSIONS = {".md", ".txt", ".pdf", ".docx", ".json"}

_ANSWER_PREFIX = re.compile(r"^(?:答|A|Answer)\s*[：:]", re.IGNORECASE)
_QUESTION_HINT = re.compile(r"[？?]$|^(?:問|Q|Question)\s*[：:]", re.IGNORECASE)


def extract_paragraphs_from_file(path: Path) -> list[str]:
    ext = path.suffix.lower()
    if ext == ".docx":
        import docx

        doc = docx.Document(str(path))
        paras = [p.text.strip() for p in doc.paragraphs if p.text.strip()]
        for table in doc.tables:
            for row in table.rows:
                cells = [c.text.strip() for c in row.cells if c.text.strip()]
                if cells:
                    paras.append(" | ".join(cells))
        return paras

    text = extract_text_from_file(path)
    return [line.strip() for line in text.splitlines() if line.strip()]


def extract_text_from_file(path: Path) -> str:
    ext = path.suffix.lower()
    if ext in {".md", ".txt"}:
        return path.read_text(encoding="utf-8", errors="replace")
    if ext == ".json":
        raw = json.loads(path.read_text(encoding="utf-8", errors="replace"))
        return json.dumps(raw, ensure_ascii=False, indent=2)
    if ext == ".pdf":
        reader = PdfReader(str(path))
        pages = [page.extract_text() or "" for page in reader.pages]
        return "\n\n".join(p.strip() for p in pages if p.strip())
    if ext == ".docx":
        return "\n\n".join(extract_paragraphs_from_file(path))
    return ""


def _try_split_qa_pairs(paragraphs: list[str], doc_title: str = "") -> list[str] | None:
    """
    Detect FAQ-style documents (Section Header + Question + '答：...' lines)
    and keep every Question + Answer paired cleanly with its document and section title.
    """
    answer_count = sum(1 for p in paragraphs if _ANSWER_PREFIX.match(p))
    if answer_count < 3:
        return None

    chunks: list[str] = []
    section = ""
    i = 0
    n = len(paragraphs)

    def _make_header() -> str:
        parts = [p for p in (doc_title, section) if p]
        return f"【{' / '.join(parts)}】\n" if parts else ""

    while i < n:
        cur = paragraphs[i]
        nxt = paragraphs[i + 1] if i + 1 < n else ""

        # Case 1: Current is a question and next is its answer (either starts with 答： or is a short direct answer)
        is_explicit_pair = bool(nxt and _ANSWER_PREFIX.match(nxt))
        is_implicit_qa = bool(
            nxt
            and _QUESTION_HINT.search(cur)
            and not _QUESTION_HINT.search(nxt)
            and len(cur) <= 80
        )

        if is_explicit_pair or is_implicit_qa:
            header = _make_header()
            ans = nxt if _ANSWER_PREFIX.match(nxt) else f"答：{nxt}"
            chunks.append(f"{header}問：{cur}\n{ans}")
            i += 2
            continue

        # Case 2: Short standalone line without answer immediately following -> section heading
        if len(cur) <= 28 and not _ANSWER_PREFIX.match(cur) and not _QUESTION_HINT.search(cur):
            section = cur
            i += 1
            continue

        # Case 3: Standalone note/paragraph
        header = _make_header()
        chunks.append(f"{header}{cur}")
        i += 1

    return chunks if chunks else None


def load_chunks_from_dir(
    knowledge_dir: Path,
    chunk_size: int | None = None,
    overlap: int | None = None,
) -> list[Chunk]:
    chunk_size = chunk_size or settings.rag_chunk_size
    overlap = overlap if overlap is not None else settings.rag_chunk_overlap

    if not knowledge_dir.exists():
        knowledge_dir.mkdir(parents=True, exist_ok=True)
        return []

    chunks: list[Chunk] = []
    files = sorted(
        p for p in knowledge_dir.rglob("*") if p.is_file() and p.suffix.lower() in SUPPORTED_EXTENSIONS
    )
    for file_path in files:
        rel_source = str(file_path.relative_to(knowledge_dir)).replace("\\", "/")
        try:
            paragraphs = extract_paragraphs_from_file(file_path)
            qa_pieces = _try_split_qa_pairs(paragraphs, doc_title=file_path.stem)
            if qa_pieces is not None:
                pieces = qa_pieces
                logger.info("Indexed %s in Q&A-pair mode (%d pairs)", rel_source, len(pieces))
            else:
                text = extract_text_from_file(file_path)
                pieces = split_text(text, chunk_size=chunk_size, overlap=overlap)
        except Exception as exc:
            logger.error("Failed reading %s: %s", rel_source, exc)
            continue

        for idx, piece in enumerate(pieces):
            chunks.append(
                Chunk(
                    id=f"{rel_source}#{idx}",
                    source=rel_source,
                    chunk_index=idx,
                    text=piece,
                )
            )
    return chunks


async def ingest_directory(
    knowledge_dir: Path | None = None,
    store: LocalRAGStore | None = None,
) -> dict[str, object]:
    knowledge_dir = knowledge_dir or settings.rag_knowledge_dir
    store = store or LocalRAGStore()
    chunks = load_chunks_from_dir(knowledge_dir)
    count = await store.rebuild(chunks)
    return {
        "knowledge_dir": str(knowledge_dir),
        "indexed_chunks": count,
        **store.stats(),
    }


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="[%(levelname)s] %(message)s")
    parser = argparse.ArgumentParser(description="Index local knowledge files for VFINAL RAG.")
    parser.add_argument("--dir", type=Path, default=settings.rag_knowledge_dir, help="Knowledge folder path")
    args = parser.parse_args()

    result = asyncio.run(ingest_directory(args.dir))
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
