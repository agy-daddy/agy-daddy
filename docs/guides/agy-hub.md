# `agy --hub` WebUI 使用与插件兼容指南

`agy-daddy hub` 通过本地反向代理（`HubProxyServer`）与下行 SSE 控制流（`HubProxyInjector`），在不修改 `agy --hub`（JetskiWeb，`lsVersion >= 2.41.1`）本体的前提下，将 `T0` 官方插件注入到浏览器 WebUI 中运行。

---

## 1. 快速启动

### 方式一：托管启动（推荐）

由 `agy-daddy` 自动拉起 `agy --hub`，捕获输出中的 `#t=<bootstrapToken>` 并打开反代页面：

```bash
agy-daddy hub
```

常用参数：
- `--hub-port <port>`：指定上游 `agy --hub` 端口（默认 `4400`）
- `--port <proxyPort>`：指定本地反代监听端口（默认 `0`，随机分配）
- `--no-open`：仅启动反代并打印 URL，不自动打开浏览器
- `--json`：输出脱敏后的结构化 JSON 状态

### 方式二：附着到已运行的 `agy --hub`（`--attach`）

若本机已通过 `agy --hub --hub-port 4400` 启动实例，可使用附着模式：

```bash
agy-daddy hub --attach --hub-port 4400
```

> **鉴权说明**：为防止未鉴权请求泄露凭据，反代不会对 `GET /` 直接回吐 `csrfToken`。在 `--attach` 模式下，请将 `agy --hub` 启动输出中的 `#t=<bootstrapToken>` 粘贴到反代地址后访问（例如 `http://127.0.0.1:<proxyPort>/#t=<bootstrapToken>`），前端会自动完成 `POST /auth` 换取会话 cookie 与 `sessionToken`。

### 代理环境变量说明（`agy-daddy.proxy`）

`agy --hub` 为纯 CLI 进程，没有 Electron 启动参数（如 `--proxy-server`）。如需配合代理网关或出站代理使用，请在启动 `agy --hub` 前通过标准环境变量配置：

```bash
HTTP_PROXY=http://127.0.0.1:18766 HTTPS_PROXY=http://127.0.0.1:18766 agy --hub
```

---

## 2. 安全边界（`T0` 注入 / `T1`、`T2` 跳过）

由于普通浏览器页面不具备 Electron/CDP 的 V8 `createIsolatedWorld` 隔离能力，反代注入模式采用同 Realm 闭包 + 私有 `pluginToken` + `CustomEvent` 隔离，并执行以下默认安全策略：

- **`T0` 插件**：允许在 Hub 模式下注入运行（仅可访问已授权的最小能力面与多 Origin 白名单 Bridge）。
- **`T1` / `T2` 插件**（如 `agy-daddy.design` 等含高风险宿主/外部渲染能力的插件）：**默认跳过注入**（标记 `hubSkipped: true`、`HUB_REQUIRES_ISOLATED_WORLD`），并在设置面板中给出提示，不放宽隔离边界。
- **纯 Node 插件**：不依赖前端 DOM 注入，通过 `~/.gemini/antigravity-cli/daemon/hub_<port>.json` 与 `product.v1.ConversationService/ListConversations` 直接与 `agy --hub` 后端协作。
- **绑定范围**：默认仅监听 `127.0.0.1` 回环地址，不对外网/LAN 暴露。

---

## 3. 23 个官方插件兼容矩阵（`agy --hub` / `lsVersion 2.41.1`）

