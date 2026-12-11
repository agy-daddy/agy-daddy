// @ts-check
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

function sanitizeBranchSlug(raw = '') {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^#/, 'issue-')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return clean || `task-${Date.now()}`;
}

function buildBranchName(task = {}) {
  if (task.branch && typeof task.branch === 'string' && task.branch.trim()) {
    return task.branch.trim();
  }
  if (task.number && Number.isInteger(Number(task.number))) {
    return `feat/issue-${Number(task.number)}`;
  }
  return `feat/${sanitizeBranchSlug(task.id || task.title || 'task')}`;
}

function buildWorktreePath(repoPath, task = {}, customWorktreePath = '') {
  if (customWorktreePath && typeof customWorktreePath === 'string' && customWorktreePath.trim()) {
    return customWorktreePath.trim();
  }
  if (task.worktreePath && typeof task.worktreePath === 'string' && task.worktreePath.trim()) {
    return task.worktreePath.trim();
  }
  const slug = task.number && Number.isInteger(Number(task.number))
    ? `issue-${Number(task.number)}`
    : sanitizeBranchSlug(task.id || task.title || 'task');
  const absRepo = path.resolve(repoPath);
  return path.join(path.dirname(absRepo), '.worktrees', `${path.basename(absRepo)}-${slug}`);
}

function defaultExecGitText(cwd, args = []) {
  return new Promise((resolve) => {
    execFile('git', ['-C', cwd, ...args], {
      shell: false,
      windowsHide: true,
      timeout: 10_000,
      encoding: 'utf8'
    }, (err, stdout, stderr) => {
      if (err) {
        resolve({ ok: false, stdout: String(stdout || ''), stderr: String(stderr || err.message || '') });
        return;
      }
      resolve({ ok: true, stdout: String(stdout || '').trim(), stderr: String(stderr || '') });
    });
  });
}

function buildCurrentTaskMarkdown(task = {}, meta = {}) {
  const lines = [
    '---',
    `taskId: "${String(task.id || '').replace(/"/g, '\\"')}"`,
    `source: "${String(task.source || meta.source || 'local')}"`,
    ...(task.number ? [`issueNumber: ${Number(task.number)}`] : []),
    `title: "${String(task.title || '').replace(/"/g, '\\"')}"`,
    `branch: "${String(meta.branch || '').replace(/"/g, '\\"')}"`,
    `worktreePath: "${String(meta.worktreePath || '').replace(/"/g, '\\"')}"`,
    `repoPath: "${String(meta.repoPath || '').replace(/"/g, '\\"')}"`,
    `startedAt: "${String(meta.startedAt || new Date().toISOString())}"`,
    ...(task.url ? [`url: "${String(task.url).replace(/"/g, '\\"')}"`] : []),
    '---',
    '',
    `# ${task.id ? `[${task.id}] ` : ''}${task.title || 'Task'}`,
    '',
    '## Description',
    '',
    String(task.body || task.description || '(No description provided)').trim(),
    '',
    '## Execution Constraints',
    '',
    '- Work strictly within this worktree.',
    '- Do NOT push, merge, or modify `.gitignore` automatically.',
    '- Stop at the `Review` stage once implementation and verification pass.',
    ''
  ];
  return lines.join('\n');
}

async function ensureGitInfoExclude(worktreePath, entry = '.agents/CURRENT_TASK.md', execGitFn = defaultExecGitText) {
  const res = await execGitFn(worktreePath, ['rev-parse', '--git-common-dir']);
  let commonDir = res.ok && res.stdout ? res.stdout.trim() : '';
  if (!commonDir) {
    commonDir = path.join(worktreePath, '.git');
  } else if (!path.isAbsolute(commonDir)) {
    commonDir = path.resolve(worktreePath, commonDir);
  }
  const excludePath = path.join(commonDir, 'info', 'exclude');
  fs.mkdirSync(path.dirname(excludePath), { recursive: true });
  const existing = fs.existsSync(excludePath) ? fs.readFileSync(excludePath, 'utf8') : '';
  const lines = existing.split(/\r?\n/).map((l) => l.trim());
  if (!lines.includes(entry)) {
    const prefix = existing.length > 0 && !existing.endsWith('\n') ? '\n' : '';
    fs.writeFileSync(excludePath, `${existing}${prefix}${entry}\n`, 'utf8');
  }
  return excludePath;
}

