import { useRef, useState, type RefObject } from 'react';
import { useI18n, type TranslateFn } from '../i18n';
import type { QuotaAlertItem, TopbarPanelSlot } from '../types';
import {
  buildUsageSchemeInlineStyle,
  buildUsageShareFilename,
  computeNiceAxisMax,
  copyUsagePngToClipboard,
  formatAxisBucketLabel,
  formatAxisCostTick,
  formatAxisTokensTick,
  formatShareTimestamp,
  getUsageSchemeI18nKey,
  normalizeUsageColorScheme,
  renderUsageShareCardPng,
  renderUsageShareCardSvg,
  resolveLiveUsagePalette,
  triggerUsageShareDownload,
  type RenderedShareAsset,
  type UsageShareHistoryItem,
  type UsageShareModel,
} from './usageShareHelpers';
import styles from './TopbarPopover.module.css';

export type TopbarPopoverKind = 'context' | 'usage' | 'quota';

export interface TopbarPopoverProps {
  kind: TopbarPopoverKind;
  slot?: TopbarPanelSlot;
  quotaAlerts?: QuotaAlertItem[];
  onDismissQuotaAlert?: (alertId: string) => void;
  loading?: boolean;
  anchorLeft?: number;
  placement?: 'bottom' | 'top';
  onRefresh?: () => void;
  onRunCompact?: () => void;
  onOpenSettings?: (pluginId: string) => void;
  onClose: () => void;
}

type UsagePeriodKey = 'today' | 'currentCycle' | 'week' | 'month' | 'year' | 'allTime';
type HistoryDimKey = 'daily' | 'cycle' | 'weekly' | 'monthly';

const PLUGIN_IDS: Record<TopbarPopoverKind, string> = {
  context: 'agy-daddy.context',
  usage: 'agy-daddy.usage',
  quota: 'agy-daddy.quota',
};

const VALID_USAGE_PERIODS: readonly UsagePeriodKey[] = [
  'today',
  'currentCycle',
  'week',
  'month',
  'year',
  'allTime',
];

function asNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function asRecord(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

function formatCompactTokens(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '--';
  const num = Math.max(0, val);
  if (num >= 1_000_000_000) return `${(num / 1_000_000_000).toFixed(2).replace(/\.?0+$/, '')}B`;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(Math.round(num));
}

function formatCost(val: number | null | undefined, currencySymbol = '$'): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '--';
  const abs = Math.abs(val);
  const digits = abs > 0 && abs < 1 ? 3 : 2;
  const sign = val < 0 && Number(abs.toFixed(digits)) > 0 ? '-' : '';
  return `${sign}${currencySymbol}${abs.toFixed(digits)}`;
}

function getSemaphoreTone(fraction: number | null): 'ok' | 'warn' | 'danger' {
  if (fraction === null) return 'ok';
  if (fraction <= 0.15) return 'danger';
  if (fraction <= 0.35) return 'warn';
  return 'ok';
}

function normalizeUsagePeriod(val: unknown): UsagePeriodKey {
  const s = String(val || '').trim();
  if ((VALID_USAGE_PERIODS as readonly string[]).includes(s)) {
    return s as UsagePeriodKey;
  }
  if (s === 'cycle') return 'currentCycle';
  if (s === 'days7' || s === 'last7Days') return 'week';
  if (s === 'days30' || s === 'last30Days') return 'month';
  if (s === 'total') return 'allTime';
  return 'allTime';
}

function mapPeriodToHistoryDim(period: UsagePeriodKey, fallback: HistoryDimKey = 'daily'): HistoryDimKey {
  if (period === 'today') return 'daily';
  if (period === 'currentCycle') return 'cycle';
  if (period === 'week') return 'weekly';
  if (period === 'month' || period === 'year') return 'monthly';
  return fallback;
}

function formatResetDisplay(
  bucket: Record<string, unknown> | null,
  t: TranslateFn,
): string | null {
  if (!bucket) return null;
  const countdown =
    typeof bucket.countdownText === 'string' && bucket.countdownText
      ? bucket.countdownText
      : typeof bucket.resetIn === 'string' && bucket.resetIn
        ? bucket.resetIn
        : null;
  if (countdown) return t('popover.resetTime', { time: countdown });

  const resetIso =
    typeof bucket.resetTime === 'string' && bucket.resetTime
      ? bucket.resetTime
      : typeof bucket.resetTimeIso === 'string' && bucket.resetTimeIso
        ? bucket.resetTimeIso
        : null;
  if (resetIso) {
    const ms = Date.parse(resetIso);
    if (Number.isFinite(ms)) {
      const diffMs = ms - Date.now();
      if (diffMs <= 0) {
        return t('popover.resetTime', { time: '0m' });
      }
      const totalMin = Math.ceil(diffMs / 60_000);
      const days = Math.floor(totalMin / 1440);
      const hours = Math.floor((totalMin % 1440) / 60);
      const mins = totalMin % 60;
      const formatted =
        days > 0 ? `${days}d ${hours}h` : hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
      return t('popover.resetTime', { time: formatted });
    }
    return t('popover.resetTime', { time: resetIso });
  }

  const resetText =
    typeof bucket.resetTimeText === 'string' && bucket.resetTimeText ? bucket.resetTimeText : null;
  return resetText ? t('popover.resetTime', { time: resetText }) : null;
}

const GROUP_COLORS = [
  'var(--accent)',
  'var(--status-info)',
  'var(--status-success)',
  'var(--status-warning)',
  'var(--text-muted)',
];

