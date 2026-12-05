# 本地 Git 审批与 GitHub 连接底座（`host.git` / `host.github`）

`@agy-daddy/host` 在宿主机层向插件提供受能力门禁（Capability Policy）与审计日志保护的本地 Git 审批回退接口（`host.git`）和 GitHub 连接接口（`host.github`）。

---

## 1. 权限模型（Capabilities）

| Capability | 访问级别 | T0 | T1 | T2 | 说明 |
|---|---|---|---|---|---|
| `git:read` | `read` | `auto` | `warn-auto` | `confirm` | 读取工作区状态、改动列表、按文件/按 hunk diff、恢复点列表 |
| `git:write` | `write` | `auto` | `confirm` | `confirm` | 按 hunk/文件接受（暂存）、拒绝（回退并自动留恢复点）、从恢复点恢复 |
| `github:read` | `read` | `auto` | `warn-auto` | `confirm` | 读取仓库信息、Issue 列表/详情、PR 列表/详情与 PR diff |
| `github:write` | `write` | `auto` | `confirm` | `confirm` | 发表 Issue/PR 评论、提交 PR Review（approve / comment / request_changes） |

- 未声明对应 capability 的插件调用接口时，宿主会以 `PERMISSION_DENIED` 拒绝并写入 `logs/capability-audit.jsonl`。
- 所有写操作均受宿主审计日志记录；`host.github` 复用本机 `gh` CLI 登录态，不在 `agy-daddy` 内另建 OAuth，且输出与错误均经过 `redactor` 脱敏。

---

## 2. 本地 Git 接口（`host.git`）

### 2.1 只读接口（需 `git:read`）

```js
// 工作区状态
const status = await host.git.getStatus({ repoPath });
// => { ok, isGitRepo, repoRoot, repoName, branch, headOid, dirty, counts: { total, staged, unstaged, untracked, conflicted } }

// 改动文件列表（scope: 'head' | 'unstaged' | 'staged'）
const changes = await host.git.listChanges({ repoPath, scope: 'head' });

// 按文件 / 全工作区结构化 diff（含 hunks[].index / header / patch / lines）
const diff = await host.git.getDiff({ repoPath, filePath: 'src/app.js', scope: 'unstaged', contextLines: 3 });

// 列出自动保留的恢复点
const rec = await host.git.listRecoveryPoints({ repoPath });
```

### 2.2 审批与回退接口（需 `git:write`）

- **接受（暂存）**：`host.git.accept({ repoPath, filePath, hunkIndex?, hunkHeader? })`
  - 传入 `hunkIndex` 时仅将该 hunk 暂存到 Git Index（`git apply --cached`）；省略时暂存整个文件。
- **拒绝 / 回退**：`host.git.reject({ repoPath, filePath, hunkIndex?, hunkHeader?, scope?, reason? })`
  - **回退前自动保存恢复点**到 `<stateDir>/git-recovery/<repoHash>/<recoveryId>.json`（`0o600`），不改动用户已有提交、分支或 `git stash` 栈。
  - 返回 `{ ok: true, reverted: true, recoveryPoint: { id, createdAt, relPath, mode, summary } }`。
- **从恢复点恢复**：`host.git.restoreRecoveryPoint({ repoPath, recoveryId })`
  - 将已回退的 hunk 或文件重新应用回工作区。

---

## 3. GitHub 连接接口（`host.github`）

认证复用本机 `gh` CLI（`gh auth login`）。若未登录或 `gh` 未安装，将抛出 `GH_AUTH_REQUIRED` 或 `GH_NOT_INSTALLED`。

### 3.1 只读接口（需 `github:read`）

```js
const info = await host.github.getRepoInfo({ repoPath });
const issues = await host.github.listIssues({ repoPath, state: 'open', limit: 20 });
const issue = await host.github.getIssue({ repoPath, number: 123 });
const pulls = await host.github.listPulls({ repoPath, state: 'open', limit: 20 });
const pull = await host.github.getPull({ repoPath, number: 45 });
const prDiff = await host.github.getPullDiff({ repoPath, number: 45 });
```

### 3.2 写操作接口（需 `github:write`，UI 须二次确认）

```js
await host.github.commentIssue({ repoPath, number: 123, body: 'Looks good!' });
await host.github.commentPull({ repoPath, number: 45, body: 'Nit: rename variable' });
await host.github.reviewPull({
  repoPath,
  number: 45,
  event: 'approve', // 'approve' | 'comment' | 'request_changes'
  body: 'LGTM'
});
```

---

## 4. 插件接入示例

1. 在 `agy-plugin.json` 中声明所需权限：
```json
{
  "permissions": ["git:read", "git:write", "github:read", "github:write"]
}
```
2. 在 Node 入口 `src/node.js` 中通过 `host.bridge.registerRoute` 或 `host.services.provide` 暴露给渲染层 UI（参考 `agy-daddy-plugin-viewer` 的 Diff 审批与 GitHub 面板实现）。
3. 完整 TypeScript 类型定义见 [`sdk/index.d.ts`](../sdk/index.d.ts)。
