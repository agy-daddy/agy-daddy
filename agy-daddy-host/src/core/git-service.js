'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile, spawn } = require('node:child_process');
const { getGitRecoveryDir } = require('./paths');
const { createRedactor } = require('./redactor');
const { isForbiddenFsPath } = require('../contracts/capability-policy');
const { parseWorktreePorcelain } = require('./workspace-org/worktree-discovery');
const { canonicalKey } = require('./workspace-org/path-canonicalizer');

const GIT_TIMEOUT_MS = 15_000;
const GIT_MAX_BUFFER_BYTES = 16 * 1024 * 1024;
const MAX_RECOVERY_POINTS_PER_REPO = 50;
const MAX_UNTRACKED_RECOVERY_BYTES = 5 * 1024 * 1024;
const EMPTY_TREE_OID = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

const SAFE_GIT_GLOBAL_ARGS = Object.freeze([
  '--no-pager',
  '-c', 'core.fsmonitor=false',
  '-c', 'core.quotePath=false',
  '-c', 'color.ui=false',
  '-c', 'protocol.file.allow=never'
]);

const STRIPPED_GIT_ENV_KEYS = Object.freeze([
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_SSH_COMMAND',
  'GIT_ASKPASS',
  'GIT_EXEC_PATH',
  'GIT_CONFIG',
  'GIT_CONFIG_GLOBAL',
  'GIT_CONFIG_SYSTEM'
]);

function buildSanitizedGitEnv(baseEnv = process.env) {
  const env = { ...baseEnv };
  for (const key of STRIPPED_GIT_ENV_KEYS) {
    delete env[key];
  }
  env.GIT_TERMINAL_PROMPT = '0';
  env.GIT_OPTIONAL_LOCKS = '0';
  env.LC_ALL = 'C.UTF-8';
  return env;
}

function execGit(cwd, args = [], options = {}) {
  const fullArgs = [...SAFE_GIT_GLOBAL_ARGS, '-C', cwd, ...args];
  return new Promise((resolve) => {
    execFile('git', fullArgs, {
      shell: false,
      windowsHide: true,
      timeout: Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : GIT_TIMEOUT_MS,
      maxBuffer: Number(options.maxBuffer) > 0 ? Number(options.maxBuffer) : GIT_MAX_BUFFER_BYTES,
      encoding: 'buffer',
      env: buildSanitizedGitEnv()
    }, (err, stdout, stderr) => {
      const outBuf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout || '', 'utf8');
      const errText = Buffer.isBuffer(stderr) ? stderr.toString('utf8') : String(stderr || '');
      if (err) {
        resolve({
          ok: false,
          code: typeof err.code === 'number' ? err.code : 1,
          stdout: outBuf,
          stderr: errText || err.message
        });
        return;
      }
      resolve({ ok: true, code: 0, stdout: outBuf, stderr: errText });
    });
  });
}

function execGitWithStdin(cwd, args = [], stdinText = '', options = {}) {
  const fullArgs = [...SAFE_GIT_GLOBAL_ARGS, '-C', cwd, ...args];
  return new Promise((resolve) => {
    const child = spawn('git', fullArgs, {
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: buildSanitizedGitEnv()
    });
    const stdoutChunks = [];
    const stderrChunks = [];
    let settled = false;
    const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : GIT_TIMEOUT_MS;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill('SIGKILL'); } catch {}
      resolve({ ok: false, code: 1, stdout: Buffer.concat(stdoutChunks), stderr: 'GIT_TIMEOUT' });
    }, timeoutMs);

    child.stdout.on('data', (c) => stdoutChunks.push(c));
    child.stderr.on('data', (c) => stderrChunks.push(c));
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, code: 1, stdout: Buffer.concat(stdoutChunks), stderr: err.message });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: code === 0,
        code: typeof code === 'number' ? code : 1,
        stdout: Buffer.concat(stdoutChunks),
        stderr: Buffer.concat(stderrChunks).toString('utf8')
      });
    });

    child.stdin.end(String(stdinText || ''), 'utf8');
  });
}

function makeError(code, message, extra = {}) {
  const err = new Error(message);
  err.code = code;
  if (extra && typeof extra === 'object') {
    Object.assign(err, extra);
  }
  return err;
}

function parsePorcelainStatusZ(buf) {
  const text = Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf || '');
  const tokens = text.split('\0');
  const entries = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!tok) continue;
    const x = tok[0] || ' ';
    const y = tok[1] || ' ';
    const relPath = tok.slice(3);
    let oldRelPath = null;
    if ((x === 'R' || x === 'C' || y === 'R' || y === 'C') && i + 1 < tokens.length) {
      oldRelPath = tokens[i + 1] || null;
      i++;
    }
    entries.push({
      relPath,
      oldRelPath,
      stagedStatus: x,
      unstagedStatus: y,
      untracked: x === '?' && y === '?',
      conflicted: x === 'U' || y === 'U' || (x === 'A' && y === 'A') || (x === 'D' && y === 'D')
    });
  }
  return entries;
}

function parseNumstatZ(buf) {
  const text = Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf || '');
  const tokens = text.split('\0');
  const map = new Map();
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!tok) continue;
    const parts = tok.split('\t');
    if (parts.length < 3) continue;
    const addRaw = parts[0];
    const delRaw = parts[1];
    const binary = addRaw === '-' || delRaw === '-';
    const additions = binary ? 0 : (Number.parseInt(addRaw, 10) || 0);
    const deletions = binary ? 0 : (Number.parseInt(delRaw, 10) || 0);
    let filePath = parts.slice(2).join('\t');
    if (filePath === '' && i + 2 < tokens.length) {
      // Rename format in -z: "<add>\t<del>\t\0<old>\0<new>\0"
      i += 2;
      filePath = tokens[i] || '';
    }
    if (filePath) {
      map.set(filePath, { additions, deletions, binary });
    }
  }
  return map;
}

