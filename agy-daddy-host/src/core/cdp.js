// @ts-check
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFile, execFileSync } = require('child_process');
const { EventEmitter } = require('events');
const { isTestMode } = require('./paths');

let cdpHttpAgent = null;
const plistVersionCache = new Map(); // plistPath -> { mtimeMs, size, version }

function getCdpHttpAgent() {
  if (!cdpHttpAgent) {
    cdpHttpAgent = new http.Agent({
      keepAlive: true,
      maxSockets: 8,
      keepAliveMsecs: 15000
    });
    cdpHttpAgent.on('free', (socket) => {
      if (typeof socket?.unref === 'function') socket.unref();
    });
  }
  return cdpHttpAgent;
}

function destroyCdpAgents() {
  if (cdpHttpAgent) {
    try { cdpHttpAgent.destroy(); } catch {}
    cdpHttpAgent = null;
  }
}

function clearAntigravityVersionCache() {
  plistVersionCache.clear();
}

function execFileAsync(file, args, options = {}, execFileImpl = execFile) {
  return new Promise((resolve, reject) => {
    execFileImpl(file, args, options, (err, stdout) => {
      if (err) reject(err);
      else resolve(String(stdout || ''));
    });
  });
}

function parseLsofListeningPorts(out) {
  const ports = [];
  const re = /(?:127\.0\.0\.1|localhost|\[::1\]|\*):(\d+)\s+\(LISTEN\)/g;
  let m;
  while ((m = re.exec(String(out || ''))) !== null) {
    const num = Number(m[1]);
    if (Number.isInteger(num) && num > 0 && num <= 65535 && !ports.includes(num)) {
      ports.push(num);
    }
  }
  return ports;
}

function collectStaticDevToolsPorts(options = {}) {
  const fsImpl = options.fs || fs;
  const env = options.env || process.env;
  const home = options.homeDir || os.homedir();
  const platform = options.platform || process.platform;
  const ports = [];
  const pushPort = (raw) => {
    const num = Number(String(raw || '').trim());
    if (Number.isInteger(num) && num > 0 && num <= 65535 && !ports.includes(num)) {
      ports.push(num);
    }
  };

  if (env.AGY_DADDY_CDP_PORT || env.AG_CDP_PORT) {
    pushPort(env.AGY_DADDY_CDP_PORT || env.AG_CDP_PORT);
  }

  const appDataRoots = [];
  const pushRoot = (dirPath) => {
    if (!dirPath) return;
    const norm = platform === 'win32' ? dirPath.toLowerCase() : dirPath;
    if (!appDataRoots.some((r) => (platform === 'win32' ? r.toLowerCase() : r) === norm)) {
      appDataRoots.push(dirPath);
    }
  };

  if (platform === 'win32') {
    pushRoot(env.APPDATA || path.win32.join(home, 'AppData', 'Roaming'));
    pushRoot(env.LOCALAPPDATA || path.win32.join(home, 'AppData', 'Local'));
  } else if (platform === 'darwin') {
    pushRoot(env.APPDATA || path.join(home, 'Library', 'Application Support'));
  } else {
    pushRoot(env.APPDATA || env.XDG_CONFIG_HOME || path.join(home, '.config'));
  }

  for (const rootDir of appDataRoots) {
    for (const dirName of ['Antigravity', 'antigravity-ide']) {
      try {
        const portFile = platform === 'win32'
          ? path.win32.join(rootDir, dirName, 'DevToolsActivePort')
          : path.join(rootDir, dirName, 'DevToolsActivePort');
        if (fsImpl.existsSync(portFile)) {
          const firstLine = fsImpl.readFileSync(portFile, 'utf8').split(/\r?\n/)[0];
          pushPort(firstLine);
        }
      } catch {}
    }
  }

  return ports;
}

function discoverDevToolsPorts(options = {}) {
  const platform = options.platform || process.platform;
  const ports = collectStaticDevToolsPorts(options);
  const pushPort = (num) => {
    if (Number.isInteger(num) && num > 0 && num <= 65535 && !ports.includes(num)) {
      ports.push(num);
    }
  };

  if ((!isTestMode() || typeof options.execFileSync === 'function') && platform === 'darwin' && options.allowLsof !== false) {
    try {
      const execSyncFn = options.execFileSync || execFileSync;
      const out = execSyncFn(
        'lsof',
        ['-nP', '-a', '-c', 'Antigravity', '-iTCP', '-sTCP:LISTEN'],
        { encoding: 'utf8', timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] }
      );
      for (const port of parseLsofListeningPorts(out)) {
        pushPort(port);
      }
    } catch {}
  }

  return ports;
}

