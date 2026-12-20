# Changelog

## 1.2.0 - 2026-12-20

### 新增
- 控制台新增「用量」标签页：成员模式直接查看本月配额/已用/剩余与部门池余量（数据源 Hub `/api/member/usage.json`），超停或部门池耗尽时醒目提示并提供「去成员门户提额」入口。
- 控制台新增「一键诊断」：逐项检查 mihomo 管理接口、Hub 配置链接、线路生效、用量配额、节点数据，输出 ✅/⚠️/❌ + 原因 + 建议，结果可复制；按钮带错误态红点，不自动弹窗。

## 1.1.1 - 2026-12-20

### 修复
- 出口节点延迟一直显示「超时」：非成员模式的 `refreshNodes()` 只读 mihomo `/proxies`，而 proxy-provider 节点**不在 `/proxies` 里**（只在 `/providers/proxies`），`delayOf` 取不到 history → 全为 0 → 恒「超时」；只有手点「测速」才正常、重开面板即丢。现改为并发读 `/proxies` 与 `/providers/proxies` 并合并 provider 节点（跳过非 HTTP 的 Compatible 伪 provider），不测速也显示真实延迟。

## v1.0.0 — 2026-12-10

首个开源版本，项目定名 **Portkey**。

### 浏览器插件（Manifest V3）
- 三种代理模式：全局 / 智能域名规则 / 关闭，图标三色状态
- 当前网站一键加入/移出规则；规则批量编辑与导入导出
- 多代理线路管理，弹出面板一键切换
- 出口节点面板：全节点实时测速与排序、自动/手动节点切换
- 代理认证静默提交（`webRequestAuthProvider`），支持认证处理器状态自检
- 控制台：实时速度曲线、活动连接列表（单条/批量断开）、订阅管理（流量条、立即更新、换订阅命令）
- 共享 API 层（api.js）统一管理接口访问

### 节点盒
- Windows：install / uninstall / set-subscription / enable-remote-control 脚本，计划任务开机自启、崩溃自恢复；install 自动注入订阅并生成随机认证凭据（与 Linux 对齐）；每个脚本配 `.cmd` 包装（自动提权 + 绕过执行策略，支持双击）
- Linux：install / uninstall / set-subscription 脚本，systemd 服务、firewalld/ufw/iptables 自适配
- Docker：compose 薄封装（NAS / 服务器），与 Win/Linux 共用同一配置模板，可替换任意 mihomo 镜像
- 订阅自动更新（6 小时），支持 Clash YAML 与 base64 节点列表，多订阅合并
- 本地预置二进制离线安装回退（GitHub 下载失败时）

### 已知限制
- MV3 服务进程懒启动存在启动竞速：浏览器启动后的首个代理请求可能漏掉静默认证（详见使用手册 FAQ 与安全说明）
