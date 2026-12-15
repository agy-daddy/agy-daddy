// @ts-check
'use strict';

const cp = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ANTIGRAVITY_SUBCOMMAND_USAGE_ARGS = Object.freeze(['usage', '--json']);

const ANTIGRAVITY_USAGE_ARGS = Object.freeze([
  '-p',
  '/usage',
  '--output-format',
  'json',
  '--print-timeout',
  '20s'
]);

const ANTIGRAVITY_VERSION_ARGS = Object.freeze(['--version']);
const ANTIGRAVITY_MIN_USAGE_VERSION = '1.1.11';
const ANTIGRAVITY_USAGE_TIMEOUT_MS = 30_000;
const ANTIGRAVITY_VERSION_TIMEOUT_MS = 5_000;
const ANTIGRAVITY_USAGE_MAX_OUTPUT_BYTES = 512 * 1024;
const ANTIGRAVITY_PROBE_ENV = Object.freeze({ AGY_CLI_DISABLE_AUTO_UPDATE: 'true' });

const SESSION_WINDOW_MINUTES = 300;
const WEEKLY_WINDOW_MINUTES = 10_080;
const AGY_MESSAGE_MAX_LENGTH = 160;
const MAX_CACHED_HOST_VERSIONS = 16;
const LOGIN_SHELL_TIMEOUT_MS = 3_000;

const PROXY_ENV_KEYS = Object.freeze([
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'ALL_PROXY',
  'http_proxy',
  'https_proxy',
  'no_proxy',
  'all_proxy'
]);

const AGY_ERROR_PREFIX = 'AGY_ERROR:';
const SIGNED_OUT_PHRASES = Object.freeze([
  'not logged into antigravity',
  'not logged in',
  'not signed in',
  'not authenticated',
  'not-authenticated',
  'unauthenticated',
  'run agy login',
  'please sign in',
  'please log in',
  'sign in to antigravity',
  'no credentials',
  'authentication required'
]);

