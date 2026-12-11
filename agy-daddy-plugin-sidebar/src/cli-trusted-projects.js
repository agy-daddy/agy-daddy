// @ts-check
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const IS_CASE_INSENSITIVE_FS = process.platform === 'darwin' || process.platform === 'win32';
const WINDOWS_DRIVE_PREFIX_RE = /^[A-Za-z]:\//;

function resolveCliSettingsPath({ settingsPath = '', homeDir = '', env = process.env } = {}) {
  const explicit = typeof settingsPath === 'string' ? settingsPath.trim() : '';
  if (explicit) return explicit;
  const envOverride = typeof env?.AGY_DADDY_CLI_SETTINGS_PATH === 'string'
    ? env.AGY_DADDY_CLI_SETTINGS_PATH.trim()
    : '';
  if (envOverride) return envOverride;
  const resolvedHome = (typeof homeDir === 'string' && homeDir.trim()) ? homeDir.trim() : os.homedir();
  return path.join(resolvedHome, '.gemini', 'antigravity-cli', 'settings.json');
}

function makeTrustedPathDedupKey(rawPath, { caseInsensitive = IS_CASE_INSENSITIVE_FS } = {}) {
  const slashed = String(rawPath || '').trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  if (!slashed) return '';
  let trimmed = slashed;
  if (trimmed.length > 1 && !/^[A-Za-z]:\/$/.test(trimmed)) {
    trimmed = trimmed.replace(/\/+$/, '');
  }
  if (WINDOWS_DRIVE_PREFIX_RE.test(trimmed)) {
    trimmed = trimmed[0].toLowerCase() + trimmed.slice(1);
    return trimmed.toLowerCase();
  }
  return caseInsensitive ? trimmed.toLowerCase() : trimmed;
}

function parseTrustedWorkspacesFromSettings(rawContent) {
  if (typeof rawContent !== 'string' || !rawContent.trim()) return [];
  let parsed;
  try {
    parsed = JSON.parse(rawContent);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return [];
  }
  const list = parsed.trustedWorkspaces;
  if (!Array.isArray(list)) {
    return [];
  }
  const out = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed.includes('\0')) continue;
    out.push(trimmed);
  }
  return out;
}

