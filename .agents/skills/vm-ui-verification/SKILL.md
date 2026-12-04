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

## 流程

1. **确认状态。** `terminal-mac status </dev/null`。`stopped` 就 `terminal-mac start </dev/null`，然后每 10 秒跑一次 `terminal-mac action status </dev/null`，直到 `accessibility` 和 `screenRecording` 都是 `true`。超过 3 分钟仍超时，按规则 2 处理。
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
6. **交付。** 把图片附到 PR 和 Multica 任务上（`multica issue comment add --attachment` 只接受工作目录内的文件，先复制进来）。附图时写明截图时间和对应的提交。

## 已知问题与处理

- **`terminal-mac stop` 可能不生效**：Antigravity 开着时，客户机会一直停在 `stopping`。处理办法是在客户机里点左上角苹果菜单 → “关机…” → 确认“关机”。`stop --force` 可能丢失未保存内容，只在客户机无响应时用。
- **改共享目录或内存必须先关机**：`terminal-mac share <路径>` 只能在关机时执行，下次开机生效。内存可以改 `machines/default/machine.json` 的 `memoryGiB`（同样需先关机，并先备份该文件）。
- **坐标以最近一张截图为准**：分辨率不固定。平时是 1280×800；Hubert 用“屏幕共享”连过之后，可能变成 1920×1080。每次点击前先截图确认坐标。
- **访达的 Cmd+Shift+G 不可靠**：本机实测几次都没有弹出“前往文件夹”。改为点访达侧栏的 “My Shared Files” → 双击 `shared`。
- **开机后窗口会自动恢复**：客户机开着“登录时重新打开窗口”，Antigravity 会盖在最前面。操作别的应用前，先点程序坞里的对应图标，把它切到前台。
- **屏幕录制的定期确认**：新版 macOS 会定期弹出“TerminalMacGuest 正在请求绕过系统窗口选择器……”，按规则 5 请 Hubert 点“允许”。
- **上游已知问题**：[#6](https://github.com/govijr/terminal-mac/issues/6)（截图报 “No guest display is available”）在本机未复现；[#19](https://github.com/govijr/terminal-mac/issues/19)（重型应用启动后辅助程序掉线）在 Antigravity 运行时未复现。若出现，把原始输出贴到任务上，按规则 2 处理。
- **反方向传文件**：客户机 → 宿主没有现成通道（共享只读）。需要回传日志时先在任务上说明，不自行开启客户机网络服务。
