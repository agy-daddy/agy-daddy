import type { CSSProperties } from 'react';
import type { I18nKey } from '../i18n';

export const VALID_USAGE_COLOR_SCHEMES = [
  'default',
  'amethyst',
  'indigo',
  'amber',
  'paper',
  'slate-light',
] as const;

export type UsageColorSchemeId = (typeof VALID_USAGE_COLOR_SCHEMES)[number];

export interface UsagePalette {
  id: UsageColorSchemeId;
  mode: 'dark' | 'light';
  panelBg: string;
  panelBorder: string;
  cardBg: string;
  cardBorder: string;
  subcardBg: string;
  subcardBgCss: string;
  controlBg: string;
  controlBgCss: string;
  controlHoverBg: string;
  segmentedBg: string;
  segmentedActiveBg: string;
  subtlePillBg: string;
  subtlePillBgCss: string;
  activeCellBg: string;
  accentBorder: string;
  primaryBg: string;
  primaryFg: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  costAccent: string;
  gridLine: string;
  baseline: string;
  dotFill: string;
  heatLevels: readonly [string, string, string, string, string];
}

export const HOST_DEFAULT_USAGE_PALETTES: Record<'dark' | 'light', UsagePalette> = {
  dark: {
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
    gridLine: 'rgba(161, 161, 170, 0.22)',
    baseline: 'rgba(161, 161, 170, 0.34)',
    dotFill: '#191919',
    heatLevels: [
      'rgba(113, 113, 122, 0.14)',
      'rgba(113, 113, 122, 0.34)',
      'rgba(113, 113, 122, 0.56)',
      'rgba(113, 113, 122, 0.78)',
      '#e4e4e7',
    ],
  },
  light: {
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
    gridLine: 'rgba(113, 113, 122, 0.22)',
    baseline: 'rgba(113, 113, 122, 0.36)',
    dotFill: '#ffffff',
    heatLevels: [
      'rgba(113, 113, 122, 0.14)',
      'rgba(113, 113, 122, 0.34)',
      'rgba(113, 113, 122, 0.56)',
      'rgba(113, 113, 122, 0.78)',
      '#18181b',
    ],
  },
};

export const USAGE_COLOR_SCHEME_PRESETS: Record<
  Exclude<UsageColorSchemeId, 'default'>,
  UsagePalette
> = {
  amethyst: {
    id: 'amethyst',
    mode: 'dark',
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
    gridLine: '#2d2942',
    baseline: '#433d61',
    dotFill: '#171522',
    heatLevels: ['#272438', '#473a72', '#644ca3', '#7c3aed', '#c4b5fd'],
  },
  indigo: {
    id: 'indigo',
    mode: 'dark',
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
    gridLine: '#243047',
    baseline: '#394a6b',
    dotFill: '#131926',
    heatLevels: ['#1f293d', '#313e70', '#4338ca', '#6366f1', '#a5b4fc'],
  },
  amber: {
    id: 'amber',
    mode: 'dark',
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
    gridLine: '#332c24',
    baseline: '#4d4235',
    dotFill: '#1b1815',
    heatLevels: ['#2c2620', '#5c4318', '#926213', '#d97706', '#fcd34d'],
  },
  paper: {
    id: 'paper',
    mode: 'light',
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
    gridLine: '#e5e3f0',
    baseline: '#cfcde0',
    dotFill: '#ffffff',
    heatLevels: ['#e7e6f0', '#ddd6fe', '#c4b5fd', '#8b5cf6', '#5b21b6'],
  },
  'slate-light': {
    id: 'slate-light',
    mode: 'light',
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
    gridLine: '#e4e4e7',
    baseline: '#d4d4d8',
    dotFill: '#ffffff',
    heatLevels: ['#e4e4e7', '#d4d4d8', '#a1a1aa', '#52525b', '#18181b'],
  },
};

export function normalizeUsageColorScheme(val: unknown): UsageColorSchemeId {
  const key = String(val || '').trim();
  return (VALID_USAGE_COLOR_SCHEMES as readonly string[]).includes(key)
    ? (key as UsageColorSchemeId)
    : 'default';
}

export function getUsageSchemeI18nKey(schemeId: UsageColorSchemeId): I18nKey {
  switch (schemeId) {
    case 'amethyst':
      return 'popover.usageSchemeAmethyst';
    case 'indigo':
      return 'popover.usageSchemeIndigo';
    case 'amber':
      return 'popover.usageSchemeAmber';
    case 'paper':
      return 'popover.usageSchemePaper';
    case 'slate-light':
      return 'popover.usageSchemeSlateLight';
    default:
      return 'popover.usageSchemeDefault';
  }
}

export function buildUsageSchemeInlineStyle(schemeId: UsageColorSchemeId): CSSProperties {
  if (schemeId === 'default') return {};
  const p = USAGE_COLOR_SCHEME_PRESETS[schemeId];
  if (!p) return {};
  return {
    '--bg-panel': p.panelBg,
    '--border-default': p.panelBorder,
    '--bg-surface': p.cardBg,
    '--bg-elevated': p.subcardBgCss,
    '--border-subtle': p.cardBorder,
    '--bg-hover': p.controlHoverBg,
    '--text-primary': p.textPrimary,
    '--text-secondary': p.textSecondary,
    '--text-muted': p.textMuted,
    '--accent': p.accent,
    '--accent-border': p.accentBorder,
    '--accent-soft': p.subtlePillBgCss,
    '--accent-soft-hover': p.controlHoverBg,
    '--usage-card-bg': p.cardBg,
    '--usage-card-border': p.cardBorder,
    '--usage-subcard-bg': p.subcardBgCss,
    '--usage-control-bg': p.controlBgCss,
    '--usage-control-hover': p.controlHoverBg,
    '--usage-segmented-bg': p.segmentedBg,
    '--usage-segmented-active': p.segmentedActiveBg,
    '--usage-subtle-pill': p.subtlePillBgCss,
    '--usage-active-cell': p.activeCellBg,
    '--usage-primary-bg': p.primaryBg,
    '--usage-primary-fg': p.primaryFg,
    '--usage-cost-accent': p.costAccent,
    '--usage-heat-0': p.heatLevels[0],
    '--usage-heat-1': p.heatLevels[1],
    '--usage-heat-2': p.heatLevels[2],
    '--usage-heat-3': p.heatLevels[3],
    '--usage-heat-4': p.heatLevels[4],
  } as CSSProperties;
}