const EMAIL_PATTERN = /(^|[\s@<("'`=:,])[^\s@<>"'`]+@[^\s@<>"'`]+\.[^\s@<>"'`]+/g;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const OAUTH_TOKEN_PATTERN = /\bya29\.[A-Za-z0-9._-]{8,}/g;
const TOKEN_LIKE_PATTERN = /[\w-]{32,}/g;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
// eslint-disable-next-line no-control-regex
const TERMINAL_CONTROL_PATTERN = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|[\x00-\x08\x0b-\x1f\x7f]/g;

const unsupportedUsageRuntimes = new Set();
let verifiedHostVersionsByRunner = new WeakMap();
let loginShellPathCache = new Map();

function clearCliCaches() {
  verifiedHostVersionsByRunner = new WeakMap();
  loginShellPathCache = new Map();
}

function resetUnsupportedUsageRuntimes() {
  unsupportedUsageRuntimes.clear();
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(value) {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function readEnvCaseInsensitive(env, key) {
  if (!env || typeof env !== 'object') return undefined;
  if (Object.prototype.hasOwnProperty.call(env, key) && env[key] !== undefined) {
    return env[key];
  }
  const upperKey = String(key).toUpperCase();
  for (const [envKey, value] of Object.entries(env)) {
    if (value !== undefined && envKey.toUpperCase() === upperKey) {
      return value;
    }
  }
  return undefined;
}

function resolvePathEnvKey(env, platform = process.platform) {
  if (platform !== 'win32') return 'PATH';
  for (const key of Object.keys(env || {})) {
    if (key.toUpperCase() === 'PATH') return key;
  }
  return 'Path';
}

function splitPathEntries(pathValue, platform = process.platform) {
  const delimiter = platform === 'win32' ? ';' : ':';
  return String(pathValue || '')
    .split(delimiter)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function normalizePathEntry(entry, platform = process.platform) {
  if (platform === 'win32') {
    return entry.replace(/^"(.*)"$/, '$1').toLowerCase();
  }
  return entry;
}

function mergePathEntries(lists, platform = process.platform) {
  const isWin = platform === 'win32';
  const delimiter = isWin ? ';' : ':';
  const seen = new Set();
  const merged = [];
  for (const entries of lists) {
    for (const raw of entries || []) {
      const cleaned = isWin ? String(raw).replace(/^"(.*)"$/, '$1').trim() : String(raw).trim();
      if (!cleaned) continue;
      const key = normalizePathEntry(cleaned, platform);
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(cleaned);
    }
  }
  return merged.join(delimiter);
}

function resolveHomeDir(env = process.env, platform = process.platform) {
  if (platform === 'win32') {
    return (
      readEnvCaseInsensitive(env, 'USERPROFILE') ||
      readEnvCaseInsensitive(env, 'HOME') ||
      os.homedir()
    );
  }
  return env.HOME || env.USERPROFILE || os.homedir();
}

function getAgyInstallDirectories(env = process.env, platform = process.platform) {
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;
  const homePath = resolveHomeDir(env, platform);
  const dirs = [];
  if (homePath) {
    dirs.push(pathImpl.join(homePath, '.local', 'bin'));
  }
  if (platform === 'win32') {
    const localAppData =
      readEnvCaseInsensitive(env, 'LOCALAPPDATA') ||
      (homePath ? path.win32.join(homePath, 'AppData', 'Local') : '');
    if (localAppData) {
      dirs.push(path.win32.join(localAppData, 'agy', 'bin'));
    }
  }
  return [...new Set(dirs.filter(Boolean))];
}

function buildAgyProbeEnv(baseEnv = process.env, options = {}) {
  const platform = options.platform || process.platform;
  const fallbackEnv = options.fallbackEnv !== undefined ? options.fallbackEnv : process.env;
  const proxyEnv = options.proxyEnv && typeof options.proxyEnv === 'object' ? options.proxyEnv : null;

  const env = {};
  if (baseEnv && typeof baseEnv === 'object') {
    for (const [key, value] of Object.entries(baseEnv)) {
      if (value !== undefined) {
        env[key] = String(value);
      }
    }
  }

  if (platform === 'win32') {
    for (const key of Object.keys(env)) {
      if (key.toUpperCase() === 'AGY_CLI_DISABLE_AUTO_UPDATE' && key !== 'AGY_CLI_DISABLE_AUTO_UPDATE') {
        delete env[key];
      }
    }
  }

  for (const key of PROXY_ENV_KEYS) {
    if (proxyEnv && Object.prototype.hasOwnProperty.call(proxyEnv, key) && proxyEnv[key] !== undefined && proxyEnv[key] !== '') {
      env[key] = String(proxyEnv[key]);
    } else if (env[key] === undefined && fallbackEnv && fallbackEnv[key] !== undefined && fallbackEnv[key] !== '') {
      env[key] = String(fallbackEnv[key]);
    }
  }

  env.AGY_CLI_DISABLE_AUTO_UPDATE = ANTIGRAVITY_PROBE_ENV.AGY_CLI_DISABLE_AUTO_UPDATE;
  return env;
}

/** @param {Record<string, any>} [opts] */
async function runProcessAsync({
  program,
  args = [],
  env = process.env,
  timeoutMs = ANTIGRAVITY_USAGE_TIMEOUT_MS,
  maxOutputBytes = ANTIGRAVITY_USAGE_MAX_OUTPUT_BYTES,
  signal,
  spawnFn = cp.spawn
} = {}) {
  if (signal?.aborted) {
    return {
      code: null,
      signal: null,
      stdout: '',
      stderr: '',
      timedOut: false,
      outputTruncated: false,
      aborted: true
    };
  }

  return await new Promise((resolve) => {
    let settled = false;
    let timedOut = false;
    let outputTruncated = false;
    let aborted = false;
    let timeoutTimer = null;
    let killTimer = null;
    let totalBytes = 0;
    const stdoutChunks = [];
    const stderrChunks = [];

    /** @type {import('node:child_process').SpawnOptionsWithoutStdio} */
    const spawnOpts = {
      env,
      stdio: /** @type {any} */ (['ignore', 'pipe', 'pipe']),
      windowsHide: true
    };
    if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(String(program || ''))) {
      spawnOpts.shell = true;
    }

    let child;
    try {
      child = spawnFn(program, [...args], spawnOpts);
    } catch (err) {
      resolve({
        code: null,
        signal: null,
        stdout: '',
        stderr: '',
        timedOut: false,
        outputTruncated: false,
        aborted: false,
        error: err
      });
      return;
    }

    function forceKillAfterGrace() {
      if (killTimer) return;
      killTimer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch {}
      }, 300);
      if (typeof killTimer.unref === 'function') killTimer.unref();
    }

    function terminateChild() {
      try { child.kill('SIGTERM'); } catch {}
      forceKillAfterGrace();
    }

    function cleanup() {
      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      if (killTimer) {
        clearTimeout(killTimer);
        killTimer = null;
      }
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
    }

    function finish(extra = {}) {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        code: extra.code !== undefined ? extra.code : null,
        signal: extra.signal !== undefined ? extra.signal : null,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        timedOut,
        outputTruncated,
        aborted,
        ...(extra.error ? { error: extra.error } : {})
      });
    }

    function onAbort() {
      if (settled) return;
      aborted = true;
      terminateChild();
    }

    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timeoutTimer = setTimeout(() => {
        if (settled) return;
        timedOut = true;
        terminateChild();
      }, timeoutMs);
      if (typeof timeoutTimer.unref === 'function') timeoutTimer.unref();
    }

    function appendChunk(targetChunks, chunk) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
      if (outputTruncated) return;
      if (Number.isFinite(maxOutputBytes) && maxOutputBytes > 0 && totalBytes + buf.length > maxOutputBytes) {
        const remaining = Math.max(0, maxOutputBytes - totalBytes);
        if (remaining > 0) {
          targetChunks.push(buf.subarray(0, remaining));
          totalBytes += remaining;
        }
        outputTruncated = true;
        terminateChild();
        return;
      }
      targetChunks.push(buf);
      totalBytes += buf.length;
    }

    child.stdout?.on('data', (chunk) => appendChunk(stdoutChunks, chunk));
    child.stderr?.on('data', (chunk) => appendChunk(stderrChunks, chunk));

    child.once('error', (err) => {
      finish({ error: err });
    });

    child.once('close', (code, exitSignal) => {
      finish({ code, signal: exitSignal });
    });
  });
}

