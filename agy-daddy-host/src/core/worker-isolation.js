'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  isSecretEnvVar,
  isDisallowedWorkerEnvVar,
  isForbiddenFsPath
} = require('../contracts/capability-policy');

const PROXY_ENV_KEYS = Object.freeze(new Set([
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'http_proxy',
  'https_proxy',
  'all_proxy'
]));

const BASE_ENV_WHITELIST = Object.freeze(new Set([
  'PATH',
  'HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'LANG',
  'TMPDIR',
  'TMP',
  'TEMP',
  'SystemRoot',
  'SYSTEMROOT',
  'windir',
  'WINDIR',
  'COMSPEC',
  'ComSpec',
  'PATHEXT',
  'APPDATA',
  'LOCALAPPDATA',
  'PROGRAMDATA',
  'ProgramData',
  'SHELL',
  'USER',
  'LOGNAME',
  'TERM',
  'TZ',
  'NODE_ENV',
  'NODE_TEST_CONTEXT',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'ALL_PROXY',
  'http_proxy',
  'https_proxy',
  'no_proxy',
  'all_proxy',
  'AGY_DADDY_TEST_MODE',
  'AGY_DADDY_TEST_DIR_DIALOG_RESULT',
  'AGY_DADDY_TEST_SAVE_DIALOG_RESULT',
  'AGY_DADDY_STATE_DIR',
  'AGY_DADDY_PLUGINS_DIR'
]));

const BASE_ENV_PREFIXES = Object.freeze(['LC_', 'XDG_']);

function isBaseEnvAllowed(key) {
  if (!key || typeof key !== 'string') return false;
  if (BASE_ENV_WHITELIST.has(key)) return true;
  return BASE_ENV_PREFIXES.some((prefix) => key.startsWith(prefix));
}

function sanitizeProxyUrl(rawValue) {
  const trimmed = String(rawValue || '').trim();
  if (!trimmed) return null;
  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed);
  try {
    const parsed = new URL(hasScheme ? trimmed : `http://${trimmed}`);
    if (!parsed.username && !parsed.password) {
      return trimmed;
    }
    parsed.username = '';
    parsed.password = '';
    let formatted = parsed.toString();
    if (!hasScheme) {
      formatted = formatted.replace(/^http:\/\//i, '');
    }
    if (!trimmed.endsWith('/') && parsed.pathname === '/' && !parsed.search && !parsed.hash) {
      formatted = formatted.replace(/\/$/, '');
    }
    return formatted;
  } catch {
    if (trimmed.includes('@')) return null;
    return trimmed;
  }
}

function isExistingDir(targetPath) {
  try {
    return fs.existsSync(targetPath) && fs.statSync(targetPath).isDirectory();
  } catch {
    return false;
  }
}

function sanitizePathEnv(rawPath, options = {}) {
  const { homeDir = os.homedir(), filterExistingDirs = false } = options;
  const parts = String(rawPath || '').split(path.delimiter).filter(Boolean);
  const kept = [];
  for (const dir of parts) {
    const check = isPathSafeForPermission(dir, homeDir);
    if (!check.ok) continue;
    if (filterExistingDirs && !isExistingDir(check.real)) continue;
    kept.push(dir);
  }
  return kept.join(path.delimiter);
}

