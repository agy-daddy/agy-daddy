// @ts-check
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { resolveWorkspaceOrg } = require('./session-org-store');

const workspaceOrg = resolveWorkspaceOrg(null);

const execFileAsync = promisify(execFile);

const DEFAULT_MAX_READ_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_WRITE_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_DIFF_BYTES = 512 * 1024;
const GIT_TIMEOUT_MS = 10_000;
const GIT_MAX_BUFFER = 8 * 1024 * 1024;
const IGNORED_TREE_NAMES = new Set(['.git', 'node_modules']);

// Centralized sensitive-file rules (case-insensitive, applied post-symlink resolution)
const SENSITIVE_BASENAME_PATTERNS = Object.freeze([
  /^\.env(?:\..*)?$/i,
  /^.*\.pem$/i,
  /^.*\.key$/i,
  /^.*\.p12$/i,
  /^.*\.pfx$/i,
  /^id_rsa.*$/i,
  /^id_ed25519.*$/i,
  /^\.npmrc$/i,
  /^\.pypirc$/i,
  /^\.netrc$/i,
  /^\.git-credentials$/i
]);
const SENSITIVE_DIR_NAMES = new Set(['.aws', '.ssh']);
const SENSITIVE_SUBPATH_PATTERNS = Object.freeze([
  /(?:^|\/)\.git\/config$/i,
  /(?:^|\/)\.docker\/config\.json$/i
]);

function isSensitiveWorkspacePath(relPath, { platform = process.platform } = {}) {
  const raw = String(relPath || '');
  const sepNormalized = platform === 'win32' ? raw.replace(/\\/g, '/') : raw;
  const norm = sepNormalized.replace(/^\/+|\/+$/g, '');
  if (!norm) return false;
  const parts = norm.split('/').filter(Boolean);
  if (parts.some((seg) => SENSITIVE_DIR_NAMES.has(seg.toLowerCase()))) {
    return true;
  }
  if (SENSITIVE_SUBPATH_PATTERNS.some((re) => re.test(norm))) {
    return true;
  }
  const base = parts[parts.length - 1] || '';
  return SENSITIVE_BASENAME_PATTERNS.some((re) => re.test(base));
}

function sensitiveBlockedError() {
  return { ok: false, statusCode: 403, error: 'SENSITIVE_FILE_BLOCKED' };
}

const C_ESCAPE_BYTE_MAP = Object.freeze({
  a: 0x07,
  b: 0x08,
  t: 0x09,
  n: 0x0a,
  v: 0x0b,
  f: 0x0c,
  r: 0x0d,
  '"': 0x22,
  '\\': 0x5c
});

function unquoteGitPath(rawPath) {
  const s = String(rawPath || '').replace(/\r$/, '');
  if (!s) return '';
  if (!s.startsWith('"')) {
    return s;
  }
  if (!s.endsWith('"') || s.length < 2) {
    return null;
  }
  const bytes = [];
  for (let i = 1; i < s.length - 1; ) {
    const cp = s.codePointAt(i);
    const ch = String.fromCodePoint(cp);
    const step = cp > 0xffff ? 2 : 1;
    if (ch !== '\\') {
      const chBuf = Buffer.from(ch, 'utf8');
      for (let j = 0; j < chBuf.length; j += 1) bytes.push(chBuf[j]);
      i += step;
      continue;
    }
    if (i + 1 >= s.length - 1) {
      return null;
    }
    const next = s[i + 1];
    if (/[0-7]/.test(next)) {
      const oct = s.slice(i + 1, i + 4);
      if (!/^[0-7]{3}$/.test(oct)) {
        return null;
      }
      bytes.push(Number.parseInt(oct, 8));
      i += 4;
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(C_ESCAPE_BYTE_MAP, next)) {
      bytes.push(C_ESCAPE_BYTE_MAP[next]);
      i += 2;
      continue;
    }
    return null;
  }
  return Buffer.from(bytes).toString('utf8');
}

function normalizeRawGitPath(relPath) {
  const raw = String(relPath || '');
  if (!raw) return '';
  return raw.replace(/^\/+/, '');
}

function stripGitDiffDisplayPrefix(rawPath, expectedPrefix = '') {
  const s = String(rawPath || '');
  if (!s) return '';
  if (expectedPrefix === 'a' || expectedPrefix === 'b') {
    return s.startsWith(`${expectedPrefix}/`) ? s.slice(2).replace(/^\/+/, '') : s.replace(/^\/+/, '');
  }
  if (s.startsWith('a/') || s.startsWith('b/')) {
    return s.slice(2).replace(/^\/+/, '');
  }
  return s.replace(/^\/+/, '');
}

function isSensitiveGitPath(realRoot, relPath) {
  if (relPath === null || relPath === undefined) return false;
  const clean = normalizeRawGitPath(relPath);
  if (!clean) return false;
  if (isSensitiveWorkspacePath(clean)) return true;
  if (realRoot) {
    try {
      const realTarget = workspaceOrg.resolveRealPath(path.join(realRoot, clean));
      if (isInsideDir(realTarget, realRoot)) {
        const realRel = toPosixRel(realRoot, realTarget);
        if (isSensitiveWorkspacePath(realRel)) return true;
      }
    } catch {
      // File may be deleted or staged-only; lexical check above still applies
    }
  }
  return false;
}

