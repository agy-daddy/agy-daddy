'use strict';

const {
  formatTokensShort,
  formatReferenceCost,
  formatThresholdLabel,
  resolveThresholdTokens,
  evaluateCacheDiagnostics,
  getRingAccentToken
} = require('./context-analyzer');
const {
  renderBenchmarkBarChartSvg,
  renderBenchmarkTrendSvg
} = require('./speed-benchmark');
const {
  PULSE_CAPSULE_CSS,
  buildDualRatioSvg,
  formatSpeedCompact,
  buildCapsuleSegments,
  buildCapsuleTooltip,
  createPulseCapsuleController
} = require('./pulse-capsule');
const { CONTEXT_PANEL_CSS } = require('./panel-styles');
const { createStreamSpeedTracker } = require('./stream-speed-tracker');
const {
  normalizeLocale,
  extractLocaleFromState,
  resolveLocale,
  t,
  translateAlertMessage,
  translateCacheDiag
} = require('./i18n');

let disposers = [];

const STATUS_BADGE_TONES = Object.freeze({
  estimated: 'muted',
  exceeded: 'danger',
  network: 'danger',
  quota_exhausted: 'danger',
  rate_limited: 'warn',
  auth_error: 'danger',
  service_unavailable: 'warn',
  canceled: 'muted',
  failed: 'danger'
});

function formatStatusBadge(snap, liveSpeed = null, locale = 'zh-CN') {
  const norm = normalizeLocale(locale) || 'zh-CN';
  if (liveSpeed?.active) {
    return { text: t(norm, 'status.streaming'), tone: '' };
  }
  const status = String(snap?.status || '').trim();
  if (!status || status === 'reported' || status === 'idle' || status === 'pending') {
    return null;
  }
  const tone = STATUS_BADGE_TONES[status];
  if (tone === undefined) return null;
  return { text: t(norm, `status.${status}`), tone };
}

const OFFICIAL_CONTEXT_INDICATOR_SELECTOR = '[data-testid="context-usage-indicator"]';

function findOfficialContextIndicator(target) {
  if (!target) return null;
  const el = target.nodeType === 3 ? target.parentElement : target;
  if (!el) return null;
  if (typeof el.matches === 'function' && el.matches(OFFICIAL_CONTEXT_INDICATOR_SELECTOR)) {
    return el;
  }
  if (typeof el.closest === 'function') {
    return el.closest(OFFICIAL_CONTEXT_INDICATOR_SELECTOR);
  }
  let cur = el;
  while (cur) {
    if (typeof cur.getAttribute === 'function' && cur.getAttribute('data-testid') === 'context-usage-indicator') {
      return cur;
    }
    cur = cur.parentElement;
  }
  return null;
}

/** @param {Record<string, any>} [raw] */
function normalizeContextSettings(raw = {}) {
  /** @type {Record<string, any>} */
  const src = raw && typeof raw === 'object' ? raw : {};
  const showContextDisplay = src.showContextDisplay !== false && src.displayLocation !== 'off';
  const attachOfficialContextIndicator = src.attachOfficialContextIndicator === true;
  let displayLocation = 'composer';
  if (src.displayLocation === 'topbar' || src.displayLocation === 'composer') {
    displayLocation = src.displayLocation;
  } else if (src.showPulseCapsule === false) {
    displayLocation = 'topbar';
  }
  const showSpeed = src.showSpeed !== undefined
    ? src.showSpeed !== false
    : src.showSpeedInTopbar !== false;
  const showCost = src.showCost !== false;
  const VALID_COMPACT_POLICIES = new Set(['remind', 'idle_prompt', 'cliff_auto', 'idle_and_cliff']);
  const compactPolicy = VALID_COMPACT_POLICIES.has(src.compactPolicy)
    ? src.compactPolicy
    : 'remind';
  const warnThreshold = String(src.warnThreshold ?? (src.warnThresholdTokens ? String(src.warnThresholdTokens) : '240K')).trim() || '240K';
  const cliffThreshold = String(src.cliffThreshold ?? (src.cliffThresholdTokens ? String(src.cliffThresholdTokens) : '328K')).trim() || '328K';
  return {
    showContextDisplay,
    attachOfficialContextIndicator,
    displayLocation,
    showSpeed,
    showCost,
    showCacheHitBadge: src.showCacheHitBadge !== false,
    showTopbarCompactButton: src.showTopbarCompactButton !== false,
    enableSpeedBenchmark: src.enableSpeedBenchmark !== false,
    pollIntervalMs: Number(src.pollIntervalMs) >= 1000 ? Number(src.pollIntervalMs) : 3000,
    warnThreshold,
    cliffThreshold,
    compactPolicy,
    autoCompactOnCacheDrop: src.autoCompactOnCacheDrop === true,
    autoCompactCooldownMs: Number(src.autoCompactCooldownMs) > 0 ? Number(src.autoCompactCooldownMs) : 300000
  };
}

function formatTopbarRingLabel(snapshot, showSpeed = true, liveSpeed = null, showCost = true) {
  if (!snapshot || !snapshot.hasSession || snapshot.used === null) {
    return '--';
  }
  const ratio = `${formatTokensShort(snapshot.used)}/${formatTokensShort(snapshot.budget)}`;
  const sessionTotal = snapshot.sessionUsage?.totalTokens ?? snapshot.used;
  const parts = [ratio, formatTokensShort(sessionTotal)];
  if (showCost && snapshot.showCost !== false) {
    const costInfo = formatReferenceCost(snapshot.referenceCost);
    if (costInfo && costInfo.hasCost) {
      parts.push(costInfo.compactText);
    }
  }
  if (showSpeed) {
    if (liveSpeed?.active) {
      parts.push(liveSpeed.tps ? `~${formatSpeedCompact(liveSpeed.tps)}` : '…');
    } else if (snapshot.speed?.tps) {
      parts.push(formatSpeedCompact(snapshot.speed.tps));
    }
  }
  return parts.join(' · ');
}

function buildTopbarRingSvg(percent = 0, color = 'var(--ag-custom-token-accent, var(--ag-token-accent-default, currentColor))') {
  const pct = Math.max(0, Math.min(100, Number(percent) || 0));
  const r = 5.2;
  const c = Number((2 * Math.PI * r).toFixed(2));
  const dash = Number(((pct / 100) * c).toFixed(2));
  return `<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">`
    + `<circle cx="7" cy="7" r="${r}" fill="none" stroke="rgba(113,113,122,0.24)" stroke-width="2"/>`
    + `<circle cx="7" cy="7" r="${r}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-dasharray="${dash} ${c}" transform="rotate(-90 7 7)"/>`
    + `</svg>`;
}

function resolveGroupTokens(groupVal) {
  if (typeof groupVal === 'number') return groupVal;
  if (!groupVal || typeof groupVal !== 'object') return 0;
  return Number(groupVal.tokens ?? groupVal.high ?? groupVal.low ?? 0) || 0;
}

function buildSortedGroups(groupsObj, locale = 'zh-CN') {
  if (!groupsObj || typeof groupsObj !== 'object') return [];
  const norm = normalizeLocale(locale) || 'zh-CN';
  const defs = [
    { key: 'system', label: t(norm, 'group.system'), val: resolveGroupTokens(groupsObj.system), present: groupsObj.system !== undefined },
    { key: 'user', label: t(norm, 'group.user'), val: resolveGroupTokens(groupsObj.user), present: groupsObj.user !== undefined },
    { key: 'assistant', label: t(norm, 'group.assistant'), val: resolveGroupTokens(groupsObj.assistant), present: groupsObj.assistant !== undefined },
    { key: 'tool', label: t(norm, 'group.tool'), val: resolveGroupTokens(groupsObj.tool ?? groupsObj.tools), present: groupsObj.tool !== undefined || groupsObj.tools !== undefined },
    { key: 'thinking', label: t(norm, 'group.thinking'), val: resolveGroupTokens(groupsObj.thinking ?? groupsObj.summaries), present: groupsObj.thinking !== undefined || groupsObj.summaries !== undefined }
  ].filter((d) => d.present);

  const hasNonZero = defs.some((d) => d.val > 0);
  return defs
    .filter((d) => !hasNonZero || d.val > 0)
    .sort((a, b) => b.val - a.val);
}

function formatAttachmentMeta(attachments, locale = 'zh-CN') {
  const norm = normalizeLocale(locale) || 'zh-CN';
  const count = Number(attachments?.totals?.count || 0);
  const high = Number(attachments?.totals?.high || 0);
  if (count <= 0) return t(norm, 'att.none');
  return high > 0
    ? t(norm, 'att.countWithTokens', { count, tokens: formatTokensShort(high) })
    : t(norm, 'att.countOnly', { count });
}

function renderPanelHtml(snapshot, onRescan, liveSpeed = null, opts = {}) {
  const locale = normalizeLocale(opts?.locale) || 'zh-CN';
  if (!snapshot || !snapshot.hasSession) {
    return t(locale, 'panel.noSessionText');
  }
  const su = snapshot.sessionUsage || {};
  const sessionTotal = su.totalTokens ?? snapshot.used ?? 0;
  const speedText = liveSpeed?.active
    ? (liveSpeed.tps ? t(locale, 'text.streamingEst', { speed: formatSpeedCompact(liveSpeed.tps) }) : t(locale, 'speed.generating'))
    : (snapshot.speed?.tps ? `${snapshot.speed.tps} tok/s` : '--');
  const badge = formatStatusBadge(snapshot, liveSpeed, locale);
  const statusStr = badge ? ` (${badge.text})` : '';
  const lines = [
    t(locale, 'text.lineModel', { model: snapshot.model || 'Unknown', status: statusStr }),
    t(locale, 'text.lineWindow', {
      used: formatTokensShort(snapshot.used),
      budget: formatTokensShort(snapshot.budget),
      pct: snapshot.percent ?? '--',
      remain: snapshot.remainPercent ?? '--'
    }),
    t(locale, 'text.lineCache', {
      rate: snapshot.cacheHitRate ?? 0,
      cached: formatTokensShort(snapshot.cachedTokens),
      input: formatTokensShort(snapshot.inputTokens)
    }),
    t(locale, 'text.lineSession', {
      total: formatTokensShort(sessionTotal),
      out: formatTokensShort(su.outputTokens ?? snapshot.outputTokens),
      cached: formatTokensShort(su.cachedTokens ?? snapshot.cachedTokens),
      calls: su.callsCount || 0
    })
  ];
  if (opts?.showCost !== false && snapshot.showCost !== false) {
    const costInfo = formatReferenceCost(snapshot.referenceCost);
    if (costInfo && costInfo.hasCost) {
      lines.push(t(locale, 'text.lineCost', { display: costInfo.displayText, currency: costInfo.currency }));
    } else if (costInfo && costInfo.unpriced) {
      lines.push(t(locale, 'text.lineCostUnpriced'));
    }
  }
  lines.push(
    t(locale, 'text.lineSpeed', {
      speed: speedText,
      stream: snapshot.speed?.streamingTps ?? '--',
      ttft: liveSpeed?.active ? (liveSpeed.ttft ?? '--') : (snapshot.speed?.ttft ?? '--')
    }),
    formatAttachmentMeta(snapshot.attachments, locale)
  );
  const groups = buildSortedGroups(snapshot.groups, locale);
  if (groups.length) {
    lines.push(t(locale, 'text.lineComp', {
      items: groups.map((d) => `${d.label} ${formatTokensShort(d.val)}`).join(' · ')
    }));
  }
  if (Array.isArray(snapshot.alerts) && snapshot.alerts.length) {
    const sep = locale === 'zh-CN' ? '；' : '; ';
    lines.push(t(locale, 'text.lineAlerts', {
      alerts: snapshot.alerts.map((a) => translateAlertMessage(locale, a)).join(sep)
    }));
  }
  if (typeof onRescan === 'function' && snapshot.__triggerRescan) {
    onRescan();
  }
  return lines.join('\n');
}

