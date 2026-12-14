// @ts-check
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { HOST_API_VERSION } = require('../contracts/constants');
const { getStateDir, getPluginsDir, getNotificationsConfigPath, getNotificationsSecretsPath } = require('./paths');
const { safeReadJsonSync, safeWriteJsonSync } = require('./storage');
const { resolveRuntime } = require('./runtime-resolver');
const { fetchHttpJsonLoopback, resolveActiveCdpTarget, inspectAntigravityHostProcess } = require('./cdp');
const { resolveTargetAppPath, inspectMacLaunchAgentPlist } = require('./lifecycle');
const { loadAnchorsRegistry } = require('./anchors');
const { listInstalledPlugins, readManifestFromDir } = require('./installer');
const { HostHealth } = require('./health-snapshot');
const { detectHostInstallMode, readUpdateState, getCachedUpdateStatus } = require('./update-checker');
const { readUpdateHistory } = require('./updater');
const { MarketplaceSourceService } = require('./marketplace-sources');
const { MIN_SECRET_REDACT_LENGTH } = require('./notification-manager');
const { createRedactor, SENSITIVE_OBJECT_KEY_RE } = require('./redactor');
const { loadUserRedactionRules } = require('./redactor-config');

function collectNotificationSecretTokens(stateDir) {
  const { data } = safeReadJsonSync(getNotificationsSecretsPath({ stateDir }), null, { quarantineCorrupt: false });
  const channels = data && typeof data.channels === 'object' ? data.channels : {};
  const tokens = new Set();
  for (const chSec of Object.values(channels)) {
    if (!chSec || typeof chSec !== 'object') continue;
    for (const [k, rawVal] of Object.entries(chSec)) {
      if (typeof rawVal !== 'string') continue;
      const val = rawVal.trim();
      if (!val) continue;
      if (val.length >= MIN_SECRET_REDACT_LENGTH) tokens.add(val);
      if (k === 'headers' || val.startsWith('{')) {
        try {
          const parsed = JSON.parse(val);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            for (const hv of Object.values(parsed)) {
              const s = String(hv || '').trim();
              if (s.length >= MIN_SECRET_REDACT_LENGTH) tokens.add(s);
            }
          }
        } catch {}
      }
    }
  }
  const { data: cfgData } = safeReadJsonSync(getNotificationsConfigPath({ stateDir }), null, { quarantineCorrupt: false });
  const cfgChannels = cfgData && typeof cfgData.channels === 'object' ? cfgData.channels : {};
  for (const chCfg of Object.values(cfgChannels)) {
    const cfg = chCfg && typeof chCfg.config === 'object' ? chCfg.config : null;
    if (!cfg) continue;
    for (const k of ['url', 'serverUrl']) {
      if (typeof cfg[k] !== 'string' || !cfg[k].trim()) continue;
      try {
        const u = new URL(cfg[k].trim());
        if (u.password && u.password.length >= MIN_SECRET_REDACT_LENGTH) tokens.add(u.password);
        for (const paramKey of ['token', 't', 'access_token', 'auth', 'key', 'secret', 'password']) {
          const pv = u.searchParams.get(paramKey);
          if (pv && pv.length >= MIN_SECRET_REDACT_LENGTH) tokens.add(pv);
        }
      } catch {}
    }
  }
  return Array.from(tokens);
}

function createDoctorRedactor(options = {}) {
  try {
    return createRedactor({ rules: loadUserRedactionRules(options) });
  } catch {
    return createRedactor();
  }
}

