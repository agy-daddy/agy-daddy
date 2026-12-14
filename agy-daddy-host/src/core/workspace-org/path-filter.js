// @ts-check
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const url = require('node:url');

const IS_CASE_INSENSITIVE_FS = process.platform === 'darwin' || process.platform === 'win32';
const WINDOWS_DRIVE_PREFIX_RE = /^[A-Za-z]:\//;
const WINDOWS_DRIVE_ROOT_RE = /^[A-Za-z]:\/$/;
const FILTER_META_SYM = Symbol('agyDaddyPathFilterMeta');

const MAX_GLOB_EXPAND_DIRS = 64;
const MAX_GLOB_EXPAND_RESULTS = 128;
const MAX_GLOB_EXPAND_DEPTH = 4;
const MAX_GLOB_DIR_ENTRIES = 512;

function parsePathFilterList(raw) {
  const items = Array.isArray(raw)
    ? raw
    : (typeof raw === 'string' || raw !== undefined && raw !== null ? String(raw).split(/[;\r\n]+/) : []);
  const out = [];
  const seen = new Set();
  for (const item of items) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed.includes('\0') || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function makePathFilterKey(rawPath, { caseInsensitive = IS_CASE_INSENSITIVE_FS } = {}) {
  const slashed = String(rawPath || '').trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  if (!slashed) return '';
  let trimmed = slashed;
  if (trimmed.length > 1 && !WINDOWS_DRIVE_ROOT_RE.test(trimmed)) {
    trimmed = trimmed.replace(/\/+$/, '');
  }
  if (WINDOWS_DRIVE_PREFIX_RE.test(trimmed)) {
    trimmed = trimmed[0].toLowerCase() + trimmed.slice(1);
    return trimmed.toLowerCase();
  }
  return caseInsensitive ? trimmed.toLowerCase() : trimmed;
}

function globKeyToRegExp(key) {
  const body = key.length > 1 && key.endsWith('/') ? key.slice(0, -1) : (key === '/' ? '' : key);
  let src = '';
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch === '*') {
      if (body[i + 1] === '*') {
        src += '.*';
        i += 1;
      } else {
        src += '[^/]*';
      }
    } else if (ch === '?') {
      src += '[^/]';
    } else {
      src += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${src}(?:/.*)?$`);
}

function segmentGlobToRegExp(segment, caseInsensitive) {
  let src = '';
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    if (ch === '*') {
      src += '.*';
    } else if (ch === '?') {
      src += '.';
    } else {
      src += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${src}$`, caseInsensitive ? 'i' : '');
}

function getPathIdentity(targetPath, fsImpl, statCache) {
  if (!targetPath || !fsImpl || typeof fsImpl.statSync !== 'function') return null;
  if (statCache && statCache.has(targetPath)) {
    return statCache.get(targetPath);
  }
  let identity = null;
  try {
    const stat = fsImpl.statSync(targetPath, { bigint: true });
    if (stat) {
      const dev = typeof stat.dev === 'bigint'
        ? stat.dev
        : (Number.isSafeInteger(stat.dev) && stat.dev >= 0 ? BigInt(stat.dev) : null);
      const ino = typeof stat.ino === 'bigint'
        ? stat.ino
        : (Number.isSafeInteger(stat.ino) && stat.ino > 0 ? BigInt(stat.ino) : null);
      if (dev !== null && ino !== null && ino !== 0n) {
        identity = {
          dev,
          ino,
          key: `${dev.toString()}:${ino.toString()}`,
          isDirectory: typeof stat.isDirectory === 'function' ? Boolean(stat.isDirectory()) : false
        };
      }
    }
  } catch {
    identity = null;
  }
  if (statCache) {
    statCache.set(targetPath, identity);
  }
  return identity;
}

function safeRealpathDirect(targetPath, fsImpl) {
  if (!targetPath || !fsImpl) return '';
  try {
    if (typeof fsImpl.realpathSync?.native === 'function') {
      return fsImpl.realpathSync.native(targetPath);
    }
    if (typeof fsImpl.realpathSync === 'function') {
      return fsImpl.realpathSync(targetPath);
    }
  } catch {
    // Fall through to ancestor fallback
  }
  return '';
}

