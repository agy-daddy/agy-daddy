'use strict';

import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { STAGE_METADATA } from './cli.mjs';
import { STAGE_STATUS } from './report.mjs';
import { probeAnchorsOverSshCdp } from './anchors-probe.mjs';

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

export async function ensureVmReady(ctx, opts, deps) {
  const { vmUi } = deps;
  if (!ctx.lockAcquired) {
    const isAuto = opts.vm === 'auto';
    const lockRes = await vmUi.acquireLock({
      vm: isAuto ? 'auto' : opts.vm,
      pool: isAuto ? ['default', 'scratch'] : undefined,
      owner: opts.owner,
      issue: opts.issue,
      waitMs: 5_000
    });
    if (!lockRes || !lockRes.ok) {
      return {
        ok: false,
        status: STAGE_STATUS.BLOCKED,
        code: lockRes?.code || 'LOCK_FAILED',
        reason: lockRes?.reason || '无法获取 terminal-mac VM 锁（严禁强行抢锁或切换宿主机）'
      };
    }
    ctx.lockAcquired = true;
    ctx.lockedVm = lockRes.vm || (isAuto ? 'default' : opts.vm);
  }

  if (!ctx.preflightResult) {
    const preflightRes = vmUi.runPreflight({ vm: ctx.lockedVm });
    ctx.preflightResult = preflightRes;
    if (!preflightRes || !preflightRes.ok) {
      const code = preflightRes?.code || 'PREFLIGHT_FAILED';
      const isBlocked = [
        'VM_NOT_RUNNING',
        'GUEST_UNRESPONSIVE',
        'TCC_SCREEN_RECORDING_DENIED',
        'TCC_ACCESSIBILITY_DENIED'
      ].includes(code);
      return {
        ok: false,
        status: isBlocked ? STAGE_STATUS.BLOCKED : STAGE_STATUS.FAIL,
        code,
        reason: preflightRes?.reason || 'terminal-mac 预检失败'
      };
    }
  }

  if (ctx.sshReady === null) {
    const sshRes = vmUi.sshCheck({ vm: ctx.lockedVm });
    ctx.sshCheckResult = sshRes;
    ctx.sshReady = Boolean(sshRes && sshRes.ok);
    if (!ctx.sshReady) {
      return {
        ok: false,
        status: STAGE_STATUS.BLOCKED,
        code: sshRes?.code || 'SSH_UNAVAILABLE',
        reason: sshRes?.reason || '客户机 SSH 不可用，无法执行受管 SSH+CDP 检查'
      };
    }
  }

  return { ok: true, vm: ctx.lockedVm };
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

  const execRes = vmUi.sshExec({
    vm: ctx.lockedVm,
    cmdArgv: ['bash', '-lc', metaCmd],
    timeoutMs: 15_000
  });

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

  const probeFn = deps.probeAnchorsFn || probeAnchorsOverSshCdp;
  const anchorsPath = path.join(ctx.rootDir, 'agy-daddy-host', 'data', 'anchors.json');
  const screenshotPath = path.join(opts.outDir, 'evidence', 'cdp-anchors.png');

  try {
    const res = await probeFn({
      vmUi: deps.vmUi,
      vm: ctx.lockedVm,
      cdpPort: opts.cdpPort,
      timeoutMs: Math.min(30_000, opts.timeoutMs),
      anchorsPath,
      antigravityVersion: ctx.environment.guestAntigravityVersion,
      screenshotPath
    });

    ctx.anchorResult = res;
    if (res.screenshot) {
      ctx.evidenceFiles.push({
        kind: 'CDP 页面截图',
        path: res.screenshot.path,
        bytes: res.screenshot.bytes,
        requiresManualPiiReview: true
      });
    }

    if (!res.ok) {
      const isBlocked = res.code === 'CDP_NO_TARGET' || res.code === 'CDP_UNAVAILABLE';
      return {
        ...meta,
        selected: true,
        status: isBlocked ? STAGE_STATUS.BLOCKED : STAGE_STATUS.FAIL,
        durationMs: Date.now() - startedAt,
        summary: res.reason || `核心锚点漂移（缺失 ${res.evaluation?.missingCoreCount ?? 0} 项）`,
        details: res
      };
    }

    const ev = res.evaluation;
    return {
      ...meta,
      selected: true,
      status: STAGE_STATUS.PASS,
      durationMs: Date.now() - startedAt,
      summary: `核心锚点命中 ${ev.coreMatchedCount}/${ev.coreAnchors}（总命中 ${ev.matchedCount}/${ev.totalAnchors}）`,
      details: {
        hitRate: ev.hitRate,
        coreMatchedCount: ev.coreMatchedCount,
        coreAnchors: ev.coreAnchors,
        screenshot: res.screenshot?.path || null
      }
    };
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    const isCdpBlocked = /ECONNREFUSED|CDP|WebSocket|tunnel|timeout|fetch failed/i.test(msg);
    return {
      ...meta,
      selected: true,
      status: isCdpBlocked ? STAGE_STATUS.BLOCKED : STAGE_STATUS.FAIL,
      durationMs: Date.now() - startedAt,
      summary: `锚点探测${isCdpBlocked ? '受阻' : '异常'}: ${msg}`,
      details: { error: msg }
    };
  }
}

