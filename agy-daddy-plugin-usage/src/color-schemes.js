'use strict';

const VALID_COLOR_SCHEMES = Object.freeze([
  'default',
  'amethyst',
  'indigo',
  'amber',
  'paper',
  'slate-light'
]);

const HOST_DEFAULT_PALETTES = Object.freeze({
  dark: Object.freeze({
    id: 'default',
    mode: 'dark',
    panelBg: '#101010',
    panelBorder: 'rgba(255, 255, 255, 0.10)',
    cardBg: '#191919',
    cardBorder: 'rgba(255, 255, 255, 0.09)',
    subcardBg: '#232326',
    subcardBgCss: 'rgba(255, 255, 255, 0.04)',
    controlBg: '#27272a',
    controlBgCss: 'rgba(255, 255, 255, 0.08)',
    controlHoverBg: 'rgba(255, 255, 255, 0.13)',
    segmentedBg: 'rgba(255, 255, 255, 0.075)',
    segmentedActiveBg: 'rgba(255, 255, 255, 0.16)',
    subtlePillBg: '#242427',
    subtlePillBgCss: 'rgba(255, 255, 255, 0.075)',
    activeCellBg: '#27272b',
    accentBorder: 'rgba(255, 255, 255, 0.18)',
    primaryBg: '#e4e4e7',
    primaryFg: '#101010',
    textPrimary: '#e4e4e7',
    textSecondary: '#a1a1aa',
    textMuted: '#8e8e98',
    accent: '#e4e4e7',
    costAccent: '#f59e0b',
    costTextAccent: '#fbbf24',
    gridLine: 'rgba(161, 161, 170, 0.22)',
    baseline: 'rgba(161, 161, 170, 0.34)',
    dotFill: '#191919',
    heatLevels: Object.freeze([
      'rgba(113, 113, 122, 0.14)',
      'rgba(113, 113, 122, 0.34)',
      'rgba(113, 113, 122, 0.56)',
      'rgba(113, 113, 122, 0.78)',
      '#e4e4e7'
    ])
  }),
  light: Object.freeze({
    id: 'default',
    mode: 'light',
    panelBg: '#ffffff',
    panelBorder: 'rgba(10, 10, 12, 0.08)',
    cardBg: '#ffffff',
    cardBorder: 'rgba(10, 10, 12, 0.08)',
    subcardBg: '#f4f4f5',
    subcardBgCss: 'rgba(10, 10, 12, 0.038)',
    controlBg: '#ececef',
    controlBgCss: 'rgba(10, 10, 12, 0.055)',
    controlHoverBg: 'rgba(10, 10, 12, 0.095)',
    segmentedBg: 'rgba(10, 10, 12, 0.055)',
    segmentedActiveBg: '#ffffff',
    subtlePillBg: '#f0f0f2',
    subtlePillBgCss: 'rgba(10, 10, 12, 0.052)',
    activeCellBg: '#ececef',
    accentBorder: 'rgba(10, 10, 12, 0.16)',
    primaryBg: '#18181b',
    primaryFg: '#ffffff',
    textPrimary: '#0a0a0c',
    textSecondary: '#3f3f46',
    textMuted: '#71717a',
    accent: '#18181b',
    costAccent: '#f59e0b',
    costTextAccent: '#9a5400',
    gridLine: 'rgba(113, 113, 122, 0.22)',
    baseline: 'rgba(113, 113, 122, 0.36)',
    dotFill: '#ffffff',
    heatLevels: Object.freeze([
      'rgba(113, 113, 122, 0.14)',
      'rgba(113, 113, 122, 0.34)',
      'rgba(113, 113, 122, 0.56)',
      'rgba(113, 113, 122, 0.78)',
      '#18181b'
    ])
  })
});

