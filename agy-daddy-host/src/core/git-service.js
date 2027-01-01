// @ts-check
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
const { canonicalKey, resolveRealPath } = require('./workspace-org/path-canonicalizer');

const GIT_TIMEOUT_MS = 15_000;
const GIT_WORKTREE_ADD_TIMEOUT_MS = 180_000;
const GIT_WORKTREE_CHECKOUT_TIMEOUT_MS = 300_000;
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

function sanitizeGitErrorOutput(rawText, { killed = false, timedOut = false } = {}) {
  const raw = String(rawText || '');
  const collapsedLines = raw
    .split('\n')
    .map((line) => {
      const segs = line.split('\r').map((s) => s.trim()).filter(Boolean);
      return segs.length > 0 ? segs[segs.length - 1] : '';
    })
    .filter(Boolean);
  const nonProgressLines = collapsedLines.filter(
    (line) => !/^(?:Updating files:|Preparing worktree\b|Checking out files:|Filtering content:)/i.test(line)
  );
  if (killed || timedOut) {
    if (nonProgressLines.length > 0) {
      return `Git command timed out: ${nonProgressLines.join(' | ')}`;
    }
    return 'Git command timed out while preparing worktree files';
  }
  if (nonProgressLines.length > 0) {
    return nonProgressLines.join('\n');
  }
  return collapsedLines.slice(-2).join('\n') || raw.trim();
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
        const killed = Boolean(err.killed || err.signal === 'SIGTERM' || err.signal === 'SIGKILL');
        resolve({
          ok: false,
          code: typeof err.code === 'number' ? err.code : 1,
          killed,
          signal: err.signal || null,
          stdout: outBuf,
          stderr: errText || err.message
        });
        return;
      }
      resolve({ ok: true, code: 0, killed: false, signal: null, stdout: outBuf, stderr: errText });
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
  const err = /** @type {Error & Record<string, any>} */ (new Error(message));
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
    this.getActiveWorktreeSessions = typeof options.getActiveWorktreeSessions === 'function'
      ? options.getActiveWorktreeSessions
      : null;
    this._worktreeChangeListeners = new Set();
    this._preparingWorktrees = new Map();
  }

  getWorktreePrepareState(worktreePath) {
    const key = canonicalKey(worktreePath);
    if (!key) return null;
    const rec = this._preparingWorktrees.get(key);
    if (!rec) return null;
    return {
      worktreePath: rec.worktreePath,
      repoRoot: rec.repoRoot,
      branch: rec.branch,
      status: rec.status,
      percent: rec.percent,
      ...(rec.error ? { error: rec.error } : {}),
      startedAt: rec.startedAt,
      updatedAt: rec.updatedAt
    };
  }

  /**
   * @param {{ repoRoot?: string, worktreePath?: string, branch?: string | null, recoveryPointId?: string | null }} [opts]
   */
  _startBackgroundWorktreeCheckout({ repoRoot, worktreePath, branch = null, recoveryPointId = null } = {}) {
    const key = canonicalKey(worktreePath);
    if (!key) return null;
    const prev = this._preparingWorktrees.get(key);
    if (prev?.child) {
      try { prev.child.kill('SIGKILL'); } catch {}
    }
    const nowIso = new Date().toISOString();
    const entry = {
      worktreePath,
      repoRoot,
      branch,
      recoveryPointId,
      status: 'preparing',
      percent: 0,
      error: null,
      startedAt: nowIso,
      updatedAt: nowIso,
      child: null
    };
    this._preparingWorktrees.set(key, entry);

    const fullArgs = [...SAFE_GIT_GLOBAL_ARGS, '-C', worktreePath, 'checkout', '--progress', '-f', 'HEAD'];
    let child = null;
    try {
      child = spawn('git', fullArgs, {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: buildSanitizedGitEnv()
      });
    } catch (err) {
      const msg = this._redactText(err?.message || String(err));
      entry.status = 'error';
      entry.error = msg;
      entry.updatedAt = new Date().toISOString();
      this._notifyWorktreeChanged({
        action: 'prepare-error',
        repoRoot,
        worktreePath,
        branch,
        preparing: false,
        error: msg
      });
      return entry;
    }
    entry.child = child;

    let stderrBuf = '';
    let lastEmitAt = 0;
    let lastEmitPercent = -1;
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill('SIGKILL'); } catch {}
      const msg = 'Git checkout timed out while preparing worktree files';
      entry.status = 'error';
      entry.error = msg;
      entry.child = null;
      entry.updatedAt = new Date().toISOString();
      this._notifyWorktreeChanged({
        action: 'prepare-error',
        repoRoot,
        worktreePath,
        branch,
        preparing: false,
        error: msg
      });
    }, GIT_WORKTREE_CHECKOUT_TIMEOUT_MS);
    timer.unref?.();

    const maybeEmitProgress = (chunkText) => {
      const matches = Array.from(String(chunkText || '').matchAll(/(?:Updating|Checking out)\s+files:\s*(\d+)%/gi));
      if (matches.length === 0) return;
      const pct = Math.max(0, Math.min(100, Number(matches[matches.length - 1][1])));
      if (!Number.isFinite(pct) || pct === entry.percent) return;
      entry.percent = pct;
      entry.updatedAt = new Date().toISOString();
      const nowMs = Date.now();
      if ((nowMs - lastEmitAt) >= 400 || Math.abs(pct - lastEmitPercent) >= 10 || pct === 100) {
        lastEmitAt = nowMs;
        lastEmitPercent = pct;
        this._notifyWorktreeChanged({
          action: 'prepare-progress',
          repoRoot,
          worktreePath,
          branch,
          preparing: true,
          percent: pct
        });
      }
    };

    child.stderr?.on('data', (chunk) => {
      const txt = String(chunk || '');
      if (stderrBuf.length < 65536) stderrBuf += txt;
      maybeEmitProgress(txt);
    });

    const finish = (ok, errText = '') => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      entry.child = null;
      if (ok) {
        this._preparingWorktrees.delete(key);
        this._notifyWorktreeChanged({
          action: 'prepare-done',
          repoRoot,
          worktreePath,
          branch,
          preparing: false
        });
      } else {
        const cleanMsg = this._redactText(sanitizeGitErrorOutput(errText || stderrBuf));
        entry.status = 'error';
        entry.error = cleanMsg || 'WORKTREE_CHECKOUT_FAILED';
        entry.updatedAt = new Date().toISOString();
        this._notifyWorktreeChanged({
          action: 'prepare-error',
          repoRoot,
          worktreePath,
          branch,
          preparing: false,
          error: entry.error
        });
      }
    };

    child.on('error', (err) => finish(false, err?.message || String(err)));
    child.on('close', (code) => finish(code === 0, stderrBuf));
    return entry;
  }

  setActiveWorktreeSessionChecker(fn) {
    this.getActiveWorktreeSessions = typeof fn === 'function' ? fn : null;
  }

  onWorktreeChanged(fn) {
    if (typeof fn !== 'function') return () => {};
    this._worktreeChangeListeners.add(fn);
    return () => {
      this._worktreeChangeListeners.delete(fn);
    };
  }

  _notifyWorktreeChanged(event) {
    if (this._worktreeChangeListeners.size === 0) return;
    for (const fn of Array.from(this._worktreeChangeListeners)) {
      try {
        fn(event);
      } catch {}
    }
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
      const realBase = resolveRealPath(probe);
      canonicalTarget = tailParts.length > 0 ? path.join(realBase, ...tailParts) : realBase;
    } catch {}
    if (isForbiddenFsPath(canonicalTarget, { homeDir })) {
      throw makeError('GIT_FORBIDDEN_PATH', `worktreePath symlink target is forbidden: ${canonicalTarget}`);
    }
    return canonicalTarget;
  }

  _assertApprovalQueueAvailable() {
    if (!this.approvalQueue || typeof this.approvalQueue.requestAndWait !== 'function') {
      throw makeError(
        'APPROVAL_QUEUE_UNAVAILABLE',
        'ApprovalQueue is required for destructive or remote git write operations'
      );
    }
  }

  async _resolveRefOid(repoRoot, ref) {
    const safeRef = this._assertSafeRefArg(ref, 'ref');
    const res = await execGit(repoRoot, ['rev-parse', '--verify', '--quiet', `${safeRef}^{commit}`]);
    if (!res.ok) return null;
    const oid = res.stdout.toString('utf8').trim();
    return oid || null;
  }

  async _probeRemoteBranchOid(repoRoot, remote, branch) {
    const args = [];
    if (this.options.allowFileProtocol === true) {
      args.push('-c', 'protocol.file.allow=always');
    }
    const targetRef = `refs/heads/${branch}`;
    args.push('ls-remote', '--heads', remote, targetRef);
    const res = await execGit(repoRoot, args, { timeoutMs: 30_000 });
    if (!res.ok) {
      return { probed: false, oid: null, error: this._redactText(res.stderr) };
    }
    const lines = res.stdout.toString('utf8').split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 2 && parts[1] === targetRef) {
        return { probed: true, oid: parts[0] };
      }
    }
    return { probed: true, oid: null };
  }

  async _probeWorktreeState(repoRoot, targetPath) {
    const listRes = await execGit(repoRoot, ['worktree', 'list', '--porcelain']);
    if (!listRes.ok) {
      throw makeError('GIT_COMMAND_FAILED', this._redactText(listRes.stderr));
    }
    const worktrees = parseWorktreePorcelain(listRes.stdout.toString('utf8'), repoRoot);
    const targetKey = canonicalKey(targetPath);
    const matched = worktrees.find((wt) => wt.canonicalKey === targetKey) || null;
    if (!matched) {
      throw makeError('GIT_WORKTREE_NOT_FOUND', `Worktree is not registered: ${targetPath}`, {
        worktreePath: targetPath
      });
    }
    if (matched.isMain) {
      throw makeError('GIT_FORBIDDEN_PATH', 'Cannot remove the main repository worktree');
    }

    let headOid = matched.head || null;
    let branch = matched.branch || null;
    const detached = Boolean(matched.detached);
    let uncommittedCount = 0;
    let unpushedCount = 0;
    let untrackedTotalBytes = 0;
    let untrackedExceedsLimit = false;
    let untrackedOverflowFile = null;
    const hash = crypto.createHash('sha256');
    hash.update(`branch:${branch || ''}\0detached:${detached}\0`);

    if (fs.existsSync(targetPath)) {
      const headRes = await execGit(targetPath, ['rev-parse', '--verify', '--quiet', 'HEAD']);
      if (headRes.ok) {
        headOid = headRes.stdout.toString('utf8').trim() || headOid;
      }
      const brRes = await execGit(targetPath, ['symbolic-ref', '--short', 'HEAD']);
      if (brRes.ok) {
        branch = brRes.stdout.toString('utf8').trim() || branch;
      }
      hash.update(`head:${headOid || ''}\0`);

      const stRes = await execGit(targetPath, ['status', '--porcelain=v1', '-z', '-uall']);
      if (stRes.ok) {
        const entries = parsePorcelainStatusZ(stRes.stdout);
        uncommittedCount = entries.length;
        hash.update('status:');
        hash.update(stRes.stdout);
        hash.update('\0');

        if (entries.length > 0) {
          const diffRes = await execGit(targetPath, ['diff', '--no-ext-diff', headOid ? 'HEAD' : EMPTY_TREE_OID]);
          if (diffRes.ok) {
            hash.update('diff:');
            hash.update(diffRes.stdout);
            hash.update('\0');
          }
          for (const entry of entries) {
            if (!entry.untracked) continue;
            try {
              const absFile = path.resolve(targetPath, entry.relPath);
              const stat = fs.lstatSync(absFile);
              hash.update(`untracked:${entry.relPath}:${stat.size}:${Math.trunc(stat.mtimeMs)}\0`);
              if (stat.isFile()) {
                untrackedTotalBytes += stat.size;
                if (stat.size > MAX_UNTRACKED_RECOVERY_BYTES || untrackedTotalBytes > MAX_UNTRACKED_RECOVERY_BYTES) {
                  untrackedExceedsLimit = true;
                  if (!untrackedOverflowFile) {
                    untrackedOverflowFile = { relPath: entry.relPath, size: stat.size };
                  }
                } else {
                  const fileHash = crypto.createHash('sha256').update(fs.readFileSync(absFile)).digest('hex');
                  hash.update(`content:${fileHash}\0`);
                }
              }
            } catch {}
          }
        }
      }

      const unpushedRes = await execGit(targetPath, ['rev-list', '@{u}..HEAD', '--count']);
      if (unpushedRes.ok) {
        unpushedCount = Number.parseInt(unpushedRes.stdout.toString('utf8').trim(), 10) || 0;
      } else if (headOid) {
        const fallbackRes = await execGit(targetPath, ['rev-list', 'HEAD', '--not', '--remotes', '--count']);
        if (fallbackRes.ok) {
          unpushedCount = Number.parseInt(fallbackRes.stdout.toString('utf8').trim(), 10) || 0;
        }
      }
      hash.update(`unpushed:${unpushedCount}\0`);
    } else {
      hash.update(`head:${headOid || ''}\0missing:true\0`);
    }

    return {
      matched,
      headOid,
      branch,
      detached,
      dirty: uncommittedCount > 0,
      uncommittedCount,
      unpushedCount,
      untrackedTotalBytes,
      untrackedExceedsLimit,
      untrackedOverflowFile,
      stateFingerprint: hash.digest('hex')
    };
  }

  async _captureWorktreeSnapshot(targetPath, headOid) {
    let worktreePatch = '';
    const untrackedFiles = [];
    if (!fs.existsSync(targetPath)) {
      return { worktreePatch, untrackedFiles, untrackedTotalBytes: 0, untrackedTruncated: false };
    }

    const diffRes = await execGit(targetPath, ['diff', '--binary', '--no-ext-diff', headOid ? 'HEAD' : EMPTY_TREE_OID]);
    if (!diffRes.ok) {
      throw makeError(
        'GIT_RECOVERY_SNAPSHOT_FAILED',
        `Failed to capture tracked diff snapshot before removing worktree: ${this._redactText(diffRes.stderr)}`,
        { worktreePath: targetPath }
      );
    }
    worktreePatch = diffRes.stdout.toString('utf8');
    const patchBytes = Buffer.byteLength(worktreePatch, 'utf8');
    if (patchBytes > MAX_UNTRACKED_RECOVERY_BYTES) {
      throw makeError(
        'GIT_RECOVERY_TOO_LARGE',
        `Worktree tracked diff (${patchBytes} bytes) exceeds ${MAX_UNTRACKED_RECOVERY_BYTES}-byte recovery snapshot limit; refusing removal (fail-closed)`,
        {
          worktreePath: targetPath,
          patchBytes,
          maxBytes: MAX_UNTRACKED_RECOVERY_BYTES
        }
      );
    }

    const stRes = await execGit(targetPath, ['status', '--porcelain=v1', '-z', '-uall']);
    if (!stRes.ok) {
      throw makeError(
        'GIT_RECOVERY_SNAPSHOT_FAILED',
        `Failed to inspect untracked files before removing worktree: ${this._redactText(stRes.stderr)}`,
        { worktreePath: targetPath }
      );
    }

    const entries = parsePorcelainStatusZ(stRes.stdout);
    let totalBytes = 0;
    for (const entry of entries) {
      if (!entry.untracked) continue;
      let resolved;
      try {
        resolved = this._resolveSafeRelPath(targetPath, entry.relPath);
      } catch (err) {
        if (err && typeof err.code === 'string' && err.code.startsWith('GIT_')) {
          throw err;
        }
        throw makeError(
          'GIT_RECOVERY_SNAPSHOT_FAILED',
          `Failed to resolve untracked file "${entry.relPath}" for recovery snapshot: ${this._redactText(err?.message || String(err))}`,
          { worktreePath: targetPath, relPath: entry.relPath }
        );
      }
      const { relPath, absPath } = resolved;
      let stat;
      try {
        stat = fs.lstatSync(absPath);
      } catch (err) {
        throw makeError(
          'GIT_RECOVERY_SNAPSHOT_FAILED',
          `Failed to stat untracked file "${relPath}" for recovery snapshot: ${this._redactText(err?.message || String(err))}`,
          { worktreePath: targetPath, relPath }
        );
      }
      if (!stat.isFile()) {
        throw makeError(
          'GIT_RECOVERY_SNAPSHOT_FAILED',
          `Unsupported non-regular untracked entry "${relPath}" cannot be safely snapshotted; refusing removal (fail-closed)`,
          { worktreePath: targetPath, relPath }
        );
      }
      if (stat.size > MAX_UNTRACKED_RECOVERY_BYTES || totalBytes + stat.size > MAX_UNTRACKED_RECOVERY_BYTES) {
        throw makeError(
          'GIT_RECOVERY_TOO_LARGE',
          `Untracked recovery snapshot exceeds ${MAX_UNTRACKED_RECOVERY_BYTES}-byte limit at "${relPath}" (${stat.size} bytes, cumulative ${totalBytes + stat.size} bytes); refusing removal (fail-closed)`,
          {
            worktreePath: targetPath,
            relPath,
            fileSize: stat.size,
            totalBytes: totalBytes + stat.size,
            maxBytes: MAX_UNTRACKED_RECOVERY_BYTES
          }
        );
      }
      let rawBuf;
      try {
        rawBuf = fs.readFileSync(absPath);
      } catch (err) {
        throw makeError(
          'GIT_RECOVERY_SNAPSHOT_FAILED',
          `Failed to read untracked file "${relPath}" for recovery snapshot: ${this._redactText(err?.message || String(err))}`,
          { worktreePath: targetPath, relPath }
        );
      }
      if (rawBuf.length > MAX_UNTRACKED_RECOVERY_BYTES || totalBytes + rawBuf.length > MAX_UNTRACKED_RECOVERY_BYTES) {
        throw makeError(
          'GIT_RECOVERY_TOO_LARGE',
          `Untracked recovery snapshot exceeds ${MAX_UNTRACKED_RECOVERY_BYTES}-byte limit at "${relPath}" (${rawBuf.length} bytes, cumulative ${totalBytes + rawBuf.length} bytes); refusing removal (fail-closed)`,
          {
            worktreePath: targetPath,
            relPath,
            fileSize: rawBuf.length,
            totalBytes: totalBytes + rawBuf.length,
            maxBytes: MAX_UNTRACKED_RECOVERY_BYTES
          }
        );
      }
      totalBytes += rawBuf.length;
      untrackedFiles.push({ relPath, contentBase64: rawBuf.toString('base64') });
    }
    return { worktreePatch, untrackedFiles, untrackedTotalBytes: totalBytes, untrackedTruncated: false };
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
      absInput = resolveRealPath(path.resolve(candidate));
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
    const repoRoot = resolveRealPath(topRes.stdout.toString('utf8').trim());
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
      const realFile = resolveRealPath(resolved);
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
    const hash = crypto.createHash('sha256').update(canonicalKey(repoRoot)).digest('hex').slice(0, 16);
    return path.join(this.recoveryBaseDir, hash);
  }

  _updateRecoveryPoint(repoCtx, id, patch = {}) {
    const filePath = path.join(this._repoRecoveryDir(repoCtx.repoRoot), `${id}.json`);
    if (!fs.existsSync(filePath)) return;
    try {
      const existing = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      const updated = { ...existing, ...patch };
      fs.writeFileSync(filePath, JSON.stringify(updated, null, 2), { encoding: 'utf8', mode: 0o600 });
    } catch {}
  }

  _removeRecoveryPoint(repoCtx, id) {
    const filePath = path.join(this._repoRecoveryDir(repoCtx.repoRoot), `${id}.json`);
    try {
      fs.rmSync(filePath, { force: true });
    } catch {}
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

  async createRecoveryPoint(params = {}) {
    const repoCtx = await this._resolveRepoContext(params.repoPath);
    const summary = typeof params.summary === 'string' && params.summary.trim()
      ? this._redactText(params.summary.trim()).slice(0, 300)
      : `Handoff checkpoint on ${repoCtx.branch || 'HEAD'}`;
    return this._saveRecoveryPoint(repoCtx, {
      relPath: '.',
      mode: 'file',
      kind: 'handoff-checkpoint',
      scope: 'head',
      sessionId: typeof params.sessionId === 'string' ? params.sessionId : null,
      worktreePath: repoCtx.repoRoot,
      summary
    });
  }

  async measureDiffSinceBase(params = {}) {
    const repoCtx = await this._resolveRepoContext(params.repoPath);
    const baseSha = typeof params.baseSha === 'string' && /^[0-9a-f]{7,64}$/i.test(params.baseSha.trim())
      ? params.baseSha.trim()
      : null;

    const filesMap = new Map();
    const upsertFile = (relPath, additions = 0, deletions = 0) => {
      const clean = String(relPath || '').trim();
      if (!clean) return;
      const prev = filesMap.get(clean) || { relPath: clean, additions: 0, deletions: 0 };
      prev.additions += Number(additions) || 0;
      prev.deletions += Number(deletions) || 0;
      filesMap.set(clean, prev);
    };

    if (baseSha && repoCtx.headOid && baseSha !== repoCtx.headOid) {
      const rangeRes = await execGit(repoCtx.repoRoot, ['diff', '--no-ext-diff', '--numstat', '-z', baseSha, repoCtx.headOid]);
      if (rangeRes.ok) {
        const rangeMap = parseNumstatZ(rangeRes.stdout);
        for (const [relPath, stats] of rangeMap.entries()) {
          upsertFile(relPath, stats.additions, stats.deletions);
        }
      }
    }

    const working = await this.listChanges({ repoPath: repoCtx.repoRoot, scope: 'head' });
    for (const f of (working.files || [])) {
      upsertFile(f.relPath, f.additions, f.deletions);
    }

    const changedFiles = Array.from(filesMap.keys());
    let additions = 0;
    let deletions = 0;
    for (const entry of filesMap.values()) {
      additions += entry.additions;
      deletions += entry.deletions;
    }

    return {
      ok: true,
      repoRoot: repoCtx.repoRoot,
      branch: repoCtx.branch,
      baseSha,
      headSha: repoCtx.headOid || null,
      changedFiles,
      diffStat: {
        filesChanged: changedFiles.length,
        additions,
        deletions,
        summary: `${changedFiles.length} file(s) changed, +${additions} -${deletions}`
      }
    };
  }

  async restoreRecoveryPoint(params = {}, context = {}) {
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
    if (data.repoRoot && canonicalKey(data.repoRoot) !== canonicalKey(repoCtx.repoRoot)) {
      throw makeError('GIT_RECOVERY_INVALID', 'Recovery point belongs to a different repository');
    }
    if (data.applied === false) {
      throw makeError('GIT_RECOVERY_INVALID', 'Recovery point corresponds to an operation that did not apply');
    }

    let relPath = '.';
    const extraResult = {};

    if (data.kind === 'untracked') {
      const resolved = this._resolveSafeRelPath(repoCtx.repoRoot, data.relPath);
      relPath = resolved.relPath;
      fs.mkdirSync(path.dirname(resolved.absPath), { recursive: true });
      fs.writeFileSync(resolved.absPath, Buffer.from(String(data.contentBase64 || ''), 'base64'));
    } else if (data.kind === 'patch') {
      const resolved = this._resolveSafeRelPath(repoCtx.repoRoot, data.relPath);
      relPath = resolved.relPath;
      const applyArgs = data.scope === 'staged'
        ? ['apply', '--index', '--whitespace=nowarn', '-']
        : ['apply', '--whitespace=nowarn', '-'];
      const applyRes = await execGitWithStdin(repoCtx.repoRoot, applyArgs, data.forwardPatch || '');
      if (!applyRes.ok) {
        throw makeError('GIT_APPLY_FAILED', this._redactText(applyRes.stderr));
      }
    } else if (data.kind === 'branch-create') {
      const createdBranch = await this._assertValidBranchName(repoCtx.repoRoot, data.branchName, 'branchName');
      const prevBranch = data.previousBranch || data.branch || 'HEAD';
      const prevHeadOid = data.previousHeadOid || data.headOid || null;

      if (repoCtx.branch === createdBranch) {
        const switchArgs = prevBranch && prevBranch !== 'HEAD'
          ? ['checkout', this._assertSafeRefArg(prevBranch, 'previousBranch')]
          : (prevHeadOid ? ['checkout', '--detach', this._assertSafeRefArg(prevHeadOid, 'previousHeadOid')] : null);
        if (!switchArgs) {
          throw makeError('GIT_RECOVERY_CONFLICT', 'Cannot restore branch-create: missing previous branch or HEAD OID');
        }
        const coRes = await execGit(repoCtx.repoRoot, switchArgs);
        if (!coRes.ok) {
          throw makeError('GIT_COMMAND_FAILED', this._redactText(coRes.stderr));
        }
      }

      const currentBranchOid = await this._resolveRefOid(repoCtx.repoRoot, `refs/heads/${createdBranch}`);
      if (currentBranchOid) {
        if (data.createdHeadOid && currentBranchOid !== data.createdHeadOid) {
          throw makeError(
            'GIT_RECOVERY_CONFLICT',
            `Branch "${createdBranch}" has moved since creation; refusing to delete newer commits`,
            { branch: createdBranch, expectedOid: data.createdHeadOid, actualOid: currentBranchOid }
          );
        }
        const delFlag = data.createdHeadOid && currentBranchOid === data.createdHeadOid ? '-D' : '-d';
        const delRes = await execGit(repoCtx.repoRoot, ['branch', delFlag, createdBranch]);
        if (!delRes.ok) {
          throw makeError('GIT_RECOVERY_CONFLICT', this._redactText(delRes.stderr));
        }
      }
      extraResult.branch = prevBranch;
      extraResult.deletedBranch = createdBranch;
    } else if (data.kind === 'branch-checkout') {
      const fromBranch = data.fromBranch || data.branch || 'HEAD';
      const prevHeadOid = data.previousHeadOid || data.headOid || null;
      const toBranch = data.toBranch ? await this._assertValidBranchName(repoCtx.repoRoot, data.toBranch, 'toBranch') : null;

      const switchArgs = fromBranch && fromBranch !== 'HEAD'
        ? ['checkout', this._assertSafeRefArg(fromBranch, 'fromBranch')]
        : (prevHeadOid ? ['checkout', '--detach', this._assertSafeRefArg(prevHeadOid, 'previousHeadOid')] : null);
      if (!switchArgs) {
        throw makeError('GIT_RECOVERY_CONFLICT', 'Cannot restore branch-checkout: missing previous branch or HEAD OID');
      }
      const coRes = await execGit(repoCtx.repoRoot, switchArgs);
      if (!coRes.ok) {
        throw makeError('GIT_COMMAND_FAILED', this._redactText(coRes.stderr));
      }
      if (data.created && toBranch && toBranch !== fromBranch) {
        const currentToOid = await this._resolveRefOid(repoCtx.repoRoot, `refs/heads/${toBranch}`);
        if (currentToOid) {
          if (data.createdHeadOid && currentToOid !== data.createdHeadOid) {
            throw makeError(
              'GIT_RECOVERY_CONFLICT',
              `Branch "${toBranch}" has moved since creation; switched back to "${fromBranch}" but refused to delete "${toBranch}"`
            );
          }
          const delFlag = data.createdHeadOid && currentToOid === data.createdHeadOid ? '-D' : '-d';
          const delRes = await execGit(repoCtx.repoRoot, ['branch', delFlag, toBranch]);
          if (!delRes.ok) {
            throw makeError('GIT_RECOVERY_CONFLICT', this._redactText(delRes.stderr));
          }
        }
      }
      extraResult.branch = fromBranch;
    } else if (data.kind === 'commit') {
      const expectedBranch = data.branch;
      if (expectedBranch && repoCtx.branch !== expectedBranch) {
        throw makeError(
          'GIT_RECOVERY_CONFLICT',
          `Cannot restore commit recovery point: current branch is "${repoCtx.branch}", expected "${expectedBranch}"`
        );
      }
      if (data.commitOid && repoCtx.headOid !== data.commitOid) {
        throw makeError(
          'GIT_RECOVERY_CONFLICT',
          `Cannot restore commit recovery point: HEAD (${repoCtx.headOid}) no longer matches commit (${data.commitOid})`
        );
      }
      const prevHeadOid = data.previousHeadOid !== undefined ? data.previousHeadOid : data.headOid;
      if (prevHeadOid) {
        const resetMode = data.scope === 'staged' ? '--soft' : '--mixed';
        const resetRes = await execGit(repoCtx.repoRoot, ['reset', resetMode, this._assertSafeRefArg(prevHeadOid, 'previousHeadOid')]);
        if (!resetRes.ok) {
          throw makeError('GIT_COMMAND_FAILED', this._redactText(resetRes.stderr));
        }
      } else {
        const delHead = await execGit(repoCtx.repoRoot, ['update-ref', '-d', 'HEAD']);
        if (!delHead.ok) {
          throw makeError('GIT_COMMAND_FAILED', this._redactText(delHead.stderr));
        }
      }
      extraResult.headOid = prevHeadOid || null;
      extraResult.branch = repoCtx.branch;
    } else if (data.kind === 'merge') {
      const prevHeadOid = data.previousHeadOid || data.headOid;
      if (!prevHeadOid) {
        throw makeError('GIT_RECOVERY_INVALID', 'Merge recovery point is missing previousHeadOid');
      }
      const mergeHeadCheck = await execGit(repoCtx.repoRoot, ['rev-parse', '--verify', '--quiet', 'MERGE_HEAD']);
      if (mergeHeadCheck.ok) {
        const abortRes = await execGit(repoCtx.repoRoot, ['merge', '--abort']);
        if (!abortRes.ok) {
          throw makeError('GIT_COMMAND_FAILED', this._redactText(abortRes.stderr));
        }
      } else {
        if (data.targetBranch && repoCtx.branch !== data.targetBranch) {
          throw makeError(
            'GIT_RECOVERY_CONFLICT',
            `Cannot restore merge recovery point: current branch is "${repoCtx.branch}", expected "${data.targetBranch}"`
          );
        }
        if (data.conflicted && data.aborted && repoCtx.headOid === prevHeadOid) {
          // Already aborted back to pre-merge HEAD
        } else if (data.squash) {
          if (repoCtx.headOid !== prevHeadOid) {
            throw makeError(
              'GIT_RECOVERY_CONFLICT',
              `Cannot restore squash merge: HEAD (${repoCtx.headOid}) moved from pre-merge (${prevHeadOid})`
            );
          }
          const resetRes = await execGit(repoCtx.repoRoot, ['reset', '--merge', this._assertSafeRefArg(prevHeadOid, 'previousHeadOid')]);
          if (!resetRes.ok) {
            throw makeError('GIT_COMMAND_FAILED', this._redactText(resetRes.stderr));
          }
        } else {
          if (data.mergedHeadOid && repoCtx.headOid !== data.mergedHeadOid) {
            throw makeError(
              'GIT_RECOVERY_CONFLICT',
              `Cannot restore merge: HEAD (${repoCtx.headOid}) no longer matches merged commit (${data.mergedHeadOid})`
            );
          }
          const resetRes = await execGit(repoCtx.repoRoot, ['reset', '--merge', this._assertSafeRefArg(prevHeadOid, 'previousHeadOid')]);
          if (!resetRes.ok) {
            throw makeError('GIT_COMMAND_FAILED', this._redactText(resetRes.stderr));
          }
        }
      }
      extraResult.headOid = prevHeadOid;
      extraResult.branch = data.targetBranch || repoCtx.branch;
    } else if (data.kind === 'worktree-create') {
      const targetPath = this._resolveSafeWorktreePath(repoCtx.repoRoot, data.worktreePath);
      if (canonicalKey(targetPath) === canonicalKey(repoCtx.repoRoot)) {
        throw makeError('GIT_FORBIDDEN_PATH', 'Cannot remove the main repository worktree');
      }
      const listRes = await execGit(repoCtx.repoRoot, ['worktree', 'list', '--porcelain']);
      if (!listRes.ok) {
        throw makeError('GIT_COMMAND_FAILED', this._redactText(listRes.stderr));
      }
      const worktrees = parseWorktreePorcelain(listRes.stdout.toString('utf8'), repoCtx.repoRoot);
      const matched = worktrees.find((wt) => wt.canonicalKey === canonicalKey(targetPath));
      if (matched) {
        if (matched.isMain) {
          throw makeError('GIT_FORBIDDEN_PATH', 'Cannot remove the main repository worktree');
        }
        if (fs.existsSync(targetPath)) {
          const stRes = await execGit(targetPath, ['status', '--porcelain=v1', '-z', '-uall']);
          if (stRes.ok && parsePorcelainStatusZ(stRes.stdout).length > 0) {
            throw makeError(
              'GIT_WORKTREE_DIRTY',
              `Cannot rollback worktree creation: worktree at ${targetPath} has uncommitted changes`
            );
          }
        }
        const rmRes = await execGit(repoCtx.repoRoot, ['worktree', 'remove', targetPath]);
        if (!rmRes.ok) {
          throw makeError('GIT_COMMAND_FAILED', this._redactText(rmRes.stderr));
        }
      }
      if (data.createdBranch && data.branch) {
        const createdBranch = await this._assertValidBranchName(repoCtx.repoRoot, data.branch, 'branch');
        const currentBrOid = await this._resolveRefOid(repoCtx.repoRoot, `refs/heads/${createdBranch}`);
        if (currentBrOid) {
          if (data.createdHeadOid && currentBrOid !== data.createdHeadOid) {
            throw makeError(
              'GIT_RECOVERY_CONFLICT',
              `Worktree removed, but branch "${createdBranch}" moved since creation; refusing to delete newer commits`
            );
          }
          const delFlag = data.createdHeadOid && currentBrOid === data.createdHeadOid ? '-D' : '-d';
          await execGit(repoCtx.repoRoot, ['branch', delFlag, createdBranch]);
        }
      }
      extraResult.worktreePath = targetPath;
    } else if (data.kind === 'worktree-remove') {
      if (data.untrackedTruncated || data.snapshotIncomplete) {
        throw makeError(
          'GIT_RECOVERY_INVALID',
          'Worktree recovery point snapshot is incomplete/truncated and cannot be safely restored'
        );
      }
      const targetPath = this._resolveSafeWorktreePath(repoCtx.repoRoot, data.worktreePath);
      if (canonicalKey(targetPath) === canonicalKey(repoCtx.repoRoot)) {
        throw makeError('GIT_FORBIDDEN_PATH', 'worktreePath cannot be the main repository root');
      }
      if (fs.existsSync(targetPath)) {
        throw makeError('GIT_RECOVERY_CONFLICT', `Cannot restore removed worktree: path already exists at ${targetPath}`);
      }
      const listRes = await execGit(repoCtx.repoRoot, ['worktree', 'list', '--porcelain']);
      if (!listRes.ok) {
        throw makeError('GIT_COMMAND_FAILED', this._redactText(listRes.stderr));
      }
      const worktrees = parseWorktreePorcelain(listRes.stdout.toString('utf8'), repoCtx.repoRoot);
      const restoreHeadOid = data.worktreeHeadOid || data.headOid;
      const savedBranch = data.branch ? await this._assertValidBranchName(repoCtx.repoRoot, data.branch, 'branch') : null;
      const addArgs = ['worktree', 'add'];
      if (savedBranch && !data.detached) {
        const branchExists = Boolean(await this._resolveRefOid(repoCtx.repoRoot, `refs/heads/${savedBranch}`));
        const checkedOutElsewhere = worktrees.some((wt) => wt.branch === savedBranch);
        if (branchExists && !checkedOutElsewhere) {
          addArgs.push(targetPath, savedBranch);
        } else if (!branchExists && restoreHeadOid) {
          addArgs.push('-b', savedBranch, targetPath, this._assertSafeRefArg(restoreHeadOid, 'headOid'));
        } else if (restoreHeadOid) {
          addArgs.push('--detach', targetPath, this._assertSafeRefArg(restoreHeadOid, 'headOid'));
        } else {
          throw makeError('GIT_RECOVERY_CONFLICT', `Cannot restore worktree for branch "${savedBranch}": branch is checked out elsewhere and no headOid recorded`);
        }
      } else if (restoreHeadOid) {
        addArgs.push('--detach', targetPath, this._assertSafeRefArg(restoreHeadOid, 'headOid'));
      } else {
        throw makeError('GIT_RECOVERY_INVALID', 'Removed worktree recovery point has neither branch nor headOid');
      }
      const addRes = await execGit(repoCtx.repoRoot, addArgs);
      if (!addRes.ok) {
        throw makeError('GIT_COMMAND_FAILED', this._redactText(addRes.stderr));
      }
      if (typeof data.worktreePatch === 'string' && data.worktreePatch.trim()) {
        const applyRes = await execGitWithStdin(targetPath, ['apply', '--whitespace=nowarn', '-'], data.worktreePatch);
        if (!applyRes.ok) {
          throw makeError('GIT_APPLY_FAILED', this._redactText(applyRes.stderr));
        }
      }
      if (Array.isArray(data.untrackedFiles)) {
        for (const item of data.untrackedFiles) {
          if (!item || typeof item.relPath !== 'string') continue;
          const resolvedUntracked = this._resolveSafeRelPath(targetPath, item.relPath);
          fs.mkdirSync(path.dirname(resolvedUntracked.absPath), { recursive: true });
          fs.writeFileSync(resolvedUntracked.absPath, Buffer.from(String(item.contentBase64 || ''), 'base64'));
        }
      }
      extraResult.worktreePath = resolveRealPath(targetPath);
      extraResult.branch = savedBranch;
    } else if (data.kind === 'push') {
      this._assertApprovalQueueAvailable();
      const remote = this._assertSafeRefArg(data.remote, 'remote');
      const branch = await this._assertValidBranchName(repoCtx.repoRoot, data.branch, 'branch');
      const pushedOid = data.pushedHeadOid || data.headOid;
      const remoteBeforeOid = data.remoteBeforeOid || null;
      if (!pushedOid) {
        throw makeError('GIT_RECOVERY_INVALID', 'Push recovery point is missing pushedHeadOid');
      }
      const preProbe = await this._probeRemoteBranchOid(repoCtx.repoRoot, remote, branch);
      if (!preProbe.probed) {
        throw makeError('GIT_COMMAND_FAILED', preProbe.error || `Failed to inspect remote "${remote}" before rollback`);
      }
      if (preProbe.oid !== pushedOid) {
        throw makeError(
          'GIT_RECOVERY_CONFLICT',
          `Remote "${remote}/${branch}" (${preProbe.oid || 'missing'}) no longer matches pushed commit (${pushedOid}); refusing remote rollback`
        );
      }
      const approval = await this._requireApproval({
        actionType: 'git.push.rollback',
        riskLevel: 'critical',
        title: `[REMOTE ROLLBACK] Revert ${remote}/${branch}`,
        summary: remoteBeforeOid
          ? `Rollback remote "${remote}/${branch}" from ${pushedOid.slice(0, 7)} back to ${remoteBeforeOid.slice(0, 7)}`
          : `Delete newly pushed remote branch "${remote}/${branch}" (at ${pushedOid.slice(0, 7)})`,
        payload: {
          repoRoot: repoCtx.repoRoot,
          recoveryId,
          remote,
          branch,
          pushedHeadOid: pushedOid,
          remoteBeforeOid
        },
        worktreePath: repoCtx.repoRoot,
        sessionId: params.sessionId || null,
        requesterPluginId: context.requesterPluginId || 'host',
        approvalTimeoutMs: params.approvalTimeoutMs
      });

      const postProbe = await this._probeRemoteBranchOid(repoCtx.repoRoot, remote, branch);
      if (!postProbe.probed || postProbe.oid !== pushedOid) {
        throw makeError(
          'GIT_APPROVAL_STALE',
          `Remote "${remote}/${branch}" changed while awaiting rollback approval (expected ${pushedOid}, got ${postProbe.oid || 'missing'})`,
          { approvalId: approval.approvalId, expectedRemoteOid: pushedOid, actualRemoteOid: postProbe.oid }
        );
      }

      const pushArgs = [];
      if (this.options.allowFileProtocol === true) {
        pushArgs.push('-c', 'protocol.file.allow=always');
      }
      pushArgs.push('push', `--force-with-lease=refs/heads/${branch}:${pushedOid}`, remote);
      pushArgs.push(remoteBeforeOid ? `${remoteBeforeOid}:refs/heads/${branch}` : `:refs/heads/${branch}`);
      const rbRes = await execGit(repoCtx.repoRoot, pushArgs, { timeoutMs: 60_000 });
      if (!rbRes.ok) {
        throw makeError('GIT_COMMAND_FAILED', this._redactText(rbRes.stderr));
      }
      extraResult.remote = remote;
      extraResult.branch = branch;
      extraResult.remoteOid = remoteBeforeOid;
      extraResult.approvalId = approval.approvalId;
    } else {
      throw makeError('GIT_RECOVERY_INVALID', `Unsupported recovery kind: ${data.kind}`);
    }

    data.restoredAt = new Date().toISOString();
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });

    return {
      ok: true,
      restored: true,
      recoveryId,
      kind: data.kind,
      relPath,
      restoredAt: data.restoredAt,
      ...extraResult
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
      applied: false,
      previousBranch: repoCtx.branch,
      previousHeadOid: repoCtx.headOid,
      branchName,
      checkedOut: checkout,
      startPoint,
      summary: `Create branch ${branchName}${checkout ? ' (checkout)' : ''}`
    });

    const args = checkout
      ? ['checkout', '-b', branchName, ...(startPoint ? [startPoint] : [])]
      : ['branch', branchName, ...(startPoint ? [startPoint] : [])];
    const res = await execGit(repoCtx.repoRoot, args);
    if (!res.ok) {
      this._removeRecoveryPoint(repoCtx, recoveryPoint.id);
      throw makeError('GIT_COMMAND_FAILED', this._redactText(res.stderr));
    }
    const headRes = await execGit(repoCtx.repoRoot, ['rev-parse', '--verify', branchName]);
    const headOid = headRes.ok ? headRes.stdout.toString('utf8').trim() : repoCtx.headOid;
    this._updateRecoveryPoint(repoCtx, recoveryPoint.id, { applied: true, createdHeadOid: headOid });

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
      applied: false,
      fromBranch: repoCtx.branch,
      previousHeadOid: repoCtx.headOid,
      toBranch: branchName,
      created: create,
      summary: `Checkout branch ${branchName} from ${repoCtx.branch}`
    });

    const args = create
      ? ['checkout', '-b', branchName, ...(startPoint ? [startPoint] : [])]
      : ['checkout', branchName];
    const res = await execGit(repoCtx.repoRoot, args);
    if (!res.ok) {
      this._removeRecoveryPoint(repoCtx, recoveryPoint.id);
      throw makeError('GIT_COMMAND_FAILED', this._redactText(res.stderr));
    }
    const headRes = await execGit(repoCtx.repoRoot, ['rev-parse', '--verify', 'HEAD']);
    const headOid = headRes.ok ? headRes.stdout.toString('utf8').trim() : repoCtx.headOid;
    this._updateRecoveryPoint(repoCtx, recoveryPoint.id, {
      applied: true,
      ...(create ? { createdHeadOid: headOid } : {})
    });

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
      applied: false,
      previousHeadOid: repoCtx.headOid,
      paths: relPaths,
      summary: `Commit on ${repoCtx.branch}: ${message.slice(0, 80)}`
    });

    if (relPaths) {
      const addRes = await execGit(repoCtx.repoRoot, ['add', '-A', '--', ...relPaths]);
      if (!addRes.ok) {
        this._removeRecoveryPoint(repoCtx, recoveryPoint.id);
        throw makeError('GIT_COMMAND_FAILED', this._redactText(addRes.stderr));
      }
      const commitRes = await execGit(repoCtx.repoRoot, ['commit', '-m', message, '--', ...relPaths]);
      if (!commitRes.ok) {
        this._removeRecoveryPoint(repoCtx, recoveryPoint.id);
        const errMsg = this._redactText(commitRes.stderr || commitRes.stdout.toString('utf8'));
        const code = /nothing to commit|no changes added/i.test(errMsg) ? 'GIT_NOTHING_TO_COMMIT' : 'GIT_COMMAND_FAILED';
        throw makeError(code, errMsg);
      }
    } else {
      if (!stagedOnly) {
        const addRes = await execGit(repoCtx.repoRoot, ['add', '-A']);
        if (!addRes.ok) {
          this._removeRecoveryPoint(repoCtx, recoveryPoint.id);
          throw makeError('GIT_COMMAND_FAILED', this._redactText(addRes.stderr));
        }
      }
      const commitRes = await execGit(repoCtx.repoRoot, ['commit', '-m', message]);
      if (!commitRes.ok) {
        this._removeRecoveryPoint(repoCtx, recoveryPoint.id);
        const errMsg = this._redactText(commitRes.stderr || commitRes.stdout.toString('utf8'));
        const code = /nothing to commit|no changes added/i.test(errMsg) ? 'GIT_NOTHING_TO_COMMIT' : 'GIT_COMMAND_FAILED';
        throw makeError(code, errMsg);
      }
    }

    const headRes = await execGit(repoCtx.repoRoot, ['rev-parse', '--verify', 'HEAD']);
    const commitOid = headRes.ok ? headRes.stdout.toString('utf8').trim() : null;
    this._updateRecoveryPoint(repoCtx, recoveryPoint.id, { applied: true, commitOid });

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
    this._assertApprovalQueueAvailable();

    const branchRef = `refs/heads/${branch}`;
    const preBranchOid = await this._resolveRefOid(repoCtx.repoRoot, branchRef);
    if (!preBranchOid) {
      throw makeError('GIT_INVALID_REF', `Local branch does not exist: ${branch}`);
    }
    const preRemoteProbe = await this._probeRemoteBranchOid(repoCtx.repoRoot, remote, branch);

    const force = Boolean(params.force);
    const forceWithLease = !force && Boolean(params.forceWithLease);
    const setUpstream = Boolean(params.setUpstream);

    const riskLevel = force ? 'critical' : 'high';
    const riskTag = force ? '[FORCE PUSH - HISTORY REWRITE] ' : (forceWithLease ? '[FORCE-WITH-LEASE] ' : '');

    const approval = await this._requireApproval({
      actionType: 'git.push',
      riskLevel,
      title: `${riskTag}Push ${branch} to ${remote}`,
      summary: `${riskTag}Push branch "${branch}" (${preBranchOid.slice(0, 7)}) to remote "${remote}"`,
      payload: {
        repoRoot: repoCtx.repoRoot,
        remote,
        branch,
        branchOid: preBranchOid,
        headOid: preBranchOid,
        remoteOid: preRemoteProbe.oid,
        force,
        forceWithLease,
        setUpstream
      },
      worktreePath: repoCtx.repoRoot,
      sessionId: params.sessionId || null,
      requesterPluginId: context.requesterPluginId || 'host',
      approvalTimeoutMs: params.approvalTimeoutMs
    });

    // Post-approval TOCTOU re-verification (fail-closed)
    const postCtx = await this._resolveRepoContext(params.repoPath);
    if (canonicalKey(postCtx.repoRoot) !== canonicalKey(repoCtx.repoRoot)) {
      throw makeError('GIT_APPROVAL_STALE', 'Repository root changed while awaiting push approval', {
        approvalId: approval.approvalId
      });
    }
    const postBranchOid = await this._resolveRefOid(repoCtx.repoRoot, branchRef);
    if (!postBranchOid || postBranchOid !== preBranchOid) {
      throw makeError(
        'GIT_APPROVAL_STALE',
        `Branch "${branch}" changed while awaiting push approval (approved ${preBranchOid.slice(0, 7)}, current ${postBranchOid ? postBranchOid.slice(0, 7) : 'missing'})`,
        {
          approvalId: approval.approvalId,
          expectedBranchOid: preBranchOid,
          actualBranchOid: postBranchOid
        }
      );
    }
    if (preRemoteProbe.probed) {
      const postRemoteProbe = await this._probeRemoteBranchOid(repoCtx.repoRoot, remote, branch);
      if (!postRemoteProbe.probed || postRemoteProbe.oid !== preRemoteProbe.oid) {
        throw makeError(
          'GIT_APPROVAL_STALE',
          `Remote "${remote}/${branch}" changed while awaiting push approval`,
          {
            approvalId: approval.approvalId,
            expectedRemoteOid: preRemoteProbe.oid,
            actualRemoteOid: postRemoteProbe.oid
          }
        );
      }
    }

    const recoveryPoint = this._saveRecoveryPoint(postCtx, {
      relPath: '.',
      mode: 'push',
      kind: 'push',
      scope: 'head',
      applied: false,
      remote,
      branch,
      pushedHeadOid: preBranchOid,
      remoteBeforeOid: preRemoteProbe.probed ? preRemoteProbe.oid : null,
      force,
      forceWithLease,
      approvalId: approval.approvalId,
      summary: `Push ${branch} (${preBranchOid.slice(0, 7)}) -> ${remote}`
    });

    const args = [];
    if (this.options.allowFileProtocol === true) {
      args.push('-c', 'protocol.file.allow=always');
    }
    args.push('push');
    if (force) {
      args.push('--force');
    } else if (forceWithLease) {
      if (preRemoteProbe.probed) {
        args.push(`--force-with-lease=${branchRef}:${preRemoteProbe.oid || ''}`);
      } else {
        args.push('--force-with-lease');
      }
    }
    // Pin exact approved commit OID in refspec to prevent last-millisecond ref race
    args.push(remote, `${preBranchOid}:${branchRef}`);

    const pushRes = await execGit(repoCtx.repoRoot, args, { timeoutMs: 60_000 });
    if (!pushRes.ok) {
      this._removeRecoveryPoint(postCtx, recoveryPoint.id);
      throw makeError('GIT_COMMAND_FAILED', this._redactText(pushRes.stderr));
    }

    if (setUpstream) {
      await execGit(repoCtx.repoRoot, ['branch', `--set-upstream-to=${remote}/${branch}`, branch]);
    }
    this._updateRecoveryPoint(postCtx, recoveryPoint.id, { applied: true });

    return {
      ok: true,
      pushed: true,
      remote,
      branch,
      branchOid: preBranchOid,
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
    this._assertApprovalQueueAvailable();

    const preSourceOid = await this._resolveRefOid(repoCtx.repoRoot, sourceBranch);
    if (!preSourceOid) {
      throw makeError('GIT_INVALID_REF', `Source ref does not exist: ${sourceBranch}`);
    }
    const preTargetBranch = repoCtx.branch;
    const preTargetOid = repoCtx.headOid;

    const noFf = Boolean(params.noFf);
    const squash = Boolean(params.squash);
    const abortOnConflict = Boolean(params.abortOnConflict);

    const approval = await this._requireApproval({
      actionType: 'git.merge',
      riskLevel: 'high',
      title: `Merge ${sourceBranch} into ${preTargetBranch}`,
      summary: `Merge "${sourceBranch}" (${preSourceOid.slice(0, 7)}) into "${preTargetBranch}" (${preTargetOid ? preTargetOid.slice(0, 7) : 'unborn'}) at ${repoCtx.repoRoot}`,
      payload: {
        repoRoot: repoCtx.repoRoot,
        sourceBranch,
        sourceOid: preSourceOid,
        targetBranch: preTargetBranch,
        targetOid: preTargetOid,
        headOid: preTargetOid,
        noFf,
        squash
      },
      worktreePath: repoCtx.repoRoot,
      sessionId: params.sessionId || null,
      requesterPluginId: context.requesterPluginId || 'host',
      approvalTimeoutMs: params.approvalTimeoutMs
    });

    // Post-approval TOCTOU re-verification (fail-closed)
    const postCtx = await this._resolveRepoContext(params.repoPath);
    const postSourceOid = await this._resolveRefOid(repoCtx.repoRoot, sourceBranch);
    if (
      canonicalKey(postCtx.repoRoot) !== canonicalKey(repoCtx.repoRoot)
      || postCtx.branch !== preTargetBranch
      || postCtx.headOid !== preTargetOid
      || !postSourceOid
      || postSourceOid !== preSourceOid
    ) {
      throw makeError(
        'GIT_APPROVAL_STALE',
        `Git refs changed while awaiting merge approval (target ${preTargetBranch}@${preTargetOid?.slice(0, 7)} -> ${postCtx.branch}@${postCtx.headOid?.slice(0, 7)}, source ${preSourceOid.slice(0, 7)} -> ${postSourceOid ? postSourceOid.slice(0, 7) : 'missing'})`,
        {
          approvalId: approval.approvalId,
          expected: { targetBranch: preTargetBranch, targetOid: preTargetOid, sourceOid: preSourceOid },
          actual: { targetBranch: postCtx.branch, targetOid: postCtx.headOid, sourceOid: postSourceOid }
        }
      );
    }

    const recoveryPoint = this._saveRecoveryPoint(postCtx, {
      relPath: '.',
      mode: 'merge',
      kind: 'merge',
      scope: 'head',
      applied: false,
      previousHeadOid: preTargetOid,
      sourceBranch,
      sourceOid: preSourceOid,
      targetBranch: preTargetBranch,
      squash,
      approvalId: approval.approvalId,
      summary: `Merge ${sourceBranch} (${preSourceOid.slice(0, 7)}) into ${preTargetBranch}`
    });

    const args = ['merge', '--no-edit'];
    if (noFf) args.push('--no-ff');
    if (squash) args.push('--squash');
    // Pin exact approved source commit OID
    args.push(preSourceOid);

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
        this._updateRecoveryPoint(postCtx, recoveryPoint.id, {
          applied: true,
          conflicted: true,
          aborted: abortOnConflict,
          mergedHeadOid: null
        });
        throw makeError(
          'GIT_MERGE_CONFLICT',
          `Merge conflict merging ${sourceBranch} into ${preTargetBranch}: ${conflictFiles.join(', ')}`,
          {
            conflicts: conflictFiles,
            sourceBranch,
            sourceOid: preSourceOid,
            targetBranch: preTargetBranch,
            aborted: abortOnConflict,
            approvalId: approval.approvalId,
            recoveryPointId: recoveryPoint.id
          }
        );
      }
      this._removeRecoveryPoint(postCtx, recoveryPoint.id);
      throw makeError('GIT_COMMAND_FAILED', this._redactText(mergeRes.stderr || mergeRes.stdout.toString('utf8')));
    }

    const headRes = await execGit(repoCtx.repoRoot, ['rev-parse', '--verify', 'HEAD']);
    const headOid = headRes.ok ? headRes.stdout.toString('utf8').trim() : preTargetOid;
    this._updateRecoveryPoint(postCtx, recoveryPoint.id, { applied: true, mergedHeadOid: headOid });

    return {
      ok: true,
      merged: true,
      sourceBranch,
      sourceOid: preSourceOid,
      targetBranch: preTargetBranch,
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
      applied: false,
      worktreePath: targetPath,
      branch,
      createdBranch: createBranch,
      summary: `Create worktree at ${targetPath}${branch ? ` (${branch})` : ''}`
    });

    const asyncCheckout = Boolean(params.asyncCheckout);
    const args = ['worktree', 'add'];
    if (asyncCheckout) {
      args.push('--no-checkout');
    }
    if (detach) {
      args.push('--detach', targetPath, ...(startPoint ? [startPoint] : []));
    } else if (createBranch) {
      args.push('-b', branch, targetPath, ...(startPoint ? [startPoint] : []));
    } else {
      args.push(targetPath, branch);
    }

    const res = await execGit(repoCtx.repoRoot, args, {
      timeoutMs: asyncCheckout ? 30_000 : GIT_WORKTREE_ADD_TIMEOUT_MS
    });
    if (!res.ok) {
      this._removeRecoveryPoint(repoCtx, recoveryPoint.id);
      const cleanErr = this._redactText(sanitizeGitErrorOutput(res.stderr, { killed: Boolean(res.killed) }));
      throw makeError(res.killed ? 'GIT_TIMEOUT' : 'GIT_COMMAND_FAILED', cleanErr);
    }

    let finalPath = targetPath;
    try {
      finalPath = resolveRealPath(targetPath);
    } catch {}
    const wtHeadOid = branch && createBranch
      ? await this._resolveRefOid(repoCtx.repoRoot, `refs/heads/${branch}`)
      : null;
    this._updateRecoveryPoint(repoCtx, recoveryPoint.id, {
      applied: true,
      worktreePath: finalPath,
      createdHeadOid: wtHeadOid
    });

    if (asyncCheckout) {
      this._startBackgroundWorktreeCheckout({
        repoRoot: repoCtx.repoRoot,
        worktreePath: finalPath,
        branch,
        recoveryPointId: recoveryPoint.id
      });
    }

    this._notifyWorktreeChanged({
      action: 'create',
      repoRoot: repoCtx.repoRoot,
      worktreePath: finalPath,
      branch,
      preparing: asyncCheckout,
      ...(asyncCheckout ? { percent: 0 } : {}),
      recoveryPointId: recoveryPoint.id
    });

    return {
      ok: true,
      created: true,
      preparing: asyncCheckout,
      worktreePath: finalPath,
      branch,
      recoveryPointId: recoveryPoint.id,
      recoveryPoint
    };
  }

  async _findActiveWorktreeSessions(targetPath, params = {}, context = {}) {
    const out = [];
    const seen = new Set();
    const targetKey = canonicalKey(targetPath);
    const pushSession = (s) => {
      if (!s || typeof s !== 'object') return;
      const st = String(s.status || 'running').toLowerCase();
      if (st !== 'running' && st !== 'needs_approval' && st !== 'pending' && st !== 'active') return;
      if (s.worktreePath && canonicalKey(s.worktreePath) !== targetKey) return;
      const sid = String(s.sessionId || s.id || '');
      const dedupeKey = `${sid}:${st}`;
      if (seen.has(dedupeKey)) return;
      seen.add(dedupeKey);
      out.push({
        sessionId: sid || null,
        status: st,
        agentSource: s.agentSource || null
      });
    };

    const explicit = Array.isArray(params.activeSessions)
      ? params.activeSessions
      : (Array.isArray(context.activeSessions) ? context.activeSessions : null);
    if (explicit) {
      for (const s of explicit) pushSession(s);
    }
    if (typeof this.getActiveWorktreeSessions === 'function') {
      const found = await this.getActiveWorktreeSessions(targetPath);
      if (Array.isArray(found)) {
        for (const s of found) pushSession(s);
      }
    }
    return out;
  }

  async removeWorktree(params = {}, context = {}) {
    const repoCtx = await this._resolveRepoContext(params.repoPath);
    const targetPath = this._resolveSafeWorktreePath(repoCtx.repoRoot, params.worktreePath);
    if (canonicalKey(targetPath) === canonicalKey(repoCtx.repoRoot)) {
      throw makeError('GIT_FORBIDDEN_PATH', 'Cannot remove the main repository worktree');
    }

    const prepState = this._preparingWorktrees.get(canonicalKey(targetPath));
    if (prepState?.status === 'preparing') {
      throw makeError(
        'GIT_WORKTREE_PREPARING',
        `Worktree "${targetPath}" is still checking out files in background`,
        { statusCode: 409, worktreePath: targetPath }
      );
    }

    const activeSessions = await this._findActiveWorktreeSessions(targetPath, params, context);
    if (activeSessions.length > 0) {
      throw makeError(
        'GIT_WORKTREE_ACTIVE_SESSION',
        `Worktree "${targetPath}" has ${activeSessions.length} active session(s); stop active sessions before removing`,
        {
          statusCode: 409,
          worktreePath: targetPath,
          activeSessions
        }
      );
    }

    const preState = await this._probeWorktreeState(repoCtx.repoRoot, targetPath);
    const force = Boolean(params.force);

    if (preState.dirty && !force) {
      throw makeError(
        'GIT_WORKTREE_DIRTY',
        `Worktree has ${preState.uncommittedCount} uncommitted change(s); force confirmation is required`,
        {
          worktreePath: targetPath,
          uncommittedCount: preState.uncommittedCount,
          unpushedCount: preState.unpushedCount
        }
      );
    }

    if (preState.untrackedExceedsLimit) {
      const overflow = preState.untrackedOverflowFile || {};
      throw makeError(
        'GIT_RECOVERY_TOO_LARGE',
        `Worktree untracked files (${preState.untrackedTotalBytes} bytes) exceed ${MAX_UNTRACKED_RECOVERY_BYTES}-byte recovery snapshot limit${overflow.relPath ? ` at "${overflow.relPath}"` : ''}; refusing removal (fail-closed)`,
        {
          worktreePath: targetPath,
          relPath: overflow.relPath || null,
          fileSize: overflow.size || null,
          totalBytes: preState.untrackedTotalBytes,
          maxBytes: MAX_UNTRACKED_RECOVERY_BYTES
        }
      );
    }

    this._assertApprovalQueueAvailable();

    const warnings = [];
    if (preState.uncommittedCount > 0) warnings.push(`${preState.uncommittedCount} uncommitted change(s)`);
    if (preState.unpushedCount > 0) warnings.push(`${preState.unpushedCount} unpushed commit(s)`);
    const warningNote = warnings.length > 0 ? ` [WARNING: ${warnings.join(', ')}]` : '';

    const approval = await this._requireApproval({
      actionType: 'git.removeWorktree',
      riskLevel: force || preState.dirty ? 'critical' : 'high',
      title: `${force ? '[FORCE] ' : ''}Remove worktree ${path.basename(targetPath)}`,
      summary: `Remove worktree "${targetPath}" (${preState.headOid ? preState.headOid.slice(0, 7) : 'HEAD'})${warningNote}`,
      payload: {
        repoRoot: repoCtx.repoRoot,
        worktreePath: targetPath,
        branch: preState.branch,
        headOid: preState.headOid,
        force,
        dirty: preState.dirty,
        uncommittedCount: preState.uncommittedCount,
        unpushedCount: preState.unpushedCount,
        stateFingerprint: preState.stateFingerprint
      },
      worktreePath: targetPath,
      sessionId: params.sessionId || null,
      requesterPluginId: context.requesterPluginId || 'host',
      approvalTimeoutMs: params.approvalTimeoutMs
    });

    // Post-approval TOCTOU re-probe (fail-closed)
    const postTargetPath = this._resolveSafeWorktreePath(repoCtx.repoRoot, params.worktreePath);
    if (canonicalKey(postTargetPath) !== canonicalKey(targetPath)) {
      throw makeError('GIT_APPROVAL_STALE', 'Worktree target path changed while awaiting removal approval', {
        approvalId: approval.approvalId
      });
    }
    const postState = await this._probeWorktreeState(repoCtx.repoRoot, postTargetPath);
    if (
      postState.headOid !== preState.headOid
      || postState.branch !== preState.branch
      || postState.dirty !== preState.dirty
      || postState.uncommittedCount !== preState.uncommittedCount
      || postState.unpushedCount !== preState.unpushedCount
      || postState.stateFingerprint !== preState.stateFingerprint
    ) {
      throw makeError(
        'GIT_APPROVAL_STALE',
        `Worktree "${targetPath}" changed while awaiting removal approval; refusing removal (fail-closed)`,
        {
          approvalId: approval.approvalId,
          worktreePath: targetPath,
          expected: {
            headOid: preState.headOid,
            branch: preState.branch,
            dirty: preState.dirty,
            uncommittedCount: preState.uncommittedCount,
            unpushedCount: preState.unpushedCount
          },
          actual: {
            headOid: postState.headOid,
            branch: postState.branch,
            dirty: postState.dirty,
            uncommittedCount: postState.uncommittedCount,
            unpushedCount: postState.unpushedCount
          }
        }
      );
    }

    const snapshot = await this._captureWorktreeSnapshot(postTargetPath, postState.headOid);
    const recoveryPoint = this._saveRecoveryPoint(repoCtx, {
      relPath: '.',
      mode: 'worktree',
      kind: 'worktree-remove',
      scope: 'head',
      applied: false,
      worktreePath: postTargetPath,
      branch: postState.branch,
      detached: postState.detached,
      worktreeHeadOid: postState.headOid,
      worktreePatch: snapshot.worktreePatch,
      untrackedFiles: snapshot.untrackedFiles,
      untrackedTotalBytes: snapshot.untrackedTotalBytes,
      untrackedTruncated: false,
      snapshotIncomplete: false,
      force,
      uncommittedCount: postState.uncommittedCount,
      unpushedCount: postState.unpushedCount,
      approvalId: approval.approvalId,
      summary: `Remove worktree ${postTargetPath}`
    });

    const args = ['worktree', 'remove'];
    if (force) args.push('--force');
    args.push(postTargetPath);

    const rmRes = await execGit(repoCtx.repoRoot, args);
    if (!rmRes.ok) {
      this._removeRecoveryPoint(repoCtx, recoveryPoint.id);
      const errMsg = this._redactText(rmRes.stderr);
      const code = /contains modified or untracked files/i.test(errMsg)
        ? 'GIT_WORKTREE_DIRTY'
        : 'GIT_COMMAND_FAILED';
      throw makeError(code, errMsg, {
        worktreePath: postTargetPath,
        uncommittedCount: postState.uncommittedCount,
        unpushedCount: postState.unpushedCount
      });
    }
    this._updateRecoveryPoint(repoCtx, recoveryPoint.id, { applied: true });

    this._notifyWorktreeChanged({
      action: 'remove',
      repoRoot: repoCtx.repoRoot,
      worktreePath: postTargetPath,
      force,
      approvalId: approval.approvalId,
      recoveryPointId: recoveryPoint.id
    });

    return {
      ok: true,
      removed: true,
      worktreePath: postTargetPath,
      force,
      approvalId: approval.approvalId,
      recoveryPointId: recoveryPoint.id,
      recoveryPoint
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
      restoreRecoveryPoint: (params) => check('git:write', 'restoreRecoveryPoint', params?.recoveryId, () => this.restoreRecoveryPoint(params, { requesterPluginId: pluginId })),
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
  sanitizeGitErrorOutput,
  parsePorcelainStatusZ,
  parseNumstatZ,
  parseUnifiedDiffText,
  buildSingleHunkPatch
};