function isUsableComputedColor(val: string | undefined | null): val is string {
  const s = String(val || '').trim();
  if (!s) return false;
  if (s === 'transparent' || s === 'none' || s.includes('var(')) return false;
  if (/^rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0(?:\.0+)?\s*\)$/i.test(s)) return false;
  return true;
}

function resolveCssVarColor(
  docRef: Document,
  winRef: Window,
  scopeEl: HTMLElement,
  cssExpr: string,
  fallback: string,
): string {
  try {
    const probe = docRef.createElement('span');
    probe.style.setProperty('position', 'absolute');
    probe.style.setProperty('visibility', 'hidden');
    probe.style.setProperty('pointer-events', 'none');
    probe.style.setProperty('color', cssExpr);
    scopeEl.appendChild(probe);
    try {
      const resolved = winRef.getComputedStyle(probe).color;
      return isUsableComputedColor(resolved) ? resolved : fallback;
    } finally {
      probe.remove();
    }
  } catch {
    return fallback;
  }
}

export function resolveLiveUsagePalette(
  panelEl: HTMLElement | null,
  schemeId: UsageColorSchemeId = 'default',
): UsagePalette {
  const normalized = normalizeUsageColorScheme(schemeId);
  if (normalized !== 'default') {
    return USAGE_COLOR_SCHEME_PRESETS[normalized];
  }

  const docRef = panelEl?.ownerDocument || (typeof document !== 'undefined' ? document : null);
  const winRef = docRef?.defaultView || (typeof window !== 'undefined' ? window : null);
  const themeAttr = docRef?.documentElement?.getAttribute('data-theme');
  const hostMode: 'dark' | 'light' = themeAttr === 'light' ? 'light' : 'dark';
  const base = HOST_DEFAULT_USAGE_PALETTES[hostMode];

  if (!panelEl || !docRef || !winRef || typeof winRef.getComputedStyle !== 'function') {
    return base;
  }

  const gcs = (el: Element | null): CSSStyleDeclaration | null => {
    try {
      return el ? winRef.getComputedStyle(el) : null;
    } catch {
      return null;
    }
  };
  const pick = (candidate: string | undefined | null, fallback: string) =>
    isUsableComputedColor(candidate) ? candidate : fallback;

  const panelStyle = gcs(panelEl);
  const cardEl = panelEl.querySelector('[data-usage-card="true"]');
  const kpiEl = panelEl.querySelector('[data-usage-kpi="true"]');
  const roiEl = panelEl.querySelector('[data-testid="usage-roi-banner"]');
  const activePeriodEl = panelEl.querySelector('[data-active-period="true"]');
  const costLineEl = panelEl.querySelector('[data-usage-cost-line="true"]');

  const cardStyle = gcs(cardEl);
  const kpiStyle = gcs(kpiEl);
  const roiStyle = gcs(roiEl);
  const activeCellStyle = gcs(activePeriodEl);
  const costStyle = gcs(costLineEl);

  const resolvedAccent = resolveCssVarColor(
    docRef,
    winRef,
    panelEl,
    'var(--accent, var(--text-primary))',
    base.accent,
  );
  const resolvedCost = pick(
    costStyle?.stroke,
    resolveCssVarColor(docRef, winRef, panelEl, 'var(--usage-cost-accent, #f59e0b)', base.costAccent),
  );
  const resolvedAccentBorder = resolveCssVarColor(
    docRef,
    winRef,
    panelEl,
    'var(--accent-border)',
    base.accentBorder,
  );
  const resolvedSecondary = resolveCssVarColor(
    docRef,
    winRef,
    panelEl,
    'var(--text-secondary)',
    base.textSecondary,
  );
  const resolvedMuted = resolveCssVarColor(
    docRef,
    winRef,
    panelEl,
    'var(--text-muted)',
    base.textMuted,
  );

  const heatLevels: [string, string, string, string, string] = [
    resolveCssVarColor(docRef, winRef, panelEl, `var(--usage-heat-0, ${base.heatLevels[0]})`, base.heatLevels[0]),
    resolveCssVarColor(docRef, winRef, panelEl, `var(--usage-heat-1, ${base.heatLevels[1]})`, base.heatLevels[1]),
    resolveCssVarColor(docRef, winRef, panelEl, `var(--usage-heat-2, ${base.heatLevels[2]})`, base.heatLevels[2]),
    resolveCssVarColor(docRef, winRef, panelEl, `var(--usage-heat-3, ${base.heatLevels[3]})`, base.heatLevels[3]),
    resolveCssVarColor(docRef, winRef, panelEl, `var(--usage-heat-4, ${base.heatLevels[4]})`, base.heatLevels[4]),
  ];

  return {
    ...base,
    id: 'default',
    mode: hostMode,
    panelBg: pick(panelStyle?.backgroundColor, base.panelBg),
    panelBorder: pick(panelStyle?.borderTopColor, base.panelBorder),
    cardBg: pick(cardStyle?.backgroundColor, base.cardBg),
    cardBorder: pick(cardStyle?.borderTopColor, base.cardBorder),
    subcardBg: pick(kpiStyle?.backgroundColor, base.subcardBg),
    subtlePillBg: pick(roiStyle?.backgroundColor, base.subtlePillBg),
    activeCellBg: pick(activeCellStyle?.backgroundColor, base.activeCellBg),
    accentBorder: resolvedAccentBorder,
    textPrimary: pick(panelStyle?.color, base.textPrimary),
    textSecondary: resolvedSecondary,
    textMuted: resolvedMuted,
    accent: resolvedAccent,
    costAccent: resolvedCost,
    dotFill: pick(cardStyle?.backgroundColor, base.dotFill),
    heatLevels,
  };
}