| # | 插件 ID | 信任等级 | 形态 | Hub 模式状态 | 说明 / 原因 |
|---|---|---|---|---|---|
| 1 | `agy-daddy.proxy` | `T0` | 纯 Node | 可用 | 弃用观察期默认关闭；`agy --hub` 无 Electron 启动参数，需通过 `HTTP_PROXY`/`HTTPS_PROXY` 环境变量生效 |
| 2 | `agy-daddy.zh-cn` | `T0` | Node + Renderer | 可用 | 已适配 `>=2.41.0` `sidebar.conversationRows` 等锚点，实测 `2.41.1` `chat.thinkingTrigger` 命中 `[data-testid="worked-for-collapsible"]`，支持 10 语言切换与 CoT 翻译 |
| 3 | `agy-daddy.cli` | `T0` | Node + Renderer | 可用 | 已兼容 `~/.gemini/antigravity-cli/brain` 与 `ListConversations` 回退 |
| 4 | `agy-daddy.context` | `T0` | Node + Renderer | 可用 | 已兼容 `~/.gemini/antigravity-cli/brain` 与 `ListConversations` 回退 |
| 5 | `agy-daddy.usage` | `T0` | Node + Renderer | 可用 | 已兼容 `~/.gemini/antigravity-cli/{brain,conversations}` 与 `ListConversations` 回退 |
| 6 | `agy-daddy.chat-nav` | `T0` | Node + Renderer | 可用 | 已兼容 `~/.gemini/antigravity-cli/brain` 与 `ListConversations`（`session-batch.js` + `node.js`） |
| 7 | `agy-daddy.quota` | `T0` | Node + Renderer | 可用 | 使用 `GetAvailableModels` / `GetUserStatus` / `RetrieveUserQuotaSummary`（Hub 实测可用），无 Electron 依赖 |
| 8 | `agy-daddy.composer` | `T0` | Node + Renderer | 可用 | 已兼容 `~/.gemini/antigravity-cli/brain` 与 `ListConversations` 回退；`2.41.1` `chat.actionButtons` 已收紧至 `inline-permission-card` / `turn-cards-container`，不误命中设置弹窗按钮 |
| 9 | `agy-daddy.remote` | `T0` | Node + Renderer | 可用 | 已兼容 `~/.gemini/antigravity-cli/brain`（`mobile-workspace.js`）与 `ListConversations` |
| 10 | `agy-daddy.web` | `T0` | 纯 Node | 可用 | 已兼容 `~/.gemini/antigravity-cli/brain`（`workspace-service.js`）与 `ListConversations` |
| 11 | `agy-daddy.theme` | `T0` | Node + Renderer | 可用 | 纯 CSS/DOM 主题注入，无 Electron 或旧版 RPC 依赖 |
| 12 | `agy-daddy.design` | `T1` | 外部插件 | 跳过-T1 策略限制 | `trustLevel: T1`，Hub 无 `isolatedWorld` 时按安全策略默认跳过（`HUB_REQUIRES_ISOLATED_WORLD`） |
| 13 | `agy-daddy.pet` | `T0` | Node + Renderer | 部分可用-桌面浮窗降级 | 页面内宠物与状态监控可用（已补 `ListConversations` 回退）；不支持 `ui:desktop-overlay` 或非本机场景时原生桌面浮窗自动优雅降级隐藏，不报错 |
| 14 | `agy-daddy.sidebar` | `T0` | Node + Renderer | 可用 | 已适配 `>=2.41.0` `sidebar.root`（`div[role="navigation"][aria-label="Sidebar"]`）、`sidebar.conversationRows`、`composer.*` 与 `ListConversations` |
| 15 | `agy-daddy.viewer` | `T0` | Node + Renderer | 部分可用-仅 File Viewer 打开态挂载 | 已移除过宽兜底并收紧 `takeover-controller.js` 仅认 `[data-side-panel-focus-scope]` 内显式 `File Viewer header`（不污染 `#root` 或 Review/Terminal 标题栏），已补 `workspace-roots.js` `ListConversations` 回退；`2.41.1` 自动化探测未触发文件打开态，`fileViewer.header` 仅在打开 File Viewer 时挂载 |
| 16 | `agy-daddy.customizations` | `T0` | Node + Renderer | 可用 | 已补齐 `core.js` `ListConversations` 回退，无 Electron 硬依赖 |
| 17 | `agy-daddy.approvals` | `T0` | Node + Renderer | 可用 | 基于 `HandleCascadeUserInteraction` 等标准 Connect-RPC，无 Electron 硬依赖 |
| 18 | `community.telegram-notifier` | `T1` | 纯 Node | 可用 | 纯 Node 插件（无前端注入），已在 Stage 1 补齐 `ListConversations` 兼容 |
| 19 | `community.pi-agent` | `T1` | 纯 Node | 可用 | 纯 Node 外部 Agent 适配器，不依赖前端注入 |
| 20 | `agy-daddy.github` | `T0` | Node + Renderer | 可用 | 基于 GitHub API 与本地 Git CLI，无 Electron 或旧版 RPC 硬依赖 |
| 21 | `agy-daddy.lifecycle` | `T0` | Node + Renderer | 可用 | 基于工作区 Git/状态总线与标准 RPC，无 Electron 硬依赖 |
| 22 | `community.codex-agent` | `T1` | 纯 Node | 可用 | 纯 Node 外部 Agent 适配器，不依赖前端注入 |
| 23 | `community.claude-code-agent` | `T1` | 纯 Node | 可用 | 纯 Node 外部 Agent 适配器，不依赖前端注入 |
