from __future__ import annotations

import asyncio
import json
import logging
import re
import shutil
import subprocess
import time
from typing import Any

import httpx
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.config import settings

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("vfinal.tts_wrapper")

app = FastAPI(title="VFINAL OpenAI-Compatible GPT-SoVITS TTS Wrapper", version="1.0.1")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Serialize single-GPU synthesis calls to prevent CUDA contention / OOM
_tts_lock = asyncio.Lock()

PROFILE_ALIASES: dict[str, str] = {
    "b": "B",
    "profile_b": "B",
    "reference_b": "B",
    "d": "D",
    "profile_d": "D",
    "reference_d": "D",
}

EMOTION_ALIASES: dict[str, str] = {
    "neutral": "neutral",
    "normal": "neutral",
    "happy": "happy",
    "excited": "happy",
    "joy": "happy",
    "smile": "happy",
    "cheerful": "happy",
    "playful": "happy",
    "surprised": "surprised",
    "shocked": "surprised",
    "amazed": "surprised",
    "curious": "surprised",
    "relaxed": "relaxed",
    "calm": "relaxed",
    "warm": "relaxed",
    "friendly": "relaxed",
    "gentle": "relaxed",
    "angry": "angry",
    "annoyed": "angry",
    "tsundere": "angry",
    "sarcastic": "angry",
    "sad": "sad",
    "sorry": "sad",
    "tired": "sad",
}

CONTENT_TYPES: dict[str, str] = {
    "wav": "audio/wav",
    "mp3": "audio/mpeg",
    "ogg": "audio/ogg",
    "opus": "audio/ogg",
    "flac": "audio/flac",
    "aac": "audio/aac",
    "pcm": "audio/pcm",
}


class SpeechRequest(BaseModel):
    model: str = Field(default="gpt-sovits-v2proplus")
    input: str = Field(..., min_length=1)
    voice: str = Field(default=settings.tts_default_profile)
    response_format: str = Field(default="wav")
    speed: float = Field(default=1.0, ge=0.5, le=2.0)
    emotion: str = Field(default="neutral")


def _check_api_key(authorization: str | None) -> None:
    if not settings.tts_wrapper_api_key:
        return
    expected = f"Bearer {settings.tts_wrapper_api_key}"
    if authorization != expected:
        raise HTTPException(status_code=401, detail="Invalid API key")


def _resolve_profile(voice: str | None) -> str:
    if not voice:
        return settings.tts_default_profile
    return PROFILE_ALIASES.get(voice.strip().lower(), settings.tts_default_profile)


def _resolve_emotion(raw: str | None) -> str:
    if not raw:
        return "neutral"
    return EMOTION_ALIASES.get(raw.strip().lower(), "neutral")


def _load_emotion_profiles() -> dict[str, dict[str, Any]]:
    cfg_path = settings.voice_bundle_dir / "emotion_profiles.json"
    if not cfg_path.exists():
        return {}
    try:
        data = json.loads(cfg_path.read_text(encoding="utf-8"))
        return data.get("emotions", {}) if isinstance(data, dict) else {}
    except Exception as exc:
        logger.warning("Failed to parse emotion_profiles.json: %s", exc)
        return {}


def _load_profile_payload(profile: str, emotion: str) -> tuple[dict[str, Any], str]:
    """
    Build unmodified GPT-SoVITS /tts payload from request_B.json / request_D.json.
    If the user has recorded a real emotional reference WAV and filled prompt_text
    in emotion_profiles.json, switch ref_audio_path + prompt_text cleanly with zero DSP.
    """
    bundle_dir = settings.voice_bundle_dir
    req_file = bundle_dir / f"request_{profile}.json"
    if not req_file.exists():
        raise HTTPException(
            status_code=500,
            detail=f"Voice profile template not found: {req_file}",
        )
    payload: dict[str, Any] = json.loads(req_file.read_text(encoding="utf-8"))
    ref_label = f"profile_{profile}"

    if settings.tts_ref_audio_mode == "local":
        used_emotion_ref = False
        emo_cfg = _load_emotion_profiles().get(emotion, {})
        ref_rel = str(emo_cfg.get("ref_audio") or "").strip()
        prompt = str(emo_cfg.get("prompt_text") or "").strip()
        if ref_rel and prompt:
            candidate = (bundle_dir / ref_rel).resolve()
            if candidate.exists():
                payload["ref_audio_path"] = str(candidate)
                payload["prompt_text"] = prompt
                ref_label = f"emotion_{emotion}"
                used_emotion_ref = True

        if not used_emotion_ref:
            local_ref = (bundle_dir / "references" / f"reference_{profile}.wav").resolve()
            if not local_ref.exists():
                raise HTTPException(
                    status_code=500,
                    detail=f"Local reference WAV not found: {local_ref}",
                )
            payload["ref_audio_path"] = str(local_ref)

    return payload, ref_label


def _clean_text_for_tts(text: str) -> str:
    cleaned = text.strip()
    if not settings.tts_clean_text:
        return cleaned

    cleaned = re.sub(r"```[\s\S]*?```", " ", cleaned)
    cleaned = re.sub(r"`([^`]*)`", r"\1", cleaned)
    cleaned = re.sub(r"\*\*([^*]+)\*\*", r"\1", cleaned)
    cleaned = re.sub(r"\*([^*]+)\*", r"\1", cleaned)
    cleaned = re.sub(r"__([^_]+)__", r"\1", cleaned)
    cleaned = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", cleaned)
    cleaned = re.sub(r"^\s{0,3}#{1,6}\s*", "", cleaned, flags=re.MULTILINE)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def _has_speakable_chars(text: str) -> bool:
    return bool(re.search(r"[\u4e00-\u9fffA-Za-z0-9]", text))


