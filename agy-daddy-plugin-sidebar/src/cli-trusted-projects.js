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

function readCliTrustedProjects({
  workspaceOrg,
  settingsPath = '',
  homeDir = '',
  env = process.env,
  fsImpl = fs,
  caseInsensitive = IS_CASE_INSENSITIVE_FS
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

  const out = [];
  const seenKeys = new Set();

  for (const raw of rawPaths) {
    const norm = normalizeFn(raw);
    if (!norm) continue;
    if (isForbiddenFn(norm) || isTempBridgeFn(norm)) continue;
    if (!isAccessibleDirectory(norm, fsImpl)) continue;
    const canon = canonicalizeFn(norm) || norm;
    if (!canon || isForbiddenFn(canon) || isTempBridgeFn(canon)) continue;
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
  isAccessibleDirectory,
  readCliTrustedProjects
};
