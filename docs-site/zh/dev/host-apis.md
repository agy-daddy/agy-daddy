# v1.2.0 开放底座接口

`@agy-daddy/host` v1.2.0 向插件开放了完整的声明式 UI 槽位与 Node Worker 底座能力，内置权限校验、密钥脱敏与敏感能力审计。

## 底座生命周期

```mermaid
sequenceDiagram
    participant R as 渲染层 (src/renderer.js)
    participant H as 底座核心 (@agy-daddy/host)
    participant N as Node Worker (src/node.js)
    participant Ext as 外部 CLI / API

    H->>N: activate(host)
    N->>H: host.bridge.registerRoute / host.agents / host.notifications
    H->>R: mount(ctx)
    R->>H: ctx.rightSidebar.registerEntry / ctx.settingsPage.register
    R->>H: 发起 Bridge / 服务请求
    H->>H: 校验能力策略 + 密钥脱敏 + 写入审计日志
    H->>N: 派发至插件 Worker
    N->>Ext: 受控执行 (ctx.spawn / host.git / fetch)
    Ext-->>N: 流式事件 / 响应
    N-->>R: 脱敏后事件 / UI 刷新
```

## 全量开放接口索引

完整 TypeScript 契约位于 `agy-daddy-host/sdk/index.d.ts`，详细规范文档位于 `agy-daddy-host/docs/`：

| 开放能力 / 扩展面 | SDK 入口 | 权威规范文档 |
|---|---|---|
| **右侧栏入口** | `ctx.rightSidebar.registerEntry` / `contributes["rightSidebar.entries"]` | `agy-daddy-host/docs/RIGHT_SIDEBAR_API.md` |
| **原生设置页注入** | `ctx.settingsPage.register` / `contributes["settingsPage.injections"]` | `agy-daddy-host/docs/SETTINGS_PAGE_API.md` |
| **任务通知通道** | `host.notifications.registerChannel`（`notifications:channel`） | `agy-daddy-host/docs/NOTIFICATIONS_API.md` |
| **密钥脱敏与审计** | `require("@agy-daddy/host/sdk").redactor` 与 `host.audit` | `agy-daddy-host/docs/REDACTION_AND_AUDIT.md` |
| **本地 Git 与 GitHub** | `host.git.*`（`git:read`/`git:write`）与 `host.github.*`（`github:read`/`github:write`） | `agy-daddy-host/docs/GIT_AND_GITHUB_API.md` |
| **外接 Agent 适配器** | `host.agents.registerAdapter`（`agents:adapter`） | `agy-daddy-host/docs/EXTERNAL_AGENTS_API.md` |

## v1.2.0 典型插件参考实现

### 1. 右侧栏 Git Diff 与 GitHub（`agy-daddy-plugin-viewer`）

结合 `ctx.rightSidebar`、`host.git` 与 `host.github` 实现文件/Hunk 级 Accept/Revert（自动创建恢复点）：

![右侧栏 Git Diff 审批](/screenshots/right-sidebar-git-review.png)

### 2. 外接 CLI Agent（`community.pi-agent`，`T1`）

**仅需申请** `agents:adapter`（无需申请 `process:spawn` 或 `env:*`），通过 `runtimeCheck` 与 `installGuide` 提供环境检测与引导，进程组托管交由 `host.agents` 统一管理：

![右侧栏外部 Agent](/screenshots/right-sidebar-external-agent.png)

### 3. 通知通道（`community.telegram-notifier`，`T1`）

申请 `notifications:channel` 与 `net:outbound:api.telegram.org`，默认不在出站通知载荷中包含对话正文，防止隐私外泄。

### 4. 自定义项增强中心与 20K 预算（`agy-daddy-plugin-customizations`）

结合 `ctx.settingsPage` 注入与全页 `.agents/` 管理视图：

![自定义项增强中心](/screenshots/customizations-center.png)