function buildWorkerEnv(sourceEnv = process.env, options = {}) {
  const {
    pluginId = '',
    hostDir = '',
    trustLevel = 'T2',
    grantedEnv = [],
    homeDir = os.homedir(),
    filterExistingPathDirs = false
  } = options;

  const env = {};
  const passedKeys = [];
  const blockedSecretKeys = [];
  const src = sourceEnv && typeof sourceEnv === 'object' ? sourceEnv : {};
  const allowedDeclared = new Set(Array.isArray(grantedEnv) ? grantedEnv : []);

  for (const [key, val] of Object.entries(src)) {
    if (val === undefined) continue;
    if (isDisallowedWorkerEnvVar(key)) {
      if (isSecretEnvVar(key)) blockedSecretKeys.push(key);
      continue;
    }
    if (isBaseEnvAllowed(key) || allowedDeclared.has(key)) {
      if (PROXY_ENV_KEYS.has(key)) {
        const cleanProxy = sanitizeProxyUrl(val);
        if (!cleanProxy) continue;
        env[key] = cleanProxy;
      } else if (key === 'PATH') {
        env[key] = sanitizePathEnv(val, { homeDir, filterExistingDirs: Boolean(filterExistingPathDirs) });
      } else {
        env[key] = String(val);
      }
      passedKeys.push(key);
    }
  }

  // 若 T0 插件未来也走 worker，允许其声明的显式非基础变量；非 T0 绝不放行凭证或高危注入变量
  if (trustLevel === 'T0') {
    for (const varName of allowedDeclared) {
      if (Object.prototype.hasOwnProperty.call(src, varName) && src[varName] !== undefined) {
        env[varName] = PROXY_ENV_KEYS.has(varName)
          ? (sanitizeProxyUrl(src[varName]) || '')
          : String(src[varName]);
        if (!passedKeys.includes(varName)) passedKeys.push(varName);
      }
    }
  }

  env.AGY_DADDY_WORKER = '1';
  if (pluginId) env.AGY_DADDY_PLUGIN_ID = String(pluginId);
  if (hostDir) env.AGY_DADDY_HOST_DIR = String(hostDir);

  return {
    env,
    passedKeys: passedKeys.sort(),
    blockedSecretKeys: blockedSecretKeys.sort()
  };
}

function resolveNodePermissionFlag(allowedFlags = process.allowedNodeEnvironmentFlags) {
  if (allowedFlags && typeof allowedFlags.has === 'function') {
    if (allowedFlags.has('--permission')) return '--permission';
    if (allowedFlags.has('--experimental-permission')) return '--experimental-permission';
  }
  return null;
}

function expandUserPath(rawPath, homeDir = os.homedir()) {
  const val = String(rawPath || '').trim();
  if (!val) return '';
  if (val === '~') return homeDir;
  if (val.startsWith('~/') || val.startsWith('~\\')) {
    return path.join(homeDir, val.slice(2));
  }
  return val;
}

function safeRealpath(rawPath) {
  if (!rawPath) return rawPath;
  const resolved = path.resolve(String(rawPath));
  const nativeRealpath = fs.realpathSync.native || fs.realpathSync;
  try {
    return nativeRealpath(resolved);
  } catch {
    try {
      const parentReal = nativeRealpath(path.dirname(resolved));
      return path.join(parentReal, path.basename(resolved));
    } catch {
      return resolved;
    }
  }
}

function isPathSafeForPermission(rawPath, homeDir = os.homedir()) {
  if (isForbiddenFsPath(rawPath, { homeDir })) return { ok: false, resolved: '', real: '' };
  const expanded = expandUserPath(rawPath, homeDir);
  if (!expanded || isForbiddenFsPath(expanded, { homeDir })) return { ok: false, resolved: '', real: '' };
  const resolved = path.resolve(expanded);
  if (isForbiddenFsPath(resolved, { homeDir })) return { ok: false, resolved: '', real: '' };
  const real = safeRealpath(resolved);
  if (isForbiddenFsPath(real, { homeDir })) return { ok: false, resolved: '', real: '' };
  return { ok: true, resolved, real };
}

function addPathWithRealpath(targetSet, rawPath, homeDir = os.homedir()) {
  const check = isPathSafeForPermission(rawPath, homeDir);
  if (!check.ok) return false;
  targetSet.add(check.resolved);
  if (check.real) targetSet.add(check.real);
  return true;
}

function collectCliTrustedWorkspaceDirs(settingsPath, homeDir) {
  if (!settingsPath) return [];
  try {
    const check = isPathSafeForPermission(settingsPath, homeDir);
    if (!check.ok || !fs.existsSync(check.real)) return [];
    const parsed = JSON.parse(fs.readFileSync(check.real, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.trustedWorkspaces)) {
      return [];
    }
    return parsed.trustedWorkspaces
      .filter((item) => typeof item === 'string' && item.trim() && isPathSafeForPermission(item, homeDir).ok);
  } catch {
    return [];
  }
}