function ContextPopoverBody({
  data,
  available,
  onRunCompact,
  t,
}: {
  data: Record<string, unknown>;
  available: boolean;
  onRunCompact?: () => void;
  t: TranslateFn;
}) {
  const used = asNumber(data.used ?? data.usedTokens);
  const budget = asNumber(data.budget ?? data.limit);
  let percent = asNumber(data.percent ?? data.pct);
  if (percent === null && used !== null && budget !== null && budget > 0) {
    percent = Math.round((used / budget) * 100);
  }
  const hasExplicitNoSession = data.hasSession === false && used === null && percent === null;

  if ((!available && used === null && percent === null) || hasExplicitNoSession) {
    return (
      <div className={styles.emptyState} data-testid="popover-empty-context">
        {t('popover.noData')}
      </div>
    );
  }

  const warnTokens = asNumber(data.warnThresholdTokens) ?? 240_000;
  const cliffTokens = asNumber(data.cliffThresholdTokens) ?? 328_000;

  const sessionUsage = asRecord(data.sessionUsage);
  const inputTokens = asNumber(data.inputTokens ?? sessionUsage?.inputTokens);
  const cachedTokens = asNumber(data.cachedTokens ?? sessionUsage?.cachedTokens);
  const outputTokens = asNumber(data.outputTokens ?? sessionUsage?.outputTokens);
  const sessionTotal = asNumber(sessionUsage?.totalTokens) ?? used;
  const sessionOutput = asNumber(sessionUsage?.outputTokens) ?? outputTokens;
  const sessionCached = asNumber(sessionUsage?.cachedTokens) ?? cachedTokens;
  const sessionNewInput = asNumber(sessionUsage?.inputTokens) ?? inputTokens;
  const callsCount = asNumber(sessionUsage?.callsCount ?? data.callsCount);
  const thinkingTokens = asNumber(sessionUsage?.thinkingTokens);
  const responseTokens = asNumber(sessionUsage?.responseTokens) ?? sessionOutput;

  let cacheHitRate = asNumber(data.cacheHitRate);
  if (cacheHitRate === null && inputTokens !== null && inputTokens > 0 && cachedTokens !== null) {
    cacheHitRate = Math.round((cachedTokens / inputTokens) * 100);
  }

  const speedObj = asRecord(data.speed);
  const speedTps = asNumber(speedObj?.tps ?? data.speed ?? data.tokPerSec);
  const streamTps = asNumber(speedObj?.streamingTps);
  const ttft = asNumber(speedObj?.ttft);
  const avgTps = asNumber(sessionUsage?.avgTps);
  const stepOutputTokens = asNumber(speedObj?.outputTokens) ?? outputTokens;
  const stepDuration = asNumber(speedObj?.duration);
  const speedMeasured = speedTps !== null && speedTps > 0;

  const clampedPct = Math.max(0, Math.min(100, percent ?? 0));
  const remainPct =
    asNumber(data.remainPercent) ?? (percent !== null ? Math.max(0, 100 - Math.round(percent)) : null);
  const risk = String(data.cacheCliffRisk || '');
  const isDanger =
    risk === 'critical' ||
    data.cacheDropDetected === true ||
    clampedPct >= 90 ||
    (used !== null && used >= cliffTokens);
  const isWarn =
    !isDanger &&
    (risk === 'warn' || clampedPct >= 75 || (used !== null && used >= warnTokens));

  const warnPct =
    budget !== null && budget > 0 ? Math.min(98, Math.max(2, (warnTokens / budget) * 100)) : null;
  const cliffPct =
    budget !== null && budget > 0 ? Math.min(98, Math.max(2, (cliffTokens / budget) * 100)) : null;

  const refCostRec = asRecord(data.referenceCost ?? sessionUsage?.referenceCost);
  const refCostNum = asNumber(data.referenceCost ?? sessionUsage?.referenceCost);
  const refCostHasCost = Boolean(
    refCostRec ? refCostRec.hasCost !== false && (refCostRec.displayText || asNumber(refCostRec.amount) !== null) : refCostNum !== null,
  );
  const refCostDisplay = refCostRec?.displayText
    ? String(refCostRec.displayText)
    : refCostNum !== null
      ? formatCost(refCostNum)
      : '--';
  const refCostCurrency = String(refCostRec?.currency || 'USD');
  const refCostUnpriced = Boolean(refCostRec?.unpriced);

  const rawGroups = asRecord(data.groups);
  const groupLabels: Record<string, string> = {
    system: t('popover.groupSystem'),
    user: t('popover.groupUser'),
    assistant: t('popover.groupAssistant'),
    tool: t('popover.groupTool'),
    thinking: t('popover.groupThinking'),
  };
  const groupKeys = ['system', 'user', 'assistant', 'tool', 'tools', 'thinking', 'summaries'];
  const groups: Array<{ key: string; label: string; tokens: number }> = [];
  if (rawGroups) {
    const seen = new Set<string>();
    for (const k of groupKeys) {
      const normalizedKey = k === 'tools' ? 'tool' : k === 'summaries' ? 'thinking' : k;
      if (seen.has(normalizedKey)) continue;
      const rawVal = rawGroups[k];
      if (rawVal === undefined) continue;
      const rec = asRecord(rawVal);
      const tok = asNumber(rec ? rec.tokens ?? rec.high ?? rec.low : rawVal);
      if (tok !== null && tok > 0) {
        seen.add(normalizedKey);
        groups.push({ key: normalizedKey, label: groupLabels[normalizedKey] || normalizedKey, tokens: tok });
      }
    }
    groups.sort((a, b) => b.tokens - a.tokens);
  }
  const groupsTotal = groups.reduce((acc, g) => acc + g.tokens, 0) || 1;

  const alertsRaw = Array.isArray(data.alerts) ? data.alerts : [];
  const alerts = alertsRaw
    .map((item) => {
      if (typeof item === 'string') return { level: 'warn', message: item };
      const rec = asRecord(item);
      if (!rec) return null;
      const msg = String(rec.message || rec.text || '').trim();
      if (!msg) return null;
      return { level: String(rec.level || 'warn'), message: msg };
    })
    .filter((item): item is { level: string; message: string } => item !== null);

  return (
    <>
      {/* 1. Context Window */}
      <div className={styles.ctxCard} data-testid="context-window-section">
        <div className={styles.sectionHead}>
          <span className={styles.sectionTitle}>{t('popover.contextWindowTitle')}</span>
          <span className={styles.sectionMeta}>
            {t('popover.contextThresholds', {
              warn: formatCompactTokens(warnTokens),
              cliff: formatCompactTokens(cliffTokens),
            })}
          </span>
        </div>

        <div className={styles.heroRow}>
          <div className={styles.heroValue}>
            <span data-testid="context-used-value">{formatCompactTokens(used)}</span>
            <span className={styles.heroBudget}>/ {formatCompactTokens(budget)}</span>
          </div>
          <span
            className={`${styles.heroPct} ${isDanger ? styles.toneDanger : isWarn ? styles.toneWarn : ''}`}
          >
            {percent !== null ? `${Math.round(percent)}%` : '--'}
          </span>
        </div>

        <div className={styles.progressTrack} data-testid="context-progress-track">
          <div
            className={`${styles.progressFill} ${isDanger ? styles.fillDanger : isWarn ? styles.fillWarn : ''}`}
            style={{ width: `${clampedPct}%` }}
          />
          {warnPct !== null && (
            <span
              className={styles.markerTick}
              style={{ left: `${warnPct.toFixed(1)}%` }}
              title={t('popover.warnMarker')}
              data-testid="context-warn-marker"
            />
          )}
          {cliffPct !== null && (
            <span
              className={`${styles.markerTick} ${styles.markerTickCliff}`}
              style={{ left: `${cliffPct.toFixed(1)}%` }}
              title={t('popover.cliffMarker')}
              data-testid="context-cliff-marker"
            />
          )}
        </div>

        <div className={styles.subline}>
          <span>{t('popover.contextRemain', { pct: remainPct !== null ? Math.round(remainPct) : '--' })}</span>
          <span>
            {t('popover.contextCacheSub', {
              rate: cacheHitRate !== null ? Math.round(cacheHitRate) : 0,
              cached: formatCompactTokens(cachedTokens),
              input: formatCompactTokens(inputTokens),
            })}
          </span>
        </div>

        {(alerts.length > 0 || onRunCompact) && (
          <div className={styles.alertsList}>
            {alerts.map((al, idx) => (
              <div
                key={`${al.level}-${idx}`}
                className={`${styles.alertRow} ${al.level === 'danger' ? styles.alertDanger : styles.alertWarn}`}
              >
                <span>{al.message}</span>
              </div>
            ))}
            {onRunCompact && (
              <div className={styles.compactRow}>
                <button
                  type="button"
                  className={styles.compactBtn}
                  onClick={onRunCompact}
                  data-testid="popover-run-compact-btn"
                >
                  {t('popover.runCompact')}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 2. Session Cumulative */}
      <div className={styles.ctxCard} data-testid="context-session-section">
        <div className={styles.sectionHead}>
          <span className={styles.sectionTitle}>{t('popover.contextSessionTitle')}</span>
          {callsCount !== null && (
            <span className={styles.sectionMeta}>
              {t('popover.contextCallsCount', { count: Math.round(callsCount) })}
            </span>
          )}
        </div>
        <div className={styles.metricsGrid4}>
          <div className={styles.metricCell}>
            <span className={styles.metricLabel}>{t('popover.contextTotalLabel')}</span>
            <span className={styles.metricValue}>{formatCompactTokens(sessionTotal)}</span>
          </div>
          <div className={styles.metricCell}>
            <span className={styles.metricLabel}>{t('popover.contextOutputLabel')}</span>
            <span className={styles.metricValue}>{formatCompactTokens(sessionOutput)}</span>
          </div>
          <div className={styles.metricCell}>
            <span className={styles.metricLabel}>{t('popover.contextCacheReadLabel')}</span>
            <span className={styles.metricValue}>{formatCompactTokens(sessionCached)}</span>
          </div>
          <div className={styles.metricCell}>
            <span className={styles.metricLabel}>{t('popover.contextNewInputLabel')}</span>
            <span className={styles.metricValue}>{formatCompactTokens(sessionNewInput)}</span>
          </div>
        </div>
        <div className={styles.subline}>
          <span>
            {t('popover.contextThinkingSub', {
              thinking: formatCompactTokens(thinkingTokens ?? 0),
              reply: formatCompactTokens(responseTokens ?? 0),
            })}
          </span>
          <span>{t('popover.contextIndependentNote')}</span>
        </div>
        {(refCostHasCost || refCostUnpriced) && (
          <div className={styles.costRow}>
            <span className={styles.costLabelWrap}>
              <span>{t('popover.contextRefCost')}</span>
              <span className={styles.costNote}>
                {refCostHasCost
                  ? t('popover.contextRefCostNote', { currency: refCostCurrency })
                  : t('popover.contextRefCostUnpriced')}
              </span>
            </span>
            <span className={styles.costVal}>{refCostHasCost ? refCostDisplay : '--'}</span>
          </div>
        )}
      </div>

      {/* 3. Generation Speed */}
      <div className={styles.ctxCard} data-testid="context-speed-section">
        <div className={styles.sectionHead}>
          <span className={styles.sectionTitle}>{t('popover.contextSpeedTitle')}</span>
          <span className={`${styles.badge} ${speedMeasured ? styles.badgeOk : styles.badgeMuted}`}>
            {speedMeasured ? t('popover.contextSpeedMeasured') : t('popover.contextSpeedPending')}
          </span>
        </div>
        <div className={styles.metricsGrid4}>
          <div className={styles.metricCell}>
            <span className={styles.metricLabel}>{t('popover.contextSpeedTotal')}</span>
            <span className={styles.metricValue}>
              {speedTps !== null && speedTps > 0 ? `${Math.round(speedTps)} t/s` : '--'}
            </span>
          </div>
          <div className={styles.metricCell}>
            <span className={styles.metricLabel}>{t('popover.contextSpeedStream')}</span>
            <span className={styles.metricValue}>
              {streamTps !== null && streamTps > 0 ? `${Math.round(streamTps)} t/s` : '--'}
            </span>
          </div>
          <div className={styles.metricCell}>
            <span className={styles.metricLabel}>{t('popover.contextSpeedTtft')}</span>
            <span className={styles.metricValue}>
              {ttft !== null ? `${Number(ttft.toFixed(2))}s` : '--'}
            </span>
          </div>
          <div className={styles.metricCell}>
            <span className={styles.metricLabel}>{t('popover.contextSpeedAvg')}</span>
            <span className={styles.metricValue}>
              {avgTps !== null && avgTps > 0 ? `${Math.round(avgTps)} t/s` : '--'}
            </span>
          </div>
        </div>
        {(stepOutputTokens !== null || stepDuration !== null) && (
          <div className={styles.subline}>
            <span>
              {t('popover.contextStepSub', {
                out: formatCompactTokens(stepOutputTokens),
                dur: stepDuration !== null ? Number(stepDuration.toFixed(1)) : '--',
              })}
            </span>
          </div>
        )}
      </div>

      {/* 4. Context Breakdown */}
      {groups.length > 0 && (
        <div className={styles.ctxCard} data-testid="context-groups-section">
          <div className={styles.sectionHead}>
            <span className={styles.sectionTitle}>{t('popover.categories')}</span>
          </div>
          <div className={styles.segTrack}>
            {groups.map((g, idx) => (
              <div
                key={g.key}
                style={{
                  width: `${Math.max(2, (g.tokens / groupsTotal) * 100).toFixed(1)}%`,
                  background: GROUP_COLORS[idx % GROUP_COLORS.length],
                }}
                title={`${g.label}: ${formatCompactTokens(g.tokens)}`}
              />
            ))}
          </div>
          <div className={styles.segLegend}>
            {groups.map((g, idx) => (
              <span key={g.key} className={styles.segLegendItem}>
                <span
                  className={styles.segDot}
                  style={{ background: GROUP_COLORS[idx % GROUP_COLORS.length] }}
                />
                <span>
                  {g.label} {formatCompactTokens(g.tokens)}
                </span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* 5. Collapsible Metric Guide */}
      <details className={styles.ctxHelp} data-testid="context-metric-guide">
        <summary>{t('popover.contextHelpTitle')}</summary>
        <ul className={styles.ctxHelpList}>
          <li>{t('popover.contextHelpWindow')}</li>
          <li>{t('popover.contextHelpSession')}</li>
          <li>{t('popover.contextHelpCost')}</li>
          <li>{t('popover.contextHelpSpeed')}</li>
        </ul>
      </details>
    </>
  );
}

interface NormalizedPeriodBucket {
  key: UsagePeriodKey;
  testId: string;
  label: string;
  fullLabel: string;
  cost: number | null;
  tokens: number | null;
  callsCount: number | null;
  cachedTokens: number | null;
  cacheHitRate: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  byModel: Record<string, unknown> | null;
}

function UsagePopoverBody({
  data,
  settings,
  available,
  panelRef,
  t,
}: {
  data: Record<string, unknown>;
  settings?: Record<string, unknown>;
  available: boolean;
  panelRef: RefObject<HTMLDivElement | null>;
  t: TranslateFn;
}) {
  const periods = asRecord(data.periods);
  const initialPeriod = normalizeUsagePeriod(settings?.activePeriod ?? data.activePeriod ?? 'allTime');
  const [activePeriod, setActivePeriod] = useState<UsagePeriodKey>(initialPeriod);
  const [historyDim, setHistoryDim] = useState<HistoryDimKey>(() => mapPeriodToHistoryDim(initialPeriod, 'daily'));
  const [hoveredHistoryIdx, setHoveredHistoryIdx] = useState<number | null>(null);
  const [pinnedHistoryIdx, setPinnedHistoryIdx] = useState<number | null>(null);

  const defaultCurrency: 'USD' | 'CNY' =
    settings?.currency === 'CNY' || data.currency === 'CNY' ? 'CNY' : 'USD';
  const [currencyOverride, setCurrencyOverride] = useState<'USD' | 'CNY' | null>(null);
  const activeCurrency = currencyOverride ?? defaultCurrency;
  const currencySymbol = activeCurrency === 'CNY' ? '¥' : '$';
  const baseExchangeRate = asNumber(data.exchangeRate) ?? (defaultCurrency === 'CNY' ? 7.2 : 1);
  const cnyRate = baseExchangeRate > 1 ? baseExchangeRate : 7.2;
  const displayMultiplier =
    activeCurrency === defaultCurrency
      ? 1
      : activeCurrency === 'CNY'
        ? cnyRate
        : 1 / cnyRate;
  const exchangeRate = baseExchangeRate;
  const usdToDisplayRate = activeCurrency === 'CNY' ? cnyRate : 1;

  const colorScheme = normalizeUsageColorScheme(settings?.colorScheme ?? data.colorScheme);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareLoading, setShareLoading] = useState(false);
  const [shareAsset, setShareAsset] = useState<RenderedShareAsset | null>(null);
  const [shareSchemeLabel, setShareSchemeLabel] = useState('');
  const [shareStatus, setShareStatus] = useState<{ text: string; tone: '' | 'warn' } | null>(null);
  const shareSeqRef = useRef(0);

  const resolveBucket = (
    key: UsagePeriodKey,
    testId: string,
    label: string,
    fullLabel: string,
    periodKeys: string[],
    costKeys: string[],
    tokenKeys: string[],
    allowTopLevelFallback = false,
  ): NormalizedPeriodBucket => {
    let bucket: Record<string, unknown> | null = null;
    if (periods) {
      for (const pk of periodKeys) {
        const candidate = asRecord(periods[pk]);
        if (candidate) {
          bucket = candidate;
          break;
        }
      }
    }
    let cost = bucket
      ? asNumber(bucket.totalDisplayCost ?? bucket.totalUsd ?? bucket.costUSD ?? bucket.cost)
      : null;
    if (cost !== null && bucket && bucket.totalDisplayCost === undefined && exchangeRate !== 1) {
      cost = cost * exchangeRate;
    }
    if (cost === null) {
      for (const ck of costKeys) {
        const v = asNumber(data[ck]);
        if (v !== null) {
          cost = v;
          break;
        }
      }
    }

    let tokens = bucket ? asNumber(bucket.totalTokens ?? bucket.tokens) : null;
    if (tokens === null) {
      for (const tk of tokenKeys) {
        const v = asNumber(data[tk]);
        if (v !== null) {
          tokens = v;
          break;
        }
      }
    }
    if (allowTopLevelFallback) {
      if (cost === null) cost = asNumber(data.totalCost ?? data.totalUsd ?? data.costUsd ?? data.cost);
      if (tokens === null) tokens = asNumber(data.totalTokens ?? data.tokens);
    }

    const callsCount = bucket
      ? asNumber(bucket.callsCount ?? bucket.calls)
      : allowTopLevelFallback
        ? asNumber(data.callsCount ?? data.callCount ?? data.calls)
        : null;
    const cachedTokens = bucket ? asNumber(bucket.cachedTokens ?? bucket.cacheReadTokens) : null;
    const inputTokens = bucket ? asNumber(bucket.inputTokens) : null;
    const outputTokens = bucket ? asNumber(bucket.outputTokens) : null;
    let cacheHitRate = bucket ? asNumber(bucket.cacheHitRate) : null;
    if (cacheHitRate === null && cachedTokens !== null && tokens !== null && tokens > 0) {
      cacheHitRate = Math.round((cachedTokens / Math.max(1, inputTokens ?? tokens)) * 100);
    }

    return {
      key,
      testId,
      label,
      fullLabel,
      cost,
      tokens,
      callsCount,
      cachedTokens,
      cacheHitRate,
      inputTokens,
      outputTokens,
      byModel: asRecord(bucket?.byModel) || null,
    };
  };

  const todayStats = resolveBucket(
    'today',
    'usage-card-today',
    t('popover.usagePeriodToday'),
    t('popover.usagePeriodToday'),
    ['today'],
    ['todayCost'],
    ['todayTokens'],
  );
  const cycleStats = resolveBucket(
    'currentCycle',
    'usage-card-cycle',
    t('popover.usagePeriodCycle'),
    t('popover.usagePeriodCycleFull'),
    ['currentCycle', 'cycle'],
    ['cycleCost'],
    ['cycleTokens'],
  );
  const weekStats = resolveBucket(
    'week',
    'usage-card-days7',
    t('popover.usagePeriodWeek'),
    t('popover.usagePeriodWeek'),
    ['week', 'days7', 'last7Days', 'sevenDays'],
    ['days7Cost', 'weekCost'],
    ['days7Tokens', 'weekTokens'],
  );
  const monthStats = resolveBucket(
    'month',
    'usage-card-days30',
    t('popover.usagePeriodMonth'),
    t('popover.usagePeriodMonth'),
    ['month', 'days30', 'last30Days', 'thirtyDays'],
    ['days30Cost', 'monthCost'],
    ['days30Tokens', 'monthTokens'],
  );
  const yearStats = resolveBucket(
    'year',
    'usage-card-year',
    t('popover.usagePeriodYear'),
    t('popover.usagePeriodYear'),
    ['year', 'days365'],
    ['yearCost'],
    ['yearTokens'],
  );
  const allTimeStats = resolveBucket(
    'allTime',
    'usage-card-total',
    t('popover.usagePeriodAllTime'),
    t('popover.usagePeriodAllTime'),
    ['allTime', 'total'],
    ['totalCost', 'totalUsd', 'costUsd', 'cost'],
    ['totalTokens', 'tokens'],
    true,
  );

  const periodBuckets: NormalizedPeriodBucket[] = [
    todayStats,
    cycleStats,
    weekStats,
    monthStats,
    yearStats,
    allTimeStats,
  ];
  const hasAnyStats = periodBuckets.some((s) => s.cost !== null || s.tokens !== null);

  if (!available && !hasAnyStats) {
    return (
      <div className={styles.emptyState} data-testid="popover-empty-usage">
        {t('popover.noData')}
      </div>
    );
  }

  const activeBucket = periodBuckets.find((b) => b.key === activePeriod) || allTimeStats;
  const activeCostDisplay =
    activeBucket.cost !== null ? formatCost(activeBucket.cost * displayMultiplier, currencySymbol) : '--';
  const activeTokensDisplay = formatCompactTokens(activeBucket.tokens);
  const activeCallsDisplay =
    activeBucket.callsCount !== null
      ? t('popover.usageCallsUnit', { count: Math.round(activeBucket.callsCount) })
      : '--';
  const activeCachedDisplay = formatCompactTokens(activeBucket.cachedTokens);

  const handleSelectPeriod = (nextPeriod: UsagePeriodKey) => {
    setActivePeriod(nextPeriod);
    if (nextPeriod !== 'allTime') {
      setHistoryDim(mapPeriodToHistoryDim(nextPeriod, historyDim));
      setHoveredHistoryIdx(null);
      setPinnedHistoryIdx(null);
    }
  };

  // Plan & meta chips
  const planObj = asRecord(data.plan);
  const tierRaw = String(settings?.ultraSubTier || data.ultraSubTier || planObj?.ultraSubTier || planObj?.tier || '').trim();
  const planTierChip = tierRaw && tierRaw.toLowerCase() !== 'auto' ? tierRaw.toUpperCase() : null;
  const sourceScopeChip =
    settings && (settings.includeIdeUsage !== undefined || settings.includeCliUsage !== undefined)
      ? settings.includeIdeUsage !== false && settings.includeCliUsage !== false
        ? 'IDE + CLI'
        : settings.includeIdeUsage !== false
          ? 'IDE'
          : 'CLI'
      : null;
  const backfillRec = asRecord(data.backfillStatus);
  const sinceDateStr =
    typeof data.sinceDate === 'string' && data.sinceDate
      ? data.sinceDate
      : typeof backfillRec?.earliestDate === 'string' && backfillRec.earliestDate
        ? backfillRec.earliestDate
        : null;

  // Cycle / week range note
  const cycleWindow = asRecord(data.cycleWindow);
  let rangeNoteText: string | null = null;
  if (activePeriod === 'currentCycle') {
    if (cycleWindow && !cycleWindow.isFallback) {
      const winLabel =
        cycleWindow.windowKey === '5h'
          ? t('popover.usageFiveHourWindow')
          : t('popover.usageWeeklyWindow');
      rangeNoteText = cycleWindow.rangeText ? `${winLabel} · ${String(cycleWindow.rangeText)}` : winLabel;
    } else if (cycleWindow?.rangeText) {
      rangeNoteText = `${t('popover.usageCycleFallback')} · ${String(cycleWindow.rangeText)}`;
    } else {
      rangeNoteText = t('popover.usageCycleFallback');
    }
  } else if (activePeriod === 'week') {
    rangeNoteText = t('popover.usageWeekHint');
  }

  // Model breakdown for active period (fallback to allTime/top-level byModel)
  const rawByModel = activeBucket.byModel ?? allTimeStats.byModel ?? asRecord(data.byModel);
  const modelRows: Array<{ name: string; tokens: number; cost: number | null }> = [];
  if (rawByModel) {
    for (const [name, val] of Object.entries(rawByModel)) {
      const rec = asRecord(val);
      const tok = asNumber(rec ? rec.tokens ?? rec.totalTokens : val) ?? 0;
      const c = rec ? asNumber(rec.totalDisplayCost ?? rec.costUSD ?? rec.cost ?? rec.totalUsd) : null;
      modelRows.push({
        name: name || t('popover.usageUnlabeledModel'),
        tokens: tok,
        cost: c !== null ? c * displayMultiplier : null,
      });
    }
    modelRows.sort((a, b) => b.tokens - a.tokens);
  }
  const topModels = modelRows.slice(0, 6);
  const restModels = modelRows.slice(6);
  if (restModels.length > 0) {
    const restTok = restModels.reduce((acc, m) => acc + m.tokens, 0);
    const hasAnyPriced = restModels.some((m) => m.cost !== null);
    const restCost = hasAnyPriced ? restModels.reduce((acc, m) => acc + (m.cost ?? 0), 0) : null;
    topModels.push({
      name: t('popover.usageOtherModels', { count: restModels.length }),
      tokens: restTok,
      cost: restCost,
    });
  }
  const modelTotalTok = modelRows.reduce((acc, m) => acc + m.tokens, 0) || activeBucket.tokens || 1;

  // ROI computation (structured roiByPeriod first, fallback to legacy planMonthlyUsd)
  const roiByPeriod = asRecord(periods?.roiByPeriod);
  const structuredRoi = asRecord(roiByPeriod?.[activePeriod] ?? periods?.roi);
  let roiMainText: string | null = null;
  let roiNoteText: string | null = null;
  if (structuredRoi) {
    const estUsd = asNumber(structuredRoi.estimatedApiUsd) ?? 0;
    const paidUsd = asNumber(structuredRoi.actualPaidUsd) ?? 0;
    const savedUsd = asNumber(structuredRoi.effectiveSavedUsd) ?? estUsd - paidUsd;
    const subSym = String(structuredRoi.subscriptionCurrencySymbol || '$');
    const subAmt = asNumber(structuredRoi.monthlyNative ?? structuredRoi.actualPaidNative) ?? 0;
    roiMainText = t('popover.usageRoiFormula', {
      period: activeBucket.label,
      est: formatCost(estUsd * usdToDisplayRate, currencySymbol),
      paid: formatCost(paidUsd * usdToDisplayRate, currencySymbol),
      diffLabel: savedUsd >= 0 ? t('popover.usageRoiSaved') : t('popover.usageRoiGap'),
      diff: formatCost(Math.abs(savedUsd) * usdToDisplayRate, currencySymbol),
    });
    roiNoteText = t('popover.usageRoiPaid', {
      text: `${subSym}${subAmt.toFixed(2)}`,
    });
  } else {
    const ultraSubTier = String(
      data.ultraSubTier || planObj?.ultraSubTier || planObj?.tier || '',
    ).toLowerCase();
    const planMonthlyUsd =
      asNumber(planObj?.monthlyPriceUsd ?? planObj?.monthlyPrice) ??
      (ultraSubTier.includes('ultra') ? 250 : 20);
    const planDisplayName = ultraSubTier.includes('ultra') ? `Ultra (${ultraSubTier})` : 'Pro';
    const cycleRec = asRecord(periods?.cycle ?? periods?.currentCycle);
    const roiBaseCostRaw =
      asNumber(cycleRec?.totalDisplayCost ?? cycleRec?.totalUsd) ?? monthStats.cost;
    const roiValueDisplay = roiBaseCostRaw !== null ? roiBaseCostRaw * displayMultiplier : null;
    const planPriceDisplay = activeCurrency === 'CNY' ? planMonthlyUsd * cnyRate : planMonthlyUsd;
    const roiRatio =
      roiValueDisplay !== null && planPriceDisplay > 0 ? roiValueDisplay / planPriceDisplay : null;
    if (roiValueDisplay !== null && roiRatio !== null) {
      roiMainText = `${t('popover.roiTitle')} · ${t('popover.roiMultiple', { ratio: roiRatio.toFixed(1) })}`;
      roiNoteText = t('popover.roiSavings', {
        value: formatCost(roiValueDisplay, currencySymbol),
        plan: planDisplayName,
        price: formatCost(planPriceDisplay, currencySymbol),
      });
    }
  }

  // Structured History data vs legacy dailyActivity
  const historyObj = asRecord(data.history);
  const activeSeriesObj = asRecord(historyObj?.[historyDim]);
  const structuredHistoryItems: UsageShareHistoryItem[] = Array.isArray(activeSeriesObj?.items)
    ? activeSeriesObj.items
        .map<UsageShareHistoryItem | null>((raw) => {
          const rec = asRecord(raw);
          if (!rec) return null;
          return {
            key: typeof rec.key === 'string' ? rec.key : undefined,
            label: typeof rec.label === 'string' ? rec.label : undefined,
            shortLabel: typeof rec.shortLabel === 'string' ? rec.shortLabel : undefined,
            rangeText: typeof rec.rangeText === 'string' ? rec.rangeText : undefined,
            totalTokens: asNumber(rec.totalTokens ?? rec.tokens) ?? 0,
            totalUsd: asNumber(rec.totalUsd ?? rec.costUSD ?? rec.cost) ?? 0,
            callsCount: asNumber(rec.callsCount ?? rec.calls) ?? 0,
            isCurrent: Boolean(rec.isCurrent),
          };
        })
        .filter((x): x is UsageShareHistoryItem => x !== null)
    : [];
  const hasStructuredHistory = structuredHistoryItems.length > 0;

  const rawDaily =
    data.dailyActivity ?? data.daily ?? data.recentDays ?? data.days ?? periods?.daily;
  const legacyDailyRows: Array<{ date: string; value: number }> = [];
  if (!hasStructuredHistory && rawDaily) {
    if (Array.isArray(rawDaily)) {
      for (const entry of rawDaily) {
        const rec = asRecord(entry);
        if (!rec) continue;
        legacyDailyRows.push({
          date: String(rec.date || rec.day || ''),
          value: asNumber(rec.tokens ?? rec.totalTokens ?? rec.cost ?? rec.costUSD) ?? 0,
        });
      }
    } else {
      const dailyRec = asRecord(rawDaily);
      if (dailyRec) {
        for (const [date, entry] of Object.entries(dailyRec)) {
          const rec = asRecord(entry);
          legacyDailyRows.push({
            date,
            value: asNumber(rec ? rec.tokens ?? rec.totalTokens ?? rec.cost : entry) ?? 0,
          });
        }
        legacyDailyRows.sort((a, b) => a.date.localeCompare(b.date));
      }
    }
  }
  const recentLegacyDaily = legacyDailyRows.slice(-14);
  const maxLegacyDailyVal = recentLegacyDaily.reduce((m, d) => Math.max(m, d.value), 0) || 1;

  // 52-week heatmap
  const rawHeatmap = asRecord(data.heatmap);
  const heatmapDays: Array<{ date: string; level: number; tokens: number; costUsd: number; calls: number }> = [];
  if (rawHeatmap && Array.isArray(rawHeatmap.days)) {
    for (const d of rawHeatmap.days) {
      const rec = asRecord(d);
      if (!rec) continue;
      const lvl = Math.max(0, Math.min(4, Math.round(asNumber(rec.level ?? rec.intensity) ?? 0)));
      heatmapDays.push({
        date: String(rec.date || rec.day || ''),
        level: lvl,
        tokens: asNumber(rec.tokens ?? rec.totalTokens) ?? 0,
        costUsd: asNumber(rec.costUsd ?? rec.totalUsd ?? rec.cost) ?? 0,
        calls: asNumber(rec.calls ?? rec.callsCount) ?? 0,
      });
    }
  }
  const heatmapActiveDays = heatmapDays.filter((d) => d.tokens > 0 || d.calls > 0 || d.level > 0).length;
  const heatmapTotalTokens = heatmapDays.reduce((acc, d) => acc + d.tokens, 0);

  const historyRangeSub =
    historyDim === 'daily'
      ? t('popover.usageHistoryRangeDaily')
      : historyDim === 'cycle'
        ? t('popover.usageHistoryRangeCycle')
        : historyDim === 'weekly'
          ? t('popover.usageHistoryRangeWeekly')
          : t('popover.usageHistoryRangeMonthly');
  const histTotTok = structuredHistoryItems.reduce((acc, it) => acc + it.totalTokens, 0);
  const histTotUsd = structuredHistoryItems.reduce((acc, it) => acc + it.totalUsd, 0);
  const histTotalsText = hasStructuredHistory
    ? `${t('popover.usageHistoryTotal')} ${formatCompactTokens(histTotTok)} · ${formatCost(histTotUsd * usdToDisplayRate, currencySymbol)}`
    : undefined;

  const activeChartIdx = pinnedHistoryIdx ?? hoveredHistoryIdx;
  const inspectedHistoryItem =
    activeChartIdx !== null && activeChartIdx >= 0 && activeChartIdx < structuredHistoryItems.length
      ? structuredHistoryItems[activeChartIdx]
      : null;

  const handleOpenShare = async () => {
    const seq = shareSeqRef.current + 1;
    shareSeqRef.current = seq;
    setShareOpen(true);
    setShareLoading(true);
    setShareStatus(null);
    setShareSchemeLabel(t(getUsageSchemeI18nKey(colorScheme)));

    const livePalette = resolveLiveUsagePalette(panelRef.current, colorScheme);
    const chips = [planTierChip, activeCurrency, sourceScopeChip, sinceDateStr ? t('popover.usageSinceDate', { date: sinceDateStr }) : null].filter(
      (c): c is string => Boolean(c),
    );
    const shareModel: UsageShareModel = {
      title: t('popover.usageTitle'),
      periodKey: activePeriod,
      periodLabel: activeBucket.label,
      periodFullLabel: activeBucket.fullLabel,
      chips,
      rangeNote: rangeNoteText || undefined,
      kpis: [
        { label: t('popover.tokens'), value: activeTokensDisplay },
        { label: t('popover.usageEstCost'), value: activeCostDisplay },
        { label: t('popover.usageCalls'), value: activeCallsDisplay },
        {
          label: t('popover.usageCacheHits'),
          value: activeCachedDisplay,
          sub:
            activeBucket.cacheHitRate !== null
              ? t('popover.usageCacheRatio', { pct: activeBucket.cacheHitRate })
              : undefined,
        },
      ],
      periodSummaryTitle: t('popover.usagePeriodSummary'),
      periodCells: periodBuckets.map((b) => ({
        key: b.key,
        label: b.label,
        tokensText: formatCompactTokens(b.tokens),
        costText: b.cost !== null ? formatCost(b.cost * displayMultiplier, currencySymbol) : '--',
        active: b.key === activePeriod,
      })),
      roi: roiMainText ? { mainText: roiMainText, noteText: roiNoteText || undefined } : null,
      history: {
        title: t('popover.usageHistoryTitle'),
        dimension: historyDim,
        rangeSub: historyRangeSub,
        tokensLegend: t('popover.tokens'),
        costLegend: t('popover.usageEstCost'),
        totalsText: histTotalsText,
        emptyText: t('popover.usageHistoryEmpty'),
        items: hasStructuredHistory
          ? structuredHistoryItems
          : recentLegacyDaily.map((d) => ({
              key: d.date,
              shortLabel: d.date.slice(5),
              totalTokens: d.value,
              totalUsd: 0,
            })),
      },
      heatmap:
        heatmapDays.length > 0
          ? {
              title: t('popover.heatmapTitle'),
              lessLabel: t('popover.usageHeatmapLess'),
              moreLabel: t('popover.usageHeatmapMore'),
              days: heatmapDays.map((d) => ({ date: d.date, level: d.level, tokens: d.tokens })),
              summaryLeft: t('popover.usageHeatmapActiveDays', { days: heatmapActiveDays }),
              summaryRight: t('popover.usageHeatmapTotal', { tokens: formatCompactTokens(heatmapTotalTokens) }),
            }
          : null,
      modelBreakdownTitle: t('popover.modelBreakdown'),
      modelEmptyText: t('popover.usageNoModels'),
      models: topModels.map((m) => ({
        name: m.name,
        pct: Math.max(0, Math.min(100, Math.round((m.tokens / modelTotalTok) * 100))),
        statText: `${formatCompactTokens(m.tokens)} · ${m.cost !== null ? formatCost(m.cost, currencySymbol) : t('popover.usageUnpriced')}`,
      })),
      currencySymbol,
      exchangeRate: usdToDisplayRate,
      generatedAt: formatShareTimestamp(),
    };

    const svgStr = renderUsageShareCardSvg(shareModel, livePalette);
    const rendered = await renderUsageShareCardPng(svgStr);
    if (shareSeqRef.current !== seq) return;
    setShareAsset(rendered);
    setShareLoading(false);
  };

  const handleDownloadShare = () => {
    if (!shareAsset) return;
    const ok = triggerUsageShareDownload({
      blob: shareAsset.blob,
      dataUrl: shareAsset.dataUrl,
      filename: buildUsageShareFilename(activePeriod, shareAsset.extension),
    });
    if (ok) {
      setShareStatus({ text: t('popover.usageShareSaved'), tone: '' });
    }
  };

  const handleCopyShare = async () => {
    if (!shareAsset) return;
    const ok = await copyUsagePngToClipboard(shareAsset.blob);
    setShareStatus({
      text: ok ? t('popover.usageShareCopied') : t('popover.usageShareCopyFailed'),
      tone: ok ? '' : 'warn',
    });
  };

  const showHistorySection = hasStructuredHistory || recentLegacyDaily.length > 0;
  const showHeatmapSection = heatmapDays.length > 0;

  return (
    <>
      {/* 1. Top Period Tabs + Meta Chips */}
      <div className={styles.usageTopBar}>
        <div className={styles.usagePeriodTabs} role="tablist" aria-label={t('popover.usagePeriodSummary')}>
          {periodBuckets.map((b) => (
            <button
              key={b.key}
              type="button"
              role="tab"
              aria-selected={activePeriod === b.key}
              className={`${styles.usageTabBtn} ${activePeriod === b.key ? styles.usageTabBtnActive : ''}`}
              onClick={() => handleSelectPeriod(b.key)}
              data-testid={`usage-tab-${b.key}`}
            >
              {b.label}
            </button>
          ))}
        </div>
        <div className={styles.usageMetaGroup}>
          {planTierChip && <span className={styles.badge}>{planTierChip}</span>}
          <div className={styles.inlineToggleGroup} data-testid="usage-currency-toggle">
            <button
              type="button"
              className={`${styles.inlineToggleBtn} ${activeCurrency === 'USD' ? styles.inlineToggleBtnActive : ''}`}
              onClick={() => setCurrencyOverride('USD')}
            >
              USD
            </button>
            <button
              type="button"
              className={`${styles.inlineToggleBtn} ${activeCurrency === 'CNY' ? styles.inlineToggleBtnActive : ''}`}
              onClick={() => setCurrencyOverride('CNY')}
            >
              CNY
            </button>
          </div>
          {sourceScopeChip && <span className={styles.badge}>{sourceScopeChip}</span>}
          {sinceDateStr && (
            <span className={styles.badge}>{t('popover.usageSinceDate', { date: sinceDateStr })}</span>
          )}
        </div>
      </div>

      {rangeNoteText && <div className={styles.usageRangeNote}>{rangeNoteText}</div>}

      {/* 2. Hero 4-Column KPI Row */}
      <div className={styles.usageKpiGrid}>
        <div className={styles.usageKpiCell} data-usage-kpi="true">
          <span className={styles.usageKpiLabel}>{t('popover.tokens')}</span>
          <span className={styles.usageKpiValue}>{activeTokensDisplay}</span>
        </div>
        <div className={styles.usageKpiCell} data-usage-kpi="true">
          <span className={styles.usageKpiLabel}>{t('popover.usageEstCost')}</span>
          <span className={styles.usageKpiValue}>{activeCostDisplay}</span>
        </div>
        <div className={styles.usageKpiCell} data-usage-kpi="true">
          <span className={styles.usageKpiLabel}>{t('popover.usageCalls')}</span>
          <span className={styles.usageKpiValue}>{activeCallsDisplay}</span>
        </div>
        <div className={styles.usageKpiCell} data-usage-kpi="true">
          <span className={styles.usageKpiLabel}>{t('popover.usageCacheHits')}</span>
          <span className={styles.usageKpiValue}>{activeCachedDisplay}</span>
          {activeBucket.cacheHitRate !== null && (
            <span className={styles.usageKpiSub}>
              {t('popover.usageCacheRatio', { pct: activeBucket.cacheHitRate })}
            </span>
          )}
        </div>
      </div>

      {/* 3. 6-Column Period Summary + Inline ROI Banner */}
      <div className={styles.usageCard} data-usage-card="true">
        <div className={styles.usagePeriodHead}>
          <span className={styles.usageCardTitle}>{t('popover.usagePeriodSummary')}</span>
          {roiMainText && (
            <div className={styles.roiBanner} data-testid="usage-roi-banner">
              <span className={styles.roiMain}>{roiMainText}</span>
              {roiNoteText && <span className={styles.roiNote}>{roiNoteText}</span>}
            </div>
          )}
        </div>
        <div className={styles.usagePeriodGrid6}>
          {periodBuckets.map((card) => {
            const isActive = activePeriod === card.key;
            return (
              <button
                key={card.key}
                type="button"
                className={styles.periodCard}
                data-active-period={isActive ? 'true' : undefined}
                onClick={() => handleSelectPeriod(card.key)}
                data-testid={card.testId}
              >
                <span className={styles.periodLabel}>{card.label}</span>
                <span className={styles.periodTokens}>{formatCompactTokens(card.tokens)}</span>
                <span className={styles.periodCost}>
                  {card.cost !== null ? formatCost(card.cost * displayMultiplier, currencySymbol) : '--'}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 4. Side-by-Side: Historical Trend + 52-Week Heatmap */}
      {(showHistorySection || showHeatmapSection) && (
        <div
          className={`${styles.trendHeatRow} ${!showHeatmapSection ? styles.trendHeatRowSingle : ''}`}
        >
          {showHistorySection && (
            <div className={styles.usageCard} data-usage-card="true" data-testid="usage-history-card">
              <div className={styles.historyHead}>
                <div className={styles.historyTitleWrap}>
                  <span className={styles.usageCardTitle}>
                    {hasStructuredHistory ? t('popover.usageHistoryTitle') : t('popover.dailyActivity')}
                  </span>
                  {hasStructuredHistory && <span className={styles.historySub}>{historyRangeSub}</span>}
                </div>
                {hasStructuredHistory && (
                  <div className={styles.inlineToggleGroup}>
                    {(['daily', 'cycle', 'weekly', 'monthly'] as HistoryDimKey[]).map((dim) => (
                      <button
                        key={dim}
                        type="button"
                        className={`${styles.inlineToggleBtn} ${historyDim === dim ? styles.inlineToggleBtnActive : ''}`}
                        onClick={() => {
                          setHistoryDim(dim);
                          setHoveredHistoryIdx(null);
                          setPinnedHistoryIdx(null);
                        }}
                        data-testid={`usage-history-tab-${dim}`}
                      >
                        {dim === 'daily'
                          ? t('popover.usageHistoryDaily')
                          : dim === 'cycle'
                            ? t('popover.usageHistoryCycle')
                            : dim === 'weekly'
                              ? t('popover.usageHistoryWeekly')
                              : t('popover.usageHistoryMonthly')}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {hasStructuredHistory ? (
                <>
                  <div className={styles.historyMeta}>
                    <div className={styles.chartLegend}>
                      <span className={styles.legendItem}>
                        <span className={styles.legendBarSwatch} />
                        <span>{t('popover.tokens')}</span>
                      </span>
                      <span className={styles.legendItem}>
                        <span className={styles.legendLineSwatch} />
                        <span>{t('popover.usageEstCost')}</span>
                      </span>
                    </div>
                    {histTotalsText && <span>{histTotalsText}</span>}
                  </div>

                  <div className={styles.historyBody}>
                    <div className={styles.chartWrap}>
                      {(() => {
                        const width = 340;
                        const height = 160;
                        const padL = 42;
                        const padR = 44;
                        const padT = 14;
                        const padB = 24;
                        const plotW = width - padL - padR;
                        const plotH = height - padT - padB;
                        const plotBottom = padT + plotH;
                        const tokVals = structuredHistoryItems.map((it) => Math.max(0, it.totalTokens));
                        const costVals = structuredHistoryItems.map((it) => Math.max(0, it.totalUsd * usdToDisplayRate));
                        const niceTokMax = computeNiceAxisMax(Math.max(0, ...tokVals));
                        const niceCostMax = computeNiceAxisMax(Math.max(0, ...costVals));
                        const slotW = plotW / Math.max(1, structuredHistoryItems.length);
                        const barW = Math.max(8, Math.min(24, slotW * 0.56));
                        const points: string[] = [];

                        return (
                          <svg
                            className={styles.chartSvg}
                            viewBox={`0 0 ${width} ${height}`}
                            role="img"
                            aria-label={t('popover.usageHistoryTitle')}
                          >
                            {[0, 0.5, 1].map((frac) => {
                              const y = plotBottom - frac * plotH;
                              return (
                                <g key={frac}>
                                  <line
                                    x1={padL}
                                    y1={y}
                                    x2={padL + plotW}
                                    y2={y}
                                    stroke="var(--border-subtle)"
                                    strokeDasharray={frac === 0 ? undefined : '2 3'}
                                  />
                                  {(frac === 0 || niceTokMax > 0) && (
                                    <text
                                      x={padL - 5}
                                      y={y + 3}
                                      textAnchor="end"
                                      fontSize="10"
                                      fill="var(--text-muted)"
                                    >
                                      {formatAxisTokensTick(niceTokMax * frac)}
                                    </text>
                                  )}
                                  {(frac === 0 || niceCostMax > 0) && (
                                    <text
                                      x={padL + plotW + 5}
                                      y={y + 3}
                                      textAnchor="start"
                                      fontSize="10"
                                      fill="var(--usage-cost-accent, #f59e0b)"
                                    >
                                      {formatAxisCostTick(niceCostMax * frac, currencySymbol)}
                                    </text>
                                  )}
                                </g>
                              );
                            })}
                            {structuredHistoryItems.map((it, idx) => {
                              const tok = tokVals[idx];
                              const cost = costVals[idx];
                              const cx = padL + (idx + 0.5) * slotW;
                              const bx = cx - barW / 2;
                              const bh = niceTokMax > 0 && tok > 0 ? Math.max(3, (tok / niceTokMax) * plotH) : 0;
                              const by = plotBottom - bh;
                              const cy =
                                niceCostMax > 0
                                  ? plotBottom - Math.min(plotH, (cost / niceCostMax) * plotH)
                                  : plotBottom;
                              points.push(`${idx === 0 ? 'M' : 'L'}${cx.toFixed(1)} ${cy.toFixed(1)}`);
                              const isActive = activeChartIdx === idx;
                              const showX =
                                structuredHistoryItems.length <= 8 ||
                                idx % 2 === 1 ||
                                idx === structuredHistoryItems.length - 1;
                              return (
                                <g key={`${it.key || idx}`}>
                                  <rect
                                    x={bx}
                                    y={by}
                                    width={barW}
                                    height={bh}
                                    rx={2.5}
                                    fill="var(--accent)"
                                    fillOpacity={isActive ? 0.85 : it.isCurrent ? 0.65 : 0.35}
                                  />
                                  <circle
                                    cx={cx}
                                    cy={cy}
                                    r={isActive ? 4 : 2.8}
                                    fill={it.isCurrent || isActive ? 'var(--usage-cost-accent, #f59e0b)' : 'var(--usage-card-bg, var(--bg-panel))'}
                                    stroke="var(--usage-cost-accent, #f59e0b)"
                                    strokeWidth={1.6}
                                  />
                                  {showX && (
                                    <text
                                      x={cx}
                                      y={height - 6}
                                      textAnchor="middle"
                                      fontSize="10"
                                      fill={it.isCurrent ? 'var(--text-primary)' : 'var(--text-muted)'}
                                    >
                                      {formatAxisBucketLabel(it)}
                                    </text>
                                  )}
                                  <rect
                                    x={padL + idx * slotW}
                                    y={padT}
                                    width={slotW}
                                    height={plotH}
                                    fill="transparent"
                                    style={{ cursor: 'pointer' }}
                                    onMouseEnter={() => setHoveredHistoryIdx(idx)}
                                    onMouseLeave={() => setHoveredHistoryIdx(null)}
                                    onClick={() => setPinnedHistoryIdx((prev) => (prev === idx ? null : idx))}
                                  />
                                </g>
                              );
                            })}
                            {points.length > 0 && (
                              <path
                                d={points.join(' ')}
                                fill="none"
                                stroke="var(--usage-cost-accent, #f59e0b)"
                                strokeWidth={1.8}
                                data-usage-cost-line="true"
                              />
                            )}
                          </svg>
                        );
                      })()}
                      {inspectedHistoryItem && (
                        <div className={styles.chartTooltip}>
                          <div>
                            <strong>{inspectedHistoryItem.rangeText || inspectedHistoryItem.label || inspectedHistoryItem.key}</strong>
                          </div>
                          <div>
                            {formatCompactTokens(inspectedHistoryItem.totalTokens)} ·{' '}
                            {formatCost(inspectedHistoryItem.totalUsd * usdToDisplayRate, currencySymbol)}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className={styles.historyList}>
                      <div className={styles.historyHeaderRow}>
                        <span>{t('popover.usageHistoryColPeriod')}</span>
                        <span className={styles.historyNum}>{t('popover.usageHistoryColTokens')}</span>
                        <span className={styles.historyNum}>{t('popover.usageHistoryColCalls')}</span>
                        <span className={styles.historyNum}>{t('popover.usageHistoryColCost')}</span>
                      </div>
                      {structuredHistoryItems
                        .slice()
                        .reverse()
                        .map((it, revIdx) => {
                          const origIdx = structuredHistoryItems.length - 1 - revIdx;
                          const isActive = activeChartIdx === origIdx;
                          return (
                            <div
                              key={`${it.key || origIdx}`}
                              className={styles.historyRow}
                              data-active={isActive ? 'true' : undefined}
                              onMouseEnter={() => setHoveredHistoryIdx(origIdx)}
                              onMouseLeave={() => setHoveredHistoryIdx(null)}
                              onClick={() => setPinnedHistoryIdx((prev) => (prev === origIdx ? null : origIdx))}
                            >
                              <span>
                                {it.label || it.shortLabel || it.key}
                                {it.isCurrent ? ` · ${t('popover.usageHistoryCurrent')}` : ''}
                              </span>
                              <span className={styles.historyNum}>{formatCompactTokens(it.totalTokens)}</span>
                              <span className={styles.historyNum}>{it.callsCount ?? 0}</span>
                              <span className={styles.historyNum}>
                                {formatCost(it.totalUsd * usdToDisplayRate, currencySymbol)}
                              </span>
                            </div>
                          );
                        })}
                    </div>
                  </div>
                </>
              ) : (
                <div className={styles.dailyBars} data-testid="usage-daily-bars">
                  {recentLegacyDaily.map((d, idx) => {
                    const heightPct = Math.max(8, Math.round((d.value / maxLegacyDailyVal) * 100));
                    return (
                      <div
                        key={`${d.date}-${idx}`}
                        className={styles.dailyBarCol}
                        title={`${d.date}: ${formatCompactTokens(d.value)}`}
                      >
                        <div className={styles.dailyBarFill} style={{ height: `${heightPct}%` }} />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {showHeatmapSection && (
            <div className={`${styles.usageCard} ${styles.heatmapCard}`} data-usage-card="true">
              <div className={styles.sectionHead}>
                <span className={styles.usageCardTitle}>{t('popover.heatmapTitle')}</span>
                <div className={styles.heatmapLegend}>
                  <span>{t('popover.usageHeatmapLess')}</span>
                  {[0, 1, 2, 3, 4].map((lvl) => (
                    <span
                      key={lvl}
                      className={styles.heatmapSwatch}
                      style={{
                        background:
                          lvl === 0
                            ? 'var(--usage-heat-0, rgba(113, 113, 122, 0.14))'
                            : lvl === 1
                              ? 'var(--usage-heat-1, rgba(113, 113, 122, 0.34))'
                              : lvl === 2
                                ? 'var(--usage-heat-2, rgba(113, 113, 122, 0.56))'
                                : lvl === 3
                                  ? 'var(--usage-heat-3, rgba(113, 113, 122, 0.78))'
                                  : 'var(--usage-heat-4, var(--accent))',
                      }}
                    />
                  ))}
                  <span>{t('popover.usageHeatmapMore')}</span>
                </div>
              </div>
              <div className={styles.heatmapBox} data-testid="usage-heatmap-52w">
                <svg
                  className={styles.heatmapSvg}
                  viewBox={`0 0 ${Math.ceil(heatmapDays.length / 7) * 8} ${7 * 8}`}
                  role="img"
                  aria-label={t('popover.heatmapTitle')}
                >
                  {heatmapDays.map((day, idx) => {
                    const col = Math.floor(idx / 7);
                    const row = idx % 7;
                    const fill =
                      day.level === 0
                        ? 'var(--usage-heat-0, rgba(113, 113, 122, 0.14))'
                        : day.level === 1
                          ? 'var(--usage-heat-1, rgba(113, 113, 122, 0.34))'
                          : day.level === 2
                            ? 'var(--usage-heat-2, rgba(113, 113, 122, 0.56))'
                            : day.level === 3
                              ? 'var(--usage-heat-3, rgba(113, 113, 122, 0.78))'
                              : 'var(--usage-heat-4, var(--accent))';
                    return (
                      <rect
                        key={`${day.date}-${idx}`}
                        x={col * 8}
                        y={row * 8}
                        width={6}
                        height={6}
                        rx={1.5}
                        fill={fill}
                      >
                        <title>
                          {`${day.date}: ${formatCompactTokens(day.tokens)} tok · ${formatCost(day.costUsd * usdToDisplayRate, currencySymbol)}`}
                        </title>
                      </rect>
                    );
                  })}
                </svg>
              </div>
              <div className={styles.heatmapSummary}>
                <span>{t('popover.usageHeatmapActiveDays', { days: heatmapActiveDays })}</span>
                <span>{t('popover.usageHeatmapTotal', { tokens: formatCompactTokens(heatmapTotalTokens) })}</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 5. Full-width 2-Column Model Breakdown */}
      {topModels.length > 0 && (
        <div className={styles.usageCard} data-usage-card="true">
          <div className={styles.sectionHead}>
            <span className={styles.usageCardTitle}>{t('popover.modelBreakdown')}</span>
          </div>
          <div className={styles.modelsGrid}>
            {topModels.map((row) => {
              const pct = Math.max(0, Math.min(100, Math.round((row.tokens / modelTotalTok) * 100)));
              return (
                <div key={row.name} className={styles.barRow}>
                  <div className={styles.barMeta}>
                    <span className={styles.barName} title={row.name}>
                      {row.name}
                    </span>
                    <span className={styles.barStat}>
                      {formatCompactTokens(row.tokens)} · {pct}% ·{' '}
                      {row.cost !== null ? formatCost(row.cost, currencySymbol) : t('popover.usageUnpriced')}
                    </span>
                  </div>
                  <div className={styles.progressTrack}>
                    <div className={styles.progressFill} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 6. Share Card Footer */}
      <div className={styles.usageFooter}>
        <span className={styles.usageFooterHint}>{t('popover.usageShareHint')}</span>
        <button
          type="button"
          className={styles.usageShareBtn}
          onClick={() => void handleOpenShare()}
          data-testid="usage-share-btn"
        >
          {t('popover.usageShareBtn')}
        </button>
      </div>

      {/* Share Preview Overlay */}
      {shareOpen && (
        <div className={styles.usageShareOverlay} data-testid="usage-share-overlay">
          <div className={styles.usageShareHead}>
            <div className={styles.headerTitleGroup}>
              <span className={styles.usageCardTitle}>{t('popover.usageSharePreviewTitle')}</span>
              {shareSchemeLabel && (
                <span className={styles.badge}>
                  {t('popover.usageShareSchemePrefix')}: {shareSchemeLabel}
                </span>
              )}
            </div>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => setShareOpen(false)}
              data-testid="usage-share-close"
            >
              {t('popover.usageShareBack')}
            </button>
          </div>
          <div className={styles.usageShareStage}>
            {shareLoading || !shareAsset ? (
              <span className={styles.sectionMeta}>{t('popover.usageShareGenerating')}</span>
            ) : (
              <img
                className={styles.usageShareImg}
                src={shareAsset.dataUrl}
                alt={t('popover.usageSharePreviewTitle')}
              />
            )}
          </div>
          <div className={styles.usageShareBar}>
            <span className={styles.usageShareStatus}>
              {shareStatus ? shareStatus.text : ''}
            </span>
            <div className={styles.usageShareActions}>
              {shareAsset?.format === 'png' && (
                <button
                  type="button"
                  className={styles.iconBtn}
                  onClick={() => void handleCopyShare()}
                  data-testid="usage-share-copy"
                >
                  {t('popover.usageShareCopy')}
                </button>
              )}
              <button
                type="button"
                className={styles.usageShareBtn}
                disabled={!shareAsset || shareLoading}
                onClick={handleDownloadShare}
                data-testid="usage-share-download"
              >
                {shareAsset?.format === 'svg'
                  ? t('popover.usageShareDownloadSvg')
                  : t('popover.usageShareDownload')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

interface NormalizedPoolBar {
  id: string;
  label: string;
  remainingFraction: number | null;
  percentText: string;
  resetDisplay: string | null;
}

interface NormalizedPool {
  id: string;
  title: string;
  tightestFraction: number | null;
  bars: NormalizedPoolBar[];
}

function QuotaPopoverBody({
  data,
  settings,
  available,
  quotaAlerts,
  onDismissQuotaAlert,
  t,
}: {
  data: Record<string, unknown>;
  settings?: Record<string, unknown>;
  available: boolean;
  quotaAlerts?: QuotaAlertItem[];
  onDismissQuotaAlert?: (alertId: string) => void;
  t: TranslateFn;
}) {
  const defaultMode: 'remaining' | 'used' = settings?.quotaDisplayMode === 'used' ? 'used' : 'remaining';
  const [displayModeOverride, setDisplayModeOverride] = useState<'remaining' | 'used' | null>(null);
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const displayMode = displayModeOverride ?? defaultMode;

  const rawAccounts = Array.isArray(data.accounts)
    ? data.accounts.map((item) => asRecord(item)).filter((item): item is Record<string, unknown> => item !== null)
    : [];
  const showMultiAccounts = rawAccounts.length > 1;
  const activeAccount = showMultiAccounts
    ? (rawAccounts.find((a) => String(a.accountId || '') === selectedAccountId)
      || rawAccounts.find((a) => a.isActive === true)
      || rawAccounts[0])
    : null;
  const viewData: Record<string, unknown> =
    activeAccount && activeAccount.isActive !== true ? activeAccount : data;
  const tierRaw =
    typeof data.planTier === 'string' && data.planTier
      ? data.planTier
      : typeof data.ultraSubTier === 'string' && data.ultraSubTier
        ? `Ultra ${data.ultraSubTier}`
        : typeof data.plan === 'string' && data.plan
          ? data.plan
          : typeof data.tier === 'string' && data.tier
            ? data.tier
            : null;
  const multiplier = asNumber(data.quotaMultiplier ?? data.multiplier);

  const normalizedPools: NormalizedPool[] = [];
  const rawPools = Array.isArray(viewData.pools) ? viewData.pools : null;

  const extractBucketBar = (
    id: string,
    label: string,
    bucket: Record<string, unknown>,
  ): NormalizedPoolBar => {
    let frac = asNumber(bucket.remainingFraction ?? bucket.fraction);
    if (frac === null) {
      const pct = asNumber(bucket.percent ?? bucket.pct);
      if (pct !== null) frac = Math.max(0, Math.min(1, pct / 100));
    }
    const percentText =
      typeof bucket.percentText === 'string' && bucket.percentText
        ? bucket.percentText
        : frac !== null
          ? `${Math.round(frac * 100)}%`
          : '--';
    return {
      id,
      label,
      remainingFraction: frac,
      percentText,
      resetDisplay: formatResetDisplay(bucket, t),
    };
  };

  if (rawPools && rawPools.length > 0) {
    rawPools.forEach((rawPool, idx) => {
      const p = asRecord(rawPool);
      if (!p) return;
      const title = String(p.title || p.name || p.label || p.id || `Pool ${idx + 1}`);
      const bars: NormalizedPoolBar[] = [];
      const fiveHour = asRecord(p.fiveHourBucket);
      const weekly = asRecord(p.weeklyBucket);
      if (fiveHour) bars.push(extractBucketBar(`${title}-5h`, t('popover.quotaWindow5h'), fiveHour));
      if (weekly) bars.push(extractBucketBar(`${title}-weekly`, t('popover.quotaWindowWeekly'), weekly));
      if (bars.length === 0 && Array.isArray(p.buckets)) {
        p.buckets.forEach((rawB, bIdx) => {
          const b = asRecord(rawB);
          if (!b) return;
          const bLabel = String(b.windowShort || b.windowKey || b.label || `W${bIdx + 1}`);
          bars.push(extractBucketBar(`${title}-${bIdx}`, bLabel, b));
        });
      }
      if (bars.length === 0) {
        const frac = asNumber(p.tightestFraction ?? p.remainingFraction ?? p.fraction);
        bars.push(
          extractBucketBar(`${title}-main`, t('popover.remaining'), {
            ...p,
            remainingFraction: frac,
            percentText: p.tightestPercentText ?? p.percentText,
          }),
        );
      }
      const barFracs = bars
        .map((b) => b.remainingFraction)
        .filter((f): f is number => f !== null);
      const poolTightest =
        asNumber(p.tightestFraction) ?? (barFracs.length > 0 ? Math.min(...barFracs) : null);
      normalizedPools.push({ id: String(p.id || p.key || idx), title, tightestFraction: poolTightest, bars });
    });
  } else {
    const gemini = asRecord(viewData.gemini);
    const claude = asRecord(viewData.claude);
    if (gemini) {
      const bar = extractBucketBar('gemini', t('popover.remaining'), gemini);
      normalizedPools.push({
        id: 'gemini',
        title: 'Gemini',
        tightestFraction: bar.remainingFraction,
        bars: [bar],
      });
    }
    if (claude) {
      const bar = extractBucketBar('claude', t('popover.remaining'), claude);
      normalizedPools.push({
        id: 'claude',
        title: 'Claude',
        tightestFraction: bar.remainingFraction,
        bars: [bar],
      });
    }
    if (!gemini && !claude && !(activeAccount && activeAccount.isActive !== true)) {
      const fallbackPct = asNumber(viewData.percent ?? viewData.pct);
      const fallbackFrac = asNumber(viewData.remainingFraction ?? viewData.fraction);
      if (fallbackPct !== null || fallbackFrac !== null || typeof viewData.percentText === 'string') {
        const bar = extractBucketBar('default', t('popover.remaining'), viewData);
        normalizedPools.push({
          id: 'default',
          title: t('popover.pools'),
          tightestFraction: bar.remainingFraction,
          bars: [bar],
        });
      }
    }
  }

  const visibleAlerts = Array.isArray(quotaAlerts)
    ? quotaAlerts.filter((al) => al && al.id && al.channels?.web !== false)
    : [];

  if (!available && normalizedPools.length === 0 && visibleAlerts.length === 0) {
    return (
      <div className={styles.emptyState} data-testid="popover-empty-quota">
        {t('popover.noData')}
      </div>
    );
  }

  const allPoolFracs = normalizedPools
    .map((p) => p.tightestFraction)
    .filter((f): f is number => f !== null);
  const overallTightest =
    asNumber(viewData.tightestFraction) ?? (allPoolFracs.length > 0 ? Math.min(...allPoolFracs) : null);
  const formatSummaryChip = (frac: number | null): string | null => {
    if (frac === null) return null;
    const clamped = Math.max(0, Math.min(1, frac));
    if (displayMode === 'used') {
      return t('popover.quotaMostUsed', { pct: `${Math.round((1 - clamped) * 100)}%` });
    }
    return t('popover.quotaLeastRem', { pct: `${Math.round(clamped * 100)}%` });
  };
  const overallSummary = formatSummaryChip(overallTightest);
  const overallTone = getSemaphoreTone(overallTightest);
  const overallChipClass =
    overallTone === 'danger'
      ? styles.badgeDanger
      : overallTone === 'warn'
        ? styles.badgeWarn
        : styles.badgeOk;
  const backoffRec = asRecord(data.backoff);
  const backoffActive = Boolean(backoffRec?.active);

  return (
    <>
      {visibleAlerts.length > 0 && (
        <div className={styles.section} data-testid="popover-quota-alerts">
          {visibleAlerts.map((al) => {
            const isCrit = al.severity === 'critical';
            const poolName = String(al.poolTitle || al.poolId || 'Quota');
            const winLabel = al.windowKey === 'weekly' ? t('popover.quotaWindowWeekly') : t('popover.quotaWindow5h');
            const accountPrefix = al.accountLabel ? `[${al.accountLabel}] ` : '';
            const titleText = t(isCrit ? 'quotaAlert.criticalTitle' : 'quotaAlert.warningTitle', {
              pool: `${accountPrefix}${poolName} (${winLabel})`,
            });
            const isLocal = al.kind === 'local_share_high';
            const bodyText = t(isLocal ? 'quotaAlert.localShareBody' : 'quotaAlert.remainingBody', {
              percent: Number(isLocal ? al.usedPercent : al.remainingPercent) || 0,
              threshold: Number(al.threshold) || 0,
            });
            const countdownSuffix = al.countdownText ? ` · ${al.countdownText}` : '';
            return (
              <div
                key={al.id}
                data-testid={`popover-quota-alert-${al.id}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '8px 10px',
                  borderRadius: 8,
                  marginBottom: 6,
                  border: `1px solid ${isCrit ? 'rgba(239, 68, 68, 0.45)' : 'rgba(245, 158, 11, 0.45)'}`,
                  background: isCrit ? 'rgba(239, 68, 68, 0.12)' : 'rgba(245, 158, 11, 0.12)',
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, lineHeight: 1.35 }}>
                    {titleText}
                  </div>
                  <div style={{ fontSize: 11, opacity: 0.85, lineHeight: 1.35 }}>
                    {`${bodyText}${countdownSuffix}`}
                  </div>
                </div>
                {onDismissQuotaAlert && (
                  <button
                    type="button"
                    className={styles.iconBtn}
                    data-testid={`popover-quota-alert-dismiss-${al.id}`}
                    onClick={() => onDismissQuotaAlert(al.id)}
                  >
                    {t('quotaAlert.dismiss')}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {showMultiAccounts && (
        <div className={styles.section} data-testid="popover-quota-accounts">
          <div className={styles.sectionHead}>
            <span className={styles.sectionTitle}>{t('popover.quotaAccounts')}</span>
          </div>
          <div className={styles.inlineToggleGroup} style={{ flexWrap: 'wrap', gap: 6 }}>
            {rawAccounts.map((acc, aIdx) => {
              const accId = String(acc.accountId || acc.email || aIdx);
              const isSel = activeAccount
                ? String(activeAccount.accountId || '') === String(acc.accountId || '')
                : aIdx === 0;
              const src = String(acc.source || 'none');
              const srcLabel = acc.isActive === true
                ? t('popover.quotaAccountActive')
                : src === 'cli-profile'
                  ? t('popover.quotaAccountCli')
                  : src === 'cached'
                    ? t('popover.quotaAccountCached')
                    : t('popover.quotaAccountNone');
              return (
                <button
                  key={accId}
                  type="button"
                  className={`${styles.inlineToggleBtn} ${isSel ? styles.inlineToggleBtnActive : ''}`}
                  data-testid={`popover-quota-account-${accId}`}
                  onClick={() => setSelectedAccountId(accId)}
                >
                  {String(acc.label || acc.email || accId)} · {srcLabel}
                </button>
              );
            })}
          </div>
          {activeAccount && activeAccount.isActive !== true && activeAccount.resetPassed === true && (
            <div className={styles.emptyState} style={{ padding: '6px 0 0', textAlign: 'left' }}>
              {t('popover.quotaAccountResetPassed')}
            </div>
          )}
          {activeAccount && activeAccount.isActive !== true && activeAccount.source === 'none' && normalizedPools.length === 0 && (
            <div className={styles.emptyState} data-testid="popover-quota-account-empty">
              {t('popover.quotaAccountNoSnapshot')}
            </div>
          )}
        </div>
      )}
      <div className={styles.section}>
        <div className={styles.sectionHead}>
          <div className={styles.usageMetaGroup}>
            {overallSummary && (
              <span
                className={`${styles.badge} ${overallChipClass}`}
                data-testid="quota-bottleneck-chip"
              >
                {t('popover.quotaBottleneck', { summary: overallSummary })}
              </span>
            )}
            {(tierRaw || multiplier !== null) && (
              <span className={styles.badge} data-testid="quota-plan-badge">
                {[tierRaw, multiplier !== null ? `${multiplier}x` : null].filter(Boolean).join(' · ')}
              </span>
            )}
            {backoffActive && (
              <span className={`${styles.badge} ${styles.badgeWarn}`} data-testid="quota-backoff-chip">
                {t('popover.quotaBackoff')}
              </span>
            )}
          </div>
          <div className={styles.inlineToggleGroup} data-testid="quota-display-mode-toggle">
            <button
              type="button"
              className={`${styles.inlineToggleBtn} ${displayMode === 'remaining' ? styles.inlineToggleBtnActive : ''}`}
              onClick={() => setDisplayModeOverride('remaining')}
            >
              {t('popover.quotaModeRemaining')}
            </button>
            <button
              type="button"
              className={`${styles.inlineToggleBtn} ${displayMode === 'used' ? styles.inlineToggleBtnActive : ''}`}
              onClick={() => setDisplayModeOverride('used')}
            >
              {t('popover.quotaModeUsed')}
            </button>
          </div>
        </div>
      </div>

      <div className={styles.section}>
        {normalizedPools.length === 0 ? (
          <div className={styles.emptyState}>{t('popover.noData')}</div>
        ) : (
          normalizedPools.map((pool) => {
            const poolSummary = formatSummaryChip(pool.tightestFraction);
            const poolTone = getSemaphoreTone(pool.tightestFraction);
            const poolChipClass =
              poolTone === 'danger'
                ? styles.badgeDanger
                : poolTone === 'warn'
                  ? styles.badgeWarn
                  : '';
            return (
              <div key={pool.id} className={styles.poolCard} data-testid={`quota-pool-${pool.id}`}>
                <div className={styles.poolHeader}>
                  <span className={styles.poolTitle}>{pool.title}</span>
                  {poolSummary && (
                    <span className={`${styles.badge} ${poolChipClass}`}>{poolSummary}</span>
                  )}
                </div>
                {pool.bars.map((bar) => {
                  const tone = getSemaphoreTone(bar.remainingFraction);
                  const rawRemPct =
                    bar.remainingFraction !== null
                      ? Math.max(0, Math.min(100, Math.round(bar.remainingFraction * 100)))
                      : 0;
                  const fillPct = displayMode === 'used' ? 100 - rawRemPct : rawRemPct;
                  const shownPercentText =
                    bar.remainingFraction !== null ? `${fillPct}%` : bar.percentText;
                  const fillToneClass =
                    tone === 'danger'
                      ? styles.fillDanger
                      : tone === 'warn'
                        ? styles.fillWarn
                        : styles.fillOk;
                  const textToneClass =
                    tone === 'danger'
                      ? styles.toneDanger
                      : tone === 'warn'
                        ? styles.toneWarn
                        : styles.toneOk;
                  return (
                    <div key={bar.id} className={styles.barRow}>
                      <div className={styles.barMeta}>
                        <span className={styles.barName}>
                          {bar.label} ({displayMode === 'used' ? t('popover.used') : t('popover.remaining')}):{' '}
                          <strong className={textToneClass}>{shownPercentText}</strong>
                        </span>
                        {bar.resetDisplay && <span className={styles.barStat}>{bar.resetDisplay}</span>}
                      </div>
                      <div className={styles.progressTrack}>
                        <div
                          className={`${styles.progressFill} ${fillToneClass}`}
                          data-tone={tone}
                          style={{ width: `${fillPct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })
        )}
      </div>
    </>
  );
}

export function TopbarPopover({
  kind,
  slot,
  quotaAlerts,
  onDismissQuotaAlert,
  loading = false,
  anchorLeft = 0,
  placement = 'bottom',
  onRefresh,
  onRunCompact,
  onOpenSettings,
  onClose,
}: TopbarPopoverProps) {
  const { t } = useI18n();
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const safeSlot: TopbarPanelSlot = slot || { available: false };
  const data = asRecord(safeSlot.data) || {};
  const settings = asRecord(safeSlot.settings) || undefined;

  const title =
    kind === 'context'
      ? t('popover.contextTitle')
      : kind === 'usage'
        ? t('popover.usageTitle')
        : t('popover.quotaTitle');

  const modelName = kind === 'context' && typeof data.model === 'string' ? data.model : null;
  const usageColorScheme =
    kind === 'usage' ? normalizeUsageColorScheme(settings?.colorScheme ?? data.colorScheme) : 'default';
  const usageInlineStyle =
    kind === 'usage' ? buildUsageSchemeInlineStyle(usageColorScheme) : undefined;

  return (
    <div
      ref={popoverRef}
      className={`${styles.popover} ${kind === 'usage' ? styles.popoverUsage : ''} ${placement === 'top' ? styles.popoverTop : ''}`.trim()}
      style={{ left: `${Math.max(0, anchorLeft)}px`, ...usageInlineStyle }}
      data-usage-color-scheme={kind === 'usage' ? usageColorScheme : undefined}
      role="dialog"
      aria-label={title}
      data-placement={placement}
      data-testid={`topbar-popover-${kind}`}
    >
      <div className={styles.header}>
        <div className={styles.headerTitleGroup}>
          <h3 className={styles.title}>{title}</h3>
          {modelName && (
            <span className={styles.badge} title={modelName}>
              {modelName}
            </span>
          )}
        </div>
        <div className={styles.headerActions}>
          {onOpenSettings && (
            <button
              type="button"
              className={`${styles.iconBtn} ${styles.gearBtn}`}
              onClick={() => onOpenSettings(PLUGIN_IDS[kind])}
              title={t('popover.openSettings')}
              aria-label={t('popover.openSettings')}
              data-testid={`popover-settings-${kind}`}
            >
              ⚙
            </button>
          )}
          {onRefresh && (
            <button
              type="button"
              className={styles.iconBtn}
              onClick={onRefresh}
              disabled={loading}
              data-testid={`popover-refresh-${kind}`}
            >
              {t('popover.refresh')}
            </button>
          )}
          <button
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            aria-label={t('common.close')}
            data-testid={`popover-close-${kind}`}
          >
            ×
          </button>
        </div>
      </div>

      <div className={styles.body}>
        {kind === 'context' && (
          <ContextPopoverBody
            data={data}
            available={safeSlot.available}
            onRunCompact={onRunCompact}
            t={t}
          />
        )}
        {kind === 'usage' && (
          <UsagePopoverBody
            data={data}
            settings={settings}
            available={safeSlot.available}
            panelRef={popoverRef}
            t={t}
          />
        )}
        {kind === 'quota' && (
          <QuotaPopoverBody
            data={data}
            settings={settings}
            available={safeSlot.available}
            quotaAlerts={quotaAlerts}
            onDismissQuotaAlert={onDismissQuotaAlert}
            t={t}
          />
        )}
      </div>
    </div>
  );
}
