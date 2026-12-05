[English](./plugin-development.md) | 简体中文

# 插件开发与 SDK 指南

本指南系统介绍如何基于 `@agy-daddy/host` v1.2.0 开发、测试并提交运行在隔离沙箱中的插件。

---

## 1. 从脚手架模板快速起步

可基于 [`agy-daddy-plugin-template/`](../../agy-daddy-plugin-template/) 复制定制，或直接调用 `@agy-daddy/host/sdk` 导出的 `createPluginScaffold()` 生成：

```sh
node -e '
  const { createPluginScaffold } = require("./agy-daddy-host/sdk");
  createPluginScaffold("./my-agy-plugin", {
    id: "your-publisher.my-plugin",
    publisher: "your-publisher",
    displayName: "My Plugin"
  });
'
```

最小插件目录结构：

```text
my-agy-plugin/
├── agy-plugin.json        # 插件清单（world: "isolated"、permissions、contributes）
├── settings.schema.json   # 声明式配置项与动作按钮
├── package.json           # 零第三方运行依赖（"dependencies": {}）
├── src/
│   ├── node.js            # Node Worker 入口：activate(host) / deactivate()
│   └── renderer.js        # 隔离世界 UI 入口：mount(ctx)
└── test/
    └── plugin.test.js     # 基于 createMockHostHarness() 的契约测试
```

---

## 2. 清单规范（`agy-plugin.json`）与配置 Schema

### 2.1 清单约束

所有插件必须声明 `"world": "isolated"`，且**严禁**申请 `"page:main-world"` 或已废弃的 `"migrations"`：

```json
{
  "schemaVersion": 1,
  "id": "your-publisher.my-plugin",
  "publisher": "your-publisher",
  "version": "1.0.0",
  "license": "MIT",
  "displayName": { "en": "My Plugin", "zh-CN": "我的插件" },
  "description": { "en": "Example isolated plugin", "zh-CN": "示例隔离插件" },
  "engines": { "agyDaddy": "^1.2.0" },
  "main": "./src/node.js",
  "renderer": "./src/renderer.js",
  "world": "isolated",
  "activationEvents": ["onStartup"],
  "permissions": ["dom:write", "bridge:route"],
  "contributes": {
    "topbar.units": [],
    "rightSidebar.entries": [],
    "settingsPage.injections": [],
    "settings": { "schema": "./settings.schema.json" },
    "commands": []
  }
}
```

### 2.2 声明式配置（`settings.schema.json`）

- 涉及 Token、密码、API Key 的字段必须设置 `"secret": true` 与 `"writeOnly": true`，由底座通过 `redactWriteOnlySettings()` 对渲染层自动脱敏。
- 可通过 `actions` 声明按钮，直接在 Antigravity 设置弹窗中触发插件命令或 Bridge 路由。

---

## 3. Isolated-World 沙箱与能力权限策略

插件运行在两个严格隔离的执行域中：
1. **浏览器 `isolated` 隔离世界**（`src/renderer.js`）：零 `page:main-world` 权限、Shadow DOM 样式隔离，通过 `__agy_xworld_<nonce>` 跨世界通信。
2. **Node `--permission` Worker**（`src/node.js`）：由 [`agy-daddy-host/src/contracts/capability-policy.js`](../../agy-daddy-host/src/contracts/capability-policy.js) 强制校验，敏感调用自动记入 `logs/capability-audit.jsonl`。

### 能力权限与信任等级映射表（`CAPABILITY_POLICY_TABLE`）