const COLOR_SCHEME_PRESETS = Object.freeze({
  amethyst: Object.freeze({
    id: 'amethyst',
    mode: 'dark',
    label: Object.freeze({ 'zh-CN': '星夜紫晶（深色）', en: 'Amethyst Night (Dark)' }),
    panelBg: '#0f0e16',
    panelBorder: '#2b2740',
    cardBg: '#171522',
    cardBorder: '#2a263e',
    subcardBg: '#201d2e',
    subcardBgCss: '#201d2e',
    controlBg: '#2a2540',
    controlBgCss: '#2a2540',
    controlHoverBg: '#363052',
    segmentedBg: '#1e1b2c',
    segmentedActiveBg: '#342c52',
    subtlePillBg: '#25203a',
    subtlePillBgCss: '#25203a',
    activeCellBg: '#292242',
    accentBorder: '#7c3aed',
    primaryBg: '#a78bfa',
    primaryFg: '#0f0e16',
    textPrimary: '#f4f3fa',
    textSecondary: '#b8b2cc',
    textMuted: '#8a83a3',
    accent: '#a78bfa',
    costAccent: '#f59e0b',
    costTextAccent: '#fbbf24',
    gridLine: '#2d2942',
    baseline: '#433d61',
    dotFill: '#171522',
    heatLevels: Object.freeze([
      '#272438',
      '#473a72',
      '#644ca3',
      '#7c3aed',
      '#c4b5fd'
    ])
  }),
  indigo: Object.freeze({
    id: 'indigo',
    mode: 'dark',
    label: Object.freeze({ 'zh-CN': '深空靛蓝（深色）', en: 'Deep Indigo (Dark)' }),
    panelBg: '#0c1018',
    panelBorder: '#222c42',
    cardBg: '#131926',
    cardBorder: '#212b40',
    subcardBg: '#1a2233',
    subcardBgCss: '#1a2233',
    controlBg: '#232e47',
    controlBgCss: '#232e47',
    controlHoverBg: '#2d3a59',
    segmentedBg: '#182030',
    segmentedActiveBg: '#2b3859',
    subtlePillBg: '#1f2940',
    subtlePillBgCss: '#1f2940',
    activeCellBg: '#222f4d',
    accentBorder: '#6366f1',
    primaryBg: '#818cf8',
    primaryFg: '#0c1018',
    textPrimary: '#eef2ff',
    textSecondary: '#a5b4cf',
    textMuted: '#7888a8',
    accent: '#818cf8',
    costAccent: '#eab308',
    costTextAccent: '#fde047',
    gridLine: '#243047',
    baseline: '#394a6b',
    dotFill: '#131926',
    heatLevels: Object.freeze([
      '#1f293d',
      '#313e70',
      '#4338ca',
      '#6366f1',
      '#a5b4fc'
    ])
  }),
  amber: Object.freeze({
    id: 'amber',
    mode: 'dark',
    label: Object.freeze({ 'zh-CN': '暖炭琥珀（深色）', en: 'Warm Amber (Dark)' }),
    panelBg: '#13110f',
    panelBorder: '#302921',
    cardBg: '#1b1815',
    cardBorder: '#2e2720',
    subcardBg: '#24201b',
    subcardBgCss: '#24201b',
    controlBg: '#302921',
    controlBgCss: '#302921',
    controlHoverBg: '#3d342a',
    segmentedBg: '#221e19',
    segmentedActiveBg: '#3b3124',
    subtlePillBg: '#2b241c',
    subtlePillBgCss: '#2b241c',
    activeCellBg: '#33291d',
    accentBorder: '#d97706',
    primaryBg: '#f59e0b',
    primaryFg: '#13110f',
    textPrimary: '#f5f0e8',
    textSecondary: '#c2b5a3',
    textMuted: '#948675',
    accent: '#fbbf24',
    costAccent: '#f43f5e',
    costTextAccent: '#fda4af',
    gridLine: '#332c24',
    baseline: '#4d4235',
    dotFill: '#1b1815',
    heatLevels: Object.freeze([
      '#2c2620',
      '#5c4318',
      '#926213',
      '#d97706',
      '#fcd34d'
    ])
  }),
  paper: Object.freeze({
    id: 'paper',
    mode: 'light',
    label: Object.freeze({ 'zh-CN': '清雅浅白（浅色）', en: 'Clean Paper (Light)' }),
    panelBg: '#f7f7fb',
    panelBorder: '#e2e0ee',
    cardBg: '#ffffff',
    cardBorder: '#e6e4f0',
    subcardBg: '#f2f1f8',
    subcardBgCss: '#f2f1f8',
    controlBg: '#eae8f5',
    controlBgCss: '#eae8f5',
    controlHoverBg: '#dfdcf0',
    segmentedBg: '#eceaf6',
    segmentedActiveBg: '#ffffff',
    subtlePillBg: '#efedf9',
    subtlePillBgCss: '#efedf9',
    activeCellBg: '#ece7fd',
    accentBorder: '#7c3aed',
    primaryBg: '#6d28d9',
    primaryFg: '#ffffff',
    textPrimary: '#18181b',
    textSecondary: '#52525b',
    textMuted: '#71717a',
    accent: '#7c3aed',
    costAccent: '#d97706',
    costTextAccent: '#9a5400',
    gridLine: '#e5e3f0',
    baseline: '#cfcde0',
    dotFill: '#ffffff',
    heatLevels: Object.freeze([
      '#e7e6f0',
      '#ddd6fe',
      '#c4b5fd',
      '#8b5cf6',
      '#5b21b6'
    ])
  }),
  'slate-light': Object.freeze({
    id: 'slate-light',
    mode: 'light',
    label: Object.freeze({ 'zh-CN': '极简雾灰（浅色）', en: 'Minimal Slate (Light)' }),
    panelBg: '#f8f8fa',
    panelBorder: '#e4e4e7',
    cardBg: '#ffffff',
    cardBorder: '#e4e4e7',
    subcardBg: '#f4f4f5',
    subcardBgCss: '#f4f4f5',
    controlBg: '#e9e9ec',
    controlBgCss: '#e9e9ec',
    controlHoverBg: '#dedee3',
    segmentedBg: '#ededf0',
    segmentedActiveBg: '#ffffff',
    subtlePillBg: '#f0f0f3',
    subtlePillBgCss: '#f0f0f3',
    activeCellBg: '#eaecef',
    accentBorder: '#71717a',
    primaryBg: '#18181b',
    primaryFg: '#ffffff',
    textPrimary: '#18181b',
    textSecondary: '#3f3f46',
    textMuted: '#71717a',
    accent: '#27272a',
    costAccent: '#d97706',
    costTextAccent: '#9a5400',
    gridLine: '#e4e4e7',
    baseline: '#d4d4d8',
    dotFill: '#ffffff',
    heatLevels: Object.freeze([
      '#e4e4e7',
      '#d4d4d8',
      '#a1a1aa',
      '#52525b',
      '#18181b'
    ])
  })
});

