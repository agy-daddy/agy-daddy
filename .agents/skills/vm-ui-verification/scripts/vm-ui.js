#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');

const DEFAULT_TTL_MS = 25 * 60 * 1000;
const DEFAULT_POLL_MS = 500;
const DEFAULT_PREFLIGHT_TIMEOUT_MS = 15_000;
const DEFAULT_SSH_TIMEOUT_MS = 5_000;
const DEFAULT_EXEC_TIMEOUT_MS = 120_000;
const DEFAULT_CDP_PORT = 9222;
const DEFAULT_CDP_TIMEOUT_MS = 15_000;
const DEFAULT_SHARE_DIR = '/Volumes/external/terminal-mac/share';
const DEFAULT_GUEST_SHARE_DIR = '/Volumes/My Shared Files/shared';
const DEFAULT_DHCP_LEASES_FILE = '/var/db/dhcpd_leases';
const DEFAULT_PLUGINS = ['agy-daddy.pet'];
const DEFAULT_VM_POOL = ['default', 'scratch'];
const DEFAULT_RSYNC_EXCLUDES = ['.git', 'node_modules', 'dist'];
const DEFAULT_PRUNE_HOURS = 24;

const EXIT_CODES = {
  OK: 0,
  ERROR: 1,
  LOCK_BUSY: 2,
  VM_NOT_RUNNING: 10,
  GUEST_UNRESPONSIVE: 11,
  TCC_SCREEN_RECORDING_DENIED: 12,
  TCC_ACCESSIBILITY_DENIED: 13,
  SCREENSHOT_PROBE_FAILED: 14,
  CLEANUP_FAILED: 15,
  VM_IP_NOT_FOUND: 20,
  SSH_NOT_ENABLED: 21,
  SSH_AUTH_FAILED: 22,
  SSH_ERROR: 23,
  CDP_UNAVAILABLE: 24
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

function resolveLockDir(opts = {}) {
  if (opts.lockDir) {
    return path.resolve(opts.lockDir);
  }
  if (opts.lockFile) {
    return path.dirname(path.resolve(opts.lockFile));
  }
  if (process.env.VM_UI_LOCK_FILE) {
    return path.dirname(path.resolve(process.env.VM_UI_LOCK_FILE));
  }
  const tmHome = '/Volumes/external/terminal-mac';
  if (fs.existsSync(tmHome)) {
    return tmHome;
  }
  return os.tmpdir();
}

function resolveDefaultLockFile(vmName) {
  if (process.env.VM_UI_LOCK_FILE) {
    return path.resolve(process.env.VM_UI_LOCK_FILE);
  }
  const dir = resolveLockDir();
  if (vmName) {
    return path.join(dir, `.vm-ui.lock.${vmName}.json`);
  }
  return path.join(dir, '.vm-ui.lock.default.json');
}

function resolveLockFileForVm(vmName, opts = {}) {
  if (opts.lockFile) {
    return path.resolve(opts.lockFile);
  }
  if (process.env.VM_UI_LOCK_FILE) {
    return path.resolve(process.env.VM_UI_LOCK_FILE);
  }
  const dir = resolveLockDir(opts);
  const slot = vmName || 'default';
  return path.join(dir, `.vm-ui.lock.${slot}.json`);
}

function resolveLegacyDefaultLockFile(opts = {}) {
  if (opts.lockFile || process.env.VM_UI_LOCK_FILE) return null;
  const dir = resolveLockDir(opts);
  if (dir === os.tmpdir() && !opts.lockDir) {
    return path.join(dir, 'terminal-mac-vm-ui.lock.json');
  }
  return path.join(dir, '.vm-ui.lock.json');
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

function sanitizeShareSubdirName(name) {
  if (typeof name !== 'string') return null;
  const trimmed = name.trim();
  if (!trimmed || trimmed === '.' || trimmed === '..' || trimmed === 'agy-daddy') return null;
  if (trimmed.startsWith('.')) return null;
  if (trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('..')) return null;
  return trimmed;
}

function normalizeShareSubdirs(input) {
  if (!input) return [];
  const rawList = Array.isArray(input) ? input : String(input).split(',');
  const out = [];
  for (const item of rawList) {
    const clean = sanitizeShareSubdirName(item);
    if (clean && !out.includes(clean)) {
      out.push(clean);
    }
  }
  return out;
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

function getLockTimingInfo(record, nowMs = Date.now()) {
  if (!record || typeof record.acquiredAtMs !== 'number') {
    return {
      heldForMs: null,
      heldForHuman: 'unknown',
      remainingMs: 0,
      remainingHuman: '0s',
      expired: true,
      preemptable: true
    };
  }
  const heldForMs = Math.max(0, nowMs - record.acquiredAtMs);
  const ttlMs = typeof record.ttlMs === 'number' ? record.ttlMs : DEFAULT_TTL_MS;
  const remainingMs = Math.max(0, ttlMs - heldForMs);
  const expired = heldForMs >= ttlMs;
  return {
    heldForMs,
    heldForHuman: formatDuration(heldForMs),
    remainingMs,
    remainingHuman: formatDuration(remainingMs),
    expired,
    preemptable: expired
  };
}

function buildLockRecord(opts = {}, nowMs = Date.now()) {
  const ttlMs = Number.isFinite(opts.ttlMs) && opts.ttlMs > 0 ? opts.ttlMs : DEFAULT_TTL_MS;
  const shareSubdirs = normalizeShareSubdirs(opts.shareSubdirs || opts.shareSubdir);
  const rec = {
    token: opts.token || crypto.randomUUID(),
    vm: opts.vm && opts.vm !== 'auto' ? opts.vm : 'default',
    owner: opts.owner || process.env.VM_UI_OWNER || process.env.USER || process.env.USERNAME || 'agent',
    issue: opts.issue || process.env.MULTICA_ISSUE_ID || '',
    pid: Number.isFinite(opts.pid) ? opts.pid : process.pid,
    acquiredAt: new Date(nowMs).toISOString(),
    acquiredAtMs: nowMs,
    ttlMs,
    expiresAt: new Date(nowMs + ttlMs).toISOString()
  };
  if (shareSubdirs.length > 0) {
    rec.shareSubdirs = shareSubdirs;
  }
  return rec;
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
  const timing = getLockTimingInfo(record, nowMs);
  const issuePart = record.issue ? ` issue=${record.issue}` : '';
  const vmPart = record.vm ? ` vm=${record.vm}` : '';
  return `owner=${record.owner}${issuePart}${vmPart} pid=${record.pid} heldFor=${timing.heldForHuman} (${timing.heldForMs ?? 0}ms) remaining=${timing.remainingHuman} preemptable=${timing.preemptable}`;
}

function parsePoolList(poolInput) {
  if (Array.isArray(poolInput) && poolInput.length > 0) {
    return poolInput.map((s) => String(s).trim()).filter(Boolean);
  }
  if (typeof poolInput === 'string' && poolInput.trim()) {
    return poolInput.split(',').map((s) => s.trim()).filter(Boolean);
  }
  if (process.env.VM_UI_POOL && process.env.VM_UI_POOL.trim()) {
    return process.env.VM_UI_POOL.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return [...DEFAULT_VM_POOL];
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

function getVmStatusSafe(vmName, opts = {}) {
  if (opts.slotStates && opts.slotStates[vmName]) {
    const val = opts.slotStates[vmName];
    return typeof val === 'string' ? { name: vmName, state: val } : { name: vmName, ...val };
  }
  const tmOpts = { tmBin: opts.tmBin, timeoutMs: opts.timeoutMs, env: opts.env };
  const res = runTerminalMac(['status', vmName], tmOpts);
  const parsed = parseJsonSafe(res.stdout);
  if (res.error || res.status !== 0 || !parsed) {
    return { name: vmName, state: 'unknown', error: res.error || res.stderr.trim() || null };
  }
  return parsed;
}

function tryAcquireSingleLock(lockFile, vmName, opts = {}, nowMs = Date.now()) {
  if (vmName === 'default') {
    const legacyFile = resolveLegacyDefaultLockFile(opts);
    if (legacyFile && legacyFile !== lockFile && fs.existsSync(legacyFile)) {
      const legacyRecord = readLockRecord(legacyFile);
      if (legacyRecord && !isLockExpired(legacyRecord, nowMs)) {
        return {
          ok: false,
          code: 'LOCK_BUSY',
          lockFile: legacyFile,
          holder: legacyRecord
        };
      }
    }
  }

  const record = buildLockRecord({ ...opts, vm: vmName }, nowMs);
  try {
    tryCreateLockFile(lockFile, record);
    return {
      ok: true,
      code: 'OK',
      vm: vmName,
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
      const takeoverRecord = buildLockRecord({ ...opts, vm: vmName }, nowMs);
      tryCreateLockFile(lockFile, takeoverRecord);
      return {
        ok: true,
        code: 'OK',
        vm: vmName,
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

  const holder = readLockRecord(lockFile) || existing;
  return {
    ok: false,
    code: 'LOCK_BUSY',
    lockFile,
    holder
  };
}

function buildSlotStatusRecord(vmName, lockFile, nowMs = Date.now(), vmStatus = null) {
  const existing = readLockRecord(lockFile);
  if (!existing) {
    return {
      vm: vmName,
      vmState: vmStatus ? vmStatus.state : undefined,
      locked: false,
      expired: false,
      preemptable: false,
      lockFile,
      holder: null,
      heldForMs: null,
      heldForHuman: null,
      remainingMs: null,
      remainingHuman: null
    };
  }
  const timing = getLockTimingInfo(existing, nowMs);
  return {
    vm: vmName,
    vmState: vmStatus ? vmStatus.state : undefined,
    locked: !timing.expired,
    expired: timing.expired,
    preemptable: timing.preemptable,
    lockFile,
    holder: existing,
    heldForMs: timing.heldForMs,
    heldForHuman: timing.heldForHuman,
    remainingMs: timing.remainingMs,
    remainingHuman: timing.remainingHuman
  };
}

function resolvePoolSlots(opts = {}) {
  const pool = parsePoolList(opts.pool);
  const nowMs = typeof opts.nowFn === 'function' ? opts.nowFn() : Date.now();
  return pool.map((vmName) => {
    const lockFile = resolveLockFileForVm(vmName, opts);
    const vmStatus = opts.includeVmState === false ? null : getVmStatusSafe(vmName, opts);
    return buildSlotStatusRecord(vmName, lockFile, nowMs, vmStatus);
  });
}

async function acquireLock(opts = {}) {
  const waitMs = Number.isFinite(opts.waitMs) && opts.waitMs > 0 ? opts.waitMs : 0;
  const pollMs = Number.isFinite(opts.pollMs) && opts.pollMs > 0 ? opts.pollMs : DEFAULT_POLL_MS;
  const nowFn = typeof opts.nowFn === 'function' ? opts.nowFn : () => Date.now();
  const deadline = nowFn() + waitMs;
  const isPoolMode = !opts.lockFile && (opts.vm === 'auto' || Boolean(opts.pool));

  if (!isPoolMode) {
    const vmName = opts.vm || 'default';
    const lockFile = resolveLockFileForVm(vmName, opts);
    while (true) {
      const nowMs = nowFn();
      const attempt = tryAcquireSingleLock(lockFile, vmName, opts, nowMs);
      if (attempt.ok) {
        return attempt;
      }

      if (nowMs >= deadline) {
        const timing = getLockTimingInfo(attempt.holder, nowMs);
        return {
          ok: false,
          code: 'LOCK_BUSY',
          exitCode: EXIT_CODES.LOCK_BUSY,
          vm: vmName,
          lockFile: attempt.lockFile,
          holder: attempt.holder,
          heldForMs: timing.heldForMs,
          heldForHuman: timing.heldForHuman,
          remainingMs: timing.remainingMs,
          remainingHuman: timing.remainingHuman,
          preemptable: timing.preemptable,
          reason: `VM 互斥锁被占用: ${formatHolderSummary(attempt.holder, nowMs)}`
        };
      }

      await sleepMs(Math.min(pollMs, Math.max(10, deadline - nowMs)));
    }
  }

  const pool = parsePoolList(opts.pool);
  while (true) {
    const nowMs = nowFn();
    const candidates = pool.map((vmName, index) => {
      const vmStatus = getVmStatusSafe(vmName, opts);
      const isRunning = vmStatus && vmStatus.state === 'running';
      return { vmName, index, vmStatus, isRunning };
    });

    // Prefer running VMs first, preserving pool order within same tier.
    candidates.sort((a, b) => {
      if (a.isRunning !== b.isRunning) return a.isRunning ? -1 : 1;
      return a.index - b.index;
    });

    const busySlots = [];
    for (const cand of candidates) {
      const lockFile = resolveLockFileForVm(cand.vmName, opts);
      const attempt = tryAcquireSingleLock(lockFile, cand.vmName, opts, nowMs);
      if (attempt.ok) {
        return {
          ...attempt,
          pool,
          vmState: cand.vmStatus ? cand.vmStatus.state : 'unknown'
        };
      }
      busySlots.push(buildSlotStatusRecord(cand.vmName, attempt.lockFile, nowMs, cand.vmStatus));
    }

    if (nowMs >= deadline) {
      const summary = busySlots
        .map((s) => `[${s.vm}${s.vmState ? `/${s.vmState}` : ''}] ${formatHolderSummary(s.holder, nowMs)}`)
        .join('; ');
      return {
        ok: false,
        code: 'LOCK_BUSY',
        exitCode: EXIT_CODES.LOCK_BUSY,
        pool,
        slots: busySlots,
        reason: `VM 池 (${pool.join(',')}) 全部槽位被占用: ${summary}`
      };
    }

    await sleepMs(Math.min(pollMs, Math.max(10, deadline - nowMs)));
  }
}

function cleanRegisteredShareSubdirs(record, opts = {}) {
  if (opts.keepShare || !record || !Array.isArray(record.shareSubdirs) || record.shareSubdirs.length === 0) {
    return [];
  }
  const shareDir = path.resolve(opts.shareDir || process.env.VM_UI_SHARE_DIR || DEFAULT_SHARE_DIR);
  const cleaned = [];
  for (const name of record.shareSubdirs) {
    const safeName = sanitizeShareSubdirName(name);
    if (!safeName) continue;
    const target = path.join(shareDir, safeName);
    if (fs.existsSync(target)) {
      fs.rmSync(target, { recursive: true, force: true });
      cleaned.push(target);
    }
  }
  return cleaned;
}

function releaseLock(opts = {}) {
  const vmName = opts.vm && opts.vm !== 'auto' ? opts.vm : 'default';
  let lockFile = resolveLockFileForVm(vmName, opts);
  let existing = readLockRecord(lockFile);

  if (!existing && vmName === 'default') {
    const legacyFile = resolveLegacyDefaultLockFile(opts);
    if (legacyFile && fs.existsSync(legacyFile)) {
      lockFile = legacyFile;
      existing = readLockRecord(legacyFile);
    }
  }

  if (!existing) {
    return {
      ok: true,
      code: 'OK',
      vm: vmName,
      lockFile,
      released: false,
      cleanedShareSubdirs: [],
      reason: 'Lock file does not exist'
    };
  }

  if (!opts.force) {
    if (opts.token && existing.token && opts.token !== existing.token) {
      return {
        ok: false,
        code: 'LOCK_OWNER_MISMATCH',
        exitCode: EXIT_CODES.LOCK_BUSY,
        vm: vmName,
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
        vm: vmName,
        lockFile,
        holder: existing,
        reason: `拒绝释放其他持锁者的锁 (requested=${opts.owner}, current=${existing.owner})`
      };
    }
  }

  fs.rmSync(lockFile, { force: true });
  const cleanedShareSubdirs = cleanRegisteredShareSubdirs(existing, opts);
  return {
    ok: true,
    code: 'OK',
    vm: vmName,
    lockFile,
    released: true,
    forced: Boolean(opts.force),
    previousLock: existing,
    cleanedShareSubdirs
  };
}

function getLockStatus(opts = {}) {
  const nowMs = typeof opts.nowFn === 'function' ? opts.nowFn() : Date.now();
  const isPoolMode = !opts.lockFile && (opts.vm === 'auto' || Boolean(opts.pool));
  if (isPoolMode) {
    const pool = parsePoolList(opts.pool);
    const slots = resolvePoolSlots({ ...opts, pool, nowFn: () => nowMs });
    return {
      ok: true,
      pool,
      slots,
      anyFree: slots.some((s) => !s.locked)
    };
  }

  const vmName = opts.vm || 'default';
  let lockFile = resolveLockFileForVm(vmName, opts);
  let existing = readLockRecord(lockFile);
  if (!existing && vmName === 'default') {
    const legacyFile = resolveLegacyDefaultLockFile(opts);
    if (legacyFile && fs.existsSync(legacyFile)) {
      lockFile = legacyFile;
      existing = readLockRecord(legacyFile);
    }
  }
  if (!existing) {
    return {
      ok: true,
      vm: vmName,
      locked: false,
      expired: false,
      preemptable: false,
      lockFile
    };
  }
  const timing = getLockTimingInfo(existing, nowMs);
  return {
    ok: true,
    vm: vmName,
    locked: !timing.expired,
    expired: timing.expired,
    preemptable: timing.preemptable,
    lockFile,
    holder: existing,
    heldForMs: timing.heldForMs,
    heldForHuman: timing.heldForHuman,
    remainingMs: timing.remainingMs,
    remainingHuman: timing.remainingHuman
  };
}

function normalizeMac(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  let cleaned = raw.trim();
  const commaIdx = cleaned.indexOf(',');
  if (commaIdx !== -1) {
    cleaned = cleaned.slice(commaIdx + 1);
  }
  const parts = cleaned.split(/[:-]/).map((p) => p.trim().toLowerCase()).filter(Boolean);
  if (parts.length !== 6) return null;
  return parts.map((p) => p.padStart(2, '0')).join(':');
}

function parseDhcpLeases(content) {
  if (typeof content !== 'string' || !content.trim()) return [];
  const leases = [];
  const blockRe = /\{([^}]*)\}/g;
  let match;
  while ((match = blockRe.exec(content)) !== null) {
    const block = match[1];
    const entry = {};
    for (const rawLine of block.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx === -1) continue;
      const key = line.slice(0, eqIdx).trim();
      const val = line.slice(eqIdx + 1).trim();
      entry[key] = val;
    }
    if (!entry.ip_address) continue;
    const leaseHex = entry.lease || '';
    const leaseEpochSec = /^0x[0-9a-f]+$/i.test(leaseHex)
      ? parseInt(leaseHex, 16)
      : Number.isFinite(Number(leaseHex))
        ? Number(leaseHex)
        : 0;
    leases.push({
      name: entry.name || null,
      ip: entry.ip_address,
      hwAddress: entry.hw_address || null,
      mac: normalizeMac(entry.hw_address || entry.identifier || ''),
      identifier: entry.identifier || null,
      leaseHex: leaseHex || null,
      leaseEpochSec
    });
  }
  leases.sort((a, b) => b.leaseEpochSec - a.leaseEpochSec);
  return leases;
}

function resolveVmIp(opts = {}) {
  const vmName = opts.vm && opts.vm !== 'auto' ? opts.vm : 'default';
  const envSpecificKey = `VM_UI_SSH_HOST_${vmName.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;
  const envHost = opts.sshHost || process.env[envSpecificKey] || process.env.VM_UI_SSH_HOST;
  if (envHost && String(envHost).trim()) {
    return {
      ok: true,
      code: 'OK',
      exitCode: EXIT_CODES.OK,
      vm: vmName,
      ip: String(envHost).trim(),
      source: opts.sshHost ? 'flag:--ssh-host' : (process.env[envSpecificKey] ? `env:${envSpecificKey}` : 'env:VM_UI_SSH_HOST')
    };
  }

  let vmStatus = null;
  if (!opts.skipVmStatus) {
    vmStatus = getVmStatusSafe(vmName, opts);
    if (vmStatus && (vmStatus.ip || vmStatus.ipAddress)) {
      return {
        ok: true,
        code: 'OK',
        exitCode: EXIT_CODES.OK,
        vm: vmName,
        ip: String(vmStatus.ip || vmStatus.ipAddress).trim(),
        source: 'terminal-mac:status'
      };
    }
    if (!opts.allowStopped && vmStatus && vmStatus.state && vmStatus.state !== 'running' && vmStatus.state !== 'unknown') {
      return {
        ok: false,
        code: 'VM_NOT_RUNNING',
        exitCode: EXIT_CODES.VM_NOT_RUNNING,
        vm: vmName,
        reason: `VM ${vmName} 当前未运行 (state=${vmStatus.state})，无法解析活跃 IP`
      };
    }
  }

  const leasesFile = opts.leasesFile || process.env.VM_UI_DHCP_LEASES_FILE || DEFAULT_DHCP_LEASES_FILE;
  if (!fs.existsSync(leasesFile)) {
    return {
      ok: false,
      code: 'VM_IP_NOT_FOUND',
      exitCode: EXIT_CODES.VM_IP_NOT_FOUND,
      vm: vmName,
      leasesFile,
      reason: `未找到 DHCP lease 文件 (${leasesFile})，请通过 --ssh-host 或 VM_UI_SSH_HOST 指定目标 IP`
    };
  }

  const leases = parseDhcpLeases(fs.readFileSync(leasesFile, 'utf8'));
  if (leases.length === 0) {
    return {
      ok: false,
      code: 'VM_IP_NOT_FOUND',
      exitCode: EXIT_CODES.VM_IP_NOT_FOUND,
      vm: vmName,
      leasesFile,
      reason: `DHCP lease 文件 (${leasesFile}) 无有效租约记录`
    };
  }

  const targetMac = normalizeMac((vmStatus && (vmStatus.mac || vmStatus.hwAddress)) || opts.mac || '');
  if (targetMac) {
    const byMac = leases.find((l) => l.mac === targetMac);
    if (byMac) {
      return {
        ok: true,
        code: 'OK',
        exitCode: EXIT_CODES.OK,
        vm: vmName,
        ip: byMac.ip,
        lease: byMac,
        source: `dhcpd_leases:mac(${targetMac})`
      };
    }
  }

  const vmLower = vmName.toLowerCase();
  const byName = leases.find((l) => l.name && l.name.toLowerCase().includes(vmLower));
  if (byName) {
    return {
      ok: true,
      code: 'OK',
      exitCode: EXIT_CODES.OK,
      vm: vmName,
      ip: byName.ip,
      lease: byName,
      source: `dhcpd_leases:name(${byName.name})`
    };
  }

  if (vmName === 'default') {
    const namedLatest = leases.find((l) => Boolean(l.name)) || leases[0];
    if (namedLatest) {
      return {
        ok: true,
        code: 'OK',
        exitCode: EXIT_CODES.OK,
        vm: vmName,
        ip: namedLatest.ip,
        lease: namedLatest,
        source: namedLatest.name ? `dhcpd_leases:latest-named(${namedLatest.name})` : 'dhcpd_leases:latest'
      };
    }
  }

  return {
    ok: false,
    code: 'VM_IP_NOT_FOUND',
    exitCode: EXIT_CODES.VM_IP_NOT_FOUND,
    vm: vmName,
    leasesFile,
    reason: `未在 ${leasesFile} 找到与 VM "${vmName}" 匹配的租约，请通过 --ssh-host 或 ${envSpecificKey} 指定`
  };
}

function getSshConfig(opts = {}) {
  const user = opts.sshUser || process.env.VM_UI_SSH_USER || process.env.USER || process.env.USERNAME || 'hubo';
  const port = Number.isFinite(opts.sshPort)
    ? opts.sshPort
    : (process.env.VM_UI_SSH_PORT ? Number(process.env.VM_UI_SSH_PORT) : 22);
  const key = opts.sshKey || process.env.VM_UI_SSH_KEY || null;
  const useAgent = Boolean(opts.sshUseAgent || parseBoolFlag(process.env.VM_UI_SSH_USE_AGENT));
  const timeoutSec = Math.max(1, Math.ceil((Number.isFinite(opts.sshTimeoutMs) ? opts.sshTimeoutMs : DEFAULT_SSH_TIMEOUT_MS) / 1000));
  const sshBin = opts.sshBin || process.env.VM_UI_SSH_BIN || 'ssh';
  const rsyncBin = opts.rsyncBin || process.env.VM_UI_RSYNC_BIN || 'rsync';
  return { user, port, key, useAgent, timeoutSec, sshBin, rsyncBin };
}

function buildBaseSshArgs(cfg) {
  const args = [
    '-o', 'BatchMode=yes',
    '-o', `ConnectTimeout=${cfg.timeoutSec}`,
    '-o', 'StrictHostKeyChecking=accept-new'
  ];
  if (!cfg.useAgent) {
    args.push('-o', 'IdentityAgent=none');
  }
  if (cfg.port && cfg.port !== 22) {
    args.push('-p', String(cfg.port));
  }
  if (cfg.key) {
    args.push('-o', 'IdentitiesOnly=yes', '-i', String(cfg.key));
  }
  return args;
}

function invokeExternalBin(bin, args, opts = {}) {
  const isJsScript = /\.(js|mjs|cjs)$/i.test(bin);
  const cmd = isJsScript ? process.execPath : bin;
  const cmdArgs = isJsScript ? [bin, ...args] : args;
  const res = spawnSync(cmd, cmdArgs, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: opts.timeoutMs,
    env: opts.env || process.env
  });
  return {
    status: res.status,
    signal: res.signal,
    error: res.error ? res.error.message : null,
    errno: res.error && res.error.code ? res.error.code : null,
    stdout: res.stdout || '',
    stderr: res.stderr || ''
  };
}

function classifySshFailure(res, target) {
  const combined = `${res.error || ''}\n${res.stderr || ''}\n${res.stdout || ''}`;
  if (/permission denied|authentication failed|host key verification failed|publickey/i.test(combined)) {
    return {
      code: 'SSH_AUTH_FAILED',
      exitCode: EXIT_CODES.SSH_AUTH_FAILED,
      reason: `SSH 免密认证失败 (${target}): ${combined.trim() || `exit=${res.status}`}`,
      fallback: '检查客户机 ~/.ssh/authorized_keys 或通过 VM_UI_SSH_KEY 指定私钥，或回退 terminal-mac action 流程'
    };
  }
  if (
    res.errno === 'ETIMEDOUT'
    || /connection refused|timed out|operation timed out|no route to host|could not resolve|network is unreachable/i.test(combined)
  ) {
    const isNoRoute = /no route to host/i.test(combined);
    return {
      code: 'SSH_NOT_ENABLED',
      exitCode: EXIT_CODES.SSH_NOT_ENABLED,
      reason: `客户机 SSH 不可达或未开启远程登录 (${target}): ${combined.trim() || `exit=${res.status}`}`,
      fallback: isNoRoute
        ? '请先确认宿主机「系统设置 → 隐私与安全性 → 本地网络」已对当前宿主应用（如 Multica）放行，再确认客户机已开启「远程登录 (SSH)」，或降级回退 terminal-mac action 流程'
        : '请确认客户机系统设置已开启「远程登录 (SSH)」，或降级回退 terminal-mac action 流程'
    };
  }
  return {
    code: 'SSH_ERROR',
    exitCode: EXIT_CODES.SSH_ERROR,
    reason: `SSH 调用失败 (${target}): ${combined.trim() || `exit=${res.status}`}`,
    fallback: '可降级回退 terminal-mac action 流程'
  };
}

function sshCheck(opts = {}) {
  const ipRes = resolveVmIp(opts);
  if (!ipRes.ok) return ipRes;

  const cfg = getSshConfig(opts);
  const target = `${cfg.user}@${ipRes.ip}`;
  const args = [...buildBaseSshArgs(cfg), target, 'true'];
  const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : DEFAULT_SSH_TIMEOUT_MS + 2000;
  const res = invokeExternalBin(cfg.sshBin, args, { timeoutMs, env: opts.env });

  if (!res.error && res.status === 0) {
    return {
      ok: true,
      code: 'OK',
      exitCode: EXIT_CODES.OK,
      vm: ipRes.vm,
      host: ipRes.ip,
      user: cfg.user,
      source: ipRes.source
    };
  }

  const classified = classifySshFailure(res, target);
  return {
    ok: false,
    ...classified,
    vm: ipRes.vm,
    host: ipRes.ip,
    user: cfg.user,
    source: ipRes.source,
    sshExitCode: res.status
  };
}

function sshSync(opts = {}) {
  if (!opts.src || !opts.dest) {
    return {
      ok: false,
      code: 'INVALID_ARGS',
      exitCode: EXIT_CODES.ERROR,
      reason: 'sync 必须提供 --src <host-dir> 与 --dest <guest-dir>'
    };
  }
  const srcDir = path.resolve(opts.src);
  if (!fs.existsSync(srcDir)) {
    return {
      ok: false,
      code: 'SRC_NOT_FOUND',
      exitCode: EXIT_CODES.ERROR,
      reason: `同步源目录不存在: ${srcDir}`
    };
  }

  const ipRes = resolveVmIp(opts);
  if (!ipRes.ok) return ipRes;

  const cfg = getSshConfig(opts);
  const target = `${cfg.user}@${ipRes.ip}`;
  const excludes = opts.noDefaultExcludes
    ? (Array.isArray(opts.exclude) ? opts.exclude : [])
    : [...DEFAULT_RSYNC_EXCLUDES, ...(Array.isArray(opts.exclude) ? opts.exclude : [])];

  const sshTransport = [cfg.sshBin, ...buildBaseSshArgs(cfg)].map((p) => (/\s/.test(p) ? `"${p}"` : p)).join(' ');
  const rsyncArgs = ['-az', '--delete'];
  for (const ex of excludes) {
    rsyncArgs.push('--exclude', ex);
  }
  rsyncArgs.push('-e', sshTransport);
  const srcArg = srcDir.endsWith('/') || srcDir.endsWith(path.sep) ? srcDir : `${srcDir}${path.sep}`;
  const destArg = opts.dest.endsWith('/') ? opts.dest : `${opts.dest}/`;
  rsyncArgs.push(srcArg, `${target}:${destArg}`);

  const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : DEFAULT_EXEC_TIMEOUT_MS;
  const res = invokeExternalBin(cfg.rsyncBin, rsyncArgs, { timeoutMs, env: opts.env });

  if (!res.error && res.status === 0) {
    return {
      ok: true,
      code: 'OK',
      exitCode: EXIT_CODES.OK,
      vm: ipRes.vm,
      host: ipRes.ip,
      src: srcArg,
      dest: destArg,
      excludes,
      stdout: res.stdout,
      stderr: res.stderr
    };
  }

  const combined = `${res.error || ''}\n${res.stderr || ''}`;
  if (
    res.errno === 'ETIMEDOUT'
    || /connection refused|timed out|operation timed out|no route to host|could not resolve|network is unreachable|permission denied|authentication failed|host key verification/i.test(combined)
  ) {
    const classified = classifySshFailure(res, target);
    return { ok: false, ...classified, vm: ipRes.vm, host: ipRes.ip, rsyncExitCode: res.status };
  }

  return {
    ok: false,
    code: 'RSYNC_FAILED',
    exitCode: res.status || EXIT_CODES.ERROR,
    vm: ipRes.vm,
    host: ipRes.ip,
    reason: `rsync 同步失败: ${combined.trim() || `exit=${res.status}`}`,
    stdout: res.stdout,
    stderr: res.stderr
  };
}

function quoteRemoteSshArg(arg) {
  const str = String(arg);
  if (str.length === 0) return "''";
  if (!/[\s'"$`\\;&|<>(){}*?\[\]!#]/.test(str)) return str;
  return `'${str.replace(/'/g, "'\\''")}'`;
}

function sshExec(opts = {}) {
  const remoteArgv = Array.isArray(opts.cmdArgv) && opts.cmdArgv.length > 0
    ? opts.cmdArgv
    : (opts.cmd ? [opts.cmd] : []);
  if (remoteArgv.length === 0) {
    return {
      ok: false,
      code: 'INVALID_ARGS',
      exitCode: EXIT_CODES.ERROR,
      reason: 'exec 必须提供要执行的命令（如 -- hostname）'
    };
  }

  const ipRes = resolveVmIp(opts);
  if (!ipRes.ok) return ipRes;

  const cfg = getSshConfig(opts);
  const target = `${cfg.user}@${ipRes.ip}`;
  const remoteCmdArgs = remoteArgv.length === 1 ? remoteArgv : remoteArgv.map(quoteRemoteSshArg);
  const args = [...buildBaseSshArgs(cfg), target, ...remoteCmdArgs];
  const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : DEFAULT_EXEC_TIMEOUT_MS;
  const res = invokeExternalBin(cfg.sshBin, args, { timeoutMs, env: opts.env });

  if (!res.error && res.status === 0) {
    return {
      ok: true,
      code: 'OK',
      exitCode: EXIT_CODES.OK,
      vm: ipRes.vm,
      host: ipRes.ip,
      command: remoteArgv.join(' '),
      remoteExitCode: 0,
      stdout: res.stdout,
      stderr: res.stderr
    };
  }

  if (res.status === 255 || res.error) {
    const classified = classifySshFailure(res, target);
    return {
      ok: false,
      ...classified,
      vm: ipRes.vm,
      host: ipRes.ip,
      command: remoteArgv.join(' '),
      remoteExitCode: res.status,
      stdout: res.stdout,
      stderr: res.stderr
    };
  }

  return {
    ok: false,
    code: 'REMOTE_COMMAND_FAILED',
    exitCode: res.status || EXIT_CODES.ERROR,
    vm: ipRes.vm,
    host: ipRes.ip,
    command: remoteArgv.join(' '),
    remoteExitCode: res.status,
    stdout: res.stdout,
    stderr: res.stderr,
    reason: `远端命令退出码非零 (exit=${res.status})`
  };
}

function allocateFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : null;
      srv.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

function waitForPortOpen(port, timeoutMs, childState) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tryConnect = () => {
      if (childState.exited) {
        reject(new Error(`SSH tunnel exited prematurely (code=${childState.code}): ${childState.stderr.trim()}`));
        return;
      }
      const sock = net.connect({ host: '127.0.0.1', port });
      sock.once('connect', () => {
        sock.destroy();
        resolve();
      });
      sock.once('error', () => {
        sock.destroy();
        if (Date.now() >= deadline) {
          reject(new Error(`Timed out waiting for local tunnel port 127.0.0.1:${port}`));
        } else {
          setTimeout(tryConnect, 100);
        }
      });
    };
    tryConnect();
  });
}

async function startSshTunnel(opts = {}) {
  const ipRes = resolveVmIp(opts);
  if (!ipRes.ok) {
    const err = new Error(ipRes.reason);
    err.result = ipRes;
    throw err;
  }

  const cfg = getSshConfig(opts);
  const guestPort = Number.isFinite(opts.cdpPort) ? opts.cdpPort : DEFAULT_CDP_PORT;
  const localPort = Number.isFinite(opts.localPort) ? opts.localPort : await allocateFreePort();
  const target = `${cfg.user}@${ipRes.ip}`;
  const args = [
    '-N',
    '-o', 'ExitOnForwardFailure=yes',
    ...buildBaseSshArgs(cfg),
    '-L', `${localPort}:127.0.0.1:${guestPort}`,
    target
  ];

  const isJsScript = /\.(js|mjs|cjs)$/i.test(cfg.sshBin);
  const cmd = isJsScript ? process.execPath : cfg.sshBin;
  const cmdArgs = isJsScript ? [cfg.sshBin, ...args] : args;

  const child = spawn(cmd, cmdArgs, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: opts.env || process.env
  });

  const childState = { exited: false, code: null, stderr: '' };
  if (child.stderr) {
    child.stderr.on('data', (chunk) => {
      childState.stderr += String(chunk);
    });
  }
  const exitPromise = new Promise((resolve) => {
    child.once('exit', (code) => {
      childState.exited = true;
      childState.code = code;
      resolve(code);
    });
  });

  const close = async () => {
    if (!childState.exited) {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      const waitKill = Promise.race([
        exitPromise,
        sleepMs(1000).then(() => {
          if (!childState.exited) {
            try {
              child.kill('SIGKILL');
            } catch {
              // ignore
            }
          }
        })
      ]);
      await waitKill;
    }
    if (child.stdout) child.stdout.destroy();
    if (child.stderr) child.stderr.destroy();
  };

  try {
    const waitMs = Number.isFinite(opts.tunnelTimeoutMs) ? opts.tunnelTimeoutMs : DEFAULT_SSH_TIMEOUT_MS + 3000;
    await waitForPortOpen(localPort, waitMs, childState);
    return {
      vm: ipRes.vm,
      host: ipRes.ip,
      localPort,
      guestPort,
      pid: child.pid,
      close
    };
  } catch (err) {
    await close();
    const classified = classifySshFailure(
      { error: err.message, stderr: childState.stderr, status: childState.code },
      target
    );
    const wrapped = new Error(classified.reason);
    wrapped.result = {
      ok: false,
      ...classified,
      vm: ipRes.vm,
      host: ipRes.ip
    };
    throw wrapped;
  }
}

function httpGetJson(url, timeoutMs = DEFAULT_CDP_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => {
        if (res.statusCode && res.statusCode >= 400) {
          reject(new Error(`HTTP ${res.statusCode} from ${url}`));
          return;
        }
        const parsed = parseJsonSafe(body);
        if (!parsed) {
          reject(new Error(`Invalid JSON from ${url}`));
          return;
        }
        resolve(parsed);
      });
    });
    req.on('timeout', () => {
      req.destroy(new Error(`HTTP request timed out: ${url}`));
    });
    req.on('error', reject);
  });
}