function sanitizeString(raw, homeDir, extraSecrets = [], redactorInstance = null) {
  let s = String(raw);
  const home = homeDir || os.homedir();
  const user = path.basename(home);
  if (home) {
    s = s.split(home).join('<HOME>');
  }
  if (user && user.length >= 2) {
    s = s.replace(new RegExp(`(/Users/|/home/|\\\\Users\\\\)${user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'g'), '$1<USER>');
  }
  const activeRedactor = redactorInstance || createRedactor();
  s = activeRedactor.redact(s, {
    extraSecrets,
    minExtraSecretLength: MIN_SECRET_REDACT_LENGTH
  });
  s = s.replace(/\b[0-9a-f]{48,64}\b/gi, '<REDACTED_HEX>');
  return s;
}

function sanitizeDiagnosticData(input, options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const extraSecrets = Array.isArray(options.extraSecrets) ? options.extraSecrets : [];
  const activeRedactor = options.redactor || createDoctorRedactor(options);

  function walk(val, key = '') {
    if (key && SENSITIVE_OBJECT_KEY_RE.test(key)) {
      return val ? '<REDACTED>' : val;
    }
    if (typeof val === 'string') {
      return sanitizeString(val, homeDir, extraSecrets, activeRedactor);
    }
    if (Array.isArray(val)) {
      return val.map((item) => walk(item, ''));
    }
    if (val && typeof val === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(val)) {
        out[k] = walk(v, k);
      }
      return out;
    }
    return val;
  }

  return walk(input);
}

function sanitizeHostHealth(snapshot, options = {}) {
  const result = sanitizeDiagnosticData(snapshot, options);
  for (const target of [...result.cdp.targets.matched, ...result.cdp.targets.filtered]) {
    if (target.url === null) continue;
    try {
      const parsed = new URL(target.url);
      if (['http:', 'https:'].includes(parsed.protocol)) {
        target.url = parsed.origin + parsed.pathname;
      } else {
        target.url = parsed.protocol + '<REDACTED>';
      }
    } catch {
      target.url = '<REDACTED>';
    }
  }
  return result;
}

async function readRunningHostHealth(stateDir, lock) {
  const { data: session } = safeReadJsonSync(path.join(stateDir, '.live-session.json'), null, { quarantineCorrupt: false });
  if (!Number.isInteger(lock?.pid) || lock.pid <= 0 || lock.pid !== session?.pid ||
      !Number.isInteger(session?.port) || session.port < 1 || session.port > 65535) return null;
  try {
    process.kill(lock.pid, 0);
    const health = await fetchHttpJsonLoopback(session.port, '/diagnostics/health', 1200);
    if (health?.daemon?.pid === lock.pid && health.daemon.bridgePort === session.port &&
        health.antigravity && health.cdp && health.injection && Array.isArray(health.plugins) && health.fault) return health;
  } catch {}
  return null;
}

async function runDoctor(options = {}) {
  const stateDir = getStateDir(options);
  const pluginsDir = getPluginsDir(options);
  const runtime = resolveRuntime(options);
  const targetApp = resolveTargetAppPath({
    appPath: options.appPath,
    stateDir,
    env: options.env || process.env,
    platform: options.platform || process.platform,
    fsImpl: options.fs,
    homeDir: options.homeDir
  });
  const resolvedAppPath = targetApp.targetAppPath || options.appPath;
  const anchors = loadAnchorsRegistry({ stateDir, anchorsPath: options.anchorsPath });
  const installedPlugins = listInstalledPlugins(options);
  let sourceSecrets = [];
  try {
    sourceSecrets = new MarketplaceSourceService({ ...options, stateDir }).getAllSecretTokens();
  } catch {}
  let notificationSecrets = [];
  try {
    notificationSecrets = collectNotificationSecretTokens(stateDir);
  } catch {}
  const sanitizeOpts = {
    ...options,
    extraSecrets: [...(Array.isArray(options.extraSecrets) ? options.extraSecrets : []), ...sourceSecrets, ...notificationSecrets]
  };

  const daemonLockPath = path.join(stateDir, 'daemon.lock');
  let daemonLock = null;
  if (fs.existsSync(daemonLockPath)) {
    daemonLock = safeReadJsonSync(daemonLockPath, null, { quarantineCorrupt: false }).data;
  }
  let hostHealth = options.hostHealth || await readRunningHostHealth(stateDir, daemonLock);
  let hostProc = hostHealth?.antigravity;
  if (!hostHealth) {
    hostProc = inspectAntigravityHostProcess({ ...options, appPath: resolvedAppPath });
    const discovery = options.skipCdp ? {} : await resolveActiveCdpTarget({ timeoutMs: 1200, ...options });
    const plugins = installedPlugins.map((plugin) => {
      let manifest;
      if (plugin.installPath) {
        try { manifest = readManifestFromDir(plugin.installPath); } catch {}
      }
      const display = manifest?.displayName;
      const enabled = plugin.enabled !== false;
      return {
        id: plugin.id, name: (typeof display === 'string' ? display : display?.['zh-CN'] || display?.en) || plugin.id,
        enabled, manifest, nodeState: enabled ? (manifest && !manifest.main ? 'not_applicable' : 'inactive') : 'disabled',
        lastError: null, lastErrorStack: null
      };
    });
    const health = new HostHealth({ ...options, stateDir, getPlugins: () => plugins });
    health.observe(hostProc, discovery);
    hostHealth = sanitizeHostHealth(health.snapshot(), sanitizeOpts);
  }

  const targetAppPathValue = targetApp.targetAppPath || targetApp.configuredPath || null;
  hostHealth = {
    ...hostHealth,
    targetAppPath: targetAppPathValue,
    targetAppPathSource: targetApp.source,
    targetAppPathValid: targetApp.ok,
    ...(targetApp.error ? { targetAppPathError: targetApp.error } : {})
  };

  const launchAgent = inspectMacLaunchAgentPlist({
    platform: options.platform,
    homeDir: options.homeDir,
    username: options.username,
    label: options.launchAgentLabel,
    launchAgentsDir: options.launchAgentsDir,
    plistPath: options.plistPath,
    fs: options.fs
  });

  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    hostApiVersion: HOST_API_VERSION,
    platform: process.platform,
    arch: process.arch,
    targetAppPath: targetAppPathValue,
    targetAppPathSource: targetApp.source,
    targetAppPathValid: targetApp.ok,
    ...(targetApp.error ? { targetAppPathError: targetApp.error } : {}),
    paths: {
      stateDir,
      pluginsDir
    },
    runtime,
    launchAgent,
    hostHealth,
    antigravity: {
      hostProcess: hostProc,
      cdpPort: options.cdpSnapshot?.port || hostHealth.cdp.port,
      cdpTargetsCount: options.cdpSnapshot?.targetsCount || hostHealth.cdp.targets.matched.length
    },
    anchors: {
      schemaVersion: anchors.schemaVersion || 1,
      count: Object.keys(anchors.anchors || {}).length,
      sourcePath: anchors.sourcePath
    },
    plugins: {
      count: installedPlugins.length,
      items: installedPlugins.map((p) => ({
        id: p.id,
        version: p.version,
        trustLevel: p.trustLevel,
        enabled: p.enabled,
        world: p.world,
        nodeIsolation: p.nodeIsolation
      }))
    },
    daemon: {
      lockPresent: Boolean(daemonLock),
      lock: daemonLock
    },
    updates: (() => {
      try {
        const installInfo = detectHostInstallMode({ ...options, stateDir });
        const updState = readUpdateState({ ...options, stateDir });
        const cachedStatus = getCachedUpdateStatus({ ...options, stateDir });
        const skippedFailedVersions = {};
        for (const [tid, t] of Object.entries(updState.targets || {})) {
          if (t?.lastFailedVersion) skippedFailedVersions[tid] = t.lastFailedVersion;
        }
        return {
          installMode: installInfo.installMode,
          writable: installInfo.writable,
          dirtyWorktree: installInfo.dirtyWorktree,
          hostVersion: installInfo.hostVersion,
          anchorsVersion: installInfo.anchorsVersion,
          lastCheckedAt: updState.lastCheckedAt || null,
          channel: updState.channel || 'stable',
          rateLimits: updState.rateLimits || {},
          skippedFailedVersions,
          summary: cachedStatus.summary,
          recentHistory: readUpdateHistory({ stateDir, limit: 10 })
        };
      } catch (err) {
        return { error: err?.message || String(err) };
      }
    })()
  };
}

async function exportDiagnosticBundle(outputPath, options = {}) {
  const stateDir = getStateDir(options);
  let sourceSecrets = [];
  try {
    sourceSecrets = new MarketplaceSourceService({ ...options, stateDir }).getAllSecretTokens();
  } catch {}
  let notificationSecrets = [];
  try {
    notificationSecrets = collectNotificationSecretTokens(stateDir);
  } catch {}
  const sanitizeOpts = {
    ...options,
    extraSecrets: [...(Array.isArray(options.extraSecrets) ? options.extraSecrets : []), ...sourceSecrets, ...notificationSecrets]
  };
  const rawReport = await runDoctor(sanitizeOpts);
  const sanitized = {
    ...sanitizeDiagnosticData(rawReport, sanitizeOpts),
    hostHealth: sanitizeHostHealth(rawReport.hostHealth, sanitizeOpts)
  };
  const writeRes = safeWriteJsonSync(outputPath, sanitized);
  return { ...writeRes, path: writeRes.path || path.resolve(outputPath), bundle: sanitized, report: sanitized };
}

module.exports = {
  sanitizeDiagnosticData,
  sanitizeHostHealth,
  runDoctor,
  exportDiagnosticBundle
};
