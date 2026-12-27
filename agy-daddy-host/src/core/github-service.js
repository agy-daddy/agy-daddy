// @ts-check
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { createRedactor } = require('./redactor');
const { parseUnifiedDiffText } = require('./git-service');

const GH_TIMEOUT_MS = 20_000;
const GH_MAX_BUFFER_BYTES = 8 * 1024 * 1024;
const REPO_SLUG_RE = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/;
const MERGE_METHODS = Object.freeze(['merge', 'squash', 'rebase']);
const WORKFLOW_RUN_STATUSES = Object.freeze([
  'queued',
  'completed',
  'in_progress',
  'requested',
  'waiting',
  'action_required',
  'cancelled',
  'failure',
  'neutral',
  'skipped',
  'stale',
  'startup_failure',
  'success',
  'timed_out'
]);

function makeError(code, message, extra = {}) {
  const err = /** @type {Error & Record<string, any>} */ (new Error(message));
  err.code = code;
  Object.assign(err, extra);
  return err;
}

function isGhAuthError(stderrText = '') {
  return /not logged in|authentication|auth login|GH_TOKEN|Bad credentials|401 Unauthorized/i.test(String(stderrText || ''));
}

function execGh(args = [], options = {}) {
  const cwd = options.cwd && fs.existsSync(options.cwd) ? options.cwd : undefined;
  return new Promise((resolve) => {
    execFile('gh', args, {
      cwd,
      shell: false,
      windowsHide: true,
      timeout: Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : GH_TIMEOUT_MS,
      maxBuffer: Number(options.maxBuffer) > 0 ? Number(options.maxBuffer) : GH_MAX_BUFFER_BYTES,
      encoding: 'utf8',
      env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' }
    }, (err, stdout, stderr) => {
      if (err) {
        resolve({
          ok: false,
          code: err.code || 1,
          stdout: String(stdout || ''),
          stderr: String(stderr || err.message || '')
        });
        return;
      }
      resolve({ ok: true, code: 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

function execGhWithStdin(args = [], stdinText = '', options = {}) {
  const cwd = options.cwd && fs.existsSync(options.cwd) ? options.cwd : undefined;
  return new Promise((resolve) => {
    const child = spawn('gh', args, {
      cwd,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' }
    });
    const out = [];
    const err = [];
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill('SIGKILL'); } catch {}
      resolve({ ok: false, code: 1, stdout: out.join(''), stderr: 'GH_TIMEOUT' });
    }, Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : GH_TIMEOUT_MS);

    child.stdout.on('data', (c) => out.push(c.toString('utf8')));
    child.stderr.on('data', (c) => err.push(c.toString('utf8')));
    child.on('error', (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, code: 1, stdout: out.join(''), stderr: e.message });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: code === 0,
        code: typeof code === 'number' ? code : 1,
        stdout: out.join(''),
        stderr: err.join('')
      });
    });
    child.stdin.end(String(stdinText || ''), 'utf8');
  });
}

class HostGitHubService {
  constructor(options = {}) {
    this.options = options;
    this.execGhFn = typeof options.execGhFn === 'function' ? options.execGhFn : execGh;
    this.execGhStdinFn = typeof options.execGhStdinFn === 'function' ? options.execGhStdinFn : execGhWithStdin;
    this.redactor = options.redactor || createRedactor();
    this.approvalQueue = options.approvalQueue || null;
    this.getExtraSecrets = typeof options.getExtraSecrets === 'function' ? options.getExtraSecrets : (() => []);
  }

  _collectSecrets() {
    const extra = [];
    try {
      const vals = this.getExtraSecrets();
      if (Array.isArray(vals)) extra.push(...vals);
    } catch {}
    if (process.env.GH_TOKEN) extra.push(process.env.GH_TOKEN);
    if (process.env.GITHUB_TOKEN) extra.push(process.env.GITHUB_TOKEN);
    return extra.filter(Boolean);
  }

  _redactText(text) {
    return this.redactor.redact(String(text || ''), { extraSecrets: this._collectSecrets() });
  }