| 能力 ID | 类别 / 访问 | `T0` | `T1` | `T2` | 作用范围与门禁方式 |
|---|---|---|---|---|---|
| `dom:read` | `dom` / `read` | `auto` | `auto` | `auto` | 在隔离渲染世界读取 DOM |
| `dom:write` | `dom` / `write` | `auto` | `auto` | `auto` | 在隔离渲染世界写入 DOM / Shadow DOM |
| `page:main-world` | `dom` / `control` | `auto` | `confirm` | `confirm` | 静态门禁禁止所有插件申请 |
| `rpc:read` | `rpc` / `read` | `auto` | `auto` | `auto` | 宿主 IPC `RPC_READ_ALLOWLIST` 白名单 |
| `rpc:write` | `rpc` / `write` | `auto` | `confirm` | `confirm` | 宿主 IPC `RPC_WRITE_ALLOWLIST` 白名单 |
| `bridge:route` | `bridge` / `write` | `auto` | `auto` | `auto` | 注册本地 Bridge 路由 |
| `fs:plugin-data` | `fs` / `write` | `auto` | `auto` | `auto` | 读写本插件数据目录（`Node --permission`） |
| `fs:brain-read` | `fs` / `read` | `auto` | `auto` | `auto` | 只读 `~/.gemini/antigravity/brain` 等目录 |
| `fs:user-files` | `fs` / `write` | `auto` | `warn-auto` | `confirm` | 读写工作区/用户文件（屏蔽 `.ssh`/`.aws` 等敏感路径） |
| `net:listen` | `net` / `control` | `auto` | `warn-auto` | `confirm` | 监听本地 `127.0.0.1` HTTP/WS 端口 |
| `net:outbound:*` | `net` / `write` | `auto` | `warn-auto` | `confirm` | 出站网络请求（可限定域名，如 `net:outbound:api.telegram.org`） |
| `process:spawn` | `process` / `exec` | `auto` | `confirm` | `confirm` | 派生本地子进程 |
| `host:launch-args` | `host` / `control` | `auto` | `confirm` | `confirm` | 影响 Antigravity 启动参数 |
| `host:control` | `host` / `control` | `auto` | `confirm` | `confirm` | 宿主生命周期与控制接口 |
| `native:install` | `native` / `write` | `auto` | `warn-auto` | `confirm` | 原生 Rules / Hooks / MCP 集成 |
| `ui:desktop-overlay` | `ui` / `write` | `auto` | `warn-auto` | `confirm` | 系统级透明置顶悬浮窗 |
| `notifications:channel` | `notifications` / `write` | `auto` | `warn-auto` | `confirm` | 注册外部通知通道（`host.notifications`） |
| `git:read` | `git` / `read` | `auto` | `warn-auto` | `confirm` | 读取 Git 状态、Diff 与恢复点（`host.git`） |
| `git:write` | `git` / `write` | `auto` | `confirm` | `confirm` | 按 Hunk/文件暂存或回退并留存恢复点（`host.git`） |
| `github:read` | `github` / `read` | `auto` | `warn-auto` | `confirm` | 复用本机 `gh` CLI 读取仓库/Issue/PR（`host.github`） |
| `github:write` | `github` / `write` | `auto` | `confirm` | `confirm` | 发表评论或提交 PR Review（`host.github`） |
| `agents:adapter` | `agents` / `write` | `auto` | `warn-auto` | `confirm` | 注册外部 CLI Agent 适配器（`host.agents`） |
| `env:*` | `env` / `read` | `auto` | `confirm` | `confirm` | 读取环境变量（自动过滤密钥与高危变量） |

---

## 4. 宿主生命周期与 v1.2.0 全量开放底座接口

```mermaid
sequenceDiagram
    participant R as 渲染层 (src/renderer.js)
    participant H as 宿主底座 (@agy-daddy/host)
    participant N as Node Worker (src/node.js)
    participant Ext as 外部 CLI / API

    H->>N: activate(host)
    N->>H: host.bridge.registerRoute / host.agents / host.notifications
    H->>R: mount(ctx)
    R->>H: ctx.rightSidebar.registerEntry / ctx.settingsPage.register
    R->>H: 发起 Bridge 或服务调用
    H->>H: 校验能力策略 + Redactor 脱敏 + 审计日志
    H->>N: 转发至隔离 Worker
    N->>Ext: 托管执行 (ctx.spawn / host.git / fetch)
    Ext-->>N: 流式输出 / 响应
    N-->>R: 脱敏事件 / 界面更新
```

完整 TypeScript 类型定义见 [`agy-daddy-host/sdk/index.d.ts`](../../agy-daddy-host/sdk/index.d.ts)。v1.2.0 全部开放接口规范索引如下：

| 开放能力 / 扩展面 | SDK 入口 | 权威开发文档 |
|---|---|---|
| **右侧边栏扩展入口** | `ctx.rightSidebar.registerEntry` / `contributes["rightSidebar.entries"]` | [`RIGHT_SIDEBAR_API.md`](../../agy-daddy-host/docs/RIGHT_SIDEBAR_API.md) |
| **原生设置页面注入** | `ctx.settingsPage.register` / `contributes["settingsPage.injections"]` | [`SETTINGS_PAGE_API.md`](../../agy-daddy-host/docs/SETTINGS_PAGE_API.md) |
| **任务通知开放通道** | `host.notifications.registerChannel`（`notifications:channel`） | [`NOTIFICATIONS_API.md`](../../agy-daddy-host/docs/NOTIFICATIONS_API.md) |
| **敏感信息脱敏与审计** | `require("@agy-daddy/host/sdk").redactor` 与 `host.audit` | [`REDACTION_AND_AUDIT.md`](../../agy-daddy-host/docs/REDACTION_AND_AUDIT.md) |
| **本地 Git 审批与 GitHub** | `host.git.*`（`git:read`/`git:write`）与 `host.github.*`（`github:read`/`github:write`） | [`GIT_AND_GITHUB_API.md`](../../agy-daddy-host/docs/GIT_AND_GITHUB_API.md) |
| **多 Agent 连接底座** | `host.agents.registerAdapter`（`agents:adapter`） | [`EXTERNAL_AGENTS_API.md`](../../agy-daddy-host/docs/EXTERNAL_AGENTS_API.md) |
| **其他扩展面设计** | 桌面伴侣宠、手机远程 PWA、PC Web 工作台 | [`DESKTOP_PET_DESIGN.md`](../../agy-daddy-host/docs/DESKTOP_PET_DESIGN.md)、[`MOBILE_REMOTE_DESIGN.md`](../../agy-daddy-host/docs/MOBILE_REMOTE_DESIGN.md)、[`WEB_HARNESS_DESIGN.md`](../../agy-daddy-host/docs/WEB_HARNESS_DESIGN.md) |

