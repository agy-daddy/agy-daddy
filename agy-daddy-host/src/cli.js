#!/usr/bin/env node
// @ts-check
'use strict';

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { spawnSync, spawn } = require('child_process');
const HOST_PKG_VERSION = require('../package.json').version;
const { getStateDir, getHostSettingsPath, isTestMode } = require('./core/paths');
const { resolveActiveCdpTarget, inspectAntigravityHostProcess } = require('./core/cdp');
const { safeReadJsonSync, safeWriteJsonSync } = require('./core/storage');
const { runDoctor, exportDiagnosticBundle } = require('./core/doctor');
const {
  installPlugin,
  installOfficialPlugins,
  linkPlugin,
  enablePlugin,
  disablePlugin,
  grantPluginPermissions,
  rollbackPlugin,
  updatePluginNativeConfig,
  rollbackPluginNativeRules,
  inspectPluginNativeStatus,
  readInstalledIndex,
  readManifestFromDir,
  uninstallPlugin,
  listInstalledPlugins
} = require('./core/installer');
const { AgyDaddyDaemon, DEFAULT_HOST_SETTINGS, normalizeHostSettings, isPidAlive, releaseDaemonLock } = require('./core/daemon');
const {
  installAutoStart,
  removeAutoStart,
  installMacLauncherApp,
  installLauncherApp,
  isolateResidentEnv,
  planAntigravityRestart,
  relaunchAntigravityWithCdp,
  resolveTargetAppPath,
  sanitizeHostAppLaunchEnv,
  checkAndPullGitUpdate
} = require('./core/lifecycle');
const { createLiveWatchdog } = require('./core/live-watchdog');
const { createLauncherController, readLauncherLock, defaultOpenBrowserUrl } = require('./core/launcher');
const { registerStandaloneDiagnostics } = require('./core/diagnostics-page');
const { auditUpstreamsAndBaselines } = require('./core/upstreams');
const { checkUpdates } = require('./core/update-checker');
const { applyUpdates, rollbackUpdate, setPluginPinned } = require('./core/updater');
const { MarketplaceSourceService } = require('./core/marketplace-sources');
const { readAuditLogs, getAuditLogStats } = require('./core/audit-log');
const { readHostLogs } = require('./core/host-logger');
const { createRedactor } = require('./core/redactor');
const { loadUserRedactionRules, addUserRedactionRule, removeUserRedactionRule } = require('./core/redactor-config');
const { installSidecarShell, getSidecarShellStatus, uninstallSidecarShell } = require('./sidecar');
const { runHubCommand } = require('./core/hub-cli');

const BOOLEAN_FLAGS = new Set([
  'json', 'dry-run', 'force', 'yes', 'y', 'help', 'copy', 'once', 'skip-inject', 'skip-cdp', 'reset-token', 'no-open', 'no-auto-relaunch', 'no-tray', 'replace', 'rollback-rules', 'no-native', 'tray', 'launch-app', 'dock-icon', 'no-takeover', 'official', 'check', 'rollback', 'allow-major', 'all', 'off',
  'test', 'disabled', 'clear-token', 'token-stdin', 'up', 'down', 'refresh', 'pii', 'stdin', 'stats', 'attach'
]);

function openBrowserUrl(url) {
  try {
    const spec = process.platform === 'darwin'
      ? { bin: 'open', args: [url] }
      : (process.platform === 'win32'
        ? { bin: 'cmd', args: ['/c', 'start', '', url], windowsHide: true }
        : { bin: 'xdg-open', args: [url] });
    const child = spawn(spec.bin, spec.args, {
      detached: true,
      stdio: 'ignore',
      env: sanitizeHostAppLaunchEnv(process.env),
      windowsHide: Boolean(spec.windowsHide)
    });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

function parseFlags(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 2) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const key = a.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith('--') && !BOOLEAN_FLAGS.has(key)) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (a === '-h') {
      flags.help = true;
    } else if (a === '-y') {
      flags.yes = true;
    } else {
      positional.push(a);
    }
  }
  return { flags, positional };
}

function promptConfirm(questionText) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stderr
    });
    rl.question(questionText, (answer) => {
      rl.close();
      const norm = String(answer || '').trim().toLowerCase();
      resolve(norm === 'y' || norm === 'yes');
    });
  });
}

function parseBoolFlagValue(raw) {
  if (typeof raw === 'boolean') return raw;
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'true' || s === '1' || s === 'yes' || s === 'on') return true;
  if (s === 'false' || s === '0' || s === 'no' || s === 'off') return false;
  throw new Error(`Invalid boolean flag value: ${String(raw)}`);
}

const DEFAULT_STOP_DAEMON_TIMEOUT_MS = 12000;
const DEFAULT_FORCE_KILL_GRACE_MS = 2000;

/**
 * @param {number} pid
 * @param {number} [timeoutMs]
 * @param {{
 *   forceKillOnTimeout?: boolean,
 *   forceKillGraceMs?: number,
 *   isPidAlive?: (pid: number) => boolean,
 *   killProcess?: (pid: number, signal?: NodeJS.Signals | number) => void
 * }} [options]
 */
function stopProcessByPid(pid, timeoutMs = 2500, options = {}) {
  const checkAlive = typeof options.isPidAlive === 'function' ? options.isPidAlive : isPidAlive;
  const killFn = typeof options.killProcess === 'function'
    ? options.killProcess
    : (targetPid, signal) => process.kill(targetPid, signal);
  if (!pid || !checkAlive(pid)) {
    return { ok: true, stopped: false, reason: 'not running' };
  }
  const waitMs = Number.isFinite(Number(timeoutMs)) ? Math.max(50, Number(timeoutMs)) : 2500;
  try {
    killFn(pid, 'SIGTERM');
  } catch {}
  const waitBuf = new Int32Array(new SharedArrayBuffer(4));
  const deadline = Date.now() + waitMs;
  while (checkAlive(pid) && Date.now() < deadline) {
    Atomics.wait(waitBuf, 0, 0, 50);
  }
  let exited = !checkAlive(pid);
  let forcedKill = false;
  if (!exited && options.forceKillOnTimeout) {
    forcedKill = true;
    try {
      killFn(pid, 'SIGKILL');
    } catch {}
    const killGraceMs = Number.isFinite(Number(options.forceKillGraceMs))
      ? Math.max(50, Number(options.forceKillGraceMs))
      : DEFAULT_FORCE_KILL_GRACE_MS;
    const killDeadline = Date.now() + killGraceMs;
    while (checkAlive(pid) && Date.now() < killDeadline) {
      Atomics.wait(waitBuf, 0, 0, 50);
    }
    exited = !checkAlive(pid);
  }
  return { ok: true, stopped: true, pid, exited, forcedKill };
}

function cleanupDaemonRuntimeFiles(stateDir, pid) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  const lockPath = path.join(stateDir, 'daemon.lock');
  const liveSessionPath = path.join(stateDir, '.live-session.json');
  const waitBuf = new Int32Array(new SharedArrayBuffer(4));

  for (let attempt = 0; attempt < 5; attempt++) {
    releaseDaemonLock(lockPath, pid);
    try {
      if (fs.existsSync(liveSessionPath)) {
        const liveData = safeReadJsonSync(liveSessionPath, null, { quarantineCorrupt: false }).data;
        if (!liveData || Number(liveData.pid) === pid) {
          fs.unlinkSync(liveSessionPath);
        }
      }
    } catch {}

    const lockStillOwned = fs.existsSync(lockPath)
      && Number(safeReadJsonSync(lockPath, null, { quarantineCorrupt: false }).data?.pid) === pid;
    const liveStillOwned = fs.existsSync(liveSessionPath)
      && Number(safeReadJsonSync(liveSessionPath, null, { quarantineCorrupt: false }).data?.pid) === pid;
    if (!lockStillOwned && !liveStillOwned) {
      return;
    }
    Atomics.wait(waitBuf, 0, 0, 50);
  }
}

/**
 * @param {string} [stateDir]
 * @param {{
 *   timeoutMs?: number,
 *   forceKillOnTimeout?: boolean,
 *   forceKillGraceMs?: number,
 *   isPidAlive?: (pid: number) => boolean,
 *   killProcess?: (pid: number, signal?: NodeJS.Signals | number) => void
 * }} [options]
 */
function stopRunningDaemon(stateDir = getStateDir(), options = {}) {
  const lockPath = path.join(stateDir, 'daemon.lock');
  const lock = safeReadJsonSync(lockPath, null, { quarantineCorrupt: false }).data;
  const pid = Number(lock?.pid);
  const timeoutMs = Number.isFinite(Number(options.timeoutMs))
    ? Math.max(50, Number(options.timeoutMs))
    : DEFAULT_STOP_DAEMON_TIMEOUT_MS;
  const forceKillOnTimeout = options.forceKillOnTimeout !== false;
  const forceKillGraceMs = Number.isFinite(Number(options.forceKillGraceMs))
    ? Math.max(50, Number(options.forceKillGraceMs))
    : DEFAULT_FORCE_KILL_GRACE_MS;
  const res = stopProcessByPid(pid, timeoutMs, {
    forceKillOnTimeout,
    forceKillGraceMs,
    isPidAlive: options.isPidAlive,
    killProcess: options.killProcess
  });
  if (res.stopped && res.exited) {
    cleanupDaemonRuntimeFiles(stateDir, pid);
  }
  return res;
}

/**
 * @param {{
 *   getWatchdog?: () => ({ stop: () => void } | null),
 *   clearWatchdog?: () => void,
 *   onCleanup?: () => void,
 *   daemon: { stop: () => Promise<any> },
 *   exit?: (code: number) => any
 * }} opts
 */
function createLiveShutdownHandler({ getWatchdog, clearWatchdog, onCleanup, daemon, exit = (code) => process.exit(code) }) {
  let shuttingDown = false;
  return async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const wd = typeof getWatchdog === 'function' ? getWatchdog() : null;
    if (wd) {
      wd.stop();
      if (typeof clearWatchdog === 'function') clearWatchdog();
    }
    if (typeof onCleanup === 'function') {
      try { onCleanup(); } catch {}
    }
    await daemon.stop().catch(() => {});
    exit(0);
  };
}

/**
 * Wires tray management, action handlers, and standalone diagnostics for `live` mode.
 */