function injectCurrentTaskContext(worktreePath, task, meta = {}) {
  const targetDir = path.join(worktreePath, '.agents');
  fs.mkdirSync(targetDir, { recursive: true });
  const targetFile = path.join(targetDir, 'CURRENT_TASK.md');
  const content = buildCurrentTaskMarkdown(task, { ...meta, worktreePath });
  fs.writeFileSync(targetFile, content, 'utf8');
  return targetFile;
}

function normalizePathForMatch(p) {
  if (!p) return '';
  let resolved;
  try {
    resolved = fs.realpathSync(p);
  } catch {
    resolved = path.resolve(p);
  }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** @param {{ host: any; repoPath: string; task?: any; branch?: string; worktreePath?: string; startPoint?: string; execGitFn?: any }} opts */
async function deriveOrReuseWorktree({ host, repoPath, task, branch, worktreePath, startPoint, execGitFn = defaultExecGitText }) {
  const targetBranch = branch || buildBranchName(task);
  const targetWtPath = buildWorktreePath(repoPath, task, worktreePath);

  const listRes = await host.git.listWorktrees({ repoPath });
  const worktrees = Array.isArray(listRes?.worktrees) ? listRes.worktrees : [];

  const normTargetWt = normalizePathForMatch(targetWtPath);
  const existing = worktrees.find((wt) => {
    const wtBranch = String(wt.branch || '').replace(/^refs\/heads\//, '');
    if (wtBranch && wtBranch === targetBranch && !wt.isMain) return true;
    if (wt.path && normalizePathForMatch(wt.path) === normTargetWt && !wt.isMain) return true;
    return false;
  });

  let finalWorktreePath;
  let finalBranch = targetBranch;
  let reused = false;
  let recoveryPointId = null;

  if (existing && existing.path && fs.existsSync(existing.path)) {
    finalWorktreePath = existing.path;
    finalBranch = String(existing.branch || targetBranch).replace(/^refs\/heads\//, '');
    reused = true;
  } else {
    // Check if branch already exists; if so, create worktree without createBranch=true
    let createBranch = true;
    if (typeof host.git.listBranches === 'function') {
      try {
        const bRes = await host.git.listBranches({ repoPath });
        const branches = Array.isArray(bRes?.branches) ? bRes.branches : [];
        if (branches.some((b) => (b.name || b) === targetBranch)) {
          createBranch = false;
        }
      } catch {}
    }

    const createRes = await host.git.createWorktree({
      repoPath,
      worktreePath: targetWtPath,
      branch: targetBranch,
      createBranch,
      ...(startPoint ? { startPoint } : {})
    });
    finalWorktreePath = createRes.worktreePath || targetWtPath;
    finalBranch = createRes.branch || targetBranch;
    recoveryPointId = createRes.recoveryPointId || null;
  }

  const excludePath = await ensureGitInfoExclude(finalWorktreePath, '.agents/CURRENT_TASK.md', execGitFn);
  const contextFilePath = injectCurrentTaskContext(finalWorktreePath, task, {
    repoPath,
    branch: finalBranch,
    startedAt: task.startedAt || new Date().toISOString()
  });

  return {
    ok: true,
    reused,
    repoPath,
    worktreePath: finalWorktreePath,
    branch: finalBranch,
    recoveryPointId,
    contextFilePath,
    excludePath
  };
}

module.exports = {
  sanitizeBranchSlug,
  buildBranchName,
  buildWorktreePath,
  buildCurrentTaskMarkdown,
  ensureGitInfoExclude,
  injectCurrentTaskContext,
  deriveOrReuseWorktree
};
