---
name: workflow
description: >-
  Orchestrate the Project Workflow (`agy-daddy.lifecycle`) via the `/workflow` slash command
  and `agy-daddy-lifecycle` MCP tools. Use when the user invokes `/workflow` or asks to list
  project tasks/stages, derive task worktrees, start or pause background coding sessions,
  submit code for review, open/inspect/merge PRs, diagnose failed CI checks, or manage
  local `.agents/TASKS.md` workflows and issue watchers.
---

# Project Workflow (`/workflow`)

Use the `agy-daddy-lifecycle` MCP tools to inspect and drive tasks across **Plan → Work → Review → Ship → Verify → Done** while respecting worktree isolation and Host `ApprovalQueue` gates.

## Step 1: Resolve Repository & Current State

1. Use the absolute path of the current Git repository root as `repoPath`.
2. Unless the user already supplied an exact PR number or issue action, call `lifecycle_list_tasks` first to check:
   - **Data source mode**: GitHub Issues (`dataSource: "github"`) vs pure local `.agents/TASKS.md` (`dataSource: "local"`).
   - **Current task stage**, existing `branch`, `worktreePath`, active `headlessSession` / `hostSession`, and linked `pull`.

## Step 2: Route `/workflow` Sub-Intents

| User intent / invocation | Primary MCP tool(s) | Notes |
| :--- | :--- | :--- |
| `/workflow` / `list` / `status` | `lifecycle_list_tasks`, `lifecycle_list_sessions` | Summarize tasks grouped by stage (`Plan`, `Work`, `Review`, `Ship`, `Verify`, `Done`) and list running/queued sessions. |
| `/workflow start <#id>` / `/workflow <#id>` | `lifecycle_derive_worktree` (or `lifecycle_batch_derive_worktrees`), `lifecycle_start_session` | Worktree derivation is idempotent and injects `.agents/CURRENT_TASK.md` via `.git/info/exclude`. Pass `role: "code"` (default) or `role: "review"`. |
| `/workflow pause <#id>` | `lifecycle_pause_session` | Stops the background process while preserving the worktree and task context for GUI takeover. |
| `/workflow review <#id\|pr#>` | `lifecycle_submit_review`, `lifecycle_get_pull_diff`, `lifecycle_review_pull`, `lifecycle_comment_pull` | Commit local worktree changes to enter `Review`, or inspect/review an existing PR. |
| `/workflow ship <#id\|pr#>` | GitHub: `lifecycle_create_pull` → `lifecycle_get_pull_checks` / `lifecycle_get_failed_check_logs` → `lifecycle_merge_pull`<br>Local: `lifecycle_merge_local` | Never call `lifecycle_create_pull` on a pure local repo; use `lifecycle_merge_local` instead. Set `autoCloseIssue: false` when local verification (`Verify` stage) is needed before closing the issue. |
| `/workflow ci <pr#>` | `lifecycle_get_pull_checks`, `lifecycle_get_failed_check_logs` | Inspect failing check runs and extract concise failure logs before fixing. |
| `/workflow issue ...` | `lifecycle_create_issue`, `lifecycle_update_issue`, `lifecycle_comment_issue` | Close verified issues with `state: "closed"` and `stateReason: "completed"`. |
| `/workflow pulls` / `releases` | `lifecycle_list_pulls`, `lifecycle_list_releases` | Read-only overview of open/closed PRs or releases. |
| `/workflow watch ...` | `lifecycle_configure_watcher` | Keep `requireConfirmation: true` unless the user explicitly asks to disable confirmation. |

## Safety & Error Handling Rules

- **Strict data-source mutual exclusion**: In GitHub-remote repositories, never create or edit `.agents/TASKS.md`. In pure local repositories, never invoke GitHub PR/Issue tools.
- **Never bypass approvals or hooks**: `push`, `merge`, `removeWorktree`, and `mergePull` are protected by Host `ApprovalQueue`. If a tool returns pending approval or `APPROVAL_REJECTED`, report the status clearly and stop—never retry with `--no-verify`, `--force`, or direct shell bypasses.
- **Handle service unavailability cleanly**:
  - `LIFECYCLE_PLUGIN_NOT_RUNNING`: Tell the user to start the `agy-daddy` host daemon and ensure `agy-daddy.lifecycle` is enabled.
  - `GITHUB_SERVICE_UNAVAILABLE`: Tell the user to enable `agy-daddy.github` and complete `gh` CLI or PAT authentication.
  - `TASKS_FILE_CONFLICT`: Re-read tasks with `lifecycle_list_tasks` before retrying writes.
