# 官方与注册表插件全景（`v1.2.0`）

Agy-Daddy 内置 **16 个官方 `T0` 插件**（其中 15 个 `defaultEnabled: true`，`agy-daddy.proxy` 降级为 `defaultEnabled: false` 弃用观察期，版本号 `1.2.0`）与 **3 个已审 `T1` 插件**（默认未启用，按需安装启用），并提供标准插件脚手架模板（`example.hello`）。

## 统一顶栏与遥测胶囊展示

![统一顶栏与配额 Popover](/screenshots/topbar-and-popover.png)

## 官方 `T0` 插件（15 个默认启用 + 1 个可选/弃用观察）

| 层级 | 插件 ID | npm 包名 | 核心功能与入口 |
|---|---|---|---|
| **Layer 1** | `agy-daddy.proxy` | `@agy-daddy/plugin-proxy` | *（可选 / 弃用观察期，`defaultEnabled: false`）* 本地固定转发网关（`127.0.0.1:18766`）；Antigravity v2.39+ 已原生支持系统代理，建议仅在无 TUN 单应用分流、SOCKS5 热切换或 Linux 场景手动启用 |
| **Layer 1** | `agy-daddy.zh-cn` | `@agy-daddy/plugin-zh-cn` | 10 语言界面全量词典与正则翻译（简/繁/日/韩/西/葡/法/俄/意/英）、无重启切换与零 Token 标题/思考翻译 |
| **Layer 1** | `agy-daddy.cli` | `@agy-daddy/plugin-cli` | 跨平台终端启动器与 Rex / WezTerm / tmux 多路复用器一键拉起（顶栏 `cli` 胶囊） |
| **Layer 2** | `agy-daddy.context` | `@agy-daddy/plugin-context` | 上下文窗口遥测、本对话累计 Token、实时生成速度与 240K/328K 悬崖预警（顶栏 / 输入框胶囊） |
| **Layer 2** | `agy-daddy.usage` | `@agy-daddy/plugin-usage` | 累计用量账本、API 参考费用折算、订阅套餐管理与 52 周多维度热力图（顶栏 `usage` 胶囊） |
| **Layer 2** | `agy-daddy.chat-nav` | `@agy-daddy/plugin-chat-nav` | 右侧悬浮轮次导航、对话全文/正则检索、多格式导出（MD/PNG/HTML/PDF）、批量归档与内联文件编辑器 |
| **Layer 2** | `agy-daddy.sidebar` | `@agy-daddy/plugin-sidebar` | 零侵入左侧边栏增强：项目分组、拖拽排序、Git 多 Worktree 子组聚合与会话沙盒强绑定 |
| **Layer 2** | `agy-daddy.viewer` | `@agy-daddy/plugin-viewer` | 本地 HTTP 206 全能文件检视台（音视频波形、虚拟化 CSV/TSV、SVG、字体）与右侧栏 Git Diff 审批 + GitHub 视图 |
| **Layer 2** | `agy-daddy.customizations` | `@agy-daddy/plugin-customizations` | 自定义项增强中心：统一管理全局与工作区 `.agents/` 下的 Skills、Rules、Hooks、MCP 与 20K Token 预算监控 |
| **Layer 3** | `agy-daddy.quota` | `@agy-daddy/plugin-quota` | 顶栏 Gemini / Claude 配额双池胶囊与 5h/周倒计时详情浮窗（顶栏 `quota` 胶囊） |
| **Layer 3** | `agy-daddy.composer` | `@agy-daddy/plugin-composer` | 快捷提示词栏、幽灵追问补全、提示词优化、Auto-Accept 与发送前密钥脱敏拦截 |
| **Layer 3** | `agy-daddy.theme` | `@agy-daddy/plugin-theme` | 独立视觉主题插件：默认零变动保持原生外观，支持光学预设、组件级样式自定义与可选动效余晖 |
| **Layer 4** | `agy-daddy.remote` | `@agy-daddy/plugin-remote` | 18765 手机远程 PWA 服务、四通道/Cloudflare 隧道、多浏览器隔离与顶栏扫码浮窗 |
| **Layer 4** | `agy-daddy.web` | `@agy-daddy/plugin-web` | 18767 本地 PC Web 桌面工作台：完整对话流、工作区文件树、Git Diff、Artifacts 与底座控制台 |
| **Layer 4** | `agy-daddy.pet` | `@agy-daddy/plugin-pet` | 系统级透明置顶与 PC-Web 同步伴侣宠：12 款 MIT 原创矢量主题、本地形象导入与 Token 流速联动 |
| **Layer 4** | `agy-daddy.lifecycle` | `@agy-daddy/plugin-lifecycle` | [项目全生命周期控制台](/zh/guide/lifecycle)：形态 A 抽屉三视图（泳道看板、零配置含 Milestone/依赖甘特图、单任务流水线）、Headless 并发与 `main` MCP 总控 |

### 核心官方插件实机场景

- **自定义项增强中心（`agy-daddy.customizations`）**：

![自定义项增强中心](/screenshots/customizations-center.png)

- **右侧栏 Git Diff 审批与 GitHub 视图（`agy-daddy.viewer`）**：

![右侧栏 Git Diff 审批](/screenshots/right-sidebar-git-review.png)

- **会话导航与发送前密钥脱敏（`agy-daddy.chat-nav` + `agy-daddy.composer`）**：

![会话导航与输入框增强](/screenshots/chat-nav-and-composer.png)

- **增强侧边栏与桌面伴侣宠（`agy-daddy.sidebar` + `agy-daddy.pet`）**：

![增强侧边栏与桌面伴侣宠](/screenshots/sidebar-and-pet.png)

---

## 已审 `T1` 插件（3 个注册表插件）

| 层级 | 插件 ID | 版本 | 包名 / 仓库 | 核心功能与入口 |
|---|---|---|---|---|
| **Layer 4** | `agy-daddy.design` | `0.2.0` | `agy-daddy/agy-plugin-design` | 本地优先的 Antigravity 可视化设计工作台（幻灯片、无限画布、设计系统、数据看板与动效），与 `<workspace>/.design/` 互通 |
| **Layer 4** | `community.telegram-notifier` | `1.2.0` | `@agy-daddy/plugin-telegram` | 社区 `T1` 通知通道参考实现（基于 `host.notifications`）：通过 Telegram Bot API 推送回合结束、审批等待与出错提醒 |
| **Layer 4** | `community.pi-agent` | `1.2.0` | `@agy-daddy/plugin-pi-agent` | 社区 `T1` 外部 Agent 参考实现（基于 `host.agents`）：接入本地 `pi` coding agent CLI 至右侧栏「外部 Agent」面板 |

![右侧栏外部 Agent](/screenshots/right-sidebar-external-agent.png)

---

## 插件脚手架模板

| 角色 | 插件 ID | npm 包名 | 说明 |
|---|---|---|---|
| **脚手架** | `example.hello` | `@agy-daddy/plugin-template` | 面向新贡献者与第三方开发者的最小 `isolated` 隔离世界插件模板（`1.2.0`） |