function extractPathsFromDiffChunk(chunk) {
  const paths = [];
  const lines = String(chunk || '').split(/\r?\n/);
  const header = lines[0] || '';
  if (!header.startsWith('diff --git ')) {
    return null;
  }
  const rest = header.slice('diff --git '.length);
  const quotedBothMatch = rest.match(/^("(?:\\.|[^"])+")\s+("(?:\\.|[^"])+")$/);
  const quotedLeftMatch = !quotedBothMatch ? rest.match(/^("(?:\\.|[^"])+")\s+(b\/.+)$/) : null;
  const quotedRightMatch = !quotedBothMatch && !quotedLeftMatch ? rest.match(/^(a\/.+?)\s+("(?:\\.|[^"])+")$/) : null;
  if (quotedBothMatch) {
    const p1 = unquoteGitPath(quotedBothMatch[1]);
    const p2 = unquoteGitPath(quotedBothMatch[2]);
    if (p1 === null || p2 === null) return null;
    paths.push(stripGitDiffDisplayPrefix(p1, 'a'), stripGitDiffDisplayPrefix(p2, 'b'));
  } else if (quotedLeftMatch) {
    const p1 = unquoteGitPath(quotedLeftMatch[1]);
    if (p1 === null) return null;
    paths.push(stripGitDiffDisplayPrefix(p1, 'a'), stripGitDiffDisplayPrefix(quotedLeftMatch[2], 'b'));
  } else if (quotedRightMatch) {
    const p2 = unquoteGitPath(quotedRightMatch[2]);
    if (p2 === null) return null;
    paths.push(stripGitDiffDisplayPrefix(quotedRightMatch[1], 'a'), stripGitDiffDisplayPrefix(p2, 'b'));
  } else {
    const mid = (rest.length - 1) / 2;
    if (
      rest.length >= 5 &&
      rest.length % 2 === 1 &&
      rest.startsWith('a/') &&
      rest[mid] === ' ' &&
      rest.slice(mid + 1).startsWith('b/') &&
      rest.slice(2, mid) === rest.slice(mid + 3)
    ) {
      const samePath = normalizeRawGitPath(rest.slice(2, mid));
      paths.push(samePath, samePath);
    } else {
      const splitMatch = rest.match(/^a\/(.+) b\/(.+)$/);
      if (!splitMatch) {
        return null;
      }
      paths.push(normalizeRawGitPath(splitMatch[1]), normalizeRawGitPath(splitMatch[2]));
    }
  }

  const cleanHeaderPath = (rawSlice) => String(rawSlice || '').replace(/\r$/, '').replace(/\t$/, '');

  for (let i = 1; i < Math.min(lines.length, 15); i += 1) {
    const line = lines[i];
    if (line.startsWith('--- ')) {
      const p = unquoteGitPath(cleanHeaderPath(line.slice(4)));
      if (p === null) return null;
      if (p && p !== '/dev/null') paths.push(stripGitDiffDisplayPrefix(p));
    } else if (line.startsWith('+++ ')) {
      const p = unquoteGitPath(cleanHeaderPath(line.slice(4)));
      if (p === null) return null;
      if (p && p !== '/dev/null') paths.push(stripGitDiffDisplayPrefix(p));
    } else if (line.startsWith('rename from ')) {
      const p = unquoteGitPath(cleanHeaderPath(line.slice('rename from '.length)));
      if (p === null) return null;
      if (p) paths.push(normalizeRawGitPath(p));
    } else if (line.startsWith('rename to ')) {
      const p = unquoteGitPath(cleanHeaderPath(line.slice('rename to '.length)));
      if (p === null) return null;
      if (p) paths.push(normalizeRawGitPath(p));
    } else if (line.startsWith('copy from ')) {
      const p = unquoteGitPath(cleanHeaderPath(line.slice('copy from '.length)));
      if (p === null) return null;
      if (p) paths.push(normalizeRawGitPath(p));
    } else if (line.startsWith('copy to ')) {
      const p = unquoteGitPath(cleanHeaderPath(line.slice('copy to '.length)));
      if (p === null) return null;
      if (p) paths.push(normalizeRawGitPath(p));
    } else if (line.startsWith('@@ ')) {
      break;
    }
  }
  const normalized = paths.filter(Boolean);
  return normalized.length > 0 ? normalized : null;
}

function parseGitRawZPaths(rawOut) {
  const entries = [];
  if (!rawOut) return entries;
  const tokens = rawOut.split('\0');
  let i = 0;
  while (i < tokens.length) {
    const meta = tokens[i];
    i += 1;
    if (!meta) continue;
    // Standard format: ":<m1> <m2> <h1> <h2> <status>" followed by 1 path (or 2 for R*/C*)
    if (!meta.startsWith(':')) continue;
    const statusField = meta.trim().split(/\s+/).pop() || '';
    const code = statusField[0] || '';
    if (code === 'R' || code === 'C') {
      const oldPath = tokens[i] || '';
      const newPath = tokens[i + 1] || '';
      i += 2;
      entries.push([oldPath, newPath].filter(Boolean));
    } else {
      const filePath = tokens[i] || '';
      i += 1;
      if (filePath) entries.push([filePath]);
    }
  }
  return entries;
}

function filterSensitiveGitDiff(realRoot, diffText, { knownSafePaths = null, knownSensitivePaths = null, requireKnownSafePaths = false } = {}) {
  const raw = String(diffText || '');
  if (!raw) return '';
  if (requireKnownSafePaths && (!(knownSafePaths instanceof Set) || knownSafePaths.size === 0)) {
    return '';
  }
  const chunks = raw.split(/(?=^diff --git )/m);
  const kept = [];
  for (const chunk of chunks) {
    if (!chunk) continue;
    if (!chunk.startsWith('diff --git ')) {
      // Fail closed: reject unrecognized non-diff header patch fragments
      continue;
    }
    const chunkPaths = extractPathsFromDiffChunk(chunk);
    if (!chunkPaths || chunkPaths.length === 0) {
      // Fail closed: reject chunks whose paths cannot be reliably parsed
      continue;
    }
    if (chunkPaths.some((p) => (knownSensitivePaths && knownSensitivePaths.has(p)) || isSensitiveGitPath(realRoot, p))) {
      continue;
    }
    if (knownSafePaths instanceof Set) {
      if (knownSafePaths.size === 0 || chunkPaths.some((p) => !knownSafePaths.has(p))) {
        // Fail closed if safe set is empty or any header path is missing from verified NUL-separated safe path list
        continue;
      }
    }
    kept.push(chunk);
  }
  return kept.join('');
}

const MIME_BY_EXT = Object.freeze({
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.json': 'application/json',
  '.txt': 'text/plain',
  '.log': 'text/plain',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.cjs': 'text/javascript',
  '.ts': 'text/typescript',
  '.tsx': 'text/typescript',
  '.jsx': 'text/javascript',
  '.yml': 'text/yaml',
  '.yaml': 'text/yaml',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
});

function outsideError() {
  return { ok: false, statusCode: 403, error: 'PATH_OUTSIDE_WORKSPACE' };
}

function isInsideDir(targetPath, baseDir) {
  return workspaceOrg.isSameOrInside(targetPath, baseDir);
}

function toPosixRel(baseDir, targetPath) {
  const rel = path.relative(baseDir, targetPath);
  return rel ? rel.split(path.sep).join('/') : '';
}

