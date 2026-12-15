'use strict';

const SIDEBAR_ROOT_SELECTORS = [
  'aside[data-testid="sidebar-panel"].bg-sidebar',
  'aside[data-testid="sidebar-panel"]',
  '[data-testid="sidebar-panel"]'
];

const SETTINGS_BUTTON_SELECTORS = [
  '[data-testid="settings-button"]',
  '[data-testid="open-settings-button"]',
  'button[aria-label="Settings"]',
  'button[aria-label="Open Settings"]',
  'button[aria-label="设置"]',
  'button[aria-label="打开设置"]',
  'button[aria-label="設定"]',
  'button[aria-label="설정"]',
  'button[aria-label="Configuración"]',
  'button[aria-label="Configurações"]',
  'button[aria-label="Paramètres"]',
  'button[aria-label="Настройки"]',
  'button[aria-label="Impostazioni"]'
];

const SIDEBAR_DOCK_ID = 'agy-quota-sidebar-dock';

const SHADOW_CARD_STYLES = `
:host {
  display: block;
  width: 100%;
  box-sizing: border-box;
  padding: 4px 8px;
  font-family: var(--ag-font-sans, system-ui, -apple-system, sans-serif);
  color: var(--ag-text-primary, currentColor);
}
*, *::before, *::after {
  box-sizing: border-box;
}
.sqc-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--ag-border-subtle, rgba(128, 128, 128, 0.22));
  background: var(--ag-bg-surface, rgba(128, 128, 128, 0.08));
  font-size: 11.5px;
  line-height: 1.35;
}
.sqc-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.sqc-title {
  font-weight: 600;
  font-size: 11.5px;
  color: var(--ag-text-primary, inherit);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sqc-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
.sqc-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 24px;
  height: 24px;
  padding: 0 5px;
  border-radius: 5px;
  border: 1px solid var(--ag-border-subtle, rgba(128, 128, 128, 0.2));
  background: transparent;
  color: var(--ag-text-secondary, inherit);
  font-size: 11px;
  cursor: pointer;
}
.sqc-icon-btn:hover {
  background: var(--ag-bg-hover, rgba(128, 128, 128, 0.14));
  color: var(--ag-text-primary, inherit);
}
.sqc-row {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.sqc-row-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-variant-numeric: tabular-nums;
}
.sqc-muted {
  color: var(--ag-text-secondary, rgba(128, 128, 128, 0.85));
  font-size: 10.5px;
}
.sqc-track {
  width: 100%;
  height: 5px;
  border-radius: 999px;
  background: var(--ag-bg-track, rgba(128, 128, 128, 0.2));
  overflow: hidden;
}
.sqc-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--ag-accent, #3b82f6);
  transition: width 160ms ease;
}
.sqc-fill[data-tone="warn"] {
  background: var(--ag-text-warn, #f59e0b);
}
.sqc-fill[data-tone="danger"] {
  background: var(--ag-text-danger, #ef4444);
}
.sqc-5h-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 2px 0;
  border: none;
  background: transparent;
  color: var(--ag-text-secondary, inherit);
  font-size: 11px;
  cursor: pointer;
  text-align: left;
}
.sqc-5h-toggle:hover {
  color: var(--ag-text-primary, inherit);
}
.sqc-share-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding-top: 4px;
  border-top: 1px solid var(--ag-border-subtle, rgba(128, 128, 128, 0.16));
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.sqc-share-line[data-tone="danger"] {
  color: var(--ag-text-danger, #ef4444);
  font-weight: 600;
}
.sqc-rings-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
}
.sqc-rings-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border-radius: 8px;
  border: 1px solid var(--ag-border-subtle, rgba(128, 128, 128, 0.22));
  background: var(--ag-bg-surface, rgba(128, 128, 128, 0.08));
  color: var(--ag-text-primary, inherit);
  cursor: pointer;
}
.sqc-rings-btn:hover {
  background: var(--ag-bg-hover, rgba(128, 128, 128, 0.16));
}
@media (prefers-reduced-motion: reduce) {
  .sqc-fill {
    transition: none;
  }
}
`.trim();

