# 任务通知底座与开放通道接口（`host.notifications`）开发指南

`@agy-daddy/host` 提供统一的任务状态事件源与开放通知通道接口（`host.notifications`），内置 **Bark**、**Gotify** 与通用 **Webhook** 三个通道，并允许第三方插件通过标准 SDK 注册自定义通知通道（如 Telegram、企业微信、钉钉、飞书等）。

---

## 1. 核心架构

- **任务事件源（`TaskEventMonitor`）**：宿主机侧轮询 Antigravity LanguageServer RPC（`GetAllCascadeTrajectories` / `GetCascadeTrajectorySteps`），在首次启动建立基线后，仅对新增状态变化触发事件，防止重启补发历史消息。
- **隐私与最小载荷**：统一事件 `TaskNotificationEvent` 默认**不包含对话正文**，仅包含 `id`、`type`、`sessionId`、`title`、`timestamp`、可选短摘要 `summary` 与 `meta`。
- **凭证安全隔离**：标记为 `secret: true` 的配置字段（如 Bark `deviceKey`、Gotify `appToken`、Webhook `secret` / `headers`、插件自定义凭证）单独写入 `notifications-secrets.json`（POSIX `0o600`），不随设置接口返回前端，并在日志、诊断页与导出诊断包中统一脱敏为 `<REDACTED>`。
- **非阻塞与有限重试**：网络推送异步执行，内置请求使用超时控制（默认 `8000ms`）与有限重试（仅针对网络异常、超时、`429` 和 `5xx`），失败不会阻塞宿主或会话主流程。

---

## 2. 事件类型与载荷

### 2.1 支持的事件类型（`NotificationEventType`）

| 事件 ID | 含义 | 触发时机 |
|---|---|---|
| `turn_completed` | 回合结束 | 会话从运行态（`RUNNING` / `GENERATING`）回到空闲态（`IDLE`），或完成新回复后空闲 |
| `waiting_approval` | 等待审批 | 出现 `PENDING` / `WAITING` 步骤且 `requestedInteraction` 包含命令执行、文件权限、MCP 或浏览器操作审批 |
| `waiting_user_reply` | 等待用户回复 | 出现 `PENDING` / `WAITING` 的 `CORTEX_STEP_TYPE_ASK_QUESTION` 或用户提问交互 |
| `error` | 执行出错 | 会话状态进入 `ERROR` / `FAILED` 或出现新的 `CORTEX_STEP_TYPE_ERROR_MESSAGE` 步骤 |
| `test` | 测试通知 | 用户在设置页点击「发送测试通知」时触发 |

### 2.2 事件载荷结构（`TaskNotificationEvent`）

```ts
interface TaskNotificationEvent {
  id: string;
  type: 'turn_completed' | 'waiting_approval' | 'waiting_user_reply' | 'error' | 'test';
  sessionId: string;
  title: string;
  timestamp: string; // ISO-8601
  summary?: string;
  meta?: Record<string, unknown>;
}
```

宿主同时通过事件总线广播 `host.task.event` 主题（只读订阅），但通知通道插件推荐直接通过 `host.notifications.registerChannel(...)` 接收宿主统一调度、订阅过滤与测试入口。

---

## 3. 能力权限与清单声明

插件注册通知通道必须申请 `notifications:channel` 权限，且受宿主门禁（`agy-daddy-host/src/contracts/capability-policy.js`）强制校验：

- **T0（官方）**：`auto`
- **T1（社区已审）**：`warn-auto`
- **T2（未审核）**：`confirm`

若插件未授予 `notifications:channel`，调用 `host.notifications.registerChannel(...)` 将被宿主以 `PERMISSION_DENIED` 拒绝。

> **权限说明**：内置通道（Bark / Gotify / Webhook）的 HTTP 请求均由宿主守护进程代发，使用内置通道或仅注册通道能力无需申请 `net:outbound:*`。只有当通道插件自身在 `send()` 内直接调用外部 API（例如下方的 `https://api.telegram.org`）时，才需要在清单中额外声明对应的 `net:outbound:<host>` 权限。

在 `agy-plugin.json` 中声明示例：

```json
{
  "schemaVersion": 1,
  "id": "community.telegram-notifier",
  "publisher": "community",
  "version": "1.0.0",
  "displayName": {
    "zh-CN": "Telegram 通知通道",
    "en": "Telegram Notifier"
  },
  "engines": {
    "agyDaddy": "^1.2.0"
  },
  "main": "./src/node.js",
  "world": "isolated",
  "activationEvents": ["onStartup"],
  "permissions": [
    "notifications:channel",
    "net:outbound:api.telegram.org"
  ],
  "contributes": {
    "notifications.channels": [
      {
        "id": "telegram",
        "displayName": { "zh-CN": "Telegram Bot", "en": "Telegram Bot" }
      }
    ]
  }
}
```

---

## 4. SDK 接口参考

完整 TypeScript 类型定义见 [`sdk/index.d.ts`](../sdk/index.d.ts)：

```ts
host.notifications.registerChannel(def: NotificationChannelDefinition): Promise<NotificationChannelHandle> | NotificationChannelHandle
host.notifications.unregisterChannel(localId: string): Promise<boolean> | boolean
host.notifications.listChannels(): Promise<NotificationChannelSummary[]> | NotificationChannelSummary[]
host.notifications.getChannelConfig(localId: string): Promise<NotificationChannelConfigSnapshot> | NotificationChannelConfigSnapshot
host.notifications.onChannelConfigChange(
  localId: string,
  handler: (snapshot: NotificationChannelConfigSnapshot) => void
): Promise<() => void> | (() => void)
```

