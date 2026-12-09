function Resolve-ProjectAsset {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$RelativePath
    )
    $localPath = Join-Path $ProjectRoot $RelativePath
    if (Test-Path $localPath) { return $localPath }

    $parentRoot = Split-Path -Parent $ProjectRoot
    $sharedPath = Join-Path $parentRoot $RelativePath
    if (Test-Path $sharedPath) { return $sharedPath }

    throw "Required path not found in project or parent directory: $RelativePath"
}