export function computeNiceAxisMax(maxValue: number): number {
  const raw = Number(maxValue);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  const exp = Math.floor(Math.log10(raw));
  const mag = Math.pow(10, exp);
  const norm = raw / mag;
  let mult = 10;
  if (norm <= 1) mult = 1;
  else if (norm <= 1.2) mult = 1.2;
  else if (norm <= 1.5) mult = 1.5;
  else if (norm <= 2) mult = 2;
  else if (norm <= 2.5) mult = 2.5;
  else if (norm <= 3) mult = 3;
  else if (norm <= 4) mult = 4;
  else if (norm <= 5) mult = 5;
  else if (norm <= 6) mult = 6;
  else if (norm <= 8) mult = 8;
  return Number((mult * mag).toPrecision(12));
}

export function formatAxisTokensTick(v: number): string {
  const num = Math.max(0, Number(v) || 0);
  if (num === 0) return '0';
  if (num >= 1e9) return `${Number((num / 1e9).toFixed(1))}B`;
  if (num >= 1e6) return `${Number((num / 1e6).toFixed(1))}M`;
  if (num >= 1e3) return `${Number((num / 1e3).toFixed(1))}K`;
  return String(Math.round(num));
}

export function formatAxisCostTick(value: number, currencySymbol = '$'): string {
  const num = Math.max(0, Number(value) || 0);
  if (num === 0) return `${currencySymbol}0`;
  if (num >= 1e6) return `${currencySymbol}${Number((num / 1e6).toFixed(1))}M`;
  if (num >= 1e3) return `${currencySymbol}${Number((num / 1e3).toFixed(1))}k`;
  if (num >= 10) return `${currencySymbol}${Number(num.toFixed(1))}`;
  if (num >= 1) return `${currencySymbol}${Number(num.toFixed(2))}`;
  return `${currencySymbol}${Number(num.toFixed(3))}`;
}

export function formatAxisBucketLabel(item: {
  key?: string;
  label?: string;
  shortLabel?: string;
}): string {
  const raw = String(item?.shortLabel || item?.label || item?.key || '');
  return raw;
}

export const SHARE_CARD_WIDTH = 1040;
export const SHARE_CARD_HEIGHT = 710;

export interface UsageShareHistoryItem {
  key?: string;
  label?: string;
  shortLabel?: string;
  rangeText?: string;
  totalTokens: number;
  totalUsd: number;
  callsCount?: number;
  isCurrent?: boolean;
}

export interface UsageShareHeatmapDay {
  date: string;
  level: number;
  tokens: number;
}

export interface UsageShareModel {
  title: string;
  periodKey: string;
  periodLabel: string;
  periodFullLabel?: string;
  chips: string[];
  rangeNote?: string;
  kpis: Array<{ label: string; value: string; sub?: string }>;
  periodSummaryTitle: string;
  periodCells: Array<{
    key: string;
    label: string;
    tokensText: string;
    costText: string;
    active?: boolean;
  }>;
  roi?: { mainText: string; noteText?: string } | null;
  history: {
    title: string;
    dimension: string;
    rangeSub?: string;
    tokensLegend: string;
    costLegend: string;
    totalsText?: string;
    emptyText: string;
    items: UsageShareHistoryItem[];
  };
  heatmap?: {
    title: string;
    lessLabel: string;
    moreLabel: string;
    days: UsageShareHeatmapDay[];
    summaryLeft: string;
    summaryRight: string;
  } | null;
  modelBreakdownTitle: string;
  modelEmptyText: string;
  models: Array<{ name: string; statText: string; pct: number }>;
  currencySymbol: string;
  exchangeRate: number;
  generatedAt: string;
}

function escapeXml(str: unknown): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function truncateText(text: unknown, maxChars: number): string {
  const s = String(text ?? '');
  if (s.length <= maxChars) return s;
  return `${s.slice(0, Math.max(1, maxChars - 1))}...`;
}

function estimateTextWidth(text: unknown, fontSize = 12): number {
  let units = 0;
  for (const ch of String(text ?? '')) {
    const code = ch.codePointAt(0) || 0;
    if (code > 0x2e7f) units += 1.0;
    else if (/[A-Z0-9WM]/.test(ch)) units += 0.66;
    else if (/[ilI1.,:;|! ]/.test(ch)) units += 0.34;
    else units += 0.56;
  }
  return Math.ceil(units * fontSize);
}

