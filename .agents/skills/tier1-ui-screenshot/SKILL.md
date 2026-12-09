---
name: tier1-ui-screenshot
description: Tier 1 headless Chromium screenshot and geometry verification for agy-daddy plugin settings forms, custom renderer panels, Web/PWA, and docs without terminal-mac VM.
---

# Tier 1 UI Screenshot & Geometry Verification

Use this skill for **Tier 1** UI changes that do not require macOS native APIs, Electron host cold-start/reload, or real Antigravity DOM selector verification.

## Tier 1 vs Tier 2 Scope

- **Tier 1 (Default — `npm run screenshot:plugin` / Playwright, no `terminal-mac` VM)**:
  - Plugin `settings.schema.json` generic settings forms
  - Plugin custom Web panels, topbar popovers, drawers, modals (`src/renderer.js`)
  - `agy-daddy.web` (`agy-daddy-plugin-web/web`), `plugin-remote` PWA (`agy-daddy-plugin-remote/web`), and `docs-site`
- **Tier 2 (Requires `terminal-mac` VM or real Antigravity)**:
  - Changes to real Antigravity DOM mount points or CDP injection selectors (`anchors.json`)
  - macOS native capabilities (`agy-daddy.pet` Swift overlay, system tray, native file dialogs)
  - Electron window or host cold-start / reload lifecycle interactions

## How to Run Tier 1 Plugin Screenshots

```bash
# Auto-detect mode (panel and/or settings) across light/dark and 1280x800, 1024x680
rtk bypass npm run screenshot:plugin -- --plugin agy-daddy-plugin-codex-agent --out /tmp/agyd-shot

# Force panel or settings mode, or customize themes/viewports
rtk bypass npm run screenshot:plugin -- --plugin agy-daddy-plugin-approvals --mode panel --themes light,dark --viewports 1280x800,1024x680 --out /tmp/agyd-shot --json
```

## Outputs & Assertions

Each run writes:
- `<plugin>-<mode>-<theme>-<w>x<h>.png` for every `(mode, theme, viewport)` combination
- `report.json` with `ok`, `pageErrors`, `consoleErrors`, and per-case `geometry` assertions:
  - `pageErrors.length === 0` and `consoleErrors.length === 0`
  - `docOverflow === false` (`document.documentElement.scrollWidth <= clientWidth + 1`)
  - `hasNonZeroContainer === true` (real compiled artifact mounted with non-zero bounding box)
  - Settings mode: `inViewport === true` (modal within viewport bounds) and `scrollOverflow === false`

Any assertion failure exits non-zero. Reviewers can re-run the exact command to independently verify the screenshots and `report.json`.
