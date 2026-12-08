'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { parseSemver, compareSemver } = require('../contracts/semver');
const { isDisallowedWorkerEnvVar } = require('../contracts/capability-policy');

const ADAPTER_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const DEFAULT_TIMEOUT_MS = 120000;
const MIN_TIMEOUT_MS = 200;
const MAX_TIMEOUT_MS = 30 * 60 * 1000;
const MAX_OUTPUT_CHARS = 512 * 1024;
const MAX_SESSION_EVENTS = 2000;
const KILL_GRACE_MS = 400;

function makeError(code, message) {
  const err = new Error(`${code}: ${message}`);
  err.code = code;
  return err;
}

function clampTimeoutMs(value, fallback = DEFAULT_TIMEOUT_MS) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.round(n)));
}

function sanitizeEnvOverrides(rawEnv) {
  if (!rawEnv || typeof rawEnv !== 'object' || Array.isArray(rawEnv)) return {};
  const out = {};
  for (const [k, v] of Object.entries(rawEnv)) {
    const key = String(k || '').trim();
    if (!key || v === undefined || v === null) continue;
    if (isDisallowedWorkerEnvVar(key)) continue;
    out[key] = String(v);
  }
  return out;
}

function buildCombinedPrompt(prompt, contextItems = []) {
  const cleanPrompt = String(prompt || '').trim();
  const items = Array.isArray(contextItems)
    ? contextItems.filter((item) => item && typeof item.text === 'string' && item.text.trim())
    : [];
  if (items.length === 0) return cleanPrompt;
  const blocks = items.map((item, idx) => {
    const role = String(item.role || 'context').trim();
    const label = String(item.label || `#${idx + 1}`).trim();
    return `[${role}: ${label}]\n${item.text.trim()}`;
  });
  return `Selected Antigravity Context:\n${blocks.join('\n\n')}\n\nTask:\n${cleanPrompt}`;
}

function expandHomePath(rawPath, homeDir) {
  const input = String(rawPath || '').trim();
  if (!input || !homeDir) return input;
  if (input === '~') return homeDir;
  if (input.startsWith('~/') || input.startsWith('~\\')) {
    return path.join(homeDir, input.slice(2));
  }
  return input;
}

function inspectExecutablePath(filePath, platform = process.platform, fsImpl = fs) {
  try {
    const stat = fsImpl.statSync(filePath);
    if (!stat.isFile()) return { ok: false, reason: 'not_a_file' };
    if (platform !== 'win32') {
      fsImpl.accessSync(filePath, fs.constants.X_OK);
    }
    return { ok: true, reason: null };
  } catch (err) {
    if (err && (err.code === 'EACCES' || err.code === 'EPERM')) {
      return { ok: false, reason: 'not_executable' };
    }
    return { ok: false, reason: 'not_found' };
  }
}

function listSemverSubdirs(baseDir, fsImpl = fs) {
  if (!baseDir) return [];
  try {
    if (!fsImpl.existsSync(baseDir)) return [];
    return fsImpl.readdirSync(baseDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => ({ dir: d.name, ver: parseSemver(d.name) }))
      .filter((x) => x.ver)
      .sort((a, b) => compareSemver(b.ver, a.ver))
      .map((x) => x.dir);
  } catch {
    return [];
  }
}

