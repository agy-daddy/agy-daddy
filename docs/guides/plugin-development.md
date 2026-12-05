English | [简体中文](./plugin-development.zh-CN.md)

# Plugin Development & SDK Guide

This guide covers everything needed to build, test, and publish a sandboxed plugin for `@agy-daddy/host` v1.2.0.

---

## 1. Quick Start from Template

Start from [`agy-daddy-plugin-template/`](../../agy-daddy-plugin-template/) or generate a scaffold with `@agy-daddy/host/sdk`:

```sh
node -e '
  const { createPluginScaffold } = require("./agy-daddy-host/sdk");
  createPluginScaffold("./my-agy-plugin", {
    id: "your-publisher.my-plugin",
    publisher: "your-publisher",
    displayName: "My Plugin"
  });
'
```

Minimal plugin layout:

```text
my-agy-plugin/
├── agy-plugin.json        # Manifest (world: "isolated", permissions, contributes)
├── settings.schema.json   # Declarative settings & action buttons
├── package.json           # Zero runtime dependencies ("dependencies": {})
├── src/
│   ├── node.js            # Node worker entry: activate(host) / deactivate()
│   └── renderer.js        # Isolated-world UI entry: mount(ctx)
└── test/
    └── plugin.test.js     # Contract tests using createMockHostHarness()
```

---

## 2. Manifest (`agy-plugin.json`) & Settings Schema

### 2.1 Manifest Rules

All plugins must declare `"world": "isolated"` and must **never** request `"page:main-world"` or legacy `"migrations"`:

```json
{
  "schemaVersion": 1,
  "id": "your-publisher.my-plugin",
  "publisher": "your-publisher",
  "version": "1.0.0",
  "license": "MIT",
  "displayName": { "en": "My Plugin", "zh-CN": "我的插件" },
  "description": { "en": "Example isolated plugin", "zh-CN": "示例隔离插件" },
  "engines": { "agyDaddy": "^1.2.0" },
  "main": "./src/node.js",
  "renderer": "./src/renderer.js",
  "world": "isolated",
  "activationEvents": ["onStartup"],
  "permissions": ["dom:write", "bridge:route"],
  "contributes": {
    "topbar.units": [],
    "rightSidebar.entries": [],
    "settingsPage.injections": [],
    "settings": { "schema": "./settings.schema.json" },
    "commands": []
  }
}
```

### 2.2 Declarative Settings (`settings.schema.json`)

- Mark sensitive fields (tokens, passwords, API keys) with `"secret": true` and `"writeOnly": true` so the host redacts them via `redactWriteOnlySettings()`.
- Declare `actions` buttons that trigger plugin commands or bridge routes directly from Antigravity's Settings modal.

---

## 3. Isolated-World Sandbox & Capability Policy

Plugins run in two isolated realms:
1. **Browser `isolated` world** (`src/renderer.js`): Zero `page:main-world` access, Shadow DOM isolation, cross-world messaging via `__agy_xworld_<nonce>`.
2. **Node `--permission` worker** (`src/node.js`): Enforced by [`agy-daddy-host/src/contracts/capability-policy.js`](../../agy-daddy-host/src/contracts/capability-policy.js) with sensitive calls logged to `logs/capability-audit.jsonl`.

### Capability-to-Trust Mapping (`CAPABILITY_POLICY_TABLE`)

