#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');

const DEFAULT_TTL_MS = 25 * 60 * 1000;
const DEFAULT_POLL_MS = 500;
const DEFAULT_PREFLIGHT_TIMEOUT_MS = 15_000;
const DEFAULT_SHARE_DIR = '/Volumes/external/terminal-mac/share';
const DEFAULT_GUEST_SHARE_DIR = '/Volumes/My Shared Files/shared';
const DEFAULT_PLUGINS = ['agy-daddy.pet'];

const EXIT_CODES = {
  OK: 0,
  ERROR: 1,
  LOCK_BUSY: 2,
  VM_NOT_RUNNING: 10,
  GUEST_UNRESPONSIVE: 11,
  TCC_SCREEN_RECORDING_DENIED: 12,
  TCC_ACCESSIBILITY_DENIED: 13,
  SCREENSHOT_PROBE_FAILED: 14,
  CLEANUP_FAILED: 15
};

function sleepMs(ms) {
  if (!ms || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatDuration(ms) {
  const safe = Math.max(0, Math.round(ms));
  const sec = Math.floor(safe / 1000);
  const min = Math.floor(sec / 60);
  const remSec = sec % 60;
  if (min > 0) return `${min}m${remSec}s`;
  return `${sec}s`;
}

function resolveDefaultLockFile() {
  if (process.env.VM_UI_LOCK_FILE) {
    return path.resolve(process.env.VM_UI_LOCK_FILE);
  }
  const tmHome = '/Volumes/external/terminal-mac';
  if (fs.existsSync(tmHome)) {
    return path.join(tmHome, '.vm-ui.lock.json');
  }
  return path.join(os.tmpdir(), 'terminal-mac-vm-ui.lock.json');
}

function resolveDefaultCleanStateFile(shareDir) {
  if (process.env.VM_UI_CLEAN_STATE_FILE) {
    return path.resolve(process.env.VM_UI_CLEAN_STATE_FILE);
  }
  const baseDir = shareDir && fs.existsSync(path.dirname(shareDir))
    ? path.dirname(shareDir)
    : os.tmpdir();
  return path.join(baseDir, '.vm-ui-clean-state.json');
}

function parseBoolFlag(val) {
  return val === true || val === 'true' || val === '1' || val === 1;
}

function parseJsonSafe(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function readLockRecord(lockFile) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const raw = fs.readFileSync(lockFile, 'utf8');
      if (!raw.trim()) continue;
      return JSON.parse(raw);
    } catch (err) {
      if (err && err.code === 'ENOENT') return null;
      if (attempt === 2) return null;
    }
  }
  return null;
}

function isLockExpired(record, nowMs = Date.now()) {
  if (!record || typeof record.acquiredAtMs !== 'number' || typeof record.ttlMs !== 'number') {
    return true;
  }
  return nowMs - record.acquiredAtMs >= record.ttlMs;
}

function buildLockRecord(opts = {}, nowMs = Date.now()) {
  const ttlMs = Number.isFinite(opts.ttlMs) && opts.ttlMs > 0 ? opts.ttlMs : DEFAULT_TTL_MS;
  return {
    token: opts.token || crypto.randomUUID(),
    owner: opts.owner || process.env.VM_UI_OWNER || process.env.USER || process.env.USERNAME || 'agent',
    issue: opts.issue || process.env.MULTICA_ISSUE_ID || '',
    pid: Number.isFinite(opts.pid) ? opts.pid : process.pid,
    acquiredAt: new Date(nowMs).toISOString(),
    acquiredAtMs: nowMs,
    ttlMs,
    expiresAt: new Date(nowMs + ttlMs).toISOString()
  };
}

function tryCreateLockFile(lockFile, record) {
  fs.mkdirSync(path.dirname(lockFile), { recursive: true });
  const fd = fs.openSync(lockFile, 'wx');
  try {
    fs.writeFileSync(fd, JSON.stringify(record, null, 2), 'utf8');
  } finally {
    fs.closeSync(fd);
  }
}

