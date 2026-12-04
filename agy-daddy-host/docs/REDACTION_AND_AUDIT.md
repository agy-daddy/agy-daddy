# 敏感信息脱敏与能力审计底座（`redactor` / `audit`）开发指南

`@agy-daddy/host` 在宿主机层提供**纯本地**的敏感信息检测与脱敏 SDK（`detect` / `redact` / `redactObject` / `createRedactor`），并在宿主运行日志、诊断页 / Health Snapshot 与诊断包导出出口全面接入脱敏；同时提供本地能力审计日志（`CapabilityAuditLogger`），记录插件对敏感 capability（网络外发、文件读写、进程启动、RPC 写操作、宿主控制等）的调用并支持轮转与查询。

> **安全边界**：所有检测与脱敏均在本地内存同步完成，**不向任何外部服务发送文本**。

---

## 1. 脱敏 SDK API

### 1.1 引入方式

- **独立 Node 脚本 / 测试 / 插件 Node 端**：通过 `@agy-daddy/host/sdk` 直接引入：
  ```js
  const { detect, redact, redactObject, createRedactor } = require('@agy-daddy/host/sdk');
  ```
- **Node 插件运行时**：直接调用 `host.redactor`（无需额外依赖或 IPC）：
  - `host.redactor.detect(text, options)`
  - `host.redactor.redact(text, options)`
  - `host.redactor.redactObject(value, options)`
  - `host.redactor.registerRule(rule)`（插件停用时自动清理）
  - `host.redactor.listRules(options)`
  - `host.redactor.create(options)`
- **Isolated-World 渲染层插件**：直接调用 `ctx.redactor`（与 `host.redactor` 共享相同 API 形态与内置规则，同步本地执行，适合输入框发送前检测等低延迟场景；**注意**：渲染层默认仅加载内置规则，不会自动同步宿主机 `<stateDir>/redaction-rules.json` 的用户持久规则，如需额外规则可调用 `ctx.redactor.registerRule(...)`）：
  - `ctx.redactor.detect(text, options)`
  - `ctx.redactor.redact(text, options)`
  - `ctx.redactor.listRules(options)`
  - `ctx.redactor.registerRule(rule)`
  - `ctx.redactor.create(options)`

完整 TypeScript 类型声明见 [`sdk/index.d.ts`](../sdk/index.d.ts)。

---

### 1.2 `detect(text, options?)`

检测文本中的敏感信息，返回按位置升序排列且已解决重叠冲突的命中项数组 `RedactionMatch[]`（不回传明文秘钥，仅返回脱敏摘要 `matchPreview`）：

```ts
interface RedactionMatch {
  ruleId: string;                         // 命中规则 ID
  type: string;                           // 规则类型标识
  category: 'secret' | 'pii' | 'custom';  // 分类
  start: number;                          // 0-based 起始偏移（含）
  end: number;                            // 0-based 结束偏移（不含）
  length: number;                         // end - start
  confidence: 'high' | 'medium' | 'low';  // 置信度等级
  score: number;                          // 0..1 数值置信度
  matchPreview: string;                   // 脱敏后的简短预览（如 "sk-***789"）
}
```

### 1.3 `redact(text, options?)` & `redactObject(value, options?)`

- `redact(text, options?)`：按命中位置替换为掩码文本。
- `redactObject(value, options?)`：递归遍历对象与数组，对敏感字段名（如 `token`、`apiKey`、`password`、`secret`、`privateKey` 等）直接整值掩码，对其余字符串递归调用 `redact()`，内置循环引用保护。

常用 `options`（`RedactOptions`）：

| 字段 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `mode` | `'placeholder' \| 'typed' \| 'partial' \| 'mask' \| 'hash'` | `'placeholder'` | 掩码格式：`<REDACTED>` / `<REDACTED:type>` / `ab***yz` / `***` / `<REDACTED:fp_...>` |
| `placeholder` | `string` | `'<REDACTED>'` | `mode: 'placeholder'` 时的占位文本 |
| `replacement` | `string \| ((rule, raw) => string)` | — | 自定义替换字符串或回调函数 |
| `includePii` | `boolean` | `false` | 是否启用可选 PII 规则（`pii_email`、`pii_phone`） |
| `rules` | `RedactionRule[]` | `[]` | 额外追加或覆盖的自定义规则 |
| `disabledRules` | `string[]` | `[]` | 要禁用的规则 ID 列表 |
| `extraSecrets` | `string[]` | `[]` | 已知明文秘钥串列表（用于精准兜底替换） |
| `replaceBuiltins` | `boolean` | `false` | 为 `true` 时仅使用传入的 `rules` |

