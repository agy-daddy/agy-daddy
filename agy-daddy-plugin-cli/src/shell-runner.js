// @ts-check
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');

const DEFAULT_MAX_OUTPUT_BYTES = 262144;
const MIN_MAX_OUTPUT_BYTES = 4096;
const MAX_MAX_OUTPUT_BYTES = 4194304;

const DEFAULT_TIMEOUT_SEC = 120;
const MIN_TIMEOUT_SEC = 5;
const MAX_TIMEOUT_SEC = 3600;

const MAX_RETAINED_RUNS = 50;

const RESTART_HOST_RULES = [
  {
    id: 'kill-antigravity',
    pattern: /(?:^|[;&|]\s*)(?:killall|pkill)\b[^\n]*\bantigravity\b/i,
    reason: '检测到终止 Antigravity 宿主进程命令，已自动切换为独立系统终端执行'
  },
  {
    id: 'osascript-quit-antigravity',
    pattern: /\bosascript\b[^\n]*\bquit\s+app\b[^\n]*antigravity/i,
    reason: '检测到退出 Antigravity 应用命令，已自动切换为独立系统终端执行'
  },
  {
    id: 'open-antigravity-app',
    pattern: /\bopen\s+(?:-[a-zA-Z]+\s+)*['"]?[^\n]*antigravity(?:\.app)?\b/i,
    reason: '检测到拉起/重启 Antigravity 应用命令，已自动切换为独立系统终端执行'
  },
  {
    id: 'agy-restart-cli',
    pattern: /(?:^|[;&|]\s*)agy\s+(?:restart|reload|relaunch|update)\b/i,
    reason: '检测到 agy 宿主重启/更新命令，已自动切换为独立系统终端执行'
  },
  {
    id: 'launchctl-antigravity',
    pattern: /\blaunchctl\b[^\n]*\bantigravity\b/i,
    reason: '检测到 launchctl 控制 Antigravity 服务命令，已自动切换为独立系统终端执行'
  },
  {
    id: 'taskkill-antigravity',
    pattern: /\btaskkill\b[^\n]*\bantigravity\b/i,
    reason: '检测到 taskkill 终止 Antigravity 命令，已自动切换为独立系统终端执行'
  },
  {
    id: 'systemctl-antigravity',
    pattern: /\bsystemctl\s+(?:restart|stop|reload)\b[^\n]*\bantigravity\b/i,
    reason: '检测到 systemctl 控制 Antigravity 命令，已自动切换为独立系统终端执行'
  }
];

const DANGEROUS_COMMAND_RULES = [
  {
    id: 'rm-rf-root-or-home',
    pattern: /\brm\s+(?:-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r|--recursive\b[^\n]*--force\b|--force\b[^\n]*--recursive\b)[^\n]*(?:\s+(?:\/\*?|~\/?|\$HOME\/?|\$\{HOME\}\/?|\*|\.\.?)(?:\s|$|[;&|])|--no-preserve-root)/i,
    reason: '检测到高危递归删除命令（可能删除根目录、主目录或当前全部文件）'
  },
  {
    id: 'mkfs-format',
    pattern: /\bmkfs(?:\.[a-z0-9]+)?\b/i,
    reason: '检测到磁盘格式化命令 (mkfs)'
  },
  {
    id: 'dd-disk-write',
    pattern: /\bdd\s+[^\n]*\bif=/i,
    reason: '检测到底层块设备写入命令 (dd)'
  },
  {
    id: 'fork-bomb',
    pattern: /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/,
    reason: '检测到 Fork 炸弹命令'
  },
  {
    id: 'recursive-root-perm',
    pattern: /\b(?:chmod|chown)\s+(?:-R|--recursive)\s+[^\n]*\s+\/(?:\*|\s|$)/i,
    reason: '检测到对根目录执行递归权限/属主修改'
  },
  {
    id: 'raw-device-redirect',
    pattern: />\s*\/dev\/(?:sd[a-z]|nvme\d+|disk\d+|hd[a-z])/i,
    reason: '检测到直接覆写物理块设备'
  },
  {
    id: 'system-power-control',
    pattern: /(?:^|[;&|]\s*)(?:sudo\s+)?(?:shutdown|reboot|halt|poweroff)\b/i,
    reason: '检测到系统关机或重启命令'
  },
  {
    id: 'disk-partition-erase',
    pattern: /\b(?:wipefs|fdisk|parted)\b|\bdiskutil\s+erase(?:Disk|Volume)\b/i,
    reason: '检测到磁盘分区或抹除命令'
  },
  {
    id: 'curl-pipe-shell',
    pattern: /\b(?:curl|wget)\b[^\n]*\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b/i,
    reason: '检测到远程脚本管道直接执行 (curl/wget | sh)'
  }
];

function clampMaxOutputBytes(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_MAX_OUTPUT_BYTES;
  return Math.max(MIN_MAX_OUTPUT_BYTES, Math.min(MAX_MAX_OUTPUT_BYTES, Math.round(n)));
}

function clampTimeoutSec(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_TIMEOUT_SEC;
  return Math.max(MIN_TIMEOUT_SEC, Math.min(MAX_TIMEOUT_SEC, Math.round(n)));
}

function classifyShellCommand(command) {
  const text = String(command || '').trim();
  if (!text) {
    return { level: 'safe', ruleId: null, reason: '' };
  }
  for (const rule of RESTART_HOST_RULES) {
    if (rule.pattern.test(text)) {
      return { level: 'restart-host', ruleId: rule.id, reason: rule.reason };
    }
  }
  for (const rule of DANGEROUS_COMMAND_RULES) {
    if (rule.pattern.test(text)) {
      return { level: 'dangerous', ruleId: rule.id, reason: rule.reason };
    }
  }
  return { level: 'safe', ruleId: null, reason: '' };
}

function isWinCmdExecutable(executable) {
  return /^(?:.*[\\/])?cmd(?:\.exe)?$/i.test(String(executable || '').trim());
}

function resolveShellInvocation(command, platform = process.platform, env = process.env, existsSync = fs.existsSync, options = {}) {
  if (platform === 'win32') {
    const comspec = (env && (env.ComSpec || env.COMSPEC)) || 'cmd.exe';
    if (isWinCmdExecutable(comspec)) {
      const batchFilePath = options && typeof options.batchFilePath === 'string' && options.batchFilePath.trim()
        ? options.batchFilePath.trim()
        : '';
      if (batchFilePath) {
        return {
          executable: comspec,
          args: ['/d', '/s', '/c', `""${batchFilePath}""`],
          spawnOptions: {
            windowsVerbatimArguments: true,
            windowsHide: true
          },
          isCmd: true,
          needsBatchFile: false
        };
      }
      const needsBatchFile = /\r|\n/.test(String(command || ''));
      return {
        executable: comspec,
        args: ['/d', '/s', '/c', `"${command}"`],
        spawnOptions: {
          windowsVerbatimArguments: true,
          windowsHide: true
        },
        isCmd: true,
        needsBatchFile
      };
    }
    return {
      executable: comspec,
      args: ['-c', command],
      spawnOptions: {
        windowsHide: true
      },
      isCmd: false,
      needsBatchFile: false
    };
  }
  const envShell = env && typeof env.SHELL === 'string' ? env.SHELL.trim() : '';
  const baseName = envShell ? path.basename(envShell).toLowerCase() : '';
  let shellBin = '';
  if (envShell && ['zsh', 'bash', 'sh', 'dash'].includes(baseName)) {
    try {
      if (existsSync(envShell)) shellBin = envShell;
    } catch {}
  }
  if (!shellBin && platform === 'darwin') {
    try {
      if (existsSync('/bin/zsh')) shellBin = '/bin/zsh';
    } catch {}
  }
  if (!shellBin) shellBin = '/bin/sh';
  return {
    executable: shellBin,
    args: ['-c', command],
    spawnOptions: {},
    isCmd: false,
    needsBatchFile: false
  };
}

function killProcessTree(pid, signal = 'SIGTERM', platform = process.platform) {
  const numPid = Number(pid);
  if (!Number.isInteger(numPid) || numPid <= 0) return false;
  if (platform === 'win32') {
    try {
      execFile('taskkill', ['/pid', String(numPid), '/T', '/F'], { windowsHide: true }, (err) => {
        if (err) {
          try { process.kill(numPid, 'SIGKILL'); } catch {}
        }
      });
      return true;
    } catch {
      try {
        process.kill(numPid, 'SIGKILL');
        return true;
      } catch {
        return false;
      }
    }
  }
  let signaled = false;
  try {
    process.kill(-numPid, signal);
    signaled = true;
  } catch (err) {
    if (err?.code !== 'ESRCH') {
      try {
        process.kill(numPid, signal);
        signaled = true;
      } catch {}
    }
  }
  return signaled;
}

function createShellRunner(deps = {}) {
  const resolveCliEnv = typeof deps.resolveCliEnv === 'function'
    ? deps.resolveCliEnv
    : async () => ({ ...process.env });
  const resolveWorkspace = typeof deps.resolveWorkspace === 'function'
    ? deps.resolveWorkspace
    : async (opts = {}) => ({ cwd: opts.cwd || process.cwd(), source: 'process-cwd' });
  const emitEvent = typeof deps.emitEvent === 'function' ? deps.emitEvent : () => {};
  const spawnFn = typeof deps.spawnFn === 'function' ? deps.spawnFn : spawn;
  const existsSync = typeof deps.existsSync === 'function' ? deps.existsSync : fs.existsSync;
  const statSync = typeof deps.statSync === 'function' ? deps.statSync : fs.statSync;
  const writeFileSync = typeof deps.writeFileSync === 'function' ? deps.writeFileSync : fs.writeFileSync;
  const rmSync = typeof deps.rmSync === 'function' ? deps.rmSync : fs.rmSync;
  const tmpDir = typeof deps.tmpDir === 'string' && deps.tmpDir ? deps.tmpDir : os.tmpdir();
  const platform = deps.platform || process.platform;

  const runs = new Map();
  let runSeq = 0;
  let disposed = false;

  function cleanupTempScript(run) {
    if (!run || !run.tempScriptPath) return;
    const p = run.tempScriptPath;
    run.tempScriptPath = null;
    try {
      rmSync(p, { force: true });
    } catch {}
  }

  function pruneOldRuns() {
    if (runs.size <= MAX_RETAINED_RUNS) return;
    for (const [id, rec] of runs.entries()) {
      if (runs.size <= MAX_RETAINED_RUNS) break;
      if (rec.status !== 'running') {
        runs.delete(id);
      }
    }
  }

  function safeEmit(run, extra = {}) {
    try {
      emitEvent('cli:run-output@1', {
        runId: run.runId,
        status: run.status,
        cwd: run.cwd,
        exitCode: run.exitCode,
        signal: run.signal,
        truncated: run.truncated,
        totalBytes: run.totalBytes,
        retainedBytes: run.retainedBytes,
        durationMs: run.endedAt ? Math.max(0, run.endedAt - run.startedAt) : Math.max(0, Date.now() - run.startedAt),
        ...extra
      });
    } catch {}
  }

  function terminateRun(run, nextStatus) {
    if (!run || run.status !== 'running') return false;
    if (nextStatus === 'timed_out') run.timedOut = true;
    else run.stopRequested = true;

    if (run.timeoutTimer) {
      clearTimeout(run.timeoutTimer);
      run.timeoutTimer = null;
    }

    const pid = run.pid;
    if (pid) {
      killProcessTree(pid, 'SIGTERM', platform);
      if (!run.killEscalationTimer) {
        run.killEscalationTimer = setTimeout(() => {
          run.killEscalationTimer = null;
          if (run.status === 'running' && run.pid) {
            killProcessTree(run.pid, 'SIGKILL', platform);
          }
        }, 1500);
        if (typeof run.killEscalationTimer.unref === 'function') {
          run.killEscalationTimer.unref();
        }
      }
    }
    return true;
  }

  function appendChunk(run, stream, rawChunk) {
    if (!rawChunk || run.truncated) {
      if (rawChunk) {
        const len = Buffer.isBuffer(rawChunk) ? rawChunk.length : Buffer.byteLength(String(rawChunk), 'utf8');
        run.totalBytes += len;
      }
      return;
    }
    const buf = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(String(rawChunk), 'utf8');
    run.totalBytes += buf.length;

    const remaining = run.maxOutputBytes - run.retainedBytes;
    if (remaining <= 0) {
      run.truncated = true;
      return;
    }

    let text;
    let newlyTruncated = false;
    if (buf.length > remaining) {
      text = buf.subarray(0, remaining).toString('utf8');
      run.retainedBytes += remaining;
      run.truncated = true;
      newlyTruncated = true;
    } else {
      text = buf.toString('utf8');
      run.retainedBytes += buf.length;
    }

    if (text) {
      const seq = ++run.chunkSeq;
      const chunkObj = { seq, stream, text };
      run.chunks.push(chunkObj);
      safeEmit(run, { chunk: chunkObj, newlyTruncated });
    } else if (newlyTruncated) {
      safeEmit(run, { newlyTruncated: true });
    }
  }

  async function startRun(opts = {}) {
    if (disposed) {
      return { ok: false, error: 'Runner disposed', code: 'RUNNER_DISPOSED' };
    }
    const command = String(opts.command || '').replace(/\r\n/g, '\n').trim();
    if (!command) {
      return { ok: false, error: '命令不能为空', code: 'EMPTY_COMMAND' };
    }

    const classification = classifyShellCommand(command);
    if (classification.level === 'restart-host') {
      return {
        ok: true,
        routeToExternal: true,
        classification
      };
    }
    if (classification.level === 'dangerous' && !opts.confirmDangerous) {
      return {
        ok: false,
        requiresConfirmation: true,
        classification,
        code: 'DANGEROUS_COMMAND',
        error: classification.reason
      };
    }

    const env = await resolveCliEnv();
    const ws = await resolveWorkspace(opts);
    let cwd = ws?.cwd || process.cwd();
    try {
      if (!existsSync(cwd) || !statSync(cwd).isDirectory()) {
        cwd = process.cwd();
      }
    } catch {
      cwd = process.cwd();
    }

    const maxOutputBytes = clampMaxOutputBytes(opts.maxOutputBytes);
    const timeoutSec = clampTimeoutSec(opts.timeoutSec);
    const runId = `cli-run-${Date.now()}-${++runSeq}`;

    let tempScriptPath = null;
    let invocation = resolveShellInvocation(command, platform, env, existsSync);
    if (invocation.needsBatchFile) {
      const candidatePath = path.join(tmpDir, `agyd-${runId}-${process.pid}.cmd`);
      const batchContent = `@echo off\r\n${command.replace(/\r?\n/g, '\r\n')}\r\n`;
      try {
        writeFileSync(candidatePath, batchContent, 'utf8');
        tempScriptPath = candidatePath;
        invocation = resolveShellInvocation(command, platform, env, existsSync, { batchFilePath: tempScriptPath });
      } catch {
        tempScriptPath = null;
      }
    }

    const { executable, args, spawnOptions } = invocation;
    const run = {
      runId,
      command,
      cwd,
      workspaceSource: ws?.source || 'process-cwd',
      pid: null,
      status: 'running',
      startedAt: Date.now(),
      endedAt: null,
      exitCode: null,
      signal: null,
      maxOutputBytes,
      timeoutSec,
      totalBytes: 0,
      retainedBytes: 0,
      truncated: false,
      stopRequested: false,
      timedOut: false,
      chunkSeq: 0,
      chunks: [],
      timeoutTimer: null,
      killEscalationTimer: null,
      tempScriptPath,
      child: null
    };

    let child;
    try {
      child = spawnFn(executable, args, {
        cwd,
        env,
        detached: platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
        ...(spawnOptions || {})
      });
    } catch (err) {
      cleanupTempScript(run);
      return {
        ok: false,
        error: err?.message || String(err),
        code: err?.code || 'SPAWN_FAILED'
      };
    }

    run.child = child;
    run.pid = child.pid || null;
    runs.set(runId, run);
    pruneOldRuns();

    run.timeoutTimer = setTimeout(() => {
      run.timeoutTimer = null;
      terminateRun(run, 'timed_out');
    }, timeoutSec * 1000);
    if (typeof run.timeoutTimer.unref === 'function') {
      run.timeoutTimer.unref();
    }

    if (child.stdout) {
      child.stdout.on('data', (chunk) => appendChunk(run, 'stdout', chunk));
    }
    if (child.stderr) {
      child.stderr.on('data', (chunk) => appendChunk(run, 'stderr', chunk));
    }

    const finalize = (code, signal, errMsg) => {
      if (run.status !== 'running') return;
      if (run.timeoutTimer) {
        clearTimeout(run.timeoutTimer);
        run.timeoutTimer = null;
      }
      if (run.killEscalationTimer) {
        clearTimeout(run.killEscalationTimer);
        run.killEscalationTimer = null;
      }
      run.endedAt = Date.now();
      run.exitCode = typeof code === 'number' ? code : null;
      run.signal = signal || null;
      if (errMsg) {
        run.status = 'error';
        run.error = errMsg;
      } else if (run.timedOut) {
        run.status = 'timed_out';
      } else if (run.stopRequested) {
        run.status = 'stopped';
      } else if (code === 0) {
        run.status = 'completed';
      } else {
        run.status = 'failed';
      }
      run.child = null;
      cleanupTempScript(run);
      safeEmit(run, { done: true });
    };

    child.on('error', (err) => {
      finalize(null, null, err?.message || String(err));
    });
    child.on('close', (code, signal) => {
      finalize(code, signal, null);
    });

    safeEmit(run, { started: true });

    return {
      ok: true,
      runId,
      cwd: run.cwd,
      workspaceSource: run.workspaceSource,
      pid: run.pid,
      status: run.status,
      startedAt: run.startedAt,
      maxOutputBytes,
      timeoutSec
    };
  }

  function stopRun(runId) {
    const run = runs.get(String(runId || ''));
    if (!run) {
      return { ok: false, error: 'Run not found', code: 'RUN_NOT_FOUND' };
    }
    if (run.status !== 'running') {
      return { ok: true, runId: run.runId, status: run.status, alreadyFinished: true };
    }
    terminateRun(run, 'stopped');
    return { ok: true, runId: run.runId, status: run.status, stopping: true };
  }

  function getRunStatus(runId, opts = {}) {
    const run = runs.get(String(runId || ''));
    if (!run) {
      return { ok: false, error: 'Run not found', code: 'RUN_NOT_FOUND' };
    }
    const afterSeq = Number(opts.afterSeq) || 0;
    const chunks = afterSeq > 0
      ? run.chunks.filter((c) => c.seq > afterSeq)
      : run.chunks.slice();
    return {
      ok: true,
      runId: run.runId,
      command: run.command,
      cwd: run.cwd,
      workspaceSource: run.workspaceSource,
      pid: run.pid,
      status: run.status,
      startedAt: run.startedAt,
      endedAt: run.endedAt,
      durationMs: run.endedAt ? Math.max(0, run.endedAt - run.startedAt) : Math.max(0, Date.now() - run.startedAt),
      exitCode: run.exitCode,
      signal: run.signal,
      error: run.error || null,
      truncated: run.truncated,
      totalBytes: run.totalBytes,
      retainedBytes: run.retainedBytes,
      maxOutputBytes: run.maxOutputBytes,
      timeoutSec: run.timeoutSec,
      lastSeq: run.chunkSeq,
      chunks
    };
  }

  function dispose() {
    disposed = true;
    for (const run of runs.values()) {
      if (run.timeoutTimer) {
        clearTimeout(run.timeoutTimer);
        run.timeoutTimer = null;
      }
      if (run.killEscalationTimer) {
        clearTimeout(run.killEscalationTimer);
        run.killEscalationTimer = null;
      }
      if (run.status === 'running' && run.pid) {
        killProcessTree(run.pid, 'SIGKILL', platform);
        run.status = 'stopped';
        run.endedAt = Date.now();
      }
      cleanupTempScript(run);
    }
    runs.clear();
  }

  return {
    startRun,
    stopRun,
    getRunStatus,
    dispose,
    _runs: runs
  };
}

module.exports = {
  DEFAULT_MAX_OUTPUT_BYTES,
  MIN_MAX_OUTPUT_BYTES,
  MAX_MAX_OUTPUT_BYTES,
  DEFAULT_TIMEOUT_SEC,
  MIN_TIMEOUT_SEC,
  MAX_TIMEOUT_SEC,
  classifyShellCommand,
  resolveShellInvocation,
  killProcessTree,
  createShellRunner
};
