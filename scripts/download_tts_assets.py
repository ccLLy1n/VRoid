from __future__ import annotations

import shutil
import sys
import zipfile
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent.parent
PRETRAINED_DIR = ROOT / "GPT-SoVITS" / "GPT_SoVITS" / "pretrained_models"
TEXT_DIR = ROOT / "GPT-SoVITS" / "GPT_SoVITS" / "text"
VENV_TTS_DIR = ROOT / ".venv_tts"
TOOLS_DIR = ROOT / "tools"
TMP_DIR = ROOT / "data" / "_downloads"


def download_file(client: httpx.Client, url: str, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 0:
        print(f"[SKIP] {dest.relative_to(ROOT)} already exists ({dest.stat().st_size / 1e6:.1f} MB)")
        return

    tmp = dest.with_suffix(dest.suffix + ".part")
    print(f"[GET ] {url} -> {dest.relative_to(ROOT)}", flush=True)
    with client.stream("GET", url, follow_redirects=True) as resp:
        resp.raise_for_status()
        total = int(resp.headers.get("content-length", "0"))
        downloaded = 0
        last_pct = -10
        with tmp.open("wb") as f:
            for chunk in resp.iter_bytes(chunk_size=1024 * 512):
                f.write(chunk)
                downloaded += len(chunk)
                if total > 0:
                    pct = int(downloaded * 100 / total)
                    if pct >= last_pct + 20:
                        print(f"       {pct}% ({downloaded / 1e6:.1f}/{total / 1e6:.1f} MB)", flush=True)
                        last_pct = pct
    tmp.replace(dest)
    print(f"[DONE] {dest.relative_to(ROOT)} ({dest.stat().st_size / 1e6:.1f} MB)", flush=True)


def download_hf_subpath(client: httpx.Client, repo_id: str, subpath: str, target_root: Path) -> None:
    api_url = f"https://huggingface.co/api/models/{repo_id}/tree/main/{subpath}"
    resp = client.get(api_url, follow_redirects=True)
    resp.raise_for_status()
    entries = resp.json()
    for entry in entries:
        if entry.get("type") == "file":
            rel_path = entry["path"]
            file_url = f"https://huggingface.co/{repo_id}/resolve/main/{rel_path}"
            download_file(client, file_url, target_root / rel_path)
        elif entry.get("type") == "directory":
            download_hf_subpath(client, repo_id, entry["path"], target_root)


def main() -> None:
    TMP_DIR.mkdir(parents=True, exist_ok=True)
    timeout = httpx.Timeout(connect=30.0, read=120.0, write=60.0, pool=30.0)
    with httpx.Client(timeout=timeout) as client:
        # 1. Core v2ProPlus pretrained models from lj1995/GPT-SoVITS
        print("=== 1/4 Downloading chinese-roberta-wwm-ext-large ===", flush=True)
        download_hf_subpath(client, "lj1995/GPT-SoVITS", "chinese-roberta-wwm-ext-large", PRETRAINED_DIR)

        print("=== 2/4 Downloading chinese-hubert-base ===", flush=True)
        download_hf_subpath(client, "lj1995/GPT-SoVITS", "chinese-hubert-base", PRETRAINED_DIR)

        print("=== 3/4 Downloading sv/pretrained_eres2netv2w24s4ep4.ckpt & fast_langdetect ===", flush=True)
        download_file(
            client,
            "https://huggingface.co/lj1995/GPT-SoVITS/resolve/main/sv/pretrained_eres2netv2w24s4ep4.ckpt",
            PRETRAINED_DIR / "sv" / "pretrained_eres2netv2w24s4ep4.ckpt",
        )
        download_file(
            client,
            "https://dl.fbaipublicfiles.com/fasttext/supervised-models/lid.176.bin",
            PRETRAINED_DIR / "fast_langdetect" / "lid.176.bin",
        )

        # 2. G2PWModel
        print("=== 4/4 Downloading G2PWModel & NLTK Data ===", flush=True)
        g2pw_dir = TEXT_DIR / "G2PWModel"
        if not (g2pw_dir / "g2pW.onnx").exists():
            g2pw_zip = TMP_DIR / "G2PWModel.zip"
            download_file(
                client,
                "https://huggingface.co/XXXXRT/GPT-SoVITS-Pretrained/resolve/main/G2PWModel.zip",
                g2pw_zip,
            )
            print("[UNZIP] Extracting G2PWModel.zip...", flush=True)
            with zipfile.ZipFile(g2pw_zip, "r") as zf:
                zf.extractall(TEXT_DIR)
            # Normalize folder name if extracted as G2PWModel_1.1
            alt_dir = TEXT_DIR / "G2PWModel_1.1"
            if alt_dir.exists() and not g2pw_dir.exists():
                alt_dir.rename(g2pw_dir)
            g2pw_zip.unlink(missing_ok=True)
        else:
            print("[SKIP] G2PWModel already ready.")

        # 3. NLTK Data
        nltk_dir = VENV_TTS_DIR / "nltk_data"
        if not nltk_dir.exists():
            nltk_zip = TMP_DIR / "nltk_data.zip"
            download_file(
                client,
                "https://huggingface.co/XXXXRT/GPT-SoVITS-Pretrained/resolve/main/nltk_data.zip",
                nltk_zip,
            )
            print("[UNZIP] Extracting nltk_data.zip...", flush=True)
            with zipfile.ZipFile(nltk_zip, "r") as zf:
                zf.extractall(VENV_TTS_DIR)
            nltk_zip.unlink(missing_ok=True)
        else:
            print("[SKIP] nltk_data already ready.")

        # 4. Portable FFmpeg if not already available
        ffmpeg_bin_dir = TOOLS_DIR / "ffmpeg" / "bin"
        if not shutil.which("ffmpeg") and not (ffmpeg_bin_dir / "ffmpeg.exe").exists():
            print("=== Downloading portable FFmpeg ===", flush=True)
            ff_zip = TMP_DIR / "ffmpeg.zip"
            download_file(
                client,
                "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip",
                ff_zip,
            )
            print("[UNZIP] Extracting FFmpeg...", flush=True)
            ff_extract = TMP_DIR / "ffmpeg_extract"
            if ff_extract.exists():
                shutil.rmtree(ff_extract)
            with zipfile.ZipFile(ff_zip, "r") as zf:
                zf.extractall(ff_extract)
            bins = list(ff_extract.rglob("ffmpeg.exe"))
            if not bins:
                raise RuntimeError("ffmpeg.exe not found inside downloaded archive")
            src_bin = bins[0].parent
            ffmpeg_bin_dir.parent.mkdir(parents=True, exist_ok=True)
            if ffmpeg_bin_dir.exists():
                shutil.rmtree(ffmpeg_bin_dir)
            shutil.copytree(src_bin, ffmpeg_bin_dir)
            shutil.rmtree(ff_extract, ignore_errors=True)
            ff_zip.unlink(missing_ok=True)
            print(f"[DONE] FFmpeg ready at {ffmpeg_bin_dir}", flush=True)
        else:
            print("[SKIP] FFmpeg already available.")

    print("ALL_TTS_ASSETS_READY", flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        sys.exit(1)