  _assertSafeRef(raw, fieldName) {
    const value = String(raw || '').trim();
    if (!value) return '';
    if (value.startsWith('-') || /[\s\0]/.test(value)) {
      throw makeError('GITHUB_INVALID_INPUT', `Invalid ${fieldName}: ${value}`);
    }
    return value;
  }

  _normalizeStringArray(raw, fieldName) {
    if (raw === undefined || raw === null) return [];
    if (!Array.isArray(raw)) {
      throw makeError('GITHUB_INVALID_INPUT', `${fieldName} must be an array of strings`);
    }
    return raw
      .map((item) => String(item || '').trim())
      .filter(Boolean);
  }

  async _requireApproval({
    actionType,
    riskLevel = 'high',
    title,
    summary,
    payload = {},
    worktreePath = null,
    sessionId = null,
    requesterPluginId = 'host',
    approvalTimeoutMs = null
  }) {
    if (!this.approvalQueue || typeof this.approvalQueue.requestAndWait !== 'function') {
      throw makeError(
        'APPROVAL_QUEUE_UNAVAILABLE',
        'ApprovalQueue is required for high-risk GitHub operations'
      );
    }
    const input = {
      actionType,
      riskLevel,
      title,
      summary,
      payload,
      ...(worktreePath ? { worktreePath } : {}),
      ...(sessionId ? { sessionId } : {}),
      ...(Number.isFinite(Number(approvalTimeoutMs)) && Number(approvalTimeoutMs) > 0
        ? { ttlMs: Math.floor(Number(approvalTimeoutMs)) }
        : {})
    };
    const record = await this.approvalQueue.requestAndWait(input, {
      requesterPluginId: requesterPluginId || 'host'
    });
    if (record?.status === 'approved') {
      return record;
    }
    if (record?.status === 'expired') {
      throw makeError('APPROVAL_EXPIRED', record.resolution?.reason || 'Approval expired (fail-closed)', {
        approvalId: record.approvalId,
        approvalStatus: record.status
      });
    }
    if (record?.status === 'cancelled') {
      throw makeError('APPROVAL_CANCELLED', record.resolution?.reason || 'Approval cancelled', {
        approvalId: record.approvalId,
        approvalStatus: record.status
      });
    }
    throw makeError(
      'APPROVAL_REJECTED',
      record?.resolution?.reason || `Approval ${record?.status || 'rejected'} for ${actionType}`,
      {
        approvalId: record?.approvalId || null,
        approvalStatus: record?.status || 'rejected'
      }
    );
  }

  _resolveCwd(params = {}) {
    const raw = String(params.repoPath || '').trim();
    if (!raw) return undefined;
    const resolved = path.resolve(raw);
    if (!fs.existsSync(resolved)) {
      throw makeError('GITHUB_INVALID_REPO_PATH', `repoPath does not exist: ${raw}`);
    }
    return resolved;
  }

  _appendRepoArg(args, params = {}) {
    const repo = String(params.repo || '').trim();
    if (!repo) return args;
    if (!REPO_SLUG_RE.test(repo)) {
      throw makeError('GITHUB_INVALID_REPO', `Invalid GitHub repo slug: ${repo}`);
    }
    return [...args, '-R', repo];
  }

  _assertIssueNumber(raw) {
    const n = Number(raw);
    if (!Number.isInteger(n) || n <= 0) {
      throw makeError('GITHUB_INVALID_NUMBER', `Invalid issue/PR number: ${raw}`);
    }
    return String(n);
  }

  _handleGhFailure(res, fallbackCode = 'GH_COMMAND_FAILED') {
    const cleanErr = this._redactText(res.stderr || res.stdout || 'gh command failed');
    if (res.code === 'ENOENT' || /ENOENT|spawn gh/i.test(cleanErr)) {
      throw makeError('GH_NOT_INSTALLED', 'gh CLI is not installed or not in PATH');
    }
    if (isGhAuthError(cleanErr)) {
      throw makeError('GH_AUTH_REQUIRED', 'gh CLI is not authenticated. Run "gh auth login" first.');
    }
    throw makeError(fallbackCode, cleanErr);
  }

