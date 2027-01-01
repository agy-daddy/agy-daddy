# agy-daddy.lifecycle

Official `T0` **Project Workflow** (`@agy-daddy/plugin-lifecycle`) for Agy-Daddy — lightweight engineering orchestration inside Antigravity Desktop connecting **Issue → Worktree & Session → Diff Review → PR / CI / Release**.

## Key Capabilities

### 1. Mutually Exclusive Data Source Rules (Zero Bidirectional Sync)
- **GitHub Remote Repositories**: When a valid GitHub `origin` remote is detected, the plugin exclusively uses GitHub Issues via `host.services.call('github', ...)` (`agy-daddy.github` v1 service, supporting `gh` CLI and project-level PAT). It never creates or reads `.agents/TASKS.md` and never bypasses `agy-daddy.github`.
- **Pure Local Repositories**: When no GitHub remote exists, the plugin uses `.agents/TASKS.md` (standard GFM Task Lists under `## Backlog` / `## In Progress` / `## In Review` / `## Done`, with trailing HTML metadata `<!-- agy:id=...;branch=...;wt=...;pr=...;deps=...;startedAt=... -->`). Writes perform line-level minimal diffs with `mtime` + SHA-256 conflict detection.

### 2. Form A Right Sidebar Drawer (3 Views)
- **Width**: Narrow (`420px`) by default for single-task focus, or expandable (`820px`, clamped to viewport) for full board/timeline views (`drawerDefaultExpanded`).
- **Board (`泳道看板`)**: 4-lane Kanban (`Plan` / `Work` / `Review` / `Ship`) with drag-and-drop and accessible move buttons driving real Git/Worktree/PR transitions.
- **Gantt (`甘特图`)**: Zero-config multi-issue event-axis timeline:
  - Auto-derived intervals from `createdAt` / `startedAt` to `now` (in-progress) or `mergedAt` / `closedAt` (completed), colored by stage with live running/approval/CI-failure dots.
  - **GitHub Milestone Reference Lines**: Vertical dashed deadline markers from `milestone.dueOn` / `due_on`.
  - **Dependency Visualization**: Parses `Blocked by #xx`, `Depends on #xx`, and local `deps:` to render blocking chips and SVG dependency connectors.
  - **Interactive Controls**: `Hour` / `Day` / `Week` zoom, stage/status filter, and click-any-bar to jump directly to that task's Pipeline.
- **Pipeline (`流水线`)**: Single-task 4-step stepper with Worktree derivation (`.agents/CURRENT_TASK.md` + `.git/info/exclude`), `agy-daddy.viewer` Diff review, `agy-daddy.approvals` jump, CI failure log extraction (`Fix CI in Session`), `RecoveryPoint` rollback, and post-merge Worktree cleanup.

### 3. Headless Concurrent Scheduler & New Issue Watcher
- **Headless Concurrency**: Runs background coding sessions (`agy -p` or `ExternalAgentManager`) up to `maxConcurrency` (default `2`, range `1–16`); excess tasks enter a FIFO queue. Pausing terminates the child process while preserving the Worktree and `.agents/CURRENT_TASK.md` for seamless GUI takeover.
- **New Issue Watcher**: Disabled by default (`watchEnabled: false`). When enabled, polls for new issues matching the author allowlist (defaults to `github.getAuthStatus` login) and `watchLabel` (default `agy:auto`), triggering a multi-surface `ApprovalQueue` + `notificationManager` confirmation hook before starting background coding (`watchRequireConfirmation: true` by default).

### 4. `/workflow` Slash Command Skill & `main` Native Conversation MCP Control
- **Built-in `/workflow` Skill (`native/skills/workflow/SKILL.md`)**: Synced automatically via `contributes.native.skills` so users can type `/workflow` in Antigravity chat to inspect tasks, derive worktrees, start/pause background sessions, review diffs, open/merge PRs, diagnose CI failures, or manage local `.agents/TASKS.md` workflows.
- **21 MCP Tools (`native/mcp-server.js`)** connected to the live host bridge:
- Tasks & Issues: `lifecycle_list_tasks`, `lifecycle_create_issue`, `lifecycle_update_issue`, `lifecycle_comment_issue`
- Worktrees & Sessions: `lifecycle_derive_worktree`, `lifecycle_batch_derive_worktrees`, `lifecycle_start_session`, `lifecycle_pause_session`, `lifecycle_list_sessions`
- Review, PR, CI & Release: `lifecycle_submit_review`, `lifecycle_list_pulls`, `lifecycle_create_pull`, `lifecycle_get_pull_diff`, `lifecycle_comment_pull`, `lifecycle_review_pull`, `lifecycle_get_pull_checks`, `lifecycle_get_failed_check_logs`, `lifecycle_merge_pull`, `lifecycle_merge_local`, `lifecycle_list_releases`
- Watcher Automation: `lifecycle_configure_watcher`

**Security Boundaries**:
- High-risk writes (`push`, `merge`, `removeWorktree`, `mergePull`) always enforce Host `ApprovalQueue` (with `mergePull` gated by `agy-daddy.github`).
- Bypass flags (`--no-verify`, `--force`, `--force-with-lease`, `skipApproval`, `bypass`) are strictly rejected.
- Worktree context `.agents/CURRENT_TASK.md` is excluded via `.git/info/exclude` without modifying shared `.gitignore`.
