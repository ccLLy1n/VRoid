# 自架 3D VRM 虛擬導覽舞台（RAG + Ollama VLM + GPT-SoVITS v2ProPlus）

不依賴 AIRI 的客製化全地端 3D 虛擬人互動網站：

```text
[自架 3D VRM 互動舞台 :5173 (Three.js + three-vrm)]
  ├── AI 自動切換全螢幕背景影片 / 圖片 (web/public/scenes.json)
  ├── 角色頭頂動態對話泡泡 + 底部固定輸入框
  ├── 即時語音驅動嘴型同步 (Lip-sync) + 臉部表情
  │
  ├── (對話 / 視覺) ──▶ [OpenAI Gateway :8000]
  │                           ├── 地端 RAG (Ollama bge-m3 + 問答對混合檢索)
  │                           └── 地端 VLM (Ollama qwen3.5:9b)
  │
  └── (語音合成) ────▶ [OpenAI TTS Wrapper :8001]
                              └── 本機 GPT-SoVITS v2ProPlus (:9885)
```

## 快速啟動

```powershell
.\scripts\start_all.ps1
```

啟動後打開瀏覽器前往：**http://127.0.0.1:5173/**

## 放入本機媒體檔案（不進 Git）

- **3D 角色模型**：放入 `web/public/avatar/avatar.vrm`（或直接拖曳 `.vrm` 進網頁視窗）。
- **自動切換背景影片**：放入 `web/public/backgrounds/lab_intro.mp4` 等檔案，並在 `web/public/scenes.json` 設定對應主題。
- **知識庫文件**：放進 `knowledge/` 後在網頁右上角「設定 → 重新索引」或執行 `.\scripts\ingest_knowledge.ps1`。

## 搬移至新電腦安裝步驟

1. 複製 `.env.example` 為 `.env`，設定 `VOICE_BUNDLE_DIR`。
2. 安裝前端依賴：`cd web && npm install`
3. 安裝後端依賴：`python -m venv .venv && .\.venv\Scripts\pip install -r requirements.txt`
4. 準備 GPT-SoVITS v2ProPlus 環境與預訓練權重（見 `requirements_tts.txt` 與 `scripts/download_tts_assets.py`）。
5. 在 Ollama 拉取模型：`ollama pull qwen3.5:9b` 與 `ollama pull bge-m3`。
