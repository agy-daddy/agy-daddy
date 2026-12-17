'use strict';

import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { STAGE_METADATA } from './cli.mjs';
import { STAGE_STATUS } from './report.mjs';
import { probeAnchorsOverSshCdp, discoverGuestCdpPort } from './anchors-probe.mjs';

const BLOCKED_ERROR_CODES = new Set([
  'LOCK_BUSY',
  'LOCK_FAILED',
  'VM_NOT_RUNNING',
  'GUEST_UNRESPONSIVE',
  'TCC_SCREEN_RECORDING_DENIED',
  'TCC_ACCESSIBILITY_DENIED',
  'SCREENSHOT_PROBE_FAILED',
  'SSH_UNAVAILABLE',
  'CDP_UNAVAILABLE',
  'CDP_NO_TARGET',
  'CDP_NO_SESSION_VIEW',
  'CDP_PORT_CLOSED',
  'VM_GUI_BLOCKED',
  'TCC_BLOCKED',
  'CHANNEL_TIMEOUT',
  'CHANNEL_BLOCKED',
  'RELEASE_QA_TIMEOUT',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'ERR_IPC_CHANNEL_CLOSED'
]);

export function classifyStageError(err, fallbackCode = 'STAGE_EXECUTION_ERROR') {
  const message = err && err.message ? String(err.message) : String(err || 'unknown error');
  const rawCode = err && typeof err.code === 'string' ? err.code.trim() : '';

  const isTcc = /\bTCC\b|TCC_|screen\s*recording|accessibility|屏幕录制|辅助功能/i.test(message);
  const isGuiHelper = /打开客户机聚焦搜索失败|输入\s*Terminal\s*失败|启动\s*Terminal\s*失败|向客户机终端输入命令失败|执行客户机终端命令失败|terminal-mac|GUEST_UNRESPONSIVE|VM_NOT_RUNNING|LOCK_BUSY|LOCK_FAILED/i.test(message);
  const isTimeout = /ETIMEDOUT|timed?\s*out|超时/i.test(message);
  const isChannel = /ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|SSH_UNAVAILABLE|CDP_UNAVAILABLE|CDP_NO_TARGET|CDP_PORT_CLOSED|WebSocket|tunnel|fetch failed|\bCDP\b|\bSSH\b/i.test(message);

  if (BLOCKED_ERROR_CODES.has(rawCode) || isTcc || isGuiHelper || isTimeout || isChannel) {
    let code = rawCode && BLOCKED_ERROR_CODES.has(rawCode) ? rawCode : '';
    if (!code) {
      if (isTcc) code = 'TCC_BLOCKED';
      else if (isGuiHelper) code = 'VM_GUI_BLOCKED';
      else if (isTimeout) code = 'CHANNEL_TIMEOUT';
      else code = 'CHANNEL_BLOCKED';
    }
    return { status: STAGE_STATUS.BLOCKED, code, message };
  }

  return {
    status: STAGE_STATUS.FAIL,
    code: rawCode || fallbackCode,
    message
  };
}

export function defaultRunLocalCommand(cmd, args, cwd, timeoutMs = 120_000) {
  const res = spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 10 * 1024 * 1024
  });
  return {
    status: res.status ?? 1,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
    error: res.error ? res.error.message : null
  };
}

