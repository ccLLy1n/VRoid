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

## 第一次 Clone 後一鍵安裝

事前只需先安裝 [Python 3.12](https://www.python.org/)、[Node.js](https://nodejs.org/) 與 [Ollama](https://ollama.com/download)，接著在專案根目錄執行：

```powershell
# 基本安裝（自動拉取 Ollama qwen3.5:9b + bge-m3、安裝前後端套件、建立 RAG 索引）
.\scripts\setup.ps1

# 若本機有 NVIDIA GPU 並要一併安裝本機 GPT-SoVITS v2ProPlus 語音環境：
.\scripts\setup.ps1 -WithTTS
```

> **不想重新下載 Ollama 模型？** 若同組電腦已有下載好的模型，直接把 `C:\Users\User\.ollama\models` 複製到目標電腦同路徑，並用 `.\scripts\setup.ps1 -SkipOllamaPull` 即可略過下載。

## 放入私有媒體與語音檔（不進 Git）

1. **3D 角色模型（`.vrm`）**：放入 `web/public/avatar/avatar.vrm`（啟動自動載入），或打開網頁後直接把 `.vrm` 拖曳進視窗。
2. **背景介紹影片（`.mp4`）**：放入 `web/public/backgrounds/lab_intro.mp4`（可在 `web/public/scenes.json` 新增更多場景）。
3. **專屬語音權重包（選用）**：將 `avatar_voice_epoch8/` 放到專案根目錄（或上一層目錄共用）。若未放語音包，系統仍可完整運行 3D VRM、RAG 問答與自動背景影片切換。

## 啟動系統

```powershell
.\scripts\start_all.ps1
```

啟動後打開瀏覽器前往：**http://127.0.0.1:5173/**

## 更新知識庫

將 `.docx` / `.md` / `.txt` / `.pdf` 放進 `knowledge/`（內建已含 `專題問答.docx` 與 `碩士問答.docx` 共 143 組問答），在網頁右上角點 **「設定 → 重新索引」** 或執行 `.\scripts\ingest_knowledge.ps1` 即可即時生效。
