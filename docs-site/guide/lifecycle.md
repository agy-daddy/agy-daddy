# Project Lifecycle Console (`agy-daddy.lifecycle`)

`agy-daddy.lifecycle` (`@agy-daddy/plugin-lifecycle`, `T0`) adds a lightweight engineering orchestration layer inside Antigravity Desktop, connecting **Issues → Worktrees & Sessions → Diff Review → PR / CI / Release** without requiring an external database server.

## Mutually Exclusive Data Source Rules

1. **GitHub Remote Repositories**: When a valid GitHub `origin` remote is detected, the plugin **exclusively** uses GitHub Issues via `host.services.call('github', ...)` (`agy-daddy.github` v1). It never reads or writes `.agents/TASKS.md` and never bypasses `agy-daddy.github`.
2. **Pure Local Repositories**: When no GitHub remote exists, the plugin enables `.agents/TASKS.md` using standard GFM task lists (`## Backlog`, `## In Progress`, `## In Review`, `## Done`) and trailing HTML metadata comments (`<!-- agy:id=...;branch=...;wt=...;pr=...;deps=...;startedAt=... -->`). Updates use minimal line-level diffs with `mtime` + SHA-256 conflict detection.

## Topbar On-Demand Capsule

Controlled by `topbarCapsuleMode` in plugin settings:
- **`off`**: Completely hidden, taking zero topbar width.
- **`compact`** (default): Minimal badge showing active progress; collapses when idle.
- **`standard`**: Full 4-stage indicator (`Plan · Work · Review · Ship`) with live badges (`Running`, `Approval`, `CI Failed`).

## Form A Right Sidebar Drawer (3 Views)

The drawer opens at `420px` (narrow) or `820px` (expanded, clamped to viewport) and provides three tabs:

- **Board**: 4-lane Kanban (`Plan` / `Work` / `Review` / `Ship`) with drag-and-drop and accessible move buttons. Stage transitions drive real Git/Worktree/PR actions and enforce `ApprovalQueue` on high-risk writes.
- **Gantt**: Zero-config multi-issue timeline automatically derived from real events:
  - **Interval**: Starts at `createdAt` or `startedAt`, extends live to `Now` while active, and closes at `mergedAt` / `closedAt`.
  - **GitHub Milestones**: Draws vertical dashed deadline lines for `milestone.dueOn`.
  - **Dependencies**: Parses `Blocked by #xx`, `Depends on #xx`, and `.agents/TASKS.md` `deps:` to render blocking chips and SVG connectors.
  - **Zoom & Navigation**: Switch between `Hour`, `Day`, and `Week` scales, filter by stage, and click any bar to jump directly to that task's Pipeline.
- **Pipeline**: Single-task 4-step stepper with idempotent Worktree derivation (`.agents/CURRENT_TASK.md` + `.git/info/exclude`), `agy-daddy.viewer` Diff review, `agy-daddy.approvals` integration, CI failure log extraction (`Fix CI in Session`), `RecoveryPoint` rollback, and post-merge cleanup.

## Headless Concurrency & New Issue Watcher

- **Headless Scheduler**: Runs background CLI sessions (`agy -p` or `ExternalAgentManager`) up to `maxConcurrency` (default `2`, `1–16`), queuing excess tasks in FIFO order. Pausing terminates the child process while keeping the Worktree and context intact for GUI takeover.
- **New Issue Watcher**: Off by default (`watchEnabled: false`). When enabled, polls for new issues matching the author allowlist (defaults to `github.getAuthStatus` login) and `watchLabel` (default `agy:auto`), requesting human confirmation via `ApprovalQueue` + `notificationManager` before starting auto-coding.

## `main` Native Conversation MCP Control & Safety

`native/mcp-server.js` exposes 12 MCP tools (`lifecycle_list_tasks`, `lifecycle_derive_worktree`, `lifecycle_batch_derive_worktrees`, `lifecycle_start_session`, `lifecycle_pause_session`, `lifecycle_list_sessions`, `lifecycle_submit_review`, `lifecycle_list_pulls`, `lifecycle_create_pull`, `lifecycle_get_pull_checks`, `lifecycle_merge_pull`, `lifecycle_list_releases`).

High-risk writes (`push`, `merge`, `removeWorktree`, `mergePull`) always enforce Host `ApprovalQueue`, and bypass flags (`--no-verify`, `--force`, `skipApproval`) are rejected.
