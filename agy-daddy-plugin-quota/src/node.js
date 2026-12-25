// @ts-check
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const {
  buildModelQuotaSnapshot,
  localizeQuotaSnapshot,
  DEFAULT_CAPSULE_COLOR_RULES
} = require('./quota-engine');
const { extractLocaleFromState, normalizeQuotaLocale } = require('./quota-i18n');
const { fetchAgyUsage, clearCliCaches, discoverAgyProfiles } = require('./cli-usage-source');
const {
  VAULT_STATE_KEY,
  STORAGE_ACCOUNT_SNAPSHOTS_FILE,
  DEFAULT_CLI_PROFILE_ROOTS,
  MAX_PROFILE_FETCH_CONCURRENCY,
  INACTIVE_PROFILE_STALE_MS,
  normalizeVaultState,
  normalizeStoredAccountSnapshots,
  sanitizeArchiveSnapshot,
  localizeAccountEntry,
  buildMultiAccountEntries,
  runWithConcurrency
} = require('./multi-account');
const { normalizeHiddenModels } = require('./model-visibility');
const { serializeModelShortcuts } = require('./model-switcher');
const {
  normalizeShareAlertThreshold,
  formatShareWeights,
  createQuotaCycleTracker
} = require('./quota-cycle');
const {
  normalizeAlertSettings,
  createQuotaAlertEngine
} = require('./quota-alert-engine');

const MIN_POLL_INTERVAL_MS = 30000;
const DEFAULT_POLL_INTERVAL_MS = 60000;
const MAX_POLL_INTERVAL_MS = 3600000;
const MIN_POLL_JITTER_PERCENT = 0;
const DEFAULT_POLL_JITTER_PERCENT = 20;
const MAX_POLL_JITTER_PERCENT = 50;

const BASE_429_BACKOFF_MS = 120000;
const BASE_403_BACKOFF_MS = 300000;
const MAX_BACKOFF_MS = 900000;
const MAX_RETRY_AFTER_MS = 3600000;
const LOW_FREQ_INACTIVE_REFRESH_MS = 15 * 60 * 1000;
const RPC_TIMEOUT_MS = 8000;
const STATE_KEY = 'state:quota.snapshot@1';
const ALERTS_STATE_KEY = 'state:quota.alerts@1';
const ALERT_EVENT_TOPIC = 'quota:alert@1';
const LOCALE_STATE_KEY = 'state:host.locale@1';
const STORAGE_SNAPSHOT_FILE = 'latest-snapshot.json';
const STORAGE_CONSENT_FILE = 'cli-consent.json';
const STORAGE_CYCLE_FILE = 'quota-cycle-state.json';
const STORAGE_ALERTS_FILE = 'quota-alerts-state.json';

let disposers = [];

function normalizePollIntervalMs(val) {
  if (val === undefined || val === null || val === '' || typeof val === 'boolean') {
    return DEFAULT_POLL_INTERVAL_MS;
  }
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return DEFAULT_POLL_INTERVAL_MS;
  return Math.min(MAX_POLL_INTERVAL_MS, Math.max(MIN_POLL_INTERVAL_MS, Math.round(num)));
}

function normalizePollJitterPercent(val) {
  if (val === undefined || val === null || val === '' || typeof val === 'boolean') {
    return DEFAULT_POLL_JITTER_PERCENT;
  }
  const num = Number(val);
  if (!Number.isFinite(num)) return DEFAULT_POLL_JITTER_PERCENT;
  return Math.min(MAX_POLL_JITTER_PERCENT, Math.max(MIN_POLL_JITTER_PERCENT, Math.round(num)));
}

/** @param {Record<string, any>} [raw] */
function normalizeQuotaSettings(raw = {}) {
  /** @type {Record<string, any>} */
  const src = raw && typeof raw === 'object' ? raw : {};
  const validModes = ['off', '5h', 'weekly', 'both'];
  let topbarCountdownMode = validModes.includes(src.topbarCountdownMode) ? src.topbarCountdownMode : null;
  if (!topbarCountdownMode) {
    topbarCountdownMode = src.showCountdownInTopbar === false ? 'off' : 'both';
  }
  const capsuleColorRules = Array.isArray(src.capsuleColorRules)
    ? src.capsuleColorRules.map((v) => String(v))
    : [...DEFAULT_CAPSULE_COLOR_RULES];
  const validLocations = ['topbar', 'sidebar-bottom', 'both'];
  const quotaDisplayLocation = validLocations.includes(src.quotaDisplayLocation) ? src.quotaDisplayLocation : 'topbar';
  return {
    pollIntervalMs: normalizePollIntervalMs(src.pollIntervalMs),
    pollJitterPercent: normalizePollJitterPercent(src.pollJitterPercent),
    topbarCountdownMode,
    quotaDisplayMode: src.quotaDisplayMode === 'used' ? 'used' : 'remaining',
    quotaDisplayLocation,
    capsuleColorRules,
    quotaUsageEnabled: src.quotaUsageEnabled === true,
    enableModelVisibilityManager: src.enableModelVisibilityManager !== false,
    enableEffortQuickSwitch: src.enableEffortQuickSwitch !== false,
    hiddenModels: normalizeHiddenModels(src.hiddenModels),
    modelShortcuts: serializeModelShortcuts(src.modelShortcuts),
    enableLocalQuotaShare: src.enableLocalQuotaShare === true,
    localShareWeights: formatShareWeights(src.localShareWeights),
    showAllVaultAccounts: src.showAllVaultAccounts !== false,
    cliProfileRoots: typeof src.cliProfileRoots === 'string' && src.cliProfileRoots.trim()
      ? src.cliProfileRoots.trim()
      : DEFAULT_CLI_PROFILE_ROOTS,
    inactiveAccountRefreshMode: ['manual', 'on_open', 'low_freq'].includes(src.inactiveAccountRefreshMode)
      ? src.inactiveAccountRefreshMode
      : 'on_open',
    ...normalizeAlertSettings(src),
    localShareAlertThreshold: normalizeShareAlertThreshold(src.localShareAlertThreshold)
  };
}

function isTestEnv() {
  return (
    process.env.AGY_DADDY_TEST_MODE === '1'
    || process.env.NODE_ENV === 'test'
    || Boolean(process.env.NODE_TEST_CONTEXT)
  );
}

function normalizePickedDirPath(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s === '/' || /^[A-Za-z]:[\\/]?$/.test(s)) return s;
  return s.replace(/[\\/]+$/, '');
}

function mergeCommaSeparatedRoot(existingRaw, pickedPath) {
  const picked = normalizePickedDirPath(pickedPath);
  if (!picked) return String(existingRaw || '').trim();
  const parts = String(existingRaw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return picked;
  const expandHome = (p) => (p === '~' || p.startsWith('~/') || p.startsWith('~\\'))
    ? path.join(os.homedir(), p.slice(1))
    : p;
  const normPicked = normalizePickedDirPath(expandHome(picked));
  const alreadyPresent = parts.some((entry) => normalizePickedDirPath(expandHome(entry)) === normPicked);
  return alreadyPresent ? parts.join(', ') : [...parts, picked].join(', ');
}

function runExecFileAsync(cmd, args, options = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { encoding: 'utf8', ...options }, (err, stdout, stderr) => {
      if (err) {
        resolve({
          ok: false,
          code: err.code ?? 1,
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
          error: err.message || String(err)
        });
        return;
      }
      resolve({
        ok: true,
        code: 0,
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
        error: ''
      });
    });
  });
}

/**
 * Open a native directory picker for cliProfileRoots (appends cleanly to comma-separated roots).
 * @param {Record<string, any>} [opts]
 */
