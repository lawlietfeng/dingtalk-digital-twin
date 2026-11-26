# 开发者预览版启动脚本
# 桌面端会自行启动内置服务；只有缺少桌面端时才进入浏览器开发模式。
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$env:Path = "$env:USERPROFILE\.cargo\bin;" + $env:Path

$dws = "C:\Users\$env:USERNAME\AppData\Roaming\npm\node_modules\dingtalk-workspace-cli\vendor\dws.exe"
if (-not (Test-Path $dws)) {
  Write-Host "未找到 DWS：$dws" -ForegroundColor Red
  exit 1
}

Write-Host "检查钉钉授权…"
try {
  $auth = & $dws auth status -f json | ConvertFrom-Json
  if (-not $auth.authenticated) {
    Write-Host "钉钉未授权，请运行：dws auth login --device" -ForegroundColor Yellow
    exit 1
  }
  Write-Host "已连接：$($auth.corp_name) / $($auth.user_name)" -ForegroundColor Green
} catch {
  Write-Host "无法读取 DWS 授权状态：$_" -ForegroundColor Red
  exit 1
}

$releaseExe = Join-Path $root "client\src-tauri\target\release\Lawliet.exe"
$debugExe = Join-Path $root "client\src-tauri\target\debug\Lawliet.exe"
$legacyDebugExe = Join-Path $root "client\src-tauri\target\debug\app.exe"

if (Test-Path $releaseExe) {
  Write-Host "启动桌面客户端（release）…"
  Start-Process -FilePath $releaseExe
  exit 0
}

if (Test-Path $debugExe) {
  Write-Host "启动桌面客户端（debug，会显示控制台窗口）…" -ForegroundColor Yellow
  Start-Process -FilePath $debugExe
  exit 0
}

if (Test-Path $legacyDebugExe) {
  Write-Host "启动桌面客户端（旧 debug）…" -ForegroundColor Yellow
  Start-Process -FilePath $legacyDebugExe
  exit 0
}

Write-Host "未找到已构建的客户端，启动浏览器开发模式…" -ForegroundColor Yellow
$serviceExe = Join-Path $root "target\debug\twin-service.exe"
if (-not (Test-Path $serviceExe)) {
  Push-Location $root
  cargo build -p twin-service
  Pop-Location
}
$service = Start-Process -FilePath $serviceExe `
  -ArgumentList @(
    "--bind", "127.0.0.1:38080",
    "--token", "dev-token",
    "--dws-bin", $dws,
    "--workspace-root", (Join-Path $root "work\workspaces"),
    "--listen-im",
    "--auto-propose-messages"
  ) `
  -WindowStyle Hidden -PassThru
Start-Sleep -Seconds 2
Start-Process -FilePath "powershell" -ArgumentList @("-NoProfile", "-Command", "cd '$root\client'; npm run dev")
Start-Sleep -Seconds 2
Start-Process "http://127.0.0.1:5173"
Write-Host "浏览器模式已启动。服务令牌：dev-token" -ForegroundColor Green
Write-Host "关闭本窗口会停止本地服务。按 Ctrl+C 退出。"
try {
  Wait-Process -Id $service.Id
} finally {
  if (-not $service.HasExited) { Stop-Process -Id $service.Id -Force }
}
