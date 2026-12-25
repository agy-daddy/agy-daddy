// @ts-check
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
const BASE_ENV_WHITELIST_UPPER = Object.freeze(new Set(Array.from(BASE_ENV_WHITELIST, (k) => k.toUpperCase())));
const BASE_ENV_PREFIXES_UPPER = Object.freeze(BASE_ENV_PREFIXES.map((p) => p.toUpperCase()));
const PROXY_ENV_KEYS_UPPER = Object.freeze(new Set(Array.from(PROXY_ENV_KEYS, (k) => k.toUpperCase())));

function isBaseEnvAllowed(key, platform = process.platform) {
  if (!key || typeof key !== 'string') return false;
  if (platform === 'win32') {
    const upper = key.toUpperCase();
    if (BASE_ENV_WHITELIST_UPPER.has(upper)) return true;
    return BASE_ENV_PREFIXES_UPPER.some((prefix) => upper.startsWith(prefix));
  }
  if (BASE_ENV_WHITELIST.has(key)) return true;
  return BASE_ENV_PREFIXES.some((prefix) => key.startsWith(prefix));
}

function getEnvValue(sourceEnv, keyName, platform = process.platform) {
  if (!sourceEnv || typeof sourceEnv !== 'object' || !keyName) return undefined;
  if (Object.prototype.hasOwnProperty.call(sourceEnv, keyName) && sourceEnv[keyName] !== undefined) {
    return sourceEnv[keyName];
  }
  if (platform === 'win32') {
    const targetUpper = String(keyName).toUpperCase();
    for (const [k, v] of Object.entries(sourceEnv)) {
      if (v !== undefined && k.toUpperCase() === targetUpper) {
        return v;
      }
    }
  }
  return undefined;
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
  const { homeDir = os.homedir(), filterExistingDirs = false, pathDelimiter = path.delimiter } = options;
  const parts = String(rawPath || '').split(pathDelimiter).filter(Boolean);
  const kept = [];
  for (const dir of parts) {
    const check = isPathSafeForPermission(dir, homeDir);
    if (!check.ok) continue;
    if (filterExistingDirs && !isExistingDir(check.real)) continue;
    kept.push(dir);
  }
  return kept.join(pathDelimiter);
}

