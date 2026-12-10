#!/usr/bin/env bash
# 卸载 mihomo 无感节点
# 用法:
#   sudo bash uninstall.sh            # 停止并移除服务，保留配置与程序
#   sudo bash uninstall.sh --purge    # 连同配置、程序、防火墙规则一并删除
set -euo pipefail

INSTALL_DIR="/opt/mihomo"
PURGE=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --purge) PURGE=1; shift ;;
    -d) INSTALL_DIR="$2"; shift 2 ;;
    *) echo "未知参数: $1"; exit 1 ;;
  esac
done

if [[ $EUID -ne 0 ]]; then
  echo "请用 root 运行"
  exit 1
fi

echo "[1/3] 停止并移除 systemd 服务"
systemctl disable --now mihomo-proxy >/dev/null 2>&1 || true
rm -f /etc/systemd/system/mihomo-proxy.service
systemctl daemon-reload
echo "  已移除 mihomo-proxy.service"

if [[ $PURGE -eq 1 ]]; then
  echo "[2/3] 清理防火墙规则"
  if command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
    for p in 7890 9090; do firewall-cmd --permanent --remove-port=${p}/tcp >/dev/null 2>&1 || true; done
    firewall-cmd --reload >/dev/null 2>&1 || true
  elif command -v ufw >/dev/null 2>&1; then
    ufw status 2>/dev/null | awk '/7890\/tcp|9090\/tcp/ {print $1}' | while read -r r; do ufw --force delete "$r" >/dev/null 2>&1 || true; done
  fi
  echo "  已清理（iptables 规则请按需手动移除）"

  echo "[3/3] 删除程序与配置"
  if [[ -d "$INSTALL_DIR" ]]; then
    pkill -f "$INSTALL_DIR/mihomo" >/dev/null 2>&1 || true
    rm -rf "$INSTALL_DIR"
    echo "  已删除 $INSTALL_DIR"
  fi
else
  echo "[2/3] 配置与程序保留在 $INSTALL_DIR（如需删除请加 --purge）"
fi
echo "卸载完成。"