> `getChannelConfig` 与 `onChannelConfigChange` 严格按当前 `pluginId` 隔离，仅可读取与订阅本插件自身注册通道的配置与解密后凭证（需声明 `notifications:channel` 权限），适用于所有需要常驻连接或长轮询的 IM 通道插件。

### 4.1 `NotificationChannelDefinition`

- `id`（必填）：通道局部 ID（正则 `/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/`）。宿主自动映射为 `fullId = "${pluginId}:${id}"`。
- `displayName`（可选）：设置页展示名称。
- `description`（可选）：设置页通道说明。
- `configSchema`（必填）：声明设置页自动渲染的表单字段：
  - `fields[]`：`{ key, type: 'string' | 'number' | 'boolean' | 'enum' | 'textarea', label, secret?, required?, default?, placeholder?, description?, min?, max?, options? }`
  - 将凭证类字段（如 `botToken`、`webhookSecret`）标记为 `secret: true`，宿主会自动渲染密码框、存入隔离凭证文件并在日志与诊断报告中脱敏。
- `send(event, ctx)`（必填）：收到匹配的事件或测试请求时调用，`ctx.config` 为已合并默认值、普通配置与解密后凭证的完整配置对象；返回 `{ ok: true, statusCode?: number }` 或 `{ ok: false, error: string }`。
- `test(event, ctx)`（可选）：点击「发送测试通知」时优先调用；若省略则复用 `send(event, ctx)`。

---

## 5. 如何写一个通知通道插件（示例）

以下以一个最小 Telegram Bot 通知插件为例（供后续独立插件参考）：

```js
// src/node.js
'use strict';

let handle = null;

async function sendTelegramMessage(event, { config }) {
  const botToken = String(config.botToken || '').trim();
  const chatId = String(config.chatId || '').trim();
  if (!botToken || !chatId) {
    return { ok: false, error: '请配置 Bot Token 与 Chat ID' };
  }

  const text = [
    `[Agy-Daddy] ${event.type}`,
    `会话: ${event.title}`,
    event.summary ? `摘要: ${event.summary}` : '',
    `时间: ${event.timestamp}`
  ].filter(Boolean).join('\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text
      }),
      signal: controller.signal
    });
    if (!res.ok) {
      return { ok: false, statusCode: res.status, error: `Telegram HTTP ${res.status}` };
    }
    return { ok: true, statusCode: res.status };
  } catch (err) {
    // 注意：不要把包含 botToken 的 URL 或原始栈直接拼入错误消息
    return { ok: false, error: err?.name === 'AbortError' ? '请求超时' : '网络请求失败' };
  } finally {
    clearTimeout(timer);
  }
}

async function activate(host) {
  handle = await host.notifications.registerChannel({
    id: 'telegram',
    displayName: 'Telegram Bot',
    description: '通过 Telegram Bot API 推送任务状态通知。',
    configSchema: {
      fields: [
        {
          key: 'botToken',
          type: 'string',
          label: 'Bot Token',
          secret: true,
          required: true,
          placeholder: '123456:ABC-DEF...'
        },
        {
          key: 'chatId',
          type: 'string',
          label: 'Chat ID',
          required: true,
          placeholder: '例如 -1001234567890'
        }
      ]
    },
    send: sendTelegramMessage
  });
}

async function deactivate() {
  if (handle) {
    await handle.dispose();
    handle = null;
  }
}

module.exports = { activate, deactivate };
```

> **安全提醒**：通道插件若通过 `host.net.fetch` 或内置 `fetch` 请求外部 API，请勿将 `botToken`、API Key 等凭证写入日志或返回值 `error` 字段。

---

## 6. 内置通道说明

- **Bark**：向 `${serverUrl}/push` 发送 `POST application/json`，Body 为 `{ device_key, title, body, group, sound }`（不将 Key 拼入 URL 路径）。
- **Gotify**：向 `${serverUrl}/message` 发送 `POST application/json`，通过请求头 `X-Gotify-Key` 传递 Token，Body 为 `{ title, message, priority, extras }`。
- **Webhook**：向配置 URL 发送 `POST application/json`：
  - 支持自定义 `headers`（JSON 对象，存入凭证区）与 `template`（占位符 `{{id}}`, `{{type}}`, `{{typeLabel}}`, `{{sessionId}}`, `{{title}}`, `{{timestamp}}`, `{{summary}}`）。
  - 若配置了 `secret`，自动计算请求体的 HMAC-SHA256 写入 `X-Agy-Signature: sha256=<hex>`。

---

## 7. 本地 Mock 联调脚本

仓库内置零依赖本地 mock 服务，可用于在不向外部发送消息的情况下验证端到端通知链路：

```sh
node agy-daddy-host/scripts/mock-notify-server.js --port 18999
```

启动后可在「Agy-Daddy 设置 → 通知」中分别填入：
- **Bark**：`serverUrl = http://127.0.0.1:18999`，`deviceKey = mock-bark-key`
- **Gotify**：`serverUrl = http://127.0.0.1:18999`，`appToken = mock-gotify-token`
- **Webhook**：`url = http://127.0.0.1:18999/webhook`