const MANAGED_CSS_VARS = Object.freeze([
  '--ag-bg-panel',
  '--ag-border-panel',
  '--ag-bg-card',
  '--ag-border-card',
  '--ag-bg-subcard',
  '--ag-border-subcard',
  '--ag-text-primary',
  '--ag-text-secondary',
  '--ag-text-muted',
  '--ag-bg-control',
  '--ag-bg-control-hover',
  '--ag-bg-segmented',
  '--ag-bg-segmented-active',
  '--ag-bg-subtle-pill',
  '--ag-accent-border',
  '--ag-primary-bg',
  '--ag-primary-fg',
  '--ag-custom-token-accent',
  '--ag-ring-warn',
  '--ag-text-warn',
  '--ag-custom-heat-lvl-0',
  '--ag-custom-heat-lvl-1',
  '--ag-custom-heat-lvl-2',
  '--ag-custom-heat-lvl-3',
  '--ag-custom-heat-lvl-4'
]);

function normalizeColorScheme(val) {
  const key = String(val || '').trim();
  return VALID_COLOR_SCHEMES.includes(key) ? key : 'default';
}

function getColorSchemeLabel(schemeId = 'default', locale = 'zh-CN') {
  const key = normalizeColorScheme(schemeId);
  const isZh = !locale || String(locale).toLowerCase().startsWith('zh');
  if (key === 'default') {
    return isZh ? '默认（跟随宿主）' : 'Default (Follow Host)';
  }
  const preset = COLOR_SCHEME_PRESETS[key];
  if (!preset) return isZh ? '默认（跟随宿主）' : 'Default (Follow Host)';
  return isZh ? preset.label['zh-CN'] : preset.label.en;
}

