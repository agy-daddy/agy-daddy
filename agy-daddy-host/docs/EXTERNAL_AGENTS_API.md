# 多 Agent 连接底座（`host.agents`）开发指南

`@agy-daddy/host` 提供统一的外部 Agent 连接底座（`host.agents` / `ExternalAgentManager`），允许插件注册外部 Agent 运行时（adapter），并由宿主统一托管子进程生命周期、超时、取消、清理以及右侧边栏「外部 Agent」面板。

---

## 1. 核心能力与安全边界

- **最小权限模型（`agents:adapter`）**：
  - 信任等级策略：`T0: auto`、`T1: warn-auto`、`T2: confirm`。
  - 未授予 `agents:adapter` 权限的插件调用 `host.agents.registerAdapter(...)` 或相关 Worker IPC 时，将被宿主以 `PERMISSION_DENIED` 拒绝。
  - T1 社区插件只需申请 `agents:adapter`，**无需**申请 `process:spawn` 或 `env:*`：子进程由宿主 `ExternalAgentManager` 代为派生并隔离进程组。
- **进程生命周期治理（零孤儿进程）**：
  - 宿主使用独立进程组（POSIX `detached: true` + `process.kill(-pid, ...)`）运行适配器子进程。
  - 发生**取消（cancel）**、**超时（timeout）**、**停止会话（stop）**、**插件卸载**或**宿主退出（`daemon.stop()`）**时，宿主自动向进程组发送 `SIGTERM` 并在宽限期后升级 `SIGKILL`，确保不留孤儿进程。
- **上下文交接与一键回填**：
  - 「外部 Agent」面板支持从当前 Antigravity 会话读取片段并由用户显式勾选（**默认全不勾选，不含全部历史**）。
  - 收到外部 Agent 流式输出后，可一键「回填到输入框」（`composer.editor`），由用户确认后再发送。
- **凭证安全**：
  - 不在插件代码、配置或日志中保存 API Key；所有错误与输出在记录前经过宿主 `redactor` 脱敏。

---

## 2. 清单声明（`agy-plugin.json`）

```json
{
  "schemaVersion": 1,
  "id": "community.my-agent",
  "publisher": "community",
  "version": "1.0.0",
  "engines": { "agyDaddy": "^1.2.0" },
  "main": "./src/node.js",
  "world": "isolated",
  "activationEvents": ["onStartup"],
  "permissions": ["agents:adapter"],
  "contributes": {
    "agents.adapters": [
      {
        "id": "my-agent",
        "displayName": { "zh-CN": "My Agent", "en": "My Agent" }
      }
    ]
  }
}
```

---

## 3. SDK 接口参考（`sdk/index.d.ts`）

```ts
host.agents.registerAdapter(def: ExternalAgentAdapterDefinition): Promise<ExternalAgentAdapterHandle> | ExternalAgentAdapterHandle
host.agents.unregisterAdapter(localId: string): Promise<boolean> | boolean
host.agents.listAdapters(): Promise<ExternalAgentAdapterSummary[]> | ExternalAgentAdapterSummary[]
```

### `ExternalAgentSessionContext`

宿主在调用 `startSession` / `sendMessage` / `cancelSession` / `stopSession` 时注入 `ctx`：

- `ctx.sessionId` / `ctx.adapterId` / `ctx.cwd` / `ctx.config`
- `ctx.signal.aborted`：当前会话是否已取消或超时
- `ctx.emit({ type: 'text' | 'thinking' | 'tool' | 'status' | 'error', text?, status?, code? })`：向宿主面板推送流式输出
- `ctx.spawn(command, args, { cwd?, env?, stdin?, onStdout?, onStderr?, onError?, onExit? })`：请求宿主托管派生外部 Agent CLI 子进程

### 运行环境检测与安装指引（`runtimeCheck` / `installGuide`）

适配器可在 `registerAdapter(def)` 中声明可选字段：

- `runtimeCheck: { command, configBinPathKey? }`：宿主在 `/host/agents/state` 与 `listAdapters()` 时自动检测目标命令是否存在（优先读取插件设置中的 `configBinPathKey`，再回退 `command` 并在 `PATH` 中查找可执行文件）。
- `installGuide: { title?, summary?, command?, steps?, docsUrl? }`：当检测结果为不可用时，「外部 Agent」面板会自动展示安装引导卡片、一键「复制安装命令」按钮、分步操作指引与「重新检测」按钮。

---

## 4. 参考实现与接入其他 Agent（Claude Code / Codex）

- 完整参考实现见 [`agy-daddy-plugin-pi-agent`](../../agy-daddy-plugin-pi-agent/README.md)。
- 接入 Claude Code / Codex 等 CLI 时，只需替换 `ctx.spawn(...)` 的命令参数（如 `claude -p --output-format stream-json` 或 `codex exec --json`）与行解析逻辑即可复用宿主面板、上下文交接、取消与超时清理能力。
