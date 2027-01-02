// @ts-check
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { LifecycleDataSource, makeError } = require('./data-source');
const { deriveOrReuseWorktree, buildBranchName, sanitizeBranchSlug } = require('./worktree-context');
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

function isPathWithin(childPath = '', parentPath = '') {
  const childKey = normalizePathKey(childPath);
  const parentKey = normalizePathKey(parentPath);
  if (!childKey || !parentKey) return false;
  if (childKey === parentKey) return true;
  const sep = parentKey.endsWith(path.sep) ? '' : path.sep;
  return childKey.startsWith(`${parentKey}${sep}`);
}

function stripRefsHeads(branch = '') {
  return String(branch || '').replace(/^refs\/heads\//, '').trim();
}

function isDefaultBranchName(branch = '') {
  const b = stripRefsHeads(branch).toLowerCase();
  return !b || b === 'main' || b === 'master' || b === 'head';
}

function branchMatchesIssue(branch = '', issueNumber = 0) {
  const num = Number(issueNumber);
  if (!Number.isInteger(num) || num <= 0) return false;
  const clean = stripRefsHeads(branch);
  if (!clean) return false;
  return new RegExp(`(?:^|[/_-])issue[-_]?${num}(?:$|[/_-])`, 'i').test(clean);
}

function extractLinkedIssueNumbers(pull = {}) {
  const nums = new Set();
  if (Array.isArray(pull?.closingIssueNumbers)) {
    for (const n of pull.closingIssueNumbers) {
      const parsed = Number(n);
      if (Number.isInteger(parsed) && parsed > 0) nums.add(parsed);
    }
  }
  if (Array.isArray(pull?.closingIssuesReferences)) {
    for (const ref of pull.closingIssuesReferences) {
      const parsed = Number(typeof ref === 'object' && ref !== null ? ref.number : ref);
      if (Number.isInteger(parsed) && parsed > 0) nums.add(parsed);
    }
  }
  const body = String(pull?.body || '');
  if (body) {
    const refRe = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs?)\s*:?\s*(?:[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+#|https?:\/\/github\.com\/[^\s/]+\/[^\s/]+\/issues\/|#)(\d+)\b/gi;
    let m;
    while ((m = refRe.exec(body)) !== null) {
      const parsed = Number(m[1]);
      if (Number.isInteger(parsed) && parsed > 0) nums.add(parsed);
    }
  }
  return Array.from(nums);
}

const EXTERNAL_SESSION_STATUS_PRIORITY = Object.freeze({
  running: 5,
  needs_approval: 5,
  error: 4,
  timed_out: 4,
  completed: 3,
  idle: 2,
  cancelled: 1,
  stopped: 1
});

/** @param {Record<string, any>} [raw] */
function normalizeExternalSession(raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const sessionId = String(raw.sessionId || raw.id || '').trim();
  if (!sessionId) return null;
  const status = String(raw.status || 'idle').trim().toLowerCase() || 'idle';
  return {
    sessionId,
    adapterId: String(raw.adapterId || '').trim(),
    adapterName: String(raw.adapterName || raw.adapterTitle || raw.adapterId || '').trim(),
    title: String(raw.title || raw.name || '').trim(),
    cwd: String(raw.cwd || '').trim(),
    status,
    error: raw.error ? String(raw.error) : null,
    summary: String(raw.lastHandoff?.summary || raw.summary || '').trim(),
    createdAt: raw.createdAt || null,
    startedAt: raw.startedAt || raw.createdAt || null,
    updatedAt: raw.updatedAt || raw.createdAt || null
  };
}

function isVisibleExternalSession(session) {
  if (!session) return false;
  return session.status === 'running'
    || session.status === 'needs_approval'
    || session.status === 'completed'
    || session.status === 'error'
    || session.status === 'timed_out';
}

function pickBestExternalSession(sessions = []) {
  const list = Array.isArray(sessions) ? sessions.filter(Boolean) : [];
  if (list.length === 0) return null;
  return list.slice().sort((a, b) => {
    const pa = EXTERNAL_SESSION_STATUS_PRIORITY[a.status] || 0;
    const pb = EXTERNAL_SESSION_STATUS_PRIORITY[b.status] || 0;
    if (pa !== pb) return pb - pa;
    return String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''));
  })[0] || null;
}