function selectCdpTarget(targets, opts = {}) {
  if (!Array.isArray(targets) || targets.length === 0) return null;
  const pages = targets.filter((t) => t && t.webSocketDebuggerUrl && (!t.type || t.type === 'page'));
  const pool = pages.length > 0 ? pages : targets.filter((t) => t && t.webSocketDebuggerUrl);
  if (pool.length === 0) return null;
  if (opts.targetUrl) {
    const found = pool.find((t) => typeof t.url === 'string' && t.url.includes(opts.targetUrl));
    if (found) return found;
  }
  if (opts.targetTitle) {
    const found = pool.find((t) => typeof t.title === 'string' && t.title.includes(opts.targetTitle));
    if (found) return found;
  }
  return pool[0];
}

async function captureViaCdpWebSocket(wsUrl, opts = {}) {
  if (typeof globalThis.WebSocket !== 'function') {
    throw new Error('Current Node.js runtime does not provide globalThis.WebSocket');
  }
  const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : DEFAULT_CDP_TIMEOUT_MS;
  const ws = new globalThis.WebSocket(wsUrl);
  let nextId = 1;
  const pending = new Map();

  const cleanupWs = () => {
    for (const [, entry] of pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error('CDP WebSocket closed'));
    }
    pending.clear();
    try {
      ws.close();
    } catch {
      // ignore
    }
  };

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`CDP WebSocket open timed out (${timeoutMs}ms)`));
    }, timeoutMs);
    ws.addEventListener('open', () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
    ws.addEventListener('error', (ev) => {
      clearTimeout(timer);
      reject(new Error(`CDP WebSocket error: ${ev && ev.message ? ev.message : 'connection failed'}`));
    }, { once: true });
  });

  ws.addEventListener('message', (ev) => {
    const msg = parseJsonSafe(typeof ev.data === 'string' ? ev.data : String(ev.data));
    if (!msg || typeof msg.id !== 'number') return;
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    clearTimeout(entry.timer);
    if (msg.error) {
      entry.reject(new Error(`CDP ${entry.method} failed: ${msg.error.message || JSON.stringify(msg.error)}`));
    } else {
      entry.resolve(msg.result || {});
    }
  });

  const sendCmd = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`CDP command ${method} timed out (${timeoutMs}ms)`));
    }, timeoutMs);
    pending.set(id, { method, resolve, reject, timer });
    ws.send(JSON.stringify({ id, method, params }));
  });

  try {
    if (Number.isFinite(opts.width) && Number.isFinite(opts.height)) {
      await sendCmd('Emulation.setDeviceMetricsOverride', {
        width: opts.width,
        height: opts.height,
        deviceScaleFactor: Number.isFinite(opts.deviceScaleFactor) ? opts.deviceScaleFactor : 1,
        mobile: false
      });
    }
    const shot = await sendCmd('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true
    });
    if (!shot || !shot.data) {
      throw new Error('CDP Page.captureScreenshot returned empty data');
    }
    return Buffer.from(shot.data, 'base64');
  } finally {
    cleanupWs();
  }
}