function buildWorkerPermissionArgs(options = {}) {
  const {
    pluginDir,
    pluginDataDir,
    hostDir,
    grantedPermissions = [],
    grantedFsPaths = [],
    grantedFsWritePaths = [],
    grantedEnv = [],
    workspaceRoots = [],
    sourceEnv = process.env,
    homeDir = os.homedir(),
    allowedFlags = process.allowedNodeEnvironmentFlags
  } = options;

  const permFlag = resolveNodePermissionFlag(allowedFlags);
  const perms = new Set(Array.isArray(grantedPermissions) ? grantedPermissions : []);
  const envSet = new Set(Array.isArray(grantedEnv) ? grantedEnv : []);
  const fsReadSet = new Set();
  const fsWriteSet = new Set();

  if (pluginDataDir) {
    try {
      fs.mkdirSync(pluginDataDir, { recursive: true });
    } catch {}
    addPathWithRealpath(fsReadSet, pluginDataDir, homeDir);
    addPathWithRealpath(fsWriteSet, pluginDataDir, homeDir);
  }

  if (hostDir) {
    const resolvedHost = path.resolve(expandUserPath(hostDir, homeDir));
    addPathWithRealpath(fsReadSet, path.join(resolvedHost, 'src'), homeDir);
    addPathWithRealpath(fsReadSet, path.join(resolvedHost, 'package.json'), homeDir);
    const hostNodeModules = path.join(resolvedHost, 'node_modules');
    if (isExistingDir(hostNodeModules)) {
      addPathWithRealpath(fsReadSet, hostNodeModules, homeDir);
    }
  }
  if (pluginDir) addPathWithRealpath(fsReadSet, pluginDir, homeDir);

  if (perms.has('fs:brain-read')) {
    addPathWithRealpath(fsReadSet, path.join(homeDir, '.gemini', 'antigravity', 'brain'), homeDir);
    addPathWithRealpath(fsReadSet, path.join(homeDir, '.gemini', 'antigravity', 'conversations'), homeDir);
    addPathWithRealpath(fsReadSet, path.join(homeDir, '.gemini', 'antigravity', 'conversation_summaries.db'), homeDir);
    addPathWithRealpath(fsReadSet, path.join(homeDir, '.gemini', 'antigravity', 'conversation_summaries.db-wal'), homeDir);
    addPathWithRealpath(fsReadSet, path.join(homeDir, '.gemini', 'antigravity', 'conversation_summaries.db-shm'), homeDir);
    const appGlobalStorage = process.platform === 'darwin'
      ? path.join(homeDir, 'Library', 'Application Support', 'Antigravity', 'User', 'globalStorage')
      : (process.platform === 'win32'
          ? path.join(sourceEnv?.APPDATA || path.join(homeDir, 'AppData', 'Roaming'), 'Antigravity', 'User', 'globalStorage')
          : path.join(sourceEnv?.XDG_CONFIG_HOME || path.join(homeDir, '.config'), 'Antigravity', 'User', 'globalStorage'));
    addPathWithRealpath(fsReadSet, path.join(appGlobalStorage, 'state.vscdb'), homeDir);
    addPathWithRealpath(fsReadSet, path.join(appGlobalStorage, 'state.vscdb-wal'), homeDir);
    addPathWithRealpath(fsReadSet, path.join(appGlobalStorage, 'state.vscdb-shm'), homeDir);
    if (envSet.has('AGY_DADDY_BRAIN_DIR') && sourceEnv?.AGY_DADDY_BRAIN_DIR) {
      addPathWithRealpath(fsReadSet, sourceEnv.AGY_DADDY_BRAIN_DIR, homeDir);
    }
    if (envSet.has('AGY_DADDY_CONVERSATIONS_DIR') && sourceEnv?.AGY_DADDY_CONVERSATIONS_DIR) {
      addPathWithRealpath(fsReadSet, sourceEnv.AGY_DADDY_CONVERSATIONS_DIR, homeDir);
    }
    if (envSet.has('AGY_DADDY_CONVERSATION_DB_PATH') && sourceEnv?.AGY_DADDY_CONVERSATION_DB_PATH) {
      addPathWithRealpath(fsReadSet, sourceEnv.AGY_DADDY_CONVERSATION_DB_PATH, homeDir);
    }
    if (envSet.has('AGY_APP_CONFIG_PATH') && sourceEnv?.AGY_APP_CONFIG_PATH) {
      addPathWithRealpath(fsReadSet, sourceEnv.AGY_APP_CONFIG_PATH, homeDir);
    }
  }

  if (perms.has('fs:user-files')) {
    addPathWithRealpath(fsReadSet, path.join(homeDir, '.agy-daddy', 'session-org.json'), homeDir);
    for (const root of Array.isArray(workspaceRoots) ? workspaceRoots : []) {
      if (!root) continue;
      addPathWithRealpath(fsReadSet, root, homeDir);
    }
    for (const extraPath of Array.isArray(grantedFsPaths) ? grantedFsPaths : []) {
      if (!extraPath) continue;
      if (!addPathWithRealpath(fsReadSet, extraPath, homeDir)) continue;
      const normExtra = String(extraPath).replace(/\\/g, '/');
      if (normExtra.endsWith('antigravity-cli/settings.json')) {
        for (const wsDir of collectCliTrustedWorkspaceDirs(extraPath, homeDir)) {
          addPathWithRealpath(fsReadSet, wsDir, homeDir);
        }
      }
    }
    for (const writePath of Array.isArray(grantedFsWritePaths) ? grantedFsWritePaths : []) {
      if (!writePath) continue;
      if (addPathWithRealpath(fsWriteSet, writePath, homeDir)) {
        addPathWithRealpath(fsReadSet, writePath, homeDir);
      }
    }
    if (envSet.has('AGY_DADDY_CLI_SETTINGS_PATH') && sourceEnv?.AGY_DADDY_CLI_SETTINGS_PATH) {
      const cliSettingsPath = sourceEnv.AGY_DADDY_CLI_SETTINGS_PATH;
      if (addPathWithRealpath(fsReadSet, cliSettingsPath, homeDir)) {
        for (const wsDir of collectCliTrustedWorkspaceDirs(cliSettingsPath, homeDir)) {
          addPathWithRealpath(fsReadSet, wsDir, homeDir);
        }
      }
    }
    if (envSet.has('AGY_DADDY_EXPORT_DIR') && sourceEnv?.AGY_DADDY_EXPORT_DIR) {
      addPathWithRealpath(fsReadSet, sourceEnv.AGY_DADDY_EXPORT_DIR, homeDir);
    }
    if (envSet.has('AGY_DADDY_GEMINI_CONFIG_DIR') && sourceEnv?.AGY_DADDY_GEMINI_CONFIG_DIR) {
      addPathWithRealpath(fsReadSet, sourceEnv.AGY_DADDY_GEMINI_CONFIG_DIR, homeDir);
    }
    if (envSet.has('AGY_DADDY_MCP_CACHE_DIR') && sourceEnv?.AGY_DADDY_MCP_CACHE_DIR) {
      addPathWithRealpath(fsReadSet, sourceEnv.AGY_DADDY_MCP_CACHE_DIR, homeDir);
    }
  }

  const allowChildProcess = perms.has('process:spawn');
  if (allowChildProcess) {
    const rawPath = String(sourceEnv?.PATH || '');
    for (const dir of rawPath.split(path.delimiter).filter(Boolean)) {
      const check = isPathSafeForPermission(dir, homeDir);
      if (check.ok && isExistingDir(check.real)) {
        addPathWithRealpath(fsReadSet, dir, homeDir);
      }
    }
    if (process.platform === 'darwin') {
      if (isExistingDir('/opt/homebrew/bin')) addPathWithRealpath(fsReadSet, '/opt/homebrew/bin', homeDir);
      if (isExistingDir('/usr/local/bin')) addPathWithRealpath(fsReadSet, '/usr/local/bin', homeDir);
    }
  }
  const fsReadPaths = Array.from(fsReadSet);
  const fsWritePaths = Array.from(fsWriteSet);

  const execArgv = [];
  if (permFlag) {
    execArgv.push(permFlag);
    for (const p of fsReadPaths) {
      execArgv.push(`--allow-fs-read=${p}`);
    }
    for (const p of fsWritePaths) {
      execArgv.push(`--allow-fs-write=${p}`);
    }
    if (allowChildProcess) {
      execArgv.push('--allow-child-process');
    }
  }

  return {
    supported: Boolean(permFlag),
    flag: permFlag,
    execArgv,
    fsReadPaths,
    fsWritePaths,
    allowChildProcess
  };
}

module.exports = {
  BASE_ENV_WHITELIST,
  BASE_ENV_PREFIXES,
  PROXY_ENV_KEYS,
  isBaseEnvAllowed,
  sanitizeProxyUrl,
  sanitizePathEnv,
  buildWorkerEnv,
  resolveNodePermissionFlag,
  expandUserPath,
  safeRealpath,
  isPathSafeForPermission,
  buildWorkerPermissionArgs
};
