English | [简体中文](./plugin-installation.zh-CN.md)

# Plugin Installation & Management Guide

Agy-Daddy supports installing, updating, pinning, and auditing plugins from both the in-host **Discover** marketplace and the `agy-daddy` CLI.

---

## 1. In-Host Discover Marketplace

Open **Antigravity Settings → Agy-Daddy → Discover** (or click the gear icon in the unified topbar) to manage plugins visually:

[![Discover Marketplace](../assets/screenshots/discover-marketplace.png)](../assets/screenshots/discover-marketplace.png)

- **Source & Category Filters**: Filter by marketplace source (Official Registry or custom sources), category (`network`, `localization`, `productivity`, `observability`, `remote`, `appearance`, `design`, `notifications`, `agents`), or trust tier (`T0` / `T1` / `T2`).
- **One-Click Lifecycle**: Install, enable/disable, update, or uninstall directly from plugin cards.
- **Native Settings Integration**: Installed plugins render their `settings.schema.json` controls and declarative actions inside the settings modal:

[![Settings Center](../assets/screenshots/settings-center.png)](../assets/screenshots/settings-center.png)

---

## 2. Three-Tier Trust & Permission Approval Flow

Every plugin declares `world: "isolated"` and its required `permissions` in `agy-plugin.json`. The host enforces a three-tier trust model (`T0` / `T1` / `T2`) defined in [`agy-daddy-host/src/contracts/capability-policy.js`](../../agy-daddy-host/src/contracts/capability-policy.js):

```mermaid
flowchart TD
    Install["Install Plugin<br/>(Discover UI or CLI)"] --> Verify{"Verify Trust Tier<br/>& Manifest SHA-512"}
    Verify -->|"T0: Official Built-in"| AutoT0["Auto-Approved<br/>Isolated World + Node Worker"]
    Verify -->|"T1: Reviewed Registry"| CheckT1{"Requested Capabilities?"}
    CheckT1 -->|"Low-risk (dom/rpc:read/bridge)"| AutoT1["Auto-Approved"]
    CheckT1 -->|"Warn-auto (fs:user-files, net:listen,<br/>git:read, notifications:channel, agents:adapter)"| WarnT1["Warning Banner + Auto-Grant"]
    CheckT1 -->|"Confirm (process:spawn, rpc:write,<br/>git:write, github:write, host:control)"| Prompt["Explicit User Approval Required"]
    Verify -->|"T2: Unverified / Local / Git"| CheckT2{"Low-risk vs Sensitive?"}
    CheckT2 -->|"Low-risk only"| AutoT2["Auto-Approved (No Silent Auto-Update)"]
    CheckT2 -->|"Any Warn-auto or Confirm cap"| Prompt
    Prompt -->|"Approved"| Active["Plugin Activated<br/>(All Sensitive Calls Logged to Audit)"]
    Prompt -->|"Denied"| Blocked["Capability Blocked (PERMISSION_DENIED)"]
```

| Trust Tier | Source | Sandbox & Update Policy |
|---|---|---|
| **`T0` (Official)** | Official monorepo plugins in `agy-daddy-registry` | `world: "isolated"`, all declared capabilities auto-granted, supports official updates. |
| **`T1` (Reviewed Community)** | Reviewed entries in `agy-daddy-registry` (e.g. `agy-daddy.design`, `community.telegram-notifier`, `community.pi-agent`) | Isolated Node worker (`--permission`), `warn-auto` notice for medium capabilities, explicit confirmation for high-risk capabilities (`process:spawn`, `rpc:write`, `git:write`, `github:write`, `host:control`, `env:*`). |
| **`T2` (Unverified / Third-Party)** | Direct `github:...`, `npm:...`, or `local:...` installs outside verified registries | Explicit user confirmation for all sensitive capabilities; **silent auto-updates are disabled**. |

---

## 3. CLI Installation & Management

### 3.1 Install Plugins

```sh
# Install all 15 official T0 plugins
agy-daddy plugin install --official

# Install from preview (next) channel or custom npm mirror
agy-daddy plugin install --official --tag next --registry https://registry.npmmirror.com

# Install a registry plugin by ID (T0 or T1)
agy-daddy plugin install community.pi-agent
agy-daddy plugin install community.telegram-notifier

# Install from npm, GitHub, or local directory
agy-daddy plugin install npm:@agy-daddy/plugin-proxy
agy-daddy plugin install github:agy-daddy/agy-plugin-design#v0.2.0
agy-daddy plugin install local:/path/to/my-plugin
```

### 3.2 Local Development Symlink

For active plugin development, symlink a local directory without copying files:

```sh
# Link a single plugin directory
agy-daddy plugin link /path/to/my-plugin

# Link all monorepo official plugins at once (from repo root)
./agy-daddy-host/bin/agy-daddy dev link-all
```

### 3.3 Lifecycle, Pinning, Updates & Rollback

```sh
# List installed plugins, versions, and trust/enable status
agy-daddy plugin list

# Check for available updates
agy-daddy plugin check

# Update a specific plugin or all targets
agy-daddy plugin update agy-daddy.proxy
agy-daddy update --check
agy-daddy update --target all --yes

# Enable / disable / rollback / uninstall a plugin
agy-daddy plugin enable community.pi-agent
agy-daddy plugin disable community.pi-agent
agy-daddy plugin rollback agy-daddy.proxy
agy-daddy plugin uninstall community.pi-agent --yes

# Pin a plugin to prevent automatic updates (use --off to unpin)
agy-daddy plugin pin agy-daddy.proxy
agy-daddy plugin pin agy-daddy.proxy --off
```

### 3.4 Marketplace Sources & Capability Audit

```sh
# Browse available plugins from configured marketplace sources
agy-daddy marketplace list
agy-daddy marketplace refresh

# Manage custom marketplace sources
agy-daddy marketplace source list
agy-daddy marketplace source add <id> <url>
agy-daddy marketplace source test <id>
agy-daddy marketplace source remove <id>

# Inspect sensitive capability audit logs
agy-daddy plugin audit
agy-daddy audit list --limit 20
agy-daddy audit stats
```

---

## 4. Next Steps

- Build your own plugin: [Plugin Development & SDK Guide](./plugin-development.md)
- Contribute to the monorepo: [Contributing Guide](./contributing.md)
