[简体中文](./README.md) | English | [Docs Site (EN)](https://agy-daddy.github.io/agy-daddy/) | [文档站 (中文)](https://agy-daddy.github.io/agy-daddy/zh/)

# Agy-Daddy

A **100% zero-patch Chrome DevTools Protocol (CDP)** open plugin host and official plugin ecosystem for **Google Antigravity Desktop**—extending Antigravity without modifying `app.asar` or binaries, unlocking 10-language UI localization, usage/quota telemetry, hunk-level Git Diff review, an in-host Discover marketplace, PC Web workbench, and Mobile Remote PWA.

<p align="center">
  <img src="./docs/assets/demo.gif" alt="Agy-Daddy 15-second core feature demo" width="840" />
</p>

---

## 6 Real Pain Points Solved

1. **Client Updates Break Binary/ASAR Patches**: Traditional `app.asar` patches are overwritten or fail code-signing checks after every Antigravity update. Agy-Daddy attaches externally via CDP (`--remote-debugging-port=0`), surviving updates cleanly and leaving Antigravity untouched when stopped.
2. **English-Only UI & Dense Thinking Output**: `agy-daddy.zh-cn` provides reversible 10-language UI localization with instant switching and zero-token title/thinking translation while preserving code blocks.
3. **Context Cliffs & Quota Blind Spots**: Real-time topbar capsules track context window usage, cumulative tokens, streaming speed, `240K / 328K` cache cliff alerts, and Gemini / Claude 5h & weekly quota countdowns.
4. **Hard-to-Audit Bulk Agent Edits**: Right-sidebar Git Diff review supports file- and hunk-level Accept/Revert with automatic recovery points, backed by a dedicated high-risk approvals center.
5. **No Visibility or Approval Away from Desk**: Includes a local PC Web workbench (`127.0.0.1:18767`) and a Mobile Remote PWA (`18765`, loopback-only by default with optional Cloudflare Tunnel).
6. **Plugin Over-Privilege & Secret Leaks**: UI extensions run in Chrome's `isolated` world + Shadow DOM, Node workers run under `--permission` sandboxing with `T0/T1/T2` trust tiers, and pre-send secret `redactor` + capability `audit` guard outgoing prompts.

---

## Ask Antigravity to Install Itself

Copy and paste the prompt below into **Google Antigravity** (or any terminal-capable AI Coding Agent) to run pre-flight checks, install Agy-Daddy, and verify the setup automatically:

```text
Please follow https://raw.githubusercontent.com/agy-daddy/agy-daddy/main/docs/INSTALL_AGENT.md (or local docs/INSTALL_AGENT.md) to install and verify Agy-Daddy for me:
1. Check OS and Node.js version first; if Node.js >= 22.4.0 is unavailable, use the official one-click installer (install.sh / install.ps1, which reuses Antigravity's built-in Electron runtime without sudo).
2. Ensure the CLI shim directory is on PATH for this session, then run `agy-daddy doctor --json` and `agy-daddy plugin list` to verify installation.
3. Start the host via `agy-daddy live` (or `agy-daddy launcher`) and report the exact command output; if macOS Gatekeeper blocks the unsigned launcher, follow section 5 of INSTALL_AGENT.md.
```

> Full unambiguous agent installation, verification, rollback, and troubleshooting guide: [`docs/INSTALL_AGENT.md`](./docs/INSTALL_AGENT.md).

---

## Quick Start & Downloads

> **Prerequisite**: Install **Google Antigravity Desktop** first.

### Option 1: Cross-Platform Launcher Wrappers (Zero Node.js Required, Recommended)

Download and launch—no Node.js or npm needed (automatically reuses Antigravity's built-in Electron runtime):

| Platform | Asset File | Direct Download |
|---|---|---|
| **macOS** (Universal 14+) | `agy-daddy-launcher-macos.dmg` | [Download macOS DMG](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-launcher-macos.dmg) |
| **Windows** (x64 / ARM64) | `agy-daddy-launcher-windows-setup.exe` | [Download Windows Setup](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-launcher-windows-setup.exe) |
| **Linux** (Debian / Ubuntu / Mint) | `agy-daddy-launcher-linux.deb` | [Download Linux .deb](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-launcher-linux.deb) |
| **Linux** (Fedora / RHEL / openSUSE) | `agy-daddy-launcher-linux.rpm` | [Download Linux .rpm](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-launcher-linux.rpm) |
| **Linux** (Universal x86_64) | `agy-daddy-launcher-linux.AppImage` | [Download Linux AppImage](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-launcher-linux.AppImage) |
| **SHA-256 Checksums** | `agy-daddy-wrappers-sha256sums.txt` | [Download SHA256SUMS](https://github.com/agy-daddy/agy-daddy/releases/latest/download/agy-daddy-wrappers-sha256sums.txt) |

- **macOS**: Open the `.dmg` and drag `Agy-Daddy Launcher.app` into **Applications**. If Gatekeeper blocks an unsigned copy, right-click the app in Applications → **Open**, or run `xattr -cr '/Applications/Agy-Daddy Launcher.app'`.
- **Windows**: Run `agy-daddy-launcher-windows-setup.exe` (no administrator rights required). If SmartScreen prompts, choose **More info** → **Run anyway**. Uninstall anytime from Windows **Apps & features**.
- **Linux**: Install via `sudo apt install ./agy-daddy-launcher-linux.deb` or `sudo dnf install ./agy-daddy-launcher-linux.rpm`, then run `agy-daddy-launcher` (or use `.AppImage` on x86_64). Tray support requires Python 3 + PyGObject + GTK 3 (`python3-gi`, `gir1.2-gtk-3.0`).

### Option 2: One-Click Script Install (Zero Node.js Required)

Automatically verifies SHA-512 integrity and installs `@agy-daddy/host` + the 4 core official `T0` plugins by default (`zh-cn` / `quota` / `context` / `remote`; install remaining official plugins on demand in Discover, or pass `--all` / `-All` for all official `T0` plugins):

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

# 2. Install the 4 core official T0 plugins by default (zh-cn / quota / context / remote)
agy-daddy plugin install --official

# Or install all 18 official T0 plugins at once:
# agy-daddy plugin install --official --all

# 3. Install optional T1 plugins (examples)
agy-daddy plugin install community.pi-agent
agy-daddy plugin install community.telegram-notifier

# 4. Run diagnostics and start live CDP injection or tray launcher
agy-daddy doctor --json
agy-daddy live
agy-daddy launcher
```

> For additional CLI flags, Discover marketplace usage, and clean uninstall steps, see [`docs/INSTALL_AGENT.md`](./docs/INSTALL_AGENT.md), [`docs/guides/plugin-installation.md`](./docs/guides/plugin-installation.md), and [`SECURITY.md`](./SECURITY.md).

---

## Ecosystem Comparison (Verified 2026-12)

| Project | License | Integration | Positioning & Capabilities | Cross-Platform & Install Bar | Strengths & Best Fit |
|---|---|---|---|---|---|
| **[Agy-Daddy](https://github.com/agy-daddy/agy-daddy)** | MIT | Zero-patch CDP + sandboxed plugin host | Full-stack plugin platform (18 official `T0` plugins: 10-lang i18n, usage/quota, Git Diff review, approvals/lifecycle, Discover marketplace, PC Web, Mobile Remote PWA) | macOS / Windows / Linux; zero-Node launchers & one-click scripts (macOS currently unsigned—right-click Open or `xattr -cr`) | Best for users wanting an all-in-one extensible platform with sandboxing, marketplace, and mobile remote approvals; defaults to 4 core plugins on first install (remaining plugins available on demand in Discover or via `--official --all`) |
| **[agy-powertools](https://github.com/WhiteBr1ck/agy-powertools)** | MIT | Zero-patch CDP + read-only local DB | UI localization, Codex-style compact layout, phase reporting, context/cache monitor, session branching, usage panel | macOS / Windows / Linux; requires Node.js `>= 22.13` + platform install script | Mature high-star community suite with polished layout & local usage views; great for turnkey UX enhancement |
| **[antigravity-context-viewer](https://github.com/elviscjn-cjn/antigravity-context-viewer)** | MIT | `plugin.json` + Sidecar + CDP injection | Context window/quota/TPS/heatmap/cost telemetry, auto model-switching, zero-patch i18n, unified CLI | Cross-platform; supports official plugin format & CLI integration | Focused on deep context & usage observability with official plugin distribution; lightweight with zero bloat |
| **[antigravity-langpack](https://github.com/CHANPAJN/antigravity-langpack)** | MIT | Zero-patch CDP daemon | Dedicated 15-language UI localization (DOM-isolated from code blocks) + AI reply language sync | macOS / Windows / Linux; one-line `sudo`-free install | Ultra-lightweight, single-purpose localization without altering workflows or layout |
| **[AntiGravity-AutoAccept](https://github.com/yazanbaker94/AntiGravity-AutoAccept)** | MIT | CDP (debug port) + DOM observer | Auto-approves Agent file edits, terminal commands, and tool calls | Requires launching with `--remote-debugging-port=9333` | Eliminates repetitive confirmation clicks; minimal single-purpose script |

> Each project serves a distinct scope (full-stack plugin platform vs. lightweight single-purpose tools)—choose what fits your workflow best.

---

## Showcase (`v1.2.0`)

All screenshots below were captured on `terminal-mac` running Antigravity with `agy-daddy` v1.2.0 (see [`docs/assets/screenshots/MANIFEST.md`](./docs/assets/screenshots/MANIFEST.md)).

| Unified Topbar & Quota Popover | In-Host Discover Marketplace |
|:---:|:---:|
| [![Unified Topbar and Popover](./docs/assets/screenshots/topbar-and-popover.png)](./docs/assets/screenshots/topbar-and-popover.png)<br><sub>**Unified Topbar & Popovers**: Shadow DOM telemetry capsules and live quota countdowns.</sub> | [![Discover Marketplace](./docs/assets/screenshots/discover-marketplace.png)](./docs/assets/screenshots/discover-marketplace.png)<br><sub>**Discover Marketplace**: Filter by category or trust tier (`T0`/`T1`/`T2`) and install with one click.</sub> |
| **Native Plugins Enhanced View (20K Budget)** | **Right Sidebar: Git Diff Review** |
| [![Native Plugins Enhanced View](./docs/assets/screenshots/customizations-center.png)](./docs/assets/screenshots/customizations-center.png)<br><sub>**Native Plugins Enhanced View**: Manage global/workspace `.agents/` Skills, Rules, Hooks, MCP, and 20K budget.</sub> | [![Right Sidebar Git Review](./docs/assets/screenshots/right-sidebar-git-review.png)](./docs/assets/screenshots/right-sidebar-git-review.png)<br><sub>**Git Diff Review**: File & hunk-level Accept/Revert with recovery points and GitHub views.</sub> |
| **Chat Navigation & Pre-Send Redaction** | **PC Web Workbench (`18767`) & Mobile PWA (`18765`)** |
| [![Chat Nav and Composer](./docs/assets/screenshots/chat-nav-and-composer.png)](./docs/assets/screenshots/chat-nav-and-composer.png)<br><sub>**Chat-Nav & Composer**: Floating turn navigation, multi-format export, and pre-send secret redaction.</sub> | [![PC Web Workbench](./docs/assets/screenshots/pc-web-workbench.png)](./docs/assets/screenshots/pc-web-workbench.png)<br><sub>**PC Web Workbench & Mobile PWA**: Three-column browser workbench and mobile remote synergy.</sub> |

---

## Official & Registry Plugin Matrix

Verified against [`agy-daddy-registry/registry.json`](./agy-daddy-registry/registry.json) (**18 official `T0` plugins** + **5 reviewed `T1` plugins**).

### Official `T0` Plugins (4 Default-Enabled Core + 14 On-Demand Optional, `v1.2.1`)

> Default 4 core plugins (`defaultEnabled: true`): `agy-daddy.zh-cn`, `agy-daddy.quota`, `agy-daddy.context`, `agy-daddy.remote`. The remaining 14 official plugins can be enabled on demand in Discover or installed together via `agy-daddy plugin install --official --all` (existing user upgrades keep installed plugins intact).

| Layer | Plugin ID | Package | Core Features & Entry |
|---|---|---|---|
| Layer 1 | `agy-daddy.proxy` | [`@agy-daddy/plugin-proxy`](./agy-daddy-plugin-proxy/README.md) | *(Optional / Deprecated observation, `defaultEnabled: false`)* Local forwarding gateway (`127.0.0.1:18766`); Antigravity v2.39+ supports OS proxy natively—keep only for no-TUN routing, SOCKS5 hot-switch, or Linux |
| Layer 1 | `agy-daddy.zh-cn` | [`@agy-daddy/plugin-zh-cn`](./agy-daddy-plugin-zh-cn/README.md) | Reversible 10-language UI localization, zero-token thinking/title translation |
| Layer 1 | `agy-daddy.cli` | [`@agy-daddy/plugin-cli`](./agy-daddy-plugin-cli/README.md) | Cross-platform terminal launcher with Rex / WezTerm / tmux multiplexer integration |
| Layer 1 | `agy-daddy.approvals` | [`@agy-daddy/plugin-approvals`](./agy-daddy-plugin-approvals/README.md) | Desktop high-risk operation approval center with anti-misclick confirmation, multi-worktree queue, and RecoveryPoint rollback |
| Layer 1 | `agy-daddy.github` | [`@agy-daddy/plugin-github`](./agy-daddy-plugin-github/README.md) | Per-project dual-mode GitHub auth (`gh` CLI or PAT via Keychain/Env), standardized `github` v1 service, and merge approval gating |
| Layer 1 | `agy-daddy.lifecycle` | [`@agy-daddy/plugin-lifecycle`](./agy-daddy-plugin-lifecycle/README.md) | Project lifecycle console connecting issues/tasks, parallel worktrees, headless scheduling, approval gates, and PR/CI/releases |
| Layer 2 | `agy-daddy.context` | [`@agy-daddy/plugin-context`](./agy-daddy-plugin-context/README.md) | Real-time context window telemetry, cumulative tokens, streaming speed, and 240K/328K cliff alerts |
| Layer 2 | `agy-daddy.usage` | [`@agy-daddy/plugin-usage`](./agy-daddy-plugin-usage/README.md) | Token usage ledger, API reference cost conversion, subscription tracking, and 52-week heatmap |
| Layer 2 | `agy-daddy.chat-nav` | [`@agy-daddy/plugin-chat-nav`](./agy-daddy-plugin-chat-nav/README.md) | Floating turn navigation, full-text/regex chat search, multi-format export (MD/PNG/HTML/PDF), inline file editor |
| Layer 2 | `agy-daddy.sidebar` | [`@agy-daddy/plugin-sidebar`](./agy-daddy-plugin-sidebar/README.md) | Non-invasive left sidebar: project grouping, drag-to-reorder, Git worktree subgroups, session sandbox binding |
| Layer 2 | `agy-daddy.viewer` | [`@agy-daddy/plugin-viewer`](./agy-daddy-plugin-viewer/README.md) | Local HTTP 206 Omni File Viewer (media waveforms, virtualized CSV/TSV, SVG, fonts) & Right Sidebar Git Diff review |
| Layer 2 | `agy-daddy.customizations` | [`@agy-daddy/plugin-customizations`](./agy-daddy-plugin-customizations/README.md) | Native Plugins Enhanced View for global/workspace `.agents/` Skills, Rules, Hooks, MCP, and 20K budget monitor |
| Layer 3 | `agy-daddy.quota` | [`@agy-daddy/plugin-quota`](./agy-daddy-plugin-quota/README.md) | Gemini / Claude dual-pool quota capsule with 5h/weekly reset countdown popovers |
| Layer 3 | `agy-daddy.composer` | [`@agy-daddy/plugin-composer`](./agy-daddy-plugin-composer/README.md) | Prompt quick actions, ghost follow-up completion, prompt optimization, Auto-Accept, and pre-send secret redaction |
| Layer 3 | `agy-daddy.theme` | [`@agy-daddy/plugin-theme`](./agy-daddy-plugin-theme/README.md) | Visual theme & optical customization: zero-change default, optical presets, component styling, optional motion afterglow |
| Layer 4 | `agy-daddy.remote` | [`@agy-daddy/plugin-remote`](./agy-daddy-plugin-remote/README.md) | Mobile Remote PWA server (`18765`), 4-channel / Cloudflare Tunnel, multi-browser isolation, and Topbar QR popover |
| Layer 4 | `agy-daddy.web` | [`@agy-daddy/plugin-web`](./agy-daddy-plugin-web/README.md) | Local PC Web Workbench (`18767`): live chat stream, workspace file tree, Git Diff, Artifacts, and host admin console |
| Layer 4 | `agy-daddy.pet` | [`@agy-daddy/plugin-pet`](./agy-daddy-plugin-pet/README.md) | Desktop transparent overlay & PC-Web synced companion pet: 12 MIT vector themes, custom import, token-rate reactions |

### Reviewed `T1` Plugins (5 Registry Plugins, `defaultEnabled: false`)

| Layer | Plugin ID | Version | Package / Repo | Core Features & Entry |
|---|---|---|---|---|
| Layer 4 | `agy-daddy.design` | `0.2.0` | [`agy-daddy/agy-plugin-design`](https://github.com/agy-daddy/agy-plugin-design.git) | Local-first Antigravity visual design workbench (slides, infinite canvas, design system, dashboard, motion) synced with `<workspace>/.design/` |
| Layer 4 | `community.telegram-notifier` | `1.2.1` | [`@agy-daddy/plugin-telegram`](./agy-daddy-plugin-telegram/README.md) | Community `T1` notification channel via `host.notifications`: pushes turn-end, approval-wait, and error alerts via Telegram Bot API |
| Layer 4 | `community.pi-agent` | `1.2.1` | [`@agy-daddy/plugin-pi-agent`](./agy-daddy-plugin-pi-agent/README.md) | Community `T1` external agent adapter via `host.agents`: connects local `pi` coding agent CLI to the Right Sidebar External Agent panel |
| Layer 4 | `community.codex-agent` | `1.2.1` | [`@agy-daddy/plugin-codex-agent`](./agy-daddy-plugin-codex-agent/README.md) | Community `T1` external agent adapter: connects local or WSL OpenAI Codex CLI via `codex-acp` with Worktree isolation |
| Layer 4 | `community.claude-code-agent` | `1.2.1` | [`@agy-daddy/plugin-claude-code-agent`](./agy-daddy-plugin-claude-code-agent/README.md) | Community `T1` external agent adapter: connects local or WSL Claude Code CLI via ACP bridge with redacted auth diagnostics |

### Plugin Starter Template

| Role | Plugin ID | Package | Description |
|---|---|---|---|
| Starter | `example.hello` | [`@agy-daddy/plugin-template`](./agy-daddy-plugin-template/README.md) | Minimal `isolated`-world plugin scaffold (`1.2.1`) for new contributors and third-party developers |

---

## Architecture & Documentation

Full System Architecture Mermaid diagrams, the four-realm event bus, `isolated`-world bridge details, and the `T0/T1/T2` trust model live on the documentation site:

- **System Architecture & Three-Tier Trust Model**: [Docs Site](https://agy-daddy.github.io/agy-daddy/guide/overview) | [`docs-site/guide/overview.md`](./docs-site/guide/overview.md) ([简体中文](./docs-site/zh/guide/overview.md))
- **AI Agent Install Guide**: [`docs/INSTALL_AGENT.md`](./docs/INSTALL_AGENT.md)
- **GitHub Pages Docs Site**: [English (`https://agy-daddy.github.io/agy-daddy/`)](https://agy-daddy.github.io/agy-daddy/) | [简体中文 (`https://agy-daddy.github.io/agy-daddy/zh/`)](https://agy-daddy.github.io/agy-daddy/zh/)
- **Security Policy & Clean Uninstall**: [`SECURITY.md`](./SECURITY.md)
- **Contributing & Code of Conduct**: [Contributing Guide (`.github/CONTRIBUTING.md`)](./.github/CONTRIBUTING.md) | [Code of Conduct (`.github/CODE_OF_CONDUCT.md`)](./.github/CODE_OF_CONDUCT.md)
- **Local Verification (From Source)**: Run `npm run verify` (zero root `dependencies`, Node.js `>= 22.4.0`) or `npm run docs:build`

---

## License

This project is licensed under the **[MIT License](./LICENSE)**. Upstream attributions, clean-room exclusions, and per-package notice requirements are documented in [`agy-daddy-.github/LICENSE_AUDIT.md`](./agy-daddy-.github/LICENSE_AUDIT.md).
