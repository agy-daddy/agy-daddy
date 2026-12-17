# Agy-Daddy 发版前 Tier 2 自动化验收套件操作手册

本手册用于 **发版前（Release Candidate / Milestone 收口）** 或 **Antigravity 上游版本升级后**，在受管的 `terminal-mac` 虚拟机内执行 Tier 2 实机验收，并输出可留档的 Go/No-Go 证据包（`report.json` 与 `REPORT.md`）。

> 本套件**不放入普通 PR CI**，且**严禁在宿主机桌面运行或截图**。

---

## 1. 前置条件

1. 打开宿主机终端（如 macOS Terminal / iTerm2），进入 `agy-daddy` 仓库根目录。
2. 确认已完成本地构建（否则 Stage A 健康检查会提示缺失产物）：
   ```bash
   npm run build
   ```
3. 确认 `terminal-mac` 虚拟机处于可用状态（外置盘 `/Volumes/external` 已挂载，且目标虚拟机已启动并登录 Antigravity）：
   ```bash
   node .agents/skills/vm-ui-verification/scripts/vm-ui.js lock-status --pool default,scratch
   ```
   预期看到某个槽位 `"vmState": "running"` 且 `"locked": false`。

---

## 2. 第一步：先跑 `--dry-run` 确认执行计划（不触碰 VM）

复制并运行以下命令：

```bash
node scripts/release-qa/run-release-suite.mjs --dry-run --json
```

**预期输出**：
- 退出码为 `0`
- 输出 JSON 包含 `"ok": true`、`"mode": "dry-run"`、`stages`（Stage A–E 列表）及 `safetyRules`。

---

## 3. 第二步：执行发版前全量 Tier 2 验收

指定目标发版 tag（如 `v1.2.1`）与证据输出目录（如 `./tmp-release-qa-v1.2.1`）：

```bash
node scripts/release-qa/run-release-suite.mjs \
  --target v1.2.1 \
  --out ./tmp-release-qa-v1.2.1 \
  --vm auto
```

如果只需要针对特定阶段做快速复核（例如仅做 VM 预检与上游 DOM 锚点漂移探测），可加 `--only`：

```bash
node scripts/release-qa/run-release-suite.mjs \
  --only preflight,anchors \
  --out ./tmp-release-qa-anchors \
  --vm default
```

### 支持的参数说明

| 参数 | 说明 | 默认值 |
|---|---|---|
| `--target <version-or-ref>` | 发版 tag（触发 `release.js plan --target`）或 git ref | `HEAD` |
| `--out <dir>` | 证据包输出目录（生成 `report.json`、`REPORT.md`、截图） | 系统临时目录 |
| `--vm <name\|auto>` | 虚拟机槽位（`default` / `scratch` / `auto`） | `auto` |
| `--only <list>` | 逗号分隔阶段：`healthcheck,preflight,anchors,injection,native` | 全部 5 项 |
| `--dry-run` | 仅输出执行计划，不加锁也不操作 VM | `false` |
| `--timeout <ms>` | 外层硬超时（毫秒） | `600000` (10m) |
| `--cdp-port <port\|auto>` | 客户机 Antigravity CDP 端口；默认自动发现随机调试端口，`--cdp-port <port>` 仅作显式覆盖 | `auto` |
| `--json` | 将最终 `report.json` 结构打印到标准输出 | `false` |

---

## 4. 看到什么算通过（Go/No-Go 判定标准）

执行结束后，终端会打印最终结论与报告路径，并在 `--out` 目录生成 `REPORT.md` 与 `report.json`：

| 结论 (`verdict`) | 退出码 | 含义与处理动作 |
|---|---|---|
| **`GO`** | `0` | 全部选中阶段均为 `PASS`，且核心 DOM 锚点 100% 命中，可进入发版合并/放行。 |
| **`NEEDS_DECISION`** | `2` | 无 `FAIL`，但存在 `BLOCKED` 或 `SKIPPED` 阶段（如 VM 锁被占用、TCC 未授权、CDP 端口未开启）。**绝不伪装为 `PASS`**，需人工排查或拍板。 |
| **`NO-GO`** | `1` | 存在 `FAIL` 阶段（如核心 DOM 锚点 0 匹配漂移、本地健康检查失败、源码同步/冒烟失败、非通道致命异常），**禁止发版**。 |

> **异常与硬超时落盘语义**：无论阶段内捕获到 VM/GUI/TCC/网络通道阻塞（归类为 `BLOCKED`）、非通道致命异常（归类为 `FAIL`），还是触发 `--timeout` 外层硬超时（当前执行阶段记为 `BLOCKED`、其余未执行选中阶段记为 `SKIPPED`；若此前无 `FAIL` 阶段则判定 `NEEDS_DECISION` / exit `2`，若已有 `FAIL` 阶段则保持 `NO-GO` / exit `1`），套件都会向 `--out` 目录强制落盘 `report.json` 与 `REPORT.md`，并在 `finally` 中恢复现场与释放 VM 锁。

> **隐私确认要求**：若 `--out/evidence/cdp-anchors.png` 存在截图，附入发版记录前必须人工打开确认画面中**不含账号、Token、邮件或私人桌面内容**。

---

## 5. 常见失败排查

1. **`LOCK_BUSY`（退出码 `2`）**：
   - 原因：另一位 Agent 或任务正在使用该 VM 槽位。
   - 排查：运行 `node .agents/skills/vm-ui-verification/scripts/vm-ui.js lock-status --pool default,scratch` 查看持锁者与剩余时间；等待其释放或切换空闲槽位，**严禁强行抢锁**。
2. **`VM_NOT_RUNNING` / `SSH_NOT_ENABLED`（退出码 `2`）**：
   - 原因：虚拟机未启动，或客户机未开启 SSH。
   - 排查：执行 `terminal-mac start </dev/null` 启动虚拟机，等待约 20 秒后重试；若提示 SSH 未开启，按 `.agents/skills/vm-ui-verification/SKILL.md` 检查客户机「系统设置 → 通用 → 共享 → 远程登录」。
3. **`CDP_UNAVAILABLE` / `CDP_PORT_CLOSED`（退出码 `2`）**：
   - 原因：客户机 Antigravity 未运行，或运行中未以 `--remote-debugging-port=0` 等调试参数启动（默认 `auto` 自动发现未找到可用端口，或显式传入的 `--cdp-port <port>` 未监听）。
   - 排查：遵循 `SECURITY.md` 随机端口策略，在客户机内通过 `agy-daddy` Launcher 或带 `--remote-debugging-port=0` 参数重启 Antigravity 后重跑（不建议使用固定 `9222`；如需手动指定已监听端口，可显式传入 `--cdp-port <port>` 覆盖）。
4. **`ANCHOR_DRIFT_DETECTED`（退出码 `1`）**：
   - 原因：Antigravity 上游更新导致 `agy-daddy-host/data/anchors.json` 中核心选择器 0 匹配。
   - 排查：打开 `REPORT.md` 查看具体缺失的锚点键名与候选选择器，对照客户机最新 DOM 更新 `anchors.json` 并补充单测。
5. **`TCC_SCREEN_RECORDING_DENIED` / `swiftc missing`（退出码 `2`）**：
   - 原因：客户机缺少屏幕录制/辅助功能权限，或未安装 Xcode Command Line Tools。
   - 排查：在虚拟机内授权对应 TCC 权限或安装 Command Line Tools (`xcode-select --install`)。
