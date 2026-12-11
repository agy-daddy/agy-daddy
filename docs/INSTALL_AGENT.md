# AI Agent 自动安装与排障指南 (`INSTALL_AGENT.md`)

> 本文档专为 **Google Antigravity** 及其他具备终端执行能力的 AI Coding Agent 设计。所有命令与参数均与仓库当前 `scripts/install.sh`、`scripts/install.ps1` 及 `@agy-daddy/host` CLI (`v1.2.0`) 源码核对一致，零歧义、可直接执行。

---

## 0. 执行前边界与前置条件（Agent 必读）

1. **前置条件**：目标机器必须已安装 **Google Antigravity Desktop**（macOS `/Applications/Antigravity.app`、Windows 或 Linux 对应安装路径）。
2. **安全边界**：Agy-Daddy **绝不修改 `app.asar` 或 Antigravity 二进制文件**；所有挂载均通过 `--remote-debugging-port=0` 的外部 CDP（Chrome DevTools Protocol）完成，可随时停止或彻底卸载恢复原样（详见 [`../SECURITY.md`](../SECURITY.md)）。
3. **不要使用 `sudo`**：默认安装路径均在用户目录（`~/.local/...` 或 `%LOCALAPPDATA%\AgyDaddy`），不需要管理员权限。

---

## 1. 环境预检（Pre-flight Check）

在执行安装前，先探测当前操作系统与 Node.js 版本：

### macOS / Linux

```bash
uname -s && uname -m
node -v 2>/dev/null || echo "NO_NODE"
command -v agy-daddy 2>/dev/null || echo "NO_AGY_DADDY"
```

### Windows (PowerShell)

```powershell
$PSVersionTable.OS
node -v 2>$null; if (-not $?) { "NO_NODE" }
Get-Command agy-daddy -ErrorAction SilentlyContinue
```

**分支判断**：
- 若本机无 Node.js 或版本 `< 22.4.0` → 使用 **路径 A（一键脚本，自动复用 Antigravity 内置 Electron 运行时）**。
- 若本机已有 Node.js `>= 22.4.0` 且用户偏好 npm 全局包 → 可选 **路径 A** 或 **路径 B（npm 全局安装）**。

---

## 2. 执行安装

### 路径 A：一键脚本安装（推荐，免装 Node.js）

自动校验 SHA-512 完整性，并安装 `@agy-daddy/host` 与全部官方 `T0` 插件：

#### macOS / Linux

```bash
curl -fsSL https://raw.githubusercontent.com/agy-daddy/agy-daddy/main/scripts/install.sh | bash
```

> 若网络环境需要指定 npm 镜像（例如中国大陆用户），可加 `--registry` 参数：
> ```bash
> curl -fsSL https://raw.githubusercontent.com/agy-daddy/agy-daddy/main/scripts/install.sh | bash -s -- --registry https://registry.npmmirror.com
> ```

常用可选参数（见 `scripts/install.sh --help`）：
- `--host-only`：仅安装 `@agy-daddy/host`，跳过官方 `T0` 插件
- `--no-launcher`：跳过生成桌面启动器
- `--tag <tag>` / `--version <semver>`：指定安装通道或精确版本

#### Windows (PowerShell)

```powershell
irm https://raw.githubusercontent.com/agy-daddy/agy-daddy/main/scripts/install.ps1 | iex
```

如需传入参数（例如指定镜像）：

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/agy-daddy/agy-daddy/main/scripts/install.ps1))) -Registry https://registry.npmmirror.com
```

---

### 路径 B：通过 npm 全局安装（需 Node.js `>= 22.4.0`）

```bash
# 1. 全局安装底座 CLI
npm install -g @agy-daddy/host

# 2. 一键安装全部官方 T0 插件
agy-daddy plugin install --official

