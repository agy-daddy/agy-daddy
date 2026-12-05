# Contributing to Agy-Daddy

This guide provides a contributor entry point to the **Agy-Daddy** monorepo, covering package layout, local setup, testing, branch/commit conventions, CI gates, VM visual verification, and release engineering. For the full governance policy, see `agy-daddy-.github/CONTRIBUTING.md`.

## 1. Monorepo Package Structure

| Path | Package / Role | Notes |
|---|---|---|
| `agy-daddy-host/` | `@agy-daddy/host` | Thin declarative CDP microkernel, worker runtime, SDK, CLI, Shadow DOM renderer |
| `agy-daddy-plugin-*` (15 `T0` + 2 `T1`) | `@agy-daddy/plugin-*` | 15 official `T0` plugins + 2 in-repo `T1` plugins (`telegram`, `pi-agent`) |
| `agy-daddy-plugin-template/` | `@agy-daddy/plugin-template` | Minimal `isolated`-world plugin scaffold (`example.hello`) |
| `agy-daddy-registry/` | `@agy-daddy/registry` | Trust index (`registry.json`), 15 canonical DOM anchors (`anchors.json`), Antigravity fixtures |
| `agy-daddy-.github/` | Org Governance | `CONTRIBUTING.md`, `REVIEW_CHECKLIST.md`, `LICENSE_AUDIT.md`, `CODE_OF_CONDUCT.md`, RFCs |
| `docs/` | Guides & Specs | `guides/`, `assets/screenshots/`, `pc-web-harness/`, `release-engineering.md` |
| `docs-site/` | VitePress Docs Site | Bilingual (`en` / `zh`) documentation site deployed to GitHub Pages |

## 2. Local Setup & Testing

No root `npm install` is needed for core monorepo verification (Node.js `>= 22.4.0`, zero runtime dependencies):

```sh
# Full CI-equivalent verification (build + 8 gates + all tests)
npm run verify

# Targeted checks
npm run build           # Build agy-daddy-host/dist/host-renderer.js
npm run verify:gates    # Run all 8 static, registry, and packaging gates
npm test                # Run unit & contract tests across all packages
npm run analyze         # Analyze bundle and tarball sizes

# Documentation site build & preview
npm --prefix docs-site ci
npm run docs:build
npm run docs:preview
```

> **Optional Frontend UIs**: Only run `npm install` inside `agy-daddy-plugin-web/web` or `agy-daddy-plugin-remote/web` if you modify their `web/src/` files. Rebuild `dist/web/index.html` and never commit `node_modules/`.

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

### Branch Naming & Conventional Commits

- **Protected `main`**: Direct pushes are prohibited; all changes land via PR + **Squash Merge**.
- **Branch format**: `<type>/<scope>-<short-desc>` (e.g., `feat/proxy-socks5`, `fix/host-cdp-reconnect`, `docs/v1.2.0-site`).
- **Commit & PR title format**: `<type>(<scope>): <summary>` (`feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`).

### 8 Static & Registry CI Gates (`npm run verify:gates`)

1. Zero runtime dependencies (`dependencies: {}`) across root, host, registry, and all plugins
2. No removed legacy artifacts (`legacy-suite`, `migration.js`)
3. Valid `agy-plugin.json` (`world: "isolated"`, no `page:main-world` / `migrations`) & `settings.schema.json`
4. Purple theme & removed `registerSection` gate across plugin sources
5. Thin host renderer decoupling & theme gate
6. Byte-identical `anchors.json` parity (`host/data` == `registry`)
7. Registry SHA-512 digests & 15-anchor Antigravity fixture matrix
8. Release packaging compliance (`publishConfig.access = "public"`, clean `files` whitelist, `host` `prepublishOnly`)

### VM Visual Verification Requirement

Per repository policy (`AGENTS.md`), all GUI interactions and Antigravity UI screenshots for PR evidence must be captured inside the **`terminal-mac` virtual Mac** (see `.agents/skills/vm-ui-verification/SKILL.md`), never on the host desktop, and redacted before uploading.

## 4. Release Engineering

Coordinated monorepo releases (`v1.x.y`) and package-scoped releases (`plugin-<name>@x.y.z`) use OIDC Trusted Publishing and automated wrapper builds. See `docs/release-engineering.md` and `agy-daddy-.github/CONTRIBUTING.md`.
