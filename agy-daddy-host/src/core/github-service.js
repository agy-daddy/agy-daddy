'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { createRedactor } = require('./redactor');
const { parseUnifiedDiffText } = require('./git-service');

const GH_TIMEOUT_MS = 20_000;
const GH_MAX_BUFFER_BYTES = 8 * 1024 * 1024;
const REPO_SLUG_RE = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/;

function makeError(code, message) {
  const err = new Error(message);
  err.code = code;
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
  }

  _redactText(text) {
    const envSecrets = [process.env.GH_TOKEN, process.env.GITHUB_TOKEN].filter(Boolean);
    return this.redactor.redact(String(text || ''), { extraSecrets: envSecrets });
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
      '--json', 'number,title,state,author,labels,createdAt,updatedAt,url'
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
      '--json', 'number,title,state,author,headRefName,baseRefName,isDraft,reviewDecision,createdAt,updatedAt,url'
    ], params);
    return { ok: true, state, pulls: Array.isArray(pulls) ? pulls : [] };
  }

  async getPull(params = {}) {
    const num = this._assertIssueNumber(params.number);
    const pull = await this._runJson([
      'pr', 'view', num,
      '--json', 'number,title,body,state,author,headRefName,baseRefName,isDraft,reviewDecision,additions,deletions,changedFiles,files,comments,reviews,createdAt,updatedAt,url'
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

  createScopedApi(pluginId, { permissions = [], auditFn = () => {} } = {}) {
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
      commentIssue: (params) => check('github:write', 'commentIssue', `${params?.repo || ''}#${params?.number || ''}`, () => this.commentIssue(params)),
      commentPull: (params) => check('github:write', 'commentPull', `${params?.repo || ''}#${params?.number || ''}`, () => this.commentPull(params)),
      reviewPull: (params) => check('github:write', 'reviewPull', `${params?.repo || ''}#${params?.number || ''} (${params?.event || ''})`, () => this.reviewPull(params))
    };
  }
}

module.exports = {
  HostGitHubService
};
