# Security Policy / 安全策略

## 安全边界与设计原则（Security Boundaries）

Agy-Daddy 作为 Google Antigravity Desktop 的零改包（Zero-Patch）CDP 插件宿主，核心安全边界如下（均以当前仓库源码实现为准）：

### 1. 随机调试端口（Ephemeral Debug Port）

- 启动或重启 Antigravity 时仅传入 `--remote-debugging-port=0`，由操作系统动态分配随机空闲端口，不固定暴露调试端口。
- 源码依据：
  - `agy-daddy-host/src/core/lifecycle.js:648`（macOS：`openArgs.push('-a', appPath, '--args', '--remote-debugging-port=0', ...filteredExtraArgs)`）
  - `agy-daddy-host/src/core/lifecycle.js:670`（Windows / Linux：`args: ['--remote-debugging-port=0', ...filteredExtraArgs]`）
  - `agy-daddy-host/src/core/daemon.js:4713`（`const args = ['--remote-debugging-port=0']`）

### 2. 仅监听本机回环（Loopback-Only Binding）

- **Host Bridge 服务**：默认仅监听 `127.0.0.1`，并在请求处理中校验来源 IP 为 `127.0.0.1` 及 `Host` 头与本地令牌（`agy-daddy-host/src/core/bridge.js:56,66,427`）。
- **PC Web 工作台（`agy-daddy-plugin-web`）**：默认 `bindHost: "auto"` 绑定 `127.0.0.1`；未启用任何非回环通道时拒绝绑定非回环网卡（`agy-daddy-plugin-web/settings.schema.json:46-47`、`agy-daddy-plugin-web/src/channel-config.js:38`）。
- **手机远程控制（`agy-daddy-plugin-remote`）**：默认仅开启本机回环监听 `loopback: true`（`127.0.0.1`，`agy-daddy-plugin-remote/settings.schema.json:189-195`、`agy-daddy-plugin-remote/src/pwa-server.js:361`）。

### 3. 零改包：不修改 `app.asar` 与应用二进制（Zero-Patch）

- Agy-Daddy **不会**解包、篡改或重签名 `Antigravity.app`、`Antigravity.exe` 或其中的 `app.asar` 文件。
- 所有 UI 扩展与运行时增强均通过 CDP（Chrome DevTools Protocol）连接与隔离沙箱注入（`world: "isolated"`）完成，Antigravity 官方安装目录始终保持原样。

### 4. 远程功能默认关闭且默认只读（Remote Access Off & Read-Only by Default）

根据 `agy-daddy-plugin-remote/settings.schema.json` 的默认配置：

| 配置项 | 默认值 | 说明 | 源码位置 |
|---|---|---|---|
| `lan` | `false` | 默认不开启局域网访问通道 | `agy-daddy-plugin-remote/settings.schema.json:197-199` |
| `tailscale` | `false` | 默认不开启 Tailscale 组网探测 | `agy-daddy-plugin-remote/settings.schema.json:205-207` |
| `bonjour` | `false` | 默认不广播 mDNS（`.local`）服务 | `agy-daddy-plugin-remote/settings.schema.json:213-215` |
| `cloudflare` | `false` | 默认不启用 Cloudflare Tunnel 公网穿透 | `agy-daddy-plugin-remote/settings.schema.json:221-223` |
| `permissionLevel` | `"L0"` | 默认仅允许 `L0` 只读监控 | `agy-daddy-plugin-remote/settings.schema.json:5-15` |
| `allowRemoteWrite` | `false` | 默认禁止远程写操作 | `agy-daddy-plugin-remote/settings.schema.json:18-23` |

除非用户主动在设置中开启对应网络通道并显式提升权限等级，否则不会向局域网或公网暴露服务，也不允许远程写入。

---

## 如何彻底卸载（Clean Uninstall）

### macOS

```bash
# 1. 停止守护进程并移除自启动项（auto-off 内部已同时停止守护进程并移除 LaunchAgent）
agy-daddy auto-off || true

# 2. 卸载 Host 与 CLI shim
# 若通过一键安装脚本安装：
curl -fsSL https://raw.githubusercontent.com/agy-daddy/agy-daddy/main/scripts/install.sh | bash -s -- --uninstall
# 若通过 npm 全局安装：
npm uninstall -g @agy-daddy/host || true

# 3. 删除桌面启动器与残余安装目录（LaunchAgent 兜底清理，auto-off 已覆盖）
rm -rf "$HOME/Applications/Agy-Daddy Launcher.app" "/Applications/Agy-Daddy Launcher.app"
rm -rf "$HOME/.local/share/agy-daddy/host" "$HOME/.local/bin/agy-daddy"
rm -f "$HOME/Library/LaunchAgents"/com.*.agy-daddyd.plist

# 4. 如需彻底清除全部插件、配置与日志（不可恢复）：
rm -rf "$HOME/Library/Application Support/AgyDaddy" \
       "$HOME/.local/share/agy-daddy" \
       "$HOME/Library/Logs/agy-daddy"
```

