[English](../README.en.md) | [简体中文 (主 README)](../README.md) | [Docs Site (EN)](https://agy-daddy.github.io/agy-daddy/) | [文档站 (中文)](https://agy-daddy.github.io/agy-daddy/zh/)

# Agy-Daddy

面向 **Google Antigravity 桌面端**的 **100% 零改包 Chrome DevTools Protocol（CDP）**开放插件底座与官方插件生态单仓（Monorepo）。

Agy-Daddy 无需修改 `app.asar` 或任何应用二进制文件即可扩展 Antigravity。项目将纯净声明式微内核底座（`@agy-daddy/host`）、`isolated` 隔离世界插件生态、基于 SHA-512 信任注册表的宿主内 **Discover 插件市场**，以及自动化静态与夹具兼容门禁整合于同一仓库中。

---

## v1.2.0 核心亮点

- **100% 零改包 CDP 架构**：通过 Chrome DevTools Protocol 从外部非侵入式挂载，不修改 `app.asar` 或应用二进制文件，Antigravity 客户端版本升级零破坏风险。
- **免装 Node.js 开箱即用**：提供三平台启动包装器与一键安装脚本，自动复用 Antigravity 内置 Electron 运行时（`ELECTRON_RUN_AS_NODE=1`）完成 `@agy-daddy/host` 与官方插件部署。
- **15 个官方 `T0` 插件 + 3 个已审 `T1` 插件**：覆盖 4 层架构的全链路生产力矩阵——免重启代理网关、10 语言本地化、终端启动器、上下文与用量遥测、模型配额监控、对话导航与多格式导出、全能文件检视台与 Git Diff 审批、原生插件增强视图、输入框快捷操作与密钥脱敏、视觉主题、桌面伴侣宠、PC Web 工作台、移动端远程 PWA，以及 `T1` 插件（`agy-daddy.design`、`community.telegram-notifier`、`community.pi-agent`）。
- **宿主内 Discover 插件市场与三层信任治理（`T0`/`T1`/`T2`）**：支持在 Antigravity 内或通过 CLI 浏览、筛选、安装、升级、固定版本与审计插件，配合 `isolated` 隔离世界沙箱、Node `--permission` 权限沙箱与敏感能力审计日志。
- **v1.2.0 开放底座能力**：提供声明式 `rightSidebar.entries`、原生 `settingsPage.injections`、`host.notifications` 通知通道、发送前密钥脱敏 `redactor` 与 `audit`、`host.git` / `host.github` Hunk 级审批与自动恢复点，以及 `host.agents` 外接 CLI Agent 底座（`community.pi-agent`）。
- **PC Web + 手机 Remote PWA 双端协同**：既可在桌面浏览器使用完整 PC Web 工作台（`@agy-daddy/plugin-web`），也可通过手机 PWA（`@agy-daddy/plugin-remote`）结合 Cloudflare Tunnel 随时远程接管。

---

## 系统架构

```mermaid
flowchart TB
    subgraph Client["Google Antigravity 桌面端（零改包）"]
        MainWorld["渲染进程主世界<br/>（保持 app.asar 原样）"]
        IsoWorld["Chrome Isolated World 隔离世界<br/>（Shadow DOM 顶栏、Popover、右侧栏、设置页）"]
        MainWorld <-->|"__agy_xworld_<nonce>"| IsoWorld
    end

    subgraph Host["@agy-daddy/host（Node.js >= 22.4.0 / Electron Node）"]
        CDP["CDP 注入器与 RPC 白名单代理"]
        Bus["四域事件与服务总线"]
        Workers["隔离插件 Worker<br/>（Node --permission + 能力策略）"]
        Platform["v1.2.0 开放底座接口<br/>（git / github / notifications / redactor / audit / agents）"]
        CDP <--> Bus
        Bus <--> Workers
        Workers --> Platform
    end

    subgraph Surfaces["外部交互端与治理基础设施"]
        PCWeb["PC Web 工作台<br/>(127.0.0.1:18767)"]
        MobilePWA["移动端远程 PWA<br/>(18765 + Cloudflare Tunnel)"]
        Registry["agy-daddy-registry<br/>(SHA-512 + 15 锚点)"]
    end

    IsoWorld <-->|"CDP + 本地 Bridge"| CDP
    Bus <--> PCWeb
    Bus <--> MobilePWA
    Registry -.->|"信任等级与清单校验"| Workers
```

---

## v1.2.0 实机界面展示

以下截图均在 `terminal-mac` 虚拟 Mac 中基于 `agy-daddy` v1.2.0 实机拍摄并完成脱敏核查（详见 [`docs/assets/screenshots/MANIFEST.md`](../docs/assets/screenshots/MANIFEST.md)）。

| 统一顶栏与配额 Popover | 宿主内 Discover 插件市场 |
|:---:|:---:|
| [![统一顶栏与 Popover](../docs/assets/screenshots/topbar-and-popover.png)](../docs/assets/screenshots/topbar-and-popover.png)<br><sub>**统一顶栏与 Popover**：Shadow DOM 遥测胶囊（`usage`、`quota`、`cli`、`proxy`、`customizations`）与实时配额倒计时。</sub> | [![Discover 插件市场](../docs/assets/screenshots/discover-marketplace.png)](../docs/assets/screenshots/discover-marketplace.png)<br><sub>**Discover 插件市场**：浏览官方与社区源，按分类或信任等级（`T0`/`T1`/`T2`）筛选并一键安装管理。</sub> |
| **原生插件增强视图（20K 预算）** | **右侧栏：Git Diff 审批与 GitHub 视图** |
| [![原生插件增强视图](../docs/assets/screenshots/customizations-center.png)](../docs/assets/screenshots/customizations-center.png)<br><sub>**原生插件增强视图（`@agy-daddy/plugin-customizations`）**：统一管理全局与工作区 `.agents/` 下的 Skills、Rules、Hooks、MCP 与 20K 上下文预算。</sub> | [![右侧栏 Git Diff 审批](../docs/assets/screenshots/right-sidebar-git-review.png)](../docs/assets/screenshots/right-sidebar-git-review.png)<br><sub>**Git Diff 审批（`@agy-daddy/plugin-viewer`）**：文件与 Hunk 级 Accept/Revert（自动保存恢复点）及 GitHub Issue/PR 视图。</sub> |
| **右侧栏：外部 Agent（`pi-agent`）** | **原生设置中心与通知通道** |
| [![右侧栏外部 Agent](../docs/assets/screenshots/right-sidebar-external-agent.png)](../docs/assets/screenshots/right-sidebar-external-agent.png)<br><sub>**外部 Agent（`community.pi-agent`）**：通过 `host.agents` 接入本地 CLI Agent，支持环境检测、安装引导与上下文交接。</sub> | [![设置中心](../docs/assets/screenshots/settings-center.png)](../docs/assets/screenshots/settings-center.png)<br><sub>**原生设置中心融合**：在 Antigravity 设置弹窗内渲染声明式插件配置、通知通道开关与脱敏凭证存储。</sub> |
| **会话导航与发送前密钥脱敏** | **增强侧边栏与桌面伴侣宠** |
| [![会话导航与输入框增强](../docs/assets/screenshots/chat-nav-and-composer.png)](../docs/assets/screenshots/chat-nav-and-composer.png)<br><sub>**对话栏与输入框增强**：右侧悬浮轮次导航、多格式导出、快捷提示词与发送前密钥脱敏拦截弹窗。</sub> | [![增强侧边栏与桌面伴侣宠](../docs/assets/screenshots/sidebar-and-pet.png)](../docs/assets/screenshots/sidebar-and-pet.png)<br><sub>**侧边栏与伴侣宠**：工作区/Worktree 分组（`@agy-daddy/plugin-sidebar`）与 Token 流速联动伴侣宠（`@agy-daddy/plugin-pet`）。</sub> |
| **PC Web 工作台（`18767`）** | **移动端远程 PWA（`18765`）** |
| [![PC Web 工作台](../docs/assets/screenshots/pc-web-workbench.png)](../docs/assets/screenshots/pc-web-workbench.png)<br><sub>**PC Web 工作台（`@agy-daddy/plugin-web`）**：三栏浏览器工作台，集成实时对话、工作区文件树、Git Diff 与底座控制台。</sub> | [![移动端远程 PWA](../docs/assets/screenshots/mobile-remote-pwa.png)](../docs/assets/screenshots/mobile-remote-pwa.png)<br><sub>**移动端远程 PWA（`@agy-daddy/plugin-remote`）**：响应式移动端界面，支持 Git Worktree 切换、暂存提交与 Cloudflare Tunnel。</sub> |

---

## 快速安装与使用

> **前置条件**：本机已安装 **Google Antigravity 桌面端**。

### 方式一：三平台启动包装器（免装 Node.js / npm，推荐）

下载解压即可运行，无需预先安装 Node.js 或 npm。

| 平台 | 资产文件名 | 下载直链 |
|---|---|---|
| **macOS**（Universal 14+） | `agy-daddy-launcher-macos.dmg` | [下载 macOS DMG](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-launcher-macos.dmg) |
| **Windows**（x64 / ARM64） | `agy-daddy-launcher-windows-setup.exe` | [下载 Windows 安装程序](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-launcher-windows-setup.exe) |
| **Linux**（Debian / Ubuntu / Mint） | `agy-daddy-launcher-linux.deb` | [下载 Linux .deb](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-launcher-linux.deb) |
| **Linux**（Fedora / RHEL / openSUSE） | `agy-daddy-launcher-linux.rpm` | [下载 Linux .rpm](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-launcher-linux.rpm) |
| **Linux**（通用 x86_64） | `agy-daddy-launcher-linux.AppImage` | [下载 Linux AppImage](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-launcher-linux.AppImage) |
| **SHA-256 校验清单** | `agy-daddy-wrappers-sha256sums.txt` | [下载 SHA256SUMS](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-wrappers-sha256sums.txt) |

校验安装包完整性：

```sh
# macOS / Linux
shasum -a 256 -c agy-daddy-wrappers-sha256sums.txt

# Windows (PowerShell)
Get-FileHash .\agy-daddy-launcher-windows-setup.exe -Algorithm SHA256
```

- **macOS**：打开 `.dmg` 并将 `Agy-Daddy Launcher.app` 拖入 **Applications（应用程序）**。若 Gatekeeper 拦截未签名包，请在应用程序中右键 →「打开」，或执行 `xattr -cr '/Applications/Agy-Daddy Launcher.app'`。
- **Windows**：运行 `agy-daddy-launcher-windows-setup.exe` 完成免管理员安装（自动创建开始菜单与桌面快捷方式）。若 SmartScreen 提示，点击「更多信息」→「仍要运行」；卸载可在「应用和功能」中完成。
- **Linux**：使用 `sudo apt install ./agy-daddy-launcher-linux.deb` 或 `sudo dnf install ./agy-daddy-launcher-linux.rpm` 安装后运行 `agy-daddy-launcher`；x86_64 也可执行 `chmod +x agy-daddy-launcher-linux.AppImage && ./agy-daddy-launcher-linux.AppImage`（ARM64 Linux 可使用 `.deb` / `.rpm` 或下方一键脚本）。托盘功能需 Python 3 + PyGObject + GTK 3（如 `python3-gi`、`gir1.2-gtk-3.0`）。

### 方式二：一键脚本安装（免装 Node.js）

自动校验 SHA-512 完整性并安装 `@agy-daddy/host` 与全部 15 个官方 `T0` 插件：

```sh
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/agy-daddy/agy-daddy/main/scripts/install.sh | bash
```

```powershell
# Windows (PowerShell)
irm https://raw.githubusercontent.com/agy-daddy/agy-daddy/main/scripts/install.ps1 | iex
```

### 方式三：通过 npm / CLI 安装（Node.js `>= 22.4.0`）

```sh
# 1. 全局安装底座 CLI
npm install -g @agy-daddy/host

# 2. 一键安装全部 15 个官方 T0 插件
agy-daddy plugin install --official

# 3. 按需安装可选 T1 插件（示例）
agy-daddy plugin install community.pi-agent
agy-daddy plugin install community.telegram-notifier

# 4. 运行环境诊断并启动 CDP 热注入或系统托盘
agy-daddy doctor --json
agy-daddy live
agy-daddy launcher
```

关于 Discover 插件市场、Git/本地目录安装与权限审批的完整操作，请参阅 **[插件安装与管理指南](../docs/guides/plugin-installation.zh-CN.md)**。

---

## 核心日常用法

- **Discover 插件市场**：在 Antigravity 设置 → **Agy-Daddy** → **Discover** 浏览插件，或运行 `agy-daddy marketplace list` 按信任等级（`T0` / `T1` / `T2`）筛选安装。
- **PC Web 与手机远程协同**：运行 `agy-daddy web` 打开本地 PC Web 工作台（`127.0.0.1:18767`）；运行 `agy-daddy remote` 查看手机远程 PWA 链接与配对二维码（`18765`，支持 Cloudflare Tunnel）。
- **发送前脱敏与能力审计**：运行 `agy-daddy redact "<text>" --json` 本地测试敏感信息检测与脱敏，运行 `agy-daddy audit list` / `agy-daddy audit stats` 查看插件敏感能力审计日志。
- **Git Diff 审批与外部 Agent**：在 Antigravity 右侧栏按文件或 Hunk 级接受/回退改动（自动保存恢复点），或切至「外部 Agent」面板（`community.pi-agent`）勾选片段交接给外部 CLI Agent。

---

## 官方与注册表插件矩阵（`v1.2.0`）

以下清单已逐一核对 [`agy-daddy-registry/registry.json`](../agy-daddy-registry/registry.json) 与各包 `package.json`。

### 官方 `T0` 插件（14 个默认启用 + 1 个可选/弃用观察，版本号 `1.2.0`）

| 层级 | 插件 ID | npm 包名 | 核心功能与入口 |
|---|---|---|---|
| Layer 1 | `agy-daddy.proxy` | [`@agy-daddy/plugin-proxy`](../agy-daddy-plugin-proxy/README.md) | *（可选 / 弃用观察期，`defaultEnabled: false`）* 本地固定转发网关（`127.0.0.1:18766`）；Antigravity v2.39+ 已原生支持系统代理，建议仅在无 TUN 单应用分流、SOCKS5 热切换或 Linux 场景手动启用 |
| Layer 1 | `agy-daddy.zh-cn` | [`@agy-daddy/plugin-zh-cn`](../agy-daddy-plugin-zh-cn/README.md) | 10 语言界面全量词典与正则翻译（简/繁/日/韩/西/葡/法/俄/意/英）、无重启切换与零 Token 标题/思考翻译 |
| Layer 1 | `agy-daddy.cli` | [`@agy-daddy/plugin-cli`](../agy-daddy-plugin-cli/README.md) | 跨平台终端启动器与 Rex / WezTerm / tmux 多路复用器一键拉起（顶栏 `cli` 胶囊） |
| Layer 2 | `agy-daddy.context` | [`@agy-daddy/plugin-context`](../agy-daddy-plugin-context/README.md) | 上下文窗口遥测、本对话累计 Token、实时生成速度与 240K/328K 悬崖预警（顶栏 / 输入框胶囊） |
| Layer 2 | `agy-daddy.usage` | [`@agy-daddy/plugin-usage`](../agy-daddy-plugin-usage/README.md) | 累计用量账本、API 参考费用折算、订阅套餐管理与 52 周多维度热力图（顶栏 `usage` 胶囊） |
| Layer 2 | `agy-daddy.chat-nav` | [`@agy-daddy/plugin-chat-nav`](../agy-daddy-plugin-chat-nav/README.md) | 右侧悬浮轮次导航、对话全文/正则检索、多格式导出（MD/PNG/HTML/PDF）、批量归档与内联文件编辑器 |
| Layer 2 | `agy-daddy.sidebar` | [`@agy-daddy/plugin-sidebar`](../agy-daddy-plugin-sidebar/README.md) | 零侵入左侧边栏增强：项目分组、拖拽排序、Git 多 Worktree 子组聚合与会话沙盒强绑定 |
| Layer 2 | `agy-daddy.viewer` | [`@agy-daddy/plugin-viewer`](../agy-daddy-plugin-viewer/README.md) | 本地 HTTP 206 全能文件检视台（音视频波形、虚拟化 CSV/TSV、SVG、字体）与右侧栏 Git Diff 审批 + GitHub 视图 |
| Layer 2 | `agy-daddy.customizations` | [`@agy-daddy/plugin-customizations`](../agy-daddy-plugin-customizations/README.md) | 原生插件增强视图：统一管理全局与工作区 `.agents/` 下的 Skills、Rules、Hooks、MCP 与 20K Token 预算监控 |
| Layer 3 | `agy-daddy.quota` | [`@agy-daddy/plugin-quota`](../agy-daddy-plugin-quota/README.md) | 顶栏 Gemini / Claude 配额双池胶囊与 5h/周倒计时详情浮窗（顶栏 `quota` 胶囊） |
| Layer 3 | `agy-daddy.composer` | [`@agy-daddy/plugin-composer`](../agy-daddy-plugin-composer/README.md) | 快捷提示词栏、幽灵追问补全、提示词优化、Auto-Accept 与发送前密钥脱敏拦截 |
| Layer 3 | `agy-daddy.theme` | [`@agy-daddy/plugin-theme`](../agy-daddy-plugin-theme/README.md) | 独立视觉主题插件：默认零变动保持原生外观，支持光学预设、组件级样式自定义与可选动效余晖 |
| Layer 4 | `agy-daddy.remote` | [`@agy-daddy/plugin-remote`](../agy-daddy-plugin-remote/README.md) | 18765 手机远程 PWA 服务、四通道/Cloudflare 隧道、多浏览器隔离与顶栏扫码浮窗 |
| Layer 4 | `agy-daddy.web` | [`@agy-daddy/plugin-web`](../agy-daddy-plugin-web/README.md) | 18767 本地 PC Web 桌面工作台：完整对话流、工作区文件树、Git Diff、Artifacts 与底座控制台 |
| Layer 4 | `agy-daddy.pet` | [`@agy-daddy/plugin-pet`](../agy-daddy-plugin-pet/README.md) | 系统级透明置顶与 PC-Web 同步伴侣宠：12 款 MIT 原创矢量主题、本地形象导入与 Token 流速联动 |

### 已审 `T1` 插件（3 个注册表插件，默认未启用）

| 层级 | 插件 ID | 版本 | 包名 / 仓库 | 核心功能与入口 |
|---|---|---|---|---|
| Layer 4 | `agy-daddy.design` | `0.2.0` | [`agy-daddy/agy-plugin-design`](https://github.com/agy-daddy/agy-plugin-design.git) | 本地优先的 Antigravity 可视化设计工作台（幻灯片、无限画布、设计系统、数据看板与动效），与 `<workspace>/.design/` 互通 |
| Layer 4 | `community.telegram-notifier` | `1.2.0` | [`@agy-daddy/plugin-telegram`](../agy-daddy-plugin-telegram/README.md) | 社区 `T1` 通知通道参考实现（基于 `host.notifications`）：通过 Telegram Bot API 推送回合结束、审批等待与出错提醒 |
| Layer 4 | `community.pi-agent` | `1.2.0` | [`@agy-daddy/plugin-pi-agent`](../agy-daddy-plugin-pi-agent/README.md) | 社区 `T1` 外部 Agent 参考实现（基于 `host.agents`）：接入本地 `pi` coding agent CLI 至右侧栏「外部 Agent」面板 |

### 插件脚手架模板

| 角色 | 插件 ID | npm 包名 | 说明 |
|---|---|---|---|
| 脚手架 | `example.hello` | [`@agy-daddy/plugin-template`](../agy-daddy-plugin-template/README.md) | 面向新贡献者与第三方开发者的最小 `isolated` 隔离世界插件模板（`1.2.0`） |

---

## 文档与开发指南导航

- **GitHub Pages 文档站**：[English (`https://agy-daddy.github.io/agy-daddy/`)](https://agy-daddy.github.io/agy-daddy/) | [简体中文 (`https://agy-daddy.github.io/agy-daddy/zh/`)](https://agy-daddy.github.io/agy-daddy/zh/)
- **插件安装与管理指南**：[`docs/guides/plugin-installation.zh-CN.md`](../docs/guides/plugin-installation.zh-CN.md)（[English](../docs/guides/plugin-installation.md)）
- **插件开发与 SDK 指南**：[`docs/guides/plugin-development.zh-CN.md`](../docs/guides/plugin-development.zh-CN.md)（[English](../docs/guides/plugin-development.md)）
- **协作开发指南**：[`docs/guides/contributing.zh-CN.md`](../docs/guides/contributing.zh-CN.md)（[English](../docs/guides/contributing.md)）与 [`CONTRIBUTING_zh.md`](./CONTRIBUTING_zh.md)（[English](./CONTRIBUTING.md)）
- **底座开放 API 文档**：[`agy-daddy-host/docs/`](../agy-daddy-host/docs/)（`RIGHT_SIDEBAR_API.md`、`SETTINGS_PAGE_API.md`、`NOTIFICATIONS_API.md`、`REDACTION_AND_AUDIT.md`、`GIT_AND_GITHUB_API.md`、`EXTERNAL_AGENTS_API.md`）
- **治理规范与发版工程**：[`agy-daddy-.github/`](./)（`REVIEW_CHECKLIST_zh.md`、`LICENSE_AUDIT_zh.md`、`CODE_OF_CONDUCT.md`）与 [`docs/release-engineering.zh-CN.md`](../docs/release-engineering.zh-CN.md)（[English](../docs/release-engineering.md)）

---

## 本地源码验证

仓库根目录及核心包保持零第三方运行依赖（`dependencies: {}`，需 Node.js `>= 22.4.0`），无需在根目录执行 `npm install`：

```sh
# 构建底座渲染层产物 + 运行全部 8 项静态/注册表门禁 + 全仓测试
npm run verify

# 分步执行
npm run build           # 构建 agy-daddy-host/dist/host-renderer.js
npm run verify:gates    # 运行全部 8 项静态、注册表与发版合规门禁
npm test                # 运行全仓所有包的单元测试与契约测试
npm run analyze         # 分析前端分包与 npm tarball 体积

# 本地联调 CLI
./agy-daddy-host/bin/agy-daddy dev link-all
./agy-daddy-host/bin/agy-daddy doctor --json
./agy-daddy-host/bin/agy-daddy dev smoke
```

---

## 开源许可

本项目采用 **MIT License** 开源。上游署名、净室排除边界与各包许可清单详见 [`LICENSE_AUDIT_zh.md`](./LICENSE_AUDIT_zh.md)。