function listCommonAgentBinDirs(platform = process.platform, homeDir = os.homedir(), env = process.env, fsImpl = fs) {
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const entries = [];
  const seen = new Set();
  const pushDir = (dir, source) => {
    const clean = String(dir || '').trim();
    if (!clean) return;
    const key = platform === 'win32' ? clean.toLowerCase() : clean;
    if (seen.has(key)) return;
    seen.add(key);
    entries.push({ dir: clean, source });
  };

  if (platform === 'win32') {
    const appData = env.APPDATA || (homeDir ? pathMod.join(homeDir, 'AppData', 'Roaming') : '');
    const localAppData = env.LOCALAPPDATA || (homeDir ? pathMod.join(homeDir, 'AppData', 'Local') : '');
    if (appData) pushDir(pathMod.join(appData, 'npm'), 'npm-global');
    if (localAppData) pushDir(pathMod.join(localAppData, 'pnpm'), 'pnpm');
    if (localAppData) pushDir(pathMod.join(localAppData, 'Yarn', 'bin'), 'yarn');
    if (localAppData) pushDir(pathMod.join(localAppData, 'Volta', 'bin'), 'volta');
    if (homeDir) pushDir(pathMod.join(homeDir, '.volta', 'bin'), 'volta');
    if (env.NVM_SYMLINK) pushDir(env.NVM_SYMLINK, 'nvm-windows');
    const nvmHome = env.NVM_HOME || (appData ? pathMod.join(appData, 'nvm') : '');
    for (const verDir of listSemverSubdirs(nvmHome, fsImpl)) {
      pushDir(pathMod.join(nvmHome, verDir), 'nvm-windows');
    }
    for (const fnmBase of [appData, localAppData]) {
      if (!fnmBase) continue;
      const fnmDir = pathMod.join(fnmBase, 'fnm', 'node-versions');
      for (const verDir of listSemverSubdirs(fnmDir, fsImpl)) {
        pushDir(pathMod.join(fnmDir, verDir, 'installation'), 'fnm');
      }
    }
    if (homeDir) {
      pushDir(pathMod.join(homeDir, '.bun', 'bin'), 'bun');
      pushDir(pathMod.join(homeDir, 'scoop', 'shims'), 'scoop');
    }
    if (env.npm_config_prefix) pushDir(env.npm_config_prefix, 'npm-prefix');
    return entries;
  }

  if (platform === 'darwin') {
    pushDir('/opt/homebrew/bin', 'homebrew');
    pushDir('/usr/local/bin', 'usr-local');
    pushDir('/opt/local/bin', 'macports');
  } else {
    if (homeDir) pushDir(pathMod.join(homeDir, '.local', 'bin'), 'local-bin');
    pushDir('/usr/local/bin', 'usr-local');
  }

  if (homeDir) {
    const nvmBase = pathMod.join(homeDir, '.nvm', 'versions', 'node');
    for (const verDir of listSemverSubdirs(nvmBase, fsImpl)) {
      pushDir(pathMod.join(nvmBase, verDir, 'bin'), 'nvm');
    }
    const fnmBase = pathMod.join(homeDir, '.fnm', 'node-versions');
    for (const verDir of listSemverSubdirs(fnmBase, fsImpl)) {
      pushDir(pathMod.join(fnmBase, verDir, 'installation', 'bin'), 'fnm');
    }
    pushDir(pathMod.join(homeDir, '.volta', 'bin'), 'volta');
    pushDir(pathMod.join(homeDir, '.npm-global', 'bin'), 'npm-global');
    if (platform === 'darwin') {
      pushDir(pathMod.join(homeDir, '.local', 'bin'), 'local-bin');
      pushDir(pathMod.join(homeDir, 'Library', 'pnpm'), 'pnpm');
    }
    pushDir(pathMod.join(homeDir, '.local', 'share', 'pnpm'), 'pnpm');
    pushDir(pathMod.join(homeDir, '.bun', 'bin'), 'bun');
    pushDir(pathMod.join(homeDir, '.yarn', 'bin'), 'yarn');
    pushDir(pathMod.join(homeDir, '.config', 'yarn', 'global', 'node_modules', '.bin'), 'yarn');
  }
  if (env.npm_config_prefix) {
    pushDir(pathMod.join(env.npm_config_prefix, 'bin'), 'npm-prefix');
  }
  return entries;
}

function resolveBinaryAvailability(command, options = {}) {
  const cleanCmd = String(command || '').trim();
  if (!cleanCmd || cleanCmd.includes('\0')) {
    return { available: false, command: cleanCmd, resolvedPath: null, source: null, reason: 'invalid_command' };
  }
  const platform = options.platform || process.platform;
  const env = options.env && typeof options.env === 'object' ? options.env : process.env;
  const fsImpl = options.fsImpl || fs;
  const homeDir = options.homeDir !== undefined
    ? options.homeDir
    : (env.HOME || env.USERPROFILE || os.homedir());
  const cwd = typeof options.cwd === 'string' && options.cwd.trim() ? options.cwd.trim() : process.cwd();
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const pathExts = platform === 'win32'
    ? String(env.PATHEXT || '.COM;.EXE;.BAT;.CMD')
        .split(';')
        .map((ext) => ext.trim())
        .filter(Boolean)
    : [''];

  const buildCandidates = (basePath) => {
    if (platform !== 'win32') return [basePath];
    const hasExt = path.win32.extname(basePath).length > 0;
    if (hasExt) return [basePath];
    return [basePath, ...pathExts.map((ext) => `${basePath}${ext.toLowerCase()}`), ...pathExts.map((ext) => `${basePath}${ext}`)];
  };

  const expandedCmd = expandHomePath(cleanCmd, homeDir);
  const isExplicitPath = cleanCmd === '~' || cleanCmd.startsWith('~/') || cleanCmd.startsWith('~\\')
    || expandedCmd.includes('/') || expandedCmd.includes('\\') || pathMod.isAbsolute(expandedCmd);

  if (isExplicitPath) {
    const abs = pathMod.isAbsolute(expandedCmd) ? expandedCmd : pathMod.resolve(cwd, expandedCmd);
    let failureReason = 'not_found';
    for (const candidate of buildCandidates(abs)) {
      const check = inspectExecutablePath(candidate, platform, fsImpl);
      if (check.ok) {
        return { available: true, command: cleanCmd, resolvedPath: candidate, source: 'configured', reason: null };
      }
      if (check.reason === 'not_executable') failureReason = 'not_executable';
      else if (check.reason === 'not_a_file' && failureReason === 'not_found') failureReason = 'not_a_file';
    }
    return { available: false, command: cleanCmd, resolvedPath: null, source: null, reason: failureReason };
  }

  const rawPath = String(env.PATH || env.Path || '');
  const sep = platform === 'win32' ? ';' : ':';
  const pathDirs = rawPath
    .split(sep)
    .map((d) => d.trim().replace(/^"+|"+$/g, ''))
    .filter(Boolean)
    .map((dir) => ({ dir, source: 'path' }));

  const commonDirs = options.skipCommonDirs
    ? []
    : (Array.isArray(options.extraDirs)
        ? options.extraDirs.map((d) => (typeof d === 'string' ? { dir: d, source: 'common' } : d))
        : listCommonAgentBinDirs(platform, homeDir, env, fsImpl));

  const seenDirs = new Set();
  const searchDirs = [];
  for (const entry of [...pathDirs, ...commonDirs]) {
    const dir = String(entry?.dir || '').trim();
    if (!dir) continue;
    const key = platform === 'win32' ? dir.toLowerCase() : dir;
    if (seenDirs.has(key)) continue;
    seenDirs.add(key);
    searchDirs.push({ dir, source: entry.source || 'path' });
  }

  for (const entry of searchDirs) {
    const base = pathMod.join(entry.dir, cleanCmd);
    for (const candidate of buildCandidates(base)) {
      const check = inspectExecutablePath(candidate, platform, fsImpl);
      if (check.ok) {
        return { available: true, command: cleanCmd, resolvedPath: candidate, source: entry.source, reason: null };
      }
    }
  }
  return { available: false, command: cleanCmd, resolvedPath: null, source: null, reason: 'command_not_found' };
}