function formatHolderSummary(record, nowMs = Date.now()) {
  if (!record) return 'unknown holder';
  const heldMs = typeof record.acquiredAtMs === 'number' ? Math.max(0, nowMs - record.acquiredAtMs) : 0;
  const issuePart = record.issue ? ` issue=${record.issue}` : '';
  return `owner=${record.owner}${issuePart} pid=${record.pid} heldFor=${formatDuration(heldMs)} (${heldMs}ms) acquiredAt=${record.acquiredAt} ttlMs=${record.ttlMs}`;
}

async function acquireLock(opts = {}) {
  const lockFile = path.resolve(opts.lockFile || resolveDefaultLockFile());
  const waitMs = Number.isFinite(opts.waitMs) && opts.waitMs > 0 ? opts.waitMs : 0;
  const pollMs = Number.isFinite(opts.pollMs) && opts.pollMs > 0 ? opts.pollMs : DEFAULT_POLL_MS;
  const nowFn = typeof opts.nowFn === 'function' ? opts.nowFn : () => Date.now();
  const deadline = nowFn() + waitMs;

  while (true) {
    const nowMs = nowFn();
    const record = buildLockRecord(opts, nowMs);
    try {
      tryCreateLockFile(lockFile, record);
      return {
        ok: true,
        code: 'OK',
        lockFile,
        lock: record,
        tookOverExpired: false
      };
    } catch (err) {
      if (!err || err.code !== 'EEXIST') {
        throw err;
      }
    }

    const existing = readLockRecord(lockFile);
    if (existing && isLockExpired(existing, nowMs)) {
      const staleBackup = `${lockFile}.stale.${process.pid}.${nowMs}`;
      try {
        fs.renameSync(lockFile, staleBackup);
        fs.rmSync(staleBackup, { force: true });
        const takeoverRecord = buildLockRecord(opts, nowMs);
        tryCreateLockFile(lockFile, takeoverRecord);
        return {
          ok: true,
          code: 'OK',
          lockFile,
          lock: takeoverRecord,
          tookOverExpired: true,
          previousLock: existing
        };
      } catch (takeoverErr) {
        if (takeoverErr && takeoverErr.code !== 'ENOENT' && takeoverErr.code !== 'EEXIST') {
          throw takeoverErr;
        }
      }
    }

    if (nowMs >= deadline) {
      const holder = readLockRecord(lockFile) || existing;
      const heldForMs = holder && typeof holder.acquiredAtMs === 'number'
        ? Math.max(0, nowMs - holder.acquiredAtMs)
        : null;
      return {
        ok: false,
        code: 'LOCK_BUSY',
        exitCode: EXIT_CODES.LOCK_BUSY,
        lockFile,
        holder,
        heldForMs,
        heldForHuman: heldForMs !== null ? formatDuration(heldForMs) : 'unknown',
        reason: `VM 互斥锁被占用: ${formatHolderSummary(holder, nowMs)}`
      };
    }

    await sleepMs(Math.min(pollMs, Math.max(10, deadline - nowMs)));
  }
}

function releaseLock(opts = {}) {
  const lockFile = path.resolve(opts.lockFile || resolveDefaultLockFile());
  const existing = readLockRecord(lockFile);
  if (!existing) {
    return {
      ok: true,
      code: 'OK',
      lockFile,
      released: false,
      reason: 'Lock file does not exist'
    };
  }

  if (!opts.force) {
    if (opts.token && existing.token && opts.token !== existing.token) {
      return {
        ok: false,
        code: 'LOCK_OWNER_MISMATCH',
        exitCode: EXIT_CODES.LOCK_BUSY,
        lockFile,
        holder: existing,
        reason: `拒绝释放非当前令牌持有的锁: ${formatHolderSummary(existing)}`
      };
    }
    if (opts.owner && existing.owner && opts.owner !== existing.owner) {
      return {
        ok: false,
        code: 'LOCK_OWNER_MISMATCH',
        exitCode: EXIT_CODES.LOCK_BUSY,
        lockFile,
        holder: existing,
        reason: `拒绝释放其他持锁者的锁 (requested=${opts.owner}, current=${existing.owner})`
      };
    }
  }

  fs.rmSync(lockFile, { force: true });
  return {
    ok: true,
    code: 'OK',
    lockFile,
    released: true,
    forced: Boolean(opts.force),
    previousLock: existing
  };
}