function safeRealpathWithFallback(targetPath, fsImpl) {
  if (!targetPath) return '';
  const direct = safeRealpathDirect(targetPath, fsImpl);
  if (direct) return direct;

  let current = targetPath;
  while (true) {
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
    try {
      const lstat = typeof fsImpl.lstatSync === 'function' ? fsImpl.lstatSync(current, { throwIfNoEntry: false }) : null;
      if (lstat && typeof lstat.isSymbolicLink === 'function' && lstat.isSymbolicLink()) {
        const realAncestor = safeRealpathDirect(current, fsImpl);
        if (realAncestor) {
          const rel = path.relative(current, targetPath);
          return rel ? path.join(realAncestor, rel) : realAncestor;
        }
      }
    } catch {
      // Ignore lstat errors and continue walking up
    }
  }
  return targetPath;
}

function expandWildcardTargets({
  literalPrefix,
  wildcardSegments,
  fsImpl,
  statCache,
  caseInsensitive
}) {
  if (!literalPrefix || !Array.isArray(wildcardSegments) || wildcardSegments.length === 0) return [];
  if (!fsImpl || typeof fsImpl.readdirSync !== 'function') return [];

  const startIdentity = getPathIdentity(literalPrefix, fsImpl, statCache);
  if (startIdentity && !startIdentity.isDirectory && typeof fsImpl.statSync === 'function') {
    // literalPrefix exists and is not a directory -> cannot expand
    return [];
  }

  const results = [];
  const visitedDirs = new Set();
  const queue = [{ dir: literalPrefix, segIdx: 0, depth: 0 }];
  let dirsScanned = 0;

  while (queue.length > 0 && dirsScanned < MAX_GLOB_EXPAND_DIRS && results.length < MAX_GLOB_EXPAND_RESULTS) {
    const { dir, segIdx, depth } = queue.shift();
    if (segIdx >= wildcardSegments.length) {
      results.push(dir);
      continue;
    }

    const seg = wildcardSegments[segIdx];
    const isLast = segIdx === wildcardSegments.length - 1;

    if (seg === '**') {
      // Zero-segment match
      if (isLast) {
        results.push(dir);
      } else {
        queue.push({ dir, segIdx: segIdx + 1, depth });
      }
      if (depth >= MAX_GLOB_EXPAND_DEPTH) continue;

      const dirId = getPathIdentity(dir, fsImpl, statCache);
      const visitKey = `${segIdx}:${dirId ? dirId.key : dir}`;
      if (visitedDirs.has(visitKey)) continue;
      visitedDirs.add(visitKey);
      dirsScanned += 1;

      let entries;
      try {
        entries = fsImpl.readdirSync(dir);
      } catch {
        continue;
      }
      if (!Array.isArray(entries)) continue;
      const limit = Math.min(entries.length, MAX_GLOB_DIR_ENTRIES);
      for (let i = 0; i < limit && results.length < MAX_GLOB_EXPAND_RESULTS; i += 1) {
        const name = typeof entries[i] === 'string' ? entries[i] : entries[i]?.name;
        if (!name || name === '.' || name === '..') continue;
        const childPath = path.join(dir, name);
        const childId = getPathIdentity(childPath, fsImpl, statCache);
        if (childId?.isDirectory) {
          queue.push({ dir: childPath, segIdx, depth: depth + 1 });
          if (isLast) {
            results.push(childPath);
          } else {
            queue.push({ dir: childPath, segIdx: segIdx + 1, depth: depth + 1 });
          }
        }
      }
      continue;
    }

    if (!/[*?]/.test(seg)) {
      const childPath = path.join(dir, seg);
      const childId = getPathIdentity(childPath, fsImpl, statCache);
      if (!childId) continue;
      if (isLast) {
        results.push(childPath);
      } else if (childId.isDirectory) {
        queue.push({ dir: childPath, segIdx: segIdx + 1, depth: depth + 1 });
      }
      continue;
    }

    const dirId = getPathIdentity(dir, fsImpl, statCache);
    const visitKey = `${segIdx}:${dirId ? dirId.key : dir}`;
    if (visitedDirs.has(visitKey)) continue;
    visitedDirs.add(visitKey);
    dirsScanned += 1;

    let entries;
    try {
      entries = fsImpl.readdirSync(dir);
    } catch {
      continue;
    }
    if (!Array.isArray(entries)) continue;
    const segRe = segmentGlobToRegExp(seg, caseInsensitive);
    const limit = Math.min(entries.length, MAX_GLOB_DIR_ENTRIES);
    for (let i = 0; i < limit && results.length < MAX_GLOB_EXPAND_RESULTS; i += 1) {
      const name = typeof entries[i] === 'string' ? entries[i] : entries[i]?.name;
      if (!name || name === '.' || name === '..' || !segRe.test(name)) continue;
      const childPath = path.join(dir, name);
      if (isLast) {
        results.push(childPath);
      } else {
        const childId = getPathIdentity(childPath, fsImpl, statCache);
        if (childId?.isDirectory) {
          queue.push({ dir: childPath, segIdx: segIdx + 1, depth: depth + 1 });
        }
      }
    }
  }

  return results;
}

