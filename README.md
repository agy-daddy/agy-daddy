English | [简体中文](./agy-daddy-.github/README_zh.md) | [Docs Site (EN)](https://agy-daddy.github.io/agy-daddy/) | [文档站 (中文)](https://agy-daddy.github.io/agy-daddy/zh/)

# Agy-Daddy

A **100% zero-patch Chrome DevTools Protocol (CDP)** open plugin host and official plugin ecosystem monorepo for **Google Antigravity Desktop**.

Agy-Daddy extends Antigravity without modifying `app.asar` or application binaries. It combines a thin declarative microkernel host (`@agy-daddy/host`), a sandboxed `isolated`-world plugin ecosystem, an in-host **Discover** marketplace backed by a SHA-512 trust registry, and automated static/fixture compatibility gates.

---

## v1.2.0 Highlights

- **100% Zero-Patch CDP Architecture**: Attaches externally via Chrome DevTools Protocol—zero modifications to `app.asar` or binary files, surviving Antigravity client updates cleanly.
- **Zero-Node Out-of-the-Box Setup**: Cross-platform launcher wrappers and one-click install scripts automatically reuse Antigravity's built-in Electron runtime (`ELECTRON_RUN_AS_NODE=1`) to bootstrap `@agy-daddy/host` and official plugins.
- **15 Official `T0` Plugins + 3 Reviewed `T1` Plugins**: Full-stack productivity matrix across 4 layers—proxy gateway, 10-language UI translation, CLI launcher, context & usage telemetry, model quota monitor, chat navigation & multi-format export, omni file viewer & Git Diff reviewer, customizations center, composer quick actions & secret redaction, visual theme, desktop companion pet, PC Web workbench, Mobile Remote PWA, plus `T1` plugins (`agy-daddy.design`, `community.telegram-notifier`, `community.pi-agent`).
- **In-Host Discover Marketplace & Three-Tier Trust (`T0`/`T1`/`T2`)**: Browse, filter, install, update, pin, and audit plugins directly inside Antigravity or via CLI, with strict `isolated`-world sandboxing, Node `--permission` enforcement, and capability audit logs.
- **v1.2.0 Open Host Platform**: Declarative `rightSidebar.entries`, native `settingsPage.injections`, `host.notifications` channels, pre-send secret `redactor` & `audit`, `host.git` / `host.github` hunk-level review with recovery points, and `host.agents` external CLI agent adapter (`community.pi-agent`).
- **Dual-End Synergy (PC Web + Mobile Remote PWA)**: Manage workspaces, Git Diffs, and conversations from a desktop browser (`@agy-daddy/plugin-web`) or remotely on mobile (`@agy-daddy/plugin-remote`) over Cloudflare Tunnel.

---

## System Architecture

```mermaid
flowchart TB
    subgraph Client["Google Antigravity Desktop (Unpatched)"]
        MainWorld["Renderer Main World<br/>(Untouched app.asar)"]
        IsoWorld["Chrome Isolated World<br/>(Shadow DOM Topbar, Popovers, Right Sidebar, Settings)"]
        MainWorld <-->|"__agy_xworld_<nonce>"| IsoWorld
    end

    subgraph Host["@agy-daddy/host (Node.js >= 22.4.0 / Electron Node)"]
        CDP["CDP Injector & RPC Allowlist Proxy"]
        Bus["Four-Realm Event & Service Bus"]
        Workers["Isolated Plugin Workers<br/>(Node --permission + Capability Policy)"]
        Platform["v1.2.0 Open Host APIs<br/>(git / github / notifications / redactor / audit / agents)"]
        CDP <--> Bus
        Bus <--> Workers
        Workers --> Platform
    end

    subgraph Surfaces["External & Governance Surfaces"]
        PCWeb["PC Web Workbench<br/>(127.0.0.1:18767)"]
        MobilePWA["Mobile Remote PWA<br/>(18765 + Cloudflare Tunnel)"]
        Registry["agy-daddy-registry<br/>(SHA-512 + 15 Anchors)"]
    end

    IsoWorld <-->|"CDP + Local Bridge"| CDP
    Bus <--> PCWeb
    Bus <--> MobilePWA
    Registry -.->|"Trust & Manifest Verification"| Workers
```

---

## v1.2.0 Showcase

All screenshots below were captured on `terminal-mac` running Antigravity with `agy-daddy` v1.2.0 (see [`docs/assets/screenshots/MANIFEST.md`](./docs/assets/screenshots/MANIFEST.md)).

| Unified Topbar & Quota Popover | In-Host Discover Marketplace |
|:---:|:---:|
| [![Unified Topbar and Popover](./docs/assets/screenshots/topbar-and-popover.png)](./docs/assets/screenshots/topbar-and-popover.png)<br><sub>**Unified Topbar & Popovers**: Shadow DOM telemetry capsules (`usage`, `quota`, `cli`, `proxy`, `customizations`) and real-time quota countdowns.</sub> | [![Discover Marketplace](./docs/assets/screenshots/discover-marketplace.png)](./docs/assets/screenshots/discover-marketplace.png)<br><sub>**Discover Marketplace**: Browse official and community sources, filter by category or trust tier (`T0`/`T1`/`T2`), and install with one click.</sub> |
| **Native Plugins Enhanced View (20K Budget)** | **Right Sidebar: Git Diff Review** |
| [![Native Plugins Enhanced View](./docs/assets/screenshots/customizations-center.png)](./docs/assets/screenshots/customizations-center.png)<br><sub>**Native Plugins Enhanced View (`@agy-daddy/plugin-customizations`)**: Manage global and workspace `.agents/` Skills, Rules, Hooks, MCP, and 20K context budget.</sub> | [![Right Sidebar Git Review](./docs/assets/screenshots/right-sidebar-git-review.png)](./docs/assets/screenshots/right-sidebar-git-review.png)<br><sub>**Git Diff Review (`@agy-daddy/plugin-viewer`)**: File & hunk-level Accept/Revert with automatic recovery points and GitHub Issue/PR views.</sub> |
| **Right Sidebar: External Agents (`pi-agent`)** | **Native Settings Center & Notifications** |
| [![Right Sidebar External Agent](./docs/assets/screenshots/right-sidebar-external-agent.png)](./docs/assets/screenshots/right-sidebar-external-agent.png)<br><sub>**External Agents (`community.pi-agent`)**: Connect local CLI agents via `host.agents` with runtime detection, install guidance, and context handoff.</sub> | [![Settings Center](./docs/assets/screenshots/settings-center.png)](./docs/assets/screenshots/settings-center.png)<br><sub>**Native Settings Integration**: Declarative plugin schemas, notification channels, and redacted credential storage inside Antigravity settings.</sub> |
| **Chat Navigation & Pre-Send Redaction** | **Enhanced Sidebar & Desktop Pet** |
| [![Chat Nav and Composer](./docs/assets/screenshots/chat-nav-and-composer.png)](./docs/assets/screenshots/chat-nav-and-composer.png)<br><sub>**Chat-Nav & Composer**: Floating turn navigation, multi-format export, quick prompt actions, and pre-send secret redaction guard.</sub> | [![Sidebar and Pet](./docs/assets/screenshots/sidebar-and-pet.png)](./docs/assets/screenshots/sidebar-and-pet.png)<br><sub>**Sidebar & Companion Pet**: Workspace/worktree grouping (`@agy-daddy/plugin-sidebar`) and token-reactive desktop pet (`@agy-daddy/plugin-pet`).</sub> |
| **PC Web Workbench (`18767`)** | **Mobile Remote PWA (`18765`)** |
| [![PC Web Workbench](./docs/assets/screenshots/pc-web-workbench.png)](./docs/assets/screenshots/pc-web-workbench.png)<br><sub>**PC Web Workbench (`@agy-daddy/plugin-web`)**: Three-column browser workbench with live chat, workspace tree, Git Diff, and host console.</sub> | [![Mobile Remote PWA](./docs/assets/screenshots/mobile-remote-pwa.png)](./docs/assets/screenshots/mobile-remote-pwa.png)<br><sub>**Mobile Remote PWA (`@agy-daddy/plugin-remote`)**: Responsive mobile client with Git worktree switching, staging, and Cloudflare Tunnel support.</sub> |

---

## Quick Start & Installation

> **Prerequisite**: Install **Google Antigravity Desktop** first.

### Option 1: Cross-Platform Launcher Wrappers (Zero Node.js Required)

Download, extract, and launch—no Node.js or npm needed.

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

- **macOS**: Open the `.dmg` and drag `Agy-Daddy Launcher.app` into **Applications**. If Gatekeeper blocks an unsigned copy, right-click the app in Applications → **Open**, or run `xattr -cr '/Applications/Agy-Daddy Launcher.app'`.
- **Windows**: Run `agy-daddy-launcher-windows-setup.exe` (no administrator rights required). If SmartScreen prompts, choose **More info** → **Run anyway**. Uninstall anytime from Windows **Apps & features**.
- **Linux**: Install via `sudo apt install ./agy-daddy-launcher-linux.deb` or `sudo dnf install ./agy-daddy-launcher-linux.rpm`, then run `agy-daddy-launcher` (or launch from your application menu). On x86_64 you can also run `chmod +x agy-daddy-launcher-linux.AppImage && ./agy-daddy-launcher-linux.AppImage` (ARM64 Linux can use `.deb`, `.rpm`, or the one-click script below). Tray support requires Python 3 + PyGObject + GTK 3 (`python3-gi`, `gir1.2-gtk-3.0`).

### Option 2: One-Click Script Install (Zero Node.js Required)

Automatically verifies SHA-512 integrity and installs `@agy-daddy/host` + all 15 official `T0` plugins:

```sh
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/agy-daddy/agy-daddy/main/scripts/install.sh | bash
```

```powershell
# Windows (PowerShell)
irm https://raw.githubusercontent.com/agy-daddy/agy-daddy/main/scripts/install.ps1 | iex
```

### Option 3: npm / CLI Install (Node.js `>= 22.4.0`)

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

For full details on Discover Marketplace, Git/local installs, and trust approvals, see the **[Plugin Installation & Management Guide](./docs/guides/plugin-installation.md)**.

---

## Core Usage

- **Discover Marketplace**: Open Antigravity Settings → **Agy-Daddy** → **Discover**, or run `agy-daddy marketplace list` to browse and install plugins by trust tier (`T0` / `T1` / `T2`).
- **PC Web & Mobile Remote**: Run `agy-daddy web` to open the local PC Web Workbench (`127.0.0.1:18767`), or `agy-daddy remote` to view the Mobile Remote PWA link and QR pairing code (`18765`, with optional Cloudflare Tunnel).
- **Pre-Send Redaction & Capability Audit**: Run `agy-daddy redact "<text>" --json` to test secret detection locally, and `agy-daddy audit list` / `agy-daddy audit stats` to inspect sensitive capability usage.
- **Git Diff Approval & External Agents**: Open the right sidebar in Antigravity to review/accept/revert Git hunks with automatic recovery points, or switch to the External Agent tab (`community.pi-agent`) to delegate tasks with selective context handoff.

---

## Official & Registry Plugin Matrix (`v1.2.0`)

Verified against [`agy-daddy-registry/registry.json`](./agy-daddy-registry/registry.json) and workspace `package.json` manifests.

### Official `T0` Plugins (14 Default-Enabled + 1 Optional/Deprecated Observation, `v1.2.0`)

| Layer | Plugin ID | Package | Core Features & Entry |
|---|---|---|---|
| Layer 1 | `agy-daddy.proxy` | [`@agy-daddy/plugin-proxy`](./agy-daddy-plugin-proxy/README.md) | *(Optional / Deprecated observation, `defaultEnabled: false`)* Local forwarding gateway (`127.0.0.1:18766`); Antigravity v2.39+ supports OS proxy natively—keep only for no-TUN single-app routing, SOCKS5 hot-switching, or Linux |
| Layer 1 | `agy-daddy.zh-cn` | [`@agy-daddy/plugin-zh-cn`](./agy-daddy-plugin-zh-cn/README.md) | Reversible 10-language UI localization (`zh-CN`, `zh-TW`, `ja`, `ko`, `es`, `pt`, `fr`, `ru`, `it`, `en`), zero-token thinking/title translation |
| Layer 1 | `agy-daddy.cli` | [`@agy-daddy/plugin-cli`](./agy-daddy-plugin-cli/README.md) | Cross-platform terminal launcher with Rex / WezTerm / tmux multiplexer integration (Topbar `cli` capsule) |
| Layer 2 | `agy-daddy.context` | [`@agy-daddy/plugin-context`](./agy-daddy-plugin-context/README.md) | Real-time context window telemetry, cumulative tokens, streaming speed, and 240K/328K cliff alerts (Topbar / Composer capsule) |
| Layer 2 | `agy-daddy.usage` | [`@agy-daddy/plugin-usage`](./agy-daddy-plugin-usage/README.md) | Token usage ledger, API reference cost conversion, subscription tier tracking, and 52-week heatmap (Topbar `usage` capsule) |
| Layer 2 | `agy-daddy.chat-nav` | [`@agy-daddy/plugin-chat-nav`](./agy-daddy-plugin-chat-nav/README.md) | Floating turn navigation, full-text/regex chat search, multi-format export (MD/PNG/HTML/PDF), batch archive, inline file editor |
| Layer 2 | `agy-daddy.sidebar` | [`@agy-daddy/plugin-sidebar`](./agy-daddy-plugin-sidebar/README.md) | Non-invasive left sidebar enhancements: project grouping, drag-to-reorder, Git worktree subgroups, session sandbox binding |
| Layer 2 | `agy-daddy.viewer` | [`@agy-daddy/plugin-viewer`](./agy-daddy-plugin-viewer/README.md) | Local HTTP 206 Omni File Viewer (media waveforms, virtualized CSV/TSV, SVG, fonts) & Right Sidebar Git Diff review + GitHub panel |
| Layer 2 | `agy-daddy.customizations` | [`@agy-daddy/plugin-customizations`](./agy-daddy-plugin-customizations/README.md) | Native Plugins Enhanced View for global/workspace `.agents/` Skills, Rules, Hooks, MCP, plugins, and 20K token budget monitor |
| Layer 3 | `agy-daddy.quota` | [`@agy-daddy/plugin-quota`](./agy-daddy-plugin-quota/README.md) | Gemini / Claude dual-pool quota capsule with 5h/weekly reset countdown popovers (Topbar `quota` capsule) |
| Layer 3 | `agy-daddy.composer` | [`@agy-daddy/plugin-composer`](./agy-daddy-plugin-composer/README.md) | Prompt quick actions bar, ghost follow-up completion, prompt optimization, Auto-Accept, and pre-send secret redaction guard |
| Layer 3 | `agy-daddy.theme` | [`@agy-daddy/plugin-theme`](./agy-daddy-plugin-theme/README.md) | Visual theme & optical customization: zero-change default, optical presets, component styling, optional motion afterglow |
| Layer 4 | `agy-daddy.remote` | [`@agy-daddy/plugin-remote`](./agy-daddy-plugin-remote/README.md) | Mobile Remote PWA server (`18765`), 4-channel / Cloudflare Tunnel, multi-browser isolation, and Topbar QR popover |
| Layer 4 | `agy-daddy.web` | [`@agy-daddy/plugin-web`](./agy-daddy-plugin-web/README.md) | Local PC Web Workbench (`18767`): full chat stream, workspace file tree, Git Diff, Artifacts, and host admin console |
| Layer 4 | `agy-daddy.pet` | [`@agy-daddy/plugin-pet`](./agy-daddy-plugin-pet/README.md) | Desktop transparent overlay & PC-Web synced companion pet: 12 MIT vector themes, custom image import, token-rate reactions |

### Reviewed `T1` Plugins (3 Registry Plugins, `defaultEnabled: false`)

| Layer | Plugin ID | Version | Package / Repo | Core Features & Entry |
|---|---|---|---|---|
| Layer 4 | `agy-daddy.design` | `0.2.0` | [`agy-daddy/agy-plugin-design`](https://github.com/agy-daddy/agy-plugin-design.git) | Local-first Antigravity visual design workbench (slides, infinite canvas, design system, dashboard, motion) synced with `<workspace>/.design/` |
| Layer 4 | `community.telegram-notifier` | `1.2.0` | [`@agy-daddy/plugin-telegram`](./agy-daddy-plugin-telegram/README.md) | Community `T1` notification channel via `host.notifications`: pushes turn-end, approval-wait, and error alerts via Telegram Bot API |
| Layer 4 | `community.pi-agent` | `1.2.0` | [`@agy-daddy/plugin-pi-agent`](./agy-daddy-plugin-pi-agent/README.md) | Community `T1` external agent adapter via `host.agents`: connects local `pi` coding agent CLI to the Right Sidebar External Agent panel |

### Plugin Starter Template

| Role | Plugin ID | Package | Description |
|---|---|---|---|
| Starter | `example.hello` | [`@agy-daddy/plugin-template`](./agy-daddy-plugin-template/README.md) | Minimal `isolated`-world plugin scaffold (`1.2.0`) for new contributors and third-party developers |

---

## Documentation & Guides

- **GitHub Pages Docs Site**: [English (`https://agy-daddy.github.io/agy-daddy/`)](https://agy-daddy.github.io/agy-daddy/) | [简体中文 (`https://agy-daddy.github.io/agy-daddy/zh/`)](https://agy-daddy.github.io/agy-daddy/zh/)
- **Plugin Installation & Management**: [`docs/guides/plugin-installation.md`](./docs/guides/plugin-installation.md) ([简体中文](./docs/guides/plugin-installation.zh-CN.md))
- **Plugin Development & SDK Guide**: [`docs/guides/plugin-development.md`](./docs/guides/plugin-development.md) ([简体中文](./docs/guides/plugin-development.zh-CN.md))
- **Contributing Guide**: [`docs/guides/contributing.md`](./docs/guides/contributing.md) ([简体中文](./docs/guides/contributing.zh-CN.md)) & [`agy-daddy-.github/CONTRIBUTING.md`](./agy-daddy-.github/CONTRIBUTING.md) ([简体中文](./agy-daddy-.github/CONTRIBUTING_zh.md))
- **Host Open API References**: [`agy-daddy-host/docs/`](./agy-daddy-host/docs/) (`RIGHT_SIDEBAR_API.md`, `SETTINGS_PAGE_API.md`, `NOTIFICATIONS_API.md`, `REDACTION_AND_AUDIT.md`, `GIT_AND_GITHUB_API.md`, `EXTERNAL_AGENTS_API.md`)
- **Governance & Release Engineering**: [`agy-daddy-.github/`](./agy-daddy-.github/) (`REVIEW_CHECKLIST.md`, `LICENSE_AUDIT.md`, `CODE_OF_CONDUCT.md`) & [`docs/release-engineering.md`](./docs/release-engineering.md) ([简体中文](./docs/release-engineering.zh-CN.md))

---

## Local Verification (From Source)

Zero root `npm install` is needed (`dependencies: {}` across all packages, Node.js `>= 22.4.0`):

```sh
# Build host renderer & verify all 8 static/registry gates + full test suite
npm run verify

# Individual steps
npm run build           # Build agy-daddy-host/dist/host-renderer.js
npm run verify:gates    # Run all 8 static, registry, and packaging gates
npm test                # Run unit & contract tests across all packages
npm run analyze         # Analyze bundle and npm tarball sizes

# Local dev CLI helpers
./agy-daddy-host/bin/agy-daddy dev link-all
./agy-daddy-host/bin/agy-daddy doctor --json
./agy-daddy-host/bin/agy-daddy dev smoke
```

---

## License

This project is licensed under the **MIT License**. Upstream attributions, clean-room exclusions, and per-package notice requirements are documented in [`agy-daddy-.github/LICENSE_AUDIT.md`](./agy-daddy-.github/LICENSE_AUDIT.md).