function getLockStatus(opts = {}) {
  const lockFile = path.resolve(opts.lockFile || resolveDefaultLockFile());
  const nowMs = typeof opts.nowFn === 'function' ? opts.nowFn() : Date.now();
  const existing = readLockRecord(lockFile);
  if (!existing) {
    return {
      ok: true,
      locked: false,
      lockFile
    };
  }
  const expired = isLockExpired(existing, nowMs);
  const heldForMs = typeof existing.acquiredAtMs === 'number' ? Math.max(0, nowMs - existing.acquiredAtMs) : null;
  return {
    ok: true,
    locked: !expired,
    expired,
    lockFile,
    holder: existing,
    heldForMs,
    heldForHuman: heldForMs !== null ? formatDuration(heldForMs) : 'unknown'
  };
}

function runTerminalMac(args, opts = {}) {
  const tmBin = opts.tmBin || process.env.TERMINAL_MAC_BIN || 'terminal-mac';
  const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : DEFAULT_PREFLIGHT_TIMEOUT_MS;
  const isJsScript = /\.(js|mjs|cjs)$/i.test(tmBin);
  const cmd = isJsScript ? process.execPath : tmBin;
  const cmdArgs = isJsScript ? [tmBin, ...args] : args;

  const res = spawnSync(cmd, cmdArgs, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: timeoutMs,
    env: opts.env || process.env
  });

  return {
    status: res.status,
    signal: res.signal,
    error: res.error ? res.error.message : null,
    stdout: res.stdout || '',
    stderr: res.stderr || ''
  };
}

