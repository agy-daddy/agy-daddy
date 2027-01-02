// @ts-check
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { fork, spawn } = require('child_process');
const { EventEmitter } = require('events');
const { getStateDir, getPluginsDir, getPluginDataDir, assertSafePluginId, getHostSettingsPath, getNotificationsSecretsPath, getRedactionRulesPath, isTestMode } = require('./paths');
const { NotificationManager } = require('./notification-manager');
const { TaskEventMonitor } = require('./task-event-monitor');
const { ExternalAgentManager, listWslDistros } = require('./external-agent-manager');
const { startAgentsMcpBridge } = require('./external-agent-mcp-server');
const { syncHostAgentsMcp } = require('./native-sync');
const { HostGitService } = require('./git-service');
const { HostGitHubService } = require('./github-service');
const { ApprovalQueue } = require('./approval-queue');
const { PluginDataStore, safeReadJsonSync, safeWriteJsonSync, withFileLockSync } = require('./storage');
const { FourRealmBus } = require('./bus');
const { DynamicBridgeServer } = require('./bridge');
const { createRpcTransport, createScopedRpcClient, discoverFromHubDaemonFiles } = require('./rpc');
const { loadAnchorsRegistry } = require('./anchors');
const { CdpInjector, DEFAULT_HOST_BUNDLE_PATH, runWithConcurrency } = require('./injector');
const { HubProxyInjector, HUB_SKIP_REASON } = require('./hub-injector');
const { HubProxyServer } = require('./hub-proxy');
const {
  getInstalledIndexPath,
  readInstalledIndex,
  readManifestFromDir,
  sortPluginsByDependency,
  installPlugin,
  enablePlugin,
  disablePlugin,
  grantPluginPermissions,
  uninstallPlugin,
  rollbackPlugin,
  inspectPluginInstallHealth,
  repairPluginInstall,
  updatePluginNativeConfig,
  rollbackPluginNativeRules,
  inspectPluginNativeStatus,
  listInstalledPlugins,
  loadRegistry
} = require('./installer');
const {
  evaluateTrustPolicy,
  validateSettingsSchema,
  validateSettingsValues,
  redactWriteOnlySettings
} = require('../contracts/manifest-validator');

function isConfirmableTrustPolicy(trustPolicy) {
  const denied = Array.isArray(trustPolicy?.denied) ? trustPolicy.denied : [];
  const needsConfirm = new Set(Array.isArray(trustPolicy?.needsConfirmation) ? trustPolicy.needsConfirmation : []);
  return denied.length > 0 && denied.every((perm) => needsConfirm.has(perm));
}
const {
  assertWorkerIpcAllowed,
  assertHostCommandAllowed,
  buildPluginCapabilityReport
} = require('../contracts/capability-policy');
const {
  buildWorkerEnv,
  buildWorkerPermissionArgs,
  getEnvValue,
  isPathSafeForPermission,
  safeRealpath
} = require('./worker-isolation');
const { createScopedNetFetch } = require('./plugin-worker');
const { runDoctor, exportDiagnosticBundle, sanitizeHostHealth } = require('./doctor');
const { inspectAntigravityHostProcess, destroyCdpAgents } = require('./cdp');
const {
  isolateResidentEnv,
  findAntigravityApp,
  validateTargetAppPath,
  resolveTargetAppPath,
  focusAntigravityAppWindow,
  planAntigravityRestart,
  relaunchAntigravityWithCdp
} = require('./lifecycle');
const {
  DirectProxyFallbackServer,
  parseProxyPortFromCommand,
  hasProxyServerArg
} = require('./proxy-fallback');
const { HostHealth } = require('./health-snapshot');
const { MarketplaceStatsService } = require('./marketplace-stats');
const { MarketplaceSourceService } = require('./marketplace-sources');
const { TrayManager } = require('./tray-manager');
const { OverlayManager } = require('./overlay-manager');
const {
  createWorkspaceOrgRuntime,
  WorktreeSessionRegistry,
  normalizeWorktreeExposureConfig,
  DEFAULT_WORKTREE_EXPOSURE_CONFIG
} = require('./workspace-org');
const {
  VALID_UPDATE_CHANNELS,
  VALID_AUTO_UPDATE_MODES,
  VALID_CHECK_INTERVALS,
  VALID_SOURCE_PREFERENCES,
  normalizeNpmRegistryUrl,
  clearRateLimitHost,
  getCachedUpdateStatus,
  checkUpdates
} = require('./update-checker');
const {
  readUpdateHistory,
  applyUpdates,
  rollbackUpdate,
  setPluginPinned,
  UpdateScheduler
} = require('./updater');
const { CapabilityAuditLogger } = require('./audit-log');
const { HostLogger } = require('./host-logger');
const { createRedactor } = require('./redactor');
const {
  loadUserRedactionRules,
  addUserRedactionRule,
  removeUserRedactionRule
} = require('./redactor-config');

const HOST_ROOT = path.resolve(__dirname, '..', '..');
const WORKER_SCRIPT = path.resolve(__dirname, 'plugin-worker.js');

const HOST_CONTROL_ROUTE_ALLOWLIST = Object.freeze([
  '/host/health',
  '/host/plugins',
  '/host/plugins/toggle',
  '/host/plugins/activate',
  '/host/plugins/repair',
  '/host/plugins/install',
  '/host/plugins/uninstall',
  '/host/plugins/rollback',
  '/host/updates/status',
  '/host/updates/check',
  '/host/updates/apply',
  '/host/updates/rollback',
  '/host/updates/pin',
  '/host/antigravity/relaunch',
  '/host/reload',
  '/host/reload-all',
  '/host/daemon/restart',
  '/host/anchors',
  '/host/bus/call',
  '/host/settings',
  '/host/settings/open',
  '/host/host-settings',
  '/host/native-i18n/state',
  '/host/commands/run',
  '/host/marketplace/stats',
  '/host/marketplace/sources',
  '/host/marketplace/sources/save',
  '/host/marketplace/sources/remove',
  '/host/marketplace/sources/toggle',
  '/host/marketplace/sources/reorder',
  '/host/marketplace/sources/test',
  '/host/marketplace/refresh',
  '/host/diagnostics/export',
  '/host/tray/menu',
  '/host/tray/invoke'
]);

const HOST_CONTROL_T0_ONLY_ROUTES = Object.freeze(new Set([
  '/host/plugins/toggle',
  '/host/plugins/activate',
  '/host/plugins/repair',
  '/host/plugins/browse',
  '/host/target-app/browse',
  '/host/plugins/install',
  '/host/plugins/uninstall',
  '/host/plugins/rollback',
  '/host/plugins/native/config',
  '/host/plugins/native/rules/rollback',
  '/host/updates/check',
  '/host/updates/apply',
  '/host/updates/rollback',
  '/host/updates/pin',
  '/host/marketplace/sources/save',
  '/host/marketplace/sources/remove',
  '/host/marketplace/sources/toggle',
  '/host/marketplace/sources/reorder',
  '/host/marketplace/sources/test',
  '/host/marketplace/refresh',
  '/host/antigravity/relaunch',
  '/host/reload',
  '/host/reload-all',
  '/host/daemon/restart',
  '/host/bus/call',
  '/host/native-i18n/state',
  '/host/commands/run',
  '/host/diagnostics/export',
  '/host/tray/invoke',
  '/host/settings/open'
]));

/** @type {Record<string, number>} */
const HOST_CONTROL_TRUST_RANK = Object.freeze({
  T0: 0,
  T1: 1,
  T2: 2
});

const PERMANENT_ACTIVATION_ERROR_CODES = new Set([
  'PERMISSION_DENIED',
  'PERMISSION_CONFIRMATION_REQUIRED',
  'MANIFEST_INVALID',
  'INSTALL_PATH_MISSING',
  'CIRCUIT_OPEN'
]);

function classifyPluginError(err, stage = 'activate') {
  const message = String(err?.message || err || '未知错误');
  const rawCode = typeof err?.code === 'string' ? err.code : '';
  let code = rawCode || 'ACTIVATE_FAILED';
  let suggestion = '请根据下方错误详情排查配置或依赖后，点击「立即激活」重试。';

  if (rawCode === 'INSTALL_PATH_MISSING' || /INSTALL_PATH_MISSING|installPath.*missing|ENOENT.*(?:agy-plugin\.json|src)/i.test(message)) {
    code = 'INSTALL_PATH_MISSING';
    suggestion = '该插件安装目录或软链目标已不存在（常见于删除 worktree 或移动本地目录）。可在列表或下方诊断区一键修复路径、重新指定目录，或移除该失效记录。';
  } else if (rawCode === 'MANIFEST_INVALID' || /agy-plugin\.json|Invalid manifest/i.test(message)) {
    code = 'MANIFEST_INVALID';
    suggestion = '请检查插件根目录下的 agy-plugin.json 声明是否有效。';
  } else if (rawCode === 'PERMISSION_CONFIRMATION_REQUIRED' || err?.needsPermissionConfirm) {
    code = 'PERMISSION_CONFIRMATION_REQUIRED';
    suggestion = '该插件声明了需要您确认的权限，请点击「激活」并在权限确认提示中审核授权。';
  } else if (rawCode === 'PERMISSION_DENIED' || /Permission denied/i.test(message)) {
    code = 'PERMISSION_DENIED';
    suggestion = '该插件缺少必要权限授权，请重新安装并确认授权或检查信任等级。';
  } else if (rawCode === 'CIRCUIT_OPEN' || /CIRCUIT_OPEN/.test(message)) {
    code = 'CIRCUIT_OPEN';
    suggestion = '插件短时间内多次失败已触发熔断保护，请点击「解除熔断并激活」重试。';
  } else if (rawCode === 'EADDRINUSE' || /EADDRINUSE|GATEWAY_PORT_OCCUPIED|port.*in use/i.test(message)) {
    code = 'PORT_IN_USE';
    suggestion = '插件监听端口已被占用，请在下方配置中修改端口或结束占用进程后重试激活。';
  } else if (/Worker init timeout|Worker exited|Worker crashed/i.test(message)) {
    code = /timeout/i.test(message) ? 'WORKER_TIMEOUT' : 'WORKER_CRASHED';
    suggestion = '插件独立进程启动超时或异常退出，请查看错误详情后尝试重新激活。';
  } else if (stage === 'renderer') {
    code = 'RENDERER_INJECT_FAILED';
    suggestion = '插件后端已运行但页面渲染层注入失败，请点击「重新激活」或「重新载入」重试。';
  }

  return {
    code,
    stage,
    message,
    stack: typeof err?.stack === 'string' ? err.stack : null,
    suggestion,
    at: Date.now()
  };
}

function createScopedHostControl(pluginId, permissions, invokeFn) {
  const perms = Array.isArray(permissions) ? permissions : [];
  if (!perms.includes('host:control')) return undefined;
  return {
    async invoke(routePath, body = {}) {
      const raw = String(routePath || '').trim();
      const normalized = raw.startsWith('/') ? raw : `/${raw}`;
      if (!HOST_CONTROL_ROUTE_ALLOWLIST.includes(normalized)) {
        throw Object.assign(new Error(`HOST_CONTROL_ROUTE_BLOCKED: ${pluginId} cannot invoke ${normalized}`), {
          code: 'HOST_CONTROL_ROUTE_BLOCKED'
        });
      }
      return await invokeFn(normalized, body);
    }
  };
}

const DEFAULT_HOST_SETTINGS = Object.freeze({
  themeMode: 'auto',
  heatPreset: 'purple',
  customColors: {},
  topbarPins: {},
  topbarOrder: [],
  maxVisibleUnits: 6,
  showTopbarEntry: true,
  injectNativeSettings: true,
  enableNativeI18n: true,
  autoSyncNativeOnInstall: true,
  hideTrayIcon: false,
  updateChannel: 'stable',
  autoUpdateMode: 'notify',
  updateCheckInterval: '6h',
  updateSourcePreference: 'auto',
  npmRegistryUrl: '',
  githubToken: '',
  targetAppPath: '',
  worktreeExposure: DEFAULT_WORKTREE_EXPOSURE_CONFIG
});

const VALID_THEME_MODES = new Set(['auto', 'light', 'dark']);

function isPlainObj(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function tryRebuildHostRenderer(hostBundlePath) {
  const targetBundle = path.resolve(hostBundlePath || DEFAULT_HOST_BUNDLE_PATH);
  const defaultBundle = path.resolve(DEFAULT_HOST_BUNDLE_PATH);
  if (targetBundle !== defaultBundle) {
    return { attempted: false, rebuilt: false };
  }
  const buildScriptPath = path.resolve(__dirname, '..', '..', 'scripts', 'build-renderer.js');
  const runtimeSrcPath = path.resolve(__dirname, '..', 'renderer', 'host-runtime.js');
  if (!fs.existsSync(buildScriptPath) || !fs.existsSync(runtimeSrcPath)) {
    return { attempted: false, rebuilt: false };
  }
  try {
    const resolved = require.resolve(buildScriptPath);
    delete require.cache[resolved];
  } catch {}
  const { buildHostRenderer } = require(buildScriptPath);
  const res = buildHostRenderer();
  return { attempted: true, rebuilt: true, outFile: res.outFile, bytes: res.bytes };
}

/** @param {Record<string, any>} [patch] @param {Record<string, any>} [base] */
function normalizeHostSettings(patch = {}, base = DEFAULT_HOST_SETTINGS) {
  const srcBase = isPlainObj(base) ? base : DEFAULT_HOST_SETTINGS;
  const srcPatch = isPlainObj(patch) ? patch : {};

  const rawTheme = srcPatch.themeMode !== undefined ? srcPatch.themeMode : srcBase.themeMode;
  const themeMode = VALID_THEME_MODES.has(rawTheme) ? rawTheme : DEFAULT_HOST_SETTINGS.themeMode;

  const rawPreset = srcPatch.heatPreset !== undefined ? srcPatch.heatPreset : srcBase.heatPreset;
  const heatPreset = typeof rawPreset === 'string' && rawPreset.trim()
    ? rawPreset.trim()
    : DEFAULT_HOST_SETTINGS.heatPreset;

  let customColors = isPlainObj(srcBase.customColors) ? { ...srcBase.customColors } : {};
  if (srcPatch.customColors !== undefined) {
    if (isPlainObj(srcPatch.customColors)) {
      const keys = Object.keys(srcPatch.customColors);
      if (keys.length === 0) {
        customColors = {};
      } else {
        for (const k of keys) {
          const v = srcPatch.customColors[k];
          if (v === null || v === undefined || v === '') {
            delete customColors[k];
          } else if (typeof v === 'string') {
            customColors[k] = v;
          }
        }
      }
    }
  }

  const topbarPins = isPlainObj(srcBase.topbarPins) ? { ...srcBase.topbarPins } : {};
  if (isPlainObj(srcPatch.topbarPins)) {
    for (const [k, v] of Object.entries(srcPatch.topbarPins)) {
      if (v === null || v === undefined) {
        delete topbarPins[k];
      } else {
        topbarPins[k] = Boolean(v);
      }
    }
  }

  const rawOrder = Array.isArray(srcPatch.topbarOrder)
    ? srcPatch.topbarOrder
    : (Array.isArray(srcBase.topbarOrder) ? srcBase.topbarOrder : []);
  const topbarOrder = Array.from(new Set(rawOrder.filter((x) => typeof x === 'string' && x.trim())));

  const rawMax = srcPatch.maxVisibleUnits !== undefined ? srcPatch.maxVisibleUnits : srcBase.maxVisibleUnits;
  const parsedMax = Number(rawMax);
  const maxVisibleUnits = Number.isFinite(parsedMax) && parsedMax >= 1
    ? Math.min(32, Math.floor(parsedMax))
    : DEFAULT_HOST_SETTINGS.maxVisibleUnits;

  const showTopbarEntry = srcPatch.showTopbarEntry !== undefined
    ? Boolean(srcPatch.showTopbarEntry)
    : (srcBase.showTopbarEntry !== undefined ? Boolean(srcBase.showTopbarEntry) : DEFAULT_HOST_SETTINGS.showTopbarEntry);

  const injectNativeSettings = srcPatch.injectNativeSettings !== undefined
    ? Boolean(srcPatch.injectNativeSettings)
    : (srcBase.injectNativeSettings !== undefined ? Boolean(srcBase.injectNativeSettings) : DEFAULT_HOST_SETTINGS.injectNativeSettings);

  const enableNativeI18n = srcPatch.enableNativeI18n !== undefined
    ? Boolean(srcPatch.enableNativeI18n)
    : (srcBase.enableNativeI18n !== undefined ? Boolean(srcBase.enableNativeI18n) : DEFAULT_HOST_SETTINGS.enableNativeI18n);

  const autoSyncNativeOnInstall = srcPatch.autoSyncNativeOnInstall !== undefined
    ? Boolean(srcPatch.autoSyncNativeOnInstall)
    : (srcBase.autoSyncNativeOnInstall !== undefined ? Boolean(srcBase.autoSyncNativeOnInstall) : DEFAULT_HOST_SETTINGS.autoSyncNativeOnInstall);

  const hideTrayIcon = srcPatch.hideTrayIcon !== undefined
    ? Boolean(srcPatch.hideTrayIcon)
    : (srcBase.hideTrayIcon !== undefined ? Boolean(srcBase.hideTrayIcon) : DEFAULT_HOST_SETTINGS.hideTrayIcon);

  const rawChannel = srcPatch.updateChannel !== undefined ? srcPatch.updateChannel : srcBase.updateChannel;
  const updateChannel = VALID_UPDATE_CHANNELS.has(rawChannel) ? rawChannel : DEFAULT_HOST_SETTINGS.updateChannel;

  const rawAutoMode = srcPatch.autoUpdateMode !== undefined ? srcPatch.autoUpdateMode : srcBase.autoUpdateMode;
  const autoUpdateMode = VALID_AUTO_UPDATE_MODES.has(rawAutoMode) ? rawAutoMode : DEFAULT_HOST_SETTINGS.autoUpdateMode;

  const rawCheckInterval = srcPatch.updateCheckInterval !== undefined ? srcPatch.updateCheckInterval : srcBase.updateCheckInterval;
  const updateCheckInterval = VALID_CHECK_INTERVALS.has(rawCheckInterval) ? rawCheckInterval : DEFAULT_HOST_SETTINGS.updateCheckInterval;

  const rawSourcePref = srcPatch.updateSourcePreference !== undefined ? srcPatch.updateSourcePreference : srcBase.updateSourcePreference;
  const updateSourcePreference = VALID_SOURCE_PREFERENCES.has(rawSourcePref) ? rawSourcePref : DEFAULT_HOST_SETTINGS.updateSourcePreference;

  /** @type {string} */
  let npmRegistryUrl = DEFAULT_HOST_SETTINGS.npmRegistryUrl;
  if (srcPatch.npmRegistryUrl !== undefined) {
    const rawUrl = String(srcPatch.npmRegistryUrl || '').trim();
    npmRegistryUrl = rawUrl === '' ? '' : (normalizeNpmRegistryUrl(rawUrl) || normalizeNpmRegistryUrl(srcBase.npmRegistryUrl));
  } else if (typeof srcBase.npmRegistryUrl === 'string') {
    npmRegistryUrl = normalizeNpmRegistryUrl(srcBase.npmRegistryUrl);
  }

  let githubToken = typeof srcBase.githubToken === 'string' ? srcBase.githubToken.trim() : '';
  if (srcPatch.githubToken !== undefined) {
    githubToken = typeof srcPatch.githubToken === 'string' ? srcPatch.githubToken.trim() : '';
  }

  let targetAppPath = typeof srcBase.targetAppPath === 'string' && !srcBase.targetAppPath.includes('\0')
    ? srcBase.targetAppPath.trim()
    : '';
  if (srcPatch.targetAppPath !== undefined) {
    if (srcPatch.targetAppPath === null || srcPatch.targetAppPath === '') {
      targetAppPath = '';
    } else if (typeof srcPatch.targetAppPath === 'string' && !srcPatch.targetAppPath.includes('\0')) {
      targetAppPath = srcPatch.targetAppPath.trim();
    }
  }

  const worktreeExposure = normalizeWorktreeExposureConfig(
    srcPatch.worktreeExposure !== undefined ? srcPatch.worktreeExposure : srcBase.worktreeExposure,
    srcBase.worktreeExposure || DEFAULT_WORKTREE_EXPOSURE_CONFIG
  );

  return {
    themeMode,
    heatPreset,
    customColors,
    topbarPins,
    topbarOrder,
    maxVisibleUnits,
    showTopbarEntry,
    injectNativeSettings,
    enableNativeI18n,
    autoSyncNativeOnInstall,
    hideTrayIcon,
    updateChannel,
    autoUpdateMode,
    updateCheckInterval,
    updateSourcePreference,
    npmRegistryUrl,
    githubToken,
    targetAppPath,
    worktreeExposure
  };
}

function sanitizeHostSettings(raw = {}) {
  const normalized = normalizeHostSettings(raw, DEFAULT_HOST_SETTINGS);
  const rawToken = typeof normalized.githubToken === 'string' ? normalized.githubToken.trim() : '';
  const envToken = String(process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '').trim();
  const { githubToken: _omit, ...publicSettings } = normalized;
  return {
    ...publicSettings,
    githubTokenConfigured: Boolean(rawToken || envToken),
    githubTokenSource: rawToken ? 'settings' : (envToken ? 'env' : 'none')
  };
}

function computeChangedKeys(prevObj, nextObj) {
  const prev = isPlainObj(prevObj) ? prevObj : {};
  const next = isPlainObj(nextObj) ? nextObj : {};
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
  const changed = [];
  for (const k of keys) {
    if (JSON.stringify(prev[k]) !== JSON.stringify(next[k])) {
      changed.push(k);
    }
  }
  return changed;
}

function resolvePluginSettingsWithDefaults(schema, rawValues = {}) {
  const raw = isPlainObj(rawValues) ? rawValues : {};
  if (!schema || !Array.isArray(schema.fields)) {
    return { ...raw };
  }
  const direct = validateSettingsValues(schema, raw);
  if (direct.ok) {
    return { ...direct.values };
  }
  // 容错：磁盘存在个别脏字段时逐字段回退到 schema 默认值，同时保留非 schema 内部键
  const fallback = {};
  const schemaKeys = new Set();
  for (const field of schema.fields) {
    schemaKeys.add(field.key);
    const single = validateSettingsValues({ fields: [field] }, { [field.key]: raw[field.key] });
    if (single.ok && field.key in single.values) {
      fallback[field.key] = single.values[field.key];
    } else if (field.default !== undefined) {
      fallback[field.key] = field.default;
    }
  }
  for (const [k, v] of Object.entries(raw)) {
    if (schemaKeys.has(k) || v === undefined) continue;
    fallback[k] = v;
  }
  return fallback;
}

const RESTRICTED_EXTERNAL_WRITE_PATTERNS = Object.freeze([
  /(?:^|\/)Library\/Launch(?:Agents|Daemons)(?:$|\/)/i,
  /(?:^|\/)\.config(?:$|\/)/i,
  /(?:^|\/)\.agy-daddy(?:$|\/)/i,
  /^\/(?:usr\/local\/(?:bin|sbin)|opt\/homebrew\/(?:bin|sbin)|usr\/bin|bin|sbin|usr\/sbin)(?:$|\/)/i
]);

function normalizeForwardPath(p) {
  return String(p || '').replace(/\\/g, '/').replace(/\/+$/, '') || '/';
}

function isPathInsideBase(candidatePath, basePath) {
  const isWin = process.platform === 'win32';
  const normCand = normalizeForwardPath(candidatePath);
  const normBase = normalizeForwardPath(basePath);
  const cmpCand = isWin ? normCand.toLowerCase() : normCand;
  const cmpBase = isWin ? normBase.toLowerCase() : normBase;
  if (cmpBase === '/') return true;
  return cmpCand === cmpBase || cmpCand.startsWith(`${cmpBase}/`);
}

function isExternalWriteGrantPathSafe(rawPath, homeDir, stateDir) {
  const check = isPathSafeForPermission(rawPath, homeDir);
  if (!check.ok) return { ok: false, reason: 'FORBIDDEN_FS_PATH' };

  const candidates = [check.resolved, check.real].filter(Boolean);
  for (const cand of candidates) {
    const norm = normalizeForwardPath(cand);
    if (RESTRICTED_EXTERNAL_WRITE_PATTERNS.some((re) => re.test(norm))) {
      return { ok: false, reason: 'RESTRICTED_SYSTEM_OR_CONFIG_PATH' };
    }
    if (stateDir) {
      if (isPathInsideBase(cand, path.resolve(stateDir)) || isPathInsideBase(cand, safeRealpath(stateDir))) {
        return { ok: false, reason: 'HOST_STATE_DIR_FORBIDDEN' };
      }
    }
  }
  return { ok: true, resolved: check.resolved, real: check.real };
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function acquireDaemonLock(lockPath) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      const payload = { pid: process.pid, startedAt: Date.now() };
      fs.writeFileSync(fd, JSON.stringify(payload, null, 2), 'utf8');
      fs.closeSync(fd);
      return payload;
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      const existing = safeReadJsonSync(lockPath, null, { quarantineCorrupt: false }).data;
      if (existing?.pid && isPidAlive(Number(existing.pid))) {
        throw Object.assign(new Error(`DAEMON_ALREADY_RUNNING: agy-daddyd is already running (PID ${existing.pid})`), {
          code: 'DAEMON_ALREADY_RUNNING',
          existingPid: existing.pid
        });
      }
      try { fs.unlinkSync(lockPath); } catch {}
    }
  }
  throw new Error(`Failed to acquire daemon lock at ${lockPath}`);
}

function releaseDaemonLock(lockPath, pid = process.pid) {
  try {
    if (!fs.existsSync(lockPath)) return;
    const disk = safeReadJsonSync(lockPath, null, { quarantineCorrupt: false }).data;
    if (!disk || Number(disk.pid) === pid) {
      fs.unlinkSync(lockPath);
    }
  } catch {}
}

const DEFAULT_PLUGIN_ACTIVATION_CONCURRENCY = 6;
const DEFAULT_PLUGIN_DEACTIVATE_TIMEOUT_MS = 1000;
const DEFAULT_PLUGIN_STOP_CONCURRENCY = 12;
const DEFAULT_STOP_DEACTIVATE_BUDGET_MS = 3500;
const DEFAULT_STOP_STAGE_TIMEOUT_MS = 1200;
const SLOW_PLUGIN_DEACTIVATE_THRESHOLD_MS = 300;

async function runWithTimeout(fnOrPromise, timeoutMs) {
  const startedAt = Date.now();
  let timer = null;
  try {
    const task = Promise.resolve()
      .then(() => (typeof fnOrPromise === 'function' ? fnOrPromise() : fnOrPromise))
      .catch(() => undefined);
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      await task;
      return { timedOut: false, durationMs: Date.now() - startedAt };
    }
    const timedOut = await Promise.race([
      task.then(() => false),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(true), timeoutMs);
        if (typeof timer.unref === 'function') timer.unref();
      })
    ]);
    return { timedOut, durationMs: Date.now() - startedAt };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * 将插件条目按 provides/consumes 依赖关系分组为拓扑波次（同波次互不依赖，可并发激活）。
 */
function buildDependencyWaves(entries) {
  const list = Array.isArray(entries) ? entries.filter((item) => item?.manifest?.id) : [];
  if (list.length === 0) return [];

  const byId = new Map();
  const providers = new Map();
  for (const item of list) {
    byId.set(item.manifest.id, item);
    for (const svc of Object.keys(item.manifest.provides?.services || {})) {
      providers.set(svc, item.manifest.id);
    }
  }

  const inDegree = new Map();
  const dependents = new Map();
  for (const item of list) {
    const id = item.manifest.id;
    const deps = new Set();
    for (const depSvc of Object.keys(item.manifest.consumes || {})) {
      const providerId = providers.get(depSvc);
      if (providerId && providerId !== id && byId.has(providerId)) {
        deps.add(providerId);
      }
    }
    inDegree.set(id, deps.size);
    for (const providerId of deps) {
      if (!dependents.has(providerId)) {
        dependents.set(providerId, new Set());
      }
      dependents.get(providerId).add(id);
    }
  }

  const waves = [];
  const placed = new Set();
  let current = list.filter((item) => inDegree.get(item.manifest.id) === 0);

  while (current.length > 0) {
    waves.push(current);
    const next = [];
    for (const item of current) {
      const id = item.manifest.id;
      placed.add(id);
      for (const depId of dependents.get(id) || []) {
        const nextDeg = (inDegree.get(depId) || 0) - 1;
        inDegree.set(depId, nextDeg);
        if (nextDeg === 0) {
          next.push(byId.get(depId));
        }
      }
    }
    current = next;
  }

  // 静态依赖环兜底：保留剩余未入波节点，避免丢弃插件
  const remaining = list.filter((item) => !placed.has(item.manifest.id));
  if (remaining.length > 0) {
    waves.push(remaining);
  }
  return waves;
}

class AgyDaddyDaemon extends EventEmitter {
  constructor(options = {}) {
    super();
    this.options = options;
    this.stateDir = getStateDir(options);
    this.lockPath = path.join(this.stateDir, 'daemon.lock');
    this.bus = options.bus || new FourRealmBus({ timeoutMs: options.busTimeoutMs || 5000 });
    this.bridge = options.bridge || new DynamicBridgeServer({ origin: options.origin || '*' });
    this.rpcTransport = options.rpcTransport || createRpcTransport(options);
    this.marketplaceStats = options.marketplaceStats || new MarketplaceStatsService({
      stateDir: this.stateDir,
      fetch: options.statsFetch || options.fetch,
      ttlMs: options.marketStatsTtlMs,
      timeoutMs: options.marketStatsTimeoutMs,
      githubToken: options.githubToken || this.getRawHostSettings().githubToken || undefined,
      allowNetworkInTest: options.allowNetworkInTest
    });
    this.marketplaceSources = options.marketplaceSources || new MarketplaceSourceService({
      stateDir: this.stateDir,
      hostRoot: HOST_ROOT,
      workspaceRoot: options.workspaceRoot,
      registryPath: options.registryPath,
      officialRegistryUrl: options.officialRegistryUrl,
      fetch: options.marketplaceFetch || options.fetch,
      gitRunner: options.gitRunner,
      allowNetworkInTest: options.allowNetworkInTest,
      ttlMs: options.marketplaceTtlMs
    });
    const hubMode = options.mode === 'hub' || Boolean(options.hubProxy?.enabled);
    this.hubProxyMode = hubMode;
    this.hubProxyServer = null;
    if (options.injector) {
      this.injector = options.injector;
    } else if (hubMode) {
      this.injector = new HubProxyInjector({
        bridge: this.bridge,
        getBridgePort: () => this.bridge.port,
        getHostToken: () => this.bridge.hostToken,
        antigravityVersion: this.options.antigravityVersion || '2.41.1',
        getHostSettings: () => this.getHostSettings(),
        getPluginMetaMap: () => this.buildPluginMetaMap(),
        getPluginSettings: (pluginId) => this.getPluginSettings(pluginId),
        onPluginInjectError: (pluginId, err) => this.recordPluginDiagnostic(pluginId, err, 'renderer'),
        onPluginInjectSuccess: (pluginId) => {
          if (this.pluginErrors.get(pluginId)?.stage === 'renderer') {
            this.pluginErrors.delete(pluginId);
          }
        }
      });
    } else {
      this.injector = new CdpInjector({
        bridgePort: () => this.bridge.port,
        hostToken: () => this.bridge.hostToken,
        stateDir: this.stateDir,
        anchorsPath: this.options.anchorsPath,
        antigravityVersion: this.options.antigravityVersion || '2.33.0',
        bus: this.bus,
        WebSocket: options.WebSocket,
        cdpOptions: options.cdpOptions,
        hostBundlePath: options.hostBundlePath,
        reinjectDebounceMs: options.reinjectDebounceMs,
        getHostSettings: () => this.getHostSettings(),
        getPluginMetaMap: () => this.buildPluginMetaMap(),
        getPluginSettings: (pluginId) => this.getPluginSettings(pluginId),
        onPluginInjectError: (pluginId, err) => this.recordPluginDiagnostic(pluginId, err, 'renderer'),
        onPluginInjectSuccess: (pluginId) => {
          if (this.pluginErrors.get(pluginId)?.stage === 'renderer') {
            this.pluginErrors.delete(pluginId);
          }
        }
      });
    }
    this.activePlugins = new Map(); // pluginId -> record
    this.commands = new Map();      // commandId -> { pluginId, commandId, handler }
    this.registerCommand('__host__', 'host.focusWindow', (opts = {}) => this.focusAntigravityWindow(opts));
    this.registerCommand('__host__', 'host.openSession', (cascadeId, opts = {}) => this.openAntigravitySession(cascadeId, opts));
    this.registerCommand('__host__', 'host.openPluginSettings', async (opts = {}) => {
      const res = await this.openPluginSettings(opts);
      if (res?.ok && res.via === 'cdp') {
        await this.focusAntigravityWindow().catch(() => {});
      }
      return res;
    });
    this.settingsListeners = new Map(); // pluginId -> Set<fn>
    this.crashTracker = new Map();  // pluginId -> number[] timestamps
    this.pluginErrors = new Map();  // pluginId -> { code, stage, message, suggestion, at }
    this.health = new HostHealth({
      ...options,
      stateDir: this.stateDir,
      getBridgePort: () => this.bridge.port,
      getSession: (id) => this.injector.sessions?.get(id),
      getPlugins: () => this.getHostHealthPlugins(),
      emit: (event, data) => this.emit(event, data),
      onHistoryError: (result) => this.emit('host-health:persistence-error', result)
    });
    this.injector.on?.('reinjectionFailed', (error) => this.health.recordInjection(error));
    this.injector.on?.('reinjected', ({ targetId }) => this.health.recordInjection({ targetId }));
    this.injector.on?.('nativeI18nDiagnostic', (detail) => {
      const level = detail?.type === 'fallback' ? 'warn' : 'info';
      this.hostLogger?.log?.(level, 'native-i18n', `Native i18n ${detail?.type || 'diagnostic'}`, detail);
    });
    this._liveWorkers = new Set();  // tracks all forked plugin workers including in-flight init
    this._activatingInactivePromise = null;
    this._activatingInactiveMeta = null;
    this.sessionProxyFallback = null; // { server, pluginId, port, reason, since }
    this.pendingHostRestart = null;   // { required: true, reason, pluginId, displayName, action, message, since }
    this.lastHostLaunchUsedProxy = false;
    this.lastHostLaunchProxyPort = null;
    this.crashWindowMs = Number(options.crashWindowMs) > 0 ? Number(options.crashWindowMs) : 60000;
    this.maxCrashes = Number(options.maxCrashes) > 0 ? Number(options.maxCrashes) : 3;
    this._ownsTrayManager = !options.trayManager;
    this.trayManager = options.trayManager || new TrayManager({
      bus: this.bus,
      stateDir: this.stateDir,
      appName: 'Agy-Daddy Launcher',
      recordFailure: (pluginId, err) => this.recordPluginFailure(pluginId, err),
      executeCommand: (cmdId, args, opts) => this.executeCommand(cmdId, args, opts),
      ...(options.trayOptions || {})
    });
    if (typeof this.trayManager.setActionHandlers === 'function') {
      this.trayManager.setActionHandlers({
        executeCommand: (cmdId, args, opts) => this.executeCommand(cmdId, args, opts)
      });
    }
    this.overlayManager = options.overlayManager || new OverlayManager({
      bus: this.bus,
      stateDir: this.stateDir,
      ...(options.overlayOptions || {})
    });
    this.notificationManager = options.notificationManager || new NotificationManager({
      stateDir: this.stateDir,
      fetch: options.notificationFetch || options.fetch,
      timeoutMs: options.notificationTimeoutMs,
      maxRetries: options.notificationMaxRetries,
      retryDelayMs: options.notificationRetryDelayMs,
      sendTimeoutMs: options.notificationSendTimeoutMs,
      getExtraSecrets: () => this.getAllPluginSecretValues()
    });
    this.taskEventMonitor = options.taskEventMonitor || new TaskEventMonitor({
      rpcTransport: this.rpcTransport,
      bus: this.bus,
      notificationManager: this.notificationManager,
      pollIntervalMs: options.taskMonitorPollIntervalMs
    });
    this.running = false;
    this.lockAcquired = false;
    this.workspaceOrg = options.workspaceOrg || createWorkspaceOrgRuntime();
    this._activeUpdateWatchdogs = new Map();
    this.updateScheduler = options.updateScheduler || new UpdateScheduler({
      ...options,
      stateDir: this.stateDir,
      daemon: this
    });
    this.redactor = options.redactor || createRedactor({
      rules: loadUserRedactionRules({ stateDir: this.stateDir }),
      customRuleTimeoutMs: 25,
      customRulesBudgetMs: 50,
      maxRulesPerSource: 32,
      onRuleTimeout: (rule) => {
        const pluginId = typeof rule?.source === 'string' && rule.source.startsWith('plugin:')
          ? rule.source.slice('plugin:'.length)
          : 'host';
        this.hostLogger?.warn('redactor', `Custom redaction rule "${rule?.id || 'unknown'}" exceeded 25ms timeout and was automatically disabled`);
        this.recordCapabilityAudit(pluginId, 'T2', {
          capability: 'host:redactor',
          action: 'rule-timeout-disabled',
          target: String(rule?.id || 'unknown'),
          outcome: 'denied',
          errorCode: 'REDACTION_RULE_TIMEOUT',
          errorMessage: 'Custom redaction rule exceeded 25ms execution timeout and was auto-disabled'
        });
      },
      onBudgetExhausted: (info) => {
        this.hostLogger?.warn('redactor', `Custom redaction rules total budget (${info.budgetMs}ms) exhausted; skipped ${info.skippedCount} remaining rule(s)`);
        this.recordCapabilityAudit('host', 'T0', {
          capability: 'host:redactor',
          action: 'redactor-budget-exhausted',
          target: `skipped:${info.skippedCount}`,
          outcome: 'denied',
          errorCode: 'REDACTION_BUDGET_EXHAUSTED',
          errorMessage: `Custom redaction rules exceeded ${info.budgetMs}ms per-call budget`
        });
      }
    });
    this.pluginRedactorDisposers = new Map();
    this.hostLogger = options.hostLogger || new HostLogger({
      stateDir: this.stateDir,
      redactor: this.redactor,
      getExtraSecrets: () => this.collectKnownSecrets()
    });
    if (this._ownsTrayManager && !this.trayManager.logger) {
      this.trayManager.logger = this.hostLogger;
    }
    this.auditLogger = options.auditLogger || new CapabilityAuditLogger({
      stateDir: this.stateDir,
      redactor: this.redactor,
      getExtraSecrets: () => this.collectKnownSecrets()
    });
    this.approvalQueue = options.approvalQueue || new ApprovalQueue({
      bus: this.bus,
      notificationManager: this.notificationManager,
      auditLogger: this.auditLogger,
      redactor: this.redactor,
      getExtraSecrets: () => this.collectKnownSecrets()
    });
    this.gitService = options.gitService || new HostGitService({
      stateDir: this.stateDir,
      redactor: this.redactor,
      approvalQueue: this.approvalQueue,
      getExtraSecrets: () => this.collectKnownSecrets()
    });
    this.githubService = options.githubService || new HostGitHubService({
      redactor: this.redactor,
      approvalQueue: this.approvalQueue,
      getExtraSecrets: () => this.collectKnownSecrets()
    });
    this.externalAgentManager = options.externalAgentManager || new ExternalAgentManager({
      defaultCwd: options.workspaceRoot || process.cwd(),
      stateDir: this.stateDir,
      hostLogger: this.hostLogger,
      redactor: this.redactor,
      gitService: this.gitService,
      approvalQueue: this.approvalQueue,
      bus: this.bus,
      auditLogger: this.auditLogger,
      getPluginConfig: (pId) => this.getPluginSettings(pId),
      browseExecutable: (opts) => this.browseExecutableFile(opts)
    });
    this.worktreeSessionRegistry = options.worktreeSessionRegistry || new WorktreeSessionRegistry({
      worktreeDiscovery: this.workspaceOrg?.worktreeDiscovery || null,
      taskEventMonitor: this.taskEventMonitor,
      externalAgentManager: this.externalAgentManager,
      approvalQueue: this.approvalQueue,
      gitService: this.gitService,
      bus: this.bus,
      exposureConfig: this.getRawHostSettings().worktreeExposure,
      initialRoots: options.workspaceRoot ? [options.workspaceRoot] : []
    });
    if (typeof this.gitService?.setActiveWorktreeSessionChecker === 'function') {
      const { canonicalKey } = require('./workspace-org/path-canonicalizer');
      this.gitService.setActiveWorktreeSessionChecker((worktreePath) => {
        const targetKey = canonicalKey(worktreePath);
        const list = this.worktreeSessionRegistry?.getStateSnapshot?.()?.items || [];
        return list.filter((rec) => {
          const recKey = rec?.worktreePath ? canonicalKey(rec.worktreePath) : '';
          return recKey && targetKey && recKey === targetKey
            && (rec.status === 'running' || rec.status === 'needs_approval');
        });
      });
    }
  }

