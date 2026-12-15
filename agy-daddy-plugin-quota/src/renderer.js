'use strict';

const {
  formatQuotaPercentText,
  formatQuotaDisplayPercent,
  formatQuotaResetMeta,
  getLocalizedPoolTitle,
  isLocalizedUnknownText,
  reLocalizeCountdownText,
  inferWindowMeta,
  resolveTopbarCountdowns,
  getQuotaAccentToken,
  DEFAULT_CAPSULE_COLOR_RULES,
  evaluateCapsuleColorRules
} = require('./quota-engine');
const {
  normalizeHiddenModels,
  createModelVisibilityManager
} = require('./model-visibility');
const {
  EFFORT_LEVELS,
  serializeModelShortcuts,
  createModelSwitcher
} = require('./model-switcher');
const {
  normalizeShareAlertThreshold,
  formatShareWeights,
  formatShareCopyText
} = require('./quota-cycle');
const {
  createSidebarQuotaCard
} = require('./sidebar-quota-card');
const {
  getLocaleDict,
  normalizeQuotaLocale,
  extractLocaleFromState,
  t
} = require('./quota-i18n');

const MIN_POLL_INTERVAL_MS = 30000;
const DEFAULT_POLL_INTERVAL_MS = 60000;
const MAX_POLL_INTERVAL_MS = 3600000;
const MIN_POLL_JITTER_PERCENT = 0;
const DEFAULT_POLL_JITTER_PERCENT = 20;
const MAX_POLL_JITTER_PERCENT = 50;
const IDLE_TIMEOUT_MS = 180000;
const INACTIVE_ON_OPEN_COOLDOWN_MS = 60000;
const STATE_KEY_SNAPSHOT = 'state:quota.snapshot@1';
const ACTIVITY_THROTTLE_MS = 1000;
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'mousedown', 'wheel', 'touchstart', 'focus'];

let disposers = [];