export async function ensureVmReady(ctx, opts, deps, { requireGui = true } = {}) {
  const { vmUi } = deps;
  if (ctx.vmFatalBlock) {
    return ctx.vmFatalBlock;
  }

  if (!ctx.lockAcquired) {
    try {
      const isAuto = opts.vm === 'auto';
      const lockRes = await vmUi.acquireLock({
        vm: isAuto ? 'auto' : opts.vm,
        pool: isAuto ? ['default', 'scratch'] : undefined,
        owner: opts.owner,
        issue: opts.issue,
        waitMs: 5_000
      });
      if (!lockRes || !lockRes.ok) {
        ctx.vmFatalBlock = {
          ok: false,
          status: STAGE_STATUS.BLOCKED,
          code: lockRes?.code || 'LOCK_FAILED',
          reason: lockRes?.reason || '无法获取 terminal-mac VM 锁（严禁强行抢锁或切换宿主机）'
        };
        return ctx.vmFatalBlock;
      }
      ctx.lockAcquired = true;
      ctx.lockedVm = lockRes.vm || (isAuto ? 'default' : opts.vm);
    } catch (err) {
      const classified = classifyStageError(err, 'LOCK_FAILED');
      ctx.vmFatalBlock = {
        ok: false,
        status: STAGE_STATUS.BLOCKED,
        code: classified.code === 'STAGE_EXECUTION_ERROR' ? 'LOCK_FAILED' : classified.code,
        reason: classified.message,
        error: classified.message
      };
      return ctx.vmFatalBlock;
    }
  }

  if (!ctx.preflightResult) {
    try {
      const preflightRes = await vmUi.runPreflight({ vm: ctx.lockedVm });
      ctx.preflightResult = preflightRes || {
        ok: false,
        code: 'PREFLIGHT_FAILED',
        reason: 'terminal-mac 预检返回空结果'
      };
    } catch (err) {
      const classified = classifyStageError(err, 'PREFLIGHT_FAILED');
      ctx.preflightResult = {
        ok: false,
        status: classified.status,
        code: classified.code,
        reason: classified.message,
        error: classified.message
      };
    }

    if (!ctx.preflightResult.ok) {
      const code = ctx.preflightResult.code || 'PREFLIGHT_FAILED';
      const reason = ctx.preflightResult.reason || 'terminal-mac 预检失败';
      const error = ctx.preflightResult.error;
      if (code === 'VM_NOT_RUNNING') {
        ctx.vmFatalBlock = {
          ok: false,
          status: STAGE_STATUS.BLOCKED,
          code,
          reason,
          ...(error ? { error } : {})
        };
        return ctx.vmFatalBlock;
      }

      const isGuiBlocked = [
        'GUEST_UNRESPONSIVE',
        'TCC_SCREEN_RECORDING_DENIED',
        'TCC_ACCESSIBILITY_DENIED',
        'SCREENSHOT_PROBE_FAILED',
        'TCC_BLOCKED',
        'VM_GUI_BLOCKED',
        'CHANNEL_TIMEOUT',
        'CHANNEL_BLOCKED'
      ].includes(code) || ctx.preflightResult.status === STAGE_STATUS.BLOCKED;

      if (isGuiBlocked) {
        ctx.guiBlockResult = {
          ok: false,
          status: STAGE_STATUS.BLOCKED,
          code,
          reason,
          ...(error ? { error } : {})
        };
      } else {
        ctx.vmFatalBlock = {
          ok: false,
          status: STAGE_STATUS.FAIL,
          code,
          reason,
          ...(error ? { error } : {})
        };
        return ctx.vmFatalBlock;
      }
    }
  }

  if (ctx.sshReady === null) {
    try {
      const sshRes = await vmUi.sshCheck({ vm: ctx.lockedVm });
      ctx.sshCheckResult = sshRes;
      ctx.sshReady = Boolean(sshRes && sshRes.ok);
      if (!ctx.sshReady) {
        ctx.vmFatalBlock = {
          ok: false,
          status: STAGE_STATUS.BLOCKED,
          code: sshRes?.code || 'SSH_UNAVAILABLE',
          reason: sshRes?.reason || '客户机 SSH 不可用，无法执行受管 SSH+CDP 检查'
        };
        return ctx.vmFatalBlock;
      }
    } catch (err) {
      const classified = classifyStageError(err, 'SSH_UNAVAILABLE');
      ctx.sshReady = false;
      ctx.vmFatalBlock = {
        ok: false,
        status: STAGE_STATUS.BLOCKED,
        code: classified.code === 'STAGE_EXECUTION_ERROR' ? 'SSH_UNAVAILABLE' : classified.code,
        reason: classified.message,
        error: classified.message
      };
      return ctx.vmFatalBlock;
    }
  }

  if (requireGui && ctx.guiBlockResult) {
    return ctx.guiBlockResult;
  }

  return {
    ok: true,
    vm: ctx.lockedVm,
    ...(ctx.guiBlockResult ? { guiBlocked: ctx.guiBlockResult } : {})
  };
}

