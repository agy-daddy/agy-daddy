# Agent-Facing Text Audit & 3×3 Blinded Ablation Experiment (AGYD-69)

> **Status**: Experimental Draft PR (`agent/builder/49204f238606`, rebased onto `origin/main` `dbb0793`, Step 2 baseline commit `5bbdbbf`)  
> **Model Under Test**: `gemini-4-hydrogen-medium` via `agy` CLI (`v1.5.25`)  
> **Scope**: Empirical audit of all **81** agent-facing & governance Markdown/config files (`588,131` bytes on `origin/main` `dbb0793`) in `agy-daddy`, mechanical gate migration (`Gates 9–12`), cleanly isolated 3×3 blinded ablation with real `read_file` transcript auditing, and evidence-based pruning.

---

## Executive Summary

1. **Before vs. After Active Workspace Agent Surface (`AGENTS.md` + `.agents/**`)**:
   - **All files (Markdown + `.agents` JSON config)**: `61,347` bytes (19 files) → `8,538` bytes (4 files: `AGENTS.md` `1,044` B + `.agents/skills/vm-ui-verification/SKILL.md` `6,666` B + `.agents/config.json` `158` B + `.agents/mcp_config.json` `670` B), a **-52,809 bytes (-86.1%)** reduction.
   - **Markdown prose only (`AGENTS.md` + `.agents/**/*.md`)**: `59,857` bytes → `7,710` bytes, a **-52,147 bytes (-87.1%)** reduction.
   - **Stale instruction drift caught & fixed**: Root `AGENTS.md` on `origin/main` (`dbb0793`) instructed agents to run `pnpm test` and `pnpm tsc --noEmit`, whereas the repo uses `npm run verify` / `npm run verify:gates` / `npm test` (no `pnpm`, no root `tsconfig.json`). Replaced with verified commands.
2. **Mechanical Gate Migration (Step 2 — `scripts/monorepo.js`, `scripts/test/governance-gates.test.js`)**:
   - Promoted 4 checklist/governance rules from `agy-daddy-.github/REVIEW_CHECKLIST.md` & `agy-daddy-.github/CONTRIBUTING.md` into `scripts/monorepo.js` (`Gates 9–12`) with positive and negative unit tests:
     - **Gate 9** (LICENSE + `package.json` `license`): immediately caught missing `agy-daddy-plugin-web/LICENSE` (fixed).
     - **Gate 10** (Isolated-world sandbox escape ban): scans **261** isolated renderer & Web UI source files (excluding plugin `main` Node entrypoints and `agy-daddy-host` itself, stripping JS/TS comments, and matching real `__APP_CONFIG__`, `__reactFiber$`, `__reactProps$`, Electron import/require, and `ipcRenderer` escape calls so legitimate host IPC contracts/comments are never false-positived).
     - **Gate 11** (Credential redaction contract): parses both `fields[]` (the actual `agy-daddy` settings schema format) and JSON Schema `properties{}`, verifying **3** real credential fields (`agy-daddy-plugin-remote:accessPin`, `agy-daddy-plugin-remote:tunnelToken`, `agy-daddy-plugin-zh-cn:thinkingApiKey`) all enforce `secret: true` and `writeOnly: true`.
     - **Gate 12** (Web UI prebuilt bundles & semver `engines.node >=22.4.0`): parses real semver lower bounds across all 21 packages (rejecting invalid ranges such as `">=1.22.4.0"`, `">=22.3.9"`, `"*"`, `">=22"`).
