# @agy-daddy/plugin-github (`agy-daddy.github`)

Official `T0` headless GitHub authentication and standardized `github` v1 service connector plugin for Agy-Daddy.

## Capabilities

- **Per-project dual-mode authentication**:
  - `gh` mode (default): passes through `host.github.*` using local `gh auth` state.
  - `pat` mode: connects to `api.github.com` via `host.net.fetch`, reading tokens from OS Keychain (`security` / `secret-tool` / Windows Credential Manager) or an Antigravity process environment variable (e.g. `GITHUB_TOKEN`, `GH_PAT_WORK`). Plaintext PATs are never written to `settings.json` or plugin data files.
- **Standardized `github` v1 Service (`realm: 'node'`)**:
  - Exposes 18 normalized methods (`getAuthStatus`, `getRepoInfo`, `listIssues`, `getIssue`, `createIssue`, `updateIssue`, `commentIssue`, `listPulls`, `getPull`, `getPullDiff`, `createPull`, `commentPull`, `reviewPull`, `mergePull`, `getPullChecks`, `listWorkflowRuns`, `getFailedCheckLogs`, `listReleases`).
- **High-risk approval gating**:
  - `mergePull` in `pat` mode enforces `host.approvals.requestAndWait` before issuing any REST merge call (fail-closed on `rejected`/`expired`).
  - `mergePull` in `gh` mode passes directly to `host.github.mergePull` without duplicate approval prompts.