  async _runJson(args, params = {}) {
    const cwd = this._resolveCwd(params);
    const fullArgs = this._appendRepoArg(args, params);
    const res = await this.execGhFn(fullArgs, { cwd });
    if (!res.ok) {
      this._handleGhFailure(res);
    }
    try {
      return JSON.parse(res.stdout || 'null');
    } catch (err) {
      throw makeError('GH_INVALID_JSON', `Failed to parse gh JSON output: ${err.message}`);
    }
  }

  async getRepoInfo(params = {}) {
    const repo = String(params.repo || '').trim();
    if (repo && !REPO_SLUG_RE.test(repo)) {
      throw makeError('GITHUB_INVALID_REPO', `Invalid GitHub repo slug: ${repo}`);
    }
    const args = repo
      ? ['repo', 'view', repo, '--json', 'nameWithOwner,url,description,defaultBranchRef,isPrivate']
      : ['repo', 'view', '--json', 'nameWithOwner,url,description,defaultBranchRef,isPrivate'];
    const data = await this._runJson(args, { ...params, repo: '' });
    return { ok: true, repo: data };
  }

  async listIssues(params = {}) {
    const state = ['open', 'closed', 'all'].includes(params.state) ? params.state : 'open';
    const limit = Number.isInteger(params.limit) && params.limit > 0 ? Math.min(params.limit, 100) : 20;
    const issues = await this._runJson([
      'issue', 'list',
      '--state', state,
      '--limit', String(limit),
      '--json', 'number,title,body,state,author,labels,milestone,createdAt,updatedAt,closedAt,url'
    ], params);
    return { ok: true, state, issues: Array.isArray(issues) ? issues : [] };
  }

  async getIssue(params = {}) {
    const num = this._assertIssueNumber(params.number);
    const issue = await this._runJson([
      'issue', 'view', num,
      '--json', 'number,title,body,state,author,labels,comments,createdAt,updatedAt,url'
    ], params);
    return { ok: true, issue };
  }

  async listPulls(params = {}) {
    const state = ['open', 'closed', 'merged', 'all'].includes(params.state) ? params.state : 'open';
    const limit = Number.isInteger(params.limit) && params.limit > 0 ? Math.min(params.limit, 100) : 20;
    const pulls = await this._runJson([
      'pr', 'list',
      '--state', state,
      '--limit', String(limit),
      '--json', 'number,title,body,state,author,headRefName,headRefOid,baseRefName,isDraft,reviewDecision,closingIssuesReferences,createdAt,updatedAt,mergedAt,closedAt,url'
    ], params);
    return { ok: true, state, pulls: Array.isArray(pulls) ? pulls : [] };
  }

  async getPull(params = {}) {
    const num = this._assertIssueNumber(params.number);
    const pull = await this._runJson([
      'pr', 'view', num,
      '--json', 'number,title,body,state,author,headRefName,headRefOid,baseRefName,isDraft,reviewDecision,additions,deletions,changedFiles,files,comments,reviews,createdAt,updatedAt,url'
    ], params);
    return { ok: true, pull };
  }

  async getPullDiff(params = {}) {
    const num = this._assertIssueNumber(params.number);
    const cwd = this._resolveCwd(params);
    const args = this._appendRepoArg(['pr', 'diff', num], params);
    const res = await this.execGhFn(args, { cwd });
    if (!res.ok) {
      this._handleGhFailure(res);
    }
    const rawDiff = res.stdout || '';
    const files = parseUnifiedDiffText(rawDiff);
    return { ok: true, number: Number(num), rawDiff, files };
  }

  async commentIssue(params = {}) {
    const num = this._assertIssueNumber(params.number);
    const body = String(params.body || '').trim();
    if (!body) {
      throw makeError('GITHUB_EMPTY_BODY', 'Comment body cannot be empty');
    }
    const cwd = this._resolveCwd(params);
    const args = this._appendRepoArg(['issue', 'comment', num, '--body-file', '-'], params);
    const res = await this.execGhStdinFn(args, body, { cwd });
    if (!res.ok) {
      this._handleGhFailure(res);
    }
    return { ok: true, number: Number(num), url: this._redactText(res.stdout.trim()) };
  }

