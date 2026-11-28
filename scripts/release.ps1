param(
  [switch]$SkipTests,
  [switch]$SkipVerify
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

function Invoke-Native {
  param([scriptblock]$Command, [string]$Step)
  & $Command
  if ($LASTEXITCODE -ne 0) {
    throw "$Step 失败（退出码 $LASTEXITCODE）"
  }
}

$env:Path = "$env:APPDATA\npm;C:\Program Files\nodejs;$env:USERPROFILE\.cargo\bin;" + $env:Path
$version = '0.1.1'
$releaseDir = Join-Path $root "release\v$version"
$installer = Join-Path $root "client\src-tauri\target\release\bundle\nsis\Lawliet Digital Twin_${version}_x64-setup.exe"

Push-Location $root
try {
  if (-not $SkipTests) {
    Write-Host '[1/4] Rust 检查与测试'
    Invoke-Native { cargo fmt --all -- --check } 'cargo fmt'
    Invoke-Native { cargo clippy --workspace --all-targets -- -D warnings } 'cargo clippy'
    Invoke-Native { cargo test --workspace } 'cargo test'
    Push-Location (Join-Path $root 'client')
    try {
      Invoke-Native { npm run build } 'npm run build'
    } finally {
      Pop-Location
    }
  }

  if (-not $SkipVerify) {
    Write-Host '[2/4] v0.2 自动验证'
    pwsh -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root 'scripts\verify-v02.ps1')
  }

  Write-Host '[3/4] 构建 Windows 安装包'
  $buildStarted = Get-Date
  Push-Location (Join-Path $root 'client')
  try {
    Invoke-Native { npm run desktop:release } 'npm run desktop:release'
  } finally {
    Pop-Location
  }

  if (-not (Test-Path $installer)) {
    throw "未找到安装包：$installer"
  }
  $installerTime = (Get-Item -LiteralPath $installer).LastWriteTime
  if ($installerTime -lt $buildStarted.AddMinutes(-1)) {
    throw "安装包不是本次构建生成的：$installer（$installerTime）"
  }

  Write-Host '[4/4] 生成发布清单'
  New-Item -ItemType Directory -Force -Path $releaseDir | Out-Null
  $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $installer).Hash
  $commit = (git rev-parse --short HEAD).Trim()
  $dws = if ($env:DWS_BIN) { $env:DWS_BIN } else { Join-Path $env:APPDATA 'npm\node_modules\dingtalk-workspace-cli\vendor\dws.exe' }
  $dwsVersion = (& $dws --version 2>$null | Select-Object -First 1)
  $manifest = [ordered]@{
    version = $version
    channel = 'developer-preview'
    signed = $false
    commit = $commit
    createdAt = (Get-Date).ToString('o')
    dwsVersion = $dwsVersion
    installer = [ordered]@{
      path = $installer
      sha256 = $hash
      size = (Get-Item -LiteralPath $installer).Length
    }
    verification = [ordered]@{
      tests = -not $SkipTests
      verifyScript = -not $SkipVerify
      script = 'scripts/verify-v02.ps1'
    }
  }
  $manifestPath = Join-Path $releaseDir 'manifest.json'
  $manifest | ConvertTo-Json -Depth 6 | Set-Content -Path $manifestPath -Encoding utf8

  Write-Host ''
  Write-Host '发布清单已生成' -ForegroundColor Green
  Write-Host "版本：$version"
  Write-Host "安装包：$installer"
  Write-Host "SHA256：$hash"
  Write-Host "清单：$manifestPath"
  Write-Host '注意：当前为未签名开发者预览版。' -ForegroundColor Yellow
} finally {
  Pop-Location
}
