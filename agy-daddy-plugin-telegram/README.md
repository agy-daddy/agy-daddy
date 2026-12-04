# @agy-daddy/plugin-telegram

Agy-Daddy 官方开放通知通道生态的 **Telegram Bot 通知通道插件**（社区 `T1` 规范参考实现）。

本插件基于 `@agy-daddy/host` 提供的 `host.notifications.registerChannel` 开放 SDK 实现，在用户配置并启用后，将 Antigravity 会话状态事件（回合结束、等待审批、等待用户回复、执行出错、测试通知）通过 Telegram Bot API `sendMessage` 推送至指定聊天。

- **插件 ID**：`community.telegram-notifier`
- **npm 包名**：`@agy-daddy/plugin-telegram`
- **通道 ID**：`community.telegram-notifier:telegram`
- **信任等级**：`T1`（社区已审示例，运行于隔离 `isolated` Worker）
- **最小权限声明**：`notifications:channel`、`net:outbound:api.telegram.org`

---

## 隐私与安全声明（外网出站告知）

- **目标域名**：仅访问 `https://api.telegram.org`（`POST /bot<token>/sendMessage`）。
- **发送的数据内容**：仅包含**事件类型**（如 `回合结束 (turn_completed)`）、**会话标题**与**时间戳**（ISO-8601），**默认不包含任何对话正文、代码块或文件上下文**。
- **用途**：在 Antigravity 处于后台或长任务执行期间向你的 Telegram 账号/群组发送状态提醒。
- **凭据隔离**：`botToken` 字段在 `configSchema` 中标记为 `secret: true`，由宿主写入独立凭证文件 `notifications-secrets.json`（POSIX `0o600`），不随设置状态返回前端；插件报错与宿主日志/诊断页均对 Token 做脱敏处理。
- **默认关闭（Opt-in）**：安装后通道默认处于未启用状态，需在「设置 → 通知」中填写 `Bot Token` 与 `Chat ID` 并勾选「启用通道」后才会发送请求。

---

## 快速上手：配置 Telegram 通知

### 1. 在 Telegram 创建 Bot 并获取 `Bot Token`

1. 在 Telegram 中搜索并打开官方机器人 **[@BotFather](https://t.me/BotFather)**。
2. 发送命令 `/newbot`，按提示依次输入 Bot 的显示名称（如 `Agy Daddy Notifier`）和用户名（必须以 `bot` 结尾，如 `my_agy_notify_bot`）。
3. 创建成功后，`@BotFather` 会返回一段形如 `123456789:ABCdefGHIjklMNOpqrSTUvwxYZ` 的 HTTP API Token，即 **Bot Token**。
4. 先在 Telegram 中向你刚创建的 Bot 发送一条任意消息（如 `/start`），激活会话权限（Bot 不能主动给从未对话过的个人用户发消息）。

### 2. 获取目标 `Chat ID`

- **个人私聊**：向你的 Bot 发送 `/start` 后，在浏览器或终端访问：
  ```text
  https://api.telegram.org/bot<你的BotToken>/getUpdates
  ```
  在返回的 JSON 中找到 `result[0].message.chat.id`（正整数，如 `123456789`）。
- **群组 / 超级群组**：将 Bot 拉入目标群组并在群里发一条消息，同样查看 `getUpdates` 中的 `chat.id`（群组通常为负数，超级群组以 `-100` 开头，如 `-1001234567890`）。

### 3. 安装并在 Agy-Daddy 中配置

通过 CLI 安装或本地链接启用本插件：

```sh
# 方式 A：通过官方注册表短名安装（T1）
agy-daddy plugin install telegram

# 方式 B：本地源码目录安装/链接
agy-daddy plugin install ./agy-daddy-plugin-telegram --grant notifications:channel,net:outbound:api.telegram.org
```

重启或启动 Agy-Daddy 守护进程后，打开 **Agy-Daddy 设置 → 通知**：

1. 找到 **Telegram Bot（插件 · community.telegram-notifier）** 卡片。
2. 填入 **Bot Token** 与 **Chat ID**（可选勾选「静默推送」）。
3. 勾选 **启用通道**，点击 **保存配置**。
4. 点击 **发送测试通知**（走底座统一测试入口），确认 Telegram 收到 `[Agy-Daddy] 测试通知 (test)` 消息。

---

## 消息模板说明

插件默认仅发送最小状态载荷（不含对话正文）：

```text
[Agy-Daddy] 回合结束 (turn_completed)
会话: 修复登录超时问题
时间: 2026-12-04T01:30:00.000Z
```

---

## 如何仿照本插件接入其他 IM（WhatsApp / 企微 / 钉钉 / 飞书 / iMessage / 自建 Bot）

`@agy-daddy/host` 已经内置了任务状态轮询（`TaskEventMonitor`）、凭证隔离存储（`notifications-secrets.json`）、设置页表单渲染、日志脱敏与「发送测试通知」入口。接入任何第三方 IM 只需实现一个仅包含 `agy-plugin.json` 与 `src/node.js` 的独立插件：

### 1. 清单声明（`agy-plugin.json`）

- 保持 `"world": "isolated"` 与零第三方运行时依赖（`package.json` 无 `dependencies`）。
- 仅声明最小权限：
  - `"notifications:channel"`（注册通知通道必需）
  - `"net:outbound:<目标域名>"`（按实际 API 域名精确声明，禁止使用 `net:outbound:*`；例如企业微信声明 `net:outbound:qyapi.weixin.qq.com`，钉钉声明 `net:outbound:oapi.dingtalk.com`，飞书声明 `net:outbound:open.feishu.cn`）
- 在 `"contributes": { "notifications.channels": [{ "id": "<channelId>", "displayName": ... }] }` 中声明通道。

### 2. 注册通道与配置表单（`src/node.js`）

调用 `host.notifications.registerChannel(...)`：

- `id`：局部通道 ID（如 `'feishu'`、`'wecom'`、`'dingtalk'`），宿主自动映射为 `<pluginId>:<id>`。
- `configSchema.fields`：声明表单字段；**所有 Webhook Secret、App Secret、Access Token 必须标注 `secret: true`**，确保宿主将其存入 `notifications-secrets.json` 并在前端/日志/诊断页自动脱敏。
- `send(event, ctx)`：
  - 通过 `host.net.fetch(...)` 发起出站请求（受宿主 `net:outbound:<domain>` 白名单校验）。
  - 构造消息体时仅使用 `event.type`、`event.title`、`event.timestamp`（以及按需脱敏后的短字段），避免泄露对话正文。
  - 返回 `{ ok: true, statusCode }` 或 `{ ok: false, statusCode, error }`，注意不要把 Token 或完整带密钥 URL 拼进 `error` 或日志。
  - 设置合理的请求超时（如 `4000ms`）与有限重试（仅针对网络异常 / `429` / `5xx`，确保总耗时在宿主通道超时 `10000ms` 内）。
- `deactivate()`：调用 `await handle.dispose()` 注销通道，保证卸载无残留。

完整 SDK 接口定义与事件类型参见 [`agy-daddy-host/docs/NOTIFICATIONS_API.md`](../agy-daddy-host/docs/NOTIFICATIONS_API.md) 与 [`agy-daddy-host/sdk/index.d.ts`](../agy-daddy-host/sdk/index.d.ts)。
