// @ts-check
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

const GITHUB_REMOTE_RE = /^(?:https?:\/\/|ssh:\/\/git@|git@)github\.com[:/]([^/\s]+)\/([^/\s#?]+?)(?:\.git)?\/?$/i;
const SECTION_HEADING_RE = /^##\s+(.+?)\s*$/;
const TASK_LINE_RE = /^(\s*[-*]\s+\[)([ xX])(\]\s+)(.+?)\s*$/;
const AGY_META_COMMENT_RE = /\s*<!--\s*agy:([^>]*?)\s*-->\s*$/;
const TASK_ID_PREFIX_RE = /^\[([A-Za-z0-9._-]+)\]\s+(.+)$/;

const SECTION_CANONICAL_MAP = new Map([
  ['backlog', 'backlog'],
  ['todo', 'backlog'],
  ['plan', 'backlog'],
  ['待办', 'backlog'],
  ['规划', 'backlog'],
  ['in progress', 'in_progress'],
  ['in_progress', 'in_progress'],
  ['work', 'in_progress'],
  ['doing', 'in_progress'],
  ['进行中', 'in_progress'],
  ['开发中', 'in_progress'],
  ['in review', 'in_review'],
  ['in_review', 'in_review'],
  ['review', 'in_review'],
  ['审查中', 'in_review'],
  ['待审查', 'in_review'],
  ['done', 'done'],
  ['completed', 'done'],
  ['已完成', 'done'],
  ['完成', 'done']
]);

const SECTION_TITLE_MAP = {
  backlog: 'Backlog',
  in_progress: 'In Progress',
  in_review: 'In Review',
  done: 'Done'
};

function makeError(code, message, extra = {}) {
  /** @type {Error & { code?: string }} */
  const err = new Error(message);
  err.code = code;
  if (extra && typeof extra === 'object') {
    Object.assign(err, extra);
  }
  return err;
}

function defaultExecGit(repoPath, args = []) {
  return new Promise((resolve) => {
    execFile('git', ['-C', repoPath, ...args], {
      shell: false,
      windowsHide: true,
      timeout: 10_000,
      maxBuffer: 4 * 1024 * 1024,
      encoding: 'utf8'
    }, (err, stdout, stderr) => {
      if (err) {
        resolve({ ok: false, stdout: String(stdout || ''), stderr: String(stderr || err.message || '') });
        return;
      }
      resolve({ ok: true, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

function parseGitHubRemoteUrl(remoteUrl = '') {
  const m = String(remoteUrl || '').trim().match(GITHUB_REMOTE_RE);
  if (!m) return null;
  const owner = m[1];
  const repo = m[2].replace(/\.git$/i, '');
  if (!owner || !repo) return null;
  return { owner, repo, fullRepo: `${owner}/${repo}` };
}

async function detectGitHubRemote(repoPath, execGitFn = defaultExecGit) {
  if (!repoPath || typeof repoPath !== 'string') {
    return { hasGitHubRemote: false, owner: null, repo: null, fullRepo: null, remoteName: null, remoteUrl: null };
  }
  const res = await execGitFn(repoPath, ['remote', '-v']);
  if (!res.ok || !res.stdout) {
    return { hasGitHubRemote: false, owner: null, repo: null, fullRepo: null, remoteName: null, remoteUrl: null };
  }
  const candidates = [];
  for (const line of res.stdout.split(/\r?\n/)) {
    const m = line.trim().match(/^(\S+)\s+(\S+)\s+\((fetch|push)\)$/);
    if (!m) continue;
    const parsed = parseGitHubRemoteUrl(m[2]);
    if (parsed) {
      candidates.push({ remoteName: m[1], remoteUrl: m[2], ...parsed });
    }
  }
  if (candidates.length === 0) {
    return { hasGitHubRemote: false, owner: null, repo: null, fullRepo: null, remoteName: null, remoteUrl: null };
  }
  const origin = candidates.find((c) => c.remoteName === 'origin') || candidates[0];
  return {
    hasGitHubRemote: true,
    owner: origin.owner,
    repo: origin.repo,
    fullRepo: origin.fullRepo,
    remoteName: origin.remoteName,
    remoteUrl: origin.remoteUrl
  };
}

function normalizeSectionName(rawHeading = '') {
  const key = String(rawHeading || '').trim().toLowerCase();
  return SECTION_CANONICAL_MAP.get(key) || null;
}

function parseAgyMeta(rawMeta = '') {
  const out = {};
  for (const part of String(rawMeta || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

function serializeAgyMeta(meta = {}) {
  const entries = Object.entries(meta).filter(([k, v]) => k && v !== undefined && v !== null && String(v) !== '');
  if (entries.length === 0) return '';
  return `<!-- agy:${entries.map(([k, v]) => `${k}=${String(v).replace(/-->/g, '').replace(/;/g, ',')}`).join(';')} -->`;
}

function parseTasksMarkdown(content = '') {
  const lines = String(content || '').split(/\r?\n/);
  let currentSection = 'backlog';
  const tasks = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const headingMatch = line.match(SECTION_HEADING_RE);
    if (headingMatch) {
      const mapped = normalizeSectionName(headingMatch[1]);
      if (mapped) currentSection = mapped;
      continue;
    }

    const taskMatch = line.match(TASK_LINE_RE);
    if (!taskMatch) continue;
    // Only treat top-level task list items (indent <= 1 space) as lifecycle tasks; deeper indented items are sub-lists.
    if (/^\s{2,}/.test(taskMatch[1])) continue;

    const done = taskMatch[2].toLowerCase() === 'x';
    let body = taskMatch[4];
    let meta = {};
    const metaMatch = body.match(AGY_META_COMMENT_RE);
    if (metaMatch) {
      meta = parseAgyMeta(metaMatch[1]);
      body = body.slice(0, metaMatch.index).trim();
    }

    let id = meta.id || null;
    let title = body.trim();
    const idMatch = title.match(TASK_ID_PREFIX_RE);
    if (idMatch) {
      if (!id) id = idMatch[1];
      title = idMatch[2].trim();
    }
    if (!id) {
      id = `local-${i + 1}`;
    }

    const deps = meta.deps
      ? meta.deps.split(',').map((d) => d.trim()).filter(Boolean)
      : [];

    tasks.push({
      id,
      title,
      done,
      section: currentSection,
      meta,
      deps,
      branch: meta.branch || null,
      worktreePath: meta.wt || null,
      pr: meta.pr ? Number(String(meta.pr).replace(/^#/, '')) || meta.pr : null,
      startedAt: meta.startedAt || null,
      lineIndex: i,
      source: 'local'
    });
  }

  return tasks;
}

function buildUpdatedTaskLine(originalLine, patch = {}) {
  const m = originalLine.match(TASK_LINE_RE);
  if (!m) return originalLine;
  const prefix = m[1];
  const nextCheck = patch.done !== undefined ? (patch.done ? 'x' : ' ') : m[2];
  const sep = m[3];
  let rest = m[4];

  let existingMeta = {};
  const metaMatch = rest.match(AGY_META_COMMENT_RE);
  if (metaMatch) {
    existingMeta = parseAgyMeta(metaMatch[1]);
    rest = rest.slice(0, metaMatch.index).trimEnd();
  }

  const nextMeta = { ...existingMeta };
  if (patch.meta && typeof patch.meta === 'object') {
    for (const [k, v] of Object.entries(patch.meta)) {
      if (v === null || v === undefined || v === '') {
        delete nextMeta[k];
      } else {
        nextMeta[k] = String(v);
      }
    }
  }
  const metaComment = serializeAgyMeta(nextMeta);
  return `${prefix}${nextCheck}${sep}${rest}${metaComment ? ` ${metaComment}` : ''}`;
}

function applyTasksMarkdownPatch(rawContent, taskId, patch = {}) {
  const eol = rawContent.includes('\r\n') ? '\r\n' : '\n';
  const lines = String(rawContent || '').split(/\r?\n/);
  const tasks = parseTasksMarkdown(rawContent);
  const target = tasks.find((t) => String(t.id) === String(taskId));

  if (!target) {
    if (!patch.createIfMissing) {
      throw makeError('TASK_NOT_FOUND', `Local task not found in TASKS.md: ${taskId}`);
    }
    const section = patch.section || 'backlog';
    const sectionTitle = SECTION_TITLE_MAP[section] || 'Backlog';
    const metaComment = serializeAgyMeta(patch.meta || {});
    const newLine = `- [${patch.done ? 'x' : ' '}] [${taskId}] ${patch.title || taskId}${metaComment ? ` ${metaComment}` : ''}`;
    let headingIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      const hm = lines[i].match(SECTION_HEADING_RE);
      if (hm && normalizeSectionName(hm[1]) === section) {
        headingIdx = i;
        break;
      }
    }
    if (headingIdx === -1) {
      if (lines.length > 0 && lines[lines.length - 1] !== '') lines.push('');
      lines.push(`## ${sectionTitle}`, newLine);
    } else {
      let insertAt = headingIdx + 1;
      while (insertAt < lines.length && !SECTION_HEADING_RE.test(lines[insertAt])) {
        insertAt++;
      }
      while (insertAt > headingIdx + 1 && lines[insertAt - 1].trim() === '') {
        insertAt--;
      }
      lines.splice(insertAt, 0, newLine);
    }
    return lines.join(eol);
  }

  const idx = target.lineIndex;
  const updatedLine = buildUpdatedTaskLine(lines[idx], patch);

  if (!patch.section || patch.section === target.section) {
    lines[idx] = updatedLine;
    return lines.join(eol);
  }

  // Move task line + any indented child sub-list lines to target section
  let blockEnd = idx + 1;
  while (blockEnd < lines.length) {
    const nextLine = lines[blockEnd];
    if (/^\s{2,}\S/.test(nextLine)) {
      blockEnd++;
    } else {
      break;
    }
  }
  const block = [updatedLine, ...lines.slice(idx + 1, blockEnd)];
  lines.splice(idx, block.length);

  const targetSection = patch.section;
  let targetHeadingIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const hm = lines[i].match(SECTION_HEADING_RE);
    if (hm && normalizeSectionName(hm[1]) === targetSection) {
      targetHeadingIdx = i;
      break;
    }
  }
  if (targetHeadingIdx === -1) {
    if (lines.length > 0 && lines[lines.length - 1] !== '') lines.push('');
    lines.push(`## ${SECTION_TITLE_MAP[targetSection] || 'Backlog'}`, ...block);
  } else {
    let insertAt = targetHeadingIdx + 1;
    while (insertAt < lines.length && !SECTION_HEADING_RE.test(lines[insertAt])) {
      insertAt++;
    }
    while (insertAt > targetHeadingIdx + 1 && lines[insertAt - 1].trim() === '') {
      insertAt--;
    }
    lines.splice(insertAt, 0, ...block);
  }

  return lines.join(eol);
}

function sha256Text(text) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

class LocalTasksStore {
  constructor() {
    this._snapshots = new Map(); // filePath -> { mtimeMs, sha256 }
  }

  resolveTasksFilePath(repoPath) {
    const dotAgents = path.join(repoPath, '.agents', 'TASKS.md');
    if (fs.existsSync(dotAgents)) return dotAgents;
    const rootTasks = path.join(repoPath, 'TASKS.md');
    if (fs.existsSync(rootTasks)) return rootTasks;
    return dotAgents;
  }

  readTasks(repoPath) {
    const filePath = this.resolveTasksFilePath(repoPath);
    if (!fs.existsSync(filePath)) {
      this._snapshots.set(filePath, { exists: false, mtimeMs: 0, sha256: sha256Text('') });
      return { ok: true, filePath, exists: false, tasks: [] };
    }
    const stat = fs.statSync(filePath);
    const content = fs.readFileSync(filePath, 'utf8');
    const hash = sha256Text(content);
    this._snapshots.set(filePath, { exists: true, mtimeMs: stat.mtimeMs, sha256: hash });
    return {
      ok: true,
      filePath,
      exists: true,
      mtimeMs: stat.mtimeMs,
      sha256: hash,
      tasks: parseTasksMarkdown(content)
    };
  }

  updateTask(repoPath, taskId, patch = {}) {
    const filePath = this.resolveTasksFilePath(repoPath);
    const prevSnap = this._snapshots.get(filePath);
    const existsNow = fs.existsSync(filePath);
    let currentContent = '';

    if (existsNow) {
      const stat = fs.statSync(filePath);
      currentContent = fs.readFileSync(filePath, 'utf8');
      const currentHash = sha256Text(currentContent);
      if (prevSnap && prevSnap.exists) {
        if (stat.mtimeMs !== prevSnap.mtimeMs || currentHash !== prevSnap.sha256) {
          throw makeError(
            'TASKS_FILE_CONFLICT',
            `TASKS.md at "${filePath}" was modified externally since last read`,
            { filePath }
          );
        }
      }
    } else if (prevSnap && prevSnap.exists) {
      throw makeError('TASKS_FILE_CONFLICT', `TASKS.md at "${filePath}" was deleted externally`, { filePath });
    }

    const nextContent = applyTasksMarkdownPatch(currentContent, taskId, patch);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, nextContent, 'utf8');
    const nextStat = fs.statSync(filePath);
    const nextHash = sha256Text(nextContent);
    this._snapshots.set(filePath, { exists: true, mtimeMs: nextStat.mtimeMs, sha256: nextHash });

    return {
      ok: true,
      filePath,
      tasks: parseTasksMarkdown(nextContent)
    };
  }
}

class LifecycleDataSource {
  constructor(options = {}) {
    this.host = options.host;
    this.execGitFn = typeof options.execGitFn === 'function' ? options.execGitFn : defaultExecGit;
    this.localStore = options.localStore || new LocalTasksStore();
  }

  async resolveMode(repoPath) {
    const remote = await detectGitHubRemote(repoPath, this.execGitFn);
    if (remote.hasGitHubRemote) {
      return { mode: 'github', remote };
    }
    return { mode: 'local', remote };
  }

  async callGitHubService(method, params = {}) {
    if (!this.host?.services || typeof this.host.services.call !== 'function') {
      throw makeError(
        'GITHUB_SERVICE_UNAVAILABLE',
        'agy-daddy.github service is not available on host.services',
        { hint: 'Enable agy-daddy.github plugin and configure gh CLI or PAT authentication.' }
      );
    }
    try {
      const raw = await this.host.services.call('github', method, [params], { timeoutMs: 20_000 });
      if (raw && typeof raw === 'object' && ('unavailable' in raw || 'value' in raw)) {
        if (raw.unavailable === true) {
          throw makeError(
            'GITHUB_SERVICE_UNAVAILABLE',
            raw.error || 'agy-daddy.github service is unavailable',
            { hint: 'Enable agy-daddy.github plugin and configure gh CLI or PAT authentication.' }
          );
        }
        return raw.value;
      }
      return raw;
    } catch (err) {
      const code = err?.code || 'GITHUB_SERVICE_ERROR';
      if (/SERVICE_UNAVAILABLE|not found|not registered|unavailable/i.test(String(err?.message || '')) && code === 'GITHUB_SERVICE_ERROR') {
        throw makeError(
          'GITHUB_SERVICE_UNAVAILABLE',
          err.message,
          { hint: 'Enable agy-daddy.github plugin and configure gh CLI or PAT authentication.' }
        );
      }
      throw makeError(code, err?.message || String(err), {
        ...(err?.hint ? { hint: err.hint } : {}),
        ...(err?.approvalId ? { approvalId: err.approvalId } : {}),
        ...(err?.approvalStatus ? { approvalStatus: err.approvalStatus } : {}),
        dataSource: 'github'
      });
    }
  }

  /** @param {Record<string, any>} [opts] */
  async listTasks({ repoPath, state = 'open' } = {}) {
    const { mode, remote } = await this.resolveMode(repoPath);
    if (mode === 'github') {
      const res = await this.callGitHubService('listIssues', { repoPath, repo: remote.fullRepo, state });
      const issues = Array.isArray(res?.issues) ? res.issues : [];
      return {
        ok: true,
        dataSource: 'github',
        repo: remote.fullRepo,
        tasks: issues.map((issue) => ({
          id: `#${issue.number}`,
          number: issue.number,
          title: issue.title || '',
          body: issue.body || '',
          state: issue.state || 'open',
          done: String(issue.state || '').toLowerCase() === 'closed',
          labels: Array.isArray(issue.labels) ? issue.labels : [],
          author: issue.author?.login || '',
          url: issue.url || '',
          createdAt: issue.createdAt || '',
          updatedAt: issue.updatedAt || '',
          closedAt: issue.closedAt || '',
          milestone: issue.milestone || null,
          source: 'github'
        }))
      };
    }

    const local = this.localStore.readTasks(repoPath);
    return {
      ok: true,
      dataSource: 'local',
      filePath: local.filePath,
      tasks: local.tasks
    };
  }

  /** @param {Record<string, any>} [opts] */
  async getTask({ repoPath, taskId } = {}) {
    const { mode, remote } = await this.resolveMode(repoPath);
    if (mode === 'github') {
      const num = Number(String(taskId || '').replace(/^#/, ''));
      if (!Number.isInteger(num) || num <= 0) {
        throw makeError('INVALID_TASK_ID', `Invalid GitHub issue number: ${taskId}`);
      }
      const res = await this.callGitHubService('getIssue', { repoPath, repo: remote.fullRepo, number: num });
      const issue = res?.issue || {};
      return {
        ok: true,
        dataSource: 'github',
        task: {
          id: `#${issue.number || num}`,
          number: issue.number || num,
          title: issue.title || '',
          body: issue.body || '',
          state: issue.state || 'open',
          done: String(issue.state || '').toLowerCase() === 'closed',
          labels: Array.isArray(issue.labels) ? issue.labels : [],
          author: issue.author?.login || '',
          url: issue.url || '',
          createdAt: issue.createdAt || '',
          updatedAt: issue.updatedAt || '',
          comments: Array.isArray(issue.comments) ? issue.comments : [],
          source: 'github'
        }
      };
    }

    const local = this.localStore.readTasks(repoPath);
    const task = local.tasks.find((t) => String(t.id) === String(taskId));
    if (!task) {
      throw makeError('TASK_NOT_FOUND', `Local task not found: ${taskId}`);
    }
    return {
      ok: true,
      dataSource: 'local',
      filePath: local.filePath,
      task
    };
  }

  async updateLocalTaskMetadata(repoPath, taskId, patch) {
    const { mode } = await this.resolveMode(repoPath);
    if (mode === 'github') {
      // Strict mutual exclusion: never create or write TASKS.md in a GitHub-remote repo
      return { ok: true, skipped: true, reason: 'github_mode_exclusive' };
    }
    return this.localStore.updateTask(repoPath, taskId, patch);
  }
}

module.exports = {
  parseGitHubRemoteUrl,
  detectGitHubRemote,
  parseTasksMarkdown,
  applyTasksMarkdownPatch,
  LocalTasksStore,
  LifecycleDataSource,
  makeError
};
