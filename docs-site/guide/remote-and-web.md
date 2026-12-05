# PC Web & Mobile Remote Synergy

Agy-Daddy v1.2.0 provides two complementary browser surfaces powered by the `@agy-daddy/host` four-realm event and service bus:

## 1. PC Web Workbench (`@agy-daddy/plugin-web`)

Start or open the local desktop browser workbench on `127.0.0.1:18767`:

```sh
agy-daddy web
```

![PC Web Workbench](/screenshots/pc-web-workbench.png)

- **Three-Column Layout**: Synced workspace/conversation tree, live streaming chat + Artifacts, and right-sidebar Git Diff / file viewer.
- **Host Admin Console**: Manage plugins, inspect telemetry, and review capability audit logs directly from the browser.

## 2. Mobile Remote PWA (`@agy-daddy/plugin-remote`)

Control Antigravity from your phone on port `18765` with optional Cloudflare Tunnel remote access:

```sh
agy-daddy remote
```

![Mobile Remote PWA](/screenshots/mobile-remote-pwa.png)

- **QR Code Pairing**: Click the topbar `remote` capsule inside Antigravity for an instant pairing QR code with session token.
- **Git Worktree & Staging**: Switch Git worktrees, inspect diffs, stage, and commit directly from the mobile viewport.
- **Multi-Browser Isolation**: Independent browser sessions stay isolated cleanly without leaking pairing tokens.
