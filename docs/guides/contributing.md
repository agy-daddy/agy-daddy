English | [简体中文](./contributing.zh-CN.md)

# Contributing to Agy-Daddy

This guide provides a contributor entry point to the **Agy-Daddy** monorepo, covering package layout, local setup, testing, branch/commit conventions, CI gates, VM visual verification, and release engineering. For the full governance policy, see [`agy-daddy-.github/CONTRIBUTING.md`](../../agy-daddy-.github/CONTRIBUTING.md).

---

## 1. Monorepo Package Structure

| Path | Package / Role | Notes |
|---|---|---|
| [`agy-daddy-host/`](../../agy-daddy-host/README.md) | `@agy-daddy/host` | Thin declarative CDP microkernel, worker runtime, SDK, CLI, Shadow DOM renderer |
| `agy-daddy-plugin-*` (15 `T0` + 2 `T1`) | `@agy-daddy/plugin-*` | 15 official `T0` plugins + 2 in-repo `T1` plugins (`telegram`, `pi-agent`) |
| [`agy-daddy-plugin-template/`](../../agy-daddy-plugin-template/README.md) | `@agy-daddy/plugin-template` | Minimal `isolated`-world plugin scaffold (`example.hello`) |
| [`agy-daddy-registry/`](../../agy-daddy-registry/README.md) | `@agy-daddy/registry` | Trust index (`registry.json`), 15 canonical DOM anchors (`anchors.json`), Antigravity fixtures |
| [`agy-daddy-.github/`](../../agy-daddy-.github/) | Org Governance | `CONTRIBUTING.md`, `REVIEW_CHECKLIST.md`, `LICENSE_AUDIT.md`, `CODE_OF_CONDUCT.md`, RFCs |
| [`docs/`](../../docs/) | Guides & Specs | `guides/`, `assets/screenshots/`, `pc-web-harness/`, `release-engineering.md` |

---

## 2. Local Setup & Testing

No root `npm install` is needed (Node.js `>= 22.4.0`, zero runtime dependencies):

```sh
# Full CI-equivalent verification (build + 8 gates + all tests)
npm run verify

# Targeted checks
npm run build           # Build agy-daddy-host/dist/host-renderer.js
npm run verify:gates    # Run all 8 static, registry, and packaging gates
npm test                # Run unit & contract tests across all packages
npm run analyze         # Analyze bundle and tarball sizes

# Single package test run
cd agy-daddy-host && AGY_DADDY_TEST_MODE=1 node --test test/*.test.js
```

> **Optional Frontend UIs**: Only run `npm install` inside `agy-daddy-plugin-web/web` or `agy-daddy-plugin-remote/web` if you modify their `web/src/` files. Rebuild `dist/web/index.html` and never commit `node_modules/`.

---

## 3. Contribution & Review Workflow

```mermaid
flowchart LR
    Fork["Fork & Branch<br/>(type/scope-desc)"] --> Code["Implement & Test<br/>(npm run verify)"]
    Code --> Sync["Sync Derived Artifacts<br/>(dist / manifestSha512 / anchors)"]
    Sync --> VM["UI Changes?<br/>VM Visual Check (terminal-mac)"]
    VM --> PR["Open PR to main<br/>(Conventional Commits + Template)"]
    PR --> CI["GitHub Actions CI<br/>(Node 22.x npm run verify)"]
    CI --> Review["Maintainer Review<br/>& Squash Merge"]
```

### 3.1 Branch Naming & Conventional Commits

- **Protected `main`**: Direct pushes are prohibited; all changes land via PR + **Squash Merge**.
- **Branch format**: `<type>/<scope>-<short-desc>` (e.g., `feat/proxy-socks5`, `fix/host-cdp-reconnect`, `docs/v1.2.0-guides`).
- **Commit & PR title format**: `<type>(<scope>): <summary>` (`feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`).

### 3.2 PR Template, Review Checklist & CI Gates

1. Fill out [`.github/PULL_REQUEST_TEMPLATE.md`](../../.github/PULL_REQUEST_TEMPLATE.md) with change summary, verification outputs, and screenshots if UI changed.
2. Ensure all **8 static & registry gates** (`npm run verify:gates`) pass:
   - Zero runtime dependencies (`dependencies: {}`)
   - No removed legacy artifacts (`legacy-suite`, `migration.js`)
   - Valid `agy-plugin.json` (`world: "isolated"`, no `page:main-world` / `migrations`) & `settings.schema.json`
   - Purple theme & removed `registerSection` gate across plugin sources
   - Thin host renderer decoupling & theme gate
   - Byte-identical `anchors.json` parity (`host/data` == `registry`)
   - Registry SHA-512 digests & 15-anchor Antigravity fixture matrix
   - Release packaging compliance (`publishConfig.access = "public"`, clean `files` whitelist, `host` `prepublishOnly`)
3. For community `T1` plugin submissions, complete [`agy-daddy-.github/REVIEW_CHECKLIST.md`](../../agy-daddy-.github/REVIEW_CHECKLIST.md).

### 3.3 VM Visual Verification Requirement

Per repository policy (`AGENTS.md`), all GUI interactions and Antigravity UI screenshots for PR evidence must be captured inside the **`terminal-mac` virtual Mac** (see `.agents/skills/vm-ui-verification/SKILL.md`), never on the host desktop, and redacted before uploading.

---

## 4. Release Engineering

Coordinated monorepo releases (`v1.x.y`) and package-scoped releases (`plugin-<name>@x.y.z`) use OIDC Trusted Publishing and automated wrapper builds. See:
- [`docs/release-engineering.md`](../release-engineering.md) ([简体中文](../release-engineering.zh-CN.md))
- [`agy-daddy-.github/CONTRIBUTING.md`](../../agy-daddy-.github/CONTRIBUTING.md) ([简体中文](../../agy-daddy-.github/CONTRIBUTING_zh.md))
