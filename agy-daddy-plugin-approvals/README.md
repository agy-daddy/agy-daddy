# @agy-daddy/plugin-approvals

Official T0 desktop high-risk operation approval center (`agy-daddy.approvals`) for Agy-Daddy.

## Features

- **Differentiated Risk Cards**: Specialized compact cards for `git.push` (`git.push.rollback`), `git.merge`, `git.removeWorktree` (`worktree.remove`), `github.mergePull`, and unknown action fallback, plus collapsible raw payload inspection.
- **Anti-Misclick Confirmation**: Default focus on Reject/Cancel for normal high-risk requests; explicit consequence checkbox gate for extreme-risk operations without artificial countdown delays.
- **Command & Single-Modal Queue**: `approvals.openCenter` command, at most 1 centered approval modal at any time, priority sorting (`< 60s` > extreme risk > FIFO), and `1 / N` navigation (topbar capsule is Web/PWA-only).
- **Pre-Approval Diff & Post-Approval Recovery**: Optional integration with `agy-daddy.viewer` (`openDiffDrawer`) collapsing the modal into a mini approval bar, inline Git status/changes fallback, and History tab with `RecoveryPoint` rollback.
- **Cross-Device First-Ack Wins**: Real-time resolution sync (`host:approval-resolved@1`) with 1.5s in-place result banner, 3s background toast, and graceful `APPROVAL_ALREADY_RESOLVED` collision handling.