export async function runInjectionStage(ctx, opts, deps) {
  const startedAt = Date.now();
  const meta = STAGE_METADATA.injection;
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
  const remoteDir = '~/agy-daddy-release-qa';
  const syncRes = vmUi.sshSync({
    vm: ctx.lockedVm,
    src: ctx.rootDir,
    dest: remoteDir,
    timeoutMs: 60_000
  });
  if (!syncRes || !syncRes.ok) {
    return {
      ...meta,
      selected: true,
      status: STAGE_STATUS.FAIL,
      durationMs: Date.now() - startedAt,
      summary: `源码增量同步至客户机失败: ${syncRes?.reason || 'unknown'}`,
      details: syncRes
    };
  }

  const smokeScript = [
    'set -euo pipefail',
    `cd ${remoteDir}`,
    'NODE_BIN=$(command -v node || command -v /opt/homebrew/bin/node || command -v /usr/local/bin/node)',
    'export PATH="$(dirname "$NODE_BIN"):$PATH"',
    'node agy-daddy-host/src/cli.js doctor --json >/dev/null',
    `curl -sf "http://127.0.0.1:${opts.cdpPort}/json/list" >/dev/null || { echo "CDP_PORT_CLOSED"; exit 24; }`,
    'echo "INJECTION_SMOKE_OK"'
  ].join('\n');

  const execRes = vmUi.sshExec({
    vm: ctx.lockedVm,
    cmdArgv: ['bash', '-lc', smokeScript],
    timeoutMs: 60_000
  });

  if (!execRes || !execRes.ok) {
    const out = `${execRes?.stdout || ''}\n${execRes?.stderr || ''}`;
    const cdpClosed = out.includes('CDP_PORT_CLOSED') || execRes?.exitCode === 24;
    return {
      ...meta,
      selected: true,
      status: cdpClosed ? STAGE_STATUS.BLOCKED : STAGE_STATUS.FAIL,
      durationMs: Date.now() - startedAt,
      summary: cdpClosed
        ? `客户机 Antigravity 未开启 CDP 端口 (${opts.cdpPort})，无法完成真实注入冒烟`
        : `客户机宿主冒烟失败: ${execRes?.reason || out.trim()}`,
      details: { exitCode: execRes?.exitCode ?? 1, stdout: execRes?.stdout || '', stderr: execRes?.stderr || '' }
    };
  }

  return {
    ...meta,
    selected: true,
    status: STAGE_STATUS.PASS,
    durationMs: Date.now() - startedAt,
    summary: `源码同步、doctor 检查与 CDP(${opts.cdpPort}) 注入冒烟通过`,
    details: { remoteDir, cdpPort: opts.cdpPort }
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
      details: { cleanRes, restoreRes }
    };
  }

  const nativeCheckCmd = [
    'SWIFTC=$(xcrun --find swiftc 2>/dev/null || true)',
    'printf "SWIFTC=%s\\n" "${SWIFTC:-missing}"',
    'PROCS=$(ps -axo comm 2>/dev/null | grep -i -E "Antigravity|agy-daddy" | head -n 10 | tr "\\n" "," || true)',
    'printf "PROCS=%s\\n" "$PROCS"'
  ].join('; ');

  const execRes = vmUi.sshExec({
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
      details: { stdout: stdout.trim(), cleanRes, restoreRes }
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
}