export function formatShareTimestamp(nowDate = new Date()): string {
  const d = nowDate instanceof Date && !Number.isNaN(nowDate.getTime()) ? nowDate : new Date();
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${mo}-${day} ${hh}:${mm}`;
}

export function buildUsageShareFilename(
  periodKey = 'allTime',
  extension: 'png' | 'svg' = 'png',
  nowDate = new Date(),
): string {
  const d = nowDate instanceof Date && !Number.isNaN(nowDate.getTime()) ? nowDate : new Date();
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const safePeriod = String(periodKey || 'allTime').replace(/[^a-zA-Z0-9_-]/g, '');
  return `agy-usage-${safePeriod}-${y}-${mo}-${day}.${extension}`;
}

export function renderUsageShareCardSvg(model: UsageShareModel, palette: UsagePalette): string {
  const W = SHARE_CARD_WIDTH;
  const H = SHARE_CARD_HEIGHT;
  const padX = 18;
  const innerW = W - padX * 2;
  const fontStack =
    'system-ui, -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif';
  const monoStack = '"SF Mono", ui-monospace, Menlo, Monaco, Consolas, monospace';
  const heatLevels = palette.heatLevels;
  const parts: string[] = [];

  parts.push(
    `<rect x="0" y="0" width="${W}" height="${H}" rx="14" fill="${escapeXml(palette.panelBg)}"/>`,
    `<rect x="0.75" y="0.75" width="${W - 1.5}" height="${H - 1.5}" rx="13.5" fill="none" stroke="${escapeXml(palette.panelBorder)}" stroke-width="1.2"/>`,
  );

  // 1. Header band
  const titleText = model.title;
  const periodPillText = model.periodFullLabel || model.periodLabel;
  parts.push(
    `<rect x="${padX}" y="18" width="28" height="28" rx="8" fill="${escapeXml(palette.subcardBg)}" stroke="${escapeXml(palette.cardBorder)}" stroke-width="1"/>`,
    `<rect x="${padX + 6}" y="31" width="4" height="9" rx="1.2" fill="${escapeXml(palette.accent)}" opacity="0.55"/>`,
    `<rect x="${padX + 12}" y="27" width="4" height="13" rx="1.2" fill="${escapeXml(palette.accent)}" opacity="0.78"/>`,
    `<rect x="${padX + 18}" y="23" width="4" height="17" rx="1.2" fill="${escapeXml(palette.accent)}"/>`,
    `<text x="${padX + 38}" y="37" font-family="${escapeXml(fontStack)}" font-size="16" font-weight="600" fill="${escapeXml(palette.textPrimary)}">${escapeXml(titleText)}</text>`,
  );

  const titleW = estimateTextWidth(titleText, 16);
  const pillX = padX + 38 + titleW + 10;
  const pillW = Math.max(48, estimateTextWidth(periodPillText, 12.5) + 20);
  parts.push(
    `<rect x="${pillX}" y="20" width="${pillW}" height="24" rx="12" fill="${escapeXml(palette.subtlePillBg)}" stroke="${escapeXml(palette.accentBorder)}" stroke-width="1"/>`,
    `<text x="${pillX + pillW / 2}" y="36" text-anchor="middle" font-family="${escapeXml(fontStack)}" font-size="12.5" font-weight="600" fill="${escapeXml(palette.textPrimary)}">${escapeXml(periodPillText)}</text>`,
  );

  const chips = model.chips.filter(Boolean);
  let chipCursorRight = W - padX;
  for (let i = chips.length - 1; i >= 0; i--) {
    const label = chips[i];
    const cw = Math.max(42, estimateTextWidth(label, 12) + 18);
    const cx = chipCursorRight - cw;
    if (cx < pillX + pillW + 14) break;
    const isTierChip = i === 0;
    parts.push(
      `<rect x="${cx}" y="20" width="${cw}" height="24" rx="12" fill="${escapeXml(isTierChip ? palette.subtlePillBg : palette.subcardBg)}"/>`,
      `<text x="${cx + cw / 2}" y="36" text-anchor="middle" font-family="${escapeXml(fontStack)}" font-size="12" font-weight="500" fill="${escapeXml(isTierChip ? palette.textSecondary : palette.textMuted)}">${escapeXml(label)}</text>`,
    );
    chipCursorRight = cx - 6;
  }

  parts.push(
    `<line x1="0" y1="56" x2="${W}" y2="56" stroke="${escapeXml(palette.cardBorder)}" stroke-width="1"/>`,
  );

  let cursorY = 66;
  if (model.rangeNote) {
    parts.push(
      `<rect x="${padX}" y="${cursorY}" width="${innerW}" height="26" rx="7" fill="${escapeXml(palette.subcardBg)}"/>`,
      `<text x="${padX + 12}" y="${cursorY + 17}" font-family="${escapeXml(fontStack)}" font-size="12" fill="${escapeXml(palette.textMuted)}">${escapeXml(truncateText(model.rangeNote, 110))}</text>`,
    );
    cursorY += 34;
  }

  // 2. Hero 4-column KPI row
  const kpis = model.kpis.slice(0, 4);
  const kpiGap = 8;
  const kpiW = (innerW - kpiGap * 3) / 4;
  const kpiH = 72;
  for (let i = 0; i < kpis.length; i++) {
    const kpi = kpis[i];
    const kx = padX + i * (kpiW + kpiGap);
    parts.push(
      `<rect x="${kx}" y="${cursorY}" width="${kpiW}" height="${kpiH}" rx="9" fill="${escapeXml(palette.subcardBg)}"/>`,
      `<text x="${kx + 12}" y="${cursorY + 20}" font-family="${escapeXml(fontStack)}" font-size="12" font-weight="500" fill="${escapeXml(palette.textMuted)}">${escapeXml(kpi.label)}</text>`,
      `<text x="${kx + 12}" y="${cursorY + 44}" font-family="${escapeXml(monoStack)}" font-size="17" font-weight="600" fill="${escapeXml(palette.textPrimary)}">${escapeXml(truncateText(kpi.value || '0', 20))}</text>`,
    );
    if (kpi.sub) {
      parts.push(
        `<text x="${kx + 12}" y="${cursorY + 62}" font-family="${escapeXml(fontStack)}" font-size="11.5" fill="${escapeXml(palette.textMuted)}">${escapeXml(truncateText(kpi.sub, 34))}</text>`,
      );
    }
  }
  cursorY += kpiH + 9;

  // 3. Period breakdown card (6 columns + inline ROI banner)
  const periodCardH = 104;
  parts.push(
    `<rect x="${padX}" y="${cursorY}" width="${innerW}" height="${periodCardH}" rx="10" fill="${escapeXml(palette.cardBg)}" stroke="${escapeXml(palette.cardBorder)}" stroke-width="1"/>`,
    `<text x="${padX + 12}" y="${cursorY + 23}" font-family="${escapeXml(fontStack)}" font-size="13" font-weight="600" fill="${escapeXml(palette.textPrimary)}">${escapeXml(model.periodSummaryTitle)}</text>`,
  );

  if (model.roi?.mainText) {
    const roiBoxX = padX + 118;
    const roiBoxW = innerW - 130;
    parts.push(
      `<rect x="${roiBoxX}" y="${cursorY + 7}" width="${roiBoxW}" height="24" rx="7" fill="${escapeXml(palette.subtlePillBg)}"/>`,
      `<text x="${roiBoxX + 10}" y="${cursorY + 23}" font-family="${escapeXml(fontStack)}" font-size="12" font-weight="500" fill="${escapeXml(palette.textSecondary)}">${escapeXml(truncateText(model.roi.mainText, 70))}</text>`,
    );
    if (model.roi.noteText) {
      parts.push(
        `<text x="${roiBoxX + roiBoxW - 10}" y="${cursorY + 23}" text-anchor="end" font-family="${escapeXml(fontStack)}" font-size="12" fill="${escapeXml(palette.textMuted)}">${escapeXml(truncateText(model.roi.noteText, 30))}</text>`,
      );
    }
  }

  const periodCells = model.periodCells.slice(0, 6);
  const pGap = 7;
  const pInnerW = innerW - 24;
  const pCellW = periodCells.length > 0 ? (pInnerW - pGap * (periodCells.length - 1)) / periodCells.length : pInnerW;
  const pCellY = cursorY + 37;
  const pCellH = 58;
  for (let i = 0; i < periodCells.length; i++) {
    const pc = periodCells[i];
    const px = padX + 12 + i * (pCellW + pGap);
    const isActive = Boolean(pc.active);
    parts.push(
      `<rect x="${px}" y="${pCellY}" width="${pCellW}" height="${pCellH}" rx="8" fill="${escapeXml(isActive ? palette.activeCellBg : palette.subcardBg)}"${isActive ? ` stroke="${escapeXml(palette.accentBorder)}" stroke-width="1"` : ''}/>`,
      `<text x="${px + 10}" y="${pCellY + 17}" font-family="${escapeXml(fontStack)}" font-size="11.5" fill="${escapeXml(palette.textMuted)}">${escapeXml(pc.label)}</text>`,
      `<text x="${px + 10}" y="${pCellY + 35}" font-family="${escapeXml(monoStack)}" font-size="13.5" font-weight="600" fill="${escapeXml(palette.textPrimary)}">${escapeXml(pc.tokensText)}</text>`,
      `<text x="${px + 10}" y="${pCellY + 51}" font-family="${escapeXml(monoStack)}" font-size="12" fill="${escapeXml(palette.textMuted)}">${escapeXml(pc.costText)}</text>`,
    );
  }
  cursorY += periodCardH + 9;

  // 4. Side-by-side Historical Trend + 52-Week Heatmap
  const hasRangeNote = Boolean(model.rangeNote);
  const trendHeatH = hasRangeNote ? 196 : 216;
  const colGap = 10;
  const hasHeatmap = Boolean(model.heatmap && model.heatmap.days.length > 0);
  const leftW = hasHeatmap ? 584 : innerW;
  const rightW = hasHeatmap ? innerW - leftW - colGap : 0;
  const rightX = padX + leftW + colGap;

  parts.push(
    `<rect x="${padX}" y="${cursorY}" width="${leftW}" height="${trendHeatH}" rx="10" fill="${escapeXml(palette.cardBg)}" stroke="${escapeXml(palette.cardBorder)}" stroke-width="1"/>`,
    `<text x="${padX + 12}" y="${cursorY + 23}" font-family="${escapeXml(fontStack)}" font-size="13" font-weight="600" fill="${escapeXml(palette.textPrimary)}">${escapeXml(model.history.title)}</text>`,
    `<text x="${padX + leftW - 12}" y="${cursorY + 23}" text-anchor="end" font-family="${escapeXml(fontStack)}" font-size="11.5" fill="${escapeXml(palette.textMuted)}">${escapeXml(truncateText(model.history.rangeSub || '', 44))}</text>`,
  );

  const legendY = cursorY + 42;
  parts.push(
    `<rect x="${padX + 12}" y="${legendY - 8.5}" width="9" height="9" rx="2" fill="${escapeXml(palette.accent)}" opacity="0.65"/>`,
    `<text x="${padX + 26}" y="${legendY}" font-family="${escapeXml(fontStack)}" font-size="11.5" fill="${escapeXml(palette.textMuted)}">${escapeXml(model.history.tokensLegend)}</text>`,
    `<line x1="${padX + 114}" y1="${legendY - 4}" x2="${padX + 128}" y2="${legendY - 4}" stroke="${escapeXml(palette.costAccent)}" stroke-width="2" stroke-linecap="round"/>`,
    `<circle cx="${padX + 121}" cy="${legendY - 4}" r="2.6" fill="${escapeXml(palette.dotFill)}" stroke="${escapeXml(palette.costAccent)}" stroke-width="1.5"/>`,
    `<text x="${padX + 134}" y="${legendY}" font-family="${escapeXml(fontStack)}" font-size="11.5" fill="${escapeXml(palette.textMuted)}">${escapeXml(model.history.costLegend)}</text>`,
  );
  if (model.history.totalsText) {
    parts.push(
      `<text x="${padX + leftW - 12}" y="${legendY}" text-anchor="end" font-family="${escapeXml(monoStack)}" font-size="11.5" fill="${escapeXml(palette.textMuted)}">${escapeXml(truncateText(model.history.totalsText, 36))}</text>`,
    );
  }

  const chartBoxX = padX + 12;
  const chartBoxY = cursorY + 51;
  const chartBoxW = leftW - 24;
  const chartBoxH = trendHeatH - 61;
  parts.push(
    `<rect x="${chartBoxX}" y="${chartBoxY}" width="${chartBoxW}" height="${chartBoxH}" rx="8" fill="${escapeXml(palette.subcardBg)}"/>`,
  );

  const histItems = model.history.items;
  const rate = model.exchangeRate > 0 ? model.exchangeRate : 1;
  const currSym = model.currencySymbol || '$';
  const cPadL = 48;
  const cPadR = 52;
  const cPadT = 16;
  const cPadB = 28;
  const plotX = chartBoxX + cPadL;
  const plotY = chartBoxY + cPadT;
  const plotW = chartBoxW - cPadL - cPadR;
  const plotH = Math.max(48, chartBoxH - cPadT - cPadB);
  const plotBottom = plotY + plotH;

  const tokVals = histItems.map((it) => Math.max(0, Number(it.totalTokens) || 0));
  const costVals = histItems.map((it) => Math.max(0, (Number(it.totalUsd) || 0) * rate));
  const rawMaxTok = tokVals.length ? Math.max(...tokVals) : 0;
  const rawMaxCost = costVals.length ? Math.max(...costVals) : 0;
  const niceTokMax = computeNiceAxisMax(rawMaxTok);
  const niceCostMax = computeNiceAxisMax(rawMaxCost);

  for (const frac of [0, 0.5, 1]) {
    const gy = Number((plotBottom - frac * plotH).toFixed(2));
    parts.push(
      `<line x1="${plotX}" y1="${gy}" x2="${plotX + plotW}" y2="${gy}" stroke="${escapeXml(frac === 0 ? palette.baseline : palette.gridLine)}" stroke-width="1"${frac === 0 ? '' : ' stroke-dasharray="2 3"'}/>`,
    );
    if (frac === 0 || niceTokMax > 0) {
      parts.push(
        `<text x="${plotX - 6}" y="${Number((gy + 3.5).toFixed(2))}" text-anchor="end" font-family="${escapeXml(monoStack)}" font-size="10.5" fill="${escapeXml(palette.textMuted)}">${escapeXml(formatAxisTokensTick(niceTokMax * frac))}</text>`,
      );
    }
    if (frac === 0 || niceCostMax > 0) {
      parts.push(
        `<text x="${plotX + plotW + 6}" y="${Number((gy + 3.5).toFixed(2))}" text-anchor="start" font-family="${escapeXml(monoStack)}" font-size="10.5" fill="${escapeXml(palette.costAccent)}">${escapeXml(formatAxisCostTick(niceCostMax * frac, currSym))}</text>`,
      );
    }
  }

  if (histItems.length > 0 && (rawMaxTok > 0 || rawMaxCost > 0)) {
    const slotW = plotW / histItems.length;
    const barW = Math.max(12, Math.min(34, Number((slotW * 0.54).toFixed(2))));
    const lineCoords: string[] = [];
    const dotNodes: string[] = [];
    for (let i = 0; i < histItems.length; i++) {
      const it = histItems[i];
      const tok = tokVals[i];
      const cost = costVals[i];
      const cx = Number((plotX + (i + 0.5) * slotW).toFixed(2));
      const bx = Number((cx - barW / 2).toFixed(2));
      let bh = 0;
      let by = plotBottom;
      if (tok > 0 && niceTokMax > 0) {
        bh = Number(Math.max(3, Math.min(plotH, (tok / niceTokMax) * plotH)).toFixed(2));
        by = Number((plotBottom - bh).toFixed(2));
      }
      parts.push(
        `<rect x="${bx}" y="${by}" width="${barW}" height="${bh}" rx="3" fill="${escapeXml(palette.accent)}" fill-opacity="${it.isCurrent ? '0.68' : '0.35'}"/>`,
      );
      const cy =
        niceCostMax > 0
          ? Number((plotBottom - Math.max(0, Math.min(plotH, (cost / niceCostMax) * plotH))).toFixed(2))
          : plotBottom;
      lineCoords.push(`${i === 0 ? 'M' : 'L'}${cx} ${cy}`);
      dotNodes.push(
        `<circle cx="${cx}" cy="${cy}" r="${it.isCurrent ? '3.8' : '3'}" fill="${escapeXml(it.isCurrent ? palette.costAccent : palette.dotFill)}" stroke="${escapeXml(palette.costAccent)}" stroke-width="1.8"/>`,
      );
      const showX = histItems.length <= 8 || i % 2 === 1 || i === histItems.length - 1;
      if (showX) {
        const axisText = formatAxisBucketLabel(it);
        parts.push(
          `<text x="${cx}" y="${chartBoxY + chartBoxH - 9}" text-anchor="middle" font-family="${escapeXml(monoStack)}" font-size="10.5" fill="${escapeXml(it.isCurrent ? palette.textPrimary : palette.textMuted)}" font-weight="${it.isCurrent ? '600' : '400'}">${escapeXml(axisText)}</text>`,
        );
      }
    }
    if (lineCoords.length > 0) {
      parts.push(
        `<path d="${lineCoords.join(' ')}" fill="none" stroke="${escapeXml(palette.costAccent)}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`,
      );
    }
    parts.push(...dotNodes);
  } else {
    parts.push(
      `<text x="${plotX + plotW / 2}" y="${plotY + plotH / 2}" text-anchor="middle" font-family="${escapeXml(fontStack)}" font-size="12" fill="${escapeXml(palette.textMuted)}">${escapeXml(model.history.emptyText)}</text>`,
    );
  }

  if (hasHeatmap && model.heatmap) {
    parts.push(
      `<rect x="${rightX}" y="${cursorY}" width="${rightW}" height="${trendHeatH}" rx="10" fill="${escapeXml(palette.cardBg)}" stroke="${escapeXml(palette.cardBorder)}" stroke-width="1"/>`,
      `<text x="${rightX + 12}" y="${cursorY + 23}" font-family="${escapeXml(fontStack)}" font-size="13" font-weight="600" fill="${escapeXml(palette.textPrimary)}">${escapeXml(model.heatmap.title)}</text>`,
    );

    const moreX = rightX + rightW - 12;
    const swatchesStartX = moreX - estimateTextWidth(model.heatmap.moreLabel, 11) - 6 - 5 * 12;
    parts.push(
      `<text x="${swatchesStartX - 5}" y="${cursorY + 22}" text-anchor="end" font-family="${escapeXml(fontStack)}" font-size="11" fill="${escapeXml(palette.textMuted)}">${escapeXml(model.heatmap.lessLabel)}</text>`,
    );
    for (let lvl = 0; lvl < 5; lvl++) {
      parts.push(
        `<rect x="${swatchesStartX + lvl * 12}" y="${cursorY + 13}" width="9.5" height="9.5" rx="2" fill="${escapeXml(heatLevels[lvl])}"/>`,
      );
    }
    parts.push(
      `<text x="${moreX}" y="${cursorY + 22}" text-anchor="end" font-family="${escapeXml(fontStack)}" font-size="11" fill="${escapeXml(palette.textMuted)}">${escapeXml(model.heatmap.moreLabel)}</text>`,
    );

    const hmBoxX = rightX + 12;
    const hmBoxY = cursorY + 36;
    const hmBoxW = rightW - 24;
    const hmBoxH = trendHeatH - 68;
    parts.push(
      `<rect x="${hmBoxX}" y="${hmBoxY}" width="${hmBoxW}" height="${hmBoxH}" rx="8" fill="${escapeXml(palette.subcardBg)}"/>`,
    );

    const cols = Math.max(1, Math.ceil(model.heatmap.days.length / 7));
    const srcW = cols * 12 - 2;
    const srcH = 7 * 12 - 2;
    const availW = hmBoxW - 16;
    const availH = hmBoxH - 18;
    const scale = Math.min(availW / srcW, availH / srcH);
    const drawW = srcW * scale;
    const drawH = srcH * scale;
    const ox = hmBoxX + (hmBoxW - drawW) / 2;
    const oy = hmBoxY + (hmBoxH - drawH) / 2;
    const cellNodes: string[] = [];
    for (let idx = 0; idx < model.heatmap.days.length; idx++) {
      const day = model.heatmap.days[idx];
      const col = Math.floor(idx / 7);
      const row = idx % 7;
      const rx = Number((ox + col * 12 * scale).toFixed(2));
      const ry = Number((oy + row * 12 * scale).toFixed(2));
      const rw = Number(Math.max(1.5, 10 * scale).toFixed(2));
      const rh = Number(Math.max(1.5, 10 * scale).toFixed(2));
      const fill = heatLevels[Math.max(0, Math.min(4, day.level || 0))];
      cellNodes.push(`<rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" rx="1.2" fill="${escapeXml(fill)}"/>`);
    }
    parts.push(cellNodes.join(''));

    parts.push(
      `<text x="${rightX + 12}" y="${cursorY + trendHeatH - 12}" font-family="${escapeXml(fontStack)}" font-size="11.5" fill="${escapeXml(palette.textMuted)}">${escapeXml(model.heatmap.summaryLeft)}</text>`,
      `<text x="${rightX + rightW - 12}" y="${cursorY + trendHeatH - 12}" text-anchor="end" font-family="${escapeXml(monoStack)}" font-size="11.5" fill="${escapeXml(palette.textMuted)}">${escapeXml(model.heatmap.summaryRight)}</text>`,
    );
  }
  cursorY += trendHeatH + 9;

  // 5. Full-width 2-column Model Breakdown
  const footerReservedH = 38;
  const modCardH = Math.max(118, H - cursorY - footerReservedH);
  parts.push(
    `<rect x="${padX}" y="${cursorY}" width="${innerW}" height="${modCardH}" rx="10" fill="${escapeXml(palette.cardBg)}" stroke="${escapeXml(palette.cardBorder)}" stroke-width="1"/>`,
    `<text x="${padX + 12}" y="${cursorY + 23}" font-family="${escapeXml(fontStack)}" font-size="13" font-weight="600" fill="${escapeXml(palette.textPrimary)}">${escapeXml(model.modelBreakdownTitle)}</text>`,
  );

  const models = model.models.slice(0, 7);
  if (models.length > 0) {
    const colGapMod = 20;
    const modColW = (innerW - 24 - colGapMod) / 2;
    const rowsCount = Math.ceil(models.length / 2);
    const startY = cursorY + 44;
    const availModH = modCardH - 50;
    const rowStep = Math.min(31, Math.max(24, Math.floor(availModH / Math.max(1, rowsCount))));
    for (let i = 0; i < models.length; i++) {
      const m = models[i];
      const col = i % 2;
      const row = Math.floor(i / 2);
      const mx = padX + 12 + col * (modColW + colGapMod);
      const my = startY + row * rowStep;
      const pct = Math.max(0, Math.min(100, Number(m.pct) || 0));
      const fillW = Math.max(pct > 0 ? 4 : 0, Number(((modColW * pct) / 100).toFixed(2)));
      parts.push(
        `<text x="${mx}" y="${my}" font-family="${escapeXml(fontStack)}" font-size="12" font-weight="500" fill="${escapeXml(palette.textSecondary)}">${escapeXml(truncateText(m.name, 34))}</text>`,
        `<text x="${mx + modColW}" y="${my}" text-anchor="end" font-family="${escapeXml(monoStack)}" font-size="12" fill="${escapeXml(palette.textMuted)}">${escapeXml(m.statText)}</text>`,
        `<rect x="${mx}" y="${my + 6}" width="${modColW}" height="5.5" rx="2.75" fill="${escapeXml(palette.subcardBg)}"/>`,
        `<rect x="${mx}" y="${my + 6}" width="${fillW}" height="5.5" rx="2.75" fill="${escapeXml(palette.accent)}"/>`,
      );
    }
  } else {
    parts.push(
      `<text x="${padX + innerW / 2}" y="${cursorY + modCardH / 2 + 6}" text-anchor="middle" font-family="${escapeXml(fontStack)}" font-size="12" fill="${escapeXml(palette.textMuted)}">${escapeXml(model.modelEmptyText)}</text>`,
    );
  }

  // 6. Footer watermark
  const footY = H - 14;
  parts.push(
    `<line x1="${padX}" y1="${H - 31}" x2="${W - padX}" y2="${H - 31}" stroke="${escapeXml(palette.cardBorder)}" stroke-width="1"/>`,
    `<text x="${padX}" y="${footY}" font-family="${escapeXml(fontStack)}" font-size="11.5" font-weight="500" fill="${escapeXml(palette.textMuted)}">Agy-Daddy · Antigravity Usage &amp; Billing</text>`,
    `<text x="${W - padX}" y="${footY}" text-anchor="end" font-family="${escapeXml(monoStack)}" font-size="11.5" fill="${escapeXml(palette.textMuted)}">${escapeXml(model.generatedAt)}</text>`,
  );

  return `<svg xmlns="http://www.w3.org/2000/svg" class="agy-share-card-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" data-theme="${palette.mode}" data-color-scheme="${escapeXml(palette.id)}" data-period="${escapeXml(model.periodKey || 'allTime')}" role="img" aria-label="${escapeXml(titleText)}">${parts.join('')}</svg>`;
}