  getHostHealthPlugins() {
    const installed = this.options.plugins || Object.values(safeReadJsonSync(
      getInstalledIndexPath(this.options), null, { quarantineCorrupt: false }
    ).data?.plugins || {});
    const records = new Map(installed
      .filter((p) => p?.id).map((p) => [p.id, p]));
    for (const [id, plugin] of this.activePlugins) {
      if (!records.has(id)) records.set(id, plugin.record);
    }
    return Array.from(records, ([id, record]) => {
      const active = this.activePlugins.get(id);
      const diagnostic = this.pluginErrors.get(id);
      let manifest = active?.manifest;
      if (!manifest && record?.installPath) {
        try { manifest = readManifestFromDir(record.installPath); } catch {}
      }
      const enabled = record?.enabled !== false;
      let nodeState = 'disabled';
      if (enabled) {
        if (manifest && !manifest.main) nodeState = 'not_applicable';
        else if (active) nodeState = 'active';
        else nodeState = diagnostic ? 'error' : 'inactive';
      }
      const trustPolicy = active?.trustPolicy || (manifest
        ? evaluateTrustPolicy(manifest, record?.trustLevel || 'T2', record?.grantedPermissions || [])
        : { trustLevel: record?.trustLevel || 'T2', granted: record?.grantedPermissions || [] });
      const isolationReport = manifest
        ? buildPluginCapabilityReport(manifest, trustPolicy, this.resolvePluginIsolationMeta(id, active))
        : null;
      return {
        id,
        name: this.pickLocaleText(manifest?.displayName, id),
        enabled,
        manifest,
        nodeState,
        trustLevel: trustPolicy.trustLevel,
        isolationReport,
        lastError: diagnostic?.message || active?.lastError || null,
        lastErrorStack: diagnostic?.stack || null,
        lastErrorAt: diagnostic?.at || null
      };
    });
  }

  getHostHealth() {
    const snap = this.health.snapshot();
    if (this.trayManager && this.trayManager.managed && typeof this.trayManager.applyHostHealth === 'function') {
      void this.trayManager.applyHostHealth(snap).catch(() => {});
    }
    return snap;
  }

  collectKnownSecrets() {
    let sourceTokens = [];
    try {
      sourceTokens = this.marketplaceSources?.getAllSecretTokens?.() || [];
    } catch {}
    let rawGithubToken = '';
    try {
      rawGithubToken = this.getRawHostSettings()?.githubToken || '';
    } catch {}
    return [
      this.bridge?.hostToken,
      ...(this.bridge?.pluginTokens?.values() || []),
      ...sourceTokens,
      ...(this.notificationManager?.getAllSecretValues?.() || []),
      ...this.getAllPluginSecretValues(),
      ...(rawGithubToken ? [rawGithubToken] : []),
      ...(this.options.extraSecrets || [])
    ].filter((v) => typeof v === 'string' && v.trim().length > 0);
  }

  getAllPluginSecretValues() {
    const out = new Set();
    const candidates = new Map();
    for (const [pid, entry] of this.activePlugins.entries()) {
      candidates.set(pid, { manifest: entry?.manifest || null, installPath: entry?.record?.installPath || null });
    }
    try {
      const idx = readInstalledIndex(this.options).plugins || {};
      for (const [pid, rec] of Object.entries(idx)) {
        if (!candidates.has(pid)) {
          candidates.set(pid, { manifest: null, installPath: rec?.installPath || null });
        }
      }
    } catch {}
    for (const [pid, meta] of candidates.entries()) {
      try {
        const schema = this.loadPluginSettingsSchema(pid, meta.manifest, meta.installPath);
        const secretFields = Array.isArray(schema?.fields)
          ? schema.fields.filter((f) => f && f.key && (f.secret === true || f.writeOnly === true))
          : [];
        if (secretFields.length === 0) continue;
        const store = new PluginDataStore(assertSafePluginId(pid), this.options);
        const raw = store.readJson('settings.json', {}).data || {};
        for (const f of secretFields) {
          const val = typeof raw[f.key] === 'string' ? raw[f.key].trim() : '';
          if (val.length >= 6) out.add(val);
        }
      } catch {}
    }
    return Array.from(out);
  }

  /** @param {string} pluginId @param {string} [trustLevel] @param {Record<string, any>} [entry] */
  recordCapabilityAudit(pluginId, trustLevel = 'T2', entry = {}) {
    if (!this.auditLogger || !entry || typeof entry !== 'object') return null;
    return this.auditLogger.record({
      ...entry,
      pluginId: pluginId || entry.pluginId || 'unknown',
      trustLevel: trustLevel || entry.trustLevel || 'T2'
    });
  }

  /**
   * 解析 host.control 调用方的可信信任等级（fail-closed：未知值回落 T2）。
   * 注意：`meta` 仅由宿主内部（`buildInProcessHostApi` / worker IPC `hostControl`）注入，
   * 绝不来自插件请求体；若宿主已记录该插件的活跃/安装信任等级，则取更严格（数值更大）的等级，
   * 防止任何陈旧或异常 meta.trustLevel 越权。
   * @param {string} callerPluginId
   * @param {Record<string, any>} [meta]
   * @returns {'T0' | 'T1' | 'T2'}
   */
  resolveHostControlTrustLevel(callerPluginId, meta = {}) {
    /** @param {unknown} raw @returns {'T0' | 'T1' | 'T2' | null} */
    const normalizeLevel = (raw) => {
      if (raw === undefined || raw === null || String(raw).trim() === '') return null;
      const upper = String(raw).trim().toUpperCase();
      if (upper === 'T0' || upper === 'T1' || upper === 'T2') return upper;
      return 'T2';
    };

    const callerActive = this.activePlugins.get(callerPluginId) || null;
    const callerIdxRec = readInstalledIndex(this.options).plugins?.[callerPluginId] || null;
    const recordedLevel = normalizeLevel(
      callerActive?.trustLevel
      || callerActive?.record?.trustLevel
      || callerIdxRec?.trustLevel
      || null
    );
    const metaLevel = normalizeLevel(meta?.trustLevel);

    if (recordedLevel && metaLevel) {
      return HOST_CONTROL_TRUST_RANK[recordedLevel] >= HOST_CONTROL_TRUST_RANK[metaLevel]
        ? recordedLevel
        : metaLevel;
    }
    return recordedLevel || metaLevel || 'T2';
  }

  /**
   * 拦截经由 host.control（插件侧）发起的权限授予、信任等级覆盖、确认绕过及非 T0 高敏路由调用。
   * 仅允许宿主 UI / CLI（非 via === 'host.control'）携带用户显式确认触发。
   * `meta` 为宿主内部注入上下文，不接受插件请求体字段。
   * @param {string} routePath
   * @param {Record<string, any>} body
   * @param {Record<string, any>} [meta]
   */
  assertHostControlPermissionBoundary(routePath, body = {}, meta = {}) {
    if (meta?.via !== 'host.control') return;

    const callerPluginId = String(meta?.pluginId || 'unknown');
    const callerTrustLevel = this.resolveHostControlTrustLevel(callerPluginId, meta);

    const reasons = [];
    const action = String(body?.action || 'get').toLowerCase();
    const isSettingsWrite = action === 'save' || action === 'update';

    if (routePath === '/host/plugins/fs-write-grants' || routePath === '/host/plugins/fs-grants') {
      reasons.push('modify fs grants');
    }

    if (routePath === '/host/tray/invoke' && String(body?.itemId || '').trim() === 'host:quit') {
      reasons.push('quit host daemon via tray invoke');
    }

    if (callerTrustLevel !== 'T0') {
      if (HOST_CONTROL_T0_ONLY_ROUTES.has(routePath)) {
        reasons.push(`invoke ${routePath} as ${callerTrustLevel}`);
      } else if (routePath === '/host/host-settings' && isSettingsWrite) {
        reasons.push(`modify host-settings as ${callerTrustLevel}`);
      } else if (routePath === '/host/settings') {
        const targetPluginId = String(body?.pluginId || '').trim();
        if (targetPluginId && targetPluginId !== callerPluginId) {
          reasons.push(`${isSettingsWrite ? 'modify' : 'read'} settings for ${targetPluginId} as ${callerTrustLevel}`);
        }
      }
    }

    const rawGranted = body?.grantedPermissions;
    const hasGrantedPermissions = Array.isArray(rawGranted)
      ? rawGranted.length > 0
      : (rawGranted !== undefined && rawGranted !== null);
    if (hasGrantedPermissions && [
      '/host/plugins/toggle',
      '/host/plugins/activate',
      '/host/plugins/repair',
      '/host/plugins/install',
      '/host/updates/apply'
    ].includes(routePath)) {
      reasons.push('grant permissions');
    }

    if (routePath === '/host/plugins/install' || routePath === '/host/plugins/repair') {
      if (body?.trustLevel !== undefined && body?.trustLevel !== null && String(body.trustLevel).trim() !== '') {
        reasons.push('override trustLevel');
      }
      if (body?.confirmCrossSourceReplace === true) {
        reasons.push('bypass cross-source confirmation');
      }
      if (body?.syncNative !== undefined && body?.syncNative !== null) {
        reasons.push('override syncNative');
      }
      if (body?.nativeConfig !== undefined && body?.nativeConfig !== null) {
        reasons.push('inject nativeConfig');
      }
    }

    if (routePath === '/host/plugins/uninstall' && body?.confirmNativeDelete === true) {
      reasons.push('bypass native uninstall confirmation');
    }

    if (routePath === '/host/updates/apply') {
      if (body?.approveAllPermissions === true) reasons.push('approveAllPermissions');
      if (body?.allowMajor === true) reasons.push('bypass allowMajor confirmation');
      if (body?.yes === true) reasons.push('bypass confirmation with yes');
    }

    if (reasons.length === 0) {
      return;
    }

    const targetSuffix = body?.pluginId
      ? `:${String(body.pluginId).trim()}`
      : (body?.spec
          ? `:${String(body.spec).trim()}`
          : (body?.itemId
              ? `:${String(body.itemId).trim()}`
              : (body?.commandId
                  ? `:${String(body.commandId).trim()}`
                  : (body?.service ? `:${String(body.service).trim()}` : ''))));

    this.recordCapabilityAudit(callerPluginId, callerTrustLevel, {
      capability: 'host:control',
      action: 'invoke',
      target: `${routePath}${targetSuffix}`,
      outcome: 'denied',
      errorCode: 'PERMISSION_DENIED'
    });

    throw Object.assign(
      new Error(`PERMISSION_DENIED: host.control (${callerTrustLevel}) cannot ${reasons.join(' or ')} via ${routePath}`),
      {
        code: 'PERMISSION_DENIED',
        statusCode: 403
      }
    );
  }

  createPluginRedactorApi(pluginId) {
    const daemon = this;
    if (!daemon.pluginRedactorDisposers.has(pluginId)) {
      daemon.pluginRedactorDisposers.set(pluginId, new Set());
    }
    const disposerSet = daemon.pluginRedactorDisposers.get(pluginId);
    return {
      detect: (text, opts) => daemon.redactor.detect(text, opts),
      redact: (text, opts) => daemon.redactor.redact(text, opts),
      redactObject: (val, opts) => daemon.redactor.redactObject(val, opts),
      listRules: (opts) => daemon.redactor.listRules(opts),
      create: (opts) => daemon.redactor.create(opts),
      registerRule(rule) {
        const dispose = daemon.redactor.registerRule({ ...rule, overrideBuiltins: false, source: `plugin:${pluginId}` });
        disposerSet.add(dispose);
        return () => {
          disposerSet.delete(dispose);
          dispose();
        };
      }
    };
  }

  getDiagnosticHealth() {
    const extraSecrets = this.collectKnownSecrets();
    return sanitizeHostHealth(this.getHostHealth(), {
      ...this.options,
      redactor: this.redactor,
      extraSecrets
    });
  }

  async openPluginSettings(opts = {}) {
    const targetOpts = {
      tab: typeof opts?.tab === 'string' && opts.tab.trim() ? opts.tab.trim() : 'plugins',
      ...(typeof opts?.pluginId === 'string' && opts.pluginId.trim() ? { pluginId: opts.pluginId.trim() } : {})
    };
    if (this.injector && typeof this.injector.openSettingsPanel === 'function') {
      const res = await this.injector.openSettingsPanel(targetOpts).catch(() => ({ ok: false, openedCount: 0 }));
      if ((res?.openedCount || 0) > 0) {
        return { ok: true, via: 'cdp', openedCount: res.openedCount };
      }
    }
    const webCfgPath = path.join(this.stateDir, 'plugins-data', 'agy-daddy.web', 'web-config.json');
    const webCfg = safeReadJsonSync(webCfgPath, null, { quarantineCorrupt: false }).data;
    if (webCfg && Number.isInteger(webCfg.port) && webCfg.token) {
      const url = `http://127.0.0.1:${webCfg.port}/?token=${webCfg.token}#plugins`;
      return { ok: true, via: 'web-url', openedCount: 0, url };
    }
    return { ok: false, via: 'none', openedCount: 0, reason: 'NO_ACTIVE_TARGET' };
  }

  async focusAntigravityWindow(opts = {}) {
    const inspectFn = this.options.inspectHostProcess || inspectAntigravityHostProcess;
    const hostProc = inspectFn(this.options) || { running: false };
    const focusAppFn = this.options.focusAntigravityAppWindow || focusAntigravityAppWindow;
    const platform = this.options.platform || process.platform;
    const env = this.options.env || process.env;

    if (!hostProc.running) {
      if (typeof this.options.onLaunchAntigravity === 'function') {
        const launch = await this.options.onLaunchAntigravity();
        return { ok: Boolean(launch?.ok), via: 'launch', launched: true, launch };
      }
      const osRes = await focusAppFn({
        platform,
        env,
        appPath: this.options.appPath,
        execFileFn: this.options.execFileFn
      });
      return { ok: Boolean(osRes?.ok), via: 'os-launch', os: osRes };
    }

    let cdpRes = { ok: false, focusedCount: 0 };
    if (!opts.skipCdpFocus && this.injector && typeof this.injector.focusWindow === 'function') {
      cdpRes = await this.injector.focusWindow({ targetId: opts.targetId }).catch(() => ({ ok: false, focusedCount: 0 }));
    }
    const osRes = await focusAppFn({
      platform,
      env,
      appPath: hostProc.appPath || this.options.appPath,
      pid: hostProc.pid,
      execFileFn: this.options.execFileFn
    });
    return {
      ok: Boolean(cdpRes?.ok || osRes?.ok),
      via: (cdpRes?.focusedCount || 0) > 0 ? 'cdp+os' : 'os',
      focusedCount: cdpRes?.focusedCount || 0,
      pid: hostProc.pid || null,
      os: osRes
    };
  }

  async openAntigravitySession(cascadeId, opts = {}) {
    const cleanId = String(cascadeId || '').trim();
    if (!cleanId || !/^[a-zA-Z0-9._-]+$/.test(cleanId)) {
      return { ok: false, error: 'INVALID_CASCADE_ID' };
    }
    const inspectFn = this.options.inspectHostProcess || inspectAntigravityHostProcess;
    const hostProc = inspectFn(this.options) || { running: false };

    if (!hostProc.running) {
      const launch = await this.focusAntigravityWindow(opts);
      if (!(this.injector?.sessions?.size > 0)) {
        return { ok: Boolean(launch?.ok), cascadeId: cleanId, navigated: false, via: launch?.via || 'launch' };
      }
    }

    if (this.injector && this.injector.sessions?.size === 0 && hostProc.hasDebugSwitch && opts.tryAttach !== false) {
      await this.injectActiveTargets({ skipActivateInactive: true }).catch(() => {});
    }

    const navRes = this.injector && typeof this.injector.openSession === 'function'
      ? await this.injector.openSession(cleanId).catch(() => ({ ok: false, openedCount: 0 }))
      : { ok: false, openedCount: 0 };

    const focusRes = await this.focusAntigravityWindow({
      ...opts,
      targetId: navRes?.targetId,
      skipCdpFocus: Boolean((navRes?.openedCount || 0) > 0)
    });

    return {
      ok: Boolean(navRes?.ok || focusRes?.ok),
      cascadeId: cleanId,
      navigated: Boolean(navRes?.ok),
      via: navRes?.ok ? 'cdp+os' : (focusRes?.via || 'os'),
      method: navRes?.result?.method || null,
      openedCount: navRes?.openedCount || 0
    };
  }

  getRawHostSettings() {
    const filePath = getHostSettingsPath({ stateDir: this.stateDir });
    const res = safeReadJsonSync(filePath, null, { quarantineCorrupt: true });
    return normalizeHostSettings(res.data || {}, DEFAULT_HOST_SETTINGS);
  }

  getHostSettings() {
    return sanitizeHostSettings(this.getRawHostSettings());
  }

  resolveEffectiveGithubToken() {
    return String(
      this.options.githubToken ||
      this.getRawHostSettings().githubToken ||
      process.env.GITHUB_TOKEN ||
      process.env.GH_TOKEN ||
      ''
    ).trim();
  }

  async syncTrayVisibility(hostSettings = null) {
    const hs = hostSettings || this.getHostSettings();
    /** @type {any} */
    let res = { ok: true, skipped: true };
    if (this.trayManager && this.trayManager.managed && typeof this.trayManager.setVisible === 'function') {
      try {
        res = await this.trayManager.setVisible(hs.hideTrayIcon !== true);
        if (res && res.ok === false) {
          this.hostLogger?.warn('tray', 'Failed to sync tray visibility', {
            hideTrayIcon: hs.hideTrayIcon === true,
            error: res.error || res.reason || 'UNKNOWN'
          });
        }
      } catch (err) {
        this.hostLogger?.error('tray', 'Error syncing tray visibility', {
          hideTrayIcon: hs.hideTrayIcon === true,
          error: err?.message || String(err)
        });
        res = { ok: false, error: err?.message || String(err) };
      }
    }
    if (typeof this.options.onHostSettingsChange === 'function') {
      try {
        this.options.onHostSettingsChange(hs);
      } catch {}
    }
    return res;
  }

  getTargetAppResolution() {
    return resolveTargetAppPath({
      appPath: this.options.appPath,
      stateDir: this.stateDir,
      hostSettings: this.getRawHostSettings(),
      platform: this.options.platform || process.platform,
      env: this.options.env || process.env,
      fsImpl: this.options.fs
    });
  }

  saveHostSettings(patch = {}, opts = {}) {
    const filePath = getHostSettingsPath({ stateDir: this.stateDir });
    const currentRaw = this.getRawHostSettings();
    if (isPlainObj(patch) && patch.targetAppPath !== undefined && patch.targetAppPath !== null && patch.targetAppPath !== '') {
      const validation = validateTargetAppPath(patch.targetAppPath, {
        allowEmpty: true,
        platform: this.options.platform || process.platform,
        fsImpl: this.options.fs
      });
      if (!validation.ok) {
        return {
          ok: false,
          code: validation.code,
          error: validation.error || 'Invalid targetAppPath',
          values: sanitizeHostSettings(currentRaw),
          targetAppResolution: this.getTargetAppResolution()
        };
      }
      patch = { ...patch, targetAppPath: validation.path };
    }
    const nextRaw = normalizeHostSettings(patch, currentRaw);
    const wr = withFileLockSync(filePath, () => safeWriteJsonSync(filePath, nextRaw));
    if (!wr.ok) {
      return { ok: false, error: wr.error || 'Failed to save host settings', values: sanitizeHostSettings(currentRaw) };
    }
    if (nextRaw.githubToken) {
      try { fs.chmodSync(filePath, 0o600); } catch {}
    }
    const sanitizedNext = sanitizeHostSettings(nextRaw);
    if (!opts.skipTraySync) {
      void this.syncTrayVisibility(sanitizedNext).catch(() => {});
    }
    const changedKeys = computeChangedKeys(currentRaw, nextRaw);
    if (changedKeys.includes('githubToken')) {
      try { clearRateLimitHost('api.github.com', { stateDir: this.stateDir }); } catch {}
      if (this.marketplaceStats) {
        this.marketplaceStats.githubToken = this.resolveEffectiveGithubToken() || null;
      }
    }
    if (changedKeys.some((k) => ['updateChannel', 'autoUpdateMode', 'updateCheckInterval', 'updateSourcePreference', 'npmRegistryUrl', 'githubToken'].includes(k))) {
      this.updateScheduler?.reschedule?.();
      this.publishUpdatesState();
    }
    if (changedKeys.includes('worktreeExposure')) {
      this.worktreeSessionRegistry?.setExposureConfig?.(nextRaw.worktreeExposure, { refresh: true });
    }
    if (changedKeys.includes('enableNativeI18n')) {
      void this.applyNativeI18nToSessions(sanitizedNext);
    }
    return { ok: true, values: sanitizedNext };
  }

  async applyNativeI18nToSessions(hostSettings) {
    if (typeof this.injector?.applyNativeI18nSettingsChange !== 'function') return null;
    try {
      const res = await this.injector.applyNativeI18nSettingsChange(hostSettings);
      this.hostLogger?.info?.('native-i18n', `Applied enableNativeI18n=${hostSettings?.enableNativeI18n === true} to live sessions`, {
        sessions: res?.sessions || []
      });
      return res;
    } catch (err) {
      this.hostLogger?.warn?.('native-i18n', 'Failed to apply enableNativeI18n to live sessions', {
        error: err?.message || String(err)
      });
      return null;
    }
  }

  async setWorktreeExposureConfig(config = {}) {
    const nextPatch = config && typeof config === 'object' && !Array.isArray(config) ? config : {};
    const res = this.saveHostSettings({ worktreeExposure: nextPatch });
    if (!res?.ok) {
      throw Object.assign(new Error(res?.error || 'Failed to save worktreeExposure settings'), {
        code: 'HOST_SETTINGS_SAVE_FAILED'
      });
    }
    const normalized = res.values?.worktreeExposure || this.worktreeSessionRegistry?.getExposureConfig?.() || {};
    if (this.worktreeSessionRegistry && typeof this.worktreeSessionRegistry.refreshNow === 'function') {
      await this.worktreeSessionRegistry.refreshNow({ forceProbe: false });
    }
    return normalized;
  }

  serializeWorkerIpcError(err) {
    const extraSecrets = typeof this.collectKnownSecrets === 'function' ? this.collectKnownSecrets() : [];
    const redactText = (text) => (this.redactor && typeof this.redactor.redact === 'function'
      ? this.redactor.redact(String(text || ''), { extraSecrets })
      : String(text || ''));
    const redactObj = (obj) => (this.redactor && typeof this.redactor.redactObject === 'function'
      ? this.redactor.redactObject(obj, { extraSecrets })
      : obj);

    const message = redactText(err?.message || String(err));
    const code = err?.code ? String(err.code) : null;

    const rawDetails = {};
    if (err && typeof err === 'object') {
      if (err.details && typeof err.details === 'object' && !Array.isArray(err.details)) {
        Object.assign(rawDetails, err.details);
      }
      const skipKeys = new Set(['name', 'message', 'stack', 'code', 'cause', 'details']);
      for (const key of Object.keys(err)) {
        if (skipKeys.has(key)) continue;
        const val = err[key];
        if (val === undefined || typeof val === 'function' || typeof val === 'symbol') continue;
        rawDetails[key] = val;
      }
    }

    let details = null;
    if (Object.keys(rawDetails).length > 0) {
      try {
        const jsonSafe = JSON.parse(JSON.stringify(rawDetails));
        if (jsonSafe && typeof jsonSafe === 'object' && !Array.isArray(jsonSafe) && Object.keys(jsonSafe).length > 0) {
          details = redactObj(jsonSafe);
        }
      } catch {}
    }

    return { message, code, details };
  }

  getUpdatesStatus() {
    const cached = getCachedUpdateStatus({
      ...this.options,
      stateDir: this.stateDir,
      hostSettings: this.getHostSettings()
    });
    return {
      ...cached,
      scheduler: this.updateScheduler?.getStatus?.() || {
        enabled: false,
        runningCheck: false,
        applyingUpdate: false,
        lastCheckedAt: cached.lastCheckedAt || null,
        nextCheckAt: null
      },
      recentHistory: readUpdateHistory({ stateDir: this.stateDir, limit: 10 })
    };
  }

  publishUpdatesState(statusOverride = null) {
    try {
      const status = statusOverride && statusOverride.summary ? statusOverride : this.getUpdatesStatus();
      const payload = {
        summary: status.summary,
        scheduler: status.scheduler || this.updateScheduler?.getStatus?.() || null,
        hostVersion: status.hostVersion,
        anchorsVersion: status.anchorsVersion,
        lastCheckedAt: status.lastCheckedAt || null,
        updatedAt: Date.now()
      };
      this.bus.setState('agy-daddy.host', 'state:host.updates@1', payload);
      if (typeof this.trayManager?.setUpdatesSummary === 'function') {
        this.trayManager.setUpdatesSummary(status.summary);
      }
      return payload;
    } catch {
      return null;
    }
  }

  loadPluginSettingsSchema(pluginId, manifestOverride = null, installPathOverride = null) {
    const active = this.activePlugins.get(pluginId);
    let installPath = installPathOverride || active?.record?.installPath || null;
    if (!installPath) {
      const idxRec = readInstalledIndex(this.options).plugins?.[pluginId];
      installPath = idxRec?.installPath || null;
    }
    let manifest = manifestOverride || active?.manifest || null;
    if (!manifest && installPath && fs.existsSync(installPath)) {
      try { manifest = readManifestFromDir(installPath); } catch {}
    }
    const schemaRel = manifest?.contributes?.settings?.schema;
    if (!schemaRel || !installPath) return null;
    const rootAbs = path.resolve(installPath);
    const schemaPath = path.resolve(rootAbs, schemaRel);
    const rootPrefix = rootAbs.endsWith(path.sep) ? rootAbs : `${rootAbs}${path.sep}`;
    if (schemaPath !== rootAbs && !schemaPath.startsWith(rootPrefix)) return null;
    if (!fs.existsSync(schemaPath)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
      const check = validateSettingsSchema(parsed);
      return check.ok ? parsed : null;
    } catch {
      return null;
    }
  }

  getPluginSettings(pluginId, opts = {}) {
    const safeId = assertSafePluginId(pluginId);
    const store = new PluginDataStore(safeId, this.options);
    const raw = store.readJson('settings.json', {}).data || {};
    const schema = opts.schema !== undefined
      ? opts.schema
      : this.loadPluginSettingsSchema(safeId, opts.manifest || null, opts.installPath || null);
    return resolvePluginSettingsWithDefaults(schema, raw);
  }

  onPluginSettingsChange(pluginId, fn) {
    if (typeof fn !== 'function') return () => {};
    if (!this.settingsListeners.has(pluginId)) {
      this.settingsListeners.set(pluginId, new Set());
    }
    const set = this.settingsListeners.get(pluginId);
    set.add(fn);
    return () => {
      set.delete(fn);
      if (set.size === 0) this.settingsListeners.delete(pluginId);
    };
  }

  async notifyPluginSettingsChange(pluginId, values, changedKeys = [], opts = {}) {
    const safeValues = isPlainObj(values) ? { ...values } : {};
    const keys = Array.isArray(changedKeys) ? [...changedKeys] : [];
    const set = this.settingsListeners.get(pluginId);
    if (set) {
      for (const fn of Array.from(set)) {
        try { fn({ ...safeValues }, [...keys]); } catch {}
      }
    }
    const active = this.activePlugins.get(pluginId);
    const worker = active?.workerHandle?.worker;
    if (worker && worker.connected && !opts.skipWorkerNotify) {
      try {
        worker.send({ type: 'settings-changed', values: safeValues, changedKeys: keys });
      } catch {}
    }
    let rendererNotified = 0;
    if (!opts.skipRendererBroadcast && this.injector && typeof this.injector.notifyPluginSettingsChanged === 'function') {
      try {
        const schema = opts.schema !== undefined ? opts.schema : this.loadPluginSettingsSchema(pluginId);
        const redacted = redactWriteOnlySettings(schema, safeValues);
        const res = await this.injector.notifyPluginSettingsChanged(pluginId, redacted.values, keys, redacted.secretState);
        rendererNotified = Number(res?.notified) || 0;
      } catch {}
    }
    return { rendererNotified };
  }

  getHostFsWriteGrantsPath() {
    return path.join(this.stateDir, 'host-fs-write-grants.json');
  }

  getHostFsReadGrantsPath() {
    return path.join(this.stateDir, 'host-fs-read-grants.json');
  }

  getHostFsGrantPoliciesPath() {
    return path.join(this.stateDir, 'host-fs-grant-policies.json');
  }

  getPluginFsGrantPolicy(pluginId) {
    const safeId = assertSafePluginId(pluginId);
    const policiesFile = this.getHostFsGrantPoliciesPath();
    const { data } = safeReadJsonSync(policiesFile, {}, { quarantineCorrupt: false });
    const raw = isPlainObj(data?.[safeId]) ? data[safeId] : {};
    const homeDir = this.options.homeDir || os.homedir();
    const excluded = [];
    const seen = new Set();
    for (const item of Array.isArray(raw.excludedPaths) ? raw.excludedPaths : []) {
      const trimmed = typeof item === 'string' ? item.trim() : '';
      if (!trimmed) continue;
      const check = isExternalWriteGrantPathSafe(trimmed, homeDir, this.stateDir);
      if (!check.ok) continue;
      const normalized = check.resolved || check.real;
      if (!seen.has(normalized)) {
        seen.add(normalized);
        excluded.push(normalized);
      }
    }
    return {
      autoGrantNewWorkspaces: raw.autoGrantNewWorkspaces === true,
      excludedPaths: excluded
    };
  }

