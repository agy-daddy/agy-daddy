'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

/**
 * Build an isolated environment object so CLI and daemon subprocesses never
 * read or mutate the host machine's real user configuration or plugin directories.
 */
function createIsolatedEnv(baseDir, extraEnv = {}) {
  const homeDir = path.join(baseDir, 'home');
  const xdgConfig = path.join(baseDir, 'xdg-config');
  const xdgData = path.join(baseDir, 'xdg-data');
  const xdgCache = path.join(baseDir, 'xdg-cache');
  const appData = path.join(baseDir, 'appdata');
  const localAppData = path.join(baseDir, 'local-appdata');
  const stateDir = path.join(baseDir, 'state');
  const pluginsDir = path.join(stateDir, 'plugins');
  const nativePluginsDir = path.join(baseDir, 'native-plugins');

  for (const dir of [
    homeDir,
    xdgConfig,
    xdgData,
    xdgCache,
    appData,
    localAppData,
    stateDir,
    pluginsDir,
    nativePluginsDir
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const env = { ...process.env };
  delete env.AGY_DADDY_HOST_DIR;
  delete env.AGY_DADDY_CDP_PORT;
  delete env.AG_CDP_PORT;
  delete env.AGY_DADDY_LAUNCHD;
  delete env.NODE_TEST_CONTEXT;

  return {
    ...env,
    HOME: homeDir,
    USERPROFILE: homeDir,
    XDG_CONFIG_HOME: xdgConfig,
    XDG_DATA_HOME: xdgData,
    XDG_CACHE_HOME: xdgCache,
    APPDATA: appData,
    LOCALAPPDATA: localAppData,
    AGY_DADDY_STATE_DIR: stateDir,
    AGY_DADDY_PLUGINS_DIR: pluginsDir,
    AGY_DADDY_NATIVE_PLUGINS_DIR: nativePluginsDir,
    AGY_DADDY_TEST_MODE: '1',
    AGY_DADDY_NO_AUTO_RELAUNCH: '1',
    ...extraEnv
  };
}

/**
 * List normalized entry paths inside a .tgz buffer using Node built-in zlib
 * and POSIX ustar header parsing (cross-platform, zero external tools).
 */
function listTarGzEntries(tgzBuffer) {
  const tarBuf = zlib.gunzipSync(tgzBuffer);
  const entries = [];
  let offset = 0;

  while (offset + 512 <= tarBuf.length) {
    const header = tarBuf.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;

    const rawName = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const rawPrefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
    const sizeOctal = header.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim();
    const size = sizeOctal ? parseInt(sizeOctal, 8) : 0;
    const typeFlag = String.fromCharCode(header[156] || 48);

    const fullPath = rawPrefix ? `${rawPrefix}/${rawName}` : rawName;
    if (fullPath && typeFlag !== 'x' && typeFlag !== 'g') {
      entries.push(fullPath.replace(/^package\//, ''));
    }

    const dataBlocks = Math.ceil((Number.isFinite(size) ? size : 0) / 512);
    offset += 512 + dataBlocks * 512;
  }

  return entries;
}

function computeSha512Integrity(buffer) {
  return `sha512-${crypto.createHash('sha512').update(buffer).digest('base64')}`;
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function terminateChildProcess(child, signal = 'SIGKILL') {
  if (!child || !child.pid) return;
  try {
    if (process.platform !== 'win32') {
      try {
        process.kill(-child.pid, signal);
      } catch {
        child.kill(signal);
      }
    } else {
      child.kill(signal === 'SIGTERM' ? undefined : 'SIGKILL');
    }
  } catch {}
}

/**
 * Execute a subprocess with a hard timeout and process-group cleanup.
 */
function runCommand(command, args, options = {}) {
  const {
    cwd,
    env = process.env,
    timeoutMs = 45_000,
    useShellOnWindows = false
  } = options;

  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      shell: Boolean(useShellOnWindows && process.platform === 'win32')
    });

    const stdoutChunks = [];
    const stderrChunks = [];
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      terminateChildProcess(child, 'SIGKILL');
      const out = Buffer.concat(stdoutChunks).toString('utf8');
      const err = Buffer.concat(stderrChunks).toString('utf8');
      reject(new Error(`Command timed out after ${timeoutMs}ms: ${command} ${args.join(' ')}\nSTDOUT:\n${out}\nSTDERR:\n${err}`));
    }, timeoutMs);

    child.stdout.on('data', (chunk) => stdoutChunks.push(chunk));
    child.stderr.on('data', (chunk) => stderrChunks.push(chunk));

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        status: code,
        signal,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8')
      });
    });
  });
}

function runNpm(args, options = {}) {
  return runCommand('npm', args, { ...options, useShellOnWindows: true });
}

function runCli(binPath, args, options = {}) {
  return runCommand(process.execPath, [binPath, ...args], options);
}

/**
 * Run `npm pack` for a workspace package into `packDir` and return parsed metadata + buffer.
 */
