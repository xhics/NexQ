# Builds the Windows installer (src-tauri\target\release\bundle\nsis\).
# Puts the CMake and Ninja that come with Visual Studio Build Tools on PATH
# (whisper.cpp needs them) and signs the update package with your key, for
# this build only. Run from the repo root: .\scripts\build-windows.ps1

$ErrorActionPreference = 'Stop'

$vs = 'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\Common7\IDE\CommonExtensions\Microsoft\CMake'
if (-not (Get-Command cmake -ErrorAction SilentlyContinue)) {
    if (-not (Test-Path "$vs\CMake\bin\cmake.exe")) { throw "CMake not found: install it, or the C++ CMake tools of Visual Studio Build Tools." }
    $env:Path = "$vs\CMake\bin;$vs\Ninja;$env:Path"
}

$key = Join-Path $env:USERPROFILE '.tauri\nexq-xhics.key'
if (-not $env:TAURI_SIGNING_PRIVATE_KEY -and (Test-Path $key)) {
    $env:TAURI_SIGNING_PRIVATE_KEY = $key
    # The key has no password.
    $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ''
}

Set-Location (Split-Path $PSScriptRoot -Parent)
npm run tauri build
if ($LASTEXITCODE -ne 0) { throw "Build failed (exit code $LASTEXITCODE)." }
Write-Host "`nInstaller: $(Resolve-Path 'src-tauri\target\release\bundle\nsis\*.exe')"