function normalizePollIntervalMs(val) {
  if (val === undefined || val === null || val === '' || typeof val === 'boolean') return DEFAULT_POLL_INTERVAL_MS;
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

function computeNextPollDelayMs(pollIntervalMs, pollJitterPercent = DEFAULT_POLL_JITTER_PERCENT, randomFn = Math.random) {
  const base = normalizePollIntervalMs(pollIntervalMs);
  const jitterPct = normalizePollJitterPercent(pollJitterPercent);
  if (jitterPct <= 0) return base;
  const rawRand = typeof randomFn === 'function' ? Number(randomFn()) : Math.random();
  const r = Number.isFinite(rawRand) ? Math.max(0, Math.min(1, rawRand)) : 0.5;
  const offset = Math.round(base * (jitterPct / 100) * (r * 2 - 1));
  return Math.min(MAX_POLL_INTERVAL_MS, Math.max(MIN_POLL_INTERVAL_MS, base + offset));
}

function getPassiveFreshWindowMs(pollIntervalMs, pollJitterPercent = 0) {
  const interval = normalizePollIntervalMs(pollIntervalMs);
  const jitterPct = pollJitterPercent === undefined ? 0 : normalizePollJitterPercent(pollJitterPercent);
  const minExpectedDelay = Math.max(MIN_POLL_INTERVAL_MS, Math.floor(interval * (1 - jitterPct / 100)));
  return Math.max(25000, Math.floor(minExpectedDelay * 0.9));
}

function isDocumentHidden(docRef) {
  if (!docRef) return false;
  if (docRef.visibilityState === 'hidden') return true;
  if (docRef.visibilityState === 'visible') return false;
  return Boolean(docRef.hidden);
}

function unwrapStateSnapshot(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const snap = 'value' in raw ? raw.value : raw;
  return snap && typeof snap === 'object' ? snap : null;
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

function isSnapshotBackoffActive(snap, nowMs) {
  return Boolean(snap?.backoff?.active && Number(snap.backoff.backoffUntilMs) > nowMs);
}

function isSnapshotFresh(snap, nowMs, pollIntervalMs, pollJitterPercent = 0) {
  if (!isValidQuotaSnapshot(snap) || snap.backoff?.active) return false;
  const ageMs = nowMs - Number(snap.updatedAt);
  return ageMs >= 0 && ageMs < getPassiveFreshWindowMs(pollIntervalMs, pollJitterPercent);
}

function isSameSnapshotState(a, b) {
  if (!a || !b) return false;
  const aAccLen = Array.isArray(a.accounts) ? a.accounts.length : 0;
  const bAccLen = Array.isArray(b.accounts) ? b.accounts.length : 0;
  return (
    Number(a.updatedAt) === Number(b.updatedAt) &&
    Number(a.accountsUpdatedAt || 0) === Number(b.accountsUpdatedAt || 0) &&
    aAccLen === bAccLen &&
    Boolean(a.backoff?.active) === Boolean(b.backoff?.active) &&
    Number(a.backoff?.backoffUntilMs || 0) === Number(b.backoff?.backoffUntilMs || 0) &&
    Number(a.backoff?.triggeredAt || 0) === Number(b.backoff?.triggeredAt || 0) &&
    Number(a.backoff?.statusCode || 0) === Number(b.backoff?.statusCode || 0) &&
    (a.ultraSubTier || null) === (b.ultraSubTier || null) &&
    (a.source || 'rpc') === (b.source || 'rpc') &&
    (a.cliStatus?.state || '') === (b.cliStatus?.state || '') &&
    Boolean(a.cliStatus?.holdPolling) === Boolean(b.cliStatus?.holdPolling) &&
    Boolean(a.cliConsent?.pending) === Boolean(b.cliConsent?.pending)
  );
}

function formatRelativeUpdatedTime(updatedAt, locale = 'zh-CN', nowMs = Date.now()) {
  const ts = Number(updatedAt);
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const diffMs = Math.max(0, Number(nowMs) - ts);
  const totalSec = Math.floor(diffMs / 1000);
  const targetLocale = normalizeQuotaLocale(locale, 'en');
  if (typeof Intl !== 'undefined' && typeof Intl.RelativeTimeFormat === 'function') {
    try {
      const rtf = new Intl.RelativeTimeFormat(targetLocale, { numeric: 'auto', style: 'short' });
      if (totalSec < 30) return rtf.format(0, 'second');
      if (totalSec < 60) return rtf.format(-totalSec, 'second');
      const mins = Math.floor(totalSec / 60);
      if (mins < 60) return rtf.format(-mins, 'minute');
      const hours = Math.floor(mins / 60);
      if (hours < 24) return rtf.format(-hours, 'hour');
      const days = Math.floor(hours / 24);
      return rtf.format(-days, 'day');
    } catch {}
  }
  const d = new Date(ts);
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function isOlderSnapshot(candidate, current) {
  if (!current) return false;
  const candTs = Math.max(Number(candidate.updatedAt || 0), Number(candidate.backoff?.triggeredAt || 0));
  const curTs = Math.max(Number(current.updatedAt || 0), Number(current.backoff?.triggeredAt || 0));
  return candTs < curTs;
}

function formatBackoffChipText(backoff, nowMs, locale = 'zh-CN') {
  const statusCode = Number(backoff?.statusCode || 429);
  const untilMs = Number(backoff?.backoffUntilMs);
  const hasUntil = Number.isFinite(untilMs) && untilMs > 0;
  const rawRemainMs = hasUntil ? untilMs - nowMs : Number(backoff?.retryAfterMs || 0);
  const mins = Math.max(1, Math.ceil(Math.max(0, rawRemainMs) / 60000));
  return t(locale, 'panel.rateLimited', { code: statusCode, mins });
}

/** @param {{ document?: Document | null; window?: Window | null; hostDom?: any; isRemoteSsh?: boolean }} [opts] */
function detectRemoteSshEnvironment({ document: doc = null, window: win = null, hostDom = null, isRemoteSsh } = {}) {
  if (typeof isRemoteSsh === 'boolean') return isRemoteSsh;
  try {
    if (typeof hostDom?.isRemoteWindow === 'function' && hostDom.isRemoteWindow()) {
      return true;
    }
  } catch {}
  try {
    const href = String(win?.location?.href || '');
    if (/vscode-remote:\/\/ssh-remote/i.test(href)) return true;
  } catch {}
  try {
    const title = String(doc?.title || '');
    if (/\[SSH[:\s]/i.test(title)) return true;
  } catch {}
  try {
    const remoteEl = doc?.querySelector?.('[data-testid="remote-indicator"], [aria-label*="SSH:"], [aria-label*="ssh-remote"]');
    if (remoteEl) return true;
  } catch {}
  return false;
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
  const validLocations = ['topbar', 'sidebar-bottom', 'both'];
  const quotaDisplayLocation = validLocations.includes(src.quotaDisplayLocation) ? src.quotaDisplayLocation : 'topbar';
  const capsuleColorRules = Array.isArray(src.capsuleColorRules)
    ? src.capsuleColorRules.map((v) => String(v))
    : [...DEFAULT_CAPSULE_COLOR_RULES];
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
    localShareAlertThreshold: normalizeShareAlertThreshold(src.localShareAlertThreshold),
    localShareWeights: formatShareWeights(src.localShareWeights),
    showAllVaultAccounts: src.showAllVaultAccounts !== false,
    cliProfileRoots: typeof src.cliProfileRoots === 'string' && src.cliProfileRoots.trim()
      ? src.cliProfileRoots.trim()
      : '~/.agy-profiles',
    inactiveAccountRefreshMode: ['manual', 'on_open', 'low_freq'].includes(src.inactiveAccountRefreshMode)
      ? src.inactiveAccountRefreshMode
      : 'on_open'
  };
}

function formatPoolStatText(bucket, displayMode = 'remaining', locale = 'zh-CN') {
  if (!bucket) return '--';
  if (typeof bucket.remainingFraction === 'number' && Number.isFinite(bucket.remainingFraction)) {
    return formatQuotaDisplayPercent(bucket.remainingFraction, displayMode, locale);
  }
  if (displayMode === 'used' && typeof bucket.usedFraction === 'number' && Number.isFinite(bucket.usedFraction)) {
    return formatQuotaPercentText(bucket.usedFraction, locale);
  }
  if (
    Object.prototype.hasOwnProperty.call(bucket, 'remainingFraction') ||
    Object.prototype.hasOwnProperty.call(bucket, 'fractionSource')
  ) {
    return formatQuotaDisplayPercent(null, displayMode, locale);
  }
  const rawText = (displayMode === 'used' && bucket.usedPercentText)
    ? bucket.usedPercentText
    : bucket.percentText;
  if (!rawText) return '--';
  if (isLocalizedUnknownText(rawText)) {
    return t(locale, 'quota.unknown', 'Unknown');
  }
  return rawText;
}

function formatBucketCountdown(bucket, locale = 'zh-CN', nowMs = Date.now()) {
  if (!bucket || typeof bucket !== 'object') return '';
  if (bucket.hasResetTime === false) return '';
  const hasResetIso = typeof bucket.resetTimeIso === 'string' && bucket.resetTimeIso.trim().length > 0;
  const hasResetAtMs = typeof bucket.resetAtMs === 'number' && Number.isFinite(bucket.resetAtMs) && bucket.resetAtMs > 0;
  if (hasResetIso || hasResetAtMs) {
    const meta = formatQuotaResetMeta(hasResetIso ? bucket.resetTimeIso : bucket.resetAtMs, nowMs, locale);
    if (meta.countdownText) return meta.countdownText;
  }
  if (bucket.isResetPassed) {
    return t(locale, 'quota.resetPassed', 'Reset passed (pending)');
  }
  if (typeof bucket.countdownMs === 'number' && Number.isFinite(bucket.countdownMs)) {
    if (bucket.countdownMs <= 0) {
      return t(locale, 'quota.resetPassed', 'Reset passed (pending)');
    }
    const meta = formatQuotaResetMeta(nowMs + bucket.countdownMs, nowMs, locale);
    if (meta.countdownText) return meta.countdownText;
  }
  if (typeof bucket.countdownText === 'string' && bucket.countdownText.trim()) {
    return reLocalizeCountdownText(bucket.countdownText, locale);
  }
  return '';
}

/** @param {any} snapshot @param {boolean | Record<string, any> | null} [optionsOrShowCountdown] */
function formatQuotaBadgeText(snapshot, optionsOrShowCountdown = true) {
  const loc = (optionsOrShowCountdown && typeof optionsOrShowCountdown === 'object' && optionsOrShowCountdown.locale) || 'zh-CN';
  if (!snapshot) {
    return t(loc, 'unit.loading', '额度 --');
  }
  let countdownMode = 'both';
  let displayMode = 'remaining';
  if (typeof optionsOrShowCountdown === 'boolean') {
    countdownMode = optionsOrShowCountdown ? 'both' : 'off';
  } else if (optionsOrShowCountdown && typeof optionsOrShowCountdown === 'object') {
    const validModes = ['off', '5h', 'weekly', 'both'];
    if (validModes.includes(optionsOrShowCountdown.topbarCountdownMode)) {
      countdownMode = optionsOrShowCountdown.topbarCountdownMode;
    } else if (validModes.includes(optionsOrShowCountdown.countdownMode)) {
      countdownMode = optionsOrShowCountdown.countdownMode;
    } else if (optionsOrShowCountdown.showCountdownInTopbar === false) {
      countdownMode = 'off';
    }
    if (optionsOrShowCountdown.quotaDisplayMode === 'used' || optionsOrShowCountdown.displayMode === 'used') {
      displayMode = 'used';
    }
  }

  const g = snapshot.gemini ? `G:${formatPoolStatText(snapshot.gemini, displayMode, loc)}` : 'G:--';
  const c = snapshot.claude ? `C:${formatPoolStatText(snapshot.claude, displayMode, loc)}` : 'C:--';

  let cd = '';
  if (countdownMode !== 'off') {
    const badgeNowMs = (optionsOrShowCountdown && typeof optionsOrShowCountdown === 'object' && Number.isFinite(Number(optionsOrShowCountdown.nowMs)))
      ? Number(optionsOrShowCountdown.nowMs)
      : Date.now();
    const { fiveHour, weekly } = resolveTopbarCountdowns(snapshot);
    const parts = [];
    const fiveCd = formatBucketCountdown(fiveHour, loc, badgeNowMs);
    const weekCd = formatBucketCountdown(weekly, loc, badgeNowMs);
    if ((countdownMode === '5h' || countdownMode === 'both') && fiveCd) {
      parts.push(`5H:${fiveCd}`);
    }
    if ((countdownMode === 'weekly' || countdownMode === 'both') && weekCd) {
      parts.push(`W:${weekCd}`);
    }
    if (parts.length > 0) {
      cd = ` (${parts.join(' · ')})`;
    }
  }
  return `${g} · ${c}${cd}`;
}

function fractionTone(frac) {
  if (typeof frac !== 'number') return 'ok';
  if (frac <= 0.15) return 'danger';
  if (frac <= 0.35) return 'warn';
  return 'ok';
}

function buildQuotaDotSvg(fraction, explicitColor = '') {
  const fill = explicitColor || getQuotaAccentToken(fraction);
  return `<svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true"><circle cx="4" cy="4" r="3.2" fill="${fill}"/></svg>`;
}

function buildEl(docRef, tag, cls, text) {
  const el = docRef.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

const QUOTA_PANEL_CSS = `
#agy-quota-panel {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  font-variant-numeric: tabular-nums;
}

#agy-quota-panel .ag-quota-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 8px;
}

#agy-quota-panel .ag-quota-toolbar .ag-channels-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}

#agy-quota-panel .ag-bar-meta,
#agy-quota-panel .ag-chip {
  font-variant-numeric: tabular-nums;
}

#agy-quota-panel .ag-chip[data-tone="warn"] {
  color: var(--ag-text-warn, #9a5400);
}

#agy-quota-panel .ag-chip[data-tone="danger"] {
  color: var(--ag-text-danger, #b42318);
}

#agy-quota-panel .ag-quota-status-card {
  gap: 4px;
}

#agy-quota-panel .ag-quota-status-card[data-tone="warn"] {
  border-color: rgba(245, 158, 11, 0.45);
  background: rgba(245, 158, 11, 0.08);
}

#agy-quota-panel .ag-quota-status-card[data-tone="danger"] {
  border-color: rgba(239, 68, 68, 0.45);
  background: rgba(239, 68, 68, 0.08);
}

#agy-quota-panel .ag-quota-status-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--ag-text-primary);
}

#agy-quota-panel .ag-quota-status-card[data-tone="warn"] .ag-quota-status-title {
  color: var(--ag-text-warn, #9a5400);
}

#agy-quota-panel .ag-quota-status-card[data-tone="danger"] .ag-quota-status-title {
  color: var(--ag-text-danger, #b42318);
}

#agy-quota-panel .ag-quota-status-desc {
  font-size: 11.5px;
  color: var(--ag-text-secondary);
  line-height: 1.45;
}

#agy-quota-panel .ag-quota-empty {
  gap: 4px;
}

#agy-quota-panel .ag-btn[aria-busy="true"] {
  cursor: wait;
}

#agy-quota-panel .ag-bar-meta {
  flex-wrap: wrap;
  gap: 4px 8px;
  min-width: 0;
}

#agy-quota-panel .ag-bar-meta > span {
  min-width: 0;
  overflow-wrap: anywhere;
}

:host([data-agy-compact-viewport="true"]) #agy-quota-panel .ag-btn,
:host([data-agy-short-viewport="true"]) #agy-quota-panel .ag-btn {
  min-height: 32px;
  height: auto;
}

:host([data-agy-compact-viewport="true"]) #agy-quota-panel .ag-quota-toolbar {
  gap: 8px;
}

:host([data-agy-compact-viewport="true"]) #agy-quota-panel .ag-quota-toolbar .ag-channels-row {
  min-width: 0;
  max-width: 100%;
}

@media (prefers-reduced-motion: reduce) {
  #agy-quota-panel .ag-btn,
  #agy-quota-panel .ag-progress-fill {
    transition: none;
  }
}

#agy-quota-panel .ag-quota-effort-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

#agy-quota-panel .ag-quota-effort-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

#agy-quota-panel .ag-quota-effort-stepper {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

#agy-quota-panel .ag-quota-effort-level {
  min-width: 72px;
  text-align: center;
  font-size: 12px;
  font-weight: 600;
  color: var(--ag-text-primary);
}

#agy-quota-panel .ag-quota-shortcuts-overlay {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 360px;
  overflow-y: auto;
}

#agy-quota-panel .ag-quota-shortcut-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  padding: 4px 0;
  border-bottom: 1px solid var(--ag-border-subtle, rgba(128, 128, 128, 0.16));
}

#agy-quota-panel .ag-quota-shortcut-label {
  font-size: 12px;
  color: var(--ag-text-primary);
  min-width: 0;
  flex: 1 1 140px;
}

#agy-quota-panel .ag-quota-shortcut-controls {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}

#agy-quota-panel .ag-quota-shortcut-key[aria-pressed="true"] {
  border-color: var(--ag-border-accent, currentColor);
  background: var(--ag-bg-accent, rgba(59, 130, 246, 0.12));
}

#agy-quota-panel .ag-quota-preset-form {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding-top: 4px;
}

#agy-quota-panel .ag-quota-preset-input,
#agy-quota-panel .ag-quota-preset-select {
  min-width: 0;
  flex: 1 1 120px;
  padding: 5px 8px;
  border-radius: 6px;
  border: 1px solid var(--ag-border-subtle, rgba(128, 128, 128, 0.25));
  background: var(--ag-bg-surface, transparent);
  color: var(--ag-text-primary, inherit);
  font-size: 12px;
}

#agy-quota-panel .ag-quota-share-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

#agy-quota-panel .ag-quota-share-card[data-tone="danger"] {
  border-color: rgba(239, 68, 68, 0.45);
  background: rgba(239, 68, 68, 0.06);
}

#agy-quota-panel .ag-quota-share-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid var(--ag-border-subtle, rgba(128, 128, 128, 0.16));
}

#agy-quota-panel .ag-quota-share-row-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}

#agy-quota-panel .ag-quota-share-drawer {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--ag-border-subtle, rgba(128, 128, 128, 0.18));
}

#agy-quota-panel .ag-quota-share-form-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

#agy-quota-panel .ag-quota-share-input {
  min-width: 80px;
  flex: 1 1 100px;
  padding: 5px 8px;
  border-radius: 6px;
  border: 1px solid var(--ag-border-subtle, rgba(128, 128, 128, 0.25));
  background: var(--ag-bg-surface, transparent);
  color: var(--ag-text-primary, inherit);
  font-size: 12px;
}

#agy-quota-panel .ag-quota-accounts-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

#agy-quota-panel .ag-quota-accounts-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

#agy-quota-panel .ag-quota-account-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 5px 9px;
  border-radius: 8px;
  border: 1px solid var(--ag-border-subtle, rgba(128, 128, 128, 0.22));
  background: var(--ag-bg-surface, transparent);
  color: var(--ag-text-primary, inherit);
  font-size: 12px;
  cursor: pointer;
}

#agy-quota-panel .ag-quota-account-pill[data-selected="true"] {
  border-color: var(--ag-accent, currentColor);
  font-weight: 600;
}

#agy-quota-panel .ag-quota-account-bind-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--ag-border-subtle, rgba(128, 128, 128, 0.16));
}

#agy-quota-panel .ag-quota-account-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 11px;
}

#agy-quota-panel .ag-quota-account-meta[data-stale="true"] {
  color: var(--ag-text-warn, #9a5400);
}
`.trim();

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyRendererContext} ctx */
async function mount(ctx, options = {}) {
  dispose();

  const nowFn = typeof options.now === 'function' ? options.now : () => Date.now();
  const randomFn = typeof options.random === 'function' ? options.random : Math.random;
  const idleTimeoutMs = Number(options.idleTimeoutMs) > 0 ? Number(options.idleTimeoutMs) : IDLE_TIMEOUT_MS;
  const inactiveOnOpenCooldownMs =
    options.inactiveOnOpenCooldownMs !== undefined &&
    Number.isFinite(Number(options.inactiveOnOpenCooldownMs)) &&
    Number(options.inactiveOnOpenCooldownMs) >= 0
      ? Number(options.inactiveOnOpenCooldownMs)
      : INACTIVE_ON_OPEN_COOLDOWN_MS;
  const docRef = options.document || globalThis.document || null;
  const winRef = options.window || docRef?.defaultView || globalThis.window || null;

  let settings = normalizeQuotaSettings(typeof ctx.settings?.get === 'function' ? ctx.settings.get() : {});
  let latestSnapshot = null;
  let cliConsentStatus = null;
  let unitNode = null;
  let panelNode = null;
  let popover = null;
  let stopPoll = null;
  let pollIntervalActiveMs = 0;
  let pollJitterActivePct = -1;
  let backoffResumeTimer = null;
  let scheduledBackoffUntilMs = 0;
  let backoffUntilMs = 0;
  let lastActivityAt = nowFn();
  let lastActivityThrottleAt = lastActivityAt;
  let isIdle = false;
  let isPopoverOpen = false;
  let isDisposed = false;
  let activeRefreshPromise = null;
  let consentActionPending = false;
  let isManualRefreshing = false;
  let lastRefreshError = '';
  let isShortcutsOpen = false;
  let presetDraftModel = '';
  let presetDraftEffort = '';
  let isShareDrawerOpen = false;
  let shareDraftPercent = '';
  let shareDraftWeights = settings.localShareWeights || '1:4:0.1';
  let shareCopiedPoolId = '';
  let sidebarFallbackActive = false;
  let lastReportedCycleActivityAt = 0;
  let selectedAccountId = '';
  let accountsRefreshPending = false;
  let bindProfilePending = false;
  let discoveredProfiles = [];
  let profilesLoaded = false;
  let profilesFetchPending = false;
  let lastInactiveOnOpenAt = 0;
  const isRemoteSsh = detectRemoteSshEnvironment({
    document: docRef,
    window: winRef,
    hostDom: ctx.hostDom,
    isRemoteSsh: options.isRemoteSsh
  });

  const stopQuotaStyles = typeof ctx.styles?.inject === 'function'
    ? ctx.styles.inject(QUOTA_PANEL_CSS, { scope: 'shadow', id: 'quota-panel-styles' })
    : null;
  if (typeof stopQuotaStyles === 'function') {
    disposers.push(stopQuotaStyles);
  }

  let cachedHostLocale = '';

  function resolveActiveLocale() {
    if (cachedHostLocale) return cachedHostLocale;
    const fromState = extractLocaleFromState(ctx.state?.get?.('state:host.locale@1'));
    if (fromState) return fromState;
    if (options.locale) return String(options.locale);
    const ctxAny = /** @type {any} */ (ctx);
    if (ctxAny.locale) return String(ctxAny.locale);
    if (ctxAny.i18n?.locale) return String(ctxAny.i18n.locale);
    if (docRef?.documentElement?.lang) return String(docRef.documentElement.lang);
    return 'zh-CN';
  }

  const switcher = createModelSwitcher(ctx, {
    document: docRef,
    modelShortcuts: settings.modelShortcuts,
    hiddenModels: settings.hiddenModels,
    enableEffortQuickSwitch: settings.enableEffortQuickSwitch,
    initialEffortLevel: options.initialEffortLevel || '',
    initialModelLabel: options.initialModelLabel || '',
    onStepEffort: options.onStepEffort,
    onSwitchModel: options.onSwitchModel,
    onChange: () => {
      if (!isDisposed) renderPanel();
    }
  });
  disposers.push(() => switcher.dispose());

  const visibilityManager = createModelVisibilityManager(ctx, {
    document: docRef,
    enabled: settings.enableModelVisibilityManager,
    hiddenModels: settings.hiddenModels,
    getLabels: () => {
      const loc = resolveActiveLocale();
      return {
        gearTitle: t(loc, 'visibility.gear.title', 'Show / Hide'),
        gearLabel: t(loc, 'visibility.gear.label', 'Show / Hide'),
        doneLabel: t(loc, 'visibility.edit.done', 'Done'),
        showAllLabel: t(loc, 'visibility.showAll', 'Show all'),
        lockedLabel: t(loc, 'visibility.locked', 'Active')
      };
    },
    onHiddenModelsChange: (nextHidden) => {
      settings = { ...settings, hiddenModels: nextHidden };
      switcher.setHiddenModels(nextHidden);
    }
  });
  disposers.push(() => visibilityManager.dispose());

  const sidebarCard = createSidebarQuotaCard({
    document: docRef,
    window: winRef,
    t: (key, fb) => t(resolveActiveLocale(), key, fb),
    formatCountdown: (bucket) => formatBucketCountdown(bucket, resolveActiveLocale(), nowFn()) || bucket?.resetTimeText || '',
    fractionTone,
    onFallback: (reason) => {
      sidebarFallbackActive = true;
      if (typeof console?.warn === 'function') {
        console.warn('[agy-daddy.quota] Sidebar anchor unavailable, falling back to topbar capsule:', reason);
      }
      if (!isDisposed) void renderUnit();
    },
    onToggleDisplayMode: (nextMode) => {
      settings = { ...settings, quotaDisplayMode: nextMode };
      void updatePluginSetting('quotaDisplayMode', nextMode);
      void renderUnit();
      renderPanel();
    },
    onOpenDetails: () => {
      popover?.toggle();
    }
  });
  disposers.push(() => sidebarCard.dispose());

  async function updatePluginSetting(key, value) {
    try {
      const settingsAny = /** @type {any} */ (ctx.settings);
      if (typeof settingsAny?.set === 'function') {
        await Promise.resolve(settingsAny.set(key, value));
      } else if (typeof ctx.settings?.update === 'function') {
        await Promise.resolve(ctx.settings.update({ [key]: value }));
      }
    } catch {}
  }

  function renderSidebarDock() {
    if (isDisposed) return;
    const res = sidebarCard.render({
      location: settings.quotaDisplayLocation,
      snapshot: latestSnapshot,
      quotaDisplayMode: settings.quotaDisplayMode,
      enableLocalQuotaShare: settings.enableLocalQuotaShare,
      isRemoteSsh
    });
    if (res?.mounted && !res.fallback) {
      sidebarFallbackActive = false;
    }
  }

  async function postCycleAction(endpoint, payload) {
    if (isDisposed || typeof ctx.bridge?.post !== 'function') return null;
    try {
      /** @type {any} */
      const res = await ctx.bridge.post(endpoint, payload);
      if (res?.ok && res.localShare && latestSnapshot) {
        latestSnapshot = { ...latestSnapshot, localShare: res.localShare };
        renderPanel();
        renderSidebarDock();
      }
      return res;
    } catch {
      return null;
    }
  }

  function reportLocalCycleActivity(nowMs) {
    if (isDisposed || isRemoteSsh || !settings.enableLocalQuotaShare) return;
    if (typeof ctx.bridge?.post !== 'function') return;
    if (nowMs - lastReportedCycleActivityAt < 15000) return;
    lastReportedCycleActivityAt = nowMs;
    void Promise.resolve(ctx.bridge.post('/cycle-activity', { nowMs, isRemoteSsh: false })).catch(() => {});
  }

  function isCliConsentPending() {
    if (!settings.quotaUsageEnabled) return false;
    if (cliConsentStatus && typeof cliConsentStatus.pending === 'boolean') {
      return cliConsentStatus.pending;
    }
    return Boolean(latestSnapshot?.cliConsent?.enabled && latestSnapshot?.cliConsent?.pending);
  }

  function isCliPollingHeld() {
    return Boolean(settings.quotaUsageEnabled && latestSnapshot?.cliStatus?.holdPolling);
  }

  async function syncCliConsentStatus() {
    if (isDisposed || !settings.quotaUsageEnabled || typeof ctx.bridge?.post !== 'function') {
      cliConsentStatus = null;
      return null;
    }
    try {
      const res = await ctx.bridge.post('/cli-consent', { action: 'status' });
      if (!isDisposed && res && typeof res === 'object') {
        cliConsentStatus = res;
        renderPanel();
      }
      return res;
    } catch {
      return null;
    }
  }

  async function handleConsentDecision(action) {
    if (isDisposed || consentActionPending || typeof ctx.bridge?.post !== 'function') return;
    consentActionPending = true;
    renderPanel();
    try {
      /** @type {any} */
      const res = await ctx.bridge.post('/cli-consent', { action, nowMs: nowFn() });
      if (isDisposed) return;
      if (action === 'accept') {
        cliConsentStatus = {
          enabled: true,
          consented: Boolean(res?.consented !== false),
          pending: false,
          consentedAt: res?.consentedAt || nowFn()
        };
        if (res?.snapshot) {
          latestSnapshot = res.snapshot;
          syncBackoffState(res.snapshot);
          await renderUnit();
          if (!isDisposed) {
            syncPollSchedule();
            try { await ctx.state?.set?.(STATE_KEY_SNAPSHOT, res.snapshot); } catch {}
          }
        } else {
          await refresh(true);
        }
      } else {
        cliConsentStatus = { enabled: false, consented: false, pending: false };
        if (typeof ctx.settings?.update === 'function') {
          try { await Promise.resolve(ctx.settings.update({ quotaUsageEnabled: false })); } catch {}
        }
        settings = { ...settings, quotaUsageEnabled: false };
        if (res?.snapshot) {
          latestSnapshot = res.snapshot;
          syncBackoffState(res.snapshot);
          await renderUnit();
          if (!isDisposed) {
            syncPollSchedule();
            try { await ctx.state?.set?.(STATE_KEY_SNAPSHOT, res.snapshot); } catch {}
          }
        } else {
          await refresh(true);
        }
      }
    } catch {
    } finally {
      consentActionPending = false;
      if (!isDisposed) renderPanel();
    }
  }

  function stopPollLoop() {
    if (typeof stopPoll === 'function') {
      try { stopPoll(); } catch {}
      stopPoll = null;
    }
    pollIntervalActiveMs = 0;
    pollJitterActivePct = -1;
  }

  function clearBackoffResumeTimer() {
    if (backoffResumeTimer) {
      try { clearTimeout(backoffResumeTimer); } catch {}
      backoffResumeTimer = null;
    }
    scheduledBackoffUntilMs = 0;
  }

  disposers.push(() => {
    isDisposed = true;
    stopPollLoop();
    clearBackoffResumeTimer();
  });

  function isAssistantBusy() {
    try {
      return typeof ctx.hostDom?.isAssistantBusy === 'function' && Boolean(ctx.hostDom.isAssistantBusy());
    } catch {
      return false;
    }
  }

  function isUserIdle(nowMs = nowFn()) {
    return !isPopoverOpen && !isAssistantBusy() && (nowMs - lastActivityAt >= idleTimeoutMs);
  }

  function isInBackoff(nowMs = nowFn()) {
    return backoffUntilMs > nowMs;
  }

  function formatSummaryChipText(remainingFrac, fallbackRemainText, fallbackUsedText, locale = resolveActiveLocale()) {
    const isUsed = settings.quotaDisplayMode === 'used';
    if (typeof remainingFrac === 'number' && Number.isFinite(remainingFrac)) {
      return isUsed
        ? t(locale, 'panel.summaryUsedMax', { pct: formatQuotaDisplayPercent(remainingFrac, 'used', locale) })
        : t(locale, 'panel.summaryRemainMin', { pct: formatQuotaDisplayPercent(remainingFrac, 'remaining', locale) });
    }
    const raw = isUsed ? fallbackUsedText : fallbackRemainText;
    if (!raw || raw === '--') return '--';
    if (isLocalizedUnknownText(raw)) return t(locale, 'quota.unknown', 'Unknown');
    const pctMatch = String(raw).match(/(\d+(?:\.\d+)?%|<\s*0\.1%)/);
    if (pctMatch) {
      return isUsed
        ? t(locale, 'panel.summaryUsedMax', { pct: pctMatch[1] })
        : t(locale, 'panel.summaryRemainMin', { pct: pctMatch[1] });
    }
    return '--';
  }

  function renderPanel() {
    if (!panelNode) return;
    const activeLocale = resolveActiveLocale();
    const isUsedMode = settings.quotaDisplayMode === 'used';
    const modeLabel = isUsedMode ? t(activeLocale, 'panel.used', '已用') : t(activeLocale, 'panel.remaining', '剩余');
    const consentPending = isCliConsentPending();
    const panelDoc = panelNode.ownerDocument || docRef || globalThis.document;
    if (!panelDoc?.createElement) {
      const lines = [];
      if (consentPending) {
        lines.push(`${t(activeLocale, 'cli.consent.title')}: ${t(activeLocale, 'cli.consent.body')}`);
      }
      if (!latestSnapshot || !latestSnapshot.pools?.length) {
        if (latestSnapshot?.backoff?.active) lines.push(formatBackoffChipText(latestSnapshot.backoff, nowFn(), activeLocale));
        if (latestSnapshot?.cliStatus?.message) lines.push(latestSnapshot.cliStatus.message);
        if (!lines.length || (!latestSnapshot?.backoff?.active && !latestSnapshot?.cliStatus?.message)) {
          lines.push(t(activeLocale, 'panel.noData'));
        }
        panelNode.textContent = lines.join('\n');
        return;
      }
      if (latestSnapshot.backoff?.active) lines.push(formatBackoffChipText(latestSnapshot.backoff, nowFn(), activeLocale));
      if (latestSnapshot.source === 'cli') lines.push(t(activeLocale, 'cli.badge.source'));
      if (latestSnapshot.ultraSubTier) lines.push(t(activeLocale, 'panel.subTier', { tier: latestSnapshot.ultraSubTier, mult: latestSnapshot.quotaMultiplier }));
      const ovText = formatSummaryChipText(latestSnapshot.tightestFraction, latestSnapshot.tightestPercentText, latestSnapshot.highestUsedPercentText, activeLocale);
      if (ovText && ovText !== '--') lines.push(t(activeLocale, 'panel.lowestAvail', { text: ovText }));
      for (const p of latestSnapshot.pools) {
        const pTitle = getLocalizedPoolTitle(p, activeLocale);
        const fiveTxt = p.fiveHourBucket ? `5h ${modeLabel}:${formatPoolStatText(p.fiveHourBucket, settings.quotaDisplayMode, activeLocale)}` : '';
        const wkTxt = p.weeklyBucket ? `${t(activeLocale, 'panel.weeklyPrefix', { mode: modeLabel })}${formatPoolStatText(p.weeklyBucket, settings.quotaDisplayMode, activeLocale)}` : '';
        const poolSummary = formatSummaryChipText(p.tightestFraction, p.tightestPercentText, p.highestUsedPercentText, activeLocale);
        lines.push(`${pTitle} [${poolSummary}]: ${[fiveTxt, wkTxt].filter(Boolean).join(' | ')}`);
      }
      panelNode.textContent = lines.join('\n');
      return;
    }

    panelNode.textContent = '';

    // 宿主已统一包壳（标题 + ⚙ + ✕），内容区仅渲染状态操作栏与配额池卡片
    const toolbar = buildEl(panelDoc, 'div', 'ag-bar-meta ag-quota-toolbar');
    const chipsWrap = buildEl(panelDoc, 'div', 'ag-channels-row');
    const overviewChipText = formatSummaryChipText(
      latestSnapshot?.tightestFraction,
      latestSnapshot?.tightestPercentText,
      latestSnapshot?.highestUsedPercentText,
      activeLocale
    );
    if (latestSnapshot && overviewChipText && overviewChipText !== '--') {
      const chip = buildEl(panelDoc, 'span', 'ag-chip', t(activeLocale, 'panel.lowestAvail', { text: overviewChipText }));
      const tone = fractionTone(latestSnapshot.tightestFraction);
      if (tone !== 'ok') chip.setAttribute('data-tone', tone);
      chipsWrap.appendChild(chip);
    }
    if (latestSnapshot?.source === 'cli') {
      const srcChip = buildEl(panelDoc, 'span', 'ag-chip', t(activeLocale, 'cli.badge.source', 'CLI 数据源'));
      srcChip.setAttribute('data-tone', 'muted');
      srcChip.setAttribute('data-quota-source', 'cli');
      chipsWrap.appendChild(srcChip);
    }
    if (latestSnapshot?.ultraSubTier) {
      const tierChip = buildEl(panelDoc, 'span', 'ag-chip', `Ultra ${latestSnapshot.ultraSubTier} (${latestSnapshot.quotaMultiplier}x)`);
      tierChip.setAttribute('data-tone', 'muted');
      chipsWrap.appendChild(tierChip);
    }
    if (latestSnapshot?.backoff?.active) {
      const backoffChip = buildEl(panelDoc, 'span', 'ag-chip', formatBackoffChipText(latestSnapshot.backoff, nowFn(), activeLocale));
      backoffChip.setAttribute('data-tone', 'warn');
      chipsWrap.appendChild(backoffChip);
    }
    toolbar.appendChild(chipsWrap);

    const actionsWrap = buildEl(panelDoc, 'div', 'ag-channels-row');
    const shortcutsBtn = buildEl(panelDoc, 'button', 'ag-btn');
    shortcutsBtn.type = 'button';
    shortcutsBtn.setAttribute('data-quota-open-shortcuts', 'true');
    shortcutsBtn.setAttribute('aria-expanded', isShortcutsOpen ? 'true' : 'false');
    shortcutsBtn.textContent = t(activeLocale, 'shortcuts.open', '快捷键');
    shortcutsBtn.addEventListener('click', () => {
      lastActivityAt = nowFn();
      isIdle = false;
      isShortcutsOpen = !isShortcutsOpen;
      if (!isShortcutsOpen) switcher.cancelRecording();
      renderPanel();
    });
    actionsWrap.appendChild(shortcutsBtn);

    if (typeof ctx.hostDom?.openNativeSettings === 'function') {
      const modelsBtn = buildEl(panelDoc, 'button', 'ag-btn');
      modelsBtn.type = 'button';
      modelsBtn.setAttribute('data-quota-open-models', 'true');
      modelsBtn.textContent = t(activeLocale, 'panel.modelsBtn', '模型设置');
      modelsBtn.addEventListener('click', () => {
        lastActivityAt = nowFn();
        isIdle = false;
        void Promise.resolve(ctx.hostDom.openNativeSettings('models')).catch(() => {});
      });
      actionsWrap.appendChild(modelsBtn);
    }

    const refreshBtn = buildEl(panelDoc, 'button', 'ag-btn ag-btn-primary');
    refreshBtn.type = 'button';
    refreshBtn.disabled = isManualRefreshing;
    refreshBtn.setAttribute('aria-busy', isManualRefreshing ? 'true' : 'false');
    const refreshIcon = buildEl(panelDoc, 'span', 'ag-svg-icon');
    refreshIcon.setAttribute('aria-hidden', 'true');
    refreshIcon.innerHTML = '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';
    refreshBtn.appendChild(refreshIcon);
    refreshBtn.appendChild(buildEl(panelDoc, 'span', '', isManualRefreshing ? t(activeLocale, 'panel.refreshing', '刷新中...') : t(activeLocale, 'panel.refresh', '刷新')));
    refreshBtn.addEventListener('click', () => {
      lastActivityAt = nowFn();
      isIdle = false;
      void refresh(true);
    });
    actionsWrap.appendChild(refreshBtn);
    toolbar.appendChild(actionsWrap);
    panelNode.appendChild(toolbar);

    const switcherState = switcher.getState();

    if (isShortcutsOpen) {
      const overlay = buildEl(panelDoc, 'div', 'settings-card-box ag-quota-shortcuts-overlay');
      overlay.setAttribute('data-quota-shortcuts-overlay', 'true');
      overlay.setAttribute('data-agy-quota-owned', 'true');

      const ovHead = buildEl(panelDoc, 'div', 'ag-card-title');
      ovHead.appendChild(buildEl(panelDoc, 'span', '', t(activeLocale, 'shortcuts.title', '模型与 Effort 快捷键')));
      const ovHeadActions = buildEl(panelDoc, 'div', 'ag-channels-row');

      const resetBtn = buildEl(panelDoc, 'button', 'ag-btn', t(activeLocale, 'shortcuts.reset', '恢复默认'));
      resetBtn.type = 'button';
      resetBtn.setAttribute('data-quota-shortcuts-reset', 'true');
      resetBtn.addEventListener('click', () => {
        lastActivityAt = nowFn();
        switcher.resetShortcuts();
      });
      ovHeadActions.appendChild(resetBtn);

      const closeBtn = buildEl(panelDoc, 'button', 'ag-btn', t(activeLocale, 'shortcuts.close', '关闭'));
      closeBtn.type = 'button';
      closeBtn.setAttribute('data-quota-shortcuts-close', 'true');
      closeBtn.addEventListener('click', () => {
        isShortcutsOpen = false;
        switcher.cancelRecording();
        renderPanel();
      });
      ovHeadActions.appendChild(closeBtn);
      ovHead.appendChild(ovHeadActions);
      overlay.appendChild(ovHead);

      if (switcherState.recordingError) {
        const errBanner = buildEl(panelDoc, 'div', 'ag-quota-status-card');
        errBanner.setAttribute('data-tone', 'danger');
        errBanner.setAttribute('role', 'alert');
        const msgKey = switcherState.recordingError === 'conflict'
          ? 'shortcuts.error.conflict'
          : 'shortcuts.error.bareKey';
        errBanner.appendChild(buildEl(panelDoc, 'div', 'ag-quota-status-desc', t(activeLocale, msgKey)));
        overlay.appendChild(errBanner);
      }

      const renderShortcutSlotRow = (slotId, labelText, currentCombo, extraActionBtn = null) => {
        const row = buildEl(panelDoc, 'div', 'ag-quota-shortcut-row');
        row.appendChild(buildEl(panelDoc, 'span', 'ag-quota-shortcut-label', labelText));
        const ctrls = buildEl(panelDoc, 'div', 'ag-quota-shortcut-controls');
        const isRec = switcherState.recordingTarget === slotId;
        const recBtn = buildEl(
          panelDoc,
          'button',
          'ag-btn ag-quota-shortcut-key',
          isRec
            ? t(activeLocale, 'shortcuts.recording', '请按组合键...')
            : (currentCombo || t(activeLocale, 'shortcuts.unbound', '未绑定'))
        );
        recBtn.type = 'button';
        recBtn.setAttribute('data-quota-record-slot', slotId);
        recBtn.setAttribute('aria-pressed', isRec ? 'true' : 'false');
        recBtn.addEventListener('click', () => {
          if (isRec) switcher.cancelRecording();
          else switcher.startRecording(slotId);
        });
        ctrls.appendChild(recBtn);

        if (currentCombo) {
          const clrBtn = buildEl(panelDoc, 'button', 'ag-btn', t(activeLocale, 'shortcuts.clear', '清除'));
          clrBtn.type = 'button';
          clrBtn.setAttribute('data-quota-clear-slot', slotId);
          clrBtn.addEventListener('click', () => switcher.clearShortcut(slotId));
          ctrls.appendChild(clrBtn);
        }
        if (extraActionBtn) ctrls.appendChild(extraActionBtn);
        row.appendChild(ctrls);
        overlay.appendChild(row);
      };

      const actionSlots = [
        ['modelNext', t(activeLocale, 'shortcuts.action.modelNext', '下一模型（跳过隐藏）')],
        ['modelPrev', t(activeLocale, 'shortcuts.action.modelPrev', '上一模型（跳过隐藏）')],
        ['effortUp', t(activeLocale, 'shortcuts.action.effortUp', '提高 Effort 档位')],
        ['effortDown', t(activeLocale, 'shortcuts.action.effortDown', '降低 Effort 档位')]
      ];
      for (const [slotId, slotLabel] of actionSlots) {
        renderShortcutSlotRow(slotId, slotLabel, switcherState.shortcuts[slotId] || '');
      }

      if (switcherState.shortcuts.presets.length > 0) {
        overlay.appendChild(buildEl(panelDoc, 'div', 'ag-muted', t(activeLocale, 'shortcuts.preset.title', '直达模型 / 档位预设')));
        for (const preset of switcherState.shortcuts.presets) {
          const rmBtn = buildEl(panelDoc, 'button', 'ag-btn', '×');
          rmBtn.type = 'button';
          rmBtn.setAttribute('data-quota-remove-preset', preset.id);
          rmBtn.addEventListener('click', () => switcher.removePreset(preset.id));
          const pLabel = preset.effort ? `${preset.modelId} (${preset.effort})` : preset.modelId;
          renderShortcutSlotRow(preset.id, pLabel, preset.shortcut || '', rmBtn);
        }
      }

      const presetForm = buildEl(panelDoc, 'div', 'ag-quota-preset-form');
      const modelInput = buildEl(panelDoc, 'input', 'ag-quota-preset-input');
      modelInput.type = 'text';
      modelInput.value = presetDraftModel;
      modelInput.placeholder = t(activeLocale, 'shortcuts.preset.modelPlaceholder', '模型 ID 或名称');
      modelInput.setAttribute('data-quota-preset-model-input', 'true');
      modelInput.addEventListener('input', (e) => {
        presetDraftModel = e?.target?.value ?? '';
      });

      const effortSelect = buildEl(panelDoc, 'select', 'ag-quota-preset-select');
      effortSelect.setAttribute('data-quota-preset-effort-select', 'true');
      const anyOpt = buildEl(panelDoc, 'option', '', t(activeLocale, 'shortcuts.preset.effortAny', '保持当前 Effort'));
      anyOpt.value = '';
      effortSelect.appendChild(anyOpt);
      for (const lvl of EFFORT_LEVELS) {
        const opt = buildEl(panelDoc, 'option', '', t(activeLocale, `effort.level.${lvl}`, lvl));
        opt.value = lvl;
        if (presetDraftEffort === lvl) opt.selected = true;
        effortSelect.appendChild(opt);
      }
      effortSelect.addEventListener('change', (e) => {
        presetDraftEffort = e?.target?.value ?? '';
      });

      const addPresetBtn = buildEl(panelDoc, 'button', 'ag-btn', t(activeLocale, 'shortcuts.preset.add', '添加直达预设'));
      addPresetBtn.type = 'button';
      addPresetBtn.setAttribute('data-quota-add-preset', 'true');
      addPresetBtn.addEventListener('click', () => {
        const res = switcher.addPreset(presetDraftModel, presetDraftEffort);
        if (res.ok) {
          presetDraftModel = '';
          presetDraftEffort = '';
        }
      });

      presetForm.appendChild(modelInput);
      presetForm.appendChild(effortSelect);
      presetForm.appendChild(addPresetBtn);
      overlay.appendChild(presetForm);

      panelNode.appendChild(overlay);
    }

    if (settings.enableEffortQuickSwitch) {
      const effortCard = buildEl(panelDoc, 'div', 'settings-card-box ag-quota-effort-row');
      effortCard.setAttribute('data-quota-effort-card', 'true');
      const info = buildEl(panelDoc, 'div', 'ag-quota-effort-info');
      info.appendChild(buildEl(panelDoc, 'span', 'ag-card-title', t(activeLocale, 'effort.title', 'Effort 思考档位')));
      const modelSub = switcherState.currentModelLabel
        ? switcherState.currentModelLabel
        : t(activeLocale, 'effort.unavailable', '当前模型未检测到 Effort 档位控件');
      info.appendChild(buildEl(panelDoc, 'span', 'ag-muted', modelSub));
      effortCard.appendChild(info);

      const stepper = buildEl(panelDoc, 'div', 'ag-quota-effort-stepper');
      const downBtn = buildEl(panelDoc, 'button', 'ag-btn', '−');
      downBtn.type = 'button';
      downBtn.setAttribute('data-quota-effort-down', 'true');
      downBtn.setAttribute('aria-label', t(activeLocale, 'effort.down', '降低 Effort 档位'));
      downBtn.addEventListener('click', () => {
        lastActivityAt = nowFn();
        switcher.stepEffort(-1);
      });

      const curLvl = switcherState.currentEffortLevel || 'medium';
      const lvlBadge = buildEl(
        panelDoc,
        'span',
        'ag-quota-effort-level',
        t(activeLocale, `effort.level.${curLvl}`, curLvl)
      );
      lvlBadge.setAttribute('data-quota-effort-level', curLvl);

      const upBtn = buildEl(panelDoc, 'button', 'ag-btn', '+');
      upBtn.type = 'button';
      upBtn.setAttribute('data-quota-effort-up', 'true');
      upBtn.setAttribute('aria-label', t(activeLocale, 'effort.up', '提高 Effort 档位'));
      upBtn.addEventListener('click', () => {
        lastActivityAt = nowFn();
        switcher.stepEffort(1);
      });

      stepper.appendChild(downBtn);
      stepper.appendChild(lvlBadge);
      stepper.appendChild(upBtn);
      effortCard.appendChild(stepper);
      panelNode.appendChild(effortCard);
    }

    if (settings.enableLocalQuotaShare) {
      if (isRemoteSsh) {
        const sshNotice = buildEl(panelDoc, 'div', 'settings-card-box ag-quota-share-card');
        sshNotice.setAttribute('data-quota-share-remote-hidden', 'true');
        sshNotice.appendChild(buildEl(panelDoc, 'div', 'ag-muted', t(activeLocale, 'share.remoteHidden', 'Remote SSH 窗口已自动隐藏拼车本机占比。')));
        panelNode.appendChild(sshNotice);
      } else {
        const shareSummary = latestSnapshot?.localShare || null;
        const sharePools = Array.isArray(shareSummary?.pools) ? shareSummary.pools : [];
        const shareCard = buildEl(panelDoc, 'div', 'settings-card-box ag-quota-share-card');
        shareCard.setAttribute('data-quota-share-card', 'true');
        if (shareSummary?.anyAlert) {
          shareCard.setAttribute('data-tone', 'danger');
        }

        const shareHead = buildEl(panelDoc, 'div', 'ag-card-title');
        const headLeft = buildEl(panelDoc, 'div', 'ag-channels-row');
        headLeft.appendChild(buildEl(panelDoc, 'span', '', t(activeLocale, 'share.title', '拼车本机周期占比')));
        if (shareSummary?.anyAlert) {
          const alertChip = buildEl(panelDoc, 'span', 'ag-chip', `${t(activeLocale, 'share.alertBadge', '超预警线')} ≥${shareSummary.alertThreshold}%`);
          alertChip.setAttribute('data-tone', 'danger');
          alertChip.setAttribute('data-quota-share-alert', 'true');
          headLeft.appendChild(alertChip);
        }
        shareHead.appendChild(headLeft);

        const headActions = buildEl(panelDoc, 'div', 'ag-channels-row');
        const toggleDrawerBtn = buildEl(
          panelDoc,
          'button',
          'ag-btn',
          isShareDrawerOpen
            ? t(activeLocale, 'share.calibrateClose', '收起校准')
            : t(activeLocale, 'share.calibrate', '校准 / 权重')
        );
        toggleDrawerBtn.type = 'button';
        toggleDrawerBtn.setAttribute('data-quota-share-toggle-drawer', 'true');
        toggleDrawerBtn.setAttribute('aria-expanded', isShareDrawerOpen ? 'true' : 'false');
        toggleDrawerBtn.addEventListener('click', () => {
          lastActivityAt = nowFn();
          isShareDrawerOpen = !isShareDrawerOpen;
          renderPanel();
        });
        headActions.appendChild(toggleDrawerBtn);
        shareHead.appendChild(headActions);
        shareCard.appendChild(shareHead);

        if (!sharePools.length) {
          shareCard.appendChild(buildEl(panelDoc, 'div', 'ag-muted', t(activeLocale, 'share.empty', '暂未检测到周周期（非 5h）配额数据。')));
        } else {
          for (const sp of sharePools) {
            const spRow = buildEl(panelDoc, 'div', 'ag-quota-share-row');
            spRow.setAttribute('data-quota-share-pool', sp.poolId);
            if (sp.isAlert) spRow.setAttribute('data-tone', 'danger');

            const spHead = buildEl(panelDoc, 'div', 'ag-quota-share-row-head');
            const sharePoolTitle = getLocalizedPoolTitle({ id: sp.poolId, title: sp.poolTitle, sharedGroupKey: sp.sharedGroupKey }, activeLocale);
            spHead.appendChild(buildEl(panelDoc, 'span', '', `${sharePoolTitle} · ${t(activeLocale, 'share.localLabel', '本机占比')} ${sp.localUsedPercent}%`));

            const copyBtn = buildEl(
              panelDoc,
              'button',
              'ag-btn',
              shareCopiedPoolId === sp.poolId
                ? t(activeLocale, 'share.copied', '已复制')
                : t(activeLocale, 'share.copy', '复制占比')
            );
            copyBtn.type = 'button';
            copyBtn.setAttribute('data-quota-share-copy', sp.poolId);
            copyBtn.addEventListener('click', () => {
              const txt = formatShareCopyText(sp, activeLocale);
              const clip = winRef?.navigator?.clipboard || globalThis.navigator?.clipboard;
              if (clip && typeof clip.writeText === 'function') {
                void Promise.resolve(clip.writeText(txt)).catch(() => {});
              }
              shareCopiedPoolId = sp.poolId;
              renderPanel();
            });
            spHead.appendChild(copyBtn);
            spRow.appendChild(spHead);

            const spMeta = buildEl(
              panelDoc,
              'div',
              'ag-muted',
              `${t(activeLocale, 'share.otherLabel', '其他设备')} ${sp.otherUsedPercent}% · ${t(activeLocale, 'share.totalUsed', '总已用')} ${sp.lastTotalUsedPercent}%`
            );
            spRow.appendChild(spMeta);

            if (sp.lastResetReason && sp.lastResetReason !== 'initial') {
              const reasonText = t(activeLocale, `share.resetReason.${sp.lastResetReason}`, sp.lastResetReason);
              spRow.appendChild(buildEl(panelDoc, 'div', 'ag-muted', reasonText));
            }
            shareCard.appendChild(spRow);
          }

          if (isShareDrawerOpen) {
            const targetPool = sharePools[0];
            const drawer = buildEl(panelDoc, 'div', 'ag-quota-share-drawer');
            drawer.setAttribute('data-quota-share-drawer', 'true');

            const manualRow = buildEl(panelDoc, 'div', 'ag-quota-share-form-row');
            const pctInput = buildEl(panelDoc, 'input', 'ag-quota-share-input');
            pctInput.type = 'number';
            pctInput.min = '0';
            pctInput.max = '100';
            pctInput.step = '0.1';
            pctInput.value = shareDraftPercent !== '' ? shareDraftPercent : String(targetPool.localUsedPercent ?? 0);
            pctInput.placeholder = t(activeLocale, 'share.manualInputLabel', '手动校准本机占比 (%)');
            pctInput.setAttribute('data-quota-share-manual-input', 'true');
            pctInput.addEventListener('input', (e) => {
              shareDraftPercent = e?.target?.value ?? '';
            });

            const applyManualBtn = buildEl(panelDoc, 'button', 'ag-btn ag-btn-primary', t(activeLocale, 'share.manualApply', '应用校准'));
            applyManualBtn.type = 'button';
            applyManualBtn.setAttribute('data-quota-share-manual-apply', 'true');
            applyManualBtn.addEventListener('click', () => {
              const val = Number(shareDraftPercent !== '' ? shareDraftPercent : targetPool.localUsedPercent);
              void postCycleAction('/cycle-calibrate', {
                poolId: targetPool.poolId,
                accountKey: targetPool.accountKey,
                targetPercent: val,
                mode: 'manual'
              });
            });

            const soloBtn = buildEl(panelDoc, 'button', 'ag-btn', t(activeLocale, 'share.soloCalibrate', '单人一键校准'));
            soloBtn.type = 'button';
            soloBtn.setAttribute('data-quota-share-solo-btn', 'true');
            soloBtn.addEventListener('click', () => {
              void postCycleAction('/cycle-calibrate', {
                poolId: targetPool.poolId,
                accountKey: targetPool.accountKey,
                mode: 'solo'
              });
            });

            const resetTimerBtn = buildEl(panelDoc, 'button', 'ag-btn', t(activeLocale, 'share.resetTimer', '重新计时'));
            resetTimerBtn.type = 'button';
            resetTimerBtn.setAttribute('data-quota-share-reset-btn', 'true');
            resetTimerBtn.addEventListener('click', () => {
              void postCycleAction('/cycle-reset', {
                poolId: targetPool.poolId,
                accountKey: targetPool.accountKey
              });
            });

            manualRow.appendChild(pctInput);
            manualRow.appendChild(applyManualBtn);
            manualRow.appendChild(soloBtn);
            manualRow.appendChild(resetTimerBtn);
            drawer.appendChild(manualRow);

            const weightsRow = buildEl(panelDoc, 'div', 'ag-quota-share-form-row');
            const weightsInput = buildEl(panelDoc, 'input', 'ag-quota-share-input');
            weightsInput.type = 'text';
            weightsInput.value = shareDraftWeights;
            weightsInput.placeholder = '1:4:0.1';
            weightsInput.setAttribute('data-quota-share-weights-input', 'true');
            weightsInput.addEventListener('input', (e) => {
              shareDraftWeights = e?.target?.value ?? '';
            });

            const saveWeightsBtn = buildEl(panelDoc, 'button', 'ag-btn', t(activeLocale, 'share.weightsApply', '保存权重'));
            saveWeightsBtn.type = 'button';
            saveWeightsBtn.setAttribute('data-quota-share-weights-save', 'true');
            saveWeightsBtn.addEventListener('click', () => {
              const formatted = formatShareWeights(shareDraftWeights);
              shareDraftWeights = formatted;
              settings = { ...settings, localShareWeights: formatted };
              void updatePluginSetting('localShareWeights', formatted);
              renderPanel();
            });

            weightsRow.appendChild(weightsInput);
            weightsRow.appendChild(saveWeightsBtn);
            drawer.appendChild(weightsRow);

            shareCard.appendChild(drawer);
          }
        }

        panelNode.appendChild(shareCard);
      }
    }

    if (lastRefreshError) {
      const errCard = buildEl(panelDoc, 'div', 'settings-card-box ag-quota-status-card');
      errCard.setAttribute('data-tone', 'danger');
      errCard.setAttribute('role', 'alert');
      errCard.appendChild(buildEl(panelDoc, 'div', 'ag-quota-status-title', t(activeLocale, 'panel.refreshFailed', '配额刷新失败')));
      errCard.appendChild(buildEl(panelDoc, 'div', 'ag-quota-status-desc', t(activeLocale, 'panel.refreshFailedHint', { error: lastRefreshError })));
      panelNode.appendChild(errCard);
    }

    const allAccounts = Array.isArray(latestSnapshot?.accounts) ? latestSnapshot.accounts : [];
    const showMultiAccounts = settings.showAllVaultAccounts && allAccounts.length > 1;
    let activeViewAccount = null;

    if (showMultiAccounts) {
      activeViewAccount = allAccounts.find((a) => a.accountId === selectedAccountId)
        || allAccounts.find((a) => a.isActive)
        || allAccounts[0];
      selectedAccountId = activeViewAccount?.accountId || '';

      const accCard = buildEl(panelDoc, 'div', 'settings-card-box ag-quota-accounts-card');
      accCard.setAttribute('data-quota-multi-accounts', 'true');
      const accHead = buildEl(panelDoc, 'div', 'ag-card-title');
      accHead.appendChild(buildEl(panelDoc, 'span', '', t(activeLocale, 'accounts.title', '多账号配额')));

      const refreshAllBtn = buildEl(
        panelDoc,
        'button',
        'ag-btn',
        accountsRefreshPending
          ? t(activeLocale, 'accounts.refreshingAll', '刷新中...')
          : t(activeLocale, 'accounts.refreshAll', '刷新全部')
      );
      refreshAllBtn.type = 'button';
      refreshAllBtn.disabled = accountsRefreshPending;
      refreshAllBtn.setAttribute('data-quota-refresh-accounts', 'true');
      refreshAllBtn.addEventListener('click', () => {
        void triggerInactiveAccountsRefresh({ force: true, trigger: 'manual' });
      });
      accHead.appendChild(refreshAllBtn);
      accCard.appendChild(accHead);

      const accList = buildEl(panelDoc, 'div', 'ag-quota-accounts-list');
      for (const acc of allAccounts) {
        const isSel = acc.accountId === selectedAccountId;
        const pill = buildEl(panelDoc, 'button', 'ag-quota-account-pill');
        pill.type = 'button';
        pill.setAttribute('data-selected', isSel ? 'true' : 'false');
        pill.setAttribute('data-quota-account-id', String(acc.accountId || ''));
        const nameText = acc.label || acc.email || acc.accountId || '';
        pill.appendChild(buildEl(panelDoc, 'span', '', nameText));

        const srcBadgeText = acc.isActive
          ? t(activeLocale, 'accounts.badge.active', '当前')
          : acc.source === 'cli-profile'
            ? t(activeLocale, 'accounts.badge.cliProfile', 'CLI 实时')
            : acc.source === 'cached'
              ? t(activeLocale, 'accounts.badge.cached', '缓存快照')
              : t(activeLocale, 'accounts.badge.none', '暂无快照');
        const srcBadge = buildEl(panelDoc, 'span', 'ag-chip', srcBadgeText);
        if (acc.isActive) srcBadge.setAttribute('data-tone', 'ok');
        else if (acc.source === 'cli-profile') srcBadge.setAttribute('data-tone', 'accent');
        else if (acc.resetPassed || acc.source === 'none' || (acc.source === 'cached' && acc.stale)) {
          srcBadge.setAttribute('data-tone', 'warn');
        }
        pill.appendChild(srcBadge);

        if (typeof acc.tightestFraction === 'number' && Number.isFinite(acc.tightestFraction)) {
          const pctVal = isUsedMode
            ? Math.round((1 - acc.tightestFraction) * 100)
            : Math.round(acc.tightestFraction * 100);
          pill.appendChild(buildEl(panelDoc, 'span', 'ag-muted', `${pctVal}%`));
        }

        pill.addEventListener('click', () => {
          selectedAccountId = acc.accountId;
          ensureProfilesLoaded();
          renderPanel();
        });
        accList.appendChild(pill);
      }
      accCard.appendChild(accList);

      if (activeViewAccount && !activeViewAccount.isActive) {
        if (Number.isFinite(Number(activeViewAccount.updatedAt)) && Number(activeViewAccount.updatedAt) > 0) {
          const relTime = formatRelativeUpdatedTime(activeViewAccount.updatedAt, activeLocale, nowFn());
          if (relTime) {
            const metaRow = buildEl(
              panelDoc,
              'div',
              'ag-muted ag-quota-account-meta',
              t(activeLocale, 'accounts.updatedAgo', { time: relTime })
            );
            metaRow.setAttribute('data-quota-account-updated-ago', 'true');
            metaRow.setAttribute('data-stale', activeViewAccount.stale ? 'true' : 'false');
            accCard.appendChild(metaRow);
          }
        }
        if (activeViewAccount.backoff?.active) {
          const code = Number(activeViewAccount.backoff.statusCode || 429);
          accCard.appendChild(buildEl(panelDoc, 'div', 'ag-muted', t(activeLocale, 'accounts.rateLimited', { code })));
        } else if (activeViewAccount.resetPassed) {
          accCard.appendChild(buildEl(panelDoc, 'div', 'ag-muted', t(activeLocale, 'accounts.resetPassedHint')));
        }
        if (!activeViewAccount.unlinkedProfile) {
          ensureProfilesLoaded();
          const bindRow = buildEl(panelDoc, 'div', 'ag-quota-account-bind-row');
          const selectEl = buildEl(panelDoc, 'select', 'ag-quota-preset-select');
          selectEl.setAttribute('data-quota-bind-select', 'true');
          const emptyOpt = buildEl(panelDoc, 'option', '', t(activeLocale, 'accounts.selectProfile', '选择 CLI Profile...'));
          emptyOpt.value = '';
          selectEl.appendChild(emptyOpt);
          for (const prof of discoveredProfiles) {
            const opt = buildEl(panelDoc, 'option', '', prof.name);
            opt.value = prof.name;
            if (activeViewAccount.profileName === prof.name) opt.selected = true;
            selectEl.appendChild(opt);
          }
          if (activeViewAccount.profileName && !discoveredProfiles.some((p) => p.name === activeViewAccount.profileName)) {
            const curOpt = buildEl(panelDoc, 'option', '', activeViewAccount.profileName);
            curOpt.value = activeViewAccount.profileName;
            curOpt.selected = true;
            selectEl.appendChild(curOpt);
          }
          bindRow.appendChild(selectEl);

          const bindBtn = buildEl(
            panelDoc,
            'button',
            'ag-btn',
            activeViewAccount.profileName
              ? t(activeLocale, 'accounts.unbindProfile', '解绑')
              : t(activeLocale, 'accounts.bindProfile', '绑定 Profile')
          );
          bindBtn.type = 'button';
          bindBtn.disabled = bindProfilePending;
          bindBtn.setAttribute('data-quota-bind-btn', 'true');
          bindBtn.addEventListener('click', () => {
            if (bindProfilePending) return;
            const nextProfile = activeViewAccount.profileName && selectEl.value === activeViewAccount.profileName
              ? ''
              : selectEl.value;
            bindProfilePending = true;
            renderPanel();
            void Promise.resolve(ctx.bridge?.post?.('/bind-profile', {
              accountId: activeViewAccount.accountId,
              profileName: nextProfile
            }))
              .then((/** @type {any} */ res) => {
                if (res?.ok && Array.isArray(res.accounts) && latestSnapshot) {
                  latestSnapshot = { ...latestSnapshot, accounts: res.accounts };
                }
              })
              .catch(() => {})
              .finally(() => {
                bindProfilePending = false;
                renderPanel();
              });
          });
          bindRow.appendChild(bindBtn);
          accCard.appendChild(bindRow);

          if (profilesLoaded && discoveredProfiles.length === 0 && !activeViewAccount.profileName) {
            const noProfEl = buildEl(
              panelDoc,
              'div',
              'ag-muted',
              t(activeLocale, 'accounts.noProfilesFound', '未在配置目录发现已登录的 CLI Profile')
            );
            noProfEl.setAttribute('data-quota-no-profiles', 'true');
            accCard.appendChild(noProfEl);
          }
        }
      }

      panelNode.appendChild(accCard);
    }

    if (consentPending) {
      const consentCard = buildEl(panelDoc, 'div', 'settings-card-box');
      consentCard.setAttribute('data-quota-cli-consent', 'true');
      const consentHead = buildEl(panelDoc, 'div', 'ag-card-title');
      consentHead.appendChild(buildEl(panelDoc, 'span', '', t(activeLocale, 'cli.consent.title')));
      consentCard.appendChild(consentHead);
      consentCard.appendChild(buildEl(panelDoc, 'div', 'ag-muted', t(activeLocale, 'cli.consent.body')));

      const consentActions = buildEl(panelDoc, 'div', 'ag-channels-row');
      const acceptBtn = buildEl(panelDoc, 'button', 'ag-btn ag-btn-primary', t(activeLocale, 'cli.consent.accept'));
      acceptBtn.type = 'button';
      acceptBtn.disabled = consentActionPending;
      acceptBtn.setAttribute('data-quota-cli-accept', 'true');
      acceptBtn.addEventListener('click', () => {
        lastActivityAt = nowFn();
        isIdle = false;
        void handleConsentDecision('accept');
      });

      const declineBtn = buildEl(panelDoc, 'button', 'ag-btn', t(activeLocale, 'cli.consent.decline'));
      declineBtn.type = 'button';
      declineBtn.disabled = consentActionPending;
      declineBtn.setAttribute('data-quota-cli-decline', 'true');
      declineBtn.addEventListener('click', () => {
        lastActivityAt = nowFn();
        isIdle = false;
        void handleConsentDecision('decline');
      });

      consentActions.appendChild(acceptBtn);
      consentActions.appendChild(declineBtn);
      consentCard.appendChild(consentActions);
      panelNode.appendChild(consentCard);
    }

    if (latestSnapshot?.cliStatus && latestSnapshot.cliStatus.state && latestSnapshot.cliStatus.state !== 'ok') {
      const statusCard = buildEl(panelDoc, 'div', 'settings-card-box ag-quota-status-card');
      statusCard.setAttribute('data-quota-cli-status', latestSnapshot.cliStatus.state);
      const isDangerStatus = latestSnapshot.cliStatus.state === 'circuit-breaker' || latestSnapshot.cliStatus.state === 'error';
      statusCard.setAttribute('data-tone', isDangerStatus ? 'danger' : 'warn');
      let statusText = latestSnapshot.cliStatus.message || '';
      if (latestSnapshot.cliStatus.state === 'sign_in_required') {
        statusText = t(activeLocale, 'cli.status.signInHold', statusText);
      } else if (latestSnapshot.cliStatus.state === 'circuit-breaker') {
        statusText = t(activeLocale, 'cli.status.circuitBreaker', statusText);
      }
      statusCard.appendChild(buildEl(panelDoc, 'div', 'ag-quota-status-title', isDangerStatus ? t(activeLocale, 'panel.sourceError', '配额源异常') : t(activeLocale, 'panel.sourceWarn', '配额源提示')));
      statusCard.appendChild(buildEl(panelDoc, 'div', 'ag-quota-status-desc', statusText));
      panelNode.appendChild(statusCard);
    }

    const displayPools = activeViewAccount && !activeViewAccount.isActive
      ? (Array.isArray(activeViewAccount.pools) ? activeViewAccount.pools : [])
      : (Array.isArray(latestSnapshot?.pools) ? latestSnapshot.pools : []);

    if (!latestSnapshot || !displayPools.length) {
      const empty = buildEl(panelDoc, 'div', 'settings-card-box ag-quota-empty');
      empty.appendChild(buildEl(panelDoc, 'div', 'ag-card-title', t(activeLocale, 'panel.noData', '暂无配额数据')));
      empty.appendChild(buildEl(
        panelDoc,
        'div',
        'ag-muted',
        activeViewAccount && !activeViewAccount.isActive
          ? t(activeLocale, 'accounts.noSnapshotHint')
          : t(activeLocale, 'panel.noDataHint')
      ));
      panelNode.appendChild(empty);
      return;
    }

    for (const p of displayPools) {
      const pTitle = getLocalizedPoolTitle(p, activeLocale);
      const card = buildEl(panelDoc, 'div', 'settings-card-box');
      const cardHead = buildEl(panelDoc, 'div', 'ag-card-title');
      cardHead.appendChild(buildEl(panelDoc, 'span', '', pTitle));
      const poolChipText = formatSummaryChipText(p.tightestFraction, p.tightestPercentText, p.highestUsedPercentText, activeLocale);
      const poolChip = buildEl(panelDoc, 'span', 'ag-chip', poolChipText);
      const poolTone = fractionTone(p.tightestFraction);
      if (poolTone !== 'ok') poolChip.setAttribute('data-tone', poolTone);
      cardHead.appendChild(poolChip);
      card.appendChild(cardHead);

      const rows = [];
      if (p.fiveHourBucket) rows.push({ prefix: `5h ${modeLabel}:`, bucket: p.fiveHourBucket });
      if (p.weeklyBucket) rows.push({ prefix: t(activeLocale, 'panel.weeklyPrefix', { mode: modeLabel }), bucket: p.weeklyBucket });
      if (!rows.length && Array.isArray(p.buckets)) {
        for (let bIdx = 0; bIdx < p.buckets.length; bIdx++) {
          const b = p.buckets[bIdx];
          const wShort = inferWindowMeta(b, bIdx, activeLocale).windowShort || b.windowShort || b.windowKey;
          rows.push({ prefix: `${wShort} ${modeLabel}:`, bucket: b });
        }
      }

      for (const r of rows) {
        const b = r.bucket;
        const remFrac = typeof b.remainingFraction === 'number' && Number.isFinite(b.remainingFraction)
          ? Math.max(0, Math.min(1, b.remainingFraction))
          : 0;
        const displayFrac = isUsedMode ? (1 - remFrac) : remFrac;
        const pctNum = Math.max(0, Math.min(100, Math.round(displayFrac * 100)));
        const statText = formatPoolStatText(b, settings.quotaDisplayMode, activeLocale);
        const barRow = buildEl(panelDoc, 'div', 'ag-bar-row');
        const meta = buildEl(panelDoc, 'div', 'ag-bar-meta');
        meta.appendChild(buildEl(panelDoc, 'span', '', `${r.prefix} ${statText}`));
        const cdText = formatBucketCountdown(b, activeLocale, nowFn());
        meta.appendChild(buildEl(panelDoc, 'span', 'ag-muted', cdText ? t(activeLocale, 'panel.resetPrefix', { text: cdText }) : (b.resetTimeText || '')));
        barRow.appendChild(meta);

        const track = buildEl(panelDoc, 'div', 'ag-progress-track');
        track.setAttribute('role', 'progressbar');
        track.setAttribute('aria-label', `${pTitle} ${r.prefix}`);
        track.setAttribute('aria-valuemin', '0');
        track.setAttribute('aria-valuemax', '100');
        track.setAttribute('aria-valuenow', String(pctNum));
        const fill = buildEl(panelDoc, 'div', 'ag-progress-fill');
        const bTone = fractionTone(b.remainingFraction);
        if (bTone !== 'ok') fill.setAttribute('data-tone', bTone);
        fill.style?.setProperty?.('width', `${pctNum}%`);
        track.appendChild(fill);
        barRow.appendChild(track);
        card.appendChild(barRow);
      }

      panelNode.appendChild(card);
    }
  }

  async function renderUnit() {
    renderSidebarDock();
    const hideTopbarForSidebar = settings.quotaDisplayLocation === 'sidebar-bottom' && !sidebarFallbackActive && sidebarCard.isMounted();
    if (unitNode?.style) {
      if (hideTopbarForSidebar) {
        unitNode.style.setProperty?.('display', 'none');
      } else {
        unitNode.style.removeProperty?.('display');
      }
    }
    const activeLocale = resolveActiveLocale();
    const text = formatQuotaBadgeText(latestSnapshot, {
      topbarCountdownMode: settings.topbarCountdownMode,
      quotaDisplayMode: settings.quotaDisplayMode,
      locale: activeLocale
    });
    const minFrac = [latestSnapshot?.gemini?.remainingFraction, latestSnapshot?.claude?.remainingFraction]
      .filter((v) => typeof v === 'number')
      .sort((a, b) => a - b)[0];
    const ruleMatch = evaluateCapsuleColorRules(latestSnapshot, settings.capsuleColorRules, activeLocale);
    const accentColor = ruleMatch.matched ? ruleMatch.color : '';
    const unitTone = ruleMatch.matched ? ruleMatch.tone : '';
    const iconSvg = buildQuotaDotSvg(minFrac, accentColor);
    const baseTitle = settings.quotaDisplayMode === 'used'
      ? t(activeLocale, 'unit.titleUsed', '额度监控 · 已使用')
      : t(activeLocale, 'unit.titleRemaining', '额度监控 · 剩余');
    let title = ruleMatch.matched
      ? `${baseTitle}${t(activeLocale, 'unit.ruleMatched', { summary: ruleMatch.rule.summary })}`
      : baseTitle;
    if (latestSnapshot?.backoff?.active) {
      const statusCode = Number(latestSnapshot.backoff.statusCode || 429);
      title = `${title}${t(activeLocale, 'unit.backoff', { code: statusCode })}`;
    }

    if (typeof ctx.topbar?.updateUnit === 'function') {
      try {
        await ctx.topbar.updateUnit('quota', {
          label: text,
          iconSvg,
          tone: unitTone,
          accentColor,
          title
        });
        return;
      } catch {}
    }

    if (!unitNode) return;
    unitNode.setAttribute?.('title', title);
    const tone = unitTone || 'ok';
    const unitDoc = unitNode.ownerDocument || docRef || globalThis.document;
    if (unitDoc?.createElement) {
      unitNode.textContent = '';
      const dot = buildEl(unitDoc, 'span', 'ag-unit-dot');
      dot.setAttribute('data-level', tone);
      if (accentColor) dot.style?.setProperty?.('background', accentColor);
      const lbl = buildEl(unitDoc, 'span', 'ag-unit-label', text);
      unitNode.appendChild(dot);
      unitNode.appendChild(lbl);
    } else {
      unitNode.textContent = text;
    }
    if (unitTone) {
      unitNode.setAttribute?.('data-tone', unitTone);
      unitNode.setAttribute?.('data-risk', unitTone);
    } else {
      unitNode.removeAttribute?.('data-tone');
      unitNode.removeAttribute?.('data-risk');
    }
    if (accentColor) {
      unitNode.setAttribute?.('data-custom-color', accentColor);
      unitNode.style?.setProperty?.('--ag-unit-custom-color', accentColor);
    } else {
      unitNode.removeAttribute?.('data-custom-color');
      unitNode.style?.removeProperty?.('--ag-unit-custom-color');
    }
  }

  function scheduleBackoffResume(untilMs) {
    if (isDisposed) return;
    if (backoffResumeTimer && scheduledBackoffUntilMs === untilMs) return;
    clearBackoffResumeTimer();
    const scheduledAt = nowFn();
    const delayMs = Math.max(1, Math.min(2147483647, untilMs - scheduledAt));
    scheduledBackoffUntilMs = untilMs;
    backoffResumeTimer = setTimeout(() => {
      backoffResumeTimer = null;
      scheduledBackoffUntilMs = 0;
      if (isDisposed) return;
      const curNow = nowFn();
      if (curNow < backoffUntilMs && curNow > scheduledAt) {
        scheduleBackoffResume(backoffUntilMs);
        return;
      }
      backoffUntilMs = 0;
      if (isDocumentHidden(docRef)) {
        stopPollLoop();
        return;
      }
      if (isUserIdle(curNow)) {
        isIdle = true;
        stopPollLoop();
        return;
      }
      void refresh(false).then(() => {
        if (!isDisposed) syncPollSchedule();
      });
    }, delayMs);
  }

  function syncBackoffState(snap) {
    const nowMs = nowFn();
    if (isSnapshotBackoffActive(snap, nowMs)) {
      const untilMs = Number(snap.backoff.backoffUntilMs);
      backoffUntilMs = untilMs;
      stopPollLoop();
      scheduleBackoffResume(untilMs);
      return true;
    }
    backoffUntilMs = 0;
    clearBackoffResumeTimer();
    return false;
  }

  function onPollTick({ reschedule = false } = {}) {
    if (isDisposed) return;
    const nowMs = nowFn();
    if (isDocumentHidden(docRef)) {
      stopPollLoop();
      return;
    }
    if (isUserIdle(nowMs)) {
      isIdle = true;
      stopPollLoop();
      return;
    }
    if (isInBackoff(nowMs) || isCliPollingHeld()) {
      stopPollLoop();
      return;
    }
    void refresh(false);
    if (reschedule && !isDisposed) {
      syncPollSchedule(true);
    }
  }

  function syncPollSchedule(forceReschedule = false) {
    if (isDisposed) {
      stopPollLoop();
      return;
    }
    const nowMs = nowFn();
    if (isDocumentHidden(docRef) || isIdle || isUserIdle(nowMs) || isInBackoff(nowMs) || isCliPollingHeld()) {
      if (!isDocumentHidden(docRef) && !isInBackoff(nowMs) && isUserIdle(nowMs)) {
        isIdle = true;
      }
      stopPollLoop();
      return;
    }
    if (
      !forceReschedule &&
      typeof stopPoll === 'function' &&
      pollIntervalActiveMs === settings.pollIntervalMs &&
      pollJitterActivePct === settings.pollJitterPercent
    ) {
      return;
    }
    stopPollLoop();
    pollIntervalActiveMs = settings.pollIntervalMs;
    pollJitterActivePct = settings.pollJitterPercent;
    const nextDelayMs = computeNextPollDelayMs(settings.pollIntervalMs, settings.pollJitterPercent, randomFn);
    if (settings.pollJitterPercent > 0) {
      let fired = false;
      stopPoll = ctx.schedule.every(nextDelayMs, () => {
        if (fired) return;
        fired = true;
        stopPollLoop();
        onPollTick({ reschedule: true });
      });
    } else {
      stopPoll = ctx.schedule.every(nextDelayMs, () => onPollTick({ reschedule: false }));
    }
  }

  function resumeIfEligible() {
    if (isDisposed) return;
    const nowMs = nowFn();
    if (isDocumentHidden(docRef)) {
      stopPollLoop();
      return;
    }
    if (isInBackoff(nowMs) || isCliPollingHeld()) {
      stopPollLoop();
      return;
    }
    if (isUserIdle(nowMs)) {
      isIdle = true;
      stopPollLoop();
      return;
    }
    if (!latestSnapshot || !isSnapshotFresh(latestSnapshot, nowMs, settings.pollIntervalMs, settings.pollJitterPercent)) {
      void refresh(false);
    }
    syncPollSchedule();
  }

  function onVisibilityChange() {
    if (isDisposed) return;
    if (isDocumentHidden(docRef)) {
      stopPollLoop();
      return;
    }
    const nowMs = nowFn();
    lastActivityAt = nowMs;
    lastActivityThrottleAt = nowMs;
    isIdle = false;
    resumeIfEligible();
  }

  function onUserActivity() {
    if (isDisposed) return;
    const nowMs = nowFn();
    const wasIdle = isIdle || isUserIdle(nowMs);
    lastActivityAt = nowMs;
    reportLocalCycleActivity(nowMs);
    if (wasIdle) {
      lastActivityThrottleAt = nowMs;
      isIdle = false;
      resumeIfEligible();
      return;
    }
    if (nowMs - lastActivityThrottleAt < ACTIVITY_THROTTLE_MS) {
      return;
    }
    lastActivityThrottleAt = nowMs;
    if (!stopPoll && !isDocumentHidden(docRef) && !isInBackoff(nowMs)) {
      resumeIfEligible();
    }
  }

  function onWindowFocus() {
    if (isDisposed || isDocumentHidden(docRef)) return;
    const nowMs = nowFn();
    const shouldResume = isIdle || isUserIdle(nowMs) || !stopPoll;
    lastActivityAt = nowMs;
    lastActivityThrottleAt = nowMs;
    isIdle = false;
    if (shouldResume) {
      resumeIfEligible();
    }
  }

  function onWindowBlur() {
    if (isDisposed) return;
    if (isDocumentHidden(docRef)) {
      stopPollLoop();
    }
  }

  async function refresh(force = false) {
    if (isDisposed) return null;
    if (!force && isInBackoff(nowFn())) {
      return latestSnapshot;
    }
    if (!force && activeRefreshPromise) {
      return activeRefreshPromise;
    }
    if (force) {
      isManualRefreshing = true;
      lastRefreshError = '';
      renderPanel();
    }
    const run = (async () => {
      try {
        const snap = await ctx.bridge.post(force ? '/refresh' : '/snapshot', {});
        if (isDisposed) return null;
        if (snap) {
          lastRefreshError = '';
          latestSnapshot = snap;
          syncBackoffState(snap);
          await renderUnit();
          if (isDisposed) return snap;
          renderPanel();
          syncPollSchedule();
          try { await ctx.state?.set?.(STATE_KEY_SNAPSHOT, snap); } catch {}
        }
        return snap;
      } catch (err) {
        if (force && !isDisposed) {
          lastRefreshError = err?.message ? String(err.message) : t(resolveActiveLocale(), 'panel.requestFailed', 'Request failed');
          renderPanel();
        }
        return null;
      } finally {
        if (force && !isDisposed) {
          isManualRefreshing = false;
          renderPanel();
        }
        if (activeRefreshPromise === run) {
          activeRefreshPromise = null;
        }
      }
    })();
    if (!force) {
      activeRefreshPromise = run;
    }
    return run;
  }

  function ensureProfilesLoaded() {
    if (profilesLoaded || profilesFetchPending || typeof ctx.bridge?.post !== 'function') return;
    profilesFetchPending = true;
    void Promise.resolve(ctx.bridge.post('/profiles', {}))
      .then((/** @type {any} */ res) => {
        if (isDisposed) return;
        if (Array.isArray(res?.profiles)) {
          discoveredProfiles = res.profiles;
        }
        profilesLoaded = true;
      })
      .catch(() => {})
      .finally(() => {
        profilesFetchPending = false;
        if (!isDisposed) renderPanel();
      });
  }

  function triggerInactiveAccountsRefresh({ force = false, trigger = 'manual' } = {}) {
    if (accountsRefreshPending || typeof ctx.bridge?.post !== 'function') return Promise.resolve(null);
    accountsRefreshPending = true;
    renderPanel();
    return Promise.resolve(
      ctx.bridge.post('/refresh-accounts', { force, trigger, locale: resolveActiveLocale() })
    )
      .then((/** @type {any} */ res) => {
        if (isDisposed) return res;
        if (res?.snapshot && isValidQuotaSnapshot(res.snapshot)) {
          latestSnapshot = res.snapshot;
        } else if (Array.isArray(res?.accounts) && latestSnapshot) {
          latestSnapshot = { ...latestSnapshot, accounts: res.accounts, accountsUpdatedAt: nowFn() };
        }
        return res;
      })
      .catch(() => null)
      .finally(() => {
        accountsRefreshPending = false;
        if (!isDisposed) renderPanel();
      });
  }

  popover = ctx.topbar.registerPopover({
    id: 'quota-panel',
    anchorId: 'quota',
    title: t(resolveActiveLocale(), 'panel.title', '额度监控'),
    render(bodyNode) {
      bodyNode.id = 'agy-quota-panel';
      panelNode = bodyNode;
      renderPanel();
    },
    onToggle(open) {
      isPopoverOpen = Boolean(open);
      lastActivityAt = nowFn();
      lastActivityThrottleAt = lastActivityAt;
      isIdle = false;
      if (isPopoverOpen) {
        switcher.syncNativeState();
        visibilityManager.syncAll();
        renderPanel();
        const curNow = nowFn();
        if (!isInBackoff(curNow) && (!latestSnapshot || !isSnapshotFresh(latestSnapshot, curNow, settings.pollIntervalMs, settings.pollJitterPercent))) {
          void refresh(false);
        }
        const hasInactiveAccounts = Array.isArray(latestSnapshot?.accounts) &&
          latestSnapshot.accounts.some((a) => a && !a.isActive);
        if (settings.showAllVaultAccounts && hasInactiveAccounts && settings.inactiveAccountRefreshMode === 'on_open') {
          if (!accountsRefreshPending && (!lastInactiveOnOpenAt || curNow - lastInactiveOnOpenAt >= inactiveOnOpenCooldownMs)) {
            lastInactiveOnOpenAt = curNow;
            void triggerInactiveAccountsRefresh({ force: false, trigger: 'on_open' });
          }
        }
        if (settings.showAllVaultAccounts && Array.isArray(latestSnapshot?.accounts) && latestSnapshot.accounts.length > 1) {
          ensureProfilesLoaded();
        }
        syncPollSchedule();
      }
    }
  });
  disposers.push(() => popover?.dispose());

  const stopUnit = ctx.topbar.registerUnit({
    id: 'quota',
    order: 30,
    label: t(resolveActiveLocale(), 'unit.loading', '额度 --'),
    iconSvg: buildQuotaDotSvg(null),
    render(node) {
      unitNode = node;
    },
    onClick() {
      popover?.toggle();
    }
  });
  disposers.push(stopUnit);

  const stopSettingsSub = typeof ctx.settings?.onChange === 'function'
    ? ctx.settings.onChange((nextValues) => {
        if (isDisposed) return;
        const prevPoll = settings.pollIntervalMs;
        const prevJitter = settings.pollJitterPercent;
        const prevCliEnabled = settings.quotaUsageEnabled;
        const prevShowAllAccounts = settings.showAllVaultAccounts;
        const prevInactiveMode = settings.inactiveAccountRefreshMode;
        settings = normalizeQuotaSettings(nextValues);
        if (
          prevShowAllAccounts !== settings.showAllVaultAccounts ||
          prevInactiveMode !== settings.inactiveAccountRefreshMode
        ) {
          lastInactiveOnOpenAt = 0;
        }
        visibilityManager.setEnabled(settings.enableModelVisibilityManager);
        visibilityManager.setHiddenModels(settings.hiddenModels);
        switcher.setShortcuts(settings.modelShortcuts);
        switcher.setHiddenModels(settings.hiddenModels);
        switcher.setEffortEnabled(settings.enableEffortQuickSwitch);
        shareDraftWeights = settings.localShareWeights || '1:4:0.1';
        if (settings.quotaDisplayLocation === 'topbar') {
          sidebarFallbackActive = false;
        }
        if (prevCliEnabled && !settings.quotaUsageEnabled) {
          cliConsentStatus = null;
          if (latestSnapshot?.source === 'cli') {
            void refresh(true);
          }
        } else if (!prevCliEnabled && settings.quotaUsageEnabled) {
          void syncCliConsentStatus();
        }
        void renderUnit();
        renderPanel();
        if (settings.pollIntervalMs !== prevPoll || settings.pollJitterPercent !== prevJitter) {
          syncPollSchedule(true);
        }
      })
    : () => {};
  disposers.push(stopSettingsSub);

  const stopStateSub = typeof ctx.state?.subscribe === 'function'
    ? ctx.state.subscribe(STATE_KEY_SNAPSHOT, (rawVal) => {
        if (isDisposed) return;
        const snap = unwrapStateSnapshot(rawVal);
        if (!isValidQuotaSnapshot(snap)) return;
        if (isSameSnapshotState(latestSnapshot, snap)) return;
        if (isOlderSnapshot(snap, latestSnapshot)) return;
        latestSnapshot = snap;
        syncBackoffState(snap);
        void renderUnit();
        renderPanel();
        syncPollSchedule();
      })
    : () => {};
  if (typeof stopStateSub === 'function') {
    disposers.push(stopStateSub);
  }

  if (docRef && typeof docRef.addEventListener === 'function') {
    docRef.addEventListener('visibilitychange', onVisibilityChange);
    disposers.push(() => docRef.removeEventListener?.('visibilitychange', onVisibilityChange));
    for (const evName of ACTIVITY_EVENTS) {
      const listenerOpts = (evName === 'pointerdown' || evName === 'mousedown' || evName === 'wheel' || evName === 'touchstart')
        ? { passive: true }
        : undefined;
      docRef.addEventListener(evName, onUserActivity, listenerOpts);
      disposers.push(() => docRef.removeEventListener?.(evName, onUserActivity));
    }
  }

  if (winRef && winRef !== docRef && typeof winRef.addEventListener === 'function') {
    winRef.addEventListener('focus', onWindowFocus);
    winRef.addEventListener('blur', onWindowBlur);
    disposers.push(
      () => winRef.removeEventListener?.('focus', onWindowFocus),
      () => winRef.removeEventListener?.('blur', onWindowBlur)
    );
  }

  const rawState = typeof ctx.state?.get === 'function'
    ? await Promise.resolve(ctx.state.get(STATE_KEY_SNAPSHOT)).catch(() => null)
    : null;
  if (isDisposed) return;

  const initialSnap = unwrapStateSnapshot(rawState);
  if (isValidQuotaSnapshot(initialSnap)) {
    latestSnapshot = initialSnap;
    syncBackoffState(initialSnap);
    await renderUnit();
    if (isDisposed) return;
    renderPanel();
  }

  const curNow = nowFn();
  const needsInitialFetch =
    !isInBackoff(curNow) &&
    !isDocumentHidden(docRef) &&
    (!latestSnapshot || !isSnapshotFresh(latestSnapshot, curNow, settings.pollIntervalMs, settings.pollJitterPercent));

  if (needsInitialFetch) {
    await refresh(false);
  } else if (!latestSnapshot) {
    await renderUnit();
    renderPanel();
  }
  if (isDisposed) return;

  if (settings.quotaUsageEnabled) {
    void syncCliConsentStatus();
  }

  const applyLocaleValue = (val) => {
    if (isDisposed) return;
    const next = extractLocaleFromState(val);
    if (!next || next === cachedHostLocale) return;
    cachedHostLocale = next;
    try {
      popover?.setTitle?.(t(resolveActiveLocale(), 'panel.title', '额度监控'));
    } catch {}
    renderPanel();
    void renderUnit();
  };
  if (typeof ctx.state?.get === 'function') {
    try {
      Promise.resolve(ctx.state.get('state:host.locale@1')).then(applyLocaleValue).catch(() => {});
    } catch {}
  }
  if (typeof ctx.state?.subscribe === 'function') {
    const stopLocaleSub = ctx.state.subscribe('state:host.locale@1', applyLocaleValue);
    if (typeof stopLocaleSub === 'function') disposers.push(stopLocaleSub);
  }

  syncPollSchedule();
}

function dispose() {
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
  IDLE_TIMEOUT_MS,
  INACTIVE_ON_OPEN_COOLDOWN_MS,
  normalizePollJitterPercent,
  computeNextPollDelayMs,
  getPassiveFreshWindowMs,
  normalizeQuotaSettings,
  formatQuotaBadgeText,
  formatRelativeUpdatedTime,
  getLocaleDict,
  t,
  mount,
  dispose
};