  _writePluginFsGrantPolicySync(pluginId, nextPolicy) {
    const safeId = assertSafePluginId(pluginId);
    const policiesFile = this.getHostFsGrantPoliciesPath();
    const homeDir = this.options.homeDir || os.homedir();
    const cleanExcluded = [];
    const seen = new Set();
    for (const item of Array.isArray(nextPolicy?.excludedPaths) ? nextPolicy.excludedPaths : []) {
      const trimmed = typeof item === 'string' ? item.trim() : '';
      if (!trimmed) continue;
      const check = isExternalWriteGrantPathSafe(trimmed, homeDir, this.stateDir);
      if (!check.ok) continue;
      const normalized = check.resolved || check.real;
      if (!seen.has(normalized)) {
        seen.add(normalized);
        cleanExcluded.push(normalized);
      }
    }
    const cleanPolicy = {
      autoGrantNewWorkspaces: nextPolicy?.autoGrantNewWorkspaces === true,
      excludedPaths: cleanExcluded
    };
    return withFileLockSync(policiesFile, () => {
      const { data } = safeReadJsonSync(policiesFile, {}, { quarantineCorrupt: false });
      const currentMap = isPlainObj(data) ? { ...data } : {};
      const prevRaw = isPlainObj(currentMap[safeId]) ? currentMap[safeId] : {};
      const prevAuto = prevRaw.autoGrantNewWorkspaces === true;
      const prevExcl = Array.isArray(prevRaw.excludedPaths) ? prevRaw.excludedPaths : [];
      const changed = prevAuto !== cleanPolicy.autoGrantNewWorkspaces
        || prevExcl.length !== cleanPolicy.excludedPaths.length
        || prevExcl.some((p, idx) => p !== cleanPolicy.excludedPaths[idx]);
      if (!changed) {
        return { changed: false, policy: cleanPolicy };
      }
      if (cleanPolicy.autoGrantNewWorkspaces || cleanPolicy.excludedPaths.length > 0) {
        currentMap[safeId] = cleanPolicy;
      } else {
        delete currentMap[safeId];
      }
      const wr = safeWriteJsonSync(policiesFile, currentMap);
      if (!wr.ok) {
        throw new Error(wr.error || 'Failed to write host-fs-grant-policies.json');
      }
      return { changed: true, policy: cleanPolicy };
    });
  }

  _updatePolicyExcludedPaths(pluginId, { add = [], remove = [], clear = false } = {}) {
    const prev = this.getPluginFsGrantPolicy(pluginId);
    if (clear) {
      return this._writePluginFsGrantPolicySync(pluginId, {
        autoGrantNewWorkspaces: prev.autoGrantNewWorkspaces,
        excludedPaths: []
      });
    }
    const { removeKeys, normalizeCmp } = this._buildRemovePathKeys(remove);
    const kept = prev.excludedPaths.filter((entry) => {
      const rKey = normalizeCmp(entry);
      const realKey = normalizeCmp(safeRealpath(entry));
      return !removeKeys.has(rKey) && !removeKeys.has(realKey);
    });
    return this._writePluginFsGrantPolicySync(pluginId, {
      autoGrantNewWorkspaces: prev.autoGrantNewWorkspaces,
      excludedPaths: [...kept, ...add]
    });
  }

  async setPluginFsGrantPolicy(pluginId, patch = {}, opts = {}) {
    const safeId = assertSafePluginId(pluginId);
    const prev = this.getPluginFsGrantPolicy(safeId);
    const nextAuto = patch?.autoGrantNewWorkspaces !== undefined
      ? Boolean(patch.autoGrantNewWorkspaces)
      : prev.autoGrantNewWorkspaces;
    let nextExcluded = [...prev.excludedPaths];

    // 首次开启「新增工作区默认授予读写权限」时，将当前已存在但尚未授予读写权限的已知工作区记为排除快照，
    // 确保仅对后续新增工作区自动授予读写权限，不静默改变历史未授权工作区。
    if (!prev.autoGrantNewWorkspaces && nextAuto && opts.snapshotCurrentKnown !== false) {
      const grants = this.getPluginFsGrants(safeId);
      const { removeKeys: grantedKeys, normalizeCmp } = this._buildRemovePathKeys([
        ...grants.readPaths,
        ...grants.writePaths
      ]);
      for (const knownRoot of this.getKnownWorkspaceRoots()) {
        const k = normalizeCmp(knownRoot);
        const rk = normalizeCmp(safeRealpath(knownRoot));
        if (!grantedKeys.has(k) && !grantedKeys.has(rk)) {
          nextExcluded.push(knownRoot);
        }
      }
    }
    if (!nextAuto) {
      nextExcluded = [];
    }

    const res = this._writePluginFsGrantPolicySync(safeId, {
      autoGrantNewWorkspaces: nextAuto,
      excludedPaths: nextExcluded
    });
    const grants = this.getPluginFsGrants(safeId);
    return {
      ok: true,
      changed: res.changed,
      autoGrantNewWorkspaces: res.policy.autoGrantNewWorkspaces,
      readPaths: grants.readPaths,
      writePaths: grants.writePaths,
      paths: grants.writePaths,
      reloaded: false
    };
  }

  syncAutoGrantedWorkspacesForPluginSync(pluginId) {
    const safeId = assertSafePluginId(pluginId);
    const policy = this.getPluginFsGrantPolicy(safeId);
    if (!policy.autoGrantNewWorkspaces) {
      return { changed: false, addedPaths: [], writePaths: this.getPluginApprovedWritePaths(safeId) };
    }
    const grants = this.getPluginFsGrants(safeId);
    const { removeKeys: skipKeys, normalizeCmp } = this._buildRemovePathKeys([
      ...grants.writePaths,
      ...grants.readPaths,
      ...policy.excludedPaths
    ]);
    const addedPaths = [];
    for (const root of this.getKnownWorkspaceRoots()) {
      const k = normalizeCmp(root);
      const rk = normalizeCmp(safeRealpath(root));
      if (!skipKeys.has(k) && !skipKeys.has(rk)) {
        addedPaths.push(root);
      }
    }
    if (addedPaths.length === 0) {
      return { changed: false, addedPaths: [], writePaths: grants.writePaths };
    }
    const grantsFile = this.getHostFsWriteGrantsPath();
    const nextList = [];
    const seen = new Set();
    const homeDir = this.options.homeDir || os.homedir();
    for (const rawPath of [...grants.writePaths, ...addedPaths]) {
      const check = isExternalWriteGrantPathSafe(rawPath, homeDir, this.stateDir);
      if (!check.ok) continue;
      const normalized = check.resolved || check.real;
      if (!seen.has(normalized)) {
        seen.add(normalized);
        nextList.push(normalized);
      }
    }
    const lockRes = withFileLockSync(grantsFile, () => {
      const { data } = safeReadJsonSync(grantsFile, {}, { quarantineCorrupt: false });
      const currentMap = isPlainObj(data) ? { ...data } : {};
      currentMap[safeId] = nextList;
      const wr = safeWriteJsonSync(grantsFile, currentMap);
      if (!wr.ok) throw new Error(wr.error || 'Failed to write host-fs-write-grants.json');
      return { changed: true, paths: nextList };
    });
    return { changed: lockRes.changed, addedPaths, writePaths: lockRes.paths };
  }

  async syncAutoGrantedWorkspacesForPlugin(pluginId, opts = {}) {
    const safeId = assertSafePluginId(pluginId);
    const syncRes = this.syncAutoGrantedWorkspacesForPluginSync(safeId);
    let reloaded = false;
    const active = this.activePlugins.get(safeId);
    if (syncRes.changed && opts.reloadIfActive !== false && active?.workerHandle) {
      await this.reloadPlugin(safeId);
      reloaded = true;
    }
    return { ...syncRes, reloaded };
  }

  async grantAllKnownWorkspaces(pluginId, opts = {}) {
    const safeId = assertSafePluginId(pluginId);
    const knownRoots = this.getKnownWorkspaceRoots();
    const beforeWrite = this.getPluginApprovedWritePaths(safeId);
    const { removeKeys: beforeKeys, normalizeCmp } = this._buildRemovePathKeys(beforeWrite);
    const newlyAdded = knownRoots.filter((r) => !beforeKeys.has(normalizeCmp(r)) && !beforeKeys.has(normalizeCmp(safeRealpath(r))));
    this._updatePolicyExcludedPaths(safeId, { clear: true });
    if (knownRoots.length === 0) {
      const grants = this.getPluginFsGrants(safeId);
      return {
        ok: true,
        changed: false,
        addedCount: 0,
        readPaths: grants.readPaths,
        writePaths: grants.writePaths,
        paths: grants.writePaths,
        autoGrantNewWorkspaces: this.getPluginFsGrantPolicy(safeId).autoGrantNewWorkspaces,
        reloaded: false
      };
    }
    const res = await this.setPluginApprovedWritePaths(safeId, [...beforeWrite, ...knownRoots], {
      reloadIfActive: opts.reloadIfActive !== false,
      strict: false
    });
    if (!res.ok) return res;
    const grants = this.getPluginFsGrants(safeId);
    return {
      ok: true,
      changed: res.changed,
      addedCount: newlyAdded.length,
      readPaths: grants.readPaths,
      writePaths: grants.writePaths,
      paths: grants.writePaths,
      autoGrantNewWorkspaces: this.getPluginFsGrantPolicy(safeId).autoGrantNewWorkspaces,
      reloaded: Boolean(res.reloaded)
    };
  }

  async setPluginWorkspaceGrantLevel(pluginId, rawPath, level = 'read-write', opts = {}) {
    const safeId = assertSafePluginId(pluginId);
    const trimmed = typeof rawPath === 'string' ? rawPath.trim() : '';
    if (!trimmed) {
      return { ok: false, error: 'PATH_REQUIRED' };
    }
    const targetLevel = String(level || '').trim().toLowerCase();
    if (targetLevel !== 'none' && targetLevel !== 'read-only' && targetLevel !== 'read-write') {
      return { ok: false, error: 'INVALID_GRANT_LEVEL' };
    }
    const homeDir = this.options.homeDir || os.homedir();
    if (targetLevel !== 'none') {
      const check = isExternalWriteGrantPathSafe(trimmed, homeDir, this.stateDir);
      if (!check.ok) {
        return {
          ok: false,
          error: 'FORBIDDEN_WRITE_PATH',
          rejected: [{ path: trimmed, reason: check.reason || 'FORBIDDEN_WRITE_PATH' }]
        };
      }
    }

    let changed = false;
    if (targetLevel === 'read-write') {
      const wRes = await this.addPluginApprovedWritePaths(safeId, [trimmed], { reloadIfActive: false, strict: true });
      if (!wRes.ok) return wRes;
      changed = Boolean(wRes.changed);
      this._updatePolicyExcludedPaths(safeId, { remove: [trimmed] });
    } else if (targetLevel === 'read-only') {
      const rRes = await this.addPluginApprovedReadPaths(safeId, [trimmed], { reloadIfActive: false, strict: true });
      if (!rRes.ok) return rRes;
      const wRes = await this.removePluginApprovedWritePaths(safeId, [trimmed], { reloadIfActive: false });
      if (!wRes.ok) return wRes;
      changed = Boolean(rRes.changed || wRes.changed);
      this._updatePolicyExcludedPaths(safeId, { add: [trimmed] });
    } else {
      const rRes = await this.removePluginApprovedReadPaths(safeId, [trimmed], { reloadIfActive: false });
      if (!rRes.ok) return rRes;
      const wRes = await this.removePluginApprovedWritePaths(safeId, [trimmed], { reloadIfActive: false });
      if (!wRes.ok) return wRes;
      changed = Boolean(rRes.changed || wRes.changed);
      this._updatePolicyExcludedPaths(safeId, { add: [trimmed] });
    }

    const active = this.activePlugins.get(safeId);
    let reloaded = false;
    if (changed && opts.reloadIfActive !== false && active?.workerHandle) {
      await this.reloadPlugin(safeId);
      reloaded = true;
    }
    const grants = this.getPluginFsGrants(safeId);
    return {
      ok: true,
      changed,
      level: targetLevel,
      readPaths: grants.readPaths,
      writePaths: grants.writePaths,
      paths: grants.writePaths,
      autoGrantNewWorkspaces: this.getPluginFsGrantPolicy(safeId).autoGrantNewWorkspaces,
      reloaded
    };
  }

  _readApprovedGrantPathsFromFile(grantsFile, pluginId) {
    const safeId = assertSafePluginId(pluginId);
    const { data } = safeReadJsonSync(grantsFile, {}, { quarantineCorrupt: false });
    const list = Array.isArray(data?.[safeId]) ? data[safeId] : [];
    const homeDir = this.options.homeDir || os.homedir();
    const out = [];
    const seen = new Set();
    for (const rawPath of list) {
      const trimmed = typeof rawPath === 'string' ? rawPath.trim() : '';
      if (!trimmed) continue;
      const check = isExternalWriteGrantPathSafe(trimmed, homeDir, this.stateDir);
      if (!check.ok) continue;
      const normalized = check.resolved || check.real;
      if (!seen.has(normalized)) {
        seen.add(normalized);
        out.push(normalized);
      }
    }
    return out;
  }

  async _setApprovedGrantPathsInFile(grantsFile, pluginId, rawPaths = [], opts = {}) {
    const safeId = assertSafePluginId(pluginId);
    const homeDir = this.options.homeDir || os.homedir();
    const inputList = Array.isArray(rawPaths) ? rawPaths : [];
    const nextList = [];
    const rejected = [];
    const seen = new Set();
    for (const rawPath of inputList) {
      const trimmed = typeof rawPath === 'string' ? rawPath.trim() : '';
      if (!trimmed) continue;
      const check = isExternalWriteGrantPathSafe(trimmed, homeDir, this.stateDir);
      if (!check.ok) {
        rejected.push({ path: trimmed, reason: check.reason || 'FORBIDDEN_WRITE_PATH' });
        continue;
      }
      const normalized = check.resolved || check.real;
      if (!seen.has(normalized)) {
        seen.add(normalized);
        nextList.push(normalized);
      }
    }

    if (opts.strict === true && rejected.length > 0) {
      return {
        ok: false,
        error: 'FORBIDDEN_WRITE_PATH',
        rejected
      };
    }

    const lockResult = withFileLockSync(grantsFile, () => {
      const { data } = safeReadJsonSync(grantsFile, {}, { quarantineCorrupt: false });
      const currentMap = isPlainObj(data) ? { ...data } : {};
      const prevList = Array.isArray(currentMap[safeId]) ? currentMap[safeId] : [];
      const changed = prevList.length !== nextList.length
        || prevList.some((p, idx) => p !== nextList[idx]);
      if (!changed) {
        return { changed: false, paths: nextList };
      }
      if (nextList.length > 0) {
        currentMap[safeId] = nextList;
      } else {
        delete currentMap[safeId];
      }
      const wr = safeWriteJsonSync(grantsFile, currentMap);
      if (!wr.ok) {
        throw new Error(wr.error || `Failed to write ${path.basename(grantsFile)}`);
      }
      return { changed: true, paths: nextList };
    });

    const active = this.activePlugins.get(safeId);
    let reloaded = false;
    if (lockResult.changed && opts.reloadIfActive !== false && active?.workerHandle) {
      await this.reloadPlugin(safeId);
      reloaded = true;
    }
    return {
      ok: true,
      changed: lockResult.changed,
      paths: lockResult.paths,
      reloaded
    };
  }

  _buildRemovePathKeys(rawPaths = []) {
    const homeDir = this.options.homeDir || os.homedir();
    const isWin = process.platform === 'win32';
    const normalizeCmp = (p) => {
      const fwd = normalizeForwardPath(p);
      return isWin ? fwd.toLowerCase() : fwd;
    };
    const removeKeys = new Set();
    for (const raw of rawPaths) {
      removeKeys.add(normalizeCmp(raw));
      const check = isPathSafeForPermission(raw, homeDir);
      if (check.ok) {
        if (check.resolved) removeKeys.add(normalizeCmp(check.resolved));
        if (check.real) removeKeys.add(normalizeCmp(check.real));
      } else {
        const resolved = path.resolve(raw);
        removeKeys.add(normalizeCmp(resolved));
        removeKeys.add(normalizeCmp(safeRealpath(resolved)));
      }
    }
    return { removeKeys, normalizeCmp };
  }

  getPluginApprovedReadPaths(pluginId) {
    return this._readApprovedGrantPathsFromFile(this.getHostFsReadGrantsPath(), pluginId);
  }

  async setPluginApprovedReadPaths(pluginId, rawPaths = [], opts = {}) {
    return await this._setApprovedGrantPathsInFile(this.getHostFsReadGrantsPath(), pluginId, rawPaths, opts);
  }

  async addPluginApprovedReadPaths(pluginId, rawPaths = [], opts = {}) {
    const safeId = assertSafePluginId(pluginId);
    const inputList = Array.isArray(rawPaths)
      ? rawPaths
      : (typeof rawPaths === 'string' ? [rawPaths] : []);
    const trimmedList = inputList
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(Boolean);
    if (trimmedList.length === 0) {
      return { ok: false, error: 'PATH_REQUIRED' };
    }
    const existing = this.getPluginApprovedReadPaths(safeId);
    return await this.setPluginApprovedReadPaths(safeId, [...existing, ...trimmedList], {
      reloadIfActive: opts.reloadIfActive !== false,
      strict: opts.strict !== false
    });
  }

  async removePluginApprovedReadPaths(pluginId, rawPaths = [], opts = {}) {
    const safeId = assertSafePluginId(pluginId);
    const inputList = Array.isArray(rawPaths)
      ? rawPaths
      : (typeof rawPaths === 'string' ? [rawPaths] : []);
    const trimmedList = inputList
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(Boolean);
    if (trimmedList.length === 0) {
      return { ok: false, error: 'PATH_REQUIRED' };
    }
    const { removeKeys, normalizeCmp } = this._buildRemovePathKeys(trimmedList);
    const existing = this.getPluginApprovedReadPaths(safeId);
    const nextList = existing.filter((entry) => {
      const resolvedKey = normalizeCmp(entry);
      const realKey = normalizeCmp(safeRealpath(entry));
      return !removeKeys.has(resolvedKey) && !removeKeys.has(realKey);
    });
    return await this.setPluginApprovedReadPaths(safeId, nextList, {
      reloadIfActive: opts.reloadIfActive !== false,
      strict: false
    });
  }

  getPluginFsGrants(pluginId) {
    return {
      readPaths: this.getPluginApprovedReadPaths(pluginId),
      writePaths: this.getPluginApprovedWritePaths(pluginId)
    };
  }

  async revokePluginFsGrant(pluginId, rawPaths = [], access = 'all', opts = {}) {
    const safeId = assertSafePluginId(pluginId);
    const mode = String(access || 'all').toLowerCase();
    const shouldReload = opts.reloadIfActive !== false;
    let changed = false;
    if (mode === 'write') {
      const wRes = await this.removePluginApprovedWritePaths(safeId, rawPaths, { reloadIfActive: false });
      if (!wRes.ok) return wRes;
      changed = Boolean(wRes.changed);
    } else {
      const rRes = await this.removePluginApprovedReadPaths(safeId, rawPaths, { reloadIfActive: false });
      if (!rRes.ok) return rRes;
      const wRes = await this.removePluginApprovedWritePaths(safeId, rawPaths, { reloadIfActive: false });
      if (!wRes.ok) return wRes;
      changed = Boolean(rRes.changed || wRes.changed);
    }
    const active = this.activePlugins.get(safeId);
    let reloaded = false;
    if (changed && shouldReload && active?.workerHandle) {
      await this.reloadPlugin(safeId);
      reloaded = true;
    }
    const grants = this.getPluginFsGrants(safeId);
    return {
      ok: true,
      changed,
      readPaths: grants.readPaths,
      writePaths: grants.writePaths,
      paths: grants.writePaths,
      reloaded
    };
  }

  getPluginApprovedWritePaths(pluginId) {
    return this._readApprovedGrantPathsFromFile(this.getHostFsWriteGrantsPath(), pluginId);
  }

  async setPluginApprovedWritePaths(pluginId, rawPaths = [], opts = {}) {
    return await this._setApprovedGrantPathsInFile(this.getHostFsWriteGrantsPath(), pluginId, rawPaths, opts);
  }

  async addPluginApprovedWritePaths(pluginId, rawPaths = [], opts = {}) {
    const safeId = assertSafePluginId(pluginId);
    const inputList = Array.isArray(rawPaths)
      ? rawPaths
      : (typeof rawPaths === 'string' ? [rawPaths] : []);
    const trimmedList = inputList
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(Boolean);
    if (trimmedList.length === 0) {
      return { ok: false, error: 'PATH_REQUIRED' };
    }
    const existing = this.getPluginApprovedWritePaths(safeId);
    return await this.setPluginApprovedWritePaths(safeId, [...existing, ...trimmedList], {
      reloadIfActive: opts.reloadIfActive !== false,
      strict: opts.strict !== false
    });
  }

  async removePluginApprovedWritePaths(pluginId, rawPaths = [], opts = {}) {
    const safeId = assertSafePluginId(pluginId);
    const homeDir = this.options.homeDir || os.homedir();
    const inputList = Array.isArray(rawPaths)
      ? rawPaths
      : (typeof rawPaths === 'string' ? [rawPaths] : []);
    const trimmedList = inputList
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(Boolean);
    if (trimmedList.length === 0) {
      return { ok: false, error: 'PATH_REQUIRED' };
    }
    const isWin = process.platform === 'win32';
    const normalizeCmp = (p) => {
      const fwd = normalizeForwardPath(p);
      return isWin ? fwd.toLowerCase() : fwd;
    };
    const removeKeys = new Set();
    for (const raw of trimmedList) {
      removeKeys.add(normalizeCmp(raw));
      const check = isPathSafeForPermission(raw, homeDir);
      if (check.ok) {
        if (check.resolved) removeKeys.add(normalizeCmp(check.resolved));
        if (check.real) removeKeys.add(normalizeCmp(check.real));
      } else {
        const resolved = path.resolve(raw);
        removeKeys.add(normalizeCmp(resolved));
        removeKeys.add(normalizeCmp(safeRealpath(resolved)));
      }
    }
    const existing = this.getPluginApprovedWritePaths(safeId);
    const nextList = existing.filter((entry) => {
      const resolvedKey = normalizeCmp(entry);
      const realKey = normalizeCmp(safeRealpath(entry));
      return !removeKeys.has(resolvedKey) && !removeKeys.has(realKey);
    });
    return await this.setPluginApprovedWritePaths(safeId, nextList, {
      reloadIfActive: opts.reloadIfActive !== false,
      strict: false
    });
  }

  getKnownWorkspaceRoots() {
    const homeDir = this.options.homeDir || os.homedir();
    const isWin = process.platform === 'win32';
    const normalizeKey = (p) => {
      const fwd = normalizeForwardPath(p);
      return isWin ? fwd.toLowerCase() : fwd;
    };
    const out = [];
    const seen = new Set();

    const tryAdd = (rawPath, requireExistingDir = true) => {
      const trimmed = typeof rawPath === 'string' ? rawPath.trim() : '';
      if (!trimmed) return;
      const localPath = typeof this.workspaceOrg?.normalizeLocalPath === 'function'
        ? (this.workspaceOrg.normalizeLocalPath(trimmed) || trimmed)
        : trimmed;
      const check = isExternalWriteGrantPathSafe(localPath, homeDir, this.stateDir);
      if (!check.ok) return;
      const resolved = check.resolved || check.real;
      const real = check.real || resolved;
      if (requireExistingDir) {
        try {
          if (!fs.existsSync(real) || !fs.statSync(real).isDirectory()) return;
        } catch {
          return;
        }
      }
      const key = normalizeKey(real);
      const resKey = normalizeKey(resolved);
      if (seen.has(key) || seen.has(resKey)) return;
      seen.add(key);
      seen.add(resKey);
      out.push(resolved);
    };

    if (this.options.workspaceRoot) {
      tryAdd(this.options.workspaceRoot, false);
    }
    if (Array.isArray(this.options.workspaceRoots)) {
      for (const root of this.options.workspaceRoots) {
        tryAdd(root, false);
      }
    }

    try {
      const regItems = this.worktreeSessionRegistry?.getStateSnapshot?.()?.items;
      if (Array.isArray(regItems)) {
        for (const item of regItems) {
          if (item?.worktreePath) tryAdd(item.worktreePath, true);
          if (item?.repoRoot) tryAdd(item.repoRoot, true);
        }
      }
    } catch {}

    try {
      const sessionOrgPath = path.join(homeDir, '.agy-daddy', 'session-org.json');
      if (fs.existsSync(sessionOrgPath)) {
        const { data } = safeReadJsonSync(sessionOrgPath, null, { quarantineCorrupt: false });
        if (data && typeof data === 'object') {
          if (Array.isArray(data.projects)) {
            for (const proj of data.projects) {
              if (proj?.rootPath) tryAdd(proj.rootPath, true);
              if (proj?.workspaceUri) tryAdd(proj.workspaceUri, true);
              if (Array.isArray(proj?.worktrees)) {
                for (const wt of proj.worktrees) {
                  if (wt?.path) tryAdd(wt.path, true);
                  if (wt?.worktreePath) tryAdd(wt.worktreePath, true);
                }
              }
            }
          }
          if (Array.isArray(data.groups)) {
            for (const grp of data.groups) {
              if (Array.isArray(grp?.workspaceUris)) {
                for (const uri of grp.workspaceUris) {
                  tryAdd(uri, true);
                }
              }
            }
          }
        }
      }
    } catch {}

    return out;
  }

  async updatePluginSettings(pluginId, patch = {}, opts = {}) {
    const safeId = assertSafePluginId(pluginId);
    const store = new PluginDataStore(safeId, this.options);
    const schema = opts.schema !== undefined
      ? opts.schema
      : this.loadPluginSettingsSchema(safeId, opts.manifest || null, opts.installPath || null);
    const prevValues = this.getPluginSettings(safeId, { ...opts, schema });
    const rawPatch = isPlainObj(patch) ? patch : {};
    const candidate = { ...prevValues, ...rawPatch };

    let nextValues = candidate;
    if (schema) {
      const checked = validateSettingsValues(schema, candidate);
      if (!checked.ok) {
        return { ok: false, errors: checked.errors };
      }
      nextValues = checked.values;
    }

    const changedKeys = computeChangedKeys(prevValues, nextValues);
    const wr = store.writeJson('settings.json', nextValues);
    if (!wr.ok) {
      return { ok: false, errors: [wr.error || 'Failed to write plugin settings'] };
    }
    if (process.platform !== 'win32' && Array.isArray(schema?.fields) && schema.fields.some((f) => f && (f.secret === true || f.writeOnly === true))) {
      try { fs.chmodSync(store.resolveFile('settings.json'), 0o600); } catch {}
    }
    const notifyRes = await this.notifyPluginSettingsChange(safeId, nextValues, changedKeys, { ...opts, schema });
    return {
      ok: true,
      values: nextValues,
      changedKeys,
      rendererNotified: Number(notifyRes?.rendererNotified) || 0
    };
  }

  registerCommand(pluginId, commandId, handler) {
    const cleanId = String(commandId || '').trim();
    if (!cleanId) throw new Error('commandId must be a non-empty string');
    if (pluginId !== '__host__' && cleanId.startsWith('host.')) {
      throw new Error('RESERVED_COMMAND: host.* commands are reserved for host');
    }
    if (typeof handler !== 'function') throw new Error(`Command handler for ${cleanId} must be a function`);
    const record = { pluginId, commandId: cleanId, handler };
    this.commands.set(cleanId, record);
    return () => {
      if (this.commands.get(cleanId) === record) {
        this.commands.delete(cleanId);
      }
    };
  }

  unregisterPluginCommands(pluginId) {
    let removed = 0;
    for (const [cmdId, rec] of Array.from(this.commands.entries())) {
      if (rec.pluginId === pluginId) {
        this.commands.delete(cmdId);
        removed++;
      }
    }
    return removed;
  }

  async executeCommand(commandId, args = [], opts = {}) {
    const cleanId = String(commandId || '').trim();
    if (!cleanId) throw new Error('commandId is required');
    let rec = opts.pluginId ? this.commands.get(`${opts.pluginId}:${cleanId}`) : null;
    if (!rec) rec = this.commands.get(cleanId);
    if (!rec) {
      throw Object.assign(new Error(`COMMAND_NOT_FOUND: ${cleanId}`), {
        code: 'COMMAND_NOT_FOUND',
        statusCode: 404
      });
    }
    if (rec.pluginId === '__host__' || rec.commandId.startsWith('host.')) {
      if (opts.callerPluginId && opts.callerPluginId !== '__host__') {
        assertHostCommandAllowed(rec.commandId, opts.callerPermissions || [], opts.callerPluginId);
      }
    }
    const result = await rec.handler(...(Array.isArray(args) ? args : []));
    return result === undefined ? null : result;
  }

  recordPluginDiagnostic(pluginId, err, stage = 'activate') {
    const diag = classifyPluginError(err, stage);
    const extraSecrets = this.collectKnownSecrets();
    diag.message = this.redactor.redact(diag.message, { extraSecrets });
    if (diag.stack) {
      diag.stack = this.redactor.redact(diag.stack, { extraSecrets });
    }
    this.pluginErrors.set(pluginId, diag);
    this.hostLogger?.error('plugin', `${pluginId} (${stage}) [${diag.code}]: ${diag.message}`);
    return diag;
  }

  clearPluginDiagnostic(pluginId) {
    this.pluginErrors.delete(pluginId);
  }

  recordPluginFailure(pluginId, err, stage = 'activate') {
    const diag = this.recordPluginDiagnostic(pluginId, err, stage);
    const now = Date.now();
    const list = (this.crashTracker.get(pluginId) || []).filter((ts) => now - ts <= this.crashWindowMs);
    list.push(now);
    this.crashTracker.set(pluginId, list);
    const circuitOpen = list.length >= this.maxCrashes;
    if (circuitOpen) {
      this.bus.emitEvent('agy-daddy.host', 'host:plugin-circuit-opened@1', {
        pluginId,
        crashes: list.length,
        windowMs: this.crashWindowMs,
        lastError: diag.message
      });
    }
    return { crashes: list.length, circuitOpen };
  }

  resetPluginCircuit(pluginId) {
    const hadRecords = this.crashTracker.has(pluginId);
    this.crashTracker.delete(pluginId);
    this.pluginErrors.delete(pluginId);
    const active = this.activePlugins.get(pluginId);
    if (active && 'lastError' in active) {
      active.lastError = null;
    }
    return { ok: true, pluginId, hadRecords };
  }

  getPluginHealth(pluginId) {
    const now = Date.now();
    const list = (this.crashTracker.get(pluginId) || []).filter((ts) => now - ts <= this.crashWindowMs);
    const active = this.activePlugins.get(pluginId);
    const diag = this.pluginErrors.get(pluginId) || null;
    return {
      active: Boolean(active),
      crashesInWindow: list.length,
      circuitOpen: list.length >= this.maxCrashes,
      nodeIsolation: active?.trustPolicy?.nodeIsolation || null,
      lastError: diag?.message || active?.lastError || null,
      lastErrorCode: diag?.code || null,
      lastErrorStage: diag?.stage || null,
      lastErrorSuggestion: diag?.suggestion || null,
      lastErrorAt: diag?.at || null
    };
  }

  updateLiveSessionFile() {
    try {
      const livePath = path.join(this.stateDir, '.live-session.json');
      if (fs.existsSync(livePath)) {
        const cur = safeReadJsonSync(livePath, null, { quarantineCorrupt: false }).data;
        if (cur && Number(cur.pid) === process.pid) {
          safeWriteJsonSync(livePath, {
            ...cur,
            activePlugins: Array.from(this.activePlugins.keys())
          });
        }
      }
    } catch {}
  }

  async syncPluginMetaToSessions() {
    if (this.injector && typeof this.injector.syncPluginMeta === 'function') {
      return await this.injector.syncPluginMeta(this.buildPluginMetaMap()).catch(() => ({ ok: false, notified: 0 }));
    }
    return { ok: false, notified: 0 };
  }

