$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot "_common.ps1")
Set-Location $Root

$Py = Resolve-ProjectAsset -ProjectRoot $Root -RelativePath ".venv\Scripts\python.exe"
try {
    $LocalTools = Resolve-ProjectAsset -ProjectRoot $Root -RelativePath "tools\ffmpeg\bin"
    $env:Path = "$LocalTools;$env:Path"
} catch {}

Write-Host "[Web TTS Wrapper] Starting OpenAI-Compatible TTS Wrapper on http://127.0.0.1:8001 ..." -ForegroundColor Cyan
& $Py -m app.tts_wrapper.server
