# 为已安装的 mihomo 开启内网管理接口（插件「出口节点」面板需要）
# 在常开机上用管理员 PowerShell 运行：
#   powershell -ExecutionPolicy Bypass -File .\enable-remote-control.ps1

param(
    [string]$InstallDir = "C:\mihomo"
)

$ErrorActionPreference = "Stop"

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host "请使用管理员权限运行本脚本。" -ForegroundColor Red
    exit 1
}

# ---- 1. 修改配置：管理接口监听所有网卡 ----
$cfg = Join-Path $InstallDir "config.yaml"
if (-not (Test-Path $cfg)) {
    Write-Host "未找到 $cfg，请先运行 install.ps1。" -ForegroundColor Red
    exit 1
}
$utf8 = New-Object System.Text.UTF8Encoding($true)
$text = [System.IO.File]::ReadAllText($cfg, [System.Text.Encoding]::UTF8)
if ($text -match "external-controller:\s*127\.0\.0\.1:9090") {
    $text = $text -replace "external-controller:\s*127\.0\.0\.1:9090", "external-controller: 0.0.0.0:9090"
    [System.IO.File]::WriteAllText($cfg, $text, $utf8)
    Write-Host "[1/3] 配置已更新：external-controller -> 0.0.0.0:9090"
} elseif ($text -match "external-controller:\s*0\.0\.0\.0:9090") {
    Write-Host "[1/3] 配置已是 0.0.0.0:9090，无需修改"
} else {
    Write-Host "[1/3] 未识别的 external-controller 配置，跳过修改（请手动检查 config.yaml）" -ForegroundColor Yellow
}

# ---- 2. 防火墙放行 9090（仅内网配置）----
Write-Host "[2/3] 添加防火墙规则（9090）"
Get-NetFirewallRule -DisplayName "mihomo-controller-9090" -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName "mihomo-controller-9090" `
    -Direction Inbound -LocalPort 9090 -Protocol TCP `
    -Action Allow -Profile Domain,Private | Out-Null

# ---- 3. 重启服务生效 ----
Write-Host "[3/3] 重启 mihomo"
Stop-ScheduledTask -TaskName "mihomo-proxy" -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2
Start-ScheduledTask -TaskName "mihomo-proxy"
Start-Sleep -Seconds 3

$listening = Get-NetTCPConnection -LocalPort 9090 -State Listen -ErrorAction SilentlyContinue
Write-Host ""
if ($listening) {
    Write-Host "完成，管理接口已监听 9090。" -ForegroundColor Green
} else {
    Write-Host "任务已重启，但 9090 暂未监听，请稍后重试或检查配置。" -ForegroundColor Yellow
}
Write-Host "请在浏览器插件的设置页确认「节点管理接口」为：http://<内网IP>:9090"
