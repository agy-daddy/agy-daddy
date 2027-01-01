# Project Workflow (`agy-daddy.lifecycle`)

`agy-daddy.lifecycle` (`@agy-daddy/plugin-lifecycle`, `T0`) adds a lightweight engineering orchestration layer inside Antigravity Desktop, connecting **Issues → Worktrees & Sessions → Diff Review → PR / CI / Release** without requiring an external database server.

## Mutually Exclusive Data Source Rules

1. **GitHub Remote Repositories**: When a valid GitHub `origin` remote is detected, the plugin **exclusively** uses GitHub Issues via `host.services.call('github', ...)` (`agy-daddy.github` v1). It never reads or writes `.agents/TASKS.md` and never bypasses `agy-daddy.github`.
2. **Pure Local Repositories**: When no GitHub remote exists, the plugin enables `.agents/TASKS.md` using standard GFM task lists (`## Backlog`, `## In Progress`, `## In Review`, `## Done`) and trailing HTML metadata comments (`<!-- agy:id=...;branch=...;wt=...;pr=...;deps=...;startedAt=... -->`). Updates use minimal line-level diffs with `mtime` + SHA-256 conflict detection.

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

## `/workflow` Slash Command & `main` Native Conversation MCP Control

- **Built-in `/workflow` Skill (`native/skills/workflow/SKILL.md`)**: Synced automatically via `contributes.native.skills` so you can invoke `/workflow` directly in chat to list tasks, derive worktrees, start/pause headless sessions, submit reviews, open/merge PRs, inspect CI failures, and run local `.agents/TASKS.md` flows.
- **`native/mcp-server.js` exposes 21 MCP tools**:
  - Tasks & Issues: `lifecycle_list_tasks`, `lifecycle_create_issue`, `lifecycle_update_issue`, `lifecycle_comment_issue`
  - Worktrees & Sessions: `lifecycle_derive_worktree`, `lifecycle_batch_derive_worktrees`, `lifecycle_start_session`, `lifecycle_pause_session`, `lifecycle_list_sessions`
  - Review, PR, CI & Release: `lifecycle_submit_review`, `lifecycle_list_pulls`, `lifecycle_create_pull`, `lifecycle_get_pull_diff`, `lifecycle_comment_pull`, `lifecycle_review_pull`, `lifecycle_get_pull_checks`, `lifecycle_get_failed_check_logs`, `lifecycle_merge_pull`, `lifecycle_merge_local`, `lifecycle_list_releases`
  - Watcher Automation: `lifecycle_configure_watcher`

High-risk writes (`push`, `merge`, `removeWorktree`, `mergePull`) always enforce Host `ApprovalQueue`, and bypass flags (`--no-verify`, `--force`, `skipApproval`) are rejected.