async function packPackage(pkgDir, packDir, env) {
  const res = await runNpm(['pack', '--pack-destination', packDir, '--json'], {
    cwd: pkgDir,
    env,
    timeoutMs: 60_000
  });
  if (res.status !== 0) {
    throw new Error(`npm pack failed in ${pkgDir} (exit=${res.status}):\n${res.stderr}\n${res.stdout}`);
  }
  const parsed = JSON.parse(res.stdout);
  const info = Array.isArray(parsed)
    ? parsed[0]
    : (parsed && typeof parsed.filename === 'string' ? parsed : Object.values(parsed || {})[0]);
  if (!info || !info.filename) {
    throw new Error(`Unexpected npm pack --json output in ${pkgDir}: ${res.stdout}`);
  }
  const tarballPath = path.join(packDir, info.filename);
  const buffer = fs.readFileSync(tarballPath);
  return {
    info,
    tarballPath,
    buffer,
    integrity: computeSha512Integrity(buffer),
    entries: listTarGzEntries(buffer)
  };
}

/**
 * Start an isolated loopback HTTP server serving both official registry JSON
 * and npm-compatible package metadata + tarballs.
 */
async function startLocalRegistryServer(initialState = {}) {
  const state = {
    officialRegistry: initialState.officialRegistry || { schemaVersion: 1, plugins: [] },
    npmPackages: new Map(Object.entries(initialState.npmPackages || {})),
    tarballs: new Map(Object.entries(initialState.tarballs || {})),
    requests: []
  };

  let baseUrl = '';
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', baseUrl || 'http://127.0.0.1');
    const pathname = reqUrl.pathname;
    state.requests.push({ method: req.method, pathname });

    if (pathname === '/registry.json') {
      const body = JSON.stringify(state.officialRegistry, null, 2);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(body);
      return;
    }

    if (pathname.startsWith('/tarballs/')) {
      const file = decodeURIComponent(pathname.slice('/tarballs/'.length));
      const buf = state.tarballs.get(file);
      if (!buf) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Tarball not found' }));
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(buf.length)
      });
      res.end(buf);
      return;
    }

    const pkgName = decodeURIComponent(pathname.slice(1));
    const pkgMeta = state.npmPackages.get(pkgName);
    if (pkgMeta) {
      const versions = {};
      for (const [ver, entry] of Object.entries(pkgMeta.versions || {})) {
        versions[ver] = {
          name: pkgName,
          version: ver,
          agyDaddy: entry.agyDaddy || {},
          dist: {
            tarball: `${baseUrl}/tarballs/${encodeURIComponent(entry.tarballFile)}`,
            integrity: entry.integrity
          }
        };
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        name: pkgName,
        'dist-tags': pkgMeta.distTags || { latest: Object.keys(versions)[0] },
        versions
      }));
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: `Not found: ${pathname}` }));
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    state,
    setOfficialRegistry(reg) {
      state.officialRegistry = reg;
    },
    setNpmPackage(pkgName, meta) {
      state.npmPackages.set(pkgName, meta);
    },
    setTarball(filename, buffer) {
      state.tarballs.set(filename, buffer);
    },
    close() {
      return new Promise((resolve) => {
        server.close(() => resolve());
      });
    }
  };
}

/**
 * Spawn `agy-daddy daemon start` and resolve once the daemon prints its JSON ready payload.
 */
function spawnDaemon(binPath, env, trackedPids, timeoutMs = 20_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [binPath, 'daemon', 'start'], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32'
    });
    if (child.pid && trackedPids) trackedPids.add(child.pid);

    let stdoutBuf = '';
    let stderrBuf = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      terminateChildProcess(child, 'SIGKILL');
      reject(new Error(`Daemon failed to start within ${timeoutMs}ms.\nSTDOUT:\n${stdoutBuf}\nSTDERR:\n${stderrBuf}`));
    }, timeoutMs);

    const tryParseReady = () => {
      const trimmed = stdoutBuf.trim();
      const firstBrace = trimmed.indexOf('{');
      const lastBrace = trimmed.lastIndexOf('}');
      if (firstBrace === -1 || lastBrace <= firstBrace) return null;
      try {
        const parsed = JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
        if (parsed && parsed.ok && Number.isInteger(parsed.port)) {
          return parsed;
        }
      } catch {}
      return null;
    };

    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString('utf8');
      if (settled) return;
      const ready = tryParseReady();
      if (ready) {
        settled = true;
        clearTimeout(timer);
        resolve({ child, ready, getStderr: () => stderrBuf });
      }
    });

    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`Daemon exited prematurely (code=${code}).\nSTDOUT:\n${stdoutBuf}\nSTDERR:\n${stderrBuf}`));
    });
  });
}

function waitForChildExit(child, timeoutMs = 5_000) {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve({ code: child?.exitCode ?? null, signal: child?.signalCode ?? null });
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      terminateChildProcess(child, 'SIGKILL');
      resolve({ code: child.exitCode, signal: child.signalCode });
    }, timeoutMs);
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal });
    });
  });
}

function snapshotHostConfigPaths() {
  const os = require('node:os');
  const home = os.homedir();
  const candidates = [
    path.join(home, '.config', 'agy-daddy'),
    path.join(home, '.local', 'share', 'agy-daddy'),
    path.join(home, 'Library', 'Application Support', 'AgyDaddy')
  ];
  return candidates.map((p) => {
    if (!fs.existsSync(p)) return { path: p, exists: false, mtimeMs: null };
    const st = fs.statSync(p);
    return { path: p, exists: true, mtimeMs: st.mtimeMs };
  });
}

module.exports = {
  createIsolatedEnv,
  listTarGzEntries,
  computeSha512Integrity,
  isProcessAlive,
  terminateChildProcess,
  runCommand,
  runNpm,
  runCli,
  packPackage,
  startLocalRegistryServer,
  spawnDaemon,
  waitForChildExit,
  snapshotHostConfigPaths
};