### 4.1 v1.2.0 典型插件参考实现

- **Git Diff 审批与 GitHub 右侧栏**（[`agy-daddy-plugin-viewer`](../../agy-daddy-plugin-viewer/README.md)）：结合 `ctx.rightSidebar`、`host.git` 与 `host.github` 实现按 Hunk 暂存/回退及自动恢复点：

[![右侧栏 Git Diff 审批](../assets/screenshots/right-sidebar-git-review.png)](../assets/screenshots/right-sidebar-git-review.png)

- **外接 CLI Agent 示例（`T1`）**（[`agy-daddy-plugin-pi-agent`](../../agy-daddy-plugin-pi-agent/README.md)）：仅需声明 `agents:adapter`（无需 `process:spawn` 或 `env:*`），通过 `runtimeCheck` + `installGuide` 提供环境检测与安装引导，并由 `host.agents` 统一托管子进程组与超时清理：

[![右侧栏外部 Agent](../assets/screenshots/right-sidebar-external-agent.png)](../assets/screenshots/right-sidebar-external-agent.png)

- **开放通知通道示例（`T1`）**（[`agy-daddy-plugin-telegram`](../../agy-daddy-plugin-telegram/README.md)）：仅声明 `notifications:channel` 与 `net:outbound:api.telegram.org`，默认仅发送事件类型与会话标题，不发送对话正文。

- **自定义项增强中心**（[`agy-daddy-plugin-customizations`](../../agy-daddy-plugin-customizations/README.md)）：结合 `ctx.settingsPage` 注入与完整管理页监控全局/工作区 `.agents/` 资产及 20K 预算：

[![自定义项增强中心](../assets/screenshots/customizations-center.png)](../assets/screenshots/customizations-center.png)

---

## 5. 本地调试、兼容门禁与注册表提交流程

### 5.1 本地联调与单元测试

```sh
# 将本地插件目录软链至本机宿主运行时
./agy-daddy-host/bin/agy-daddy plugin link /path/to/my-agy-plugin

# 运行无头冒烟检查与环境诊断
./agy-daddy-host/bin/agy-daddy dev smoke
./agy-daddy-host/bin/agy-daddy doctor --json

# 运行插件单元测试并校验零资源泄漏
AGY_DADDY_TEST_MODE=1 node --test test/*.test.js
```

单元测试请使用 `@agy-daddy/host/sdk` 提供的 `createMockHostHarness()`，并调用 `harness.assertCleanDispose(pluginId)` 确认 DOM、定时器、Observer 与总线监听器全部释放。

### 5.2 主题与兼容门禁

- **紫色主题门禁**：强调色统一使用 `var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa))`，严禁硬编码 `scripts/monorepo.js` 禁止的 9 个绿/天蓝/橙色值。
- **15 个具名 DOM 锚点**：优先使用 `agy-daddy-registry/anchors.json` 定义的标准锚点，避免脆弱选择器。
- **零第三方运行依赖**：`package.json` 中的 `"dependencies"` 必须为空。

### 5.3 提交至 `agy-daddy-registry`（`T1`）

1. 按 [`agy-daddy-.github/REVIEW_CHECKLIST_zh.md`](../../agy-daddy-.github/REVIEW_CHECKLIST_zh.md) 完成全部自查项，并准备 `LICENSE`（若复用上游词典/逻辑需附 `NOTICE`，详见 [`LICENSE_AUDIT_zh.md`](../../agy-daddy-.github/LICENSE_AUDIT_zh.md)）。
2. 计算 `agy-plugin.json` 的 SHA-512 摘要：
   ```sh
   node -e 'const fs=require("fs"),c=require("crypto");console.log("sha512-"+c.createHash("sha512").update(fs.readFileSync("agy-plugin.json")).digest("base64"));'
   ```
3. 向 [`agy-daddy-registry/registry.json`](../../agy-daddy-registry/registry.json) 提交 PR，补充插件元数据、`trustLevel: "T1"`、仓库/npm 包信息与 `manifestSha512`。
