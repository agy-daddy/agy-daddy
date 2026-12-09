---
name: vm-ui-verification
description: "在 terminal-mac 虚拟 Mac 里运行 Antigravity + agy-daddy 并截图，作为 UI 改动的前后对比证据。凡是需要视觉验证、截图或操作 Antigravity 图形界面时使用；禁止改用宿主桌面。"
---

# 用虚拟 Mac 做 UI 验证

所有 UI 截图和图形界面操作都在 terminal-mac 虚拟 Mac（客户机）里完成，不碰宿主桌面。命令的通用用法见 terminal-mac 自带技能（`terminal-mac skills path`）；本文件只写本项目的约定和已踩过的坑。来源与实测记录：Multica 任务 AGYD-1。

## 硬性规则

1. **不碰宿主桌面。** 不截宿主屏幕，不向宿主发送点击或键盘输入。`terminal-mac show` / `view` 也只在 Hubert 要求时用。
2. **虚拟机不可用时先问。** 未启动、截图或输入失败、辅助程序无响应时，停止视觉验证，在任务上写明失败现象和已尝试的命令，询问 Hubert 是否改到宿主机操作。得到明确同意前不触碰宿主桌面。同意只对当次任务有效。
3. **不做假验证。** 没有虚拟机截图的改动，报告里写“未做视觉验证”和原因，不得写成已验证。
4. **截图不含个人信息。** 客户机登录了 Hubert 的 Apple 账户，桌面“照片”小组件会显示私人照片。用作证据前先确认画面里没有照片、通知、邮箱、账号等个人信息；有就先关掉对应窗口或小组件再截。
5. **区分普通弹窗与敏感授权弹窗。** 客户机内出现普通提示或非敏感系统弹窗（如系统更新提醒、iCloud 账户修复/稍后处理提示、常规告知框等）时，可直接点击关闭或跳过，无需中断任务；仅在真正需要输入密码、双重验证（2FA）、付款，或需要 Hubert 真实账号凭据/人工授权操作时，才停下来在任务上请 Hubert 处理。

## 本机环境（2026-12 实测）

| 项目 | 值 |
|---|---|
| 虚拟机名 | `default`（命令里可省略名字） |
| 配置 | 4 核 / 6 GB 内存 / 64 GB 稀疏磁盘，网络 `nat` |
| 数据目录 | `~/Library/Application Support/terminal-mac` 是指向 `/Volumes/external/terminal-mac` 的符号链接；不要设置 `TERMINAL_MAC_HOME` |
| 共享目录（宿主） | `/Volumes/external/terminal-mac/share`，内含 agy-daddy 克隆 `share/agy-daddy` |
| 共享目录（客户机） | `/Volumes/My Shared Files/shared`，只读 |
| 客户机状态 | 已开自动登录；辅助程序 `TerminalMacGuest` 已设为登录项，开机后约 20 秒可用；已装 Antigravity 并登录 |

外置盘 `/Volumes/external` 没挂载时虚拟机无法启动，按规则 2 处理。

## 流程（加锁 → 预检 → 清场 → 同步/执行/截图 → 恢复与解锁）

所有虚拟 Mac 视觉验证必须使用仓库内辅助脚本 `.agents/skills/vm-ui-verification/scripts/vm-ui.js` 按以下标准链路执行，禁止跳过加锁与预检直接操作 `terminal-mac`：

### 0. Tier 2 优先路径（SSH 直连 + CDP 截图 + 双槽位池化）

当客户机已开通 SSH（`ssh-check` 返回 `OK`）时，优先走 **SSH + CDP** 快速通道，替代「拷贝到只读 `share/` + `action type` 敲终端 + GUI 坐标盲点」：

```bash
VM_UI="node .agents/skills/vm-ui-verification/scripts/vm-ui.js"

# 1) 双槽位池化抢锁（优先分配空闲且 running 的 default/scratch 槽位）
$VM_UI lock --vm auto --pool default,scratch --owner <agent> --issue <AGYD-xx> --wait-ms 60000

# 2) 探测 SSH 连通性（返回 0=OK；21=SSH_NOT_ENABLED 时回退下方 terminal-mac action 流程）
$VM_UI ssh-check --vm default

# 3) 增量同步源码到客户机（默认排除 .git,node_modules,dist）并直接执行构建/启动
$VM_UI sync --vm default --src . --dest ~/agy-daddy-work
$VM_UI exec --vm default -- bash -lc "cd ~/agy-daddy-work && node -v"

# 4) 通过受管 SSH 隧道截取 Antigravity 目标页 PNG（退出自动杀掉隧道进程，零 TCC 依赖、零坐标漂移）
$VM_UI cdp-capture --vm default --cdp-port 9222 --width 1280 --height 800 --output ./after.png
```