export async function resolveCdpPortForRun(ctx, opts, deps) {
  if (opts.cdpPort !== 'auto' && opts.cdpPort !== undefined && opts.cdpPort !== null) {
    ctx.cdpResolution = {
      ok: true,
      port: opts.cdpPort,
      source: 'explicit',
      discoverySource: 'cli'
    };
    return ctx.cdpResolution;
  }

  if (ctx.cdpResolution) {
    return ctx.cdpResolution;
  }

  const discoverFn = deps.discoverCdpPortFn || discoverGuestCdpPort;
  try {
    const res = await discoverFn({
      vmUi: deps.vmUi,
      vm: ctx.lockedVm,
      timeoutMs: Math.min(15_000, opts.timeoutMs)
    });
    ctx.cdpResolution = res || {
      ok: false,
      code: 'CDP_UNAVAILABLE',
      reason: '客户机 CDP 端口自动发现返回空结果'
    };
    return ctx.cdpResolution;
  } catch (err) {
    const classified = classifyStageError(err, 'CDP_UNAVAILABLE');
    ctx.cdpResolution = {
      ok: false,
      code: classified.code === 'STAGE_EXECUTION_ERROR' ? 'CDP_UNAVAILABLE' : classified.code,
      reason: classified.message,
      error: classified.message
    };
    return ctx.cdpResolution;
  }
}

export async function runHealthcheckStage(ctx, opts, deps) {
  const startedAt = Date.now();
  const meta = STAGE_METADATA.healthcheck;
  const runCmd = deps.runLocalCommand || defaultRunLocalCommand;
  const steps = [];

  if (opts.targetProvided && opts.target !== 'HEAD') {
    const planRes = runCmd(
      process.execPath,
      [path.join(ctx.rootDir, 'scripts', 'release.js'), 'plan', '--target', opts.target],
      ctx.rootDir
    );
    steps.push({ step: 'release:plan', status: planRes.status });
    if (planRes.status !== 0) {
      return {
        ...meta,
        selected: true,
        status: STAGE_STATUS.FAIL,
        durationMs: Date.now() - startedAt,
        summary: `release.js plan --target ${opts.target} 失败 (exit=${planRes.status})`,
        details: { steps, stderr: planRes.stderr.trim() || planRes.stdout.trim() }
      };
    }
  }

  const hcRes = runCmd(
    process.execPath,
    [path.join(ctx.rootDir, 'scripts', 'release.js'), 'healthcheck', '--mode', 'local'],
    ctx.rootDir
  );
  steps.push({ step: 'release:healthcheck', status: hcRes.status });
  if (hcRes.status !== 0) {
    return {
      ...meta,
      selected: true,
      status: STAGE_STATUS.FAIL,
      durationMs: Date.now() - startedAt,
      summary: `release.js healthcheck --mode local 失败 (exit=${hcRes.status})`,
      details: { steps, stderr: hcRes.stderr.trim() || hcRes.stdout.trim() }
    };
  }

  let parsed = null;
  try {
    parsed = JSON.parse(hcRes.stdout);
  } catch {
    parsed = null;
  }

  return {
    ...meta,
    selected: true,
    status: STAGE_STATUS.PASS,
    durationMs: Date.now() - startedAt,
    summary: `本地健康检查通过（${parsed?.checks?.length ?? 0} 项检查）`,
    details: { steps, checks: parsed?.checks || [] }
  };
}

export async function runPreflightStage(ctx, opts, deps) {
  const startedAt = Date.now();
  const meta = STAGE_METADATA.preflight;
  const ready = await ensureVmReady(ctx, opts, deps);
  if (!ready.ok) {
    return {
      ...meta,
      selected: true,
      status: ready.status,
      durationMs: Date.now() - startedAt,
      summary: `${ready.code}: ${ready.reason}`,
      details: ready
    };
  }

  const { vmUi } = deps;
  const metaCmd = [
    'printf "OS=%s\\n" "$(sw_vers -productVersion 2>/dev/null || uname -r)"',
    'NODE_BIN=$(command -v node || command -v /opt/homebrew/bin/node || command -v /usr/local/bin/node || true)',
    'if [ -n "$NODE_BIN" ]; then printf "NODE=%s\\n" "$($NODE_BIN -v 2>/dev/null)"; else printf "NODE=missing\\n"; fi',
    'AGY_VER=$(defaults read /Applications/Antigravity.app/Contents/Info CFBundleShortVersionString 2>/dev/null || true)',
    'printf "ANTIGRAVITY=%s\\n" "${AGY_VER:-not-installed}"'
  ].join('; ');

  let execRes;
  try {
    execRes = await vmUi.sshExec({
      vm: ctx.lockedVm,
      cmdArgv: ['bash', '-lc', metaCmd],
      timeoutMs: 15_000
    });
  } catch (err) {
    const classified = classifyStageError(err);
    return {
      ...meta,
      selected: true,
      status: classified.status,
      durationMs: Date.now() - startedAt,
      summary: `${classified.code}: ${classified.message}`,
      details: {
        code: classified.code,
        error: classified.message
      }
    };
  }

  if (execRes && execRes.ok && execRes.stdout) {
    for (const line of String(execRes.stdout).split(/\r?\n/)) {
      if (line.startsWith('OS=')) ctx.environment.guestOsVersion = line.slice(3).trim() || null;
      if (line.startsWith('NODE=')) ctx.environment.guestNodeVersion = line.slice(5).trim() || null;
      if (line.startsWith('ANTIGRAVITY=')) {
        const v = line.slice(12).trim();
        ctx.environment.guestAntigravityVersion = v && v !== 'not-installed' ? v : null;
      }
    }
  }

  return {
    ...meta,
    selected: true,
    status: STAGE_STATUS.PASS,
    durationMs: Date.now() - startedAt,
    summary: `VM(${ctx.lockedVm}) 就绪，OS=${ctx.environment.guestOsVersion || 'unknown'}，Antigravity=${ctx.environment.guestAntigravityVersion || 'unknown'}`,
    details: {
      vm: ctx.lockedVm,
      environment: { ...ctx.environment }
    }
  };
}