async function cdpCapture(opts = {}) {
  if (!opts.output) {
    return {
      ok: false,
      code: 'INVALID_ARGS',
      exitCode: EXIT_CODES.ERROR,
      reason: 'cdp-capture 必须指定 --output <png-path>'
    };
  }

  const startedAt = Date.now();
  const outputPath = path.resolve(opts.output);
  const tunnelStarter = typeof opts.startTunnelFn === 'function' ? opts.startTunnelFn : startSshTunnel;
  let tunnel = null;

  try {
    tunnel = await tunnelStarter(opts);
  } catch (err) {
    if (err && err.result) {
      return err.result;
    }
    return {
      ok: false,
      code: 'SSH_ERROR',
      exitCode: EXIT_CODES.SSH_ERROR,
      reason: err && err.message ? err.message : String(err),
      fallback: '可降级回退 terminal-mac action screenshot'
    };
  }

  try {
    const listUrl = `http://127.0.0.1:${tunnel.localPort}/json/list`;
    const fetchJson = typeof opts.fetchJsonFn === 'function' ? opts.fetchJsonFn : httpGetJson;
    let targets;
    try {
      targets = await fetchJson(listUrl, opts.timeoutMs || DEFAULT_CDP_TIMEOUT_MS);
    } catch (err) {
      return {
        ok: false,
        code: 'CDP_UNAVAILABLE',
        exitCode: EXIT_CODES.CDP_UNAVAILABLE,
        vm: tunnel.vm,
        host: tunnel.host,
        guestCdpPort: tunnel.guestPort,
        reason: `Antigravity CDP 端口 (${tunnel.guestPort}) 不可用: ${err.message}`,
        fallback: '请确认客户机 Antigravity 以 --remote-debugging-port 启动，或回退 terminal-mac action screenshot'
      };
    }

    const target = selectCdpTarget(targets, opts);
    if (!target) {
      return {
        ok: false,
        code: 'CDP_UNAVAILABLE',
        exitCode: EXIT_CODES.CDP_UNAVAILABLE,
        vm: tunnel.vm,
        host: tunnel.host,
        guestCdpPort: tunnel.guestPort,
        reason: '未在 CDP /json/list 中找到可截图的页面目标',
        fallback: '可回退 terminal-mac action screenshot'
      };
    }

    const captureFn = typeof opts.cdpClientFn === 'function' ? opts.cdpClientFn : captureViaCdpWebSocket;
    let wsUrl = target.webSocketDebuggerUrl;
    try {
      const parsedWs = new URL(wsUrl);
      if ((parsedWs.hostname === '127.0.0.1' || parsedWs.hostname === 'localhost') && Number(parsedWs.port) !== tunnel.localPort) {
        parsedWs.hostname = '127.0.0.1';
        parsedWs.port = String(tunnel.localPort);
        wsUrl = parsedWs.toString();
      }
    } catch {
      // keep raw wsUrl if non-standard
    }
    const pngBuffer = await captureFn(wsUrl, opts);
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, pngBuffer);

    return {
      ok: true,
      code: 'OK',
      exitCode: EXIT_CODES.OK,
      vm: tunnel.vm,
      host: tunnel.host,
      localPort: tunnel.localPort,
      guestCdpPort: tunnel.guestPort,
      targetTitle: target.title || null,
      targetUrl: target.url || null,
      output: outputPath,
      bytes: pngBuffer.length,
      durationMs: Date.now() - startedAt
    };
  } catch (err) {
    return {
      ok: false,
      code: 'CDP_UNAVAILABLE',
      exitCode: EXIT_CODES.CDP_UNAVAILABLE,
      vm: tunnel.vm,
      host: tunnel.host,
      reason: `CDP 截图失败: ${err && err.message ? err.message : String(err)}`,
      fallback: '可回退 terminal-mac action screenshot'
    };
  } finally {
    if (tunnel && typeof tunnel.close === 'function') {
      await tunnel.close();
    }
  }
}