function findSidebarMountPoint(doc) {
  if (!doc || typeof doc.querySelector !== 'function') {
    return { ok: false, reason: 'document_unavailable' };
  }

  let sidebarRoot = null;
  for (const sel of SIDEBAR_ROOT_SELECTORS) {
    try {
      const el = doc.querySelector(sel);
      if (el) {
        sidebarRoot = el;
        break;
      }
    } catch {}
  }

  if (!sidebarRoot) {
    return { ok: false, reason: 'sidebar_root_missing' };
  }

  let settingsBtn = null;
  for (const sel of SETTINGS_BUTTON_SELECTORS) {
    try {
      const el = sidebarRoot.querySelector?.(sel);
      if (el) {
        settingsBtn = el;
        break;
      }
    } catch {}
  }

  if (!settingsBtn && typeof sidebarRoot.querySelectorAll === 'function') {
    try {
      const buttons = Array.from(sidebarRoot.querySelectorAll('button'));
      settingsBtn = buttons.find((btn) => {
        const label = String(btn.getAttribute?.('aria-label') || btn.textContent || '').trim();
        return /^(设置|Settings|設定|설정|Configuración|Configurações|Paramètres|Настройки|Impostazioni)$/i.test(label);
      }) || null;
    } catch {}
  }

  if (!settingsBtn) {
    return { ok: false, reason: 'sidebar_settings_anchor_missing', sidebarRoot };
  }

  // 找到设置按钮在 sidebarRoot 下对应的直接容器行，以便在其上方插入卡片
  let insertAnchor = settingsBtn;
  while (insertAnchor) {
    const parent = insertAnchor.parentNode || insertAnchor.parentElement;
    if (!parent || parent === sidebarRoot) break;
    insertAnchor = parent;
  }

  const parentContainer = (insertAnchor && (insertAnchor.parentNode || insertAnchor.parentElement)) || sidebarRoot;
  if (typeof parentContainer.insertBefore !== 'function') {
    return { ok: false, reason: 'sidebar_insert_unsupported', sidebarRoot };
  }

  return {
    ok: true,
    sidebarRoot,
    settingsBtn,
    parentContainer,
    insertBeforeNode: insertAnchor
  };
}

function isSidebarCollapsed(sidebarRoot) {
  if (!sidebarRoot) return false;
  if (sidebarRoot.getAttribute?.('data-collapsed') === 'true') return true;
  if (sidebarRoot.getAttribute?.('aria-expanded') === 'false') return true;
  if (sidebarRoot.classList?.contains?.('collapsed')) return true;
  if (typeof sidebarRoot.getBoundingClientRect === 'function') {
    try {
      const rect = sidebarRoot.getBoundingClientRect();
      if (rect && Number.isFinite(rect.width) && rect.width > 0 && rect.width < 120) {
        return true;
      }
    } catch {}
  }
  return false;
}

function toneToStrokeColor(tone) {
  if (tone === 'danger') return 'var(--ag-text-danger, #ef4444)';
  if (tone === 'warn') return 'var(--ag-text-warn, #f59e0b)';
  return 'var(--ag-accent, #3b82f6)';
}

function buildConcentricRingsSvg({ outerFraction = null, innerFraction = null, outerTone = 'ok', innerTone = 'ok' } = {}) {
  const hasOuter = typeof outerFraction === 'number' && Number.isFinite(outerFraction);
  const hasInner = typeof innerFraction === 'number' && Number.isFinite(innerFraction);

  const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));
  const ringEl = (r, frac, tone) => {
    const c = 2 * Math.PI * r;
    const clamped = clamp01(frac);
    const offset = Math.round((c * (1 - clamped)) * 100) / 100;
    const stroke = toneToStrokeColor(tone);
    return `<circle cx="14" cy="14" r="${r}" fill="none" stroke="rgba(128,128,128,0.24)" stroke-width="2.5"/>` +
      `<circle cx="14" cy="14" r="${r}" fill="none" stroke="${stroke}" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${offset}" transform="rotate(-90 14 14)"/>`;
  };

  if (hasOuter && hasInner) {
    return `<svg width="22" height="22" viewBox="0 0 28 28" aria-hidden="true">${ringEl(11, outerFraction, outerTone)}${ringEl(6.2, innerFraction, innerTone)}</svg>`;
  }
  const singleFrac = hasOuter ? outerFraction : (hasInner ? innerFraction : 0);
  const singleTone = hasOuter ? outerTone : innerTone;
  return `<svg width="22" height="22" viewBox="0 0 28 28" aria-hidden="true">${ringEl(10, singleFrac, singleTone)}</svg>`;
}