- **何时回退 `terminal-mac action screenshot`**：仅当 `ssh-check` 返回 `SSH_NOT_ENABLED`（退出码 `21`）、Antigravity 未开启 CDP 调试端口（退出码 `24`），或需要验证原生 macOS 桌面浮窗（如 `agy-daddy.pet`、系统级弹窗）时，回退 `terminal-mac action screenshot`。
- **环境变量覆盖与非交互免密约定**：可用 `VM_UI_SSH_HOST`（或 `VM_UI_SSH_HOST_<VM>`）、`VM_UI_SSH_USER`、`VM_UI_SSH_PORT`、`VM_UI_SSH_KEY`、`VM_UI_CDP_PORT`、`VM_UI_POOL` 覆写默认配置。默认附加 `-o IdentityAgent=none` 避免 macOS GUI SSH Agent（如 1Password/Touch ID）在非交互模式下弹窗挂起（确需走 agent 可传 `--ssh-use-agent` 或设 `VM_UI_SSH_USE_AGENT=1`）；若在 macOS 15+ 宿主机遇到 `No route to host`，先确认「系统设置 → 隐私与安全性 → 本地网络」已对 `Multica` 等宿主应用放行。

### 1. 一键托管执行与传统回退链路

0. **一键托管执行（推荐）**：
   ```bash
   node .agents/skills/vm-ui-verification/scripts/vm-ui.js run --owner <agent> --issue <AGYD-xx> --cmd "<你的验证与截图脚本>"
   ```
   该命令自动串联「加锁 → 预检 → 清场（暂关 `agy-daddy.pet`）→ 执行任务 → `finally`/信号恢复插件并清理共享临时脚本 → 解锁」。

   若需分步手动执行，必须使用 `trap` 兜底恢复与解锁：
   ```bash
   VM_UI="node .agents/skills/vm-ui-verification/scripts/vm-ui.js"
   $VM_UI lock --owner <agent> --issue <AGYD-xx> --wait-ms 60000
   trap '$VM_UI restore || true; $VM_UI unlock --owner <agent> --force || true' EXIT INT TERM
   $VM_UI preflight
   $VM_UI prepare-clean --plugins agy-daddy.pet
   ```

   **失败退出处置规则**：
   - 退出码 `2`（`LOCK_BUSY`）：打印当前持锁者与已持锁时长；等待或排查超时锁（默认 TTL 25 分钟，超期自动安全接管；确认无并发任务后才可用 `unlock --force`）。
   - 退出码 `10`（`VM_NOT_RUNNING`）：先 `terminal-mac start </dev/null` 并轮询 `preflight`；超过 3 分钟仍未就绪按规则 2 停下来问。
   - 退出码 `11`（`GUEST_UNRESPONSIVE`）：`TerminalMacGuest` 无响应，按规则 2 停止视觉验证并记录报错。
   - 退出码 `12` / `13`（`TCC_SCREEN_RECORDING_DENIED` / `TCC_ACCESSIBILITY_DENIED`）：禁止绕过 TCC 弹窗，按规则 2 停下来在任务上请 Hubert 于虚拟机内放行权限。
   - 退出码 `14`（`SCREENSHOT_PROBE_FAILED`）：只读试拍失败，检查共享目录/显示器状态，按规则 2 处理。

1. **确认状态与预检。** 若尚未通过 `vm-ui.js preflight`，可先 `terminal-mac status </dev/null`，`stopped` 就 `terminal-mac start </dev/null`，再执行 `node .agents/skills/vm-ui-verification/scripts/vm-ui.js preflight` 直到返回 `ok: true`。超过 3 分钟仍超时，按规则 2 处理。
2. **把要验证的代码放进共享目录**（宿主执行）：
   - main：`git -C /Volumes/external/terminal-mac/share/agy-daddy fetch origin && git -C /Volumes/external/terminal-mac/share/agy-daddy checkout --detach origin/main`
   - 某个 PR：`git -C /Volumes/external/terminal-mac/share/agy-daddy fetch origin pull/<N>/head:pr-<N> && git -C /Volumes/external/terminal-mac/share/agy-daddy checkout pr-<N>`
   - 本地构建产物：复制到 `/Volumes/external/terminal-mac/share/` 下的独立子目录。
   - 只放客户机需要的东西，不把宿主用户目录或任何密钥放进去。