function sanitizeLocalizedStringOrMap(value) {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed || '';
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (typeof v === 'string' && v.trim()) {
        out[String(k)] = v.trim();
      }
    }
    return Object.keys(out).length > 0 ? out : '';
  }
  return '';
}

function sanitizeInstallSteps(steps) {
  if (Array.isArray(steps)) {
    return steps.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 12);
  }
  if (steps && typeof steps === 'object') {
    const out = {};
    for (const [lang, list] of Object.entries(steps)) {
      if (!Array.isArray(list)) continue;
      const cleaned = list.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 12);
      if (cleaned.length > 0) out[String(lang)] = cleaned;
    }
    return Object.keys(out).length > 0 ? out : null;
  }
  return null;
}

function sanitizeRuntimeCheck(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const command = typeof raw.command === 'string' ? raw.command.trim() : '';
  if (!command || command.includes('\0')) return null;
  const configBinPathKey = typeof raw.configBinPathKey === 'string' ? raw.configBinPathKey.trim() : '';
  return {
    command,
    ...(configBinPathKey ? { configBinPathKey } : {})
  };
}

function sanitizeInstallGuide(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const title = sanitizeLocalizedStringOrMap(raw.title);
  const summary = sanitizeLocalizedStringOrMap(raw.summary);
  const command = typeof raw.command === 'string' ? raw.command.trim() : '';
  const steps = sanitizeInstallSteps(raw.steps);
  let docsUrl = '';
  if (typeof raw.docsUrl === 'string' && /^https?:\/\/\S+$/i.test(raw.docsUrl.trim())) {
    docsUrl = raw.docsUrl.trim();
  }
  if (!title && !summary && !command && !steps && !docsUrl) return null;
  return {
    ...(title ? { title } : {}),
    ...(summary ? { summary } : {}),
    ...(command ? { command } : {}),
    ...(steps ? { steps } : {}),
    ...(docsUrl ? { docsUrl } : {})
  };
}

function killProcessGroup(procRec, signal = 'SIGTERM') {
  if (!procRec || procRec.exited) return false;
  const pid = procRec.pid;
  let signaled = false;
  if (Number.isInteger(pid) && pid > 0 && process.platform !== 'win32') {
    try {
      process.kill(-pid, signal);
      signaled = true;
    } catch {}
  }
  if (!signaled && procRec.child) {
    try {
      procRec.child.kill(signal);
      signaled = true;
    } catch {}
  }
  return signaled;
}

class ExternalAgentManager {
  constructor(options = {}) {
    this.adapters = new Map(); // fullId -> adapterRecord
    this.sessions = new Map(); // sessionId -> sessionRecord
    this.allProcesses = new Map(); // processId -> procRecord
    this.defaultCwd = options.defaultCwd ? path.resolve(options.defaultCwd) : process.cwd();
    this.defaultTimeoutMs = clampTimeoutMs(options.defaultTimeoutMs, DEFAULT_TIMEOUT_MS);
    this.killGraceMs = Number.isFinite(Number(options.killGraceMs))
      ? Math.max(50, Number(options.killGraceMs))
      : KILL_GRACE_MS;
    this.hostLogger = options.hostLogger || null;
    this.redactor = options.redactor || null;
    this.getPluginConfigFn = typeof options.getPluginConfig === 'function' ? options.getPluginConfig : null;
    this.checkEnv = options.checkEnv && typeof options.checkEnv === 'object' ? options.checkEnv : null;
    this.checkHomeDir = options.checkHomeDir;
    this.browseExecutableFn = typeof options.browseExecutable === 'function' ? options.browseExecutable : null;
    this._versionCache = new Map();
    this._sessionChangeListeners = new Set();
  }

  onSessionChanged(fn) {
    if (typeof fn !== 'function') return () => {};
    this._sessionChangeListeners.add(fn);
    return () => {
      this._sessionChangeListeners.delete(fn);
    };
  }

