'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile, spawn } = require('node:child_process');
const { getGitRecoveryDir } = require('./paths');
const { createRedactor } = require('./redactor');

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

function makeError(code, message) {
  const err = new Error(message);
  err.code = code;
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
  }

  _redactText(text) {
    return this.redactor.redact(String(text || ''));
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
      accept: (params) => check('git:write', 'accept', params?.filePath || params?.repoPath, () => this.accept(params)),
      reject: (params) => check('git:write', 'reject', params?.filePath || params?.repoPath, () => this.reject(params)),
      restoreRecoveryPoint: (params) => check('git:write', 'restoreRecoveryPoint', params?.recoveryId, () => this.restoreRecoveryPoint(params))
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