function buildWorkerEnv(sourceEnv = process.env, options = {}) {
  const {
    pluginId = '',
    hostDir = '',
    trustLevel = 'T2',
    grantedEnv = [],
    homeDir = os.homedir(),
    filterExistingPathDirs = false,
    platform = process.platform,
    pathDelimiter = platform === 'win32' ? ';' : path.delimiter
  } = options;

  const isWin = platform === 'win32';
  const env = {};
  const passedKeys = [];
  const blockedSecretKeys = [];
  const src = sourceEnv && typeof sourceEnv === 'object' ? sourceEnv : {};
  const allowedDeclared = new Set(Array.isArray(grantedEnv) ? grantedEnv : []);
  const allowedDeclaredUpper = new Set(Array.from(allowedDeclared, (k) => String(k).toUpperCase()));

  for (const [key, val] of Object.entries(src)) {
    if (val === undefined) continue;
    if (isDisallowedWorkerEnvVar(key)) {
      if (isSecretEnvVar(key)) blockedSecretKeys.push(key);
      continue;
    }
    const declaredAllowed = isWin ? allowedDeclaredUpper.has(key.toUpperCase()) : allowedDeclared.has(key);
    if (isBaseEnvAllowed(key, platform) || declaredAllowed) {
      const isProxyKey = isWin ? PROXY_ENV_KEYS_UPPER.has(key.toUpperCase()) : PROXY_ENV_KEYS.has(key);
      const isPathKey = isWin ? key.toUpperCase() === 'PATH' : key === 'PATH';
      if (isProxyKey) {
        const cleanProxy = sanitizeProxyUrl(val);
        if (!cleanProxy) continue;
        env[key] = cleanProxy;
      } else if (isPathKey) {
        env[key] = sanitizePathEnv(val, { homeDir, filterExistingDirs: Boolean(filterExistingPathDirs), pathDelimiter });
      } else {
        env[key] = String(val);
      }
      passedKeys.push(key);
    }
  }

  // 若 T0 插件未来也走 worker，允许其声明的显式非基础变量；非 T0 绝不放行凭证或高危注入变量
  if (trustLevel === 'T0') {
    for (const varName of allowedDeclared) {
      const rawVal = getEnvValue(src, varName, platform);
      if (rawVal !== undefined) {
        const isProxyKey = isWin ? PROXY_ENV_KEYS_UPPER.has(varName.toUpperCase()) : PROXY_ENV_KEYS.has(varName);
        env[varName] = isProxyKey
          ? (sanitizeProxyUrl(rawVal) || '')
          : String(rawVal);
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

function supportsNodeAllowNetFlag(allowedFlags = process.allowedNodeEnvironmentFlags) {
  return Boolean(allowedFlags && typeof allowedFlags.has === 'function' && allowedFlags.has('--allow-net'));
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

const PERMISSION_VALUE_FLAGS = Object.freeze(new Set([
  '--allow-fs-read',
  '--allow-fs-write'
]));

const PERMISSION_BOOL_FLAGS = Object.freeze(new Set([
  '--permission',
  '--experimental-permission',
  '--allow-child-process',
  '--allow-worker',
  '--allow-addons',
  '--allow-wasi',
  '--allow-net'
]));

function quoteNodeOptionToken(token) {
  const str = String(token || '');
  if (!str) return '';
  if (!/[\s"\\]/.test(str)) return str;
  return `"${str.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function tokenizeNodeOptions(rawOptions) {
  const src = String(rawOptions || '');
  const tokens = [];
  let current = '';
  let inQuotes = false;
  let hasToken = false;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '\\' && i + 1 < src.length) {
        current += src[++i];
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      hasToken = true;
      continue;
    }
    current += ch;
    hasToken = true;
  }
  if (hasToken) tokens.push(current);
  return tokens;
}

function extractPermissionExecArgv(execArgv = process.execArgv) {
  const args = Array.isArray(execArgv) ? execArgv : [];
  const extracted = [];
  let hasPermissionFlag = false;

  for (let i = 0; i < args.length; i++) {
    const raw = typeof args[i] === 'string' ? args[i] : '';
    if (!raw) continue;
    if (raw === '--permission' || raw === '--experimental-permission') {
      hasPermissionFlag = true;
      extracted.push(raw);
      continue;
    }
    if (PERMISSION_BOOL_FLAGS.has(raw)) {
      extracted.push(raw);
      continue;
    }
    if (PERMISSION_VALUE_FLAGS.has(raw)) {
      const next = typeof args[i + 1] === 'string' ? args[i + 1] : '';
      if (next) {
        extracted.push(`${raw}=${next}`);
        i++;
      }
      continue;
    }
    const eqIdx = raw.indexOf('=');
    if (eqIdx > 0 && PERMISSION_VALUE_FLAGS.has(raw.slice(0, eqIdx))) {
      extracted.push(raw);
    }
  }

  return hasPermissionFlag ? extracted : [];
}

function buildPermissionNodeOptions(execArgv = process.execArgv) {
  const permArgs = extractPermissionExecArgv(execArgv);
  if (permArgs.length === 0) return '';
  return permArgs.map(quoteNodeOptionToken).filter(Boolean).join(' ');
}

function hasPermissionFlagInNodeOptions(rawNodeOptions) {
  const tokens = tokenizeNodeOptions(rawNodeOptions);
  for (const tok of tokens) {
    if (tok === '--permission' || tok === '--experimental-permission') {
      return true;
    }
    if (!tok.startsWith('-')) {
      return false;
    }
  }
  return false;
}

function mergePermissionNodeOptions(existingNodeOptions, execArgv = process.execArgv) {
  const permOpts = buildPermissionNodeOptions(execArgv);
  const existing = typeof existingNodeOptions === 'string' ? existingNodeOptions.trim() : '';
  if (!permOpts) return existing;
  if (existing && hasPermissionFlagInNodeOptions(existing)) {
    return existing;
  }
  return existing ? `${existing} ${permOpts}` : permOpts;
}

function findEnvKeyCaseAware(envObj, targetKey, platform = process.platform) {
  if (!envObj || typeof envObj !== 'object') return targetKey;
  if (Object.prototype.hasOwnProperty.call(envObj, targetKey)) return targetKey;
  if (platform === 'win32') {
    const upper = String(targetKey).toUpperCase();
    for (const key of Object.keys(envObj)) {
      if (key.toUpperCase() === upper) return key;
    }
  }
  return targetKey;
}

function applyPermissionNodeOptionsToEnv(targetEnv, execArgv = process.execArgv, options = {}) {
  const { platform = process.platform, mutate = false } = options;
  const permOpts = buildPermissionNodeOptions(execArgv);
  if (!permOpts) {
    return mutate ? targetEnv : { ...(targetEnv && typeof targetEnv === 'object' ? targetEnv : {}) };
  }
  const src = targetEnv && typeof targetEnv === 'object' ? targetEnv : {};
  const out = mutate ? src : { ...src };
  const key = findEnvKeyCaseAware(out, 'NODE_OPTIONS', platform);
  const existing = typeof out[key] === 'string' ? out[key] : '';
  const merged = mergePermissionNodeOptions(existing, execArgv);
  if (merged) {
    out[key] = merged;
  }
  return out;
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
    allowedFlags = process.allowedNodeEnvironmentFlags,
    platform = process.platform,
    pathDelimiter = platform === 'win32' ? ';' : path.delimiter
  } = options;

  const isWin = platform === 'win32';
  const permFlag = resolveNodePermissionFlag(allowedFlags);
  const perms = new Set(Array.isArray(grantedPermissions) ? grantedPermissions : []);
  const envSet = new Set(Array.isArray(grantedEnv) ? grantedEnv : []);
  const envSetUpper = new Set(Array.from(envSet, (k) => String(k).toUpperCase()));
  const hasEnvDeclared = (name) => (isWin ? envSetUpper.has(name.toUpperCase()) : envSet.has(name));
  const readEnvVal = (name) => getEnvValue(sourceEnv, name, platform);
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
    for (const cliRoot of ['antigravity', 'antigravity-cli']) {
      addPathWithRealpath(fsReadSet, path.join(homeDir, '.gemini', cliRoot, 'brain'), homeDir);
      addPathWithRealpath(fsReadSet, path.join(homeDir, '.gemini', cliRoot, 'conversations'), homeDir);
      addPathWithRealpath(fsReadSet, path.join(homeDir, '.gemini', cliRoot, 'conversation_summaries.db'), homeDir);
      addPathWithRealpath(fsReadSet, path.join(homeDir, '.gemini', cliRoot, 'conversation_summaries.db-wal'), homeDir);
      addPathWithRealpath(fsReadSet, path.join(homeDir, '.gemini', cliRoot, 'conversation_summaries.db-shm'), homeDir);
    }
    const appGlobalStorage = platform === 'darwin'
      ? path.join(homeDir, 'Library', 'Application Support', 'Antigravity', 'User', 'globalStorage')
      : (platform === 'win32'
          ? path.join(readEnvVal('APPDATA') || path.join(homeDir, 'AppData', 'Roaming'), 'Antigravity', 'User', 'globalStorage')
          : path.join(readEnvVal('XDG_CONFIG_HOME') || path.join(homeDir, '.config'), 'Antigravity', 'User', 'globalStorage'));
    addPathWithRealpath(fsReadSet, path.join(appGlobalStorage, 'state.vscdb'), homeDir);
    addPathWithRealpath(fsReadSet, path.join(appGlobalStorage, 'state.vscdb-wal'), homeDir);
    addPathWithRealpath(fsReadSet, path.join(appGlobalStorage, 'state.vscdb-shm'), homeDir);
    const brainEnvVal = hasEnvDeclared('AGY_DADDY_BRAIN_DIR') ? readEnvVal('AGY_DADDY_BRAIN_DIR') : null;
    if (brainEnvVal) addPathWithRealpath(fsReadSet, brainEnvVal, homeDir);
    const convDirVal = hasEnvDeclared('AGY_DADDY_CONVERSATIONS_DIR') ? readEnvVal('AGY_DADDY_CONVERSATIONS_DIR') : null;
    if (convDirVal) addPathWithRealpath(fsReadSet, convDirVal, homeDir);
    const convDbVal = hasEnvDeclared('AGY_DADDY_CONVERSATION_DB_PATH') ? readEnvVal('AGY_DADDY_CONVERSATION_DB_PATH') : null;
    if (convDbVal) addPathWithRealpath(fsReadSet, convDbVal, homeDir);
    const appCfgVal = hasEnvDeclared('AGY_APP_CONFIG_PATH') ? readEnvVal('AGY_APP_CONFIG_PATH') : null;
    if (appCfgVal) addPathWithRealpath(fsReadSet, appCfgVal, homeDir);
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
    const cliSettingsPath = hasEnvDeclared('AGY_DADDY_CLI_SETTINGS_PATH') ? readEnvVal('AGY_DADDY_CLI_SETTINGS_PATH') : null;
    if (cliSettingsPath) {
      if (addPathWithRealpath(fsReadSet, cliSettingsPath, homeDir)) {
        for (const wsDir of collectCliTrustedWorkspaceDirs(cliSettingsPath, homeDir)) {
          addPathWithRealpath(fsReadSet, wsDir, homeDir);
        }
      }
    }
    const exportDirVal = hasEnvDeclared('AGY_DADDY_EXPORT_DIR') ? readEnvVal('AGY_DADDY_EXPORT_DIR') : null;
    if (exportDirVal) addPathWithRealpath(fsReadSet, exportDirVal, homeDir);
    const geminiCfgVal = hasEnvDeclared('AGY_DADDY_GEMINI_CONFIG_DIR') ? readEnvVal('AGY_DADDY_GEMINI_CONFIG_DIR') : null;
    if (geminiCfgVal) addPathWithRealpath(fsReadSet, geminiCfgVal, homeDir);
    const mcpCacheVal = hasEnvDeclared('AGY_DADDY_MCP_CACHE_DIR') ? readEnvVal('AGY_DADDY_MCP_CACHE_DIR') : null;
    if (mcpCacheVal) addPathWithRealpath(fsReadSet, mcpCacheVal, homeDir);
  }

  const allowChildProcess = perms.has('process:spawn');
  if (allowChildProcess) {
    const rawPath = String(readEnvVal('PATH') || '');
    for (const dir of rawPath.split(pathDelimiter).filter(Boolean)) {
      const check = isPathSafeForPermission(dir, homeDir);
      if (check.ok && isExistingDir(check.real)) {
        addPathWithRealpath(fsReadSet, dir, homeDir);
      }
    }
    if (platform === 'darwin') {
      if (isExistingDir('/opt/homebrew/bin')) addPathWithRealpath(fsReadSet, '/opt/homebrew/bin', homeDir);
      else addPathWithRealpath(fsReadSet, '/opt/homebrew/bin/cloudflared', homeDir);
      if (isExistingDir('/usr/local/bin')) addPathWithRealpath(fsReadSet, '/usr/local/bin', homeDir);
      else addPathWithRealpath(fsReadSet, '/usr/local/bin/cloudflared', homeDir);
    } else if (platform === 'win32' && process.platform === 'win32') {
      for (const winDir of ['C:\\Program Files (x86)\\cloudflared', 'C:\\Program Files\\cloudflared']) {
        if (isExistingDir(winDir)) addPathWithRealpath(fsReadSet, winDir, homeDir);
        addPathWithRealpath(fsReadSet, path.join(winDir, 'cloudflared.exe'), homeDir);
      }
    }
  }
  const allowNet = perms.has('net:listen') || Array.from(perms).some((p) => typeof p === 'string' && p.startsWith('net:outbound:') && p.length > 'net:outbound:'.length);
  const allowNetFlagSupported = supportsNodeAllowNetFlag(allowedFlags);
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
    if (allowNet && allowNetFlagSupported) {
      execArgv.push('--allow-net');
    }
  }

  return {
    supported: Boolean(permFlag),
    flag: permFlag,
    execArgv,
    nodeOptions: buildPermissionNodeOptions(execArgv),
    fsReadPaths,
    fsWritePaths,
    allowChildProcess,
    allowNet
  };
}

module.exports = {
  BASE_ENV_WHITELIST,
  BASE_ENV_PREFIXES,
  PROXY_ENV_KEYS,
  isBaseEnvAllowed,
  getEnvValue,
  sanitizeProxyUrl,
  sanitizePathEnv,
  buildWorkerEnv,
  resolveNodePermissionFlag,
  supportsNodeAllowNetFlag,
  expandUserPath,
  safeRealpath,
  isPathSafeForPermission,
  quoteNodeOptionToken,
  tokenizeNodeOptions,
  extractPermissionExecArgv,
  buildPermissionNodeOptions,
  hasPermissionFlagInNodeOptions,
  mergePermissionNodeOptions,
  applyPermissionNodeOptionsToEnv,
  buildWorkerPermissionArgs
};
