# 项目工作流（`agy-daddy.lifecycle`）

`agy-daddy.lifecycle`（`@agy-daddy/plugin-lifecycle`，`T0`）在 Antigravity 桌面端内提供轻量化工程编排层，串联 **Issue → Worktree 与会话 → Diff 审查 → PR / CI / 发布** 全流程，无需引入外部数据库服务端。

## 互斥数据源规则（零双向同步）

1. **含 GitHub Remote 的仓库**：一旦检测到有效的 GitHub `origin` 远程地址，插件**仅使用 GitHub Issues**，并统一通过 `host.services.call('github', ...)` 消费 `agy-daddy.github`（`github` v1 服务，兼容 `gh` 与项目级 `PAT`）。绝不创建或读写 `.agents/TASKS.md`，也不绕过 `agy-daddy.github`。
2. **纯本地仓库**：无 GitHub Remote 时自动启用 `.agents/TASKS.md`，采用标准 GFM 任务列表（`## Backlog` / `## In Progress` / `## In Review` / `## Done`）与行尾隐藏注释元数据（`<!-- agy:id=...;branch=...;wt=...;pr=...;deps=...;startedAt=... -->`）。写回时仅做行级最小差分，并通过 `mtime` + SHA-256 校验防止覆盖外部编辑。

## 形态 A 右侧可展宽抽屉（三视图）

抽屉支持窄态（`420px`）与展宽态（`820px`，按视口自适应），顶部提供三个视图 Tab：

- **泳道看板（Board）**：`Plan` / `Work` / `Review` / `Ship` 四段式泳道，支持拖拽与无障碍移动按钮驱动真实 Git / Worktree / PR 流转；高危写操作自动经由 `ApprovalQueue` 审批。
- **甘特图（Gantt）**：多 Issue 零配置真实事件轴视图：
  - **自动推导区间**：起点取 `createdAt` 或 `startedAt`，进行中任务实时延伸至 `当前` 参考线，已完成任务收敛于 `mergedAt` / `closedAt`。
  - **GitHub Milestone 截止参考线**：自动读取关联 Milestone 的 `due_on` / `dueOn` 并在时间轴绘制垂直虚线标注。
  - **依赖关系可视化**：自动解析 Issue 正文中的 `Blocked by #xx` / `Depends on #xx` 与本地 `.agents/TASKS.md` 的 `deps:`，展示阻塞标签与 SVG 依赖连线。
  - **交互与缩放**：支持 `小时 / 天 / 周` 粒度切换、按阶段筛选，点击任意时间条一键跳转至该任务的单任务流水线。
- **流水线（Pipeline）**：单任务四步聚焦视图，集成幂等 Worktree 派生（自动写入 `.agents/CURRENT_TASK.md` 并追加至 `.git/info/exclude`）、跳转 `agy-daddy.viewer` 看 Diff、唤起 `agy-daddy.approvals`、提取 CI 失败日志回会话修复、`RecoveryPoint` 回滚及 PR 合并后一键收尾清理。

## Headless 并发调度与新 Issue 自动监听

- **Headless 后台并发**：支持通过 `agy -p` 或 `ExternalAgentManager` 后台并发执行多任务编码，最大并发数 `maxConcurrency` 可配（默认 `2`，支持 `1–16`），超额任务进入 FIFO 队列自动补位。暂停时终止子进程但完整保留 Worktree 与上下文，随时可切换 GUI 会话接管。
- **新 Issue 监听与确认 Hook**：默认关闭（`watchEnabled: false`）。开启后按作者白名单（默认取 `github.getAuthStatus` 当前登录账号）与触发标签（默认 `agy:auto`）轮询新 Issue，并在启动自动编码前默认通过 `ApprovalQueue` + `notificationManager` 发起多端人工确认。

## `/workflow` 斜杠命令与 `main` 原生对话 MCP 总控

- **内置 `/workflow` 技能包（`native/skills/workflow/SKILL.md`）**：通过 `contributes.native.skills` 自动同步到 Antigravity，在对话中直接输入 `/workflow` 即可按子意图驱动任务看板、派生 Worktree、启停后台会话、提交审查、开 PR / 排障 CI 与合并收尾。
- **`native/mcp-server.js` 提供 21 个内置 MCP 工具**：
  - 任务与 Issue：`lifecycle_list_tasks`、`lifecycle_create_issue`、`lifecycle_update_issue`、`lifecycle_comment_issue`
  - Worktree 与会话：`lifecycle_derive_worktree`、`lifecycle_batch_derive_worktrees`、`lifecycle_start_session`、`lifecycle_pause_session`、`lifecycle_list_sessions`
  - 审查、PR、CI 与发布：`lifecycle_submit_review`、`lifecycle_list_pulls`、`lifecycle_create_pull`、`lifecycle_get_pull_diff`、`lifecycle_comment_pull`、`lifecycle_review_pull`、`lifecycle_get_pull_checks`、`lifecycle_get_failed_check_logs`、`lifecycle_merge_pull`、`lifecycle_merge_local`、`lifecycle_list_releases`
  - 监听配置：`lifecycle_configure_watcher`

**安全边界**：高危写操作（`push`、`merge`、`removeWorktree`、`mergePull`）强制走 Host `ApprovalQueue` 把关（其中 `mergePull` 由 `agy-daddy.github` 统一审批），严禁任何 `--no-verify`、`--force` 或跳过审批参数。