def _transcode_wav(wav_bytes: bytes, target_format: str) -> tuple[bytes, str]:
    if target_format == "wav":
        return wav_bytes, "audio/wav"

    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        return wav_bytes, "audio/wav"

    fmt_args: dict[str, list[str]] = {
        "mp3": ["-f", "mp3", "-b:a", "192k"],
        "ogg": ["-f", "ogg", "-c:a", "libopus", "-b:a", "64k"],
        "opus": ["-f", "ogg", "-c:a", "libopus", "-b:a", "64k"],
        "flac": ["-f", "flac"],
        "aac": ["-f", "adts", "-c:a", "aac", "-b:a", "128k"],
        "pcm": ["-f", "s16le", "-acodec", "pcm_s16le"],
    }
    args = fmt_args.get(target_format)
    if not args:
        return wav_bytes, "audio/wav"

    proc = subprocess.run(
        [ffmpeg_bin, "-hide_banner", "-loglevel", "error", "-i", "pipe:0", *args, "pipe:1"],
        input=wav_bytes,
        capture_output=True,
        check=False,
    )
    if proc.returncode != 0 or not proc.stdout:
        return wav_bytes, "audio/wav"
    return proc.stdout, CONTENT_TYPES.get(target_format, "audio/wav")


@app.get("/health")
async def health() -> dict[str, Any]:
    bundle_ok = (settings.voice_bundle_dir / f"request_{settings.tts_default_profile}.json").exists()
    return {
        "status": "ok",
        "gptsovits_url": settings.gptsovits_url,
        "voice_bundle_dir": str(settings.voice_bundle_dir),
        "bundle_ready": bundle_ok,
        "default_profile": settings.tts_default_profile,
        "ref_audio_mode": settings.tts_ref_audio_mode,
        "ffmpeg_available": shutil.which("ffmpeg") is not None,
    }


@app.get("/v1/models")
async def list_models(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    _check_api_key(authorization)
    now = int(time.time())
    return {
        "object": "list",
        "data": [
            {"id": "gpt-sovits-v2proplus", "object": "model", "created": now, "owned_by": "vfinal-local"},
            {"id": "tts-1", "object": "model", "created": now, "owned_by": "vfinal-local"},
        ],
    }


@app.get("/v1/audio/voices")
@app.get("/v1/voices")
async def list_voices(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    _check_api_key(authorization)
    return {
        "voices": [
            {"id": "B", "name": "Avatar Voice B (Default, best similarity)"},
            {"id": "D", "name": "Avatar Voice D (Alternative reference)"},
        ]
    }


@app.get("/v1/audio/emotions")
async def list_emotions() -> dict[str, Any]:
    profiles = _load_emotion_profiles()
    bundle_dir = settings.voice_bundle_dir
    status = {}
    for emo, cfg in profiles.items():
        ref_rel = str(cfg.get("ref_audio") or "").strip()
        prompt = str(cfg.get("prompt_text") or "").strip()
        ready = bool(ref_rel and prompt and (bundle_dir / ref_rel).exists())
        status[emo] = {
            "ready": ready,
            "ref_audio": ref_rel,
            "has_prompt_text": bool(prompt),
        }
    return {"emotions": status}


@app.post("/v1/audio/speech")
async def create_speech(
    req: SpeechRequest,
    authorization: str | None = Header(default=None),
) -> Response:
    _check_api_key(authorization)

    text = _clean_text_for_tts(req.input)
    if not text or not _has_speakable_chars(text):
        raise HTTPException(status_code=400, detail="Input text has no speakable characters")

    profile = _resolve_profile(req.voice)
    emotion = _resolve_emotion(req.emotion)
    payload, ref_label = _load_profile_payload(profile, emotion)
    payload["text"] = text
    payload["media_type"] = "wav"
    payload["streaming_mode"] = False
    if req.speed != 1.0:
        payload["speed_factor"] = req.speed

    t0 = time.perf_counter()
    async with _tts_lock:
        try:
            async with httpx.AsyncClient(timeout=120.0) as client:
                resp = await client.post(settings.gptsovits_url, json=payload)
        except httpx.ConnectError as exc:
            raise HTTPException(
                status_code=503,
                detail=f"Cannot connect to GPT-SoVITS backend at {settings.gptsovits_url}. Is serve_voice.py running?",
            ) from exc
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=502, detail=f"GPT-SoVITS request failed: {exc}") from exc

    if resp.status_code != 200:
        raise HTTPException(
            status_code=502,
            detail=f"GPT-SoVITS returned HTTP {resp.status_code}: {resp.text[:500]}",
        )

    target_format = req.response_format.strip().lower()
    audio_bytes, media_type = _transcode_wav(resp.content, target_format)

    elapsed = time.perf_counter() - t0
    logger.info(
        "Synthesized ref=%s emotion=%s format=%s len=%d chars -> %d bytes in %.2fs",
        ref_label,
        emotion,
        target_format,
        len(text),
        len(audio_bytes),
        elapsed,
    )
    return Response(content=audio_bytes, media_type=media_type)


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "app.tts_wrapper.server:app",
        host=settings.tts_wrapper_host,
        port=settings.tts_wrapper_port,
        reload=False,
    )