function collectActiveShareRefs(lockDir, nowMs = Date.now()) {
  const refs = new Set();
  if (!lockDir || !fs.existsSync(lockDir)) return refs;
  for (const name of fs.readdirSync(lockDir)) {
    if (!name.startsWith('.vm-ui.lock') || !name.endsWith('.json')) continue;
    const rec = readLockRecord(path.join(lockDir, name));
    if (!rec || isLockExpired(rec, nowMs)) continue;
    if (Array.isArray(rec.shareSubdirs)) {
      for (const sub of rec.shareSubdirs) {
        const clean = sanitizeShareSubdirName(sub);
        if (clean) refs.add(clean);
      }
    }
  }
  return refs;
}

function getEntrySizeBytes(entryPath) {
  try {
    const stat = fs.lstatSync(entryPath);
    if (!stat.isDirectory()) return stat.size;
    let total = 0;
    for (const child of fs.readdirSync(entryPath)) {
      total += getEntrySizeBytes(path.join(entryPath, child));
    }
    return total;
  } catch {
    return 0;
  }
}

function pruneShare(opts = {}) {
  const shareDir = path.resolve(opts.shareDir || process.env.VM_UI_SHARE_DIR || DEFAULT_SHARE_DIR);
  const lockDir = path.resolve(opts.lockDir || path.dirname(shareDir));
  const olderThanHours = Number.isFinite(opts.olderThanHours) && opts.olderThanHours >= 0
    ? opts.olderThanHours
    : DEFAULT_PRUNE_HOURS;
  const apply = Boolean(opts.apply) && !opts.dryRun;
  const nowMs = typeof opts.nowFn === 'function' ? opts.nowFn() : Date.now();
  const cutoffMs = nowMs - olderThanHours * 3600 * 1000;

  if (!fs.existsSync(shareDir)) {
    return {
      ok: true,
      code: 'OK',
      exitCode: EXIT_CODES.OK,
      mode: apply ? 'apply' : 'dry-run',
      shareDir,
      olderThanHours,
      cutoffIso: new Date(cutoffMs).toISOString(),
      candidates: [],
      deleted: [],
      skipped: []
    };
  }

  const protectedNames = new Set(['agy-daddy']);
  if (Array.isArray(opts.protect)) {
    for (const p of opts.protect) {
      if (p) protectedNames.add(String(p).trim());
    }
  }
  const activeLockRefs = collectActiveShareRefs(lockDir, nowMs);

  const candidates = [];
  const deleted = [];
  const skipped = [];

  for (const name of fs.readdirSync(shareDir).sort()) {
    const fullPath = path.join(shareDir, name);
    if (name.startsWith('.')) {
      skipped.push({ name, reason: 'hidden-protected' });
      continue;
    }
    if (protectedNames.has(name)) {
      skipped.push({ name, reason: 'baseline-protected' });
      continue;
    }
    if (activeLockRefs.has(name)) {
      skipped.push({ name, reason: 'active-lock-ref' });
      continue;
    }

    const stat = fs.lstatSync(fullPath);
    if (stat.mtimeMs > cutoffMs) {
      const ageHours = Number(((nowMs - stat.mtimeMs) / (3600 * 1000)).toFixed(2));
      skipped.push({ name, reason: 'within-retention', ageHours });
      continue;
    }

    const ageHours = Number(((nowMs - stat.mtimeMs) / (3600 * 1000)).toFixed(2));
    const sizeBytes = opts.skipSize ? null : getEntrySizeBytes(fullPath);
    const item = {
      name,
      path: fullPath,
      isDirectory: stat.isDirectory(),
      ageHours,
      mtime: new Date(stat.mtimeMs).toISOString(),
      sizeBytes
    };
    candidates.push(item);

    if (apply) {
      fs.rmSync(fullPath, { recursive: true, force: true });
      deleted.push(item);
    }
  }

  return {
    ok: true,
    code: 'OK',
    exitCode: EXIT_CODES.OK,
    mode: apply ? 'apply' : 'dry-run',
    shareDir,
    lockDir,
    olderThanHours,
    cutoffIso: new Date(cutoffMs).toISOString(),
    activeLockRefs: [...activeLockRefs],
    candidates,
    deleted,
    skipped
  };
}