function pickSidebarBuckets(snapshot) {
  const pools = Array.isArray(snapshot?.pools) ? snapshot.pools : [];
  let weeklyBucket = null;
  let fiveHourBucket = null;

  for (const p of pools) {
    if (p?.weeklyBucket && (!weeklyBucket || (p.weeklyBucket.remainingFraction ?? 1) < (weeklyBucket.remainingFraction ?? 1))) {
      weeklyBucket = p.weeklyBucket;
    }
    if (p?.fiveHourBucket && (!fiveHourBucket || (p.fiveHourBucket.remainingFraction ?? 1) < (fiveHourBucket.remainingFraction ?? 1))) {
      fiveHourBucket = p.fiveHourBucket;
    }
  }

  if (!weeklyBucket && pools.length) {
    weeklyBucket = pools.find((p) => p?.primaryBucket)?.primaryBucket || null;
  }

  return { weeklyBucket, fiveHourBucket };
}

function createSidebarQuotaCard(options = {}) {
  const doc = options.document || globalThis.document || null;
  const win = options.window || doc?.defaultView || globalThis.window || null;
  const onFallback = typeof options.onFallback === 'function' ? options.onFallback : () => {};
  const onToggleDisplayMode = typeof options.onToggleDisplayMode === 'function' ? options.onToggleDisplayMode : null;
  const onOpenDetails = typeof options.onOpenDetails === 'function' ? options.onOpenDetails : null;
  const tFn = typeof options.t === 'function' ? options.t : (_k, fb) => fb;
  const formatCountdownFn = typeof options.formatCountdown === 'function' ? options.formatCountdown : null;
  const fractionToneFn = typeof options.fractionTone === 'function'
    ? options.fractionTone
    : (f) => (f <= 0.15 ? 'danger' : (f <= 0.35 ? 'warn' : 'ok'));

  let dockEl = null;
  let shadowRoot = null;
  let contentRoot = null;
  let sidebarRoot = null;
  let resizeObserver = null;
  let mutationObserver = null;
  let isManuallyMinimized = false;
  let isFiveHourExpanded = false;
  let localDisplayModeOverride = null;
  let lastRenderArgs = null;
  let fallbackReported = false;

  function cleanupObservers() {
    if (resizeObserver) {
      try { resizeObserver.disconnect(); } catch {}
      resizeObserver = null;
    }
    if (mutationObserver) {
      try { mutationObserver.disconnect(); } catch {}
      mutationObserver = null;
    }
  }

  function unmount() {
    cleanupObservers();
    const parent = dockEl && (dockEl.parentNode || dockEl.parentElement);
    if (parent && typeof parent.removeChild === 'function') {
      try { parent.removeChild(dockEl); } catch {}
    } else if (dockEl && typeof dockEl.remove === 'function') {
      try { dockEl.remove(); } catch {}
    }
    dockEl = null;
    shadowRoot = null;
    contentRoot = null;
    sidebarRoot = null;
  }

  function ensureMounted() {
    if (dockEl && (dockEl.parentNode || dockEl.parentElement) && sidebarRoot) {
      return { ok: true };
    }
    const mountInfo = findSidebarMountPoint(doc);
    if (!mountInfo.ok) {
      if (!fallbackReported) {
        fallbackReported = true;
        onFallback(mountInfo.reason || 'sidebar_anchor_missing');
      }
      return { ok: false, reason: mountInfo.reason };
    }

    fallbackReported = false;
    sidebarRoot = mountInfo.sidebarRoot;

    const existing = doc.getElementById?.(SIDEBAR_DOCK_ID) || doc.querySelector?.(`#${SIDEBAR_DOCK_ID}`);
    if (existing) {
      const existingParent = existing.parentNode || existing.parentElement;
      if (existingParent && typeof existingParent.removeChild === 'function') {
        try { existingParent.removeChild(existing); } catch {}
      } else if (typeof existing.remove === 'function') {
        try { existing.remove(); } catch {}
      }
    }

    dockEl = doc.createElement('div');
    dockEl.id = SIDEBAR_DOCK_ID;
    dockEl.setAttribute('data-agy-quota-sidebar-dock', 'true');
    dockEl.setAttribute('data-agy-quota-owned', 'true');

    if (typeof dockEl.attachShadow === 'function') {
      shadowRoot = dockEl.attachShadow({ mode: 'open' });
      const styleEl = doc.createElement('style');
      styleEl.textContent = SHADOW_CARD_STYLES;
      shadowRoot.appendChild(styleEl);
      contentRoot = doc.createElement('div');
      shadowRoot.appendChild(contentRoot);
    } else {
      dockEl.setAttribute('data-shadow-fallback', 'true');
      contentRoot = dockEl;
    }

    mountInfo.parentContainer.insertBefore(dockEl, mountInfo.insertBeforeNode);

    const ResizeObs = win?.ResizeObserver || globalThis.ResizeObserver;
    if (typeof ResizeObs === 'function') {
      try {
        resizeObserver = new ResizeObs(() => {
          if (lastRenderArgs) render(lastRenderArgs);
        });
        resizeObserver.observe(sidebarRoot);
      } catch {}
    }

    const MutObs = win?.MutationObserver || globalThis.MutationObserver;
    if (typeof MutObs === 'function') {
      try {
        mutationObserver = new MutObs(() => {
          if (lastRenderArgs) render(lastRenderArgs);
        });
        mutationObserver.observe(sidebarRoot, {
          attributes: true,
          attributeFilter: ['class', 'data-collapsed', 'aria-expanded', 'style']
        });
      } catch {}
    }

    return { ok: true };
  }

  function formatBucketDisplay(bucket, mode) {
    if (!bucket || typeof bucket.remainingFraction !== 'number' || !Number.isFinite(bucket.remainingFraction)) {
      return { pctNum: 0, text: '--', tone: 'ok', countdown: '' };
    }
    const rem = Math.max(0, Math.min(1, bucket.remainingFraction));
    const frac = mode === 'used' ? (1 - rem) : rem;
    const pctNum = Math.max(0, Math.min(100, Math.round(frac * 100)));
    const countdown = formatCountdownFn
      ? (formatCountdownFn(bucket) || '')
      : (bucket.countdownText || bucket.resetTimeText || '');
    return {
      pctNum,
      text: `${pctNum}%`,
      tone: fractionToneFn(rem),
      countdown
    };
  }

  function render(args = {}) {
    lastRenderArgs = args;
    const location = args.location || 'topbar';
    if (location !== 'sidebar-bottom' && location !== 'both') {
      unmount();
      return { mounted: false, fallback: false };
    }

    const mountRes = ensureMounted();
    if (!mountRes.ok || !contentRoot) {
      return { mounted: false, fallback: true, reason: mountRes.reason };
    }

    const snapshot = args.snapshot || null;
    const mode = localDisplayModeOverride || args.quotaDisplayMode || 'remaining';
    const collapsed = isSidebarCollapsed(sidebarRoot);
    const showRings = collapsed || isManuallyMinimized;
    const { weeklyBucket, fiveHourBucket } = pickSidebarBuckets(snapshot);

    const weeklyInfo = formatBucketDisplay(weeklyBucket, mode);
    const fiveHourInfo = formatBucketDisplay(fiveHourBucket, mode);

    contentRoot.textContent = '';

    if (showRings) {
      dockEl.setAttribute('data-sidebar-dock-mode', 'rings');
      const wrap = doc.createElement('div');
      wrap.className = 'sqc-rings-wrap';
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'sqc-rings-btn';
      btn.setAttribute('data-sidebar-rings-btn', 'true');
      btn.setAttribute('aria-label', tFn('sidebar.expand', '展开额度卡片'));
      const titleParts = [];
      if (weeklyBucket) titleParts.push(`${tFn('sidebar.weeklyLabel', '周额度')}: ${weeklyInfo.text}`);
      if (fiveHourBucket) titleParts.push(`${tFn('sidebar.fiveHourLabel', '5h 额度')}: ${fiveHourInfo.text}`);
      btn.setAttribute('title', titleParts.join(' · ') || tFn('sidebar.expand', '展开额度卡片'));
      btn.innerHTML = buildConcentricRingsSvg({
        outerFraction: weeklyBucket ? (mode === 'used' ? 1 - weeklyBucket.remainingFraction : weeklyBucket.remainingFraction) : null,
        innerFraction: fiveHourBucket ? (mode === 'used' ? 1 - fiveHourBucket.remainingFraction : fiveHourBucket.remainingFraction) : null,
        outerTone: weeklyInfo.tone,
        innerTone: fiveHourInfo.tone
      });
      btn.addEventListener('click', () => {
        if (!collapsed) {
          isManuallyMinimized = false;
          render(lastRenderArgs);
        } else if (onOpenDetails) {
          onOpenDetails();
        }
      });
      wrap.appendChild(btn);
      contentRoot.appendChild(wrap);
      return { mounted: true, fallback: false, mode: 'rings', ringCount: (weeklyBucket && fiveHourBucket) ? 2 : 1 };
    }

    dockEl.setAttribute('data-sidebar-dock-mode', 'card');
    const card = doc.createElement('div');
    card.className = 'sqc-card';
    card.setAttribute('data-sidebar-quota-card', 'true');

    const header = doc.createElement('div');
    header.className = 'sqc-header';
    const titleBtn = doc.createElement('span');
    titleBtn.className = 'sqc-title';
    titleBtn.textContent = `${tFn('sidebar.weeklyLabel', '周额度')} · ${mode === 'used' ? tFn('sidebar.used', '已用') : tFn('sidebar.remaining', '剩余')}`;
    if (onOpenDetails) {
      titleBtn.style?.setProperty?.('cursor', 'pointer');
      titleBtn.addEventListener('click', () => onOpenDetails());
    }
    header.appendChild(titleBtn);

    const actions = doc.createElement('div');
    actions.className = 'sqc-actions';

    const modeBtn = doc.createElement('button');
    modeBtn.type = 'button';
    modeBtn.className = 'sqc-icon-btn';
    modeBtn.setAttribute('data-sidebar-toggle-mode', 'true');
    modeBtn.setAttribute('title', tFn('sidebar.toggleMode', '切换已用/剩余'));
    modeBtn.setAttribute('aria-label', tFn('sidebar.toggleMode', '切换已用/剩余'));
    modeBtn.textContent = '⇄';
    modeBtn.addEventListener('click', () => {
      const next = mode === 'used' ? 'remaining' : 'used';
      localDisplayModeOverride = next;
      if (onToggleDisplayMode) onToggleDisplayMode(next);
      render(lastRenderArgs);
    });
    actions.appendChild(modeBtn);

    const minBtn = doc.createElement('button');
    minBtn.type = 'button';
    minBtn.className = 'sqc-icon-btn';
    minBtn.setAttribute('data-sidebar-minimize', 'true');
    minBtn.setAttribute('title', tFn('sidebar.minimize', '收起为同心圆环'));
    minBtn.setAttribute('aria-label', tFn('sidebar.minimize', '收起为同心圆环'));
    minBtn.textContent = '−';
    minBtn.addEventListener('click', () => {
      isManuallyMinimized = true;
      render(lastRenderArgs);
    });
    actions.appendChild(minBtn);

    header.appendChild(actions);
    card.appendChild(header);

    // 周额度行
    const wkRow = doc.createElement('div');
    wkRow.className = 'sqc-row';
    const wkMeta = doc.createElement('div');
    wkMeta.className = 'sqc-row-meta';
    const wkPctEl = doc.createElement('span');
    wkPctEl.textContent = weeklyInfo.text;
    const wkCdEl = doc.createElement('span');
    wkCdEl.className = 'sqc-muted';
    wkCdEl.textContent = weeklyInfo.countdown;
    wkMeta.appendChild(wkPctEl);
    wkMeta.appendChild(wkCdEl);
    wkRow.appendChild(wkMeta);

    const wkTrack = doc.createElement('div');
    wkTrack.className = 'sqc-track';
    wkTrack.setAttribute('role', 'progressbar');
    wkTrack.setAttribute('aria-label', tFn('sidebar.weeklyLabel', '周额度'));
    wkTrack.setAttribute('aria-valuemin', '0');
    wkTrack.setAttribute('aria-valuemax', '100');
    wkTrack.setAttribute('aria-valuenow', String(weeklyInfo.pctNum));
    const wkFill = doc.createElement('div');
    wkFill.className = 'sqc-fill';
    if (weeklyInfo.tone !== 'ok') wkFill.setAttribute('data-tone', weeklyInfo.tone);
    wkFill.style?.setProperty?.('width', `${weeklyInfo.pctNum}%`);
    wkTrack.appendChild(wkFill);
    wkRow.appendChild(wkTrack);
    card.appendChild(wkRow);

    // 可折叠 5h 额度
    if (fiveHourBucket) {
      const toggle5h = doc.createElement('button');
      toggle5h.type = 'button';
      toggle5h.className = 'sqc-5h-toggle';
      toggle5h.setAttribute('data-sidebar-toggle-5h', 'true');
      toggle5h.setAttribute('aria-expanded', isFiveHourExpanded ? 'true' : 'false');
      const leftTxt = doc.createElement('span');
      leftTxt.textContent = `${isFiveHourExpanded ? '▾' : '▸'} ${tFn('sidebar.fiveHourLabel', '5h 额度')}`;
      const rightTxt = doc.createElement('span');
      rightTxt.textContent = fiveHourInfo.text;
      toggle5h.appendChild(leftTxt);
      toggle5h.appendChild(rightTxt);
      toggle5h.addEventListener('click', () => {
        isFiveHourExpanded = !isFiveHourExpanded;
        render(lastRenderArgs);
      });
      card.appendChild(toggle5h);

      if (isFiveHourExpanded) {
        const fhRow = doc.createElement('div');
        fhRow.className = 'sqc-row';
        fhRow.setAttribute('data-sidebar-5h-details', 'true');
        const fhMeta = doc.createElement('div');
        fhMeta.className = 'sqc-row-meta';
        const fhLbl = doc.createElement('span');
        fhLbl.className = 'sqc-muted';
        fhLbl.textContent = mode === 'used' ? tFn('sidebar.used', '已用') : tFn('sidebar.remaining', '剩余');
        const fhCd = doc.createElement('span');
        fhCd.className = 'sqc-muted';
        fhCd.textContent = fiveHourInfo.countdown;
        fhMeta.appendChild(fhLbl);
        fhMeta.appendChild(fhCd);
        fhRow.appendChild(fhMeta);

        const fhTrack = doc.createElement('div');
        fhTrack.className = 'sqc-track';
        fhTrack.setAttribute('role', 'progressbar');
        fhTrack.setAttribute('aria-label', tFn('sidebar.fiveHourLabel', '5h 额度'));
        fhTrack.setAttribute('aria-valuemin', '0');
        fhTrack.setAttribute('aria-valuemax', '100');
        fhTrack.setAttribute('aria-valuenow', String(fiveHourInfo.pctNum));
        const fhFill = doc.createElement('div');
        fhFill.className = 'sqc-fill';
        if (fiveHourInfo.tone !== 'ok') fhFill.setAttribute('data-tone', fiveHourInfo.tone);
        fhFill.style?.setProperty?.('width', `${fiveHourInfo.pctNum}%`);
        fhTrack.appendChild(fhFill);
        fhRow.appendChild(fhTrack);
        card.appendChild(fhRow);
      }
    }

    // 若开启拼车且非 Remote SSH，附原生扁平本机占比行
    if (args.enableLocalQuotaShare && !args.isRemoteSsh && snapshot?.localShare?.pools?.length) {
      const topPool = snapshot.localShare.pools[0];
      const shareRow = doc.createElement('div');
      shareRow.className = 'sqc-share-line';
      shareRow.setAttribute('data-sidebar-local-share', 'true');
      if (topPool.isAlert) shareRow.setAttribute('data-tone', 'danger');
      const lbl = doc.createElement('span');
      lbl.textContent = tFn('share.localLabel', '本机占比');
      const val = doc.createElement('span');
      val.textContent = `${topPool.localUsedPercent}%`;
      shareRow.appendChild(lbl);
      shareRow.appendChild(val);
      card.appendChild(shareRow);
    }

    contentRoot.appendChild(card);
    return { mounted: true, fallback: false, mode: 'card' };
  }

  return {
    render,
    unmount,
    dispose: unmount,
    isMounted: () => Boolean(dockEl && (dockEl.parentNode || dockEl.parentElement))
  };
}

module.exports = {
  SIDEBAR_DOCK_ID,
  SIDEBAR_ROOT_SELECTORS,
  SETTINGS_BUTTON_SELECTORS,
  findSidebarMountPoint,
  isSidebarCollapsed,
  buildConcentricRingsSvg,
  pickSidebarBuckets,
  createSidebarQuotaCard
};