### Linux

```bash
# 1. 停止守护进程并移除 systemd 用户服务（auto-off 内部已同时停止守护进程并移除 unit）
agy-daddy auto-off || true
# 兜底清理（auto-off 已覆盖；若 CLI 已不可用可手动执行）：
systemctl --user disable --now agy-daddyd.service 2>/dev/null || true
rm -f "${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/agy-daddyd.service"

# 2. 卸载 Host 与 CLI shim
curl -fsSL https://raw.githubusercontent.com/agy-daddy/agy-daddy/main/scripts/install.sh | bash -s -- --uninstall
# 若通过 npm 全局安装：
npm uninstall -g @agy-daddy/host || true

# 3. 彻底清除插件、配置与桌面入口（不可恢复）：
rm -rf "${XDG_CONFIG_HOME:-$HOME/.config}/agy-daddy" \
       "${XDG_DATA_HOME:-$HOME/.local/share}/agy-daddy" \
       "$HOME/.local/share/applications/agy-daddy-launcher.desktop" \
       "$HOME/.local/share/applications/agy-daddy-launcher.png"
```

### Windows (PowerShell)

```powershell
# 1. 停止守护进程并移除启动项（auto-off 内部已同时停止守护进程并移除启动脚本）
agy-daddy auto-off

# 2. 卸载 Host 与 CLI shim
# 若通过一键脚本安装（传递 -Uninstall 参数）：
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/agy-daddy/agy-daddy/main/scripts/install.ps1))) -Uninstall
# 或手动清理 shim 与 host 目录：
Remove-Item -Force -ErrorAction SilentlyContinue "$env:LOCALAPPDATA\AgyDaddy\bin\agy-daddy.cmd"
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue "$env:LOCALAPPDATA\AgyDaddy\host"
# 若通过 npm 全局安装：
npm uninstall -g @agy-daddy/host

# 3. 清理开机启动脚本与桌面启动器（auto-off 已覆盖启动脚本清理，此处作为兜底）
Remove-Item -Force -ErrorAction SilentlyContinue "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Startup\agy-daddyd-start.bat"
Remove-Item -Force -ErrorAction SilentlyContinue "$env:USERPROFILE\Desktop\Agy-Daddy Launcher.bat"
Remove-Item -Force -ErrorAction SilentlyContinue "$env:USERPROFILE\Desktop\agy-daddy-launcher.ico"

# 4. 如需彻底清除全部插件、配置与状态目录（不可恢复）：
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue "$env:LOCALAPPDATA\AgyDaddy"
```

> 自启移除命令与各平台落盘路径见 `agy-daddy-host/src/cli.js:566-574`、`agy-daddy-host/src/core/lifecycle.js:102-104,343-401,540-611`；状态与插件目录路径定义见 `agy-daddy-host/src/core/paths.js:22-51`；一键卸载脚本见 `scripts/install.sh:76-93` 与 `scripts/install.ps1:48-60`。

---

## 漏洞披露方式（Reporting a Vulnerability）

- **私密报告渠道**：请优先通过 GitHub Security Advisories 提交私密漏洞报告：
  <https://github.com/agy-daddy/agy-daddy/security/advisories/new>
- **请勿公开披露**：在漏洞修复并发布安全公告前，**请勿**在公开 Issue、Pull Request 或社区论坛中披露未修复的漏洞细节或利用代码。
- **建议附带信息**：
  - 受影响的包名与版本号（如 `@agy-daddy/host`、`@agy-daddy/plugin-remote`）
  - 最小复现步骤或概念验证说明
  - 脱敏后的 `agy-daddy doctor --json` 环境输出与潜在影响评估

---

## English Summary

Agy-Daddy is a **zero-patch** CDP plugin host for Google Antigravity Desktop:

- **Ephemeral debug port**: Launches Antigravity with `--remote-debugging-port=0` (`agy-daddy-host/src/core/lifecycle.js:648,670`, `agy-daddy-host/src/core/daemon.js:4713`) so the OS assigns an ephemeral port rather than exposing a fixed port.
- **Loopback-only by default**: The host bridge binds `127.0.0.1` (`agy-daddy-host/src/core/bridge.js:427`), and both `agy-daddy-plugin-web` and `agy-daddy-plugin-remote` default to `127.0.0.1` loopback listening.
- **Zero-patch**: Never modifies `Antigravity.app`, `Antigravity.exe`, or `app.asar`.
- **Remote access off & read-only by default**: In `agy-daddy-plugin-remote/settings.schema.json`, `lan`, `tailscale`, `bonjour`, `cloudflare`, and `allowRemoteWrite` all default to `false`, and `permissionLevel` defaults to `"L0"` (read-only monitoring).
- **Private vulnerability reporting**: Report security issues privately via [GitHub Security Advisories](https://github.com/agy-daddy/agy-daddy/security/advisories/new). Do not disclose unpatched vulnerabilities in public issues.
