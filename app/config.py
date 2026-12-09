from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(PROJECT_ROOT / ".env")


def _env_bool(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _resolve_path(raw: str) -> Path:
    path = Path(raw)
    if path.is_absolute():
        return path
    return (PROJECT_ROOT / path).resolve()


@dataclass(frozen=True)
class Settings:
    # Ollama
    ollama_base_url: str = os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434").rstrip("/")
    vlm_model: str = os.getenv("VLM_MODEL", "qwen3.5:9b")
    vlm_thinking: bool = _env_bool("VLM_THINKING", False)
    embed_model: str = os.getenv("EMBED_MODEL", "bge-m3")

    # Gateway
    gateway_host: str = os.getenv("GATEWAY_HOST", "127.0.0.1")
    gateway_port: int = int(os.getenv("GATEWAY_PORT", "8000"))
    gateway_model_alias: str = os.getenv("GATEWAY_MODEL_ALIAS", "airi-local-vlm")
    gateway_api_key: str = os.getenv("GATEWAY_API_KEY", "").strip()

    # RAG
    rag_enabled: bool = _env_bool("RAG_ENABLED", True)
    rag_knowledge_dir: Path = _resolve_path(os.getenv("RAG_KNOWLEDGE_DIR", "knowledge"))
    rag_index_dir: Path = _resolve_path(os.getenv("RAG_INDEX_DIR", "data"))
    rag_top_k: int = int(os.getenv("RAG_TOP_K", "4"))
    rag_min_score: float = float(os.getenv("RAG_MIN_SCORE", "0.35"))
    rag_chunk_size: int = int(os.getenv("RAG_CHUNK_SIZE", "450"))
    rag_chunk_overlap: int = int(os.getenv("RAG_CHUNK_OVERLAP", "80"))

    # Future Vision
    vision_mode: str = os.getenv("VISION_MODE", "none").strip().lower()

    # GPT-SoVITS & TTS Wrapper
    gptsovits_url: str = os.getenv("GPTSOVITS_URL", "http://127.0.0.1:9885/tts").strip()
    voice_bundle_dir: Path = _resolve_path(os.getenv("VOICE_BUNDLE_DIR", "avatar_voice_epoch8"))
    tts_default_profile: str = os.getenv("TTS_DEFAULT_PROFILE", "B").strip().upper()
    tts_ref_audio_mode: str = os.getenv("TTS_REF_AUDIO_MODE", "local").strip().lower()
    tts_clean_text: bool = _env_bool("TTS_CLEAN_TEXT", True)

    tts_wrapper_host: str = os.getenv("TTS_WRAPPER_HOST", "127.0.0.1")
    tts_wrapper_port: int = int(os.getenv("TTS_WRAPPER_PORT", "8001"))
    tts_wrapper_api_key: str = os.getenv("TTS_WRAPPER_API_KEY", "").strip()


settings = Settings()
