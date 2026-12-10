# Official & Registry Plugins (`v1.2.0`)

Agy-Daddy ships **16 official `T0` plugins** (15 `defaultEnabled: true` + `agy-daddy.proxy` `defaultEnabled: false` in deprecated observation, version `1.2.0`) and **3 reviewed `T1` plugins** (`defaultEnabled: false`), plus a minimal starter template (`example.hello`).

## Unified Topbar & Telemetry Showcase

![Unified Topbar and Quota Popover](/screenshots/topbar-and-popover.png)

## Official `T0` Plugins (15 Default-Enabled + 1 Optional/Deprecated Observation)

| Layer | Plugin ID | Package | Core Features & Entry |
|---|---|---|---|
| **Layer 1** | `agy-daddy.proxy` | `@agy-daddy/plugin-proxy` | *(Optional / Deprecated observation, `defaultEnabled: false`)* Local forwarding gateway (`127.0.0.1:18766`); Antigravity v2.39+ supports OS proxy natively—keep only for no-TUN single-app routing, SOCKS5 hot-switching, or Linux |
| **Layer 1** | `agy-daddy.zh-cn` | `@agy-daddy/plugin-zh-cn` | Reversible 10-language UI localization (`zh-CN`, `zh-TW`, `ja`, `ko`, `es`, `pt`, `fr`, `ru`, `it`, `en`), zero-token thinking/title translation |
| **Layer 1** | `agy-daddy.cli` | `@agy-daddy/plugin-cli` | Cross-platform terminal launcher with Rex / WezTerm / tmux multiplexer integration (Topbar `cli` capsule) |
| **Layer 2** | `agy-daddy.context` | `@agy-daddy/plugin-context` | Real-time context window telemetry, cumulative tokens, streaming speed, and 240K/328K cliff alerts (Topbar / Composer capsule) |
| **Layer 2** | `agy-daddy.usage` | `@agy-daddy/plugin-usage` | Token usage ledger, API reference cost conversion, subscription tier tracking, and 52-week heatmap (Topbar `usage` capsule) |
| **Layer 2** | `agy-daddy.chat-nav` | `@agy-daddy/plugin-chat-nav` | Floating turn navigation, full-text/regex chat search, multi-format export (MD/PNG/HTML/PDF), batch archive, inline file editor |
| **Layer 2** | `agy-daddy.sidebar` | `@agy-daddy/plugin-sidebar` | Non-invasive left sidebar enhancements: project grouping, drag-to-reorder, Git worktree subgroups, session sandbox binding |
| **Layer 2** | `agy-daddy.viewer` | `@agy-daddy/plugin-viewer` | Local HTTP 206 Omni File Viewer (media waveforms, virtualized CSV/TSV, SVG, fonts) & Right Sidebar Git Diff review + GitHub panel |
| **Layer 2** | `agy-daddy.customizations` | `@agy-daddy/plugin-customizations` | Customizations Center for global/workspace `.agents/` Skills, Rules, Hooks, MCP, plugins, and 20K token budget monitor |
| **Layer 3** | `agy-daddy.quota` | `@agy-daddy/plugin-quota` | Gemini / Claude dual-pool quota capsule with 5h/weekly reset countdown popovers (Topbar `quota` capsule) |
| **Layer 3** | `agy-daddy.composer` | `@agy-daddy/plugin-composer` | Prompt quick actions bar, ghost follow-up completion, prompt optimization, Auto-Accept, and pre-send secret redaction guard |
| **Layer 3** | `agy-daddy.theme` | `@agy-daddy/plugin-theme` | Visual theme & optical customization: zero-change default, optical presets, component styling, optional motion afterglow |
| **Layer 4** | `agy-daddy.remote` | `@agy-daddy/plugin-remote` | Mobile Remote PWA server (`18765`), 4-channel / Cloudflare Tunnel, multi-browser isolation, and Topbar QR popover |
| **Layer 4** | `agy-daddy.web` | `@agy-daddy/plugin-web` | Local PC Web Workbench (`18767`): full chat stream, workspace file tree, Git Diff, Artifacts, and host admin console |
| **Layer 4** | `agy-daddy.pet` | `@agy-daddy/plugin-pet` | Desktop transparent overlay & PC-Web synced companion pet: 12 MIT vector themes, custom image import, token-rate reactions |
| **Layer 4** | `agy-daddy.lifecycle` | `@agy-daddy/plugin-lifecycle` | [Project Lifecycle Console](/guide/lifecycle): Form A drawer (Kanban, zero-config Gantt with Milestones & deps, Pipeline), Headless CLI scheduler, and `main` MCP control |

### Highlighted `T0` Experiences

- **Customizations Center (`agy-daddy.customizations`)**:

![Customizations Center](/screenshots/customizations-center.png)

- **Right Sidebar Git Diff Review (`agy-daddy.viewer`)**:

![Right Sidebar Git Review](/screenshots/right-sidebar-git-review.png)

- **Chat-Nav & Pre-Send Redaction (`agy-daddy.chat-nav` + `agy-daddy.composer`)**:

![Chat Nav and Composer](/screenshots/chat-nav-and-composer.png)

- **Enhanced Sidebar & Desktop Pet (`agy-daddy.sidebar` + `agy-daddy.pet`)**:

![Sidebar and Pet](/screenshots/sidebar-and-pet.png)

---

## Reviewed `T1` Plugins (3 Registry Plugins)

| Layer | Plugin ID | Version | Package / Repo | Core Features & Entry |
|---|---|---|---|---|
| **Layer 4** | `agy-daddy.design` | `0.2.0` | `agy-daddy/agy-plugin-design` | Local-first Antigravity visual design workbench (slides, infinite canvas, design system, dashboard, motion) synced with `<workspace>/.design/` |
| **Layer 4** | `community.telegram-notifier` | `1.2.0` | `@agy-daddy/plugin-telegram` | Community `T1` notification channel via `host.notifications`: pushes turn-end, approval-wait, and error alerts via Telegram Bot API |
| **Layer 4** | `community.pi-agent` | `1.2.0` | `@agy-daddy/plugin-pi-agent` | Community `T1` external agent adapter via `host.agents`: connects local `pi` coding agent CLI to the Right Sidebar External Agent panel |

![Right Sidebar External Agent](/screenshots/right-sidebar-external-agent.png)

---

## Plugin Starter Template

| Role | Plugin ID | Package | Description |
|---|---|---|---|
| **Starter** | `example.hello` | `@agy-daddy/plugin-template` | Minimal `isolated`-world plugin scaffold (`1.2.0`) for new contributors and third-party developers |