| Capability | Category / Access | `T0` | `T1` | `T2` | Scope & Enforcement |
|---|---|---|---|---|---|
| `dom:read` | `dom` / `read` | `auto` | `auto` | `auto` | Read DOM in isolated renderer world |
| `dom:write` | `dom` / `write` | `auto` | `auto` | `auto` | Write DOM / Shadow DOM in isolated renderer world |
| `page:main-world` | `dom` / `control` | `auto` | `confirm` | `confirm` | Forbidden for all plugins by static gate |
| `rpc:read` | `rpc` / `read` | `auto` | `auto` | `auto` | Host IPC `RPC_READ_ALLOWLIST` |
| `rpc:write` | `rpc` / `write` | `auto` | `confirm` | `confirm` | Host IPC `RPC_WRITE_ALLOWLIST` |
| `bridge:route` | `bridge` / `write` | `auto` | `auto` | `auto` | Register local bridge routes |
| `fs:plugin-data` | `fs` / `write` | `auto` | `auto` | `auto` | Read/write own plugin data dir (`Node --permission`) |
| `fs:brain-read` | `fs` / `read` | `auto` | `auto` | `auto` | Read-only `~/.gemini/antigravity/brain` |
| `fs:user-files` | `fs` / `write` | `auto` | `warn-auto` | `confirm` | Workspace/user file access (sensitive paths blocked) |
| `net:listen` | `net` / `control` | `auto` | `warn-auto` | `confirm` | Bind local `127.0.0.1` HTTP/WS server |
| `net:outbound:*` | `net` / `write` | `auto` | `warn-auto` | `confirm` | Outbound HTTP/HTTPS (can scope to domain, e.g. `net:outbound:api.telegram.org`) |
| `process:spawn` | `process` / `exec` | `auto` | `confirm` | `confirm` | Spawn child processes |
| `host:launch-args` | `host` / `control` | `auto` | `confirm` | `confirm` | Influence Antigravity launch arguments |
| `host:control` | `host` / `control` | `auto` | `confirm` | `confirm` | Host lifecycle & control APIs |
| `native:install` | `native` / `write` | `auto` | `warn-auto` | `confirm` | Native rule/hook/MCP integration |
| `ui:desktop-overlay` | `ui` / `write` | `auto` | `warn-auto` | `confirm` | Transparent desktop overlay window |
| `notifications:channel` | `notifications` / `write` | `auto` | `warn-auto` | `confirm` | Register external notification channel (`host.notifications`) |
| `git:read` | `git` / `read` | `auto` | `warn-auto` | `confirm` | Read Git status, diffs, and recovery points (`host.git`) |
| `git:write` | `git` / `write` | `auto` | `confirm` | `confirm` | Stage/revert hunks with auto-recovery (`host.git`) |
| `github:read` | `github` / `read` | `auto` | `warn-auto` | `confirm` | Read repo/issues/PRs via local `gh` CLI (`host.github`) |
| `github:write` | `github` / `write` | `auto` | `confirm` | `confirm` | Comment/review issues & PRs (`host.github`) |
| `agents:adapter` | `agents` / `write` | `auto` | `warn-auto` | `confirm` | Register external CLI agent adapter (`host.agents`) |
| `env:*` | `env` / `read` | `auto` | `confirm` | `confirm` | Read environment variables (secret & dangerous vars blocked) |

---

## 4. Host Lifecycle & v1.2.0 Open Platform APIs

```mermaid
sequenceDiagram
    participant R as Renderer (src/renderer.js)
    participant H as Host Core (@agy-daddy/host)
    participant N as Node Worker (src/node.js)
    participant Ext as External CLI / API

    H->>N: activate(host)
    N->>H: host.bridge.registerRoute / host.agents / host.notifications
    H->>R: mount(ctx)
    R->>H: ctx.rightSidebar.registerEntry / ctx.settingsPage.register
    R->>H: Bridge / Service Request
    H->>H: Check Capability Policy + Redactor + Audit Log
    H->>N: Dispatch to Worker
    N->>Ext: Managed Execution (ctx.spawn / host.git / fetch)
    Ext-->>N: Stream / Response
    N-->>R: Redacted Events / UI Update
```

Full TypeScript contracts live in [`agy-daddy-host/sdk/index.d.ts`](../../agy-daddy-host/sdk/index.d.ts). Index of all v1.2.0 open API guides:

| Capability / Surface | SDK Entry | Authoritative Guide |
|---|---|---|
| **Right Sidebar Entries** | `ctx.rightSidebar.registerEntry` / `contributes["rightSidebar.entries"]` | [`RIGHT_SIDEBAR_API.md`](../../agy-daddy-host/docs/RIGHT_SIDEBAR_API.md) |
| **Native Settings Injection** | `ctx.settingsPage.register` / `contributes["settingsPage.injections"]` | [`SETTINGS_PAGE_API.md`](../../agy-daddy-host/docs/SETTINGS_PAGE_API.md) |
| **Task Notification Channels** | `host.notifications.registerChannel` (`notifications:channel`) | [`NOTIFICATIONS_API.md`](../../agy-daddy-host/docs/NOTIFICATIONS_API.md) |
| **Secret Redaction & Audit** | `require("@agy-daddy/host/sdk").redactor` & `host.audit` | [`REDACTION_AND_AUDIT.md`](../../agy-daddy-host/docs/REDACTION_AND_AUDIT.md) |
| **Local Git & GitHub** | `host.git.*` (`git:read`/`git:write`) & `host.github.*` (`github:read`/`github:write`) | [`GIT_AND_GITHUB_API.md`](../../agy-daddy-host/docs/GIT_AND_GITHUB_API.md) |
| **External Agent Adapters** | `host.agents.registerAdapter` (`agents:adapter`) | [`EXTERNAL_AGENTS_API.md`](../../agy-daddy-host/docs/EXTERNAL_AGENTS_API.md) |
| **Other Surface Designs** | Desktop Pet, Mobile Remote, PC Web Harness | [`DESKTOP_PET_DESIGN.md`](../../agy-daddy-host/docs/DESKTOP_PET_DESIGN.md), [`MOBILE_REMOTE_DESIGN.md`](../../agy-daddy-host/docs/MOBILE_REMOTE_DESIGN.md), [`WEB_HARNESS_DESIGN.md`](../../agy-daddy-host/docs/WEB_HARNESS_DESIGN.md) |