function parseUnifiedDiffText(diffText) {
  const raw = String(diffText || '');
  if (!raw.trim()) return [];
  const lines = raw.split(/\r?\n/);
  const files = [];
  let curFile = null;
  let curHunk = null;

  const finalizeHunk = () => {
    if (!curHunk || !curFile) return;
    curFile.hunks.push(curHunk);
    curHunk = null;
  };
  const finalizeFile = () => {
    finalizeHunk();
    if (curFile) {
      files.push(curFile);
      curFile = null;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('diff --git ')) {
      finalizeFile();
      const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      curFile = {
        diffHeader: [line],
        oldPath: match ? match[1] : '',
        newPath: match ? match[2] : '',
        isNew: false,
        isDeleted: false,
        isBinary: false,
        hunks: []
      };
      continue;
    }
    if (!curFile) {
      if (line.startsWith('--- ') || line.startsWith('+++ ')) {
        curFile = {
          diffHeader: [],
          oldPath: '',
          newPath: '',
          isNew: false,
          isDeleted: false,
          isBinary: false,
          hunks: []
        };
      } else {
        continue;
      }
    }

    if (line.startsWith('@@ ')) {
      finalizeHunk();
      const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/.exec(line);
      const oldStart = m ? Number.parseInt(m[1], 10) : 0;
      const oldLines = m && m[2] !== undefined ? Number.parseInt(m[2], 10) : 1;
      const newStart = m ? Number.parseInt(m[3], 10) : 0;
      const newLines = m && m[4] !== undefined ? Number.parseInt(m[4], 10) : 1;
      curHunk = {
        index: curFile.hunks.length,
        header: line,
        oldStart,
        oldLines,
        newStart,
        newLines,
        oldCur: oldStart,
        newCur: newStart,
        rawLines: [],
        lines: []
      };
      continue;
    }

    if (!curHunk) {
      curFile.diffHeader.push(line);
      if (line.startsWith('new file mode')) curFile.isNew = true;
      if (line.startsWith('deleted file mode')) curFile.isDeleted = true;
      if (line.startsWith('Binary files ') || line === 'GIT binary patch') curFile.isBinary = true;
      if (line.startsWith('--- a/')) curFile.oldPath = line.slice(6);
      if (line.startsWith('+++ b/')) curFile.newPath = line.slice(6);
      continue;
    }

    curHunk.rawLines.push(line);
    if (line.startsWith('+')) {
      curHunk.lines.push({
        type: 'add',
        oldLine: null,
        newLine: curHunk.newCur++,
        content: line.slice(1)
      });
    } else if (line.startsWith('-')) {
      curHunk.lines.push({
        type: 'del',
        oldLine: curHunk.oldCur++,
        newLine: null,
        content: line.slice(1)
      });
    } else if (line.startsWith('\\')) {
      curHunk.lines.push({
        type: 'meta',
        oldLine: null,
        newLine: null,
        content: line
      });
    } else {
      curHunk.lines.push({
        type: 'ctx',
        oldLine: curHunk.oldCur++,
        newLine: curHunk.newCur++,
        content: line.startsWith(' ') ? line.slice(1) : line
      });
    }
  }
  finalizeFile();

  for (const f of files) {
    for (const h of f.hunks) {
      delete h.oldCur;
      delete h.newCur;
      h.patch = buildSingleHunkPatch(f, h);
      h.id = `h_${h.index}_${crypto.createHash('sha1').update(`${f.newPath || f.oldPath}:${h.header}`).digest('hex').slice(0, 8)}`;
    }
  }
  return files;
}

function buildSingleHunkPatch(fileMeta, hunk) {
  const headerLines = Array.isArray(fileMeta.diffHeader) && fileMeta.diffHeader.length > 0
    ? fileMeta.diffHeader
    : [
        `diff --git a/${fileMeta.oldPath || fileMeta.newPath} b/${fileMeta.newPath || fileMeta.oldPath}`,
        `--- a/${fileMeta.oldPath || fileMeta.newPath}`,
        `+++ b/${fileMeta.newPath || fileMeta.oldPath}`
      ];
  return `${headerLines.join('\n')}\n${hunk.header}\n${hunk.rawLines.join('\n')}\n`;
}

function synthesizeUntrackedFileDiff(relPath, absPath) {
  const buf = fs.readFileSync(absPath);
  const isBin = buf.subarray(0, Math.min(buf.length, 8192)).includes(0);
  if (isBin) {
    return {
      diffHeader: [`diff --git a/${relPath} b/${relPath}`, 'new file mode 100644'],
      oldPath: relPath,
      newPath: relPath,
      isNew: true,
      isDeleted: false,
      isBinary: true,
      hunks: []
    };
  }
  const text = buf.toString('utf8');
  const rawLines = text.split(/\r?\n/);
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') {
    rawLines.pop();
  }
  const count = rawLines.length;
  const header = `@@ -0,0 +1,${count} @@`;
  const hunk = {
    index: 0,
    header,
    oldStart: 0,
    oldLines: 0,
    newStart: 1,
    newLines: count,
    rawLines: rawLines.map((l) => `+${l}`),
    lines: rawLines.map((l, idx) => ({
      type: 'add',
      oldLine: null,
      newLine: idx + 1,
      content: l
    }))
  };
  const fileMeta = {
    diffHeader: [
      `diff --git a/${relPath} b/${relPath}`,
      'new file mode 100644',
      '--- /dev/null',
      `+++ b/${relPath}`
    ],
    oldPath: relPath,
    newPath: relPath,
    isNew: true,
    isDeleted: false,
    isBinary: false,
    hunks: [hunk]
  };
  hunk.patch = buildSingleHunkPatch(fileMeta, hunk);
  hunk.id = `h_0_${crypto.createHash('sha1').update(`${relPath}:${header}`).digest('hex').slice(0, 8)}`;
  return fileMeta;
}

class HostGitService {
  constructor(options = {}) {
    this.options = options;
    this.recoveryBaseDir = options.recoveryDir
      ? path.resolve(options.recoveryDir)
      : getGitRecoveryDir(options);
    this.redactor = options.redactor || createRedactor();
    this.approvalQueue = options.approvalQueue || null;
    this.getExtraSecrets = typeof options.getExtraSecrets === 'function' ? options.getExtraSecrets : (() => []);
  }

  _collectSecrets() {
    try {
      const vals = this.getExtraSecrets();
      return Array.isArray(vals) ? vals : [];
    } catch {
      return [];
    }
  }

  _redactText(text) {
    return this.redactor.redact(String(text || ''), { extraSecrets: this._collectSecrets() });
  }

  _assertSafeRefArg(raw, label = 'ref') {
    const val = typeof raw === 'string' ? raw.trim() : '';
    if (!val || val.includes('\0') || /[\r\n]/.test(val)) {
      throw makeError('GIT_INVALID_REF', `Invalid ${label}`);
    }
    if (val.startsWith('-')) {
      throw makeError('GIT_INVALID_REF', `Invalid ${label}: leading dash is not allowed`);
    }
    return val;
  }

  async _assertValidBranchName(repoRoot, rawBranch, label = 'branchName') {
    const branch = this._assertSafeRefArg(rawBranch, label);
    const checkRes = await execGit(repoRoot, ['check-ref-format', '--branch', branch]);
    if (!checkRes.ok) {
      throw makeError('GIT_INVALID_REF', `Invalid branch name: ${branch}`);
    }
    return branch;
  }