  buildInProcessHostApi(pluginId, manifest, trustPolicy, record = null) {
    if (!process.env.AGY_DADDY_HOST_DIR) {
      process.env.AGY_DADDY_HOST_DIR = HOST_ROOT;
    }
    const daemon = this;
    const trustLevel = trustPolicy?.trustLevel || 'T0';
    const perms = trustPolicy.granted || [];
    const auditFn = (entry) => daemon.recordCapabilityAudit(pluginId, trustLevel, entry);
    const store = new PluginDataStore(pluginId, { ...this.options, onAudit: auditFn });
    const rpcClient = createScopedRpcClient(pluginId, perms, this.rpcTransport, { onAudit: auditFn });
    const installPath = record?.installPath || null;

    return {
      pluginId,
      manifest,
      permissions: [...perms],
      storage: store,
      workspaceOrg: daemon.workspaceOrg,
      redactor: daemon.createPluginRedactorApi(pluginId),
      bridge: {
        registerRoute(subPath, handler) {
          if (!perms.includes('bridge:route')) {
            throw new Error(`BRIDGE_PERMISSION_DENIED: ${pluginId} lacks bridge:route`);
          }
          return daemon.bridge.registerPluginRoute(pluginId, subPath, handler);
        }
      },
      rpc: rpcClient,
      services: {
        provide: (name, methods, opts = {}) => daemon.bus.provideService(pluginId, name, methods, opts),
        call: (name, method, args = [], opts = {}) => daemon.bus.callService(name, method, args, { ...opts, callerRealm: 'node' }),
        get: (name, opts = {}) => daemon.bus.getServiceProxy(name, { ...opts, callerRealm: 'node' }),
        has: (name) => daemon.bus.hasService(name)
      },
      events: {
        emit: (topic, payload) => daemon.bus.emitEvent(pluginId, topic, payload),
        on: (topic, fn) => daemon.bus.onEvent(pluginId, topic, fn),
        onAny: (fn) => daemon.bus.onAny(pluginId, fn)
      },
      state: {
        set: (key, value) => daemon.bus.setState(pluginId, key, value),
        get: (key) => daemon.bus.getState(key),
        subscribe: (key, fn) => daemon.bus.subscribeState(pluginId, key, fn)
      },
      hooks: {
        register(hookName, fn) {
          if ((hookName === 'hostLaunchArgs' || hookName === 'hostLaunchEnv') && !perms.includes('host:launch-args')) {
            auditFn({
              capability: 'host:launch-args',
              action: 'registerHook',
              target: String(hookName || ''),
              outcome: 'denied',
              errorCode: 'HOOK_PERMISSION_DENIED'
            });
            throw new Error(`HOOK_PERMISSION_DENIED: ${pluginId} requires host:launch-args`);
          }
          if (hookName === 'hostLaunchArgs' || hookName === 'hostLaunchEnv') {
            auditFn({
              capability: 'host:launch-args',
              action: 'registerHook',
              target: String(hookName),
              outcome: 'allowed'
            });
          }
          return daemon.bus.registerHook(pluginId, hookName, fn);
        }
      },
      net: {
        fetch: createScopedNetFetch(pluginId, perms, daemon.bus, daemon.options.fetch, auditFn)
      },
      control: createScopedHostControl(
        pluginId,
        perms,
        async (normalized, body) => {
          const res = await daemon.bridge.invokeHostRoute(normalized, body, {
            pluginId,
            via: 'host.control',
            trustLevel,
            permissions: [...perms]
          });
          auditFn({
            capability: 'host:control',
            action: 'invoke',
            target: normalized,
            outcome: 'allowed'
          });
          return res;
        }
      ),
      settings: {
        get() {
          return daemon.getPluginSettings(pluginId, { manifest, installPath });
        },
        async update(patch) {
          const res = await daemon.updatePluginSettings(pluginId, patch, { manifest, installPath });
          if (!res.ok) throw new Error((res.errors || []).join('; ') || 'Invalid settings');
          return res;
        },
        save(values, schema = null) {
          const effectiveSchema = schema || daemon.loadPluginSettingsSchema(pluginId, manifest, installPath);
          const prev = daemon.getPluginSettings(pluginId, { manifest, installPath, schema: effectiveSchema });
          const candidate = { ...prev, ...(isPlainObj(values) ? values : {}) };
          let toSave = candidate;
          if (effectiveSchema) {
            const res = validateSettingsValues(effectiveSchema, candidate);
            if (!res.ok) throw new Error(res.errors.join('; '));
            toSave = res.values;
          }
          const changedKeys = computeChangedKeys(prev, toSave);
          const writeRes = store.writeJson('settings.json', toSave);
          if (writeRes.ok) {
            if (process.platform !== 'win32' && Array.isArray(effectiveSchema?.fields) && effectiveSchema.fields.some((f) => f && (f.secret === true || f.writeOnly === true))) {
              try { fs.chmodSync(store.resolveFile('settings.json'), 0o600); } catch {}
            }
            void daemon.notifyPluginSettingsChange(pluginId, toSave, changedKeys);
          }
          return writeRes;
        },
        onChange(fn) {
          return daemon.onPluginSettingsChange(pluginId, fn);
        }
      },
      commands: {
        register(commandId, handler) {
          return daemon.registerCommand(pluginId, commandId, handler);
        },
        execute(commandId, args = []) {
          return daemon.executeCommand(commandId, args, {
            callerPluginId: pluginId,
            callerTrustLevel: trustPolicy?.trustLevel || 'T0',
            callerPermissions: perms
          });
        }
      },
      tray: daemon.trayManager.createScopedApi(pluginId, {
        pluginDir: installPath,
        recordFailure: (id, err) => daemon.recordPluginFailure(id, err),
        executeCommand: (cmdId, args, opts) => daemon.executeCommand(cmdId, args, opts)
      }),
      overlay: (() => {
        const scopedOverlay = daemon.overlayManager.createScopedApi(pluginId, {
          pluginDir: installPath,
          permissions: perms
        });
        return {
          ...scopedOverlay,
          async createWindow(def) {
            try {
              const h = await scopedOverlay.createWindow(def);
              auditFn({
                capability: 'ui:desktop-overlay',
                action: 'createWindow',
                target: h?.fullId || String(def?.id || ''),
                outcome: 'allowed'
              });
              return h;
            } catch (err) {
              auditFn({
                capability: 'ui:desktop-overlay',
                action: 'createWindow',
                target: String(def?.id || ''),
                outcome: err?.code === 'PERMISSION_DENIED' ? 'denied' : 'failed',
                errorCode: err?.code || 'OVERLAY_ERROR',
                errorMessage: err?.message || String(err)
              });
              throw err;
            }
          }
        };
      })(),
      notifications: (() => {
        const scopedNotifications = daemon.notificationManager.createScopedApi(pluginId, {
          permissions: perms
        });
        return {
          ...scopedNotifications,
          registerChannel(def) {
            try {
              const h = scopedNotifications.registerChannel(def);
              auditFn({
                capability: 'notifications:channel',
                action: 'registerChannel',
                target: h?.fullId || String(def?.id || ''),
                outcome: 'allowed'
              });
              return h;
            } catch (err) {
              auditFn({
                capability: 'notifications:channel',
                action: 'registerChannel',
                target: String(def?.id || ''),
                outcome: err?.code === 'PERMISSION_DENIED' ? 'denied' : 'failed',
                errorCode: err?.code || 'NOTIFICATION_ERROR',
                errorMessage: err?.message || String(err)
              });
              throw err;
            }
          }
        };
      })(),
      git: daemon.gitService.createScopedApi(pluginId, {
        permissions: perms,
        auditFn
      }),
      github: daemon.githubService.createScopedApi(pluginId, {
        permissions: perms,
        auditFn
      }),
      agents: daemon.externalAgentManager.createScopedApi(pluginId, {
        permissions: perms,
        auditFn
      }),
      approvals: daemon.approvalQueue.createScopedApi(pluginId, {
        permissions: perms,
        trustLevel,
        auditFn
      }),
      workspace: {
        listWorktreeSessions: (filters = {}) => daemon.worktreeSessionRegistry.listWorktreeSessions(filters || {}),
        getWorktreeExposureConfig: () => daemon.worktreeSessionRegistry.getExposureConfig(),
        setWorktreeExposureConfig: async (config = {}) => {
          if (trustLevel !== 'T0') {
            throw Object.assign(new Error(`IPC_ACTION_DENIED: Trust level ${String(trustLevel)} cannot invoke workspace:setWorktreeExposureConfig`), {
              code: 'IPC_ACTION_DENIED'
            });
          }
          return daemon.setWorktreeExposureConfig(config);
        }
      }
    };
  }

  resolvePluginIsolationMeta(pluginId, activeEntry = null) {
    const autoGrantNewWorkspaces = this.getPluginFsGrantPolicy(pluginId).autoGrantNewWorkspaces;
    if (activeEntry?.workerHandle?.isolationMeta) {
      return {
        ...activeEntry.workerHandle.isolationMeta,
        approvedReadPaths: this.getPluginApprovedReadPaths(pluginId),
        approvedWritePaths: this.getPluginApprovedWritePaths(pluginId),
        autoGrantNewWorkspaces
      };
    }
    const diag = this.pluginErrors.get(pluginId);
    if (diag && (diag.code === 'PERMISSION_MODEL_UNSUPPORTED' || String(diag.message || '').includes('PERMISSION_MODEL_UNSUPPORTED'))) {
      return {
        permissionModel: 'unsupported',
        envWhitelistActive: false,
        refusalReason: diag.message || 'PERMISSION_MODEL_UNSUPPORTED',
        approvedReadPaths: this.getPluginApprovedReadPaths(pluginId),
        approvedWritePaths: this.getPluginApprovedWritePaths(pluginId),
        autoGrantNewWorkspaces
      };
    }
    return null;
  }