async function discoverLsofDevToolsPortsAsync(options = {}) {
  const platform = options.platform || process.platform;
  if (platform !== 'darwin' || options.allowLsof === false) return [];
  if (isTestMode() && typeof options.execFile !== 'function') return [];
  try {
    const out = await execFileAsync(
      'lsof',
      ['-nP', '-a', '-c', 'Antigravity', '-iTCP', '-sTCP:LISTEN'],
      { encoding: 'utf8', timeout: 1500 },
      options.execFile || execFile
    );
    return parseLsofListeningPorts(out);
  } catch {
    return [];
  }
}

async function discoverDevToolsPortsAsync(options = {}) {
  const ports = collectStaticDevToolsPorts(options);
  if (ports.length === 0 && options.allowLsof !== false) {
    const lsofPorts = await discoverLsofDevToolsPortsAsync(options);
    for (const port of lsofPorts) {
      if (!ports.includes(port)) ports.push(port);
    }
  }
  return ports;
}

function fetchHttpJsonLoopback(port, urlPath, timeoutMs = 1500, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: urlPath,
      method: 'GET',
      agent: options.agent !== undefined ? options.agent : getCdpHttpAgent()
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => {
        chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      });
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode !== 200) {
          reject(new Error(`HTTP ${res.statusCode}`));
          return;
        }
        try {
          resolve(JSON.parse(body));
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on('socket', (socket) => {
      if (typeof socket?.ref === 'function') socket.ref();
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

async function resolveActiveCdpTarget(options = {}) {
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 1500;
  const hasExplicitPorts = Array.isArray(options.ports);
  const initialPorts = hasExplicitPorts
    ? options.ports
    : collectStaticDevToolsPorts(options);
  const fetchJson = options.fetchJson || fetchHttpJsonLoopback;
  const discovery = { port: null, portsTried: [], reachable: false, pages: [], targets: [], filtered: [] };
  const triedSet = new Set();

  const tryPorts = async (candidatePorts) => {
    for (const port of candidatePorts) {
      if (triedSet.has(port)) continue;
      triedSet.add(port);
      discovery.portsTried.push(port);
      try {
        const pages = await fetchJson(port, '/json/list', timeoutMs);
        if (!Array.isArray(pages)) continue;
        discovery.reachable = true;
        if (discovery.port === null) discovery.port = port;
        discovery.pages.push(...pages);
        const targets = [];
        for (const page of pages) {
          const filterReason = cdpTargetFilterReason(page);
          if (filterReason) discovery.filtered.push({ ...page, filterReason });
          else targets.push(page);
        }
        if (targets.length > 0) {
          return { ...discovery, port, targets };
        }
      } catch {}
    }
    return null;
  };

  const foundInitial = await tryPorts(initialPorts);
  if (foundInitial) return foundInitial;

  if (!hasExplicitPorts && !discovery.reachable && options.allowLsof !== false) {
    const lsofPorts = await discoverLsofDevToolsPortsAsync(options);
    const foundLsof = await tryPorts(lsofPorts);
    if (foundLsof) return foundLsof;
  }

  return discovery;
}

function cdpTargetFilterReason(page) {
  if (!page || typeof page !== 'object') return 'invalid_target';
  if (page.type !== 'page') return 'unsupported_target_type';
  if (!/^https?:\/\/127\.0\.0\.1:\d+\//.test(String(page.url || ''))) return 'unexpected_url';
  return null;
}

function readAntigravityVersion(options = {}) {
  if ((options.platform || process.platform) !== 'darwin') return null;
  const fsImpl = options.fs || fs;
  const candidates = [
    options.appPath,
    '/Applications/Antigravity.app',
    path.join(options.homeDir || os.homedir(), 'Applications', 'Antigravity.app')
  ];
  for (const bundle of new Set(candidates.filter(Boolean))) {
    const plist = path.join(bundle, 'Contents', 'Info.plist');
    try {
      let st = null;
      if (typeof fsImpl.statSync === 'function') {
        try {
          st = fsImpl.statSync(plist);
        } catch {
          continue;
        }
        if (options.bypassCache !== true) {
          const cached = plistVersionCache.get(plist);
          if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
            return cached.version;
          }
        }
      } else if (!fsImpl.existsSync(plist)) {
        continue;
      }
      const readPlist = options.execFileSync || execFileSync;
      const version = String(readPlist('/usr/bin/plutil', [
        '-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', plist
      ], { encoding: 'utf8', timeout: 1000, stdio: ['ignore', 'pipe', 'ignore'] })).trim();
      if (/^\d+(?:\.\d+){0,2}(?:[-+][0-9A-Za-z.+-]+)?$/.test(version)) {
        if (st) {
          plistVersionCache.set(plist, { mtimeMs: st.mtimeMs, size: st.size, version });
        }
        return version;
      }
    } catch {}
  }
  return null;
}

async function readAntigravityVersionAsync(options = {}) {
  if ((options.platform || process.platform) !== 'darwin') return null;
  const fsImpl = options.fs || fs;
  const candidates = [
    options.appPath,
    '/Applications/Antigravity.app',
    path.join(options.homeDir || os.homedir(), 'Applications', 'Antigravity.app')
  ];
  for (const bundle of new Set(candidates.filter(Boolean))) {
    const plist = path.join(bundle, 'Contents', 'Info.plist');
    try {
      let st = null;
      if (!options.fs && fs.promises?.stat) {
        try {
          st = await fs.promises.stat(plist);
        } catch {
          continue;
        }
      } else if (typeof fsImpl.statSync === 'function') {
        try {
          st = fsImpl.statSync(plist);
        } catch {
          continue;
        }
      } else if (!fsImpl.existsSync(plist)) {
        continue;
      }
      if (st && options.bypassCache !== true) {
        const cached = plistVersionCache.get(plist);
        if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
          return cached.version;
        }
      }
      let version;
      if (typeof options.execFileSync === 'function') {
        version = String(options.execFileSync('/usr/bin/plutil', [
          '-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', plist
        ], { encoding: 'utf8', timeout: 1000, stdio: ['ignore', 'pipe', 'ignore'] })).trim();
      } else {
        version = String(await execFileAsync(
          '/usr/bin/plutil',
          ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', plist],
          { encoding: 'utf8', timeout: 1000 },
          options.execFile || execFile
        )).trim();
      }
      if (/^\d+(?:\.\d+){0,2}(?:[-+][0-9A-Za-z.+-]+)?$/.test(version)) {
        if (st) {
          plistVersionCache.set(plist, { mtimeMs: st.mtimeMs, size: st.size, version });
        }
        return version;
      }
    } catch {}
  }
  return null;
}

function parsePsElapsedSeconds(raw) {
  const clean = String(raw || '').trim();
  if (!clean) return null;
  const m = clean.match(/^(?:(\d+)-)?(?:(\d+):)?(\d{1,2}):(\d{1,2})$/);
  if (!m) return null;
  const days = Number(m[1] || 0);
  const hours = Number(m[2] || 0);
  const mins = Number(m[3] || 0);
  const secs = Number(m[4] || 0);
  if (![days, hours, mins, secs].every(Number.isFinite)) return null;
  return days * 86400 + hours * 3600 + mins * 60 + secs;
}

function parseWinCreationElapsedSeconds(rawDate, nowMs = Date.now()) {
  if (!rawDate) return null;
  const s = String(rawDate).trim();
  if (!s) return null;
  let ts = NaN;
  const msMatch = s.match(/\/Date\((\d+)(?:[+-]\d+)?\)\//);
  if (msMatch) {
    ts = Number(msMatch[1]);
  } else {
    ts = Date.parse(s);
  }
  if (!Number.isFinite(ts)) return null;
  return Math.max(0, Math.floor((nowMs - ts) / 1000));
}

function parseWinHostProcessRows(rawJson, options = {}) {
  const empty = { running: false, pid: null, version: null, hasDebugSwitch: false, elapsedSec: null, command: '' };
  let rows = [];
  if (typeof rawJson === 'string') {
    const trimmed = rawJson.trim();
    if (!trimmed) return empty;
    try {
      const parsed = JSON.parse(trimmed);
      rows = Array.isArray(parsed) ? parsed : (parsed ? [parsed] : []);
    } catch {
      return empty;
    }
  } else if (Array.isArray(rawJson)) {
    rows = rawJson;
  } else if (rawJson && typeof rawJson === 'object') {
    rows = [rawJson];
  }
  const nowMs = typeof options.now === 'function' ? options.now() : Date.now();
  for (const row of rows) {
    const pid = Number(row?.ProcessId ?? row?.pid);
    const cmd = String(row?.CommandLine ?? row?.command ?? '').trim();
    if (!Number.isInteger(pid) || pid <= 0 || !cmd) continue;
    if (/--type=|--import=|language_server|chrome_crashpad_handler|agy-daddy|ELECTRON_RUN_AS_NODE|--headless(?:\s|=|$)/i.test(cmd)) {
      continue;
    }
    return {
      running: true,
      pid,
      version: null,
      hasDebugSwitch: /--remote-debugging-port(?:=|\s|$)/i.test(cmd),
      elapsedSec: parseWinCreationElapsedSeconds(row?.CreationDate, nowMs),
      command: cmd
    };
  }
  return empty;
}

function matchPsHostProcessLine(psOut, platform, options = {}) {
  const psPlatform = options.platform || (platform === 'win32'
    ? (/\/Contents\/MacOS\//.test(psOut) ? 'darwin' : 'linux')
    : platform);

  for (const line of psOut.split(/\r?\n/)) {
    const m = line.match(/^\s*(\d+)\s+([0-9:-]+)\s+(.+)$/);
    if (!m) continue;
    const pid = Number(m[1]);
    const etime = m[2];
    const cmd = m[3].trim();
    if (!Number.isInteger(pid) || pid <= 0) continue;
    if (psPlatform === 'darwin') {
      if (!/\/Contents\/MacOS\/Antigravity"?(?:\s|$)/.test(cmd)) continue;
      if (/Antigravity Helper|language_server|chrome_crashpad_handler|--type=|--import=|--headless(?:\s|=|$)/i.test(cmd)) continue;
    } else {
      if (!/(?:^|\/)antigravity(?:\.AppImage)?(?:\s|$)/i.test(cmd)) continue;
      if (/Antigravity Helper|language_server|chrome_crashpad_handler|--type=|--import=|--headless(?:\s|=|$)|agy-daddy|ELECTRON_RUN_AS_NODE/i.test(cmd)) continue;
    }
    const runningBundle = psPlatform === 'darwin'
      ? cmd.match(/^"?(\/.+?\.app)\/Contents\/MacOS\/Antigravity"?(?:\s|$)/)?.[1]
      : null;
    return {
      found: true,
      psPlatform,
      runningBundle,
      record: {
        running: true,
        pid,
        appPath: runningBundle || null,
        hasDebugSwitch: /--remote-debugging-port(?:=|\s|$)/.test(cmd),
        elapsedSec: parsePsElapsedSeconds(etime),
        command: cmd
      }
    };
  }
  return { found: false, psPlatform };
}

function inspectAntigravityHostProcess(options = {}) {
  const empty = { running: false, pid: null, version: null, hasDebugSwitch: false, elapsedSec: null, command: '' };
  const platform = options.platform || process.platform;
  if (isTestMode() && typeof options.psOutput !== 'string' && options.winProcessJson === undefined) {
    return empty;
  }

  if (platform === 'win32' && typeof options.psOutput !== 'string') {
    let rawJson = options.winProcessJson;
    if (rawJson === undefined) {
      try {
        rawJson = execFileSync(
          'powershell.exe',
          [
            '-NoProfile',
            '-Command',
            "Get-CimInstance Win32_Process -Filter \"Name='Antigravity.exe'\" | Select-Object ProcessId,CreationDate,CommandLine | ConvertTo-Json -Compress"
          ],
          {
            encoding: 'utf8',
            timeout: 2500,
            stdio: ['ignore', 'pipe', 'ignore'],
            windowsHide: true
          }
        );
      } catch {
        return empty;
      }
    }
    return parseWinHostProcessRows(rawJson, options);
  }

  let psOut = '';
  if (typeof options.psOutput === 'string') {
    psOut = options.psOutput;
  } else if (platform === 'darwin') {
    try {
      psOut = execFileSync('ps', ['-ax', '-o', 'pid=,etime=,command='], {
        encoding: 'utf8',
        timeout: 1500,
        stdio: ['ignore', 'pipe', 'ignore']
      });
    } catch {
      return empty;
    }
  } else if (platform === 'linux') {
    try {
      psOut = execFileSync('ps', ['-eo', 'pid=,etime=,args='], {
        encoding: 'utf8',
        timeout: 1500,
        stdio: ['ignore', 'pipe', 'ignore']
      });
    } catch {
      return empty;
    }
  } else {
    return empty;
  }

  const matched = matchPsHostProcessLine(psOut, platform, options);
  if (matched.found) {
    return {
      ...matched.record,
      version: readAntigravityVersion({ ...options, platform: matched.psPlatform, appPath: matched.runningBundle || options.appPath })
    };
  }

  return { ...empty, version: readAntigravityVersion({ ...options, platform }) };
}

async function inspectAntigravityHostProcessAsync(options = {}) {
  const empty = { running: false, pid: null, version: null, hasDebugSwitch: false, elapsedSec: null, command: '' };
  const platform = options.platform || process.platform;
  if (isTestMode() && typeof options.psOutput !== 'string' && options.winProcessJson === undefined && typeof options.execFile !== 'function') {
    return empty;
  }

  if (platform === 'win32' && typeof options.psOutput !== 'string') {
    let rawJson = options.winProcessJson;
    if (rawJson === undefined) {
      try {
        rawJson = await execFileAsync(
          'powershell.exe',
          [
            '-NoProfile',
            '-Command',
            "Get-CimInstance Win32_Process -Filter \"Name='Antigravity.exe'\" | Select-Object ProcessId,CreationDate,CommandLine | ConvertTo-Json -Compress"
          ],
          {
            encoding: 'utf8',
            timeout: 2500,
            windowsHide: true
          },
          options.execFile || execFile
        );
      } catch {
        return empty;
      }
    }
    return parseWinHostProcessRows(rawJson, options);
  }

  let psOut = '';
  if (typeof options.psOutput === 'string') {
    psOut = options.psOutput;
  } else if (platform === 'darwin') {
    try {
      psOut = await execFileAsync(
        'ps',
        ['-ax', '-o', 'pid=,etime=,command='],
        { encoding: 'utf8', timeout: 1500 },
        options.execFile || execFile
      );
    } catch {
      return empty;
    }
  } else if (platform === 'linux') {
    try {
      psOut = await execFileAsync(
        'ps',
        ['-eo', 'pid=,etime=,args='],
        { encoding: 'utf8', timeout: 1500 },
        options.execFile || execFile
      );
    } catch {
      return empty;
    }
  } else {
    return empty;
  }

  const matched = matchPsHostProcessLine(psOut, platform, options);
  if (matched.found) {
    return {
      ...matched.record,
      version: await readAntigravityVersionAsync({ ...options, platform: matched.psPlatform, appPath: matched.runningBundle || options.appPath })
    };
  }

  return { ...empty, version: await readAntigravityVersionAsync({ ...options, platform }) };
}

class CdpClient extends EventEmitter {
  constructor(wsUrl, options = {}) {
    super();
    this.wsUrl = wsUrl;
    this.WebSocketCtor = options.WebSocket || globalThis.WebSocket;
    this.timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 5000;
    this.ws = null;
    this.seq = 0;
    this.pending = new Map();
    this.executionContexts = new Map();
    this.lastError = null;
  }

  async connect() {
    if (this.ws) return;
    if (typeof this.WebSocketCtor !== 'function') {
      throw new Error('WebSocket implementation unavailable');
    }
    const ws = new this.WebSocketCtor(this.wsUrl);
    this.ws = ws;
    let closeEmitted = false;

    const rejectPending = (err) => {
      for (const [, entry] of this.pending) {
        clearTimeout(entry.timer);
        entry.reject(err);
      }
      this.pending.clear();
    };

    const emitCloseOnce = (err) => {
      rejectPending(err || new Error('CDP connection closed'));
      if (closeEmitted) return;
      closeEmitted = true;
      this.emit('close');
    };

    const onSocketError = (err) => {
      const error = err?.error instanceof Error
        ? err.error
        : (err instanceof Error ? err : new Error(err?.message || 'CDP WebSocket error'));
      this.lastError = error.message;
      rejectPending(error);
      if (this.listenerCount('error') > 0) {
        this.emit('error', error);
      }
      if (this.ws === ws) {
        this.ws = null;
      }
      try { ws.close(); } catch {}
      emitCloseOnce(error);
    };

    await new Promise((resolve, reject) => {
      const onOpen = () => {
        ws.addEventListener('error', onSocketError);
        cleanup();
        resolve(undefined);
      };
      const onErr = (err) => {
        cleanup();
        if (this.ws === ws) {
          this.ws = null;
        }
        try { ws.close(); } catch {}
        reject(err?.error || new Error('CDP WebSocket connection failed'));
      };
      const cleanup = () => {
        ws.removeEventListener('open', onOpen);
        ws.removeEventListener('error', onErr);
      };
      ws.addEventListener('open', onOpen);
      ws.addEventListener('error', onErr);
    });

    ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const entry = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) {
          entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        } else {
          entry.resolve(msg.result || {});
        }
        return;
      }
      if (msg.method === 'Runtime.executionContextCreated' && msg.params?.context) {
        this.executionContexts.set(msg.params.context.id, msg.params.context);
        this.emit('executionContextCreated', msg.params.context);
      } else if (msg.method === 'Runtime.executionContextDestroyed' && msg.params?.executionContextId !== undefined) {
        this.executionContexts.delete(msg.params.executionContextId);
        this.emit('executionContextDestroyed', msg.params.executionContextId);
      } else if (msg.method === 'Runtime.executionContextsCleared') {
        this.executionContexts.clear();
        this.emit('executionContextsCleared');
      } else if (msg.method === 'Runtime.bindingCalled') {
        this.emit('bindingCalled', msg.params);
      } else if (msg.method === 'Page.frameNavigated') {
        this.emit('frameNavigated', msg.params);
      }
      if (typeof msg.method === 'string') this.emit(msg.method, msg.params);
    });

    ws.addEventListener('close', () => {
      if (this.ws === ws) {
        this.ws = null;
      }
      emitCloseOnce(new Error('CDP connection closed'));
    });
  }

  send(method, params = {}, callOptions = {}) {
    if (!this.ws) return Promise.reject(new Error('CDP client not connected'));
    const timeoutMs = Number(callOptions?.timeoutMs) > 0 ? Number(callOptions.timeoutMs) : this.timeoutMs;
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} timeout`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  async enable(options = {}) {
    const maxAttempts = Number.isInteger(options.retries) && options.retries >= 0
      ? options.retries + 1
      : 2;
    const defaultEnableTimeoutMs = this.timeoutMs >= 5000
      ? Math.max(this.timeoutMs * 2, 12000)
      : this.timeoutMs;
    const enableTimeoutMs = Number(options.timeoutMs) > 0
      ? Number(options.timeoutMs)
      : defaultEnableTimeoutMs;
    const retryDelayMs = Number(options.retryDelayMs) >= 0
      ? Number(options.retryDelayMs)
      : (this.timeoutMs >= 5000 ? 250 : 20);

    let lastErr = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        await this.send('Runtime.enable', {}, { timeoutMs: enableTimeoutMs });
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        const isTimeout = /timeout/i.test(err?.message || '');
        const canRetry = attempt < maxAttempts && isTimeout && Boolean(this.ws);
        if (!canRetry) throw err;
        if (retryDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
        }
        if (!this.ws) throw err;
      }
    }
    if (lastErr) throw lastErr;
    try { await this.send('Page.enable', {}); } catch {}
  }

  async getMainFrameId() {
    const res = await this.send('Page.getFrameTree', {});
    return res?.frameTree?.frame?.id || null;
  }

  async createIsolatedWorld(frameId, worldName) {
    const res = await this.send('Page.createIsolatedWorld', {
      frameId,
      worldName,
      grantUniveralAccess: false
    });
    return res.executionContextId;
  }

  async evaluate(expression, options = {}) {
    const params = {
      expression,
      returnByValue: options.returnByValue !== false,
      awaitPromise: options.awaitPromise !== false
    };
    if (typeof options.contextId === 'number') {
      params.contextId = options.contextId;
    }
    const res = await this.send('Runtime.evaluate', params);
    if (res.exceptionDetails) {
      const desc = res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Runtime evaluation error';
      throw new Error(desc);
    }
    return res.result?.value;
  }

  async addBinding(name, executionContextId) {
    const params = { name };
    if (typeof executionContextId === 'number') {
      params.executionContextId = executionContextId;
    }
    return this.send('Runtime.addBinding', params);
  }

  close() {
    if (this.ws) {
      try { this.ws.close(); } catch {}
      this.ws = null;
    }
  }
}

module.exports = {
  discoverDevToolsPorts,
  discoverDevToolsPortsAsync,
  fetchHttpJsonLoopback,
  resolveActiveCdpTarget,
  cdpTargetFilterReason,
  readAntigravityVersion,
  readAntigravityVersionAsync,
  clearAntigravityVersionCache,
  parsePsElapsedSeconds,
  inspectAntigravityHostProcess,
  inspectAntigravityHostProcessAsync,
  destroyCdpAgents,
  CdpClient
};