const SEG_COLORS = [
  'var(--ag-text-primary, #18181b)',
  'var(--ag-text-secondary, #52525b)',
  'var(--ag-text-muted, #71717a)',
  'rgba(113, 113, 122, 0.5)',
  'rgba(113, 113, 122, 0.26)'
];

const REFRESH_ICON_SVG = '<svg width="11.5" height="11.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';
const CACHE_HIT_ICON_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2v4"/><path d="M12 18v4"/><path d="M4.93 4.93l2.83 2.83"/><path d="M16.24 16.24l2.83 2.83"/><path d="M2 12h4"/><path d="M18 12h4"/><circle cx="12" cy="12" r="4"/></svg>';
const COMPACT_ICON_SVG = '<svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14h6v6"/><path d="M20 10h-6V4"/><path d="M14 10l7-7"/><path d="M3 21l7-7"/></svg>';

function resolveSnapshotCacheDiag(snap) {
  if (snap?.cacheDiagnostics && typeof snap.cacheDiagnostics === 'object') {
    return snap.cacheDiagnostics;
  }
  const su = snap?.sessionUsage || {};
  return evaluateCacheDiagnostics({
    hasPreciseUsage: Boolean(snap?.hasSession && (Number(snap?.inputTokens) > 0 || Number(snap?.cachedTokens) > 0)),
    callsCount: Number(su.callsCount || 0),
    userMessages: Number(snap?.userMessages || 0),
    latestInput: Number(snap?.uncachedInput ?? snap?.inputTokens ?? 0),
    latestCacheRead: Number(snap?.cachedTokens ?? 0),
    cacheHitRate: snap?.cacheHitRate ?? null,
    sessionUsage: su,
    compressionDetected: Boolean(snap?.compressionDetected)
  });
}

function buildCacheHitUnitData(snap, locale = 'zh-CN') {
  const norm = normalizeLocale(locale) || 'zh-CN';
  const diag = resolveSnapshotCacheDiag(snap);
  if (!snap || !snap.hasSession || diag.state === 'idle') {
    return {
      label: '--',
      tone: '',
      segments: [{ kind: 'cache-hit', iconSvg: CACHE_HIT_ICON_SVG, text: '--' }],
      title: t(norm, 'cache.unit.idleTitle')
    };
  }
  const translated = translateCacheDiag(norm, diag);
  const pctText = diag.state === 'cold_start'
    ? t(norm, 'cache.unit.coldShort')
    : (diag.cacheHitRate !== null && diag.cacheHitRate !== undefined ? `${Math.round(diag.cacheHitRate)}%` : '--');
  const tone = diag.severity === 'danger' ? 'danger' : (diag.severity === 'warn' ? 'warn' : '');
  const lines = [
    t(norm, 'cache.unit.tipHeader', { label: translated.label }),
    t(norm, 'cache.unit.tipTurnHit', { value: diag.cacheHitRate != null ? `${diag.cacheHitRate}%` : '--' }),
    t(norm, 'cache.unit.tipReused', { value: formatTokensShort(diag.cachedTokens) }),
    t(norm, 'cache.unit.tipUncached', { value: formatTokensShort(diag.uncachedInput) }),
    t(norm, 'cache.unit.tipSessionHit', { value: diag.sessionCacheHitRate != null ? `${diag.sessionCacheHitRate}%` : '--' }),
    translated.reason
  ].filter(Boolean);
  return {
    label: pctText,
    tone,
    segments: [{ kind: 'cache-hit', iconSvg: CACHE_HIT_ICON_SVG, text: pctText, tone }],
    title: lines.join('\n')
  };
}

function buildTopbarCompactUnitData(snap, busy, locale = 'zh-CN') {
  const norm = normalizeLocale(locale) || 'zh-CN';
  const hasSession = Boolean(snap?.hasSession);
  const compactable = Boolean(hasSession && ((snap?.used ?? 0) > 0 || (snap?.stepsCount ?? 0) > 0));
  const enabled = Boolean(compactable && !busy);
  const title = busy
    ? t(norm, 'compact.busyTitle')
    : (!hasSession
      ? t(norm, 'compact.noSessionTitle')
      : (!compactable
        ? t(norm, 'compact.emptyTitle')
        : t(norm, 'compact.readyTitle')));
  return {
    enabled,
    title,
    tone: '',
    segments: [{ kind: 'compact', iconSvg: COMPACT_ICON_SVG, text: '', tone: enabled ? '' : 'muted' }]
  };
}