async function resolveLoginShellPath(options = {}) {
  const platform = options.platform || process.platform;
  if (platform === 'win32') return null;

  const env = options.env || process.env;
  const shell = readString(env.SHELL) || '/bin/sh';
  const cacheKey = `${shell}\0${env.HOME || ''}`;
  if (!options.bypassCache && loginShellPathCache.has(cacheKey)) {
    return loginShellPathCache.get(cacheKey);
  }

  const runShell = options.runShellCommand || runProcessAsync;
  try {
    const res = await runShell({
      program: shell,
      args: ['-lc', 'printf %s "$PATH"'],
      env: { ...env },
      timeoutMs: LOGIN_SHELL_TIMEOUT_MS,
      maxOutputBytes: 64 * 1024,
      signal: options.signal,
      spawnFn: options.spawnFn
    });
    if (res && res.code === 0 && !res.timedOut && !res.aborted && !res.error) {
      const shellPath = String(res.stdout || '').trim();
      if (shellPath) {
        loginShellPathCache.set(cacheKey, shellPath);
        return shellPath;
      }
    }
  } catch {}
  return null;
}

async function isExecutableFile(candidatePath, options = {}) {
  const platform = options.platform || process.platform;
  const statFn = options.statFn || fs.promises.stat;
  const accessFn = options.accessFn || fs.promises.access;
  try {
    const info = await statFn(candidatePath);
    if (!info || !info.isFile()) return false;
    if (platform !== 'win32' && typeof accessFn === 'function') {
      await accessFn(candidatePath, fs.constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

async function resolveAgyBinary(options = {}) {
  const platform = options.platform || process.platform;
  const env = options.env || process.env;
  const command = options.command || 'agy';

  let loginShellPath = null;
  if (typeof options.resolveLoginShellPath === 'function') {
    loginShellPath = await options.resolveLoginShellPath({ env, platform, signal: options.signal });
  } else if (options.probeLoginShell !== false && platform !== 'win32') {
    loginShellPath = await resolveLoginShellPath({
      env,
      platform,
      signal: options.signal,
      runShellCommand: options.runShellCommand,
      spawnFn: options.spawnFn
    });
  }

  const pathKey = resolvePathEnvKey(env, platform);
  const currentPath = env[pathKey] || readEnvCaseInsensitive(env, 'PATH') || '';
  const installDirs = getAgyInstallDirectories(env, platform);

  const searchDirs = splitPathEntries(
    mergePathEntries(
      [
        splitPathEntries(loginShellPath, platform),
        splitPathEntries(currentPath, platform),
        installDirs
      ],
      platform
    ),
    platform
  );

  if (typeof options.resolveCommand === 'function') {
    const mergedPath = searchDirs.join(platform === 'win32' ? ';' : ':');
    const resolvedEnv = { ...env, [pathKey]: mergedPath };
    return await options.resolveCommand(command, { platform, env: resolvedEnv, searchDirs });
  }

  const pathImpl = platform === 'win32' ? path.win32 : path.posix;
  const candidateNames = platform === 'win32'
    ? [`${command}.exe`, `${command}.cmd`, `${command}.bat`, command]
    : [command];

  for (const dir of searchDirs) {
    for (const name of candidateNames) {
      const candidate = pathImpl.join(dir, name);
      if (await isExecutableFile(candidate, { platform, statFn: options.statFn, accessFn: options.accessFn })) {
        return candidate;
      }
    }
  }
  return null;
}

function parseCliVersion(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const match = raw.match(/\b(\d+)\.(\d+)\.(\d+)\b/);
  if (!match) return null;
  return `${Number(match[1])}.${Number(match[2])}.${Number(match[3])}`;
}

function hasReachedAppVersion(version, minVersion = ANTIGRAVITY_MIN_USAGE_VERSION) {
  const parsedA = parseCliVersion(version);
  const parsedB = parseCliVersion(minVersion);
  if (!parsedA || !parsedB) return false;
  const partsA = parsedA.split('.').map(Number);
  const partsB = parsedB.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (partsA[i] > partsB[i]) return true;
    if (partsA[i] < partsB[i]) return false;
  }
  return true;
}

async function hostBinaryFingerprint(program, statFn = fs.promises.stat) {
  try {
    const info = await statFn(program);
    if (!info || !info.isFile()) return null;
    const dev = info.dev ?? 0;
    const ino = info.ino ?? 0;
    const size = info.size ?? 0;
    const mtimeMs = info.mtimeMs ?? 0;
    const ctimeMs = info.ctimeMs ?? 0;
    return `${program}\0${dev}:${ino}:${size}:${mtimeMs}:${ctimeMs}`;
  } catch {
    return null;
  }
}

async function verifyAgyVersion(program, options = {}) {
  const runCommand = options.runCommand || runProcessAsync;
  const statFn = options.statFn || fs.promises.stat;
  const cacheKeyObj = options.versionCacheKey || runCommand;

  const fingerprint = await hostBinaryFingerprint(program, statFn);
  let runnerCache = options.versionCache || verifiedHostVersionsByRunner.get(cacheKeyObj);
  if (fingerprint !== null && runnerCache?.has(fingerprint)) {
    const cached = runnerCache.get(fingerprint);
    const supported = hasReachedAppVersion(cached, ANTIGRAVITY_MIN_USAGE_VERSION);
    return { supported, version: cached, cached: true };
  }

  const versionRun = await runCommand({
    program,
    args: ANTIGRAVITY_VERSION_ARGS,
    env: options.env,
    timeoutMs: ANTIGRAVITY_VERSION_TIMEOUT_MS,
    maxOutputBytes: ANTIGRAVITY_USAGE_MAX_OUTPUT_BYTES,
    signal: options.signal,
    spawnFn: options.spawnFn
  });

  if (versionRun.aborted) {
    return { supported: false, version: null, aborted: true, cached: false };
  }

  const version =
    versionRun.code === 0 && !versionRun.timedOut && !versionRun.signal && !versionRun.error
      ? parseCliVersion(String(versionRun.stdout || '').trim() ? versionRun.stdout : versionRun.stderr)
      : null;

  const supported = version !== null && hasReachedAppVersion(version, ANTIGRAVITY_MIN_USAGE_VERSION);

  if (fingerprint !== null && version !== null) {
    if (!runnerCache) {
      runnerCache = new Map();
      verifiedHostVersionsByRunner.set(cacheKeyObj, runnerCache);
    }
    if (runnerCache.size >= MAX_CACHED_HOST_VERSIONS) {
      const oldest = runnerCache.keys().next().value;
      if (oldest !== undefined) runnerCache.delete(oldest);
    }
    runnerCache.set(fingerprint, version);
  }

  return { supported, version, cached: false };
}

function windowMinutesFor(windowValue) {
  if (windowValue === 'weekly') return WEEKLY_WINDOW_MINUTES;
  if (windowValue === '5h') return SESSION_WINDOW_MINUTES;
  return 0;
}

function findInStdoutEnvelopes(stdout, reader) {
  const text = String(stdout || '');
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    try {
      const parsed = JSON.parse(trimmed);
      const found = reader(parsed);
      if (found !== null && found !== undefined) return found;
    } catch {
      continue;
    }
  }
  return null;
}

function parseAgyUsageEnvelope(value) {
  if (!isRecord(value)) return null;
  if (readString(value.status) !== 'SUCCESS') return null;
  if (!isRecord(value.command) || readString(value.command.name) !== 'usage') return null;
  const data = value.command.data;
  if (!isRecord(data) || !Array.isArray(data.groups)) return null;

  const mappedGroups = [];
  const flatBuckets = [];

  for (let i = 0; i < data.groups.length; i++) {
    const group = data.groups[i];
    if (!isRecord(group)) continue;
    const groupName = readString(group.name) || readString(group.displayName) || readString(group.id);
    if (!groupName) continue;
    const rawBuckets = Array.isArray(group.buckets) ? group.buckets : [];
    const enabledBuckets = [];

    for (const rawBucket of rawBuckets) {
      if (!isRecord(rawBucket)) continue;
      if (rawBucket.disabled === true) continue;
      const id = readString(rawBucket.id);
      const fraction = rawBucket.remaining_fraction;
      if (!id || typeof fraction !== 'number' || !Number.isFinite(fraction)) continue;
      const rawWindow = readString(rawBucket.window);
      const windowMinutes = windowMinutesFor(rawWindow);
      const resetTime = readString(rawBucket.reset_time);
      const bucketName = readString(rawBucket.name);

      const normalizedBucket = {
        id,
        bucketId: id,
        name: bucketName,
        window: rawWindow || undefined,
        windowMinutes,
        remainingFraction: fraction,
        remaining_fraction: fraction,
        resetTime,
        reset_time: resetTime
      };
      enabledBuckets.push(normalizedBucket);
      flatBuckets.push({ ...normalizedBucket, groupName });
    }

    if (enabledBuckets.length > 0) {
      mappedGroups.push({
        groupId: readString(group.id) || `group-${i}`,
        displayName: groupName,
        name: groupName,
        buckets: enabledBuckets
      });
    }
  }

  if (data.groups.length === 0) {
    return {
      kind: 'empty-quota',
      groups: [],
      buckets: [],
      description: readString(data.description)
    };
  }

  if (flatBuckets.length === 0) {
    return null;
  }

  return {
    kind: 'ok',
    groups: mappedGroups,
    buckets: flatBuckets,
    description: readString(data.description)
  };
}

function parseAgyUsageStdout(stdout) {
  return findInStdoutEnvelopes(stdout, parseAgyUsageEnvelope);
}

function readAgyErrorEnvelope(stdout) {
  return findInStdoutEnvelopes(stdout, (value) => (
    isRecord(value) && readString(value.status) === 'ERROR'
      ? readString(value.error)
      : null
  ));
}

function didRunModelTurn(value) {
  if (!isRecord(value)) return false;
  if (typeof value.num_turns === 'number' && value.num_turns > 0) {
    return true;
  }
  const convId = value.conversation_id;
  return typeof convId === 'string' && convId.trim().length > 0;
}

function stdoutShowsModelTurn(stdout) {
  return findInStdoutEnvelopes(stdout, (value) => (didRunModelTurn(value) ? true : null)) === true;
}

function parseStructuredAgyErrors(output) {
  const parsed = [];
  for (const line of String(output || '').split('\n')) {
    const idx = line.indexOf(AGY_ERROR_PREFIX);
    if (idx === -1) continue;
    const payload = line.slice(idx + AGY_ERROR_PREFIX.length).trim();
    if (!payload.startsWith('{')) continue;
    try {
      const value = JSON.parse(payload);
      if (isRecord(value)) parsed.push(value);
    } catch {
      continue;
    }
  }
  return parsed;
}

function classifyStructuredAgyError(error) {
  const status = typeof error.status === 'string' ? error.status.toUpperCase() : '';
  const code = typeof error.error_code === 'number' && Number.isFinite(error.error_code) ? error.error_code : null;
  if (status === 'UNAUTHENTICATED' || code === 401) {
    return { failureKind: 'missing-credentials', signedOut: true, statusCode: 401 };
  }
  if (status === 'PERMISSION_DENIED' || code === 403) {
    return { failureKind: 'no-subscription', signedOut: false, statusCode: 403 };
  }
  if (status === 'RESOURCE_EXHAUSTED' || code === 429) {
    return { failureKind: 'rate-limited', signedOut: false, statusCode: 429 };
  }
  if (code !== null && code >= 500 && code < 600) {
    return { failureKind: 'server', signedOut: false, statusCode: code };
  }
  return null;
}

function classifyAgyFailure(output) {
  for (const err of parseStructuredAgyErrors(output)) {
    const classified = classifyStructuredAgyError(err);
    if (classified) return classified;
  }
  const lowered = String(output || '').toLowerCase();
  if (SIGNED_OUT_PHRASES.some((phrase) => lowered.includes(phrase))) {
    return { failureKind: 'missing-credentials', signedOut: true, statusCode: 401 };
  }
  return null;
}

function stderrShowsInteractiveSignIn(stderr) {
  return String(stderr || '').includes('Authentication required. Please visit the URL');
}

function formatAgyErrorForDisplay(text) {
  const cleaned = String(text || '')
    .replace(TERMINAL_CONTROL_PATTERN, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(EMAIL_PATTERN, '$1[email]')
    .replace(BEARER_PATTERN, 'Bearer [redacted]')
    .replace(JWT_PATTERN, '[redacted]')
    .replace(OAUTH_TOKEN_PATTERN, '[redacted]')
    .replace(TOKEN_LIKE_PATTERN, '[redacted]');
  if (!cleaned) return null;
  const chars = Array.from(cleaned);
  if (chars.length <= AGY_MESSAGE_MAX_LENGTH) return cleaned;
  return `${chars.slice(0, AGY_MESSAGE_MAX_LENGTH - 1).join('').trimEnd()}…`;
}

function validateProfileHomePath(rawPath, options = {}) {
  if (typeof rawPath !== 'string') {
    return { ok: false, error: 'Profile path must be a string.' };
  }
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return { ok: false, error: 'Profile path cannot be empty.' };
  }
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    return { ok: false, error: 'Profile path contains invalid control characters.' };
  }
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(trimmed)) {
    return { ok: false, error: 'Profile path cannot contain parent directory traversal.' };
  }
  const platform = options.platform || process.platform;
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;
  const baseHome = resolveHomeDir(options.env || process.env, platform);
  let expanded = trimmed;
  if (trimmed === '~' || trimmed.startsWith('~/') || (platform === 'win32' && trimmed.startsWith('~\\'))) {
    if (!baseHome) {
      return { ok: false, error: 'Unable to resolve home directory for profile path.' };
    }
    expanded = trimmed === '~' ? baseHome : pathImpl.join(baseHome, trimmed.slice(2));
  }
  if (!pathImpl.isAbsolute(expanded)) {
    return { ok: false, error: 'Profile path must be absolute or start with ~/.' };
  }
  const normalized = pathImpl.normalize(expanded);
  return { ok: true, path: normalized };
}

