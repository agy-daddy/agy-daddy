// @ts-check
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const IS_CASE_INSENSITIVE_FS = process.platform === 'darwin' || process.platform === 'win32';

let cachedFallbackPathFilter = null;
function resolvePathFilterMod(workspaceOrg = null) {
  if (
    workspaceOrg
    && typeof workspaceOrg.compilePathFilterRules === 'function'
    && typeof workspaceOrg.matchesPathFilterRules === 'function'
    && typeof workspaceOrg.parsePathFilterList === 'function'
    && typeof workspaceOrg.makePathFilterKey === 'function'
  ) {
    return workspaceOrg;
  }
  if (!cachedFallbackPathFilter) {
    if (process.env.AGY_DADDY_HOST_DIR) {
      try {
        cachedFallbackPathFilter = require(path.join(process.env.AGY_DADDY_HOST_DIR, 'src', 'core', 'workspace-org', 'path-filter'));
      } catch {}
    }
    if (!cachedFallbackPathFilter) {
      cachedFallbackPathFilter = require(path.resolve(__dirname, '..', '..', 'agy-daddy-host', 'src', 'core', 'workspace-org', 'path-filter'));
    }
  }
  return cachedFallbackPathFilter;
}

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

function makeTrustedPathDedupKey(rawPath, { caseInsensitive = IS_CASE_INSENSITIVE_FS, workspaceOrg = null } = {}) {
  return resolvePathFilterMod(workspaceOrg).makePathFilterKey(rawPath, { caseInsensitive });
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
  return resolvePathFilterMod().parsePathFilterList(raw);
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
  return resolvePathFilterMod(workspaceOrg).compilePathFilterRules(raw, {
    workspaceOrg,
    homeDir,
    caseInsensitive,
    platform,
    fsImpl
  });
}

/**
 * @param {any[]} rules
 * @param {string[]} candidatePaths
 * @param {{ workspaceOrg?: any; homeDir?: string; caseInsensitive?: boolean; platform?: NodeJS.Platform; fsImpl?: any }} [opts]
 */
function matchesPathFilterRules(rules, candidatePaths, {
  workspaceOrg = null,
  homeDir = '',
  caseInsensitive = undefined,
  platform = undefined,
  fsImpl = null
} = {}) {
  return resolvePathFilterMod(workspaceOrg).matchesPathFilterRules(rules, candidatePaths, {
    workspaceOrg,
    homeDir,
    caseInsensitive,
    platform,
    fsImpl
  });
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