function runPreflight(opts = {}) {
  const vmArgs = opts.vm ? [opts.vm] : [];
  const tmOpts = { tmBin: opts.tmBin, timeoutMs: opts.timeoutMs, env: opts.env };

  // 1. Check VM running state
  const statusRes = runTerminalMac(['status', ...vmArgs], tmOpts);
  const vmStatus = parseJsonSafe(statusRes.stdout);
  if (statusRes.error || statusRes.status !== 0 || !vmStatus) {
    return {
      ok: false,
      code: 'VM_NOT_RUNNING',
      exitCode: EXIT_CODES.VM_NOT_RUNNING,
      reason: `VM 状态检查失败: ${statusRes.error || statusRes.stderr.trim() || statusRes.stdout.trim() || `exit=${statusRes.status}`}`,
      vmStatus
    };
  }

  if (vmStatus.state !== 'running') {
    return {
      ok: false,
      code: 'VM_NOT_RUNNING',
      exitCode: EXIT_CODES.VM_NOT_RUNNING,
      reason: `VM 未启动或未处于 running 状态 (state=${String(vmStatus.state)})`,
      vmStatus
    };
  }

  // 2. Check TerminalMacGuest action status & TCC permissions
  const actionRes = runTerminalMac(['action', ...vmArgs, 'status'], tmOpts);
  const actionStatus = parseJsonSafe(actionRes.stdout);
  if (actionRes.error || actionRes.status !== 0 || !actionStatus) {
    return {
      ok: false,
      code: 'GUEST_UNRESPONSIVE',
      exitCode: EXIT_CODES.GUEST_UNRESPONSIVE,
      reason: `TerminalMacGuest 无响应或未就绪: ${actionRes.error || actionRes.stderr.trim() || actionRes.stdout.trim() || `exit=${actionRes.status}`}`,
      vmStatus,
      actionStatus
    };
  }

  if (!parseBoolFlag(actionStatus.screenRecording)) {
    return {
      ok: false,
      code: 'TCC_SCREEN_RECORDING_DENIED',
      exitCode: EXIT_CODES.TCC_SCREEN_RECORDING_DENIED,
      reason: `TCC 屏幕录制未放行 (screenRecording=${String(actionStatus.screenRecording)})`,
      vmStatus,
      actionStatus
    };
  }

  if (!parseBoolFlag(actionStatus.accessibility)) {
    return {
      ok: false,
      code: 'TCC_ACCESSIBILITY_DENIED',
      exitCode: EXIT_CODES.TCC_ACCESSIBILITY_DENIED,
      reason: `TCC 辅助功能未放行 (accessibility=${String(actionStatus.accessibility)})`,
      vmStatus,
      actionStatus
    };
  }

  // 3. Lightweight read-only screenshot probe
  const probeDir = opts.probeDir || os.tmpdir();
  const probeFile = path.join(probeDir, `vm-ui-preflight-${process.pid}-${Date.now()}.png`);
  try {
    const shotRes = runTerminalMac(['action', ...vmArgs, 'screenshot', '--output', probeFile], tmOpts);
    const exists = fs.existsSync(probeFile);
    const size = exists ? fs.statSync(probeFile).size : 0;
    if (shotRes.error || shotRes.status !== 0 || !exists || size <= 0) {
      const msg = `${shotRes.error || ''} ${shotRes.stderr || ''} ${shotRes.stdout || ''}`.trim();
      const isTcc = /screen\s*recording|permission|tcc|denied|not\s*authorized/i.test(msg);
      return {
        ok: false,
        code: isTcc ? 'TCC_SCREEN_RECORDING_DENIED' : 'SCREENSHOT_PROBE_FAILED',
        exitCode: isTcc ? EXIT_CODES.TCC_SCREEN_RECORDING_DENIED : EXIT_CODES.SCREENSHOT_PROBE_FAILED,
        reason: `只读试拍探测失败: ${msg || `exit=${shotRes.status}, size=${size}`}`,
        vmStatus,
        actionStatus
      };
    }

    return {
      ok: true,
      code: 'OK',
      exitCode: EXIT_CODES.OK,
      vmStatus,
      actionStatus,
      probeBytes: size
    };
  } finally {
    fs.rmSync(probeFile, { force: true });
  }
}

