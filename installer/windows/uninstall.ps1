# 卸载 mihomo 无感节点（管理员 PowerShell 运行）
# 用法：powershell -ExecutionPolicy Bypass -File .\uninstall.ps1 [-RemoveFiles]

param(
    [switch]$RemoveFiles,
    [string]$InstallDir = "C:\mihomo"
)

$ErrorActionPreference = "Stop"

$isAdmin = ([Security.Principal.WindowsPrincipal]`
    [Security.Principal.WindowsIdentity]::GetCurrent()`
).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host "请使用管理员权限运行本脚本。" -ForegroundColor Red
    exit 1
}

Stop-ScheduledTask -TaskName "mihomo-proxy" -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName "mihomo-proxy" -Confirm:$false -ErrorAction SilentlyContinue
Write-Host "已移除开机自启任务。"

Get-NetFirewallRule -DisplayName "mihomo-proxy-7890" -ErrorAction SilentlyContinue | Remove-NetFirewallRule
Write-Host "已移除防火墙规则。"

if ($RemoveFiles) {
    if (Test-Path $InstallDir) {
        Get-Process -Name "mihomo" -ErrorAction SilentlyContinue | Stop-Process -Force
        Remove-Item $InstallDir -Recurse -Force
        Write-Host "已删除 $InstallDir。"
    }
} else {
    Write-Host "配置与程序文件仍保留在 $InstallDir（如需删除请加 -RemoveFiles 参数）。"
}