# 3. （可选）按需安装官方注册表中的 T1 插件，例如：
# agy-daddy plugin install community.pi-agent
# agy-daddy plugin install community.telegram-notifier
```

---

## 3. 安装后校验（Verification）

如果新装后当前终端还找不到 `agy-daddy` 命令，先临时将默认 shim 目录加入当前会话 `PATH`：
- macOS / Linux：`export PATH="$HOME/.local/bin:$PATH"`
- Windows (PowerShell)：`$env:Path = "$env:LOCALAPPDATA\AgyDaddy\bin;$env:Path"`

然后依次运行以下校验命令：

```bash
# 1. 检查 CLI 版本与帮助是否正常输出
agy-daddy --help

# 2. 运行环境诊断（检查 Antigravity 路径、Electron 运行时、CDP 状态）
agy-daddy doctor --json

# 3. 核对已安装插件列表
agy-daddy plugin list
```

**成功判据**：
- `agy-daddy doctor --json` 退出码为 `0`，能识别到 Antigravity 安装路径；
- `agy-daddy plugin list` 中包含已安装的官方 `T0` 插件。

---

## 4. 启动与接入 Antigravity

```bash
# 方式 1：启动守护进程并执行 CDP 热注入（若 Antigravity 未带调试端口启动，会自动提示/重拉起带 --remote-debugging-port=0 的实例）
agy-daddy live

# 方式 2：启动系统托盘启动器与守护进程
agy-daddy launcher

# 校验运行态状态
agy-daddy status --json
```

> **提示**：执行 `agy-daddy live` 或 `agy-daddy launcher` 后，请告知用户 Antigravity 顶栏会出现 Agy-Daddy 遥测胶囊（如 `usage`、`quota`、`cli`、`customizations`），打开 **Antigravity 设置 → Agy-Daddy → Discover** 即可管理全部插件。

---

## 5. 常见故障排查（Troubleshooting）

| 现象 | 原因 | 解决方法 |
|---|---|---|
| `agy-daddy: command not found` | CLI shim 目录未加入 `PATH` | macOS/Linux 将 `export PATH="$HOME/.local/bin:$PATH"` 写入 `~/.zshrc` 或 `~/.bashrc`；Windows 检查 `%LOCALAPPDATA%\AgyDaddy\bin` 是否在用户 `PATH` 中 |
| macOS 弹窗提示“已损坏”或“无法验证开发者” | 当前 macOS Launcher 暂未正式签名/公证 | 执行 `xattr -cr '/Applications/Agy-Daddy Launcher.app'`（或右键应用 →「打开」） |
| `doctor` 提示未找到 CDP 端口 | Antigravity 先前未带调试端口启动 | 运行 `agy-daddy live` 让宿主以 `--remote-debugging-port=0` 接管拉起，或通过 `Agy-Daddy Launcher` 启动 |
| npm 安装报 Node 版本过低 | 本机 Node.js `< 22.4.0` | 改用**路径 A（一键脚本）**，会自动复用 Antigravity 内置 Electron (`ELECTRON_RUN_AS_NODE=1`)，无需升级系统 Node |
| 网络拉取 npm 包超时 | 外部 npm 源连通性受限 | 使用 `--registry https://registry.npmmirror.com` 重试 |

---

## 6. 回滚与彻底卸载（Rollback & Clean Uninstall）

若用户需要回滚或彻底移除 Agy-Daddy（不会影响 Antigravity 原生安装与聊天记录）：

### macOS / Linux

```bash
# 1. 停止守护进程并移除开机自启
agy-daddy auto-off || true
agy-daddy stop || true

# 2. 卸载 Host 与 CLI shim
curl -fsSL https://raw.githubusercontent.com/agy-daddy/agy-daddy/main/scripts/install.sh | bash -s -- --uninstall
# 若通过 npm 全局安装：
npm uninstall -g @agy-daddy/host || true
```

### Windows (PowerShell)

```powershell
# 1. 停止守护进程并移除开机自启
agy-daddy auto-off
agy-daddy stop

# 2. 卸载 Host 与 CLI shim
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/agy-daddy/agy-daddy/main/scripts/install.ps1))) -Uninstall
# 若通过 npm 全局安装：
npm uninstall -g @agy-daddy/host
```

> 如需连同插件缓存、配置与日志一并清除，按 [`../SECURITY.md`](../SECURITY.md#如何彻底卸载clean-uninstall) 中的对应平台清理命令执行。
