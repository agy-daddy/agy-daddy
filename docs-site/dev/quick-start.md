# Plugin Development Quick Start & Manifest

This guide covers scaffolding, manifest rules, declarative settings, and the capability policy for `@agy-daddy/host` v1.2.0.

## 1. Quick Start from Template

Start from `agy-daddy-plugin-template/` or generate a scaffold with `@agy-daddy/host/sdk`:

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

## 2. Manifest (`agy-plugin.json`) & Settings Schema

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

### Declarative Settings (`settings.schema.json`)

- Mark sensitive fields (tokens, passwords, API keys) with `"secret": true` and `"writeOnly": true` so the host redacts them via `redactWriteOnlySettings()`.
- Declare `actions` buttons that trigger plugin commands or bridge routes directly from Antigravity's Settings modal.

## 3. Isolated-World Sandbox & Capability Policy

Plugins run in two isolated realms:
1. **Browser `isolated` world** (`src/renderer.js`): Zero `page:main-world` access, Shadow DOM isolation, cross-world messaging via `__agy_xworld_<nonce>`.
2. **Node `--permission` worker** (`src/node.js`): Enforced by `agy-daddy-host/src/contracts/capability-policy.js` with sensitive calls logged to `logs/capability-audit.jsonl`.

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
