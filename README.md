简体中文 | [English](./README.en.md) | [文档站 (中文)](https://agy-daddy.github.io/agy-daddy/zh/) | [Docs Site (EN)](https://agy-daddy.github.io/agy-daddy/)

# Agy-Daddy

**面向 Google Antigravity 桌面端的 100% 零改包（Zero-Patch）CDP 开放插件底座与官方插件生态**——不修改 `app.asar` 与二进制文件，一键解锁 10 语汉化、用量/额度监控、Hunk 级 Git Diff 审批、Discover 插件市场、PC Web 工作台与手机远程遥控。

<p align="center">
  <img src="./docs/assets/demo.gif" alt="Agy-Daddy 15 秒核心功能演示" width="840" />
</p>

---

## 解决的 6 个真实痛点

1. **改包补丁一升级就失效**：传统解包 `app.asar` 的方案每次 Antigravity 更新都会被覆盖或破坏签名；Agy-Daddy 仅通过外部 Chrome DevTools Protocol（`--remote-debugging-port=0`）挂载，客户端升级零破坏，停掉宿主即恢复原生状态。
2. **全英文界面与思考过程阅读吃力**：提供 10 种语言可逆界面汉化（`agy-daddy.zh-cn`），支持无重启切换与零 Token 标题/思考过程翻译，不污染代码块与对话内容。
3. **上下文悬崖与模型配额盲区**：顶栏实时显示当前上下文窗口、累计 Token、生成速率与 `240K / 328K` 缓存悬崖预警，并聚合 Gemini / Claude 双池配额与 5h/周重置倒计时。
4. **Agent 批量改代码难以逐块审阅**：右侧栏内置文件与 Hunk 级 Git Diff 审批中心（Accept / Revert + 自动恢复点），高危操作可经独立审批中心二次确认。
5. **离开电脑后无法盯任务或远程批准**：内置本地 PC Web 工作台（`127.0.0.1:18767`）与手机遥控 PWA（`18765`，默认关闭外网暴露，按需开启 Cloudflare Tunnel），随时查看进度并交互。
6. **担心第三方插件越权或泄露密钥**：所有 UI 扩展运行在 Chrome `isolated` 隔离世界与 Shadow DOM 中，插件进程受 Node `--permission` 沙箱与 `T0/T1/T2` 三层信任门禁约束，并附带发送前密钥脱敏拦截（`redactor`）与敏感能力审计日志（`audit`）。

---

## 复制这段话发给 Antigravity，让它自己装好

如果你已经在用 **Google Antigravity**（或其他支持终端的 AI Coding Agent），直接复制下面这段话发送给它，即可自动完成环境预检、安装与校验：

```text
请严格按照 https://raw.githubusercontent.com/agy-daddy/agy-daddy/main/docs/INSTALL_AGENT.md（或本地仓库 docs/INSTALL_AGENT.md）中的步骤，为我安装并校验 Agy-Daddy：
1. 先探测当前操作系统与 Node.js 版本；若无 Node.js >= 22.4.0，优先使用官方一键安装脚本（install.sh / install.ps1，会自动复用 Antigravity 内置 Electron 运行时，不需要 sudo）。
2. 安装完成后将 CLI 目录加入当前会话 PATH，运行 `agy-daddy doctor --json` 与 `agy-daddy plugin list` 核对安装结果。
3. 运行 `agy-daddy live`（或 `agy-daddy launcher`）启动底座并回报实际执行输出；如遇 macOS 未签名拦截或路径问题，按 INSTALL_AGENT.md 第 5 节排查。
```

> 给 Agent 执行的零歧义安装、校验、回滚与排障完整手册见：[`docs/INSTALL_AGENT.md`](./docs/INSTALL_AGENT.md)。

---

## 快速安装与下载

> **前置条件**：本机已安装 **Google Antigravity 桌面端**。

### 方式一：三平台启动包装器（免装 Node.js / npm，推荐）

下载即可运行，无需预先安装 Node.js 或 npm（自动复用 Antigravity 内置 Electron 运行时）：

| 平台 | 资产文件名 | 下载直链 |
|---|---|---|
| **macOS**（Universal 14+） | `agy-daddy-launcher-macos.dmg` | [下载 macOS DMG](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-launcher-macos.dmg) |
| **Windows**（x64 / ARM64） | `agy-daddy-launcher-windows-setup.exe` | [下载 Windows 安装程序](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-launcher-windows-setup.exe) |
| **Linux**（Debian / Ubuntu / Mint） | `agy-daddy-launcher-linux.deb` | [下载 Linux .deb](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-launcher-linux.deb) |
| **Linux**（Fedora / RHEL / openSUSE） | `agy-daddy-launcher-linux.rpm` | [下载 Linux .rpm](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-launcher-linux.rpm) |
| **Linux**（通用 x86_64） | `agy-daddy-launcher-linux.AppImage` | [下载 Linux AppImage](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-launcher-linux.AppImage) |
| **SHA-256 校验清单** | `agy-daddy-wrappers-sha256sums.txt` | [下载 SHA256SUMS](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-wrappers-sha256sums.txt) |

- **macOS**：打开 `.dmg` 并将 `Agy-Daddy Launcher.app` 拖入 **Applications（应用程序）**。若 Gatekeeper 拦截未签名包，请在应用程序中右键 →「打开」，或执行 `xattr -cr '/Applications/Agy-Daddy Launcher.app'`。
- **Windows**：运行 `agy-daddy-launcher-windows-setup.exe` 完成免管理员安装。若 SmartScreen 提示，点击「更多信息」→「仍要运行」；卸载可在「应用和功能」中完成。
- **Linux**：使用 `sudo apt install ./agy-daddy-launcher-linux.deb` 或 `sudo dnf install ./agy-daddy-launcher-linux.rpm` 安装后运行 `agy-daddy-launcher`；x86_64 也可使用 `.AppImage`。托盘功能需 Python 3 + PyGObject + GTK 3（`python3-gi`、`gir1.2-gtk-3.0`）。

### 方式二：一键脚本安装（免装 Node.js）

自动校验 SHA-512 完整性并默认安装 `@agy-daddy/host` 与核心 4 件套官方 `T0` 插件（`zh-cn` / `quota` / `context` / `remote`；其余官方插件可在 Discover 按需开启，或传 `--all` / `-All` 安装全部官方 `T0` 插件）：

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

# 2. 默认安装核心 4 件套官方 T0 插件（zh-cn / quota / context / remote）
agy-daddy plugin install --official

# 如需一次性安装全部 18 个官方 T0 插件：
# agy-daddy plugin install --official --all

# 3. 按需安装可选 T1 插件（示例）
agy-daddy plugin install community.pi-agent
agy-daddy plugin install community.telegram-notifier

# 4. 运行环境诊断并启动 CDP 热注入或系统托盘
agy-daddy doctor --json
agy-daddy live
agy-daddy launcher
```

> 更多安装参数、Discover 市场与卸载方式请参阅 [`docs/INSTALL_AGENT.md`](./docs/INSTALL_AGENT.md)、[`docs/guides/plugin-installation.zh-CN.md`](./docs/guides/plugin-installation.zh-CN.md) 与 [`SECURITY.md`](./SECURITY.md)。

---

## 生态同类项目对比（2026-12 核查）

| 项目 | 开源协议 | 接入机制 | 核心定位与覆盖能力 | 跨平台 & 安装门槛 | 各自优势与适用场景 |
|---|---|---|---|---|---|
| **[Agy-Daddy](https://github.com/agy-daddy/agy-daddy)** | MIT | 零改包 CDP + 沙盒插件宿主 | 全栈插件平台（18 个官方 `T0` 插件：10 语汉化、用量/额度、Git Diff 审查、审批/生命周期、Discover 市场、PC Web、手机遥控 PWA） | macOS / Windows / Linux；提供免 Node 启动器与一键脚本（macOS 暂未签名，需右键打开或 `xattr -cr`） | 适合希望一站式扩展、需要插件隔离/市场或手机远程审批的用户；首次默认仅装核心 4 件套（其余插件可在 Discover 按需开启，或 `--official --all` 全量安装） |
| **[agy-powertools](https://github.com/WhiteBr1ck/agy-powertools)** | MIT | 零改包 CDP + 只读本地数据库 | 界面汉化、类 Codex 紧凑排版、阶段汇报、上下文/缓存监控、会话分支、用量面板 | macOS / Windows / Linux；需 Node.js `>= 22.13` + 平台安装脚本 | 社区高星成熟方案，排版与本地用量面板体验成熟，适合偏好开箱即用增强套件的用户 |
| **[antigravity-context-viewer](https://github.com/elviscjn-cjn/antigravity-context-viewer)** | MIT | `plugin.json` + Sidecar + CDP 注入 | 上下文窗口/额度/TPS/热力图/费用监控、自动切模型、免改包 i18n、统一 CLI | 跨平台；支持官方插件格式与 CLI 集成 | 专注上下文与用量可观测性，指标细腻且支持官方插件分发格式，轻量无多余模块 |
| **[antigravity-langpack](https://github.com/CHANPAJN/antigravity-langpack)** | MIT | 零改包 CDP 守护进程 | 专注 15 种语言界面本地化（DOM 隔离不污染代码块），支持 AI 回复语言同步 | macOS / Windows / Linux；一行命令免 `sudo` 安装 | 极度轻巧、只做汉化一件事，不改变原有工作流与布局 |
| **[AntiGravity-AutoAccept](https://github.com/yazanbaker94/AntiGravity-AutoAccept)** | MIT | CDP（调试端口）+ DOM 监听 | 自动审批/接受 Agent 的文件编辑、终端命令与工具调用 | 需开启 `--remote-debugging-port=9333` 运行脚本 | 专注消除重复点击确认，极简单一用途 |

> 各项目定位不同（全栈插件平台 vs 轻量单一工具），按自身场景选择即可。

---

## 实机界面展示（`v1.2.0`）

以下截图均在 `terminal-mac` 虚拟 Mac 中基于 `agy-daddy` v1.2.0 实机拍摄并完成脱敏核查（详见 [`docs/assets/screenshots/MANIFEST.md`](./docs/assets/screenshots/MANIFEST.md)）。

| 统一顶栏与配额 Popover | 宿主内 Discover 插件市场 |
|:---:|:---:|
| [![统一顶栏与 Popover](./docs/assets/screenshots/topbar-and-popover.png)](./docs/assets/screenshots/topbar-and-popover.png)<br><sub>**统一顶栏与 Popover**：Shadow DOM 遥测胶囊与实时配额倒计时。</sub> | [![Discover 插件市场](./docs/assets/screenshots/discover-marketplace.png)](./docs/assets/screenshots/discover-marketplace.png)<br><sub>**Discover 插件市场**：按分类或信任等级（`T0`/`T1`/`T2`）筛选并一键管理。</sub> |
| **原生插件增强视图（20K 预算）** | **右侧栏：Git Diff 审批与 GitHub 视图** |
| [![原生插件增强视图](./docs/assets/screenshots/customizations-center.png)](./docs/assets/screenshots/customizations-center.png)<br><sub>**原生插件增强视图**：管理全局与工作区 `.agents/` Skills、Rules、Hooks、MCP 与 20K 预算。</sub> | [![右侧栏 Git Diff 审批](./docs/assets/screenshots/right-sidebar-git-review.png)](./docs/assets/screenshots/right-sidebar-git-review.png)<br><sub>**Git Diff 审批**：文件与 Hunk 级 Accept/Revert（自动保存恢复点）与 GitHub 视图。</sub> |
| **会话导航与发送前密钥脱敏** | **PC Web 工作台（`18767`） & 手机遥控 PWA（`18765`）** |
| [![会话导航与输入框增强](./docs/assets/screenshots/chat-nav-and-composer.png)](./docs/assets/screenshots/chat-nav-and-composer.png)<br><sub>**对话栏与输入框增强**：悬浮轮次导航、多格式导出与发送前密钥脱敏拦截。</sub> | [![PC Web 工作台](./docs/assets/screenshots/pc-web-workbench.png)](./docs/assets/screenshots/pc-web-workbench.png)<br><sub>**PC Web 工作台 & 移动端 PWA**：桌面浏览器三栏工作台与手机端远程协同。</sub> |

---

## 官方与注册表插件矩阵

以下清单已逐一核对 [`agy-daddy-registry/registry.json`](./agy-daddy-registry/registry.json)（当前共收录 **18 个官方 `T0` 插件**与 **5 个已审 `T1` 插件**）。

### 官方 `T0` 插件（4 个默认启用核心件套 + 14 个按需可选，版本号 `1.2.1`）

> 默认核心 4 件套（`defaultEnabled: true`）：`agy-daddy.zh-cn`、`agy-daddy.quota`、`agy-daddy.context`、`agy-daddy.remote`；其余 14 个官方插件默认按需在 Discover 开启，或运行 `agy-daddy plugin install --official --all` 一键全装（老用户升级不受影响）。

| 层级 | 插件 ID | npm 包名 | 核心功能与入口 |
|---|---|---|---|
| Layer 1 | `agy-daddy.proxy` | [`@agy-daddy/plugin-proxy`](./agy-daddy-plugin-proxy/README.md) | *（可选 / 弃用观察期，`defaultEnabled: false`）* 本地转发网关（`127.0.0.1:18766`）；Antigravity v2.39+ 已原生支持系统代理，仅建议无 TUN 单应用分流、SOCKS5 热切换或 Linux 场景启用 |
| Layer 1 | `agy-daddy.zh-cn` | [`@agy-daddy/plugin-zh-cn`](./agy-daddy-plugin-zh-cn/README.md) | 10 语言界面词典与正则翻译、无重启切换与零 Token 标题/思考翻译 |
| Layer 1 | `agy-daddy.cli` | [`@agy-daddy/plugin-cli`](./agy-daddy-plugin-cli/README.md) | 跨平台终端启动器与 Rex / WezTerm / tmux 多路复用器拉起（顶栏 `cli` 胶囊） |
| Layer 1 | `agy-daddy.approvals` | [`@agy-daddy/plugin-approvals`](./agy-daddy-plugin-approvals/README.md) | 桌面端高危操作审批中心：差异化高危详情卡片、防误触二次确认、多 Worktree 队列与快照回滚 |
| Layer 1 | `agy-daddy.github` | [`@agy-daddy/plugin-github`](./agy-daddy-plugin-github/README.md) | 按项目支持 `gh` CLI 与 PAT（钥匙串 / 环境变量）双模认证，提供 `github` v1 服务与合并门禁 |
| Layer 1 | `agy-daddy.lifecycle` | [`@agy-daddy/plugin-lifecycle`](./agy-daddy-plugin-lifecycle/README.md) | 串联 Issue/任务、Worktree 并行分支、Headless 调度、审批门禁与 PR/CI/发布的项目全生命周期控制台 |
| Layer 2 | `agy-daddy.context` | [`@agy-daddy/plugin-context`](./agy-daddy-plugin-context/README.md) | 上下文窗口遥测、累计 Token、实时速率与 240K/328K 悬崖预警（顶栏 / 输入框胶囊） |
| Layer 2 | `agy-daddy.usage` | [`@agy-daddy/plugin-usage`](./agy-daddy-plugin-usage/README.md) | 累计用量账本、API 参考费用折算、订阅套餐管理与 52 周热力图（顶栏 `usage` 胶囊） |
| Layer 2 | `agy-daddy.chat-nav` | [`@agy-daddy/plugin-chat-nav`](./agy-daddy-plugin-chat-nav/README.md) | 右侧悬浮轮次导航、全文/正则检索、多格式导出（MD/PNG/HTML/PDF）与内联文件编辑器 |
| Layer 2 | `agy-daddy.sidebar` | [`@agy-daddy/plugin-sidebar`](./agy-daddy-plugin-sidebar/README.md) | 零侵入左侧边栏增强：项目分组、拖拽排序、Git Worktree 子组与会话沙盒绑定 |
| Layer 2 | `agy-daddy.viewer` | [`@agy-daddy/plugin-viewer`](./agy-daddy-plugin-viewer/README.md) | 本地 HTTP 206 全能文件检视台（音视频波形、CSV/TSV、SVG、字体）与右侧栏 Git Diff 审批 |
| Layer 2 | `agy-daddy.customizations` | [`@agy-daddy/plugin-customizations`](./agy-daddy-plugin-customizations/README.md) | 原生插件增强视图：管理 `.agents/` Skills、Rules、Hooks、MCP 与 20K Token 预算监控 |
| Layer 3 | `agy-daddy.quota` | [`@agy-daddy/plugin-quota`](./agy-daddy-plugin-quota/README.md) | 顶栏 Gemini / Claude 配额双池胶囊与 5h/周重置倒计时详情浮窗 |
| Layer 3 | `agy-daddy.composer` | [`@agy-daddy/plugin-composer`](./agy-daddy-plugin-composer/README.md) | 快捷提示词栏、幽灵追问补全、提示词优化、Auto-Accept 与发送前密钥脱敏拦截 |
| Layer 3 | `agy-daddy.theme` | [`@agy-daddy/plugin-theme`](./agy-daddy-plugin-theme/README.md) | 视觉主题插件：默认零变动保持原生外观，支持光学预设、组件样式自定义与动效余晖 |
| Layer 4 | `agy-daddy.remote` | [`@agy-daddy/plugin-remote`](./agy-daddy-plugin-remote/README.md) | 18765 手机远程 PWA 服务、四通道 / Cloudflare 隧道、多浏览器隔离与顶栏扫码浮窗 |
| Layer 4 | `agy-daddy.web` | [`@agy-daddy/plugin-web`](./agy-daddy-plugin-web/README.md) | 18767 本地 PC Web 桌面工作台：完整对话流、工作区文件树、Git Diff 与底座控制台 |
| Layer 4 | `agy-daddy.pet` | [`@agy-daddy/plugin-pet`](./agy-daddy-plugin-pet/README.md) | 系统级透明置顶与 PC-Web 同步伴侣宠：12 款 MIT 矢量主题、自定义导入与 Token 流速联动 |

### 已审 `T1` 插件（5 个注册表插件，默认未启用）

| 层级 | 插件 ID | 版本 | 包名 / 仓库 | 核心功能与入口 |
|---|---|---|---|---|
| Layer 4 | `agy-daddy.design` | `0.2.0` | [`agy-daddy/agy-plugin-design`](https://github.com/agy-daddy/agy-plugin-design.git) | 本地优先的 Antigravity 可视化设计工作台（幻灯片、无限画布、设计系统、看板与动效），与 `<workspace>/.design/` 互通 |
| Layer 4 | `community.telegram-notifier` | `1.2.1` | [`@agy-daddy/plugin-telegram`](./agy-daddy-plugin-telegram/README.md) | 社区 `T1` 通知通道（基于 `host.notifications`）：通过 Telegram Bot API 推送回合结束、审批等待与出错提醒 |
| Layer 4 | `community.pi-agent` | `1.2.1` | [`@agy-daddy/plugin-pi-agent`](./agy-daddy-plugin-pi-agent/README.md) | 社区 `T1` 外部 Agent（基于 `host.agents`）：接入本地 `pi` coding agent CLI 至右侧栏「外部 Agent」面板 |
| Layer 4 | `community.codex-agent` | `1.2.1` | [`@agy-daddy/plugin-codex-agent`](./agy-daddy-plugin-codex-agent/README.md) | 社区 `T1` 外部 Agent：接入本机或 WSL 中的 OpenAI Codex CLI，支持 Worktree 隔离与零落盘交接 |
| Layer 4 | `community.claude-code-agent` | `1.2.1` | [`@agy-daddy/plugin-claude-code-agent`](./agy-daddy-plugin-claude-code-agent/README.md) | 社区 `T1` 外部 Agent：通过 ACP 桥接接入本机或 WSL 中的 Claude Code CLI 与脱敏认证探测 |

### 插件脚手架模板

| 角色 | 插件 ID | npm 包名 | 说明 |
|---|---|---|---|
| 脚手架 | `example.hello` | [`@agy-daddy/plugin-template`](./agy-daddy-plugin-template/README.md) | 面向新贡献者与第三方开发者的最小 `isolated` 隔离世界插件模板（`1.2.1`） |

---

## 系统架构与文档导航

详细的系统架构 Mermaid 图、四域事件总线、`isolated` 世界跨世界桥接及 `T0/T1/T2` 三层信任沙箱模型已迁移至文档站维护：

- **系统架构与三层信任模型**：[文档站在线阅读](https://agy-daddy.github.io/agy-daddy/zh/guide/overview) | [`docs-site/zh/guide/overview.md`](./docs-site/zh/guide/overview.md)（[English](./docs-site/guide/overview.md)）
- **AI Agent 自动安装手册**：[`docs/INSTALL_AGENT.md`](./docs/INSTALL_AGENT.md)
- **GitHub Pages 文档站**：[简体中文 (`https://agy-daddy.github.io/agy-daddy/zh/`)](https://agy-daddy.github.io/agy-daddy/zh/) | [English (`https://agy-daddy.github.io/agy-daddy/`)](https://agy-daddy.github.io/agy-daddy/)
- **安全边界与彻底卸载**：[`SECURITY.md`](./SECURITY.md)
- **协作开发与行为准则**：[贡献指南 (`.github/CONTRIBUTING.md`)](./.github/CONTRIBUTING.md) | [行为准则 (`.github/CODE_OF_CONDUCT.md`)](./.github/CODE_OF_CONDUCT.md)
- **本地源码验证**：在根目录运行 `npm run verify`（零第三方根依赖，需 Node.js `>= 22.4.0`）或 `npm run docs:build`

---

## 致谢与社区认可

- 感谢 **[LINUX DO](https://linux.do/)** 社区（`https://linux.do/`）对开源技术交流与真诚分享氛围的支持；Agy-Daddy 遵循完整开源、边界透明、不刷量引导的社区原则，欢迎在 LINUX DO 与 GitHub Discussions 交流使用反馈。

## 开源许可

本项目采用 **[MIT License](./LICENSE)** 开源。上游署名、净室排除边界与各包许可清单详见 [`agy-daddy-.github/LICENSE_AUDIT_zh.md`](./agy-daddy-.github/LICENSE_AUDIT_zh.md)（[English](./agy-daddy-.github/LICENSE_AUDIT.md)）。
