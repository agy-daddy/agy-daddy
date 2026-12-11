// @ts-check
'use strict';

const { spawn } = require('child_process');
const { isTestMode } = require('./paths');
const {
  resolveActiveCdpTarget,
  inspectAntigravityHostProcess,
  inspectAntigravityHostProcessAsync
} = require('./cdp');
const { isNewerVersion } = require('./health-snapshot');
const {
  detectInsideAntigravitySession,
  findAntigravityApp,
  resolveTargetAppPath,
  relaunchAntigravityWithCdp
} = require('./lifecycle');

const DEFAULT_INTERVAL_MS = 2000;
const STEADY_INTERVAL_MS = 8000;
const DEFAULT_FRESH_THRESHOLD_SEC = 25;
const ERROR_LOG_THROTTLE_MS = 30000;

function defaultIsPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function defaultSendSystemNotification(payload = {}, options = {}) {
  const platform = options.platform || process.platform;
  const spawnFn = options.spawnFn || spawn;
  if (platform !== 'darwin') {
    return { ok: false, skipped: true, reason: 'UNSUPPORTED_PLATFORM' };
  }
  const title = String(payload.title || 'Agy-Daddy Launcher');
  const subtitle = String(payload.subtitle || '');
  const message = String(payload.message || '');
  try {
    const child = spawnFn('osascript', [
      '-e', 'on run argv',
      '-e', 'display notification (item 1 of argv) with title (item 2 of argv) subtitle (item 3 of argv)',
      '-e', 'end run',
      message,
      title,
      subtitle
    ], {
      detached: true,
      stdio: 'ignore'
    });
    if (typeof child?.unref === 'function') child.unref();
    return { ok: true, via: 'osascript' };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

function createLiveWatchdog(daemon, options = {}) {
  const hasExplicitInterval = options.intervalMs !== undefined && options.intervalMs !== null;
  const intervalMs = Math.max(50, Number(options.intervalMs) || DEFAULT_INTERVAL_MS);
  const steadyIntervalMs = hasExplicitInterval ? intervalMs : Math.max(intervalMs, STEADY_INTERVAL_MS);
  const freshThresholdSec = Number.isFinite(Number(options.freshThresholdSec))
    ? Number(options.freshThresholdSec)
    : DEFAULT_FRESH_THRESHOLD_SEC;
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  const autoRelaunchEnabled = options.autoRelaunch !== false && env.AGY_DADDY_NO_AUTO_RELAUNCH !== '1';
  const resolvedTargetApp = resolveTargetAppPath({
    appPath: options.appPath,
    stateDir: options.stateDir || daemon?.stateDir,
    platform,
    env
  });
  const appPath = resolvedTargetApp.targetAppPath || findAntigravityApp({ platform, env });

  const silent = Boolean(options.silent || options.json);
  const log = silent ? () => {} : (options.log || ((msg) => console.log(msg)));
  const warn = silent ? () => {} : (options.warn || ((msg) => console.warn(msg)));

  const resolveCdpTarget = options.resolveCdpTarget || resolveActiveCdpTarget;
  const inspectHostProcess = options.inspectHostProcess || inspectAntigravityHostProcess;
  const inspectHostProcessAsync = options.inspectHostProcess || inspectAntigravityHostProcessAsync;
  const isPidAlive = typeof options.isPidAlive === 'function' ? options.isPidAlive : defaultIsPidAlive;
  const relaunchFn = options.relaunchFn || relaunchAntigravityWithCdp;
  const hasCustomNotifier = typeof (options.sendNotification || options.notifyFn) === 'function';
  const sendNotificationFn = options.sendNotification || options.notifyFn ||
    ((payload) => defaultSendSystemNotification(payload, { platform, spawnFn: options.spawnFn }));
  const now = options.now || (() => Date.now());
  const health = daemon?.health;
  const inspect = () => inspectHostProcess({ platform, env, appPath }) ||
    { running: false, pid: null, hasDebugSwitch: false, elapsedSec: null };
  const inspectAsync = async () => (await inspectHostProcessAsync({ platform, env, appPath })) ||
    { running: false, pid: null, hasDebugSwitch: false, elapsedSec: null };

  let initialized = false;
  let initialBarePid = null;
  let lastSeenCdpPort = null;
  let lastObservedHostPid = null;
  let lastObservedHostProc = null;
  const warnedBarePids = new Set();
  const relaunchAttemptedPids = new Set();
  const failedTargets = new Map();
  let busy = false;
  let timer = null;
  let started = false;
  let stopped = false;
  let backoff = null;
  let currentIntervalMs = intervalMs;

  function hasActiveSessions() {
    const sessions = daemon?.injector?.sessions;
    if (!sessions || typeof sessions.values !== 'function' || sessions.size === 0) return false;
    for (const s of sessions.values()) {
      if (s && !s.closed) return true;
    }
    return false;
  }

  function computeNextInterval(tickRes) {
    if (hasExplicitInterval) return intervalMs;
    const healthySynced = Boolean(
      tickRes &&
      tickRes.action === 'synced' &&
      (!Array.isArray(tickRes.errors) || tickRes.errors.length === 0) &&
      hasActiveSessions() &&
      !health?.fault?.active
    );
    return healthySynced ? steadyIntervalMs : intervalMs;
  }

  function init() {
    initialized = true;
    const hostProc = inspect();
    if (
      hostProc.running &&
      !hostProc.hasDebugSwitch &&
      hostProc.pid &&
      (hostProc.elapsedSec === null || hostProc.elapsedSec > freshThresholdSec)
    ) {
      initialBarePid = hostProc.pid;
    } else {
      initialBarePid = null;
    }
    return { initialBarePid };
  }

  function observe(host, cdp) {
    health?.observe(host, cdp);
    if (host.version && daemon?.injector) daemon.injector.antigravityVersion = host.version;
  }

  function updateHealth() {
    if (!stopped && daemon?.running) health?.snapshot();
  }

  async function syncTargets(resolved = {}, syncOpts = {}) {
    const port = resolved?.port ? Number(resolved.port) : null;
    const targets = Array.isArray(resolved?.targets) ? resolved.targets : [];
    if (port && daemon?.injector) {
      daemon.injector.lastCdpPort = port;
    }

    const newTargets = [];
    for (const target of targets) {
      const targetId = target?.id || target?.webSocketDebuggerUrl;
      if (!targetId) continue;

      const existing = daemon?.injector?.sessions?.get(targetId);
      if (
        existing &&
        !existing.closed &&
        existing.target?.webSocketDebuggerUrl === target.webSocketDebuggerUrl
      ) {
        continue;
      }
      newTargets.push({ target, targetId });
    }

    if (newTargets.length > 0 && typeof daemon?.ensureEnabledPluginsActivated === 'function') {
      const isFreshAppStart = Boolean(syncOpts.freshAppStart)
        || (daemon?.injector?.sessions?.size || 0) === 0
        || Boolean(port && lastSeenCdpPort && port !== lastSeenCdpPort);
      try {
        const actRes = await daemon.ensureEnabledPluginsActivated({
          resetCircuit: isFreshAppStart,
          retryTransient: true
        });
        if (actRes?.activated?.length > 0) {
          log(`✅ Antigravity 启动时补激活 ${actRes.activated.length} 个插件 (${actRes.activated.join(', ')})`);
        }
        if (actRes?.failed?.length > 0) {
          warn(`⚠️ Antigravity 启动后仍有 ${actRes.failed.length} 个插件未能激活 (${actRes.failed.map((f) => f.id).join(', ')})，顶栏右侧将展示异常通知`);
        }
      } catch {}
    }

    if (port) {
      lastSeenCdpPort = port;
    }

    const plugins = Array.from(daemon?.activePlugins?.values ? daemon.activePlugins.values() : []);
    let injectedCount = 0;
    let pluginsInjected = 0;
    const errors = [];

    for (const { target, targetId } of newTargets) {
      if (stopped || !daemon.running) break;
      try {
        const res = await daemon.injector.attachTarget(target, plugins);
        health?.recordInjection({ targetId });
        failedTargets.delete(targetId);
        injectedCount++;
        for (const error of res?.errors || []) errors.push({ targetId, ...error });
        pluginsInjected += Number(res?.pluginsInjected) || 0;
        const cdpPort = port || daemon.injector.lastCdpPort || '?';
        log(`✅ 检测到 Antigravity 窗口并完成注入 (CDP :${cdpPort}, 插件 ${Number(res?.pluginsInjected) || 0} 个)`);
      } catch (err) {
        const errMsg = err?.message || String(err);
        health?.recordInjection({ targetId, error: errMsg });
        errors.push({ targetId, error: errMsg });
        const prev = failedTargets.get(targetId);
        const ts = now();
        if (!prev || prev.error !== errMsg || ts - prev.lastLogAt >= ERROR_LOG_THROTTLE_MS) {
          failedTargets.set(targetId, { error: errMsg, lastLogAt: ts });
          warn(`⚠️ 目标注入失败 (${targetId}): ${errMsg}`);
        }
      }
    }

    if (daemon.running && !stopped) {
      if (health && injectedCount > 0) health.recordInjectedVersion(health.host.version);
      await daemon.injector.refreshHealthProbes?.(targets);
      if (health && !syncOpts.skipHealthUpdate) {
        updateHealth();
      }
    }
    return { injectedCount, pluginsInjected, errors };
  }

  function notifyBareHost(hostProc, detail) {
    if (isTestMode() && !hasCustomNotifier && !options.notifyInTest) {
      return { ok: true, skippedInTest: true };
    }
    const insideSession = detectInsideAntigravitySession(env);
    const message = platform === 'darwin' && !insideSession && autoRelaunchEnabled
      ? `检测到 Antigravity (PID ${hostProc.pid}) 未开启 CDP 调试端口，请按 ⌘Q 退出重开或在外部终端运行 agy-daddy restart。`
      : detail;
    const payload = {
      pid: hostProc.pid,
      version: hostProc.version ? String(hostProc.version) : null,
      key: `bare-host:${hostProc.pid}`,
      title: 'Agy-Daddy 无法加载插件底座',
      subtitle: hostProc.version ? `Antigravity ${hostProc.version} (PID ${hostProc.pid})` : `Antigravity (PID ${hostProc.pid})`,
      message
    };
    try {
      const res = sendNotificationFn(payload);
      if (res && typeof res.catch === 'function') {
        res.catch(() => {});
      }
      return res;
    } catch {
      return { ok: false };
    }
  }

  function warnBareHost(hostProc) {
    if (!hostProc?.pid || warnedBarePids.has(hostProc.pid)) return;
    warnedBarePids.add(hostProc.pid);

    let detail;
    if (detectInsideAntigravitySession(env)) {
      detail = `检测到 Antigravity (PID ${hostProc.pid}) 未开启 CDP 调试端口；当前在 Antigravity 内部会话中，已阻止自动重启宿主，请在外部终端运行 agy-daddy restart。`;
    } else if (!autoRelaunchEnabled) {
      detail = `检测到 Antigravity (PID ${hostProc.pid}) 未开启 CDP 调试端口（已禁用自动重启），请运行 agy-daddy restart 或以 --remote-debugging-port=0 启动。`;
    } else if (platform !== 'darwin') {
      detail = `检测到运行中的 Antigravity (PID ${hostProc.pid}) 未开启 CDP 调试端口（启动时已存在，为保护现场未自动重启）；关闭并重开 Antigravity 将自动补参注入，或在外部终端运行 agy-daddy restart。`;
    } else {
      detail = `检测到运行中的 Antigravity (PID ${hostProc.pid}) 未开启 CDP 调试端口（启动时已存在，为保护现场未自动重启）；按 ⌘Q 退出并重开 Antigravity 将自动补参注入，或在外部终端运行 agy-daddy restart。`;
    }
    warn(`⚠️ ${detail}`);
    notifyBareHost(hostProc, detail);
  }

  async function tick() {
    if (busy || stopped || !daemon?.running) {
      return { skipped: true };
    }
    if (!initialized) {
      init();
    }
    busy = true;
    let healthUpdatedThisTick = false;
    let result = { action: 'idle' };
    try {
      let hostProc = null;
      let resolved = null;
      const knownPort = Number(daemon?.injector?.lastCdpPort || lastSeenCdpPort);
      const canUseSteadyFastPath = Boolean(
        hasActiveSessions() &&
        lastObservedHostPid &&
        lastObservedHostProc &&
        isPidAlive(lastObservedHostPid) &&
        Number.isInteger(knownPort) &&
        knownPort > 0
      );

      if (canUseSteadyFastPath) {
        try {
          const fastResolved = await resolveCdpTarget({
            platform,
            env,
            ...daemon?.injector?.cdpOptions,
            ports: [knownPort],
            allowLsof: false,
            timeoutMs: 1200
          });
          if (fastResolved?.reachable && Array.isArray(fastResolved.targets) && fastResolved.targets.length > 0) {
            hostProc = { ...lastObservedHostProc, running: true, pid: lastObservedHostPid };
            resolved = fastResolved;
          }
        } catch {}
      }

      if (!hostProc) {
        hostProc = await inspectAsync();
        try {
          resolved = await resolveCdpTarget({ platform, env, ...daemon?.injector?.cdpOptions, timeoutMs: 1200 });
        } catch {
          resolved = { port: null, targets: [] };
        }
      }
      if (stopped || !daemon.running) {
        result = { action: 'stopped' };
        return result;
      }
      observe(hostProc, resolved || { port: null, targets: [] });

      if (hostProc.running && hostProc.pid) {
        lastObservedHostProc = hostProc;
        if (hostProc.pid !== lastObservedHostPid) {
          const hadPrevHost = lastObservedHostPid !== null;
          lastObservedHostPid = hostProc.pid;
          if (hadPrevHost) {
            await daemon?.handleHostProcessLifecycleChange?.({
              running: true,
              pid: hostProc.pid,
              command: hostProc.command,
              freshAppStart: true
            });
          }
        }
      }

      const lastVersion = health?.history.lastInjectedVersion;
      const upgrade = hostProc.running && hostProc.pid && hostProc.hasDebugSwitch === false &&
        isNewerVersion(hostProc.version, lastVersion)
        ? { fromVersion: lastVersion, toVersion: hostProc.version, pid: hostProc.pid }
        : null;
      if (!upgrade && Array.isArray(resolved?.targets) && resolved.targets.length > 0) {
        initialBarePid = null;
        const syncRes = await syncTargets(resolved, { skipHealthUpdate: true });
        result = { action: 'synced', ...syncRes };
        return result;
      }

      if (!hostProc.running) {
        initialBarePid = null;
        lastSeenCdpPort = null;
        lastObservedHostPid = null;
        lastObservedHostProc = null;
        if (daemon?.injector?.sessions?.size > 0) {
          await daemon.injector.disposeAll().catch(() => {});
          log('ℹ️ 检测到 Antigravity 已退出，已清理旧注入会话，等待重新启动...');
        }
        await daemon?.handleHostProcessLifecycleChange?.({ running: false });
        result = { action: 'idle' };
        return result;
      }

      if (hostProc.hasDebugSwitch) {
        result = { action: 'waiting-cdp', pid: hostProc.pid || null };
        return result;
      }

      if (!hostProc.pid) {
        result = { action: 'idle' };
        return result;
      }

      const isExistingOldBare = initialBarePid !== null && hostProc.pid === initialBarePid;
      const isFreshOrNewBare = !isExistingOldBare && (
        hostProc.elapsedSec === null ||
        hostProc.elapsedSec <= freshThresholdSec ||
        initialBarePid === null ||
        hostProc.pid !== initialBarePid
      );

      const priorUpgrade = upgrade && health.history.upgradeEvents.findLast((event) =>
        event.fromVersion === upgrade.fromVersion && event.toVersion === upgrade.toVersion
      );
      const upgradeAttempted = priorUpgrade &&
        ['attempting', 'succeeded', 'failed'].includes(priorUpgrade.outcome);
      const blocked = detectInsideAntigravitySession(env);
      const supported = ['darwin', 'win32', 'linux'].includes(platform);
      let blockedReason = null;
      if (blocked) blockedReason = 'INSIDE_ANTIGRAVITY_SESSION';
      else if (!autoRelaunchEnabled) blockedReason = 'AUTO_RELAUNCH_DISABLED';
      else if (!supported) blockedReason = 'UNSUPPORTED_PLATFORM';
      if (upgrade && blockedReason) {
        if (priorUpgrade?.pid !== hostProc.pid || priorUpgrade?.reason !== blockedReason) {
          health.recordUpgrade({ ...upgrade, outcome: 'blocked', reason: blockedReason });
        }
      }
      if (blocked && health?.relaunchFailurePid !== hostProc.pid) {
        health?.recordRelaunch({ ok: false, blocked: true, reason: blockedReason });
      }

      const canAutoRelaunch = (
        !blockedReason &&
        (upgrade ? !upgradeAttempted : isFreshOrNewBare) &&
        !relaunchAttemptedPids.has(hostProc.pid)
      );

      if (canAutoRelaunch) {
        if (backoff?.pid === hostProc.pid && now() < backoff.nextAttemptAt) {
          result = { action: 'cooldown' };
          return result;
        }
        relaunchAttemptedPids.add(hostProc.pid);
        if (upgrade && priorUpgrade?.outcome !== 'deferred') {
          health.recordUpgrade({ ...upgrade, outcome: 'attempting' });
        }
        log(`🔄 检测到新启动的 Antigravity (PID ${hostProc.pid}) 未开启 CDP 调试端口，正在自动补充 --remote-debugging-port=0 重启并注入...`);
        let res;
        try {
          const runningAppPath = hostProc.appPath || appPath;
          const spec = await daemon.collectHostLaunchSpec?.(runningAppPath);
          if (stopped || !daemon.running) {
            result = { action: 'stopped' };
            return result;
          }
          res = await relaunchFn({
            appPath: runningAppPath,
            proxyEnv: spec?.env || {},
            extraArgs: spec?.args || [],
            onlyIfBare: true,
            expectedPid: hostProc.pid,
            enforceCooldown: true,
            stateDir: daemon.stateDir,
            env,
            platform
          });
        } catch (err) {
          res = { ok: false, reason: 'RELAUNCH_ERROR', error: err?.message || String(err) };
        }

        const originalPid = hostProc.pid;
        if (stopped || !daemon.running) {
          result = { action: 'stopped' };
          return result;
        }
        if (res?.relaunched) {
          const next = await inspectAsync();
          if (next.running) {
            hostProc = next;
            if (hostProc.pid) {
              lastObservedHostPid = hostProc.pid;
              lastObservedHostProc = hostProc;
            }
          }
        }
        const relaunchCdp = res?.discovery || (res?.port || res?.targets ? { port: res.port, targets: res.targets } : resolved);
        observe(hostProc, relaunchCdp);
        health?.recordRelaunch(res || { ok: false, reason: 'UNKNOWN' });

        if (res?.ok && Array.isArray(res.targets) && res.targets.length > 0) {
          backoff = null;
          const syncRes = await syncTargets(relaunchCdp, { freshAppStart: true, skipHealthUpdate: true });
          if (upgrade && !stopped && daemon.running) {
            updateHealth();
            healthUpdatedThisTick = true;
            let reason = null;
            if (syncRes.errors.length > 0 || !health.sessions().length) reason = 'INJECTION_ERROR';
            else if (health.fault.code === 'core_anchor_missing') reason = 'CORE_ANCHOR_MISSING';
            health.recordUpgrade({
              ...upgrade, pid: hostProc.pid,
              outcome: reason ? 'failed' : 'succeeded',
              reason
            });
          }
          result = { action: 'relaunched-and-injected', res, syncRes };
          return result;
        }
        if (res?.reason === 'COOLDOWN_ACTIVE' || res?.reason === 'HOST_PROCESS_CHANGED' ||
            res?.reason === 'ALREADY_HAS_DEBUG_SWITCH') {
          relaunchAttemptedPids.delete(originalPid);
          const delay = backoff?.pid === originalPid ? Math.min(20000, backoff.delay * 2) : intervalMs;
          backoff = { pid: originalPid, delay, nextAttemptAt: now() + delay };
          if (upgrade && priorUpgrade?.outcome !== 'deferred') {
            health.recordUpgrade({ ...upgrade, outcome: 'deferred', reason: res.reason });
          }
          result = { action: 'cooldown', res };
          return result;
        }
        backoff = null;
        if (upgrade) {
          health.recordUpgrade({
            ...upgrade, pid: hostProc.pid, outcome: 'failed', reason: res?.reason || 'CDP_ZERO_TARGETS'
          });
        }
        warn(`⚠️ 自动补参重启未完成 (${res?.reason || 'UNKNOWN'}): ${res?.message || res?.error || ''}`);
        result = { action: 'relaunch-failed', res };
        return result;
      }

      warnBareHost(hostProc);
      result = { action: 'bare-warned', pid: hostProc.pid };
      return result;
    } finally {
      busy = false;
      if (!healthUpdatedThisTick) {
        updateHealth();
      }
      currentIntervalMs = computeNextInterval(result);
    }
  }

  function scheduleNext(delayMs) {
    if (stopped || !started) return;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    currentIntervalMs = delayMs;
    timer = setTimeout(() => {
      timer = null;
      if (stopped || !started) return;
      void tick()
        .then((res) => {
          if (!stopped && started) {
            scheduleNext(computeNextInterval(res));
          }
        })
        .catch((err) => {
          warn(err?.message || String(err));
          if (!stopped && started) {
            scheduleNext(intervalMs);
          }
        });
    }, delayMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  }

  function start() {
    stopped = false;
    init();
    if (started) return;
    started = true;
    scheduleNext(intervalMs);
  }

  function stop() {
    stopped = true;
    started = false;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  return {
    init,
    start,
    stop,
    tick,
    syncTargets,
    getState: () => ({
      initialized,
      initialBarePid,
      warnedBarePids: Array.from(warnedBarePids),
      relaunchAttemptedPids: Array.from(relaunchAttemptedPids),
      running: started && !stopped,
      currentIntervalMs
    })
  };
}

module.exports = {
  DEFAULT_INTERVAL_MS,
  STEADY_INTERVAL_MS,
  DEFAULT_FRESH_THRESHOLD_SEC,
  ERROR_LOG_THROTTLE_MS,
  defaultSendSystemNotification,
  createLiveWatchdog
};
