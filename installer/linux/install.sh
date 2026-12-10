#!/usr/bin/env bash
# mihomo 无感节点一键安装（Linux，systemd）
# 用法:
#   sudo bash install.sh -u "订阅地址"
#   sudo bash install.sh -u "订阅1,订阅2"            # 多订阅合并
# 选项:
#   -u URL     订阅地址，多个用逗号分隔（必填）
#   -d DIR     安装目录（默认 /opt/mihomo）
#   -p PORT    本地代理端口（默认 7890）
#   --no-lan   管理接口仅本机监听（默认监听局域网，供浏览器插件节点面板）
set -euo pipefail

INSTALL_DIR="/opt/mihomo"
PORT=7890
CONTROLLER_PORT=9090
LAN_MODE=1
SUB_URLS=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    -u) SUB_URLS="$2"; shift 2 ;;
    -d) INSTALL_DIR="$2"; shift 2 ;;
    -p) PORT="$2"; shift 2 ;;
    --no-lan) LAN_MODE=0; shift ;;
    *) echo "未知参数: $1"; exit 1 ;;
  esac
done

if [[ $EUID -ne 0 ]]; then
  echo "请用 root 运行（sudo bash install.sh ...）"
  exit 1
fi
if [[ -z "$SUB_URLS" ]]; then
  echo "缺少订阅地址，用法: sudo bash install.sh -u \"https://.../subscribe?token=xxx\""
  exit 1
fi

echo "[1/6] 检测架构"
ARCH_RAW="$(uname -m)"
case "$ARCH_RAW" in
  x86_64|amd64) ARCH="amd64" ;;
  aarch64|arm64) ARCH="arm64" ;;
  armv7l|armv7) ARCH="armv7" ;;
  *) echo "暂不支持的架构: $ARCH_RAW"; exit 1 ;;
esac
echo "  架构: $ARCH_RAW -> mihomo-linux-$ARCH"

echo "[2/6] 准备 mihomo 主程序"
mkdir -p "$INSTALL_DIR/providers"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
if [[ -f "$SCRIPT_DIR/mihomo" ]]; then
  install -m 755 "$SCRIPT_DIR/mihomo" "$INSTALL_DIR/mihomo"
  echo "  使用本地预置主程序"
else
  if ! command -v curl >/dev/null 2>&1; then
    echo "需要 curl"; exit 1
  fi
  TAG="$(curl -fsSL --retry 3 --retry-delay 2 --http1.1 -o /dev/null -w '%{url_effective}' https://github.com/MetaCubeX/mihomo/releases/latest | sed 's|.*/tag/||')"
  if [[ -z "$TAG" ]]; then
    echo "无法解析 mihomo 最新版本号，请检查能否访问 GitHub"
    echo "（也可以把 mihomo-linux-${ARCH} 二进制命名为 mihomo 放到脚本同目录后重跑）"
    exit 1
  fi
  BIN_URL="https://github.com/MetaCubeX/mihomo/releases/download/${TAG}/mihomo-linux-${ARCH}-${TAG}.gz"
  echo "  版本: $TAG"
  if ! curl -fL --retry 5 --retry-delay 3 --http1.1 "$BIN_URL" -o /tmp/mihomo.gz; then
    echo "下载失败。可手动下载后重试：$BIN_URL"
    echo "（解压出的二进制命名为 mihomo 放到脚本同目录即可离线安装）"
    exit 1
  fi
  gunzip -f /tmp/mihomo.gz
  install -m 755 /tmp/mihomo "$INSTALL_DIR/mihomo"
  rm -f /tmp/mihomo
  echo "  已下载 $TAG"
fi

echo "[3/6] 生成配置"
SECRET="$(head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')"
AUTH_USER="proxy-$(head -c 6 /dev/urandom | od -An -tx1 | tr -d ' \n')"
if [[ $LAN_MODE -eq 1 ]]; then
  CONTROLLER="0.0.0.0:${CONTROLLER_PORT}"
else
  CONTROLLER="127.0.0.1:${CONTROLLER_PORT}"
fi