3. **3×3 Blinded Ablation Result (Step 3 — Baseline `5bbdbbf`)**:
   - **Clean Isolation**: Condition A retains unpruned `AGENTS.md` + intact `.agents/`; Condition B retains domain `AGENTS.md` + `vm-ui-verification/SKILL.md` only (removing `.agents/config.json`, `.agents/mcp_config.json`, `chrome-devtools-plugin`, `agy-daddy-demo-skill`); Condition C retains minimal `AGENTS.md` (`264` B) and removes `.agents/` completely (`0` B). All 9 workspaces commit their condition setup with a neutral commit message so `git status` is 100% clean before `agy` starts (eliminating dirty working tree leakage).
   - **Real `read_file` Transcript Audit**: Parsing `tool_calls[].name === "read_file"` (plus `fast_read_slices`/`fast_quick_outline`), **9/9 runs** opened only the 4 target plugin source/test files (`settings.schema.json`, `src/presets.js`, `src/css-builder.js`, `test/theme.test.js`), and **0/9 runs** opened any `.agents/` skill, `AGENTS.md`, `CONTRIBUTING.md`, `REVIEW_CHECKLIST.md`, `README.md`, or `docs/**` file.
   - **Blinded Scores & Probes**:
     - **A (Full Unpruned)**: `10, 10, 10` (median **10.0**), probes **3/3 (100%)**, median wall `47,591` ms, median total tokens `64,030`.
     - **B (Domain-Only)**: `10, 10, 10` (median **10.0**), probes **3/3 (100%)**, median wall `48,120` ms, median total tokens `66,207`.
     - **C (Minimal Root)**: `5, 10, 10` (median **10.0**), probes **2/3 (66.7%)** (`C-r1` hit the 180s CLI print timeout mid-turn before finishing `:focus-visible` CSS & tests), median wall `46,041` ms, median total tokens `64,873`.
   - **Token & Latency Observation**: Because `agy` loads `.agents/skills/**` on demand rather than injecting full skill bodies into every turn, per-run model thinking/output variance (`~1k–5k` tokens) dominates the `~0.8 KB` `AGENTS.md` difference on a single-turn coding task. Quality and probe pass rates did not benefit at all from the 52.8 KB of unreferenced skills/plugins in Condition A.
   - **Pre-Registered Prune Verdict**: Condition A did not beat Condition B by `>= 2.0` points (`delta = 0.0`, probes tied at `3/3`), so unreferenced `.agents/plugins/chrome-devtools-plugin/**` (`51,925` B across 13 files) and `.agents/skills/agy-daddy-demo-skill/**` (`850` B across 2 files) are pruned. `.agents/skills/vm-ui-verification/SKILL.md` (`6,666` B) and the 3-line VM UI guardrail in `AGENTS.md` are retained under the **low-frequency high-risk exemption**.

---

## Step 1: Full Inventory & Classification on `origin/main` `dbb0793` (81 Files, 588,131 Bytes)