async function attachLiveTray(daemon, options = {}) {
  if (!daemon || !daemon.trayManager) {
    return { ok: false, skipped: true, cleanup: () => {} };
  }
  const platform = options.platform || process.platform;
  const env = options.env || process.env;
  const spawnFn = options.spawnFn || spawn;
  const spawnSyncFn = options.spawnSyncFn || spawnSync;
  const openBrowserFn = options.openBrowserFn || defaultOpenBrowserUrl;
  const appPath = options.appPath || daemon.getTargetAppResolution?.()?.targetAppPath || '';

  const launchAction = async () => {
    const targetAppPath = appPath || daemon.getTargetAppResolution?.()?.targetAppPath || '';
    const spec = await daemon.collectHostLaunchSpec(targetAppPath);
    const hostProc = inspectAntigravityHostProcess({ platform, env }) || { running: false, pid: null, hasDebugSwitch: false };
    if (hostProc.running && hostProc.hasDebugSwitch) {
      if (platform === 'darwin' && !isTestMode() && targetAppPath) {
        try {
          spawnSyncFn('open', ['-a', targetAppPath], {
            encoding: 'utf8',
            timeout: 3000,
            stdio: 'ignore',
            env: sanitizeHostAppLaunchEnv(env)
          });
        } catch {}
      }
      const inject = await daemon.injectActiveTargets({ resetCircuitOnLaunch: true });
      return { ok: true, action: 'focused-and-injected', inject };
    }
    if (hostProc.running && !hostProc.hasDebugSwitch) {
      const relaunchRes = await relaunchAntigravityWithCdp({
        appPath: targetAppPath,
        proxyEnv: spec.env,
        extraArgs: spec.args,
        onlyIfBare: true,
        stateDir: daemon.stateDir,
        env,
        platform
      });
      if (relaunchRes?.ok && Array.isArray(relaunchRes.targets) && relaunchRes.targets.length > 0) {
        await daemon.injectActiveTargets({ resetCircuitOnLaunch: true });
      }
      return { ok: Boolean(relaunchRes?.ok), action: 'relaunch-attempted', relaunch: relaunchRes };
    }
    const launchEnv = sanitizeHostAppLaunchEnv(env, spec.env);
    if (platform === 'darwin') {
      const child = spawnFn('open', spec.macOpenArgs, { detached: true, stdio: 'ignore', env: launchEnv });
      child?.unref?.();
    } else if (platform === 'win32') {
      const child = spawnFn(targetAppPath || 'Antigravity.exe', spec.args, { detached: true, stdio: 'ignore', env: launchEnv, windowsHide: false });
      child?.unref?.();
    } else {
      const child = spawnFn(targetAppPath || 'antigravity', spec.args, { detached: true, stdio: 'ignore', env: launchEnv });
      child?.unref?.();
    }
    return { ok: true, action: 'launched' };
  };

  const relaunchAction = async () => {
    const targetAppPath = appPath || daemon.getTargetAppResolution?.()?.targetAppPath || '';
    const spec = await daemon.collectHostLaunchSpec(targetAppPath);
    const relaunchRes = await relaunchAntigravityWithCdp({
      appPath: targetAppPath,
      proxyEnv: spec.env,
      extraArgs: spec.args,
      onlyIfBare: false,
      stateDir: daemon.stateDir,
      env,
      platform
    });
    if (relaunchRes?.ok && Array.isArray(relaunchRes.targets) && relaunchRes.targets.length > 0) {
      await daemon.injectActiveTargets({ resetCircuitOnLaunch: true });
    }
    return { ok: Boolean(relaunchRes?.ok), action: 'relaunch-attempted', relaunch: relaunchRes };
  };

  const openSettingsAction = async () => {
    const res = await daemon.openPluginSettings({ tab: 'plugins' });
    if (res.ok && res.via === 'cdp' && platform === 'darwin' && !isTestMode() && appPath) {
      try {
        spawnSyncFn('open', ['-a', appPath], {
          encoding: 'utf8',
          timeout: 3000,
          stdio: 'ignore',
          env: sanitizeHostAppLaunchEnv(env)
        });
      } catch {}
    } else if (res.ok && res.via === 'web-url' && res.url && !isTestMode()) {
      openBrowserFn(res.url, { env });
    }
    return res;
  };

  const openDiagnosticsAction = async () => {
    if (!daemon.bridge?.port) return { ok: false, reason: 'DAEMON_NOT_STARTED' };
    const url = `http://127.0.0.1:${daemon.bridge.port}/diagnostics`;
    const opened = isTestMode() ? true : Boolean(openBrowserFn(url, { env }));
    return { ok: opened, via: 'diagnostics-url', url };
  };

  daemon.trayManager.managed = true;
  daemon.trayManager.setActionHandlers({
    onLaunchAntigravity: launchAction,
    onRelaunchAntigravity: relaunchAction,
    onOpenDiagnostics: openDiagnosticsAction,
    onOpenPluginSettings: openSettingsAction,
    onCheckUpdates: openSettingsAction,
    onRestartDaemon: () => (typeof options.onRestartDaemon === 'function' ? options.onRestartDaemon() : daemon.options?.onRestartDaemon?.()),
    onQuit: () => (typeof options.onShutdown === 'function' ? options.onShutdown() : daemon.stop()),
    executeCommand: (cmdId, args, opts) => daemon.executeCommand(cmdId, args, opts)
  });

  const unregisterDiagnostics = registerStandaloneDiagnostics(daemon, {
    onRelaunch: relaunchAction
  });

  const hideTrayIcon = Boolean(daemon.getHostSettings()?.hideTrayIcon);
  let trayRes = { ok: true };
  try {
    trayRes = await daemon.trayManager.setVisible(!hideTrayIcon);
    if (trayRes && trayRes.ok === false) {
      daemon.hostLogger?.warn('tray', 'Failed to initialize tray in live mode', {
        hideTrayIcon,
        error: trayRes.error || trayRes.reason || 'UNKNOWN'
      });
    }
  } catch (err) {
    daemon.hostLogger?.error('tray', 'Error initializing tray in live mode', {
      hideTrayIcon,
      error: err?.message || String(err)
    });
    trayRes = { ok: false, error: err?.message || String(err) };
  }

  return {
    ok: trayRes?.ok !== false,
    trayRes,
    cleanup: () => {
      try { unregisterDiagnostics(); } catch {}
    }
  };
}

function readCliHostSettings() {
  const raw = safeReadJsonSync(getHostSettingsPath(), null, { quarantineCorrupt: false }).data;
  return normalizeHostSettings(raw || {}, DEFAULT_HOST_SETTINGS);
}

function readTokenFromCliFlags(flags) {
  if (typeof flags.token === 'string') return flags.token;
  if (typeof flags['token-env'] === 'string' && flags['token-env'].trim()) {
    const envName = flags['token-env'].trim();
    const val = process.env[envName];
    if (!val) {
      throw new Error(`环境变量 ${envName} 为空或未设置`);
    }
    return val;
  }
  if (flags['token-stdin']) {
    return fs.readFileSync(0, 'utf8').trim();
  }
  return undefined;
}

function buildSourcePayloadFromFlags(flags, existingSource = null) {
  const type = typeof flags.type === 'string' ? flags.type.trim().toLowerCase() : existingSource?.type;
  const config = {};
  if (type === 'github') {
    if (flags.repo !== undefined) config.repo = flags.repo;
    if (flags.ref !== undefined) config.ref = flags.ref;
    if (flags.subpath !== undefined) config.subpath = flags.subpath;
    if (flags.mirror !== undefined) config.mirrorUrl = flags.mirror;
  } else if (type === 'npm') {
    if (flags.registry !== undefined) config.registryUrl = flags.registry;
    if (flags.packages !== undefined) {
      config.discoverMode = 'packages';
      config.packages = flags.packages;
    } else if (flags.scope !== undefined || flags.keyword !== undefined) {
      config.discoverMode = 'search';
    }
    if (flags.mode !== undefined) config.discoverMode = flags.mode;
    if (flags.scope !== undefined) config.scope = flags.scope;
    if (flags.keyword !== undefined) config.keyword = flags.keyword;
    if (flags.tag !== undefined) config.distTag = flags.tag;
  } else if (type === 'git') {
    if (flags.repo !== undefined) config.repoUrl = flags.repo;
    if (flags.ref !== undefined) config.ref = flags.ref;
    if (flags.subpath !== undefined) config.subpath = flags.subpath;
    if (flags.auth !== undefined) config.authType = flags.auth;
    if (flags.username !== undefined) config.username = flags.username;
  }

  const token = readTokenFromCliFlags(flags);
  const payload = {
    ...(existingSource ? { id: existingSource.id } : {}),
    ...(type ? { type } : {}),
    ...(typeof flags.name === 'string' ? { name: flags.name } : {}),
    ...(flags.disabled ? { enabled: false } : (flags.enabled !== undefined ? { enabled: parseBoolFlagValue(flags.enabled) } : {})),
    config,
    ...(token !== undefined ? { token } : {}),
    ...(flags['clear-token'] ? { clearToken: true } : {})
  };
  return payload;
}

function formatSourceCliError(err) {
  return {
    ok: false,
    errorCode: err?.code || 'SOURCE_NETWORK_ERROR',
    error: err?.message || String(err),
    ...(err?.fieldErrors ? { fieldErrors: err.fieldErrors } : {})
  };
}

async function runCliApplyWithConfirm(request, cliOpts, flags) {
  const res = await applyUpdates(request, cliOpts);
  if ((res.needsPermissionConfirm || res.needsMajorConfirm) && process.stdin.isTTY && process.stdout.isTTY && !flags.json) {
    const confirmations = Array.isArray(res.confirmations) ? res.confirmations : [];
    for (const item of confirmations) {
      console.error(`⚠️ ${item.displayName || item.pluginId}: ${item.fromVersion} → ${item.toVersion}`);
      if (item.addedPermissions?.length) {
        console.error(`   新增权限: ${item.addedPermissions.join(', ')}`);
      }
      if (item.isMajor) {
        console.error('   注意: 此次为跨 Major 大版本升级');
      }
    }
    const agreed = await promptConfirm('确认继续执行上述更新并授予新增权限? [y/N] ');
    if (!agreed) {
      const cancelled = { ok: false, cancelled: true, confirmations };
      console.log(JSON.stringify(cancelled, null, 2));
      process.exitCode = 1;
      return;
    }
    const grantedMap = {};
    for (const item of confirmations) {
      if (item.pluginId && item.pluginId !== 'host' && Array.isArray(item.addedPermissions) && item.addedPermissions.length > 0) {
        grantedMap[item.pluginId] = item.addedPermissions;
      }
    }
    const retried = await applyUpdates({
      ...request,
      grantedPermissions: { ...(request.grantedPermissions || {}), ...grantedMap },
      allowMajor: true,
      yes: true
    }, cliOpts);
    console.log(JSON.stringify(retried, null, 2));
    if (!retried.ok) process.exitCode = 1;
    return;
  }

  console.log(JSON.stringify(res, null, 2));
  if (res.needsPermissionConfirm || res.needsMajorConfirm) {
    process.exitCode = 2;
    return;
  }
  if (!res.ok) {
    process.exitCode = 1;
  }
}

function isEnCliLocale() {
  const raw = process.env.AGY_DADDY_LOCALE || process.env.AGY_DADDY_LANG || '';
  return /^en(?:-|_|$)/i.test(String(raw).trim());
}

function resolveCliAppPathFlag(flags) {
  if (flags['app-path'] === undefined) return undefined;
  if (flags['app-path'] === true || typeof flags['app-path'] !== 'string' || !flags['app-path'].trim()) {
    throw new Error(isEnCliLocale()
      ? '--app-path cannot be empty; please specify a valid Antigravity client path'
      : '--app-path 参数不能为空，请指定有效的 Antigravity 客户端路径');
  }
  return flags['app-path'];
}