function normalizeProfileRootsInput(roots) {
  if (Array.isArray(roots)) {
    return roots.map((r) => String(r || '').trim()).filter(Boolean);
  }
  if (typeof roots === 'string') {
    return roots
      .split(/[\n,]/)
      .map((r) => r.trim())
      .filter(Boolean);
  }
  return ['~/.agy-profiles'];
}

function inferEmailFromProfileName(name) {
  const trimmed = String(name || '').trim().toLowerCase();
  if (!trimmed || trimmed.length > 160) return null;
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(trimmed) ? trimmed : null;
}

async function discoverAgyProfiles(roots = ['~/.agy-profiles'], options = {}) {
  const platform = options.platform || process.platform;
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;
  const readdirFn = options.readdirFn || fs.promises.readdir;
  const statFn = options.statFn || fs.promises.stat;
  const env = options.env || process.env;

  const rootList = normalizeProfileRootsInput(roots);
  const discovered = [];
  const seenPaths = new Set();

  for (const rawRoot of rootList) {
    const validatedRoot = validateProfileHomePath(rawRoot, { env, platform });
    if (!validatedRoot.ok) continue;
    let entries;
    try {
      entries = await readdirFn(validatedRoot.path, { withFileTypes: true });
    } catch {
      continue;
    }
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      const entryName = typeof entry === 'string' ? entry : entry?.name;
      if (!entryName || entryName.startsWith('.')) continue;
      if (typeof entry === 'object' && entry !== null && typeof entry.isDirectory === 'function' && !entry.isDirectory()) {
        continue;
      }
      const candidatePath = pathImpl.join(validatedRoot.path, entryName);
      const validatedProfile = validateProfileHomePath(candidatePath, { env, platform });
      if (!validatedProfile.ok || seenPaths.has(validatedProfile.path)) continue;
      seenPaths.add(validatedProfile.path);

      const tokenPath = pathImpl.join(validatedProfile.path, '.gemini', 'antigravity-cli', 'antigravity-oauth-token');
      let hasCredentials = false;
      try {
        const info = await statFn(tokenPath);
        hasCredentials = Boolean(info && (typeof info.isFile !== 'function' || info.isFile()));
      } catch {
        hasCredentials = false;
      }

      discovered.push({
        name: entryName,
        path: validatedProfile.path,
        hasCredentials,
        inferredEmail: inferEmailFromProfileName(entryName)
      });
    }
  }

  discovered.sort((a, b) => a.name.localeCompare(b.name));
  return discovered;
}

