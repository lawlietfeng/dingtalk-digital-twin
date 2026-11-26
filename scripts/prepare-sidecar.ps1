# 构建 twin-service 并复制为 Tauri sidecar
param(
  [ValidateSet('debug', 'release')]
  [string]$Profile = 'debug'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$env:Path = "$env:USERPROFILE\.cargo\bin;" + $env:Path

Push-Location $root
try {
  Write-Host "构建 twin-service ($Profile)…"
  if ($Profile -eq 'release') {
    cargo build -p twin-service --release
  } else {
    cargo build -p twin-service
  }
  $source = Join-Path $root "target\$Profile\twin-service.exe"
  $targetDir = Join-Path $root "client\src-tauri\binaries"
  New-Item -ItemType Directory -Force -Path $targetDir | Out-Null
  $target = Join-Path $targetDir "twin-service-x86_64-pc-windows-msvc.exe"
  Copy-Item -LiteralPath $source -Destination $target -Force
  Write-Host "已准备 sidecar：$target"
} finally {
  Pop-Location
}