async function browseCliProfileRoot(opts = {}) {
  const promptText = String(opts.prompt || '选择隔离 CLI Profile 扫描目录').trim() || '选择隔离 CLI Profile 扫描目录';
  const existingRoots = typeof opts?.values?.cliProfileRoots === 'string'
    ? opts.values.cliProfileRoots
    : (typeof opts.existingRoots === 'string' ? opts.existingRoots : '');
  const defaultDir = typeof opts.defaultDir === 'string' && opts.defaultDir.trim()
    ? opts.defaultDir.trim()
    : os.homedir();

  const formatResult = (rawPicked) => {
    const picked = normalizePickedDirPath(rawPicked);
    if (!picked) return { ok: true, cancelled: true, path: '' };
    return {
      ok: true,
      cancelled: false,
      pickedPath: picked,
      path: mergeCommaSeparatedRoot(existingRoots, picked)
    };
  };

  if (typeof opts.pickerFn === 'function') {
    const res = await opts.pickerFn({ prompt: promptText, defaultDir, opts });
    if (!res || res.cancelled || !res.path) {
      return { ok: true, cancelled: true, path: '' };
    }
    return formatResult(res.path);
  }

  if (isTestEnv() || process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT !== undefined) {
    const testResult = String(process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT || '').trim();
    if (!testResult || testResult === '__CANCEL__') {
      return { ok: true, cancelled: true, path: '' };
    }
    return formatResult(testResult);
  }

  const platform = opts.platform || process.platform;
  if (platform === 'darwin') {
    const hasDir = defaultDir && fs.existsSync(defaultDir);
    const script = hasDir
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
    if (hasDir) args.push(defaultDir);
    const res = await runExecFileAsync('osascript', args, { timeout: 120000 });
    if (!res.ok) {
      if (/-128\b|user canceled|用户已取消/i.test(`${res.stderr} ${res.error}`)) {
        return { ok: true, cancelled: true, path: '' };
      }
      return { ok: false, cancelled: false, path: '', error: (res.stderr || res.error || '无法打开文件夹选择对话框').trim() };
    }
    return formatResult(res.stdout);
  }

  if (platform === 'win32') {
    const psScript = [
      'Add-Type -AssemblyName System.Windows.Forms',
      '$d = New-Object System.Windows.Forms.FolderBrowserDialog',
      '$d.Description = $env:AGY_DLG_TITLE',
      'if ($env:AGY_DLG_DIR -and (Test-Path $env:AGY_DLG_DIR)) { $d.SelectedPath = $env:AGY_DLG_DIR }',
      'if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }'
    ].join('; ');
    const res = await runExecFileAsync('powershell.exe', ['-NoProfile', '-Command', psScript], {
      timeout: 120000,
      env: { ...process.env, AGY_DLG_TITLE: promptText, AGY_DLG_DIR: defaultDir }
    });
    if (!res.ok && !res.stdout.trim()) {
      return { ok: false, cancelled: false, path: '', error: (res.stderr || res.error || '无法打开文件夹选择对话框').trim() };
    }
    return formatResult(res.stdout);
  }

  const zen = await runExecFileAsync('zenity', ['--file-selection', '--directory', `--title=${promptText}`, `--filename=${defaultDir}/`], { timeout: 120000 });
  if (zen.ok && zen.stdout.trim()) {
    return formatResult(zen.stdout);
  }
  const kd = await runExecFileAsync('kdialog', ['--getexistingdirectory', defaultDir, '--title', promptText], { timeout: 120000 });
  if (kd.ok && kd.stdout.trim()) {
    return formatResult(kd.stdout);
  }
  if (!zen.ok && !kd.ok && (zen.code !== 1 && kd.code !== 1)) {
    return { ok: false, cancelled: false, path: '', error: (zen.stderr || kd.stderr || zen.error || kd.error || '无法打开文件夹选择对话框').trim() };
  }
  return { ok: true, cancelled: true, path: '' };
}

function getPassiveFreshWindowMs(pollIntervalMs, pollJitterPercent = 0) {
  const interval = normalizePollIntervalMs(pollIntervalMs);
  const jitterPct = pollJitterPercent === undefined ? 0 : normalizePollJitterPercent(pollJitterPercent);
  const minExpectedDelay = Math.max(MIN_POLL_INTERVAL_MS, Math.floor(interval * (1 - jitterPct / 100)));
  return Math.max(25000, Math.floor(minExpectedDelay * 0.9));
}

