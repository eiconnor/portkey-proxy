# Portkey — 浏览器代理切换 + 无感节点盒

把「浏览器代理切换」和「24 小时常开的代理节点盒」打包成一套开箱即用的私有代理方案：浏览器插件负责**决定哪些流量走代理**，节点盒负责**订阅管理与协议转发**，两者通过 mihomo 管理 API 联动。

> 一句话定位：SwitchyOmega 的日常体验 + metacubexd 的节点管理 + 一键部署的无感后端，合而为一。

## 功能特性

**浏览器插件（Manifest V3）**
- 三种代理模式：全局代理 / 智能域名规则 / 关闭，图标三色直观显示
- 当前网站一键加入/移出智能规则
- 出口节点面板：实时延迟测速（全节点真实发包）、按快到慢排序、一键切换
- 代理认证静默提交：账号密码在插件里填写，浏览器不再弹登录框
- 控制台：实时速度曲线、活动连接列表（目标/出口节点/流量、单条或批量断开）、订阅管理（流量条、立即更新、换订阅命令）

**节点盒（Windows / Linux 一键安装）**
- 安装脚本自动完成：主程序、配置生成、随机认证凭据、开机自启、防火墙放行
- 订阅自动更新（每 6 小时），支持 Clash YAML 与 base64 节点列表两种格式
- 多订阅合并为同一节点池
- 自动选择延迟最低节点，也可手动固定
- 纯后台运行，无窗口、无托盘，对宿主机网络零侵入

## 架构

```mermaid
flowchart LR
    B[浏览器流量] -->|PAC 规则| E[浏览器插件<br/>代理模式 / 规则 / 面板]
    E -->|HTTP 代理 :7890<br/>账号认证| C[节点盒 mihomo<br/>Win / Linux 常开]
    E -.->|管理 API :9090<br/>密钥认证| C
    C -->|vmess / hysteria2 …<br/>加密隧道| N[订阅节点<br/>日本 / 新加坡 / 香港 …]
    C -->|每 6 小时| S[机场订阅源]
```

- **插件 → 节点盒 7890**：普通 HTTP 代理出口，PAC 决定哪些流量进来
- **插件 → 节点盒 9090**：mihomo 管理 API（节点切换、测速、连接、订阅）
- **节点盒 → 机场**：订阅拉取与加密隧道，浏览器侧完全无感知

## 快速开始

### 1. 部署节点盒

**Linux（Debian / Ubuntu / CentOS 等，需 systemd）**

```bash
sudo bash installer/linux/install.sh -u "你的订阅地址"
```

安装完成会输出：代理端口、认证凭据、管理接口密钥、内网 IP。多订阅合并用 `-u "订阅1,订阅2"`。

**Windows**

```cmd
installer\windows\install.cmd -SubscriptionUrl "你的订阅地址"
```

`.cmd` 包装会自动请求管理员权限并绕过 PowerShell 执行策略，也可直接双击运行。偏好裸调脚本时用：`powershell -NoProfile -ExecutionPolicy Bypass -File .\installer\windows\install.ps1 -SubscriptionUrl "..."`。自动生成随机认证凭据并注入订阅（与 Linux 侧一致）；如需多订阅等高级配置，可先自定义 `config\config.yaml` 再运行（此时无需参数）。脚本同目录有 mihomo.exe 则直接使用，否则自动下载。

**Docker（NAS / 服务器）**

```bash
cd docker
cp ../config/config.yaml ./config.yaml   # 填写订阅地址与随机凭据
docker compose up -d
```

镜像为社区构建的 mihomo（可替换为任意等价镜像），配置与 Win/Linux 共用同一模板；详见 [使用手册](usage.md)。

### 2. 安装浏览器插件

1. 打开 `chrome://extensions/`（Edge 用 `edge://extensions/`）
2. 打开右上角「开发者模式」
3. 点「加载已解压的扩展程序」，选择 `extension/` 目录

### 3. 配置插件

1. 点插件图标 → 右上角 ⚙ 设置
2. 「代理服务器」填写节点盒的内网 IP、端口 7890、以及安装时输出的认证凭据，保存为线路
3. 弹出面板选中该线路，切「智能规则」或「全局代理」

详细操作见 **[使用手册](docs/usage.md)**。安装前请务必阅读 **[安全说明](docs/security.md)**。

## 项目结构

```
portkey-proxy/
├── extension/            # 浏览器插件（MV3，原生 JS，无框架）
│   ├── manifest.json
│   ├── background.js     # PAC 代理下发、认证静默提交
│   ├── popup.*           # 弹出面板：模式/线路/节点/规则
│   ├── panel.*           # 控制台：速度/连接/订阅
│   └── options.*         # 设置页：线路与认证、规则、管理接口
├── installer/
│   ├── windows/          # install / uninstall / set-subscription / enable-remote-control (.ps1)
│   └── linux/            # install / uninstall / set-subscription (.sh)
├── docker/               # Docker 薄封装：compose.yaml + .gitignore
├── config/
│   └── config.yaml       # 节点盒配置模板（占位符需替换，三平台共用）
└── docs/
    ├── usage.md          # 使用手册
    └── security.md       # 安全说明（必读）
```

## 与同类项目的关系

本项目不重复造轮子，核心是**整合体验**：

| 层 | 现成项目 | 本项目的做法 |
|---|---|---|
| 浏览器代理切换 | SwitchyOmega | 自带，且打通节点管理 |
| 节点可视化面板 | metacubexd / yacd | 高频操作内置到插件控制台 |
| 桌面整合客户端 | Clash Verge / FlClash | 换成无感常开节点盒，插件即控制台 |
| 一键安装 | ShellClash / OpenClash | Win + Linux 双平台脚本 |

## 第三方组件

- [mihomo](https://github.com/MetaCubeX/mihomo)（GPL-3.0）：代理内核，由安装脚本按需下载，**不随本仓库分发**。本项目仅通过其 HTTP 管理 API 交互。

## 英文摘要

Portkey pairs a Manifest V3 browser extension (proxy mode switching, domain rules, node speed-testing, live connections, subscription management, silent proxy authentication) with a headless 24/7 proxy box powered by mihomo (one-click install for Windows and Linux, auto-updating subscriptions, auto node selection). The extension decides *which* traffic is proxied; the box handles protocols and subscriptions. See [docs/security.md](docs/security.md) before deploying — never expose the proxy/controller ports to the public internet.

## License

[MIT](LICENSE)