export async function runAnchorsStage(ctx, opts, deps) {
  const startedAt = Date.now();
  const meta = STAGE_METADATA.anchors;
  const ready = await ensureVmReady(ctx, opts, deps, { requireGui: false });
  if (!ready.ok) {
    return {
      ...meta,
      selected: true,
      status: ready.status,
      durationMs: Date.now() - startedAt,
      summary: `${ready.code}: ${ready.reason}`,
      details: ready
    };
  }

  const cdpRes = await resolveCdpPortForRun(ctx, opts, deps);
  if (!cdpRes.ok) {
    return {
      ...meta,
      selected: true,
      status: STAGE_STATUS.BLOCKED,
      durationMs: Date.now() - startedAt,
      summary: cdpRes.reason || `${cdpRes.code || 'CDP_UNAVAILABLE'}: 无法发现客户机 CDP 端口`,
      details: cdpRes
    };
  }

  const probeFn = deps.probeAnchorsFn || probeAnchorsOverSshCdp;
  const anchorsPath = path.join(ctx.rootDir, 'agy-daddy-host', 'data', 'anchors.json');
  const screenshotPath = path.join(opts.outDir, 'evidence', 'cdp-anchors.png');

  try {
    const res = await probeFn({
      vmUi: deps.vmUi,
      vm: ctx.lockedVm,
      cdpPort: cdpRes.port,
      cdpPortSource: cdpRes.source,
      timeoutMs: Math.min(30_000, opts.timeoutMs),
      anchorsPath,
      antigravityVersion: ctx.environment.guestAntigravityVersion,
      screenshotPath
    });

    const resolvedPort = res.cdpPort ?? cdpRes.port;
    const resolvedSource = res.cdpPortSource ?? cdpRes.source;
    const sourceLabel = resolvedSource === 'explicit' ? '显式指定' : '自动发现';
    ctx.anchorResult = {
      ...res,
      cdpPort: resolvedPort,
      cdpPortSource: resolvedSource
    };
    if (res.screenshot) {
      ctx.evidenceFiles.push({
        kind: 'CDP 页面截图',
        path: res.screenshot.path,
        bytes: res.screenshot.bytes,
        requiresManualPiiReview: true
      });
    }

    if (!res.ok) {
      const isBlocked = BLOCKED_ERROR_CODES.has(res.code);
      return {
        ...meta,
        selected: true,
        status: isBlocked ? STAGE_STATUS.BLOCKED : STAGE_STATUS.FAIL,
        durationMs: Date.now() - startedAt,
        summary: res.reason || `核心锚点漂移（缺失 ${res.evaluation?.missingCoreCount ?? 0} 项，CDP :${resolvedPort} ${sourceLabel}）`,
        details: {
          ...res,
          cdpPort: resolvedPort,
          cdpPortSource: resolvedSource
        }
      };
    }

    const ev = res.evaluation;
    return {
      ...meta,
      selected: true,
      status: STAGE_STATUS.PASS,
      durationMs: Date.now() - startedAt,
      summary: `核心锚点命中 ${ev.coreMatchedCount}/${ev.coreAnchors}（总命中 ${ev.matchedCount}/${ev.totalAnchors}，CDP :${resolvedPort} ${sourceLabel}）`,
      details: {
        cdpPort: resolvedPort,
        cdpPortSource: resolvedSource,
        autoOpenedSession: Boolean(res.autoOpenedSession),
        hitRate: ev.hitRate,
        coreMatchedCount: ev.coreMatchedCount,
        coreAnchors: ev.coreAnchors,
        screenshot: res.screenshot?.path || null
      }
    };
  } catch (err) {
    const classified = classifyStageError(err);
    return {
      ...meta,
      selected: true,
      status: classified.status,
      durationMs: Date.now() - startedAt,
      summary: `锚点探测${classified.status === STAGE_STATUS.BLOCKED ? '受阻' : '异常'}: ${classified.message}`,
      details: { code: classified.code, error: classified.message }
    };
  }
}

