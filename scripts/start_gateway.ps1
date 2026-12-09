$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot "_common.ps1")
Set-Location $Root

$Py = Resolve-ProjectAsset -ProjectRoot $Root -RelativePath ".venv\Scripts\python.exe"
Write-Host "[Web Gateway] Starting OpenAI-Compatible RAG + VLM Gateway on http://127.0.0.1:8000 ..." -ForegroundColor Cyan
& $Py -m app.gateway.server