function buildGuestCleanScript(plugins, mode) {
  const pluginListJson = JSON.stringify(plugins);
  return `#!/usr/bin/env bash
set -euo pipefail

MODE="${mode}"
STATE_FILE="$HOME/.agy-daddy/.vm-ui-clean-state.json"
PLUGINS_JSON='${pluginListJson}'

find_agy_daddy_bin() {
  if command -v agy-daddy >/dev/null 2>&1; then
    command -v agy-daddy
    return 0
  fi
  if [ -f "$HOME/agy-daddy/agy-daddy-host/bin/agy-daddy.js" ]; then
    echo "node $HOME/agy-daddy/agy-daddy-host/bin/agy-daddy.js"
    return 0
  fi
  return 1
}

run_agy_daddy() {
  local bin
  if bin="$(find_agy_daddy_bin)"; then
    $bin "$@"
    return $?
  fi
  return 1
}

if [ "$MODE" = "clean" ]; then
  mkdir -p "$(dirname "$STATE_FILE")"
  node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    const os = require("node:os");
    const { execFileSync } = require("node:child_process");
    const stateFile = process.argv[1];
    const plugins = JSON.parse(process.argv[2]);
    const installedPath = path.join(os.homedir(), ".agy-daddy", "plugins", "installed.json");
    let installed = { plugins: {} };
    if (fs.existsSync(installedPath)) {
      installed = JSON.parse(fs.readFileSync(installedPath, "utf8"));
    }
    const existingState = fs.existsSync(stateFile)
      ? JSON.parse(fs.readFileSync(stateFile, "utf8"))
      : { plugins: {} };
    for (const id of plugins) {
      const rec = installed.plugins && installed.plugins[id];
      if (existingState.plugins[id] === undefined) {
        existingState.plugins[id] = {
          installed: Boolean(rec),
          wasEnabled: rec ? rec.enabled !== false : false
        };
      }
      if (rec && rec.enabled !== false) {
        const cliJs = path.join(os.homedir(), "agy-daddy", "agy-daddy-host", "bin", "agy-daddy.js");
        if (fs.existsSync(cliJs)) {
          execFileSync(process.execPath, [cliJs, "plugin", "disable", id], { stdio: "inherit" });
        } else {
          rec.enabled = false;
          rec.updatedAt = new Date().toISOString();
          fs.writeFileSync(installedPath, JSON.stringify(installed, null, 2));
        }
      }
    }
    fs.writeFileSync(stateFile, JSON.stringify(existingState, null, 2));
  ' "$STATE_FILE" "$PLUGINS_JSON"
elif [ "$MODE" = "restore" ]; then
  if [ ! -f "$STATE_FILE" ]; then
    exit 0
  fi
  node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    const os = require("node:os");
    const { execFileSync } = require("node:child_process");
    const stateFile = process.argv[1];
    const installedPath = path.join(os.homedir(), ".agy-daddy", "plugins", "installed.json");
    const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
    let installed = fs.existsSync(installedPath)
      ? JSON.parse(fs.readFileSync(installedPath, "utf8"))
      : { plugins: {} };
    for (const [id, info] of Object.entries(state.plugins || {})) {
      if (info && info.installed && info.wasEnabled) {
        const cliJs = path.join(os.homedir(), "agy-daddy", "agy-daddy-host", "bin", "agy-daddy.js");
        if (fs.existsSync(cliJs)) {
          execFileSync(process.execPath, [cliJs, "plugin", "enable", id], { stdio: "inherit" });
        } else if (installed.plugins && installed.plugins[id]) {
          installed.plugins[id].enabled = true;
          installed.plugins[id].updatedAt = new Date().toISOString();
          fs.writeFileSync(installedPath, JSON.stringify(installed, null, 2));
        }
      }
    }
    fs.rmSync(stateFile, { force: true });
  ' "$STATE_FILE"
fi
`;
}

async function sendGuestTerminalCommand(command, opts = {}) {
  const vmArgs = opts.vm ? [opts.vm] : [];
  const tmOpts = { tmBin: opts.tmBin, timeoutMs: opts.timeoutMs, env: opts.env };
  const keyDelayMs = Number.isFinite(opts.keyDelayMs) ? opts.keyDelayMs : 400;
  const settleMs = Number.isFinite(opts.settleMs) ? opts.settleMs : 1200;

  if (!opts.skipOpenTerminal) {
    const spaceRes = runTerminalMac(['action', ...vmArgs, 'key', 'cmd+space'], tmOpts);
    if (spaceRes.status !== 0) {
      throw new Error(`打开客户机聚焦搜索失败: ${spaceRes.stderr || spaceRes.stdout}`);
    }
    await sleepMs(keyDelayMs);

    const typeAppRes = runTerminalMac(['action', ...vmArgs, 'type', 'Terminal'], tmOpts);
    if (typeAppRes.status !== 0) {
      throw new Error(`输入 Terminal 失败: ${typeAppRes.stderr || typeAppRes.stdout}`);
    }
    await sleepMs(keyDelayMs);

    const enterAppRes = runTerminalMac(['action', ...vmArgs, 'key', 'return'], tmOpts);
    if (enterAppRes.status !== 0) {
      throw new Error(`启动 Terminal 失败: ${enterAppRes.stderr || enterAppRes.stdout}`);
    }
    await sleepMs(Math.max(keyDelayMs, 800));
  }

  const typeCmdRes = runTerminalMac(['action', ...vmArgs, 'type', command], tmOpts);
  if (typeCmdRes.status !== 0) {
    throw new Error(`向客户机终端输入命令失败: ${typeCmdRes.stderr || typeCmdRes.stdout}`);
  }
  await sleepMs(keyDelayMs);

  const enterCmdRes = runTerminalMac(['action', ...vmArgs, 'key', 'return'], tmOpts);
  if (enterCmdRes.status !== 0) {
    throw new Error(`执行客户机终端命令失败: ${enterCmdRes.stderr || enterCmdRes.stdout}`);
  }
  await sleepMs(settleMs);
}