function detectHostThemeMode(panelNode) {
  try {
    const root = panelNode?.getRootNode?.();
    const hostEl = root?.host || panelNode?.ownerDocument?.documentElement;
    const themeAttr = hostEl?.getAttribute?.('data-theme');
    if (themeAttr === 'light') return 'light';
    if (themeAttr === 'dark') return 'dark';
  } catch {}
  return 'dark';
}

function applyColorSchemeToPanel(panelNode, schemeId = 'default') {
  const normalized = normalizeColorScheme(schemeId);
  const targets = [panelNode?.parentElement, panelNode].filter((el) => el && el.style);
  const preset = normalized !== 'default' ? COLOR_SCHEME_PRESETS[normalized] : null;

  for (const el of targets) {
    el.setAttribute?.('data-usage-color-scheme', normalized);
    if (!preset) {
      for (const cssVar of MANAGED_CSS_VARS) {
        el.style.removeProperty?.(cssVar);
      }
      continue;
    }
    const vars = {
      '--ag-bg-panel': preset.panelBg,
      '--ag-border-panel': preset.panelBorder,
      '--ag-bg-card': preset.cardBg,
      '--ag-border-card': preset.cardBorder,
      '--ag-bg-subcard': preset.subcardBgCss || preset.subcardBg,
      '--ag-border-subcard': preset.cardBorder,
      '--ag-text-primary': preset.textPrimary,
      '--ag-text-secondary': preset.textSecondary,
      '--ag-text-muted': preset.textMuted,
      '--ag-bg-control': preset.controlBgCss || preset.controlBg,
      '--ag-bg-control-hover': preset.controlHoverBg,
      '--ag-bg-segmented': preset.segmentedBg,
      '--ag-bg-segmented-active': preset.segmentedActiveBg,
      '--ag-bg-subtle-pill': preset.subtlePillBgCss || preset.subtlePillBg,
      '--ag-accent-border': preset.accentBorder,
      '--ag-primary-bg': preset.primaryBg,
      '--ag-primary-fg': preset.primaryFg,
      '--ag-custom-token-accent': preset.accent,
      '--ag-ring-warn': preset.costAccent,
      '--ag-text-warn': preset.costTextAccent || preset.costAccent,
      '--ag-custom-heat-lvl-0': preset.heatLevels[0],
      '--ag-custom-heat-lvl-1': preset.heatLevels[1],
      '--ag-custom-heat-lvl-2': preset.heatLevels[2],
      '--ag-custom-heat-lvl-3': preset.heatLevels[3],
      '--ag-custom-heat-lvl-4': preset.heatLevels[4]
    };
    for (const [cssVar, value] of Object.entries(vars)) {
      el.style.setProperty?.(cssVar, value);
    }
  }
}

function isUsableComputedColor(val) {
  const s = String(val || '').trim();
  if (!s) return false;
  if (s === 'transparent' || s === 'none' || s.includes('var(')) return false;
  if (/^rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0(?:\.0+)?\s*\)$/i.test(s)) return false;
  return true;
}

function resolveCssVarColor(docRef, winRef, scopeEl, cssExpr, fallback) {
  if (!docRef?.createElement || typeof winRef?.getComputedStyle !== 'function' || !scopeEl?.appendChild) {
    return fallback;
  }
  const probe = docRef.createElement('span');
  probe.style.setProperty('position', 'absolute');
  probe.style.setProperty('visibility', 'hidden');
  probe.style.setProperty('pointer-events', 'none');
  probe.style.setProperty('color', cssExpr);
  scopeEl.appendChild(probe);
  try {
    const resolved = winRef.getComputedStyle(probe).color;
    return isUsableComputedColor(resolved) ? resolved : fallback;
  } catch {
    return fallback;
  } finally {
    probe.remove?.();
  }
}