  _resolveSafeWorktreePath(repoRoot, rawWorktreePath) {
    if (typeof rawWorktreePath !== 'string') {
      throw makeError('GIT_INVALID_PATH', 'worktreePath must be a string');
    }
    const raw = rawWorktreePath.trim();
    if (!raw || raw.includes('\0') || /[\r\n]/.test(raw)) {
      throw makeError('GIT_INVALID_PATH', 'Invalid worktreePath');
    }
    const normalizedSegments = raw.replace(/\\/g, '/').split('/');
    if (normalizedSegments.includes('..')) {
      throw makeError('GIT_PATH_ESCAPE', `worktreePath contains path traversal: ${raw}`);
    }
    const homeDir = os.homedir();
    if (isForbiddenFsPath(raw, { homeDir })) {
      throw makeError('GIT_FORBIDDEN_PATH', `worktreePath points to a forbidden path: ${raw}`);
    }
    const resolved = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(repoRoot, raw);
    if (isForbiddenFsPath(resolved, { homeDir })) {
      throw makeError('GIT_FORBIDDEN_PATH', `worktreePath points to a forbidden path: ${resolved}`);
    }

    // Resolve the deepest existing ancestor to guard against symlink escapes into forbidden paths.
    let probe = resolved;
    const tailParts = [];
    while (!fs.existsSync(probe)) {
      const parent = path.dirname(probe);
      if (parent === probe) break;
      tailParts.unshift(path.basename(probe));
      probe = parent;
    }
    let canonicalTarget = resolved;
    try {
      const realBase = fs.realpathSync(probe);
      canonicalTarget = tailParts.length > 0 ? path.join(realBase, ...tailParts) : realBase;
    } catch {}
    if (isForbiddenFsPath(canonicalTarget, { homeDir })) {
      throw makeError('GIT_FORBIDDEN_PATH', `worktreePath symlink target is forbidden: ${canonicalTarget}`);
    }
    return canonicalTarget;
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
        'ApprovalQueue is required for destructive or remote git write operations'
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

  async _resolveRepoContext(rawRepoPath) {
    const candidate = String(rawRepoPath || '').trim();
    if (!candidate) {
      throw makeError('GIT_INVALID_REPO', 'repoPath is required');
    }
    let absInput;
    try {
      absInput = fs.realpathSync(path.resolve(candidate));
      if (fs.statSync(absInput).isFile()) {
        absInput = path.dirname(absInput);
      }
    } catch {
      throw makeError('GIT_INVALID_REPO', `Repository path does not exist: ${candidate}`);
    }
    const topRes = await execGit(absInput, ['rev-parse', '--show-toplevel']);
    if (!topRes.ok) {
      throw makeError('GIT_NOT_A_REPO', `Not a git repository: ${absInput}`);
    }
    const repoRoot = fs.realpathSync(topRes.stdout.toString('utf8').trim());
    const branchRes = await execGit(repoRoot, ['symbolic-ref', '--short', 'HEAD']);
    const headRes = await execGit(repoRoot, ['rev-parse', '--verify', 'HEAD']);
    const branch = branchRes.ok ? branchRes.stdout.toString('utf8').trim() : 'HEAD';
    const headOid = headRes.ok ? headRes.stdout.toString('utf8').trim() : null;
    return {
      repoRoot,
      repoName: path.basename(repoRoot),
      branch,
      headOid
    };
  }

  _resolveSafeRelPath(repoRoot, rawFilePath) {
    const raw = String(rawFilePath || '').trim();
    if (!raw || raw.includes('\0')) {
      throw makeError('GIT_INVALID_PATH', 'Invalid filePath');
    }
    const resolved = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(repoRoot, raw);
    const rel = path.relative(repoRoot, resolved).split(path.sep).join('/');
    if (!rel || rel === '.' || rel.startsWith('..') || path.isAbsolute(rel)) {
      throw makeError('GIT_PATH_ESCAPE', `filePath escapes repository root: ${raw}`);
    }
    // Check symlink escape if file exists
    try {
      const realFile = fs.realpathSync(resolved);
      const realRel = path.relative(repoRoot, realFile).split(path.sep).join('/');
      if (realRel.startsWith('..') || path.isAbsolute(realRel)) {
        throw makeError('GIT_PATH_ESCAPE', `filePath symlink escapes repository root: ${raw}`);
      }
    } catch (err) {
      if (err && err.code === 'GIT_PATH_ESCAPE') throw err;
    }
    return { relPath: rel, absPath: resolved };
  }

  _repoRecoveryDir(repoRoot) {
    const hash = crypto.createHash('sha256').update(repoRoot).digest('hex').slice(0, 16);
    return path.join(this.recoveryBaseDir, hash);
  }

  _saveRecoveryPoint(repoCtx, record) {
    const dir = this._repoRecoveryDir(repoCtx.repoRoot);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const id = `rec_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const fullRecord = {
      id,
      createdAt: new Date().toISOString(),
      repoRoot: repoCtx.repoRoot,
      repoName: repoCtx.repoName,
      branch: repoCtx.branch,
      headOid: repoCtx.headOid,
      restoredAt: null,
      ...record
    };
    const filePath = path.join(dir, `${id}.json`);
    fs.writeFileSync(filePath, JSON.stringify(fullRecord, null, 2), { encoding: 'utf8', mode: 0o600 });

    // Prune oldest beyond MAX_RECOVERY_POINTS_PER_REPO
    try {
      const files = fs.readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .sort();
      if (files.length > MAX_RECOVERY_POINTS_PER_REPO) {
        const toDelete = files.slice(0, files.length - MAX_RECOVERY_POINTS_PER_REPO);
        for (const f of toDelete) {
          try { fs.rmSync(path.join(dir, f), { force: true }); } catch {}
        }
      }
    } catch {}

    return {
      id: fullRecord.id,
      createdAt: fullRecord.createdAt,
      relPath: fullRecord.relPath,
      mode: fullRecord.mode,
      hunkHeader: fullRecord.hunkHeader || null,
      summary: fullRecord.summary || ''
    };
  }

  async getStatus(params = {}) {
    const repoCtx = await this._resolveRepoContext(params.repoPath);
    const stRes = await execGit(repoCtx.repoRoot, ['status', '--porcelain=v1', '-z', '-uall']);
    if (!stRes.ok) {
      throw makeError('GIT_COMMAND_FAILED', this._redactText(stRes.stderr));
    }
    const entries = parsePorcelainStatusZ(stRes.stdout);
    let staged = 0;
    let unstaged = 0;
    let untracked = 0;
    let conflicted = 0;
    for (const e of entries) {
      if (e.conflicted) conflicted++;
      if (e.untracked) untracked++;
      else {
        if (e.stagedStatus !== ' ') staged++;
        if (e.unstagedStatus !== ' ') unstaged++;
      }
    }
    return {
      ok: true,
      isGitRepo: true,
      ...repoCtx,
      dirty: entries.length > 0,
      counts: {
        total: entries.length,
        staged,
        unstaged,
        untracked,
        conflicted
      }
    };
  }

  async listChanges(params = {}) {
    const repoCtx = await this._resolveRepoContext(params.repoPath);
    const scope = params.scope === 'staged' || params.scope === 'unstaged' ? params.scope : 'head';
    const stRes = await execGit(repoCtx.repoRoot, ['status', '--porcelain=v1', '-z', '-uall']);
    if (!stRes.ok) {
      throw makeError('GIT_COMMAND_FAILED', this._redactText(stRes.stderr));
    }
    const entries = parsePorcelainStatusZ(stRes.stdout);

    const diffArgs = scope === 'staged'
      ? ['diff', '--no-ext-diff', '--cached', '--numstat', '-z']
      : (scope === 'unstaged'
        ? ['diff', '--no-ext-diff', '--numstat', '-z']
        : ['diff', '--no-ext-diff', repoCtx.headOid ? 'HEAD' : EMPTY_TREE_OID, '--numstat', '-z']);
    const numRes = await execGit(repoCtx.repoRoot, diffArgs);
    const numMap = numRes.ok ? parseNumstatZ(numRes.stdout) : new Map();

    const files = [];
    for (const e of entries) {
      if (scope === 'staged' && (e.untracked || e.stagedStatus === ' ')) continue;
      if (scope === 'unstaged' && !e.untracked && e.unstagedStatus === ' ') continue;
      const stats = numMap.get(e.relPath) || { additions: 0, deletions: 0, binary: false };
      let status = e.untracked ? '?' : (scope === 'staged' ? e.stagedStatus : (e.unstagedStatus !== ' ' ? e.unstagedStatus : e.stagedStatus));
      if (status === ' ') status = 'M';
      files.push({
        relPath: e.relPath,
        oldRelPath: e.oldRelPath,
        status,
        stagedStatus: e.stagedStatus,
        unstagedStatus: e.unstagedStatus,
        untracked: e.untracked,
        conflicted: e.conflicted,
        additions: stats.additions,
        deletions: stats.deletions,
        binary: stats.binary
      });
    }

    return {
      ok: true,
      ...repoCtx,
      scope,
      files
    };
  }

  async getDiff(params = {}) {
    const repoCtx = await this._resolveRepoContext(params.repoPath);
    const scope = params.scope === 'staged' || params.scope === 'head' ? params.scope : 'unstaged';
    const contextLines = Number.isInteger(params.contextLines) && params.contextLines >= 0
      ? Math.min(params.contextLines, 50)
      : 3;

    let safeTarget = null;
    if (params.filePath) {
      safeTarget = this._resolveSafeRelPath(repoCtx.repoRoot, params.filePath);
    }

    const args = ['diff', '--no-ext-diff', `--unified=${contextLines}`];
    if (scope === 'staged') {
      args.push('--cached');
    } else if (scope === 'head') {
      args.push(repoCtx.headOid ? 'HEAD' : EMPTY_TREE_OID);
    }
    if (safeTarget) {
      args.push('--', safeTarget.relPath);
    }

    const diffRes = await execGit(repoCtx.repoRoot, args);
    if (!diffRes.ok) {
      throw makeError('GIT_COMMAND_FAILED', this._redactText(diffRes.stderr));
    }

    const parsedFiles = parseUnifiedDiffText(diffRes.stdout.toString('utf8'));

    // Include untracked file(s) for unstaged/head scopes
    if (scope !== 'staged') {
      if (safeTarget) {
        if (parsedFiles.length === 0 && fs.existsSync(safeTarget.absPath)) {
          const stRes = await execGit(repoCtx.repoRoot, ['status', '--porcelain=v1', '-z', '-uall', '--', safeTarget.relPath]);
          const entries = stRes.ok ? parsePorcelainStatusZ(stRes.stdout) : [];
          if (entries.some((e) => e.untracked)) {
            parsedFiles.push(synthesizeUntrackedFileDiff(safeTarget.relPath, safeTarget.absPath));
          }
        }
      } else {
        const stRes = await execGit(repoCtx.repoRoot, ['status', '--porcelain=v1', '-z', '-uall']);
        const entries = stRes.ok ? parsePorcelainStatusZ(stRes.stdout) : [];
        for (const e of entries) {
          if (!e.untracked) continue;
          const absPath = path.resolve(repoCtx.repoRoot, e.relPath);
          if (fs.existsSync(absPath)) {
            parsedFiles.push(synthesizeUntrackedFileDiff(e.relPath, absPath));
          }
        }
      }
    }

    return {
      ok: true,
      ...repoCtx,
      scope,
      files: parsedFiles
    };
  }

  async accept(params = {}) {
    const repoCtx = await this._resolveRepoContext(params.repoPath);
    const { relPath } = this._resolveSafeRelPath(repoCtx.repoRoot, params.filePath);
    const hasHunkIndex = Number.isInteger(params.hunkIndex);

    if (!hasHunkIndex && !params.patch) {
      const addRes = await execGit(repoCtx.repoRoot, ['add', '-A', '--', relPath]);
      if (!addRes.ok) {
        throw makeError('GIT_COMMAND_FAILED', this._redactText(addRes.stderr));
      }
      return { ok: true, accepted: true, mode: 'file', relPath };
    }

    let patchText = typeof params.patch === 'string' ? params.patch : '';
    let hunkHeader = params.hunkHeader || null;

    if (hasHunkIndex) {
      const diffData = await this.getDiff({
        repoPath: repoCtx.repoRoot,
        filePath: relPath,
        scope: 'unstaged',
        contextLines: 3
      });
      const fileDiff = diffData.files[0];
      if (!fileDiff) {
        throw makeError('GIT_HUNK_NOT_FOUND', `No unstaged diff found for ${relPath}`);
      }
      if (fileDiff.isNew && diffData.files[0].hunks.length <= 1) {
        const addRes = await execGit(repoCtx.repoRoot, ['add', '-A', '--', relPath]);
        if (!addRes.ok) {
          throw makeError('GIT_COMMAND_FAILED', this._redactText(addRes.stderr));
        }
        return { ok: true, accepted: true, mode: 'hunk', relPath, hunkIndex: params.hunkIndex };
      }
      const hunk = fileDiff.hunks[params.hunkIndex];
      if (!hunk) {
        throw makeError('GIT_HUNK_NOT_FOUND', `Hunk #${params.hunkIndex} not found in ${relPath}`);
      }
      if (hunkHeader && hunk.header !== hunkHeader) {
        throw makeError('GIT_HUNK_MISMATCH', `Hunk #${params.hunkIndex} header changed; refresh diff and retry`);
      }
      patchText = hunk.patch;
      hunkHeader = hunk.header;
    }