  _notifySessionChanged(session, reason = 'updated') {
    if (this._sessionChangeListeners.size === 0 || !session) return;
    const snapshot = this.serializeSession(session);
    for (const fn of Array.from(this._sessionChangeListeners)) {
      try {
        fn({ reason, session: snapshot });
      } catch {}
    }
  }

  redactText(text) {
    const raw = String(text ?? '');
    if (this.redactor && typeof this.redactor.redact === 'function') {
      try {
        return this.redactor.redact(raw);
      } catch {}
    }
    return raw;
  }

  registerPluginAdapter(pluginId, def = {}) {
    const cleanPluginId = String(pluginId || '').trim();
    if (!cleanPluginId) throw makeError('INVALID_PLUGIN', 'pluginId is required');
    if (!def || typeof def !== 'object') throw makeError('INVALID_ADAPTER', 'adapter definition must be an object');
    const localId = typeof def.id === 'string' ? def.id.trim() : '';
    if (!ADAPTER_ID_RE.test(localId)) {
      throw makeError('INVALID_ADAPTER_ID', 'adapter id must match /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/');
    }
    if (typeof def.sendMessage !== 'function') {
      throw makeError('INVALID_ADAPTER', 'adapter.sendMessage must be a function');
    }

    const fullId = `${cleanPluginId}:${localId}`;
    const caps = def.capabilities && typeof def.capabilities === 'object' ? def.capabilities : {};
    const record = {
      id: localId,
      fullId,
      pluginId: cleanPluginId,
      displayName: def.displayName || localId,
      description: def.description || '',
      capabilities: {
        streaming: caps.streaming !== false,
        cancel: caps.cancel !== false,
        contextHandoff: caps.contextHandoff !== false
      },
      defaultTimeoutMs: clampTimeoutMs(def.defaultTimeoutMs, this.defaultTimeoutMs),
      runtimeCheck: sanitizeRuntimeCheck(def.runtimeCheck),
      installGuide: sanitizeInstallGuide(def.installGuide),
      startSession: typeof def.startSession === 'function' ? def.startSession : null,
      sendMessage: def.sendMessage,
      cancelSession: typeof def.cancelSession === 'function' ? def.cancelSession : null,
      stopSession: typeof def.stopSession === 'function' ? def.stopSession : null
    };

    this.adapters.set(fullId, record);
    return {
      id: localId,
      fullId,
      dispose: () => this.unregisterPluginAdapter(cleanPluginId, localId)
    };
  }

  unregisterPluginAdapter(pluginId, localId) {
    const cleanPluginId = String(pluginId || '').trim();
    const cleanLocalId = String(localId || '').trim();
    const fullId = cleanLocalId.includes(':') ? cleanLocalId : `${cleanPluginId}:${cleanLocalId}`;
    const existing = this.adapters.get(fullId);
    if (!existing || existing.pluginId !== cleanPluginId) return false;
    this.adapters.delete(fullId);
    for (const session of this.sessions.values()) {
      if (session.adapterId === fullId && !['stopped', 'completed', 'cancelled', 'timed_out', 'error'].includes(session.status)) {
        void this.stopSession(session.sessionId).catch(() => {});
      } else if (session.adapterId === fullId) {
        this._killSessionProcesses(session, 'SIGKILL');
      }
    }
    return true;
  }

  unregisterPluginAdapters(pluginId) {
    const cleanPluginId = String(pluginId || '').trim();
    if (!cleanPluginId) return 0;
    let removed = 0;
    for (const [fullId, rec] of Array.from(this.adapters.entries())) {
      if (rec.pluginId === cleanPluginId) {
        this.adapters.delete(fullId);
        removed += 1;
      }
    }
    for (const session of this.sessions.values()) {
      if (session.pluginId === cleanPluginId) {
        this._clearSessionTimer(session);
        session.aborted = true;
        if (!['completed', 'cancelled', 'timed_out', 'error', 'stopped'].includes(session.status)) {
          session.status = 'stopped';
        }
        this._killSessionProcesses(session, 'SIGKILL');
      }
    }
    return removed;
  }

  _checkAdapterAvailability(rec) {
    if (!rec?.runtimeCheck) {
      return {
        checked: false,
        available: true,
        command: '',
        resolvedPath: null,
        source: null,
        reason: null,
        configBinPathKey: '',
        configuredBinPath: ''
      };
    }
    const cfg = this.getPluginConfigFn ? (this.getPluginConfigFn(rec.pluginId) || {}) : {};
    const key = rec.runtimeCheck.configBinPathKey || '';
    const configuredBin = key && typeof cfg[key] === 'string' && cfg[key].trim() ? cfg[key].trim() : '';
    const effectiveCommand = configuredBin || rec.runtimeCheck.command;
    const probe = resolveBinaryAvailability(effectiveCommand, {
      env: this.checkEnv || process.env,
      cwd: this.defaultCwd,
      homeDir: this.checkHomeDir
    });
    return {
      checked: true,
      available: probe.available,
      command: probe.command,
      resolvedPath: probe.resolvedPath,
      source: probe.source || null,
      reason: probe.reason || null,
      configBinPathKey: key,
      configuredBinPath: configuredBin
    };
  }

