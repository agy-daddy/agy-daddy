# @agy-daddy/plugin-telegram

Agy-Daddy 官方 **Telegram Bot 通道与双向对话插件**（社区 `T1` 隔离运行）。

本插件保留原有单向任务状态通知通道（`community.telegram-notifier:telegram`）完全兼容，同时提供**默认关闭（Opt-in）的双向 Telegram Bot 模式**：无需公网域名或 Webhook，通过 `getUpdates` 长轮询即可在 Telegram 中与本地 Antigravity 会话收发文本、传输图片/文件，并通过内联按钮直接审批工具调用。

- **插件 ID**：`community.telegram-notifier`
- **npm 包名**：`@agy-daddy/plugin-telegram`
- **通道 ID**：`community.telegram-notifier:telegram`
- **信任等级**：`T1`（运行于隔离 `isolated` Worker，零第三方运行时依赖）
- **最小权限声明**：`notifications:channel`、`net:outbound:api.telegram.org`、`rpc:read`、`rpc:write`（需用户确认授权）、`approvals:respond`（需用户确认授权）、`fs:plugin-data`、`fs:user-files`

---

## 隐私与安全声明（外网出站告知）

- **目标域名**：仅访问 `https://api.telegram.org`。
- **单向通知模式（默认）**：未开启「开启双向 Telegram Bot 对话」时，仅发送**事件类型**、**会话标题**与**时间戳**（ISO-8601），**不包含任何对话正文、代码块或文件上下文**。
- **双向 Bot 模式（Opt-in，默认关闭）**：开启后，你在 Telegram 发送的消息、模型回复正文、图片/文件及脱敏后的工具/写门禁审批摘要将经由 `https://api.telegram.org` 传输；并在插件权限中需要你明确确认授予 `rpc:write` 与 `approvals:respond` 高风险权限。
- **凭据隔离**：`botToken` 在插件 `settings.schema.json` 中标记为 `secret: true` 与 `writeOnly: true`，由宿主写入插件隔离设置文件（POSIX `0o600`），不随设置状态返回前端，且 `/get` 与附件回传禁止读取插件设置与状态文件；所有错误、日志与诊断输出强制脱敏为 `<REDACTED>`。
- **单用户白名单与路径边界**：非白名单 `chatId` / `userId` 消息与回调一律静默忽略；出站文件读取经 `realpath` 消解符号链接，严格限制在白名单工作区或插件数据目录内，并拦截 `.ssh`、`.aws`、`.gnupg`、`.env`、密钥文件等敏感路径。

---

## 快速上手

### 1. 在 Telegram 创建 Bot 并获取 `Bot Token`

1. 在 Telegram 中搜索并打开 **[@BotFather](https://t.me/BotFather)**。
2. 发送 `/newbot`，按提示设置名称和以 `bot` 结尾的用户名。
3. 复制返回的 `Bot Token`（形如 `123456789:ABCdefGHIjklMNOpqrSTUvwxYZ`）。
4. 向新创建的 Bot 发送一条 `/start` 激活对话。

### 2. 在「Telegram 机器人」插件中关联 Bot 与权限

打开 **Agy-Daddy 插件 → Telegram 机器人**：

1. 在 **机器人连接** 中填入 **Bot Token** 与 **默认 Chat ID**。
2. 如需开启双向对话：
   - 打开 **开启双向对话**。
   - 按需填写 **允许的 Chat ID** / **允许的用户 ID**（白名单）；若留空且未填默认 Chat ID，首个向 Bot 私聊发送 `/start` 的账号将完成单用户配对绑定。
   - 如需向 Telegram 回传工作区文件，可在 **允许读取目录** 中填写允许的绝对路径（多个用逗号分隔），或开启 **允许读取任意目录**（开启后可读取本机任意目录的普通文件，但仍硬拦截 `.ssh`/`.aws`/`.env`/密钥、插件与宿主配置文件及系统目录）。
   - 在插件权限中确认授权 **`rpc:write`** 与 **`approvals:respond`** 权限。

### 3. 在「设置 → 通知」中控制通知开关与事件

打开 **Agy-Daddy 设置 → 通知**，找到 **Telegram Bot** 通道：

1. 开启 **启用** 开关，勾选需要推送的通知事件（回合结束、等待审批、等待用户回复、执行出错），按需切换 **静音推送**。
2. 点击 **保存配置** 与 **发送测试通知** 验证连通性。
（旧版本已保存在通知配置中的 `Bot Token` / `Chat ID` / 白名单会在启动时自动迁移至插件设置，无需重复填写。）

---

## 双向 Bot 命令列表

| 命令 | 说明 |
|---|---|
| `/start` | 首次私聊配对绑定（仅未绑定且允许配对时生效） |
| `/help` | 查看命令帮助 |
| `/status` | 查看 Bot 运行状态、当前绑定会话与排队数量 |
| `/sessions` | 列出最近 Antigravity 会话（编号、状态、标题） |
| `/use <编号\|ID前缀>` | 切换当前绑定的会话 |
| `/new [标题]` | 新建会话并自动切换绑定 |
| `/stop` 或 `stop` | 中断当前运行并清空待发队列 |
| `/get <路径>` | 安全回传白名单目录内的文件或图片 |

- **流式回显**：优先使用 `sendMessageDraft` 实时推送预览；若不支持自动降级为 `sendMessage` + `editMessageText` 原地更新；超过 4096 字符自动按段落/代码块边界分段。
- **图片与文件**：支持入站 `photo` / `document`（含 `media_group_id` 合并）下载至 `fs:plugin-data` 隔离目录并转发到会话；回复中的 `[[telegram-attach: <路径>]]` 标记会自动剥离并安全回传对应文件（单回合上限 10 个）。
- **工具与写门禁审批**：接入 Host 统一 `ApprovalQueue`（`host:approval-requested@1` / `host:approval-resolved@1`）与原生工具审批双轨：推送脱敏风险摘要卡片，极高危动作（如 `force push`、推送 `main`/`master`、`git.push.rollback`、脏 Worktree 删除、CI 未绿 `github.mergePull`）强制两步二次确认；跨端处理、超时或取消后自动 `editMessageText` 清空内联按钮并标注结果，防止误点与重复通知。