function findLongestPrefixWorktree(targetPath, worktrees = []) {
  const cleanTarget = normalizePathKey(targetPath);
  if (!cleanTarget) return null;
  let best = null;
  let bestLen = -1;
  for (const wt of worktrees) {
    if (!wt?.path) continue;
    const wtKey = normalizePathKey(wt.path);
    if (!wtKey) continue;
    const sep = wtKey.endsWith(path.sep) ? '' : path.sep;
    if (cleanTarget === wtKey || cleanTarget.startsWith(`${wtKey}${sep}`)) {
      if (wtKey.length > bestLen) {
        best = wt;
        bestLen = wtKey.length;
      }
    }
  }
  return best;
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

function buildPullBody({ task, customBody, repoPath, autoCloseIssue = false }) {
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
  const hasRunningAgent =
    ctx.headlessSession?.status === 'running' ||
    ctx.externalSession?.status === 'running' ||
    ctx.externalSession?.status === 'needs_approval';
  if (hasRunningAgent) {
    return 'Work';
  }
  if (
    task.section === 'in_review' ||
    ctx.headlessSession?.status === 'completed' ||
    ctx.externalSession?.status === 'completed' ||
    (ctx.worktree && (ctx.worktreeDirty || ctx.commitsAhead > 0))
  ) {
    return 'Review';
  }
  if (
    task.section === 'in_progress' ||
    ctx.worktree ||
    ctx.headlessSession?.status === 'queued' ||
    ctx.headlessSession?.status === 'paused' ||
    ctx.hostSession?.status === 'running' ||
    ctx.hostSession?.status === 'needs_approval' ||
    ctx.externalSession?.status === 'error' ||
    ctx.externalSession?.status === 'timed_out'
  ) {
    return 'Work';
  }
  return 'Plan';
}

class LifecycleEngine {
  constructor(options = {}) {
    this.host = options.host;
    this.autoCloseIssue = options.autoCloseIssue !== undefined ? Boolean(options.autoCloseIssue) : false;
    this.requireChecksPassing = Boolean(options.requireChecksPassing);
    this._knownRepoPaths = new Set();
    this._preferredRepoPath = '';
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
        this._emitEvent('lifecycle:pr-ci-changed@1', {
          ...payload,
          notification: {
            title: `PR #${payload.number} CI ${payload.overallState}`,
            body: `${payload.title || ''} (${String(payload.headSha || '').slice(0, 7)})`.trim(),
            level: payload.overallState === 'failing' ? 'error' : 'info'
          }
        });
      },
      onCiPassingReview: async ({ repoPath, pull, headSha, adapterId }) => {
        const prNum = Number(pull?.number);
        const baseRef = pull?.baseRefName || 'main';
        const shortSha = String(headSha || '').slice(0, 7);
        const taskId = `PR-${prNum}@${shortSha || 'head'}`;
        let wtPath = pull?.worktreePath || '';

        if (!wtPath && headSha && this.host?.git && typeof this.host.git.listWorktrees === 'function') {
          try {
            const wtRes = await this.host.git.listWorktrees({ repoPath });
            const list = Array.isArray(wtRes?.worktrees) ? wtRes.worktrees : [];
            const matched = list.find((w) => (
              w?.head === headSha &&
              w?.exists !== false &&
              !w?.prunable
            ));
            if (matched?.path) wtPath = matched.path;
          } catch {}
        }

        if (!wtPath && headSha && this.host?.git && typeof this.host.git.createWorktree === 'function') {
          const targetWt = path.join(path.dirname(path.resolve(repoPath)), '.worktrees', `${path.basename(path.resolve(repoPath))}-pr-${prNum}-${shortSha}`);
          const created = await this.host.git.createWorktree({
            repoPath,
            worktreePath: targetWt,
            detach: true,
            startPoint: headSha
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

  setPreferredRepoPath(repoPath) {
    const clean = typeof repoPath === 'string' ? repoPath.trim() : '';
    if (clean) {
      this._preferredRepoPath = clean;
      this._trackRepoPath(clean);
    }
  }

  async _listExternalAgentSessions() {
    if (!this.host?.agents || typeof this.host.agents.listSessions !== 'function') {
      return [];
    }
    try {
      const res = await this.host.agents.listSessions();
      const rawList = Array.isArray(res)
        ? res
        : (Array.isArray(/** @type {any} */ (res)?.sessions)
            ? /** @type {any} */ (res).sessions
            : (Array.isArray(/** @type {any} */ (res)?.items) ? /** @type {any} */ (res).items : []));
      return rawList.map(normalizeExternalSession).filter(Boolean);
    } catch {
      return [];
    }
  }

  async _discoverWorkspaceRepos(extraRepoPaths = [], preloaded = null) {
    const seenKeys = new Set();
    const out = [];
    const add = (p) => {
      const clean = typeof p === 'string' ? p.trim() : '';
      if (!clean) return;
      const key = normalizePathKey(clean);
      if (!key || seenKeys.has(key)) return;
      seenKeys.add(key);
      this._knownRepoPaths.add(clean);
      out.push(clean);
    };

    for (const p of this._knownRepoPaths) add(p);
    for (const p of (Array.isArray(extraRepoPaths) ? extraRepoPaths : [])) add(p);

    let worktreeSessions = Array.isArray(preloaded?.worktreeSessions) ? preloaded.worktreeSessions : null;
    if (!worktreeSessions) {
      worktreeSessions = [];
      if (this.host?.workspace && typeof this.host.workspace.listWorktreeSessions === 'function') {
        try {
          const wsRes = await this.host.workspace.listWorktreeSessions({});
          worktreeSessions = extractWorktreeSessionItems(wsRes);
        } catch {}
      }
    }
    for (const item of worktreeSessions) {
      add(item?.repoRoot || item?.worktreePath);
    }

    let externalSessions = Array.isArray(preloaded?.externalSessions) ? preloaded.externalSessions : null;
    if (!externalSessions) {
      externalSessions = await this._listExternalAgentSessions();
    }
    for (const ext of externalSessions) {
      if (!ext?.cwd || !isVisibleExternalSession(ext)) continue;
      const matchedWs = worktreeSessions.find((item) =>
        (item?.worktreePath && isPathWithin(ext.cwd, item.worktreePath)) ||
        (item?.repoRoot && isPathWithin(ext.cwd, item.repoRoot))
      );
      if (matchedWs) {
        add(matchedWs.repoRoot || matchedWs.worktreePath);
      } else {
        add(ext.cwd);
      }
    }

    return out;
  }

  async resolveSnapshotContext({ repoPath = '', sessionId = '' } = {}) {
    const requestedRepoPath = typeof repoPath === 'string' ? repoPath.trim() : '';
    const requestedSessionId = typeof sessionId === 'string' ? sessionId.trim() : '';

    let worktreeSessions = [];
    if (this.host?.workspace && typeof this.host.workspace.listWorktreeSessions === 'function') {
      try {
        const wsRes = await this.host.workspace.listWorktreeSessions({});
        worktreeSessions = extractWorktreeSessionItems(wsRes);
      } catch {}
    }

    const externalSessions = await this._listExternalAgentSessions();
    const discovered = await this._discoverWorkspaceRepos(
      requestedRepoPath ? [requestedRepoPath] : [],
      { worktreeSessions, externalSessions }
    );

    const resolveKnownPath = (candidate) => {
      const clean = typeof candidate === 'string' ? candidate.trim() : '';
      if (!clean) return '';
      const key = normalizePathKey(clean);
      const existing = discovered.find((p) => normalizePathKey(p) === key);
      return existing || clean;
    };

    let activeRepoPath = '';
    if (requestedRepoPath) {
      activeRepoPath = resolveKnownPath(requestedRepoPath);
      this.setPreferredRepoPath(activeRepoPath);
    }

    if (!activeRepoPath && requestedSessionId) {
      const matchedWs = worktreeSessions.find((item) =>
        String(item?.sessionId || '').trim() === requestedSessionId ||
        String(item?.cascadeId || '').trim() === requestedSessionId ||
        (Array.isArray(item?.sessionIds) && item.sessionIds.some((sid) => String(sid || '').trim() === requestedSessionId))
      );
      if (matchedWs) {
        activeRepoPath = resolveKnownPath(matchedWs.repoRoot || matchedWs.worktreePath);
      } else {
        const matchedExt = externalSessions.find((s) => String(s?.sessionId || '').trim() === requestedSessionId);
        if (matchedExt?.cwd) {
          const extWs = worktreeSessions.find((item) =>
            (item?.worktreePath && isPathWithin(matchedExt.cwd, item.worktreePath)) ||
            (item?.repoRoot && isPathWithin(matchedExt.cwd, item.repoRoot))
          );
          activeRepoPath = resolveKnownPath(extWs ? (extWs.repoRoot || extWs.worktreePath) : matchedExt.cwd);
        }
      }
    }

    if (!activeRepoPath && this._preferredRepoPath) {
      const prefKey = normalizePathKey(this._preferredRepoPath);
      const matchedPref = discovered.find((p) => normalizePathKey(p) === prefKey);
      if (matchedPref) activeRepoPath = matchedPref;
    }

    if (!activeRepoPath) {
      const runningExt = externalSessions.find((s) => s.status === 'running' || s.status === 'needs_approval');
      if (runningExt?.cwd) {
        const matchedWs = worktreeSessions.find((item) =>
          (item?.worktreePath && isPathWithin(runningExt.cwd, item.worktreePath)) ||
          (item?.repoRoot && isPathWithin(runningExt.cwd, item.repoRoot))
        );
        activeRepoPath = resolveKnownPath(matchedWs ? (matchedWs.repoRoot || matchedWs.worktreePath) : runningExt.cwd);
      }
    }

    if (!activeRepoPath) {
      const activeWs = worktreeSessions.find((item) => item?.status === 'needs_approval' || item?.status === 'running');
      if (activeWs) {
        activeRepoPath = resolveKnownPath(activeWs.repoRoot || activeWs.worktreePath);
      }
    }

    if (!activeRepoPath) {
      activeRepoPath = discovered[0] || '';
    }

    return {
      activeRepoPath,
      repoPaths: discovered,
      worktreeSessions,
      externalSessions
    };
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

    const allExternalSessions = await this._listExternalAgentSessions();
    const repoExternalSessions = allExternalSessions.filter((s) => {
      if (!s?.cwd || !isVisibleExternalSession(s)) return false;
      if (repoPath && isPathWithin(s.cwd, repoPath)) return true;
      return worktrees.some((w) => w?.path && isPathWithin(s.cwd, w.path));
    });

    const externalSessionsByWtKey = new Map();
    const orphanExternalSessions = [];
    for (const ext of repoExternalSessions) {
      const matchedWt = findLongestPrefixWorktree(ext.cwd, worktrees);
      if (matchedWt?.path) {
        const key = normalizePathKey(matchedWt.path);
        if (!externalSessionsByWtKey.has(key)) externalSessionsByWtKey.set(key, []);
        externalSessionsByWtKey.get(key).push(ext);
      } else {
        orphanExternalSessions.push(ext);
      }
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

    const dirtyCache = new Map();
    const getWorktreeDirty = async (wtPath) => {
      const key = normalizePathKey(wtPath);
      if (!key) return false;
      if (dirtyCache.has(key)) return dirtyCache.get(key);
      let dirty = false;
      if (this.host?.git && typeof this.host.git.getStatus === 'function') {
        try {
          const st = await this.host.git.getStatus({ repoPath: wtPath });
          dirty = Boolean(st?.dirty || (Array.isArray(st?.files) && st.files.length > 0));
        } catch {}
      }
      dirtyCache.set(key, dirty);
      return dirty;
    };

    const matchPullForTask = (task, expectedBranch) => {
      if (task.pr) {
        const byPr = pulls.find((p) => Number(p.number) === Number(task.pr));
        if (byPr) return byPr;
      }
      const byExactBranch = pulls.find((p) => stripRefsHeads(p.headRefName) === expectedBranch);
      if (byExactBranch) return byExactBranch;
      if (task.number && Number.isInteger(Number(task.number))) {
        const issueNum = Number(task.number);
        const byRef = pulls.find((p) => extractLinkedIssueNumbers(p).includes(issueNum));
        if (byRef) return byRef;
        const byBranchPattern = pulls.find((p) => branchMatchesIssue(p.headRefName, issueNum));
        if (byBranchPattern) return byBranchPattern;
      }
      return null;
    };

    const matchWorktreeForTask = (task, expectedBranch, pull) => {
      const prBranch = pull?.headRefName ? stripRefsHeads(pull.headRefName) : '';
      const issueNum = task.number && Number.isInteger(Number(task.number)) ? Number(task.number) : 0;

      const nonMain = worktrees.find((w) => {
        if (w.isMain || w.exists === false || w.prunable) return false;
        const wb = stripRefsHeads(w.branch);
        if (wb && wb === expectedBranch) return true;
        if (wb && prBranch && wb === prBranch) return true;
        if (task.worktreePath && w.path && normalizePathKey(w.path) === normalizePathKey(task.worktreePath)) return true;
        if (issueNum && wb && branchMatchesIssue(wb, issueNum)) return true;
        return false;
      });
      if (nonMain) return nonMain;

      const mainWt = worktrees.find((w) => w.isMain && w.exists !== false && !w.prunable);
      if (mainWt) {
        const wb = stripRefsHeads(mainWt.branch);
        if (!isDefaultBranchName(wb)) {
          if (wb === expectedBranch) return mainWt;
          if (prBranch && wb === prBranch) return mainWt;
          if (issueNum && branchMatchesIssue(wb, issueNum)) return mainWt;
        }
      }
      return null;
    };

    const matchedPullNumbers = new Set();
    const matchedWorktreeKeys = new Set();
    const matchedExternalSessionIds = new Set();

    const enriched = await Promise.all(tasks.map(async (task) => {
      const expectedBranch = buildBranchName(task);
      const pull = matchPullForTask(task, expectedBranch);
      const wt = matchWorktreeForTask(task, expectedBranch, pull);

      if (pull?.number) matchedPullNumbers.add(Number(pull.number));
      if (wt?.path) matchedWorktreeKeys.add(normalizePathKey(wt.path));

      const worktreeDirty = wt?.path ? await getWorktreeDirty(wt.path) : false;

      const hostSession = wt?.path
        ? hostSessions.find((s) => s.worktreePath && normalizePathKey(s.worktreePath) === normalizePathKey(wt.path)) || null
        : null;
      const headlessSession = this.scheduler.getSession(task.id);
      const wtExternalSessions = wt?.path ? (externalSessionsByWtKey.get(normalizePathKey(wt.path)) || []) : [];
      for (const s of wtExternalSessions) matchedExternalSessionIds.add(s.sessionId);
      const externalSession = pickBestExternalSession(wtExternalSessions);

      const taskApprovals = pendingApprovals.filter((a) =>
        (wt?.path && a.worktreePath && normalizePathKey(a.worktreePath) === normalizePathKey(wt.path)) ||
        a.payload?.taskId === task.id
      );

      const derivedStage = deriveTaskStage(task, {
        worktree: wt,
        worktreeDirty,
        hostSession,
        headlessSession,
        externalSession,
        pull
      });

      const resolvedBranch = wt
        ? (stripRefsHeads(wt.branch) || expectedBranch)
        : (pull?.headRefName ? stripRefsHeads(pull.headRefName) : expectedBranch);

      return {
        ...task,
        kind: task.kind || (task.source === 'github' ? 'issue' : 'local'),
        branch: resolvedBranch,
        worktreePath: wt?.path || task.worktreePath || null,
        ...(wt?.isMain ? { isMainWorktree: true } : {}),
        worktreeDirty,
        hostSession,
        headlessSession,
        ...(externalSession ? { externalSession } : {}),
        ...(wtExternalSessions.length > 0 ? { externalSessions: wtExternalSessions } : {}),
        pull,
        pendingApprovals: taskApprovals,
        stage: derivedStage
      };
    }));

    // Synthesize visible active work items that have no linked Open Issue
    // (open standalone PRs, active worktrees, and active external agent sessions)
    const includeStandaloneActive = String(state || 'open').toLowerCase() !== 'closed';
    if (includeStandaloneActive) {
      // 1. Standalone open PRs
      for (const p of pulls) {
        if (String(p?.state || '').toLowerCase() !== 'open') continue;
        const prNum = Number(p.number);
        if (!Number.isInteger(prNum) || prNum <= 0 || matchedPullNumbers.has(prNum)) continue;
        matchedPullNumbers.add(prNum);

        const prBranch = stripRefsHeads(p.headRefName);
        const wt = worktrees.find((w) => {
          if (w.exists === false || w.prunable) return false;
          const wb = stripRefsHeads(w.branch);
          return Boolean(wb && prBranch && wb === prBranch);
        }) || null;
        if (wt?.path) matchedWorktreeKeys.add(normalizePathKey(wt.path));

        const worktreeDirty = wt?.path ? await getWorktreeDirty(wt.path) : false;
        const hostSession = wt?.path
          ? hostSessions.find((s) => s.worktreePath && normalizePathKey(s.worktreePath) === normalizePathKey(wt.path)) || null
          : null;
        const wtExternalSessions = wt?.path ? (externalSessionsByWtKey.get(normalizePathKey(wt.path)) || []) : [];
        for (const s of wtExternalSessions) matchedExternalSessionIds.add(s.sessionId);
        const externalSession = pickBestExternalSession(wtExternalSessions);
        const taskApprovals = pendingApprovals.filter((a) =>
          (wt?.path && a.worktreePath && normalizePathKey(a.worktreePath) === normalizePathKey(wt.path)) ||
          a.payload?.taskId === `pr-${prNum}`
        );

        enriched.push({
          id: `pr-${prNum}`,
          kind: 'pull',
          source: 'github-pr',
          title: p.title || `PR #${prNum}`,
          body: p.body || '',
          state: 'open',
          done: false,
          url: p.url || '',
          createdAt: p.createdAt || '',
          updatedAt: p.updatedAt || '',
          branch: prBranch,
          worktreePath: wt?.path || null,
          ...(wt?.isMain ? { isMainWorktree: true } : {}),
          worktreeDirty,
          hostSession,
          headlessSession: this.scheduler.getSession(`pr-${prNum}`),
          ...(externalSession ? { externalSession } : {}),
          ...(wtExternalSessions.length > 0 ? { externalSessions: wtExternalSessions } : {}),
          pull: p,
          pendingApprovals: taskApprovals,
          stage: 'Ship'
        });
      }

      // 2. Active unmatched worktrees (non-main worktrees, or main worktree with running agent/session)
      for (const w of worktrees) {
        if (!w?.path || w.exists === false || w.prunable) continue;
        const wtKey = normalizePathKey(w.path);
        if (!wtKey || matchedWorktreeKeys.has(wtKey)) continue;

        const wb = stripRefsHeads(w.branch);
        const hostSession = hostSessions.find((s) => s.worktreePath && normalizePathKey(s.worktreePath) === wtKey) || null;
        const wtExternalSessions = externalSessionsByWtKey.get(wtKey) || [];
        const externalSession = pickBestExternalSession(wtExternalSessions);
        const hasActiveSession =
          hostSession?.status === 'running' ||
          hostSession?.status === 'needs_approval' ||
          externalSession?.status === 'running' ||
          externalSession?.status === 'needs_approval';
        const hasVisibleExternal = wtExternalSessions.some((s) =>
          s.status === 'running' || s.status === 'needs_approval' || s.status === 'error' || s.status === 'timed_out'
        );

        if (w.isMain && !hasActiveSession && !hasVisibleExternal) {
          continue;
        }
        if (!w.isMain && !wb && !hasActiveSession && !hasVisibleExternal) {
          continue;
        }

        matchedWorktreeKeys.add(wtKey);
        for (const s of wtExternalSessions) matchedExternalSessionIds.add(s.sessionId);

        const worktreeDirty = await getWorktreeDirty(w.path);
        const taskId = `wt-${sanitizeBranchSlug(wb || path.basename(w.path))}`;
        const headlessSession = this.scheduler.getSession(taskId);
        const taskApprovals = pendingApprovals.filter((a) =>
          (a.worktreePath && normalizePathKey(a.worktreePath) === wtKey) ||
          a.payload?.taskId === taskId
        );

        const syntheticTask = {
          id: taskId,
          kind: 'worktree',
          source: 'worktree',
          title: externalSession?.title || wb || path.basename(w.path),
          state: 'open',
          done: false,
          createdAt: externalSession?.createdAt || hostSession?.updatedAt || '',
          startedAt: externalSession?.startedAt || null
        };
        const derivedStage = deriveTaskStage(syntheticTask, {
          worktree: w,
          worktreeDirty,
          hostSession,
          headlessSession,
          externalSession,
          pull: null
        });

        enriched.push({
          ...syntheticTask,
          branch: wb || '',
          worktreePath: w.path,
          ...(w.isMain ? { isMainWorktree: true } : {}),
          worktreeDirty,
          hostSession,
          headlessSession,
          ...(externalSession ? { externalSession } : {}),
          ...(wtExternalSessions.length > 0 ? { externalSessions: wtExternalSessions } : {}),
          pull: null,
          pendingApprovals: taskApprovals,
          stage: derivedStage
        });
      }

      // 3. Orphan visible external agent sessions in this repo (not attached to any worktree entry)
      for (const ext of orphanExternalSessions) {
        if (!ext || matchedExternalSessionIds.has(ext.sessionId)) continue;
        matchedExternalSessionIds.add(ext.sessionId);
        const taskId = `agent-${ext.sessionId}`;
        const stageForAgent = deriveTaskStage({ id: taskId, state: 'open', done: false }, {
          worktree: null,
          worktreeDirty: false,
          hostSession: null,
          headlessSession: null,
          externalSession: ext,
          pull: null
        });
        enriched.push({
          id: taskId,
          kind: 'agent',
          source: 'external-agent',
          title: ext.title || ext.summary || `${ext.adapterName || ext.adapterId || 'Agent'} (${path.basename(ext.cwd || repoPath || '')})`,
          state: 'open',
          done: false,
          createdAt: ext.createdAt || '',
          startedAt: ext.startedAt || null,
          branch: '',
          worktreePath: ext.cwd || repoPath || null,
          worktreeDirty: false,
          hostSession: null,
          headlessSession: null,
          externalSession: ext,
          externalSessions: [ext],
          pull: null,
          pendingApprovals: pendingApprovals.filter((a) => a.sessionId === ext.sessionId),
          stage: stageForAgent === 'Plan' ? 'Work' : stageForAgent
        });
      }
    }

    const filtered = stage ? enriched.filter((t) => t.stage === stage) : enriched;
    return {
      ok: true,
      dataSource: listRes.dataSource,
      ...(listRes.repo ? { repo: listRes.repo } : {}),
      ...(listRes.filePath ? { filePath: listRes.filePath } : {}),
      externalSessions: repoExternalSessions,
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
    let taskRes = null;
    try {
      taskRes = await this.dataSource.getTask({ repoPath, taskId });
    } catch (err) {
      if ((err?.code === 'INVALID_TASK_ID' || err?.code === 'TASK_NOT_FOUND') && worktreePath) {
        taskRes = { dataSource: 'worktree', task: { id: taskId, title: taskId, worktreePath } };
      } else {
        throw err;
      }
    }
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
    let taskRes = null;
    try {
      taskRes = await this.dataSource.getTask({ repoPath, taskId });
    } catch (err) {
      if ((err?.code === 'INVALID_TASK_ID' || err?.code === 'TASK_NOT_FOUND') && (branch || worktreePath)) {
        const modeInfo = await this.dataSource.resolveMode(repoPath);
        taskRes = {
          dataSource: modeInfo.mode,
          task: { id: taskId, title: title || branch || taskId, branch, worktreePath }
        };
      } else {
        throw err;
      }
    }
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
  branchMatchesIssue,
  extractLinkedIssueNumbers,
  deriveTaskStage,
  LifecycleEngine
};