function guessMime(fileName) {
  const ext = path.extname(String(fileName || '')).toLowerCase();
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

function findDeepestExistingAncestor(targetPath) {
  let current = path.dirname(targetPath);
  while (true) {
    try {
      fs.lstatSync(current);
      return current;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return current;
      current = parent;
    }
  }
}

function resolveRealRoots(roots) {
  const resolved = [];
  if (!Array.isArray(roots)) return resolved;
  for (const r of roots) {
    if (typeof r !== 'string' || !r || r.includes('\0')) continue;
    try {
      const real = workspaceOrg.resolveRealPath(r);
      if (!resolved.includes(real)) resolved.push(real);
    } catch {
      // Ignore non-existent roots
    }
  }
  return resolved;
}

/**
 * Resolves a path strictly inside `realBase` (and optionally `allowedRealRoots`),
 * blocking lexical traversal, out-of-root absolute paths, and symlink/dangling-symlink escapes.
 */
/** @param {{ realBase: any, allowedRealRoots?: any, relPath?: string, mustExist?: boolean, forWrite?: boolean }} opts */
function resolveWithinBase({ realBase, allowedRealRoots, relPath = '', mustExist = true, forWrite = false }) {
  if (typeof relPath !== 'string' || relPath.includes('\0')) {
    return { ok: false, statusCode: 400, error: 'INVALID_PATH' };
  }

  const candidate = path.resolve(realBase, relPath);
  if (!isInsideDir(candidate, realBase)) {
    return outsideError();
  }

  let lstat = null;
  try {
    lstat = fs.lstatSync(candidate);
  } catch (err) {
    if (err && err.code !== 'ENOENT') {
      return { ok: false, statusCode: 400, error: 'INVALID_PATH' };
    }
  }

  if (lstat) {
    try {
      const realTarget = workspaceOrg.resolveRealPath(candidate);
      if (!isInsideDir(realTarget, realBase)) return outsideError();
      if (allowedRealRoots && !allowedRealRoots.some((r) => isInsideDir(realTarget, r))) {
        return outsideError();
      }
      return { ok: true, realTarget, exists: true, lstat };
    } catch (err) {
      if (lstat.isSymbolicLink()) {
        // Dangling symlink: inspect link target to ensure escaping symlinks return 403.
        try {
          const rawLink = fs.readlinkSync(candidate);
          const resolvedLink = path.resolve(path.dirname(candidate), rawLink);
          if (!isInsideDir(resolvedLink, realBase)) return outsideError();
          const linkAncestor = workspaceOrg.resolveRealPath(findDeepestExistingAncestor(resolvedLink));
          if (!isInsideDir(linkAncestor, realBase)) return outsideError();
        } catch {
          return outsideError();
        }
        if (forWrite) return outsideError();
        return { ok: false, statusCode: 404, error: 'FILE_NOT_FOUND' };
      }
      if (err && err.code === 'ENOENT') {
        return { ok: false, statusCode: 404, error: 'FILE_NOT_FOUND' };
      }
      return outsideError();
    }
  }

  let realAncestor;
  const ancestor = findDeepestExistingAncestor(candidate);
  try {
    realAncestor = workspaceOrg.resolveRealPath(ancestor);
  } catch {
    return outsideError();
  }

  if (!isInsideDir(realAncestor, realBase)) return outsideError();
  if (allowedRealRoots && !allowedRealRoots.some((r) => isInsideDir(realAncestor, r))) {
    return outsideError();
  }

  if (mustExist) {
    return { ok: false, statusCode: 404, error: 'FILE_NOT_FOUND' };
  }

  const realTarget = path.join(realAncestor, path.relative(ancestor, candidate));
  if (!isInsideDir(realTarget, realBase)) return outsideError();
  return { ok: true, realTarget, exists: false, lstat: null };
}

function readBoundedFile(filePath, limit, { binary = false } = {}) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const stat = fs.fstatSync(fd);
    if (stat.isDirectory()) {
      return { ok: false, statusCode: 400, error: 'IS_A_DIRECTORY' };
    }
    const size = stat.size;
    const bytesToRead = Math.min(size, limit);
    const buf = Buffer.allocUnsafe(bytesToRead);
    let totalRead = 0;
    while (totalRead < bytesToRead) {
      const n = fs.readSync(fd, buf, totalRead, bytesToRead - totalRead, totalRead);
      if (n === 0) break;
      totalRead += n;
    }
    const slice = buf.subarray(0, totalRead);
    return {
      ok: true,
      size,
      truncated: size > limit,
      content: binary ? slice : slice.toString('utf8')
    };
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { ok: false, statusCode: 404, error: 'FILE_NOT_FOUND' };
    }
    return { ok: false, statusCode: 500, error: err && err.message ? err.message : 'READ_FAILED' };
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close errors
      }
    }
  }
}

function compareTreeNodes(a, b) {
  if (a.type !== b.type) {
    return a.type === 'directory' ? -1 : 1;
  }
  return a.name.localeCompare(b.name);
}

function buildTreeEntries({ dirPath, realRoot, remainingDepth, visitedRealDirs }) {
  if (remainingDepth <= 0) return [];

  let dirents;
  try {
    dirents = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }

  const nodes = [];
  for (const ent of dirents) {
    if (IGNORED_TREE_NAMES.has(ent.name)) continue;

    const fullPath = path.join(dirPath, ent.name);
    let entryRealPath = fullPath;
    let isDir = ent.isDirectory();
    let isFile = ent.isFile();
    let size;

    if (ent.isSymbolicLink()) {
      try {
        entryRealPath = workspaceOrg.resolveRealPath(fullPath);
        if (!isInsideDir(entryRealPath, realRoot)) continue;
        const st = fs.statSync(entryRealPath);
        isDir = st.isDirectory();
        isFile = st.isFile();
        size = st.size;
      } catch {
        continue;
      }
    } else if (isFile) {
      try {
        size = fs.statSync(fullPath).size;
      } catch {
        continue;
      }
    }

    if (!isDir && !isFile) continue;

    const relPath = toPosixRel(realRoot, fullPath);
    const realRelPath = toPosixRel(realRoot, entryRealPath);
    if (isSensitiveWorkspacePath(relPath) || isSensitiveWorkspacePath(realRelPath)) {
      continue;
    }
    if (isDir) {
      const node = { name: ent.name, path: relPath, type: 'directory' };
      if (remainingDepth > 1 && !visitedRealDirs.has(entryRealPath)) {
        visitedRealDirs.add(entryRealPath);
        node.children = buildTreeEntries({
          dirPath: entryRealPath,
          realRoot,
          remainingDepth: remainingDepth - 1,
          visitedRealDirs
        });
      }
      nodes.push(node);
    } else {
      nodes.push({ name: ent.name, path: relPath, type: 'file', size });
    }
  }

  nodes.sort(compareTreeNodes);
  return nodes;
}

async function runGit(cwd, args) {
  try {
    const { stdout, stderr } = await execFileAsync('git', ['-C', cwd, ...args], {
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: GIT_MAX_BUFFER,
      encoding: 'utf8'
    });
    return { ok: true, stdout: stdout || '', stderr: stderr || '' };
  } catch (err) {
    return {
      ok: false,
      stdout: (err && err.stdout) || '',
      stderr: (err && err.stderr) || '',
      error: err
    };
  }
}

function mapPorcelainStatus(xy) {
  if (xy === '??') return 'untracked';
  if (xy.includes('R')) return 'renamed';
  if (xy.includes('A')) return 'added';
  if (xy.includes('D')) return 'deleted';
  return 'modified';
}

function parseGitFiles(statusOut, numstatOut) {
  const numstatByPath = new Map();
  if (numstatOut) {
    const numTokens = numstatOut.split('\0');
    for (let i = 0; i < numTokens.length; i += 1) {
      const rec = numTokens[i];
      if (!rec) continue;
      const parts = rec.split('\t');
      if (parts.length < 3) continue;
      const additions = parts[0] === '-' ? 0 : Number.parseInt(parts[0], 10) || 0;
      const deletions = parts[1] === '-' ? 0 : Number.parseInt(parts[1], 10) || 0;
      let filePath = parts.slice(2).join('\t');
      let origPath = '';
      // In `git diff --numstat -z`, renames emit `<add>\t<del>\t\0<oldPath>\0<newPath>\0`
      if (filePath === '' && i + 2 < numTokens.length) {
        origPath = numTokens[i + 1] || '';
        filePath = numTokens[i + 2] || '';
        i += 2;
      }
      if (filePath) {
        numstatByPath.set(filePath, { additions, deletions, origPath });
      }
    }
  }

  const files = [];
  const seen = new Set();
  if (statusOut) {
    const tokens = statusOut.split('\0');
    for (let i = 0; i < tokens.length; i++) {
      const entry = tokens[i];
      if (!entry || entry.length < 4) continue;
      const xy = entry.slice(0, 2);
      const filePath = entry.slice(3);
      let origPath = '';
      if (xy.includes('R') || xy.includes('C')) {
        origPath = tokens[i + 1] || '';
        i += 1;
      }
      const stats = numstatByPath.get(filePath) || { additions: 0, deletions: 0 };
      const item = {
        path: filePath,
        status: mapPorcelainStatus(xy),
        additions: stats.additions,
        deletions: stats.deletions,
        staged: xy[0] !== ' ' && xy[0] !== '?'
      };
      if (origPath || stats.origPath) {
        item.origPath = origPath || stats.origPath;
      }
      files.push(item);
      seen.add(filePath);
    }
  }

  for (const [filePath, stats] of numstatByPath.entries()) {
    if (seen.has(filePath)) continue;
    const item = {
      path: filePath,
      status: stats.origPath ? 'renamed' : 'modified',
      additions: stats.additions,
      deletions: stats.deletions,
      staged: false
    };
    if (stats.origPath) item.origPath = stats.origPath;
    files.push(item);
  }

  return files;
}