  async commentPull(params = {}) {
    const num = this._assertIssueNumber(params.number);
    const body = String(params.body || '').trim();
    if (!body) {
      throw makeError('GITHUB_EMPTY_BODY', 'Comment body cannot be empty');
    }
    const cwd = this._resolveCwd(params);
    const args = this._appendRepoArg(['pr', 'comment', num, '--body-file', '-'], params);
    const res = await this.execGhStdinFn(args, body, { cwd });
    if (!res.ok) {
      this._handleGhFailure(res);
    }
    return { ok: true, number: Number(num), url: this._redactText(res.stdout.trim()) };
  }

  async reviewPull(params = {}) {
    const num = this._assertIssueNumber(params.number);
    const event = String(params.event || '').trim();
    const flagMap = {
      approve: '--approve',
      comment: '--comment',
      request_changes: '--request-changes'
    };
    const eventFlag = flagMap[event];
    if (!eventFlag) {
      throw makeError('GITHUB_INVALID_REVIEW_EVENT', `Invalid review event: ${event}`);
    }
    const body = String(params.body || '').trim();
    if ((event === 'comment' || event === 'request_changes') && !body) {
      throw makeError('GITHUB_EMPTY_BODY', `Review body is required for ${event}`);
    }
    const cwd = this._resolveCwd(params);
    const baseArgs = ['pr', 'review', num, eventFlag];
    let res;
    if (body) {
      const args = this._appendRepoArg([...baseArgs, '--body-file', '-'], params);
      res = await this.execGhStdinFn(args, body, { cwd });
    } else {
      const args = this._appendRepoArg(baseArgs, params);
      res = await this.execGhFn(args, { cwd });
    }
    if (!res.ok) {
      this._handleGhFailure(res);
    }
    return { ok: true, number: Number(num), event };
  }