function resolveEffectivePalette(panelNode, schemeId = 'default') {
  const normalized = normalizeColorScheme(schemeId);
  if (normalized !== 'default' && COLOR_SCHEME_PRESETS[normalized]) {
    return COLOR_SCHEME_PRESETS[normalized];
  }

  const hostMode = detectHostThemeMode(panelNode);
  const base = HOST_DEFAULT_PALETTES[hostMode] || HOST_DEFAULT_PALETTES.dark;
  const docRef = panelNode?.ownerDocument || globalThis.document;
  const winRef = docRef?.defaultView || globalThis.window;
  if (!panelNode || typeof winRef?.getComputedStyle !== 'function') {
    return base;
  }

  const gcs = (el) => {
    try { return el ? winRef.getComputedStyle(el) : null; } catch { return null; }
  };

  const outerPanel = panelNode.parentElement;
  const cardEl = panelNode.querySelector?.('.settings-card-box');
  const kpiCellEl = panelNode.querySelector?.('.ag-kpi-cell');
  const roiEl = panelNode.querySelector?.('.ag-usage-roi-banner');
  const activePeriodEl = panelNode.querySelector?.('.ag-panel-mini-cell[data-active-period="true"]');
  const mutedEl = panelNode.querySelector?.('.ag-muted');
  const secondaryEl = panelNode.querySelector?.('.ag-usage-roi-main') || panelNode.querySelector?.('.ag-chip');
  const costLineEl = panelNode.querySelector?.('.agy-chart-line');

  const outerStyle = gcs(outerPanel);
  const cardStyle = gcs(cardEl);
  const kpiStyle = gcs(kpiCellEl);
  const roiStyle = gcs(roiEl);
  const activeCellStyle = gcs(activePeriodEl);
  const panelStyle = gcs(panelNode);
  const mutedStyle = gcs(mutedEl);
  const secStyle = gcs(secondaryEl);
  const costStyle = gcs(costLineEl);

  const pick = (candidate, fallback) => (isUsableComputedColor(candidate) ? candidate : fallback);

  const resolvedAccent = resolveCssVarColor(
    docRef,
    winRef,
    panelNode,
    'var(--ag-custom-token-accent, var(--ag-text-primary))',
    base.accent
  );
  const resolvedCost = pick(
    costStyle?.stroke,
    resolveCssVarColor(docRef, winRef, panelNode, 'var(--ag-ring-warn, #f59e0b)', base.costAccent)
  );
  const resolvedAccentBorder = resolveCssVarColor(
    docRef,
    winRef,
    panelNode,
    'var(--ag-accent-border)',
    base.accentBorder
  );

  const heatLevels = [];
  for (let i = 0; i < 5; i++) {
    const cssExpr = `var(--ag-custom-heat-lvl-${i}, ${base.heatLevels[i]})`;
    heatLevels.push(resolveCssVarColor(docRef, winRef, panelNode, cssExpr, base.heatLevels[i]));
  }

  return Object.freeze({
    ...base,
    id: 'default',
    mode: hostMode,
    panelBg: pick(outerStyle?.backgroundColor, base.panelBg),
    panelBorder: pick(outerStyle?.borderTopColor, base.panelBorder),
    cardBg: pick(cardStyle?.backgroundColor, base.cardBg),
    cardBorder: pick(cardStyle?.borderTopColor, base.cardBorder),
    subcardBg: pick(kpiStyle?.backgroundColor, base.subcardBg),
    subtlePillBg: pick(roiStyle?.backgroundColor, base.subtlePillBg),
    activeCellBg: pick(activeCellStyle?.backgroundColor, base.activeCellBg),
    accentBorder: resolvedAccentBorder,
    textPrimary: pick(panelStyle?.color, base.textPrimary),
    textSecondary: pick(secStyle?.color, base.textSecondary),
    textMuted: pick(mutedStyle?.color, base.textMuted),
    accent: resolvedAccent,
    costAccent: resolvedCost,
    dotFill: pick(cardStyle?.backgroundColor, base.dotFill),
    heatLevels: Object.freeze(heatLevels)
  });
}

module.exports = {
  VALID_COLOR_SCHEMES,
  HOST_DEFAULT_PALETTES,
  COLOR_SCHEME_PRESETS,
  MANAGED_CSS_VARS,
  normalizeColorScheme,
  getColorSchemeLabel,
  detectHostThemeMode,
  applyColorSchemeToPanel,
  resolveEffectivePalette
};
