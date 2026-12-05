# v1.2.0 Open Host Platform APIs

`@agy-daddy/host` v1.2.0 exposes a full set of declarative UI slots and Node worker capabilities with built-in capability checks, secret redaction, and audit logging.

## Host Lifecycle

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

## Open API Reference Index

Full TypeScript contracts live in `agy-daddy-host/sdk/index.d.ts`, and detailed specifications live in `agy-daddy-host/docs/`:

| Capability / Surface | SDK Entry | Authoritative Guide |
|---|---|---|
| **Right Sidebar Entries** | `ctx.rightSidebar.registerEntry` / `contributes["rightSidebar.entries"]` | `agy-daddy-host/docs/RIGHT_SIDEBAR_API.md` |
| **Native Settings Injection** | `ctx.settingsPage.register` / `contributes["settingsPage.injections"]` | `agy-daddy-host/docs/SETTINGS_PAGE_API.md` |
| **Task Notification Channels** | `host.notifications.registerChannel` (`notifications:channel`) | `agy-daddy-host/docs/NOTIFICATIONS_API.md` |
| **Secret Redaction & Audit** | `require("@agy-daddy/host/sdk").redactor` & `host.audit` | `agy-daddy-host/docs/REDACTION_AND_AUDIT.md` |
| **Local Git & GitHub** | `host.git.*` (`git:read`/`git:write`) & `host.github.*` (`github:read`/`github:write`) | `agy-daddy-host/docs/GIT_AND_GITHUB_API.md` |
| **External Agent Adapters** | `host.agents.registerAdapter` (`agents:adapter`) | `agy-daddy-host/docs/EXTERNAL_AGENTS_API.md` |

## Real-World v1.2.0 Reference Examples

### 1. Right Sidebar Git Diff & GitHub (`agy-daddy-plugin-viewer`)

Uses `ctx.rightSidebar`, `host.git`, and `host.github` for file and hunk-level Accept/Revert with automatic recovery points:

![Right Sidebar Git Review](/screenshots/right-sidebar-git-review.png)

### 2. External CLI Agent (`community.pi-agent`, `T1`)

Requests **only** `agents:adapter` (no `process:spawn` or `env:*` needed), implements `runtimeCheck` + `installGuide`, and delegates process group management to `host.agents`:

![Right Sidebar External Agent](/screenshots/right-sidebar-external-agent.png)

### 3. Notification Channel (`community.telegram-notifier`, `T1`)

Requests `notifications:channel` + `net:outbound:api.telegram.org`, keeping conversation bodies out of outbound payloads by default.

### 4. Customizations & 20K Context Budget (`agy-daddy-plugin-customizations`)

Combines `ctx.settingsPage` injection with a full-page `.agents/` manager:

![Customizations Center](/screenshots/customizations-center.png)
