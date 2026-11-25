# 开发者预览版启动脚本：启动本地服务 + 桌面客户端
# 用法：powershell -ExecutionPolicy Bypass -File scripts\start-preview.ps1

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$env:Path = "$env:USERPROFILE\.cargo\bin;" + $env:Path

$dws = "C:\Users\$env:USERNAME\AppData\Roaming\npm\node_modules\dingtalk-workspace-cli\vendor\dws.exe"
if (-not (Test-Path $dws)) {
  Write-Host "未找到 DWS：$dws" -ForegroundColor Red
  Write-Host "请先安装 dingtalk-workspace-cli，或修改本脚本中的 dws 路径。"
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

$serviceExe = Join-Path $root "target\debug\twin-service.exe"
if (-not (Test-Path $serviceExe)) {
  Write-Host "首次运行，正在编译服务端…"
  Push-Location $root
  cargo build -p twin-service
  Pop-Location
}

$token = "dev-token"
Write-Host "启动本地服务 127.0.0.1:38080 …"
$service = Start-Process -FilePath $serviceExe `
  -ArgumentList @(
    "--bind", "127.0.0.1:38080",
    "--token", $token,
    "--dws-bin", $dws,
    "--workspace-root", (Join-Path $root "work\workspaces"),
    "--listen-im",
    "--auto-propose-messages"
  ) `
  -WindowStyle Hidden -PassThru

Start-Sleep -Seconds 2

$appExe = Join-Path $root "client\src-tauri\target\debug\app.exe"
if (Test-Path $appExe) {
  Write-Host "启动桌面客户端…"
  Start-Process -FilePath $appExe
} else {
  Write-Host "未找到已构建的客户端，启动浏览器开发模式…" -ForegroundColor Yellow
  Start-Process -FilePath "powershell" -ArgumentList @("-NoProfile", "-Command", "cd '$root\client'; npm run dev")
  Start-Sleep -Seconds 2
  Start-Process "http://127.0.0.1:5173"
}

Write-Host ""
Write-Host "服务已启动。关闭本窗口后会停止本地服务。" -ForegroundColor Green
Write-Host "客户端连接信息：地址 http://127.0.0.1:38080  令牌 $token"
Write-Host "按 Ctrl+C 退出。"
try {
  Wait-Process -Id $service.Id
} finally {
  if (-not $service.HasExited) { Stop-Process -Id $service.Id -Force }
}
