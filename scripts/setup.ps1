Param(
    [switch]$WithTTS,
    [switch]$SkipOllamaPull
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

Write-Host "=== VFINAL Web Stage First-Time Setup ===" -ForegroundColor Green

# 1. Check required tools
foreach ($cmd in @("python", "node", "npm", "ollama")) {
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
        if ($cmd -eq "ollama") {
            throw "Ollama not found. Please install Ollama first: https://ollama.com/download"
        }
        throw "Required tool '$cmd' not found on PATH. Please install it first."
    }
}

# 2. Create .env from template if missing
$EnvFile = Join-Path $Root ".env"
if (-not (Test-Path $EnvFile)) {
    Copy-Item (Join-Path $Root ".env.example") $EnvFile
    Write-Host "[1/6] Created .env from .env.example" -ForegroundColor Cyan
} else {
    Write-Host "[1/6] .env already exists (kept as-is)" -ForegroundColor Green
}

# Parse VLM_MODEL and EMBED_MODEL from .env
$VlmModel = "qwen3.5:9b"
$EmbedModel = "bge-m3"
foreach ($line in Get-Content $EnvFile -Encoding UTF8) {
    if ($line -match '^\s*VLM_MODEL\s*=\s*(.+?)\s*$') { $VlmModel = $Matches[1].Trim() }
    if ($line -match '^\s*EMBED_MODEL\s*=\s*(.+?)\s*$') { $EmbedModel = $Matches[1].Trim() }
}

# 3. Ensure Ollama is running & pull required models
$ollamaUp = $false
try {
    $null = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 2
    $ollamaUp = $true
} catch {}

if (-not $ollamaUp) {
    Write-Host "[2/6] Starting Ollama server..." -ForegroundColor Yellow
    Start-Process -FilePath "ollama" -ArgumentList "serve" -WindowStyle Minimized
    for ($i = 0; $i -lt 20; $i++) {
        Start-Sleep -Seconds 1
        try {
            $null = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 2
            $ollamaUp = $true
            break
        } catch {}
    }
    if (-not $ollamaUp) {
        throw "Could not connect to Ollama on http://127.0.0.1:11434. Please launch Ollama manually and re-run setup."
    }
}

if (-not $SkipOllamaPull) {
    $installed = @()
    try {
        $tags = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 5
        $installed = @($tags.models | ForEach-Object { $_.name })
    } catch {}

    foreach ($m in @($VlmModel, $EmbedModel)) {
        $hasModel = $installed -contains $m -or $installed -contains "${m}:latest"
        if ($hasModel) {
            Write-Host "[2/6] Ollama model '$m' already installed." -ForegroundColor Green
        } else {
            Write-Host "[2/6] Pulling Ollama model '$m' (first time may take a few minutes)..." -ForegroundColor Cyan
            & ollama pull $m
        }
    }
} else {
    Write-Host "[2/6] Skipped Ollama model pull (-SkipOllamaPull)." -ForegroundColor Yellow
}

# 4. Python virtual environment for Gateway + RAG + TTS Wrapper
$LocalVenvPy = Join-Path $Root ".venv\Scripts\python.exe"
$ParentVenvPy = Join-Path (Split-Path -Parent $Root) ".venv\Scripts\python.exe"
if ((Test-Path $LocalVenvPy) -or (Test-Path $ParentVenvPy)) {
    Write-Host "[3/6] Python .venv already exists." -ForegroundColor Green
    $Py = if (Test-Path $LocalVenvPy) { $LocalVenvPy } else { $ParentVenvPy }
} else {
    Write-Host "[3/6] Creating Python .venv and installing backend dependencies..." -ForegroundColor Cyan
    & python -m venv (Join-Path $Root ".venv")
    $Py = $LocalVenvPy
    & (Join-Path $Root ".venv\Scripts\pip.exe") install -r (Join-Path $Root "requirements.txt")
}

# 5. Frontend npm dependencies
Write-Host "[4/6] Installing frontend npm dependencies in web/..." -ForegroundColor Cyan
& npm --prefix (Join-Path $Root "web") install

# 6. Build local RAG index from knowledge/
Write-Host "[5/6] Indexing knowledge/ documents into local RAG..." -ForegroundColor Cyan
& $Py -m app.rag.ingest

# 7. Optional full local GPT-SoVITS v2ProPlus installation
if ($WithTTS) {
    Write-Host "[6/6] Setting up local GPT-SoVITS v2ProPlus (-WithTTS)..." -ForegroundColor Cyan
    $RepoDir = Join-Path $Root "GPT-SoVITS"
    if (-not (Test-Path $RepoDir)) {
        & git clone https://github.com/bilibili/GPT-SoVITS.git $RepoDir
        & git -C $RepoDir checkout 1d9fe63d2875238bc240bd5e7b8dacaee73f8396
    }

    $TtsVenvDir = Join-Path $Root ".venv_tts"
    if (-not (Test-Path (Join-Path $TtsVenvDir "Scripts\python.exe"))) {
        & python -m venv $TtsVenvDir
    }
    $TtsPip = Join-Path $TtsVenvDir "Scripts\pip.exe"
    & $TtsPip install -r (Join-Path $Root "requirements_tts.txt")
    # Ensure CUDA 12.8 PyTorch + torchaudio (required for RTX 50-series Blackwell & CUDA GPUs)
    & $TtsPip install torch==2.7.1 torchaudio==2.7.1 --index-url https://download.pytorch.org/whl/cu128 --force-reinstall --no-deps
    & $Py (Join-Path $Root "scripts\download_tts_assets.py")
} else {
    Write-Host "[6/6] Skipped GPT-SoVITS install (run '.\scripts\setup.ps1 -WithTTS' if you want local voice synthesis)." -ForegroundColor Yellow
}

Write-Host ""
Write-Host "=== Setup Completed! ===" -ForegroundColor Green
Write-Host "Before starting, place your private assets (not stored in Git):" -ForegroundColor White
Write-Host "  1. 3D Avatar (.vrm)       -> web\public\avatar\avatar.vrm  (or drag-and-drop into browser)"
Write-Host "  2. Lab Video (.mp4)       -> web\public\backgrounds\lab_intro.mp4"
Write-Host "  3. Voice Model Bundle     -> avatar_voice_epoch8\  (if using local GPT-SoVITS)"
Write-Host ""
Write-Host "Start everything with: .\scripts\start_all.ps1" -ForegroundColor Cyan