function parsePathFilterList(raw) {
  const items = Array.isArray(raw) ? raw : String(raw ?? '').split(/[;\r\n]+/);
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

/**
 * @param {any} raw
 * @param {{ workspaceOrg?: any; homeDir?: string; caseInsensitive?: boolean; platform?: NodeJS.Platform }} [opts]
 */
function compilePathFilterRules(raw, {
  workspaceOrg = null,
  homeDir = '',
  caseInsensitive = IS_CASE_INSENSITIVE_FS,
  platform = process.platform
} = {}) {
  const normalizeFn = typeof workspaceOrg?.normalizeLocalPath === 'function'
    ? workspaceOrg.normalizeLocalPath
    : (p) => path.resolve(String(p || '').trim());
  const canonicalizeFn = typeof workspaceOrg?.canonicalizePath === 'function'
    ? workspaceOrg.canonicalizePath
    : (p) => p;
  const resolvedHome = (typeof homeDir === 'string' && homeDir.trim()) ? homeDir.trim() : os.homedir();
  const rules = [];
  const seenKeys = new Set();
  const addKey = (key) => {
    if (!key || seenKeys.has(key)) return;
    seenKeys.add(key);
    rules.push(globKeyToRegExp(key));
  };
  const resolveRealPath = (literal) => {
    try {
      const norm = normalizeFn(literal);
      return norm ? (canonicalizeFn(norm) || norm) : '';
    } catch {
      return '';
    }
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
    const isAbsoluteLike = isPosixAbsolute || isWindowsDrive;
    if (!isAbsoluteLike && !slashed.startsWith('*')) continue;
    addKey(makeTrustedPathDedupKey(slashed, { caseInsensitive }));
    if (!isAbsoluteLike) continue;
    const isNativeAbsolute = platform === 'win32'
      ? (isWindowsDrive || isUncPath)
      : (isPosixAbsolute && !isWindowsDrive);
    if (!isNativeAbsolute) continue;
    const segments = slashed.split('/');
    const wildcardIdx = segments.findIndex((seg) => /[*?]/.test(seg));
    let literalPrefix = wildcardIdx < 0 ? slashed : segments.slice(0, wildcardIdx).join('/');
    if (/^[A-Za-z]:$/.test(literalPrefix)) {
      literalPrefix += '/';
    }
    if (!literalPrefix) continue;
    const realPrefix = resolveRealPath(literalPrefix);
    if (!realPrefix) continue;
    const suffix = wildcardIdx < 0 ? '' : `/${segments.slice(wildcardIdx).join('/')}`;
    const realSlashed = realPrefix.replace(/\\/g, '/');
    const trimmedReal = (realSlashed.length > 1 && !/^[A-Za-z]:\/$/.test(realSlashed))
      ? realSlashed.replace(/\/+$/, '')
      : realSlashed;
    const combined = suffix
      ? (trimmedReal.endsWith('/') ? `${trimmedReal}${suffix.slice(1)}` : `${trimmedReal}${suffix}`)
      : trimmedReal;
    addKey(makeTrustedPathDedupKey(combined, { caseInsensitive }));
  }
  return rules;
}

function matchesPathFilterRules(rules, candidatePaths, { caseInsensitive = IS_CASE_INSENSITIVE_FS } = {}) {
  if (!Array.isArray(rules) || rules.length === 0) return false;
  for (const candidate of candidatePaths) {
    const key = makeTrustedPathDedupKey(candidate, { caseInsensitive });
    if (key && rules.some((re) => re.test(key))) return true;
  }
  return false;
}

function isAccessibleDirectory(targetPath, fsImpl = fs) {
  if (!targetPath) return false;
  try {
    const stat = fsImpl.statSync(targetPath);
    if (!stat || typeof stat.isDirectory !== 'function' || !stat.isDirectory()) {
      return false;
    }
    if (process.platform !== 'win32' && typeof fsImpl.accessSync === 'function') {
      fsImpl.accessSync(targetPath, fs.constants.R_OK | fs.constants.X_OK);
    }
    if (typeof fsImpl.opendirSync === 'function') {
      const dir = fsImpl.opendirSync(targetPath);
      try {
        if (typeof dir?.readSync === 'function') {
          dir.readSync();
        }
      } finally {
        if (typeof dir?.closeSync === 'function') {
          dir.closeSync();
        }
      }
      return true;
    }
    if (typeof fsImpl.readdirSync === 'function') {
      fsImpl.readdirSync(targetPath);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * @param {{ workspaceOrg?: any; settingsPath?: string; homeDir?: string; env?: NodeJS.ProcessEnv; fsImpl?: typeof fs; caseInsensitive?: boolean; allowlist?: string | string[]; blocklist?: string | string[] }} [opts]
 */
function readCliTrustedProjects({
  workspaceOrg = null,
  settingsPath = '',
  homeDir = '',
  env = process.env,
  fsImpl = fs,
  caseInsensitive = IS_CASE_INSENSITIVE_FS,
  allowlist = '',
  blocklist = ''
} = {}) {
  const targetSettingsPath = resolveCliSettingsPath({ settingsPath, homeDir, env });
  let rawContent;
  try {
    rawContent = fsImpl.readFileSync(targetSettingsPath, 'utf8');
  } catch {
    return [];
  }

  const rawPaths = parseTrustedWorkspacesFromSettings(rawContent);
  if (rawPaths.length === 0) return [];

  const normalizeFn = typeof workspaceOrg?.normalizeLocalPath === 'function'
    ? workspaceOrg.normalizeLocalPath
    : (p) => path.resolve(String(p || '').trim());
  const canonicalizeFn = typeof workspaceOrg?.canonicalizePath === 'function'
    ? workspaceOrg.canonicalizePath
    : (p) => p;
  const isForbiddenFn = typeof workspaceOrg?.isForbiddenSystemRoot === 'function'
    ? workspaceOrg.isForbiddenSystemRoot
    : () => false;
  const isTempBridgeFn = typeof workspaceOrg?.isTempBridgeWorkspace === 'function'
    ? workspaceOrg.isTempBridgeWorkspace
    : () => false;

  const ruleOpts = { workspaceOrg, homeDir, caseInsensitive };
  const allowRules = compilePathFilterRules(allowlist, ruleOpts);
  const blockRules = compilePathFilterRules(blocklist, ruleOpts);
  const out = [];
  const seenKeys = new Set();

  for (const raw of rawPaths) {
    const norm = normalizeFn(raw);
    if (!norm) continue;
    if (isForbiddenFn(norm) || isTempBridgeFn(norm)) continue;
    if (matchesPathFilterRules(blockRules, [norm], { caseInsensitive })) continue;
    if (!isAccessibleDirectory(norm, fsImpl)) continue;
    const canon = canonicalizeFn(norm) || norm;
    if (!canon || isForbiddenFn(canon) || isTempBridgeFn(canon)) continue;
    if (matchesPathFilterRules(blockRules, [canon], { caseInsensitive })) continue;
    if (allowRules.length > 0 && !matchesPathFilterRules(allowRules, [norm, canon], { caseInsensitive })) continue;
    const key = makeTrustedPathDedupKey(canon, { caseInsensitive });
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    out.push(canon);
  }

  return out;
}

module.exports = {
  resolveCliSettingsPath,
  makeTrustedPathDedupKey,
  parseTrustedWorkspacesFromSettings,
  parsePathFilterList,
  compilePathFilterRules,
  matchesPathFilterRules,
  isAccessibleDirectory,
  readCliTrustedProjects
};
