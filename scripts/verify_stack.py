from __future__ import annotations

import io
import json
import sys
import time
import wave
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent.parent
GATEWAY_URL = "http://127.0.0.1:8000"
TTS_WRAPPER_URL = "http://127.0.0.1:8001"


def main() -> None:
    timeout = httpx.Timeout(connect=10.0, read=180.0, write=30.0, pool=10.0)
    with httpx.Client(timeout=timeout) as client:
        # 1. Gateway Health & Models
        print("=== 1. Gateway /health & /v1/models ===", flush=True)
        r = client.get(f"{GATEWAY_URL}/health")
        r.raise_for_status()
        print("Health:", json.dumps(r.json(), ensure_ascii=False))

        r = client.get(f"{GATEWAY_URL}/v1/models")
        r.raise_for_status()
        models = [m["id"] for m in r.json().get("data", [])]
        print("Models:", models)

        # 2. RAG Search
        print("\n=== 2. Local RAG /rag/search ===", flush=True)
        r = client.post(
            f"{GATEWAY_URL}/rag/search",
            json={"query": "預設語音音色是哪一組？取樣率是多少？", "top_k": 2},
        )
        r.raise_for_status()
        rag_hits = r.json()["results"]
        print(f"Hits: {len(rag_hits)}")
        assert len(rag_hits) >= 1, "Expected at least 1 RAG hit"
        print("Top hit score:", rag_hits[0]["score"], "source:", rag_hits[0]["source"])

        # 3. Gateway Streaming Chat (Preserving AIRI System Prompt + RAG)
        print("\n=== 3. Gateway /v1/chat/completions (SSE Streaming + RAG) ===", flush=True)
        t0 = time.perf_counter()
        first_token_time = None
        collected = []
        payload = {
            "model": "airi-local-vlm",
            "stream": True,
            "messages": [
                {
                    "role": "system",
                    "content": "你是實驗室的虛擬助手，回答請簡短親切，並在回答最開頭加上 [HAPPY] 標籤。",
                },
                {
                    "role": "user",
                    "content": "請簡短告訴我，這套系統預設的語音音色是哪一組，以及取樣率是多少？",
                },
            ],
        }
        with client.stream("POST", f"{GATEWAY_URL}/v1/chat/completions", json=payload) as resp:
            resp.raise_for_status()
            for line in resp.iter_lines():
                if not line or not line.startswith("data:"):
                    continue
                data_str = line[len("data:") :].strip()
                if data_str == "[DONE]":
                    break
                obj = json.loads(data_str)
                choices = obj.get("choices") or []
                if choices:
                    delta = choices[0].get("delta", {})
                    content = delta.get("content")
                    if content:
                        if first_token_time is None:
                            first_token_time = time.perf_counter() - t0
                        collected.append(content)
        reply = "".join(collected).strip()
        total_chat = time.perf_counter() - t0
        print(f"TTFT: {first_token_time:.2f}s | Total: {total_chat:.2f}s")
        print("Reply:", reply)
        assert reply, "Empty streaming reply"

        # 4. TTS Wrapper Health & OpenAI /v1/audio/speech
        print("\n=== 4. TTS Wrapper /health & /v1/audio/speech (GPT-SoVITS v2ProPlus) ===", flush=True)
        r = client.get(f"{TTS_WRAPPER_URL}/health")
        r.raise_for_status()
        print("TTS Health:", json.dumps(r.json(), ensure_ascii=False))

        # Wait up to 45s for GPT-SoVITS backend (:9885) to finish loading weights onto CUDA
        import socket
        for attempt in range(45):
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
                s.settimeout(1.0)
                if s.connect_ex(("127.0.0.1", 9885)) == 0:
                    break
            time.sleep(1.0)

        t0 = time.perf_counter()
        tts_text = "你好，本地語音合成與知識庫問答系統已經全部串接完成了。"
        r = client.post(
            f"{TTS_WRAPPER_URL}/v1/audio/speech",
            json={
                "model": "gpt-sovits-v2proplus",
                "input": tts_text,
                "voice": "B",
                "response_format": "wav",
                "speed": 1.0,
            },
        )
        r.raise_for_status()
        tts_elapsed = time.perf_counter() - t0
        wav_bytes = r.content
        with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
            params = (wf.getnchannels(), wf.getsampwidth(), wf.getframerate(), wf.getnframes())
            duration = wf.getnframes() / wf.getframerate()
        out_path = ROOT / "data" / "verify_test_B.wav"
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_bytes(wav_bytes)
        print(
            f"TTS OK in {tts_elapsed:.2f}s | WAV {params[2]}Hz, {params[0]}ch, {params[1]*8}-bit, {duration:.2f}s -> {out_path}"
        )

    print("\nALL_END_TO_END_CHECKS_PASSED", flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[VERIFY FAILED] {exc}", file=sys.stderr)
        sys.exit(1)
