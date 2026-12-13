'use strict';

const { formatTokensShort, formatReferenceCost, getRingAccentToken } = require('./context-analyzer');
const { t, normalizeLocale, translateAlertMessage } = require('./i18n');

const SESSION_STACK_ICON_SVG = '<svg width="11.5" height="11.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.5 2.5 5.5 8 8.5l5.5-3L8 2.5Z"/><path d="M2.5 8.5 8 11.5l5.5-3"/><path d="M2.5 11.5 8 14.5l5.5-3"/></svg>';
const COST_COIN_ICON_SVG = '<svg width="11.5" height="11.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="5.6"/><path d="M8 4.6v6.8"/><path d="M10.1 6.1c0-.9-.95-1.4-2.1-1.4s-2.1.5-2.1 1.4c0 1.8 4.2.9 4.2 2.8 0 .95-.95 1.5-2.1 1.5s-2.1-.55-2.1-1.5"/></svg>';
const SPEED_BOLT_ICON_SVG = '<svg width="11.5" height="11.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.2 1.8 3.6 9h4.1l-.9 5.2L12.4 7H8.3l.9-5.2Z"/></svg>';
const ALERT_TRIANGLE_ICON_SVG = '<svg width="11.5" height="11.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.3 14 13H2L8 2.3Z"/><path d="M8 6.4v3.2"/><circle cx="8" cy="11.4" r="0.55" fill="currentColor" stroke="none"/></svg>';
const COMPACT_ICON_SVG = '<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2v4.5M5.5 4.2 8 6.7l2.5-2.5"/><path d="M8 14V9.5M5.5 11.8 8 9.3l2.5 2.5"/><path d="M2.5 8h11"/></svg>';

const PULSE_CAPSULE_CSS = `
@keyframes agy-pulse-stream-blink {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.48; }
}

#agy-pulse-context-wrap {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
  padding: 5px 2px 0 2px;
  margin: 4px 0 0 0;
}

#agy-pulse-context-capsule {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 24px;
  box-sizing: border-box;
  margin: 0;
  padding: 2px 9px;
  border-radius: 999px;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
  font-size: 11px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  line-height: 1.3;
  background: var(--ag-bg-subcard, var(--secondary, rgba(113, 113, 122, 0.10)));
  color: var(--ag-text-primary, var(--foreground, #18181b));
  border: 1px solid var(--ag-border-card, var(--border, rgba(113, 113, 122, 0.24)));
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), border-color 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

#agy-pulse-context-capsule:hover {
  background: var(--ag-bg-control-hover, var(--sidebar-secondary, rgba(113, 113, 122, 0.16)));
  border-color: var(--ag-accent-border, rgba(113, 113, 122, 0.36));
}

#agy-pulse-context-capsule:focus-visible,
#agy-pulse-compact-btn:focus-visible {
  outline: 2px solid var(--ag-focus-ring, rgba(113, 113, 122, 0.45));
  outline-offset: 2px;
}

#agy-pulse-context-capsule[data-streaming="true"] {
  border-color: var(--ag-accent-border, rgba(113, 113, 122, 0.42));
}

#agy-pulse-context-capsule[data-streaming="true"] .agy-pulse-seg[data-kind="speed"] .agy-pulse-icon {
  animation: agy-pulse-stream-blink 1.1s ease-in-out infinite;
}

#agy-pulse-context-capsule[data-cache-risk="warn"] {
  border-color: rgba(245, 158, 11, 0.45);
}

#agy-pulse-context-capsule[data-cache-risk="critical"] {
  border-color: rgba(239, 68, 68, 0.48);
  color: var(--ag-text-danger, #b42318);
}

#agy-pulse-compact-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  min-height: 24px;
  box-sizing: border-box;
  padding: 0 8px;
  border-radius: 999px;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
  font-size: 11px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  background: rgba(245, 158, 11, 0.12);
  color: var(--ag-text-warn, #9a5400);
  border: 1px solid rgba(245, 158, 11, 0.42);
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), border-color 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

#agy-pulse-compact-btn:hover {
  background: rgba(245, 158, 11, 0.20);
  border-color: rgba(245, 158, 11, 0.65);
}

#agy-pulse-compact-btn[hidden] {
  display: none !important;
}

.agy-pulse-seg {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.agy-pulse-seg[data-tone="warn"] {
  color: var(--ag-text-warn, #9a5400);
}

.agy-pulse-seg[data-tone="danger"] {
  color: var(--ag-text-danger, #b42318);
}

:root[data-agy-compact-viewport="true"] #agy-pulse-context-wrap {
  flex-wrap: nowrap;
  justify-content: flex-start;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
  -webkit-overflow-scrolling: touch;
  touch-action: pan-x;
  gap: 6px;
}

:root[data-agy-compact-viewport="true"] #agy-pulse-context-wrap::-webkit-scrollbar {
  display: none;
}

:root[data-agy-compact-viewport="true"] #agy-pulse-context-capsule,
:root[data-agy-compact-viewport="true"] #agy-pulse-compact-btn {
  position: relative;
  min-height: 28px;
  height: 28px;
  padding: 0 10px;
  flex-wrap: nowrap;
  white-space: nowrap;
  flex-shrink: 0;
  font-size: 11.5px;
}

:root[data-agy-compact-viewport="true"] #agy-pulse-context-capsule::after,
:root[data-agy-compact-viewport="true"] #agy-pulse-compact-btn::after {
  content: '';
  position: absolute;
  inset: -8px -2px;
}

:root[data-agy-short-viewport="true"] #agy-pulse-context-capsule,
:root[data-agy-short-viewport="true"] #agy-pulse-compact-btn {
  min-height: 32px;
}

@media (prefers-reduced-motion: reduce) {
  #agy-pulse-context-capsule,
  #agy-pulse-compact-btn {
    transition: none;
  }
  #agy-pulse-context-capsule[data-streaming="true"] .agy-pulse-seg[data-kind="speed"] .agy-pulse-icon {
    animation: none;
  }
}

.agy-pulse-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

#agy-pulse-context-wrap svg {
  flex-shrink: 0;
  display: block;
}
`.trim();

