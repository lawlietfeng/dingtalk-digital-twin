# 开发热更新：前端 HMR；Rust/服务端改动自动重建并重启开发窗口
param(
    [switch]$SkipBuild,
    [switch]$NoWatch
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$clientDir = Join-Path $root 'client'
$port = 38080
$env:Path = "$env:USERPROFILE\.cargo\bin;" + $env:Path

function Stop-ProcessTree {
    param([int]$ProcessId)

    if ($ProcessId -le 0) {
        return
    }
    & taskkill.exe /PID $ProcessId /T /F *> $null
}

function Test-Port {
    param([int]$Port)

    $listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    return [bool]$listener
}

function Stop-StaleProcesses {
    # 清掉本项目残留的开发窗口和 Vite，避免文件锁和端口冲突
    $devAppPath = Join-Path $clientDir 'src-tauri\target\debug\app.exe'
    Get-CimInstance Win32_Process -Filter "Name='app.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.ExecutablePath -eq $devAppPath } |
        ForEach-Object { Stop-ProcessTree -ProcessId ([int]$_.ProcessId) }

    Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
        Where-Object {
            $_.CommandLine -and
            $_.CommandLine -like "*$clientDir*" -and
            $_.CommandLine -like '*vite*'
        } |
        ForEach-Object { Stop-ProcessTree -ProcessId ([int]$_.ProcessId) }

    # 等 Vite 退出后释放 5173
    for ($i = 0; $i -lt 20 -and (Test-Port 5173); $i++) {
        Start-Sleep -Milliseconds 250
    }

    if (-not (Test-Port $port)) {
        return
    }

    Write-Host "端口 $port 已被占用，先停止旧的客户端或服务…" -ForegroundColor Yellow
    $processIds = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess -Unique

    foreach ($processId in $processIds) {
        Stop-ProcessTree -ProcessId $processId
    }

    Get-Process -Name 'Lawliet' -ErrorAction SilentlyContinue | ForEach-Object {
        Stop-ProcessTree -ProcessId $_.Id
    }

    for ($i = 0; $i -lt 20; $i++) {
        if (-not (Test-Port $port) -and -not (Test-Port 5173)) {
            break
        }
        Start-Sleep -Milliseconds 250
    }
}

function Build-Service {
    if ($SkipBuild) {
        return
    }

    Push-Location $root
    try {
        Write-Host '构建 twin-service (debug)…' -ForegroundColor Cyan
        & cargo build -p twin-service
        if ($LASTEXITCODE -ne 0) {
            throw "twin-service 构建失败，退出码 $LASTEXITCODE"
        }

        $source = Join-Path $root 'target\debug\twin-service.exe'
        if (-not (Test-Path -LiteralPath $source)) {
            throw "未找到构建产物：$source"
        }

        # Tauri dev 优先读 target/debug 下的副本，必须同步，否则会运行旧服务
        $binaryDir = Join-Path $root 'client\src-tauri\binaries'
        New-Item -ItemType Directory -Force -Path $binaryDir | Out-Null
        $sidecar = Join-Path $binaryDir 'twin-service-x86_64-pc-windows-msvc.exe'
        Copy-Item -LiteralPath $source -Destination $sidecar -Force

        $devTargetDir = Join-Path $root 'client\src-tauri\target\debug'
        New-Item -ItemType Directory -Force -Path $devTargetDir | Out-Null
        Copy-Item -LiteralPath $source -Destination (Join-Path $devTargetDir 'twin-service.exe') -Force

        Write-Host '已同步 service 到 Tauri 开发目录。' -ForegroundColor DarkGray
    } finally {
        Pop-Location
    }
}

function Get-SourceStamp {
    $files = @(
        Get-Item (Join-Path $root 'Cargo.toml') -ErrorAction SilentlyContinue
        Get-Item (Join-Path $root 'Cargo.lock') -ErrorAction SilentlyContinue
        Get-ChildItem (Join-Path $root 'crates') -Recurse -File -ErrorAction SilentlyContinue |
            Where-Object { $_.Extension -eq '.rs' -or $_.Name -eq 'Cargo.toml' }
    )

    if (-not $files) {
        return ''
    }

    $latest = ($files | Measure-Object -Property LastWriteTimeUtc -Maximum).Maximum
    return '{0}:{1}' -f $latest.Ticks, $files.Count
}

function Start-DevWindow {
    Write-Host '启动 Tauri 开发窗口…' -ForegroundColor Cyan
    $process = Start-Process -FilePath 'npx.cmd' `
        -ArgumentList @('tauri', 'dev') `
        -WorkingDirectory $clientDir `
        -NoNewWindow -PassThru

    if (-not $process) {
        throw '启动 Tauri 开发窗口失败'
    }
    return $process
}

function Wait-ProcessExit {
    param(
        [System.Diagnostics.Process]$Process,
        [int]$TimeoutSeconds = 10
    )

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while (-not $Process.HasExited -and (Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 200
    }
}

Write-Host '开发热更新模式' -ForegroundColor Magenta
Write-Host '前端：保存即热更新；后端：保存后自动重启开发窗口。' -ForegroundColor DarkGray

Stop-StaleProcesses
Build-Service

$devProcess = Start-DevWindow
$lastStamp = Get-SourceStamp

try {
    while (-not $devProcess.HasExited) {
        Start-Sleep -Milliseconds 1000

        if ($NoWatch) {
            continue
        }

        $stamp = Get-SourceStamp
        if ($stamp -eq $lastStamp) {
            continue
        }

        # 等文件写入稳定，避免一次保存触发多次重启
        Start-Sleep -Milliseconds 800
        $stamp = Get-SourceStamp
        if ($stamp -eq $lastStamp) {
            continue
        }

        Write-Host '检测到 crates 改动，重建并重启开发窗口…' -ForegroundColor Yellow
        Stop-ProcessTree -ProcessId $devProcess.Id
        Wait-ProcessExit -Process $devProcess
        Stop-StaleProcesses

        Build-Service
        $devProcess = Start-DevWindow
        $lastStamp = Get-SourceStamp
    }
} finally {
    if ($devProcess -and -not $devProcess.HasExited) {
        Stop-ProcessTree -ProcessId $devProcess.Id
    }
}