  _probeBinaryVersion(resolvedPath, env = process.env) {
    if (!resolvedPath) return null;
    try {
      const stat = fs.statSync(resolvedPath);
      const cached = this._versionCache.get(resolvedPath);
      if (cached && cached.mtimeMs === stat.mtimeMs) {
        return cached.version;
      }
      const binDir = path.dirname(resolvedPath);
      const sep = process.platform === 'win32' ? ';' : ':';
      const curPath = String(env.PATH || env.Path || '');
      const nextPath = curPath ? `${binDir}${sep}${curPath}` : binDir;
      const out = execFileSync(resolvedPath, ['--version'], {
        timeout: 1500,
        encoding: 'utf8',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...env, PATH: nextPath }
      });
      const firstLine = String(out || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
      const version = firstLine ? firstLine.slice(0, 80) : null;
      this._versionCache.set(resolvedPath, { mtimeMs: stat.mtimeMs, version });
      return version;
    } catch {
      return null;
    }
  }

  probeRuntime(options = {}) {
    const binPath = typeof options.binPath === 'string' ? options.binPath.trim() : '';
    const command = typeof options.command === 'string' ? options.command.trim() : '';
    const effectiveCommand = binPath || command || 'pi';
    const env = this.checkEnv || process.env;
    const avail = resolveBinaryAvailability(effectiveCommand, {
      env,
      cwd: options.cwd || this.defaultCwd,
      homeDir: this.checkHomeDir
    });
    const version = avail.available && options.includeVersion !== false
      ? this._probeBinaryVersion(avail.resolvedPath, env)
      : null;
    return {
      ok: true,
      found: avail.available,
      available: avail.available,
      command: avail.command,
      path: avail.resolvedPath || '',
      resolvedPath: avail.resolvedPath,
      source: avail.source || null,
      reason: avail.reason || null,
      version
    };
  }

  listAdapters() {
    return Array.from(this.adapters.values()).map((rec) => ({
      id: rec.id,
      fullId: rec.fullId,
      pluginId: rec.pluginId,
      displayName: rec.displayName,
      description: rec.description,
      capabilities: { ...rec.capabilities },
      defaultTimeoutMs: rec.defaultTimeoutMs,
      availability: this._checkAdapterAvailability(rec),
      installGuide: rec.installGuide ? { ...rec.installGuide } : null
    }));
  }

  resolveAdapter(adapterId) {
    const raw = String(adapterId || '').trim();
    if (!raw) throw makeError('ADAPTER_REQUIRED', 'adapterId is required');
    if (this.adapters.has(raw)) return this.adapters.get(raw);
    for (const rec of this.adapters.values()) {
      if (rec.id === raw) return rec;
    }
    throw makeError('ADAPTER_NOT_FOUND', `External agent adapter not found: ${raw}`);
  }

  _buildSessionContext(session, adapter) {
    const mgr = this;
    const config = this.getPluginConfigFn ? (this.getPluginConfigFn(adapter.pluginId) || {}) : {};
    return {
      sessionId: session.sessionId,
      adapterId: adapter.fullId,
      cwd: session.cwd,
      config,
      signal: {
        get aborted() {
          return Boolean(session.aborted);
        }
      },
      emit(event) {
        mgr.pushSessionEvent(adapter.pluginId, session.sessionId, event);
      },
      spawn(command, args = [], opts = {}) {
        return mgr.spawnForSession(adapter.pluginId, session.sessionId, {
          command,
          args,
          ...(opts && typeof opts === 'object' ? opts : {})
        });
      }
    };
  }

  _clearSessionTimer(session) {
    if (session && session.timer) {
      clearTimeout(session.timer);
      session.timer = null;
    }
  }

  _killSessionProcesses(session, signal = 'SIGTERM') {
    if (!session) return 0;
    let count = 0;
    for (const procRec of Array.from(session.processes)) {
      if (procRec.exited) continue;
      if (killProcessGroup(procRec, signal)) count += 1;
      if (signal !== 'SIGKILL' && !procRec.killEscalationTimer) {
        procRec.killEscalationTimer = setTimeout(() => {
          procRec.killEscalationTimer = null;
          if (!procRec.exited) {
            killProcessGroup(procRec, 'SIGKILL');
          }
        }, this.killGraceMs);
        procRec.killEscalationTimer.unref?.();
      }
    }
    return count;
  }

