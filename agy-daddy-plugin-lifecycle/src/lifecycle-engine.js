// @ts-check
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { LifecycleDataSource, makeError } = require('./data-source');
const { deriveOrReuseWorktree, buildBranchName } = require('./worktree-context');
const { HeadlessScheduler } = require('./headless-scheduler');
const { IssueWatcher } = require('./issue-watcher');
const { PrCiWatcher } = require('./pr-ci-watcher');

const LIFECYCLE_STAGES = Object.freeze(['Plan', 'Work', 'Review', 'Ship', 'Verify', 'Done']);

function assertNoBypassFlags(params = {}) {
  const forbidden = ['noVerify', 'no-verify', 'force', 'forcePush', 'skipApproval', 'bypassApproval'];
  for (const key of forbidden) {
    if (params && params[key]) {
      throw makeError(
        'FORBIDDEN_BYPASS_FLAG',
        `Bypass flag "${key}" is strictly forbidden in agy-daddy.lifecycle`
      );
    }
  }
}

function normalizePathKey(p = '') {
  if (!p) return '';
  let resolved;
  try {
    resolved = fs.realpathSync(p);
  } catch {
    resolved = path.resolve(p);
  }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function extractWorktreeSessionItems(res) {
  if (Array.isArray(res)) return res;
  if (Array.isArray(res?.items)) return res.items;
  if (Array.isArray(res?.records)) return res.records;
  return [];
}

function readLocalPrTemplate(repoPath) {
  const candidates = [
    path.join(repoPath, '.github', 'PULL_REQUEST_TEMPLATE.md'),
    path.join(repoPath, '.github', 'pull_request_template.md'),
    path.join(repoPath, 'PULL_REQUEST_TEMPLATE.md')
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      try {
        return fs.readFileSync(p, 'utf8');
      } catch {}
    }
  }
  return '';
}

function buildPullBody({ task, customBody, repoPath, autoCloseIssue = true }) {
  const parts = [];
  if (customBody && String(customBody).trim()) {
    parts.push(String(customBody).trim());
  } else {
    const tpl = readLocalPrTemplate(repoPath);
    if (tpl.trim()) {
      parts.push(tpl.trim());
    } else if (task?.title) {
      parts.push(`## Summary\n${task.title}`);
    }
  }
  if (task?.number && Number.isInteger(Number(task.number))) {
    const num = Number(task.number);
    const joined = parts.join('\n\n');
    if (autoCloseIssue === false) {
      const closingRe = new RegExp(
        `\\b(?:close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved)\\s*:?\\s*([a-zA-Z0-9_.-]+\\/[a-zA-Z0-9_.-]+#${num}\\b|https?:\\/\\/github\\.com\\/[^\\s/]+\\/[^\\s/]+\\/issues\\/${num}\\b(?:\\/|[?#][^\\s)\\]]*)?|#${num}\\b)`,
        'gi'
      );
      const neutralized = parts.map((p) => p.replace(closingRe, 'Refs $1'));
      parts.length = 0;
      parts.push(...neutralized);
      const updatedJoined = parts.join('\n\n');
      if (!new RegExp(`\\bRefs\\s+#${num}\\b`, 'i').test(updatedJoined)) {
        parts.push(`Refs #${num}`);
      }
    } else {
      const closesLine = `Closes #${num}`;
      if (!new RegExp(`Closes\\s+#${num}\\b`, 'i').test(joined)) {
        parts.push(closesLine);
      }
    }
  }
  return parts.join('\n\n').trim();
}

function deriveTaskStage(task = {}, ctx = {}) {
  if (task.done || task.section === 'done' || String(task.state || '').toLowerCase() === 'closed') {
    return 'Done';
  }
  if (ctx.pull) {
    const prState = String(ctx.pull.state || '').toLowerCase();
    if (prState === 'merged' || ctx.pull.merged) {
      if (task.source === 'github' && String(task.state || 'open').toLowerCase() === 'open') {
        return 'Verify';
      }
      return 'Done';
    }
    if (prState === 'open') return 'Ship';
  }
  if (
    task.section === 'in_review' ||
    ctx.headlessSession?.status === 'completed' ||
    (ctx.worktree && (ctx.worktreeDirty || ctx.commitsAhead > 0))
  ) {
    return 'Review';
  }
  if (
    task.section === 'in_progress' ||
    ctx.worktree ||
    ctx.headlessSession?.status === 'running' ||
    ctx.headlessSession?.status === 'queued' ||
    ctx.headlessSession?.status === 'paused' ||
    ctx.hostSession?.status === 'running' ||
    ctx.hostSession?.status === 'needs_approval'
  ) {
    return 'Work';
  }
  return 'Plan';
}

