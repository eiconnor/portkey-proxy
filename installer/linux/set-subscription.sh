#!/usr/bin/env bash
# 更换 / 追加订阅地址（支持多个订阅合并为同一节点池）
# 用法:
#   sudo bash set-subscription.sh "https://new/subscribe?token=xxx"
#   sudo bash set-subscription.sh "url1" "url2"          # 多订阅合并
#   sudo bash set-subscription.sh -d /opt/mihomo "url1"
set -euo pipefail

INSTALL_DIR="/opt/mihomo"
URLS=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    -d) INSTALL_DIR="$2"; shift 2 ;;
    *) URLS+=("$1"); shift ;;
  esac
done

if [[ $EUID -ne 0 ]]; then
  echo "请用 root 运行（sudo bash set-subscription.sh ...）"
  exit 1
fi
if [[ ${#URLS[@]} -eq 0 ]]; then
  echo "缺少订阅地址，用法: sudo bash set-subscription.sh \"https://...\" [\"url2\" ...]"
  exit 1
fi

CFG="$INSTALL_DIR/config.yaml"
if [[ ! -f "$CFG" ]]; then
  echo "未找到 $CFG，请先运行 install.sh"
  exit 1
fi

echo "[1/3] 生成新的订阅配置"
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

# 替换 proxy-providers 段（到 proxy-groups: 前为止）
awk -v block="$PROVIDERS_BLOCK" '
  /^proxy-providers:/ { print "proxy-providers:"; print block; skip=1; next }
  /^proxy-groups:/ { skip=0 }
  !skip { print }
' "$CFG" > "$CFG.tmp"
# 替换分组 use 列表
sed -i "s/use:[[:space:]]*\[[^]]*\]/use: [$USE_LIST]/g" "$CFG.tmp"
mv "$CFG.tmp" "$CFG"
echo "  已更新 $CFG（订阅数 ${#NAMES[@]}）"

echo "[2/3] 重启服务"
systemctl restart mihomo-proxy

echo "[3/3] 验证订阅加载…"
sleep 6
SECRET="$(sed -n 's/.*secret:[[:space:]]*"\([^"]*\)".*/\1/p' "$CFG" | head -1)"
CTRL="$(sed -n 's/.*external-controller:[[:space:]]*\([^[:space:]]*\).*/\1/p' "$CFG" | head -1)"
CTRL_LOCAL="127.0.0.1:${CTRL##*:}"
for n in "${NAMES[@]}"; do
  PROV_JSON="$(curl -fsS -m 8 -H "Authorization: Bearer $SECRET" "http://${CTRL_LOCAL}/providers/proxies/${n}" 2>/dev/null || true)"
  if [[ -n "$PROV_JSON" ]]; then
    NUM="$(echo "$PROV_JSON" | grep -o '"name":' | wc -l | xargs)"
    echo "  $n: $NUM 个节点"
  else
    echo "  $n: 未加载，请检查订阅地址"
  fi
done
echo "完成。浏览器插件弹出面板点刷新即可看到新节点。"