function normalizeCandidateToNativePath(candidate, { homeDir = os.homedir(), platform = process.platform, workspaceOrg = null } = {}) {
  if (typeof candidate !== 'string') return '';
  let s = candidate.trim();
  if (!s || s.includes('\0')) return '';
  if (/^file:\/\//i.test(s)) {
    if (typeof workspaceOrg?.normalizeLocalPath === 'function') {
      return workspaceOrg.normalizeLocalPath(s);
    }
    try {
      s = url.fileURLToPath(s);
    } catch {
      return '';
    }
  }
  if (s === '~' || /^~[\\/]/.test(s)) {
    s = homeDir + s.slice(1);
  }
  const slashed = s.replace(/\\/g, '/');
  const isWindowsDrive = WINDOWS_DRIVE_PREFIX_RE.test(slashed);
  const isUncPath = /^\/\/[^/]+\/[^/]+/.test(slashed);
  const isPosixAbsolute = slashed.startsWith('/');
  const isNativeAbsolute = platform === 'win32'
    ? (isWindowsDrive || isUncPath)
    : (isPosixAbsolute && !isWindowsDrive);
  if (!isNativeAbsolute) return '';
  if (typeof workspaceOrg?.normalizeLocalPath === 'function') {
    return workspaceOrg.normalizeLocalPath(s) || s;
  }
  return path.resolve(s);
}

/**
 * @param {any} raw
 * @param {{ workspaceOrg?: any; homeDir?: string; caseInsensitive?: boolean; platform?: NodeJS.Platform; fsImpl?: typeof fs }} [opts]
 */