class LifecycleEngine {
  constructor(options = {}) {
    this.host = options.host;
    this.autoCloseIssue = options.autoCloseIssue !== undefined ? Boolean(options.autoCloseIssue) : true;
    this.requireChecksPassing = Boolean(options.requireChecksPassing);
    this._knownRepoPaths = new Set();
    this.dataSource = options.dataSource || new LifecycleDataSource({
      host: options.host,
      execGitFn: options.execGitFn
    });
    this.scheduler = options.scheduler || new HeadlessScheduler({
      host: options.host,
      maxConcurrency: options.maxConcurrency,
      cliCommand: options.cliCommand,
      spawnFn: options.spawnFn,
      onSessionChanged: (session) => {
        void this._onSessionChanged(session);
      }
    });
    this.watcher = options.watcher || new IssueWatcher({
      host: options.host,
      dataSource: this.dataSource,
      pollIntervalMs: options.pollIntervalMs,
      onApprovedTask: async ({ repoPath, issue }) => {
        const res = await this.startTask({
          repoPath,
          taskId: issue.id,
          startHeadless: true
        });
        return res;
      },
      onWatcherEvent: (evt, payload) => {
        if (evt === 'auto-code-requested') {
          this._emitEvent('lifecycle:auto-code-requested@1', payload);
        }
      }
    });
    this.prWatcher = options.prWatcher || new PrCiWatcher({
      host: options.host,
      dataSource: this.dataSource,
      pollIntervalMs: options.pollIntervalMs,
      onCiStateChanged: (payload) => {
        this._emitEvent('lifecycle:pr-ci-changed@1', payload);
        if (this.host?.notifications && typeof this.host.notifications.notify === 'function') {
          try {
            void Promise.resolve(this.host.notifications.notify({
              title: `PR #${payload.number} CI ${payload.overallState}`,
              body: `${payload.title || ''} (${String(payload.headSha || '').slice(0, 7)})`.trim(),
              level: payload.overallState === 'failing' ? 'error' : 'info'
            })).catch(() => {});
          } catch {}
        }
      },
      onCiPassingReview: async ({ repoPath, pull, headSha, adapterId }) => {
        const prNum = Number(pull?.number);
        const baseRef = pull?.baseRefName || 'main';
        const shortSha = String(headSha || '').slice(0, 7);
        const taskId = `PR-${prNum}@${shortSha || 'head'}`;
        let wtPath = pull?.worktreePath || '';

        if (!wtPath && this.host?.git && typeof this.host.git.listWorktrees === 'function') {
          try {
            const wtRes = await this.host.git.listWorktrees({ repoPath });
            const list = Array.isArray(wtRes?.worktrees) ? wtRes.worktrees : [];
            const matched = list.find((w) => {
              const wb = String(w?.branch || '').replace(/^refs\/heads\//, '');
              return (headSha && w?.head === headSha) || (pull?.headRefName && wb === pull.headRefName);
            });
            if (matched?.path) wtPath = matched.path;
          } catch {}
        }

        if (!wtPath && this.host?.git && typeof this.host.git.createWorktree === 'function') {
          const targetWt = path.join(path.dirname(path.resolve(repoPath)), '.worktrees', `${path.basename(path.resolve(repoPath))}-pr-${prNum}-${shortSha}`);
          const created = await this.host.git.createWorktree({
            repoPath,
            worktreePath: targetWt,
            branch: pull?.headRefName || `review/pr-${prNum}-${shortSha}`,
            createBranch: false,
            ...(headSha ? { startPoint: headSha } : {})
          });
          wtPath = created?.worktreePath || targetWt;
        }

        if (!wtPath) {
          throw makeError('REVIEW_WORKTREE_REQUIRED', `No checkout matching PR #${prNum} commit ${headSha} could be resolved`);
        }

        await this.scheduler.enqueue({
          taskId,
          role: 'review',
          mode: 'read-only',
          repoPath,
          worktreePath: wtPath,
          branch: pull?.headRefName || '',
          runner: 'external',
          adapterId: adapterId || 'codex',
          prompt: [
            '[READ-ONLY REVIEW CONSTRAINT]',
            'Operate strictly in read-only review mode. Do NOT modify files, commit, push, or merge.',
            `Review PR #${prNum} (${pull?.title || ''}) against ${baseRef} at commit ${headSha}.`,
            'Report prioritized actionable findings.'
          ].join('\n')
        });
      }
    });
  }

  _emitEvent(topic, payload) {
    try {
      if (this.host?.events && typeof this.host.events.emit === 'function') {
        void Promise.resolve(this.host.events.emit(topic, payload)).catch(() => {});
      }
    } catch {}
  }

  async _publishSnapshot(extra = {}) {
    try {
      if (this.host?.state && typeof this.host.state.set === 'function') {
        const snap = {
          sessions: this.scheduler.listSessions(),
          maxConcurrency: this.scheduler.maxConcurrency,
          watcher: {
            enabled: this.watcher.defaults.enabled,
            requireConfirmation: this.watcher.defaults.requireConfirmation,
            requiredLabel: this.watcher.defaults.requiredLabel,
            projectCount: this.watcher.projects.size
          },
          prWatcher: {
            enabled: this.prWatcher.defaults.enabled,
            action: this.prWatcher.defaults.action,
            reviewAdapterId: this.prWatcher.defaults.reviewAdapterId,
            projectCount: this.prWatcher.projects.size
          },
          updatedAt: new Date().toISOString(),
          ...extra
        };
        await this.host.state.set('state:lifecycle.snapshot@1', snap);
      }
    } catch {}
  }

  _trackRepoPath(repoPath) {
    const clean = typeof repoPath === 'string' ? repoPath.trim() : '';
    if (!clean) return;
    this._knownRepoPaths.add(clean);
    if (this.watcher.defaults.enabled && !this.watcher.projects.has(clean)) {
      this.watcher.configureProject(clean, this.watcher.getDefaultConfig());
    }
    if (this.prWatcher.defaults.enabled && !this.prWatcher.projects.has(clean)) {
      this.prWatcher.configureProject(clean, this.prWatcher.getDefaultConfig());
    }
  }

  async _discoverWorkspaceRepos(extraRepoPaths = []) {
    const seen = new Set();
    const out = [];
    const add = (p) => {
      const clean = typeof p === 'string' ? p.trim() : '';
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      this._knownRepoPaths.add(clean);
      out.push(clean);
    };

    for (const p of this._knownRepoPaths) add(p);
    for (const p of (Array.isArray(extraRepoPaths) ? extraRepoPaths : [])) add(p);

    if (this.host?.workspace && typeof this.host.workspace.listWorktreeSessions === 'function') {
      try {
        const wsRes = await this.host.workspace.listWorktreeSessions({});
        const items = extractWorktreeSessionItems(wsRes);
        for (const item of items) {
          add(item?.repoRoot || item?.worktreePath);
        }
      } catch {}
    }
    return out;
  }

  async _onSessionChanged(session) {
    this._emitEvent('lifecycle:session-changed@1', session);
    if (session?.status === 'completed') {
      this._emitEvent('lifecycle:tasks-changed@1', {
        repoPath: session.repoPath,
        taskId: session.taskId,
        stage: 'Review',
        reason: 'headless_completed'
      });
    }
    await this._publishSnapshot();
  }

  /** @param {Record<string, any>} [settings] @param {Record<string, any>} [options] */
  applySettings(settings = {}, options = {}) {
    if (!settings || typeof settings !== 'object') return;
    if (typeof settings.autoCloseIssue === 'boolean') {
      this.autoCloseIssue = settings.autoCloseIssue;
    }
    if (typeof settings.requireChecksPassing === 'boolean') {
      this.requireChecksPassing = settings.requireChecksPassing;
    }
    this.scheduler.setConfig({
      maxConcurrency: settings.maxConcurrency,
      runner: settings.headlessRunner,
      externalAdapterId: settings.externalAdapterId
    });
    const extraRepoPaths = [
      ...this._knownRepoPaths,
      ...(Array.isArray(options.repoPaths) ? options.repoPaths : []),
      ...(Array.isArray(settings.watchRepoPaths) ? settings.watchRepoPaths : [])
    ];
    for (const p of extraRepoPaths) {
      if (typeof p === 'string' && p.trim()) this._knownRepoPaths.add(p.trim());
    }
    this.watcher.applySettings(settings, { repoPaths: extraRepoPaths });
    this.prWatcher.applySettings(settings, { repoPaths: extraRepoPaths });
  }

  async syncWatcherFromWorkspace(settings = null, options = {}) {
    const extra = [
      ...(Array.isArray(options.repoPaths) ? options.repoPaths : []),
      ...(Array.isArray(settings?.watchRepoPaths) ? settings.watchRepoPaths : [])
    ];
    const repoPaths = await this._discoverWorkspaceRepos(extra);
    this.prWatcher.applySettings(settings || {}, { repoPaths });
    return this.watcher.applySettings(settings || {}, { repoPaths });
  }

  /** @param {Record<string, any>} [opts] */
  async listTasks({ repoPath, state = 'open', stage } = {}) {
    this._trackRepoPath(repoPath);
    const listRes = await this.dataSource.listTasks({ repoPath, state });
    const tasks = listRes.tasks || [];

    let worktrees = [];
    if (this.host?.git && typeof this.host.git.listWorktrees === 'function') {
      try {
        const wtRes = await this.host.git.listWorktrees({ repoPath });
        worktrees = Array.isArray(wtRes?.worktrees) ? wtRes.worktrees : [];
      } catch {}
    }

    let hostSessions = [];
    if (this.host?.workspace && typeof this.host.workspace.listWorktreeSessions === 'function') {
      try {
        const wsRes = await this.host.workspace.listWorktreeSessions({ repoRoot: repoPath });
        hostSessions = extractWorktreeSessionItems(wsRes);
      } catch {}
    }

    let pulls = [];
    if (listRes.dataSource === 'github') {
      try {
        const prRes = await this.dataSource.callGitHubService('listPulls', { repoPath, repo: listRes.repo, state: 'all' });
        pulls = Array.isArray(prRes?.pulls) ? prRes.pulls : [];
      } catch {}
    }

    let pendingApprovals = [];
    if (this.host?.approvals && typeof this.host.approvals.list === 'function') {
      try {
        const apRes = await this.host.approvals.list({ status: 'pending' });
        pendingApprovals = Array.isArray(apRes) ? apRes : [];
      } catch {}
    }

    const enriched = await Promise.all(tasks.map(async (task) => {
      const expectedBranch = buildBranchName(task);
      const wt = worktrees.find((w) => {
        if (w.isMain) return false;
        const wb = String(w.branch || '').replace(/^refs\/heads\//, '');
        if (wb && wb === expectedBranch) return true;
        if (task.worktreePath && w.path && normalizePathKey(w.path) === normalizePathKey(task.worktreePath)) return true;
        return false;
      }) || null;

      let worktreeDirty = false;
      if (wt?.path && this.host?.git && typeof this.host.git.getStatus === 'function') {
        try {
          const st = await this.host.git.getStatus({ repoPath: wt.path });
          worktreeDirty = Boolean(st?.dirty || (Array.isArray(st?.files) && st.files.length > 0));
        } catch {}
      }

      const hostSession = wt?.path
        ? hostSessions.find((s) => s.worktreePath && normalizePathKey(s.worktreePath) === normalizePathKey(wt.path)) || null
        : null;
      const headlessSession = this.scheduler.getSession(task.id);
      const pull = pulls.find((p) =>
        (p.headRefName && p.headRefName === expectedBranch) ||
        (task.pr && Number(p.number) === Number(task.pr))
      ) || null;

      const taskApprovals = pendingApprovals.filter((a) =>
        (wt?.path && a.worktreePath && normalizePathKey(a.worktreePath) === normalizePathKey(wt.path)) ||
        a.payload?.taskId === task.id
      );

      const derivedStage = deriveTaskStage(task, {
        worktree: wt,
        worktreeDirty,
        hostSession,
        headlessSession,
        pull
      });

      return {
        ...task,
        branch: wt ? String(wt.branch || expectedBranch).replace(/^refs\/heads\//, '') : expectedBranch,
        worktreePath: wt?.path || task.worktreePath || null,
        worktreeDirty,
        hostSession,
        headlessSession,
        pull,
        pendingApprovals: taskApprovals,
        stage: derivedStage
      };
    }));

    const filtered = stage ? enriched.filter((t) => t.stage === stage) : enriched;
    return {
      ok: true,
      dataSource: listRes.dataSource,
      ...(listRes.repo ? { repo: listRes.repo } : {}),
      ...(listRes.filePath ? { filePath: listRes.filePath } : {}),
      tasks: filtered
    };
  }

  /** @param {Record<string, any>} [opts] */
  async deriveWorktree({ repoPath, taskId, branch, worktreePath, startPoint } = {}) {
    this._trackRepoPath(repoPath);
    const taskRes = await this.dataSource.getTask({ repoPath, taskId });
    const task = taskRes.task;
    const wtRes = await deriveOrReuseWorktree({
      host: this.host,
      repoPath,
      task,
      branch,
      worktreePath,
      startPoint
    });

    if (taskRes.dataSource === 'local') {
      await this.dataSource.updateLocalTaskMetadata(repoPath, task.id, {
        section: task.section === 'backlog' ? 'in_progress' : task.section,
        meta: {
          branch: wtRes.branch,
          wt: wtRes.worktreePath,
          startedAt: task.startedAt || new Date().toISOString()
        }
      });
    }

    this._emitEvent('lifecycle:tasks-changed@1', { repoPath, taskId: task.id, worktreePath: wtRes.worktreePath });
    return wtRes;
  }

  /** @param {Record<string, any>} [opts] */
  async batchDeriveWorktrees({ repoPath, taskIds = [] } = {}) {
    const results = [];
    for (const taskId of taskIds) {
      try {
        const res = await this.deriveWorktree({ repoPath, taskId });
        results.push({ taskId, ...res });
      } catch (err) {
        results.push({ taskId, ok: false, errorCode: err?.code || 'WORKTREE_ERROR', message: err?.message || String(err) });
      }
    }
    return { ok: true, results };
  }

  /** @param {Record<string, any>} [opts] */
  async startTask({
    repoPath,
    taskId,
    role = 'code',
    branch,
    worktreePath,
    startPoint,
    startHeadless = true,
    runner,
    adapterId,
    cliCommand,
    cliArgs,
    prompt
  } = {}) {
    const wtRes = await this.deriveWorktree({ repoPath, taskId, branch, worktreePath, startPoint });
    let session = null;
    if (startHeadless) {
      session = await this.scheduler.enqueue({
        taskId,
        role,
        repoPath,
        worktreePath: wtRes.worktreePath,
        branch: wtRes.branch,
        runner,
        adapterId,
        cliCommand,
        cliArgs,
        prompt
      });
    }
    return {
      ok: true,
      worktree: wtRes,
      session
    };
  }

  /** @param {Record<string, any>} [opts] */
  async pauseTask({ taskId, role = 'code' } = {}) {
    return this.scheduler.pause(taskId, role);
  }

  /** @param {Record<string, any>} [opts] */
  async submitForReview({ repoPath, taskId, worktreePath, message, files } = {}) {
    this._trackRepoPath(repoPath);
    const taskRes = await this.dataSource.getTask({ repoPath, taskId });
    const task = taskRes.task;
    let targetWt = worktreePath || task.worktreePath;
    if (!targetWt) {
      const wtRes = await deriveOrReuseWorktree({ host: this.host, repoPath, task });
      targetWt = wtRes.worktreePath;
    }

    const commitMsg = (message && String(message).trim()) || `feat: ${task.title || task.id}`;
    const commitRes = await this.host.git.commit({
      repoPath: targetWt,
      message: commitMsg,
      ...(Array.isArray(files) && files.length > 0 ? { files } : { all: true })
    });

    if (taskRes.dataSource === 'local') {
      await this.dataSource.updateLocalTaskMetadata(repoPath, task.id, {
        section: 'in_review'
      });
    }

    this._emitEvent('lifecycle:tasks-changed@1', { repoPath, taskId: task.id, stage: 'Review' });
    return {
      ok: true,
      worktreePath: targetWt,
      commit: commitRes
    };
  }

  /** @param {Record<string, any>} [opts] */
  async createPullRequest({ repoPath, taskId, worktreePath, branch, title, body, base, draft = false, autoCloseIssue, ...rest } = {}) {
    assertNoBypassFlags(rest);
    this._trackRepoPath(repoPath);
    const taskRes = await this.dataSource.getTask({ repoPath, taskId });
    const task = taskRes.task;
    if (taskRes.dataSource !== 'github') {
      throw makeError('LOCAL_REPO_NO_GITHUB', 'Cannot create GitHub PR in a pure local repository without a GitHub remote');
    }

    const targetBranch = branch || task.branch || buildBranchName(task);
    const targetWt = worktreePath || task.worktreePath;

    const pushRes = await this.host.git.push({
      repoPath: targetWt || repoPath,
      branch: targetBranch,
      setUpstream: true
    });

    const prTitle = (title && String(title).trim()) || task.title || targetBranch;
    const effectiveAutoClose = autoCloseIssue !== undefined ? Boolean(autoCloseIssue) : this.autoCloseIssue;
    const prBody = buildPullBody({ task, customBody: body, repoPath, autoCloseIssue: effectiveAutoClose });

    const prRes = await this.dataSource.callGitHubService('createPull', {
      repoPath,
      title: prTitle,
      body: prBody,
      head: targetBranch,
      ...(base ? { base } : {}),
      draft: Boolean(draft)
    });

    this._emitEvent('lifecycle:tasks-changed@1', { repoPath, taskId: task.id, stage: 'Ship' });
    return {
      ok: true,
      push: pushRes,
      pull: prRes?.pull || prRes
    };
  }

  /** @param {Record<string, any>} [opts] */
  async listPulls({ repoPath, state = 'open' } = {}) {
    return this.dataSource.callGitHubService('listPulls', { repoPath, state });
  }

  /** @param {Record<string, any>} [opts] */
  async getPullChecks({ repoPath, number } = {}) {
    return this.dataSource.callGitHubService('getPullChecks', { repoPath, number });
  }

  /** @param {Record<string, any>} [opts] */
  async getFailedCheckLogs({ repoPath, number, runId, maxLines, maxBytes } = {}) {
    return this.dataSource.callGitHubService('getFailedCheckLogs', { repoPath, number, runId, maxLines, maxBytes });
  }

  /** @param {Record<string, any>} [opts] */
  async listReleases({ repoPath, limit = 10 } = {}) {
    return this.dataSource.callGitHubService('listReleases', { repoPath, limit });
  }

  /** @param {Record<string, any>} [opts] */
  async createIssue({ repoPath, title, body, labels, assignees } = {}) {
    this._trackRepoPath(repoPath);
    const res = await this.dataSource.callGitHubService('createIssue', {
      repoPath,
      title,
      ...(body !== undefined ? { body } : {}),
      ...(labels !== undefined ? { labels } : {}),
      ...(assignees !== undefined ? { assignees } : {})
    });
    this._emitEvent('lifecycle:tasks-changed@1', { repoPath, taskId: res?.number ? `#${res.number}` : null, reason: 'issue_created' });
    return res;
  }

  /** @param {Record<string, any>} [opts] */
  async updateIssue({ repoPath, number, title, body, state, stateReason, addLabels, removeLabels, addAssignees, removeAssignees } = {}) {
    this._trackRepoPath(repoPath);
    const res = await this.dataSource.callGitHubService('updateIssue', {
      repoPath,
      number,
      ...(title !== undefined ? { title } : {}),
      ...(body !== undefined ? { body } : {}),
      ...(state !== undefined ? { state } : {}),
      ...(stateReason !== undefined ? { stateReason } : {}),
      ...(addLabels !== undefined ? { addLabels } : {}),
      ...(removeLabels !== undefined ? { removeLabels } : {}),
      ...(addAssignees !== undefined ? { addAssignees } : {}),
      ...(removeAssignees !== undefined ? { removeAssignees } : {})
    });
    this._emitEvent('lifecycle:tasks-changed@1', {
      repoPath,
      taskId: number ? `#${number}` : null,
      ...(state === 'closed' ? { stage: 'Done' } : {}),
      reason: 'issue_updated'
    });
    return res;
  }

  /** @param {Record<string, any>} [opts] */
  async commentIssue({ repoPath, number, body } = {}) {
    this._trackRepoPath(repoPath);
    return this.dataSource.callGitHubService('commentIssue', { repoPath, number, body });
  }

  /** @param {Record<string, any>} [opts] */
  async getPullDiff({ repoPath, number } = {}) {
    this._trackRepoPath(repoPath);
    return this.dataSource.callGitHubService('getPullDiff', { repoPath, number });
  }

  /** @param {Record<string, any>} [opts] */
  async commentPull({ repoPath, number, body } = {}) {
    this._trackRepoPath(repoPath);
    return this.dataSource.callGitHubService('commentPull', { repoPath, number, body });
  }

  /** @param {Record<string, any>} [opts] */
  async reviewPull({ repoPath, number, event, body } = {}) {
    this._trackRepoPath(repoPath);
    return this.dataSource.callGitHubService('reviewPull', {
      repoPath,
      number,
      event,
      ...(body !== undefined ? { body } : {})
    });
  }

  /** @param {Record<string, any>} [opts] */
  async mergeLocal({ repoPath, taskId, sourceBranch, targetBranch, ...rest } = {}) {
    assertNoBypassFlags(rest);
    const mergeRes = await this.host.git.merge({
      repoPath,
      sourceBranch,
      ...(targetBranch ? { targetBranch } : {})
    });
    if (taskId) {
      const modeInfo = await this.dataSource.resolveMode(repoPath);
      if (modeInfo.mode === 'local') {
        await this.dataSource.updateLocalTaskMetadata(repoPath, taskId, {
          done: true,
          section: 'done'
        });
      }
    }
    this._emitEvent('lifecycle:tasks-changed@1', { repoPath, taskId, stage: 'Done' });
    return { ok: true, merge: mergeRes };
  }

  /** @param {Record<string, any>} [opts] */
  async mergePull({ repoPath, number, mergeMethod, method, cleanupWorktree = false, worktreePath, taskId, requireChecksPassing, ...rest } = {}) {
    assertNoBypassFlags(rest);
    const resolvedMethod = mergeMethod || method;
    const enforceChecks = requireChecksPassing !== undefined
      ? Boolean(requireChecksPassing)
      : this.requireChecksPassing;
    // Approval is strictly enforced by agy-daddy.github / host.github; do not duplicate approval here
    const mergeRes = await this.dataSource.callGitHubService('mergePull', {
      repoPath,
      number,
      ...(resolvedMethod ? { mergeMethod: resolvedMethod } : {}),
      ...(enforceChecks ? { requireChecksPassing: true } : {})
    });

    let cleanupRes = null;
    if (cleanupWorktree && worktreePath) {
      cleanupRes = await this.host.git.removeWorktree({
        repoPath,
        worktreePath
      });
    }

    this._emitEvent('lifecycle:tasks-changed@1', { repoPath, taskId, stage: 'Done' });
    return {
      ok: true,
      merge: mergeRes,
      cleanup: cleanupRes
    };
  }

  async dispose() {
    this.watcher.dispose();
    this.prWatcher.dispose();
    await this.scheduler.dispose();
  }
}

module.exports = {
  LIFECYCLE_STAGES,
  assertNoBypassFlags,
  buildPullBody,
  deriveTaskStage,
  LifecycleEngine
};