---

## 2. 内置规则与自定义扩展

### 2.1 内置规则一览

| Rule ID | 分类 | 默认启用 | 置信度 | 说明 |
|---|---|---|---|---|
| `private_key_block` | `secret` | 是 | `high` | PEM / OpenSSH / PKCS#8 私钥块（`-----BEGIN ... PRIVATE KEY-----`） |
| `anthropic_api_key` | `secret` | 是 | `high` | Anthropic API Key（`sk-ant-...`） |
| `openai_api_key` | `secret` | 是 | `high` | OpenAI API Key（`sk-proj-...` / `sk-svcacct-...` / `sk-...`） |
| `google_api_key` | `secret` | 是 | `high` | Google / Gemini API Key（`AIza...`） |
| `github_token` | `secret` | 是 | `high` | GitHub Token（`ghp_` / `gho_` / `ghu_` / `ghs_` / `ghr_` / `github_pat_`） |
| `aws_access_key` | `secret` | 是 | `high` | AWS Access Key ID（`AKIA...` / `ASIA...` 等） |
| `jwt` | `secret` | 是 | `high` | 三段式 JWT（`eyJ...eyJ...sig`） |
| `url_credentials` | `secret` | 是 | `high` | URL userinfo 凭证（`https://user:pass@host` 与 `https://token@host`） |
| `url_query_secret` | `secret` | 是 | `high` | URL Query 敏感参数（`token` / `api_key` / `secret` / `password` 等） |
| `bearer_token` | `secret` | 是 | `high` | `Authorization: Bearer <token>` |
| `generic_secret_assignment` | `secret` | 是 | `medium` | 通用 `key=` / `token=` / `secret=` / `password=` / `X-Gotify-Key:` 赋值（自动跳过布尔/占位值） |
| `pii_email` | `pii` | 否（需 `includePii: true`） | `medium` | 电子邮箱地址 |
| `pii_phone` | `pii` | 否（需 `includePii: true`） | `medium` | 中国大陆手机号及国际电话号 |

每条内置规则的命中与非命中样本均导出在 `sdk.BUILTIN_RULE_SAMPLES` 中。

### 2.2 规则格式与扩展方式

```ts
interface RedactionRule {
  id: string;                 // 唯一 ID，匹配 /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/
  type?: string;              // 命中类型，默认同 id
  category?: 'secret' | 'pii' | 'custom';
  confidence?: 'high' | 'medium' | 'low';
  score?: number;             // 0..1
  description?: string;
  pattern: RegExp | string;   // 正则或字符串（<=512 字符，自动补齐 g 标志，禁止空匹配、回溯引用、嵌套量词、相邻/大区间 {n,m} 重复量词、超过 6 个可变重复量词以及带量词的交替分组；按来源最多注册 32 条自定义规则；Node 宿主侧自定义正则在 V8 可中断 VM 上下文中执行并受单条 25ms 硬超时 + 单次调用 50ms 总预算保护，超时自动禁用并记审计）
  flags?: string;             // pattern 为字符串时的正则标志
  redactGroup?: number;       // 仅替换指定捕获组（如 1），保留 key= 前缀
  placeholder?: string;       // 默认替换占位
  overrideBuiltins?: boolean; // 显式允许覆盖同名内置规则（仅用户配置或独立 createRedactor 有效；插件共享注册禁止覆盖内置规则）
  requiresSubstring?: string; // 预检子串（用于大文本快速跳过）
  validator?: (matchedText: string, match: RegExpExecArray, fullText: string) => boolean;
}
```

#### 方式 A：插件内临时 / 实例扩展

```js
// 1. 通过 createRedactor 或 registerRule 扩展（插件停用时 host.redactor.registerRule 会自动回收）
const { createRedactor } = require('@agy-daddy/host/sdk');

const redactor = createRedactor({
  rules: [
    {
      id: 'corp_internal_token',
      category: 'secret',
      confidence: 'high',
      pattern: /\bcorp_tok_[a-z0-9]{16}\b/g
    }
  ]
});

const hits = redactor.detect('auth=corp_tok_0123456789abcdef');
const safe = redactor.redact('auth=corp_tok_0123456789abcdef', { mode: 'partial' });
console.log({ hits, safe });
```

#### 方式 B：用户持久规则配置（`<stateDir>/redaction-rules.json`）

