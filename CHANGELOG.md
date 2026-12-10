# Changelog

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
- Windows：install / uninstall / set-subscription / enable-remote-control 脚本，计划任务开机自启、崩溃自恢复
- Linux：install / uninstall / set-subscription 脚本，systemd 服务、firewalld/ufw/iptables 自适配
- Docker：compose 薄封装（NAS / 服务器），与 Win/Linux 共用同一配置模板，可替换任意 mihomo 镜像
- 订阅自动更新（6 小时），支持 Clash YAML 与 base64 节点列表，多订阅合并
- 本地预置二进制离线安装回退（GitHub 下载失败时）

### 已知限制
- Windows 侧安装需先编辑 `config/config.yaml` 填入订阅与随机凭据（Linux 侧脚本自动生成）——计划下版本对齐
- MV3 服务进程懒启动存在启动竞速：浏览器启动后的首个代理请求可能漏掉静默认证（详见使用手册 FAQ 与安全说明）