async function prepareClean(opts = {}) {
  const plugins = Array.isArray(opts.plugins) && opts.plugins.length > 0 ? opts.plugins : DEFAULT_PLUGINS;
  const shareDir = path.resolve(opts.shareDir || process.env.VM_UI_SHARE_DIR || DEFAULT_SHARE_DIR);
  const guestShareDir = opts.guestShareDir || DEFAULT_GUEST_SHARE_DIR;
  const stateFile = path.resolve(opts.stateFile || resolveDefaultCleanStateFile(shareDir));

  fs.mkdirSync(shareDir, { recursive: true });
  const token = crypto.randomBytes(6).toString('hex');
  const scriptName = `.vm-ui-clean-${token}.sh`;
  const scriptPath = path.join(shareDir, scriptName);
  const guestScriptPath = path.posix.join(guestShareDir, scriptName);

  fs.writeFileSync(scriptPath, buildGuestCleanScript(plugins, 'clean'), { mode: 0o755 });

  const existingState = fs.existsSync(stateFile)
    ? parseJsonSafe(fs.readFileSync(stateFile, 'utf8')) || { tempScripts: [] }
    : { tempScripts: [] };
  const tempScripts = Array.isArray(existingState.tempScripts) ? existingState.tempScripts : [];
  tempScripts.push(scriptPath);

  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  fs.writeFileSync(stateFile, JSON.stringify({
    plugins,
    shareDir,
    guestShareDir,
    tempScripts,
    updatedAt: new Date().toISOString()
  }, null, 2), 'utf8');

  let executed = false;
  if (!opts.dryRun) {
    await sendGuestTerminalCommand(`bash "${guestScriptPath}"`, opts);
    executed = true;
  }

  return {
    ok: true,
    code: 'OK',
    action: 'prepare-clean',
    plugins,
    scriptPath,
    guestScriptPath,
    stateFile,
    executed
  };
}

async function restoreClean(opts = {}) {
  const shareDir = path.resolve(opts.shareDir || process.env.VM_UI_SHARE_DIR || DEFAULT_SHARE_DIR);
  const guestShareDir = opts.guestShareDir || DEFAULT_GUEST_SHARE_DIR;
  const stateFile = path.resolve(opts.stateFile || resolveDefaultCleanStateFile(shareDir));
  const saved = fs.existsSync(stateFile)
    ? parseJsonSafe(fs.readFileSync(stateFile, 'utf8'))
    : null;
  const plugins = Array.isArray(opts.plugins) && opts.plugins.length > 0
    ? opts.plugins
    : (saved && Array.isArray(saved.plugins) ? saved.plugins : DEFAULT_PLUGINS);

  const token = crypto.randomBytes(6).toString('hex');
  const restoreScriptName = `.vm-ui-restore-${token}.sh`;
  const restoreScriptPath = path.join(shareDir, restoreScriptName);
  const guestRestoreScriptPath = path.posix.join(guestShareDir, restoreScriptName);

  fs.mkdirSync(shareDir, { recursive: true });
  fs.writeFileSync(restoreScriptPath, buildGuestCleanScript(plugins, 'restore'), { mode: 0o755 });

  const cleanedFiles = [];
  let executed = false;
  let restoreError = null;

  try {
    if (!opts.dryRun) {
      await sendGuestTerminalCommand(`bash "${guestRestoreScriptPath}"`, opts);
      executed = true;
    }
  } catch (err) {
    restoreError = err;
  } finally {
    const candidates = new Set([
      restoreScriptPath,
      ...(saved && Array.isArray(saved.tempScripts) ? saved.tempScripts : [])
    ]);
    for (const filePath of candidates) {
      if (filePath && fs.existsSync(filePath)) {
        fs.rmSync(filePath, { force: true });
        cleanedFiles.push(filePath);
      }
    }
    if (fs.existsSync(stateFile)) {
      fs.rmSync(stateFile, { force: true });
      cleanedFiles.push(stateFile);
    }
  }

  if (restoreError) {
    return {
      ok: false,
      code: 'CLEANUP_FAILED',
      exitCode: EXIT_CODES.CLEANUP_FAILED,
      action: 'restore',
      plugins,
      executed,
      cleanedFiles,
      reason: `恢复插件状态失败: ${restoreError.message}`
    };
  }

  return {
    ok: true,
    code: 'OK',
    exitCode: EXIT_CODES.OK,
    action: 'restore',
    plugins,
    executed,
    cleanedFiles
  };
}

