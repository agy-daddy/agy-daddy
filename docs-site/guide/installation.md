# Installation & Usage

> **Prerequisite**: Install **Google Antigravity Desktop** first.

## 1. Zero-Node Cross-Platform Native Installers (Recommended)

Download and install — no Node.js or npm installation required. The launcher automatically reuses Antigravity's built-in Electron runtime (`ELECTRON_RUN_AS_NODE=1`).

| Platform | Asset File | Direct Download |
|---|---|---|
| **macOS** (Universal 14+) | `agy-daddy-launcher-macos.dmg` | [Download macOS DMG](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-launcher-macos.dmg) |
| **Windows** (x64 / ARM64) | `agy-daddy-launcher-windows-setup.exe` | [Download Windows Setup](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-launcher-windows-setup.exe) |
| **Linux** (Debian / Ubuntu / Mint) | `agy-daddy-launcher-linux.deb` | [Download Linux .deb](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-launcher-linux.deb) |
| **Linux** (Fedora / RHEL / openSUSE) | `agy-daddy-launcher-linux.rpm` | [Download Linux .rpm](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-launcher-linux.rpm) |
| **Linux** (Universal x86_64) | `agy-daddy-launcher-linux.AppImage` | [Download Linux AppImage](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-launcher-linux.AppImage) |
| **SHA-256 Checksums** | `agy-daddy-wrappers-sha256sums.txt` | [Download SHA256SUMS](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-wrappers-sha256sums.txt) |

Verify checksums after downloading:

```sh
# macOS / Linux
shasum -a 256 -c agy-daddy-wrappers-sha256sums.txt

# Windows (PowerShell)
Get-FileHash .\agy-daddy-launcher-windows-setup.exe -Algorithm SHA256
```

- **macOS**: Open the `.dmg` and drag `Agy-Daddy Launcher.app` into **Applications**. If Gatekeeper blocks an unsigned copy, right-click the app in Applications → **Open**, or run `xattr -cr '/Applications/Agy-Daddy Launcher.app'`. To uninstall, move `Agy-Daddy Launcher.app` to Trash.
- **Windows**: Run `agy-daddy-launcher-windows-setup.exe` (installs per-user under `%LOCALAPPDATA%\AgyDaddy\Launcher` without administrator rights). If SmartScreen prompts, choose **More info** → **Run anyway**. Uninstall anytime via Windows **Apps & features**.
- **Linux**: Install with `sudo apt install ./agy-daddy-launcher-linux.deb` or `sudo dnf install ./agy-daddy-launcher-linux.rpm`, then run `agy-daddy-launcher` (or launch from your application menu). On x86_64 you can also run `chmod +x agy-daddy-launcher-linux.AppImage && ./agy-daddy-launcher-linux.AppImage` (ARM64 Linux can use `.deb`, `.rpm`, or the one-click script below). Tray support requires Python 3 + PyGObject + GTK 3 (`python3-gi`, `gir1.2-gtk-3.0`).

---

## 2. One-Click Script Install (Zero Node.js Required)

Automatically verifies SHA-512 integrity and installs `@agy-daddy/host` + all 15 official `T0` plugins:

```sh
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/agy-daddy/agy-daddy/main/scripts/install.sh | bash
```

```powershell
# Windows (PowerShell)
irm https://raw.githubusercontent.com/agy-daddy/agy-daddy/main/scripts/install.ps1 | iex
```

---

## 3. npm / CLI Install (Node.js `>= 22.4.0`)

```sh
# 1. Install host CLI globally
npm install -g @agy-daddy/host

# 2. Install all 15 official T0 plugins
agy-daddy plugin install --official

# 3. Install optional T1 plugins (examples)
agy-daddy plugin install community.pi-agent
agy-daddy plugin install community.telegram-notifier

# 4. Run diagnostics and start live CDP injection or tray launcher
agy-daddy doctor --json
agy-daddy live
agy-daddy launcher
```

---

## 4. In-Host Discover Marketplace & Native Settings

Open **Antigravity Settings → Agy-Daddy → Discover** (or click the gear icon in the unified topbar) to manage plugins visually:

![Discover Marketplace](/screenshots/discover-marketplace.png)

- **Source & Category Filters**: Filter by marketplace source (Official Registry or custom sources), category (`network`, `localization`, `productivity`, `observability`, `remote`, `appearance`, `design`, `notifications`, `agents`), or trust tier (`T0` / `T1` / `T2`).
- **One-Click Lifecycle**: Install, enable/disable, update, or uninstall directly from plugin cards.
- **Native Settings Integration**: Installed plugins render their `settings.schema.json` controls and declarative actions inside the settings modal:

![Settings Center](/screenshots/settings-center.png)

---

## 5. CLI Plugin Management

```sh
# Install from preview (next) channel or custom npm mirror
agy-daddy plugin install --official --tag next --registry https://registry.npmmirror.com

# Install from npm, GitHub, or local directory
agy-daddy plugin install npm:@agy-daddy/plugin-proxy
agy-daddy plugin install github:agy-daddy/agy-plugin-design#v0.2.0
agy-daddy plugin install local:/path/to/my-plugin

# Symlink a local plugin directory for active development
agy-daddy plugin link /path/to/my-plugin

# Lifecycle, updates, rollback & pinning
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

# Marketplace sources & capability audit
agy-daddy marketplace list
agy-daddy marketplace refresh
agy-daddy marketplace source list
agy-daddy audit list --limit 20
agy-daddy audit stats
```

---

## 6. Troubleshooting

| Symptom | Check & Fix |
|---|---|
| `CDP port not reachable` | Ensure Antigravity was launched via `agy-daddy live` / `agy-daddy launcher` (or with `--remote-debugging-port`), then run `agy-daddy doctor --json`. |
| `Gatekeeper blocked launcher on macOS` | Run `xattr -cr '/Applications/Agy-Daddy Launcher.app'` or right-click → **Open**. |
| `T1/T2 plugin capability blocked` | Open Settings → Agy-Daddy → Discover, review the requested permissions, and approve the capability prompt. |
| `Pre-send redaction intercepted message` | Review the masked secret preview (e.g. `sk-***890`) in the composer modal, or test patterns locally with `agy-daddy redact "<text>" --json`. |