3. **在客户机里取出代码。** 共享是只读的，先复制出来再运行。terminal-mac 没有“执行命令”的动作，要打开客户机的“终端”应用，再用 `action type` 输入命令、`action key return` 回车：
   `rm -rf ~/agy-daddy && cp -R "/Volumes/My Shared Files/shared/agy-daddy" ~/agy-daddy`
4. **在客户机里运行 agy-daddy**，加载要验证的插件。**尚未实测**：从源码运行所需的步骤（README 写的是 Node ≥ 22.4，或复用 Antigravity 自带的 Electron 运行时）。第一次跑通后请把确切步骤补到这里。
5. **截图。**
   ```
   mkdir -p /Volumes/external/terminal-mac/evidence/<任务或PR>
   terminal-mac action screenshot --output /Volumes/external/terminal-mac/evidence/<任务或PR>/<before|after>-<描述>.png </dev/null
   ```
   截完要打开图片自己看一遍：内容对不对、有没有系统弹窗遮挡、有没有个人信息（规则 4）。改动前后各截一张，画面条件保持一致（同一窗口大小、同一页面）。
6. **恢复与解锁。** 截图结束后立即执行恢复与释放锁（使用 `vm-ui.js run` 或 `trap` 时会自动执行），确保虚拟机内 `agy-daddy.pet` 等浮窗插件恢复原状态、共享目录临时脚本已清理、VM 互斥锁已释放：
   ```bash
   node .agents/skills/vm-ui-verification/scripts/vm-ui.js restore
   node .agents/skills/vm-ui-verification/scripts/vm-ui.js unlock --vm default --owner <agent>
   ```
   > 若加锁时通过 `--share-subdir <dir>` 登记了临时共享子目录，`unlock` 时会自动清理该子目录。

   **`share/` 历史目录定期清理**：
   ```bash
   # 默认只读预览（--dry-run），不会删除任何文件
   node .agents/skills/vm-ui-verification/scripts/vm-ui.js prune-share --dry-run

   # 实际清理超过 24 小时的临时验证目录（自动保护隐藏文件、agy-daddy 基准目录与活跃锁引用目录）
   node .agents/skills/vm-ui-verification/scripts/vm-ui.js prune-share --apply --older-than-hours 24
   ```
7. **交付。** 把图片附到 PR 和 Multica 任务上（`multica issue comment add --attachment` 只接受工作目录内的文件，先复制进来）。附图时写明截图时间和对应的提交。

## 已知问题与处理

- **`terminal-mac stop` 可能不生效**：Antigravity 开着时，客户机会一直停在 `stopping`。处理办法是在客户机里点左上角苹果菜单 → “关机…” → 确认“关机”。`stop --force` 可能丢失未保存内容，只在客户机无响应时用。
- **改共享目录或内存必须先关机**：`terminal-mac share <路径>` 只能在关机时执行，下次开机生效。内存可以改 `machines/default/machine.json` 的 `memoryGiB`（同样需先关机，并先备份该文件）。
- **坐标以最近一张截图为准**：分辨率不固定。平时是 1280×800；Hubert 用“屏幕共享”连过之后，可能变成 1920×1080。每次点击前先截图确认坐标。
- **访达的 Cmd+Shift+G 不可靠**：本机实测几次都没有弹出“前往文件夹”。改为点访达侧栏的 “My Shared Files” → 双击 `shared`。
- **开机后窗口会自动恢复**：客户机开着“登录时重新打开窗口”，Antigravity 会盖在最前面。操作别的应用前，先点程序坞里的对应图标，把它切到前台。
- **屏幕录制的定期确认**：新版 macOS 会定期弹出“TerminalMacGuest 正在请求绕过系统窗口选择器……”，按规则 5 请 Hubert 点“允许”。
- **上游已知问题**：[#6](https://github.com/govijr/terminal-mac/issues/6)（截图报 “No guest display is available”）在本机未复现；[#19](https://github.com/govijr/terminal-mac/issues/19)（重型应用启动后辅助程序掉线）在 Antigravity 运行时未复现。若出现，把原始输出贴到任务上，按规则 2 处理。
- **反方向传文件**：客户机 → 宿主没有现成通道（共享只读）。需要回传日志时先在任务上说明，不自行开启客户机网络服务。