function assertCliTargetAppPath(cliAppPath, flags, stateDir, { allowInvalidSettings = false } = {}) {
  const resolved = resolveTargetAppPath({
    appPath: cliAppPath,
    env: process.env,
    stateDir
  });
  const shouldReject = !resolved.ok && (!allowInvalidSettings || resolved.source === 'cli' || resolved.source === 'env' || cliAppPath !== undefined);
  if (shouldReject) {
    if (flags.json) {
      console.log(JSON.stringify({
        ok: false,
        code: resolved.code || 'INVALID_TARGET_APP_PATH',
        error: resolved.error,
        source: resolved.source,
        targetAppPath: resolved.configuredPath,
        autoDetectedPath: resolved.autoDetectedPath
      }, null, 2));
      process.exitCode = 1;
      return { handledFailure: true, resolved };
    }
    throw new Error(resolved.error);
  }
  return { handledFailure: false, resolved };
}

async function main(argv = process.argv.slice(2)) {
  const { flags, positional } = parseFlags(argv);
  const cmd = (positional[0] || (flags.help ? 'help' : 'status')).toLowerCase();

  if (cmd === 'hub') {
    await runHubCommand(flags, {
      openBrowserUrl,
      once: Boolean(flags.once)
    });
    return;
  }

  if (cmd === 'doctor') {
    const cliAppPath = resolveCliAppPathFlag(flags);
    if (flags.bundle) {
      const outPath = typeof flags.bundle === 'string' ? path.resolve(flags.bundle) : path.resolve(process.cwd(), 'agy-daddy-diagnostic-bundle.json');
      const res = await exportDiagnosticBundle(outPath, { appPath: cliAppPath });
      if (flags.json) console.log(JSON.stringify(res, null, 2));
      else console.log(`✅ 已导出脱敏诊断包: ${outPath}`);
      return;
    }
    const { handledFailure } = assertCliTargetAppPath(cliAppPath, flags, getStateDir(), { allowInvalidSettings: true });
    if (handledFailure) return;
    const report = await runDoctor({ skipCdp: Boolean(flags['skip-cdp']), appPath: cliAppPath });
    const { daemon, antigravity, cdp, injection, plugins, fault } = report.hostHealth;
    if (flags.json) {
      console.log(JSON.stringify(report.hostHealth, null, 2));
    } else {
      console.log(`Agy-Daddy Host v${report.hostApiVersion}`);
      console.log(`- 运行时: ${report.runtime.ok ? `${report.runtime.runtime} (${report.runtime.source}, Node ${report.runtime.nodeVersion})` : '❌ 未找到可用运行时'}`);
      console.log(isEnCliLocale()
        ? `- Target client: ${report.targetAppPath || 'not detected'} (source: ${report.targetAppPathSource}${report.targetAppPathError ? `, error: ${report.targetAppPathError}` : ''})`
        : `- 目标客户端: ${report.targetAppPath || '未探测到'} (来源: ${report.targetAppPathSource}${report.targetAppPathError ? `, 异常: ${report.targetAppPathError}` : ''})`);
      console.log(`- Daemon: PID ${daemon.pid ?? '—'}, Bridge ${daemon.bridgePort ?? '—'}, 已运行 ${daemon.uptimeMs} ms, 会话变量 ${daemon.inheritedSessionVars.join(', ') || '无'}, 污染 ${daemon.hasSessionEnvPollution ? '是' : '否'}`);
      console.log(`- Antigravity: ${antigravity.version ?? '未知版本'}, PID ${antigravity.pid ?? '—'}, 调试参数 ${antigravity.hasDebugSwitch ? '有' : '无'}, 上次注入 ${antigravity.lastInjectedVersion ?? '—'}`);
      if (antigravity.lastRelaunch.status) console.log(`  补参 ${antigravity.lastRelaunch.status} ${antigravity.lastRelaunch.reason || ''}`);
      for (const event of antigravity.upgradeEvents) {
        console.log(`  ${event.at} ${event.fromVersion} → ${event.toVersion} (PID ${event.pid}) ${event.outcome} ${event.reason || ''}`);
      }
      console.log(`- CDP: 端口 ${cdp.port ?? '—'}, 已探测 ${cdp.portsTried.join(', ') || '无'}, 可达 ${cdp.reachable ? '是' : '否'}, 匹配 ${cdp.targets.matched.length}，过滤 ${cdp.targets.filtered.length}`);
      for (const target of [...cdp.targets.matched, ...cdp.targets.filtered]) {
        console.log(`  ${target.url ?? '—'}${target.filterReason ? ` [${target.filterReason}]` : ''}`);
      }
      const anchorInfo = injection.anchors || {};
      const anchorLine = Number.isFinite(anchorInfo.alwaysTotal)
        ? `常驻锚点 ${anchorInfo.alwaysHealthyCount ?? 0}/${anchorInfo.alwaysTotal}, 按需视图 ${anchorInfo.onDemandActiveCount ?? 0}/${anchorInfo.onDemandTotal ?? 0} (总命中 ${anchorInfo.healthyCount ?? 0}/${anchorInfo.total ?? 0})`
        : `锚点 ${anchorInfo.healthyCount ?? 0}/${anchorInfo.total ?? 0}`;
      console.log(`- 注入: ${injection.injectedCount} 个窗口, 探活 ${injection.probeSource}, ${anchorLine}`);
      if (injection.lastInjectError) console.log(`  ${injection.lastInjectError}`);
      for (const anchor of injection.anchors.items) {
        const tag = anchor.presence === 'on-demand' ? '[按需]' : '[常驻]';
        const stateText = anchor.matchedSelector || (anchor.status === 'inactive' ? 'INACTIVE (按需未打开)' : 'MISSING');
        console.log(`  ${tag} ${anchor.name} ${stateText}${anchor.affectedPlugins.length ? ` (${anchor.affectedPlugins.join(', ')})` : ''}`);
      }
      const mountedTotal = plugins.filter((p) => (typeof p.mounted === 'boolean' ? p.mounted : Boolean(p.rendererMounted))).length;
      console.log(`- 插件: ${plugins.length} 个 (已挂载 ${mountedTotal}/${plugins.length})`);
      for (const plugin of plugins) {
        const isMounted = typeof plugin.mounted === 'boolean' ? plugin.mounted : Boolean(plugin.rendererMounted);
        const mountText = isMounted
          ? (plugin.hasRenderer === false ? '已挂载(仅后端)' : '已挂载')
          : '未挂载';
        console.log(`  ${plugin.name} (${plugin.id}) ${plugin.nodeState}, 状态 ${mountText}`);
        if (plugin.lastErrorStack || plugin.lastError) console.log(`  ${plugin.lastErrorStack || plugin.lastError}`);
      }
      if (report.launchAgent?.applicable && report.launchAgent?.exists) {
        if (report.launchAgent.needsUpdate) {
          console.log(`⚠️ LaunchAgent: 检测到旧版 plist 缺少 AGY_DADDY_LAUNCHD=1 (${report.launchAgent.filePath})，请运行 ${report.launchAgent.recommendation || 'agy-daddy auto-on'} 更新`);
        } else {
          console.log(`- LaunchAgent: ${report.launchAgent.label} (AGY_DADDY_LAUNCHD=1 已配置)`);
        }
      }
      if (fault.active) console.log(`- 故障: ${fault.code} — ${fault.reason} (${fault.durationMs} ms)`);
    }
    return;
  }

  if (cmd === 'status') {
    const cliAppPath = resolveCliAppPathFlag(flags);
    const report = await runDoctor({ skipCdp: Boolean(flags['skip-cdp']), appPath: cliAppPath });
    console.log(JSON.stringify({
      ok: true,
      hostApiVersion: report.hostApiVersion,
      targetAppPath: report.targetAppPath,
      targetAppPathSource: report.targetAppPathSource,
      runtime: {
        source: report.runtime.source,
        nodeVersion: report.runtime.nodeVersion,
        isElectron: report.runtime.isElectron
      },
      daemon: report.daemon,
      antigravity: report.antigravity,
      plugins: report.plugins
    }, null, 2));
    return;
  }

  if (cmd === 'stop') {
    const res = stopRunningDaemon();
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === 'restart') {
    const cliAppPath = resolveCliAppPathFlag(flags);
    const { handledFailure, resolved } = assertCliTargetAppPath(cliAppPath, flags, getStateDir());
    if (handledFailure) return;
    const plan = planAntigravityRestart({ allowSelfTerminate: Boolean(flags.force), appPath: resolved.targetAppPath });
    if (flags['dry-run'] || isTestMode()) {
      console.log(JSON.stringify({ ...plan, dryRun: Boolean(flags['dry-run']) }, null, 2));
      if (!plan.ok) process.exitCode = 1;
      return;
    }
    if (!plan.ok) {
      console.log(JSON.stringify(plan, null, 2));
      process.exitCode = 1;
      return;
    }
    const res = await relaunchAntigravityWithCdp({ allowSelfTerminate: Boolean(flags.force), appPath: resolved.targetAppPath });
    if (flags.json) {
      console.log(JSON.stringify(res, null, 2));
    } else if (res.ok) {
      console.log(`✅ 已带调试端口重启 Antigravity (CDP :${res.port || '?'}, 目标 ${res.targetsCount || 0} 个)`);
    } else {
      console.error(`❌ 重启失败 (${res.reason || 'UNKNOWN'}): ${res.message || res.error || ''}`);
    }
    if (!res.ok) process.exitCode = 1;
    return;
  }

  if (cmd === 'audit') {
    const sub = (positional[1] || 'list').toLowerCase();
    if (sub === 'stats' || flags.stats) {
      const stats = getAuditLogStats();
      if (flags.json) {
        console.log(JSON.stringify(stats, null, 2));
      } else {
        console.log(`审计日志: ${stats.logPath}`);
        console.log(`- 文件数: ${stats.fileCount} (上限 ${stats.maxFiles + 1} 个 × ${stats.maxFileBytes} bytes), 总大小: ${stats.totalBytes} bytes, 总记录: ${stats.totalEntries}`);
        console.log(`- 按结果: ${JSON.stringify(stats.countsByOutcome)}`);
        console.log(`- 按分类: ${JSON.stringify(stats.countsByCategory)}`);
        console.log(`- 按插件: ${JSON.stringify(stats.countsByPlugin)}`);
      }
      return;
    }
    const queryRes = readAuditLogs({
      pluginId: typeof flags.plugin === 'string' ? flags.plugin : undefined,
      capability: typeof flags.capability === 'string' ? flags.capability : undefined,
      category: typeof flags.category === 'string' ? flags.category : undefined,
      outcome: typeof flags.outcome === 'string' ? flags.outcome : undefined,
      action: typeof flags.action === 'string' ? flags.action : undefined,
      since: typeof flags.since === 'string' ? flags.since : undefined,
      until: typeof flags.until === 'string' ? flags.until : undefined,
      limit: flags.limit !== undefined ? Number(flags.limit) : 50,
      offset: flags.offset !== undefined ? Number(flags.offset) : 0
    });
    if (flags.json) {
      console.log(JSON.stringify(queryRes, null, 2));
    } else if (queryRes.items.length === 0) {
      console.log(`暂无匹配的审计记录 (${queryRes.logPath})`);
    } else {
      console.log(`审计记录 (${queryRes.items.length}/${queryRes.total}) — ${queryRes.logPath}`);
      for (const item of queryRes.items) {
        const statusPart = item.statusCode ? ` [${item.statusCode}]` : '';
        const errPart = item.errorCode ? ` (${item.errorCode})` : '';
        console.log(`  ${item.timestamp} | ${item.pluginId} (${item.trustLevel}) | ${item.capability} | ${item.action} | ${item.outcome}${statusPart}${errPart} | ${item.target}`);
      }
    }
    return;
  }

  if (cmd === 'logs') {
    const res = readHostLogs({
      limit: flags.limit !== undefined ? Number(flags.limit) : 50,
      level: typeof flags.level === 'string' ? flags.level : undefined,
      source: typeof flags.source === 'string' ? flags.source : undefined
    });
    if (flags.json) {
      console.log(JSON.stringify(res, null, 2));
    } else if (res.lines.length === 0) {
      console.log(`暂无宿主日志 (${res.logPath})`);
    } else {
      for (const line of res.lines) {
        console.log(line);
      }
    }
    return;
  }

  if (cmd === 'redact') {
    const sub = (positional[1] || '').toLowerCase();
    if (sub === 'rules') {
      const action = (positional[2] || 'list').toLowerCase();
      if (action === 'add') {
        if (typeof flags.id !== 'string' || typeof flags.pattern !== 'string') {
          throw new Error('Usage: agy-daddy redact rules add --id <id> --pattern <regex> [--flags g] [--category secret|pii|custom] [--confidence high|medium|low] [--redact-group <n>]');
        }
        const res = addUserRedactionRule({
          id: flags.id,
          pattern: flags.pattern,
          flags: typeof flags.flags === 'string' ? flags.flags : 'g',
          category: typeof flags.category === 'string' ? flags.category : 'secret',
          confidence: typeof flags.confidence === 'string' ? flags.confidence : 'medium',
          redactGroup: flags['redact-group'] !== undefined ? Number(flags['redact-group']) : 0,
          description: typeof flags.description === 'string' ? flags.description : ''
        });
        console.log(JSON.stringify(res, null, 2));
        return;
      }
      if (action === 'remove') {
        const targetId = positional[3] || flags.id;
        if (!targetId) throw new Error('Usage: agy-daddy redact rules remove <ruleId>');
        const res = removeUserRedactionRule(targetId);
        console.log(JSON.stringify(res, null, 2));
        return;
      }
      const userRules = loadUserRedactionRules();
      const redactor = createRedactor({ rules: userRules });
      const rules = redactor.listRules({ includePii: Boolean(flags.pii) });
      console.log(JSON.stringify({ ok: true, count: rules.length, rules }, null, 2));
      return;
    }

    const inputText = flags.stdin
      ? fs.readFileSync(0, 'utf8')
      : positional.slice(1).join(' ');
    const redactor = createRedactor({ rules: loadUserRedactionRules() });
    const opts = {
      includePii: Boolean(flags.pii),
      mode: typeof flags.mode === 'string' ? flags.mode : 'placeholder'
    };
    const matches = redactor.detect(inputText, opts);
    const redacted = redactor.redact(inputText, opts);
    if (flags.json) {
      console.log(JSON.stringify({ ok: true, hitCount: matches.length, matches, redacted }, null, 2));
    } else {
      console.log(redacted);
    }
    return;
  }

  if (cmd === 'auto-on') {
    const dryRun = Boolean(flags['dry-run']);
    const res = installAutoStart({
      dryRun,
      targetDir: typeof flags.dir === 'string' ? flags.dir : undefined,
      onBeforeBootstrap: dryRun ? undefined : () => stopRunningDaemon()
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === 'auto-off') {
    const stopped = flags['dry-run'] ? { stopped: false, dryRun: true } : stopRunningDaemon();
    const removed = removeAutoStart({
      dryRun: Boolean(flags['dry-run']),
      targetDir: typeof flags.dir === 'string' ? flags.dir : undefined
    });
    console.log(JSON.stringify({ ok: true, daemon: stopped, autostart: removed }, null, 2));
    return;
  }

  if (cmd === 'install-launcher') {
    const res = installLauncherApp({
      dryRun: Boolean(flags['dry-run']),
      targetDir: typeof flags.dir === 'string' ? flags.dir : undefined,
      platform: typeof flags.platform === 'string' ? flags.platform : undefined,
      dockIcon: Boolean(flags['dock-icon']),
      launchApp: Boolean(flags['launch-app'])
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === 'launcher') {
    isolateResidentEnv();
    const stateDir = getStateDir();
    const cliAppPath = resolveCliAppPathFlag(flags);
    const { handledFailure } = assertCliTargetAppPath(cliAppPath, flags, stateDir);
    if (handledFailure) return;
    if (!flags.once) {
      const existingLauncher = readLauncherLock(stateDir);
      if (existingLauncher.running && existingLauncher.pid && existingLauncher.pid !== process.pid) {
        if (!flags.replace) {
          const info = {
            ok: true,
            alreadyRunning: true,
            hasTray: true,
            pid: existingLauncher.pid,
            port: existingLauncher.lock?.port || null
          };
          if (flags.json) {
            console.log(JSON.stringify(info, null, 2));
          } else {
            console.log(`✅ Agy-Daddy Launcher 已在通知栏运行中 (PID ${info.pid})`);
          }
          return;
        }
        const stopLauncherRes = stopProcessByPid(existingLauncher.pid, 5000, { forceKillOnTimeout: true });
        if (stopLauncherRes.stopped && !stopLauncherRes.exited) {
          throw new Error(`停止旧 Agy-Daddy Launcher (PID ${stopLauncherRes.pid}) 超时，请先退出后再试`);
        }
      }
    }

    if (flags.replace || (!flags['no-takeover'] && !flags.once)) {
      const daemonLockPath = path.join(stateDir, 'daemon.lock');
      const daemonLock = safeReadJsonSync(daemonLockPath, null, { quarantineCorrupt: false }).data;
      const daemonPid = Number(daemonLock?.pid);
      if (daemonPid && daemonPid !== process.pid && isPidAlive(daemonPid)) {
        if (!flags.json && !flags.replace) {
          console.log(`🔄 检测到后台无托盘守护进程 (PID ${daemonPid})，正在平滑接管至 Agy-Daddy Launcher 托盘模式...`);
        }
        const stopRes = stopRunningDaemon(stateDir);
        if (stopRes.stopped && !stopRes.exited) {
          throw new Error(`停止旧守护进程 (PID ${stopRes.pid}) 超时，请先手动停止后再试`);
        }
      }
    }

    const controller = createLauncherController({
      stateDir,
      ...(cliAppPath ? { appPath: cliAppPath } : {}),
      skipInject: Boolean(flags['skip-inject']),
      autoRelaunch: !flags['no-auto-relaunch'],
      launchAppOnStart: Boolean(flags['launch-app']),
      silent: Boolean(flags.json),
      json: Boolean(flags.json),
      headless: Boolean(flags.once || isTestMode()),
      exitProcess: !flags.once && !isTestMode()
    });
    const summary = await controller.start();
    if (flags.json) {
      console.log(JSON.stringify(summary, null, 2));
    } else {
      console.log(`✅ Agy-Daddy Launcher 已启动 (Bridge :${summary.port}, 插件 ${summary.activePlugins.length} 个, 托盘菜单项 ${'trayItems' in summary ? summary.trayItems : 0} 个)`);
    }
    if (flags.once) {
      await controller.stop();
      return;
    }
    const shutdown = async () => {
      await controller.quit();
    };
    process.on('SIGTERM', () => { void shutdown(); });
    process.on('SIGINT', () => { void shutdown(); });
    return;
  }

  if (cmd === 'remote') {
    const cfgPath = path.join(getStateDir(), 'plugins-data', 'agy-daddy.remote', 'remote-config.json');
    const cfg = safeReadJsonSync(cfgPath, {
      port: 18765,
      allowRemoteWrite: false,
      channels: { loopback: true, lan: false, tailscale: false, bonjour: false, cloudflare: false }
    }).data || {};
    if (flags['reset-token']) {
      cfg.token = require('node:crypto').randomBytes(24).toString('hex');
      cfg.updatedAt = new Date().toISOString();
      safeWriteJsonSync(cfgPath, cfg);
    }
    const localUrl = `http://127.0.0.1:${cfg.port || 18765}/${cfg.token ? `?t=${cfg.token}` : ''}`;
    console.log(JSON.stringify({
      ok: true,
      url: localUrl,
      allowRemoteWrite: cfg.allowRemoteWrite === true,
      channels: cfg.channels || {},
      tokenRotated: Boolean(flags['reset-token'])
    }, null, 2));
    return;
  }

  if (cmd === 'web') {
    const cfgPath = path.join(getStateDir(), 'plugins-data', 'agy-daddy.web', 'web-config.json');
    const existed = fs.existsSync(cfgPath);
    const cfg = safeReadJsonSync(cfgPath, {}, { quarantineCorrupt: false }).data || {};
    const tokenRotated = Boolean(flags['reset-token']);
    let dirty = !existed;

    if (tokenRotated || typeof cfg.token !== 'string' || !cfg.token.trim()) {
      cfg.token = require('node:crypto').randomBytes(24).toString('hex');
      dirty = true;
    }

    let port = Number.isInteger(cfg.port) && cfg.port >= 1 && cfg.port <= 65535 ? cfg.port : 18767;
    if (flags.port !== undefined) {
      if (flags.port === true || !/^\d+$/.test(String(flags.port).trim())) {
        throw new Error(`Invalid port: ${String(flags.port)}`);
      }
      const parsedPort = Number(flags.port);
      if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
        throw new Error(`Port out of range (1-65535): ${parsedPort}`);
      }
      if (cfg.port !== parsedPort) {
        dirty = true;
      }
      port = parsedPort;
    }

    if (cfg.port !== port) {
      cfg.port = port;
      dirty = true;
    }
    if (dirty) {
      cfg.updatedAt = new Date().toISOString();
      safeWriteJsonSync(cfgPath, cfg);
    }

    const url = `http://127.0.0.1:${port}/?token=${cfg.token}`;
    const shouldOpen = !flags['no-open'] && !isTestMode();
    const opened = shouldOpen ? openBrowserUrl(url) : false;

    console.log(JSON.stringify({
      ok: true,
      url,
      port,
      opened,
      tokenRotated,
      configPath: cfgPath
    }, null, 2));
    return;
  }

  if (cmd === 'update') {
    if (typeof flags.repo === 'string') {
      const res = checkAndPullGitUpdate(flags.repo, { dryRun: Boolean(flags['dry-run']) });
      console.log(JSON.stringify(res, null, 2));
      if (!res.ok) process.exitCode = 1;
      return;
    }
    const hostSettings = readCliHostSettings();
    const registryUrl = typeof flags.registry === 'string' ? flags.registry : undefined;
    const channel = typeof flags.channel === 'string' ? flags.channel : undefined;
    const sourcePreference = typeof flags.source === 'string' ? flags.source : undefined;
    const target = typeof flags.target === 'string' ? flags.target : 'all';

    if (flags.rollback) {
      const rbTarget = typeof flags.target === 'string' ? flags.target : 'host';
      const rbRes = await rollbackUpdate({ target: rbTarget, trigger: 'cli' }, { hostSettings });
      console.log(JSON.stringify(rbRes, null, 2));
      if (!rbRes.ok) process.exitCode = 1;
      return;
    }

    if (flags.check) {
      const chkRes = await checkUpdates({
        targets: target,
        channel,
        sourcePreference,
        npmRegistryUrl: registryUrl,
        hostSettings,
        forceRefresh: true,
        ignoreDebounce: true,
        trigger: 'cli'
      });
      console.log(JSON.stringify(chkRes, null, 2));
      if (!chkRes.ok) process.exitCode = 1;
      return;
    }

    const grantedPermissionsList = typeof flags.grant === 'string'
      ? flags.grant.split(',').map((s) => s.trim()).filter(Boolean)
      : [];
    await runCliApplyWithConfirm(
      {
        targets: target,
        channel,
        sourcePreference,
        npmRegistryUrl: registryUrl,
        grantedPermissionsList,
        allowMajor: Boolean(flags['allow-major'] || flags.yes || flags.y),
        dryRun: Boolean(flags['dry-run']),
        yes: Boolean(flags.yes || flags.y),
        trigger: 'cli'
      },
      { hostSettings },
      flags
    );
    return;
  }

  if (cmd === 'upstreams') {
    const report = auditUpstreamsAndBaselines({
      hostRoot: path.resolve(__dirname, '..'),
      workspaceRoot: typeof flags.workspace === 'string' ? flags.workspace : undefined
    });
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  if (cmd === 'run') {
    const commandId = positional[1];
    if (!commandId) throw new Error('Usage: agy-daddy run <commandId>');
    const installed = listInstalledPlugins();
    let matched = null;
    for (const p of installed) {
      const mPath = path.join(p.installPath, 'agy-plugin.json');
      if (!fs.existsSync(mPath)) continue;
      try {
        const man = JSON.parse(fs.readFileSync(mPath, 'utf8'));
        const cmds = Array.isArray(man?.contributes?.commands) ? man.contributes.commands : [];
        const found = cmds.find((c) => c.id === commandId);
        if (found) {
          matched = { pluginId: p.id, command: found };
          break;
        }
      } catch {}
    }
    if (!matched) {
      console.log(JSON.stringify({ ok: false, error: 'COMMAND_NOT_FOUND', commandId }, null, 2));
      process.exitCode = 1;
      return;
    }
    console.log(JSON.stringify({ ok: true, commandId, ...matched }, null, 2));
    return;
  }

  if (cmd === 'plugin') {
    const sub = (positional[1] || 'list').toLowerCase();
    const target = positional[2];
    const grantedPermissions = typeof flags.grant === 'string'
      ? flags.grant.split(',').map((s) => s.trim()).filter(Boolean)
      : [];

    if (sub === 'list') {
      console.log(JSON.stringify({ ok: true, plugins: listInstalledPlugins() }, null, 2));
      return;
    }
    if (sub === 'audit') {
      const items = listInstalledPlugins().map((p) => {
        let manifest = null;
        try { manifest = JSON.parse(fs.readFileSync(path.join(p.installPath, 'agy-plugin.json'), 'utf8')); } catch {}
        return {
          id: p.id,
          trustLevel: p.trustLevel,
          world: manifest?.world || 'isolated',
          permissions: manifest?.permissions || [],
          native: Boolean(manifest?.contributes?.native)
        };
      });
      console.log(JSON.stringify({ ok: true, count: items.length, audit: items }, null, 2));
      return;
    }
    if (sub === 'install') {
      const hostSettings = readCliHostSettings();
      let registryUrl = typeof flags.registry === 'string' ? flags.registry : undefined;
      if (flags.official || target === '--official' || target === 'official') {
        const res = await installOfficialPlugins({
          tag: typeof flags.tag === 'string' ? flags.tag : undefined,
          npmRegistryUrl: registryUrl || hostSettings.npmRegistryUrl || undefined,
          copy: Boolean(flags.copy),
          all: Boolean(flags.all),
          defaultNativeEnabled: flags['no-native'] ? false : undefined
        });
        console.log(JSON.stringify(res, null, 2));
        if (!flags.json && !flags.all && res.hint) {
          console.error(`ℹ️ ${res.hint}`);
        }
        if (!res.ok) process.exitCode = 1;
        return;
      }
      if (!target) throw new Error('Usage: agy-daddy plugin install <name|github:...|npm:...|local:...> [--source <sourceId>] | --official [--all]');

      let installTarget = target;
      const installOpts = {
        trustLevel: flags.trust,
        grantedPermissions,
        npmRegistryUrl: registryUrl || hostSettings.npmRegistryUrl || undefined,
        copy: Boolean(flags.copy),
        defaultNativeEnabled: flags['no-native'] ? false : undefined,
        confirmCrossSourceReplace: Boolean(flags.yes || flags.y || flags.force)
      };

      const sourceId = typeof flags.source === 'string' ? flags.source.trim() : '';
      if (sourceId) {
        const svc = new MarketplaceSourceService();
        let srcCtx;
        try {
          srcCtx = svc.resolveInstallContext(sourceId, target);
        } catch (err) {
          if (err?.code === 'SOURCE_TARGET_NOT_FOUND') {
            await svc.refreshCatalog({ sourceId, forceRefresh: true }).catch(() => {});
            srcCtx = svc.resolveInstallContext(sourceId, target);
          } else {
            throw err;
          }
        }
        installTarget = srcCtx.spec;
        installOpts.marketplaceSourceId = srcCtx.marketplaceSourceId;
        installOpts.marketplaceSourceType = srcCtx.marketplaceSourceType;
        installOpts.toSourceName = srcCtx.source?.name || sourceId;
        if (srcCtx.trustLevel) installOpts.trustLevel = srcCtx.trustLevel;
        if (srcCtx.npmRegistryUrl) installOpts.npmRegistryUrl = srcCtx.npmRegistryUrl;
        if (srcCtx.npmAuthToken) installOpts.npmAuthToken = srcCtx.npmAuthToken;
        if (srcCtx.gitRef) installOpts.gitRef = srcCtx.gitRef;
        if (srcCtx.gitMirrorUrl) installOpts.gitMirrorUrl = srcCtx.gitMirrorUrl;
        if (srcCtx.gitEnv) installOpts.gitEnv = srcCtx.gitEnv;
        if (srcCtx.subpath) installOpts.subpath = srcCtx.subpath;
      }

      let res;
      try {
        res = await installPlugin(installTarget, installOpts);
      } catch (err) {
        if (err?.code === 'CROSS_SOURCE_REPLACE_CONFIRM') {
          if (process.stdin.isTTY && process.stdout.isTTY && !flags.json) {
            const agreed = await promptConfirm(`${err.message} [y/N] `);
            if (agreed) {
              res = await installPlugin(installTarget, { ...installOpts, confirmCrossSourceReplace: true });
            } else {
              console.log(JSON.stringify({ ok: false, cancelled: true, errorCode: err.code, conflict: err.conflict }, null, 2));
              process.exitCode = 1;
              return;
            }
          } else {
            console.log(JSON.stringify({
              ok: false,
              errorCode: 'CROSS_SOURCE_REPLACE_CONFIRM',
              needsCrossSourceConfirm: true,
              error: err.message,
              conflict: err.conflict
            }, null, 2));
            process.exitCode = 1;
            return;
          }
        } else if (err?.code === 'SOURCE_RESERVED_ID_CONFLICT' || err?.code === 'SOURCE_UNSAFE_INPUT' || err?.code === 'PERMISSION_CONFIRMATION_REQUIRED') {
          console.log(JSON.stringify({
            ok: false,
            errorCode: err.code,
            error: err.message,
            ...(err.trustPolicy ? { trustPolicy: err.trustPolicy } : {})
          }, null, 2));
          process.exitCode = 1;
          return;
        } else {
          throw err;
        }
      }
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    if (sub === 'link') {
      if (!target) throw new Error('Usage: agy-daddy plugin link <localPath>');
      const res = await linkPlugin(target, { trustLevel: flags.trust || 'T2', grantedPermissions });
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    if (sub === 'enable') {
      if (!target) throw new Error('Usage: agy-daddy plugin enable <pluginId> [--grant <perm1,perm2>]');
      const grantedPermissions = typeof flags.grant === 'string'
        ? flags.grant.split(',').map((s) => s.trim()).filter(Boolean)
        : [];
      let grantResult = null;
      if (grantedPermissions.length > 0) {
        try {
          grantResult = grantPluginPermissions(target, grantedPermissions);
        } catch (err) {
          if (err?.code === 'PERMISSION_DENIED') {
            console.log(JSON.stringify({
              ok: false,
              errorCode: err.code,
              error: err.message,
              ...(err.trustPolicy ? { trustPolicy: err.trustPolicy } : {})
            }, null, 2));
            process.exitCode = 1;
            return;
          }
          throw err;
        }
      }
      console.log(JSON.stringify({
        ok: true,
        plugin: enablePlugin(target),
        ...(grantResult ? { trustPolicy: grantResult.trustPolicy } : {})
      }, null, 2));
      return;
    }
    if (sub === 'disable') {
      if (!target) throw new Error('Usage: agy-daddy plugin disable <pluginId>');
      console.log(JSON.stringify({ ok: true, plugin: disablePlugin(target) }, null, 2));
      return;
    }
    if (sub === 'rollback') {
      if (!target) throw new Error('Usage: agy-daddy plugin rollback <pluginId>');
      const rbRes = await rollbackUpdate({ target, trigger: 'cli' }, { hostSettings: readCliHostSettings() });
      console.log(JSON.stringify(rbRes, null, 2));
      if (!rbRes.ok) process.exitCode = 1;
      return;
    }
    if (sub === 'check') {
      const hostSettings = readCliHostSettings();
      const chkRes = await checkUpdates({
        targets: target || 'plugins',
        channel: typeof flags.channel === 'string' ? flags.channel : undefined,
        sourcePreference: typeof flags.source === 'string' ? flags.source : undefined,
        npmRegistryUrl: typeof flags.registry === 'string' ? flags.registry : undefined,
        hostSettings,
        forceRefresh: true,
        ignoreDebounce: true,
        trigger: 'cli'
      });
      console.log(JSON.stringify(chkRes, null, 2));
      if (!chkRes.ok) process.exitCode = 1;
      return;
    }
    if (sub === 'update') {
      const hostSettings = readCliHostSettings();
      const targets = flags.all || !target ? 'plugins' : target;
      await runCliApplyWithConfirm(
        {
          targets,
          channel: typeof flags.channel === 'string' ? flags.channel : undefined,
          sourcePreference: typeof flags.source === 'string' ? flags.source : undefined,
          npmRegistryUrl: typeof flags.registry === 'string' ? flags.registry : undefined,
          grantedPermissionsList: grantedPermissions,
          allowMajor: Boolean(flags['allow-major'] || flags.yes || flags.y),
          dryRun: Boolean(flags['dry-run']),
          yes: Boolean(flags.yes || flags.y),
          trigger: 'cli'
        },
        { hostSettings },
        flags
      );
      return;
    }
    if (sub === 'pin') {
      if (!target) throw new Error('Usage: agy-daddy plugin pin <pluginId> [--off]');
      const pinRes = setPluginPinned(target, !Boolean(flags.off));
      console.log(JSON.stringify(pinRes, null, 2));
      return;
    }
    if (sub === 'native') {
      if (!target) throw new Error('Usage: agy-daddy plugin native <pluginId> [--rules=true|false] [--skills=...] [--mcp=...] [--hooks=...] [--rollback-rules]');
      if (flags['rollback-rules']) {
        const rbRes = rollbackPluginNativeRules(target, {
          backupId: typeof flags.backup === 'string' ? flags.backup : undefined
        });
        console.log(JSON.stringify(rbRes, null, 2));
        if (!rbRes.ok) process.exitCode = 1;
        return;
      }
      const patch = {};
      for (const kind of ['rules', 'skills', 'mcp', 'hooks']) {
        if (flags[kind] !== undefined) {
          patch[kind] = parseBoolFlagValue(flags[kind]);
        }
      }
      if (Object.keys(patch).length > 0) {
        const updRes = updatePluginNativeConfig(target, patch);
        console.log(JSON.stringify(updRes, null, 2));
        if (!updRes.ok) process.exitCode = 1;
        return;
      }
      const idx = readInstalledIndex();
      const rec = idx.plugins?.[target];
      if (!rec) throw new Error(`Plugin not installed: ${target}`);
      let manifest = null;
      if (rec.installPath && fs.existsSync(rec.installPath)) {
        try { manifest = readManifestFromDir(rec.installPath); } catch {}
      }
      const status = inspectPluginNativeStatus(target, manifest, {
        pluginDir: rec.installPath,
        nativeConfig: rec.nativeConfig
      });
      console.log(JSON.stringify({ ok: true, id: target, nativeInfo: status }, null, 2));
      return;
    }
    if (sub === 'fs-grants' || sub === 'write-grants') {
      const grantAction = String(positional[2] || 'list').toLowerCase();
      const pluginId = String(positional[3] || '').trim();
      const dirArg = positional[4] ? String(positional[4]).trim() : '';
      const rawAccess = flags.read === true
        ? 'read'
        : (typeof flags.access === 'string' && flags.access.trim()
          ? flags.access.trim().toLowerCase()
          : (grantAction === 'remove' || grantAction === 'rm' || grantAction === 'clear' ? 'all' : 'write'));
      const access = rawAccess === 'read' || rawAccess === 'write' || rawAccess === 'all' ? rawAccess : 'write';
      if (!pluginId) {
        throw new Error('Usage: agy-daddy plugin fs-grants <list|add|remove|clear> <pluginId> [dirPath] [--access read|write|all]');
      }
      const daemonHelper = new AgyDaddyDaemon({
        stateDir: getStateDir(),
        workspaceRoot: typeof flags.workspace === 'string' ? flags.workspace : undefined
      });
      if (grantAction === 'list' || grantAction === 'get') {
        const grants = daemonHelper.getPluginFsGrants(pluginId);
        console.log(JSON.stringify({
          ok: true,
          pluginId,
          paths: grants.writePaths,
          readPaths: grants.readPaths,
          writePaths: grants.writePaths,
          autoGrantNewWorkspaces: daemonHelper.getPluginFsGrantPolicy(pluginId).autoGrantNewWorkspaces,
          knownWorkspaceRoots: daemonHelper.getKnownWorkspaceRoots()
        }, null, 2));
        return;
      }
      if (grantAction === 'grant-all' || grantAction === 'grant-all-known') {
        const res = await daemonHelper.grantAllKnownWorkspaces(pluginId, { reloadIfActive: false });
        console.log(JSON.stringify({ ...res, pluginId }, null, 2));
        if (!res.ok) process.exitCode = 1;
        return;
      }
      if (grantAction === 'auto-grant') {
        const flagVal = String(dirArg || '').trim().toLowerCase();
        if (flagVal !== 'on' && flagVal !== 'off' && flagVal !== 'true' && flagVal !== 'false') {
          throw new Error('Usage: agy-daddy plugin fs-grants auto-grant <pluginId> <on|off>');
        }
        const enabled = flagVal === 'on' || flagVal === 'true';
        const res = await daemonHelper.setPluginFsGrantPolicy(pluginId, { autoGrantNewWorkspaces: enabled });
        console.log(JSON.stringify({ ...res, pluginId }, null, 2));
        return;
      }
      if (grantAction === 'add') {
        if (!dirArg) {
          throw new Error('Usage: agy-daddy plugin fs-grants add <pluginId> <dirPath> [--access read|write]');
        }
        const res = access === 'read'
          ? await daemonHelper.addPluginApprovedReadPaths(pluginId, [dirArg], {
              reloadIfActive: false,
              strict: true
            })
          : await daemonHelper.addPluginApprovedWritePaths(pluginId, [dirArg], {
              reloadIfActive: false,
              strict: true
            });
        const grants = daemonHelper.getPluginFsGrants(pluginId);
        console.log(JSON.stringify({ ...res, pluginId, access, readPaths: grants.readPaths, writePaths: grants.writePaths }, null, 2));
        if (!res.ok) process.exitCode = 1;
        return;
      }
      if (grantAction === 'remove' || grantAction === 'rm') {
        if (!dirArg) {
          throw new Error('Usage: agy-daddy plugin fs-grants remove <pluginId> <dirPath> [--access read|write|all]');
        }
        const res = await daemonHelper.revokePluginFsGrant(pluginId, [dirArg], access, {
          reloadIfActive: false
        });
        console.log(JSON.stringify({ ...res, pluginId, access }, null, 2));
        if (!res.ok) process.exitCode = 1;
        return;
      }
      if (grantAction === 'clear') {
        let res;
        if (access === 'read') {
          res = await daemonHelper.setPluginApprovedReadPaths(pluginId, [], { reloadIfActive: false, strict: false });
        } else if (access === 'write') {
          res = await daemonHelper.setPluginApprovedWritePaths(pluginId, [], { reloadIfActive: false, strict: false });
        } else {
          await daemonHelper.setPluginApprovedReadPaths(pluginId, [], { reloadIfActive: false, strict: false });
          res = await daemonHelper.setPluginApprovedWritePaths(pluginId, [], { reloadIfActive: false, strict: false });
        }
        const grants = daemonHelper.getPluginFsGrants(pluginId);
        console.log(JSON.stringify({ ...res, pluginId, access, readPaths: grants.readPaths, writePaths: grants.writePaths }, null, 2));
        if (!res.ok) process.exitCode = 1;
        return;
      }
      throw new Error(`Unknown fs-grants action: ${grantAction}. Expected list|add|remove|clear`);
    }
    if (sub === 'uninstall') {
      if (!target) throw new Error('Usage: agy-daddy plugin uninstall <pluginId> [--yes]');
      const confirmed = Boolean(flags.yes || flags.y || flags.force);
      const res = uninstallPlugin(target, {
        requireNativeConfirm: true,
        confirmNativeDelete: confirmed
      });
      if (res.needsNativeUninstallConfirm) {
        if (process.stdin.isTTY && process.stdout.isTTY) {
          const info = /** @type {Record<string, any>} */ (res.nativeInfo || {});
          console.error(`⚠️ 插件 ${target} 包含原生扩展，卸载将同步删除：${info.targetDir}`);
          if (info.declared) {
            const parts = [];
            if (info.declared.rules?.length) parts.push(`Rules(${info.declared.rules.join(', ')})`);
            if (info.declared.skills?.length) parts.push(`Skills(${info.declared.skills.join(', ')})`);
            if (info.declared.mcp?.length) parts.push(`MCP(${info.declared.mcp.join(', ')})`);
            if (info.declared.hooks?.length) parts.push(`Hooks(${info.declared.hooks.join(', ')})`);
            if (parts.length) console.error(`   包含原生项：${parts.join(' · ')}`);
          }
          const agreed = await promptConfirm(`确认删除上述原生扩展并卸载 ${target}? [y/N] `);
          if (!agreed) {
            console.log(JSON.stringify({ ok: false, cancelled: true, id: target }, null, 2));
            process.exitCode = 1;
            return;
          }
          console.log(JSON.stringify(uninstallPlugin(target, { confirmNativeDelete: true }), null, 2));
          return;
        }
        console.log(JSON.stringify({
          ...res,
          hint: 'Re-run with --yes to confirm deleting native extension artifacts.'
        }, null, 2));
        process.exitCode = 1;
        return;
      }
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    throw new Error(`Unknown plugin subcommand: ${sub}`);
  }

  if (cmd === 'marketplace') {
    const svc = new MarketplaceSourceService();
    const sub = (positional[1] || 'list').toLowerCase();

    if (sub === 'source') {
      const action = (positional[2] || 'list').toLowerCase();
      const targetId = positional[3];

      if (action === 'list') {
        const sources = svc.listSources();
        if (flags.json) {
          console.log(JSON.stringify({ ok: true, sources }, null, 2));
        } else {
          for (const s of sources) {
            const st = s.enabled ? (s.syncState?.status === 'error' ? '异常' : '启用') : '停用';
            console.log(`[#${s.priority}] ${s.id} (${s.type}) ${s.name} — ${st} · ${s.targetSummary} · ${s.syncState?.pluginCount || 0} 个插件${s.hasToken ? ' [已配置凭据]' : ''}`);
          }
        }
        return;
      }

      if (action === 'add') {
        try {
          const payload = buildSourcePayloadFromFlags(flags);
          if (flags.test) {
            await svc.testSourceConnection(payload);
          }
          const res = await svc.saveSource(payload, { syncNow: true });
          console.log(JSON.stringify(res, null, 2));
        } catch (err) {
          console.log(JSON.stringify(formatSourceCliError(err), null, 2));
          process.exitCode = 1;
        }
        return;
      }

      if (action === 'update') {
        if (!targetId) throw new Error('Usage: agy-daddy marketplace source update <sourceId> [options]');
        try {
          const existing = svc.getSource(targetId);
          if (!existing) {
            throw Object.assign(new Error(`未找到指定的插件来源（${targetId}）`), { code: 'SOURCE_NOT_FOUND' });
          }
          const payload = buildSourcePayloadFromFlags(flags, existing);
          if (flags.test) {
            await svc.testSourceConnection({ ...payload, sourceId: existing.id });
          }
          const res = await svc.saveSource(payload, { syncNow: true });
          console.log(JSON.stringify(res, null, 2));
        } catch (err) {
          console.log(JSON.stringify(formatSourceCliError(err), null, 2));
          process.exitCode = 1;
        }
        return;
      }

      if (action === 'remove') {
        if (!targetId) throw new Error('Usage: agy-daddy marketplace source remove <sourceId> [--yes]');
        try {
          const existing = svc.getSource(targetId);
          if (targetId === 'official' || existing?.builtIn) {
            const res = svc.removeSource(targetId);
            console.log(JSON.stringify(res, null, 2));
            return;
          }
          if (!existing) {
            svc.removeSource(targetId);
            return;
          }
          const confirmed = Boolean(flags.yes || flags.y || flags.force);
          if (!confirmed) {
            if (process.stdin.isTTY && process.stdout.isTTY && !flags.json) {
              const agreed = await promptConfirm(`确认删除插件来源「${existing.name}」(${targetId})? [y/N] `);
              if (!agreed) {
                console.log(JSON.stringify({ ok: false, cancelled: true, sourceId: targetId }, null, 2));
                process.exitCode = 1;
                return;
              }
            } else {
              console.log(JSON.stringify({
                ok: false,
                errorCode: 'CONFIRMATION_REQUIRED',
                error: '删除自定义来源需要确认，请附加 --yes 参数重试',
                sourceId: targetId
              }, null, 2));
              process.exitCode = 1;
              return;
            }
          }
          const res = svc.removeSource(targetId);
          console.log(JSON.stringify(res, null, 2));
        } catch (err) {
          console.log(JSON.stringify(formatSourceCliError(err), null, 2));
          process.exitCode = 1;
        }
        return;
      }

      if (action === 'enable' || action === 'disable') {
        if (!targetId) throw new Error(`Usage: agy-daddy marketplace source ${action} <sourceId>`);
        try {
          const res = await svc.toggleSource(targetId, action === 'enable', { syncIfStale: true });
          console.log(JSON.stringify(res, null, 2));
        } catch (err) {
          console.log(JSON.stringify(formatSourceCliError(err), null, 2));
          process.exitCode = 1;
        }
        return;
      }

      if (action === 'priority') {
        if (!targetId) throw new Error('Usage: agy-daddy marketplace source priority <sourceId> (--up | --down | --order <n>)');
        try {
          const direction = flags.up ? 'up' : (flags.down ? 'down' : undefined);
          const order = flags.order !== undefined ? Number(flags.order) : undefined;
          const res = svc.reorderSource({ sourceId: targetId, direction, order });
          console.log(JSON.stringify(res, null, 2));
        } catch (err) {
          console.log(JSON.stringify(formatSourceCliError(err), null, 2));
          process.exitCode = 1;
        }
        return;
      }

      if (action === 'test') {
        const startMs = Date.now();
        try {
          const payload = targetId
            ? { sourceId: targetId }
            : buildSourcePayloadFromFlags(flags);
          const res = await svc.testSourceConnection(payload);
          console.log(JSON.stringify(res, null, 2));
        } catch (err) {
          console.log(JSON.stringify({
            ...formatSourceCliError(err),
            latencyMs: Date.now() - startMs
          }, null, 2));
          process.exitCode = 1;
        }
        return;
      }

      throw new Error(`Unknown marketplace source subcommand: ${action}`);
    }

    if (sub === 'refresh') {
      try {
        const sourceId = typeof flags.source === 'string' ? flags.source.trim() : null;
        const res = await svc.refreshCatalog({ sourceId, forceRefresh: true });
        console.log(JSON.stringify(res, null, 2));
      } catch (err) {
        console.log(JSON.stringify(formatSourceCliError(err), null, 2));
        process.exitCode = 1;
      }
      return;
    }

    if (sub === 'list') {
      try {
        const sourceId = typeof flags.source === 'string' ? flags.source.trim() : null;
        if (sourceId && !svc.getSource(sourceId)) {
          throw Object.assign(new Error(`未找到指定的插件来源（${sourceId}）`), { code: 'SOURCE_NOT_FOUND' });
        }
        let refreshResult = null;
        if (flags.refresh) {
          refreshResult = await svc.refreshCatalog({ sourceId, forceRefresh: true });
        }
        const installedList = listInstalledPlugins();
        const installedIds = new Set(installedList.map((p) => p.id));
        const installedRecordsById = new Map(installedList.map((p) => [p.id, p]));
        const snap = svc.getCatalogSnapshot({ installedIds, installedRecordsById });
        const entries = sourceId ? (snap.marketplace.entriesBySource[sourceId] || []) : snap.catalog;
        if (flags.json) {
          console.log(JSON.stringify({
            ok: true,
            sourceId: sourceId || 'all',
            plugins: entries,
            sources: snap.marketplace.sources,
            partialErrors: refreshResult?.partialErrors || snap.marketplace.partialErrors
          }, null, 2));
        } else {
          for (const p of entries) {
            console.log(`${p.id}@${p.version} [${p.sourceName || p.sourceId}] (${p.trustLevel}) — ${p.displayName}`);
          }
        }
      } catch (err) {
        console.log(JSON.stringify(formatSourceCliError(err), null, 2));
        process.exitCode = 1;
      }
      return;
    }

    throw new Error(`Unknown marketplace subcommand: ${sub}`);
  }

  if (cmd === 'live') {
    if (!flags.once) isolateResidentEnv();
    const cliAppPath = resolveCliAppPathFlag(flags);
    const { handledFailure, resolved: resolvedTargetApp } = assertCliTargetAppPath(cliAppPath, flags, getStateDir());
    if (handledFailure) return;
    let watchdog = null;
    const daemon = new AgyDaddyDaemon({
      ...(cliAppPath ? { appPath: cliAppPath } : {}),
      onRestartDaemon: async () => {
        if (watchdog) {
          watchdog.stop();
          watchdog = null;
        }
        if (process.env.AGY_DADDY_LAUNCHD === '1') {
          await daemon.stop().catch(() => {});
          process.exit(75);
        }
        const args = [
          __filename,
          'live',
          '--replace',
          ...(cliAppPath ? ['--app-path', cliAppPath] : []),
          ...(flags['no-auto-relaunch'] ? ['--no-auto-relaunch'] : [])
        ];
        daemon.hostLogger?.info('daemon', 'Spawning replacement live daemon (--replace)', {
          pid: process.pid,
          launchdEnv: process.env.AGY_DADDY_LAUNCHD || null
        });
        try {
          const child = spawn(process.execPath, args, {
            detached: true,
            stdio: 'ignore',
            env: isolateResidentEnv({ ...process.env })
          });
          child.unref();
        } catch (err) {
          daemon.hostLogger?.error('daemon', 'Failed to spawn replacement live daemon', {
            error: err?.message || String(err)
          });
        }
      }
    });
    if (flags.replace) {
      const stopRes = stopRunningDaemon(daemon.stateDir);
      if (stopRes.stopped && !stopRes.exited) {
        const msg = `停止旧守护进程 (PID ${stopRes.pid}) 超时，请先手动停止后再试`;
        daemon.hostLogger?.error('daemon', msg, { pid: stopRes.pid, forcedKill: stopRes.forcedKill });
        throw new Error(msg);
      }
    }
    let started;
    try {
      started = await daemon.start();
    } catch (err) {
      if (err?.code === 'DAEMON_ALREADY_RUNNING') {
        if (process.env.AGY_DADDY_LAUNCHD === '1') {
          return;
        }
        const liveSession = safeReadJsonSync(
          path.join(daemon.stateDir, '.live-session.json'),
          null,
          { quarantineCorrupt: false }
        ).data;
        const samePid = liveSession && Number(liveSession.pid) === Number(err.existingPid);
        const port = samePid && liveSession.port ? Number(liveSession.port) : null;
        const activePlugins = samePid && Array.isArray(liveSession.activePlugins) ? liveSession.activePlugins : [];
        const cdp = (flags['skip-cdp'] || isTestMode())
          ? { port: null, targets: [] }
          : await resolveActiveCdpTarget({ timeoutMs: 1200 }).catch(() => ({ port: null, targets: [] }));
        const hostProc = inspectAntigravityHostProcess();
        const cdpTargetsCount = Array.isArray(cdp?.targets) ? cdp.targets.length : 0;
        const info = {
          ok: true,
          alreadyRunning: true,
          pid: err.existingPid,
          port,
          activePlugins,
          antigravity: {
            hostProcess: hostProc,
            cdpPort: cdp?.port || null,
            cdpTargetsCount
          }
        };
        if (flags.json) {
          console.log(JSON.stringify(info, null, 2));
        } else {
          console.log(`✅ Agy-Daddy Live 已在后台运行中 (PID ${info.pid}${info.port ? `, Bridge :${info.port}` : ''}, 插件 ${info.activePlugins.length} 个, CDP 窗口 ${cdpTargetsCount} 个)`);
          if (cdpTargetsCount === 0 && hostProc.running && !hostProc.hasDebugSwitch) {
            const quitHint = process.platform === 'darwin'
              ? '请按 ⌘Q 退出并重开 Antigravity'
              : '请关闭并重开 Antigravity';
            console.log(`⚠️ 检测到运行中的 Antigravity (PID ${hostProc.pid}) 未开启 CDP 调试端口；${quitHint}（后台 Live 将自动补参注入），或在外部终端运行 agy-daddy restart。`);
          }
          console.log('💡 如需在前台重启并查看实时日志，可运行: agy-daddy live --replace');
        }
        return;
      }
      throw err;
    }
    let cleanupLiveTray = null;
    let shutdown = null;
    if (!flags.once && !flags['no-tray']) {
      const trayAttach = await attachLiveTray(daemon, {
        appPath: resolvedTargetApp?.targetAppPath,
        onRestartDaemon: () => daemon.options?.onRestartDaemon?.(),
        onShutdown: () => shutdown?.()
      });
      cleanupLiveTray = trayAttach.cleanup;
    }
    let inject = { ok: true, skipped: true, targetsInjected: 0, pluginsInjected: 0, errors: [] };
    if (!flags['skip-inject']) {
      inject = await daemon.injectActiveTargets();
    }
    const summary = {
      ok: true,
      port: started.port,
      activePlugins: Array.from(daemon.activePlugins.keys()),
      activationErrors: started.activationErrors || [],
      inject,
      trayManaged: Boolean(daemon.trayManager?.managed),
      trayStarted: Boolean(daemon.trayManager?.started),
      trayVisible: Boolean(daemon.trayManager?.managed && daemon.trayManager?.visible !== false),
      once: Boolean(flags.once)
    };
    if (flags.json) {
      console.log(JSON.stringify(summary, null, 2));
    } else {
      console.log(`✅ Agy-Daddy Live 已就绪 (Bridge :${started.port}, 插件 ${summary.activePlugins.length} 个, 目标注入 ${inject.targetsInjected || 0} 个)`);
    }
    if (flags.once) {
      await daemon.stop();
      return;
    }
    if (!isTestMode()) {
      watchdog = createLiveWatchdog(daemon, {
        ...(resolvedTargetApp?.targetAppPath ? { appPath: resolvedTargetApp.targetAppPath } : {}),
        autoRelaunch: !flags['no-auto-relaunch'],
        silent: Boolean(flags.json)
      });
      watchdog.start();
      if ((inject.targetsInjected || 0) === 0) {
        await watchdog.tick();
      }
    }
    shutdown = createLiveShutdownHandler({
      getWatchdog: () => watchdog,
      clearWatchdog: () => { watchdog = null; },
      onCleanup: () => { cleanupLiveTray?.(); },
      daemon
    });
    process.on('SIGTERM', () => { void shutdown(); });
    process.on('SIGINT', () => { void shutdown(); });
    return;
  }

  if (cmd === 'sidecar') {
    const sub = (positional[1] || 'status').toLowerCase();
    const dir = typeof flags.dir === 'string' && flags.dir.trim() ? flags.dir.trim() : undefined;
    if (sub === 'install') {
      const res = installSidecarShell({ dir });
      if (flags.json) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(`✅ 已安装 Agy-Daddy 官方 Sidecar 插件壳到: ${res.dir}`);
      }
      return;
    }
    if (sub === 'status') {
      const res = getSidecarShellStatus({ dir });
      if (flags.json) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(`Agy-Daddy Sidecar 状态: ${res.installed ? '已安装' : '未安装'} (${res.dir}) · mode=${res.mode}`);
      }
      return;
    }
    if (sub === 'uninstall') {
      const res = uninstallSidecarShell({ dir });
      if (flags.json) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(res.removed ? `✅ 已卸载 Agy-Daddy 官方 Sidecar 插件壳: ${res.dir}` : `ℹ️ 未发现已安装的 Sidecar 插件壳: ${res.dir}`);
      }
      return;
    }
    throw new Error(`Unknown sidecar subcommand: ${sub}`);
  }

  if (cmd === 'daemon') {
    const sub = (positional[1] || 'status').toLowerCase();
    const lockPath = path.join(getStateDir(), 'daemon.lock');
    if (sub === 'status') {
      const lock = safeReadJsonSync(lockPath, null, { quarantineCorrupt: false }).data;
      const alive = Boolean(lock?.pid && isPidAlive(Number(lock.pid)));
      console.log(JSON.stringify({ ok: true, running: alive, lock }, null, 2));
      return;
    }
    if (sub === 'stop') {
      console.log(JSON.stringify(stopRunningDaemon(), null, 2));
      return;
    }
    if (sub === 'start') {
      isolateResidentEnv();
      let watchdog = null;
      const daemon = new AgyDaddyDaemon({
        onRestartDaemon: async () => {
          watchdog?.stop();
          await daemon.stop().catch(() => {});
          const child = spawn(process.execPath, [__filename, 'daemon', 'start'], {
            detached: true,
            stdio: 'ignore',
            env: isolateResidentEnv({ ...process.env })
          });
          child.unref();
          process.exit(0);
        }
      });
      const info = await daemon.start();
      if (!isTestMode()) {
        watchdog = createLiveWatchdog(daemon, {
          autoRelaunch: !flags['no-auto-relaunch'],
          silent: true
        });
        watchdog.start();
        void watchdog.tick().catch(() => {});
      }
      console.log(JSON.stringify({ ok: true, ...info }, null, 2));
      const shutdown = async () => {
        watchdog?.stop();
        await daemon.stop();
        process.exit(0);
      };
      process.on('SIGTERM', shutdown);
      process.on('SIGINT', shutdown);
      return;
    }
    throw new Error(`Unknown daemon subcommand: ${sub}`);
  }

  if (cmd === 'dev') {
    const sub = (positional[1] || '').toLowerCase();
    const hostRoot = path.resolve(__dirname, '..');
    const workspaceRoot = path.resolve(hostRoot, '..');
    const allDirs = fs.existsSync(workspaceRoot)
      ? fs.readdirSync(workspaceRoot, { withFileTypes: true })
          .filter((d) => d.isDirectory() && d.name.startsWith('agy-daddy-') && fs.existsSync(path.join(workspaceRoot, d.name, 'package.json')))
          .map((d) => path.join(workspaceRoot, d.name))
      : [hostRoot];

    if (sub === 'test-all') {
      if (flags['dry-run']) {
        console.log(JSON.stringify({ ok: true, dryRun: true, repos: allDirs }, null, 2));
        return;
      }
      const testFiles = fs.readdirSync(path.join(hostRoot, 'test'))
        .filter((f) => f.endsWith('.test.js'))
        .sort()
        .map((f) => path.join('test', f));
      const res = spawnSync(process.execPath, ['--test', ...testFiles], {
        cwd: hostRoot,
        stdio: 'inherit',
        env: { ...process.env, AGY_DADDY_TEST_MODE: '1' }
      });
      process.exitCode = res.status || 0;
      return;
    }
    if (sub === 'link-all') {
      const pluginDirs = allDirs.filter(
        (d) => path.basename(d).startsWith('agy-daddy-plugin-') && path.basename(d) !== 'agy-daddy-plugin-template'
      );
      if (flags['dry-run']) {
        console.log(JSON.stringify({ ok: true, dryRun: true, pluginDirs }, null, 2));
        return;
      }
      const linked = [];
      for (const dir of pluginDirs) {
        const manPath = path.join(dir, 'agy-plugin.json');
        let manifestId = '';
        try {
          manifestId = String(JSON.parse(fs.readFileSync(manPath, 'utf8')).id || '');
        } catch {}
        const isOfficial = manifestId.startsWith('agy-daddy.');
        const linkOpts = isOfficial
          ? { trustLevel: flags.trust || 'T0' }
          : { trustLevel: 'T1', grantedPermissions: ['dom:read', 'dom:write', 'bridge:route'] };
        linked.push(await linkPlugin(dir, linkOpts));
      }
      console.log(JSON.stringify({ ok: true, linkedCount: linked.length, linked: linked.map((r) => ({ id: r.plugin?.id, trustLevel: r.plugin?.trustLevel, nativeSynced: Boolean(r.nativeSync?.synced) })) }, null, 2));
      return;
    }
    if (sub === 'clone-all') {
      const regPath = path.join(hostRoot, 'data', 'registry.json');
      const reg = JSON.parse(fs.readFileSync(regPath, 'utf8'));
      const list = Array.isArray(reg.plugins) ? reg.plugins : Object.values(reg.plugins || {});
      console.log(JSON.stringify({
        ok: true,
        dryRun: true,
        repos: list.map((p) => p.repo || p.id)
      }, null, 2));
      return;
    }
    if (sub === 'capture-fixture') {
      const version = String(flags.version || '2.33.0');
      const anchorsPath = path.join(hostRoot, 'data', 'anchors.json');
      const anchorsData = JSON.parse(fs.readFileSync(anchorsPath, 'utf8'));
      console.log(JSON.stringify({
        ok: true,
        antigravityVersion: version,
        anchorsCount: Object.keys(anchorsData.anchors || {}).length,
        sanitized: true
      }, null, 2));
      return;
    }
    if (sub === 'smoke') {
      const report = await runDoctor({ skipCdp: true });
      console.log(JSON.stringify({
        ok: report.runtime.ok,
        checklist: [
          { step: 'runtime', ok: report.runtime.ok },
          { step: 'anchors', ok: report.anchors.count >= 14 },
          { step: 'cdpTarget', ok: report.antigravity.cdpTargetsCount > 0, note: report.antigravity.cdpTargetsCount > 0 ? 'ready' : 'no active IDE window in headless check' }
        ]
      }, null, 2));
      return;
    }
    throw new Error(`Unknown dev subcommand: ${sub}`);
  }

  console.log(`Agy-Daddy Launcher & Host v${HOST_PKG_VERSION}

用法:
  agy-daddy doctor [--app-path <path>] [--json] [--bundle <file>]  运行环境诊断 / 导出脱敏诊断包
  agy-daddy audit [list|stats] [--plugin <id>] [--capability <cap>] [--outcome <o>] [--limit <n>] [--json]  查看插件敏感能力审计日志
  agy-daddy logs [--limit <n>] [--level <lvl>] [--source <src>] [--json]  查看已脱敏的宿主日志
  agy-daddy redact [rules|"<text>"] [--pii] [--mode placeholder|typed|partial|mask|hash] [--stdin] [--json]  本地敏感信息检测与脱敏
  agy-daddy status [--app-path <path>] [--json]      查看守护进程、CDP 与插件状态
  agy-daddy launcher [--app-path <path>] [--launch-app] [--once] [--skip-inject] [--replace] [--json]  启动 Agy-Daddy Launcher 系统托盘与守护进程
  agy-daddy live [--app-path <path>] [--once] [--skip-inject] [--no-auto-relaunch] [--replace] [--json]  启动守护进程并执行 CDP 热注入
  agy-daddy hub [--hub-port <port>] [--port <proxyPort>] [--attach] [--no-open] [--json]  通过本地反代注入 T0 插件到 agy --hub
  agy-daddy stop | restart | auto-on | auto-off       停止、自愈重启与开机自启管理
  agy-daddy install-launcher [--dir <path>]           生成桌面端 Agy-Daddy Launcher 启动器与图标
  agy-daddy remote [--reset-token]                    查看手机远程链接或轮换配对令牌
  agy-daddy web [--port <n>] [--no-open] [--reset-token] 查看或打开 PC Web 工作台链接
  agy-daddy update [--check] [--target all|host|registry|plugins|<id>] [--channel stable|next] [--source auto|npm|github] [--registry <url>] [--rollback] [--yes] [--dry-run] [--json]
  agy-daddy upstreams [--json]                         追踪上游基线漂移
  agy-daddy run <commandId>                           执行已安装插件贡献命令
  agy-daddy plugin list|install|check|update|pin|link|enable|disable|rollback|native|uninstall|audit
  agy-daddy plugin enable <pluginId> [--grant <perm1,perm2>]
  agy-daddy plugin install --official [--all] [--tag latest|next] [--registry <url>]
  agy-daddy plugin install <specOrId> [--source <sourceId>] [--registry <url>] [--yes] [--json]
  agy-daddy marketplace source list|add|update|remove|enable|disable|priority|test [--json]
  agy-daddy marketplace list|refresh [--source <sourceId>] [--refresh] [--json]
  agy-daddy sidecar install|status|uninstall [--dir <path>] [--json]  管理 Antigravity 官方 Sidecar 插件壳
  agy-daddy daemon start|stop|status                  管理 agy-daddyd 单实例守护进程
  agy-daddy dev test-all|link-all|clone-all|capture-fixture|smoke`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('❌ 执行失败:', err.message);
    process.exitCode = 1;
  });
}

module.exports = { main, parseFlags, stopRunningDaemon, stopProcessByPid, createLiveShutdownHandler, attachLiveTray };