  spawnForSession(pluginId, sessionId, spec = {}) {
    const session = this.sessions.get(String(sessionId || ''));
    if (!session || session.pluginId !== pluginId) {
      throw makeError('SESSION_NOT_FOUND', `Session not found for plugin ${pluginId}: ${sessionId}`);
    }
    if (session.aborted || ['cancelled', 'timed_out', 'stopped'].includes(session.status)) {
      throw makeError('SESSION_ABORTED', `Session ${sessionId} is no longer active (${session.status})`);
    }
    const command = typeof spec.command === 'string' ? spec.command.trim() : '';
    if (!command || command.includes('\0')) {
      throw makeError('INVALID_COMMAND', 'command must be a non-empty string');
    }
    const args = Array.isArray(spec.args) ? spec.args.map((a) => String(a)) : [];
    const cwd = typeof spec.cwd === 'string' && spec.cwd.trim() ? path.resolve(spec.cwd.trim()) : session.cwd;
    const envOverrides = sanitizeEnvOverrides(spec.env);
    const mergedEnv = { ...process.env, ...envOverrides };
    const resolved = resolveBinaryAvailability(command, {
      env: this.checkEnv ? { ...this.checkEnv, ...envOverrides } : mergedEnv,
      cwd,
      homeDir: this.checkHomeDir
    });
    const spawnCommand = resolved.available && resolved.resolvedPath ? resolved.resolvedPath : command;
    if (resolved.available && resolved.resolvedPath) {
      const binDir = path.dirname(resolved.resolvedPath);
      const sep = process.platform === 'win32' ? ';' : ':';
      const curPath = String(mergedEnv.PATH || mergedEnv.Path || '');
      const parts = curPath.split(sep).filter(Boolean);
      if (!parts.includes(binDir)) {
        mergedEnv.PATH = curPath ? `${binDir}${sep}${curPath}` : binDir;
      }
    }

    const child = spawn(spawnCommand, args, {
      cwd,
      env: mergedEnv,
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe']
    });

    const processId = crypto.randomUUID();
    const procRec = {
      processId,
      sessionId: session.sessionId,
      pluginId,
      pid: typeof child.pid === 'number' ? child.pid : null,
      child,
      exited: false,
      exitCode: null,
      exitSignal: null,
      killEscalationTimer: null
    };

    session.processes.add(procRec);
    this.allProcesses.set(processId, procRec);

    let resolveWait;
    const waitPromise = new Promise((resolve) => {
      resolveWait = resolve;
    });

    const finalizeProc = (code, signal) => {
      if (procRec.exited) return;
      procRec.exited = true;
      procRec.exitCode = code ?? null;
      procRec.exitSignal = signal ?? null;
      if (procRec.killEscalationTimer) {
        clearTimeout(procRec.killEscalationTimer);
        procRec.killEscalationTimer = null;
      }
      session.processes.delete(procRec);
      this.allProcesses.delete(processId);
      if (typeof spec.onExit === 'function') {
        try { spec.onExit({ code: procRec.exitCode, signal: procRec.exitSignal }); } catch {}
      }
      resolveWait({ code: procRec.exitCode, signal: procRec.exitSignal });
    };

    if (child.stdout) {
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        if (typeof spec.onStdout === 'function') {
          try { spec.onStdout(String(chunk)); } catch {}
        }
      });
    }
    if (child.stderr) {
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk) => {
        if (typeof spec.onStderr === 'function') {
          try { spec.onStderr(String(chunk)); } catch {}
        }
      });
    }
    child.on('error', (err) => {
      if (typeof spec.onError === 'function') {
        try { spec.onError(err); } catch {}
      }
      finalizeProc(null, err?.code || 'SPAWN_ERROR');
    });
    child.on('close', (code, signal) => {
      finalizeProc(code, signal);
    });

    if (typeof spec.stdin === 'string' && child.stdin && !child.stdin.destroyed) {
      try {
        child.stdin.write(spec.stdin);
        child.stdin.end();
      } catch {}
    }

    return {
      processId,
      pid: procRec.pid,
      write(data) {
        if (procRec.exited || !child.stdin || child.stdin.destroyed) return false;
        return child.stdin.write(String(data));
      },
      endStdin() {
        if (procRec.exited || !child.stdin || child.stdin.destroyed) return false;
        child.stdin.end();
        return true;
      },
      kill(signal = 'SIGTERM') {
        return killProcessGroup(procRec, signal);
      },
      wait() {
        return waitPromise;
      }
    };
  }

  killProcessById(pluginId, processId, signal = 'SIGTERM') {
    const procRec = this.allProcesses.get(String(processId || ''));
    if (!procRec || procRec.pluginId !== pluginId) return false;
    return killProcessGroup(procRec, signal);
  }

  pushSessionEvent(pluginId, sessionId, rawEvent = {}) {
    const session = this.sessions.get(String(sessionId || ''));
    if (!session || session.pluginId !== pluginId) return false;
    const type = ['text', 'thinking', 'tool', 'status', 'error'].includes(rawEvent?.type)
      ? rawEvent.type
      : 'text';
    const text = typeof rawEvent?.text === 'string' ? this.redactText(rawEvent.text) : undefined;
    const event = {
      seq: ++session.eventSeq,
      type,
      ...(text !== undefined ? { text } : {}),
      ...(rawEvent?.status ? { status: String(rawEvent.status) } : {}),
      ...(rawEvent?.code ? { code: String(rawEvent.code) } : {}),
      ...(rawEvent?.meta && typeof rawEvent.meta === 'object' ? { meta: rawEvent.meta } : {}),
      timestamp: new Date().toISOString()
    };
    session.events.push(event);
    if (session.events.length > MAX_SESSION_EVENTS) {
      session.events.splice(0, session.events.length - MAX_SESSION_EVENTS);
    }
    if (type === 'text' && typeof text === 'string' && text.length > 0) {
      const next = session.outputText + text;
      session.outputText = next.length > MAX_OUTPUT_CHARS ? next.slice(next.length - MAX_OUTPUT_CHARS) : next;
    }
    session.updatedAt = event.timestamp;
    return true;
  }

  async startSession(params = {}) {
    const adapter = this.resolveAdapter(params.adapterId);
    const sessionId = crypto.randomUUID();
    const now = new Date().toISOString();
    const session = {
      sessionId,
      adapterId: adapter.fullId,
      adapterLocalId: adapter.id,
      pluginId: adapter.pluginId,
      title: String(params.title || adapter.displayName?.['zh-CN'] || adapter.displayName || adapter.id),
      cwd: typeof params.cwd === 'string' && params.cwd.trim() ? path.resolve(params.cwd.trim()) : this.defaultCwd,
      status: 'idle',
      createdAt: now,
      updatedAt: now,
      eventSeq: 0,
      events: [],
      outputText: '',
      error: null,
      processes: new Set(),
      timeoutMs: clampTimeoutMs(params.timeoutMs, adapter.defaultTimeoutMs),
      timer: null,
      aborted: false
    };
    this.sessions.set(sessionId, session);
    if (adapter.startSession) {
      const ctx = this._buildSessionContext(session, adapter);
      await adapter.startSession(ctx, {
        title: session.title,
        contextItems: Array.isArray(params.contextItems) ? params.contextItems : []
      });
    }
    this._notifySessionChanged(session, 'started');
    return this.serializeSession(session);
  }

  async sendMessage(params = {}) {
    let session = params.sessionId ? this.sessions.get(String(params.sessionId)) : null;
    let adapter;
    if (!session) {
      const started = await this.startSession({
        adapterId: params.adapterId,
        title: params.title,
        cwd: params.cwd,
        timeoutMs: params.timeoutMs
      });
      session = this.sessions.get(started.sessionId);
    }
    adapter = this.resolveAdapter(session.adapterId);
    if (session.status === 'running') {
      throw makeError('SESSION_BUSY', `Session ${session.sessionId} is already running`);
    }

    const prompt = String(params.prompt || '');
    const contextItems = Array.isArray(params.contextItems) ? params.contextItems : [];
    const fullPrompt = buildCombinedPrompt(prompt, contextItems);

    this._clearSessionTimer(session);
    session.aborted = false;
    session.status = 'running';
    session.error = null;
    session.outputText = '';
    session.timeoutMs = clampTimeoutMs(params.timeoutMs, session.timeoutMs || adapter.defaultTimeoutMs);
    this.pushSessionEvent(adapter.pluginId, session.sessionId, {
      type: 'status',
      status: 'running'
    });
    this._notifySessionChanged(session, 'running');

    session.timer = setTimeout(() => {
      session.timer = null;
      if (session.status !== 'running') return;
      session.aborted = true;
      session.status = 'timed_out';
      session.error = `Timed out after ${session.timeoutMs}ms`;
      this._killSessionProcesses(session, 'SIGTERM');
      this.pushSessionEvent(adapter.pluginId, session.sessionId, {
        type: 'error',
        code: 'ETIMEDOUT',
        text: session.error
      });
      this._notifySessionChanged(session, 'timed_out');
      if (adapter.cancelSession) {
        void Promise.resolve(adapter.cancelSession(this._buildSessionContext(session, adapter))).catch(() => {});
      }
    }, session.timeoutMs);
    session.timer.unref?.();

    const ctx = this._buildSessionContext(session, adapter);
    try {
      const result = await adapter.sendMessage(ctx, { prompt, contextItems, fullPrompt });
      this._clearSessionTimer(session);
      if (session.status === 'running') {
        if (result && result.ok === false) {
          session.status = 'error';
          session.error = this.redactText(result.error || 'Adapter returned failure');
          this.pushSessionEvent(adapter.pluginId, session.sessionId, {
            type: 'error',
            text: session.error
          });
        } else {
          if (result && typeof result.outputText === 'string' && result.outputText && !session.outputText) {
            this.pushSessionEvent(adapter.pluginId, session.sessionId, {
              type: 'text',
              text: result.outputText
            });
          }
          session.status = 'completed';
          this.pushSessionEvent(adapter.pluginId, session.sessionId, {
            type: 'status',
            status: 'completed'
          });
        }
      }
    } catch (err) {
      this._clearSessionTimer(session);
      if (session.status === 'running') {
        session.status = 'error';
        session.error = this.redactText(err?.message || String(err));
        this.pushSessionEvent(adapter.pluginId, session.sessionId, {
          type: 'error',
          code: err?.code || 'ADAPTER_ERROR',
          text: session.error
        });
      }
    } finally {
      this._clearSessionTimer(session);
      this._notifySessionChanged(session, session.status);
    }

    return this.serializeSession(session);
  }

  async cancelSession(sessionId) {
    const session = this.sessions.get(String(sessionId || ''));
    if (!session) throw makeError('SESSION_NOT_FOUND', `Session not found: ${sessionId}`);
    this._clearSessionTimer(session);
    session.aborted = true;
    const killed = this._killSessionProcesses(session, 'SIGTERM');
    if (session.status === 'running' || session.status === 'idle') {
      session.status = 'cancelled';
      this.pushSessionEvent(session.pluginId, session.sessionId, {
        type: 'status',
        status: 'cancelled'
      });
    }
    const adapter = this.adapters.get(session.adapterId);
    if (adapter?.cancelSession) {
      try {
        await adapter.cancelSession(this._buildSessionContext(session, adapter));
      } catch {}
    }
    this._notifySessionChanged(session, 'cancelled');
    return {
      ok: true,
      killedProcesses: killed,
      session: this.serializeSession(session)
    };
  }

  async stopSession(sessionId) {
    const session = this.sessions.get(String(sessionId || ''));
    if (!session) throw makeError('SESSION_NOT_FOUND', `Session not found: ${sessionId}`);
    this._clearSessionTimer(session);
    session.aborted = true;
    const killed = this._killSessionProcesses(session, 'SIGTERM');
    session.status = 'stopped';
    this.pushSessionEvent(session.pluginId, session.sessionId, {
      type: 'status',
      status: 'stopped'
    });
    const adapter = this.adapters.get(session.adapterId);
    if (adapter?.stopSession) {
      try {
        await adapter.stopSession(this._buildSessionContext(session, adapter));
      } catch {}
    }
    this._notifySessionChanged(session, 'stopped');
    return {
      ok: true,
      killedProcesses: killed,
      session: this.serializeSession(session)
    };
  }

  getSession(sessionId, options = {}) {
    const session = this.sessions.get(String(sessionId || ''));
    if (!session) throw makeError('SESSION_NOT_FOUND', `Session not found: ${sessionId}`);
    const sinceSeq = Number(options?.sinceSeq || 0);
    const events = sinceSeq > 0
      ? session.events.filter((ev) => ev.seq > sinceSeq)
      : session.events.slice();
    return {
      ...this.serializeSession(session),
      events,
      nextSeq: session.eventSeq
    };
  }

  listSessions() {
    return Array.from(this.sessions.values())
      .map((s) => this.serializeSession(s))
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }

  serializeSession(session) {
    return {
      sessionId: session.sessionId,
      adapterId: session.adapterId,
      adapterLocalId: session.adapterLocalId,
      pluginId: session.pluginId,
      title: session.title,
      cwd: session.cwd,
      status: session.status,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      outputText: session.outputText,
      error: session.error,
      activeProcessCount: session.processes.size,
      eventSeq: session.eventSeq
    };
  }

  async disposeAll() {
    for (const session of this.sessions.values()) {
      this._clearSessionTimer(session);
      session.aborted = true;
      if (!['completed', 'cancelled', 'timed_out', 'error', 'stopped'].includes(session.status)) {
        session.status = 'stopped';
      }
      this._killSessionProcesses(session, 'SIGKILL');
      this._notifySessionChanged(session, 'disposed');
    }
    for (const procRec of Array.from(this.allProcesses.values())) {
      if (procRec.killEscalationTimer) {
        clearTimeout(procRec.killEscalationTimer);
        procRec.killEscalationTimer = null;
      }
      killProcessGroup(procRec, 'SIGKILL');
    }
    this.allProcesses.clear();
  }

  createScopedApi(pluginId, options = {}) {
    const cleanPluginId = String(pluginId || '').trim();
    const permissions = Array.isArray(options.permissions) ? options.permissions : [];
    const auditFn = typeof options.auditFn === 'function' ? options.auditFn : () => {};
    const mgr = this;

    const assertPerm = (action, target) => {
      if (!permissions.includes('agents:adapter')) {
        const err = makeError('PERMISSION_DENIED', `${cleanPluginId} lacks agents:adapter for ${action}`);
        auditFn({
          capability: 'agents:adapter',
          action,
          target: String(target || ''),
          outcome: 'denied',
          errorCode: 'PERMISSION_DENIED',
          errorMessage: err.message
        });
        throw err;
      }
    };

    return {
      registerAdapter(def) {
        assertPerm('registerAdapter', def?.id || '');
        const handle = mgr.registerPluginAdapter(cleanPluginId, def);
        auditFn({
          capability: 'agents:adapter',
          action: 'registerAdapter',
          target: handle.fullId,
          outcome: 'allowed'
        });
        return handle;
      },
      unregisterAdapter(localId) {
        assertPerm('unregisterAdapter', localId);
        return mgr.unregisterPluginAdapter(cleanPluginId, localId);
      },
      listAdapters() {
        return mgr.listAdapters();
      },
      probeRuntime(opts = {}) {
        assertPerm('probeRuntime', opts?.binPath || opts?.command || '');
        const res = mgr.probeRuntime(opts);
        auditFn({
          capability: 'agents:adapter',
          action: 'probeRuntime',
          target: String(opts?.binPath || opts?.command || ''),
          outcome: 'allowed'
        });
        return res;
      },
      async browseExecutable(opts = {}) {
        assertPerm('browseExecutable', opts?.prompt || '');
        auditFn({
          capability: 'agents:adapter',
          action: 'browseExecutable',
          target: 'executable',
          outcome: 'allowed'
        });
        if (mgr.browseExecutableFn) {
          return await mgr.browseExecutableFn(opts);
        }
        return { ok: true, cancelled: true, path: '' };
      }
    };
  }
}

module.exports = {
  ExternalAgentManager,
  buildCombinedPrompt,
  clampTimeoutMs,
  resolveBinaryAvailability
};
