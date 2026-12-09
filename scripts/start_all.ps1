$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot

Write-Host "=== Custom 3D VRM Web Stage Launcher ===" -ForegroundColor Green

$ollamaUp = $false
try {
    $null = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 2
    $ollamaUp = $true
} catch {}

if (-not $ollamaUp) {
    Write-Host "[1/5] Starting Ollama..." -ForegroundColor Yellow
    Start-Process -FilePath "ollama" -ArgumentList "serve" -WindowStyle Minimized
    Start-Sleep -Seconds 2
} else {
    Write-Host "[1/5] Ollama is already running." -ForegroundColor Green
}

Write-Host "[2/5] Launching GPT-SoVITS v2ProPlus backend (:9885)..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", (Join-Path $Root "scripts\start_tts_backend.ps1")

Write-Host "[3/5] Launching OpenAI TTS Wrapper (:8001)..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", (Join-Path $Root "scripts\start_tts_wrapper.ps1")

Write-Host "[4/5] Launching OpenAI RAG + VLM Gateway (:8000)..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", (Join-Path $Root "scripts\start_gateway.ps1")

Write-Host "[5/5] Launching Custom 3D VRM Web Stage (:5173)..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", (Join-Path $Root "scripts\start_web.ps1")

Write-Host ""
Write-Host "Web Stage is ready at: http://127.0.0.1:5173/" -ForegroundColor Green
