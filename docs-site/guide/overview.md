# Overview & Architecture

**Agy-Daddy** is a **100% zero-patch Chrome DevTools Protocol (CDP)** open plugin host and official plugin ecosystem monorepo for **Google Antigravity Desktop**.

Instead of unpacking or modifying `app.asar`, Agy-Daddy attaches externally via CDP, runs UI extensions in Chrome's `isolated` world with Shadow DOM isolation, and executes Node.js plugin workers under strict `--permission` sandboxing.

## Why Zero-Patch CDP?

- **Client-update resilient**: Antigravity updates never break or overwrite your plugins.
- **Reversible by design**: Stop `@agy-daddy/host` and Antigravity returns to its untouched native state.
- **No main-world pollution**: Plugins never receive `page:main-world` access; cross-world communication goes through a nonce-scoped bridge (`__agy_xworld_<nonce>`).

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

## Three-Tier Trust & Sandbox Security Model

Every plugin declares `world: "isolated"` and its required `permissions` in `agy-plugin.json`. The host enforces a three-tier trust model (`T0` / `T1` / `T2`) defined in `agy-daddy-host/src/contracts/capability-policy.js`:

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
| **`T1` (Reviewed Community)** | Reviewed entries in `agy-daddy-registry` (`agy-daddy.design`, `community.telegram-notifier`, `community.pi-agent`, `community.codex-agent`, `community.claude-code-agent`) | Isolated Node worker (`--permission`), `warn-auto` notice for medium capabilities, explicit confirmation for high-risk capabilities. |
| **`T2` (Unverified / Third-Party)** | Direct `github:...`, `npm:...`, or `local:...` installs outside verified registries | Explicit user confirmation for all sensitive capabilities; **silent auto-updates are disabled**. |

## Next Steps

- [Installation & Usage](/guide/installation) — Zero-Node launchers, one-click install, Discover marketplace, and CLI.
- [Official & Registry Plugins](/guide/plugins) — Full v1.2.0 plugin matrix with screenshots.
- [Plugin Development Quick Start](/dev/quick-start) — Build your own isolated-world plugin.