    const applyRes = await execGitWithStdin(repoCtx.repoRoot, ['apply', '--cached', '--whitespace=nowarn', '-'], patchText);
    if (!applyRes.ok) {
      throw makeError('GIT_APPLY_FAILED', this._redactText(applyRes.stderr));
    }
    return {
      ok: true,
      accepted: true,
      mode: 'hunk',
      relPath,
      hunkIndex: hasHunkIndex ? params.hunkIndex : null,
      hunkHeader
    };
  }

  async reject(params = {}) {
    const repoCtx = await this._resolveRepoContext(params.repoPath);
    const { relPath, absPath } = this._resolveSafeRelPath(repoCtx.repoRoot, params.filePath);
    const scope = params.scope === 'staged' || params.scope === 'head' ? params.scope : 'unstaged';
    const hasHunkIndex = Number.isInteger(params.hunkIndex);
    const reason = typeof params.reason === 'string' ? params.reason.slice(0, 200) : '';

    // Check if untracked
    const stRes = await execGit(repoCtx.repoRoot, ['status', '--porcelain=v1', '-z', '-uall', '--', relPath]);
    const stEntries = stRes.ok ? parsePorcelainStatusZ(stRes.stdout) : [];
    const isUntracked = stEntries.some((e) => e.untracked);

    if (isUntracked) {
      if (!fs.existsSync(absPath)) {
        throw makeError('GIT_HUNK_NOT_FOUND', `Untracked file not found: ${relPath}`);
      }
      const rawBuf = fs.readFileSync(absPath);
      if (rawBuf.length > MAX_UNTRACKED_RECOVERY_BYTES) {
        throw makeError('GIT_RECOVERY_TOO_LARGE', `File exceeds 5MB recovery limit: ${relPath}`);
      }
      const recoveryPoint = this._saveRecoveryPoint(repoCtx, {
        relPath,
        mode: 'file',
        kind: 'untracked',
        scope,
        reason,
        contentBase64: rawBuf.toString('base64'),
        summary: `Revert untracked file ${relPath}`
      });
      fs.rmSync(absPath, { force: true });
      return {
        ok: true,
        reverted: true,
        mode: 'file',
        relPath,
        recoveryPoint
      };
    }

    if (!hasHunkIndex && !params.patch) {
      // Whole tracked file revert
      const diffArgs = scope === 'staged'
        ? ['diff', '--no-ext-diff', '--cached', '--', relPath]
        : (scope === 'head'
          ? ['diff', '--no-ext-diff', repoCtx.headOid ? 'HEAD' : EMPTY_TREE_OID, '--', relPath]
          : ['diff', '--no-ext-diff', '--', relPath]);
      const diffRes = await execGit(repoCtx.repoRoot, diffArgs);
      const forwardPatch = diffRes.ok ? diffRes.stdout.toString('utf8') : '';
      if (!forwardPatch.trim()) {
        throw makeError('GIT_NOTHING_TO_REVERT', `No changes to revert for ${relPath}`);
      }
      const recoveryPoint = this._saveRecoveryPoint(repoCtx, {
        relPath,
        mode: 'file',
        kind: 'patch',
        scope,
        reason,
        forwardPatch,
        summary: `Revert file ${relPath} (${scope})`
      });

      if (scope === 'staged') {
        const resetRes = await execGit(repoCtx.repoRoot, ['reset', '-q', 'HEAD', '--', relPath]);
        if (!resetRes.ok) throw makeError('GIT_COMMAND_FAILED', this._redactText(resetRes.stderr));
      } else if (scope === 'head') {
        const coRes = await execGit(repoCtx.repoRoot, ['checkout', repoCtx.headOid ? 'HEAD' : '--', ...(repoCtx.headOid ? ['--', relPath] : [relPath])]);
        if (!coRes.ok) throw makeError('GIT_COMMAND_FAILED', this._redactText(coRes.stderr));
      } else {
        const coRes = await execGit(repoCtx.repoRoot, ['checkout', '--', relPath]);
        if (!coRes.ok) throw makeError('GIT_COMMAND_FAILED', this._redactText(coRes.stderr));
      }

      return {
        ok: true,
        reverted: true,
        mode: 'file',
        relPath,
        recoveryPoint
      };
    }

    // Hunk-level revert
    let patchText = typeof params.patch === 'string' ? params.patch : '';
    let hunkHeader = params.hunkHeader || null;
    if (hasHunkIndex) {
      const diffData = await this.getDiff({
        repoPath: repoCtx.repoRoot,
        filePath: relPath,
        scope,
        contextLines: 3
      });
      const fileDiff = diffData.files[0];
      if (!fileDiff) {
        throw makeError('GIT_HUNK_NOT_FOUND', `No diff found for ${relPath}`);
      }
      const hunk = fileDiff.hunks[params.hunkIndex];
      if (!hunk) {
        throw makeError('GIT_HUNK_NOT_FOUND', `Hunk #${params.hunkIndex} not found in ${relPath}`);
      }
      if (hunkHeader && hunk.header !== hunkHeader) {
        throw makeError('GIT_HUNK_MISMATCH', `Hunk #${params.hunkIndex} header changed; refresh diff and retry`);
      }
      patchText = hunk.patch;
      hunkHeader = hunk.header;
    }

    const recoveryPoint = this._saveRecoveryPoint(repoCtx, {
      relPath,
      mode: 'hunk',
      kind: 'patch',
      scope,
      hunkIndex: hasHunkIndex ? params.hunkIndex : null,
      hunkHeader,
      reason,
      forwardPatch: patchText,
      summary: `Revert hunk ${hunkHeader || ''} in ${relPath}`.trim()
    });

    const applyArgs = scope === 'staged'
      ? ['apply', '-R', '--index', '--whitespace=nowarn', '-']
      : ['apply', '-R', '--whitespace=nowarn', '-'];
    const applyRes = await execGitWithStdin(repoCtx.repoRoot, applyArgs, patchText);
    if (!applyRes.ok) {
      throw makeError('GIT_APPLY_FAILED', this._redactText(applyRes.stderr));
    }

    return {
      ok: true,
      reverted: true,
      mode: 'hunk',
      relPath,
      hunkIndex: hasHunkIndex ? params.hunkIndex : null,
      hunkHeader,
      recoveryPoint
    };
  }

  async listRecoveryPoints(params = {}) {
    const repoCtx = await this._resolveRepoContext(params.repoPath);
    const dir = this._repoRecoveryDir(repoCtx.repoRoot);
    if (!fs.existsSync(dir)) {
      return { ok: true, ...repoCtx, recoveryPoints: [] };
    }
    const files = fs.readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .sort()
      .reverse();
    const items = [];
    for (const f of files) {
      try {
        const data = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        items.push({
          id: data.id,
          createdAt: data.createdAt,
          restoredAt: data.restoredAt || null,
          relPath: data.relPath,
          mode: data.mode,
          kind: data.kind,
          scope: data.scope,
          hunkHeader: data.hunkHeader || null,
          summary: data.summary || ''
        });
      } catch {}
    }
    return { ok: true, ...repoCtx, recoveryPoints: items };
  }

  async restoreRecoveryPoint(params = {}) {
    const repoCtx = await this._resolveRepoContext(params.repoPath);
    const recoveryId = String(params.recoveryId || '').trim();
    if (!/^[a-zA-Z0-9_-]{4,80}$/.test(recoveryId)) {
      throw makeError('GIT_INVALID_RECOVERY_ID', 'Invalid recoveryId');
    }
    const dir = this._repoRecoveryDir(repoCtx.repoRoot);
    const filePath = path.join(dir, `${recoveryId}.json`);
    if (!fs.existsSync(filePath)) {
      throw makeError('GIT_RECOVERY_NOT_FOUND', `Recovery point not found: ${recoveryId}`);
    }
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const { relPath, absPath } = this._resolveSafeRelPath(repoCtx.repoRoot, data.relPath);

    if (data.kind === 'untracked') {
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, Buffer.from(String(data.contentBase64 || ''), 'base64'));
    } else if (data.kind === 'patch') {
      const applyArgs = data.scope === 'staged'
        ? ['apply', '--index', '--whitespace=nowarn', '-']
        : ['apply', '--whitespace=nowarn', '-'];
      const applyRes = await execGitWithStdin(repoCtx.repoRoot, applyArgs, data.forwardPatch || '');
      if (!applyRes.ok) {
        throw makeError('GIT_APPLY_FAILED', this._redactText(applyRes.stderr));
      }
    } else {
      throw makeError('GIT_RECOVERY_INVALID', `Unsupported recovery kind: ${data.kind}`);
    }

    data.restoredAt = new Date().toISOString();
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });

    return {
      ok: true,
      restored: true,
      recoveryId,
      relPath,
      restoredAt: data.restoredAt
    };
  }

  async listBranches(params = {}) {
    const repoCtx = await this._resolveRepoContext(params.repoPath);
    const includeRemote = Boolean(params.includeRemote);
    const refs = includeRemote ? ['refs/heads', 'refs/remotes'] : ['refs/heads'];
    const fmt = '%(HEAD)%09%(refname:short)%09%(refname)%09%(objectname:short)%09%(upstream:short)%09%(upstream:track)';
    const res = await execGit(repoCtx.repoRoot, ['for-each-ref', `--format=${fmt}`, ...refs]);
    if (!res.ok) {
      throw makeError('GIT_COMMAND_FAILED', this._redactText(res.stderr));
    }
    const lines = res.stdout.toString('utf8').split(/\r?\n/).filter(Boolean);
    const branches = [];
    for (const line of lines) {
      const [headMark, name, fullRef, headOid, upstream, track] = line.split('\t');
      if (!name) continue;
      branches.push({
        name,
        current: headMark === '*',
        headOid: headOid || '',
        upstream: upstream || null,
        track: track || null,
        remote: String(fullRef || '').startsWith('refs/remotes/')
      });
    }
    return {
      ok: true,
      ...repoCtx,
      currentBranch: repoCtx.branch,
      branches
    };
  }

  async createBranch(params = {}) {
    const repoCtx = await this._resolveRepoContext(params.repoPath);
    const branchName = await this._assertValidBranchName(repoCtx.repoRoot, params.branchName, 'branchName');
    const startPoint = params.startPoint ? this._assertSafeRefArg(params.startPoint, 'startPoint') : null;
    const checkout = Boolean(params.checkout);

    const recoveryPoint = this._saveRecoveryPoint(repoCtx, {
      relPath: '.',
      mode: 'branch',
      kind: 'branch-create',
      scope: 'head',
      branchName,
      startPoint,
      summary: `Create branch ${branchName}${checkout ? ' (checkout)' : ''}`
    });

    const args = checkout
      ? ['checkout', '-b', branchName, ...(startPoint ? [startPoint] : [])]
      : ['branch', branchName, ...(startPoint ? [startPoint] : [])];
    const res = await execGit(repoCtx.repoRoot, args);
    if (!res.ok) {
      throw makeError('GIT_COMMAND_FAILED', this._redactText(res.stderr));
    }
    const headRes = await execGit(repoCtx.repoRoot, ['rev-parse', '--verify', branchName]);
    const headOid = headRes.ok ? headRes.stdout.toString('utf8').trim() : repoCtx.headOid;

    return {
      ok: true,
      created: true,
      branch: branchName,
      checkedOut: checkout,
      headOid,
      recoveryPointId: recoveryPoint.id,
      recoveryPoint
    };
  }

  async checkoutBranch(params = {}) {
    const repoCtx = await this._resolveRepoContext(params.repoPath);
    const branchName = await this._assertValidBranchName(repoCtx.repoRoot, params.branchName, 'branchName');
    const create = Boolean(params.create);
    const startPoint = params.startPoint ? this._assertSafeRefArg(params.startPoint, 'startPoint') : null;

    const recoveryPoint = this._saveRecoveryPoint(repoCtx, {
      relPath: '.',
      mode: 'branch',
      kind: 'branch-checkout',
      scope: 'head',
      fromBranch: repoCtx.branch,
      toBranch: branchName,
      summary: `Checkout branch ${branchName} from ${repoCtx.branch}`
    });

    const args = create
      ? ['checkout', '-b', branchName, ...(startPoint ? [startPoint] : [])]
      : ['checkout', branchName];
    const res = await execGit(repoCtx.repoRoot, args);
    if (!res.ok) {
      throw makeError('GIT_COMMAND_FAILED', this._redactText(res.stderr));
    }
    const headRes = await execGit(repoCtx.repoRoot, ['rev-parse', '--verify', 'HEAD']);
    const headOid = headRes.ok ? headRes.stdout.toString('utf8').trim() : repoCtx.headOid;

    return {
      ok: true,
      checkedOut: true,
      branch: branchName,
      previousBranch: repoCtx.branch,
      headOid,
      recoveryPointId: recoveryPoint.id,
      recoveryPoint
    };
  }

  async commit(params = {}) {
    if (params.amend === true || params.noVerify === true) {
      throw makeError('GIT_UNSAFE_OPTION', 'amend and noVerify bypass options are prohibited');
    }
    const repoCtx = await this._resolveRepoContext(params.repoPath);
    const message = typeof params.message === 'string' ? params.message.trim() : '';
    if (!message) {
      throw makeError('GIT_INVALID_COMMIT_MESSAGE', 'Commit message is required');
    }

    const stagedOnly = Boolean(params.stagedOnly);
    const rawPaths = Array.isArray(params.paths) ? params.paths : null;
    let relPaths = null;
    if (rawPaths && rawPaths.length > 0) {
      relPaths = rawPaths.map((p) => this._resolveSafeRelPath(repoCtx.repoRoot, p).relPath);
    }

    const recoveryPoint = this._saveRecoveryPoint(repoCtx, {
      relPath: '.',
      mode: 'commit',
      kind: 'commit',
      scope: stagedOnly ? 'staged' : 'head',
      paths: relPaths,
      summary: `Commit on ${repoCtx.branch}: ${message.slice(0, 80)}`
    });

    if (relPaths) {
      const addRes = await execGit(repoCtx.repoRoot, ['add', '-A', '--', ...relPaths]);
      if (!addRes.ok) {
        throw makeError('GIT_COMMAND_FAILED', this._redactText(addRes.stderr));
      }
      const commitRes = await execGit(repoCtx.repoRoot, ['commit', '-m', message, '--', ...relPaths]);
      if (!commitRes.ok) {
        const errMsg = this._redactText(commitRes.stderr || commitRes.stdout.toString('utf8'));
        const code = /nothing to commit|no changes added/i.test(errMsg) ? 'GIT_NOTHING_TO_COMMIT' : 'GIT_COMMAND_FAILED';
        throw makeError(code, errMsg);
      }
    } else {
      if (!stagedOnly) {
        const addRes = await execGit(repoCtx.repoRoot, ['add', '-A']);
        if (!addRes.ok) {
          throw makeError('GIT_COMMAND_FAILED', this._redactText(addRes.stderr));
        }
      }
      const commitRes = await execGit(repoCtx.repoRoot, ['commit', '-m', message]);
      if (!commitRes.ok) {
        const errMsg = this._redactText(commitRes.stderr || commitRes.stdout.toString('utf8'));
        const code = /nothing to commit|no changes added/i.test(errMsg) ? 'GIT_NOTHING_TO_COMMIT' : 'GIT_COMMAND_FAILED';
        throw makeError(code, errMsg);
      }
    }

    const headRes = await execGit(repoCtx.repoRoot, ['rev-parse', '--verify', 'HEAD']);
    const commitOid = headRes.ok ? headRes.stdout.toString('utf8').trim() : null;

    return {
      ok: true,
      committed: true,
      commitOid,
      branch: repoCtx.branch,
      message,
      recoveryPointId: recoveryPoint.id,
      recoveryPoint
    };
  }

  async push(params = {}, context = {}) {
    const repoCtx = await this._resolveRepoContext(params.repoPath);
    const remote = this._assertSafeRefArg(params.remote || 'origin', 'remote');
    const branch = await this._assertValidBranchName(
      repoCtx.repoRoot,
      params.branch || repoCtx.branch,
      'branch'
    );
    if (branch === 'HEAD') {
      throw makeError('GIT_DETACHED_HEAD', 'Cannot push detached HEAD without an explicit branch');
    }
    const force = Boolean(params.force);
    const forceWithLease = !force && Boolean(params.forceWithLease);
    const setUpstream = Boolean(params.setUpstream);

    const riskLevel = force ? 'critical' : 'high';
    const riskTag = force ? '[FORCE PUSH - HISTORY REWRITE] ' : (forceWithLease ? '[FORCE-WITH-LEASE] ' : '');

    const approval = await this._requireApproval({
      actionType: 'git.push',
      riskLevel,
      title: `${riskTag}Push ${branch} to ${remote}`,
      summary: `${riskTag}Push branch "${branch}" (${repoCtx.headOid ? repoCtx.headOid.slice(0, 7) : 'HEAD'}) to remote "${remote}"`,
      payload: {
        repoRoot: repoCtx.repoRoot,
        remote,
        branch,
        headOid: repoCtx.headOid,
        force,
        forceWithLease,
        setUpstream
      },
      worktreePath: repoCtx.repoRoot,
      sessionId: params.sessionId || null,
      requesterPluginId: context.requesterPluginId || 'host',
      approvalTimeoutMs: params.approvalTimeoutMs
    });

    const recoveryPoint = this._saveRecoveryPoint(repoCtx, {
      relPath: '.',
      mode: 'push',
      kind: 'push',
      scope: 'head',
      remote,
      branch,
      force,
      forceWithLease,
      approvalId: approval.approvalId,
      summary: `Push ${branch} -> ${remote}`
    });

    const args = [];
    if (this.options.allowFileProtocol === true) {
      args.push('-c', 'protocol.file.allow=always');
    }
    args.push('push');
    if (setUpstream) args.push('-u');
    if (force) args.push('--force');
    else if (forceWithLease) args.push('--force-with-lease');
    args.push(remote, branch);

    const pushRes = await execGit(repoCtx.repoRoot, args, { timeoutMs: 60_000 });
    if (!pushRes.ok) {
      throw makeError('GIT_COMMAND_FAILED', this._redactText(pushRes.stderr));
    }

    return {
      ok: true,
      pushed: true,
      remote,
      branch,
      force,
      forceWithLease,
      approvalId: approval.approvalId,
      recoveryPointId: recoveryPoint.id,
      recoveryPoint
    };
  }

  async merge(params = {}, context = {}) {
    const repoCtx = await this._resolveRepoContext(params.repoPath);
    const sourceBranch = this._assertSafeRefArg(params.sourceBranch || params.branch, 'sourceBranch');
    const noFf = Boolean(params.noFf);
    const squash = Boolean(params.squash);
    const abortOnConflict = Boolean(params.abortOnConflict);

    const approval = await this._requireApproval({
      actionType: 'git.merge',
      riskLevel: 'high',
      title: `Merge ${sourceBranch} into ${repoCtx.branch}`,
      summary: `Merge "${sourceBranch}" into current branch "${repoCtx.branch}" at ${repoCtx.repoRoot}`,
      payload: {
        repoRoot: repoCtx.repoRoot,
        sourceBranch,
        targetBranch: repoCtx.branch,
        headOid: repoCtx.headOid,
        noFf,
        squash
      },
      worktreePath: repoCtx.repoRoot,
      sessionId: params.sessionId || null,
      requesterPluginId: context.requesterPluginId || 'host',
      approvalTimeoutMs: params.approvalTimeoutMs
    });

    const recoveryPoint = this._saveRecoveryPoint(repoCtx, {
      relPath: '.',
      mode: 'merge',
      kind: 'merge',
      scope: 'head',
      sourceBranch,
      targetBranch: repoCtx.branch,
      approvalId: approval.approvalId,
      summary: `Merge ${sourceBranch} into ${repoCtx.branch}`
    });

    const args = ['merge', '--no-edit'];
    if (noFf) args.push('--no-ff');
    if (squash) args.push('--squash');
    args.push(sourceBranch);

    const mergeRes = await execGit(repoCtx.repoRoot, args);
    if (!mergeRes.ok) {
      const conflictRes = await execGit(repoCtx.repoRoot, ['diff', '--name-only', '--diff-filter=U', '-z']);
      const conflictFiles = conflictRes.ok
        ? conflictRes.stdout.toString('utf8').split('\0').filter(Boolean)
        : [];
      if (conflictFiles.length > 0) {
        if (abortOnConflict) {
          await execGit(repoCtx.repoRoot, ['merge', '--abort']);
        }
        throw makeError(
          'GIT_MERGE_CONFLICT',
          `Merge conflict merging ${sourceBranch} into ${repoCtx.branch}: ${conflictFiles.join(', ')}`,
          {
            conflicts: conflictFiles,
            sourceBranch,
            targetBranch: repoCtx.branch,
            aborted: abortOnConflict,
            approvalId: approval.approvalId,
            recoveryPointId: recoveryPoint.id
          }
        );
      }
      throw makeError('GIT_COMMAND_FAILED', this._redactText(mergeRes.stderr || mergeRes.stdout.toString('utf8')));
    }

    const headRes = await execGit(repoCtx.repoRoot, ['rev-parse', '--verify', 'HEAD']);
    const headOid = headRes.ok ? headRes.stdout.toString('utf8').trim() : repoCtx.headOid;

    return {
      ok: true,
      merged: true,
      sourceBranch,
      targetBranch: repoCtx.branch,
      headOid,
      approvalId: approval.approvalId,
      recoveryPointId: recoveryPoint.id,
      recoveryPoint
    };
  }

  async listWorktrees(params = {}) {
    const repoCtx = await this._resolveRepoContext(params.repoPath);
    const res = await execGit(repoCtx.repoRoot, ['worktree', 'list', '--porcelain']);
    if (!res.ok) {
      throw makeError('GIT_COMMAND_FAILED', this._redactText(res.stderr));
    }
    const worktrees = parseWorktreePorcelain(res.stdout.toString('utf8'), repoCtx.repoRoot);
    return {
      ok: true,
      ...repoCtx,
      worktrees
    };
  }

  async createWorktree(params = {}) {
    const repoCtx = await this._resolveRepoContext(params.repoPath);
    const targetPath = this._resolveSafeWorktreePath(repoCtx.repoRoot, params.worktreePath);
    if (canonicalKey(targetPath) === canonicalKey(repoCtx.repoRoot)) {
      throw makeError('GIT_FORBIDDEN_PATH', 'worktreePath cannot be the main repository root');
    }

    const detach = Boolean(params.detach);
    const createBranch = Boolean(params.createBranch);
    const branch = params.branch ? await this._assertValidBranchName(repoCtx.repoRoot, params.branch, 'branch') : null;
    const startPoint = params.startPoint ? this._assertSafeRefArg(params.startPoint, 'startPoint') : null;
    if (!branch && !detach) {
      throw makeError('GIT_INVALID_REF', 'branch is required unless detach is true');
    }

    const recoveryPoint = this._saveRecoveryPoint(repoCtx, {
      relPath: '.',
      mode: 'worktree',
      kind: 'worktree-create',
      scope: 'head',
      worktreePath: targetPath,
      branch,
      summary: `Create worktree at ${targetPath}${branch ? ` (${branch})` : ''}`
    });

    const args = ['worktree', 'add'];
    if (detach) {
      args.push('--detach', targetPath, ...(startPoint ? [startPoint] : []));
    } else if (createBranch) {
      args.push('-b', branch, targetPath, ...(startPoint ? [startPoint] : []));
    } else {
      args.push(targetPath, branch);
    }

    const res = await execGit(repoCtx.repoRoot, args);
    if (!res.ok) {
      throw makeError('GIT_COMMAND_FAILED', this._redactText(res.stderr));
    }

    let finalPath = targetPath;
    try {
      finalPath = fs.realpathSync(targetPath);
    } catch {}

    return {
      ok: true,
      created: true,
      worktreePath: finalPath,
      branch,
      recoveryPointId: recoveryPoint.id,
      recoveryPoint
    };
  }

  async removeWorktree(params = {}, context = {}) {
    const repoCtx = await this._resolveRepoContext(params.repoPath);
    const targetPath = this._resolveSafeWorktreePath(repoCtx.repoRoot, params.worktreePath);
    if (canonicalKey(targetPath) === canonicalKey(repoCtx.repoRoot)) {
      throw makeError('GIT_FORBIDDEN_PATH', 'Cannot remove the main repository worktree');
    }

    const listRes = await execGit(repoCtx.repoRoot, ['worktree', 'list', '--porcelain']);
    if (!listRes.ok) {
      throw makeError('GIT_COMMAND_FAILED', this._redactText(listRes.stderr));
    }
    const worktrees = parseWorktreePorcelain(listRes.stdout.toString('utf8'), repoCtx.repoRoot);
    const targetKey = canonicalKey(targetPath);
    const matched = worktrees.find((wt) => wt.canonicalKey === targetKey);
    if (matched && matched.isMain) {
      throw makeError('GIT_FORBIDDEN_PATH', 'Cannot remove the main repository worktree');
    }

    // Probe dirty / unpushed state before requesting approval.
    let uncommittedCount = 0;
    let unpushedCount = 0;
    if (fs.existsSync(targetPath)) {
      const stRes = await execGit(targetPath, ['status', '--porcelain=v1', '-z', '-uall']);
      if (stRes.ok) {
        uncommittedCount = parsePorcelainStatusZ(stRes.stdout).length;
      }
      const unpushedRes = await execGit(targetPath, ['rev-list', '@{u}..HEAD', '--count']);
      if (unpushedRes.ok) {
        unpushedCount = Number.parseInt(unpushedRes.stdout.toString('utf8').trim(), 10) || 0;
      }
    }
    const dirty = uncommittedCount > 0;
    const force = Boolean(params.force);

    if (dirty && !force) {
      throw makeError(
        'GIT_WORKTREE_DIRTY',
        `Worktree has ${uncommittedCount} uncommitted change(s); force confirmation is required`,
        {
          worktreePath: targetPath,
          uncommittedCount,
          unpushedCount
        }
      );
    }

    const warnings = [];
    if (uncommittedCount > 0) warnings.push(`${uncommittedCount} uncommitted change(s)`);
    if (unpushedCount > 0) warnings.push(`${unpushedCount} unpushed commit(s)`);
    const warningNote = warnings.length > 0 ? ` [WARNING: ${warnings.join(', ')}]` : '';

    const approval = await this._requireApproval({
      actionType: 'git.removeWorktree',
      riskLevel: force || dirty ? 'critical' : 'high',
      title: `${force ? '[FORCE] ' : ''}Remove worktree ${path.basename(targetPath)}`,
      summary: `Remove worktree "${targetPath}"${warningNote}`,
      payload: {
        repoRoot: repoCtx.repoRoot,
        worktreePath: targetPath,
        branch: matched?.branch || null,
        force,
        dirty,
        uncommittedCount,
        unpushedCount
      },
      worktreePath: targetPath,
      sessionId: params.sessionId || null,
      requesterPluginId: context.requesterPluginId || 'host',
      approvalTimeoutMs: params.approvalTimeoutMs
    });

    const recoveryPoint = this._saveRecoveryPoint(repoCtx, {
      relPath: '.',
      mode: 'worktree',
      kind: 'worktree-remove',
      scope: 'head',
      worktreePath: targetPath,
      branch: matched?.branch || null,
      force,
      uncommittedCount,
      unpushedCount,
      approvalId: approval.approvalId,
      summary: `Remove worktree ${targetPath}`
    });

    const args = ['worktree', 'remove'];
    if (force) args.push('--force');
    args.push(targetPath);

    const rmRes = await execGit(repoCtx.repoRoot, args);
    if (!rmRes.ok) {
      const errMsg = this._redactText(rmRes.stderr);
      const code = /contains modified or untracked files/i.test(errMsg)
        ? 'GIT_WORKTREE_DIRTY'
        : 'GIT_COMMAND_FAILED';
      throw makeError(code, errMsg, {
        worktreePath: targetPath,
        uncommittedCount,
        unpushedCount
      });
    }

    return {
      ok: true,
      removed: true,
      worktreePath: targetPath,
      force,
      approvalId: approval.approvalId,
      recoveryPointId: recoveryPoint.id,
      recoveryPoint
    };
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
        throw makeError('PERMISSION_DENIED', `PERMISSION_DENIED: ${pluginId} lacks ${capability} for git.${action}`);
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
          errorCode: err?.code || 'GIT_ERROR',
          errorMessage: this._redactText(err?.message || String(err))
        });
        throw err;
      }
    };

    return {
      getStatus: (params) => check('git:read', 'status', params?.repoPath, () => this.getStatus(params)),
      listChanges: (params) => check('git:read', 'changes', params?.repoPath, () => this.listChanges(params)),
      getDiff: (params) => check('git:read', 'diff', params?.filePath || params?.repoPath, () => this.getDiff(params)),
      listRecoveryPoints: (params) => check('git:read', 'listRecoveryPoints', params?.repoPath, () => this.listRecoveryPoints(params)),
      listBranches: (params) => check('git:read', 'listBranches', params?.repoPath, () => this.listBranches(params)),
      listWorktrees: (params) => check('git:read', 'listWorktrees', params?.repoPath, () => this.listWorktrees(params)),
      accept: (params) => check('git:write', 'accept', params?.filePath || params?.repoPath, () => this.accept(params)),
      reject: (params) => check('git:write', 'reject', params?.filePath || params?.repoPath, () => this.reject(params)),
      restoreRecoveryPoint: (params) => check('git:write', 'restoreRecoveryPoint', params?.recoveryId, () => this.restoreRecoveryPoint(params)),
      createBranch: (params) => check('git:write', 'createBranch', params?.branchName || params?.repoPath, () => this.createBranch(params)),
      checkoutBranch: (params) => check('git:write', 'checkoutBranch', params?.branchName || params?.repoPath, () => this.checkoutBranch(params)),
      commit: (params) => check('git:write', 'commit', params?.repoPath, () => this.commit(params)),
      push: (params) => check('git:write', 'push', params?.branch || params?.repoPath, () => this.push(params, { requesterPluginId: pluginId })),
      merge: (params) => check('git:write', 'merge', params?.sourceBranch || params?.repoPath, () => this.merge(params, { requesterPluginId: pluginId })),
      createWorktree: (params) => check('git:write', 'createWorktree', params?.worktreePath || params?.repoPath, () => this.createWorktree(params)),
      removeWorktree: (params) => check('git:write', 'removeWorktree', params?.worktreePath || params?.repoPath, () => this.removeWorktree(params, { requesterPluginId: pluginId }))
    };
  }
}

module.exports = {
  HostGitService,
  parsePorcelainStatusZ,
  parseNumstatZ,
  parseUnifiedDiffText,
  buildSingleHunkPatch
};