### 4.1 Real-World v1.2.0 Reference Examples

- **Git Diff & GitHub Right Sidebar** ([`agy-daddy-plugin-viewer`](../../agy-daddy-plugin-viewer/README.md)): Uses `ctx.rightSidebar`, `host.git`, and `host.github` for hunk-level Accept/Revert with automatic recovery points:

[![Right Sidebar Git Review](../assets/screenshots/right-sidebar-git-review.png)](../assets/screenshots/right-sidebar-git-review.png)

- **External CLI Agent (`T1`)** ([`agy-daddy-plugin-pi-agent`](../../agy-daddy-plugin-pi-agent/README.md)): Requests **only** `agents:adapter` (no `process:spawn` or `env:*` needed), uses `runtimeCheck` + `installGuide`, and delegates process group management to `host.agents`:

[![Right Sidebar External Agent](../assets/screenshots/right-sidebar-external-agent.png)](../assets/screenshots/right-sidebar-external-agent.png)

- **Notification Channel (`T1`)** ([`agy-daddy-plugin-telegram`](../../agy-daddy-plugin-telegram/README.md)): Requests `notifications:channel` + `net:outbound:api.telegram.org`, keeping conversation bodies out of outbound payloads by default.

- **Customizations & 20K Budget** ([`agy-daddy-plugin-customizations`](../../agy-daddy-plugin-customizations/README.md)): Combines `ctx.settingsPage` injection with a full-page `.agents/` manager:

[![Customizations Center](../assets/screenshots/customizations-center.png)](../assets/screenshots/customizations-center.png)

---

## 5. Testing, Compatibility Gates & Registry Submission

### 5.1 Local Debugging & Unit Tests

```sh
# Symlink your plugin into the local host runtime
./agy-daddy-host/bin/agy-daddy plugin link /path/to/my-agy-plugin

# Run headless smoke test & environment check
./agy-daddy-host/bin/agy-daddy dev smoke
./agy-daddy-host/bin/agy-daddy doctor --json

# Run plugin tests with clean-dispose verification
AGY_DADDY_TEST_MODE=1 node --test test/*.test.js
```

Always use `createMockHostHarness()` and `harness.assertCleanDispose(pluginId)` in tests to verify zero leaked DOM nodes, timers, observers, or bus listeners.

### 5.2 Theme & Compatibility Gates

- **Purple Theme Gate**: Use `var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa))` and never hardcode the 9 forbidden green/sky-blue/orange hex colors checked by `scripts/monorepo.js`.
- **15 Named DOM Anchors**: Rely on `agy-daddy-registry/anchors.json` rather than brittle DOM selectors.
- **Zero Runtime Dependencies**: Keep `"dependencies": {}` empty in `package.json`.

### 5.3 Submitting to `agy-daddy-registry` (`T1`)

1. Complete every item in [`agy-daddy-.github/REVIEW_CHECKLIST.md`](../../agy-daddy-.github/REVIEW_CHECKLIST.md) and include `LICENSE` (and `NOTICE` if applicable per [`LICENSE_AUDIT.md`](../../agy-daddy-.github/LICENSE_AUDIT.md)).
2. Compute your manifest SHA-512 digest:
   ```sh
   node -e 'const fs=require("fs"),c=require("crypto");console.log("sha512-"+c.createHash("sha512").update(fs.readFileSync("agy-plugin.json")).digest("base64"));'
   ```
3. Open a PR to [`agy-daddy-registry/registry.json`](../../agy-daddy-registry/registry.json) with your plugin metadata, `trustLevel: "T1"`, repository URL / npm package, and `manifestSha512`.
