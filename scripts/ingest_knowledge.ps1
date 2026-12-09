$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot "_common.ps1")
Set-Location $Root

$Py = Resolve-ProjectAsset -ProjectRoot $Root -RelativePath ".venv\Scripts\python.exe"
& $Py -m app.rag.ingest