function compilePathFilterRules(raw, {
  workspaceOrg = null,
  homeDir = '',
  caseInsensitive = IS_CASE_INSENSITIVE_FS,
  platform = process.platform,
  fsImpl = null
} = {}) {
  const hasCustomFsImpl = Boolean(fsImpl);
  const effectiveFs = fsImpl || fs;
  const canTouchFs = hasCustomFsImpl || platform === process.platform;
  const normalizeFn = typeof workspaceOrg?.normalizeLocalPath === 'function'
    ? workspaceOrg.normalizeLocalPath
    : (p) => path.resolve(String(p || '').trim());
  const canonicalizeFn = typeof workspaceOrg?.canonicalizePath === 'function'
    ? workspaceOrg.canonicalizePath
    : (canTouchFs ? (p) => safeRealpathWithFallback(p, effectiveFs) : (p) => p);
  const resolvedHome = (typeof homeDir === 'string' && homeDir.trim()) ? homeDir.trim() : os.homedir();

  const rules = [];
  const seenKeys = new Set();
  const identityKeys = new Set();
  const compileStatCache = new Map();

  const normalizeLiteral = (literal) => {
    try {
      return normalizeFn(literal) || '';
    } catch {
      return '';
    }
  };
  const resolveRealPath = (norm) => {
    try {
      return norm ? (canonicalizeFn(norm) || norm) : '';
    } catch {
      return '';
    }
  };
  const recordIdentity = (targetPath) => {
    if (!canTouchFs || !targetPath) return;
    const id = getPathIdentity(targetPath, effectiveFs, compileStatCache);
    if (id) identityKeys.add(id.key);
  };

  for (const entry of parsePathFilterList(raw)) {
    let expanded = entry;
    if (expanded === '~' || /^~[\\/]/.test(expanded)) {
      expanded = resolvedHome + expanded.slice(1);
    }
    const slashed = expanded.replace(/\\/g, '/');
    const isWindowsDrive = WINDOWS_DRIVE_PREFIX_RE.test(slashed);
    const isUncPath = /^\/\/[^/]+\/[^/]+/.test(slashed);
    const isPosixAbsolute = slashed.startsWith('/');
    const isAbsoluteLike = isPosixAbsolute || isWindowsDrive || isUncPath;
    if (!isAbsoluteLike && !slashed.startsWith('*')) continue;

    const entryRegexes = [];
    const addEntryKey = (key) => {
      if (!key || seenKeys.has(key)) return;
      seenKeys.add(key);
      entryRegexes.push(globKeyToRegExp(key));
    };

    addEntryKey(makePathFilterKey(slashed, { caseInsensitive }));
    if (isAbsoluteLike) {
      const isNativeAbsolute = platform === 'win32'
        ? (isWindowsDrive || isUncPath)
        : (isPosixAbsolute && !isWindowsDrive);
      if (isNativeAbsolute) {
        const segments = slashed.split('/');
        const wildcardIdx = segments.findIndex((seg) => /[*?]/.test(seg));
        let literalPrefix = wildcardIdx < 0 ? slashed : segments.slice(0, wildcardIdx).join('/');
        if (/^[A-Za-z]:$/.test(literalPrefix)) {
          literalPrefix += '/';
        }
        if (literalPrefix) {
          const normLiteral = normalizeLiteral(literalPrefix);
          const realPrefix = resolveRealPath(normLiteral);
          if (realPrefix) {
            const suffix = wildcardIdx < 0 ? '' : `/${segments.slice(wildcardIdx).join('/')}`;
            const realSlashed = realPrefix.replace(/\\/g, '/');
            const trimmedReal = (realSlashed.length > 1 && !WINDOWS_DRIVE_ROOT_RE.test(realSlashed))
              ? realSlashed.replace(/\/+$/, '')
              : realSlashed;
            const combined = suffix
              ? (trimmedReal.endsWith('/') ? `${trimmedReal}${suffix.slice(1)}` : `${trimmedReal}${suffix}`)
              : trimmedReal;
            addEntryKey(makePathFilterKey(combined, { caseInsensitive }));

            if (wildcardIdx < 0) {
              recordIdentity(normLiteral || literalPrefix);
              if (realPrefix !== normLiteral) {
                recordIdentity(realPrefix);
              }
            } else if (canTouchFs && wildcardIdx > 0) {
              const wildcardSegments = segments.slice(wildcardIdx).filter(Boolean);
              const expandedTargets = expandWildcardTargets({
                literalPrefix: realPrefix,
                wildcardSegments,
                fsImpl: effectiveFs,
                statCache: compileStatCache,
                caseInsensitive
              });
              for (const target of expandedTargets) {
                recordIdentity(target);
                const realTarget = resolveRealPath(target);
                if (realTarget) {
                  addEntryKey(makePathFilterKey(realTarget, { caseInsensitive }));
                  if (realTarget !== target) {
                    recordIdentity(realTarget);
                  }
                }
              }
            }
          }
        }
      }
    }

    if (entryRegexes.length > 0) {
      rules.push({ entry, regexes: entryRegexes });
    }
  }

  if (rules.length > 0 || identityKeys.size > 0) {
    Object.defineProperty(rules, FILTER_META_SYM, {
      enumerable: false,
      configurable: true,
      value: {
        identityKeys,
        caseInsensitive,
        platform,
        fsImpl: effectiveFs,
        hasCustomFsImpl,
        workspaceOrg
      }
    });
  }
  return rules;
}