  async spawnWorkerPlugin(pluginId, pluginDir, manifest, trustPolicy, bridgeTokenOverride = null) {
    const bridgeToken = bridgeTokenOverride || this.bridge.issuePluginToken(pluginId);
    const canonicalHostDir = safeRealpath(HOST_ROOT);
    const canonicalWorkerScript = safeRealpath(WORKER_SCRIPT);
    const canonicalPluginDir = safeRealpath(pluginDir);
    const canonicalStateDir = safeRealpath(this.stateDir);
    const pluginDataDir = getPluginDataDir(pluginId, { ...this.options, stateDir: canonicalStateDir });
    const workspaceRoots = [
      ...(this.options.workspaceRoot ? [path.resolve(this.options.workspaceRoot)] : []),
      ...(Array.isArray(this.options.workspaceRoots) ? this.options.workspaceRoots : [])
    ].filter(Boolean);
    const settingsSchema = this.loadPluginSettingsSchema(pluginId, manifest, pluginDir);
    const settingsValues = this.getPluginSettings(pluginId, { manifest, installPath: pluginDir, schema: settingsSchema });
    const envResult = buildWorkerEnv(process.env, {
      pluginId,
      hostDir: canonicalHostDir,
      trustLevel: trustPolicy?.trustLevel || 'T2',
      grantedEnv: trustPolicy?.grantedEnv || [],
      filterExistingPathDirs: true
    });
    const approvedReadPaths = [];
    const approvedWritePaths = [];
    if ((trustPolicy?.granted || []).includes('fs:user-files')) {
      try {
        this.syncAutoGrantedWorkspacesForPluginSync(pluginId);
      } catch {}
      const hostApprovedReadPaths = this.getPluginApprovedReadPaths(pluginId);
      if (hostApprovedReadPaths.length > 0) {
        approvedReadPaths.push(...hostApprovedReadPaths);
      }
      const hostApprovedWritePaths = this.getPluginApprovedWritePaths(pluginId);
      if (hostApprovedWritePaths.length > 0) {
        approvedWritePaths.push(...hostApprovedWritePaths);
      } else {
        const grantedEnvList = Array.isArray(trustPolicy?.grantedEnv) ? trustPolicy.grantedEnv : [];
        const hasExportEnv = process.platform === 'win32'
          ? grantedEnvList.some((k) => String(k).toUpperCase() === 'AGY_DADDY_EXPORT_DIR')
          : grantedEnvList.includes('AGY_DADDY_EXPORT_DIR');
        if (hasExportEnv) {
          const exportDir = getEnvValue(envResult.env, 'AGY_DADDY_EXPORT_DIR');
          if (exportDir) approvedWritePaths.push(exportDir);
        }
      }
    }
    const combinedGrantedFsReadPaths = Array.from(new Set([
      ...(Array.isArray(trustPolicy?.grantedFsPaths) ? trustPolicy.grantedFsPaths : []),
      ...approvedReadPaths
    ]));
    const permResult = buildWorkerPermissionArgs({
      pluginDir: canonicalPluginDir,
      pluginDataDir,
      hostDir: canonicalHostDir,
      grantedPermissions: trustPolicy?.granted || [],
      grantedFsPaths: combinedGrantedFsReadPaths,
      grantedFsWritePaths: approvedWritePaths,
      grantedEnv: trustPolicy?.grantedEnv || [],
      workspaceRoots,
      sourceEnv: envResult.env,
      allowedFlags: this.options.allowedNodeEnvironmentFlags || process.allowedNodeEnvironmentFlags
    });
    if (!permResult.supported || !permResult.flag) {
      throw Object.assign(new Error(
        `PERMISSION_MODEL_UNSUPPORTED: Node runtime ${process.version} does not support --permission/--experimental-permission; refusing to start non-T0 worker for ${pluginId}`
      ), { code: 'PERMISSION_MODEL_UNSUPPORTED' });
    }
    const isolationMeta = {
      permissionModel: permResult.flag || 'unsupported',
      envWhitelistActive: true,
      grantedEnv: trustPolicy?.grantedEnv || [],
      approvedReadPaths: [...approvedReadPaths],
      approvedWritePaths: [...approvedWritePaths],
      fsReadPaths: permResult.fsReadPaths,
      fsWritePaths: permResult.fsWritePaths,
      allowChildProcess: permResult.allowChildProcess,
      allowNet: permResult.allowNet
    };
    const worker = fork(canonicalWorkerScript, [], {
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      env: envResult.env,
      execArgv: permResult.execArgv
    });
    const bindWorkerStreamLog = (stream, level) => {
      if (!stream || typeof stream.on !== 'function') return;
      let buf = '';
      stream.on('data', (chunk) => {
        buf += String(chunk || '');
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() || '';
        for (const line of lines) {
          if (line.trim()) {
            this.hostLogger?.log(level, `worker:${pluginId}`, line);
          }
        }
      });
      stream.on('end', () => {
        if (buf.trim()) {
          this.hostLogger?.log(level, `worker:${pluginId}`, buf.trim());
          buf = '';
        }
      });
    };
    bindWorkerStreamLog(worker.stdout, 'info');
    bindWorkerStreamLog(worker.stderr, 'warn');
    this._liveWorkers.add(worker);
    worker.once('exit', () => this._liveWorkers.delete(worker));

    const pendingBridge = new Map();
    const pendingService = new Map();
    const pendingCommand = new Map();
    const pendingHook = new Map();
    const pendingTrayClick = new Map();
    const pendingNotificationSend = new Map();
    const pendingAgentInvoke = new Map();
    const workerSpawnedProcesses = new Map();
    const workerHookDisposers = new Map();
    const workerNotificationConfigDisposers = new Map();
    const workerOverlayHandles = new Map();
    let seq = 0;

    const hydrateWorkerTrayDef = (raw) => {
      if (!raw || typeof raw !== 'object') return raw;
      const cloned = { ...raw };
      if (cloned.hasOnClick) {
        const localItemId = String(cloned.id || '').trim();
        cloned.onClick = (ctx) => {
          const reqId = ++seq;
          return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
              pendingTrayClick.delete(reqId);
              reject(new Error(`Worker tray callback timeout: ${localItemId}`));
            }, 10000);
            pendingTrayClick.set(reqId, { resolve, reject, timer });
            worker.send({
              type: 'tray-click',
              reqId,
              itemId: localItemId,
              ctx: { id: ctx.id, fullId: ctx.fullId, pluginId: ctx.pluginId, checked: ctx.checked }
            });
          });
        };
      }
      if (Array.isArray(cloned.submenu)) {
        cloned.submenu = cloned.submenu.map((sub) => hydrateWorkerTrayDef(sub));
      }
      return cloned;
    };

    worker.on('message', async (/** @type {Record<string, any>} */ msg) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'bridge-reply') {
        const p = pendingBridge.get(msg.reqId);
        if (!p) return;
        pendingBridge.delete(msg.reqId);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new Error(msg.error));
        else p.resolve(msg.result);
        return;
      }
      if (msg.type === 'service-reply') {
        const p = pendingService.get(msg.reqId);
        if (!p) return;
        pendingService.delete(msg.reqId);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new Error(msg.error));
        else p.resolve(msg.result);
        return;
      }
      if (msg.type === 'command-reply') {
        const p = pendingCommand.get(msg.reqId);
        if (!p) return;
        pendingCommand.delete(msg.reqId);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new Error(msg.error));
        else p.resolve(msg.result);
        return;
      }
      if (msg.type === 'hook-reply') {
        const p = pendingHook.get(msg.reqId);
        if (!p) return;
        pendingHook.delete(msg.reqId);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new Error(msg.error));
        else p.resolve(msg.result);
        return;
      }
      if (msg.type === 'tray-click-reply') {
        const p = pendingTrayClick.get(msg.reqId);
        if (!p) return;
        pendingTrayClick.delete(msg.reqId);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new Error(msg.error));
        else p.resolve(msg.result);
        return;
      }
      if (msg.type === 'notification-send-reply') {
        const p = pendingNotificationSend.get(msg.reqId);
        if (!p) return;
        pendingNotificationSend.delete(msg.reqId);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new Error(msg.error));
        else p.resolve(msg.result);
        return;
      }
      if (msg.type === 'agent-invoke-reply') {
        const p = pendingAgentInvoke.get(msg.reqId);
        if (!p) return;
        pendingAgentInvoke.delete(msg.reqId);
        clearTimeout(p.timer);
        if (msg.error) {
          const err = /** @type {Error & Record<string, any>} */ (new Error(msg.error));
          if (msg.code) err.code = msg.code;
          p.reject(err);
        } else {
          p.resolve(msg.result);
        }
        return;
      }
      if (msg.type === 'audit-record') {
        const entry = msg.entry && typeof msg.entry === 'object' ? msg.entry : {};
        const cap = String(entry.capability || '');
        if (!cap.startsWith('fs:') && !cap.startsWith('net:outbound:') && cap !== 'process:spawn') {
          return;
        }
        const now = Date.now();
        if (!this._workerAuditRateMap) this._workerAuditRateMap = new Map();
        let bucket = this._workerAuditRateMap.get(pluginId);
        if (!bucket || now - bucket.windowStart >= 10000) {
          bucket = { windowStart: now, count: 0, warned: false };
          this._workerAuditRateMap.set(pluginId, bucket);
        }
        if (bucket.count >= 60) {
          if (!bucket.warned) {
            bucket.warned = true;
            this.hostLogger?.warn('audit', `Worker audit-record rate limit exceeded for ${pluginId} (>60 / 10s); dropping excess entries`);
          }
          return;
        }
        bucket.count += 1;
        this.recordCapabilityAudit(pluginId, trustPolicy.trustLevel || 'T2', entry);
        return;
      }
      if (msg.type === 'ipc-call') {
        const reply = (result, error = null, errorCode = null, errorDetails = null) => {
          if (worker.connected) {
            try {
              worker.send({
                type: 'ipc-reply',
                id: msg.id,
                result,
                error,
                ...(errorCode ? { errorCode } : {}),
                ...(errorDetails ? { errorDetails } : {})
              }, () => {});
            } catch {}
          }
        };
        try {
          const { action, payload } = msg;
          const perms = trustPolicy.granted || [];
          assertWorkerIpcAllowed(action, trustPolicy.trustLevel || 'T2', perms);
          if (action === 'registerRoute') {
            if (!perms.includes('bridge:route')) throw new Error('Permission denied: bridge:route');
            const routeTimeoutMs = Math.max(1000, Math.min(310000, Number(payload?.timeoutMs) || 8000));
            this.bridge.registerPluginRoute(pluginId, payload.subPath, (body) => {
              const reqId = ++seq;
              return new Promise((resolve, reject) => {
                const timer = setTimeout(() => {
                  pendingBridge.delete(reqId);
                  reject(new Error('Worker route timeout'));
                }, routeTimeoutMs);
                pendingBridge.set(reqId, { resolve, reject, timer });
                worker.send({ type: 'bridge-invoke', reqId, subPath: payload.subPath, body });
              });
            });
            reply(true);
          } else if (action === 'rpcGetOrigin') {
            const rpc = createScopedRpcClient(pluginId, perms, this.rpcTransport, {
              onAudit: (entry) => this.recordCapabilityAudit(pluginId, trustPolicy.trustLevel || 'T2', entry)
            });
            reply(await rpc.getOrigin());
          } else if (action === 'rpcCall') {
            const rpc = createScopedRpcClient(pluginId, perms, this.rpcTransport, {
              onAudit: (entry) => this.recordCapabilityAudit(pluginId, trustPolicy.trustLevel || 'T2', entry)
            });
            reply(await rpc.call(payload.method, payload.body, {
              timeoutMs: payload.timeoutMs,
              retryOnTimeout: payload.retryOnTimeout
            }));
          } else if (action === 'provideService') {
            const methodMap = {};
            for (const mName of payload.methodNames || []) {
              methodMap[mName] = (...args) => {
                const reqId = ++seq;
                return new Promise((resolve, reject) => {
                  const timer = setTimeout(() => {
                    pendingService.delete(reqId);
                    reject(new Error('Worker service timeout'));
                  }, 5000);
                  pendingService.set(reqId, { resolve, reject, timer });
                  worker.send({ type: 'service-invoke', reqId, serviceName: payload.name, method: mName, args });
                });
              };
            }
            this.bus.provideService(pluginId, payload.name, methodMap, { realm: 'node', version: payload.version });
            reply(true);
          } else if (action === 'callService') {
            const res = await this.bus.callService(payload.name, payload.method, payload.args || [], {
              ...(payload.opts || {}),
              trustedClone: true
            });
            reply(res);
          } else if (action === 'hasService') {
            reply(this.bus.hasService(payload.name));
          } else if (action === 'emitEvent') {
            reply(this.bus.emitEvent(pluginId, payload.topic, payload.payload, { trustedClone: true }));
          } else if (action === 'subscribeEvent') {
            this.bus.onEvent(pluginId, payload.topic, (evPayload, meta) => {
              if (worker.connected) worker.send({ type: 'event-deliver', topic: payload.topic, payload: evPayload, meta });
            });
            reply(true);
          } else if (action === 'setState') {
            reply(this.bus.setState(pluginId, payload.key, payload.value, { trustedClone: true }));
          } else if (action === 'getState') {
            reply(this.bus.getState(payload.key));
          } else if (action === 'subscribeState') {
            let initial = null;
            this.bus.subscribeState(pluginId, payload.key, (val, meta) => {
              if (meta.replay) initial = { value: val, version: meta.version };
              else if (worker.connected) worker.send({ type: 'state-deliver', key: payload.key, value: val, meta });
            });
            reply(initial);
          } else if (action === 'getSettings') {
            reply(this.getPluginSettings(pluginId, { manifest, installPath: pluginDir }));
          } else if (action === 'updateSettings') {
            const res = await this.updatePluginSettings(pluginId, payload.patch || {}, {
              manifest,
              installPath: pluginDir
            });
            if (!res.ok) throw new Error((res.errors || []).join('; ') || 'Invalid settings');
            reply(res);
          } else if (action === 'registerCommand') {
            this.registerCommand(pluginId, payload.commandId, (...args) => {
              const reqId = ++seq;
              return new Promise((resolve, reject) => {
                const timer = setTimeout(() => {
                  pendingCommand.delete(reqId);
                  reject(new Error(`Worker command timeout: ${payload.commandId}`));
                }, 8000);
                pendingCommand.set(reqId, { resolve, reject, timer });
                worker.send({ type: 'command-invoke', reqId, commandId: payload.commandId, args });
              });
            });
            reply(true);
          } else if (action === 'unregisterCommand') {
            const rec = this.commands.get(payload.commandId);
            if (rec && rec.pluginId === pluginId) {
              this.commands.delete(payload.commandId);
            }
            reply(true);
          } else if (action === 'executeCommand') {
            const res = await this.executeCommand(payload.commandId, payload.args || [], {
              callerPluginId: pluginId,
              callerTrustLevel: trustPolicy.trustLevel || 'T2',
              callerPermissions: perms
            });
            reply(res);
          } else if (action === 'registerTrayMenuItem') {
            const hydrated = hydrateWorkerTrayDef(payload.def);
            const handle = this.trayManager.registerPluginMenuItem(pluginId, hydrated, {
              pluginDir,
              executeCommand: (cmdId, args, opts) => this.executeCommand(cmdId, args, {
                ...(opts || {}),
                callerPluginId: pluginId,
                callerTrustLevel: trustPolicy.trustLevel || 'T2',
                callerPermissions: perms
              })
            });
            reply({ id: handle.id, fullId: handle.fullId });
          } else if (action === 'updateTrayMenuItem') {
            const hydratedPatch = hydrateWorkerTrayDef(payload.patch);
            reply(this.trayManager.updatePluginMenuItem(pluginId, payload.itemId, hydratedPatch));
          } else if (action === 'unregisterTrayMenuItem') {
            reply(this.trayManager.unregisterPluginMenuItem(pluginId, payload.itemId));
          } else if (action === 'listTrayMenuItems') {
            reply(this.trayManager.listPluginMenuItems(pluginId));
          } else if (action === 'overlay:isSupported') {
            reply(this.overlayManager.isSupported());
          } else if (action === 'overlay:createWindow') {
            const handle = await this.overlayManager.createWindow(pluginId, payload?.def || {}, {
              pluginDir,
              permissions: perms
            });
            this.recordCapabilityAudit(pluginId, trustPolicy.trustLevel || 'T2', {
              capability: 'ui:desktop-overlay',
              action: 'createWindow',
              target: handle.fullId,
              outcome: 'allowed'
            });
            handle.onInteraction((ev) => {
              if (worker.connected) {
                worker.send({ type: 'overlay-interaction', windowId: ev.windowId, event: ev });
              }
            });
            workerOverlayHandles.set(handle.id, handle);
            reply({ id: handle.id, fullId: handle.fullId });
          } else if (action === 'overlay:setScene') {
            const h = workerOverlayHandles.get(payload?.windowId);
            if (!h) throw new Error(`OVERLAY_WINDOW_NOT_FOUND: ${String(payload?.windowId || '')}`);
            reply(await h.setScene(payload?.scene));
          } else if (action === 'overlay:updateState') {
            const h = workerOverlayHandles.get(payload?.windowId);
            if (!h) throw new Error(`OVERLAY_WINDOW_NOT_FOUND: ${String(payload?.windowId || '')}`);
            reply(await h.updateState(payload?.patch || {}));
          } else if (action === 'overlay:setBounds') {
            const h = workerOverlayHandles.get(payload?.windowId);
            if (!h) throw new Error(`OVERLAY_WINDOW_NOT_FOUND: ${String(payload?.windowId || '')}`);
            reply(await h.setBounds(payload?.bounds || {}));
          } else if (action === 'overlay:setVisible') {
            const h = workerOverlayHandles.get(payload?.windowId);
            if (!h) throw new Error(`OVERLAY_WINDOW_NOT_FOUND: ${String(payload?.windowId || '')}`);
            reply(await h.setVisible(Boolean(payload?.visible)));
          } else if (action === 'overlay:listWindows') {
            reply(this.overlayManager.listPluginWindows(pluginId));
          } else if (action === 'overlay:dispose') {
            const h = workerOverlayHandles.get(payload?.windowId);
            workerOverlayHandles.delete(payload?.windowId);
            reply(h ? await h.dispose() : false);
          } else if (action === 'overlay:disposeAll') {
            workerOverlayHandles.clear();
            await this.overlayManager.disposePluginWindows(pluginId);
            reply(true);
          } else if (action === 'hostControl') {
            if (!perms.includes('host:control')) {
              this.recordCapabilityAudit(pluginId, trustPolicy.trustLevel || 'T2', {
                capability: 'host:control',
                action: 'invoke',
                target: String(payload?.routePath || ''),
                outcome: 'denied',
                errorCode: 'HOST_CONTROL_PERMISSION_DENIED'
              });
              throw Object.assign(new Error(`HOST_CONTROL_PERMISSION_DENIED: ${pluginId} lacks host:control`), {
                code: 'HOST_CONTROL_PERMISSION_DENIED'
              });
            }
            const rawRoute = String(payload?.routePath || '').trim();
            const normalized = rawRoute.startsWith('/') ? rawRoute : `/${rawRoute}`;
            if (!HOST_CONTROL_ROUTE_ALLOWLIST.includes(normalized)) {
              this.recordCapabilityAudit(pluginId, trustPolicy.trustLevel || 'T2', {
                capability: 'host:control',
                action: 'invoke',
                target: normalized,
                outcome: 'denied',
                errorCode: 'HOST_CONTROL_ROUTE_BLOCKED'
              });
              throw Object.assign(new Error(`HOST_CONTROL_ROUTE_BLOCKED: ${pluginId} cannot invoke ${normalized}`), {
                code: 'HOST_CONTROL_ROUTE_BLOCKED'
              });
            }
            const controlRes = await this.bridge.invokeHostRoute(normalized, payload?.body || {}, {
              pluginId,
              via: 'host.control',
              trustLevel: trustPolicy.trustLevel || 'T2',
              permissions: [...perms]
            });
            this.recordCapabilityAudit(pluginId, trustPolicy.trustLevel || 'T2', {
              capability: 'host:control',
              action: 'invoke',
              target: normalized,
              outcome: 'allowed'
            });
            reply(controlRes);
          } else if (action === 'registerHook') {
            const hookId = payload?.hookId;
            const hookName = String(payload?.hookName || '').trim();
            if (!hookName) throw new Error('hookName must be a non-empty string');
            if ((hookName === 'hostLaunchArgs' || hookName === 'hostLaunchEnv') && !perms.includes('host:launch-args')) {
              this.recordCapabilityAudit(pluginId, trustPolicy.trustLevel || 'T2', {
                capability: 'host:launch-args',
                action: 'registerHook',
                target: hookName,
                outcome: 'denied',
                errorCode: 'HOOK_PERMISSION_DENIED'
              });
              throw Object.assign(new Error(`HOOK_PERMISSION_DENIED: ${pluginId} requires host:launch-args`), {
                code: 'HOOK_PERMISSION_DENIED'
              });
            }
            if (hookName === 'hostLaunchArgs' || hookName === 'hostLaunchEnv') {
              this.recordCapabilityAudit(pluginId, trustPolicy.trustLevel || 'T2', {
                capability: 'host:launch-args',
                action: 'registerHook',
                target: hookName,
                outcome: 'allowed'
              });
            }
            const dispose = this.bus.registerHook(pluginId, hookName, (ctx) => {
              const reqId = ++seq;
              return new Promise((resolve, reject) => {
                const timer = setTimeout(() => {
                  pendingHook.delete(reqId);
                  reject(new Error(`Worker hook timeout: ${hookName}`));
                }, 5000);
                pendingHook.set(reqId, { resolve, reject, timer });
                worker.send({ type: 'hook-invoke', reqId, hookId, ctx });
              });
            });
            if (hookId !== undefined && hookId !== null) {
              workerHookDisposers.set(hookId, dispose);
            }
            reply(true);
          } else if (action === 'unregisterHook') {
            const dispose = workerHookDisposers.get(payload?.hookId);
            if (typeof dispose === 'function') {
              workerHookDisposers.delete(payload.hookId);
              dispose();
            }
            reply(true);
          } else if (action === 'notifications:registerChannel') {
            const rawDef = payload?.def && typeof payload.def === 'object' ? payload.def : {};
            const localId = String(rawDef.id || '').trim();
            const sendInWorker = (event, ctx, isTestFlag) => {
              const reqId = ++seq;
              return new Promise((resolve, reject) => {
                const timer = setTimeout(() => {
                  pendingNotificationSend.delete(reqId);
                  reject(new Error(`Worker notification send timeout: ${localId}`));
                }, this.notificationManager.sendTimeoutMs || 10000);
                pendingNotificationSend.set(reqId, { resolve, reject, timer });
                worker.send({
                  type: 'notification-send',
                  reqId,
                  channelId: localId,
                  event,
                  config: ctx?.config || {},
                  isTest: Boolean(isTestFlag)
                });
              });
            };
            const handle = this.notificationManager.registerPluginChannel(pluginId, {
              id: localId,
              displayName: rawDef.displayName,
              description: rawDef.description,
              configSchema: rawDef.configSchema,
              send: (event, ctx) => sendInWorker(event, ctx, false),
              ...(rawDef.hasTest ? { test: (event, ctx) => sendInWorker(event, ctx, true) } : {})
            });
            this.recordCapabilityAudit(pluginId, trustPolicy.trustLevel || 'T2', {
              capability: 'notifications:channel',
              action: 'registerChannel',
              target: handle.fullId,
              outcome: 'allowed'
            });
            reply({ id: handle.id, fullId: handle.fullId });
          } else if (action === 'notifications:unregisterChannel') {
            reply(this.notificationManager.unregisterPluginChannel(pluginId, payload?.localId));
          } else if (action === 'notifications:listChannels') {
            reply(this.notificationManager.listChannels());
          } else if (action === 'notifications:getChannelConfig') {
            const localId = String(payload?.localId || '').trim();
            const snap = this.notificationManager.getPluginChannelConfig(pluginId, localId);
            this.recordCapabilityAudit(pluginId, trustPolicy.trustLevel || 'T2', {
              capability: 'notifications:channel',
              action: 'getChannelConfig',
              target: `${pluginId}:${localId}`,
              outcome: 'allowed'
            });
            reply(snap);
          } else if (action === 'notifications:subscribeChannelConfig') {
            const localId = String(payload?.localId || '').trim();
            if (!workerNotificationConfigDisposers.has(localId)) {
              const dispose = this.notificationManager.onPluginChannelConfigChange(pluginId, localId, (snapshot) => {
                try {
                  worker.send({ type: 'notification-config-changed', localId, snapshot });
                } catch {}
              });
              workerNotificationConfigDisposers.set(localId, dispose);
            }
            reply(true);
          } else if (action.startsWith('git:')) {
            const scopedGit = this.gitService.createScopedApi(pluginId, {
              permissions: trustPolicy.granted || [],
              auditFn: (entry) => this.recordCapabilityAudit(pluginId, trustPolicy.trustLevel || 'T2', entry)
            });
            const gitMap = {
              'git:status': 'getStatus',
              'git:changes': 'listChanges',
              'git:diff': 'getDiff',
              'git:listRecoveryPoints': 'listRecoveryPoints',
              'git:accept': 'accept',
              'git:reject': 'reject',
              'git:restoreRecoveryPoint': 'restoreRecoveryPoint',
              'git:listBranches': 'listBranches',
              'git:createBranch': 'createBranch',
              'git:checkoutBranch': 'checkoutBranch',
              'git:commit': 'commit',
              'git:push': 'push',
              'git:merge': 'merge',
              'git:listWorktrees': 'listWorktrees',
              'git:createWorktree': 'createWorktree',
              'git:removeWorktree': 'removeWorktree'
            };
            const fnName = gitMap[action];
            if (!fnName || typeof scopedGit[fnName] !== 'function') {
              throw new Error(`Unknown git IPC action: ${action}`);
            }
            reply(await scopedGit[fnName](payload || {}));
          } else if (action.startsWith('github:')) {
            const scopedGithub = this.githubService.createScopedApi(pluginId, {
              permissions: trustPolicy.granted || [],
              auditFn: (entry) => this.recordCapabilityAudit(pluginId, trustPolicy.trustLevel || 'T2', entry)
            });
            const ghMap = {
              'github:repoInfo': 'getRepoInfo',
              'github:listIssues': 'listIssues',
              'github:getIssue': 'getIssue',
              'github:listPulls': 'listPulls',
              'github:getPull': 'getPull',
              'github:getPullDiff': 'getPullDiff',
              'github:getPullChecks': 'getPullChecks',
              'github:listWorkflowRuns': 'listWorkflowRuns',
              'github:listReleases': 'listReleases',
              'github:commentIssue': 'commentIssue',
              'github:commentPull': 'commentPull',
              'github:reviewPull': 'reviewPull',
              'github:createIssue': 'createIssue',
              'github:updateIssue': 'updateIssue',
              'github:createPull': 'createPull',
              'github:mergePull': 'mergePull'
            };
            const fnName = ghMap[action];
            if (!fnName || typeof scopedGithub[fnName] !== 'function') {
              throw new Error(`Unknown github IPC action: ${action}`);
            }
            reply(await scopedGithub[fnName](payload || {}));
          } else if (action.startsWith('approvals:')) {
            const scopedApprovals = this.approvalQueue.createScopedApi(pluginId, {
              permissions: trustPolicy.granted || [],
              trustLevel: trustPolicy.trustLevel || 'T2',
              auditFn: (entry) => this.recordCapabilityAudit(pluginId, trustPolicy.trustLevel || 'T2', entry)
            });
            if (action === 'approvals:request') {
              reply(scopedApprovals.request(payload || {}));
            } else if (action === 'approvals:waitForDecision') {
              reply(await scopedApprovals.waitForDecision(payload?.approvalId, payload?.options || {}));
            } else if (action === 'approvals:requestAndWait') {
              reply(await scopedApprovals.requestAndWait(payload?.input || {}, payload?.options || {}));
            } else if (action === 'approvals:resolve') {
              reply(scopedApprovals.resolve(payload?.approvalId, payload?.input || {}));
            } else if (action === 'approvals:cancel') {
              reply(scopedApprovals.cancel(payload?.approvalId, payload?.input || {}));
            } else if (action === 'approvals:get') {
              reply(scopedApprovals.get(payload?.approvalId));
            } else if (action === 'approvals:list') {
              reply(scopedApprovals.list(payload || {}));
            } else {
              throw new Error(`Unknown approvals IPC action: ${action}`);
            }
          } else if (action === 'workspace:listWorktreeSessions') {
            reply(await this.worktreeSessionRegistry.listWorktreeSessions(payload || {}));
          } else if (action === 'workspace:getWorktreeExposureConfig') {
            reply(this.worktreeSessionRegistry.getExposureConfig());
          } else if (action === 'workspace:setWorktreeExposureConfig') {
            reply(await this.setWorktreeExposureConfig(payload || {}));
          } else if (action === 'agents:registerAdapter') {
            const rawDef = payload?.def && typeof payload.def === 'object' ? payload.def : {};
            const localId = String(rawDef.id || '').trim();
            const invokeInWorker = (op, ctx, extra = {}, timeoutMs = 15000) => {
              const reqId = ++seq;
              return new Promise((resolve, reject) => {
                const limit = Math.max(5000, Number(timeoutMs) || 15000);
                const timer = setTimeout(() => {
                  pendingAgentInvoke.delete(reqId);
                  reject(new Error(`Worker agent ${op} timeout: ${localId}`));
                }, limit);
                pendingAgentInvoke.set(reqId, { resolve, reject, timer });
                worker.send({
                  type: 'agent-invoke',
                  reqId,
                  op,
                  adapterId: localId,
                  sessionId: ctx?.sessionId,
                  cwd: ctx?.cwd,
                  config: ctx?.config || {},
                  payload: extra
                });
              });
            };
            const handle = this.externalAgentManager.registerPluginAdapter(pluginId, {
              id: localId,
              displayName: rawDef.displayName,
              description: rawDef.description,
              capabilities: rawDef.capabilities,
              defaultTimeoutMs: rawDef.defaultTimeoutMs,
              runtimeCheck: rawDef.runtimeCheck,
              installGuide: rawDef.installGuide,
              ...(rawDef.hasStartSession ? { startSession: (ctx, p) => invokeInWorker('startSession', ctx, p) } : {}),
              sendMessage: (ctx, input) => invokeInWorker('sendMessage', ctx, input, (this.externalAgentManager.sessions.get(ctx.sessionId)?.timeoutMs || rawDef.defaultTimeoutMs || 120000) + 5000),
              ...(rawDef.hasCancelSession ? { cancelSession: (ctx) => invokeInWorker('cancelSession', ctx, {}) } : {}),
              ...(rawDef.hasStopSession ? { stopSession: (ctx) => invokeInWorker('stopSession', ctx, {}) } : {})
            });
            this.recordCapabilityAudit(pluginId, trustPolicy.trustLevel || 'T2', {
              capability: 'agents:adapter',
              action: 'registerAdapter',
              target: handle.fullId,
              outcome: 'allowed'
            });
            reply({ id: handle.id, fullId: handle.fullId });
          } else if (action === 'agents:unregisterAdapter') {
            reply(this.externalAgentManager.unregisterPluginAdapter(pluginId, payload?.localId));
          } else if (action === 'agents:listAdapters') {
            reply(this.externalAgentManager.listAdapters());
          } else if (action === 'agents:probeRuntime') {
            const res = this.externalAgentManager.probeRuntime(payload || {});
            this.recordCapabilityAudit(pluginId, trustPolicy.trustLevel || 'T2', {
              capability: 'agents:adapter',
              action: 'probeRuntime',
              target: String(payload?.binPath || payload?.command || ''),
              outcome: 'allowed'
            });
            reply(res);
          } else if (action === 'agents:browseExecutable') {
            const res = await this.browseExecutableFile(payload || {});
            this.recordCapabilityAudit(pluginId, trustPolicy.trustLevel || 'T2', {
              capability: 'agents:adapter',
              action: 'browseExecutable',
              target: 'executable',
              outcome: 'allowed'
            });
            reply(res);
          } else if (action === 'agents:sessionEvent') {
            reply(this.externalAgentManager.pushSessionEvent(pluginId, payload?.sessionId, payload?.event));
          } else if (action === 'agents:spawnProcess') {
            let procHandle = null;
            procHandle = this.externalAgentManager.spawnForSession(pluginId, payload?.sessionId, {
              command: payload?.command,
              args: payload?.args,
              cwd: payload?.cwd,
              env: payload?.env,
              stdin: payload?.stdin,
              onStdout: (chunk) => {
                if (worker.connected && procHandle) {
                  worker.send({ type: 'agent-process-event', processId: procHandle.processId, event: 'stdout', data: chunk });
                }
              },
              onStderr: (chunk) => {
                if (worker.connected && procHandle) {
                  worker.send({ type: 'agent-process-event', processId: procHandle.processId, event: 'stderr', data: chunk });
                }
              },
              onError: (err) => {
                if (worker.connected && procHandle) {
                  worker.send({
                    type: 'agent-process-event',
                    processId: procHandle.processId,
                    event: 'error',
                    error: { code: err?.code || 'SPAWN_ERROR', message: err?.message || String(err) }
                  });
                }
              },
              onExit: (info) => {
                if (procHandle) workerSpawnedProcesses.delete(procHandle.processId);
                if (worker.connected && procHandle) {
                  worker.send({ type: 'agent-process-event', processId: procHandle.processId, event: 'exit', data: info });
                }
              }
            });
            workerSpawnedProcesses.set(procHandle.processId, procHandle);
            this.recordCapabilityAudit(pluginId, trustPolicy.trustLevel || 'T2', {
              capability: 'agents:adapter',
              action: 'spawnProcess',
              target: String(payload?.command || ''),
              outcome: 'allowed'
            });
            reply({ processId: procHandle.processId, pid: procHandle.pid });
          } else if (action === 'agents:killProcess') {
            const pHandle = workerSpawnedProcesses.get(payload?.processId);
            if (payload?.op === 'write' && pHandle) {
              reply(pHandle.write(payload?.data || ''));
            } else if (payload?.op === 'endStdin' && pHandle) {
              reply(pHandle.endStdin());
            } else {
              reply(this.externalAgentManager.killProcessById(pluginId, payload?.processId, payload?.signal || 'SIGTERM'));
            }
          } else if (action === 'agents:runAcp') {
            const res = await this.externalAgentManager.runAcpForSession(
              pluginId,
              payload?.sessionId,
              payload?.spec || {},
              payload?.turnOverrides || {}
            );
            reply(res);
          } else if (action === 'agents:startSession') {
            reply(await this.externalAgentManager.startSession(payload || {}));
          } else if (action === 'agents:sendMessage') {
            reply(await this.externalAgentManager.sendMessage(payload || {}));
          } else if (action === 'agents:getSession') {
            reply(this.externalAgentManager.getSession(payload?.sessionId, payload?.options || {}));
          } else if (action === 'agents:listSessions') {
            reply(this.externalAgentManager.listSessions());
          } else if (action === 'agents:cancelSession') {
            reply(await this.externalAgentManager.cancelSession(payload?.sessionId));
          } else if (action === 'agents:stopSession') {
            reply(await this.externalAgentManager.stopSession(payload?.sessionId));
          } else if (action === 'agents:grantSessionPermission') {
            reply(this.externalAgentManager.grantSessionPermission(payload?.sessionId, payload?.grant || {}, payload?.actor || {}));
          } else if (action === 'agents:getSessionHandoff') {
            reply(this.externalAgentManager.getSessionHandoff(payload?.sessionId));
          } else if (action === 'agents:getHandoffHistory') {
            reply(this.externalAgentManager.getHandoffHistory(payload || {}));
          } else if (action === 'agents:listWslDistros') {
            reply(listWslDistros(payload || {}));
          } else {
            throw new Error(`Unknown worker IPC action: ${action}`);
          }
        } catch (err) {
          const serialized = this.serializeWorkerIpcError(err);
          reply(null, serialized.message, serialized.code, serialized.details);
        }
      return;
      }
    });

    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Worker init timeout for ${pluginId}`)), 6000);
        const onMsg = (m) => {
          if (m?.type === 'ready') {
            clearTimeout(timer);
            worker.off('message', onMsg);
            worker.off('exit', onExitBeforeReady);
            resolve(undefined);
          } else if (m?.type === 'init-error') {
            clearTimeout(timer);
            worker.off('message', onMsg);
            worker.off('exit', onExitBeforeReady);
            reject(new Error(m.error));
          }
        };
        const onExitBeforeReady = (code) => {
          clearTimeout(timer);
          worker.off('message', onMsg);
          reject(new Error(`Worker exited early with code ${code}`));
        };
        worker.on('message', onMsg);
        worker.once('exit', onExitBeforeReady);
        worker.send({
          type: 'init',
          pluginId,
          pluginDir: canonicalPluginDir,
          manifest,
          mainPath: manifest.main,
          grantedPermissions: trustPolicy.granted,
          stateDir: canonicalStateDir,
          bridgePort: this.bridge.port,
          pluginToken: bridgeToken,
          settingsSchema,
          settingsValues,
          redactionRules: loadUserRedactionRules({ stateDir: canonicalStateDir })
        });
      });
    } catch (err) {
      /** @type {any} */ (worker)._intentionalStop = true;
      try { worker.kill('SIGKILL'); } catch {}
      throw err;
    }

    if (!this.running) {
      /** @type {any} */ (worker)._intentionalStop = true;
      try { worker.kill('SIGKILL'); } catch {}
      throw new Error('DAEMON_STOPPED');
    }

    worker.on('exit', (code, signal) => {
      for (const [, p] of pendingBridge) { clearTimeout(p.timer); p.reject(new Error('Worker exited')); }
      for (const [, p] of pendingService) { clearTimeout(p.timer); p.reject(new Error('Worker exited')); }
      for (const [, p] of pendingCommand) { clearTimeout(p.timer); p.reject(new Error('Worker exited')); }
      for (const [, p] of pendingHook) { clearTimeout(p.timer); p.reject(new Error('Worker exited')); }
      for (const [, p] of pendingTrayClick) { clearTimeout(p.timer); p.reject(new Error('Worker exited')); }
      for (const [, p] of pendingNotificationSend) { clearTimeout(p.timer); p.reject(new Error('Worker exited')); }
      for (const [, dispose] of workerHookDisposers) {
        try { dispose(); } catch {}
      }
      for (const [, dispose] of workerNotificationConfigDisposers) {
        try { dispose(); } catch {}
      }
      workerNotificationConfigDisposers.clear();
      pendingBridge.clear();
      pendingService.clear();
      pendingCommand.clear();
      pendingHook.clear();
      pendingTrayClick.clear();
      pendingNotificationSend.clear();
      for (const p of pendingAgentInvoke.values()) {
        clearTimeout(p.timer);
        p.reject(new Error('Worker exited'));
      }
      pendingAgentInvoke.clear();
      workerSpawnedProcesses.clear();
      workerHookDisposers.clear();
      if (this.running && !/** @type {any} */ (worker)._intentionalStop) {
        this.recordPluginFailure(pluginId, new Error(`Worker crashed (code=${code}, signal=${signal})`));
        this.bus.disposePlugin(pluginId);
        this.bridge.unregisterPluginRoutes(pluginId);
        this.unregisterPluginCommands(pluginId);
        this.trayManager.unregisterPluginItems(pluginId);
        this.notificationManager.unregisterPluginChannels(pluginId);
        this.externalAgentManager.unregisterPluginAdapters(pluginId);
        workerOverlayHandles.clear();
        void this.overlayManager.disposePluginWindows(pluginId).catch(() => {});
        this.settingsListeners.delete(pluginId);
        this.activePlugins.delete(pluginId);
      }
    });

    return { worker, isolationMeta };
  }

  clearPluginRequireCache(installPath) {
    if (!installPath || !fs.existsSync(installPath)) return;
    try {
      const roots = new Set([path.resolve(installPath)]);
      try {
        roots.add(fs.realpathSync(installPath));
      } catch {}
      const prefixes = Array.from(roots).map((r) => (r.endsWith(path.sep) ? r : `${r}${path.sep}`));
      const matchesRoot = (key) => {
        for (const root of roots) {
          if (key === root) return true;
        }
        for (const prefix of prefixes) {
          if (key.startsWith(prefix)) return true;
        }
        return false;
      };

      const deletedKeys = new Set();
      const deletedModules = new Set();
      for (const cachedKey of Object.keys(require.cache)) {
        if (matchesRoot(cachedKey)) {
          const mod = require.cache[cachedKey];
          deletedKeys.add(cachedKey);
          if (mod) deletedModules.add(mod);
          delete require.cache[cachedKey];
        }
      }

      if (deletedModules.size > 0 || deletedKeys.size > 0) {
        const pruneChildren = (mod) => {
          if (!mod || !Array.isArray(mod.children) || mod.children.length === 0) return;
          mod.children = mod.children.filter((child) => (
            !deletedModules.has(child) && !deletedKeys.has(child?.id)
          ));
        };
        for (const remainingMod of Object.values(require.cache)) {
          pruneChildren(remainingMod);
        }
        pruneChildren(module);
        for (const mod of deletedModules) {
          mod.parent = null;
          if (Array.isArray(mod.children)) mod.children.length = 0;
        }
      }
    } catch {}
  }

  async _cleanupPluginRegistrations(pluginId) {
    const redactorDisposers = this.pluginRedactorDisposers.get(pluginId);
    if (redactorDisposers) {
      for (const dispose of Array.from(redactorDisposers)) {
        try { dispose(); } catch {}
      }
      this.pluginRedactorDisposers.delete(pluginId);
    }
    this.bus.disposePlugin(pluginId);
    this.bridge.unregisterPluginRoutes(pluginId);
    this.unregisterPluginCommands(pluginId);
    this.trayManager.unregisterPluginItems(pluginId);
    this.notificationManager.unregisterPluginChannels(pluginId);
    this.externalAgentManager.unregisterPluginAdapters(pluginId);
    this.settingsListeners.delete(pluginId);
    await this.overlayManager.disposePluginWindows(pluginId).catch(() => {});
  }

  async activatePlugin(record, opts = {}) {
    const manifest = readManifestFromDir(record.installPath);
    const trustPolicy = evaluateTrustPolicy(manifest, record.trustLevel || 'T2', record.grantedPermissions || []);
    if (!trustPolicy.allowed) {
      const confirmable = isConfirmableTrustPolicy(trustPolicy);
      const permErr = Object.assign(new Error(`Permission denied for ${manifest.id}: ${trustPolicy.denied.join(', ')}`), {
        code: confirmable ? 'PERMISSION_CONFIRMATION_REQUIRED' : 'PERMISSION_DENIED',
        needsPermissionConfirm: confirmable,
        trustPolicy
      });
      if (opts.skipFailureRecord === true || confirmable) {
        this.recordPluginDiagnostic(manifest.id, permErr, 'activate');
      } else {
        this.recordPluginFailure(manifest.id, permErr, 'activate');
      }
      throw permErr;
    }

    const health = this.getPluginHealth(manifest.id);
    if (health.circuitOpen) {
      const circErr = Object.assign(new Error(`CIRCUIT_OPEN: ${manifest.id} disabled after ${this.maxCrashes} crashes`), {
        code: 'CIRCUIT_OPEN'
      });
      this.recordPluginDiagnostic(manifest.id, circErr, 'activate');
      throw circErr;
    }

    const token = this.bridge.issuePluginToken(manifest.id);
    let modInstance = null;
    let workerHandle = null;

    try {
      if (manifest.main) {
        if (trustPolicy.nodeIsolation === 'worker') {
          workerHandle = await this.spawnWorkerPlugin(manifest.id, record.installPath, manifest, trustPolicy, token);
        } else {
          const entryPath = path.resolve(record.installPath, manifest.main);
          const loaded = require(entryPath);
          const hostApi = this.buildInProcessHostApi(manifest.id, manifest, trustPolicy, record);
          if (typeof loaded?.activate === 'function') {
            await loaded.activate(hostApi);
          }
          modInstance = loaded;
        }
      }

      if (Array.isArray(manifest.contributes?.['tray.menu'])) {
        this.trayManager.registerManifestContributions(manifest.id, manifest, {
          pluginDir: record.installPath,
          executeCommand: (cmdId, args, cmdOpts) => this.executeCommand(cmdId, args, {
            ...(cmdOpts || {}),
            callerPluginId: manifest.id,
            callerTrustLevel: trustPolicy.trustLevel || 'T2',
            callerPermissions: trustPolicy.granted || []
          })
        });
      }

      if (!this.running) {
        throw new Error('DAEMON_STOPPED');
      }

      this.pluginErrors.delete(manifest.id);
      const activeEntry = {
        id: manifest.id,
        record,
        manifest,
        trustPolicy,
        pluginToken: token,
        modInstance,
        workerHandle
      };
      this.activePlugins.set(manifest.id, activeEntry);
      return activeEntry;
    } catch (err) {
      if (workerHandle?.worker) {
        workerHandle.worker._intentionalStop = true;
        try { workerHandle.worker.kill('SIGKILL'); } catch {}
      }
      if (opts.skipFailureRecord === true) {
        this.recordPluginDiagnostic(manifest.id, err, 'activate');
      } else {
        this.recordPluginFailure(manifest.id, err, 'activate');
      }
      await this._cleanupPluginRegistrations(manifest.id);
      throw err;
    }
  }

  async deactivatePlugin(pluginId, opts = {}) {
    if (opts.clearDiagnostic === true) {
      this.pluginErrors.delete(pluginId);
    }
    const entry = this.activePlugins.get(pluginId);
    if (!entry) return opts.returnMetrics ? { deactivated: false, pluginId, durationMs: 0, timedOut: false } : false;
    this.activePlugins.delete(pluginId);

    const startedAt = Date.now();
    const configuredTimeout = this.options?.pluginDeactivateTimeoutMs;
    const timeoutMs = Number.isFinite(Number(opts.timeoutMs))
      ? Math.max(50, Number(opts.timeoutMs))
      : (Number.isFinite(Number(configuredTimeout)) ? Math.max(50, Number(configuredTimeout)) : DEFAULT_PLUGIN_DEACTIVATE_TIMEOUT_MS);
    let timedOut = false;

    if (entry.workerHandle?.worker) {
      const w = entry.workerHandle.worker;
      /** @type {any} */ (w)._intentionalStop = true;
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          timedOut = true;
          try { w.kill('SIGKILL'); } catch {}
          resolve(undefined);
        }, timeoutMs);
        if (typeof timer.unref === 'function') timer.unref();
        w.once('exit', () => {
          clearTimeout(timer);
          resolve(undefined);
        });
        try {
          if (w.connected) w.send({ type: 'deactivate' });
          else w.kill();
        } catch {
          clearTimeout(timer);
          resolve(undefined);
        }
      });
    } else if (typeof entry.modInstance?.deactivate === 'function') {
      const res = await runWithTimeout(() => entry.modInstance.deactivate(), timeoutMs);
      if (res.timedOut) timedOut = true;
    }

    await runWithTimeout(() => this._cleanupPluginRegistrations(pluginId), timeoutMs);
    const durationMs = Date.now() - startedAt;
    if (timedOut) {
      this.hostLogger?.warn?.('daemon', `Plugin deactivate timed out (${timeoutMs}ms): ${pluginId}`, {
        pluginId,
        timeoutMs,
        durationMs
      });
    } else if (durationMs >= SLOW_PLUGIN_DEACTIVATE_THRESHOLD_MS) {
      this.hostLogger?.warn?.('daemon', `Plugin deactivated slowly (${durationMs}ms): ${pluginId}`, {
        pluginId,
        durationMs
      });
    } else {
      this.hostLogger?.info('daemon', `Plugin deactivated: ${pluginId}`);
    }
    if (opts.returnMetrics) {
      return { deactivated: true, pluginId, durationMs, timedOut };
    }
    return true;
  }

  pickLocaleText(val, fallback = '') {
    if (typeof val === 'string') return val;
    if (val && typeof val === 'object') {
      return String(val['zh-CN'] || val.en || Object.values(val)[0] || fallback);
    }
    return fallback;
  }

  buildRegistryMap() {
    const map = new Map();
    try {
      const reg = loadRegistry({ ...this.options, stateDir: this.stateDir });
      for (const entry of Array.isArray(reg?.plugins) ? reg.plugins : []) {
        if (entry?.id) map.set(entry.id, entry);
      }
    } catch {}
    return map;
  }

  listPluginCatalog(installedIds = new Set()) {
    return this.marketplaceSources.getCatalogSnapshot({ installedIds }).catalog;
  }

  getWorkspaceRoot() {
    const hostRoot = path.resolve(__dirname, '..', '..');
    return this.options.workspaceRoot
      ? path.resolve(this.options.workspaceRoot)
      : path.resolve(hostRoot, '..');
  }

  getPluginInstallHealth(record) {
    return inspectPluginInstallHealth(record, {
      ...this.options,
      workspaceRoot: this.getWorkspaceRoot()
    });
  }

  recordMissingInstallDiagnostic(record, fallbackId = 'unknown') {
    const pid = record?.id || path.basename(String(record?.installPath || fallbackId));
    const installHealth = this.getPluginInstallHealth({ ...(record || {}), id: pid });
    const msg = installHealth.status === 'broken_symlink' && installHealth.symlinkTarget
      ? `INSTALL_PATH_MISSING: 软链目标已丢失 (${installHealth.symlinkTarget})`
      : `INSTALL_PATH_MISSING: ${record?.installPath || pid}`;
    const missErr = Object.assign(new Error(msg), { code: 'INSTALL_PATH_MISSING' });
    const diag = this.recordPluginDiagnostic(pid, missErr, 'load');
    return { pid, diag, installHealth };
  }

  buildPluginMetaMap() {
    const payload = this.buildPluginManagePayload();
    const meta = {};
    for (const item of payload.plugins || []) {
      meta[item.id] = {
        id: item.id,
        displayName: item.displayName,
        description: item.description,
        detailDescription: item.detailDescription || '',
        version: item.version,
        trustLevel: item.trustLevel,
        enabled: item.enabled !== false,
        active: Boolean(item.active),
        hasMain: Boolean(item.hasMain),
        hasRenderer: Boolean(item.hasRenderer),
        rendererMounted: Boolean(item.rendererMounted),
        health: item.health || null,
        installHealth: item.installHealth || null,
        hasNative: Boolean(item.hasNative),
        nativeInfo: item.nativeInfo || null,
        settingsSchema: item.settingsSchema || null,
        settingsValues: item.settingsValues || {},
        settingsSecretState: item.settingsSecretState || {},
        commands: Array.isArray(item.commands) ? item.commands : [],
        topbarUnits: Array.isArray(item.topbarUnits) ? item.topbarUnits : [],
        rightSidebarEntries: Array.isArray(item.rightSidebarEntries) ? item.rightSidebarEntries : [],
        settingsPageInjections: Array.isArray(item.settingsPageInjections) ? item.settingsPageInjections : [],
        repo: item.repo || '',
        npmPackage: item.npmPackage || '',
        sourceKind: item.sourceKind || '',
        sourceSpec: item.sourceSpec || '',
        marketStats: item.marketStats || null,
        permissions: Array.isArray(item.permissions) ? item.permissions : [],
        approvedWritePaths: Array.isArray(item.approvedWritePaths) ? item.approvedWritePaths : [],
        isolationReport: item.isolationReport || null,
        ...(this.hubProxyMode && String(item.trustLevel || 'T2').toUpperCase() !== 'T0'
          ? { hubSkipped: true, hubSkipReason: HUB_SKIP_REASON }
          : {})
      };
    }
    return meta;
  }

  buildPluginManagePayload() {
    const installedList = listInstalledPlugins(this.options);
    const pluginsDir = getPluginsDir(this.options);
    const registryById = this.buildRegistryMap();
    const healthSnap = typeof this.health?.snapshot === 'function' ? this.health.snapshot() : null;
    const healthMountedIds = new Set(
      Array.isArray(healthSnap?.plugins)
        ? healthSnap.plugins.filter((p) => p?.id && p?.rendererMounted).map((p) => p.id)
        : []
    );
    const byId = new Map();

    for (const rec of installedList) {
      let manifest = this.activePlugins.get(rec.id)?.manifest || null;
      if (!manifest && rec.installPath && fs.existsSync(rec.installPath)) {
        try { manifest = readManifestFromDir(rec.installPath); } catch {}
      }
      const activeEntry = this.activePlugins.get(rec.id);
      const rollbackDir = path.join(pluginsDir, '.rollback', `${rec.id}.prev`);
      const settingsSchema = this.loadPluginSettingsSchema(rec.id, manifest, rec.installPath);
      const rawValues = this.getPluginSettings(rec.id, { manifest, installPath: rec.installPath, schema: settingsSchema });
      const redacted = redactWriteOnlySettings(settingsSchema, rawValues);
      const regEntry = registryById.get(rec.id);
      const nativeInfo = manifest?.contributes?.native
        ? inspectPluginNativeStatus(rec.id, manifest, {
            ...this.options,
            pluginDir: rec.installPath,
            nativeConfig: rec.nativeConfig
          })
        : null;
      const installHealth = this.getPluginInstallHealth(rec);
      const effectiveTrust = activeEntry?.trustPolicy || (manifest
        ? evaluateTrustPolicy(manifest, rec.trustLevel || 'T2', rec.grantedPermissions || [])
        : { trustLevel: rec.trustLevel || 'T2', granted: rec.grantedPermissions || [] });
      const isolationReport = manifest
        ? buildPluginCapabilityReport(manifest, effectiveTrust, this.resolvePluginIsolationMeta(rec.id, activeEntry))
        : null;
      const pendingPermissions = !activeEntry && manifest && isConfirmableTrustPolicy(effectiveTrust)
        ? effectiveTrust.denied
        : [];
      byId.set(rec.id, {
        id: rec.id,
        displayName: this.pickLocaleText(manifest?.displayName, rec.id),
        description: this.pickLocaleText(manifest?.description, ''),
        detailDescription: this.pickLocaleText(manifest?.detailDescription, ''),
        version: rec.version || manifest?.version || '1.0.0',
        trustLevel: rec.trustLevel || activeEntry?.trustPolicy?.trustLevel || 'T2',
        badge: rec.badge || activeEntry?.trustPolicy?.badge || '未审核',
        world: activeEntry?.trustPolicy?.world || rec.world || manifest?.world || 'isolated',
        nodeIsolation: activeEntry?.trustPolicy?.nodeIsolation || rec.nodeIsolation || 'worker',
        enabled: rec.enabled !== false,
        active: Boolean(activeEntry),
        hasMain: Boolean(manifest?.main),
        hasRenderer: Boolean(manifest?.renderer),
        rendererMounted: Boolean(
          rec.enabled !== false && (
            Array.from(this.injector?.sessions?.values?.() || []).some((sess) => sess?.mountedPlugins?.has?.(rec.id))
            || healthMountedIds.has(rec.id)
          )
        ),
        hasNative: Boolean(manifest?.contributes?.native || nativeInfo?.synced),
        nativeInfo,
        hasRollback: fs.existsSync(rollbackDir),
        permissions: Array.isArray(rec.grantedPermissions) ? rec.grantedPermissions : (manifest?.permissions || []),
        approvedReadPaths: this.getPluginApprovedReadPaths(rec.id),
        approvedWritePaths: this.getPluginApprovedWritePaths(rec.id),
        autoGrantNewWorkspaces: this.getPluginFsGrantPolicy(rec.id).autoGrantNewWorkspaces,
        pendingPermissions,
        needsPermissionConfirm: pendingPermissions.length > 0,
        isolationReport,
        sourceKind: rec.sourceKind || 'local',
        sourceSpec: rec.sourceSpec || '',
        marketplaceSourceId: rec.marketplaceSourceId || null,
        marketplaceSourceType: rec.marketplaceSourceType || null,
        npmRegistryUrl: rec.npmRegistryUrl || null,
        privateSource: Boolean(
          rec.marketplaceSourceType === 'git' ||
          (rec.npmRegistryUrl && String(rec.npmRegistryUrl).replace(/\/+$/, '').toLowerCase() !== 'https://registry.npmjs.org')
        ),
        repo: regEntry?.repo || '',
        npmPackage: regEntry?.npmPackage || '',
        subpath: regEntry?.subpath || '',
        shortName: regEntry?.shortName || '',
        category: manifest?.category || regEntry?.category || '',
        tags: Array.isArray(manifest?.tags)
          ? manifest.tags
          : (Array.isArray(regEntry?.tags) ? regEntry.tags : []),
        settingsSchema,
        settingsValues: redacted.values,
        settingsSecretState: redacted.secretState,
        commands: Array.isArray(manifest?.contributes?.commands) ? manifest.contributes.commands : [],
        topbarUnits: Array.isArray(manifest?.contributes?.['topbar.units']) ? manifest.contributes['topbar.units'] : [],
        rightSidebarEntries: Array.isArray(manifest?.contributes?.['rightSidebar.entries']) ? manifest.contributes['rightSidebar.entries'] : [],
        settingsPageInjections: Array.isArray(manifest?.contributes?.['settingsPage.injections']) ? manifest.contributes['settingsPage.injections'] : [],
        health: this.getPluginHealth(rec.id),
        installHealth
      });
    }

    for (const [id, entry] of this.activePlugins.entries()) {
      if (byId.has(id)) continue;
      const installPath = entry.record?.installPath || null;
      const settingsSchema = this.loadPluginSettingsSchema(id, entry.manifest, installPath);
      const rawValues = this.getPluginSettings(id, { manifest: entry.manifest, installPath, schema: settingsSchema });
      const redacted = redactWriteOnlySettings(settingsSchema, rawValues);
      const regEntry = registryById.get(id);
      const nativeInfo = entry.manifest?.contributes?.native
        ? inspectPluginNativeStatus(id, entry.manifest, {
            ...this.options,
            pluginDir: installPath,
            nativeConfig: entry.record?.nativeConfig
          })
        : null;
      byId.set(id, {
        id,
        displayName: this.pickLocaleText(entry.manifest?.displayName, id),
        description: this.pickLocaleText(entry.manifest?.description, ''),
        detailDescription: this.pickLocaleText(entry.manifest?.detailDescription, ''),
        version: entry.manifest.version,
        trustLevel: entry.trustPolicy.trustLevel,
        badge: entry.trustPolicy.badge,
        world: entry.trustPolicy.world,
        nodeIsolation: entry.trustPolicy.nodeIsolation,
        enabled: true,
        active: true,
        hasMain: Boolean(entry.manifest?.main),
        hasRenderer: Boolean(entry.manifest?.renderer),
        rendererMounted: Boolean(
          Array.from(this.injector?.sessions?.values?.() || []).some((sess) => sess?.mountedPlugins?.has?.(id))
          || healthMountedIds.has(id)
        ),
        hasNative: Boolean(entry.manifest?.contributes?.native),
        nativeInfo,
        hasRollback: false,
        permissions: Array.isArray(entry.trustPolicy?.granted) ? entry.trustPolicy.granted : [],
        approvedReadPaths: this.getPluginApprovedReadPaths(id),
        approvedWritePaths: this.getPluginApprovedWritePaths(id),
        autoGrantNewWorkspaces: this.getPluginFsGrantPolicy(id).autoGrantNewWorkspaces,
        isolationReport: buildPluginCapabilityReport(entry.manifest, entry.trustPolicy, this.resolvePluginIsolationMeta(id, entry)),
        sourceKind: entry.record?.sourceKind || 'memory',
        sourceSpec: entry.record?.sourceSpec || '',
        repo: regEntry?.repo || '',
        npmPackage: regEntry?.npmPackage || '',
        subpath: regEntry?.subpath || '',
        shortName: regEntry?.shortName || '',
        category: entry.manifest?.category || regEntry?.category || '',
        tags: Array.isArray(entry.manifest?.tags)
          ? entry.manifest.tags
          : (Array.isArray(regEntry?.tags) ? regEntry.tags : []),
        settingsSchema,
        settingsValues: redacted.values,
        settingsSecretState: redacted.secretState,
        commands: Array.isArray(entry.manifest?.contributes?.commands) ? entry.manifest.contributes.commands : [],
        topbarUnits: Array.isArray(entry.manifest?.contributes?.['topbar.units']) ? entry.manifest.contributes['topbar.units'] : [],
        rightSidebarEntries: Array.isArray(entry.manifest?.contributes?.['rightSidebar.entries']) ? entry.manifest.contributes['rightSidebar.entries'] : [],
        settingsPageInjections: Array.isArray(entry.manifest?.contributes?.['settingsPage.injections']) ? entry.manifest.contributes['settingsPage.injections'] : [],
        health: this.getPluginHealth(id),
        installHealth: { status: 'ok', exists: true, isSymlink: false, symlinkTarget: null, repairCandidates: [] }
      });
    }

    const items = Array.from(byId.values()).sort((a, b) => a.id.localeCompare(b.id));
    const installedRecordsById = new Map(installedList.filter((r) => r?.id).map((r) => [r.id, r]));
    const snapshot = this.marketplaceSources.getCatalogSnapshot({
      installedIds: new Set(byId.keys()),
      installedRecordsById
    });
    const catalog = snapshot.catalog;
    const allSourceEntries = Object.values(snapshot.marketplace?.entriesBySource || {}).flat();
    const marketStats = this.marketplaceStats.getCachedStatsForPlugins([...items, ...catalog, ...allSourceEntries]);
    let cachedUpdates = null;
    try {
      cachedUpdates = getCachedUpdateStatus({
        ...this.options,
        stateDir: this.stateDir,
        hostSettings: this.getHostSettings()
      });
    } catch {}
    for (const item of items) {
      item.marketStats = marketStats[item.id] || null;
      const updTarget = cachedUpdates?.targets?.[item.id] || null;
      item.pinned = Boolean(updTarget?.pinned);
      item.updateInfo = updTarget;
    }
    for (const cat of catalog) {
      cat.marketStats = marketStats[cat.id] || null;
    }
    for (const entry of allSourceEntries) {
      entry.marketStats = marketStats[entry.id] || null;
    }
    return {
      ok: true,
      plugins: items,
      catalog,
      marketplace: snapshot.marketplace,
      marketStats,
      updatesSummary: cachedUpdates?.summary || {
        availableCount: 0,
        pluginAvailableCount: 0,
        hostAvailable: false,
        registryAvailable: false,
        blockedCount: 0
      },
      hostRestartNotice: this.getHostRestartNotice(),
      proxyFallback: this.getSessionProxyFallbackStatus(),
      knownWorkspaceRoots: this.getKnownWorkspaceRoots()
    };
  }

  inspectCurrentHostProcess() {
    try {
      const fn = this.options.inspectHostProcess || inspectAntigravityHostProcess;
      return fn(this.options) || { running: false, pid: null, hasDebugSwitch: false, command: '' };
    } catch {
      return { running: false, pid: null, hasDebugSwitch: false, command: '' };
    }
  }

  readPluginManifestSafe(pluginId, record = null) {
    const active = this.activePlugins.get(pluginId);
    if (active?.manifest) return active.manifest;
    const installPath = record?.installPath;
    if (installPath && fs.existsSync(installPath)) {
      try { return readManifestFromDir(installPath); } catch {}
    }
    return null;
  }

  pluginUsesHostLaunchArgs(pluginId, { manifest = null, record = null } = {}) {
    const active = this.activePlugins.get(pluginId);
    const rec = record || active?.record || readInstalledIndex(this.options).plugins?.[pluginId] || null;
    const man = manifest || this.readPluginManifestSafe(pluginId, rec);
    const manifestPerms = Array.isArray(man?.permissions) ? man.permissions : [];
    const grantedPerms = Array.isArray(rec?.grantedPermissions) ? rec.grantedPermissions : [];
    if (manifestPerms.includes('host:launch-args') || grantedPerms.includes('host:launch-args')) {
      return true;
    }
    for (const hookName of ['hostLaunchArgs', 'hostLaunchEnv']) {
      const entries = this.bus.hooks.get(hookName);
      if (entries) {
        for (const entry of entries) {
          if (entry.pluginId === pluginId) return true;
        }
      }
    }
    return false;
  }

  async detectPluginProxyGatewayPort(pluginId) {
    const proxyState = this.bus.getState('state:proxy.status@1');
    if (proxyState && (proxyState.publisher === pluginId || pluginId === 'agy-daddy.proxy')) {
      const val = proxyState.value;
      if (val && val.listening && Number(val.gatewayPort) > 0) {
        return Number(val.gatewayPort);
      }
      if (val && val.gatewayEnabled === false && !val.listening) {
        return null;
      }
    }
    const entries = this.bus.hooks.get('hostLaunchArgs');
    if (entries) {
      for (const entry of Array.from(entries)) {
        if (entry.pluginId !== pluginId) continue;
        try {
          const out = await entry.fn({ appPath: '/Applications/Antigravity.app' });
          if (Array.isArray(out)) {
            const port = parseProxyPortFromCommand(out.join(' '));
            if (port) return port;
          }
        } catch {}
      }
    }
    const hostProc = this.inspectCurrentHostProcess();
    if (hostProc.running && hasProxyServerArg(hostProc.command)) {
      return parseProxyPortFromCommand(hostProc.command);
    }
    return null;
  }

  getSessionProxyFallbackStatus() {
    if (!this.sessionProxyFallback || !this.sessionProxyFallback.server) {
      return {
        active: false,
        pluginId: null,
        port: null,
        mode: null,
        forcedDirect: false
      };
    }
    const stats = this.sessionProxyFallback.server.getStats();
    return {
      active: Boolean(stats.listening),
      pluginId: this.sessionProxyFallback.pluginId || null,
      port: stats.port || this.sessionProxyFallback.port || null,
      mode: 'direct',
      forcedDirect: true,
      reason: this.sessionProxyFallback.reason || 'plugin_disabled',
      since: this.sessionProxyFallback.since || null,
      stats
    };
  }

  getHostRestartNotice() {
    return this.pendingHostRestart ? { ...this.pendingHostRestart } : null;
  }

  clearPendingHostRestart(pluginId = null) {
    if (!this.pendingHostRestart) return;
    if (!pluginId || this.pendingHostRestart.pluginId === pluginId) {
      this.pendingHostRestart = null;
    }
  }

  async startSessionProxyFallback({ pluginId = 'agy-daddy.proxy', port = 18766, reason = 'plugin_disabled' } = {}) {
    const listenPort = Number(port);
    if (!Number.isInteger(listenPort) || listenPort < 1 || listenPort > 65535) {
      return null;
    }
    if (this.sessionProxyFallback?.server && this.sessionProxyFallback.port === listenPort) {
      this.sessionProxyFallback.pluginId = pluginId;
      this.sessionProxyFallback.reason = reason;
      return this.getSessionProxyFallbackStatus();
    }
    await this.stopSessionProxyFallback();
    const server = new DirectProxyFallbackServer({ host: '127.0.0.1', port: listenPort });
    await server.start(listenPort);
    this.sessionProxyFallback = {
      server,
      pluginId,
      port: server.port || listenPort,
      reason,
      since: Date.now()
    };
    return this.getSessionProxyFallbackStatus();
  }

  async stopSessionProxyFallback() {
    const current = this.sessionProxyFallback;
    this.sessionProxyFallback = null;
    if (current?.server) {
      try {
        await current.server.stop();
      } catch {}
    }
  }

  async handleHostProcessLifecycleChange({ running = false, command = '', freshAppStart = false } = {}) {
    if (!running) {
      await this.stopSessionProxyFallback();
      this.clearPendingHostRestart();
      return;
    }
    if (freshAppStart) {
      const cmdHasProxy = hasProxyServerArg(command);
      if (this.sessionProxyFallback && !cmdHasProxy) {
        await this.stopSessionProxyFallback();
      }
      if (this.pendingHostRestart) {
        const pid = this.pendingHostRestart.pluginId;
        const isActive = this.activePlugins.has(pid);
        if ((isActive && cmdHasProxy) || (!isActive && !cmdHasProxy)) {
          this.clearPendingHostRestart();
        }
      }
    }
  }

  claimNativeLocaleOwnership(locale) {
    this.nativeLocaleOwner = String(locale || '');
    if (!this.nativeLocaleGuardRelease) {
      this.nativeLocaleGuardRelease = this.bus.setStateGuard('agy-daddy.host', 'state:host.locale@1', ({ pluginId, value, prev }) => {
        if (!this.nativeLocaleOwner) return { allow: true };
        if (pluginId === 'agy-daddy.host') return { allow: true };
        if (value && value.source === 'native-i18n') return { allow: true };
        this.hostLogger?.warn?.('native-i18n', 'Ignored legacy locale write while official Display language owns the locale', {
          pluginId,
          attempted: value?.locale ?? null,
          owned: this.nativeLocaleOwner,
          current: prev?.value?.locale ?? null
        });
        return { allow: false };
      });
    }
  }

  releaseNativeLocaleOwnership(reason) {
    this.nativeLocaleOwner = null;
    if (this.nativeLocaleGuardRelease) {
      this.nativeLocaleGuardRelease();
      this.nativeLocaleGuardRelease = null;
    }
    this.nativeLocaleReleaseReason = String(reason || '');
  }

  registerDefaultHostRoutes() {
    this.bridge.registerHostRoute('/host/health', (_body, ctx) => {
      // Existing host.control consumers expect the doctor envelope.
      return ctx?.via === 'host.control'
        ? runDoctor({ ...this.options, hostHealth: this.getDiagnosticHealth() })
        : this.getHostHealth();
    });
    this.bridge.registerHostRoute('/host/health/runtime-report', (body) => {
      const result = this.health.acceptRuntimeReport(body);
      this.getHostHealth();
      return result;
    });
    this.bridge.registerDiagnosticsHealth?.(() => this.getDiagnosticHealth());
    this.bridge.registerHostRoute('/host/plugins', async () => {
      return this.buildPluginManagePayload();
    });
    this.bridge.registerHostRoute('/host/marketplace/stats', async (body) => {
      const payload = this.buildPluginManagePayload();
      const sourceEntries = Object.values(payload.marketplace?.entriesBySource || {}).flat();
      const allEntries = [...(payload.plugins || []), ...(payload.catalog || []), ...sourceEntries];
      const stats = await this.marketplaceStats.fetchStatsForPlugins(allEntries, {
        forceRefresh: Boolean(body?.forceRefresh)
      });
      return { ok: true, stats, fetchedAt: Date.now() };
    });
    const handleMarketplaceError = (err) => ({
      ok: false,
      errorCode: err?.code || 'SOURCE_NETWORK_ERROR',
      error: err?.message || String(err),
      ...(err?.fieldErrors ? { fieldErrors: err.fieldErrors } : {}),
      ...(err?.existingSourceId ? { existingSourceId: err.existingSourceId, existingName: err.existingName } : {})
    });
    this.bridge.registerHostRoute('/host/marketplace/sources', async () => {
      return { ok: true, sources: this.marketplaceSources.listSources() };
    });
    this.bridge.registerHostRoute('/host/marketplace/sources/save', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/marketplace/sources/save', body, meta);
      try {
        const res = await this.marketplaceSources.saveSource(body || {}, { syncNow: body?.syncNow !== false });
        const payload = this.buildPluginManagePayload();
        return { ...payload, ...res, ok: true };
      } catch (err) {
        return handleMarketplaceError(err);
      }
    });
    this.bridge.registerHostRoute('/host/marketplace/sources/remove', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/marketplace/sources/remove', body, meta);
      try {
        const res = this.marketplaceSources.removeSource(body?.sourceId);
        const payload = this.buildPluginManagePayload();
        return { ...payload, ...res, ok: true };
      } catch (err) {
        return handleMarketplaceError(err);
      }
    });
    this.bridge.registerHostRoute('/host/marketplace/sources/toggle', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/marketplace/sources/toggle', body, meta);
      try {
        const res = await this.marketplaceSources.toggleSource(body?.sourceId, body?.enabled !== false, {
          syncIfStale: body?.syncIfStale !== false
        });
        const payload = this.buildPluginManagePayload();
        return { ...payload, ...res, ok: true };
      } catch (err) {
        return handleMarketplaceError(err);
      }
    });
    this.bridge.registerHostRoute('/host/marketplace/sources/reorder', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/marketplace/sources/reorder', body, meta);
      try {
        const res = this.marketplaceSources.reorderSource(body || {});
        const payload = this.buildPluginManagePayload();
        return { ...payload, ...res, ok: true };
      } catch (err) {
        return handleMarketplaceError(err);
      }
    });
    this.bridge.registerHostRoute('/host/marketplace/sources/test', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/marketplace/sources/test', body, meta);
      const startMs = Date.now();
      try {
        return await this.marketplaceSources.testSourceConnection(body || {});
      } catch (err) {
        return {
          ok: false,
          errorCode: err?.code || 'SOURCE_NETWORK_ERROR',
          error: err?.message || String(err),
          latencyMs: Date.now() - startMs,
          fieldErrors: err?.fieldErrors || {}
        };
      }
    });
    this.bridge.registerHostRoute('/host/marketplace/refresh', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/marketplace/refresh', body, meta);
      try {
        const res = await this.marketplaceSources.refreshCatalog({
          sourceId: body?.sourceId || null,
          forceRefresh: body?.forceRefresh !== false
        });
        const payload = this.buildPluginManagePayload();
        return { ...payload, ...res, ok: true };
      } catch (err) {
        return handleMarketplaceError(err);
      }
    });
    this.bridge.registerHostRoute('/host/plugins/toggle', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/plugins/toggle', body, meta);
      const pluginId = String(body?.pluginId || '').trim();
      if (!pluginId) throw new Error('pluginId is required');
      const nextEnabled = body?.enabled !== false;
      const prevRec = readInstalledIndex(this.options).plugins?.[pluginId] || this.activePlugins.get(pluginId)?.record || null;
      const manifest = this.readPluginManifestSafe(pluginId, prevRec);
      const displayName = this.pickLocaleText(manifest?.displayName, pluginId);
      const usesLaunchArgs = this.pluginUsesHostLaunchArgs(pluginId, { manifest, record: prevRec });

      if (!nextEnabled) {
        const proxyPort = usesLaunchArgs ? await this.detectPluginProxyGatewayPort(pluginId) : null;
        const updatedRec = disablePlugin(pluginId, this.options);
        this.clearPluginDiagnostic(pluginId);
        const reload = await this.reloadPlugin(pluginId);

        const hostProc = this.inspectCurrentHostProcess();
        const hostRunningWithoutProxy = Boolean(hostProc.running && hostProc.command && !hasProxyServerArg(hostProc.command));
        if (proxyPort && !hostRunningWithoutProxy) {
          await this.startSessionProxyFallback({
            pluginId,
            port: proxyPort,
            reason: 'plugin_disabled'
          });
          this.clearPendingHostRestart(pluginId);
        } else if (usesLaunchArgs && !proxyPort && hostProc.running && hasProxyServerArg(hostProc.command)) {
          this.pendingHostRestart = {
            required: true,
            reason: 'launch_args_disable',
            pluginId,
            displayName,
            action: 'disable',
            message: `已停用「${displayName}」，需要重启 Antigravity 清理启动参数才能生效，不重启将无法使用。`,
            since: Date.now()
          };
        } else {
          this.clearPendingHostRestart(pluginId);
        }

        await this.syncPluginMetaToSessions();
        const payload = this.buildPluginManagePayload();
        return {
          ok: true,
          plugin: updatedRec,
          reload,
          hostRestartRequired: Boolean(this.pendingHostRestart?.required),
          ...payload
        };
      }

      const fallbackActiveForPlugin = Boolean(
        this.sessionProxyFallback &&
        (!this.sessionProxyFallback.pluginId || this.sessionProxyFallback.pluginId === pluginId)
      );
      if (this.sessionProxyFallback) {
        await this.stopSessionProxyFallback();
      }

      const updatedRec = enablePlugin(pluginId, this.options);
      const reload = await this.activatePluginById(pluginId, {
        resetCircuit: true,
        enableIfDisabled: false,
        ...(Array.isArray(body?.grantedPermissions) ? { grantedPermissions: body.grantedPermissions } : {})
      });

      const activeManifest = this.readPluginManifestSafe(pluginId, updatedRec);
      const activeUsesLaunchArgs = usesLaunchArgs || this.pluginUsesHostLaunchArgs(pluginId, {
        manifest: activeManifest,
        record: updatedRec
      });
      if (activeUsesLaunchArgs && reload?.active !== false) {
        const hostProc = this.inspectCurrentHostProcess();
        const hostHasProxy = Boolean(hostProc.running && hasProxyServerArg(hostProc.command));
        if (fallbackActiveForPlugin || hostHasProxy) {
          this.clearPendingHostRestart(pluginId);
        } else if (hostProc.running || (this.injector?.sessions?.size || 0) > 0) {
          this.pendingHostRestart = {
            required: true,
            reason: 'launch_args_enable',
            pluginId,
            displayName: this.pickLocaleText(activeManifest?.displayName, displayName),
            action: 'enable',
            message: `已启用「${this.pickLocaleText(activeManifest?.displayName, displayName)}」，需要重启 Antigravity 注入启动参数才能生效，不重启将无法使用。`,
            since: Date.now()
          };
        }
      }

      const payload = this.buildPluginManagePayload();
      /** @type {any} */
      const reloadAny = reload;
      return {
        ok: true,
        plugin: updatedRec,
        reload,
        ...(reload?.ok === false && reload?.error ? { activationError: reload.error } : {}),
        ...(reloadAny?.errorCode ? { errorCode: reloadAny.errorCode } : {}),
        ...(reloadAny?.needsPermissionConfirm ? { needsPermissionConfirm: true } : {}),
        ...(reloadAny?.trustPolicy ? { trustPolicy: reloadAny.trustPolicy } : {}),
        hostRestartRequired: Boolean(this.pendingHostRestart?.required),
        ...payload
      };
    });
    this.bridge.registerHostRoute('/host/plugins/activate', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/plugins/activate', body, meta);
      if (body?.all === true || (!body?.pluginId && body?.all !== false)) {
        const res = await this.ensureEnabledPluginsActivated({
          resetCircuit: body?.resetCircuit !== false,
          injectSessions: true,
          retryTransient: true,
          includeRendererErrors: body?.includeRendererErrors !== false,
          skipMissingPath: body?.skipMissingPath === true,
          ...(Array.isArray(body?.pluginIds) ? { pluginIds: body.pluginIds } : {})
        });
        return { ...this.buildPluginManagePayload(), ...res };
      }
      const pluginId = String(body?.pluginId || '').trim();
      if (!pluginId) throw new Error('pluginId is required');
      const res = await this.activatePluginById(pluginId, {
        resetCircuit: body?.resetCircuit !== false,
        enableIfDisabled: body?.enableIfDisabled !== false,
        ...(Array.isArray(body?.grantedPermissions) ? { grantedPermissions: body.grantedPermissions } : {})
      });
      return { ...this.buildPluginManagePayload(), ...res };
    });
    this.bridge.registerHostRoute('/host/plugins/repair', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/plugins/repair', body, meta);
      const pluginId = String(body?.pluginId || '').trim();
      if (!pluginId) throw new Error('pluginId is required');
      let repairRes;
      try {
        repairRes = await repairPluginInstall(
          pluginId,
          {
            mode: body?.mode,
            spec: body?.spec,
            localPath: body?.localPath,
            copy: Boolean(body?.copy),
            ...(Array.isArray(body?.grantedPermissions) ? { grantedPermissions: body.grantedPermissions } : {})
          },
          {
            ...this.options,
            workspaceRoot: this.getWorkspaceRoot()
          }
        );
      } catch (err) {
        if (err?.code === 'PERMISSION_CONFIRMATION_REQUIRED') {
          return {
            ...this.buildPluginManagePayload(),
            ok: false,
            pluginId,
            errorCode: 'PERMISSION_CONFIRMATION_REQUIRED',
            needsPermissionConfirm: true,
            ...(err?.trustPolicy ? { trustPolicy: err.trustPolicy } : {}),
            error: err?.message || String(err)
          };
        }
        return {
          ...this.buildPluginManagePayload(),
          ok: false,
          pluginId,
          error: err?.message || String(err)
        };
      }
      if (!repairRes?.ok) {
        return {
          ...this.buildPluginManagePayload(),
          ok: false,
          pluginId,
          error: repairRes?.error || 'REPAIR_FAILED'
        };
      }
      const actRes = await this.activatePluginById(pluginId, {
        resetCircuit: true,
        enableIfDisabled: false
      });
      return {
        ...this.buildPluginManagePayload(),
        ...actRes,
        repaired: true,
        repair: repairRes
      };
    });
    this.bridge.registerHostRoute('/host/plugins/browse', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/plugins/browse', body, meta);
      return await this.browseLocalPluginDirectory(body || {});
    });
    this.bridge.registerHostRoute('/host/target-app/browse', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/target-app/browse', body, meta);
      return await this.browseTargetAppPath(body || {});
    });
    this.bridge.registerHostRoute('/host/plugins/install', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/plugins/install', body, meta);
      let spec = String(body?.spec || '').trim();
      const sourceId = body?.sourceId ? String(body.sourceId).trim() : '';
      if (!spec && !sourceId) throw new Error('spec is required');
      const hostSettings = this.getHostSettings();
      /** @type {Record<string, any>} */
      const installOpts = {
        ...this.options,
        stateDir: this.stateDir,
        copy: Boolean(body?.copy),
        grantedPermissions: Array.isArray(body?.grantedPermissions) ? body.grantedPermissions : [],
        defaultNativeEnabled: hostSettings.autoSyncNativeOnInstall !== false,
        confirmCrossSourceReplace: Boolean(body?.confirmCrossSourceReplace)
      };
      if (body?.nativeConfig && typeof body.nativeConfig === 'object') {
        installOpts.nativeConfig = body.nativeConfig;
      }
      if (typeof body?.syncNative === 'boolean') {
        installOpts.syncNative = body.syncNative;
      }
      if (body?.trustLevel) installOpts.trustLevel = String(body.trustLevel);

      if (sourceId) {
        try {
          const srcCtx = this.marketplaceSources.resolveInstallContext(sourceId, spec);
          spec = srcCtx.spec;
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
        } catch (err) {
          return {
            ok: false,
            errorCode: err?.code || 'SOURCE_NOT_FOUND',
            error: err?.message || String(err)
          };
        }
      } else if (hostSettings.npmRegistryUrl) {
        installOpts.npmRegistryUrl = hostSettings.npmRegistryUrl;
      }

      if (!spec) throw new Error('spec is required');

      let res;
      try {
        res = await installPlugin(spec, installOpts);
      } catch (err) {
        if (err?.code === 'CROSS_SOURCE_REPLACE_CONFIRM') {
          const conflict = { ...(err.conflict || {}) };
          if (conflict.fromSourceId) {
            const fromSrc = this.marketplaceSources.getSource(conflict.fromSourceId);
            if (fromSrc?.name) conflict.fromSourceName = fromSrc.name;
          }
          return {
            ok: false,
            errorCode: 'CROSS_SOURCE_REPLACE_CONFIRM',
            needsCrossSourceConfirm: true,
            error: err.message,
            conflict
          };
        }
        if (err?.code === 'PERMISSION_CONFIRMATION_REQUIRED') {
          return {
            ok: false,
            errorCode: 'PERMISSION_CONFIRMATION_REQUIRED',
            needsPermissionConfirm: true,
            error: err.message,
            spec,
            trustPolicy: err.trustPolicy
          };
        }
        if (err?.code === 'SOURCE_RESERVED_ID_CONFLICT' || err?.code === 'SOURCE_UNSAFE_INPUT') {
          return {
            ok: false,
            errorCode: err.code,
            error: err.message
          };
        }
        throw err;
      }
      const usesLaunchArgs = this.pluginUsesHostLaunchArgs(res.plugin.id, {
        manifest: res.manifest,
        record: res.plugin
      });
      if (this.sessionProxyFallback && (this.sessionProxyFallback.pluginId === res.plugin.id || usesLaunchArgs)) {
        await this.stopSessionProxyFallback();
      }
      const reload = await this.reloadPlugin(res.plugin.id);
      const displayName = this.pickLocaleText(res.manifest?.displayName, res.plugin.id);
      if (res.isFirstInstall && usesLaunchArgs) {
        const hostProc = this.inspectCurrentHostProcess();
        const hostAlreadyHasProxy = Boolean(hostProc.running && hasProxyServerArg(hostProc.command));
        if (!hostAlreadyHasProxy) {
          this.pendingHostRestart = {
            required: true,
            reason: 'launch_args_first_install',
            pluginId: res.plugin.id,
            displayName,
            action: 'install',
            isFirstInstall: true,
            message: `首次安装「${displayName}」需要重启 Antigravity 注入启动参数才能生效，不重启将无法使用。`,
            since: Date.now()
          };
        } else {
          this.clearPendingHostRestart(res.plugin.id);
        }
      }
      const payload = this.buildPluginManagePayload();
      return {
        ok: true,
        plugin: res.plugin,
        isFirstInstall: Boolean(res.isFirstInstall),
        nativeSync: res.nativeSync,
        reload,
        hostRestartRequired: Boolean(this.pendingHostRestart?.required),
        ...payload
      };
    });
    this.bridge.registerHostRoute('/host/plugins/uninstall', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/plugins/uninstall', body, meta);
      const pluginId = String(body?.pluginId || '').trim();
      if (!pluginId) throw new Error('pluginId is required');
      const idx = readInstalledIndex(this.options);
      const rec = idx.plugins?.[pluginId];
      let manifest = this.activePlugins.get(pluginId)?.manifest || null;
      if (rec) {
        if (!manifest && rec.installPath && fs.existsSync(rec.installPath)) {
          try { manifest = readManifestFromDir(rec.installPath); } catch {}
        }
        const nativeInfo = inspectPluginNativeStatus(pluginId, manifest, {
          ...this.options,
          pluginDir: rec.installPath,
          nativeConfig: rec.nativeConfig
        });
        const hasNative = Boolean(nativeInfo.hasNative || nativeInfo.synced);
        if (hasNative && body?.confirmNativeDelete !== true) {
          return {
            ok: false,
            needsNativeUninstallConfirm: true,
            pluginId,
            nativeInfo,
            error: '该插件包含原生扩展，确认后将删除插件及已注入的原生扩展目录'
          };
        }
      }
      const displayName = this.pickLocaleText(manifest?.displayName, pluginId);
      const usesLaunchArgs = this.pluginUsesHostLaunchArgs(pluginId, { manifest, record: rec });
      if (this.sessionProxyFallback && (!this.sessionProxyFallback.pluginId || this.sessionProxyFallback.pluginId === pluginId)) {
        await this.stopSessionProxyFallback();
      }
      await this.deactivatePlugin(pluginId);
      await this.injector.reloadPlugin(pluginId, null);
      const rmRes = uninstallPlugin(pluginId, {
        ...this.options,
        confirmNativeDelete: Boolean(body?.confirmNativeDelete)
      });
      if (rmRes?.ok && usesLaunchArgs) {
        this.pendingHostRestart = {
          required: true,
          reason: 'launch_args_uninstall',
          pluginId,
          displayName,
          action: 'uninstall',
          message: `已卸载「${displayName}」，需要重启 Antigravity 清理残留启动参数才能生效，不重启将无法使用。`,
          since: Date.now()
        };
      }
      const payload = this.buildPluginManagePayload();
      return {
        ...rmRes,
        hostRestartRequired: Boolean(this.pendingHostRestart?.required),
        ...payload
      };
    });
    this.bridge.registerHostRoute('/host/antigravity/relaunch', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/antigravity/relaunch', body, meta);
      let res;
      if (typeof this.options.onRelaunchAntigravity === 'function') {
        res = await this.options.onRelaunchAntigravity(body || {});
      } else {
        const env = this.options.env || process.env;
        const plan = planAntigravityRestart({
          allowSelfTerminate: Boolean(body?.force),
          env
        });
        if (!plan.ok) {
          return {
            ok: false,
            relaunched: false,
            ...plan,
            ...this.buildPluginManagePayload()
          };
        }
        const hostProc = this.inspectCurrentHostProcess();
        const resolvedApp = this.getTargetAppResolution();
        const appPath = hostProc.appPath || resolvedApp.targetAppPath || findAntigravityApp({ platform: process.platform, env });
        const spec = await this.collectHostLaunchSpec(appPath);
        if (isTestMode() && typeof this.options.relaunchAntigravity !== 'function') {
          await this.stopSessionProxyFallback();
          this.clearPendingHostRestart();
          return {
            ok: true,
            dryRun: true,
            skipped: true,
            mode: 'test',
            args: spec.args,
            env: spec.env,
            ...this.buildPluginManagePayload()
          };
        }
        const relaunchFn = this.options.relaunchAntigravity || relaunchAntigravityWithCdp;
        res = await relaunchFn({
          appPath,
          proxyEnv: spec.env,
          extraArgs: spec.args,
          onlyIfBare: false,
          allowSelfTerminate: Boolean(body?.force),
          stateDir: this.stateDir,
          env
        });
        if (res?.ok && Array.isArray(res.targets) && res.targets.length > 0 && !this.options.skipInject) {
          await this.injectActiveTargets({ resetCircuitOnLaunch: true }).catch(() => {});
        }
      }
      if (res?.ok) {
        await this.stopSessionProxyFallback();
        this.clearPendingHostRestart();
      }
      return {
        ...(res && typeof res === 'object' ? res : { ok: Boolean(res) }),
        ...this.buildPluginManagePayload()
      };
    });
    this.bridge.registerHostRoute('/host/plugins/native/config', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/plugins/native/config', body, meta);
      const pluginId = String(body?.pluginId || '').trim();
      if (!pluginId) throw new Error('pluginId is required');
      const res = updatePluginNativeConfig(pluginId, body?.config || body?.patch || {}, this.options);
      return { ...this.buildPluginManagePayload(), ...res, ok: res?.ok !== false };
    });
    this.bridge.registerHostRoute('/host/plugins/native/rules/rollback', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/plugins/native/rules/rollback', body, meta);
      const pluginId = String(body?.pluginId || '').trim();
      if (!pluginId) throw new Error('pluginId is required');
      const res = rollbackPluginNativeRules(pluginId, {
        ...this.options,
        backupId: body?.backupId ? String(body.backupId) : undefined
      });
      return { ...this.buildPluginManagePayload(), ...res, ok: res?.ok !== false };
    });
    this.bridge.registerHostRoute('/host/plugins/rollback', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/plugins/rollback', body, meta);
      const pluginId = String(body?.pluginId || '').trim();
      if (!pluginId) throw new Error('pluginId is required');
      const rbRes = rollbackPlugin(pluginId, this.options);
      const reload = await this.reloadPlugin(pluginId);
      this.publishUpdatesState();
      return { ...rbRes, reload, ...this.buildPluginManagePayload() };
    });
    this.bridge.registerHostRoute('/host/updates/status', async () => {
      return this.getUpdatesStatus();
    });
    this.bridge.registerHostRoute('/host/updates/check', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/updates/check', body, meta);
      const res = await checkUpdates({
        ...this.options,
        stateDir: this.stateDir,
        hostSettings: this.getHostSettings(),
        githubToken: this.resolveEffectiveGithubToken(),
        targets: body?.targets !== undefined ? body.targets : 'all',
        channel: body?.channel,
        sourcePreference: body?.sourcePreference,
        npmRegistryUrl: body?.npmRegistryUrl,
        forceRefresh: body?.forceRefresh !== false,
        trigger: body?.trigger || 'ui'
      });
      this.publishUpdatesState(res);
      const status = this.getUpdatesStatus();
      return {
        ...status,
        ok: res.ok,
        checkedNow: Boolean(res.checkedNow),
        debounced: Boolean(res.debounced),
        errors: Array.isArray(res.errors) ? res.errors : [],
        fallbacks: Array.isArray(res.fallbacks) ? res.fallbacks : []
      };
    });
    this.bridge.registerHostRoute('/host/updates/apply', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/updates/apply', body, meta);
      const res = await applyUpdates(
        {
          targets: body?.targets !== undefined ? body.targets : 'all',
          channel: body?.channel,
          sourcePreference: body?.sourcePreference,
          npmRegistryUrl: body?.npmRegistryUrl,
          grantedPermissions: body?.grantedPermissions,
          approveAllPermissions: Boolean(body?.approveAllPermissions),
          allowMajor: Boolean(body?.allowMajor),
          dryRun: Boolean(body?.dryRun),
          yes: Boolean(body?.yes),
          trigger: body?.trigger || 'ui'
        },
        {
          ...this.options,
          stateDir: this.stateDir,
          hostSettings: this.getHostSettings(),
          githubToken: this.resolveEffectiveGithubToken(),
          daemon: this
        }
      );
      this.publishUpdatesState();
      if (res.needsPermissionConfirm || res.needsMajorConfirm) {
        return res;
      }
      const managePayload = this.buildPluginManagePayload();
      return {
        ...managePayload,
        ...res,
        ok: res?.ok !== false
      };
    });
    this.bridge.registerHostRoute('/host/updates/rollback', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/updates/rollback', body, meta);
      const target = String(body?.target || '').trim();
      if (!target) throw new Error('target is required');
      const rbRes = await rollbackUpdate(
        { target, trigger: body?.trigger || 'ui' },
        {
          ...this.options,
          stateDir: this.stateDir,
          hostSettings: this.getHostSettings(),
          daemon: this
        }
      );
      this.publishUpdatesState();
      return {
        ...rbRes,
        ...this.buildPluginManagePayload()
      };
    });
    this.bridge.registerHostRoute('/host/updates/pin', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/updates/pin', body, meta);
      const pluginId = String(body?.pluginId || '').trim();
      if (!pluginId) throw new Error('pluginId is required');
      const pinned = body?.pinned !== false;
      const pinRes = setPluginPinned(pluginId, pinned, { ...this.options, stateDir: this.stateDir });
      this.publishUpdatesState();
      return {
        ...pinRes,
        ...this.buildPluginManagePayload()
      };
    });
    this.bridge.registerHostRoute('/host/reload', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/reload', body, meta);
      if (!body?.pluginId) throw new Error('pluginId is required');
      const reload = await this.reloadPlugin(String(body.pluginId), {
        resetCircuit: Boolean(body?.resetCircuit)
      });
      await this.syncPluginMetaToSessions();
      return { ...reload, ...this.buildPluginManagePayload() };
    });
    this.bridge.registerHostRoute('/host/reload-all', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/reload-all', body, meta);
      const reloadRes = await this.reloadAll({
        rebuildRenderer: body?.rebuildRenderer !== false,
        resetCircuit: Boolean(body?.resetCircuit),
        restoreView: body?.restoreView && typeof body.restoreView === 'object' ? body.restoreView : null
      });
      return { ...reloadRes, ...this.buildPluginManagePayload() };
    });
    this.bridge.registerHostRoute('/host/daemon/restart', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/daemon/restart', body, meta);
      return await this.requestDaemonRestart({
        rebuildRenderer: body?.rebuildRenderer !== false,
        reason: body?.reason ? String(body.reason) : 'ui'
      });
    });
    this.bridge.registerHostRoute('/host/anchors', async () => {
      return { ok: true, data: loadAnchorsRegistry({ stateDir: this.stateDir, anchorsPath: this.options.anchorsPath }) };
    });
    this.bridge.registerHostRoute('/host/bus/call', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/bus/call', body, meta);
      const { service, method, args = [], optional = true } = body || {};
      return await this.bus.callService(service, method, args, { optional, callerRealm: 'page-main', trustedClone: true });
    });
    this.bridge.registerHostRoute('/host/host-settings', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/host-settings', body, meta);
      const action = String(body?.action || 'get').toLowerCase();
      if (action === 'save' || action === 'update') {
        const res = this.saveHostSettings(body?.values || body?.patch || {}, { skipTraySync: true });
        if (res?.ok) {
          await this.syncTrayVisibility(res.values).catch(() => {});
        }
        return {
          ...res,
          targetAppResolution: res?.targetAppResolution || this.getTargetAppResolution()
        };
      }
      return {
        ok: true,
        values: this.getHostSettings(),
        targetAppResolution: this.getTargetAppResolution()
      };
    });
    this.bridge.registerHostRoute('/host/native-i18n/state', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/native-i18n/state', body, meta);
      const supportedLocales = new Set(['en', 'zh-CN', 'zh-TW', 'ja', 'ko', 'es', 'pt', 'fr', 'ru', 'it']);
      const locale = body?.locale;
      const previousLocale = body?.previousLocale;
      if (locale !== null && (!locale || typeof locale !== 'object' || !supportedLocales.has(locale.locale) || locale.source !== 'native-i18n')) {
        return { ok: false, error: 'Invalid native locale state' };
      }
      if (previousLocale && previousLocale.source === 'native-i18n') {
        const current = this.bus.getState('state:host.locale@1');
        if (current?.value?.source !== 'native-i18n' || current.value.locale !== previousLocale.locale) {
          this.releaseNativeLocaleOwnership('stale-native-report');
          return { ok: true, skipped: 'locale-owned-by-plugin' };
        }
      }
      const payload = locale ? {
        locale: locale.locale,
        bcp47: locale.locale,
        source: 'native-i18n',
        catalogAvailable: locale.catalogAvailable === true,
        catalogState: String(locale.catalogState || '')
      } : { locale: null, bcp47: null, source: 'native-i18n-inactive' };
      if (!locale) {
        this.releaseNativeLocaleOwnership('native-i18n-disabled');
      }
      const state = this.bus.setState('agy-daddy.host', 'state:host.locale@1', payload, { bypassGuard: true });
      if (locale) {
        this.claimNativeLocaleOwnership(locale.locale);
      }
      return { ok: true, state };
    });
    this.bridge.registerHostRoute('/host/settings', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/settings', body, meta);
      const pluginId = String(body?.pluginId || '').trim();
      if (!pluginId) throw new Error('pluginId is required');
      const action = String(body?.action || 'get').toLowerCase();
      const schema = this.loadPluginSettingsSchema(pluginId);
      if (action === 'update' || action === 'save') {
        const res = await this.updatePluginSettings(pluginId, body?.values || body?.patch || {}, {
          schema
        });
        if (!res?.ok) return res;
        const redacted = redactWriteOnlySettings(schema, res.values);
        const hasSecretState = Object.keys(redacted.secretState).length > 0;
        return {
          ...res,
          values: redacted.values,
          ...(hasSecretState ? { secretState: redacted.secretState } : {})
        };
      }
      const redacted = redactWriteOnlySettings(schema, this.getPluginSettings(pluginId, { schema }));
      const hasSecretState = Object.keys(redacted.secretState).length > 0;
      return {
        ok: true,
        values: redacted.values,
        ...(hasSecretState ? { secretState: redacted.secretState } : {}),
        schema
      };
    });
    const handleHostFsGrantsRoute = async (routePath, body, meta, defaultAccess = 'write') => {
      this.assertHostControlPermissionBoundary(routePath, body, meta);
      const pluginId = String(body?.pluginId || '').trim();
      if (!pluginId) throw new Error('pluginId is required');
      const action = String(body?.action || 'get').toLowerCase();
      const rawAccess = typeof body?.access === 'string' && body.access.trim()
        ? body.access.trim().toLowerCase()
        : (typeof body?.mode === 'string' && body.mode.trim() ? body.mode.trim().toLowerCase() : defaultAccess);
      const access = rawAccess === 'read' || rawAccess === 'write' || rawAccess === 'all' ? rawAccess : defaultAccess;
      if (action === 'grant-all-known' || action === 'grant_all_known') {
        if (body?.confirm !== true) {
          return { ok: false, error: 'CONFIRMATION_REQUIRED' };
        }
        const res = await this.grantAllKnownWorkspaces(pluginId, { reloadIfActive: true });
        if (!res.ok) return res;
        this.recordCapabilityAudit(pluginId, 'host', {
          capability: 'fs:user-files',
          action: 'grantAllKnownWorkspaces',
          target: (res.writePaths || []).join(', '),
          outcome: 'allowed'
        });
        return {
          ...res,
          pluginId,
          knownWorkspaceRoots: this.getKnownWorkspaceRoots()
        };
      }
      if (action === 'set-policy' || action === 'set_policy') {
        if (body?.confirm !== true) {
          return { ok: false, error: 'CONFIRMATION_REQUIRED' };
        }
        const res = await this.setPluginFsGrantPolicy(pluginId, {
          autoGrantNewWorkspaces: Boolean(body?.autoGrantNewWorkspaces)
        });
        if (!res.ok) return res;
        this.recordCapabilityAudit(pluginId, 'host', {
          capability: 'fs:user-files',
          action: 'setFsGrantPolicy',
          target: `autoGrantNewWorkspaces=${res.autoGrantNewWorkspaces}`,
          outcome: 'allowed'
        });
        return {
          ...res,
          pluginId,
          knownWorkspaceRoots: this.getKnownWorkspaceRoots()
        };
      }
      if (action === 'set-level' || action === 'set_level') {
        if (body?.confirm !== true) {
          return { ok: false, error: 'CONFIRMATION_REQUIRED' };
        }
        const res = await this.setPluginWorkspaceGrantLevel(pluginId, body?.path, body?.level, {
          reloadIfActive: true
        });
        if (!res.ok) return res;
        this.recordCapabilityAudit(pluginId, 'host', {
          capability: 'fs:user-files',
          action: `setGrantLevel:${res.level}`,
          target: String(body?.path || ''),
          outcome: 'allowed'
        });
        return {
          ...res,
          pluginId,
          knownWorkspaceRoots: this.getKnownWorkspaceRoots()
        };
      }
      if (action === 'set' || action === 'update' || action === 'add' || action === 'remove') {
        if (body?.confirm !== true) {
          return { ok: false, error: 'CONFIRMATION_REQUIRED' };
        }
        let res;
        let auditAction = access === 'read' ? 'setReadGrants' : 'setWriteGrants';
        if (action === 'add') {
          const toAdd = Array.isArray(body?.paths)
            ? body.paths
            : (typeof body?.path === 'string' ? [body.path] : []);
          if (access === 'read') {
            res = await this.addPluginApprovedReadPaths(pluginId, toAdd, {
              reloadIfActive: true,
              strict: true
            });
            auditAction = 'addReadGrant';
          } else {
            res = await this.addPluginApprovedWritePaths(pluginId, toAdd, {
              reloadIfActive: true,
              strict: true
            });
            this._updatePolicyExcludedPaths(pluginId, { remove: toAdd });
            auditAction = 'addWriteGrant';
          }
        } else if (action === 'remove') {
          const toRemove = Array.isArray(body?.paths)
            ? body.paths
            : (typeof body?.path === 'string' ? [body.path] : []);
          res = await this.revokePluginFsGrant(pluginId, toRemove, access, {
            reloadIfActive: true
          });
          this._updatePolicyExcludedPaths(pluginId, { add: toRemove });
          auditAction = access === 'read'
            ? 'removeReadGrant'
            : (access === 'all' ? 'removeFsGrant' : 'removeWriteGrant');
        } else {
          const paths = Array.isArray(body?.paths) ? body.paths : [];
          if (access === 'read') {
            res = await this.setPluginApprovedReadPaths(pluginId, paths, {
              reloadIfActive: true,
              strict: true
            });
            auditAction = 'setReadGrants';
          } else {
            res = await this.setPluginApprovedWritePaths(pluginId, paths, {
              reloadIfActive: true,
              strict: true
            });
            auditAction = 'setWriteGrants';
          }
        }
        if (!res.ok) return res;
        const grants = this.getPluginFsGrants(pluginId);
        const targetSummary = access === 'read'
          ? grants.readPaths.join(', ')
          : grants.writePaths.join(', ');
        this.recordCapabilityAudit(pluginId, 'host', {
          capability: 'fs:user-files',
          action: auditAction,
          target: targetSummary,
          outcome: 'allowed'
        });
        return {
          ok: true,
          pluginId,
          access,
          changed: res.changed,
          paths: grants.writePaths,
          readPaths: grants.readPaths,
          writePaths: grants.writePaths,
          autoGrantNewWorkspaces: this.getPluginFsGrantPolicy(pluginId).autoGrantNewWorkspaces,
          reloaded: res.reloaded,
          knownWorkspaceRoots: this.getKnownWorkspaceRoots()
        };
      }
      await this.syncAutoGrantedWorkspacesForPlugin(pluginId, { reloadIfActive: true });
      const grants = this.getPluginFsGrants(pluginId);
      return {
        ok: true,
        pluginId,
        paths: grants.writePaths,
        readPaths: grants.readPaths,
        writePaths: grants.writePaths,
        autoGrantNewWorkspaces: this.getPluginFsGrantPolicy(pluginId).autoGrantNewWorkspaces,
        knownWorkspaceRoots: this.getKnownWorkspaceRoots()
      };
    };
    this.bridge.registerHostRoute('/host/plugins/fs-write-grants', (body, meta) => (
      handleHostFsGrantsRoute('/host/plugins/fs-write-grants', body, meta, 'write')
    ));
    this.bridge.registerHostRoute('/host/plugins/fs-grants', (body, meta) => (
      handleHostFsGrantsRoute('/host/plugins/fs-grants', body, meta, 'write')
    ));
    this.bridge.registerHostRoute('/host/commands/run', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/commands/run', body, meta);
      const commandId = String(body?.commandId || '').trim();
      if (!commandId) throw new Error('commandId is required');
      const args = Array.isArray(body?.args) ? body.args : [];
      const pluginId = body?.pluginId ? String(body.pluginId).trim() : null;
      /** @type {{ pluginId: string | null, callerPluginId?: string, callerTrustLevel?: string, callerPermissions?: string[] }} */
      const execOpts = { pluginId };
      if (meta?.via === 'host.control') {
        const callerPluginId = String(meta?.pluginId || 'unknown');
        const callerActive = this.activePlugins.get(callerPluginId) || null;
        const callerPermissions = Array.isArray(meta?.permissions)
          ? meta.permissions
          : (Array.isArray(callerActive?.trustPolicy?.granted) ? callerActive.trustPolicy.granted : []);
        execOpts.callerPluginId = callerPluginId;
        execOpts.callerTrustLevel = this.resolveHostControlTrustLevel(callerPluginId, meta);
        execOpts.callerPermissions = callerPermissions;
      }
      const result = await this.executeCommand(commandId, args, execOpts);
      return { ok: true, result };
    });
    this.bridge.registerHostRoute('/host/diagnostics/export', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/diagnostics/export', body, meta);
      const outPath = path.join(this.stateDir, 'agy-daddy-diagnostic-bundle.json');
      const cdpSnapshot = typeof this.injector?.getActiveCdpSnapshot === 'function'
        ? this.injector.getActiveCdpSnapshot()
        : null;
      const hasLiveCdp = Boolean(cdpSnapshot && (cdpSnapshot.port || cdpSnapshot.targetsCount > 0));
      const exp = await exportDiagnosticBundle(outPath, {
        ...this.options,
        stateDir: this.stateDir,
        hostHealth: this.getHostHealth(),
        ...(hasLiveCdp ? { cdpSnapshot } : {})
      });
      return {
        ok: Boolean(exp.ok),
        path: exp.path || outPath,
        report: exp.report || exp.bundle
      };
    });
    this.bridge.registerHostRoute('/host/tray/menu', async () => {
      const items = this.trayManager.buildMenuModel();
      const managed = Boolean(this.trayManager.managed);
      const started = Boolean(this.trayManager.started);
      return {
        ok: true,
        appName: this.trayManager.appName,
        managed,
        started,
        visible: (managed || started) && this.trayManager.visible !== false,
        lastError: this.trayManager.lastError || null,
        items,
        errors: this.trayManager.getPluginErrors()
      };
    });
    this.bridge.registerHostRoute('/host/tray/invoke', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/tray/invoke', body, meta);
      const itemId = String(body?.itemId || '').trim();
      if (!itemId) throw new Error('itemId is required');
      return await this.trayManager.handleMenuClick(itemId);
    });
    this.bridge.registerHostRoute('/host/settings/open', async (body, meta) => {
      this.assertHostControlPermissionBoundary('/host/settings/open', body, meta);
      return await this.openPluginSettings({
        tab: body?.tab || 'plugins',
        pluginId: body?.pluginId
      });
    });
    this.bridge.registerHostRoute('/host/notifications/state', async () => {
      return {
        ok: true,
        state: this.notificationManager.getSanitizedState(),
        monitorStatus: this.taskEventMonitor?.getStatus?.() || null
      };
    });
    this.bridge.registerHostRoute('/host/i18n/bundle', async (body) => {
      /** @type {{ normalizeLocale: (locale: unknown, fallback?: string) => string }} */
      const { normalizeLocale } = require(path.join(__dirname, '..', 'renderer', 'host-i18n'));
      const rawLoc = String(body?.locale || '').trim();
      const norm = normalizeLocale(rawLoc, '');
      if (!norm) {
        return { ok: false, error: 'UNSUPPORTED_LOCALE', locale: rawLoc };
      }
      const localeFile = path.join(__dirname, '..', '..', 'locales', `${norm}.json`);
      if (!fs.existsSync(localeFile)) {
        return { ok: false, error: 'LOCALE_BUNDLE_NOT_FOUND', locale: norm };
      }
      try {
        const bundle = JSON.parse(fs.readFileSync(localeFile, 'utf8'));
        return { ok: true, locale: norm, bundle };
      } catch (err) {
        return { ok: false, error: err?.message || 'LOCALE_BUNDLE_READ_FAILED', locale: norm };
      }
    });
    this.bridge.registerHostRoute('/host/notifications/config', async (body) => {
      return this.notificationManager.updateConfig(body || {});
    });
    this.bridge.registerHostRoute('/host/notifications/test', async (body) => {
      const channelId = String(body?.channelId || '').trim();
      if (!channelId) throw new Error('channelId is required');
      return await this.notificationManager.sendTest(channelId);
    });
    this.bridge.registerHostRoute('/host/agents/state', async () => {
      return {
        ok: true,
        adapters: this.externalAgentManager.listAdapters(),
        sessions: this.externalAgentManager.listSessions()
      };
    });
    this.bridge.registerHostRoute('/host/agents/browse', async (body) => {
      return await this.browseExecutableFile(body || {});
    });
    this.bridge.registerHostRoute('/host/agents/session/start', async (body) => {
      const session = await this.externalAgentManager.startSession(body || {});
      return { ok: true, session };
    });
    this.bridge.registerHostRoute('/host/agents/session/send', async (body) => {
      const session = await this.externalAgentManager.sendMessage(body || {});
      return { ok: true, session };
    });
    this.bridge.registerHostRoute('/host/agents/session/poll', async (body) => {
      const sessionId = String(body?.sessionId || '').trim();
      if (!sessionId) throw new Error('sessionId is required');
      return {
        ok: true,
        session: this.externalAgentManager.getSession(sessionId, { sinceSeq: body?.sinceSeq || 0 })
      };
    });
    this.bridge.registerHostRoute('/host/agents/session/cancel', async (body) => {
      const sessionId = String(body?.sessionId || '').trim();
      if (!sessionId) throw new Error('sessionId is required');
      return await this.externalAgentManager.cancelSession(sessionId);
    });
    this.bridge.registerHostRoute('/host/agents/session/stop', async (body) => {
      const sessionId = String(body?.sessionId || '').trim();
      if (!sessionId) throw new Error('sessionId is required');
      return await this.externalAgentManager.stopSession(sessionId);
    });
    this.bridge.registerHostRoute('/host/agents/session/grant-permission', async (body) => {
      const sessionId = String(body?.sessionId || '').trim();
      if (!sessionId) throw new Error('sessionId is required');
      return this.externalAgentManager.grantSessionPermission(sessionId, body?.grant || body || {}, {
        actor: body?.actor || 'user'
      });
    });
    this.bridge.registerHostRoute('/host/agents/session/handoff', async (body) => {
      const sessionId = String(body?.sessionId || '').trim();
      if (!sessionId) throw new Error('sessionId is required');
      return {
        ok: true,
        handoff: this.externalAgentManager.getSessionHandoff(sessionId)
      };
    });
    this.bridge.registerHostRoute('/host/agents/handoff/history', async (body) => {
      return {
        ok: true,
        handoffs: this.externalAgentManager.getHandoffHistory(body || {})
      };
    });
    this.bridge.registerHostRoute('/host/audit/logs', async (body) => {
      if (body?.stats === true) {
        return this.auditLogger.stats();
      }
      return this.auditLogger.query(body || {});
    });
    this.bridge.registerHostRoute('/host/logs', async (body) => {
      return this.hostLogger.readRecent(body || {});
    });
    this.bridge.registerHostRoute('/host/redactor/rules', async (body) => {
      const action = String(body?.action || 'list').toLowerCase();
      if (action === 'add' && body?.rule) {
        const res = addUserRedactionRule(body.rule, { stateDir: this.stateDir });
        this.redactor = createRedactor({ rules: res.rules });
        if (this.auditLogger) this.auditLogger.redactor = this.redactor;
        if (this.hostLogger) this.hostLogger.redactor = this.redactor;
        return { ok: Boolean(res.ok), rules: this.redactor.listRules({ includePii: true }) };
      }
      if (action === 'remove' && body?.id) {
        const res = removeUserRedactionRule(body.id, { stateDir: this.stateDir });
        this.redactor = createRedactor({ rules: res.rules });
        if (this.auditLogger) this.auditLogger.redactor = this.redactor;
        if (this.hostLogger) this.hostLogger.redactor = this.redactor;
        return { ok: Boolean(res.ok), removed: Boolean(res.removed), rules: this.redactor.listRules({ includePii: true }) };
      }
      return {
        ok: true,
        rulesPath: getRedactionRulesPath({ stateDir: this.stateDir }),
        rules: this.redactor.listRules({ includePii: Boolean(body?.includePii) })
      };
    });

    // 内置插件系统路由（按插件 Token 鉴权，无需声明 bridge:route 权限）
    this.bridge.registerPluginSystemRoute('/__settings', async (body, meta) => {
      const pluginId = meta.pluginId;
      const action = String(body?.action || 'get').toLowerCase();
      const schema = this.loadPluginSettingsSchema(pluginId);
      if (action === 'update' || action === 'save') {
        const res = await this.updatePluginSettings(pluginId, body?.values || body?.patch || {}, { schema });
        if (!res?.ok) return res;
        const redacted = redactWriteOnlySettings(schema, res.values);
        const hasSecretState = Object.keys(redacted.secretState).length > 0;
        return {
          ...res,
          values: redacted.values,
          ...(hasSecretState ? { secretState: redacted.secretState } : {})
        };
      }
      const redacted = redactWriteOnlySettings(schema, this.getPluginSettings(pluginId, { schema }));
      const hasSecretState = Object.keys(redacted.secretState).length > 0;
      return {
        ok: true,
        values: redacted.values,
        ...(hasSecretState ? { secretState: redacted.secretState } : {})
      };
    });
    this.bridge.registerPluginSystemRoute('/__command', async (body, meta) => {
      const commandId = String(body?.commandId || '').trim();
      if (!commandId) throw new Error('commandId is required');
      const args = Array.isArray(body?.args) ? body.args : [];
      const activeEntry = this.activePlugins.get(meta.pluginId);
      const result = await this.executeCommand(commandId, args, {
        pluginId: meta.pluginId,
        callerPluginId: meta.pluginId,
        callerTrustLevel: activeEntry?.trustPolicy?.trustLevel || 'T2',
        callerPermissions: activeEntry?.trustPolicy?.granted || []
      });
      return { ok: true, result };
    });
  }

  async injectActiveTargets(opts = {}) {
    const host = (this.options.inspectHostProcess || inspectAntigravityHostProcess)(this.options);
    if (host?.version) {
      this.injector.antigravityVersion = host.version;
    } else if (this.hubProxyMode && !this.options.antigravityVersion) {
      const hubMeta = this.resolveHubLsVersion(this.options.hubProxy?.hubPort || 4400);
      if (hubMeta) {
        this.injector.antigravityVersion = hubMeta;
      }
    }
    // Note: when host?.version is absent in non-hub mode, intentionally keep the
    // previously recorded injector.antigravityVersion rather than resetting it.
    if (opts.skipActivateInactive !== true) {
      await this.ensureEnabledPluginsActivated({
        resetCircuit: Boolean(opts.resetCircuitOnLaunch),
        retryTransient: true
      }).catch(() => {});
    }
    const res = await this.injector.injectAllActiveTargets(Array.from(this.activePlugins.values()), opts);
    if (host) this.health.observe(host, res.discovery);
    if (res.targetsInjected > 0) this.health.recordInjectedVersion(host?.version);
    for (const { targetId } of res.results || []) this.health.recordInjection({ targetId });
    for (const error of res.errors || []) {
      if (!error.pluginId) this.health.recordInjection(error);
    }
    this.getHostHealth();
    await this.injector.refreshHealthProbes?.(res.discovery?.targets || []);
    this.getHostHealth();
    if (!this.options.origin && opts.lockOrigin === true && Array.isArray(res.results) && res.results.length > 0) {
      for (const r of res.results) {
        try {
          const u = new URL(r.url);
          if (u.origin && /^https?:\/\/127\.0\.0\.1:\d+$/.test(u.origin)) {
            this.bridge.addOrigin(u.origin);
          }
        } catch {}
      }
    }
    if (Array.isArray(res.errors) && res.errors.length > 0) {
      await this.syncPluginMetaToSessions();
    }
    return res;
  }

  _getPluginActivationConcurrency(opts = {}) {
    const raw = opts.concurrency ?? this.options?.pluginActivationConcurrency ?? DEFAULT_PLUGIN_ACTIVATION_CONCURRENCY;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : DEFAULT_PLUGIN_ACTIVATION_CONCURRENCY;
  }

  async _deactivateActivePluginsInReverseWaves(concurrency, opts = {}) {
    const entries = Array.from(this.activePlugins.values());
    if (entries.length === 0) {
      return { total: 0, timedOutPlugins: [], slowPlugins: [], durationMs: 0, budgetExceeded: false };
    }
    const startedAt = Date.now();
    const withManifest = entries.filter((entry) => entry?.manifest?.id);
    const withoutManifest = entries.filter((entry) => !entry?.manifest?.id);
    const waves = buildDependencyWaves(withManifest).reverse();
    if (withoutManifest.length > 0) waves.push(withoutManifest);

    const limit = concurrency ?? Math.max(this._getPluginActivationConcurrency(), DEFAULT_PLUGIN_STOP_CONCURRENCY);
    const configuredBudget = this.options?.stopDeactivateBudgetMs;
    const budgetMs = Number.isFinite(Number(opts.budgetMs))
      ? Math.max(100, Number(opts.budgetMs))
      : (Number.isFinite(Number(configuredBudget)) ? Math.max(100, Number(configuredBudget)) : DEFAULT_STOP_DEACTIVATE_BUDGET_MS);
    const configuredPerPlugin = this.options?.pluginDeactivateTimeoutMs;
    const basePerPluginMs = Number.isFinite(Number(opts.timeoutMs))
      ? Math.max(50, Number(opts.timeoutMs))
      : (Number.isFinite(Number(configuredPerPlugin)) ? Math.max(50, Number(configuredPerPlugin)) : DEFAULT_PLUGIN_DEACTIVATE_TIMEOUT_MS);

    const timedOutPlugins = [];
    const slowPlugins = [];
    let budgetExceeded = false;

    for (let i = 0; i < waves.length; i++) {
      const wave = waves[i];
      const remainingBudget = budgetMs - (Date.now() - startedAt);
      if (remainingBudget <= 0) {
        budgetExceeded = true;
        const skippedIds = [];
        for (let j = i; j < waves.length; j++) {
          for (const entry of waves[j]) {
            if (!this.activePlugins.has(entry.id)) continue;
            this.activePlugins.delete(entry.id);
            skippedIds.push(entry.id);
            if (entry.workerHandle?.worker) {
              /** @type {any} */ (entry.workerHandle.worker)._intentionalStop = true;
              try { entry.workerHandle.worker.kill('SIGKILL'); } catch {}
            }
            timedOutPlugins.push({ id: entry.id, durationMs: 0, reason: 'budget_exceeded' });
          }
        }
        if (skippedIds.length > 0) {
          const cleanupTimeoutMs = Math.max(50, Math.min(basePerPluginMs, 500));
          await runWithTimeout(
            () => Promise.allSettled(skippedIds.map((id) => this._cleanupPluginRegistrations(id))),
            cleanupTimeoutMs
          );
        }
        break;
      }
      const waveTimeoutMs = Math.max(50, Math.min(basePerPluginMs, remainingBudget));
      const settled = await runWithConcurrency(wave, limit, (entry) => (
        this.deactivatePlugin(entry.id, { timeoutMs: waveTimeoutMs, returnMetrics: true })
      ));
      for (const item of settled) {
        if (item.status !== 'fulfilled' || !item.value) continue;
        const metric = item.value;
        if (metric.timedOut) {
          timedOutPlugins.push({ id: metric.pluginId, durationMs: metric.durationMs, reason: 'timeout' });
        } else if (metric.durationMs >= SLOW_PLUGIN_DEACTIVATE_THRESHOLD_MS) {
          slowPlugins.push({ id: metric.pluginId, durationMs: metric.durationMs });
        }
      }
    }

    return {
      total: entries.length,
      timedOutPlugins,
      slowPlugins,
      durationMs: Date.now() - startedAt,
      budgetExceeded
    };
  }

  async _activateSortedLoadables(sorted, opts = {}) {
    const retryTransient = opts.retryTransient !== false;
    const concurrency = this._getPluginActivationConcurrency(opts);
    const waves = buildDependencyWaves(sorted);
    const activated = [];
    const pass1Failures = [];

    for (const wave of waves) {
      const settled = await runWithConcurrency(wave, concurrency, async (item) => {
        await this.activatePlugin(item.record, { skipFailureRecord: retryTransient });
        return item.manifest.id;
      });
      settled.forEach((res, idx) => {
        const item = wave[idx];
        if (res.status === 'fulfilled') {
          activated.push(res.value);
        } else {
          const diag = classifyPluginError(res.reason, 'activate');
          pass1Failures.push({ item, err: res.reason, diag });
        }
      });
    }

    const toFailureEntry = (id, err, diag) => {
      const needsPermissionConfirm = Boolean(
        err?.needsPermissionConfirm
        || err?.code === 'PERMISSION_CONFIRMATION_REQUIRED'
        || diag?.code === 'PERMISSION_CONFIRMATION_REQUIRED'
      );
      return {
        id,
        error: err?.message || String(err),
        code: needsPermissionConfirm ? 'PERMISSION_CONFIRMATION_REQUIRED' : diag.code,
        ...(needsPermissionConfirm ? { needsPermissionConfirm: true } : {}),
        ...(err?.trustPolicy ? { trustPolicy: err.trustPolicy } : {})
      };
    };

    const failed = [];
    if (!retryTransient) {
      for (const f of pass1Failures) {
        failed.push(toFailureEntry(f.item.manifest.id, f.err, f.diag));
      }
      return { activated, failed };
    }

    const retryList = [];
    for (const f of pass1Failures) {
      if (PERMANENT_ACTIVATION_ERROR_CODES.has(f.diag.code)) {
        if (f.diag.code === 'PERMISSION_CONFIRMATION_REQUIRED' || f.err?.needsPermissionConfirm) {
          this.recordPluginDiagnostic(f.item.manifest.id, f.err, 'activate');
        } else {
          this.recordPluginFailure(f.item.manifest.id, f.err, 'activate');
        }
        failed.push(toFailureEntry(f.item.manifest.id, f.err, f.diag));
      } else {
        retryList.push(f);
      }
    }

    if (retryList.length > 0) {
      const delayMs = Number.isFinite(Number(opts.retryDelayMs))
        ? Math.max(0, Number(opts.retryDelayMs))
        : (isTestMode() ? 20 : 250);
      if (delayMs > 0) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
      for (const f of retryList) {
        this.clearPluginRequireCache(f.item.record.installPath);
      }
      const retryWaves = buildDependencyWaves(retryList.map((f) => f.item));
      for (const wave of retryWaves) {
        const settled = await runWithConcurrency(wave, concurrency, async (item) => {
          await this.activatePlugin(item.record);
          return item.manifest.id;
        });
        settled.forEach((res, idx) => {
          const item = wave[idx];
          if (res.status === 'fulfilled') {
            activated.push(res.value);
          } else {
            const diag2 = classifyPluginError(res.reason, 'activate');
            failed.push(toFailureEntry(item.manifest.id, res.reason, diag2));
          }
        });
      }
    }

    return { activated, failed };
  }

  async activatePluginById(pluginId, opts = {}) {
    const existing = this.activePlugins.get(pluginId);
    const indexRec = readInstalledIndex(this.options).plugins?.[pluginId];
    const optRec = Array.isArray(this.options.plugins)
      ? this.options.plugins.find((p) => p && p.id === pluginId)
      : null;
    let record = indexRec || existing?.record || optRec;
    if (!record) {
      throw new Error(`PLUGIN_NOT_FOUND: ${pluginId}`);
    }

    if (record.enabled === false && opts.enableIfDisabled !== false && indexRec) {
      record = enablePlugin(pluginId, this.options);
    }

    const circuitReset = opts.resetCircuit !== false;
    if (circuitReset) {
      this.resetPluginCircuit(pluginId);
    }

    if (Array.isArray(opts.grantedPermissions) && opts.grantedPermissions.length > 0 && indexRec) {
      try {
        const grantRes = grantPluginPermissions(pluginId, opts.grantedPermissions, this.options);
        record = grantRes.plugin;
      } catch (err) {
        this.recordPluginDiagnostic(pluginId, err, 'activate');
        this.updateLiveSessionFile();
        await this.syncPluginMetaToSessions();
        return {
          ok: false,
          pluginId,
          active: false,
          circuitReset,
          errorCode: err?.code || 'PERMISSION_DENIED',
          needsPermissionConfirm: false,
          ...(err?.trustPolicy ? { trustPolicy: err.trustPolicy } : {}),
          error: err?.message || String(err),
          health: this.getPluginHealth(pluginId)
        };
      }
    }

    await this.deactivatePlugin(pluginId);

    if (!record.installPath || !fs.existsSync(record.installPath)) {
      const { diag } = this.recordMissingInstallDiagnostic(record, pluginId);
      this.updateLiveSessionFile();
      await this.injector.reloadPlugin(pluginId, null);
      await this.syncPluginMetaToSessions();
      return {
        ok: false,
        pluginId,
        active: false,
        circuitReset,
        error: diag.message,
        health: this.getPluginHealth(pluginId)
      };
    }

    let entry = null;
    try {
      this.clearPluginRequireCache(record.installPath);
      const manifest = readManifestFromDir(record.installPath);
      entry = await this.activatePlugin(record);
    } catch (err) {
      if (!this.pluginErrors.has(pluginId)) {
        this.recordPluginDiagnostic(pluginId, err, 'load');
      }
      this.updateLiveSessionFile();
      await this.injector.reloadPlugin(pluginId, null);
      await this.syncPluginMetaToSessions();
      const needsPermissionConfirm = Boolean(err?.needsPermissionConfirm || err?.code === 'PERMISSION_CONFIRMATION_REQUIRED');
      return {
        ok: false,
        pluginId,
        active: false,
        circuitReset,
        ...(err?.code ? { errorCode: err.code } : {}),
        ...(needsPermissionConfirm ? { needsPermissionConfirm: true } : {}),
        ...(err?.trustPolicy ? { trustPolicy: err.trustPolicy } : {}),
        error: err?.message || String(err),
        health: this.getPluginHealth(pluginId)
      };
    }

    this.updateLiveSessionFile();
    const injectorRes = await this.injector.reloadPlugin(pluginId, entry);
    if (Array.isArray(injectorRes?.errors) && injectorRes.errors.length > 0) {
      this.recordPluginDiagnostic(pluginId, new Error(injectorRes.errors[0].error || 'Renderer inject failed'), 'renderer');
    }
    await this.syncPluginMetaToSessions();
    return {
      ok: injectorRes.ok !== false,
      pluginId,
      active: true,
      circuitReset,
      injector: injectorRes,
      health: this.getPluginHealth(pluginId),
      ...(injectorRes?.errors?.length ? { error: injectorRes.errors[0].error } : {})
    };
  }

  async ensureEnabledPluginsActivated(opts = {}) {
    const reqResetCircuit = opts.resetCircuit === true;
    const reqInjectSessions = opts.injectSessions === true;
    const reqIncludeRendererErrors = opts.includeRendererErrors === true;
    const reqSkipMissingPath = opts.skipMissingPath === true;
    const explicitIds = Array.isArray(opts.pluginIds)
      ? new Set(opts.pluginIds.map((x) => String(x || '').trim()).filter(Boolean))
      : null;
    const hasExplicitIds = Boolean(explicitIds && explicitIds.size > 0);

    if (this._activatingInactivePromise) {
      const meta = this._activatingInactiveMeta;
      const canReuse = Boolean(
        meta
        && (!reqResetCircuit || meta.resetCircuit)
        && (!reqInjectSessions || meta.injectSessions)
        && (!reqIncludeRendererErrors || meta.includeRendererErrors)
        && (reqSkipMissingPath === meta.skipMissingPath)
        && !hasExplicitIds
      );
      if (canReuse) {
        return this._activatingInactivePromise;
      }
      await this._activatingInactivePromise.catch(() => {});
    }

    const run = (async () => {
      const rawRecords = Array.isArray(this.options.plugins)
        ? this.options.plugins
        : Object.values(readInstalledIndex(this.options).plugins || {});
      const enabledRecords = rawRecords.filter((rec) => rec && rec.id && rec.enabled !== false);

      const inactiveEnabled = [];
      const rendererReloadTargets = [];
      const fullReactivateTargets = [];

      for (const rec of enabledRecords) {
        const activeEntry = this.activePlugins.get(rec.id);
        if (!activeEntry) {
          inactiveEnabled.push(rec);
          continue;
        }
        const isExplicit = Boolean(explicitIds && explicitIds.has(rec.id));
        if (!reqIncludeRendererErrors && !isExplicit) {
          continue;
        }
        const diag = this.pluginErrors.get(rec.id) || null;
        const health = this.getPluginHealth(rec.id);
        if (!isExplicit && !diag && !health.circuitOpen) {
          continue;
        }
        const worker = activeEntry?.workerHandle?.worker;
        const workerDead = Boolean(worker && (worker.killed || worker.exitCode !== null));
        if (!reqInjectSessions && !workerDead && !health.circuitOpen && (!diag || diag.stage === 'renderer')) {
          continue;
        }
        const canReloadRendererOnly = Boolean(
          !workerDead
          && !health.circuitOpen
          && (!diag || diag.stage === 'renderer')
          && activeEntry?.manifest?.renderer
          && reqInjectSessions
        );
        if (canReloadRendererOnly) {
          rendererReloadTargets.push(rec);
        } else {
          fullReactivateTargets.push(rec);
        }
      }

      if (inactiveEnabled.length === 0 && rendererReloadTargets.length === 0 && fullReactivateTargets.length === 0) {
        return { ok: true, attempted: 0, activated: [], failed: [], pendingPermissions: [] };
      }

      for (const rec of fullReactivateTargets) {
        if (reqResetCircuit) {
          this.resetPluginCircuit(rec.id);
        }
        await this.deactivatePlugin(rec.id);
      }

      const toActivateRecords = [...inactiveEnabled, ...fullReactivateTargets];
      if (reqResetCircuit) {
        for (const rec of toActivateRecords) {
          this.resetPluginCircuit(rec.id);
        }
      }

      const loadable = [];
      const preloadFailed = [];
      let skippedMissingCount = 0;
      for (const rec of toActivateRecords) {
        if (!rec.installPath || !fs.existsSync(rec.installPath)) {
          const { diag } = this.recordMissingInstallDiagnostic(rec, rec.id);
          if (reqSkipMissingPath && !(explicitIds && explicitIds.has(rec.id))) {
            skippedMissingCount++;
            continue;
          }
          preloadFailed.push({ id: rec.id, error: diag.message, code: 'INSTALL_PATH_MISSING' });
          continue;
        }
        try {
          this.clearPluginRequireCache(rec.installPath);
          const manifest = readManifestFromDir(rec.installPath);
          loadable.push({ record: rec, manifest });
        } catch (err) {
          const manErr = Object.assign(new Error(err?.message || String(err)), { code: 'MANIFEST_INVALID' });
          this.recordPluginDiagnostic(rec.id, manErr, 'load');
          preloadFailed.push({ id: rec.id, error: manErr.message, code: 'MANIFEST_INVALID' });
        }
      }

      const sorted = sortPluginsByDependency(loadable);
      const { activated: backendActivated, failed: actFailed } = await this._activateSortedLoadables(sorted, {
        retryTransient: opts.retryTransient !== false,
        retryDelayMs: opts.retryDelayMs
      });

      const activatedSet = new Set(backendActivated);
      const failed = [...preloadFailed, ...actFailed];

      if (backendActivated.length > 0) {
        this.updateLiveSessionFile();
      }

      const reloadIds = [];
      const seenReload = new Set();
      if (reqInjectSessions && this.injector) {
        for (const id of backendActivated) {
          if (!seenReload.has(id)) {
            seenReload.add(id);
            reloadIds.push({ id, fromBackendActivate: true });
          }
        }
        for (const rec of rendererReloadTargets) {
          if (!seenReload.has(rec.id)) {
            seenReload.add(rec.id);
            if (reqResetCircuit) {
              this.resetPluginCircuit(rec.id);
            } else if (this.pluginErrors.get(rec.id)?.stage === 'renderer') {
              this.clearPluginDiagnostic(rec.id);
            }
            reloadIds.push({ id: rec.id, fromBackendActivate: false });
          }
        }
      }

      if (reloadIds.length > 0 && this.injector) {
        const retryTransient = opts.retryTransient !== false;
        const retryDelayMs = Number.isFinite(Number(opts.retryDelayMs))
          ? Math.max(0, Number(opts.retryDelayMs))
          : (isTestMode() ? 20 : 250);
        // 限制渲染层重载并发，避免同时向单线程 Electron 渲染进程打多个 isolated world/evaluate 导致 CDP 超时
        const reloadConcurrency = Math.max(1, Math.min(2, this._getPluginActivationConcurrency(opts)));
        await runWithConcurrency(reloadIds, reloadConcurrency, async ({ id }) => {
          const entry = this.activePlugins.get(id);
          if (!entry) return;
          const runReloadOnce = async () => {
            try {
              return await this.injector.reloadPlugin(id, entry);
            } catch (err) {
              return { ok: false, errors: [{ error: err?.message || String(err) }] };
            }
          };
          let injRes = await runReloadOnce();
          let injErrors = Array.isArray(injRes?.errors) ? injRes.errors : [];
          if (
            retryTransient
            && (injRes?.ok === false || injErrors.length > 0)
            && /timeout/i.test(String(injErrors[0]?.error || ''))
          ) {
            if (retryDelayMs > 0) {
              await new Promise((r) => setTimeout(r, retryDelayMs));
            }
            injRes = await runReloadOnce();
            injErrors = Array.isArray(injRes?.errors) ? injRes.errors : [];
          }
          if (injRes?.ok === false || injErrors.length > 0) {
            const errMsg = injErrors[0]?.error || 'Renderer inject failed';
            this.recordPluginDiagnostic(id, new Error(errMsg), 'renderer');
            activatedSet.delete(id);
            failed.push({ id, error: errMsg, code: 'RENDERER_INJECT_FAILED' });
          } else {
            if (this.pluginErrors.get(id)?.stage === 'renderer') {
              this.clearPluginDiagnostic(id);
            }
            activatedSet.add(id);
          }
        });
      }

      const activated = Array.from(activatedSet);
      const attempted = (toActivateRecords.length - skippedMissingCount) + rendererReloadTargets.length;
      const pendingPermissions = failed.filter((f) => Boolean(f?.needsPermissionConfirm));

      if (this.injector) {
        await this.syncPluginMetaToSessions();
      }

      return {
        ok: failed.length === 0,
        attempted,
        activated,
        failed,
        pendingPermissions
      };
    })();

    const meta = {
      resetCircuit: reqResetCircuit,
      injectSessions: reqInjectSessions,
      includeRendererErrors: reqIncludeRendererErrors,
      skipMissingPath: reqSkipMissingPath
    };
    this._activatingInactivePromise = run;
    this._activatingInactiveMeta = meta;
    try {
      return await run;
    } finally {
      if (this._activatingInactivePromise === run) {
        this._activatingInactivePromise = null;
        this._activatingInactiveMeta = null;
      }
    }
  }

  async reloadPlugin(pluginId, opts = {}) {
    const existing = this.activePlugins.get(pluginId);
    const indexRec = readInstalledIndex(this.options).plugins?.[pluginId];
    const optRec = Array.isArray(this.options.plugins)
      ? this.options.plugins.find((p) => p && p.id === pluginId)
      : null;
    const record = indexRec || existing?.record || optRec;
    if (!record) {
      throw new Error(`PLUGIN_NOT_FOUND: ${pluginId}`);
    }

    const circuitReset = Boolean(opts && opts.resetCircuit);
    if (circuitReset) {
      this.resetPluginCircuit(pluginId);
    }

    await this.deactivatePlugin(pluginId);

    let entry = null;
    if (record.enabled !== false && record.installPath && fs.existsSync(record.installPath)) {
      this.clearPluginRequireCache(record.installPath);
      const manifest = readManifestFromDir(record.installPath);
      if (manifest.main) {
        try {
          const mainResolved = require.resolve(path.resolve(record.installPath, manifest.main));
          delete require.cache[mainResolved];
        } catch {}
      }
      entry = await this.activatePlugin(record);
    }

    const injectorRes = await this.injector.reloadPlugin(pluginId, entry);
    return {
      ok: injectorRes.ok !== false,
      pluginId,
      active: Boolean(entry),
      circuitReset,
      injector: injectorRes
    };
  }

  async reloadAll(opts = {}) {
    const rendererBuild = opts.rebuildRenderer !== false
      ? tryRebuildHostRenderer(this.injector?.hostBundlePath)
      : { attempted: false, rebuilt: false };

    if (opts.resetCircuit) {
      for (const id of new Set([...this.activePlugins.keys(), ...this.crashTracker.keys(), ...this.pluginErrors.keys()])) {
        this.resetPluginCircuit(id);
      }
    }

    const records = Array.isArray(this.options.plugins)
      ? this.options.plugins.filter((p) => p && p.enabled !== false)
      : Object.values(readInstalledIndex(this.options).plugins || {}).filter((p) => p && p.enabled !== false);

    const enabledIds = new Set(records.map((r) => r.id).filter(Boolean));
    for (const errId of Array.from(this.pluginErrors.keys())) {
      if (!enabledIds.has(errId)) {
        this.pluginErrors.delete(errId);
      }
    }

    const concurrency = this._getPluginActivationConcurrency(opts);
    await this._deactivateActivePluginsInReverseWaves(concurrency);

    const loadable = [];
    const activationErrors = [];
    for (const rec of records) {
      if (!rec.installPath || !fs.existsSync(rec.installPath)) {
        const { pid, diag } = this.recordMissingInstallDiagnostic(rec);
        activationErrors.push({ id: pid, error: diag.message });
        continue;
      }
      this.clearPluginRequireCache(rec.installPath);
      try {
        const manifest = readManifestFromDir(rec.installPath);
        loadable.push({ record: rec, manifest });
      } catch (err) {
        const pid = rec.id || path.basename(rec.installPath);
        const manErr = Object.assign(new Error(err?.message || String(err)), { code: 'MANIFEST_INVALID' });
        this.recordPluginDiagnostic(pid, manErr, 'load');
        activationErrors.push({ id: pid, error: manErr.message });
      }
    }

    const sorted = sortPluginsByDependency(loadable);
    const waves = buildDependencyWaves(sorted);
    const reloadedPlugins = [];
    for (const wave of waves) {
      const settled = await runWithConcurrency(wave, concurrency, async (item) => {
        if (this.sessionProxyFallback && this.sessionProxyFallback.pluginId === item.manifest.id) {
          await this.stopSessionProxyFallback();
        }
        await this.activatePlugin(item.record);
        return item.manifest.id;
      });
      settled.forEach((res, idx) => {
        const item = wave[idx];
        if (res.status === 'fulfilled') {
          reloadedPlugins.push(res.value);
        } else {
          activationErrors.push({ id: item.manifest.id, error: res.reason?.message || String(res.reason) });
        }
      });
    }

    this.updateLiveSessionFile();

    let restoreView = null;
    if (opts.restoreView && typeof opts.restoreView === 'object') {
      const toast = activationErrors.length === 0
        ? {
            tone: 'info',
            text: `已重新载入最新代码（${reloadedPlugins.length} 个插件${rendererBuild.rebuilt ? ' · 渲染层已重建' : ''}）`
          }
        : {
            tone: 'warn',
            text: `已重载 ${reloadedPlugins.length} 个插件，${activationErrors.length} 个加载失败`
          };
      restoreView = {
        ...opts.restoreView,
        open: opts.restoreView.open !== false,
        toast
      };
    }

    const injectorRes = await this.injector.reloadAllSessions(
      Array.from(this.activePlugins.values()),
      { restoreView }
    );

    return {
      ok: activationErrors.length === 0 && injectorRes.ok !== false,
      rendererRebuilt: Boolean(rendererBuild.rebuilt),
      reloadedCount: reloadedPlugins.length,
      reloadedPlugins,
      activationErrors,
      injector: injectorRes
    };
  }

  async requestDaemonRestart(opts = {}) {
    const rendererBuild = opts.rebuildRenderer !== false
      ? tryRebuildHostRenderer(this.injector?.hostBundlePath)
      : { attempted: false, rebuilt: false };
    const delayMs = Number.isFinite(Number(opts.delayMs)) ? Math.max(0, Number(opts.delayMs)) : 120;

    if (typeof this.options.onRestartDaemon === 'function') {
      setTimeout(() => {
        Promise.resolve(this.options.onRestartDaemon({ daemon: this, reason: opts.reason || 'ui' })).catch(() => {});
      }, delayMs);
      return {
        ok: true,
        scheduled: true,
        mode: 'callback',
        pid: process.pid,
        rendererRebuilt: Boolean(rendererBuild.rebuilt)
      };
    }

    if (isTestMode()) {
      return {
        ok: true,
        scheduled: false,
        dryRun: true,
        mode: 'test',
        pid: process.pid,
        rendererRebuilt: Boolean(rendererBuild.rebuilt)
      };
    }

    if (process.env.AGY_DADDY_LAUNCHD === '1') {
      setTimeout(async () => {
        try { await this.stop(); } catch {}
        process.exit(75);
      }, delayMs);
      return {
        ok: true,
        scheduled: true,
        mode: 'launchd',
        pid: process.pid,
        rendererRebuilt: Boolean(rendererBuild.rebuilt)
      };
    }

    const cliPath = path.resolve(__dirname, '..', 'cli.js');
    setTimeout(() => {
      try {
        const child = spawn(process.execPath, [cliPath, 'live', '--replace'], {
          detached: true,
          stdio: 'ignore',
          env: isolateResidentEnv({ ...process.env })
        });
        child.unref();
      } catch {}
    }, delayMs);
    return {
      ok: true,
      scheduled: true,
      mode: 'spawn',
      pid: process.pid,
      rendererRebuilt: Boolean(rendererBuild.rebuilt)
    };
  }

  async collectHostLaunchSpec(appPath = '/Applications/Antigravity.app') {
    const args = ['--remote-debugging-port=0'];
    const env = {};
    const argHooks = await this.bus.runHooks('hostLaunchArgs', { appPath });
    for (const h of argHooks) {
      if (Array.isArray(h.result)) args.push(...h.result);
    }
    const envHooks = await this.bus.runHooks('hostLaunchEnv', { appPath });
    for (const h of envHooks) {
      if (h.result && typeof h.result === 'object') {
        for (const [k, v] of Object.entries(h.result)) {
          if (String(k).toUpperCase() === 'ELECTRON_RUN_AS_NODE') continue;
          env[k] = v;
        }
      }
    }
    const envArgs = [];
    for (const [k, v] of Object.entries(env)) {
      if (v !== undefined && v !== null) envArgs.push('--env', `${k}=${String(v)}`);
    }
    this.lastHostLaunchUsedProxy = args.some((a) => String(a).startsWith('--proxy-server='));
    this.lastHostLaunchProxyPort = parseProxyPortFromCommand(args.join(' '));
    return {
      args,
      env,
      macOpenArgs: [...envArgs, '-a', appPath, '--args', ...args]
    };
  }

  async start() {
    if (this.running) return { port: this.bridge.port, hostToken: this.bridge.hostToken };
    acquireDaemonLock(this.lockPath);
    this.lockAcquired = true;
    this.running = true;
    this.health.reset({ pid: process.pid, startedAt: this.health.now() });

    try {
      const host = (this.options.inspectHostProcess || inspectAntigravityHostProcess)(this.options);
      if (host) this.health.observe(host);
      this.registerDefaultHostRoutes();
      const bridgeInfo = await this.bridge.start(0);

      const records = Array.isArray(this.options.plugins)
        ? this.options.plugins.filter((p) => p && p.enabled !== false)
        : Object.values(readInstalledIndex(this.options).plugins || {}).filter((p) => p && p.enabled !== false);

      const loadable = [];
      const preloadErrors = [];
      for (const rec of records) {
        if (!rec.installPath || !fs.existsSync(rec.installPath)) {
          const { pid, diag } = this.recordMissingInstallDiagnostic(rec);
          preloadErrors.push({ id: pid, error: diag.message });
          continue;
        }
        try {
          const manifest = readManifestFromDir(rec.installPath);
          loadable.push({ record: rec, manifest });
        } catch (err) {
          const pid = rec.id || path.basename(rec.installPath);
          const manErr = Object.assign(new Error(err?.message || String(err)), { code: 'MANIFEST_INVALID' });
          this.recordPluginDiagnostic(pid, manErr, 'load');
          preloadErrors.push({ id: pid, error: manErr.message });
        }
      }

      const sorted = sortPluginsByDependency(loadable);
      const { failed: actFailed } = await this._activateSortedLoadables(sorted, {
        retryTransient: this.options.retryTransientOnStart !== false,
        retryDelayMs: this.options.startRetryDelayMs
      });
      const activationErrors = [
        ...preloadErrors,
        ...actFailed.map((f) => ({ id: f.id, error: f.error }))
      ];

      if (host?.running && hasProxyServerArg(host.command)) {
        const runningProxyPort = parseProxyPortFromCommand(host.command);
        const launchSpec = await this.collectHostLaunchSpec().catch(() => ({ args: [] }));
        const hasActiveProxyHook = Array.isArray(launchSpec.args) && launchSpec.args.some((a) => String(a).startsWith('--proxy-server='));
        if (runningProxyPort && !hasActiveProxyHook) {
          try {
            await this.startSessionProxyFallback({
              pluginId: 'agy-daddy.proxy',
              port: runningProxyPort,
              reason: 'host_running_with_proxy_plugin_disabled'
            });
          } catch {}
        }
      }

      let hubProxyInfo = null;
      if (this.hubProxyMode && this.options.hubProxy?.enabled !== false) {
        const hubPort = Number(this.options.hubProxy?.hubPort || 4400);
        const proxyPort = Number(this.options.hubProxy?.proxyPort || 0);
        const upstreamHost = String(this.options.hubProxy?.upstreamHost || '127.0.0.1');
        if (!this.options.antigravityVersion) {
          const detectedLsVersion = this.resolveHubLsVersion(hubPort);
          if (detectedLsVersion) {
            this.injector.antigravityVersion = detectedLsVersion;
          }
        }
        this.hubProxyServer = new HubProxyServer({
          hubPort,
          upstreamHost,
          bridge: this.bridge,
          hostBundlePath: this.options.hostBundlePath || DEFAULT_HOST_BUNDLE_PATH,
          getBootstrapPayload: () => (
            typeof this.injector.getBootstrapPayload === 'function'
              ? this.injector.getBootstrapPayload()
              : {}
          )
        });
        hubProxyInfo = await this.hubProxyServer.start(proxyPort);
        if (typeof this.injector.setProxyPort === 'function') {
          this.injector.setProxyPort(hubProxyInfo.port, hubProxyInfo.hubPort);
        }
        await this.injector.injectAllActiveTargets(Array.from(this.activePlugins.values()));
      }

      safeWriteJsonSync(path.join(this.stateDir, '.live-session.json'), {
        port: bridgeInfo.port,
        pid: process.pid,
        startedAt: Date.now(),
        activePlugins: Array.from(this.activePlugins.keys()),
        ...(hubProxyInfo ? { hubProxy: hubProxyInfo } : {})
      });

      this.publishUpdatesState();
      this.updateScheduler?.start?.();
      if (this.options.disableAgentsMcpBridge !== true) {
        try {
          this.agentsMcpBridge = await startAgentsMcpBridge({
            manager: this.externalAgentManager,
            stateDir: this.stateDir
          });
          syncHostAgentsMcp({
            ...this.options,
            stateDir: this.stateDir
          });
        } catch (err) {
          this.hostLogger?.warn?.('daemon', 'Failed to start external-agent MCP bridge', { error: err?.message || String(err) });
        }
      }
      if (!isTestMode() || this.options.enableTaskMonitor === true) {
        this.taskEventMonitor?.start?.();
      }
      void this.worktreeSessionRegistry?.refreshNow?.({ forcePublish: true }).catch(() => {});
      this.hostLogger?.info('daemon', `Daemon started on bridge :${bridgeInfo.port}`, {
        pid: process.pid,
        activePlugins: Array.from(this.activePlugins.keys()),
        ...(hubProxyInfo ? { hubProxyPort: hubProxyInfo.port, hubPort: hubProxyInfo.hubPort } : {})
      });

      return { ...bridgeInfo, activationErrors, ...(hubProxyInfo ? { hubProxy: hubProxyInfo } : {}) };
    } catch (err) {
      await this.stop();
      throw err;
    }
  }

  resolveHubLsVersion(hubPort = 4400) {
    try {
      const home = this.options.homeDir || os.homedir();
      const cliDaemonDir = path.join(home, '.gemini', 'antigravity-cli', 'daemon');
      const exactFile = path.join(cliDaemonDir, `hub_${Number(hubPort)}.json`);
      if (fs.existsSync(exactFile)) {
        const parsed = JSON.parse(fs.readFileSync(exactFile, 'utf8'));
        const lsVer = typeof parsed?.lsVersion === 'string' ? parsed.lsVersion.trim() : '';
        if (lsVer) return lsVer;
      }
      const discovered = discoverFromHubDaemonFiles({
        homeDir: home,
        daemonDirs: [cliDaemonDir]
      });
      if (discovered?.lsVersion) return discovered.lsVersion;
    } catch {}
    return null;
  }

  async browseExecutableFile(opts = {}) {
    if (typeof this.options.browseExecutableFn === 'function') {
      return await this.options.browseExecutableFn(opts);
    }
    if (process.env.AGY_DADDY_TEST_MODE === '1') {
      return { ok: true, cancelled: true, path: '' };
    }
    const { execFile } = require('node:child_process');
    const runPicker = (cmd, args) => new Promise((resolve) => {
      execFile(cmd, args, { timeout: 120000, encoding: 'utf8' }, (err, stdout) => {
        if (err) {
          resolve({ ok: false, stdout: '' });
          return;
        }
        resolve({ ok: true, stdout: String(stdout || '') });
      });
    });
    const platform = opts.platform || process.platform;
    if (platform === 'darwin') {
      const prompt = String(opts.prompt || '选择可执行文件').replace(/"/g, '\\"');
      const res = await runPicker('osascript', [
        '-e',
        'tell current application to activate',
        '-e',
        `POSIX path of (choose file with prompt "${prompt}")`
      ]);
      if (!res.ok) return { ok: true, cancelled: true, path: '' };
      const picked = res.stdout.trim().replace(/\/+$/, '');
      return picked ? { ok: true, cancelled: false, path: picked } : { ok: true, cancelled: true, path: '' };
    }
    if (platform === 'win32') {
      const psScript = [
        'Add-Type -AssemblyName System.Windows.Forms',
        '$f = New-Object System.Windows.Forms.OpenFileDialog',
        '$f.Title = "Select Executable"',
        'if ($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $f.FileName }'
      ].join('; ');
      const res = await runPicker('powershell.exe', ['-NoProfile', '-Command', psScript]);
      const picked = res.ok ? res.stdout.trim() : '';
      return picked ? { ok: true, cancelled: false, path: picked } : { ok: true, cancelled: true, path: '' };
    }
    const zen = await runPicker('zenity', ['--file-selection', '--title=Select Executable']);
    if (zen.ok && zen.stdout.trim()) return { ok: true, cancelled: false, path: zen.stdout.trim() };
    const kd = await runPicker('kdialog', ['--getopenfilename', '/usr/bin']);
    if (kd.ok && kd.stdout.trim()) return { ok: true, cancelled: false, path: kd.stdout.trim() };
    return { ok: false, error: '当前系统未检测到可用的文件选择对话框（zenity / kdialog）', path: '' };
  }

  /**
   * 打开系统文件管理器选择本地插件目录（支持 macOS / Windows / Linux）。
   * @param {Record<string, any>} [opts]
   */
  async browseLocalPluginDirectory(opts = {}) {
    if (typeof this.options.browseLocalPluginFn === 'function') {
      return await this.options.browseLocalPluginFn(opts);
    }
    const normalizePickedDir = (raw) => {
      const s = String(raw || '').trim();
      if (!s) return '';
      if (s === '/' || /^[A-Za-z]:[\\/]?$/.test(s)) return s;
      return s.replace(/[\\/]+$/, '');
    };
    if (process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT !== undefined) {
      const testResult = String(process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT || '').trim();
      if (!testResult || testResult === '__CANCEL__') {
        return { ok: true, cancelled: true, path: '' };
      }
      return { ok: true, cancelled: false, path: normalizePickedDir(testResult) };
    }
    if (process.env.AGY_DADDY_TEST_MODE === '1') {
      return { ok: true, cancelled: true, path: '' };
    }
    const { execFile } = require('node:child_process');
    const runPicker = (cmd, args, extraEnv) => new Promise((resolve) => {
      execFile(
        cmd,
        args,
        {
          timeout: 120000,
          encoding: 'utf8',
          ...(extraEnv ? { env: extraEnv } : {})
        },
        (err, stdout, stderr) => {
          if (err) {
            resolve({
              ok: false,
              stdout: String(stdout || ''),
              stderr: String(stderr || ''),
              code: err.code,
              error: err.message || String(err)
            });
            return;
          }
          resolve({
            ok: true,
            stdout: String(stdout || ''),
            stderr: String(stderr || ''),
            code: 0,
            error: ''
          });
        }
      );
    });
    const resolveDefaultDir = (rawInput) => {
      let candidate = String(rawInput || '').trim();
      if (!candidate) return '';
      if (candidate.startsWith('local:')) {
        candidate = candidate.slice('local:'.length).trim();
      }
      if (
        !candidate ||
        /^(?:https?:\/\/|git\+|git:|github:|npm:)/i.test(candidate)
      ) {
        return '';
      }
      if (candidate === '~' || candidate.startsWith('~/') || candidate.startsWith('~\\')) {
        candidate = path.join(os.homedir(), candidate.slice(1));
      }
      if (!path.isAbsolute(candidate)) return '';
      let cur = path.resolve(candidate);
      for (let i = 0; i < 6; i++) {
        try {
          if (fs.existsSync(cur)) {
            const st = fs.statSync(cur);
            if (st.isDirectory()) return cur;
            const parent = path.dirname(cur);
            if (parent && parent !== cur && fs.existsSync(parent)) return parent;
            return '';
          }
        } catch {
          return '';
        }
        const parent = path.dirname(cur);
        if (!parent || parent === cur) break;
        cur = parent;
      }
      return '';
    };

    const promptText = String(opts.prompt || '选择本地插件目录').trim() || '选择本地插件目录';
    const defaultDir = resolveDefaultDir(opts.defaultPath);
    const platform = opts.platform || process.platform;

    if (platform === 'darwin') {
      const script = defaultDir
        ? [
            'on run argv',
            '  set pTitle to item 1 of argv',
            '  set pDir to item 2 of argv',
            '  tell current application to activate',
            '  return POSIX path of (choose folder with prompt pTitle default location ((POSIX file pDir) as alias))',
            'end run'
          ].join('\n')
        : [
            'on run argv',
            '  set pTitle to item 1 of argv',
            '  tell current application to activate',
            '  return POSIX path of (choose folder with prompt pTitle)',
            'end run'
          ].join('\n');
      const args = ['-e', script, '--', promptText];
      if (defaultDir) args.push(defaultDir);
      const res = await runPicker('osascript', args);
      if (!res.ok) {
        if (/-128\b|user canceled|用户已取消/i.test(`${res.stderr} ${res.error}`)) {
          return { ok: true, cancelled: true, path: '' };
        }
        return {
          ok: false,
          cancelled: false,
          path: '',
          error: (res.stderr || res.error || '无法打开文件夹选择对话框').trim()
        };
      }
      const picked = normalizePickedDir(res.stdout);
      return picked ? { ok: true, cancelled: false, path: picked } : { ok: true, cancelled: true, path: '' };
    }

    if (platform === 'win32') {
      const psScript = [
        'Add-Type -AssemblyName System.Windows.Forms',
        '$d = New-Object System.Windows.Forms.FolderBrowserDialog',
        '$d.Description = $env:AGY_DLG_TITLE',
        'if ($env:AGY_DLG_DIR -and (Test-Path $env:AGY_DLG_DIR)) { $d.SelectedPath = $env:AGY_DLG_DIR }',
        'if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }'
      ].join('; ');
      const res = await runPicker('powershell.exe', ['-NoProfile', '-Command', psScript], {
        ...process.env,
        AGY_DLG_TITLE: promptText,
        AGY_DLG_DIR: defaultDir
      });
      if (!res.ok && !res.stdout.trim()) {
        return {
          ok: false,
          cancelled: false,
          path: '',
          error: (res.stderr || res.error || '无法打开文件夹选择对话框').trim()
        };
      }
      const picked = normalizePickedDir(res.stdout);
      return picked ? { ok: true, cancelled: false, path: picked } : { ok: true, cancelled: true, path: '' };
    }

    const zenArgs = ['--file-selection', '--directory', `--title=${promptText}`];
    if (defaultDir) zenArgs.push(`--filename=${defaultDir}/`);
    const zen = await runPicker('zenity', zenArgs);
    if (zen.ok) {
      const picked = normalizePickedDir(zen.stdout);
      return picked ? { ok: true, cancelled: false, path: picked } : { ok: true, cancelled: true, path: '' };
    }
    if (zen.code !== 'ENOENT') {
      return { ok: true, cancelled: true, path: '' };
    }
    const kd = await runPicker('kdialog', ['--getexistingdirectory', defaultDir || os.homedir(), '--title', promptText]);
    if (kd.ok) {
      const picked = normalizePickedDir(kd.stdout);
      return picked ? { ok: true, cancelled: false, path: picked } : { ok: true, cancelled: true, path: '' };
    }
    if (kd.code !== 'ENOENT') {
      return { ok: true, cancelled: true, path: '' };
    }
    return { ok: false, cancelled: false, path: '', error: '当前系统未检测到可用的文件夹选择对话框（zenity / kdialog）' };
  }

  /**
   * 打开系统文件管理器选择 Antigravity 应用包或可执行文件（支持 macOS / Windows / Linux）。
   * @param {Record<string, any>} [opts]
   */
  async browseTargetAppPath(opts = {}) {
    if (typeof this.options.browseTargetAppFn === 'function') {
      return await this.options.browseTargetAppFn(opts);
    }
    const normalizePickedPath = (raw) => {
      const s = String(raw || '').trim();
      if (!s) return '';
      if (s === '/' || /^[A-Za-z]:[\\/]?$/.test(s)) return s;
      return s.replace(/[\\/]+$/, '');
    };
    if (process.env.AGY_DADDY_TEST_APP_DIALOG_RESULT !== undefined) {
      const testResult = String(process.env.AGY_DADDY_TEST_APP_DIALOG_RESULT || '').trim();
      if (!testResult || testResult === '__CANCEL__') {
        return { ok: true, cancelled: true, path: '' };
      }
      return { ok: true, cancelled: false, path: normalizePickedPath(testResult) };
    }
    if (process.env.AGY_DADDY_TEST_MODE === '1') {
      return { ok: true, cancelled: true, path: '' };
    }
    const { execFile } = require('node:child_process');
    const runPicker = (cmd, args, extraEnv) => new Promise((resolve) => {
      execFile(
        cmd,
        args,
        {
          timeout: 120000,
          encoding: 'utf8',
          ...(extraEnv ? { env: extraEnv } : {})
        },
        (err, stdout, stderr) => {
          if (err) {
            resolve({
              ok: false,
              stdout: String(stdout || ''),
              stderr: String(stderr || ''),
              code: err.code,
              error: err.message || String(err)
            });
            return;
          }
          resolve({
            ok: true,
            stdout: String(stdout || ''),
            stderr: String(stderr || ''),
            code: 0,
            error: ''
          });
        }
      );
    });
    const platform = opts.platform || process.platform;
    const resolveDefaultDir = (rawInput) => {
      let candidate = String(rawInput || '').trim();
      if (candidate === '~' || candidate.startsWith('~/') || candidate.startsWith('~\\')) {
        candidate = path.join(os.homedir(), candidate.slice(1));
      }
      if (candidate && path.isAbsolute(candidate)) {
        let cur = path.resolve(candidate);
        // .app bundle on macOS: start in its parent directory so user sees the app list
        if (platform === 'darwin' && /\.app$/i.test(cur)) {
          cur = path.dirname(cur);
        }
        for (let i = 0; i < 6; i++) {
          try {
            if (fs.existsSync(cur)) {
              const st = fs.statSync(cur);
              if (st.isDirectory()) return cur;
              const parent = path.dirname(cur);
              if (parent && parent !== cur && fs.existsSync(parent)) return parent;
              return '';
            }
          } catch {
            return '';
          }
          const parent = path.dirname(cur);
          if (!parent || parent === cur) break;
          cur = parent;
        }
      }
      if (platform === 'darwin' && fs.existsSync('/Applications')) {
        return '/Applications';
      }
      return '';
    };

    const promptText = String(opts.prompt || '选择 Antigravity 应用或可执行文件').trim() || '选择 Antigravity 应用或可执行文件';
    const defaultDir = resolveDefaultDir(opts.defaultPath);

    if (platform === 'darwin') {
      const script = defaultDir
        ? [
            'on run argv',
            '  set pTitle to item 1 of argv',
            '  set pDir to item 2 of argv',
            '  tell current application to activate',
            '  return POSIX path of (choose file of type {"com.apple.application-bundle", "public.unix-executable"} with prompt pTitle default location ((POSIX file pDir) as alias))',
            'end run'
          ].join('\n')
        : [
            'on run argv',
            '  set pTitle to item 1 of argv',
            '  tell current application to activate',
            '  return POSIX path of (choose file of type {"com.apple.application-bundle", "public.unix-executable"} with prompt pTitle)',
            'end run'
          ].join('\n');
      const args = ['-e', script, '--', promptText];
      if (defaultDir) args.push(defaultDir);
      const res = await runPicker('osascript', args);
      if (!res.ok) {
        if (/-128\b|user canceled|用户已取消/i.test(`${res.stderr} ${res.error}`)) {
          return { ok: true, cancelled: true, path: '' };
        }
        return {
          ok: false,
          cancelled: false,
          path: '',
          error: (res.stderr || res.error || '无法打开文件选择对话框').trim()
        };
      }
      const picked = normalizePickedPath(res.stdout);
      return picked ? { ok: true, cancelled: false, path: picked } : { ok: true, cancelled: true, path: '' };
    }

    if (platform === 'win32') {
      const psScript = [
        'Add-Type -AssemblyName System.Windows.Forms',
        '$f = New-Object System.Windows.Forms.OpenFileDialog',
        '$f.Title = $env:AGY_DLG_TITLE',
        '$f.Filter = "Executable (*.exe)|*.exe|All files (*.*)|*.*"',
        'if ($env:AGY_DLG_DIR -and (Test-Path $env:AGY_DLG_DIR)) { $f.InitialDirectory = $env:AGY_DLG_DIR }',
        'if ($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $f.FileName }'
      ].join('; ');
      const res = await runPicker('powershell.exe', ['-NoProfile', '-Command', psScript], {
        ...process.env,
        AGY_DLG_TITLE: promptText,
        AGY_DLG_DIR: defaultDir
      });
      if (!res.ok && !res.stdout.trim()) {
        return {
          ok: false,
          cancelled: false,
          path: '',
          error: (res.stderr || res.error || '无法打开文件选择对话框').trim()
        };
      }
      const picked = normalizePickedPath(res.stdout);
      return picked ? { ok: true, cancelled: false, path: picked } : { ok: true, cancelled: true, path: '' };
    }

    const zenArgs = ['--file-selection', `--title=${promptText}`];
    if (defaultDir) zenArgs.push(`--filename=${defaultDir}/`);
    const zen = await runPicker('zenity', zenArgs);
    if (zen.ok) {
      const picked = normalizePickedPath(zen.stdout);
      return picked ? { ok: true, cancelled: false, path: picked } : { ok: true, cancelled: true, path: '' };
    }
    if (zen.code !== 'ENOENT') {
      return { ok: true, cancelled: true, path: '' };
    }
    const kd = await runPicker('kdialog', ['--getopenfilename', defaultDir || '/usr/bin', '--title', promptText]);
    if (kd.ok) {
      const picked = normalizePickedPath(kd.stdout);
      return picked ? { ok: true, cancelled: false, path: picked } : { ok: true, cancelled: true, path: '' };
    }
    if (kd.code !== 'ENOENT') {
      return { ok: true, cancelled: true, path: '' };
    }
    return { ok: false, cancelled: false, path: '', error: '当前系统未检测到可用的文件选择对话框（zenity / kdialog）' };
  }

  async stop() {
    if (this._stoppingPromise) return this._stoppingPromise;
    this._stoppingPromise = this._performStop().finally(() => {
      this._stoppingPromise = null;
    });
    return this._stoppingPromise;
  }

  async _performStop() {
    const stopStartMs = Date.now();
    const configuredStageTimeout = this.options?.stopStageTimeoutMs;
    const stageTimeoutMs = Number.isFinite(Number(configuredStageTimeout))
      ? Math.max(100, Number(configuredStageTimeout))
      : DEFAULT_STOP_STAGE_TIMEOUT_MS;
    const stageTimings = {};

    this.hostLogger?.info('daemon', 'Daemon stopping', { pid: process.pid });
    this.running = false;
    this.taskEventMonitor?.stop?.();
    this.updateScheduler?.stop?.();
    if (this._activeUpdateWatchdogs instanceof Map) {
      for (const cleanup of Array.from(this._activeUpdateWatchdogs.values())) {
        try { cleanup(); } catch {}
      }
      this._activeUpdateWatchdogs.clear();
    }
    this.health.reset();

    let deactivateSummary = { total: 0, timedOutPlugins: [], slowPlugins: [], durationMs: 0, budgetExceeded: false };
    try {
      const [injRes, proxyRes] = await Promise.all([
        runWithTimeout(() => this.injector.disposeAll(), stageTimeoutMs),
        runWithTimeout(() => this.stopSessionProxyFallback(), stageTimeoutMs)
      ]);
      if (this.hubProxyServer) {
        await runWithTimeout(() => this.hubProxyServer.stop(), stageTimeoutMs).catch(() => {});
        this.hubProxyServer = null;
      }
      stageTimings.injectorDisposeMs = injRes.durationMs;
      stageTimings.proxyFallbackMs = proxyRes.durationMs;

      deactivateSummary = await this._deactivateActivePluginsInReverseWaves();
      stageTimings.pluginsDeactivateMs = deactivateSummary.durationMs;

      const remainingIds = Array.from(this.pluginRedactorDisposers.keys());
      if (remainingIds.length > 0) {
        const cleanupRes = await runWithTimeout(
          () => Promise.allSettled(remainingIds.map((id) => this._cleanupPluginRegistrations(id))),
          stageTimeoutMs
        );
        stageTimings.redactorCleanupMs = cleanupRes.durationMs;
      }

      try { this.approvalQueue?.dispose?.(); } catch {}
      const cleanupTasks = [
        runWithTimeout(() => this.externalAgentManager.disposeAll(), stageTimeoutMs),
        runWithTimeout(() => this.worktreeSessionRegistry?.dispose?.(), stageTimeoutMs),
        runWithTimeout(() => this.overlayManager.dispose(), stageTimeoutMs)
      ];
      if (this._ownsTrayManager && this.trayManager && typeof this.trayManager.dispose === 'function') {
        cleanupTasks.push(runWithTimeout(() => this.trayManager.dispose(), stageTimeoutMs));
      }
      const [extRes, wtRes, ovRes] = await Promise.all(cleanupTasks);
      stageTimings.externalAgentsMs = extRes.durationMs;
      stageTimings.worktreeRegistryMs = wtRes.durationMs;
      stageTimings.overlayDisposeMs = ovRes.durationMs;

      const bridgeRes = await runWithTimeout(() => this.bridge.stop(), stageTimeoutMs);
      stageTimings.bridgeStopMs = bridgeRes.durationMs;
      if (this.agentsMcpBridge) {
        await runWithTimeout(() => this.agentsMcpBridge.close(), stageTimeoutMs).catch(() => {});
        this.agentsMcpBridge = null;
      }
      try { this.rpcTransport?.destroy?.(); } catch {}
      try { destroyCdpAgents(); } catch {}
    } finally {
      for (const w of Array.from(this._liveWorkers)) {
        w._intentionalStop = true;
        try { w.kill('SIGKILL'); } catch {}
      }
      this._liveWorkers.clear();
      try {
        const livePath = path.join(this.stateDir, '.live-session.json');
        if (fs.existsSync(livePath)) {
          const d = safeReadJsonSync(livePath, null, { quarantineCorrupt: false }).data;
          if (d && Number(d.pid) === process.pid) fs.unlinkSync(livePath);
        }
      } catch {}
      if (this.lockAcquired) {
        releaseDaemonLock(this.lockPath);
        this.lockAcquired = false;
      }
    }

    const totalDurationMs = Date.now() - stopStartMs;
    this.hostLogger?.info('daemon', 'Daemon stopped', {
      pid: process.pid,
      durationMs: totalDurationMs,
      deactivatedCount: deactivateSummary.total,
      timedOutPlugins: deactivateSummary.timedOutPlugins,
      slowPlugins: deactivateSummary.slowPlugins,
      budgetExceeded: deactivateSummary.budgetExceeded,
      stageTimings
    });
    return { ok: true, durationMs: totalDurationMs, deactivateSummary, stageTimings };
  }
}

module.exports = {
  DEFAULT_HOST_SETTINGS,
  HOST_CONTROL_ROUTE_ALLOWLIST,
  DEFAULT_PLUGIN_ACTIVATION_CONCURRENCY,
  normalizeHostSettings,
  createScopedHostControl,
  isPidAlive,
  acquireDaemonLock,
  releaseDaemonLock,
  buildDependencyWaves,
  runWithConcurrency,
  isExternalWriteGrantPathSafe,
  AgyDaddyDaemon
};