function shouldFallbackToLegacyUsage(result) {
  if (!result || result.aborted || result.timedOut || result.outputTruncated || result.error) {
    return false;
  }
  const combined = `${result.stdout || ''}\n${result.stderr || ''}`.toLowerCase();
  if (!combined.trim() && result.code && result.code !== 0) return true;
  return (
    combined.includes('unknown command') ||
    combined.includes('unknown flag') ||
    combined.includes('unrecognized') ||
    combined.includes('invalid flag')
  );
}

async function fetchAgyUsage(options = {}) {
  const platform = options.platform || process.platform;
  const runtimeKey = options.runtimeKey || 'host';
  const circuitSet = options.unsupportedRuntimes || unsupportedUsageRuntimes;
  const baseEnv = options.env || process.env;

  let isolatedProfilePath = null;
  if (options.profileHome !== undefined && options.profileHome !== null && options.profileHome !== '') {
    const validated = validateProfileHomePath(options.profileHome, { env: baseEnv, platform });
    if (!validated.ok) {
      return {
        ok: false,
        status: 'error',
        failureKind: 'invalid-profile-path',
        error: validated.error
      };
    }
    isolatedProfilePath = validated.path;
  }

  const envWithProfile = isolatedProfilePath
    ? {
        ...baseEnv,
        HOME: isolatedProfilePath,
        ...(platform === 'win32' ? { USERPROFILE: isolatedProfilePath } : {})
      }
    : baseEnv;

  const probeEnv = buildAgyProbeEnv(envWithProfile, {
    platform,
    proxyEnv: options.proxyEnv,
    fallbackEnv: options.fallbackEnv !== undefined ? options.fallbackEnv : process.env
  });

  if (circuitSet.has(runtimeKey)) {
    return {
      ok: false,
      status: 'unavailable',
      failureKind: 'circuit-breaker',
      error: 'Antigravity CLI /usage circuit breaker tripped in this process.'
    };
  }

  const program = options.program || (await resolveAgyBinary({
    command: options.command || 'agy',
    platform,
    env: baseEnv,
    signal: options.signal,
    probeLoginShell: options.probeLoginShell,
    resolveLoginShellPath: options.resolveLoginShellPath,
    runShellCommand: options.runShellCommand,
    resolveCommand: options.resolveCommand,
    statFn: options.statFn,
    accessFn: options.accessFn,
    spawnFn: options.spawnFn
  }));

  if (!program) {
    return {
      ok: false,
      status: 'unavailable',
      failureKind: 'cli-not-found',
      error: 'Antigravity CLI (agy) was not found.'
    };
  }

  const runCommand = options.runCommand || runProcessAsync;
  const versionCheck = await verifyAgyVersion(program, {
    runCommand,
    env: probeEnv,
    statFn: options.statFn,
    signal: options.signal,
    spawnFn: options.spawnFn,
    versionCache: options.versionCache,
    versionCacheKey: options.versionCacheKey
  });

  if (versionCheck.aborted || options.signal?.aborted) {
    return {
      ok: false,
      status: 'aborted',
      aborted: true,
      failureKind: 'aborted',
      error: 'Antigravity CLI check was aborted.'
    };
  }

  if (!versionCheck.supported) {
    return {
      ok: false,
      status: 'unavailable',
      failureKind: 'version-unsupported',
      version: versionCheck.version,
      error: versionCheck.version
        ? `agy ${ANTIGRAVITY_MIN_USAGE_VERSION}+ required (found ${versionCheck.version}).`
        : `Unable to determine agy version (${ANTIGRAVITY_MIN_USAGE_VERSION}+ required).`
    };
  }

  let usedSubcommand = !options.useLegacyPrintOnly;
  let result = await runCommand({
    program,
    args: usedSubcommand ? ANTIGRAVITY_SUBCOMMAND_USAGE_ARGS : ANTIGRAVITY_USAGE_ARGS,
    env: probeEnv,
    timeoutMs: options.timeoutMs || ANTIGRAVITY_USAGE_TIMEOUT_MS,
    maxOutputBytes: options.maxOutputBytes || ANTIGRAVITY_USAGE_MAX_OUTPUT_BYTES,
    signal: options.signal,
    spawnFn: options.spawnFn
  });

  if (usedSubcommand && !result.aborted && !result.timedOut && !result.outputTruncated) {
    const subReading = parseAgyUsageStdout(result.stdout);
    const subFailure = subReading ? null : classifyAgyFailure(`${result.stdout || ''}\n${result.stderr || ''}`);
    if (
      !subReading &&
      !subFailure &&
      !stderrShowsInteractiveSignIn(result.stderr) &&
      !stdoutShowsModelTurn(result.stdout) &&
      shouldFallbackToLegacyUsage(result)
    ) {
      usedSubcommand = false;
      result = await runCommand({
        program,
        args: ANTIGRAVITY_USAGE_ARGS,
        env: probeEnv,
        timeoutMs: options.timeoutMs || ANTIGRAVITY_USAGE_TIMEOUT_MS,
        maxOutputBytes: options.maxOutputBytes || ANTIGRAVITY_USAGE_MAX_OUTPUT_BYTES,
        signal: options.signal,
        spawnFn: options.spawnFn
      });
    }
  }

  if (result.aborted || options.signal?.aborted) {
    return {
      ok: false,
      status: 'aborted',
      aborted: true,
      failureKind: 'aborted',
      version: versionCheck.version,
      error: 'Antigravity CLI /usage was aborted.'
    };
  }

  if (result.outputTruncated) {
    return {
      ok: false,
      status: 'error',
      failureKind: 'output-truncated',
      version: versionCheck.version,
      error: 'Antigravity CLI /usage output exceeded 512KB limit.'
    };
  }

  const reading = parseAgyUsageStdout(result.stdout);

  if (!reading && (result.timedOut || result.code !== 0) && stderrShowsInteractiveSignIn(result.stderr)) {
    return {
      ok: false,
      status: 'unavailable',
      failureKind: 'missing-credentials',
      signedOut: true,
      signInHold: true,
      version: versionCheck.version,
      error: 'Authentication required. Sign in with `agy` and refresh manually.'
    };
  }

  if (!reading && stdoutShowsModelTurn(result.stdout)) {
    circuitSet.add(runtimeKey);
    return {
      ok: false,
      status: 'unavailable',
      failureKind: 'circuit-breaker',
      circuitTripped: true,
      version: versionCheck.version,
      error: 'Antigravity CLI /usage triggered a model turn; polling disabled for this process.'
    };
  }

  if (result.timedOut) {
    return {
      ok: false,
      status: 'error',
      failureKind: 'timeout',
      version: versionCheck.version,
      error: 'Antigravity CLI /usage timed out.'
    };
  }

  if (!reading) {
    const combinedOutput = `${result.stdout || ''}\n${result.stderr || ''}`;
    const failure = classifyAgyFailure(combinedOutput);
    if (failure) {
      return {
        ok: false,
        status: failure.signedOut ? 'unavailable' : 'error',
        failureKind: failure.failureKind,
        signedOut: failure.signedOut,
        statusCode: failure.statusCode,
        version: versionCheck.version,
        error: formatAgyErrorForDisplay(readAgyErrorEnvelope(result.stdout) || combinedOutput) || failure.failureKind
      };
    }

    const envelopeErr = formatAgyErrorForDisplay(readAgyErrorEnvelope(result.stdout) || '');
    if (envelopeErr) {
      return {
        ok: false,
        status: 'error',
        failureKind: 'parse-error',
        version: versionCheck.version,
        error: envelopeErr
      };
    }

    return {
      ok: false,
      status: 'error',
      failureKind: 'parse-error',
      version: versionCheck.version,
      error: result.code && result.code !== 0
        ? `Antigravity CLI /usage failed (exit ${result.code}).`
        : 'Antigravity CLI /usage returned an unreadable payload.'
    };
  }

  if (reading.kind === 'empty-quota') {
    return {
      ok: false,
      status: 'unavailable',
      failureKind: 'empty-quota',
      version: versionCheck.version,
      error: 'agy reported no quota for this account.'
    };
  }

  return {
    ok: true,
    status: 'ok',
    version: versionCheck.version,
    quotaSummaryRes: { groups: reading.groups },
    buckets: reading.buckets,
    description: reading.description
  };
}

