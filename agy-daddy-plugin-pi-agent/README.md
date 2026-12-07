# @agy-daddy/plugin-pi-agent

社区 **T1** 外部 Agent 参考实现插件：通过 `@agy-daddy/host` 的多 Agent 连接底座（`host.agents`）接入本机 `pi`（Pi Coding Agent CLI），在右侧边栏「外部 Agent」面板中提供流式输出、上下文交接、一键回填到输入框、取消与超时进程清理。

---

## 1. 前置条件

1. **本机已安装 `pi` CLI**：
   ```bash
   npm install -g @mariozechner/pi-coding-agent
   ```
   安装后确保终端中可执行 `pi --version`（或在插件设置 / 外部 Agent 面板中填写 `binPath` 绝对路径，也支持点击「浏览选择」定位可执行文件）。
2. **模型凭证由本机环境变量或 `pi` 自身配置提供**：
   - 本插件**不存储、不读取、不打印**任何 API Key。
   - 请在启动宿主前于系统环境变量或 `pi` 自有配置中完成鉴权。
3. **权限要求**：仅需声明 `"agents:adapter"`（无需 `process:spawn` 或 `env:*`），子进程由宿主 `ExternalAgentManager` 统一托管与清理。

---

## 2. 使用方式

1. 在 Agy-Daddy 设置页「插件管理」中启用 **Pi Agent 外部智能体**（`community.pi-agent`）。
2. 点击窗口右侧边栏的 **外部 Agent** 图标打开统一面板，在下拉框中选择 `Pi Coding Agent (community.pi-agent:pi)`。
3. （可选）点击「读取当前会话片段」，手动勾选需要交接的对话片段（默认不勾选任何历史）。
4. 输入任务并点击「发送任务」，即可实时查看流式输出；完成后点击「回填到输入框」将结果填入 Antigravity 输入框。
5. 运行中可随时点击「取消」或「停止会话」，宿主会自动终止对应子进程组。

---

## 3. 如何仿照本插件接入 Claude Code / Codex 等其他外部 Agent

任何外部 Agent CLI（例如 `claude` / `codex` / 自研 Agent）都可以按以下 3 步接入，无需改动宿主代码：

1. **清单声明（`agy-plugin.json`）**：
   - 设置 `"world": "isolated"` 与 `"permissions": ["agents:adapter"]`。
   - 在 `"contributes.agents.adapters"` 中声明适配器 `id` 与 `displayName`。
2. **注册适配器（`src/node.js`）**：
   ```js
   function activate(host) {
     const active = new Map();
     const handle = host.agents.registerAdapter({
       id: 'claude-code', // 或 'codex'
       displayName: { 'zh-CN': 'Claude Code', en: 'Claude Code' },
       capabilities: { streaming: true, cancel: true, contextHandoff: true },
       async sendMessage(ctx, input) {
         // 示例（Claude Code）: claude -p --output-format stream-json <prompt>
         // 示例（Codex）: codex exec --json <prompt>
         const proc = await ctx.spawn('claude', ['-p', '--output-format', 'stream-json', input.fullPrompt], {
           cwd: ctx.cwd,
           onStdout(chunk) {
             // 解析 JSONL/文本流并推送到宿主面板
             ctx.emit({ type: 'text', text: parseChunk(chunk) });
           }
         });
         active.set(ctx.sessionId, proc);
         const res = await proc.wait();
         active.delete(ctx.sessionId);
         return res.code === 0 ? { ok: true } : { ok: false, error: `exit ${res.code}` };
       },
       async cancelSession(ctx) {
         await active.get(ctx.sessionId)?.kill('SIGTERM');
       }
     });
     return { dispose: () => handle.dispose() };
   }
   ```
3. **关键约定**：
   - 始终通过 `ctx.spawn(...)` 启动子进程，由宿主统一负责进程组回收、超时强杀与宿主退出清理，避免孤儿进程。
   - 不要在插件代码、配置或日志中写入或打印 API Key / Token。