export async function runInjectionStage(ctx, opts, deps) {
  const startedAt = Date.now();
  const meta = STAGE_METADATA.injection;
  const ready = await ensureVmReady(ctx, opts, deps, { requireGui: false });
  if (!ready.ok) {
    return {
      ...meta,
      selected: true,
      status: ready.status,
      durationMs: Date.now() - startedAt,
      summary: `${ready.code}: ${ready.reason}`,
      details: ready
    };
  }

  const cdpRes = await resolveCdpPortForRun(ctx, opts, deps);
  if (!cdpRes.ok) {
    return {
      ...meta,
      selected: true,
      status: STAGE_STATUS.BLOCKED,
      durationMs: Date.now() - startedAt,
      summary: cdpRes.reason || `${cdpRes.code || 'CDP_UNAVAILABLE'}: 无法发现客户机 CDP 端口`,
      details: cdpRes
    };
  }
  const activeCdpPort = cdpRes.port;
  const cdpSourceLabel = cdpRes.source === 'explicit' ? '显式指定' : '自动发现';

  const { vmUi } = deps;
  const remoteDir = '~/agy-daddy-release-qa';
  let syncRes;
  try {
    syncRes = await vmUi.sshSync({
      vm: ctx.lockedVm,
      src: ctx.rootDir,
      dest: remoteDir,
      timeoutMs: 60_000
    });
  } catch (err) {
    const classified = classifyStageError(err);
    return {
      ...meta,
      selected: true,
      status: classified.status,
      durationMs: Date.now() - startedAt,
      summary: `源码增量同步至客户机${classified.status === STAGE_STATUS.BLOCKED ? '受阻' : '异常'}: ${classified.message}`,
      details: { code: classified.code, error: classified.message }
    };
  }
  if (!syncRes || !syncRes.ok) {
    const classified = classifyStageError({
      code: syncRes?.code,
      message: syncRes?.reason || 'unknown'
    });
    return {
      ...meta,
      selected: true,
      status: classified.status,
      durationMs: Date.now() - startedAt,
      summary: `源码增量同步至客户机失败: ${syncRes?.reason || 'unknown'}`,
      details: syncRes || { code: classified.code }
    };
  }

  const smokeScript = [
    'set -euo pipefail',
    `cd ${remoteDir}`,
    'NODE_BIN=$(command -v node || command -v /opt/homebrew/bin/node || command -v /usr/local/bin/node)',
    'export PATH="$(dirname "$NODE_BIN"):$PATH"',
    'node agy-daddy-host/src/cli.js doctor --json >/dev/null',
    `curl -sf "http://127.0.0.1:${activeCdpPort}/json/list" >/dev/null || { echo "CDP_PORT_CLOSED"; exit 24; }`,
    'echo "INJECTION_SMOKE_OK"'
  ].join('\n');

  let execRes;
  try {
    execRes = await vmUi.sshExec({
      vm: ctx.lockedVm,
      cmdArgv: ['bash', '-lc', smokeScript],
      timeoutMs: 60_000
    });
  } catch (err) {
    const classified = classifyStageError(err);
    return {
      ...meta,
      selected: true,
      status: classified.status,
      durationMs: Date.now() - startedAt,
      summary: `客户机宿主冒烟${classified.status === STAGE_STATUS.BLOCKED ? '受阻' : '异常'}: ${classified.message}`,
      details: { code: classified.code, error: classified.message }
    };
  }

  if (!execRes || !execRes.ok) {
    const out = `${execRes?.stdout || ''}\n${execRes?.stderr || ''}`;
    const cdpClosed = out.includes('CDP_PORT_CLOSED') || execRes?.exitCode === 24;
    const classified = classifyStageError({
      code: execRes?.code,
      message: execRes?.reason || out.trim()
    });
    const isBlocked = cdpClosed || classified.status === STAGE_STATUS.BLOCKED;
    return {
      ...meta,
      selected: true,
      status: isBlocked ? STAGE_STATUS.BLOCKED : STAGE_STATUS.FAIL,
      durationMs: Date.now() - startedAt,
      summary: cdpClosed
        ? `客户机 Antigravity 未开启 CDP 端口 (${activeCdpPort}, 来源: ${cdpSourceLabel})，无法完成真实注入冒烟`
        : `客户机宿主冒烟${isBlocked ? '受阻' : '失败'}: ${execRes?.reason || out.trim()}`,
      details: {
        cdpPort: activeCdpPort,
        cdpPortSource: cdpRes.source,
        exitCode: execRes?.exitCode ?? 1,
        stdout: execRes?.stdout || '',
        stderr: execRes?.stderr || ''
      }
    };
  }

  return {
    ...meta,
    selected: true,
    status: STAGE_STATUS.PASS,
    durationMs: Date.now() - startedAt,
    summary: `源码同步、doctor 检查与 CDP(${activeCdpPort}, ${cdpSourceLabel}) 注入冒烟通过`,
    details: { remoteDir, cdpPort: activeCdpPort, cdpPortSource: cdpRes.source }
  };
}

