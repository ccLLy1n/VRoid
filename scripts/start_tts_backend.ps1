$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot "_common.ps1")
Set-Location $Root

$Py = Resolve-ProjectAsset -ProjectRoot $Root -RelativePath ".venv_tts\Scripts\python.exe"
$Repo = Resolve-ProjectAsset -ProjectRoot $Root -RelativePath "GPT-SoVITS"
$Serve = Resolve-ProjectAsset -ProjectRoot $Root -RelativePath "avatar_voice_epoch8\serve_voice.py"

try {
    $LocalTools = Resolve-ProjectAsset -ProjectRoot $Root -RelativePath "tools\ffmpeg\bin"
    $env:Path = "$LocalTools;$env:Path"
} catch {}

Write-Host "[GPT-SoVITS] Starting v2ProPlus local TTS backend on http://127.0.0.1:9885 ..." -ForegroundColor Cyan
& $Py $Serve --repo $Repo --port 9885