async function runWithVmGuard(opts = {}) {
  const lockRes = await acquireLock(opts);
  if (!lockRes.ok) {
    return lockRes;
  }

  const lockToken = lockRes.lock.token;
  let cleaned = false;
  let restored = false;

  const cleanup = async () => {
    const errors = [];
    if (cleaned && !restored) {
      restored = true;
      const res = await restoreClean(opts);
      if (!res.ok) errors.push(res.reason);
    }
    const unlockRes = releaseLock({ lockFile: opts.lockFile, token: lockToken, force: true });
    if (!unlockRes.ok) errors.push(unlockRes.reason);
    return errors;
  };

  const onSignal = (sig) => {
    void cleanup().finally(() => {
      process.exit(128 + (sig === 'SIGINT' ? 2 : 15));
    });
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  try {
    if (!opts.skipPreflight) {
      const preflightRes = runPreflight(opts);
      if (!preflightRes.ok) {
        return preflightRes;
      }
    }

    if (!opts.skipClean) {
      await prepareClean(opts);
      cleaned = true;
    }

    if (typeof opts.taskFn === 'function') {
      await opts.taskFn();
    } else if (opts.cmd) {
      await new Promise((resolve, reject) => {
        const child = spawn(opts.cmd, { shell: true, stdio: 'inherit', env: opts.env || process.env });
        child.on('error', reject);
        child.on('exit', (code, signal) => {
          if (code === 0) resolve();
          else reject(new Error(`Wrapped command failed (code=${code}, signal=${signal})`));
        });
      });
    }

    return {
      ok: true,
      code: 'OK',
      exitCode: EXIT_CODES.OK,
      lockFile: lockRes.lockFile,
      token: lockToken
    };
  } catch (err) {
    return {
      ok: false,
      code: 'RUN_FAILED',
      exitCode: EXIT_CODES.ERROR,
      reason: err && err.message ? err.message : String(err)
    };
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
    await cleanup();
  }
}

function parseCliArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      flags['--'] = argv.slice(i + 1).join(' ');
      break;
    }
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    const eqIdx = arg.indexOf('=');
    if (eqIdx !== -1) {
      flags[arg.slice(2, eqIdx)] = arg.slice(eqIdx + 1);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      flags[key] = next;
      i++;
    } else {
      flags[key] = true;
    }
  }
  return { command: positionals[0] || 'help', positionals, flags };
}

function printUsage() {
  console.log([
    'Usage: node .agents/skills/vm-ui-verification/scripts/vm-ui.js <command> [options]',
    '',
    'Commands:',
    '  lock | acquire        Acquire VM exclusive lock',
    '  unlock | release      Release VM exclusive lock (--force to break)',
    '  lock-status | status  Show current lock status',
    '  preflight             Check VM state, TCC permissions, and screenshot probe',
    '  prepare-clean         Disable overlay plugins (e.g. agy-daddy.pet) in guest before screenshot',
    '  restore               Restore overlay plugins and remove shared temp scripts',
    '  run --cmd "<cmd>"     Lock + preflight + prepare-clean + run + restore/unlock on exit'
  ].join('\n'));
}