export async function runNativeStage(ctx, opts, deps) {
  const startedAt = Date.now();
  const meta = STAGE_METADATA.native;
  const ready = await ensureVmReady(ctx, opts, deps);
  if (!ready.ok) {
    return {
      ...meta,
      selected: true,
      status: ready.status,
      durationMs: Date.now() - startedAt,
      summary: `${ready.code}: ${ready.reason}`,
      details: ready
    };
  }

  const { vmUi } = deps;
  try {
    const cleanRes = await vmUi.prepareClean({
      vm: ctx.lockedVm,
      plugins: ['agy-daddy.pet']
    });
    const restoreRes = await vmUi.restoreClean({
      vm: ctx.lockedVm
    });

    if (!cleanRes?.ok || !restoreRes?.ok) {
      return {
        ...meta,
        selected: true,
        status: STAGE_STATUS.BLOCKED,
        durationMs: Date.now() - startedAt,
        summary: 'agy-daddy-plugin-pet 清场/恢复未完整通过（可能缺少 GUI/TCC 权限）',
        details: { code: 'VM_GUI_BLOCKED', cleanRes, restoreRes }
      };
    }

    const nativeCheckCmd = [
      'SWIFTC=$(xcrun --find swiftc 2>/dev/null || true)',
      'printf "SWIFTC=%s\\n" "${SWIFTC:-missing}"',
      'PROCS=$(ps -axo comm 2>/dev/null | grep -i -E "Antigravity|agy-daddy" | head -n 10 | tr "\\n" "," || true)',
      'printf "PROCS=%s\\n" "$PROCS"'
    ].join('; ');

    const execRes = await vmUi.sshExec({
      vm: ctx.lockedVm,
      cmdArgv: ['bash', '-lc', nativeCheckCmd],
      timeoutMs: 15_000
    });

    const stdout = execRes?.stdout || '';
    const hasSwiftc = !stdout.includes('SWIFTC=missing') && stdout.includes('SWIFTC=/');
    if (!hasSwiftc) {
      return {
        ...meta,
        selected: true,
        status: STAGE_STATUS.BLOCKED,
        durationMs: Date.now() - startedAt,
        summary: '客户机缺少 Xcode Command Line Tools (swiftc)，无法验证 Swift 浮窗编译能力',
        details: { code: 'SWIFTC_MISSING', stdout: stdout.trim(), cleanRes, restoreRes }
      };
    }

    return {
      ...meta,
      selected: true,
      status: STAGE_STATUS.PASS,
      durationMs: Date.now() - startedAt,
      summary: 'agy-daddy-plugin-pet 清场/恢复与 swiftc 原生编译环境就绪',
      details: { stdout: stdout.trim(), cleanOk: true, restoreOk: true }
    };
  } catch (err) {
    const classified = classifyStageError(err);
    return {
      ...meta,
      selected: true,
      status: classified.status,
      durationMs: Date.now() - startedAt,
      summary: `${classified.code}: ${classified.message}`,
      details: {
        code: classified.code,
        error: classified.message
      }
    };
  }
}