用户可通过 CLI 管理持久化自定义规则（自动被宿主机日志、诊断页、审计日志及工作进程加载）：

```sh
# 添加自定义规则
agy-daddy redact rules add \
  --id internal_api_key \
  --pattern "MYCORP_[A-Z0-9]{16}" \
  --confidence high

# 查看当前生效规则
agy-daddy redact rules list --pii --json

# 删除规则
agy-daddy redact rules remove internal_api_key
```

---

## 3. 宿主机出口脱敏覆盖范围

宿主机以下出口已接入统一脱敏（并自动收集已知渠道密钥、市场源 Token、Bridge Token、GitHub Token 作为 `extraSecrets`）：

1. **宿主运行日志（`HostLogger`）**：写入 `<stateDir>/logs/host.log`（1MB 轮转、最多保留 5 个历史分卷、`0o600` 权限）及插件 worker `stdout`/`stderr` 转发日志前强制脱敏；更新审计日志 `logs/update-history.jsonl` 与通知日志同步使用统一脱敏器。
2. **Health Snapshot 与诊断页**：
   - `HostHealth.snapshot()`（`/host/health`）对 `lastError`、`lastErrorStack`、`fault.reason`、`lastRelaunch.reason`、`lastInjectError`、`upgradeEvents[].reason` 掩码已知格式密钥。
   - `daemon.getDiagnosticHealth()` / `GET /diagnostics/health` / `GET /diagnostics`（`diagnostics-page.js`）在此基础上进一步执行路径脱敏（`<HOME>` / `<USER>`）、URL 去参数及敏感字段掩码。
3. **诊断包导出与 CLI**：`POST /host/diagnostics/export`、`exportDiagnosticBundle()` 与 `agy-daddy doctor --bundle <file>` 导出前经过完整脱敏。

---

## 4. 插件敏感能力本地审计日志

### 4.1 记录范围

宿主机在能力边界处自动记录插件对以下敏感 capability 的使用（包含 `allowed`、`denied` 与 `failed` 结果）：

- **网络外发**（`net:outbound:*`）：插件调用 `host.net.fetch(...)`（含被策略拦截的 `NET_PERMISSION_DENIED`）。
- **文件读写**（`fs:plugin-data`、`fs:brain-read`、`fs:user-files`）：插件通过 `host.storage.writeJson` / `writeJsonAsync`、宿主机 `/host/plugins/fs-write-grants` 授权变更，以及 worker 内受包装的 `fs` API（`readFileSync`/`writeFileSync`/`appendFileSync`/`rmSync`/`unlinkSync`/`copyFileSync`/`openSync`、对应 callback 版、`createReadStream`/`createWriteStream`、`fs.promises.*`，排除插件自身源码目录读取）。
- **进程启动**（`process:spawn`）：worker 内调用 `child_process`（`spawn` / `spawnSync` / `exec` / `execSync` / `execFile` / `execFileSync` / `fork`），包含被 Node `--permission` 拦截的 `ERR_ACCESS_DENIED`。
- **RPC 写操作与越权访问**（`rpc:write` / `rpc:read`）：调用 `RPC_WRITE_ALLOWLIST` 方法或触发 `RPC_PERMISSION_DENIED` / `RPC_METHOD_BLOCKED`。
- **宿主控制、启动注入、通知通道、桌面覆盖层**（`host:control`、`host:launch-args`、`notifications:channel`、`ui:desktop-overlay`）。

> **审计安全边界说明**：`rpc:*`、`host:*`、`notifications:channel`、`ui:desktop-overlay` 与主进程内 `host.storage.*` 由宿主机进程直接记录，属权威宿主侧记录；而 worker 内的 `fs` / `net:outbound:*` / `process:spawn` 审计属于进程内 best-effort 自上报（不是防篡改取证记录，硬隔离边界由 Node `--permission` 与宿主机能力门禁保障）。宿主机仅接受 worker 通过统一 `audit-record` 通道上报 `fs:*`、`net:outbound:*` 与 `process:spawn` 类型，并对单个插件施加 `60 条 / 10 秒` 速率上限，防止刷盘挤掉真实记录。

### 4.2 日志路径、格式与轮转上限

- **存储路径**：`<stateDir>/logs/capability-audit.jsonl`
  - macOS 默认：`~/Library/Application Support/AgyDaddy/logs/capability-audit.jsonl`
  - Linux 默认：`${XDG_CONFIG_HOME:-~/.config}/agy-daddy/logs/capability-audit.jsonl`
  - Windows 默认：`%LOCALAPPDATA%\AgyDaddy\logs\capability-audit.jsonl`