function clampPct(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function buildDualRatioSvg(occupancyPct = 0, cacheHitPct = 0, accentColor = 'var(--ag-custom-token-accent, var(--ag-token-accent-default, currentColor))') {
  const occ = clampPct(occupancyPct);
  const hit = clampPct(cacheHitPct);
  const rOuter = 6.2;
  const rInner = 3.4;
  const cOuter = Number((2 * Math.PI * rOuter).toFixed(2));
  const cInner = Number((2 * Math.PI * rInner).toFixed(2));
  const dOuter = Number(((occ / 100) * cOuter).toFixed(2));
  const dInner = Number(((hit / 100) * cInner).toFixed(2));
  return `<svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" data-occ="${occ}" data-cache="${hit}">`
    + `<circle cx="8" cy="8" r="${rOuter}" fill="none" stroke="rgba(113,113,122,0.22)" stroke-width="2"/>`
    + `<circle cx="8" cy="8" r="${rOuter}" fill="none" stroke="${accentColor}" stroke-width="2" stroke-dasharray="${dOuter} ${cOuter}" transform="rotate(-90 8 8)"/>`
    + `<circle cx="8" cy="8" r="${rInner}" fill="none" stroke="rgba(113,113,122,0.18)" stroke-width="1.8"/>`
    + `<circle cx="8" cy="8" r="${rInner}" fill="none" stroke="var(--ag-custom-ring-used, var(--ag-text-secondary, #71717a))" stroke-width="1.8" stroke-dasharray="${dInner} ${cInner}" transform="rotate(-90 8 8)"/>`
    + `</svg>`;
}

function formatSpeedCompact(tps) {
  const n = Number(tps);
  if (!Number.isFinite(n) || n <= 0) return '';
  return n >= 100 ? `${Math.round(n)}/s` : `${Number(n.toFixed(1))}/s`;
}

function buildCapsuleSegments(snap, opts = {}) {
  const accent = getRingAccentToken(snap?.percent || 0, {
    isCacheDrop: Boolean(snap?.cacheDropDetected),
    isCliff328k: snap?.cacheCliffRisk === 'critical',
    isWarn240k: snap?.cacheCliffRisk === 'warn'
  });

  if (!snap || !snap.hasSession || snap.used === null) {
    return [
      {
        kind: 'window',
        iconSvg: buildDualRatioSvg(0, 0, accent),
        text: '--'
      }
    ];
  }

  const usedStr = formatTokensShort(snap.used);
  const budgetStr = formatTokensShort(snap.budget);
  const sessionTotal = snap.sessionUsage?.totalTokens ?? snap.used;

  const segments = [
    {
      kind: 'window',
      iconSvg: buildDualRatioSvg(snap.percent || 0, snap.cacheHitRate || 0, accent),
      text: `${usedStr}/${budgetStr}`
    },
    {
      kind: 'session',
      iconSvg: SESSION_STACK_ICON_SVG,
      text: formatTokensShort(sessionTotal)
    }
  ];

  if (opts.showCost !== false && snap.showCost !== false) {
    const costInfo = formatReferenceCost(snap.referenceCost);
    if (costInfo && costInfo.hasCost) {
      segments.push({
        kind: 'cost',
        iconSvg: COST_COIN_ICON_SVG,
        text: costInfo.compactText
      });
    }
  }

  if (opts.showSpeed !== false) {
    const live = opts.liveSpeed;
    if (live && live.active) {
      const liveText = live.tps ? `~${formatSpeedCompact(live.tps)}` : '…';
      segments.push({
        kind: 'speed',
        iconSvg: SPEED_BOLT_ICON_SVG,
        text: liveText,
        streaming: true
      });
    } else if (snap.speed?.tps) {
      segments.push({
        kind: 'speed',
        iconSvg: SPEED_BOLT_ICON_SVG,
        text: formatSpeedCompact(snap.speed.tps)
      });
    }
  }

  if (snap.cacheDropDetected || snap.cacheCliffRisk === 'critical') {
    segments.push({
      kind: 'alert',
      iconSvg: ALERT_TRIANGLE_ICON_SVG,
      text: '',
      tone: 'danger'
    });
  } else if (snap.cacheCliffRisk === 'warn') {
    segments.push({
      kind: 'alert',
      iconSvg: ALERT_TRIANGLE_ICON_SVG,
      text: '',
      tone: 'warn'
    });
  }

  return segments;
}

function buildCapsuleTooltip(snap, opts = {}) {
  const locale = normalizeLocale(opts.locale) || 'zh-CN';
  if (!snap || !snap.hasSession || snap.used === null) {
    return t(locale, 'capsule.popoverIdle');
  }
  const su = snap.sessionUsage || {};
  const sessionTotal = su.totalTokens ?? snap.used;
  const pctStr = snap.percent !== null && snap.percent !== undefined ? `${snap.percent}%` : '--';
  const live = opts.liveSpeed;
  const speedLine = live?.active
    ? (live.tps ? t(locale, 'capsule.liveSpeedEst', { tps: live.tps }) : t(locale, 'capsule.liveSpeedWait'))
    : t(locale, 'capsule.speedLine', {
      tps: snap.speed?.tps ?? '--',
      streamTps: snap.speed?.streamingTps ?? '--',
      ttft: snap.speed?.ttft ?? '--'
    });
  const lines = [
    t(locale, 'capsule.winLine', {
      used: formatTokensShort(snap.used),
      budget: formatTokensShort(snap.budget),
      pct: pctStr,
      rate: snap.cacheHitRate ?? 0
    }),
    t(locale, 'capsule.sessLine', {
      total: formatTokensShort(sessionTotal),
      calls: su.callsCount || 0,
      out: formatTokensShort(su.outputTokens ?? snap.outputTokens ?? 0)
    }),
    speedLine
  ];
  if (opts.showCost !== false && snap.showCost !== false) {
    const costInfo = formatReferenceCost(snap.referenceCost);
    if (costInfo && costInfo.hasCost) {
      const partialNote = costInfo.partial ? t(locale, 'capsule.costPartial', { count: costInfo.unpricedCount }) : '';
      lines.push(t(locale, 'capsule.costLine', {
        display: costInfo.displayText,
        currency: costInfo.currency,
        partial: partialNote
      }));
    } else if (costInfo && costInfo.unpriced) {
      lines.push(t(locale, 'capsule.costUnpriced'));
    }
  }
  if (Array.isArray(snap.alerts) && snap.alerts.length) {
    const sep = locale === 'zh-CN' ? '；' : '; ';
    lines.push(t(locale, 'capsule.riskLine', {
      alerts: snap.alerts.map((a) => translateAlertMessage(locale, a)).join(sep)
    }));
  }
  lines.push(t(locale, 'capsule.clickHint'));
  return lines.join('\n');
}

function buildCapsuleText(snap, opts = {}) {
  const segs = buildCapsuleSegments(snap, opts);
  const parts = segs.map((s) => s.text).filter(Boolean);
  return parts.length ? parts.join(' · ') : '--';
}

function createPulseCapsuleController(options = {}) {
  const doc = options.doc || globalThis.document;
  const anchors = options.anchors;
  const onClick = typeof options.onClick === 'function' ? options.onClick : () => {};
  const onCompactClick = typeof options.onCompactClick === 'function' ? options.onCompactClick : () => {};
  const mountedEntries = new Set(); // { wrap, btn, compactBtn }
  let lastSnapshot = null;
  let lastState = {
    showSpeed: options.showSpeed !== false,
    showCost: options.showCost !== false,
    liveSpeed: null,
    showQuickCompact: false,
    locale: normalizeLocale(options.locale) || 'zh-CN'
  };
  let enabled = options.enabled !== false;

  function applyStyleAndContent(entry, snap, stateOpts = lastState) {
    const { btn, compactBtn } = entry;
    const color = getRingAccentToken(snap?.percent || 0, {
      isCacheDrop: Boolean(snap?.cacheDropDetected),
      isCliff328k: snap?.cacheCliffRisk === 'critical',
      isWarn240k: snap?.cacheCliffRisk === 'warn'
    });
    const segments = buildCapsuleSegments(snap, stateOpts);
    const svgMarkup = segments[0]?.iconSvg || buildDualRatioSvg(snap?.percent || 0, snap?.cacheHitRate || 0, color);
    const targetDoc = btn?.ownerDocument || doc || globalThis.document;

    if (targetDoc?.createElement) {
      btn.textContent = '';
      for (const seg of segments) {
        const segEl = targetDoc.createElement('span');
        segEl.className = 'agy-pulse-seg';
        segEl.setAttribute('data-kind', seg.kind);
        if (seg.tone) segEl.setAttribute('data-tone', seg.tone);
        if (seg.streaming) segEl.setAttribute('data-streaming', 'true');

        if (seg.iconSvg) {
          const iconSpan = targetDoc.createElement('span');
          iconSpan.className = 'agy-pulse-icon';
          iconSpan.innerHTML = seg.iconSvg;
          segEl.appendChild(iconSpan);
        }
        if (seg.text) {
          const valSpan = targetDoc.createElement('span');
          valSpan.className = 'agy-pulse-val';
          valSpan.textContent = seg.text;
          segEl.appendChild(valSpan);
        }
        btn.appendChild(segEl);
      }
    } else {
      btn.textContent = buildCapsuleText(snap, stateOpts);
    }

    btn.setAttribute('data-cache-risk', snap?.cacheCliffRisk || 'none');
    btn.setAttribute('data-streaming', stateOpts?.liveSpeed?.active ? 'true' : 'false');
    btn.setAttribute('data-dual-svg', svgMarkup);
    const locale = normalizeLocale(stateOpts?.locale || lastState.locale) || 'zh-CN';
    btn.setAttribute('title', buildCapsuleTooltip(snap, { ...stateOpts, locale }));
    const ariaSummary = (!snap || !snap.hasSession || snap.used === null)
      ? t(locale, 'capsule.idleTip')
      : t(locale, 'capsule.activeTip', {
        pct: snap.percent ?? 0,
        used: formatTokensShort(snap.used),
        budget: formatTokensShort(snap.budget)
      });
    btn.setAttribute('aria-label', ariaSummary);
    if (btn.style && typeof btn.style.setProperty === 'function') {
      btn.style.setProperty('--agy-capsule-color', color);
    }

    if (compactBtn) {
      compactBtn.setAttribute?.('title', t(locale, 'compact.readyTitle'));
      compactBtn.setAttribute?.('aria-label', t(locale, 'compact.readyTitle'));
      if (entry.compactLabelSpan) entry.compactLabelSpan.textContent = t(locale, 'compact.quickLabel');
      const showCompact = Boolean(stateOpts?.showQuickCompact);
      compactBtn.hidden = !showCompact;
      if (showCompact) {
        compactBtn.removeAttribute?.('hidden');
        if (compactBtn.style?.removeProperty) compactBtn.style.removeProperty('display');
      } else {
        compactBtn.setAttribute?.('hidden', 'true');
        if (compactBtn.style?.setProperty) compactBtn.style.setProperty('display', 'none');
      }
    }
  }

  function resolveComposerContainer(el) {
    if (!el) return null;
    const isFooter = String(el.className || '').split(/\s+/).includes('agy-composer-footer');
    if (isFooter && typeof el.closest === 'function') {
      return el.closest('.surface-composer, [data-testid="agent-input-box"]') || el.parentElement || el;
    }
    return el;
  }

  function ensureAttachedToComposer(rawContainerEl) {
    const containerEl = resolveComposerContainer(rawContainerEl);
    const targetDoc = containerEl?.ownerDocument || doc || globalThis.document;
    if (!enabled || !containerEl || !targetDoc?.createElement) return null;

    const hasParent = Boolean(containerEl.parentElement);
    const mountParent = containerEl.parentElement || containerEl;
    const directWrap = Array.from(mountParent.children || [])
      .find((ch) => ch?.getAttribute?.('data-agy-context-wrap') === '1') || null;
    const innerWrap = !directWrap && containerEl.querySelector
      ? containerEl.querySelector('[data-agy-context-wrap="1"]')
      : null;
    let wrap = directWrap || innerWrap;
    let btn = wrap?.querySelector ? wrap.querySelector('[data-agy-context-capsule="1"]') : null;
    let compactBtn = wrap?.querySelector ? wrap.querySelector('[data-agy-compact-quick="1"]') : null;

    if (!wrap) {
      wrap = targetDoc.createElement('div');
      wrap.id = 'agy-pulse-context-wrap';
      wrap.setAttribute('data-agy-context-wrap', '1');
      wrap.setAttribute('data-position', 'below-composer');

      btn = targetDoc.createElement('button');
      btn.type = 'button';
      btn.id = 'agy-pulse-context-capsule';
      btn.className = 'agy-pulse-capsule';
      btn.setAttribute('data-agy-context-capsule', '1');
      btn.addEventListener('click', () => onClick(btn));
      wrap.appendChild(btn);

      compactBtn = targetDoc.createElement('button');
      compactBtn.type = 'button';
      compactBtn.id = 'agy-pulse-compact-btn';
      compactBtn.setAttribute('data-agy-compact-quick', '1');
      compactBtn.setAttribute('title', t(lastState.locale, 'compact.readyTitle'));
      compactBtn.setAttribute('aria-label', t(lastState.locale, 'compact.readyTitle'));
      compactBtn.hidden = true;
      compactBtn.setAttribute('hidden', 'true');
      const iconSpan = targetDoc.createElement('span');
      iconSpan.className = 'agy-pulse-icon';
      iconSpan.innerHTML = COMPACT_ICON_SVG;
      const lblSpan = targetDoc.createElement('span');
      lblSpan.textContent = t(lastState.locale, 'compact.quickLabel');
      compactBtn.appendChild(iconSpan);
      compactBtn.appendChild(lblSpan);
      compactBtn.addEventListener('click', () => onCompactClick());
      wrap.appendChild(compactBtn);
    } else {
      wrap.setAttribute?.('data-position', 'below-composer');
    }

    const parentChildren = Array.from(mountParent.children || []);
    const cIdx = hasParent ? parentChildren.indexOf(containerEl) : -1;
    const wIdx = parentChildren.indexOf(wrap);
    const needMove = wrap.parentElement !== mountParent
      || (hasParent && cIdx >= 0 && wIdx !== cIdx + 1);
    if (needMove) {
      const nextRef = hasParent && cIdx >= 0
        ? (parentChildren[cIdx + 1] && parentChildren[cIdx + 1] !== wrap ? parentChildren[cIdx + 1] : null)
        : null;
      if (nextRef && typeof mountParent.insertBefore === 'function') {
        mountParent.insertBefore(wrap, nextRef);
      } else {
        mountParent.appendChild(wrap);
      }
    }

    let entry = Array.from(mountedEntries).find((e) => e.wrap === wrap);
    if (!entry) {
      const compactLabelSpan = compactBtn?.querySelector
        ? (Array.from(compactBtn.children || []).find((ch) => ch.className !== 'agy-pulse-icon') || null)
        : (compactBtn?.children?.[1] || null);
      entry = { wrap, btn, compactBtn, compactLabelSpan };
      mountedEntries.add(entry);
    }
    applyStyleAndContent(entry, lastSnapshot, lastState);
    return btn;
  }

  const stopObserve = anchors?.observe
    ? anchors.observe('composer.root', (el) => {
        if (el && enabled) ensureAttachedToComposer(el);
      })
    : () => {};

  if (enabled && anchors?.query) {
    const cur = anchors.query('composer.root');
    if (cur) ensureAttachedToComposer(cur);
  }

  return {
    /** @param {any} snapshot @param {Record<string, any>} [stateOpts] */
    update(snapshot, stateOpts = {}) {
      lastSnapshot = snapshot || null;
      if (stateOpts && typeof stateOpts === 'object') {
        lastState = {
          showSpeed: stateOpts.showSpeed !== undefined ? stateOpts.showSpeed !== false : lastState.showSpeed,
          showCost: stateOpts.showCost !== undefined ? stateOpts.showCost !== false : lastState.showCost,
          liveSpeed: stateOpts.liveSpeed !== undefined ? stateOpts.liveSpeed : lastState.liveSpeed,
          showQuickCompact: stateOpts.showQuickCompact !== undefined ? Boolean(stateOpts.showQuickCompact) : lastState.showQuickCompact,
          locale: stateOpts.locale !== undefined ? (normalizeLocale(stateOpts.locale) || lastState.locale) : lastState.locale
        };
      }
      if (!enabled) return;
      for (const entry of Array.from(mountedEntries)) {
        if (!entry.wrap?.parentElement || entry.wrap.isConnected === false) {
          mountedEntries.delete(entry);
          continue;
        }
        applyStyleAndContent(entry, lastSnapshot, lastState);
      }
      if (mountedEntries.size === 0 && anchors?.query) {
        const el = anchors.query('composer.root');
        if (el) ensureAttachedToComposer(el);
      }
    },
    setEnabled(nextEnabled) {
      enabled = Boolean(nextEnabled);
      if (!enabled) {
        for (const entry of Array.from(mountedEntries)) {
          if (entry.wrap?.remove) entry.wrap.remove();
        }
        mountedEntries.clear();
      } else if (anchors?.query) {
        const el = anchors.query('composer.root');
        if (el) ensureAttachedToComposer(el);
      }
    },
    getMountedCount() {
      return mountedEntries.size;
    },
    setExpanded(isExpanded) {
      const val = isExpanded ? 'true' : 'false';
      for (const entry of mountedEntries) {
        entry.btn?.setAttribute?.('aria-expanded', val);
      }
    },
    dispose() {
      if (typeof stopObserve === 'function') stopObserve();
      for (const entry of Array.from(mountedEntries)) {
        if (entry.wrap?.remove) entry.wrap.remove();
      }
      mountedEntries.clear();
    }
  };
}

module.exports = {
  SESSION_STACK_ICON_SVG,
  COST_COIN_ICON_SVG,
  SPEED_BOLT_ICON_SVG,
  ALERT_TRIANGLE_ICON_SVG,
  COMPACT_ICON_SVG,
  PULSE_CAPSULE_CSS,
  buildDualRatioSvg,
  formatSpeedCompact,
  buildCapsuleSegments,
  buildCapsuleTooltip,
  buildCapsuleText,
  createPulseCapsuleController
};
