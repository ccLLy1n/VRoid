from __future__ import annotations

import copy
import logging
import time
from typing import Any, AsyncIterator

import httpx
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse

from app.config import settings
from app.gateway.vision import maybe_inject_live_vision
from app.rag.ingest import ingest_directory
from app.rag.store import LocalRAGStore

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("vfinal.gateway")

app = FastAPI(title="VFINAL OpenAI-Compatible RAG + VLM Gateway", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

rag_store = LocalRAGStore()


def _check_api_key(authorization: str | None) -> None:
    if not settings.gateway_api_key:
        return
    expected = f"Bearer {settings.gateway_api_key}"
    if authorization != expected:
        raise HTTPException(status_code=401, detail="Invalid API key")


def _extract_text_content(content: Any) -> str:
    if isinstance(content, str):
        return content.strip()
    if isinstance(content, list):
        parts: list[str] = []
        for item in content:
            if isinstance(item, dict) and item.get("type") == "text":
                text = item.get("text", "")
                if isinstance(text, str) and text.strip():
                    parts.append(text.strip())
        return "\n".join(parts).strip()
    return ""


def _extract_latest_user_query(messages: list[dict[str, Any]]) -> str:
    for msg in reversed(messages):
        if msg.get("role") == "user":
            text = _extract_text_content(msg.get("content"))
            if text:
                return text
    return ""


def _inject_rag_preserving_system_prompt(
    messages: list[dict[str, Any]],
    rag_block: str,
) -> list[dict[str, Any]]:
    """
    Append retrieved RAG context to AIRI's existing system prompt without
    overwriting persona, emotion tags, or response format instructions.
    """
    updated = copy.deepcopy(messages)
    for msg in updated:
        if msg.get("role") == "system":
            existing = msg.get("content")
            if isinstance(existing, str):
                msg["content"] = f"{existing.rstrip()}\n\n{rag_block}"
                return updated
            if isinstance(existing, list):
                existing.append({"type": "text", "text": f"\n\n{rag_block}"})
                return updated

    updated.insert(0, {"role": "system", "content": rag_block})
    return updated


def _resolve_upstream_model(requested_model: str | None) -> str:
    if not requested_model:
        return settings.vlm_model
    if requested_model in {settings.gateway_model_alias, "default", "gpt-4o", "gpt-4o-mini"}:
        return settings.vlm_model
    return requested_model


@app.get("/health")
async def health() -> dict[str, Any]:
    ollama_ok = False
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            r = await client.get(f"{settings.ollama_base_url}/api/tags")
            ollama_ok = r.status_code == 200
    except Exception:
        ollama_ok = False

    return {
        "status": "ok",
        "ollama_reachable": ollama_ok,
        "ollama_base_url": settings.ollama_base_url,
        "vlm_model": settings.vlm_model,
        "rag_enabled": settings.rag_enabled,
        "rag": rag_store.stats(),
        "vision_mode": settings.vision_mode,
    }


@app.get("/v1/models")
async def list_models(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    _check_api_key(authorization)
    now = int(time.time())
    model_ids: list[str] = [settings.gateway_model_alias, settings.vlm_model]

    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.get(f"{settings.ollama_base_url}/api/tags")
            if resp.status_code == 200:
                for item in resp.json().get("models", []):
                    name = item.get("name")
                    if name and name not in model_ids and "embed" not in name and "bge" not in name:
                        model_ids.append(name)
    except Exception:
        pass

    return {
        "object": "list",
        "data": [
            {
                "id": mid,
                "object": "model",
                "created": now,
                "owned_by": "vfinal-local",
            }
            for mid in model_ids
        ],
    }


@app.post("/v1/chat/completions")
async def chat_completions(
    request: Request,
    authorization: str | None = Header(default=None),
) -> Any:
    _check_api_key(authorization)
    body: dict[str, Any] = await request.json()

    messages = body.get("messages")
    if not isinstance(messages, list) or not messages:
        raise HTTPException(status_code=400, detail="'messages' must be a non-empty list")

    # 1. Local RAG retrieval
    if settings.rag_enabled and rag_store.chunks:
        query = _extract_latest_user_query(messages)
        if query:
            hits = await rag_store.search(query)
            if hits:
                lines = [
                    "以下是從本地知識庫檢索到的參考資料。若與使用者問題相關，請優先依據這些資料自然回答；若無關則忽略，不要硬編造：",
                ]
                for i, hit in enumerate(hits, start=1):
                    lines.append(
                        f"[{i}] (來源: {hit.chunk.source}, 相關度: {hit.score:.2f})\n{hit.chunk.text}"
                    )
                rag_block = "\n\n".join(lines)
                messages = _inject_rag_preserving_system_prompt(messages, rag_block)
                logger.info(
                    "RAG injected %d chunk(s) for query: %s",
                    len(hits),
                    query[:60].replace("\n", " "),
                )

    # 2. Future live vision hook (no-op when VISION_MODE=none)
    messages = maybe_inject_live_vision(messages)

    # 3. Prepare upstream payload for Ollama OpenAI-compatible API
    upstream_payload = dict(body)
    upstream_payload["messages"] = messages
    upstream_payload["model"] = _resolve_upstream_model(body.get("model"))
    if not settings.vlm_thinking and "reasoning_effort" not in upstream_payload:
        upstream_payload["reasoning_effort"] = "none"
    is_stream = bool(upstream_payload.get("stream", False))

    upstream_url = f"{settings.ollama_base_url}/v1/chat/completions"

    if is_stream:
        async def event_stream() -> AsyncIterator[bytes]:
            timeout = httpx.Timeout(connect=15.0, read=None, write=60.0, pool=15.0)
            async with httpx.AsyncClient(timeout=timeout) as client:
                async with client.stream("POST", upstream_url, json=upstream_payload) as resp:
                    if resp.status_code != 200:
                        err_body = await resp.aread()
                        logger.error("Ollama stream error %s: %s", resp.status_code, err_body[:500])
                        raise HTTPException(
                            status_code=resp.status_code,
                            detail=err_body.decode("utf-8", errors="replace"),
                        )
                    async for chunk in resp.aiter_bytes():
                        if chunk:
                            yield chunk

        return StreamingResponse(
            event_stream(),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
            },
        )

    async with httpx.AsyncClient(timeout=180.0) as client:
        resp = await client.post(upstream_url, json=upstream_payload)
        if resp.status_code != 200:
            raise HTTPException(
                status_code=resp.status_code,
                detail=resp.text,
            )
        return JSONResponse(content=resp.json(), status_code=resp.status_code)


@app.get("/rag/stats")
async def rag_stats() -> dict[str, Any]:
    return rag_store.stats()


@app.post("/rag/ingest")
async def rag_ingest() -> dict[str, Any]:
    return await ingest_directory(settings.rag_knowledge_dir, store=rag_store)


@app.post("/rag/search")
async def rag_search(request: Request) -> dict[str, Any]:
    body = await request.json()
    query = str(body.get("query", "")).strip()
    top_k = int(body.get("top_k", settings.rag_top_k))
    min_score = float(body.get("min_score", 0.0))
    hits = await rag_store.search(query, top_k=top_k, min_score=min_score)
    return {
        "query": query,
        "results": [
            {
                "id": h.chunk.id,
                "source": h.chunk.source,
                "score": round(h.score, 4),
                "dense_score": round(h.dense_score, 4),
                "lexical_score": round(h.lexical_score, 4),
                "text": h.chunk.text,
            }
            for h in hits
        ],
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "app.gateway.server:app",
        host=settings.gateway_host,
        port=settings.gateway_port,
        reload=False,
    )