export interface RenderedShareAsset {
  format: 'png' | 'svg';
  extension: 'png' | 'svg';
  mimeType: string;
  dataUrl: string;
  blob: Blob | null;
  svg: string;
}

function encodeSvgDataUrl(svgString: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(String(svgString || ''))}`;
}

function loadImageFromUrl(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (typeof Image !== 'function') {
      reject(new Error('Image API unavailable'));
      return;
    }
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode SVG image'));
    img.src = url;
  });
}

export async function renderUsageShareCardPng(
  svgString: string,
  options?: { width?: number; height?: number; scale?: number },
): Promise<RenderedShareAsset> {
  const width = options?.width && options.width > 0 ? options.width : SHARE_CARD_WIDTH;
  const height = options?.height && options.height > 0 ? options.height : SHARE_CARD_HEIGHT;
  const scale = options?.scale && options.scale > 0 ? options.scale : 2;
  const svgDataUrl = encodeSvgDataUrl(svgString);
  const svgFallback = (): RenderedShareAsset => ({
    format: 'svg',
    extension: 'svg',
    mimeType: 'image/svg+xml',
    dataUrl: svgDataUrl,
    blob: typeof Blob === 'function' ? new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' }) : null,
    svg: svgString,
  });

  if (typeof document === 'undefined' || typeof Image !== 'function') {
    return svgFallback();
  }

  let canvas: HTMLCanvasElement | null = null;
  let ctx2d: CanvasRenderingContext2D | null = null;
  try {
    canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    ctx2d = canvas.getContext('2d');
  } catch {
    return svgFallback();
  }

  if (!canvas || !ctx2d || typeof ctx2d.drawImage !== 'function') {
    return svgFallback();
  }

  let blobUrl: string | null = null;
  try {
    let img: HTMLImageElement | null = null;
    if (typeof Blob === 'function' && typeof URL?.createObjectURL === 'function') {
      const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
      blobUrl = URL.createObjectURL(svgBlob);
      try {
        img = await loadImageFromUrl(blobUrl);
      } catch {
        img = null;
      }
    }
    if (!img) {
      img = await loadImageFromUrl(svgDataUrl);
    }

    ctx2d.clearRect(0, 0, canvas.width, canvas.height);
    ctx2d.save();
    ctx2d.scale(scale, scale);
    ctx2d.drawImage(img, 0, 0, width, height);
    ctx2d.restore();

    const pngBlob = await new Promise<Blob | null>((resolve) => {
      if (typeof canvas?.toBlob === 'function') {
        try {
          canvas.toBlob((b) => resolve(b || null), 'image/png');
          return;
        } catch {
          // Fall through
        }
      }
      resolve(null);
    });

    let pngDataUrl = '';
    try {
      if (typeof canvas.toDataURL === 'function') {
        pngDataUrl = canvas.toDataURL('image/png');
      }
    } catch {
      pngDataUrl = '';
    }

    if (pngDataUrl || pngBlob) {
      return {
        format: 'png',
        extension: 'png',
        mimeType: 'image/png',
        dataUrl: pngDataUrl || svgDataUrl,
        blob: pngBlob,
        svg: svgString,
      };
    }
  } catch {
    // Fall back to SVG when canvas export is blocked (e.g. jsdom)
  } finally {
    if (blobUrl && typeof URL?.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  return svgFallback();
}

export function triggerUsageShareDownload(params: {
  blob?: Blob | null;
  dataUrl?: string;
  filename: string;
}): boolean {
  if (typeof document === 'undefined') return false;
  let href = params.dataUrl || '';
  let revokeUrl: string | null = null;
  if (params.blob && typeof URL?.createObjectURL === 'function') {
    try {
      href = URL.createObjectURL(params.blob);
      revokeUrl = href;
    } catch {
      // Fallback to dataUrl
    }
  }
  if (!href) return false;

  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = params.filename || 'agy-usage-share.png';
  anchor.style.display = 'none';
  const mountParent = document.body || document.documentElement;
  mountParent?.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    if (revokeUrl && typeof URL?.revokeObjectURL === 'function') {
      window.setTimeout(() => {
        try {
          URL.revokeObjectURL(revokeUrl!);
        } catch {
          // Ignore cleanup errors
        }
      }, 1500);
    }
  }
  return true;
}

export async function copyUsagePngToClipboard(blob: Blob | null): Promise<boolean> {
  if (
    !blob ||
    typeof navigator === 'undefined' ||
    typeof navigator.clipboard?.write !== 'function' ||
    typeof ClipboardItem !== 'function'
  ) {
    return false;
  }
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch {
    return false;
  }
}