  async getPullChecks(params = {}) {
    const num = this._assertIssueNumber(params.number);
    const cwd = this._resolveCwd(params);
    const args = this._appendRepoArg([
      'pr', 'checks', num,
      '--json', 'bucket,completedAt,description,event,link,name,startedAt,state,workflow'
    ], params);
    const res = await this.execGhFn(args, { cwd });
    let checks;
    if (res.ok) {
      try {
        checks = JSON.parse(res.stdout || '[]');
      } catch (err) {
        throw makeError('GH_INVALID_JSON', `Failed to parse gh JSON output: ${err.message}`);
      }
    } else {
      const cleanErr = this._redactText(res.stderr || res.stdout || '');
      if (res.code === 'ENOENT' || /ENOENT|spawn gh/i.test(cleanErr) || isGhAuthError(cleanErr)) {
        this._handleGhFailure(res);
      }
      let parsed = null;
      try {
        const candidate = JSON.parse(res.stdout || 'null');
        if (Array.isArray(candidate)) parsed = candidate;
      } catch {}
      if (!parsed) {
        this._handleGhFailure(res);
      }
      checks = parsed;
    }

    const list = Array.isArray(checks) ? checks : [];
    const summary = { total: list.length, passed: 0, failed: 0, pending: 0, skipped: 0 };
    for (const item of list) {
      const bucket = String(item?.bucket || '').toLowerCase();
      const state = String(item?.state || item?.conclusion || '').toUpperCase();
      if (bucket === 'pass' || state === 'SUCCESS' || state === 'PASS') {
        summary.passed += 1;
      } else if (bucket === 'fail' || ['FAILURE', 'ERROR', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE'].includes(state)) {
        summary.failed += 1;
      } else if (bucket === 'pending' || ['PENDING', 'QUEUED', 'IN_PROGRESS', 'EXPECTED', 'REQUESTED', 'WAITING'].includes(state)) {
        summary.pending += 1;
      } else if (bucket === 'skipping' || bucket === 'cancel' || ['SKIPPED', 'NEUTRAL', 'CANCELLED', 'STALE'].includes(state)) {
        summary.skipped += 1;
      } else {
        summary.pending += 1;
      }
    }
    let overallState = 'none';
    if (summary.failed > 0) overallState = 'failing';
    else if (summary.pending > 0) overallState = 'pending';
    else if (summary.total > 0) overallState = 'passing';

    return { ok: true, number: Number(num), overallState, summary, checks: list };
  }

  async listWorkflowRuns(params = {}) {
    const limit = Number.isInteger(params.limit) && params.limit > 0 ? Math.min(params.limit, 100) : 20;
    const args = [
      'run', 'list',
      '--limit', String(limit),
      '--json', 'databaseId,displayTitle,name,headBranch,headSha,status,conclusion,event,workflowName,createdAt,updatedAt,url'
    ];
    const branch = this._assertSafeRef(params.branch, 'branch');
    if (branch) args.push('--branch', branch);
    const workflow = this._assertSafeRef(params.workflow, 'workflow');
    if (workflow) args.push('--workflow', workflow);
    if (params.status !== undefined && params.status !== null && String(params.status).trim() !== '') {
      const status = String(params.status).trim();
      if (!WORKFLOW_RUN_STATUSES.includes(status)) {
        throw makeError('GITHUB_INVALID_INPUT', `Invalid workflow run status: ${status}`);
      }
      args.push('--status', status);
    }
    const runs = await this._runJson(args, params);
    return { ok: true, runs: Array.isArray(runs) ? runs : [] };
  }

  async listReleases(params = {}) {
    const limit = Number.isInteger(params.limit) && params.limit > 0 ? Math.min(params.limit, 100) : 20;
    const args = [
      'release', 'list',
      '--limit', String(limit),
      '--json', 'databaseId,tagName,name,isDraft,isPrerelease,isLatest,createdAt,publishedAt'
    ];
    if (params.excludeDrafts) args.push('--exclude-drafts');
    if (params.excludePreReleases) args.push('--exclude-pre-releases');
    const releases = await this._runJson(args, params);
    return { ok: true, releases: Array.isArray(releases) ? releases : [] };
  }

  async createIssue(params = {}) {
    const title = String(params.title || '').trim();
    if (!title) {
      throw makeError('GITHUB_EMPTY_TITLE', 'Issue title cannot be empty');
    }
    const body = typeof params.body === 'string' ? params.body.trim() : '';
    const labels = this._normalizeStringArray(params.labels, 'labels');
    const assignees = this._normalizeStringArray(params.assignees, 'assignees');
    const cwd = this._resolveCwd(params);

    const baseArgs = ['issue', 'create', '--title', title];
    for (const label of labels) baseArgs.push('--label', label);
    for (const assignee of assignees) baseArgs.push('--assignee', assignee);

    let res;
    if (body) {
      const args = this._appendRepoArg([...baseArgs, '--body-file', '-'], params);
      res = await this.execGhStdinFn(args, body, { cwd });
    } else {
      const args = this._appendRepoArg([...baseArgs, '--body', ''], params);
      res = await this.execGhFn(args, { cwd });
    }
    if (!res.ok) {
      this._handleGhFailure(res);
    }
    const url = this._redactText(res.stdout.trim());
    const match = url.match(/\/issues\/(\d+)\s*$/);
    return {
      ok: true,
      url,
      ...(match ? { number: Number(match[1]) } : {})
    };
  }

  async updateIssue(params = {}) {
    const num = this._assertIssueNumber(params.number);
    const cwd = this._resolveCwd(params);
    const hasTitle = typeof params.title === 'string' && params.title.trim().length > 0;
    const hasBody = typeof params.body === 'string';
    const addLabels = this._normalizeStringArray(params.addLabels, 'addLabels');
    const removeLabels = this._normalizeStringArray(params.removeLabels, 'removeLabels');
    const addAssignees = this._normalizeStringArray(params.addAssignees, 'addAssignees');
    const removeAssignees = this._normalizeStringArray(params.removeAssignees, 'removeAssignees');

    let state = null;
    if (params.state !== undefined && params.state !== null && String(params.state).trim() !== '') {
      state = String(params.state).trim();
      if (state !== 'open' && state !== 'closed') {
        throw makeError('GITHUB_INVALID_STATE', `Invalid issue state: ${state}`);
      }
    }

    const hasEditFields = hasTitle || hasBody || addLabels.length > 0 || removeLabels.length > 0 || addAssignees.length > 0 || removeAssignees.length > 0;
    if (!hasEditFields && !state) {
      throw makeError('GITHUB_INVALID_INPUT', 'At least one update field or state must be provided');
    }

    if (hasEditFields) {
      const editArgs = ['issue', 'edit', num];
      if (hasTitle) editArgs.push('--title', params.title.trim());
      for (const l of addLabels) editArgs.push('--add-label', l);
      for (const l of removeLabels) editArgs.push('--remove-label', l);
      for (const a of addAssignees) editArgs.push('--add-assignee', a);
      for (const a of removeAssignees) editArgs.push('--remove-assignee', a);

      let res;
      if (hasBody) {
        const args = this._appendRepoArg([...editArgs, '--body-file', '-'], params);
        res = await this.execGhStdinFn(args, params.body, { cwd });
      } else {
        const args = this._appendRepoArg(editArgs, params);
        res = await this.execGhFn(args, { cwd });
      }
      if (!res.ok) {
        this._handleGhFailure(res);
      }
    }

    if (state === 'closed') {
      const closeArgs = ['issue', 'close', num];
      if (params.stateReason === 'completed' || params.stateReason === 'not_planned') {
        closeArgs.push('--reason', params.stateReason);
      }
      const res = await this.execGhFn(this._appendRepoArg(closeArgs, params), { cwd });
      if (!res.ok) {
        this._handleGhFailure(res);
      }
    } else if (state === 'open') {
      const res = await this.execGhFn(this._appendRepoArg(['issue', 'reopen', num], params), { cwd });
      if (!res.ok) {
        this._handleGhFailure(res);
      }
    }

    return {
      ok: true,
      number: Number(num),
      ...(state ? { state } : {}),
      updated: true
    };
  }

  async createPull(params = {}) {
    const title = String(params.title || '').trim();
    if (!title) {
      throw makeError('GITHUB_EMPTY_TITLE', 'Pull request title cannot be empty');
    }
    const cwd = this._resolveCwd(params);
    const base = this._assertSafeRef(params.base, 'base');
    const head = this._assertSafeRef(params.head, 'head');
    const closesIssues = params.closesIssues === undefined || params.closesIssues === null
      ? []
      : (Array.isArray(params.closesIssues) ? params.closesIssues : [params.closesIssues])
        .map((n) => this._assertIssueNumber(n));

    let body = typeof params.body === 'string' ? params.body.trim() : '';
    if (closesIssues.length > 0) {
      const closesLines = closesIssues
        .filter((n) => !new RegExp(`\\bCloses\\s+#${n}\\b`, 'i').test(body))
        .map((n) => `Closes #${n}`);
      if (closesLines.length > 0) {
        body = body ? `${body}\n\n${closesLines.join('\n')}` : closesLines.join('\n');
      }
    }

    const baseArgs = ['pr', 'create', '--title', title];
    if (base) baseArgs.push('--base', base);
    if (head) baseArgs.push('--head', head);
    if (params.draft) baseArgs.push('--draft');

    let res;
    if (body) {
      const args = this._appendRepoArg([...baseArgs, '--body-file', '-'], params);
      res = await this.execGhStdinFn(args, body, { cwd });
    } else {
      const args = this._appendRepoArg([...baseArgs, '--body', ''], params);
      res = await this.execGhFn(args, { cwd });
    }
    if (!res.ok) {
      this._handleGhFailure(res);
    }
    const url = this._redactText(res.stdout.trim());
    const match = url.match(/\/pull\/(\d+)\s*$/);
    return {
      ok: true,
      url,
      draft: Boolean(params.draft),
      ...(match ? { number: Number(match[1]) } : {})
    };
  }

  async mergePull(params = {}, context = {}) {
    const num = this._assertIssueNumber(params.number);
    const mergeMethod = params.mergeMethod !== undefined && params.mergeMethod !== null && String(params.mergeMethod).trim() !== ''
      ? String(params.mergeMethod).trim()
      : 'merge';
    if (!MERGE_METHODS.includes(mergeMethod)) {
      throw makeError('GITHUB_INVALID_MERGE_METHOD', `Invalid merge method: ${mergeMethod}`);
    }
    const cwd = this._resolveCwd(params);
    // Validate repo slug before requesting approval
    this._appendRepoArg([], params);

    const pullRes = await this.getPull({ repoPath: params.repoPath, repo: params.repo, number: Number(num) });
    const pull = pullRes?.pull || {};
    const prTitle = this._redactText(pull.title || `PR #${num}`);
    const baseBranch = pull.baseRefName || 'unknown';
    const approvedSha = typeof pull.headRefOid === 'string' && pull.headRefOid.trim() ? pull.headRefOid.trim() : null;

    let ciState = { overallState: 'unknown', summary: { total: 0, passed: 0, failed: 0, pending: 0, skipped: 0 } };
    try {
      const checksRes = await this.getPullChecks({ repoPath: params.repoPath, repo: params.repo, number: Number(num) });
      ciState = { overallState: checksRes.overallState, summary: checksRes.summary };
    } catch (err) {
      if (err?.code === 'GH_NOT_INSTALLED' || err?.code === 'GH_AUTH_REQUIRED') {
        throw err;
      }
    }

    if (params.requireChecksPassing === true && ciState.overallState !== 'passing') {
      throw makeError(
        'GITHUB_CI_NOT_PASSING',
        `Merge blocked: PR #${num} CI state is "${ciState.overallState}" (requireChecksPassing=true)`,
        { ciState }
      );
    }

    const ciText = ciState.overallState === 'unknown'
      ? 'unknown'
      : `${ciState.overallState} (${ciState.summary.passed} passed, ${ciState.summary.failed} failed, ${ciState.summary.pending} pending)`;

    const approval = await this._requireApproval({
      actionType: 'github.mergePull',
      riskLevel: 'critical',
      title: `Merge PR #${num}: ${prTitle}`,
      summary: `PR #${num} "${prTitle}" -> ${baseBranch} | method: ${mergeMethod} | CI: ${ciText}`,
      payload: {
        repo: params.repo ? String(params.repo).trim() : null,
        repoPath: cwd || null,
        number: Number(num),
        title: prTitle,
        headBranch: pull.headRefName || null,
        headSha: approvedSha,
        baseBranch,
        mergeMethod,
        deleteBranch: Boolean(params.deleteBranch),
        ciState
      },
      sessionId: params.sessionId || null,
      requesterPluginId: context.requesterPluginId || 'host',
      approvalTimeoutMs: params.approvalTimeoutMs
    });

    if (params.requireChecksPassing === true) {
      const rePullRes = await this.getPull({ repoPath: params.repoPath, repo: params.repo, number: Number(num) });
      const currentSha = typeof rePullRes?.pull?.headRefOid === 'string' && rePullRes.pull.headRefOid.trim()
        ? rePullRes.pull.headRefOid.trim()
        : null;
      if (approvedSha && currentSha && currentSha !== approvedSha) {
        throw makeError(
          'GITHUB_PR_HEAD_CHANGED',
          `Merge blocked: PR #${num} head changed during approval (${approvedSha} -> ${currentSha})`,
          { approvedSha, currentSha }
        );
      }
      let reCiState = { overallState: 'unknown', summary: { total: 0, passed: 0, failed: 0, pending: 0, skipped: 0 } };
      try {
        const reChecks = await this.getPullChecks({ repoPath: params.repoPath, repo: params.repo, number: Number(num) });
        reCiState = { overallState: reChecks.overallState, summary: reChecks.summary };
      } catch (err) {
        if (err?.code === 'GH_NOT_INSTALLED' || err?.code === 'GH_AUTH_REQUIRED') throw err;
      }
      if (reCiState.overallState !== 'passing') {
        throw makeError(
          'GITHUB_CI_NOT_PASSING',
          `Merge blocked after approval: PR #${num} CI state is "${reCiState.overallState}"`,
          { ciState: reCiState }
        );
      }
    }

    const mergeArgs = ['pr', 'merge', num, `--${mergeMethod}`];
    if (approvedSha) mergeArgs.push('--match-head-commit', approvedSha);
    if (params.deleteBranch) mergeArgs.push('--delete-branch');
    if (typeof params.commitTitle === 'string' && params.commitTitle.trim()) {
      mergeArgs.push('--subject', params.commitTitle.trim());
    }
    if (typeof params.commitBody === 'string' && params.commitBody.trim()) {
      mergeArgs.push('--body', params.commitBody.trim());
    }

    const args = this._appendRepoArg(mergeArgs, params);
    const res = await this.execGhFn(args, { cwd });
    if (!res.ok) {
      this._handleGhFailure(res);
    }
    return {
      ok: true,
      merged: true,
      number: Number(num),
      mergeMethod,
      approvalId: approval.approvalId,
      baseBranch,
      ciState,
      output: this._redactText(res.stdout.trim())
    };
  }

  createScopedApi(pluginId, { permissions = [], auditFn = /** @type {(entry: Record<string, any>) => void} */ (() => {}) } = {}) {
    const perms = Array.isArray(permissions) ? permissions : [];
    const check = async (capability, action, target, fn) => {
      if (!perms.includes(capability)) {
        auditFn({
          capability,
          action,
          target: String(target || ''),
          outcome: 'denied',
          errorCode: 'PERMISSION_DENIED'
        });
        throw makeError('PERMISSION_DENIED', `PERMISSION_DENIED: ${pluginId} lacks ${capability} for github.${action}`);
      }
      try {
        const res = await fn();
        auditFn({
          capability,
          action,
          target: String(target || ''),
          outcome: 'allowed'
        });
        return res;
      } catch (err) {
        auditFn({
          capability,
          action,
          target: String(target || ''),
          outcome: 'failed',
          errorCode: err?.code || 'GITHUB_ERROR',
          errorMessage: this._redactText(err?.message || String(err))
        });
        throw err;
      }
    };

    return {
      getRepoInfo: (params) => check('github:read', 'repoInfo', params?.repo || params?.repoPath, () => this.getRepoInfo(params)),
      listIssues: (params) => check('github:read', 'listIssues', params?.repo || params?.repoPath, () => this.listIssues(params)),
      getIssue: (params) => check('github:read', 'getIssue', `${params?.repo || ''}#${params?.number || ''}`, () => this.getIssue(params)),
      listPulls: (params) => check('github:read', 'listPulls', params?.repo || params?.repoPath, () => this.listPulls(params)),
      getPull: (params) => check('github:read', 'getPull', `${params?.repo || ''}#${params?.number || ''}`, () => this.getPull(params)),
      getPullDiff: (params) => check('github:read', 'getPullDiff', `${params?.repo || ''}#${params?.number || ''}`, () => this.getPullDiff(params)),
      getPullChecks: (params) => check('github:read', 'getPullChecks', `${params?.repo || ''}#${params?.number || ''}`, () => this.getPullChecks(params)),
      listWorkflowRuns: (params) => check('github:read', 'listWorkflowRuns', params?.repo || params?.repoPath, () => this.listWorkflowRuns(params)),
      listReleases: (params) => check('github:read', 'listReleases', params?.repo || params?.repoPath, () => this.listReleases(params)),
      commentIssue: (params) => check('github:write', 'commentIssue', `${params?.repo || ''}#${params?.number || ''}`, () => this.commentIssue(params)),
      commentPull: (params) => check('github:write', 'commentPull', `${params?.repo || ''}#${params?.number || ''}`, () => this.commentPull(params)),
      reviewPull: (params) => check('github:write', 'reviewPull', `${params?.repo || ''}#${params?.number || ''} (${params?.event || ''})`, () => this.reviewPull(params)),
      createIssue: (params) => check('github:write', 'createIssue', params?.repo || params?.repoPath || params?.title, () => this.createIssue(params)),
      updateIssue: (params) => check('github:write', 'updateIssue', `${params?.repo || ''}#${params?.number || ''}`, () => this.updateIssue(params)),
      createPull: (params) => check('github:write', 'createPull', params?.repo || params?.repoPath || params?.title, () => this.createPull(params)),
      mergePull: (params) => check('github:write', 'mergePull', `${params?.repo || ''}#${params?.number || ''} (${params?.mergeMethod || 'merge'})`, () => this.mergePull(params, { requesterPluginId: pluginId }))
    };
  }
}

module.exports = {
  HostGitHubService
};