function runPreflight(opts = {}) {
  const vmArgs = opts.vm && opts.vm !== 'auto' ? [opts.vm] : [];
  const tmOpts = { tmBin: opts.tmBin, timeoutMs: opts.timeoutMs, env: opts.env };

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
  const vmArgs = opts.vm && opts.vm !== 'auto' ? [opts.vm] : [];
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

  const selectedVm = lockRes.vm || opts.vm || 'default';
  const effectiveVmArg = lockRes.pool ? selectedVm : (opts.vm && opts.vm !== 'auto' ? opts.vm : undefined);
  const effectiveOpts = {
    ...opts,
    vm: effectiveVmArg,
    lockFile: opts.lockFile || lockRes.lockFile
  };

  const lockToken = lockRes.lock.token;
  let cleaned = false;
  let restored = false;

  const cleanup = async () => {
    const errors = [];
    if (cleaned && !restored) {
      restored = true;
      const res = await restoreClean(effectiveOpts);
      if (!res.ok) errors.push(res.reason);
    }
    const unlockRes = releaseLock({
      lockFile: effectiveOpts.lockFile,
      vm: selectedVm,
      shareDir: effectiveOpts.shareDir,
      keepShare: effectiveOpts.keepShare,
      token: lockToken,
      force: true
    });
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
    if (!effectiveOpts.skipPreflight) {
      const preflightRes = runPreflight(effectiveOpts);
      if (!preflightRes.ok) {
        return preflightRes;
      }
    }

    if (!effectiveOpts.skipClean) {
      await prepareClean(effectiveOpts);
      cleaned = true;
    }

    if (typeof effectiveOpts.taskFn === 'function') {
      await effectiveOpts.taskFn({ vm: selectedVm, lockFile: effectiveOpts.lockFile });
    } else if (effectiveOpts.cmd) {
      await new Promise((resolve, reject) => {
        const child = spawn(effectiveOpts.cmd, {
          shell: true,
          stdio: 'inherit',
          env: {
            ...(effectiveOpts.env || process.env),
            VM_UI_ACTIVE_VM: selectedVm
          }
        });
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
      vm: selectedVm,
      lockFile: lockRes.lockFile,
      token: lockToken
    };
  } catch (err) {
    return {
      ok: false,
      code: 'RUN_FAILED',
      exitCode: EXIT_CODES.ERROR,
      vm: selectedVm,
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
      flags['--argv'] = argv.slice(i + 1);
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
    '  lock | acquire        Acquire VM lock (--vm default|scratch|auto, --pool default,scratch)',
    '  unlock | release      Release VM lock (--vm <name>, --force to break)',
    '  lock-status | status  Show lock status (--pool default,scratch for all slots)',
    '  preflight             Check VM state, TCC permissions, and screenshot probe',
    '  prepare-clean         Disable overlay plugins (e.g. agy-daddy.pet) in guest before screenshot',
    '  restore               Restore overlay plugins and remove shared temp scripts',
    '  run --cmd "<cmd>"     Lock + preflight + prepare-clean + run + restore/unlock on exit',
    '  vm-ip                 Discover guest IP from env / terminal-mac / /var/db/dhcpd_leases',
    '  ssh-check             Probe non-interactive SSH connectivity (BatchMode=yes)',
    '  sync                  Incremental rsync from host --src to guest --dest via SSH',
    '  exec -- <cmd...>      Execute command in guest via non-interactive SSH',
    '  cdp-capture           Capture Antigravity page PNG over managed SSH CDP tunnel',
    '  prune-share           Clean expired temp dirs in share/ (--dry-run default, --apply to delete)'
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
    lockDir: typeof flags['lock-dir'] === 'string' ? flags['lock-dir'] : undefined,
    pool: typeof flags.pool === 'string' ? flags.pool : undefined,
    shareSubdirs: typeof flags['share-subdir'] === 'string' ? flags['share-subdir'] : undefined,
    keepShare: Boolean(flags['keep-share']),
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
    apply: Boolean(flags.apply),
    olderThanHours: flags['older-than-hours'] !== undefined ? Number(flags['older-than-hours']) : undefined,
    protect: typeof flags.protect === 'string' ? flags.protect.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
    sshHost: typeof flags['ssh-host'] === 'string' ? flags['ssh-host'] : undefined,
    sshUser: typeof flags['ssh-user'] === 'string' ? flags['ssh-user'] : undefined,
    sshPort: flags['ssh-port'] !== undefined ? Number(flags['ssh-port']) : undefined,
    sshKey: typeof flags['ssh-key'] === 'string' ? flags['ssh-key'] : undefined,
    sshUseAgent: Boolean(flags['ssh-use-agent']),
    sshBin: typeof flags['ssh-bin'] === 'string' ? flags['ssh-bin'] : undefined,
    rsyncBin: typeof flags['rsync-bin'] === 'string' ? flags['rsync-bin'] : undefined,
    leasesFile: typeof flags['leases-file'] === 'string' ? flags['leases-file'] : undefined,
    allowStopped: Boolean(flags['allow-stopped']),
    src: typeof flags.src === 'string' ? flags.src : undefined,
    dest: typeof flags.dest === 'string' ? flags.dest : undefined,
    exclude: typeof flags.exclude === 'string' ? flags.exclude.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
    noDefaultExcludes: Boolean(flags['no-default-excludes']),
    cdpPort: flags['cdp-port'] !== undefined ? Number(flags['cdp-port']) : undefined,
    localPort: flags['local-port'] !== undefined ? Number(flags['local-port']) : undefined,
    output: typeof flags.output === 'string' ? flags.output : undefined,
    targetUrl: typeof flags['target-url'] === 'string' ? flags['target-url'] : undefined,
    targetTitle: typeof flags['target-title'] === 'string' ? flags['target-title'] : undefined,
    width: flags.width !== undefined ? Number(flags.width) : undefined,
    height: flags.height !== undefined ? Number(flags.height) : undefined,
    cmd: typeof flags.cmd === 'string' ? flags.cmd : flags['--'],
    cmdArgv: Array.isArray(flags['--argv']) ? flags['--argv'] : undefined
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
    case 'vm-ip':
      result = resolveVmIp(baseOpts);
      break;
    case 'ssh-check':
      result = sshCheck(baseOpts);
      break;
    case 'sync':
      result = sshSync(baseOpts);
      break;
    case 'exec':
      result = sshExec(baseOpts);
      break;
    case 'cdp-capture':
      result = await cdpCapture(baseOpts);
      break;
    case 'prune-share':
      result = pruneShare(baseOpts);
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
  DEFAULT_VM_POOL,
  DEFAULT_DHCP_LEASES_FILE,
  DEFAULT_SHARE_DIR,
  DEFAULT_CDP_PORT,
  DEFAULT_RSYNC_EXCLUDES,
  acquireLock,
  releaseLock,
  getLockStatus,
  resolvePoolSlots,
  runPreflight,
  prepareClean,
  restoreClean,
  runWithVmGuard,
  parseDhcpLeases,
  normalizeMac,
  resolveVmIp,
  sshCheck,
  sshSync,
  sshExec,
  startSshTunnel,
  cdpCapture,
  pruneShare,
  formatDuration,
  parseCliArgs
};
