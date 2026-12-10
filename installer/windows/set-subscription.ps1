# 更换 / 追加订阅地址（支持多个订阅合并为同一节点池）
# 在常开机上用管理员 PowerShell 运行：
#   powershell -ExecutionPolicy Bypass -File .\set-subscription.ps1 -Urls "https://example.com/subscribe?token=xxx"
# 多个订阅：
#   powershell -ExecutionPolicy Bypass -File .\set-subscription.ps1 -Urls "url1","url2"
#
# 说明：mihomo 自动识别订阅内容（Clash YAML 或 base64 节点列表均可）；
# 插件端无需任何改动，刷新弹出面板即可看到新节点。

param(
    [Parameter(Mandatory = $true)][string[]]$Urls,
    [string]$InstallDir = "C:\mihomo",
    [int]$Interval = 21600
)

$ErrorActionPreference = "Stop"

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host "请使用管理员权限运行本脚本。" -ForegroundColor Red
    exit 1
}

$cfg = Join-Path $InstallDir "config.yaml"
if (-not (Test-Path $cfg)) {
    Write-Host "未找到 $cfg，请先运行 install.ps1。" -ForegroundColor Red
    exit 1
}

# ---- 1. 生成 proxy-providers 块 ----
$tpl = @'
  __NAME__:
    type: http
    url: "__URL__"
    interval: __INT__
    path: ./providers/__NAME__.yaml
    health-check:
      enable: true
      url: https://www.google.com/generate_204
      interval: 300
'@

$names = @()
$blocks = @()
for ($i = 0; $i -lt $Urls.Count; $i++) {
    $u = $Urls[$i].Trim().Trim('"')
    if ($u -notmatch '^https?://') {
        Write-Host "订阅地址需以 http(s):// 开头：$u" -ForegroundColor Red
        exit 1
    }
    $n = if ($i -eq 0) { "airport" } else { "airport$($i + 1)" }
    $names += $n
    $blocks += $tpl.Replace("__NAME__", $n).Replace("__URL__", $u).Replace("__INT__", "$Interval")
}
$useList = "[" + ($names -join ", ") + "]"
$providerBlock = "proxy-providers:`n" + ($blocks -join "`n") + "`n"

# ---- 2. 替换配置中的 provider 段与分组 use 列表 ----
$text = [System.IO.File]::ReadAllText($cfg, [System.Text.Encoding]::UTF8)
$text = [regex]::Replace($text, "(?s)proxy-providers:.*?(?=proxy-groups:)", $providerBlock + "`n")
$text = [regex]::Replace($text, "use:\s*\[[^\]]*\]", "use: $useList")
[System.IO.File]::WriteAllText($cfg, $text, (New-Object System.Text.UTF8Encoding($true)))
Write-Host "[1/3] 配置已更新，订阅数：$($Urls.Count)（$useList）"

# ---- 3. 重启服务 ----
Write-Host "[2/3] 重启 mihomo"
Stop-ScheduledTask -TaskName "mihomo-proxy" -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2
Start-ScheduledTask -TaskName "mihomo-proxy"

# ---- 4. 验证节点加载（尽力而为）----
Write-Host "[3/3] 验证订阅加载…"
Start-Sleep -Seconds 8
try {
    $secret = ""
    if ($text -match 'secret:\s*"([^"]+)"') { $secret = $Matches[1] }
    $h = @{ Authorization = "Bearer $secret" }
    $prov = Invoke-RestMethod -Uri "http://127.0.0.1:9090/providers/proxies" -Headers $h -TimeoutSec 10
    foreach ($n in $names) {
        $p = $prov.providers.$n
        if ($p) {
            Write-Host ("  {0}: {1} 个节点" -f $n, ($p.proxies | Measure-Object).Count) -ForegroundColor Green
        } else {
            Write-Host ("  {0}: 未加载，请检查订阅地址" -f $n) -ForegroundColor Yellow
        }
    }
} catch {
    Write-Host "  验证接口暂不可用，稍后在插件面板刷新查看（不影响配置生效）" -ForegroundColor Yellow
}
Write-Host "完成。浏览器插件弹出面板点刷新即可看到新节点。"