- **文件权限**：POSIX 下创建为 `0o600`（仅当前用户可读写）。
- **轮转与上限**：单文件大小上限 **`1 MB`**（`1048576` 字节），达到上限后按 `.1.jsonl` → `.5.jsonl` 顺序滚动归档，最多保留 5 个历史分卷（总磁盘占用上限约 `6 MB`）。
- **强制脱敏**：每条记录的 `target`、`errorMessage` 与 `detail` 在落盘前均经过 `redactor` + `extraSecrets` 脱敏；若内容触发过脱敏，记录字段 `redacted` 为 `true`。

单行 JSONL 结构示例：

```json
{
  "id": "aud_1764810000000_a1b2c3",
  "timestamp": "2026-12-04T01:00:00.000Z",
  "pluginId": "third.sample-net",
  "trustLevel": "T2",
  "capability": "net:outbound:127.0.0.1",
  "category": "net",
  "action": "fetch",
  "target": "http://127.0.0.1:18999/v1/ingest?api_key=<REDACTED>",
  "outcome": "allowed",
  "statusCode": 200,
  "durationMs": 12,
  "errorCode": null,
  "errorMessage": null,
  "detail": { "method": "POST" },
  "redacted": true
}
```

### 4.3 查看与查询方式

#### 1) CLI 查看

```sh
# 查看最近 50 条审计日志
agy-daddy audit

# 按插件、能力或结果过滤（JSON 输出）
agy-daddy audit --plugin third.sample-net --category net --outcome allowed --limit 20 --json

# 查看审计统计与文件轮转占用
agy-daddy audit stats --json

# 查看已脱敏的宿主运行日志
agy-daddy logs --limit 50 --json

# 直接在 CLI 验证脱敏效果
agy-daddy redact --json "OPENAI=sk-proj-abcdefghijklmnopqrstuvwxyz0123456789"
```

#### 2) 宿主机 Bridge 接口（需 `X-AGY-Host-Token`）

- `POST /host/audit/logs`
  - 请求体 `{ pluginId?, capability?, category?, outcome?, since?, until?, limit?, offset? }` 返回分页审计记录（按时间倒序）。
  - 请求体 `{ stats: true }` 返回统计信息。
- `POST /host/logs`：读取宿主运行日志（`{ limit?, level?, source? }`）。
- `POST /host/redactor/rules`：查看/增删用户自定义脱敏规则（`{ action: 'list' | 'add' | 'remove', ... }`）。

#### 3) Node API 读取

```js
const { auditLog } = require('@agy-daddy/host');

const res = auditLog.readAuditLogs({
  stateDir: process.env.AGY_DADDY_STATE_DIR,
  category: 'net',
  limit: 20
});
console.log(res.items);
```

---

## 5. 插件接入可运行示例

### 示例 1：Node 端在调用外部接口或写日志前本地脱敏

```js
// runnable-node-example.js
'use strict';

const { detect, redact } = require('@agy-daddy/host/sdk');

const draft = [
  'Authorization: Bearer sk-proj-abcdefghijklmnopqrstuvwxyz0123456789',
  'Backup contact: owner@example.com'
].join('\n');

const secretHits = detect(draft);
const allHits = detect(draft, { includePii: true });
const masked = redact(draft, { includePii: true, mode: 'typed' });

console.log('secretHits:', secretHits.length);
console.log('allHits:', allHits.map((h) => `${h.ruleId}@${h.start}:${h.end}`));
console.log('masked:\n' + masked);
```

### 示例 2：插件 `activate(host)` 与渲染层 `mount(ctx)` 接入

```js
// Node 插件入口 (src/node.js)
async function activate(host) {
  const disposeRule = host.redactor.registerRule({
    id: 'demo_service_secret',
    pattern: /\bdemo_sec_[a-z0-9]{12}\b/g,
    confidence: 'high'
  });

  const clean = host.redactor.redact('token=demo_sec_abcdef123456');
  // clean === 'token=<REDACTED>'
  return () => disposeRule();
}

// Renderer 入口 (src/renderer.js, isolated world)
function mount(ctx) {
  const text = 'ghp_0123456789abcdefghijklmnopqrstuvwxyz';
  const hits = ctx.redactor.detect(text);
  if (hits.length > 0) {
    const safe = ctx.redactor.redact(text, { mode: 'partial' });
    // safe === 'ghp_***wxyz'
    void safe;
  }
}
```
