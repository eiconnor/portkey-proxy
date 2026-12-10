# Portkey — mihomo 无感节点安装脚本（Windows）
# 用法：右键「使用 PowerShell 运行」，或在管理员 PowerShell 中执行：
#   powershell -ExecutionPolicy Bypass -File .\install.ps1
# 需要管理员权限（注册计划任务 + 防火墙规则）。

param(
    [string]$InstallDir = "C:\mihomo"
)

$ErrorActionPreference = "Stop"

# ---- 管理员检查 ----
$isAdmin = ([Security.Principal.WindowsPrincipal]`
    [Security.Principal.WindowsIdentity]::GetCurrent()`
).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host "请使用管理员权限运行本脚本。" -ForegroundColor Red
    exit 1
}

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path

# ---- 1. 安装目录 ----
Write-Host "[1/5] 准备安装目录 $InstallDir"
New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
New-Item -ItemType Directory -Path "$InstallDir\providers" -Force | Out-Null

# ---- 2. 主程序 ----
$exePath = Join-Path $InstallDir "mihomo.exe"
if (Test-Path (Join-Path $ScriptDir "mihomo.exe")) {
    Write-Host "[2/5] 使用安装包内的 mihomo.exe"
    Copy-Item (Join-Path $ScriptDir "mihomo.exe") $exePath -Force
} elseif (Test-Path $exePath) {
    Write-Host "[2/5] 检测到已存在的 mihomo.exe，沿用"
} else {
    Write-Host "[2/5] 安装包内无 mihomo.exe，尝试从 GitHub 下载..."
    try {
        # 通过 releases/latest 重定向解析版本号（不走 API，避免限流）
        $resp = Invoke-WebRequest -Uri "https://github.com/MetaCubeX/mihomo/releases/latest" -UseBasicParsing -MaximumRedirection 5
        $tag = ([uri]$resp.BaseResponse.ResponseUri).AbsolutePath -replace '.*/tag/', ''
        if (-not $tag) { throw "无法解析版本号" }
        $zipName = "mihomo-windows-amd64-$tag.zip"
        $zipUrl = "https://github.com/MetaCubeX/mihomo/releases/download/$tag/$zipName"
        $zipPath = Join-Path $env:TEMP $zipName
        Invoke-WebRequest -Uri $zipUrl -OutFile $zipPath -UseBasicParsing
        $extractDir = Join-Path $env:TEMP "mihomo-extract"
        if (Test-Path $extractDir) { Remove-Item $extractDir -Recurse -Force }
        Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force
        Copy-Item (Join-Path $extractDir "mihomo-windows-amd64.exe") $exePath -Force
        Remove-Item $zipPath -Force
        Remove-Item $extractDir -Recurse -Force
        Write-Host "      已下载 $zipName" -ForegroundColor Green
    } catch {
        Write-Host "下载失败：$_" -ForegroundColor Red
        Write-Host "请手动下载 mihomo-windows-amd64 构建（zip 包），解压出 exe 重命名为 mihomo.exe 放到 $ScriptDir 后重新运行本脚本。" -ForegroundColor Yellow
        Write-Host "下载页：https://github.com/MetaCubeX/mihomo/releases/latest"
        exit 1
    }
}

# ---- 3. 配置文件 ----
Write-Host "[3/5] 写入 config.yaml"
Copy-Item (Join-Path $ScriptDir "config.yaml") (Join-Path $InstallDir "config.yaml") -Force

# ---- 4. 开机自启计划任务 ----
Write-Host "[4/5] 注册开机自启任务（SYSTEM 身份、崩溃自动重启、无运行时长限制）"
$action = New-ScheduledTaskAction -Execute $exePath -Argument "-d `"$InstallDir`"" -WorkingDirectory $InstallDir
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet `
    -RestartCount 10 `
    -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -StartWhenAvailable `
    -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -RunLevel Highest
Register-ScheduledTask -TaskName "mihomo-proxy" -Action $action -Trigger $trigger `
    -Settings $settings -Principal $principal -Force | Out-Null

# ---- 5. 防火墙（仅内网配置文件放行 7890 / 9090）----
Write-Host "[5/5] 添加防火墙规则"
Get-NetFirewallRule -DisplayName "mihomo-proxy-7890" -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName "mihomo-proxy-7890" `
    -Direction Inbound -LocalPort 7890 -Protocol TCP `
    -Action Allow -Profile Domain,Private | Out-Null
Get-NetFirewallRule -DisplayName "mihomo-controller-9090" -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName "mihomo-controller-9090" `
    -Direction Inbound -LocalPort 9090 -Protocol TCP `
    -Action Allow -Profile Domain,Private | Out-Null

# ---- 启动并验证 ----
Start-ScheduledTask -TaskName "mihomo-proxy"
Start-Sleep -Seconds 3
$listening = Get-NetTCPConnection -LocalPort 7890 -State Listen -ErrorAction SilentlyContinue
Write-Host ""
if ($listening) {
    Write-Host "安装完成，7890 端口已监听。" -ForegroundColor Green
} else {
    Write-Host "任务已注册，但 7890 暂未监听。可稍后用以下命令查看状态：" -ForegroundColor Yellow
    Write-Host "  Get-ScheduledTask -TaskName mihomo-proxy | Get-ScheduledTaskInfo"
    Write-Host "  Get-Content $InstallDir\logs\mihomo.log -Tail 50   # 若有日志输出"
}

Write-Host ""
Write-Host "本机内网 IP（插件设置页填这个地址）：" -ForegroundColor Cyan
Get-NetIPAddress -AddressFamily IPv4 | Where-Object {
    $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*"
} | ForEach-Object { Write-Host ("  " + $_.IPAddress + "  (" + $_.InterfaceAlias + ")") }

Write-Host ""
Write-Host "浏览器插件设置页填法：  协议 HTTP | 主机 <上面的内网IP> | 端口 7890"
Write-Host "代理认证凭据：          见 $InstallDir\config.yaml 中 authentication 一行"