function validateSafeGitArg(value, errorCode = 'INVALID_PATH') {
  if (typeof value !== 'string') {
    return { ok: false, statusCode: 400, error: errorCode };
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes('\0') || trimmed.startsWith('-')) {
    return { ok: false, statusCode: 400, error: errorCode };
  }
  return { ok: true, value: trimmed };
}

function validateSafeRefToken(value, errorCode = 'INVALID_GIT_REF') {
  const base = validateSafeGitArg(value, errorCode);
  if (!base.ok) return base;
  if (/[\s~^:?*\[\\]/.test(base.value) || base.value.includes('..')) {
    return { ok: false, statusCode: 400, error: errorCode };
  }
  return base;
}

/**
 * Creates a self-contained L1 offline filesystem, Git/Worktree, and Artifacts service.
 */
function createMobileWorkspaceService({
  getAllowedRoots = null,
  allowedRoots = [],
  brainDir = path.join(os.homedir(), '.gemini', 'antigravity', 'brain'),
  brainDirs = null,
  maxReadBytes = DEFAULT_MAX_READ_BYTES,
  maxWriteBytes = DEFAULT_MAX_WRITE_BYTES,
  maxDiffBytes = DEFAULT_MAX_DIFF_BYTES,
  worktreeDiscovery = null,
  hasRunningSessionInPath = null,
  hostGit = null
} = {}) {
  const candidateBrainDirs = Array.isArray(brainDirs) && brainDirs.length > 0
    ? brainDirs.map((d) => String(d || '').trim()).filter(Boolean)
    : [brainDir];
  const defaultReadLimit = Number.isFinite(Number(maxReadBytes)) && Number(maxReadBytes) >= 0
    ? Math.floor(Number(maxReadBytes))
    : DEFAULT_MAX_READ_BYTES;
  const defaultWriteLimit = Number.isFinite(Number(maxWriteBytes)) && Number(maxWriteBytes) >= 0
    ? Math.floor(Number(maxWriteBytes))
    : DEFAULT_MAX_WRITE_BYTES;
  const defaultDiffLimit = Number.isFinite(Number(maxDiffBytes)) && Number(maxDiffBytes) >= 0
    ? Math.floor(Number(maxDiffBytes))
    : DEFAULT_MAX_DIFF_BYTES;

  function currentAllowedRealRoots() {
    const raw = typeof getAllowedRoots === 'function' ? getAllowedRoots() : allowedRoots;
    return resolveRealRoots(raw);
  }

  function resolveRootOnly(root) {
    if (typeof root !== 'string' || !root || root.includes('\0')) {
      return { ok: false, statusCode: 400, error: 'INVALID_ROOT' };
    }
    const allowedRealRoots = currentAllowedRealRoots();
    if (allowedRealRoots.length === 0) {
      return outsideError();
    }

    let realRoot;
    try {
      realRoot = workspaceOrg.resolveRealPath(root);
    } catch {
      return outsideError();
    }

    if (!allowedRealRoots.some((allowed) => isInsideDir(realRoot, allowed))) {
      return outsideError();
    }

    let rootStat;
    try {
      rootStat = fs.statSync(realRoot);
    } catch {
      return outsideError();
    }
    if (!rootStat.isDirectory()) {
      return { ok: false, statusCode: 400, error: 'ROOT_NOT_DIRECTORY' };
    }

    return { ok: true, realRoot, allowedRealRoots };
  }

  function resolveRootAndTarget({ root, relPath = '', mustExist = true, forWrite = false }) {
    const rootRes = resolveRootOnly(root);
    if (!rootRes.ok) return rootRes;

    const resolved = resolveWithinBase({
      realBase: rootRes.realRoot,
      allowedRealRoots: rootRes.allowedRealRoots,
      relPath: relPath == null ? '' : relPath,
      mustExist,
      forWrite
    });
    if (!resolved.ok) return resolved;

    return {
      ok: true,
      realRoot: rootRes.realRoot,
      allowedRealRoots: rootRes.allowedRealRoots,
      realTarget: resolved.realTarget,
      exists: resolved.exists,
      lstat: resolved.lstat
    };
  }

  function listRoots() {
    const realRoots = currentAllowedRealRoots();
    const roots = [];
    for (const realRoot of realRoots) {
      try {
        const st = fs.statSync(realRoot);
        if (!st.isDirectory()) continue;
        let isGitRepo = false;
        try {
          isGitRepo = fs.existsSync(path.join(realRoot, '.git'));
        } catch {
          isGitRepo = false;
        }
        roots.push({
          path: realRoot,
          name: path.basename(realRoot) || realRoot,
          isGitRepo
        });
      } catch {
        // Ignore inaccessible roots
      }
    }
    return { ok: true, roots };
  }

  /** @param {Record<string, any>} [opts] */
  function listTree({ root, path: relPath = '', depth = 2 } = {}) {
    const resolved = resolveRootAndTarget({ root, relPath, mustExist: true });
    if (!resolved.ok) return resolved;

    const targetRel = toPosixRel(resolved.realRoot, resolved.realTarget);
    if (isSensitiveWorkspacePath(relPath) || isSensitiveWorkspacePath(targetRel)) {
      return sensitiveBlockedError();
    }

    try {
      if (!fs.statSync(resolved.realTarget).isDirectory()) {
        return { ok: false, statusCode: 400, error: 'NOT_A_DIRECTORY' };
      }
    } catch {
      return { ok: false, statusCode: 404, error: 'FILE_NOT_FOUND' };
    }

    const maxDepth = Number.isFinite(Number(depth))
      ? Math.max(0, Math.min(20, Math.floor(Number(depth))))
      : 2;

    const visitedRealDirs = new Set([resolved.realTarget]);
    const entries = buildTreeEntries({
      dirPath: resolved.realTarget,
      realRoot: resolved.realRoot,
      remainingDepth: maxDepth,
      visitedRealDirs
    });

    return {
      ok: true,
      root: resolved.realRoot,
      path: toPosixRel(resolved.realRoot, resolved.realTarget),
      entries
    };
  }

  /** @param {Record<string, any>} [opts] */
  function readFile({ root, path: relPath, maxBytes } = {}) {
    if (typeof relPath !== 'string' || !relPath) {
      return { ok: false, statusCode: 400, error: 'INVALID_PATH' };
    }
    const resolved = resolveRootAndTarget({ root, relPath, mustExist: true });
    if (!resolved.ok) return resolved;

    const targetRel = toPosixRel(resolved.realRoot, resolved.realTarget);
    if (isSensitiveWorkspacePath(relPath) || isSensitiveWorkspacePath(targetRel)) {
      return sensitiveBlockedError();
    }

    const limit = Number.isFinite(Number(maxBytes)) && Number(maxBytes) >= 0
      ? Math.floor(Number(maxBytes))
      : defaultReadLimit;

    const readRes = readBoundedFile(resolved.realTarget, limit);
    if (!readRes.ok) return readRes;

    return {
      ok: true,
      path: toPosixRel(resolved.realRoot, resolved.realTarget),
      size: readRes.size,
      truncated: readRes.truncated,
      content: readRes.content
    };
  }

  /** @param {Record<string, any>} [opts] */
  function prepareWriteTarget({ root, path: relPath, content } = {}) {
    if (typeof relPath !== 'string' || !relPath) {
      return { ok: false, statusCode: 400, error: 'INVALID_PATH' };
    }

    let buf;
    if (typeof content === 'string') {
      buf = Buffer.from(content, 'utf8');
    } else if (Buffer.isBuffer(content)) {
      buf = content;
    } else {
      return { ok: false, statusCode: 400, error: 'INVALID_CONTENT' };
    }

    if (buf.byteLength > defaultWriteLimit) {
      return { ok: false, statusCode: 413, error: 'PAYLOAD_TOO_LARGE' };
    }

    const resolved = resolveRootAndTarget({ root, relPath, mustExist: false, forWrite: true });
    if (!resolved.ok) return resolved;

    const targetRel = toPosixRel(resolved.realRoot, resolved.realTarget);
    if (isSensitiveWorkspacePath(relPath) || isSensitiveWorkspacePath(targetRel)) {
      return sensitiveBlockedError();
    }

    if (resolved.exists && resolved.lstat && resolved.lstat.isDirectory()) {
      return { ok: false, statusCode: 400, error: 'IS_A_DIRECTORY' };
    }

    return {
      ok: true,
      realRoot: resolved.realRoot,
      realTarget: resolved.realTarget,
      relPath: toPosixRel(resolved.realRoot, resolved.realTarget),
      contentBuf: buf,
      bytes: buf.byteLength
    };
  }

  /** @param {Record<string, any>} [opts] */
  function writeFile({ root, path: relPath, content } = {}) {
    const prep = prepareWriteTarget({ root, path: relPath, content });
    if (!prep.ok) return prep;

    const buf = prep.contentBuf;
    const targetDir = path.dirname(prep.realTarget);
    fs.mkdirSync(targetDir, { recursive: true });

    let realParent;
    try {
      realParent = workspaceOrg.resolveRealPath(targetDir);
    } catch {
      return outsideError();
    }
    if (!isInsideDir(realParent, prep.realRoot)) {
      return outsideError();
    }

    const finalTarget = path.join(realParent, path.basename(prep.realTarget));
    if (isSensitiveWorkspacePath(toPosixRel(prep.realRoot, finalTarget))) {
      return sensitiveBlockedError();
    }
    const tmpPath = path.join(
      realParent,
      `.agy-tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`
    );

    try {
      fs.writeFileSync(tmpPath, buf);
      fs.renameSync(tmpPath, finalTarget);
    } catch (err) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup errors
      }
      return { ok: false, statusCode: 500, error: err && err.message ? err.message : 'WRITE_FAILED' };
    }

    return {
      ok: true,
      path: toPosixRel(prep.realRoot, finalTarget),
      bytes: buf.byteLength
    };
  }

  /** @param {Record<string, any>} [opts] */
  async function getGitDiff({ root, path: relPath } = {}) {
    if (relPath !== undefined && relPath !== null && relPath !== '') {
      const argCheck = validateSafeGitArg(relPath, 'INVALID_PATH');
      if (!argCheck.ok) return argCheck;
      if (isSensitiveWorkspacePath(argCheck.value)) {
        return sensitiveBlockedError();
      }
    }
    const resolved = resolveRootAndTarget({
      root,
      relPath: relPath == null ? '' : relPath,
      mustExist: false
    });
    if (!resolved.ok) return resolved;

    const filterRel = relPath ? toPosixRel(resolved.realRoot, resolved.realTarget) : '';
    if (relPath && (isSensitiveWorkspacePath(relPath) || isSensitiveGitPath(resolved.realRoot, filterRel))) {
      return sensitiveBlockedError();
    }

    const checkRepo = await runGit(resolved.realRoot, ['rev-parse', '--is-inside-work-tree']);
    if (!checkRepo.ok || checkRepo.stdout.trim() !== 'true') {
      return {
        ok: true,
        isGitRepo: false,
        branch: '',
        files: [],
        diffText: '',
        truncated: false
      };
    }

    let branch = '';
    const branchRes = await runGit(resolved.realRoot, ['rev-parse', '--abbrev-ref', 'HEAD']);
    if (branchRes.ok) {
      branch = branchRes.stdout.trim();
    } else {
      const symRes = await runGit(resolved.realRoot, ['symbolic-ref', '--short', 'HEAD']);
      if (symRes.ok) branch = symRes.stdout.trim();
    }

    const pathSpecArgs = filterRel ? ['--', filterRel] : [];

    const hasHeadRes = await runGit(resolved.realRoot, ['rev-parse', '--verify', 'HEAD']);
    const diffBaseArgs = hasHeadRes.ok ? ['diff', 'HEAD'] : ['diff', '--cached'];

    const [diffRes, numstatRes, rawZRes, statusRes] = await Promise.all([
      runGit(resolved.realRoot, ['-c', 'core.quotepath=false', '-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false', ...diffBaseArgs, '--no-color', ...pathSpecArgs]),
      runGit(resolved.realRoot, ['-c', 'core.quotepath=false', ...diffBaseArgs, '--numstat', '-z', ...pathSpecArgs]),
      runGit(resolved.realRoot, ['-c', 'core.quotepath=false', ...diffBaseArgs, '--raw', '-z', ...pathSpecArgs]),
      runGit(resolved.realRoot, ['-c', 'core.quotepath=false', 'status', '--porcelain=v1', '-z', ...pathSpecArgs])
    ]);

    let diffText = diffRes.ok ? diffRes.stdout : '';
    let numstatOut = numstatRes.ok ? numstatRes.stdout : '';
    let rawZOut = rawZRes.ok ? rawZRes.stdout : '';
    let rawZOk = Boolean(rawZRes.ok);
    if (!hasHeadRes.ok && !diffText) {
      const [unstaged, unstagedNum, unstagedRaw] = await Promise.all([
        runGit(resolved.realRoot, ['-c', 'core.quotepath=false', '-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false', 'diff', '--no-color', ...pathSpecArgs]),
        runGit(resolved.realRoot, ['-c', 'core.quotepath=false', 'diff', '--numstat', '-z', ...pathSpecArgs]),
        runGit(resolved.realRoot, ['-c', 'core.quotepath=false', 'diff', '--raw', '-z', ...pathSpecArgs])
      ]);
      if (unstaged.ok) diffText = unstaged.stdout;
      if (unstagedNum.ok) numstatOut = unstagedNum.stdout;
      if (unstagedRaw.ok) {
        rawZOut = unstagedRaw.stdout;
        rawZOk = true;
      }
    }

    const parsedFiles = parseGitFiles(statusRes.ok ? statusRes.stdout : '', numstatOut);
    const knownSensitivePaths = new Set();
    const knownSafePaths = new Set();
    const recordEntryPaths = (entryPaths) => {
      const cleaned = entryPaths.map(normalizeRawGitPath).filter(Boolean);
      if (cleaned.length === 0) return;
      if (cleaned.some((p) => isSensitiveGitPath(resolved.realRoot, p))) {
        for (const p of cleaned) {
          knownSensitivePaths.add(p);
          knownSafePaths.delete(p);
        }
      } else {
        for (const p of cleaned) {
          if (!knownSensitivePaths.has(p)) {
            knownSafePaths.add(p);
          }
        }
      }
    };

    if (rawZOk) {
      for (const entryPaths of parseGitRawZPaths(rawZOut)) {
        recordEntryPaths(entryPaths);
      }
      for (const f of parsedFiles) {
        if (!f) continue;
        recordEntryPaths([f.path, f.origPath].filter(Boolean));
      }
    }

    diffText = filterSensitiveGitDiff(resolved.realRoot, diffText, {
      knownSafePaths,
      knownSensitivePaths,
      requireKnownSafePaths: true
    });

    let truncated = false;
    const rawDiffBuf = Buffer.from(diffText, 'utf8');
    if (rawDiffBuf.byteLength > defaultDiffLimit) {
      diffText = rawDiffBuf.subarray(0, defaultDiffLimit).toString('utf8');
      truncated = true;
    }

    const files = parsedFiles.filter((f) => {
      if (!f) return false;
      const p = normalizeRawGitPath(f.path);
      const orig = normalizeRawGitPath(f.origPath);
      if (knownSensitivePaths.has(p) || (orig && knownSensitivePaths.has(orig))) return false;
      if (isSensitiveGitPath(resolved.realRoot, f.path)) return false;
      if (orig && isSensitiveGitPath(resolved.realRoot, orig)) return false;
      return true;
    });
    return {
      ok: true,
      isGitRepo: true,
      branch,
      files,
      diffText,
      truncated
    };
  }

  /** @param {Record<string, any>} [opts] */
  async function listWorktrees({ root, refresh = false } = {}) {
    const rootRes = resolveRootOnly(root);
    if (!rootRes.ok) return rootRes;

    if (worktreeDiscovery) {
      const snap = await worktreeDiscovery.listWorktrees({
        root: rootRes.realRoot,
        refresh: Boolean(refresh),
        allowedRealRoots: rootRes.allowedRealRoots
      });
      if (!snap.isGitRepo) {
        return { ok: true, isGitRepo: false, worktrees: [] };
      }
      const worktrees = (snap.worktrees || []).map((wt) => ({
        ...wt,
        isCurrent: wt.path === rootRes.realRoot,
        allowed: rootRes.allowedRealRoots.length > 0
          ? rootRes.allowedRealRoots.some((allowed) => isInsideDir(wt.path, allowed))
          : true
      }));
      return { ok: true, isGitRepo: true, worktrees };
    }

    const checkRepo = await runGit(rootRes.realRoot, ['rev-parse', '--is-inside-work-tree']);
    if (!checkRepo.ok || checkRepo.stdout.trim() !== 'true') {
      return { ok: true, isGitRepo: false, worktrees: [] };
    }

    const wtRes = await runGit(rootRes.realRoot, ['worktree', 'list', '--porcelain']);
    if (!wtRes.ok) {
      return { ok: false, statusCode: 500, error: wtRes.stderr || 'GIT_WORKTREE_LIST_FAILED' };
    }

    const rootKey = workspaceOrg.canonicalKey(rootRes.realRoot);
    const parsed = workspaceOrg.parseWorktreePorcelain(wtRes.stdout, rootRes.realRoot, rootRes.allowedRealRoots);
    return {
      ok: true,
      isGitRepo: true,
      worktrees: parsed.map((wt) => ({
        ...wt,
        isCurrent: workspaceOrg.canonicalKey(wt.path) === rootKey
      }))
    };
  }

  /** @param {Record<string, any>} [opts] */
  async function gitStage({ root, paths, unstage = false } = {}) {
    const rootRes = resolveRootOnly(root);
    if (!rootRes.ok) return rootRes;

    if (!Array.isArray(paths) || paths.length === 0) {
      return { ok: false, statusCode: 400, error: 'MISSING_STAGE_PATHS' };
    }

    const safeRelPaths = [];
    for (const p of paths) {
      const argCheck = validateSafeGitArg(p, 'INVALID_PATH');
      if (!argCheck.ok) return argCheck;

      const resolved = resolveWithinBase({
        realBase: rootRes.realRoot,
        allowedRealRoots: rootRes.allowedRealRoots,
        relPath: argCheck.value,
        mustExist: false
      });
      if (!resolved.ok) return resolved;

      const rel = toPosixRel(rootRes.realRoot, resolved.realTarget);
      safeRelPaths.push(rel || '.');
    }

    let gitRes;
    if (unstage) {
      const hasHead = await runGit(rootRes.realRoot, ['rev-parse', '--verify', 'HEAD']);
      if (hasHead.ok) {
        gitRes = await runGit(rootRes.realRoot, ['reset', '-q', 'HEAD', '--', ...safeRelPaths]);
      } else {
        gitRes = await runGit(rootRes.realRoot, ['rm', '--cached', '-r', '-q', '--', ...safeRelPaths]);
      }
    } else {
      gitRes = await runGit(rootRes.realRoot, ['add', '--', ...safeRelPaths]);
    }

    if (!gitRes.ok) {
      return {
        ok: false,
        statusCode: 400,
        error: (gitRes.stderr || gitRes.stdout || 'GIT_STAGE_FAILED').trim()
      };
    }

    return {
      ok: true,
      staged: !unstage,
      paths: safeRelPaths
    };
  }

  /** @param {Record<string, any>} [opts] */
  async function gitCommit({ root, message } = {}) {
    const rootRes = resolveRootOnly(root);
    if (!rootRes.ok) return rootRes;

    if (typeof message !== 'string' || !message.trim() || message.includes('\0')) {
      return { ok: false, statusCode: 400, error: 'INVALID_COMMIT_MESSAGE' };
    }
    const cleanMsg = message.trim();

    const commitRes = await runGit(rootRes.realRoot, ['commit', '-m', cleanMsg]);
    if (!commitRes.ok) {
      return {
        ok: false,
        statusCode: 400,
        error: (commitRes.stderr || commitRes.stdout || 'GIT_COMMIT_FAILED').trim()
      };
    }

    const [shaRes, branchRes] = await Promise.all([
      runGit(rootRes.realRoot, ['rev-parse', 'HEAD']),
      runGit(rootRes.realRoot, ['rev-parse', '--abbrev-ref', 'HEAD'])
    ]);

    return {
      ok: true,
      commitSha: shaRes.ok ? shaRes.stdout.trim() : '',
      branch: branchRes.ok ? branchRes.stdout.trim() : '',
      message: cleanMsg,
      stdout: commitRes.stdout.trim()
    };
  }

  /** @param {Record<string, any>} [opts] */
  async function gitPush({ root, remote, branch } = {}) {
    const rootRes = resolveRootOnly(root);
    if (!rootRes.ok) return rootRes;

    const args = ['push'];
    let cleanRemote = '';
    let cleanBranch = '';

    if (remote !== undefined && remote !== null && remote !== '') {
      const remoteCheck = validateSafeRefToken(remote, 'INVALID_GIT_REMOTE');
      if (!remoteCheck.ok) return remoteCheck;
      cleanRemote = remoteCheck.value;
    }
    if (branch !== undefined && branch !== null && branch !== '') {
      const branchCheck = validateSafeRefToken(branch, 'INVALID_GIT_BRANCH');
      if (!branchCheck.ok) return branchCheck;
      cleanBranch = branchCheck.value;
    }

    if (cleanRemote) {
      args.push(cleanRemote);
    } else if (cleanBranch) {
      cleanRemote = 'origin';
      args.push(cleanRemote);
    }
    if (cleanBranch) {
      args.push(cleanBranch);
    }

    const pushRes = await runGit(rootRes.realRoot, args);
    if (!pushRes.ok) {
      return {
        ok: false,
        statusCode: 400,
        error: (pushRes.stderr || pushRes.stdout || 'GIT_PUSH_FAILED').trim()
      };
    }

    return {
      ok: true,
      remote: cleanRemote,
      branch: cleanBranch,
      stdout: pushRes.stdout.trim(),
      stderr: pushRes.stderr.trim()
    };
  }

  function resolveWorktreePath(rootRes, rawPath, { action = 'add', branch = '' } = {}) {
    const argCheck = validateSafeGitArg(rawPath, 'INVALID_WORKTREE_PATH');
    if (!argCheck.ok) return argCheck;

    const candidate = path.resolve(rootRes.realRoot, argCheck.value);
    try {
      const lstat = fs.lstatSync(candidate);
      if (lstat) {
        const realExisting = workspaceOrg.resolveRealPath(candidate);
        if (rootRes.allowedRealRoots.some((allowed) => isInsideDir(realExisting, allowed))) {
          return { ok: true, targetPath: realExisting };
        }
        if (action === 'add' && workspaceOrg.isSafeSiblingWorktreeTarget(rootRes.realRoot, realExisting, { branch })) {
          return { ok: true, targetPath: realExisting, isSibling: true };
        }
        return outsideError();
      }
    } catch (err) {
      if (err && err.code !== 'ENOENT') {
        return outsideError();
      }
    }

    const ancestor = findDeepestExistingAncestor(candidate);
    let realAncestor;
    try {
      realAncestor = workspaceOrg.resolveRealPath(ancestor);
    } catch {
      return outsideError();
    }
    const target = path.join(realAncestor, path.relative(ancestor, candidate));
    const isAllowedAncestor = rootRes.allowedRealRoots.some((allowed) => isInsideDir(realAncestor, allowed));
    const isAllowedTarget = rootRes.allowedRealRoots.some((allowed) => isInsideDir(target, allowed));
    if (!isAllowedAncestor || !isAllowedTarget) {
      if (action === 'add' && workspaceOrg.isSafeSiblingWorktreeTarget(rootRes.realRoot, target, { branch })) {
        return { ok: true, targetPath: target, isSibling: true };
      }
      return outsideError();
    }
    return { ok: true, targetPath: target };
  }

  /** @param {Record<string, any>} [opts] */
  function prepareWorktreeTarget({ root, action, path: wtPath, branch, createBranch = false } = {}) {
    const rootRes = resolveRootOnly(root);
    if (!rootRes.ok) return rootRes;

    const rawAct = typeof action === 'string' ? action.trim().toLowerCase() : '';
    const act = rawAct === 'create' ? 'add' : rawAct;
    if (act === 'list' || act === 'prune') {
      return {
        ok: true,
        realRoot: rootRes.realRoot,
        action: act,
        targetPath: '',
        branch: '',
        createBranch: false
      };
    }
    if (act === 'switch') {
      const resolvedSwitchPath = typeof wtPath === 'string' && wtPath.trim()
        ? (() => {
            try { return workspaceOrg.resolveRealPath(wtPath); } catch { return path.resolve(wtPath); }
          })()
        : '';
      return {
        ok: true,
        realRoot: rootRes.realRoot,
        action: 'switch',
        targetPath: resolvedSwitchPath,
        branch: '',
        createBranch: false
      };
    }

    if (act !== 'add' && act !== 'remove') {
      return { ok: false, statusCode: 400, error: 'INVALID_WORKTREE_ACTION' };
    }

    let cleanBranch = '';
    if (branch !== undefined && branch !== null && branch !== '') {
      const brCheck = validateSafeRefToken(branch, 'INVALID_GIT_BRANCH');
      if (!brCheck.ok) return brCheck;
      cleanBranch = brCheck.value;
    }

    const targetCheck = resolveWorktreePath(rootRes, wtPath, { action: act, branch: cleanBranch });
    if (!targetCheck.ok) return targetCheck;

    if (act === 'remove' && targetCheck.targetPath === rootRes.realRoot) {
      return { ok: false, statusCode: 400, error: 'CANNOT_REMOVE_MAIN_WORKTREE' };
    }

    return {
      ok: true,
      realRoot: rootRes.realRoot,
      action: act,
      targetPath: targetCheck.targetPath,
      isSibling: Boolean(targetCheck.isSibling),
      branch: cleanBranch,
      createBranch: Boolean(createBranch)
    };
  }

  /** @param {Record<string, any>} [opts] */
  async function gitWorktree({ root, action, path: wtPath, branch, createBranch = false } = {}) {
    const prep = prepareWorktreeTarget({ root, action, path: wtPath, branch, createBranch });
    if (!prep.ok) return prep;

    const act = prep.action;
    if (act === 'list') {
      return listWorktrees({ root: prep.realRoot });
    }
    if (act === 'prune') {
      const pruneRes = await runGit(prep.realRoot, ['worktree', 'prune']);
      if (!pruneRes.ok) {
        return { ok: false, statusCode: 400, error: (pruneRes.stderr || 'GIT_WORKTREE_PRUNE_FAILED').trim() };
      }
      const listed = await listWorktrees({ root: prep.realRoot, refresh: true });
      if (worktreeDiscovery && listed.ok) {
        worktreeDiscovery.invalidate(prep.realRoot, { action: 'prune', worktrees: listed.worktrees || [] });
      }
      return listed.ok ? { ...listed, action: 'prune' } : listed;
    }

    const cleanBranch = prep.branch;
    const targetPath = prep.targetPath;

    let gitArgs;
    if (act === 'add') {
      gitArgs = ['worktree', 'add'];
      if (prep.createBranch) {
        if (!cleanBranch) {
          return { ok: false, statusCode: 400, error: 'MISSING_BRANCH_NAME' };
        }
        gitArgs.push('-b', cleanBranch);
      }
      gitArgs.push(targetPath);
      if (!prep.createBranch && cleanBranch) {
        gitArgs.push(cleanBranch);
      }
    } else {
      const beforeList = await listWorktrees({ root: prep.realRoot, refresh: true });
      const matchingWt = beforeList.ok && Array.isArray(beforeList.worktrees)
        ? beforeList.worktrees.find((w) => w.path === targetPath)
        : null;
      if (matchingWt?.locked) {
        return { ok: false, statusCode: 409, error: 'WORKTREE_LOCKED' };
      }
      if (typeof hasRunningSessionInPath === 'function' && await hasRunningSessionInPath(targetPath)) {
        return { ok: false, statusCode: 409, error: 'WORKTREE_HAS_RUNNING_SESSION' };
      }
      if (hostGit && typeof hostGit.removeWorktree === 'function') {
        try {
          const rmRes = await hostGit.removeWorktree({
            repoPath: prep.realRoot,
            worktreePath: targetPath
          });
          const listed = await listWorktrees({ root: prep.realRoot, refresh: true });
          if (worktreeDiscovery && listed.ok) {
            worktreeDiscovery.invalidate(prep.realRoot, { action: 'remove', worktrees: listed.worktrees || [] });
          }
          return listed.ok
            ? {
                ...listed,
                action: 'remove',
                targetPath: rmRes?.worktreePath || targetPath,
                recoveryPointId: rmRes?.recoveryPointId || null
              }
            : listed;
        } catch (err) {
          const code = String(err?.code || 'GIT_WORKTREE_FAILED');
          const statusCode = Number.isInteger(err?.statusCode)
            ? err.statusCode
            : (code === 'GIT_WORKTREE_DIRTY' || code === 'GIT_WORKTREE_ACTIVE_SESSION' || code === 'GIT_APPROVAL_STALE' ? 409 : 400);
          return {
            ok: false,
            statusCode,
            error: code,
            ...(err?.message ? { detail: err.message } : {}),
            ...(err?.details ? { details: err.details } : {})
          };
        }
      }
      gitArgs = ['worktree', 'remove', targetPath];
    }

    const wtRes = await runGit(prep.realRoot, gitArgs);
    if (!wtRes.ok) {
      return {
        ok: false,
        statusCode: 400,
        error: (wtRes.stderr || wtRes.stdout || 'GIT_WORKTREE_FAILED').trim()
      };
    }

    const listed = await listWorktrees({ root: prep.realRoot, refresh: true });
    if (worktreeDiscovery && listed.ok) {
      worktreeDiscovery.invalidate(prep.realRoot, { action: act, worktrees: listed.worktrees || [] });
    }
    if (listed.ok && act === 'add' && Array.isArray(listed.worktrees)) {
      for (const wt of listed.worktrees) {
        if (wt.path === targetPath) {
          wt.allowed = true;
        }
      }
    }
    return listed.ok ? { ...listed, action: act, targetPath } : listed;
  }

  function validateSessionDir(sessionId) {
    if (
      typeof sessionId !== 'string' ||
      !sessionId ||
      sessionId.trim() !== sessionId ||
      sessionId === '.' ||
      sessionId === '..' ||
      sessionId.includes('..') ||
      sessionId.includes('/') ||
      sessionId.includes('\\') ||
      sessionId.includes('\0')
    ) {
      return outsideError();
    }

    let sawAnyBrainDir = false;
    for (const candidateDir of candidateBrainDirs) {
      let realBrainDir;
      try {
        realBrainDir = workspaceOrg.resolveRealPath(candidateDir);
      } catch (err) {
        if (err && err.code === 'ENOENT') {
          continue;
        }
        return outsideError();
      }
      sawAnyBrainDir = true;

      const resolvedSession = resolveWithinBase({
        realBase: realBrainDir,
        relPath: sessionId,
        mustExist: true
      });
      if (resolvedSession.ok) {
        return { ok: true, missingBrain: false, realSessionDir: resolvedSession.realTarget };
      }
      if (resolvedSession.statusCode !== 404) {
        return resolvedSession;
      }
    }

    if (!sawAnyBrainDir) {
      return { ok: true, missingBrain: true, realSessionDir: null };
    }
    return { ok: true, missingBrain: true, realSessionDir: null };
  }

  function listArtifacts(sessionId) {
    const session = validateSessionDir(sessionId);
    if (!session.ok) return session;
    if (session.missingBrain || !session.realSessionDir) {
      return { ok: true, sessionId, items: [] };
    }

    let dirents;
    try {
      dirents = fs.readdirSync(session.realSessionDir, { withFileTypes: true });
    } catch {
      return { ok: true, sessionId, items: [] };
    }

    const items = [];
    for (const ent of dirents) {
      if (ent.name.startsWith('.')) continue;
      const fullPath = path.join(session.realSessionDir, ent.name);
      let realItem;
      let stat;
      try {
        realItem = workspaceOrg.resolveRealPath(fullPath);
        if (!isInsideDir(realItem, session.realSessionDir)) continue;
        stat = fs.statSync(realItem);
      } catch {
        continue;
      }
      if (!stat.isFile()) continue;

      items.push({
        name: ent.name,
        path: ent.name,
        size: stat.size,
        mime: guessMime(ent.name),
        modifiedAt: stat.mtime.toISOString()
      });
    }

    items.sort((a, b) => a.name.localeCompare(b.name));
    return { ok: true, sessionId, items };
  }

  function readArtifact(sessionId, fileName, { binary = false } = {}) {
    const session = validateSessionDir(sessionId);
    if (!session.ok) return session;

    if (typeof fileName !== 'string' || !fileName || fileName.includes('\0')) {
      return outsideError();
    }
    const baseCheck = session.realSessionDir || path.resolve(brainDir, sessionId);
    const lexicalTarget = path.resolve(baseCheck, fileName);
    if (!isInsideDir(lexicalTarget, baseCheck)) {
      return outsideError();
    }

    if (session.missingBrain || !session.realSessionDir) {
      return { ok: false, statusCode: 404, error: 'FILE_NOT_FOUND' };
    }

    const resolvedFile = resolveWithinBase({
      realBase: session.realSessionDir,
      relPath: fileName,
      mustExist: true
    });
    if (!resolvedFile.ok) return resolvedFile;

    const readRes = readBoundedFile(resolvedFile.realTarget, defaultReadLimit, { binary: Boolean(binary) });
    if (!readRes.ok) return readRes;

    const relName = toPosixRel(session.realSessionDir, resolvedFile.realTarget);
    return {
      ok: true,
      name: path.basename(relName),
      path: relName,
      mime: guessMime(relName),
      size: readRes.size,
      truncated: readRes.truncated,
      content: readRes.content
    };
  }

  return {
    listRoots,
    listTree,
    readFile,
    prepareWriteTarget,
    writeFile,
    getGitDiff,
    listWorktrees,
    gitStage,
    gitCommit,
    gitPush,
    prepareWorktreeTarget,
    gitWorktree,
    listArtifacts,
    readArtifact
  };
}

module.exports = {
  createMobileWorkspaceService,
  isSensitiveWorkspacePath,
  unquoteGitPath,
  filterSensitiveGitDiff
};
