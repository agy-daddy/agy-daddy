# 安装与日常使用

> **前置条件**：本机已安装 **Google Antigravity 桌面端**。

## 1. 三平台原生安装包（免装 Node.js / npm，推荐）

下载安装即可运行，无需预先安装 Node.js 或 npm。启动器会自动复用 Antigravity 内置的 Electron 运行时（`ELECTRON_RUN_AS_NODE=1`）。

| 平台 | 资产文件名 | 下载直链 |
|---|---|---|
| **macOS**（Universal 14+） | `agy-daddy-launcher-macos.dmg` | [下载 macOS DMG](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-launcher-macos.dmg) |
| **Windows**（x64 / ARM64） | `agy-daddy-launcher-windows-setup.exe` | [下载 Windows 安装程序](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-launcher-windows-setup.exe) |
| **Linux**（Debian / Ubuntu / Mint） | `agy-daddy-launcher-linux.deb` | [下载 Linux .deb](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-launcher-linux.deb) |
| **Linux**（Fedora / RHEL / openSUSE） | `agy-daddy-launcher-linux.rpm` | [下载 Linux .rpm](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-launcher-linux.rpm) |
| **Linux**（通用 x86_64） | `agy-daddy-launcher-linux.AppImage` | [下载 Linux AppImage](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-launcher-linux.AppImage) |
| **SHA-256 校验清单** | `agy-daddy-wrappers-sha256sums.txt` | [下载 SHA256SUMS](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-wrappers-sha256sums.txt) |

校验安装包完整性：

```sh
# macOS / Linux
shasum -a 256 -c agy-daddy-wrappers-sha256sums.txt

# Windows (PowerShell)
Get-FileHash .\agy-daddy-launcher-windows-setup.exe -Algorithm SHA256
```

- **macOS**：打开 `.dmg` 并将 `Agy-Daddy Launcher.app` 拖入 **Applications（应用程序）**。若 Gatekeeper 拦截未签名应用，请在应用程序中右键 →「打开」，或执行 `xattr -cr '/Applications/Agy-Daddy Launcher.app'`；卸载时将应用移至废纸篓即可。
- **Windows**：运行 `agy-daddy-launcher-windows-setup.exe`（免管理员安装到 `%LOCALAPPDATA%\AgyDaddy\Launcher`），自动创建开始菜单与桌面快捷方式。若 SmartScreen 提示，点击「更多信息」→「仍要运行」；卸载可在「应用和功能」中完成。
- **Linux**：使用 `sudo apt install ./agy-daddy-launcher-linux.deb` 或 `sudo dnf install ./agy-daddy-launcher-linux.rpm` 安装后执行 `agy-daddy-launcher`（或从应用菜单启动）；x86_64 也可运行 `chmod +x agy-daddy-launcher-linux.AppImage && ./agy-daddy-launcher-linux.AppImage`（ARM64 Linux 可用 `.deb` / `.rpm` 或下方一键脚本）。托盘功能需 Python 3 + PyGObject + GTK 3（如 `python3-gi`、`gir1.2-gtk-3.0`）。

---

## 2. 一键脚本安装（免装 Node.js）

自动校验 SHA-512 完整性并安装 `@agy-daddy/host` 与全部 15 个官方 `T0` 插件：

```sh
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/agy-daddy/agy-daddy/main/scripts/install.sh | bash
```

```powershell
# Windows (PowerShell)
irm https://raw.githubusercontent.com/agy-daddy/agy-daddy/main/scripts/install.ps1 | iex
```

---

## 3. 通过 npm / CLI 安装（Node.js `>= 22.4.0`）

```sh
# 1. 全局安装底座 CLI
npm install -g @agy-daddy/host

# 2. 一键安装全部 15 个官方 T0 插件
agy-daddy plugin install --official

# 3. 按需安装可选 T1 插件（示例）
agy-daddy plugin install community.pi-agent
agy-daddy plugin install community.telegram-notifier

# 4. 运行环境诊断并启动 CDP 热注入或系统托盘
agy-daddy doctor --json
agy-daddy live
agy-daddy launcher
```

---

## 4. 宿主内 Discover 插件市场与原生设置中心

打开 **Antigravity 设置 → Agy-Daddy → Discover**（或点击统一顶栏的齿轮图标），即可可视化浏览与管理插件：

![Discover 插件市场](/screenshots/discover-marketplace.png)

- **来源与分类筛选**：支持按市场源（官方注册表或自定义源）、分类（`network`、`localization`、`productivity`、`observability`、`remote`、`appearance`、`design`、`notifications`、`agents`）及信任等级（`T0` / `T1` / `T2`）过滤。
- **一键生命周期管理**：在插件卡片上直接安装、启用/停用、升级或卸载。
- **原生设置中心融合**：已安装插件会依据 `settings.schema.json` 在设置弹窗内自动渲染配置项与声明式操作按钮：

![原生设置中心](/screenshots/settings-center.png)

---

## 5. CLI 日常管理命令

```sh
# 从预览通道（next）或国内镜像安装官方插件
agy-daddy plugin install --official --tag next --registry https://registry.npmmirror.com

# 从 npm、GitHub 或本地目录安装
agy-daddy plugin install npm:@agy-daddy/plugin-proxy
agy-daddy plugin install github:agy-daddy/agy-plugin-design#v0.2.0
agy-daddy plugin install local:/path/to/my-plugin

# 本地插件开发软链（免拷贝热更新）
agy-daddy plugin link /path/to/my-plugin

# 生命周期、检查更新、回滚与版本锁定
agy-daddy plugin list
agy-daddy plugin check
agy-daddy plugin update agy-daddy.proxy
agy-daddy update --check
agy-daddy update --target all --yes
agy-daddy plugin enable community.pi-agent
agy-daddy plugin disable community.pi-agent
agy-daddy plugin rollback agy-daddy.proxy
agy-daddy plugin pin agy-daddy.proxy
agy-daddy plugin pin agy-daddy.proxy --off

# 市场源管理与敏感能力审计
agy-daddy marketplace list
agy-daddy marketplace refresh
agy-daddy marketplace source list
agy-daddy audit list --limit 20
agy-daddy audit stats
```

---

## 6. 常见问题排查

| 现象 | 排查与处理 |
|---|---|
| `CDP port not reachable` | 确认通过 `agy-daddy live` / `agy-daddy launcher` 启动了 Antigravity，再执行 `agy-daddy doctor --json` 诊断端口状态。 |
| `macOS Gatekeeper 拦截` | 在应用程序目录执行 `xattr -cr '/Applications/Agy-Daddy Launcher.app'` 或右键 → **打开**。 |
| `T1/T2 插件能力被拦截` | 打开「设置 → Agy-Daddy → Discover」，查看并批准对应插件请求的敏感权限。 |
| `发送前被脱敏弹窗拦截` | 在弹窗中核对脱敏预览（如 `sk-***890`），或使用 `agy-daddy redact "<text>" --json` 在本地测试脱敏规则。 |