function extractAnchorRect(el) {
  if (!el || typeof el.getBoundingClientRect !== 'function') return null;
  const r = el.getBoundingClientRect();
  if (!r) return null;
  const top = Number(r.top);
  const left = Number(r.left);
  const right = Number(r.right);
  const bottom = Number(r.bottom);
  const width = Number(r.width);
  const height = Number(r.height);
  if (![top, left, right, bottom, width, height].every(Number.isFinite)) return null;
  if (width <= 0 && height <= 0) return null;
  return { top, left, right, bottom, width, height };
}

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyRendererContext} ctx */
async function mount(ctx) {
  dispose();

  let settings = normalizeContextSettings(typeof ctx.settings?.get === 'function' ? ctx.settings.get() : {});
  let latestSnapshot = null;
  let latestLiveSpeed = null;
  let helpExpanded = false;
  let attachmentsExpanded = false;
  let isManualRefreshing = false;
  let showQuickCompact = false;
  let lastAutoCompactAt = 0;
  let isSendingCompact = false;
  let pendingAutoCompact = null;
  let unitNode = null;
  let stopUnit = null;
  let cacheUnitNode = null;
  let stopCacheUnit = null;
  let compactUnitNode = null;
  let stopCompactUnit = null;
  let activePanelTab = 'session';
  let benchmarkRange = '7d';
  let benchmarkMetric = 'tps';
  let benchmarkSelectedGroup = '';
  let benchmarkData = null;
  let benchmarkLoading = false;
  let panelNode = null;
  let popoverHandle = null;
  let stopPoll = null;
  let stopLiveTick = null;
  let cachedHostLocale = '';
  let disposedFlag = false;
  let stateGetIsAsync = false;
  const trackedTimers = new Set();

  const docRefGlobal = globalThis.document;
  const getLocale = () => resolveLocale((disposedFlag || stateGetIsAsync) ? null : ctx, cachedHostLocale, docRefGlobal);
  const tr = (key, vars) => t(getLocale(), key, vars);
  const speedTracker = createStreamSpeedTracker();
  let lastObservedCascadeId = null;
  let lastObservedIsNewEmptyChat = false;
  let refreshSeq = 0;
  let knownRevision = null;
  let currentPollIntervalMs = settings.pollIntervalMs;
  const MAX_IDLE_POLL_MS = 30000;
  let wasBusy = false;
  let lastPublishedLiveKey = '';
  let lastPublishedLiveAt = 0;
  let lastPublishedPhase = '';
  let lastPublishedHasTps = false;

  function publishLiveState(cascadeId, busy, live, force = false) {
    if (disposedFlag) return;
    const phase = live?.phase || (busy ? 'waiting' : 'idle');
    const tps = live?.tps ?? null;
    const ttft = live?.ttft ?? null;
    const estimatedOutputTokens = live?.estimatedOutputTokens ?? 0;
    const key = `${cascadeId || ''}:${busy ? 1 : 0}:${phase}:${tps ?? ''}`;
    const now = Date.now();
    const hasTps = tps !== null;
    const majorTransition = phase !== lastPublishedPhase || (!lastPublishedHasTps && hasTps);
    if (!force && key === lastPublishedLiveKey) return;
    if (!force && !majorTransition && busy && now - lastPublishedLiveAt < 280) return;
    lastPublishedLiveKey = key;
    lastPublishedLiveAt = now;
    lastPublishedPhase = phase;
    lastPublishedHasTps = hasTps;
    try {
      const payload = {
        cascadeId: cascadeId || null,
        busy: Boolean(busy),
        phase,
        tps,
        ttft,
        estimatedOutputTokens,
        updatedAt: now
      };
      if (typeof ctx.bridge?.post === 'function') {
        Promise.resolve(ctx.bridge.post('/live-state', payload)).catch(() => {});
      } else if (typeof ctx.state?.set === 'function') {
        Promise.resolve(ctx.state.set('state:context.live@1', payload)).catch(() => {});
      }
    } catch {}
  }

  function readDomSessionContext() {
    const cascadeId = ctx.hostDom?.getSessionId?.() || null;
    const busy = Boolean(ctx.hostDom?.isAssistantBusy?.());
    if (cascadeId || busy) {
      return { cascadeId, busy, hasTurns: true, isNewEmptyChat: false };
    }
    const hasTurns = typeof docRefGlobal?.querySelector === 'function'
      ? docRefGlobal.querySelector('[data-testid="user-message"], [data-testid="agent-response"]') !== null
      : false;
    const isNewEmptyChat = !hasTurns;
    return { cascadeId, busy, hasTurns, isNewEmptyChat };
  }

  function buildRendererEmptySnapshot(cascadeId = null) {
    return {
      ok: true,
      hasSession: false,
      cascadeId: cascadeId || null,
      status: 'idle',
      used: null,
      budget: null,
      percent: null,
      remainPercent: null,
      model: null,
      speed: null,
      sessionUsage: {
        totalTokens: 0,
        inputTokens: 0,
        cachedTokens: 0,
        outputTokens: 0,
        thinkingTokens: 0,
        responseTokens: 0,
        callsCount: 0,
        avgTps: null,
        avgStreamingTps: null
      },
      groups: null,
      attachments: { items: [], totals: { count: 0, chars: 0, bytes: 0, low: 0, high: 0 } },
      alerts: [],
      referenceCost: null,
      usageServiceAvailable: null,
      showContextDisplay: settings.showContextDisplay,
      attachOfficialContextIndicator: settings.attachOfficialContextIndicator,
      displayLocation: settings.displayLocation,
      showSpeed: settings.showSpeed,
      showCost: settings.showCost,
      compactPolicy: settings.compactPolicy,
      warnThreshold: settings.warnThreshold,
      cliffThreshold: settings.cliffThreshold,
      updatedAt: Date.now()
    };
  }

  const stopPulseStyles = typeof ctx.styles?.inject === 'function'
    ? ctx.styles.inject(PULSE_CAPSULE_CSS, { scope: 'document', id: 'context-pulse-styles' })
    : () => {};

  const stopPanelStyles = typeof ctx.styles?.inject === 'function'
    ? ctx.styles.inject(CONTEXT_PANEL_CSS, { scope: 'shadow', id: 'context-panel-styles' })
    : () => {};

  function buildEl(docRef, tag, cls, text) {
    const el = docRef.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function renderMetricRow(docRef, items) {
    const grid = buildEl(docRef, 'div', 'ag-ctx-metrics');
    for (const k of items) {
      const cell = buildEl(docRef, 'div', 'ag-ctx-metric');
      cell.appendChild(buildEl(docRef, 'span', 'ag-ctx-metric-label', k.label));
      cell.appendChild(buildEl(docRef, 'span', 'ag-ctx-metric-val', k.value));
      grid.appendChild(cell);
    }
    return grid;
  }

  function restoreDraftSafely(editor, prevDraft) {
    const curEd = ctx.anchors.query('composer.editor') || editor;
    if (!curEd) return;
    const curText = String(curEd.textContent || '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    if (typeof docRefGlobal?.execCommand === 'function') {
      if (curText) return;
      isSendingCompact = true;
      try {
        curEd.focus?.();
        const sel = typeof globalThis.getSelection === 'function' ? globalThis.getSelection() : null;
        if (sel && typeof docRefGlobal.createRange === 'function') {
          const range = docRefGlobal.createRange();
          range.selectNodeContents(curEd);
          range.collapse(false);
          sel.removeAllRanges();
          sel.addRange(range);
        }
        let capturedBeforeInput = null;
        const onBeforeInput = (ev) => {
          if (ev && (!ev.inputType || ev.inputType === 'insertText')) {
            capturedBeforeInput = ev;
          }
        };
        const canListenDoc = typeof docRefGlobal.addEventListener === 'function' && typeof docRefGlobal.removeEventListener === 'function';
        const canListenEd = typeof curEd.addEventListener === 'function' && typeof curEd.removeEventListener === 'function';
        if (canListenDoc) docRefGlobal.addEventListener('beforeinput', onBeforeInput, true);
        if (canListenEd) curEd.addEventListener('beforeinput', onBeforeInput, true);
        let inserted = false;
        try {
          inserted = Boolean(docRefGlobal.execCommand('insertText', false, prevDraft));
        } finally {
          if (canListenDoc) docRefGlobal.removeEventListener('beforeinput', onBeforeInput, true);
          if (canListenEd) curEd.removeEventListener('beforeinput', onBeforeInput, true);
        }
        const prevented = Boolean(capturedBeforeInput && capturedBeforeInput.defaultPrevented);
        const afterText = String(curEd.textContent || '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
        if (!inserted && !prevented && !afterText) {
          curEd.textContent = prevDraft;
        }
      } catch {
        curEd.textContent = prevDraft;
      } finally {
        isSendingCompact = false;
      }
      return;
    }
    if (!curText || curText === '/compact') {
      curEd.textContent = prevDraft;
    }
  }

  function isSessionBusy() {
    return Boolean(ctx.hostDom?.isAssistantBusy?.() || latestLiveSpeed?.active);
  }

  function sendCompactSafely({ preserveDraft = true, reason = 'manual', thresholdTokens = null } = {}) {
    if (isSendingCompact) return { ok: false, reason: 'in_flight' };
    if (reason === 'topbar_manual' && isSessionBusy()) {
      return { ok: false, reason: 'busy' };
    }
    const editor = ctx.anchors.query('composer.editor');
    const prevDraft = preserveDraft && editor ? String(editor.textContent || '') : '';
    const hasDraft = Boolean(prevDraft.trim());
    const isAuto = reason !== 'manual' && reason !== 'topbar_manual';
    const prevAutoCompactAt = lastAutoCompactAt;
    if (isAuto) {
      lastAutoCompactAt = Date.now();
    }
    let sent = false;
    isSendingCompact = true;
    try {
      sent = Boolean(ctx.hostDom?.sendText?.('/compact'));
    } finally {
      isSendingCompact = false;
    }
    if (!sent) {
      if (isAuto) {
        lastAutoCompactAt = prevAutoCompactAt;
      }
      return { ok: false, reason: 'send_failed' };
    }

    if (hasDraft && editor) {
      const restoreDelayMs = typeof docRefGlobal?.execCommand === 'function' ? 320 : 80;
      const tid = setTimeout(() => {
        trackedTimers.delete(tid);
        restoreDraftSafely(editor, prevDraft);
      }, restoreDelayMs);
      trackedTimers.add(tid);
    }

    if (!disposedFlag && isAuto) {
      try {
        Promise.resolve(ctx.events?.emit?.('context:auto-compact-triggered@1', {
          reason,
          used: latestSnapshot?.used ?? null,
          budget: latestSnapshot?.budget ?? null,
          thresholdTokens,
          preservedDraft: hasDraft
        })).catch(() => {});
      } catch {}
    }
    return { ok: true, preservedDraft: hasDraft };
  }

  function evaluateCompactState(snap, opts = {}) {
    if (isSendingCompact) {
      return { showQuickCompact, triggered: false, reason: 'in_flight' };
    }
    if (!snap || !snap.hasSession || typeof snap.used !== 'number') {
      showQuickCompact = false;
      pendingAutoCompact = null;
      return { showQuickCompact: false, triggered: false, reason: 'no_session' };
    }

    const warnInfo = formatThresholdLabel(settings.warnThreshold, snap.budget, 240000);
    const cliffInfo = formatThresholdLabel(settings.cliffThreshold, snap.budget, 328000);
    const warnHit = snap.used >= warnInfo.tokens;
    const cliffHit = snap.used >= cliffInfo.tokens;
    const cacheDrop = Boolean(snap.cacheDropDetected);
    const busy = Boolean(ctx.hostDom?.isAssistantBusy?.());
    const editor = ctx.anchors.query('composer.editor');
    const hasDraft = Boolean(String(editor?.textContent || '').trim());

    const enableIdlePrompt = settings.compactPolicy === 'idle_prompt' || settings.compactPolicy === 'idle_and_cliff';
    const enableCliffAuto = settings.compactPolicy === 'cliff_auto' || settings.compactPolicy === 'idle_and_cliff';

    const nextQuickCompact = Boolean(
      enableIdlePrompt &&
      (warnHit || cacheDrop) &&
      !busy &&
      !hasDraft
    );
    showQuickCompact = nextQuickCompact;

    if (opts?.allowAutoTrigger === false) {
      return {
        showQuickCompact: nextQuickCompact,
        triggered: false,
        reason: 'input_only',
        warnTokens: warnInfo.tokens,
        cliffTokens: cliffInfo.tokens
      };
    }

    let autoReason = null;
    let triggerThreshold = null;
    if (settings.autoCompactOnCacheDrop && cacheDrop) {
      autoReason = 'cache_drop';
    } else if (enableCliffAuto && cliffHit) {
      autoReason = 'cliff';
      triggerThreshold = cliffInfo.tokens;
    }

    if (!autoReason) {
      pendingAutoCompact = null;
      return {
        showQuickCompact: nextQuickCompact,
        triggered: false,
        reason: 'not_triggered',
        warnTokens: warnInfo.tokens,
        cliffTokens: cliffInfo.tokens
      };
    }

    if (busy) {
      pendingAutoCompact = { reason: autoReason, thresholdTokens: triggerThreshold };
      return {
        showQuickCompact: nextQuickCompact,
        triggered: false,
        pending: true,
        reason: 'assistant_busy',
        warnTokens: warnInfo.tokens,
        cliffTokens: cliffInfo.tokens
      };
    }

    const now = Date.now();
    if (!opts?.bypassCooldown && lastAutoCompactAt > 0 && now - lastAutoCompactAt < settings.autoCompactCooldownMs) {
      return {
        showQuickCompact: nextQuickCompact,
        triggered: false,
        reason: 'cooldown',
        warnTokens: warnInfo.tokens,
        cliffTokens: cliffInfo.tokens
      };
    }

    pendingAutoCompact = null;
    const sendRes = sendCompactSafely({
      preserveDraft: true,
      reason: autoReason,
      thresholdTokens: triggerThreshold
    });
    return {
      showQuickCompact: nextQuickCompact,
      triggered: Boolean(sendRes.ok),
      reason: sendRes.ok ? autoReason : 'send_failed',
      preservedDraft: Boolean(sendRes.preservedDraft),
      warnTokens: warnInfo.tokens,
      cliffTokens: cliffInfo.tokens
    };
  }

  async function fetchBenchmarkData(forceRange = benchmarkRange, forceMetric = benchmarkMetric) {
    if (disposedFlag || benchmarkLoading) return;
    benchmarkLoading = true;
    try {
      let res = null;
      const bridgeAny = /** @type {any} */ (ctx.bridge);
      if (typeof bridgeAny?.call === 'function') {
        res = await bridgeAny.call('/speed-benchmark', { range: forceRange, metric: forceMetric });
      } else if (typeof ctx.bridge?.post === 'function') {
        res = await ctx.bridge.post('/speed-benchmark', { range: forceRange, metric: forceMetric });
      } else if (typeof ctx.services?.call === 'function') {
        /** @type {any} */
        const svcRes = await ctx.services.call('context', 'getSpeedBenchmark', [{ range: forceRange, metric: forceMetric }]);
        res = svcRes?.value || svcRes;
      }
      if (disposedFlag) return;
      if (res && typeof res === 'object') {
        benchmarkData = res;
      }
    } catch {} finally {
      benchmarkLoading = false;
      if (!disposedFlag && activePanelTab === 'benchmark' && panelNode) {
        updatePanelDom(latestSnapshot, latestLiveSpeed);
      }
    }
  }

  function renderCacheCardSection(docRef, snap) {
    const locale = getLocale();
    const diag = resolveSnapshotCacheDiag(snap);
    const translated = translateCacheDiag(locale, diag);
    const cacheSec = buildEl(docRef, 'section', 'ag-ctx-section');
    cacheSec.setAttribute('data-ctx-cache-card', '1');
    cacheSec.setAttribute('data-cache-state', diag.state);

    const cacheHead = buildEl(docRef, 'div', 'ag-ctx-sec-head');
    cacheHead.appendChild(buildEl(docRef, 'span', 'ag-ctx-sec-title', t(locale, 'cache.cardTitle')));
    const toneMap = { neutral: 'neutral', ok: 'ok', warn: 'warn', danger: 'danger', idle: 'muted' };
    const statusChip = buildEl(docRef, 'span', 'ag-chip', translated.label);
    statusChip.setAttribute('data-tone', toneMap[diag.severity] || 'muted');
    cacheHead.appendChild(statusChip);
    cacheSec.appendChild(cacheHead);

    cacheSec.appendChild(renderMetricRow(docRef, [
      { label: t(locale, 'cache.metric.turnHit'), value: diag.cacheHitRate != null ? `${diag.cacheHitRate}%` : '--' },
      { label: t(locale, 'cache.metric.reused'), value: formatTokensShort(diag.cachedTokens) },
      { label: t(locale, 'cache.metric.uncached'), value: formatTokensShort(diag.uncachedInput) },
      { label: t(locale, 'cache.metric.sessionHit'), value: diag.sessionCacheHitRate != null ? `${diag.sessionCacheHitRate}%` : '--' }
    ]));

    if (translated.reason) {
      const reasonSub = buildEl(docRef, 'div', 'ag-ctx-subline');
      reasonSub.appendChild(buildEl(docRef, 'span', '', translated.reason));
      cacheSec.appendChild(reasonSub);
    }
    return cacheSec;
  }

  function renderBenchmarkTabContent(docRef) {
    const locale = getLocale();
    const ctrlSec = buildEl(docRef, 'section', 'ag-ctx-section');
    const ctrlRow = buildEl(docRef, 'div', 'ag-bench-controls');

    const rangeGroup = buildEl(docRef, 'div', 'ag-bench-seg-group');
    rangeGroup.setAttribute('role', 'group');
    rangeGroup.setAttribute('aria-label', t(locale, 'bench.rangeAria'));
    for (const r of [
      { id: '7d', label: t(locale, 'bench.range7d') },
      { id: '30d', label: t(locale, 'bench.range30d') },
      { id: 'all', label: t(locale, 'bench.rangeAll') }
    ]) {
      const btn = buildEl(docRef, 'button', 'ag-bench-seg-btn', r.label);
      btn.type = 'button';
      btn.setAttribute('data-bench-range', r.id);
      btn.setAttribute('aria-pressed', benchmarkRange === r.id ? 'true' : 'false');
      btn.addEventListener('click', () => {
        if (benchmarkRange === r.id) return;
        benchmarkRange = r.id;
        void fetchBenchmarkData(benchmarkRange, benchmarkMetric);
      });
      rangeGroup.appendChild(btn);
    }

    const metricGroup = buildEl(docRef, 'div', 'ag-bench-seg-group');
    metricGroup.setAttribute('role', 'group');
    metricGroup.setAttribute('aria-label', t(locale, 'bench.metricAria'));
    for (const m of [
      { id: 'tps', label: 'tok/s' },
      { id: 'ttft', label: 'TTFT' },
      { id: 'duration', label: t(locale, 'bench.metricDuration') }
    ]) {
      const btn = buildEl(docRef, 'button', 'ag-bench-seg-btn', m.label);
      btn.type = 'button';
      btn.setAttribute('data-bench-metric', m.id);
      btn.setAttribute('aria-pressed', benchmarkMetric === m.id ? 'true' : 'false');
      btn.addEventListener('click', () => {
        if (benchmarkMetric === m.id) return;
        benchmarkMetric = m.id;
        updatePanelDom(latestSnapshot, latestLiveSpeed);
      });
      metricGroup.appendChild(btn);
    }

    ctrlRow.appendChild(rangeGroup);
    ctrlRow.appendChild(metricGroup);
    ctrlSec.appendChild(ctrlRow);
    panelNode.appendChild(ctrlSec);

    const groups = Array.isArray(benchmarkData?.groups) ? benchmarkData.groups : [];
    if (groups.length === 0) {
      const emptyBox = buildEl(docRef, 'div', 'ag-bench-empty');
      emptyBox.textContent = benchmarkLoading
        ? t(locale, 'bench.loading')
        : t(locale, 'bench.empty');
      panelNode.appendChild(emptyBox);
      return;
    }

    // 1) 跨模型 × Effort 中位数柱状图
    const barSec = buildEl(docRef, 'section', 'ag-ctx-section');
    const barHead = buildEl(docRef, 'div', 'ag-ctx-sec-head');
    barHead.appendChild(buildEl(docRef, 'span', 'ag-ctx-sec-title', t(locale, 'bench.barTitle')));
    barHead.appendChild(buildEl(docRef, 'span', 'ag-ctx-sec-meta', t(locale, 'bench.sampleCount', { count: benchmarkData?.totalSamples || 0 })));
    barSec.appendChild(barHead);

    const barBox = buildEl(docRef, 'div', 'ag-bench-chart-box');
    barBox.innerHTML = renderBenchmarkBarChartSvg(groups, benchmarkMetric, { locale });
    barSec.appendChild(barBox);
    panelNode.appendChild(barSec);

    // 2) 单模型历史趋势折线图
    const trendSec = buildEl(docRef, 'section', 'ag-ctx-section');
    const trendHead = buildEl(docRef, 'div', 'ag-ctx-sec-head');
    trendHead.appendChild(buildEl(docRef, 'span', 'ag-ctx-sec-title', t(locale, 'bench.trendTitle')));
    trendSec.appendChild(trendHead);

    if (!benchmarkSelectedGroup || !benchmarkData?.seriesByGroup?.[benchmarkSelectedGroup]) {
      benchmarkSelectedGroup = groups[0].key;
    }

    const selectEl = buildEl(docRef, 'select', 'ag-bench-select');
    selectEl.setAttribute('aria-label', t(locale, 'bench.selectAria'));
    for (const g of groups) {
      const opt = docRef.createElement('option');
      opt.value = g.key;
      opt.textContent = t(locale, 'bench.optionCount', { key: g.key, count: g.count });
      if (g.key === benchmarkSelectedGroup) opt.selected = true;
      selectEl.appendChild(opt);
    }
    selectEl.addEventListener('change', () => {
      benchmarkSelectedGroup = selectEl.value;
      updatePanelDom(latestSnapshot, latestLiveSpeed);
    });
    trendSec.appendChild(selectEl);

    const series = benchmarkData?.seriesByGroup?.[benchmarkSelectedGroup] || [];
    const trendBox = buildEl(docRef, 'div', 'ag-bench-chart-box');
    const trendSvg = renderBenchmarkTrendSvg(series, benchmarkMetric, { locale });
    if (trendSvg) {
      trendBox.innerHTML = trendSvg;
    } else {
      trendBox.appendChild(buildEl(docRef, 'div', 'ag-bench-empty', t(locale, 'bench.trendEmpty')));
    }
    trendSec.appendChild(trendBox);
    panelNode.appendChild(trendSec);
  }

  function updatePanelDom(snap, liveSpeed = latestLiveSpeed) {
    if (!panelNode) return;
    const locale = getLocale();
    const docRef = panelNode.ownerDocument || globalThis.document;
    if (!docRef?.createElement) {
      panelNode.textContent = renderPanelHtml(snap, null, liveSpeed, { showCost: settings.showCost, locale });
      return;
    }

    panelNode.textContent = '';

    // 1. Header: 模型名 + 仅在异常/流式时出现的状态标签 + 安静幽灵刷新按钮
    const header = buildEl(docRef, 'div', 'ag-ctx-header');
    const modelWrap = buildEl(docRef, 'div', 'ag-ctx-model-wrap');
    modelWrap.appendChild(buildEl(docRef, 'span', 'ag-ctx-model', snap?.hasSession ? (snap.model || 'Unknown') : t(locale, 'panel.waitingSample')));
    if (snap?.hasSession) {
      const badge = formatStatusBadge(snap, liveSpeed, locale);
      if (badge) {
        const chip = buildEl(docRef, 'span', 'ag-chip', badge.text);
        if (badge.tone) chip.setAttribute('data-tone', badge.tone);
        modelWrap.appendChild(chip);
      }
    }
    header.appendChild(modelWrap);

    const rescanBtn = buildEl(docRef, 'button', 'ag-ctx-refresh');
    rescanBtn.type = 'button';
    rescanBtn.disabled = isManualRefreshing;
    rescanBtn.setAttribute('aria-busy', isManualRefreshing ? 'true' : 'false');
    rescanBtn.setAttribute('aria-label', t(locale, 'panel.rescan'));
    rescanBtn.setAttribute('title', t(locale, 'panel.rescanTitle'));
    const rescanIcon = buildEl(docRef, 'span', 'ag-svg-icon');
    rescanIcon.setAttribute('aria-hidden', 'true');
    rescanIcon.innerHTML = REFRESH_ICON_SVG;
    rescanBtn.appendChild(rescanIcon);
    rescanBtn.appendChild(buildEl(docRef, 'span', '', isManualRefreshing ? t(locale, 'panel.refreshing') : t(locale, 'panel.refresh')));
    rescanBtn.addEventListener('click', () => { void refresh(true); });
    header.appendChild(rescanBtn);
    panelNode.appendChild(header);

    // 1.5 Tabs: 当前会话 / 速度对比
    const tabsBar = buildEl(docRef, 'div', 'ag-ctx-tabs');
    tabsBar.setAttribute('role', 'tablist');
    for (const tb of [
      { id: 'session', label: t(locale, 'tab.session') },
      { id: 'benchmark', label: t(locale, 'tab.benchmark') }
    ]) {
      const tabBtn = buildEl(docRef, 'button', 'ag-ctx-tab', tb.label);
      tabBtn.type = 'button';
      tabBtn.setAttribute('role', 'tab');
      tabBtn.setAttribute('data-ctx-tab', tb.id);
      tabBtn.setAttribute('aria-selected', activePanelTab === tb.id ? 'true' : 'false');
      tabBtn.addEventListener('click', () => {
        if (activePanelTab === tb.id) return;
        activePanelTab = tb.id;
        if (tb.id === 'benchmark' && !benchmarkData) {
          void fetchBenchmarkData(benchmarkRange, benchmarkMetric);
        }
        updatePanelDom(latestSnapshot, latestLiveSpeed);
      });
      tabsBar.appendChild(tabBtn);
    }
    panelNode.appendChild(tabsBar);

    if (activePanelTab === 'benchmark') {
      renderBenchmarkTabContent(docRef);
      return;
    }

    if (!snap || !snap.hasSession) {
      const emptyBox = buildEl(docRef, 'div', 'ag-ctx-empty');
      emptyBox.appendChild(buildEl(docRef, 'div', 'ag-ctx-empty-title', t(locale, 'panel.emptyTitle')));
      emptyBox.appendChild(buildEl(docRef, 'div', 'ag-ctx-empty-hint', t(locale, 'panel.emptyHint')));
      panelNode.appendChild(emptyBox);
      return;
    }

    // 2. 上下文窗口
    const pct = Math.max(0, Math.min(100, Number(snap.percent || 0)));
    const warnInfo = formatThresholdLabel(settings.warnThreshold, snap.budget, 240000);
    const cliffInfo = formatThresholdLabel(settings.cliffThreshold, snap.budget, 328000);
    const riskTone = (snap.cacheCliffRisk === 'critical' || snap.cacheDropDetected)
      ? 'danger'
      : (snap.cacheCliffRisk === 'warn' ? 'warn' : '');
    const winSec = buildEl(docRef, 'section', 'ag-ctx-section');
    const winHead = buildEl(docRef, 'div', 'ag-ctx-sec-head');
    winHead.appendChild(buildEl(docRef, 'span', 'ag-ctx-sec-title', t(locale, 'win.title')));
    winHead.appendChild(buildEl(docRef, 'span', 'ag-ctx-sec-meta', t(locale, 'win.thresholds', { warn: warnInfo.shortLabel, cliff: cliffInfo.shortLabel })));
    winSec.appendChild(winHead);

    const heroRow = buildEl(docRef, 'div', 'ag-ctx-hero-row');
    const heroVal = buildEl(docRef, 'div', 'ag-ctx-hero-val');
    heroVal.appendChild(buildEl(docRef, 'span', '', formatTokensShort(snap.used)));
    heroVal.appendChild(buildEl(docRef, 'span', 'ag-ctx-hero-budget', `/ ${formatTokensShort(snap.budget)}`));
    heroRow.appendChild(heroVal);

    const pctEl = buildEl(docRef, 'span', 'ag-ctx-hero-pct', `${snap.percent ?? '--'}%`);
    if (riskTone) pctEl.setAttribute('data-tone', riskTone);
    heroRow.appendChild(pctEl);
    winSec.appendChild(heroRow);

    const track = buildEl(docRef, 'div', 'ag-ctx-track');
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-label', t(locale, 'win.ariaLabel'));
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    track.setAttribute('aria-valuenow', String(pct));
    const fill = buildEl(docRef, 'div', 'ag-ctx-fill');
    if (riskTone) fill.setAttribute('data-tone', riskTone);
    fill.style?.setProperty?.('width', `${pct}%`);
    track.appendChild(fill);

    const budgetNum = Number(snap.budget || 0);
    if (budgetNum > 0) {
      const warnPct = (warnInfo.tokens / budgetNum) * 100;
      if (warnPct >= 5 && warnPct <= 95) {
        const tWarn = buildEl(docRef, 'span', 'ag-ctx-tick');
        tWarn.setAttribute('data-kind', 'warn');
        tWarn.setAttribute('title', t(locale, 'win.warnTitle', { short: warnInfo.shortLabel, tokens: formatTokensShort(warnInfo.tokens) }));
        tWarn.style?.setProperty?.('left', `${warnPct.toFixed(1)}%`);
        track.appendChild(tWarn);
      }
      const cliffPct = (cliffInfo.tokens / budgetNum) * 100;
      if (cliffPct >= 5 && cliffPct <= 95) {
        const tCliff = buildEl(docRef, 'span', 'ag-ctx-tick');
        tCliff.setAttribute('data-kind', 'cliff');
        tCliff.setAttribute('title', t(locale, 'win.cliffTitle', { short: cliffInfo.shortLabel, tokens: formatTokensShort(cliffInfo.tokens) }));
        tCliff.style?.setProperty?.('left', `${cliffPct.toFixed(1)}%`);
        track.appendChild(tCliff);
      }
    }
    winSec.appendChild(track);

    const winSub = buildEl(docRef, 'div', 'ag-ctx-subline');
    winSub.appendChild(buildEl(docRef, 'span', '', snap.remainPercent != null ? t(locale, 'win.remain', { pct: snap.remainPercent }) : t(locale, 'win.remainUnknown')));
    winSub.appendChild(buildEl(docRef, 'span', '', t(locale, 'win.cacheHit', {
      rate: snap.cacheHitRate ?? 0,
      cached: formatTokensShort(snap.cachedTokens),
      input: formatTokensShort(snap.inputTokens)
    })));
    winSec.appendChild(winSub);

    const needCompactHint = Boolean(snap.cacheDropDetected || snap.cacheCliffRisk === 'warn' || snap.cacheCliffRisk === 'critical');
    if ((Array.isArray(snap.alerts) && snap.alerts.length) || needCompactHint) {
      const alertRow = buildEl(docRef, 'div', 'ag-ctx-alerts');
      for (const a of (snap.alerts || [])) {
        const chip = buildEl(docRef, 'span', 'ag-chip', translateAlertMessage(locale, a));
        chip.setAttribute('data-tone', a.level === 'danger' ? 'danger' : (a.level === 'warn' ? 'warn' : 'muted'));
        alertRow.appendChild(chip);
      }
      if (needCompactHint) {
        const compactBtn = buildEl(docRef, 'button', 'ag-ctx-refresh', t(locale, 'compact.btnLabel'));
        compactBtn.type = 'button';
        compactBtn.setAttribute('data-panel-compact', '1');
        compactBtn.setAttribute('title', t(locale, 'compact.readyTitle'));
        compactBtn.addEventListener('click', () => {
          sendCompactSafely({ preserveDraft: false, reason: 'manual' });
        });
        alertRow.appendChild(compactBtn);
      }
      winSec.appendChild(alertRow);
    }
    panelNode.appendChild(winSec);

    // 2.5 四维缓存速览卡
    panelNode.appendChild(renderCacheCardSection(docRef, snap));

    // 3. 本对话累计 Token
    const su = snap.sessionUsage || {};
    const sessSec = buildEl(docRef, 'section', 'ag-ctx-section');
    const sessHead = buildEl(docRef, 'div', 'ag-ctx-sec-head');
    sessHead.appendChild(buildEl(docRef, 'span', 'ag-ctx-sec-title', t(locale, 'sess.title')));
    sessHead.appendChild(buildEl(docRef, 'span', 'ag-ctx-sec-meta', t(locale, 'sess.calls', { count: su.callsCount || 0 })));
    sessSec.appendChild(sessHead);

    sessSec.appendChild(renderMetricRow(docRef, [
      { label: t(locale, 'sess.total'), value: formatTokensShort(su.totalTokens ?? snap.used) },
      { label: t(locale, 'sess.output'), value: formatTokensShort(su.outputTokens ?? snap.outputTokens) },
      { label: t(locale, 'sess.cacheRead'), value: formatTokensShort(su.cachedTokens ?? snap.cachedTokens) },
      { label: t(locale, 'sess.newInput'), value: formatTokensShort(su.inputTokens ?? snap.inputTokens) }
    ]));

    const sessSub = buildEl(docRef, 'div', 'ag-ctx-subline');
    sessSub.appendChild(buildEl(docRef, 'span', '', t(locale, 'sess.thinkingReply', {
      thinking: formatTokensShort(su.thinkingTokens || 0),
      reply: formatTokensShort(su.responseTokens ?? su.outputTokens ?? 0)
    })));
    sessSub.appendChild(buildEl(docRef, 'span', '', t(locale, 'sess.scopeHint')));
    sessSec.appendChild(sessSub);

    if (settings.showCost && snap.showCost !== false) {
      const costInfo = formatReferenceCost(snap.referenceCost);
      if (costInfo && costInfo.hasCost) {
        const costRow = buildEl(docRef, 'div', 'ag-ctx-cost-row');
        costRow.setAttribute('data-ctx-cost', '1');
        const labelWrap = buildEl(docRef, 'span', 'ag-ctx-cost-label');
        labelWrap.appendChild(buildEl(docRef, 'span', '', t(locale, 'cost.label')));
        const noteText = costInfo.partial
          ? t(locale, 'cost.notePartial', { count: costInfo.unpricedCount })
          : t(locale, 'cost.noteCurrency', { currency: costInfo.currency });
        labelWrap.appendChild(buildEl(docRef, 'span', 'ag-ctx-cost-note', noteText));
        costRow.appendChild(labelWrap);
        costRow.appendChild(buildEl(docRef, 'span', 'ag-ctx-cost-val', costInfo.displayText));
        sessSec.appendChild(costRow);

        if (costInfo.modelBreakdown.length > 1) {
          const bdLine = buildEl(docRef, 'div', 'ag-ctx-subline');
          bdLine.appendChild(buildEl(docRef, 'span', '', costInfo.modelBreakdown.map((m) => `${m.model} ${m.text}`).join(' · ')));
          sessSec.appendChild(bdLine);
        }
      } else if (costInfo && costInfo.unpriced) {
        const costRow = buildEl(docRef, 'div', 'ag-ctx-cost-row');
        costRow.setAttribute('data-ctx-cost', 'unpriced');
        const labelWrap = buildEl(docRef, 'span', 'ag-ctx-cost-label');
        labelWrap.appendChild(buildEl(docRef, 'span', '', t(locale, 'cost.label')));
        labelWrap.appendChild(buildEl(docRef, 'span', 'ag-ctx-cost-note', t(locale, 'cost.unpriced')));
        costRow.appendChild(labelWrap);
        const valEl = buildEl(docRef, 'span', 'ag-ctx-cost-val', '--');
        valEl.setAttribute('data-muted', 'true');
        costRow.appendChild(valEl);
        sessSec.appendChild(costRow);
      } else if (snap.usageServiceAvailable === false) {
        const hintLine = buildEl(docRef, 'div', 'ag-ctx-subline');
        hintLine.setAttribute('data-ctx-cost', 'unavailable');
        hintLine.appendChild(buildEl(docRef, 'span', '', t(locale, 'cost.unavailable')));
        sessSec.appendChild(hintLine);
      }
    }
    panelNode.appendChild(sessSec);

    // 4. 生成速度
    const speedSec = buildEl(docRef, 'section', 'ag-ctx-section');
    const speedHead = buildEl(docRef, 'div', 'ag-ctx-sec-head');
    speedHead.appendChild(buildEl(docRef, 'span', 'ag-ctx-sec-title', t(locale, 'speed.title')));
    const speedModeLabel = liveSpeed?.active
      ? t(locale, 'speed.modeStreaming')
      : (snap.speed?.tps ? t(locale, 'speed.modeMeasured') : t(locale, 'speed.modePending'));
    const speedChip = buildEl(docRef, 'span', 'ag-chip', speedModeLabel);
    if (!liveSpeed?.active && !snap.speed?.tps) speedChip.setAttribute('data-tone', 'muted');
    speedHead.appendChild(speedChip);
    speedSec.appendChild(speedHead);

    const activeTpsVal = liveSpeed?.active
      ? (liveSpeed.tps ? `~${formatSpeedCompact(liveSpeed.tps)}` : t(locale, 'speed.generating'))
      : (snap.speed?.tps ? `${snap.speed.tps}/s` : '--');
    const pureStreamVal = snap.speed?.streamingTps ? `${snap.speed.streamingTps}/s` : '--';
    const ttftRaw = liveSpeed?.active ? liveSpeed.ttft : snap.speed?.ttft;
    const ttftVal = ttftRaw !== null && ttftRaw !== undefined ? `${ttftRaw}s` : '--';
    const avgVal = su.avgTps ? `${su.avgTps}/s` : '--';

    speedSec.appendChild(renderMetricRow(docRef, [
      { label: t(locale, 'speed.totalRate'), value: activeTpsVal },
      { label: t(locale, 'speed.pureStream'), value: pureStreamVal },
      { label: t(locale, 'speed.ttft'), value: ttftVal },
      { label: t(locale, 'speed.avgRate'), value: avgVal }
    ]));

    const stepOut = liveSpeed?.active
      ? formatTokensShort(liveSpeed.estimatedOutputTokens)
      : formatTokensShort(snap.speed?.outputTokens ?? snap.outputTokens);
    const stepDur = liveSpeed?.active ? (liveSpeed.elapsedSec ?? 0) : (snap.speed?.duration ?? '--');
    const speedSub = buildEl(docRef, 'div', 'ag-ctx-subline');
    speedSub.appendChild(buildEl(docRef, 'span', '', t(locale, 'speed.stepSub', { out: stepOut, dur: stepDur })));
    if (su.avgStreamingTps) {
      speedSub.appendChild(buildEl(docRef, 'span', '', t(locale, 'speed.avgStreamSub', { rate: su.avgStreamingTps })));
    }
    speedSec.appendChild(speedSub);
    panelNode.appendChild(speedSec);

    // 5. 上下文构成
    const groups = buildSortedGroups(snap.groups, locale);
    if (groups.length) {
      const gSec = buildEl(docRef, 'section', 'ag-ctx-section');
      const gHead = buildEl(docRef, 'div', 'ag-ctx-sec-head');
      gHead.appendChild(buildEl(docRef, 'span', 'ag-ctx-sec-title', t(locale, 'comp.title')));
      gHead.appendChild(buildEl(docRef, 'span', 'ag-ctx-sec-meta', formatAttachmentMeta(snap.attachments, locale)));
      gSec.appendChild(gHead);

      const total = groups.reduce((acc, d) => acc + d.val, 0) || 1;
      const segTrack = buildEl(docRef, 'div', 'ag-seg-track');
      const segLegend = buildEl(docRef, 'div', 'ag-seg-legend');
      groups.forEach((d, idx) => {
        const share = Math.max(0, (d.val / total) * 100);
        const color = SEG_COLORS[idx % SEG_COLORS.length];
        if (share > 0) {
          const seg = buildEl(docRef, 'div');
          seg.style?.setProperty?.('width', `${share.toFixed(1)}%`);
          seg.style?.setProperty?.('background', color);
          segTrack.appendChild(seg);
        }
        const item = buildEl(docRef, 'span', 'ag-seg-item');
        const dot = buildEl(docRef, 'span', 'ag-seg-dot');
        dot.style?.setProperty?.('background', color);
        item.appendChild(dot);
        item.appendChild(buildEl(docRef, 'span', '', `${d.label} ${formatTokensShort(d.val)}`));
        segLegend.appendChild(item);
      });
      gSec.appendChild(segTrack);
      gSec.appendChild(segLegend);
      const attItems = Array.isArray(snap.attachments?.items) ? snap.attachments.items : [];
      if (attItems.length > 0) {
        const attDetails = buildEl(docRef, 'details', 'ag-ctx-help ag-ctx-att-details');
        attDetails.open = attachmentsExpanded;
        attDetails.addEventListener('toggle', () => {
          attachmentsExpanded = Boolean(attDetails.open);
        });
        attDetails.appendChild(buildEl(docRef, 'summary', '', t(locale, 'att.detailsSummary', { count: attItems.length })));
        const attList = buildEl(docRef, 'ul', 'ag-ctx-att-list');
        for (const item of attItems.slice(0, 8)) {
          const li = buildEl(docRef, 'li', 'ag-ctx-att-row');
          const nameEl = buildEl(docRef, 'span', 'ag-ctx-att-name', item.name || 'unknown');
          nameEl.setAttribute('title', item.name || 'unknown');
          const metaText = item.status === 'measured'
            ? `~${formatTokensShort(item.high || 0)}`
            : (item.status === 'oversized' ? t(locale, 'att.oversized') : t(locale, 'att.unmeasured'));
          li.appendChild(nameEl);
          li.appendChild(buildEl(docRef, 'span', 'ag-ctx-att-meta', metaText));
          attList.appendChild(li);
        }
        attDetails.appendChild(attList);
        gSec.appendChild(attDetails);
      }
      panelNode.appendChild(gSec);
    }

    // 6. 渐进披露指标说明
    const helpDetails = buildEl(docRef, 'details', 'ag-ctx-help');
    helpDetails.open = helpExpanded;
    helpDetails.addEventListener('toggle', () => {
      helpExpanded = Boolean(helpDetails.open);
    });
    helpDetails.appendChild(buildEl(docRef, 'summary', '', t(locale, 'help.summary')));
    const helpList = buildEl(docRef, 'ul', 'ag-ctx-help-list');
    for (const tip of [
      t(locale, 'help.item1'),
      t(locale, 'help.item2'),
      t(locale, 'help.item3'),
      t(locale, 'help.item4')
    ]) {
      helpList.appendChild(buildEl(docRef, 'li', '', tip));
    }
    helpDetails.appendChild(helpList);
    panelNode.appendChild(helpDetails);
  }

  async function updateCacheHitUnitDom(snap) {
    if (disposedFlag || settings.showCacheHitBadge === false || !stopCacheUnit) return;
    const data = buildCacheHitUnitData(snap, getLocale());
    if (typeof ctx.topbar?.updateUnit === 'function') {
      try {
        await ctx.topbar.updateUnit('cache-hit', {
          label: data.label,
          iconSvg: CACHE_HIT_ICON_SVG,
          segments: data.segments,
          title: data.title,
          tone: data.tone
        });
        return;
      } catch {}
    }
    if (disposedFlag) return;
    if (cacheUnitNode) {
      cacheUnitNode.textContent = data.label;
      cacheUnitNode.setAttribute?.('title', data.title);
      if (data.tone) cacheUnitNode.setAttribute?.('data-tone', data.tone);
      else cacheUnitNode.removeAttribute?.('data-tone');
    }
  }

  async function updateCompactUnitDom(snap) {
    if (disposedFlag || settings.showTopbarCompactButton === false || !stopCompactUnit) return;
    const locale = getLocale();
    const busy = isSessionBusy();
    const data = buildTopbarCompactUnitData(snap, busy, locale);
    if (typeof ctx.topbar?.updateUnit === 'function') {
      try {
        await ctx.topbar.updateUnit('compact', {
          label: '',
          iconSvg: COMPACT_ICON_SVG,
          segments: data.segments,
          title: data.title,
          tone: data.tone
        });
      } catch {}
    }
    if (disposedFlag) return;
    if (compactUnitNode) {
      compactUnitNode.disabled = !data.enabled;
      compactUnitNode.setAttribute?.('aria-disabled', data.enabled ? 'false' : 'true');
      compactUnitNode.setAttribute?.('aria-label', t(locale, 'compact.ariaLabel'));
      compactUnitNode.setAttribute?.('title', data.title);
    }
  }

  async function updateUnitDom(snap, liveSpeed = latestLiveSpeed) {
    if (disposedFlag || !settings.showContextDisplay || settings.displayLocation !== 'topbar' || !stopUnit) return;
    const locale = getLocale();

    const color = getRingAccentToken(snap?.percent || 0, {
      isCacheDrop: Boolean(snap?.cacheDropDetected),
      isCliff328k: snap?.cacheCliffRisk === 'critical',
      isWarn240k: snap?.cacheCliffRisk === 'warn'
    });
    const labelText = formatTopbarRingLabel(snap, settings.showSpeed, liveSpeed, settings.showCost);
    const svgHtml = buildTopbarRingSvg(snap?.percent || 0, color);
    const segments = buildCapsuleSegments(snap, {
      showSpeed: settings.showSpeed,
      showCost: settings.showCost,
      liveSpeed
    });
    const tooltip = buildCapsuleTooltip(snap, { showCost: settings.showCost, liveSpeed, locale });
    const tone = (snap?.cacheCliffRisk === 'critical' || snap?.cacheDropDetected)
      ? 'danger'
      : (snap?.cacheCliffRisk === 'warn' ? 'warn' : '');

    if (typeof ctx.topbar?.updateUnit === 'function') {
      try {
        await ctx.topbar.updateUnit('ring', {
          label: labelText,
          iconSvg: svgHtml,
          segments,
          title: tooltip,
          tone
        });
        return;
      } catch {}
    }

    if (disposedFlag || !unitNode) return;
    const docRef = unitNode.ownerDocument || globalThis.document;
    if (docRef?.createElement) {
      unitNode.textContent = '';
      for (const seg of segments) {
        const segEl = docRef.createElement('span');
        segEl.className = 'ag-unit-seg';
        if (seg.tone) segEl.setAttribute('data-tone', seg.tone);
        if (seg.iconSvg) {
          const iconSpan = docRef.createElement('span');
          iconSpan.className = 'ag-unit-icon';
          iconSpan.innerHTML = seg.iconSvg;
          segEl.appendChild(iconSpan);
        }
        if (seg.text) {
          const textSpan = docRef.createElement('span');
          textSpan.className = 'ag-unit-label';
          textSpan.textContent = seg.text;
          segEl.appendChild(textSpan);
        }
        unitNode.appendChild(segEl);
      }
    } else {
      unitNode.textContent = labelText;
    }
    unitNode.setAttribute?.('title', tooltip);
    if (tone) {
      unitNode.setAttribute?.('data-tone', tone);
      unitNode.setAttribute?.('data-risk', tone);
    } else {
      unitNode.removeAttribute?.('data-tone');
      unitNode.removeAttribute?.('data-risk');
    }
  }

  popoverHandle = ctx.topbar.registerPopover({
    id: 'context-panel',
    anchorId: 'ring',
    title: tr('panel.title'),
    render(bodyNode) {
      bodyNode.id = 'agy-context-panel';
      panelNode = bodyNode;
      updatePanelDom(latestSnapshot, latestLiveSpeed);
    },
    onToggle(open) {
      pulseController.setExpanded?.(Boolean(open));
      if (open) {
        updatePanelDom(latestSnapshot, latestLiveSpeed);
        void refresh(false);
      }
    }
  });

  const pulseController = createPulseCapsuleController({
    doc: globalThis.document,
    anchors: ctx.anchors,
    enabled: settings.showContextDisplay && settings.displayLocation === 'composer',
    showSpeed: settings.showSpeed,
    showCost: settings.showCost,
    locale: getLocale(),
    onClick(btnEl) {
      if (!settings.showContextDisplay) return;
      const anchorRect = extractAnchorRect(btnEl);
      popoverHandle?.toggle(undefined, { anchorRect, placement: 'top' });
    },
    onCompactClick() {
      sendCompactSafely({ preserveDraft: false, reason: 'manual' });
    }
  });

  function canOpenContextPanel() {
    return Boolean(settings.showContextDisplay || settings.attachOfficialContextIndicator);
  }

  let officialHookAttached = false;

  const onOfficialIndicatorMouseDown = (e) => {
    if (!settings.attachOfficialContextIndicator) return;
    const indicator = findOfficialContextIndicator(e?.target);
    if (!indicator) return;
    // Prevent host-runtime bubble-phase outside-mousedown handler from dismissing
    // the panel before the subsequent click toggles its actual open/closed state.
    e?.stopPropagation?.();
  };

  const onOfficialIndicatorClick = (e) => {
    if (!settings.attachOfficialContextIndicator) return;
    const indicator = findOfficialContextIndicator(e?.target);
    if (!indicator) return;
    e?.preventDefault?.();
    e?.stopPropagation?.();
    e?.stopImmediatePropagation?.();
    const anchorRect = extractAnchorRect(indicator);
    popoverHandle?.toggle(undefined, { anchorRect, placement: 'top' });
  };

  function syncOfficialIndicatorHook() {
    const shouldAttach = Boolean(settings.attachOfficialContextIndicator);
    if (shouldAttach && !officialHookAttached) {
      docRefGlobal?.addEventListener?.('mousedown', onOfficialIndicatorMouseDown, true);
      docRefGlobal?.addEventListener?.('click', onOfficialIndicatorClick, true);
      officialHookAttached = true;
    } else if (!shouldAttach && officialHookAttached) {
      docRefGlobal?.removeEventListener?.('mousedown', onOfficialIndicatorMouseDown, true);
      docRefGlobal?.removeEventListener?.('click', onOfficialIndicatorClick, true);
      officialHookAttached = false;
    }
  }

  function syncDisplayLocation() {
    const showRing = Boolean(settings.showContextDisplay && settings.displayLocation === 'topbar');
    const showCache = settings.showCacheHitBadge !== false;
    const showCompact = settings.showTopbarCompactButton !== false;
    const hasAnyTopbarUnit = showRing || showCache || showCompact;

    if (!settings.showContextDisplay) {
      if (typeof stopUnit === 'function') {
        try { stopUnit(); } catch {}
        stopUnit = null;
      }
      unitNode = null;
      pulseController.setEnabled(false);
      if (!settings.attachOfficialContextIndicator && !showCache) {
        popoverHandle?.toggle(false);
      }
    } else if (settings.displayLocation === 'topbar') {
      pulseController.setEnabled(false);
      /** @type {any} */ (ctx.topbar)?.setAvailable?.(true);
      if (!stopUnit) {
        stopUnit = ctx.topbar.registerUnit({
          id: 'ring',
          order: 10,
          label: '--',
          iconSvg: buildTopbarRingSvg(0),
          segments: buildCapsuleSegments(latestSnapshot, { showSpeed: settings.showSpeed, showCost: settings.showCost, liveSpeed: latestLiveSpeed }),
          title: buildCapsuleTooltip(latestSnapshot, { showCost: settings.showCost, liveSpeed: latestLiveSpeed, locale: getLocale() }),
          render(node) {
            unitNode = node;
          },
          onClick() {
            if (!settings.showContextDisplay) return;
            popoverHandle?.toggle(undefined, { placement: 'bottom' });
          }
        });
      }
      void updateUnitDom(latestSnapshot, latestLiveSpeed);
    } else {
      if (typeof stopUnit === 'function') {
        try { stopUnit(); } catch {}
        stopUnit = null;
      }
      unitNode = null;
      pulseController.setEnabled(true);
      pulseController.update(latestSnapshot, {
        showSpeed: settings.showSpeed,
        showCost: settings.showCost,
        liveSpeed: latestLiveSpeed,
        showQuickCompact,
        locale: getLocale()
      });
    }

    if (showCache) {
      /** @type {any} */ (ctx.topbar)?.setAvailable?.(true);
      if (!stopCacheUnit) {
        const initCache = buildCacheHitUnitData(latestSnapshot, getLocale());
        stopCacheUnit = ctx.topbar.registerUnit({
          id: 'cache-hit',
          order: 11,
          label: initCache.label,
          iconSvg: CACHE_HIT_ICON_SVG,
          segments: initCache.segments,
          title: initCache.title,
          tone: initCache.tone,
          render(node) {
            cacheUnitNode = node;
          },
          onClick() {
            activePanelTab = 'session';
            popoverHandle?.toggle(undefined, { placement: 'bottom' });
          }
        });
      }
      void updateCacheHitUnitDom(latestSnapshot);
    } else {
      if (typeof stopCacheUnit === 'function') {
        try { stopCacheUnit(); } catch {}
        stopCacheUnit = null;
      }
      cacheUnitNode = null;
    }

    if (showCompact) {
      /** @type {any} */ (ctx.topbar)?.setAvailable?.(true);
      if (!stopCompactUnit) {
        const initCompact = buildTopbarCompactUnitData(latestSnapshot, isSessionBusy(), getLocale());
        stopCompactUnit = ctx.topbar.registerUnit({
          id: 'compact',
          order: 12,
          label: '',
          iconSvg: COMPACT_ICON_SVG,
          segments: initCompact.segments,
          title: initCompact.title,
          render(node) {
            compactUnitNode = node;
            compactUnitNode.disabled = !initCompact.enabled;
            compactUnitNode.setAttribute?.('aria-disabled', initCompact.enabled ? 'false' : 'true');
            compactUnitNode.setAttribute?.('aria-label', tr('compact.ariaLabel'));
          },
          onClick() {
            if (isSessionBusy() || !latestSnapshot?.hasSession) return;
            sendCompactSafely({ preserveDraft: true, reason: 'topbar_manual' });
          }
        });
      }
      void updateCompactUnitDom(latestSnapshot);
    } else {
      if (typeof stopCompactUnit === 'function') {
        try { stopCompactUnit(); } catch {}
        stopCompactUnit = null;
      }
      compactUnitNode = null;
    }

    if (!hasAnyTopbarUnit) {
      /** @type {any} */ (ctx.topbar)?.setAvailable?.(false);
    }
  }

  function syncActiveDisplays() {
    if (settings.showContextDisplay) {
      if (settings.displayLocation === 'topbar') {
        void updateUnitDom(latestSnapshot, latestLiveSpeed);
      } else {
        pulseController.update(latestSnapshot, {
          showSpeed: settings.showSpeed,
          showCost: settings.showCost,
          liveSpeed: latestLiveSpeed,
          showQuickCompact,
          locale: getLocale()
        });
      }
    }
    if (settings.showCacheHitBadge !== false) {
      void updateCacheHitUnitDom(latestSnapshot);
    }
    if (settings.showTopbarCompactButton !== false) {
      void updateCompactUnitDom(latestSnapshot);
    }
    if (canOpenContextPanel() || settings.showCacheHitBadge !== false) {
      updatePanelDom(latestSnapshot, latestLiveSpeed);
    }
  }

  function getLiveAssistantText() {
    const list = ctx.anchors.query('chat.messageList');
    if (list && typeof list.querySelectorAll === 'function') {
      const responses = list.querySelectorAll('[data-testid="agent-response"]');
      if (responses && responses.length > 0) {
        return String(responses[responses.length - 1]?.textContent || '');
      }
      return String(list.textContent || '');
    }
    if (docRefGlobal && typeof docRefGlobal.querySelectorAll === 'function') {
      const responses = docRefGlobal.querySelectorAll('[data-testid="agent-response"]');
      if (responses && responses.length > 0) {
        return String(responses[responses.length - 1]?.textContent || '');
      }
    }
    return String(list?.textContent || '');
  }

  function resetToEmptySessionState(cascadeId = null) {
    if (disposedFlag) return;
    speedTracker.reset();
    latestLiveSpeed = null;
    knownRevision = null;
    pendingAutoCompact = null;
    showQuickCompact = false;
    latestSnapshot = buildRendererEmptySnapshot(cascadeId);
    evaluateCompactState(latestSnapshot, { allowAutoTrigger: false });
    syncActiveDisplays();
    try {
      Promise.resolve(ctx.state?.set?.('state:context.snapshot@1', latestSnapshot)).catch(() => {});
    } catch {}
  }

  function syncSessionTransition() {
    if (disposedFlag) return null;
    const domCtx = readDomSessionContext();
    const cascadeChanged = domCtx.cascadeId !== lastObservedCascadeId;
    const enteredNewEmpty = domCtx.isNewEmptyChat && !lastObservedIsNewEmptyChat;
    const leftNewEmpty = !domCtx.isNewEmptyChat && lastObservedIsNewEmptyChat;
    if (!cascadeChanged && !enteredNewEmpty && !leftNewEmpty) {
      return domCtx;
    }
    lastObservedCascadeId = domCtx.cascadeId;
    lastObservedIsNewEmptyChat = domCtx.isNewEmptyChat;
    resetPollBackoff();

    if (cascadeChanged || enteredNewEmpty) {
      refreshSeq += 1;
      resetToEmptySessionState(domCtx.cascadeId);
      void refresh(false);
    } else if (leftNewEmpty) {
      knownRevision = null;
      void refresh(true);
    }
    return domCtx;
  }

  function sampleLiveStreaming() {
    if (disposedFlag) return;
    const domCtx = syncSessionTransition();
    const busy = Boolean(ctx.hostDom?.isAssistantBusy?.());
    const prevBusy = wasBusy;
    wasBusy = busy;
    const text = busy ? getLiveAssistantText() : '';
    const { live, completed } = speedTracker.sample({ busy, text });
    const prevKey = latestLiveSpeed
      ? `${latestLiveSpeed.phase}:${latestLiveSpeed.tps}:${latestLiveSpeed.estimatedOutputTokens}`
      : 'idle';
    const nextKey = live
      ? `${live.phase}:${live.tps}:${live.estimatedOutputTokens}`
      : 'idle';
    latestLiveSpeed = live;
    publishLiveState(domCtx?.cascadeId || null, busy, live, completed || (prevBusy && !busy));

    if (busy || completed) {
      resetPollBackoff();
    }

    const prevQuick = showQuickCompact;
    evaluateCompactState(latestSnapshot);
    if (prevKey !== nextKey || prevQuick !== showQuickCompact || busy) {
      syncActiveDisplays();
    }
    if (completed) {
      void refresh(true);
    }
  }

  async function refresh(force = false) {
    if (disposedFlag) return null;
    const seq = ++refreshSeq;
    if (force) {
      isManualRefreshing = true;
      updatePanelDom(latestSnapshot, latestLiveSpeed);
    }
    try {
      const endpoint = force ? '/rescan' : '/snapshot';
      const domCtx = readDomSessionContext();
      lastObservedCascadeId = domCtx.cascadeId;
      lastObservedIsNewEmptyChat = domCtx.isNewEmptyChat;
      const reqBody = {
        cascadeId: domCtx.cascadeId,
        isNewChat: domCtx.isNewEmptyChat,
        force
      };
      if (!force && knownRevision !== null && !domCtx.isNewEmptyChat) {
        reqBody.knownRevision = knownRevision;
      }
      const snap = await ctx.bridge.post(endpoint, reqBody);
      if (disposedFlag) return null;
      const afterCtx = readDomSessionContext();
      if (
        seq !== refreshSeq
        || afterCtx.cascadeId !== domCtx.cascadeId
        || (afterCtx.isNewEmptyChat && !domCtx.isNewEmptyChat)
      ) {
        return null;
      }
      /** @type {any} */
      const snapObj = snap;
      if (snapObj && typeof snapObj === 'object') {
        if (snapObj.unchanged === true) {
          if (snapObj.revision !== undefined && snapObj.revision !== null) {
            knownRevision = snapObj.revision;
          }
          if (!afterCtx.busy) {
            advancePollBackoff();
          }
          return latestSnapshot;
        }
        knownRevision = snapObj.revision !== undefined && snapObj.revision !== null ? snapObj.revision : null;
        resetPollBackoff();
        latestSnapshot = snapObj;
        evaluateCompactState(snapObj);
        syncActiveDisplays();
        try { await ctx.state.set('state:context.snapshot@1', snapObj); } catch {}
      }
      return snap;
    } catch {
      return null;
    } finally {
      if (!disposedFlag && force && seq === refreshSeq) {
        isManualRefreshing = false;
        updatePanelDom(latestSnapshot, latestLiveSpeed);
      }
    }
  }

  function startPollLoop(delayMs = settings.pollIntervalMs) {
    const nextDelay = Math.max(settings.pollIntervalMs, Math.min(MAX_IDLE_POLL_MS, Number(delayMs) || settings.pollIntervalMs));
    currentPollIntervalMs = nextDelay;
    if (typeof stopPoll === 'function') {
      try { stopPoll(); } catch {}
      stopPoll = null;
    }
    stopPoll = ctx.schedule.every(currentPollIntervalMs, () => {
      void refresh(false);
    });
  }

  function resetPollBackoff() {
    if (currentPollIntervalMs !== settings.pollIntervalMs) {
      currentPollIntervalMs = settings.pollIntervalMs;
      if (stopPoll) {
        startPollLoop(settings.pollIntervalMs);
      }
    }
  }

  function advancePollBackoff() {
    const base = settings.pollIntervalMs;
    const nextDelay = Math.min(MAX_IDLE_POLL_MS, Math.max(base, currentPollIntervalMs * 2));
    if (nextDelay !== currentPollIntervalMs) {
      currentPollIntervalMs = nextDelay;
      if (stopPoll) {
        startPollLoop(nextDelay);
      }
    }
  }

  function startLiveSpeedLoop() {
    if (typeof stopLiveTick === 'function') {
      try { stopLiveTick(); } catch {}
      stopLiveTick = null;
    }
    stopLiveTick = ctx.schedule.every(400, () => {
      sampleLiveStreaming();
    });
  }

  const onDocInput = () => {
    if (disposedFlag || isSendingCompact) return;
    resetPollBackoff();
    const prevQuick = showQuickCompact;
    evaluateCompactState(latestSnapshot, { allowAutoTrigger: false });
    if (prevQuick !== showQuickCompact && settings.showContextDisplay && settings.displayLocation === 'composer') {
      pulseController.update(latestSnapshot, { showQuickCompact, locale: getLocale() });
    }
  };
  docRefGlobal?.addEventListener?.('input', onDocInput, true);

  const stopSettingsSub = typeof ctx.settings?.onChange === 'function'
    ? ctx.settings.onChange((nextValues, changedKeys) => {
        if (disposedFlag) return;
        const prevPoll = settings.pollIntervalMs;
        const prevShowContextDisplay = settings.showContextDisplay;
        const prevAttachOfficial = settings.attachOfficialContextIndicator;
        const prevLocation = settings.displayLocation;
        const prevShowCost = settings.showCost;
        settings = normalizeContextSettings(nextValues);
        const keys = Array.isArray(changedKeys) ? changedKeys : [];
        if (
          settings.attachOfficialContextIndicator !== prevAttachOfficial
          || keys.includes('attachOfficialContextIndicator')
        ) {
          syncOfficialIndicatorHook();
          if (!canOpenContextPanel()) {
            popoverHandle?.toggle(false);
          }
        }
        if (
          settings.showContextDisplay !== prevShowContextDisplay
          || settings.displayLocation !== prevLocation
          || keys.includes('showContextDisplay')
          || keys.includes('displayLocation')
          || keys.includes('showPulseCapsule')
        ) {
          if (!canOpenContextPanel() || settings.displayLocation !== prevLocation || !settings.attachOfficialContextIndicator) {
            popoverHandle?.toggle(false);
          }
          syncDisplayLocation();
        }
        if (latestSnapshot && latestSnapshot.hasSession) {
          const warnTokens = resolveThresholdTokens(settings.warnThreshold, latestSnapshot.budget, 240000);
          const cliffTokens = resolveThresholdTokens(settings.cliffThreshold, latestSnapshot.budget, 328000);
          const used = Number(latestSnapshot.used || 0);
          latestSnapshot = {
            ...latestSnapshot,
            showCost: settings.showCost,
            warnThreshold: settings.warnThreshold,
            cliffThreshold: settings.cliffThreshold,
            warnThresholdTokens: warnTokens,
            cliffThresholdTokens: cliffTokens,
            cacheCliffRisk: used >= cliffTokens ? 'critical' : (used >= warnTokens ? 'warn' : 'none')
          };
          if (
            keys.length === 0
            || keys.includes('warnThreshold')
            || keys.includes('cliffThreshold')
            || keys.includes('warnThresholdTokens')
            || keys.includes('cliffThresholdTokens')
            || (settings.showCost && !prevShowCost)
          ) {
            void refresh(settings.showCost && !prevShowCost);
          }
          evaluateCompactState(latestSnapshot);
        }
        syncActiveDisplays();
        if (settings.pollIntervalMs !== prevPoll) {
          startPollLoop();
        }
      })
    : () => {};

  let lastUiUsageKey = '';
  const stopUsageStateSub = typeof ctx.state?.subscribe === 'function'
    ? await Promise.resolve(ctx.state.subscribe('state:usage.summary@1', (/** @type {any} */ rawVal) => {
        if (disposedFlag) return;
        /** @type {Record<string, any>} */
        const val = (rawVal && typeof rawVal === 'object' && 'value' in rawVal) ? rawVal.value : rawVal;
        if (!val || typeof val !== 'object') return;
        const nextKey = `${val.currency || ''}:${val.exchangeRate || ''}:${val.currencySymbol || ''}`;
        if (nextKey === lastUiUsageKey && latestSnapshot?.referenceCost) return;
        lastUiUsageKey = nextKey;
        if (settings.showCost && latestSnapshot?.hasSession) {
          void refresh(false);
        }
      }))
    : () => {};

  const stopUiSvc = ctx.services.provide('context-ui', {
    getSnapshot: () => latestSnapshot,
    rescan: () => refresh(true),
    evaluateCompactState: (snapOverride, opts) => {
      if (snapOverride) latestSnapshot = snapOverride;
      const res = evaluateCompactState(latestSnapshot, opts);
      syncActiveDisplays();
      return res;
    },
    triggerCompact: (opts) => sendCompactSafely(opts),
    togglePanel(force, opts) {
      if (!canOpenContextPanel()) {
        popoverHandle?.toggle(false);
        return false;
      }
      let resolvedOpts = opts;
      if (!resolvedOpts) {
        if (settings.showContextDisplay && settings.displayLocation === 'composer') {
          const btn = docRefGlobal?.querySelector?.('[data-agy-context-capsule="1"]');
          resolvedOpts = { anchorRect: extractAnchorRect(btn), placement: 'top' };
        } else if (!settings.showContextDisplay && settings.attachOfficialContextIndicator) {
          const officialBtn = docRefGlobal?.querySelector?.(OFFICIAL_CONTEXT_INDICATOR_SELECTOR);
          resolvedOpts = { anchorRect: extractAnchorRect(officialBtn), placement: 'top' };
        }
      }
      return popoverHandle?.toggle(force, resolvedOpts);
    },
    sampleLiveStreaming: () => sampleLiveStreaming()
  });

  const applyLocaleValue = (val) => {
    if (disposedFlag) return;
    const next = extractLocaleFromState(val);
    if (!next || next === cachedHostLocale) return;
    cachedHostLocale = next;
    try {
      popoverHandle?.setTitle?.(tr('panel.title'));
    } catch {}
    updatePanelDom(latestSnapshot, latestLiveSpeed);
    void updateUnitDom(latestSnapshot, latestLiveSpeed);
    void updateCacheHitUnitDom(latestSnapshot);
    void updateCompactUnitDom(latestSnapshot);
    pulseController.update(latestSnapshot, {
      showSpeed: settings.showSpeed,
      showCost: settings.showCost,
      liveSpeed: latestLiveSpeed,
      showQuickCompact,
      locale: getLocale()
    });
  };
  if (typeof ctx?.state?.get === 'function') {
    try {
      const rawLocale = ctx.state.get('state:host.locale@1');
      if (rawLocale && 'then' in rawLocale && typeof rawLocale.then === 'function') {
        stateGetIsAsync = true;
      }
      Promise.resolve(rawLocale).then(applyLocaleValue).catch(() => {});
    } catch {}
  }
  const stopLocaleSub = typeof ctx?.state?.subscribe === 'function'
    ? ctx.state.subscribe('state:host.locale@1', applyLocaleValue)
    : () => {};

  const initDomCtx = readDomSessionContext();
  lastObservedCascadeId = initDomCtx.cascadeId;
  lastObservedIsNewEmptyChat = initDomCtx.isNewEmptyChat;
  if (initDomCtx.isNewEmptyChat) {
    resetToEmptySessionState(null);
  }
  syncOfficialIndicatorHook();
  syncDisplayLocation();
  await refresh(false);
  startPollLoop();
  startLiveSpeedLoop();

  disposers.push(
    () => { disposedFlag = true; },
    () => { if (typeof stopPoll === 'function') stopPoll(); stopPoll = null; },
    () => { if (typeof stopLiveTick === 'function') stopLiveTick(); stopLiveTick = null; },
    () => docRefGlobal?.removeEventListener?.('input', onDocInput, true),
    () => {
      if (officialHookAttached) {
        docRefGlobal?.removeEventListener?.('mousedown', onOfficialIndicatorMouseDown, true);
        docRefGlobal?.removeEventListener?.('click', onOfficialIndicatorClick, true);
        officialHookAttached = false;
      }
    },
    () => {
      for (const tid of Array.from(trackedTimers)) clearTimeout(tid);
      trackedTimers.clear();
    },
    stopSettingsSub,
    stopUsageStateSub,
    stopLocaleSub,
    stopUiSvc,
    () => { if (typeof stopUnit === 'function') stopUnit(); stopUnit = null; unitNode = null; },
    () => { if (typeof stopCacheUnit === 'function') stopCacheUnit(); stopCacheUnit = null; cacheUnitNode = null; },
    () => { if (typeof stopCompactUnit === 'function') stopCompactUnit(); stopCompactUnit = null; compactUnitNode = null; },
    () => popoverHandle?.dispose(),
    () => pulseController.dispose(),
    () => { try { Promise.resolve(ctx.state?.set?.('state:context.live@1', null)).catch(() => {}); } catch {} },
    stopPanelStyles,
    stopPulseStyles
  );
}

function dispose() {
  for (const fn of disposers) {
    try { if (typeof fn === 'function') fn(); } catch {}
  }
  disposers = [];
}

module.exports = {
  OFFICIAL_CONTEXT_INDICATOR_SELECTOR,
  findOfficialContextIndicator,
  normalizeContextSettings,
  formatStatusBadge,
  formatTopbarRingLabel,
  renderPanelHtml,
  mount,
  dispose
};
