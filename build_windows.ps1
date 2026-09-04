$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$releaseDir = Join-Path $projectRoot "release"
$appName = "x-video-download-to-gif"

Set-Location $projectRoot

if (Get-Command python -ErrorAction SilentlyContinue) {
    $pythonExe = "python"
    $pythonPrefixArgs = @()
} elseif (Get-Command py -ErrorAction SilentlyContinue) {
    $pythonExe = "py"
    $pythonPrefixArgs = @("-3")
} else {
    throw "Python was not found. Please install Python 3.10 or newer."
}

function Invoke-ProjectPython {
    $allArgs = @($script:pythonPrefixArgs) + $args
    & $script:pythonExe @allArgs
}

Invoke-ProjectPython -m pip install -r requirements.txt
Invoke-ProjectPython -m pip install pyinstaller

if (Test-Path "build") {
    Remove-Item -LiteralPath "build" -Recurse -Force
}

if (Test-Path "dist") {
    Remove-Item -LiteralPath "dist" -Recurse -Force
}

Invoke-ProjectPython -m PyInstaller `
    --noconfirm `
    --clean `
    --windowed `
    --name $appName `
    --collect-data imageio_ffmpeg `
    --collect-binaries imageio_ffmpeg `
    --hidden-import yt_dlp `
    .\x_video_download_to_gif_gui.pyw

New-Item -ItemType Directory -Force -Path $releaseDir | Out-Null
$zipPath = Join-Path $releaseDir "$appName-windows.zip"
if (Test-Path $zipPath) {
    Remove-Item -LiteralPath $zipPath -Force
}

Compress-Archive -Path (Join-Path $projectRoot "dist\$appName\*") -DestinationPath $zipPath

Write-Host "Built: $zipPath"