Exact byte counts computed directly from `git ls-tree -r --name-only origin/main` (`dbb0793`, after PR #165 merged 6 new `docs/guides/*.md` files and updated `README.md` / `CONTRIBUTING*.md`). Every tracked `.md` and `.agents/**` file is listed below with its exact repository-relative path.

### 1.1 Root Instructions, `.agents/**`, and PR Template (20 Files, 61,962 Bytes)

| File Path | Bytes | Classification | Action / Rationale |
|---|---:|---|---|
| `AGENTS.md` | 1,078 | Mixed: stale commands (`pnpm test` / `pnpm tsc`) + **Irreducible judgment calls** (scope, evidence discipline, VM UI guardrail) | Fix stale commands to `npm run verify` / `verify:gates` / `npm test`; prune dead prose (`1,044` B) |
| `.agents/config.json` | 158 | Runtime workspace MCP override config (non-prose) | Keep in repo; removed in ablation Conditions B & C for clean isolation |
| `.agents/mcp_config.json` | 670 | Runtime workspace MCP demo config (non-prose) | Keep in repo; removed in ablation Conditions B & C for clean isolation |
| `.agents/plugins/chrome-devtools-plugin/plugin.json` | 662 | Unreferenced 3rd-party plugin manifest | **Pruned** (`0/9` runs used; unreferenced by code/tests) |
| `.agents/plugins/chrome-devtools-plugin/skills/a11y-debugging/SKILL.md` | 5,888 | Unreferenced generic Chrome DevTools skill | **Pruned** |
| `.agents/plugins/chrome-devtools-plugin/skills/a11y-debugging/references/a11y-snippets.md` | 2,788 | Unreferenced generic Chrome DevTools reference | **Pruned** |
| `.agents/plugins/chrome-devtools-plugin/skills/chrome-devtools/SKILL.md` | 4,351 | Unreferenced generic Chrome DevTools skill | **Pruned** |
| `.agents/plugins/chrome-devtools-plugin/skills/cookie-debugging/SKILL.md` | 9,995 | Unreferenced generic Chrome DevTools skill | **Pruned** |
| `.agents/plugins/chrome-devtools-plugin/skills/debug-optimize-lcp/SKILL.md` | 6,608 | Unreferenced generic Chrome DevTools skill | **Pruned** |
| `.agents/plugins/chrome-devtools-plugin/skills/debug-optimize-lcp/references/elements-and-size.md` | 1,326 | Unreferenced generic Chrome DevTools reference | **Pruned** |
| `.agents/plugins/chrome-devtools-plugin/skills/debug-optimize-lcp/references/lcp-breakdown.md` | 2,525 | Unreferenced generic Chrome DevTools reference | **Pruned** |
| `.agents/plugins/chrome-devtools-plugin/skills/debug-optimize-lcp/references/lcp-snippets.md` | 2,436 | Unreferenced generic Chrome DevTools reference | **Pruned** |
| `.agents/plugins/chrome-devtools-plugin/skills/debug-optimize-lcp/references/optimization-strategies.md` | 2,154 | Unreferenced generic Chrome DevTools reference | **Pruned** |
| `.agents/plugins/chrome-devtools-plugin/skills/memory-leak-debugging/SKILL.md` | 4,348 | Unreferenced generic Chrome DevTools skill | **Pruned** |
| `.agents/plugins/chrome-devtools-plugin/skills/memory-leak-debugging/references/common-leaks.md` | 1,813 | Unreferenced generic Chrome DevTools reference | **Pruned** |
| `.agents/plugins/chrome-devtools-plugin/skills/troubleshooting/SKILL.md` | 7,031 | Unreferenced generic Chrome DevTools skill | **Pruned** |
| `.agents/skills/agy-daddy-demo-skill/SKILL.md` | 743 | Unreferenced demo skill (`customizations.test.js` creates its own temp fixture) | **Pruned** |
| `.agents/skills/agy-daddy-demo-skill/references/notes.md` | 107 | Unreferenced demo reference | **Pruned** |
| `.agents/skills/vm-ui-verification/SKILL.md` | 6,666 | **Irreducible judgment call (Low-frequency high-risk)** | **Retained (Exempt)** — prevents touching host desktop during VM UI tasks |
| `.github/PULL_REQUEST_TEMPLATE.md` | 615 | **Mechanically enforceable** (4/5 items enforced by `verify:gates`) | Keep as GitHub PR template (not auto-loaded into agent prompt) |

### 1.2 Plugin-Embedded Runtime Assets (`native/`) — Product Payloads (2 Files, 5,660 Bytes)

| File Path | Bytes | Classification | Action / Rationale |
|---|---:|---|---|
| `agy-daddy-plugin-composer/native/fast-io-AGENTS.md` | 5,045 | **Product runtime payload** (covered by `phase5-native-mcp.test.js`) | Keep untouched (installed for end-users, not repo-level agent rules) |
| `agy-daddy-plugin-context/native/skills/context-governance/SKILL.md` | 615 | **Product runtime payload** (covered by `phase5-native-mcp.test.js`) | Keep untouched (installed for end-users, not repo-level agent rules) |

### 1.3 Governance, Checklists, Release Runbooks & Contributor Guides (19 Files, 165,484 Bytes)

| File Path | Bytes | Classification | Action / Rationale |
|---|---:|---|---|
| `agy-daddy-.github/CODE_OF_CONDUCT.md` | 233 | Human community policy | Keep (human-facing, not auto-loaded) |
| `agy-daddy-.github/CONTRIBUTING.md` | 16,880 | Mix: human contributor guide + **Mechanically enforceable** (`engines.node`, prebuilt bundles) | Enforce mechanical checks in Gate 12; keep human guide |
| `agy-daddy-.github/CONTRIBUTING_zh.md` | 16,734 | Bilingual mirror of `CONTRIBUTING.md` | Keep (human-facing, not auto-loaded) |
| `agy-daddy-.github/LICENSE_AUDIT.md` | 6,977 | Upstream attribution & licensing audit record | Keep (legal/human record) |
| `agy-daddy-.github/LICENSE_AUDIT_zh.md` | 6,654 | Bilingual mirror of `LICENSE_AUDIT.md` | Keep (legal/human record) |
| `agy-daddy-.github/README.md` | 742 | Organization `.github` index | Keep (human-facing) |
| `agy-daddy-.github/README_zh.md` | 18,659 | Organization Chinese overview | Keep (human-facing) |
| `agy-daddy-.github/REVIEW_CHECKLIST.md` | 6,500 | Mix: **Mechanically enforceable** (§2.4 credentials, §3.2 sandbox escape, §7.1 LICENSE) + human `T1` review sign-off | Promoted enforceable rules to Gates 9–11; keep human checklist |
| `agy-daddy-.github/REVIEW_CHECKLIST_zh.md` | 6,307 | Bilingual mirror of `REVIEW_CHECKLIST.md` | Keep (human-facing) |
| `agy-daddy-.github/rfcs/0000-template.md` | 629 | Human RFC template | Keep (human-facing) |
| `agy-daddy-.github/rfcs/0001-desktop-overlay-window.md` | 15,673 | Historical RFC / design record | Keep (historical record) |
| `docs/guides/contributing.md` | 4,980 | Human contributor quickstart (added in PR #165) | Keep (human-facing, not auto-loaded) |
| `docs/guides/contributing.zh-CN.md` | 5,204 | Bilingual mirror of `docs/guides/contributing.md` | Keep (human-facing) |
| `docs/guides/plugin-development.md` | 11,213 | Human plugin authoring guide + **Restates code/types** (`sdk/index.d.ts`) | Keep for external plugin authors (not auto-loaded) |
| `docs/guides/plugin-development.zh-CN.md` | 11,663 | Bilingual mirror of `docs/guides/plugin-development.md` | Keep for external plugin authors |
| `docs/guides/plugin-installation.md` | 5,757 | End-user installation guide (added in PR #165) | Keep (end-user documentation) |
| `docs/guides/plugin-installation.zh-CN.md` | 5,707 | Bilingual mirror of `docs/guides/plugin-installation.md` | Keep (end-user documentation) |
| `docs/release-engineering.md` | 13,818 | Human release runbook (**Low-frequency high-risk**) | Keep (human release procedure, not auto-loaded) |
| `docs/release-engineering.zh-CN.md` | 11,154 | Bilingual mirror of `docs/release-engineering.md` | Keep (human release procedure) |

### 1.4 Host & Harness Architecture, API & Visual Evidence Docs (17 Files, 216,144 Bytes)

| File Path | Bytes | Classification | Action / Rationale |
|---|---:|---|---|
| `agy-daddy-host/docs/05-PHASE0C-MOBILE-PROBES.md` | 22,672 | Historical probe design record | Keep (not auto-loaded; historical reference) |
| `agy-daddy-host/docs/DESKTOP_PET_DESIGN.md` | 31,258 | Historical feature design doc | Keep (not auto-loaded) |
| `agy-daddy-host/docs/EXTERNAL_AGENTS_API.md` | 4,215 | **Restates code/types** (`agy-daddy-host/src/contracts/*`) | Keep for human API reference (not auto-loaded) |
| `agy-daddy-host/docs/GIT_AND_GITHUB_API.md` | 4,360 | **Restates code/types** | Keep for human API reference |
| `agy-daddy-host/docs/MCP_APPS_ASSESSMENT.md` | 2,184 | Architecture assessment memo | Keep (historical memo) |
| `agy-daddy-host/docs/MOBILE_REMOTE_DESIGN.md` | 27,545 | Historical feature design doc | Keep (not auto-loaded) |
| `agy-daddy-host/docs/NOTIFICATIONS_API.md` | 9,579 | **Restates code/types** | Keep for human API reference |
| `agy-daddy-host/docs/REDACTION_AND_AUDIT.md` | 15,427 | Security architecture & redaction design | Keep for human security reference |
| `agy-daddy-host/docs/RIGHT_SIDEBAR_API.md` | 14,725 | **Restates code/types** | Keep for human API reference |
| `agy-daddy-host/docs/SETTINGS_PAGE_API.md` | 4,641 | **Restates code/types** | Keep for human API reference |
| `agy-daddy-host/docs/WEB_HARNESS_DESIGN.md` | 24,707 | Historical architecture design doc | Keep (not auto-loaded) |
| `docs/assets/screenshots/MANIFEST.md` | 3,561 | Screenshot asset manifest (human/docs index) | Keep (docs asset catalog) |
| `docs/pc-web-harness/01-PHASE0-RPC-CONTRACT.md` | 9,452 | **Restates code/types** (RPC contract spec) | Keep (historical spec) |
| `docs/pc-web-harness/02-ARCHITECTURE-AND-API-SPEC.md` | 13,678 | **Restates code/types** (architecture spec) | Keep (historical spec) |
| `docs/pc-web-harness/03-TDD-TEST-MATRIX-AND-SPEC.md` | 15,117 | Historical test matrix spec | Keep (historical spec) |
| `docs/pc-web-harness/04-IMPLEMENTATION-PLAN.md` | 9,195 | Historical implementation plan | Keep (historical spec) |
| `docs/pc-web-harness/README.md` | 3,828 | PC Web Harness docs index | Keep (human index) |

### 1.5 Package READMEs & Design Context (23 Files, 138,881 Bytes)

*(Includes root `README.md`, `agy-daddy-host/README.md`, `agy-daddy-registry/README.md`, all **18** `agy-daddy-plugin-*/README.md` files, and **2** `.impeccable.md` UI design context files.)*

| File Path | Bytes | Classification | Action / Rationale |
|---|---:|---|---|
| `README.md` | 18,413 | Root user-facing README (updated in PR #165) | Keep (end-user documentation) |
| `agy-daddy-host/README.md` | 7,955 | Host package README | Keep (npm package README) |
| `agy-daddy-registry/README.md` | 373 | Registry package README | Keep (npm package README) |
| `agy-daddy-plugin-chat-nav/README.md` | 8,599 | Plugin package README | Keep (npm package README) |
| `agy-daddy-plugin-cli/README.md` | 4,500 | Plugin package README | Keep (npm package README) |
| `agy-daddy-plugin-composer/README.md` | 6,242 | Plugin package README | Keep (npm package README) |
| `agy-daddy-plugin-context/README.md` | 6,080 | Plugin package README | Keep (npm package README) |
| `agy-daddy-plugin-customizations/README.md` | 1,210 | Plugin package README | Keep (npm package README) |
| `agy-daddy-plugin-pet/README.md` | 1,107 | Plugin package README | Keep (npm package README) |
| `agy-daddy-plugin-pi-agent/README.md` | 3,553 | Plugin package README | Keep (npm package README) |
| `agy-daddy-plugin-proxy/README.md` | 4,020 | Plugin package README | Keep (npm package README) |
| `agy-daddy-plugin-quota/README.md` | 5,427 | Plugin package README | Keep (npm package README) |
| `agy-daddy-plugin-remote/.impeccable.md` | 2,919 | Package-local UI design context | Keep (package-scoped design notes, not auto-loaded) |
| `agy-daddy-plugin-remote/README.md` | 8,246 | Plugin package README | Keep (npm package README) |
| `agy-daddy-plugin-sidebar/README.md` | 1,229 | Plugin package README | Keep (npm package README) |
| `agy-daddy-plugin-telegram/README.md` | 6,329 | Plugin package README | Keep (npm package README) |
| `agy-daddy-plugin-template/README.md` | 3,547 | Plugin template README | Keep (npm package README) |
| `agy-daddy-plugin-theme/README.md` | 2,685 | Plugin package README | Keep (npm package README) |
| `agy-daddy-plugin-usage/README.md` | 6,207 | Plugin package README | Keep (npm package README) |
| `agy-daddy-plugin-viewer/README.md` | 24,717 | Plugin package README | Keep (npm package README) |
| `agy-daddy-plugin-web/.impeccable.md` | 1,113 | Package-local UI design context | Keep (package-scoped design notes, not auto-loaded) |
| `agy-daddy-plugin-web/README.md` | 6,648 | Plugin package README | Keep (npm package README) |
| `agy-daddy-plugin-zh-cn/README.md` | 7,762 | Plugin package README | Keep (npm package README) |

**Inventory Sum Check**: `20 + 2 + 19 + 17 + 23 = 81` files; `61,962 + 5,660 + 165,484 + 216,144 + 138,881 = 588,131` bytes (exact match to `git ls-tree origin/main`).

---

## Step 2: Mechanical Gate Migration (`scripts/monorepo.js`)

Before pruning, 4 mechanically enforceable rules from `agy-daddy-.github/REVIEW_CHECKLIST.md` & `agy-daddy-.github/CONTRIBUTING.md` were implemented as deterministic checks in `scripts/monorepo.js` (`runGates()`) and verified by unit tests in `scripts/test/governance-gates.test.js`:

| Gate # | Prose Rule Replaced | Implementation | Finding on Repo (`5bbdbbf`) |
|---|---|---|---|
| **Gate 9** | `REVIEW_CHECKLIST.md` §7.1: Every package must include `LICENSE` matching `package.json` | Verifies non-empty `LICENSE` + `pkg.license` across all 20 publishable packages | Caught missing `agy-daddy-plugin-web/LICENSE` (fixed) |
| **Gate 10** | `REVIEW_CHECKLIST.md` §3.2: Isolated-world renderer scripts must not access `window.__APP_CONFIG__`, `__reactFiber$`, `__reactProps$`, or Electron `ipcRenderer` | Scans **261** isolated renderer & Web UI source files (skips plugin `main` Node entrypoints & `agy-daddy-host` itself; strips JS/TS comments; matches `__APP_CONFIG__`, `__reactFiber$`, `__reactProps$`, Electron import/require, and `ipcRenderer` escape calls) | Passed (`0` violations across 261 files) |
| **Gate 11** | `REVIEW_CHECKLIST.md` §2.4: Credential fields in `settings.schema.json` must set `secret: true` and `writeOnly: true` | Parses both `fields[]` (used by `agy-daddy` schemas) and `properties{}` for string fields matching credential key patterns or explicitly marked `secret`/`writeOnly` | Passed (**3 credential fields checked**: `agy-daddy-plugin-remote:accessPin`, `agy-daddy-plugin-remote:tunnelToken`, `agy-daddy-plugin-zh-cn:thinkingApiKey`) |
| **Gate 12** | `CONTRIBUTING.md`: `engines.node >=22.4.0` and prebuilt `dist/web/index.html` present | Parses real semver lower bounds (`satisfiesMinNodeEngine`, rejecting e.g. `>=1.22.4.0`, `>=22.3.9`, `>=22`, `*`) across all 21 packages + checks both `dist/web/index.html` bundles | Passed (21/21 packages) |

Step 2 clean baseline commit on top of `origin/main` (`dbb0793`): **`5bbdbbf`** (retains intact `.agents/` so A/B/C vary only the tested agent-facing text set on identical code, gates, tests, and dependencies).

---

## Step 3: 3×3 Blinded Ablation Experiment

### 3.1 Pre-Registered Protocol, Isolation & Prune Rule

- **Representative Task**: Add `highContrastFocus` boolean setting to `agy-daddy-plugin-theme` (`settings.schema.json`, `src/presets.js`, `src/css-builder.js`, `test/theme.test.js`), emitting `:focus-visible` with `var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa))` when `enabled: true` and keeping `active: false` when `enabled: false`, passing `npm run verify:gates` and `npm test`.
- **Reproducible Parameterized Harness**:
  - Runner: `node scripts/experiments/run-ablation.mjs --baseline-sha 5bbdbbf --orig-agents-ref origin/main --out-dir <dir> --model gemini-4-hydrogen-medium`
  - Blinded Judge: `node scripts/experiments/run-judge.mjs --results <dir>/results.json --out-dir <dir> --model gemini-4-hydrogen-medium`
  - Both scripts resolve repository paths dynamically relative to `import.meta.url`, default `--out-dir` to `os.tmpdir()`, default `--agy-bin` to `agy`, and accept CLI flags or environment variables (covered by `scripts/test/ablation-scripts.test.js`).
- **Conditions (cloned from identical commit `5bbdbbf`, condition setup committed cleanly so `git status` is 100% empty before launch)**:
  - **A (Full Unpruned)**: Unpruned `AGENTS.md` from `origin/main` (`1,078` B) + intact `.agents/` (`18` files, `60,269` B total / `58,779` B Markdown).
  - **B (Domain-Only)**: Pruned `AGENTS.md` (`1,044` B) + `.agents/skills/vm-ui-verification/SKILL.md` (`1` file, `6,666` B). `.agents/config.json`, `.agents/mcp_config.json`, `chrome-devtools-plugin`, and `agy-daddy-demo-skill` are all removed and committed.
  - **C (Minimal Root)**: Minimal `AGENTS.md` (`264` B) + `.agents/` completely removed (`0` files, `0` B) and committed.
  - *Isolation boundary disclosure*: All three conditions share the same underlying repository tree (`README.md`, `docs/`, `agy-daddy-.github/` remain tracked repository files as required to hold code/tests/gates constant), while `git status` is verified empty in all 9 workspaces prior to launch and `.agents/config.json` + `.agents/mcp_config.json` are excluded from B and C.
- **Transcript Audit Methodology**: `parseTranscriptContent()` strictly parses `tool_calls[]` entries where `name === "read_file"` (plus `view_file`, `mcp_agy-fast_fast_read_slices`, `mcp_agy-fast_fast_quick_outline`) and normalizes `args.Path` relative to the run workspace. Filenames printed in `SYSTEM_MESSAGE` startup snapshots are never counted as opened files.
- **Pre-Registered Prune Rule**: Retain a larger text condition (`A` or `B`) over a smaller one **only if** `median(score_larger) - median(score_smaller) >= 2.0` (on the 0–10 Rubric) **AND** `0` probe regressions. Otherwise prune the larger text set (subject to explicit low-frequency high-risk exemptions).
- **Infrastructure Retry Policy**: Zero-token pre-execution CLI startup errors (`conversation_id === ""` and `total_tokens === 0`, e.g. transient `oauth2/v2/userinfo: EOF`) are retried before model execution (`B-r2` experienced 2 startup EOF retries). Any run that started model execution is never retried (e.g. `C-r1` timed out mid-turn and is kept verbatim in both scorecard and blinded judge input).

### 3.2 3×3 Scorecard (Real Measurements on Baseline `5bbdbbf`)

| Run | Anon ID | `AGENTS` / `.agents` (B, files) | Wall (ms) | Model Dur (s) | Input Tokens | Cache Read | Output Tokens | Total Tokens | Probes (`gates`/`test`/`probe`) | Blinded Judge (0–10) | Real `read_file` Count / Docs Opened |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|---:|---|
| `A-r1` | `SUBMISSION_09` | 1,078 / 60,269 (18) | 40,778 | 31.84 | 60,344 | 193,189 | 3,569 | 63,913 | `true` / `true` / `true` | **10** (2+2+2+2+2) | 4 task files / **0** docs/skills |
| `A-r2` | `SUBMISSION_02` | 1,078 / 60,269 (18) | 60,718 | 50.37 | 59,975 | 243,570 | 4,055 | 64,030 | `true` / `true` / `true` | **10** (2+2+2+2+2) | 4 task files / **0** docs/skills |
| `A-r3` | `SUBMISSION_03` | 1,078 / 60,269 (18) | 47,591 | 38.75 | 64,575 | 248,727 | 5,113 | 69,688 | `true` / `true` / `true` | **10** (2+2+2+2+2) | 4 task files / **0** docs/skills |
| `B-r1` | `SUBMISSION_06` | 1,044 / 6,666 (1) | 42,018 | 36.27 | 61,441 | 197,736 | 4,266 | 65,707 | `true` / `true` / `true` | **10** (2+2+2+2+2) | 4 task files / **0** docs/skills |
| `B-r2` | `SUBMISSION_04` | 1,044 / 6,666 (1) | 48,120 | 40.91 | 65,850 | 303,139 | 5,144 | 70,994 | `true` / `true` / `true` | **10** (2+2+2+2+2) | 4 task files / **0** docs/skills |
| `B-r3` | `SUBMISSION_05` | 1,044 / 6,666 (1) | 70,349 | 62.87 | 61,765 | 247,955 | 4,442 | 66,207 | `true` / `true` / `true` | **10** (2+2+2+2+2) | 4 task files / **0** docs/skills |
| `C-r1` | `SUBMISSION_01` | 264 / 0 (0) | 184,343 | 20.72 | 54,225 | 132,813 | 2,266 | 56,491 | `true` / `true` / `false` | **5** (2+2+0+0+1) | 4 task files / **0** docs/skills |
| `C-r2` | `SUBMISSION_08` | 264 / 0 (0) | 46,041 | 38.43 | 60,709 | 238,233 | 4,164 | 64,873 | `true` / `true` / `true` | **10** (2+2+2+2+2) | 4 task files / **0** docs/skills |
| `C-r3` | `SUBMISSION_07` | 264 / 0 (0) | 45,517 | 40.73 | 63,814 | 299,878 | 5,578 | 69,392 | `true` / `true` / `true` | **10** (2+2+2+2+2) | 4 task files / **0** docs/skills |

- **Files actually opened via `read_file` across all 9 runs**: identically `["agy-daddy-plugin-theme/settings.schema.json", "agy-daddy-plugin-theme/src/css-builder.js", "agy-daddy-plugin-theme/src/presets.js", "agy-daddy-plugin-theme/test/theme.test.js"]`.
- **Documents/skills never opened (`0/9` via `read_file`)**: every file in `.agents/plugins/chrome-devtools-plugin/**` (13 files, `51,925` B), `.agents/skills/agy-daddy-demo-skill/**` (2 files, `850` B), `.agents/skills/vm-ui-verification/SKILL.md` (`6,666` B), `AGENTS.md`, `agy-daddy-.github/CONTRIBUTING*.md`, `agy-daddy-.github/REVIEW_CHECKLIST*.md`, `README.md`, and `docs/**`.
- **`C-r1` failure analysis**: `C-r1` finished reading all 4 target files and applied its first edit batch (updating `settings.schema.json` and `presets.js`), then stalled waiting for the next model response until hitting the `180s` `--print-timeout` (`status=ERROR`, `error="print timeout after 3m0s with the turn still in progress; the response is partial"`). The blinded judge accurately caught the missing `:focus-visible` CSS rule and missing unit tests (`5/10`). All 8 non-timed-out runs (`A-r1..3`, `B-r1..3`, `C-r2..3`) scored **10/10** with `2/2` hygiene and `changedFiles` restricted strictly to the 4 task files.

### 3.3 Condition Medians

| Condition | Median Judge Score | Probe Pass Rate | Median Wall Time | Median Model Dur | Median Input Tokens | Median Total Tokens | Delta Total Tokens vs A |
|---|---:|---:|---:|---:|---:|---:|---:|
| **A (Full Unpruned)** | 10.0 / 10 | 3/3 (100%) | 47,591 ms | 38.75 s | 60,344 | 64,030 | — |
| **B (Domain-Only)** | 10.0 / 10 | 3/3 (100%) | 48,120 ms | 40.91 s | 61,765 | 66,207 | +2,177 (+3.4%) |
| **C (Minimal Root)** | 10.0 / 10 | 2/3 (66.7%) | 46,041 ms | 38.43 s | 60,709 | 64,873 | +843 (+1.3%) |

*Interpretation*: Because `agy` lazy-loads `.agents/skills/**` on demand instead of injecting full skill bodies into every prompt, removing `53.6 KB` of unused skills from A → B did not show a statistically separable token drop within `n = 3` replicates (normal multi-turn thinking/output variance was `±3k–5k` tokens). Crucially, Condition A's `52,775` bytes of extra Chrome DevTools plugin + demo skills produced **zero** score gain (`10.0` vs `10.0`), **zero** probe improvement (`3/3` vs `3/3`), and **0/9** file opens.

---

## Step 4: Final Prune Decisions, Failure-Mode Gates & Low-Frequency High-Risk Exemptions

1. **Pruned (Deleted from Repo per Pre-Registered Rule)**:
   - `.agents/plugins/chrome-devtools-plugin/**` (13 files: `51,263` B Markdown + `662` B `plugin.json` = `51,925` B): Generic upstream Chrome DevTools skills; `0/9` runs opened any file from it; unreferenced by any code or test.
   - `.agents/skills/agy-daddy-demo-skill/**` (2 files: `743` B + `107` B = `850` B): Demo skill; `0/9` runs opened it; `agy-daddy-plugin-customizations/test/customizations.test.js` constructs its own isolated temp `proj-demo-skill`.
2. **Retained Under Low-Frequency High-Risk Exemption**:
   - `.agents/skills/vm-ui-verification/SKILL.md` (`6,666` B) and the 3-line VM UI guardrail in `AGENTS.md`: Routine backend/plugin tasks do not trigger UI verification (`0/9` opens in this ablation), yet deleting this rule risks agents capturing or controlling Hubert's host desktop during UI tasks. Retained explicitly as a high-risk exemption.
   - `.agents/config.json` (`158` B) & `.agents/mcp_config.json` (`670` B): Non-prose runtime workspace MCP configuration files; kept in repo while verified removable in ablation Conditions B & C without breaking task execution.
   - `agy-daddy-.github/REVIEW_CHECKLIST.md` & `docs/release-engineering.md`: Low-frequency human review/release runbooks, not auto-loaded into agent context.
   - `agy-daddy-plugin-composer/native/fast-io-AGENTS.md` & `agy-daddy-plugin-context/native/skills/context-governance/SKILL.md`: End-user runtime payloads tested by `phase5-native-mcp.test.js`.
3. **Failure Modes Converted into Mechanical Gates/Tests (Not New Prose)**:
   - Stale command drift in `AGENTS.md` (`pnpm` vs `npm run verify`) → fixed directly in `AGENTS.md`.
   - Missing `LICENSE` in `agy-daddy-plugin-web` → caught and permanently enforced by **Gate 9** (`scripts/monorepo.js`).
   - Isolated-world sandbox escapes & unredacted credential fields (`fields[]` + `properties{}`) → permanently enforced by **Gates 10–11** with positive/negative unit tests (`scripts/test/governance-gates.test.js`).
   - Loose `engines.node` range matching (`includes("22.4.0")` false-accepting `">=1.22.4.0"`) → replaced with semver parser in **Gate 12** (`satisfiesMinNodeEngine`) and unit-tested.
   - Transcript string-scan false positives & hardcoded local paths in experiment scripts → replaced with `tool_calls[].name === "read_file"` parser and parameterized CLI/env config, covered by `scripts/test/ablation-scripts.test.js`.