IFS=',' read -ra URLS <<< "$SUB_URLS"
NAMES=()
PROVIDERS_BLOCK=""
for i in "${!URLS[@]}"; do
  U="$(echo "${URLS[$i]}" | xargs)"
  U="${U%\"}"; U="${U#\"}"
  if [[ ! "$U" =~ ^https?:// ]]; then
    echo "订阅地址需以 http(s):// 开头: $U"; exit 1
  fi
  if [[ $i -eq 0 ]]; then N="airport"; else N="airport$((i+1))"; fi
  NAMES+=("$N")
  PROVIDERS_BLOCK+="  $N:
    type: http
    url: \"$U\"
    interval: 21600
    path: ./providers/$N.yaml
    health-check:
      enable: true
      url: https://www.google.com/generate_204
      interval: 300
"
done
USE_LIST="$(IFS=', '; echo "${NAMES[*]}")"

cat > "$INSTALL_DIR/config.yaml" <<EOF
# 由 install.sh 生成 —— 无感代理节点配置
mixed-port: $PORT
allow-lan: true
bind-address: "*"
mode: rule
log-level: warning
ipv6: false
unified-delay: true
tcp-concurrent: true

external-controller: $CONTROLLER
secret: "$SECRET"

authentication:
  - "$AUTH_USER:$SECRET"

profile:
  store-selected: true

proxy-providers:
$PROVIDERS_BLOCK
proxy-groups:
  - name: 自动选择
    type: url-test
    use: [$USE_LIST]
    url: https://www.google.com/generate_204
    interval: 300
    tolerance: 50
  - name: 手动选择
    type: select
    use: [$USE_LIST]
  - name: 代理
    type: select
    proxies: [自动选择, 手动选择]

rules:
  - MATCH,代理
EOF
echo "  配置: $INSTALL_DIR/config.yaml（订阅数 ${#NAMES[@]}）"

echo "[4/6] 注册 systemd 服务"
cat > /etc/systemd/system/mihomo-proxy.service <<EOF
[Unit]
Description=mihomo proxy node (headless)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=$INSTALL_DIR/mihomo -d $INSTALL_DIR
Restart=on-failure
RestartSec=5
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now mihomo-proxy >/dev/null 2>&1
echo "  服务已启动并开机自启"

echo "[5/6] 配置防火墙"
FW="未检测到活跃防火墙（跳过）"
if [[ $LAN_MODE -eq 1 ]]; then PORTS=("$PORT" "$CONTROLLER_PORT"); else PORTS=("$PORT"); fi
if command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
  for p in "${PORTS[@]}"; do firewall-cmd --permanent --add-port=${p}/tcp >/dev/null; done
  firewall-cmd --reload >/dev/null
  FW="firewalld 已放行: ${PORTS[*]}"
elif command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
  for p in "${PORTS[@]}"; do ufw allow ${p}/tcp >/dev/null; done
  FW="ufw 已放行: ${PORTS[*]}"
elif command -v iptables >/dev/null 2>&1; then
  for p in "${PORTS[@]}"; do
    iptables -C INPUT -p tcp --dport "$p" -j ACCEPT 2>/dev/null || iptables -A INPUT -p tcp --dport "$p" -j ACCEPT
  done
  FW="iptables 已放行: ${PORTS[*]}（注意：重启后可能失效，请自行持久化）"
fi
echo "  $FW"

echo "[6/6] 验证"
sleep 3
if ss -lnt 2>/dev/null | grep -q ":$PORT "; then
  echo "  $PORT 端口已监听"
else
  echo "  端口暂未监听，请用 systemctl status mihomo-proxy 查看"
fi
echo ""
echo "安装完成。"
echo "  管理接口:   $CONTROLLER"
echo "  代理端口:   $PORT"
echo "  认证凭据:   $AUTH_USER / $SECRET"
echo ""
echo "本机内网 IP（插件设置页填这个）："
ip -4 -o addr show 2>/dev/null | awk '$2 !~ /^(docker|br-|veth|virbr)/ {split($4,a,"/"); print "  " a[1] "  (" $2 ")"}' | grep -v "127.0.0.1" || true
echo ""
echo "浏览器插件设置页：协议 HTTP | 主机 <内网IP> | 端口 $PORT"
echo "节点管理接口：    http://<内网IP>:$CONTROLLER_PORT  密钥 $SECRET"