function classifyRpcBackoffError(err) {
  if (!err) return null;
  const explicitCode = Number(err.statusCode ?? err.status ?? err.httpStatus ?? NaN);
  const msg = String(err.message || err || '');
  let statusCode = null;
  if (explicitCode === 403 || explicitCode === 429) {
    statusCode = explicitCode;
  } else {
    const m = msg.match(/\bHTTP\s+(403|429)\b/i) || msg.match(/\bstatus(?:\s*code)?\s*[:=]?\s*(403|429)\b/i);
    if (m) statusCode = Number(m[1]);
  }
  if (statusCode !== 403 && statusCode !== 429) return null;

  let retryAfterMs = null;
  const hasNumericRetryAfter = err.retryAfter !== undefined && err.retryAfter !== null && err.retryAfter !== '' && Number.isFinite(Number(err.retryAfter));
  const rawRetryMs = Number(
    err.retryAfterMs ?? (hasNumericRetryAfter ? Number(err.retryAfter) * 1000 : NaN)
  );
  if (Number.isFinite(rawRetryMs) && rawRetryMs > 0) {
    retryAfterMs = Math.min(MAX_RETRY_AFTER_MS, Math.round(rawRetryMs));
  } else {
    const secMatch = msg.match(/retry[-_\s]?after["'\s:=]+(\d+(?:\.\d+)?)/i);
    if (secMatch) {
      const parsedSec = Number(secMatch[1]);
      if (Number.isFinite(parsedSec) && parsedSec > 0) {
        retryAfterMs = Math.min(MAX_RETRY_AFTER_MS, Math.round(parsedSec * 1000));
      }
    }
  }

  return {
    statusCode,
    reason: statusCode === 429 ? 'RATE_LIMITED' : 'FORBIDDEN',
    retryAfterMs,
    message: msg.slice(0, 200)
  };
}

function getNowMs(options) {
  const raw = options?.nowMs;
  if (raw !== undefined && raw !== null && raw !== '' && typeof raw !== 'boolean') {
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  return Date.now();
}

function isValidQuotaSnapshot(snap) {
  return Boolean(
    snap &&
    typeof snap === 'object' &&
    snap.ok === true &&
    Array.isArray(snap.pools) &&
    Number.isFinite(Number(snap.updatedAt))
  );
}

function unwrapStateValue(raw) {
  if (!raw || typeof raw !== 'object') return raw || null;
  return 'value' in raw ? raw.value : raw;
}

function toBackoffState(backoff, fallbackNowMs) {
  if (!backoff || typeof backoff !== 'object' || !backoff.active) return null;
  const backoffUntilMs = Number(backoff.backoffUntilMs);
  if (!Number.isFinite(backoffUntilMs)) return null;
  const statusCode = Number(backoff.statusCode) === 403 ? 403 : 429;
  return {
    statusCode,
    reason: String(backoff.reason || (statusCode === 403 ? 'FORBIDDEN' : 'RATE_LIMITED')),
    consecutiveHits: Math.max(1, Number(backoff.consecutiveHits) || 1),
    triggeredAt: Number.isFinite(Number(backoff.triggeredAt)) ? Number(backoff.triggeredAt) : fallbackNowMs,
    backoffUntilMs,
    message: String(backoff.message || '')
  };
}

function formatBackoffPayload(backoffState, nowMs) {
  return {
    active: true,
    statusCode: backoffState.statusCode,
    reason: backoffState.reason,
    consecutiveHits: backoffState.consecutiveHits,
    triggeredAt: backoffState.triggeredAt,
    backoffUntilMs: backoffState.backoffUntilMs,
    retryAfterMs: Math.max(0, backoffState.backoffUntilMs - nowMs),
    message: backoffState.message
  };
}

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyHostApi} host */
async function activate(host, options = {}) {
  await deactivate();

  let disposed = false;
  let latestSnapshot = null;
  let backoffState = null;
  let inflightRefresh = null;
  let inflightSource = null;
  let lastPersistedSnapshotSig = '';
  let cliConsentAt = null;
  let cliSignInHold = false;
  let cliSignInHoldMessage = '';
  let activeCliAbortController = null;
  let cachedHostLocale = '';
  const cycleTracker = createQuotaCycleTracker();
  const alertEngine = createQuotaAlertEngine();

  /** @param {string} [explicitLocale] */
  function resolveNodeLocale(explicitLocale) {
    const explicit = normalizeQuotaLocale(explicitLocale, '');
    if (explicit) return explicit;
    if (cachedHostLocale) return cachedHostLocale;
    try {
      const raw = host.state?.get?.(LOCALE_STATE_KEY);
      if (raw && typeof /** @type {any} */ (raw).then !== 'function') {
        const fromState = extractLocaleFromState(raw);
        if (fromState) {
          cachedHostLocale = fromState;
          return fromState;
        }
      }
    } catch {}
    return 'zh-CN';
  }

  const cliFetcher = typeof options.cliUsageFetcher === 'function' ? options.cliUsageFetcher : fetchAgyUsage;
  const discoverProfilesFn = typeof options.discoverProfilesFn === 'function' ? options.discoverProfilesFn : discoverAgyProfiles;
  const nowFn = typeof options.now === 'function' ? options.now : () => Date.now();
  const lowFreqIntervalMs = Number(options.lowFreqRefreshIntervalMs) > 0
    ? Number(options.lowFreqRefreshIntervalMs)
    : LOW_FREQ_INACTIVE_REFRESH_MS;

  let vaultState = { accounts: [], activeSession: null };
  let storedAccountStore = { snapshots: {}, bindings: {} };
  let discoveredProfiles = [];
  let latestSnapshotAccountKey = '';
  const profileResults = new Map();
  const profileBackoffs = new Map();
  let inflightAccountsRefresh = null;
  /** @type {ReturnType<typeof setInterval> | null} */
  let lowFreqRefreshTimer = null;

  async function readAccountSnapshotsStore() {
    if (typeof host.storage?.readJson !== 'function') return { snapshots: {}, bindings: {} };
    try {
      const res = await Promise.resolve(host.storage.readJson(STORAGE_ACCOUNT_SNAPSHOTS_FILE, null));
      const payload = res && typeof res === 'object' && 'data' in res ? res.data : res;
      return normalizeStoredAccountSnapshots(payload);
    } catch {
      return { snapshots: {}, bindings: {} };
    }
  }

  async function writeAccountSnapshotsStore() {
    if (disposed) return;
    try {
      const storageAny = /** @type {any} */ (host.storage);
      if (typeof storageAny?.writeJsonAsync === 'function') {
        await storageAny.writeJsonAsync(STORAGE_ACCOUNT_SNAPSHOTS_FILE, storedAccountStore);
      } else if (typeof host.storage?.writeJson === 'function') {
        host.storage.writeJson(STORAGE_ACCOUNT_SNAPSHOTS_FILE, storedAccountStore);
      }
    } catch {}
  }

  function resolveActiveAccountKey(state = vaultState) {
    const fromSession = state?.activeSession?.email;
    if (typeof fromSession === 'string' && fromSession.trim()) return fromSession.trim().toLowerCase();
    const activeVault = Array.isArray(state?.accounts)
      ? state.accounts.find((a) => a.isActive)
      : null;
    if (activeVault?.email) return String(activeVault.email).trim().toLowerCase();
    if (activeVault?.id) return String(activeVault.id).trim().toLowerCase();
    return '';
  }

  function archiveActiveSnapshot(snapshot, nowMs, explicitKey) {
    if (!isValidQuotaSnapshot(snapshot)) return;
    if (snapshot.source === 'none' || snapshot.source === 'cached') return;
    const key = typeof explicitKey === 'string' && explicitKey.trim()
      ? explicitKey.trim().toLowerCase()
      : resolveActiveAccountKey();
    if (!key) return;
    storedAccountStore.snapshots[key] = sanitizeArchiveSnapshot({ ...snapshot, updatedAt: snapshot.updatedAt || nowMs });
    void writeAccountSnapshotsStore();
  }

  function attachAccountsToSnapshot(snapshot, nowMs, localeOverride) {
    if (!snapshot || typeof snapshot !== 'object') return snapshot;
    const targetLocale = resolveNodeLocale(localeOverride || snapshot.locale);
    const currentActiveKey = resolveActiveAccountKey();
    const snapOwnerKey = typeof snapshot.activeAccountKey === 'string' && snapshot.activeAccountKey.trim()
      ? snapshot.activeAccountKey.trim().toLowerCase()
      : latestSnapshotAccountKey;
    const isLiveActiveSnapshot =
      isValidQuotaSnapshot(snapshot) &&
      snapshot.source !== 'cached' &&
      snapshot.source !== 'none' &&
      (!currentActiveKey || !snapOwnerKey || snapOwnerKey === currentActiveKey);
    snapshot.accounts = buildMultiAccountEntries({
      vaultState,
      discoveredProfiles,
      bindings: storedAccountStore.bindings,
      storedSnapshots: storedAccountStore.snapshots,
      profileResults,
      profileBackoffs,
      activeSnapshot: isLiveActiveSnapshot ? snapshot : null,
      locale: targetLocale,
      nowMs,
      showAllVaultAccounts: currentSettings.showAllVaultAccounts
    });
    return snapshot;
  }

  async function hydrateVaultState() {
    try {
      const raw = host.state?.get?.(VAULT_STATE_KEY);
      const val = raw && typeof /** @type {any} */ (raw).then === 'function' ? await raw : raw;
      const norm = normalizeVaultState(val);
      if (norm.accounts.length > 0 || norm.activeSession) {
        vaultState = norm;
        return;
      }
    } catch {}
    try {
      const svcRes = await host.services?.call?.('accounts', 'getState', [], { optional: true });
      if (svcRes?.ok && svcRes.value) {
        const norm = normalizeVaultState(svcRes.value);
        if (norm.accounts.length > 0 || norm.activeSession) {
          vaultState = norm;
        }
      }
    } catch {}
  }

  async function refreshDiscoveredProfiles() {
    try {
      const list = await discoverProfilesFn(currentSettings.cliProfileRoots, {
        platform: options.platform,
        env: options.cliEnv || process.env,
        statFn: options.statFn,
        readdirFn: options.readdirFn
      });
      discoveredProfiles = Array.isArray(list) ? list : [];
    } catch {
      discoveredProfiles = [];
    }
    return discoveredProfiles;
  }

  async function readCycleState() {
    if (typeof host.storage?.readJson !== 'function') return null;
    try {
      const res = await Promise.resolve(host.storage.readJson(STORAGE_CYCLE_FILE, null));
      const payload = res && typeof res === 'object' && 'data' in res ? res.data : res;
      return payload && typeof payload === 'object' ? payload : null;
    } catch {
      return null;
    }
  }

  async function writeCycleState() {
    if (disposed) return;
    const payload = cycleTracker.exportState();
    try {
      const storageAny = /** @type {any} */ (host.storage);
      if (typeof storageAny?.writeJsonAsync === 'function') {
        await storageAny.writeJsonAsync(STORAGE_CYCLE_FILE, payload);
      } else if (typeof host.storage?.writeJson === 'function') {
        host.storage.writeJson(STORAGE_CYCLE_FILE, payload);
      }
    } catch {}
  }

  function applyLocalShareToSnapshot(snapshot, nowMs, opts = {}) {
    if (!snapshot || !currentSettings.enableLocalQuotaShare) return snapshot;
    const summary = cycleTracker.updateFromSnapshot(snapshot, {
      nowMs,
      locale: resolveNodeLocale(opts.locale),
      enabled: true,
      alertThreshold: currentSettings.localShareAlertThreshold,
      weights: currentSettings.localShareWeights,
      isLocalActive: opts.isLocalActive,
      isRemoteSsh: opts.isRemoteSsh
    });
    snapshot.localShare = summary;
    void writeCycleState();
    return snapshot;
  }

  function buildQuotaPersistSignature(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return '';
    try {
      return JSON.stringify(snapshot, (key, value) => (
        key === 'updatedAt' || key === 'countdownMs' || key === 'countdownText'
          ? undefined
          : value
      ));
    } catch {
      return '';
    }
  }

  async function persistSnapshotIfChanged(snapshot) {
    if (disposed) return false;
    const sig = buildQuotaPersistSignature(snapshot);
    if (sig && sig === lastPersistedSnapshotSig) return false;
    lastPersistedSnapshotSig = sig;
    const storageAny = /** @type {any} */ (host.storage);
    if (typeof storageAny?.writeJsonAsync === 'function') {
      await storageAny.writeJsonAsync(STORAGE_SNAPSHOT_FILE, snapshot);
    } else if (typeof host.storage?.writeJson === 'function') {
      host.storage.writeJson(STORAGE_SNAPSHOT_FILE, snapshot);
    }
    return true;
  }

  async function readConsentState() {
    if (typeof host.storage?.readJson !== 'function') return null;
    try {
      const res = await Promise.resolve(host.storage.readJson(STORAGE_CONSENT_FILE, null));
      const payload = res && typeof res === 'object' && 'data' in res ? res.data : res;
      if (!payload || typeof payload !== 'object') return null;
      if (!Object.prototype.hasOwnProperty.call(payload, 'quotaUsageConsentAt')) return null;
      const ts = Number(payload.quotaUsageConsentAt);
      return Number.isFinite(ts) && ts > 0 ? ts : null;
    } catch {
      return null;
    }
  }

  async function writeConsentState(consentedAt) {
    if (disposed) return;
    const payload = { quotaUsageConsentAt: consentedAt };
    try {
      const storageAny = /** @type {any} */ (host.storage);
      if (typeof storageAny?.writeJsonAsync === 'function') {
        await storageAny.writeJsonAsync(STORAGE_CONSENT_FILE, payload);
      } else if (typeof host.storage?.writeJson === 'function') {
        host.storage.writeJson(STORAGE_CONSENT_FILE, payload);
      }
    } catch {}
  }

  function loadSettings() {
    const saved = (typeof host.settings?.get === 'function' ? host.settings.get() : null) || {};
    return normalizeQuotaSettings(saved);
  }

  let currentSettings = loadSettings();

  function getConsentMeta() {
    if (!currentSettings.quotaUsageEnabled) {
      return null;
    }
    return {
      enabled: true,
      consented: Boolean(cliConsentAt),
      pending: !cliConsentAt,
      consentedAt: cliConsentAt || null
    };
  }

  function isCliActive() {
    return Boolean(currentSettings.quotaUsageEnabled && cliConsentAt);
  }

  function persistSnapshot(snapshot) {
    if (disposed) return Promise.resolve(false);
    try { host.state?.set?.(STATE_KEY, snapshot); } catch {}
    evaluateAlertsForSnapshot(snapshot, nowFn());
    return persistSnapshotIfChanged(snapshot).catch(() => false);
  }

  async function readAlertsState() {
    if (typeof host.storage?.readJson !== 'function') return null;
    try {
      return await host.storage.readJson(STORAGE_ALERTS_FILE);
    } catch {
      return null;
    }
  }

  async function writeAlertsState() {
    const storageAny = /** @type {any} */ (host.storage);
    if (typeof storageAny?.writeJsonAsync === 'function') {
      await storageAny.writeJsonAsync(STORAGE_ALERTS_FILE, alertEngine.serialize()).catch(() => {});
      return;
    }
    if (typeof host.storage?.writeJson === 'function') {
      await Promise.resolve(host.storage.writeJson(STORAGE_ALERTS_FILE, alertEngine.serialize())).catch(() => {});
    }
  }

  function publishAlertsState(activeAlerts, nowMs = nowFn()) {
    try {
      host.state?.set?.(ALERTS_STATE_KEY, {
        alerts: activeAlerts,
        updatedAt: nowMs
      });
    } catch {}
  }

  function evaluateAlertsForSnapshot(snapshot, nowMs = nowFn()) {
    if (disposed) return;
    if (!snapshot && currentSettings.enableQuotaAlerts) return;
    const result = alertEngine.evaluate(snapshot, currentSettings, nowMs);
    if (result.emittedAlerts.length > 0) {
      for (const alert of result.emittedAlerts) {
        try {
          host.events?.emit?.(ALERT_EVENT_TOPIC, alert);
        } catch {}
      }
    }
    if (result.stateChanged || result.emittedAlerts.length > 0) {
      publishAlertsState(result.activeAlerts, nowMs);
      void writeAlertsState().catch(() => {});
    }
  }

  function buildBackoffSnapshot(nowMs, sourceOverride, localeOverride) {
    const targetLocale = resolveNodeLocale(localeOverride);
    const base = isValidQuotaSnapshot(latestSnapshot)
      ? (latestSnapshot.locale === targetLocale ? latestSnapshot : localizeQuotaSnapshot(latestSnapshot, targetLocale, nowMs))
      : buildModelQuotaSnapshot({ nowMs, locale: targetLocale });
    const next = {
      ...base,
      source: sourceOverride || base.source || (isCliActive() ? 'cli' : 'rpc'),
      backoff: formatBackoffPayload(backoffState, nowMs)
    };
    const consentMeta = getConsentMeta();
    if (consentMeta) next.cliConsent = consentMeta;
    return next;
  }

  function enterBackoff(errInfo, nowMs, sourceOverride) {
    const consecutiveHits = (backoffState ? backoffState.consecutiveHits : 0) + 1;
    const baseMs = errInfo.statusCode === 403 ? BASE_403_BACKOFF_MS : BASE_429_BACKOFF_MS;
    const computedBackoffMs = Math.min(MAX_BACKOFF_MS, baseMs * Math.pow(2, consecutiveHits - 1));
    const backoffMs = errInfo.retryAfterMs
      ? Math.min(MAX_RETRY_AFTER_MS, Math.max(computedBackoffMs, errInfo.retryAfterMs, currentSettings.pollIntervalMs))
      : computedBackoffMs;

    backoffState = {
      statusCode: errInfo.statusCode,
      reason: errInfo.reason,
      consecutiveHits,
      triggeredAt: nowMs,
      backoffUntilMs: nowMs + backoffMs,
      message: errInfo.message
    };

    const nextSnapshot = buildBackoffSnapshot(nowMs, sourceOverride);
    latestSnapshot = nextSnapshot;
    persistSnapshot(nextSnapshot);
    return nextSnapshot;
  }

  async function readStateSnapshot() {
    if (typeof host.state?.get !== 'function') return null;
    try {
      const raw = await Promise.resolve(host.state.get(STATE_KEY));
      const snap = unwrapStateValue(raw);
      return isValidQuotaSnapshot(snap) ? snap : null;
    } catch {
      return null;
    }
  }

  async function readStorageSnapshot() {
    if (typeof host.storage?.readJson !== 'function') return null;
    try {
      const res = await Promise.resolve(host.storage.readJson(STORAGE_SNAPSHOT_FILE, null));
      const snap = res && typeof res === 'object' && 'data' in res ? res.data : res;
      return isValidQuotaSnapshot(snap) ? snap : null;
    } catch {
      return null;
    }
  }

  function applyPassiveSnapshot(incoming, nowMs) {
    if (!isValidQuotaSnapshot(incoming) || incoming === latestSnapshot) return false;
    const incomingUpdatedAt = Number(incoming.updatedAt);
    const currentUpdatedAt = Number(latestSnapshot?.updatedAt ?? -Infinity);
    const incomingBackoffUntil = incoming.backoff?.active ? Number(incoming.backoff.backoffUntilMs || 0) : 0;
    const currentBackoffUntil = latestSnapshot?.backoff?.active ? Number(latestSnapshot.backoff.backoffUntilMs || 0) : 0;
    const incomingAccUpdatedAt = Number(incoming.accountsUpdatedAt || 0);
    const currentAccUpdatedAt = Number(latestSnapshot?.accountsUpdatedAt || 0);

    if (incomingUpdatedAt < currentUpdatedAt) return false;
    if (
      incomingUpdatedAt === currentUpdatedAt &&
      incomingBackoffUntil === currentBackoffUntil &&
      incomingAccUpdatedAt === currentAccUpdatedAt
    ) {
      return false;
    }

    latestSnapshot = incoming;
    if (incoming.source !== 'none' && incoming.source !== 'cached') {
      if (typeof incoming.activeAccountKey === 'string' && incoming.activeAccountKey.trim()) {
        latestSnapshotAccountKey = incoming.activeAccountKey.trim().toLowerCase();
      }
    } else {
      latestSnapshotAccountKey = '';
    }
    if (incoming.backoff?.active && incomingBackoffUntil > nowMs) {
      backoffState = toBackoffState(incoming.backoff, nowMs);
    } else if (incoming.backoff === null || incoming.backoff?.active === false) {
      backoffState = null;
    }
    return true;
  }

  // 冷启动被动水合（零主动 RPC）
  const initNowMs = getNowMs(options);
  if (typeof host.state?.get === 'function') {
    try {
      const rawLoc = await Promise.resolve(host.state.get(LOCALE_STATE_KEY));
      const initLoc = extractLocaleFromState(rawLoc);
      if (initLoc) cachedHostLocale = initLoc;
    } catch {}
  }
  const storedCycleState = await readCycleState();
  if (storedCycleState) {
    cycleTracker.importState(storedCycleState);
  }
  const storedAlertsState = await readAlertsState();
  if (storedAlertsState) {
    alertEngine.hydrate(storedAlertsState);
  }
  const storedConsentAt = await readConsentState();
  if (storedConsentAt) {
    if (currentSettings.quotaUsageEnabled) {
      cliConsentAt = storedConsentAt;
    } else {
      await writeConsentState(null);
    }
  }

  const storedAccountData = await readAccountSnapshotsStore();
  storedAccountStore = storedAccountData;
  await hydrateVaultState();
  await refreshDiscoveredProfiles();

  const initialPassive = (await readStateSnapshot()) || (await readStorageSnapshot());
  if (initialPassive) {
    latestSnapshot = cachedHostLocale && initialPassive.locale !== cachedHostLocale
      ? localizeQuotaSnapshot(initialPassive, cachedHostLocale, initNowMs)
      : initialPassive;
    if (typeof initialPassive.activeAccountKey === 'string' && initialPassive.activeAccountKey.trim()) {
      latestSnapshotAccountKey = initialPassive.activeAccountKey.trim().toLowerCase();
    } else if (latestSnapshot.source !== 'none' && latestSnapshot.source !== 'cached') {
      latestSnapshotAccountKey = resolveActiveAccountKey();
    }
    attachAccountsToSnapshot(latestSnapshot, initNowMs, cachedHostLocale);
    const restored = toBackoffState(initialPassive.backoff, initNowMs);
    if (restored && restored.backoffUntilMs > initNowMs) {
      backoffState = restored;
    }
  }
  if (alertEngine.getActiveAlerts().length > 0) {
    publishAlertsState(alertEngine.getActiveAlerts(), initNowMs);
  }

  const stopVaultSub = typeof host.state?.subscribe === 'function'
    ? await Promise.resolve(host.state.subscribe(VAULT_STATE_KEY, (raw) => {
        if (disposed) return;
        const prevActiveKey = resolveActiveAccountKey(vaultState);
        const nextVaultState = normalizeVaultState(raw);
        const nextActiveKey = resolveActiveAccountKey(nextVaultState);
        const switched = Boolean(prevActiveKey && nextActiveKey && prevActiveKey !== nextActiveKey);
        const nowMs = nowFn();

        // Archive existing live snapshot strictly under its own account key BEFORE switching active account
        if (isValidQuotaSnapshot(latestSnapshot) && latestSnapshot.source !== 'none' && latestSnapshot.source !== 'cached') {
          const ownerKey = latestSnapshotAccountKey || prevActiveKey || nextActiveKey;
          if (ownerKey && (!switched || ownerKey !== nextActiveKey)) {
            archiveActiveSnapshot(latestSnapshot, nowMs, ownerKey);
            if (!latestSnapshotAccountKey) {
              latestSnapshotAccountKey = ownerKey;
            }
          }
        }

        vaultState = nextVaultState;

        if (switched) {
          const targetLocale = resolveNodeLocale(latestSnapshot?.locale);
          const nextCached = nextActiveKey ? storedAccountStore.snapshots[nextActiveKey] : null;
          if (nextCached && Array.isArray(nextCached.pools) && nextCached.pools.length > 0) {
            const locCached = localizeQuotaSnapshot(nextCached, targetLocale, nowMs);
            latestSnapshot = {
              ...locCached,
              source: 'cached',
              stale: true,
              activeAccountKey: nextActiveKey,
              accountsUpdatedAt: nowMs
            };
          } else {
            const emptySnap = buildModelQuotaSnapshot({ nowMs, locale: targetLocale });
            emptySnap.source = 'none';
            emptySnap.activeAccountKey = nextActiveKey;
            emptySnap.accountsUpdatedAt = nowMs;
            latestSnapshot = emptySnap;
          }
          latestSnapshotAccountKey = '';
          attachAccountsToSnapshot(latestSnapshot, nowMs, targetLocale);
          try { host.state?.set?.(STATE_KEY, latestSnapshot); } catch {}
        } else if (isValidQuotaSnapshot(latestSnapshot)) {
          latestSnapshot = { ...latestSnapshot, accountsUpdatedAt: nowMs };
          attachAccountsToSnapshot(latestSnapshot, nowMs);
          try { host.state?.set?.(STATE_KEY, latestSnapshot); } catch {}
        }
      }))
    : () => {};

  const stopStateSub = typeof host.state?.subscribe === 'function'
    ? await Promise.resolve(host.state.subscribe(STATE_KEY, (raw) => {
        if (disposed) return;
        const incoming = unwrapStateValue(raw);
        applyPassiveSnapshot(incoming, Date.now());
      }))
    : () => {};

  const stopLocaleSub = typeof host.state?.subscribe === 'function'
    ? await Promise.resolve(host.state.subscribe(LOCALE_STATE_KEY, (raw) => {
        if (disposed) return;
        const nextLocale = extractLocaleFromState(raw);
        if (!nextLocale || nextLocale === cachedHostLocale) return;
        cachedHostLocale = nextLocale;
        if (isValidQuotaSnapshot(latestSnapshot) && latestSnapshot.locale !== nextLocale) {
          const nowMs = Date.now();
          const prevAccounts = Array.isArray(latestSnapshot.accounts) ? latestSnapshot.accounts : null;
          latestSnapshot = localizeQuotaSnapshot(latestSnapshot, nextLocale, nowMs);
          if (prevAccounts) {
            latestSnapshot.accounts = prevAccounts.map((acc) => localizeAccountEntry(acc, nextLocale, nowMs));
          }
          try { host.state?.set?.(STATE_KEY, latestSnapshot); } catch {}
        }
      }))
    : () => {};

  function ensureActiveBackoff(nowMs) {
    if (!backoffState && latestSnapshot?.backoff?.active) {
      const restored = toBackoffState(latestSnapshot.backoff, nowMs);
      if (restored && nowMs < restored.backoffUntilMs) {
        backoffState = restored;
      }
    }
    return Boolean(backoffState && nowMs < backoffState.backoffUntilMs);
  }

  function abortInflightCli() {
    if (activeCliAbortController) {
      try { activeCliAbortController.abort(); } catch {}
      activeCliAbortController = null;
    }
    if (inflightSource === 'cli') {
      inflightRefresh = null;
      inflightSource = null;
    }
  }

  function clearCliRuntimeState({ clearConsent = false } = {}) {
    abortInflightCli();
    cliSignInHold = false;
    cliSignInHoldMessage = '';
    clearCliCaches();
    if (clearConsent && cliConsentAt !== null) {
      cliConsentAt = null;
      void writeConsentState(null);
    }
    if (latestSnapshot?.source === 'cli') {
      latestSnapshot = null;
      latestSnapshotAccountKey = '';
      backoffState = null;
      lastPersistedSnapshotSig = '';
    }
  }

  async function readUltraSubTier() {
    try {
      const subRes = await host.services.call('subscription', 'getUltraSubTier', [], { optional: true });
      if (subRes?.ok && subRes.value) {
        return subRes.value;
      }
    } catch {}
    return null;
  }

  async function refreshViaCli(nowMs, opts = {}) {
    const activeLocale = resolveNodeLocale(opts.locale);
    if (cliSignInHold && !opts.force) {
      const held = buildModelQuotaSnapshot({ nowMs, locale: activeLocale });
      held.backoff = null;
      held.source = 'cli';
      held.cliConsent = getConsentMeta();
      held.cliStatus = {
        state: 'sign_in_required',
        holdPolling: true,
        failureKind: 'missing-credentials',
        message: cliSignInHoldMessage || 'Authentication required. Sign in with `agy` and refresh manually.'
      };
      return held;
    }
    if (opts.force) {
      cliSignInHold = false;
      cliSignInHoldMessage = '';
    }

    const controller = new AbortController();
    activeCliAbortController = controller;

    let cliRes;
    try {
      cliRes = await cliFetcher({
        signal: controller.signal,
        nowMs,
        spawnFn: options.spawnFn,
        env: options.cliEnv,
        proxyEnv: options.proxyEnv,
        platform: options.platform,
        command: options.cliCommand,
        runCommand: options.runCommand,
        resolveCommand: options.resolveCommand,
        resolveLoginShellPath: options.resolveLoginShellPath,
        runShellCommand: options.runShellCommand,
        statFn: options.statFn,
        accessFn: options.accessFn,
        timeoutMs: options.cliTimeoutMs,
        maxOutputBytes: options.cliMaxOutputBytes,
        unsupportedRuntimes: options.unsupportedRuntimes,
        versionCache: options.versionCache
      });
    } finally {
      if (activeCliAbortController === controller) {
        activeCliAbortController = null;
      }
    }

    if (disposed || controller.signal.aborted || !isCliActive()) {
      return isValidQuotaSnapshot(latestSnapshot)
        ? latestSnapshot
        : buildModelQuotaSnapshot({ nowMs, locale: activeLocale });
    }

    const ultraSubTier = await readUltraSubTier();
    const snapLocale = resolveNodeLocale(opts.locale);

    if (cliRes && cliRes.ok) {
      cliSignInHold = false;
      cliSignInHoldMessage = '';
      const snapshot = buildModelQuotaSnapshot({
        quotaSummaryRes: cliRes.quotaSummaryRes,
        ultraSubTier,
        nowMs,
        locale: snapLocale
      });
      snapshot.backoff = null;
      snapshot.source = 'cli';
      snapshot.cliConsent = getConsentMeta();
      snapshot.cliStatus = {
        state: 'ok',
        version: cliRes.version || null
      };
      const activeKey = resolveActiveAccountKey();
      snapshot.activeAccountKey = activeKey || null;
      latestSnapshotAccountKey = activeKey;
      applyLocalShareToSnapshot(snapshot, nowMs, { locale: snapLocale });
      archiveActiveSnapshot(snapshot, nowMs, activeKey);
      attachAccountsToSnapshot(snapshot, nowMs, snapLocale);
      backoffState = null;
      latestSnapshot = snapshot;
      await persistSnapshot(snapshot);
      return snapshot;
    }

    if (cliRes?.statusCode === 403 || cliRes?.statusCode === 429) {
      return enterBackoff({
        statusCode: cliRes.statusCode,
        reason: cliRes.statusCode === 429 ? 'RATE_LIMITED' : 'FORBIDDEN',
        retryAfterMs: null,
        message: String(cliRes.error || '').slice(0, 200)
      }, nowMs, 'cli');
    }

    if (cliRes?.signInHold) {
      cliSignInHold = true;
      cliSignInHoldMessage = String(cliRes.error || '');
      const snapshot = buildModelQuotaSnapshot({ ultraSubTier, nowMs, locale: snapLocale });
      snapshot.backoff = null;
      snapshot.source = 'cli';
      snapshot.cliConsent = getConsentMeta();
      snapshot.cliStatus = {
        state: 'sign_in_required',
        holdPolling: true,
        failureKind: cliRes.failureKind || 'missing-credentials',
        message: cliSignInHoldMessage
      };
      backoffState = null;
      latestSnapshot = snapshot;
      await persistSnapshot(snapshot);
      return snapshot;
    }

    const failureState = String(cliRes?.failureKind || 'error');
    const snapshot = buildModelQuotaSnapshot({ ultraSubTier, nowMs, locale: snapLocale });
    snapshot.backoff = null;
    snapshot.source = 'cli';
    snapshot.cliConsent = getConsentMeta();
    snapshot.cliStatus = {
      state: failureState,
      holdPolling: failureState === 'circuit-breaker',
      failureKind: failureState,
      version: cliRes?.version || null,
      message: String(cliRes?.error || 'Antigravity CLI /usage failed.')
    };
    backoffState = null;
    latestSnapshot = snapshot;
    await persistSnapshot(snapshot);
    return snapshot;
  }

  async function refreshViaRpc(nowMs, opts = {}) {
    let quotaSummaryRes = null;
    let userStatusRes = null;
    const rpcOpts = { timeoutMs: RPC_TIMEOUT_MS, retryOnTimeout: false };

    try {
      quotaSummaryRes = await /** @type {any} */ (host.rpc).call('RetrieveUserQuotaSummary', {}, rpcOpts);
    } catch (err) {
      const backoffErr = classifyRpcBackoffError(err);
      if (backoffErr) {
        return enterBackoff(backoffErr, nowMs, 'rpc');
      }
    }

    const hasGroups = Array.isArray(quotaSummaryRes?.groups) && quotaSummaryRes.groups.length > 0;
    if (!hasGroups) {
      try {
        userStatusRes = await /** @type {any} */ (host.rpc).call(
          'GetUserStatus',
          { metadata: { ideName: 'antigravity', extensionName: 'antigravity' } },
          rpcOpts
        );
      } catch (err) {
        const backoffErr = classifyRpcBackoffError(err);
        if (backoffErr) {
          return enterBackoff(backoffErr, nowMs, 'rpc');
        }
      }
    }

    // 软消费可选 subscription 服务补齐 Ultra 子档（缺失时安全降级）
    const ultraSubTier = await readUltraSubTier();
    const snapLocale = resolveNodeLocale(opts.locale);

    const snapshot = buildModelQuotaSnapshot({
      userStatusRes,
      quotaSummaryRes,
      ultraSubTier,
      nowMs,
      locale: snapLocale
    });
    snapshot.backoff = null;
    snapshot.source = 'rpc';
    const consentMeta = getConsentMeta();
    if (consentMeta) {
      snapshot.cliConsent = consentMeta;
    }
    const activeKey = resolveActiveAccountKey();
    snapshot.activeAccountKey = activeKey || null;
    latestSnapshotAccountKey = activeKey;
    applyLocalShareToSnapshot(snapshot, nowMs, { locale: snapLocale });
    archiveActiveSnapshot(snapshot, nowMs, activeKey);
    attachAccountsToSnapshot(snapshot, nowMs, snapLocale);
    backoffState = null;
    latestSnapshot = snapshot;
    await persistSnapshot(snapshot);
    return snapshot;
  }

  async function refreshQuota(opts = {}) {
    const nowMs = getNowMs(opts);
    if (ensureActiveBackoff(nowMs)) {
      return buildBackoffSnapshot(nowMs, undefined, opts.locale);
    }
    const useCli = !opts.forceRpc && isCliActive();
    const targetSource = useCli ? 'cli' : 'rpc';
    if (inflightRefresh && inflightSource === targetSource) {
      return inflightRefresh;
    }

    const run = (async () => {
      return useCli ? await refreshViaCli(nowMs, opts) : await refreshViaRpc(nowMs, opts);
    })();
    inflightRefresh = run;
    inflightSource = targetSource;

    try {
      return await run;
    } finally {
      if (inflightRefresh === run) {
        inflightRefresh = null;
        inflightSource = null;
      }
    }
  }

  const serviceMethods = {
    async getSnapshot(opts = {}) {
      const nowMs = getNowMs(opts);
      const targetLocale = resolveNodeLocale(opts.locale);
      if (ensureActiveBackoff(nowMs)) {
        return buildBackoffSnapshot(nowMs, undefined, targetLocale);
      }

      if (!opts.force) {
        const stateSnap = await readStateSnapshot();
        if (stateSnap) {
          applyPassiveSnapshot(stateSnap, nowMs);
          if (ensureActiveBackoff(nowMs)) {
            return buildBackoffSnapshot(nowMs, undefined, targetLocale);
          }
        }

        const expectedSource = isCliActive() ? 'cli' : 'rpc';
        const cacheWindowMs = getPassiveFreshWindowMs(currentSettings.pollIntervalMs, currentSettings.pollJitterPercent);
        if (
          isValidQuotaSnapshot(latestSnapshot) &&
          !latestSnapshot.backoff?.active &&
          (!latestSnapshot.source || latestSnapshot.source === expectedSource) &&
          nowMs >= Number(latestSnapshot.updatedAt) &&
          nowMs - Number(latestSnapshot.updatedAt) < cacheWindowMs
        ) {
          if (latestSnapshot.locale !== targetLocale) {
            const localized = localizeQuotaSnapshot(latestSnapshot, targetLocale, nowMs);
            if (!opts.locale) {
              latestSnapshot = localized;
            }
            return localized;
          }
          return latestSnapshot;
        }
      }

      const snap = await refreshQuota(opts);
      if (isValidQuotaSnapshot(snap) && snap.locale !== targetLocale) {
        const localized = localizeQuotaSnapshot(snap, targetLocale, nowMs);
        if (Array.isArray(snap.accounts)) {
          localized.accounts = snap.accounts.map((acc) => localizeAccountEntry(acc, targetLocale, nowMs));
        }
        return localized;
      }
      return snap;
    },
    async refresh(opts = {}) {
      const nowMs = getNowMs(opts);
      const targetLocale = resolveNodeLocale(opts.locale);
      if (ensureActiveBackoff(nowMs)) {
        return buildBackoffSnapshot(nowMs, undefined, targetLocale);
      }
      const snap = await refreshQuota(opts);
      if (isValidQuotaSnapshot(snap) && snap.locale !== targetLocale) {
        const localized = localizeQuotaSnapshot(snap, targetLocale, nowMs);
        if (Array.isArray(snap.accounts)) {
          localized.accounts = snap.accounts.map((acc) => localizeAccountEntry(acc, targetLocale, nowMs));
        }
        return localized;
      }
      return snap;
    },
    async getMobileSnapshot(opts = {}) {
      const nowMs = getNowMs(opts);
      const targetLocale = resolveNodeLocale(opts.locale);
      const rawSnap = await serviceMethods.getSnapshot(opts);
      const snap = isValidQuotaSnapshot(rawSnap) && rawSnap.locale !== targetLocale
        ? localizeQuotaSnapshot(rawSnap, targetLocale, nowMs)
        : rawSnap;
      const serializeBucket = (b) => {
        if (!b) return null;
        const frac = typeof b.remainingFraction === 'number' && Number.isFinite(b.remainingFraction)
          ? b.remainingFraction
          : null;
        return {
          remainingFraction: frac,
          remainingPercent: frac !== null ? Math.round(frac * 100) : null,
          percentText: b.percentText || '--',
          usedPercentText: b.usedPercentText || '--',
          countdownText: b.countdownText || '',
          resetTimeText: b.resetTimeText || ''
        };
      };
      const serializeModelQuota = (primary, windows) => {
        const fiveHour = serializeBucket(windows?.fiveHour || (primary?.windowKey === '5h' ? primary : null));
        const weekly = serializeBucket(windows?.weekly || (primary?.windowKey === 'weekly' ? primary : null));
        if (!primary && !fiveHour && !weekly) return null;
        const base = serializeBucket(primary || fiveHour || weekly);
        return {
          ...base,
          fiveHour,
          weekly
        };
      };
      const serializeAccounts = (rawAccounts) => {
        if (!Array.isArray(rawAccounts)) return [];
        return rawAccounts.map((acc) => ({
          accountId: acc.accountId || acc.id || null,
          email: acc.email || null,
          label: acc.label || acc.email || acc.accountId || null,
          tier: acc.tier || null,
          isActive: acc.isActive === true,
          source: acc.source || 'none',
          ...(acc.profileName ? { profileName: acc.profileName } : {}),
          ...(acc.unlinkedProfile ? { unlinkedProfile: true } : {}),
          updatedAt: acc.updatedAt ?? null,
          stale: acc.stale === true,
          resetPassed: acc.resetPassed === true,
          backoff: acc.backoff || null,
          gemini: serializeModelQuota(acc.gemini, acc.geminiWindows),
          claude: serializeModelQuota(acc.claude, acc.claudeWindows),
          poolsCount: Array.isArray(acc.pools) ? acc.pools.length : 0,
          pools: Array.isArray(acc.pools)
            ? acc.pools.map((p, idx) => ({
                id: p.id || `pool-${idx}`,
                title: p.title || p.name || `Pool ${idx + 1}`,
                tightestFraction: p.tightestFraction ?? null,
                tightestPercentText: p.tightestPercentText ?? null,
                fiveHourBucket: serializeBucket(p.fiveHourBucket),
                weeklyBucket: serializeBucket(p.weeklyBucket)
              }))
            : []
        }));
      };
      const mobileAccounts = serializeAccounts(snap.accounts);
      return {
        ultraSubTier: snap.ultraSubTier,
        quotaMultiplier: snap.quotaMultiplier,
        gemini: serializeModelQuota(snap.gemini, snap.geminiWindows),
        claude: serializeModelQuota(snap.claude, snap.claudeWindows),
        poolsCount: Array.isArray(snap.pools) ? snap.pools.length : 0,
        updatedAt: snap.updatedAt,
        backoff: snap.backoff || null,
        ...(mobileAccounts.length > 0 ? { accounts: mobileAccounts } : {})
      };
    },
    async getCliStatus() {
      return {
        ok: true,
        enabled: currentSettings.quotaUsageEnabled,
        consented: Boolean(cliConsentAt),
        pending: Boolean(currentSettings.quotaUsageEnabled && !cliConsentAt),
        consentedAt: cliConsentAt || null,
        signInHold: cliSignInHold,
        inflight: Boolean(inflightRefresh),
        inflightSource,
        source: latestSnapshot?.source || (isCliActive() ? 'cli' : 'rpc'),
        cliStatus: latestSnapshot?.cliStatus || null
      };
    },
    async getAlerts() {
      return {
        ok: true,
        alerts: alertEngine.getActiveAlerts()
      };
    },
    async dismissAlert(idOrBody) {
      const id = typeof idOrBody === 'string'
        ? idOrBody.trim()
        : String(idOrBody?.id || idOrBody?.alertId || '').trim();
      const res = alertEngine.dismissAlert(id);
      if (res.dismissed) {
        publishAlertsState(res.activeAlerts, nowFn());
        await writeAlertsState();
      }
      return { ok: true, ...res };
    }
  };

  async function handleCliConsentRoute(body = {}) {
    const action = String(body?.action || 'status').toLowerCase();
    const nowMs = getNowMs(body);

    if (action === 'accept') {
      cliConsentAt = nowMs;
      cliSignInHold = false;
      cliSignInHoldMessage = '';
      await writeConsentState(cliConsentAt);
      syncLowFreqRefreshTimer();
      const snapshot = isCliActive()
        ? await refreshQuota({ nowMs, force: true })
        : null;
      return {
        ok: true,
        enabled: currentSettings.quotaUsageEnabled,
        consented: true,
        pending: false,
        consentedAt: cliConsentAt,
        ...(snapshot ? { snapshot } : {})
      };
    }

    if (action === 'decline') {
      clearCliRuntimeState({ clearConsent: true });
      syncLowFreqRefreshTimer();
      const snapshot = await refreshQuota({ nowMs, force: true, forceRpc: true });
      return {
        ok: true,
        enabled: currentSettings.quotaUsageEnabled,
        consented: false,
        pending: false,
        consentedAt: null,
        snapshot
      };
    }

    return {
      ok: true,
      enabled: currentSettings.quotaUsageEnabled,
      consented: Boolean(cliConsentAt),
      pending: Boolean(currentSettings.quotaUsageEnabled && !cliConsentAt),
      consentedAt: cliConsentAt || null,
      signInHold: cliSignInHold
    };
  }

  function clearLowFreqRefreshTimer() {
    if (lowFreqRefreshTimer !== null) {
      clearInterval(lowFreqRefreshTimer);
      lowFreqRefreshTimer = null;
    }
  }

  function syncLowFreqRefreshTimer() {
    clearLowFreqRefreshTimer();
    if (disposed) return;
    if (!currentSettings.showAllVaultAccounts || currentSettings.inactiveAccountRefreshMode !== 'low_freq' || !isCliActive()) {
      return;
    }
    lowFreqRefreshTimer = setInterval(() => {
      if (disposed) {
        clearLowFreqRefreshTimer();
        return;
      }
      if (!currentSettings.showAllVaultAccounts || currentSettings.inactiveAccountRefreshMode !== 'low_freq' || !isCliActive()) {
        clearLowFreqRefreshTimer();
        return;
      }
      void refreshInactiveProfiles({ force: false, trigger: 'low_freq', nowMs: nowFn() }).catch(() => {});
    }, lowFreqIntervalMs);
    if (typeof lowFreqRefreshTimer.unref === 'function') {
      lowFreqRefreshTimer.unref();
    }
  }

  const stopSettingsSub = typeof host.settings?.onChange === 'function'
    ? host.settings.onChange((nextValues) => {
        const prevEnabled = currentSettings.quotaUsageEnabled;
        const prevShowAll = currentSettings.showAllVaultAccounts;
        const prevProfileRoots = currentSettings.cliProfileRoots;
        const prevInactiveMode = currentSettings.inactiveAccountRefreshMode;
        currentSettings = normalizeQuotaSettings(nextValues);

        if (
          prevEnabled !== currentSettings.quotaUsageEnabled ||
          prevShowAll !== currentSettings.showAllVaultAccounts ||
          prevInactiveMode !== currentSettings.inactiveAccountRefreshMode
        ) {
          syncLowFreqRefreshTimer();
        }

        if (
          prevShowAll !== currentSettings.showAllVaultAccounts ||
          prevProfileRoots !== currentSettings.cliProfileRoots
        ) {
          void (async () => {
            if (prevProfileRoots !== currentSettings.cliProfileRoots) {
              await refreshDiscoveredProfiles();
            }
            if (!disposed && isValidQuotaSnapshot(latestSnapshot)) {
              const changeNowMs = nowFn();
              latestSnapshot = { ...latestSnapshot, accountsUpdatedAt: changeNowMs };
              attachAccountsToSnapshot(latestSnapshot, changeNowMs);
              try { host.state?.set?.(STATE_KEY, latestSnapshot); } catch {}
            }
          })().catch(() => {});
        }

        if (!currentSettings.quotaUsageEnabled) {
          if (prevEnabled || cliConsentAt !== null || activeCliAbortController || cliSignInHold || latestSnapshot?.source === 'cli') {
            clearCliRuntimeState({ clearConsent: true });
          }
          return;
        }

        if (!prevEnabled && currentSettings.quotaUsageEnabled && !cliConsentAt && isValidQuotaSnapshot(latestSnapshot)) {
          latestSnapshot = {
            ...latestSnapshot,
            cliConsent: getConsentMeta()
          };
          try { host.state?.set?.(STATE_KEY, latestSnapshot); } catch {}
        }

        if (isValidQuotaSnapshot(latestSnapshot)) {
          evaluateAlertsForSnapshot(latestSnapshot, nowFn());
        } else if (!currentSettings.enableQuotaAlerts) {
          evaluateAlertsForSnapshot(null, nowFn());
        }
      })
    : () => {};

  async function handleCycleCalibrateRoute(body = {}) {
    const nowMs = getNowMs(body);
    const poolId = String(body?.poolId || '').trim();
    if (!poolId) {
      return { ok: false, error: 'poolId is required' };
    }
    const mode = body?.mode === 'solo' ? 'solo' : 'manual';
    const updated = cycleTracker.calibrate(poolId, body?.targetPercent, {
      accountKey: body?.accountKey || 'default',
      mode,
      nowMs
    });
    if (!updated) {
      return { ok: false, error: 'Cycle record not found for poolId' };
    }
    await writeCycleState();
    const summary = cycleTracker.getSummary({
      accountKey: body?.accountKey || 'default',
      alertThreshold: currentSettings.localShareAlertThreshold,
      weights: currentSettings.localShareWeights
    });
    if (isValidQuotaSnapshot(latestSnapshot) && currentSettings.enableLocalQuotaShare) {
      latestSnapshot = { ...latestSnapshot, localShare: summary };
      await persistSnapshot(latestSnapshot);
    }
    return { ok: true, localShare: summary };
  }

  async function handleCycleResetRoute(body = {}) {
    const nowMs = getNowMs(body);
    const poolId = String(body?.poolId || '').trim();
    if (!poolId) {
      return { ok: false, error: 'poolId is required' };
    }
    const reset = cycleTracker.resetCycle(poolId, {
      accountKey: body?.accountKey || 'default',
      nowMs
    });
    if (!reset) {
      return { ok: false, error: 'Cycle record not found for poolId' };
    }
    await writeCycleState();
    const summary = cycleTracker.getSummary({
      accountKey: body?.accountKey || 'default',
      alertThreshold: currentSettings.localShareAlertThreshold,
      weights: currentSettings.localShareWeights
    });
    if (isValidQuotaSnapshot(latestSnapshot) && currentSettings.enableLocalQuotaShare) {
      latestSnapshot = { ...latestSnapshot, localShare: summary };
      await persistSnapshot(latestSnapshot);
    }
    return { ok: true, localShare: summary };
  }

  async function handleCycleActivityRoute(body = {}) {
    const nowMs = getNowMs(body);
    if (body?.isRemoteSsh === true || !currentSettings.enableLocalQuotaShare) {
      return { ok: true, ignored: true };
    }
    const ts = cycleTracker.recordLocalActivity({
      nowMs,
      tokens: body?.tokens || null,
      weights: currentSettings.localShareWeights
    });
    await writeCycleState();
    return { ok: true, lastLocalActivityAt: ts };
  }

  async function refreshInactiveProfiles(opts = {}) {
    if (inflightAccountsRefresh && !opts.accountId) {
      return inflightAccountsRefresh;
    }
    const nowMs = getNowMs(opts);
    const targetLocale = resolveNodeLocale(opts.locale);
    const run = (async () => {
      await hydrateVaultState();
      const profiles = await refreshDiscoveredProfiles();
      const activeKey = resolveActiveAccountKey();

      // Enforce CLI data source toggle & explicit user consent before spawning any isolated profile subprocess
      const cliAllowed = isCliActive();
      const candidateProfiles = cliAllowed ? profiles.filter((p) => p.hasCredentials) : [];
      const targets = candidateProfiles.filter((prof) => {
        if (opts.accountId) {
          const targetId = String(opts.accountId).trim().toLowerCase();
          const boundAccount = Object.entries(storedAccountStore.bindings).find(([, pName]) => pName === prof.name)?.[0];
          return (
            `profile:${prof.name.toLowerCase()}` === targetId ||
            prof.name.toLowerCase() === targetId ||
            prof.inferredEmail === targetId ||
            boundAccount === targetId
          );
        }
        // Skip active account's matched profile if active account is already using RPC
        if (activeKey && (prof.inferredEmail === activeKey || storedAccountStore.bindings[activeKey] === prof.name)) {
          return false;
        }
        return true;
      });

      await runWithConcurrency(targets, MAX_PROFILE_FETCH_CONCURRENCY, async (prof) => {
        if (disposed) return;
        const existingBackoff = profileBackoffs.get(prof.name);
        if (existingBackoff && nowMs < existingBackoff.backoffUntilMs && !opts.force) {
          return;
        }
        const existingLive = profileResults.get(prof.name);
        if (
          !opts.force &&
          existingLive?.ok &&
          Number.isFinite(Number(existingLive.updatedAt)) &&
          nowMs >= Number(existingLive.updatedAt) &&
          nowMs - Number(existingLive.updatedAt) < INACTIVE_PROFILE_STALE_MS
        ) {
          return;
        }
        const res = await cliFetcher({
          profileHome: prof.path,
          nowMs,
          spawnFn: options.spawnFn,
          env: options.cliEnv,
          proxyEnv: options.proxyEnv,
          platform: options.platform,
          command: options.cliCommand,
          runCommand: options.runCommand,
          resolveCommand: options.resolveCommand,
          resolveLoginShellPath: options.resolveLoginShellPath,
          runShellCommand: options.runShellCommand,
          statFn: options.statFn,
          accessFn: options.accessFn,
          timeoutMs: options.cliTimeoutMs,
          maxOutputBytes: options.cliMaxOutputBytes,
          unsupportedRuntimes: options.unsupportedRuntimes,
          versionCache: options.versionCache
        });

        if (res && res.ok) {
          profileBackoffs.delete(prof.name);
          const fetchTime = getNowMs(opts);
          profileResults.set(prof.name, {
            ok: true,
            quotaSummaryRes: res.quotaSummaryRes,
            updatedAt: fetchTime
          });
          const built = buildModelQuotaSnapshot({
            quotaSummaryRes: res.quotaSummaryRes,
            nowMs: fetchTime,
            locale: targetLocale
          });
          const profKey = prof.inferredEmail || `profile:${prof.name.toLowerCase()}`;
          storedAccountStore.snapshots[profKey] = sanitizeArchiveSnapshot(built);
          for (const [accKey, boundName] of Object.entries(storedAccountStore.bindings)) {
            if (boundName === prof.name) {
              storedAccountStore.snapshots[accKey] = sanitizeArchiveSnapshot(built);
            }
          }
        } else if (res?.statusCode === 403 || res?.statusCode === 429) {
          const prev = profileBackoffs.get(prof.name);
          const consecutiveHits = (prev ? prev.consecutiveHits : 0) + 1;
          const baseMs = res.statusCode === 403 ? BASE_403_BACKOFF_MS : BASE_429_BACKOFF_MS;
          const backoffMs = Math.min(MAX_BACKOFF_MS, baseMs * Math.pow(2, consecutiveHits - 1));
          profileBackoffs.set(prof.name, {
            statusCode: res.statusCode,
            reason: res.statusCode === 429 ? 'RATE_LIMITED' : 'FORBIDDEN',
            consecutiveHits,
            triggeredAt: nowMs,
            backoffUntilMs: nowMs + backoffMs,
            message: String(res.error || '').slice(0, 200)
          });
        }
      });

      await writeAccountSnapshotsStore();
      if (!isValidQuotaSnapshot(latestSnapshot)) {
        latestSnapshot = buildModelQuotaSnapshot({ nowMs, locale: targetLocale });
        latestSnapshot.source = 'none';
      } else {
        latestSnapshot = { ...latestSnapshot };
      }
      latestSnapshot.accountsUpdatedAt = nowMs;
      attachAccountsToSnapshot(latestSnapshot, nowMs, targetLocale);
      await persistSnapshot(latestSnapshot);
      return {
        ok: true,
        ...(cliAllowed ? {} : { skippedCli: true, cliConsent: getConsentMeta() }),
        accounts: latestSnapshot.accounts || [],
        snapshot: latestSnapshot
      };
    })();

    if (!opts.accountId) {
      inflightAccountsRefresh = run;
    }
    try {
      return await run;
    } finally {
      if (inflightAccountsRefresh === run) {
        inflightAccountsRefresh = null;
      }
    }
  }

  async function handleBindProfileRoute(body = {}) {
    const nowMs = getNowMs(body);
    const accountId = String(body?.accountId || '').trim().toLowerCase();
    if (!accountId) {
      return { ok: false, error: 'accountId is required' };
    }
    const profileName = typeof body?.profileName === 'string' ? body.profileName.trim() : '';
    if (profileName) {
      storedAccountStore.bindings[accountId] = profileName;
    } else {
      delete storedAccountStore.bindings[accountId];
    }
    await writeAccountSnapshotsStore();
    await refreshDiscoveredProfiles();
    if (isValidQuotaSnapshot(latestSnapshot)) {
      latestSnapshot = { ...latestSnapshot, accountsUpdatedAt: nowMs };
      attachAccountsToSnapshot(latestSnapshot, nowMs);
      await persistSnapshot(latestSnapshot);
    }
    return {
      ok: true,
      bindings: { ...storedAccountStore.bindings },
      accounts: latestSnapshot?.accounts || []
    };
  }

  const stopSvc = host.services.provide('quota', serviceMethods, { realm: 'node', version: '1.0.0' });
  const stopSnapRoute = await host.bridge.registerRoute('/snapshot', async (body) => await serviceMethods.getSnapshot(body || {}));
  const stopRefreshRoute = await host.bridge.registerRoute('/refresh', async (body) => await serviceMethods.refresh(body || {}));
  const stopConsentRoute = await host.bridge.registerRoute('/cli-consent', async (body) => await handleCliConsentRoute(body || {}));
  const stopRefreshAccountsRoute = await host.bridge.registerRoute('/refresh-accounts', async (body) => await refreshInactiveProfiles(body || {}));
  const stopBindProfileRoute = await host.bridge.registerRoute('/bind-profile', async (body) => await handleBindProfileRoute(body || {}));
  const stopProfilesRoute = await host.bridge.registerRoute('/profiles', async () => {
    const profiles = await refreshDiscoveredProfiles();
    return {
      ok: true,
      profiles: profiles.map((p) => ({
        name: p.name,
        hasCredentials: p.hasCredentials,
        inferredEmail: p.inferredEmail
      }))
    };
  });
  const stopCycleStatusRoute = await host.bridge.registerRoute('/cycle-status', async (/** @type {any} */ body) => ({
    ok: true,
    localShare: cycleTracker.getSummary({
      accountKey: body?.accountKey || 'default',
      alertThreshold: currentSettings.localShareAlertThreshold,
      weights: currentSettings.localShareWeights
    })
  }));
  const stopCycleCalibrateRoute = await host.bridge.registerRoute('/cycle-calibrate', async (body) => await handleCycleCalibrateRoute(body || {}));
  const stopCycleResetRoute = await host.bridge.registerRoute('/cycle-reset', async (body) => await handleCycleResetRoute(body || {}));
  const stopCycleActivityRoute = await host.bridge.registerRoute('/cycle-activity', async (body) => await handleCycleActivityRoute(body || {}));
  const stopAlertsRoute = await host.bridge.registerRoute('/alerts', async () => ({
    ok: true,
    alerts: alertEngine.getActiveAlerts()
  }));
  const stopAlertsDismissRoute = await host.bridge.registerRoute('/alerts/dismiss', async (/** @type {any} */ body) => (
    await serviceMethods.dismissAlert(body)
  ));
  const stopBrowseCliProfileRootCmd = typeof host.commands?.register === 'function'
    ? host.commands.register('quota.browse-cli-profile-root', async (/** @type {any} */ opts = {}) => {
      const rawOpts = opts && typeof opts === 'object' ? opts : {};
      return await browseCliProfileRoot({
        ...rawOpts,
        existingRoots: rawOpts.values?.cliProfileRoots ?? currentSettings.cliProfileRoots
      });
    })
    : () => {};

  syncLowFreqRefreshTimer();

  disposers.push(
    () => {
      disposed = true;
      clearLowFreqRefreshTimer();
      abortInflightCli();
    },
    stopStateSub,
    stopVaultSub,
    stopLocaleSub,
    stopSettingsSub,
    stopSvc,
    stopSnapRoute,
    stopRefreshRoute,
    stopConsentRoute,
    stopRefreshAccountsRoute,
    stopBindProfileRoute,
    stopProfilesRoute,
    stopCycleStatusRoute,
    stopCycleCalibrateRoute,
    stopCycleResetRoute,
    stopCycleActivityRoute,
    stopAlertsRoute,
    stopAlertsDismissRoute,
    stopBrowseCliProfileRootCmd
  );
}

async function deactivate() {
  for (const fn of disposers) {
    try { if (typeof fn === 'function') fn(); } catch {}
  }
  disposers = [];
}

module.exports = {
  MIN_POLL_INTERVAL_MS,
  DEFAULT_POLL_INTERVAL_MS,
  MAX_POLL_INTERVAL_MS,
  MIN_POLL_JITTER_PERCENT,
  DEFAULT_POLL_JITTER_PERCENT,
  MAX_POLL_JITTER_PERCENT,
  LOW_FREQ_INACTIVE_REFRESH_MS,
  normalizePollJitterPercent,
  normalizeQuotaSettings,
  classifyRpcBackoffError,
  getPassiveFreshWindowMs,
  browseCliProfileRoot,
  mergeCommaSeparatedRoot,
  activate,
  deactivate
};
