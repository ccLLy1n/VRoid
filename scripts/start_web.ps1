$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$WebDir = Join-Path $Root "web"
Set-Location $WebDir

Write-Host "[Web Stage] Starting custom 3D VRM Stage on http://127.0.0.1:5173 ..." -ForegroundColor Cyan
npm run dev