function matchesPathFilterRules(rules, candidatePaths, {
  workspaceOrg = null,
  homeDir = '',
  caseInsensitive = IS_CASE_INSENSITIVE_FS,
  platform = process.platform,
  fsImpl = null
} = {}) {
  if (!Array.isArray(rules) || rules.length === 0) return false;
  if (!Array.isArray(candidatePaths) || candidatePaths.length === 0) return false;

  const meta = rules[FILTER_META_SYM] || null;
  const effectiveWorkspaceOrg = workspaceOrg || meta?.workspaceOrg || null;
  const effectivePlatform = platform || meta?.platform || process.platform;
  const effectiveCaseInsensitive = caseInsensitive ?? meta?.caseInsensitive ?? IS_CASE_INSENSITIVE_FS;
  const hasCustomFsImpl = Boolean(fsImpl || meta?.hasCustomFsImpl);
  const effectiveFs = fsImpl || meta?.fsImpl || fs;
  const canTouchFs = hasCustomFsImpl || effectivePlatform === process.platform;
  const resolvedHome = (typeof homeDir === 'string' && homeDir.trim()) ? homeDir.trim() : os.homedir();

  const testKey = (key) => {
    if (!key) return false;
    for (const rule of rules) {
      if (rule instanceof RegExp) {
        if (rule.test(key)) return true;
      } else if (Array.isArray(rule?.regexes)) {
        if (rule.regexes.some((re) => re.test(key))) return true;
      }
    }
    return false;
  };

  const normalizedCandidates = [];
  for (const candidate of candidatePaths) {
    if (typeof candidate !== 'string' || !candidate.trim() || candidate.includes('\0')) continue;
    const rawKey = makePathFilterKey(candidate, { caseInsensitive: effectiveCaseInsensitive });
    if (rawKey && testKey(rawKey)) return true;

    const nativePath = normalizeCandidateToNativePath(candidate, {
      homeDir: resolvedHome,
      platform: effectivePlatform,
      workspaceOrg: effectiveWorkspaceOrg
    });
    if (nativePath) {
      normalizedCandidates.push(nativePath);
      const nativeKey = makePathFilterKey(nativePath, { caseInsensitive: effectiveCaseInsensitive });
      if (nativeKey && nativeKey !== rawKey && testKey(nativeKey)) {
        return true;
      }
      if (canTouchFs || typeof effectiveWorkspaceOrg?.canonicalizePath === 'function') {
        let canon = '';
        try {
          canon = typeof effectiveWorkspaceOrg?.canonicalizePath === 'function'
            ? effectiveWorkspaceOrg.canonicalizePath(nativePath)
            : safeRealpathWithFallback(nativePath, effectiveFs);
        } catch {
          canon = '';
        }
        if (canon && canon !== nativePath) {
          const canonKey = makePathFilterKey(canon, { caseInsensitive: effectiveCaseInsensitive });
          if (canonKey && testKey(canonKey)) return true;
        }
      }
    }
  }

  if (canTouchFs && meta?.identityKeys?.size > 0 && normalizedCandidates.length > 0) {
    const matchStatCache = new Map();
    for (const nativePath of normalizedCandidates) {
      let current = nativePath;
      while (current) {
        const id = getPathIdentity(current, effectiveFs, matchStatCache);
        if (id && meta.identityKeys.has(id.key)) {
          return true;
        }
        const parent = path.dirname(current);
        if (!parent || parent === current) break;
        current = parent;
      }
    }
  }

  return false;
}

function evaluatePathFilter(candidatePaths, {
  allowRules = null,
  blockRules = null,
  allowlist = '',
  blocklist = '',
  emptyAllowlistMatchesAll = true,
  ...opts
} = {}) {
  const compiledBlock = Array.isArray(blockRules) ? blockRules : compilePathFilterRules(blocklist, opts);
  if (compiledBlock.length > 0 && matchesPathFilterRules(compiledBlock, candidatePaths, opts)) {
    return false;
  }
  const compiledAllow = Array.isArray(allowRules) ? allowRules : compilePathFilterRules(allowlist, opts);
  if (compiledAllow.length > 0) {
    return matchesPathFilterRules(compiledAllow, candidatePaths, opts);
  }
  return Boolean(emptyAllowlistMatchesAll);
}

module.exports = {
  parsePathFilterList,
  makePathFilterKey,
  globKeyToRegExp,
  compilePathFilterRules,
  matchesPathFilterRules,
  evaluatePathFilter
};