async function main() {
  const { command, flags } = parseCliArgs(process.argv.slice(2));
  const ttlMs = flags['ttl-ms']
    ? Number(flags['ttl-ms'])
    : flags['ttl-min']
      ? Number(flags['ttl-min']) * 60_000
      : DEFAULT_TTL_MS;

  const baseOpts = {
    owner: typeof flags.owner === 'string' ? flags.owner : undefined,
    issue: typeof flags.issue === 'string' ? flags.issue : undefined,
    pid: flags.pid ? Number(flags.pid) : undefined,
    token: typeof flags.token === 'string' ? flags.token : undefined,
    ttlMs,
    waitMs: flags['wait-ms'] ? Number(flags['wait-ms']) : 0,
    pollMs: flags['poll-ms'] ? Number(flags['poll-ms']) : DEFAULT_POLL_MS,
    lockFile: typeof flags['lock-file'] === 'string' ? flags['lock-file'] : undefined,
    force: Boolean(flags.force),
    tmBin: typeof flags['tm-bin'] === 'string' ? flags['tm-bin'] : undefined,
    vm: typeof flags.vm === 'string' ? flags.vm : undefined,
    timeoutMs: flags['timeout-ms'] ? Number(flags['timeout-ms']) : undefined,
    plugins: typeof flags.plugins === 'string' ? flags.plugins.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
    shareDir: typeof flags['share-dir'] === 'string' ? flags['share-dir'] : undefined,
    guestShareDir: typeof flags['guest-share-dir'] === 'string' ? flags['guest-share-dir'] : undefined,
    stateFile: typeof flags['state-file'] === 'string' ? flags['state-file'] : undefined,
    settleMs: flags['settle-ms'] !== undefined ? Number(flags['settle-ms']) : undefined,
    keyDelayMs: flags['key-delay-ms'] !== undefined ? Number(flags['key-delay-ms']) : undefined,
    skipOpenTerminal: Boolean(flags['skip-open-terminal']),
    skipPreflight: Boolean(flags['skip-preflight']),
    skipClean: Boolean(flags['skip-clean']),
    dryRun: Boolean(flags['dry-run']),
    cmd: typeof flags.cmd === 'string' ? flags.cmd : flags['--']
  };

  let result;
  switch (command) {
    case 'lock':
    case 'acquire':
      result = await acquireLock(baseOpts);
      break;
    case 'unlock':
    case 'release':
      result = releaseLock(baseOpts);
      break;
    case 'lock-status':
    case 'status':
      result = getLockStatus(baseOpts);
      break;
    case 'preflight':
      result = runPreflight(baseOpts);
      break;
    case 'prepare-clean':
      result = await prepareClean(baseOpts);
      break;
    case 'restore':
      result = await restoreClean(baseOpts);
      break;
    case 'run':
      result = await runWithVmGuard(baseOpts);
      break;
    case 'help':
    default:
      printUsage();
      process.exit(command === 'help' ? 0 : EXIT_CODES.ERROR);
  }

  console.log(JSON.stringify(result, null, 2));
  if (result && result.ok === false) {
    process.exitCode = result.exitCode || EXIT_CODES.ERROR;
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(JSON.stringify({ ok: false, code: 'UNHANDLED_ERROR', reason: err && err.message ? err.message : String(err) }));
    process.exit(EXIT_CODES.ERROR);
  });
}

module.exports = {
  EXIT_CODES,
  DEFAULT_TTL_MS,
  DEFAULT_PLUGINS,
  acquireLock,
  releaseLock,
  getLockStatus,
  runPreflight,
  prepareClean,
  restoreClean,
  runWithVmGuard,
  formatDuration,
  parseCliArgs
};