module.exports = {
  ANTIGRAVITY_SUBCOMMAND_USAGE_ARGS,
  ANTIGRAVITY_USAGE_ARGS,
  ANTIGRAVITY_VERSION_ARGS,
  ANTIGRAVITY_MIN_USAGE_VERSION,
  ANTIGRAVITY_USAGE_TIMEOUT_MS,
  ANTIGRAVITY_VERSION_TIMEOUT_MS,
  ANTIGRAVITY_USAGE_MAX_OUTPUT_BYTES,
  ANTIGRAVITY_PROBE_ENV,
  SESSION_WINDOW_MINUTES,
  WEEKLY_WINDOW_MINUTES,
  AGY_MESSAGE_MAX_LENGTH,
  clearCliCaches,
  resetUnsupportedUsageRuntimes,
  getAgyInstallDirectories,
  buildAgyProbeEnv,
  validateProfileHomePath,
  normalizeProfileRootsInput,
  discoverAgyProfiles,
  runProcessAsync,
  resolveLoginShellPath,
  resolveAgyBinary,
  parseCliVersion,
  hasReachedAppVersion,
  hostBinaryFingerprint,
  verifyAgyVersion,
  windowMinutesFor,
  parseAgyUsageEnvelope,
  parseAgyUsageStdout,
  readAgyErrorEnvelope,
  didRunModelTurn,
  stdoutShowsModelTurn,
  classifyAgyFailure,
  stderrShowsInteractiveSignIn,
  formatAgyErrorForDisplay,
  fetchAgyUsage
};
