import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n, type TranslateFn } from '../i18n';
import type {
  AccessChannel,
  BackgroundTasksListResponse,
  ContextDisplayLocation,
  QuotaAlertItem,
  RemoteStatusResponse,
  StopBackgroundTaskResponse,
  TopbarPanelSlot,
  TopbarPanels,
  WebAccessStatusResponse,
} from '../types';
import { BackgroundTasksPopover } from './BackgroundTasksPopover';
import { ChannelSwitcherPopover, type ChannelProbeEntry } from './ChannelSwitcherPopover';
import { CustomMenuPopover } from './CustomMenuPopover';
import { MobileQrPopover } from './MobileQrPopover';
import { TopbarPopover, type TopbarPopoverKind } from './TopbarPopover';
import { CHANNEL_SHORT_LABEL_KEY } from './webAccessHelpers';
import styles from './TopbarCapsules.module.css';

export type ConnectionStatus = 'connected' | 'connecting' | 'reconnecting' | 'disconnected' | 'error';

export type HostAdminTab = 'plugins' | 'customizations' | 'appearance' | 'commands' | 'doctor';

export interface TopbarCapsulesProps {
  panels?: TopbarPanels | null;
  loading?: boolean;
  connectionStatus?: ConnectionStatus;
  rpcConnected?: boolean;
  hubOrigin?: string | null;
  remoteStatus?: RemoteStatusResponse | null;
  remoteLoading?: boolean;
  webAccessStatus?: WebAccessStatusResponse | null;
  activeSessionId?: string | null;
  sessionTitle?: string | null;
  sessionRunning?: boolean;
  workspaceName?: string | null;
  branchName?: string | null;
  diffCount?: number;
  contextDisplayLocation?: ContextDisplayLocation;
  tasksData?: BackgroundTasksListResponse | null;
  tasksLoading?: boolean;
  activeProjectPath?: string | null;
  activeProjectName?: string | null;
  taskFilters?: { project: string; sessionId: string };
  onTaskFiltersChange?: (next: { project: string; sessionId: string }) => void;
  onRefreshTasks?: () => void;
  onStopTask?: (taskId: string) => Promise<StopBackgroundTaskResponse | void>;
  onSelectTaskSession?: (sessionId: string) => void;
  focusedTaskRequest?: { taskId: string; nonce: number } | null;
  openPopoverRequest?: { key: TopbarPopoverKind; nonce: number } | null;
  quotaAlerts?: QuotaAlertItem[];
  onDismissQuotaAlert?: (alertId: string) => void;
  onRefreshSession?: () => void;
  onOpenDiffReview?: () => void;
  pendingApprovalCount?: number;
  onOpenApprovals?: () => void;
  onPluginsChanged?: () => void;
  onRefreshTopbar?: () => void;
  onRefreshRemote?: () => void;
  onRefreshWebAccess?: () => void;
  onNavigateChannelUrl?: (url: string) => void;
  onRunCompact?: () => void;
  onOpenHostAdmin?: (initialTab?: HostAdminTab, selectedPluginId?: string) => void;
  onOpenPlugins?: () => void;
  onOpenCommandPalette?: () => void;
  onOpenDoctor?: () => void;
  onCapsuleClick?: (panelKey: 'context' | 'usage' | 'quota', slot: TopbarPanelSlot) => void;
  className?: string;
}

type CapsuleTone = 'muted' | 'accent' | 'warning' | 'danger' | 'neutral';
type ActivePopoverKey =
  | TopbarPopoverKind
  | 'mobile-qr'
  | 'channel-switcher'
  | 'tasks'
  | 'custom-menu'
  | null;

interface FormattedCapsule {
  key: 'context' | 'usage' | 'quota';
  label: string;
  valueText: string;
  available: boolean;
  tone: CapsuleTone;
  accentColor?: string;
  title: string;
  slot: TopbarPanelSlot;
}

function asFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function formatCompactNumber(num: number): string {
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`;
  return String(Math.round(num));
}

function formatContextCapsule(slot: TopbarPanelSlot | undefined, t: TranslateFn): FormattedCapsule {
  const safeSlot: TopbarPanelSlot = slot || { available: false };
  const label = t('topbar.capsuleContext');
  if (!safeSlot.available) {
    return {
      key: 'context',
      label,
      valueText: 'N/A',
      available: false,
      tone: 'muted',
      title: t('topbar.unavailable', { panel: label }),
      slot: safeSlot,
    };
  }

  const data = (safeSlot.data && typeof safeSlot.data === 'object' ? safeSlot.data : {}) as Record<string, unknown>;
  const used = asFiniteNumber(data.used ?? data.usedTokens);
  const budget = asFiniteNumber(data.budget);
  let percent = asFiniteNumber(data.percent ?? data.pct);
  if (percent === null && used !== null && budget !== null && budget > 0) {
    percent = (used / budget) * 100;
  }
  const speedObj = data.speed && typeof data.speed === 'object' ? (data.speed as Record<string, unknown>) : null;
  const speed = asFiniteNumber(speedObj?.tps ?? data.speed ?? data.tokPerSec);

  let valueText = t('topbar.ready');
  if (used !== null && percent !== null) {
    valueText = `${formatCompactNumber(used)} · ${Math.round(percent)}%`;
  } else if (percent !== null) {
    valueText = `${Math.round(percent)}%`;
  } else if (used !== null) {
    valueText = `${formatCompactNumber(used)} tok`;
  }
  if (speed !== null && speed > 0) {
    valueText += ` · ${Math.round(speed)}t/s`;
  }

  let tone: CapsuleTone = 'accent';
  if (percent !== null && percent >= 90) tone = 'danger';
  else if (percent !== null && percent >= 75) tone = 'warning';

  const modelStr =
    typeof data.model === 'string' && data.model
      ? ` · ${t('topbar.modelPrefix', { model: data.model })}`
      : '';
  return {
    key: 'context',
    label,
    valueText,
    available: true,
    tone,
    title: `${label} (${t('topbar.sourcePrefix', { source: safeSlot.source || 'host' })})${modelStr}`,
    slot: safeSlot,
  };
}

function formatUsageCapsule(slot: TopbarPanelSlot | undefined, t: TranslateFn): FormattedCapsule {
  const safeSlot: TopbarPanelSlot = slot || { available: false };
  const label = t('topbar.capsuleUsage');
  if (!safeSlot.available) {
    return {
      key: 'usage',
      label,
      valueText: 'N/A',
      available: false,
      tone: 'muted',
      title: t('topbar.unavailable', { panel: label }),
      slot: safeSlot,
    };
  }

  const data = (safeSlot.data && typeof safeSlot.data === 'object' ? safeSlot.data : {}) as Record<string, unknown>;
  const periods = data.periods && typeof data.periods === 'object' ? (data.periods as Record<string, unknown>) : null;
  const todayBucket = periods?.today && typeof periods.today === 'object' ? (periods.today as Record<string, unknown>) : null;
  const cost = asFiniteNumber(
    data.todayCost ?? todayBucket?.totalDisplayCost ?? todayBucket?.totalUsd ?? data.totalCost ?? data.totalUsd ?? data.costUsd ?? data.cost,
  );
  const tokens = asFiniteNumber(data.totalTokens ?? data.tokens);
  const calls = asFiniteNumber(data.callCount ?? data.calls ?? data.callsCount);
  const currencySymbol =
    typeof data.currencySymbol === 'string' && data.currencySymbol
      ? data.currencySymbol
      : data.currency === 'CNY'
        ? '¥'
        : '$';

  let valueText = t('topbar.ready');
  if (cost !== null) {
    valueText = `${currencySymbol}${cost.toFixed(cost > 0 && cost < 1 ? 3 : 2)}`;
  } else if (tokens !== null) {
    valueText = `${formatCompactNumber(tokens)} tok`;
  } else if (calls !== null) {
    valueText = t('topbar.calls', { count: calls });
  }

  return {
    key: 'usage',
    label,
    valueText,
    available: true,
    tone: 'neutral',
    title: `${label} (${t('topbar.sourcePrefix', { source: safeSlot.source || 'host' })})`,
    slot: safeSlot,
  };
}

const QUOTA_COLOR_ALIAS: Record<string, string> = {
  red: '#ef4444',
  danger: '#ef4444',
  amber: '#f59e0b',
  orange: '#f59e0b',
  warn: '#f59e0b',
  yellow: '#eab308',
  green: '#22c55e',
  ok: '#22c55e',
  blue: '#3b82f6',
  purple: '#8b5cf6',
  violet: '#8b5cf6',
  pink: '#ec4899',
  rose: '#ec4899',
  gray: '#71717a',
  grey: '#71717a',
  neutral: '#71717a',
};

function resolveQuotaRuleColor(raw: string): string {
  const s = raw.trim().toLowerCase();
  if (!s) return '';
  if (QUOTA_COLOR_ALIAS[s]) return QUOTA_COLOR_ALIAS[s];
  if (/^#[0-9a-f]{6}$/i.test(s)) return s;
  const m3 = s.match(/^#([0-9a-f]{3})$/i);
  if (m3) {
    const c = m3[1];
    return `#${c[0]}${c[0]}${c[1]}${c[1]}${c[2]}${c[2]}`;
  }
  return '';
}

function evaluateQuotaCapsuleColor(
  data: Record<string, unknown>,
  rawRules: unknown,
): { matched: boolean; color: string; tone?: CapsuleTone } {
  const rules = Array.isArray(rawRules)
    ? rawRules.map((r) => String(r))
    : ['any:remaining<=15:#ef4444', 'any:remaining<=35:#f59e0b'];

  type BucketItem = { pool: 'gemini' | 'claude' | 'other'; window: '5h' | 'weekly' | 'other'; rem: number };
  const items: BucketItem[] = [];
  const pushBucket = (pool: BucketItem['pool'], window: BucketItem['window'], obj: unknown) => {
    if (!obj || typeof obj !== 'object') return;
    const rec = obj as Record<string, unknown>;
    const rem = asFiniteNumber(rec.remainingFraction ?? rec.fraction);
    if (rem !== null) {
      items.push({ pool, window, rem: Math.max(0, Math.min(1, rem)) });
    }
  };

  if (Array.isArray(data.pools)) {
    for (const rawPool of data.pools) {
      if (!rawPool || typeof rawPool !== 'object') continue;
      const p = rawPool as Record<string, unknown>;
      const idStr = `${String(p.id || '')} ${String(p.title || '')} ${String(p.name || '')}`.toLowerCase();
      const pool: BucketItem['pool'] = idStr.includes('gemini')
        ? 'gemini'
        : idStr.includes('claude') || idStr.includes('3p')
          ? 'claude'
          : 'other';
      pushBucket(pool, '5h', p.fiveHourBucket);
      pushBucket(pool, 'weekly', p.weeklyBucket);
      if (!p.fiveHourBucket && !p.weeklyBucket) {
        pushBucket(pool, 'other', p);
      }
    }
  }
  if (items.length === 0) {
    pushBucket('gemini', 'other', data.gemini);
    pushBucket('claude', 'other', data.claude);
  }

  for (const rawRule of rules) {
    const m = rawRule.trim().match(/^([a-z0-9_]+):(remaining|used)(<=|<|>=|>)(\d+(?:\.\d+)?):(.+)$/i);
    if (!m) continue;
    const target = m[1].toLowerCase();
    const metric = m[2].toLowerCase();
    const op = m[3];
    const threshold = Number(m[4]);
    const color = resolveQuotaRuleColor(m[5]);
    if (!Number.isFinite(threshold) || !color) continue;

    const matching = items.filter((it) => {
      if (target === 'any') return true;
      if (target === 'any_5h') return it.window === '5h';
      if (target === 'any_weekly') return it.window === 'weekly';
      if (target === 'gemini') return it.pool === 'gemini';
      if (target === 'gemini_5h') return it.pool === 'gemini' && it.window === '5h';
      if (target === 'gemini_weekly') return it.pool === 'gemini' && it.window === 'weekly';
      if (target === 'claude') return it.pool === 'claude';
      if (target === 'claude_5h') return it.pool === 'claude' && it.window === '5h';
      if (target === 'claude_weekly') return it.pool === 'claude' && it.window === 'weekly';
      return false;
    });

    for (const it of matching) {
      const valPct = metric === 'used' ? (1 - it.rem) * 100 : it.rem * 100;
      const eps = 1e-6;
      const hit =
        (op === '<=' && valPct <= threshold + eps) ||
        (op === '<' && valPct < threshold - eps) ||
        (op === '>=' && valPct >= threshold - eps) ||
        (op === '>' && valPct > threshold + eps);
      if (hit) {
        const tone: CapsuleTone | undefined =
          color === '#ef4444' ? 'danger' : color === '#f59e0b' ? 'warning' : undefined;
        return { matched: true, color, tone };
      }
    }
  }
  return { matched: false, color: '' };
}

function formatQuotaPct(
  bucket: Record<string, unknown> | null,
  displayMode: 'remaining' | 'used',
): string | null {
  if (!bucket) return null;
  const f = asFiniteNumber(bucket.remainingFraction ?? bucket.fraction);
  if (f !== null) {
    const clamped = Math.max(0, Math.min(1, f));
    const pct = displayMode === 'used' ? Math.round((1 - clamped) * 100) : Math.round(clamped * 100);
    return `${pct}%`;
  }
  if (displayMode === 'used' && typeof bucket.usedPercentText === 'string' && bucket.usedPercentText) {
    return bucket.usedPercentText;
  }
  if (typeof bucket.percentText === 'string' && bucket.percentText) {
    return bucket.percentText;
  }
  return null;
}

function formatQuotaCapsule(slot: TopbarPanelSlot | undefined, t: TranslateFn): FormattedCapsule {
  const safeSlot: TopbarPanelSlot = slot || { available: false };
  const label = t('topbar.capsuleQuota');
  if (!safeSlot.available) {
    return {
      key: 'quota',
      label,
      valueText: 'N/A',
      available: false,
      tone: 'muted',
      title: t('topbar.unavailable', { panel: label }),
      slot: safeSlot,
    };
  }

  const data = (safeSlot.data && typeof safeSlot.data === 'object' ? safeSlot.data : {}) as Record<string, unknown>;
  const settings =
    safeSlot.settings && typeof safeSlot.settings === 'object'
      ? (safeSlot.settings as unknown as Record<string, unknown>)
      : {};
  const displayMode: 'remaining' | 'used' = settings.quotaDisplayMode === 'used' ? 'used' : 'remaining';
  const countdownMode =
    typeof settings.topbarCountdownMode === 'string' ? settings.topbarCountdownMode : 'off';

  const gemini = data.gemini && typeof data.gemini === 'object' ? (data.gemini as Record<string, unknown>) : null;
  const claude = data.claude && typeof data.claude === 'object' ? (data.claude as Record<string, unknown>) : null;

  let valueText = t('topbar.ready');
  let minFraction: number | null = null;

  if (gemini || claude) {
    const gf = asFiniteNumber(gemini?.remainingFraction ?? gemini?.fraction);
    const cf = asFiniteNumber(claude?.remainingFraction ?? claude?.fraction);
    const gText = formatQuotaPct(gemini, displayMode);
    const cText = formatQuotaPct(claude, displayMode);
    const parts: string[] = [];
    if (gText) parts.push(`G ${gText}`);
    if (cText) parts.push(`C ${cText}`);
    if (parts.length > 0) valueText = parts.join(' · ');

    const fracs = [gf, cf].filter((v): v is number => v !== null);
    if (fracs.length > 0) minFraction = Math.min(...fracs);
  } else if (typeof data.percentText === 'string' && data.percentText) {
    valueText = data.percentText;
  } else {
    const pct = asFiniteNumber(data.percent ?? data.pct);
    if (pct !== null) {
      const shown = displayMode === 'used' ? Math.max(0, Math.min(100, 100 - Math.round(pct))) : Math.round(pct);
      valueText = `${shown}%`;
      minFraction = pct / 100;
    }
  }

  if (countdownMode !== 'off' && Array.isArray(data.pools)) {
    let fiveHText = '';
    let weekText = '';
    for (const rawPool of data.pools) {
      if (!rawPool || typeof rawPool !== 'object') continue;
      const p = rawPool as Record<string, unknown>;
      const fh = p.fiveHourBucket as Record<string, unknown> | undefined;
      const wk = p.weeklyBucket as Record<string, unknown> | undefined;
      if (!fiveHText && typeof fh?.countdownText === 'string' && fh.countdownText) {
        fiveHText = fh.countdownText;
      }
      if (!weekText && typeof wk?.countdownText === 'string' && wk.countdownText) {
        weekText = wk.countdownText;
      }
    }
    const cdParts: string[] = [];
    if ((countdownMode === '5h' || countdownMode === 'both') && fiveHText) cdParts.push(`5H:${fiveHText}`);
    if ((countdownMode === 'weekly' || countdownMode === 'both') && weekText) cdParts.push(`W:${weekText}`);
    if (cdParts.length > 0) {
      valueText = `${valueText} (${cdParts.join(' · ')})`;
    }
  }

  const ruleEval = evaluateQuotaCapsuleColor(data, settings.capsuleColorRules);
  let tone: CapsuleTone = 'neutral';
  let accentColor: string | undefined;
  if (ruleEval.matched) {
    if (ruleEval.tone) {
      tone = ruleEval.tone;
    } else {
      accentColor = ruleEval.color;
    }
  } else if (minFraction !== null) {
    if (minFraction <= 0.1) tone = 'danger';
    else if (minFraction <= 0.25) tone = 'warning';
  }

  return {
    key: 'quota',
    label,
    valueText,
    available: true,
    tone,
    ...(accentColor ? { accentColor } : {}),
    title: `${label} (${t('topbar.sourcePrefix', { source: safeSlot.source || 'host' })})`,
    slot: safeSlot,
  };
}

function getToneClass(tone: CapsuleTone): string {
  switch (tone) {
    case 'muted':
      return styles.capsuleMuted;
    case 'accent':
      return styles.capsuleAccent;
    case 'warning':
      return styles.capsuleWarning;
    case 'danger':
      return styles.capsuleDanger;
    default:
      return '';
  }
}

function getConnectionMeta(status: ConnectionStatus, t: TranslateFn): { label: string; dotClass: string } {
  switch (status) {
    case 'connected':
      return { label: t('topbar.sse.connected'), dotClass: styles.dotConnected };
    case 'connecting':
      return { label: t('topbar.sse.connecting'), dotClass: styles.dotConnecting };
    case 'reconnecting':
      return { label: t('topbar.sse.reconnecting'), dotClass: styles.dotConnecting };
    case 'error':
      return { label: t('topbar.sse.error'), dotClass: styles.dotDisconnected };
    default:
      return { label: t('topbar.sse.disconnected'), dotClass: styles.dotDisconnected };
  }
}

function MenuHamburgerIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2.5 4.25h11M2.5 8h11M2.5 11.75h11"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function TasksPulseIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2" y="3" width="12" height="10" rx="2" stroke="currentColor" strokeWidth="1.35" />
      <path d="M5 7l2 2 4-3.5" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function TopbarCapsules({
  panels,
  loading = false,
  connectionStatus = 'connected',
  rpcConnected = true,
  hubOrigin,
  remoteStatus,
  remoteLoading = false,
  webAccessStatus,
  activeSessionId,
  sessionTitle,
  sessionRunning = false,
  workspaceName,
  branchName,
  diffCount = 0,
  contextDisplayLocation,
  tasksData,
  tasksLoading = false,
  activeProjectPath,
  activeProjectName,
  taskFilters,
  onTaskFiltersChange,
  onRefreshTasks,
  onStopTask,
  onSelectTaskSession,
  focusedTaskRequest,
  openPopoverRequest,
  quotaAlerts,
  onDismissQuotaAlert,
  onRefreshSession,
  onOpenDiffReview,
  pendingApprovalCount = 0,
  onOpenApprovals,
  onPluginsChanged,
  onRefreshTopbar,
  onRefreshRemote,
  onRefreshWebAccess,
  onNavigateChannelUrl,
  onRunCompact,
  onOpenHostAdmin,
  onOpenPlugins,
  onOpenCommandPalette,
  onOpenDoctor,
  onCapsuleClick,
  className,
}: TopbarCapsulesProps) {
  const { t } = useI18n();

  const [activePopover, setActivePopover] = useState<ActivePopoverKey>(null);

  useEffect(() => {
    if (focusedTaskRequest?.taskId) {
      setActivePopover('tasks');
    }
  }, [focusedTaskRequest?.taskId, focusedTaskRequest?.nonce]);
  const [anchorLeft, setAnchorLeft] = useState<number>(0);
  const [channelProbeCache, setChannelProbeCache] = useState<Record<string, ChannelProbeEntry>>({});

  const rootRef = useRef<HTMLDivElement | null>(null);
  const popoverLayerRef = useRef<HTMLDivElement | null>(null);
  const mobileQrAnchorRef = useRef<HTMLDivElement | null>(null);
  const channelSwitcherAnchorRef = useRef<HTMLDivElement | null>(null);
  const tasksAnchorRef = useRef<HTMLDivElement | null>(null);
  const customMenuAnchorRef = useRef<HTMLDivElement | null>(null);
  const capsuleRefs = useRef<Partial<Record<'context' | 'usage' | 'quota', HTMLButtonElement | null>>>({});

  const closePopover = useCallback(() => {
    setActivePopover(null);
  }, []);

  const openPopoverForKey = useCallback((key: TopbarPopoverKind) => {
    const rootEl = rootRef.current;
    const btnEl = capsuleRefs.current[key];
    if (rootEl && btnEl) {
      const rootRect = rootEl.getBoundingClientRect();
      const btnRect = btnEl.getBoundingClientRect();
      const rawLeft = btnRect.left - rootRect.left;
      const viewportW =
        typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : rootRect.width;
      const popoverWidth =
        key === 'usage'
          ? Math.min(1040, Math.max(360, viewportW - 24))
          : Math.min(408, Math.max(320, viewportW - 24));
      const maxLeft = Math.max(0, rootRect.width - popoverWidth);
      setAnchorLeft(Math.max(0, Math.min(rawLeft, maxLeft)));
    } else {
      setAnchorLeft(0);
    }
    setActivePopover(key);
  }, []);

  useEffect(() => {
    if (openPopoverRequest?.key) {
      openPopoverForKey(openPopoverRequest.key);
    }
  }, [openPopoverRequest?.key, openPopoverRequest?.nonce, openPopoverForKey]);

  useEffect(() => {
    if (!activePopover) return;

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setActivePopover(null);
      }
    };

    const onPointerDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;

      if (activePopover === 'mobile-qr') {
        if (mobileQrAnchorRef.current?.contains(target)) return;
      } else if (activePopover === 'channel-switcher') {
        if (channelSwitcherAnchorRef.current?.contains(target)) return;
      } else if (activePopover === 'tasks') {
        if (tasksAnchorRef.current?.contains(target)) return;
      } else if (activePopover === 'custom-menu') {
        if (customMenuAnchorRef.current?.contains(target)) return;
      } else {
        const triggerBtn = capsuleRefs.current[activePopover];
        if (triggerBtn?.contains(target)) return;
        if (popoverLayerRef.current?.contains(target)) return;
      }

      setActivePopover(null);
    };

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [activePopover]);

  const handleCapsuleToggle = (cap: FormattedCapsule) => {
    onCapsuleClick?.(cap.key, cap.slot);

    if (activePopover === cap.key) {
      setActivePopover(null);
      return;
    }

    openPopoverForKey(cap.key);
  };

  const panelLocation: ContextDisplayLocation =
    panels?.context?.settings?.displayLocation === 'composer' ? 'composer' : 'topbar';
  const effectiveContextLocation: ContextDisplayLocation = contextDisplayLocation ?? panelLocation;
  const showContextCapsule = Boolean(
    panels?.context?.available === true && effectiveContextLocation === 'topbar',
  );

  useEffect(() => {
    if (!showContextCapsule && activePopover === 'context') {
      setActivePopover(null);
    }
  }, [showContextCapsule, activePopover]);

  const capsules: FormattedCapsule[] = [
    ...(showContextCapsule ? [formatContextCapsule(panels?.context, t)] : []),
    formatUsageCapsule(panels?.usage, t),
    formatQuotaCapsule(panels?.quota, t),
  ];

  const conn = getConnectionMeta(connectionStatus, t);
  const hasConnectionAlert = connectionStatus !== 'connected' || !rpcConnected;
  const runningTasksCount =
    tasksData?.totalRunningCount ??
    tasksData?.runningCount ??
    (tasksData?.running ? tasksData.running.length : 0);

  const openTab = (tab: HostAdminTab, selectedPluginId?: string, dedicated?: () => void) => {
    setActivePopover(null);
    if (dedicated && !selectedPluginId) {
      dedicated();
      return;
    }
    onOpenHostAdmin?.(tab, selectedPluginId);
  };

  const activeCapsuleSlot =
    activePopover === 'context'
      ? panels?.context
      : activePopover === 'usage'
        ? panels?.usage
        : activePopover === 'quota'
          ? panels?.quota
          : undefined;

  const currentWebChannel = (webAccessStatus?.channel as AccessChannel | undefined) || undefined;
  const currentChannelLabel =
    currentWebChannel && CHANNEL_SHORT_LABEL_KEY[currentWebChannel]
      ? t(CHANNEL_SHORT_LABEL_KEY[currentWebChannel])
      : t('webAccess.channelShort.loopback');
  const currentChannelProbe = currentWebChannel ? channelProbeCache[currentWebChannel] : undefined;
  const currentChannelRtt =
    currentChannelProbe?.state === 'ok' && typeof currentChannelProbe.rttMs === 'number'
      ? currentChannelProbe.rttMs
      : currentChannelProbe?.cachedRttMs;
  const channelCapsuleText =
    typeof currentChannelRtt === 'number'
      ? `${currentChannelLabel} · ${currentChannelRtt} ms`
      : currentChannelLabel;

  return (
    <div ref={rootRef} className={`${styles.root} ${className || ''}`.trim()}>
      <div className={styles.leftGroup}>
        <span className={styles.brandMark} aria-hidden="true">
          A
        </span>
        {sessionTitle && (
          <>
            <span
              className={styles.sessionTitle}
              title={sessionTitle}
              data-testid="topbar-session-title"
            >
              {sessionTitle}
            </span>
            <span
              className={`${styles.sessionStatusBadge} ${
                sessionRunning ? styles.sessionStatusRunning : styles.sessionStatusIdle
              }`}
              data-testid="topbar-session-status"
            >
              <span className={styles.sessionStatusDot} aria-hidden="true" />
              <span>{sessionRunning ? t('topbar.sessionRunning') : t('topbar.sessionIdle')}</span>
            </span>
          </>
        )}
        {(workspaceName || branchName) && (
          <span
            className={styles.workspaceChip}
            title={[workspaceName, branchName].filter(Boolean).join(' · ')}
            data-testid="topbar-workspace-chip"
          >
            {workspaceName && <span className={styles.workspaceName}>{workspaceName}</span>}
            {branchName && <span className={styles.branchTag}>{branchName}</span>}
          </span>
        )}
        {diffCount > 0 && onOpenDiffReview && (
          <button
            type="button"
            className={styles.diffBadgeBtn}
            onClick={onOpenDiffReview}
            data-testid="topbar-review-btn"
          >
            {t('topbar.diffReview', { count: diffCount })}
          </button>
        )}
      </div>

      <div className={styles.capsules} aria-label={t('topbar.capsulesAria')}>
        {onOpenApprovals && (
          <button
            type="button"
            className={`${styles.capsule} ${styles.capsuleInteractive} ${
              pendingApprovalCount > 0 ? styles.toneWarning : styles.toneMuted
            }`}
            data-testid="topbar-approvals-btn"
            data-pending-count={pendingApprovalCount}
            aria-label={t('approvals.badgeAria', { count: pendingApprovalCount })}
            title={t('approvals.badgeAria', { count: pendingApprovalCount })}
            onClick={onOpenApprovals}
          >
            <span className={styles.capsuleLabel}>{t('approvals.badgeLabel')}</span>
            {pendingApprovalCount > 0 && (
              <span className={styles.capsuleValue} data-testid="topbar-approvals-count">
                {pendingApprovalCount}
              </span>
            )}
          </button>
        )}
        {capsules.map((cap) => {
          const toneClass = getToneClass(cap.tone);
          const isActive = activePopover === cap.key;
          return (
            <button
              key={cap.key}
              ref={(el) => {
                capsuleRefs.current[cap.key] = el;
              }}
              type="button"
              data-capsule={cap.key}
              data-available={cap.available ? 'true' : 'false'}
              aria-haspopup="dialog"
              aria-expanded={isActive}
              title={cap.title}
              className={`${styles.capsule} ${toneClass} ${styles.capsuleInteractive} ${isActive ? styles.capsuleActive : ''}`.trim()}
              style={cap.accentColor ? { borderColor: cap.accentColor, color: cap.accentColor } : undefined}
              onClick={() => handleCapsuleToggle(cap)}
            >
              <span className={styles.capsuleLabel}>{cap.label}</span>
              <span className={styles.capsuleValue}>{loading && !panels ? '...' : cap.valueText}</span>
            </button>
          );
        })}
        {onRefreshTopbar && (
          <button
            type="button"
            className={styles.triggerBtn}
            title={t('topbar.refresh')}
            aria-label={t('topbar.refresh')}
            disabled={loading}
            onClick={onRefreshTopbar}
          >
            ↻
          </button>
        )}
      </div>

      {activePopover &&
        activePopover !== 'mobile-qr' &&
        activePopover !== 'channel-switcher' &&
        activePopover !== 'tasks' &&
        activePopover !== 'custom-menu' && (
          <div ref={popoverLayerRef}>
            <TopbarPopover
              kind={activePopover}
              slot={activeCapsuleSlot}
              quotaAlerts={quotaAlerts}
              onDismissQuotaAlert={onDismissQuotaAlert}
              loading={loading}
              anchorLeft={anchorLeft}
              onRefresh={onRefreshTopbar}
              onOpenSettings={(pluginId) => {
                openTab('plugins', pluginId, onOpenPlugins);
              }}
              onRunCompact={
                onRunCompact
                  ? () => {
                      onRunCompact();
                      closePopover();
                    }
                  : undefined
              }
              onClose={closePopover}
            />
          </div>
        )}

      <div className={styles.rightGroup}>
        <div
          className={`${styles.statusPill} ${hasConnectionAlert ? styles.statusPillAlert : ''}`.trim()}
          data-connection={connectionStatus}
          data-alert={hasConnectionAlert ? 'true' : 'false'}
          title={hubOrigin ? `${conn.label} · Hub: ${hubOrigin}` : conn.label}
        >
          <span className={`${styles.statusDot} ${conn.dotClass}`} aria-hidden="true" />
          <span className={styles.statusLabelText}>{conn.label}</span>
          {!rpcConnected && <span className={styles.rpcWarn}>· {t('topbar.rpc.disconnected')}</span>}
        </div>

        <div ref={channelSwitcherAnchorRef} className={styles.mobileQrAnchor}>
          <button
            type="button"
            className={`${styles.triggerBtn} ${activePopover === 'channel-switcher' ? styles.triggerBtnActive : ''}`.trim()}
            onClick={() => {
              const next = activePopover === 'channel-switcher' ? null : 'channel-switcher';
              setActivePopover(next);
              if (next === 'channel-switcher') onRefreshWebAccess?.();
            }}
            title={t('channelSwitcher.title')}
            aria-haspopup="dialog"
            aria-expanded={activePopover === 'channel-switcher'}
            data-testid="topbar-channel-switcher-btn"
          >
            <span>{channelCapsuleText}</span>
            <span aria-hidden="true">▾</span>
          </button>

          {activePopover === 'channel-switcher' && (
            <ChannelSwitcherPopover
              status={webAccessStatus}
              activeSessionId={activeSessionId}
              probeCache={channelProbeCache}
              onProbeCacheChange={setChannelProbeCache}
              onRefreshStatus={onRefreshWebAccess}
              onNavigate={onNavigateChannelUrl}
              onClose={closePopover}
            />
          )}
        </div>

        <div ref={tasksAnchorRef} className={styles.mobileQrAnchor}>
          <button
            type="button"
            className={`${styles.triggerBtn} ${runningTasksCount > 0 ? styles.triggerBtnAccent : ''} ${activePopover === 'tasks' ? styles.triggerBtnActive : ''}`.trim()}
            onClick={() => {
              const next = activePopover === 'tasks' ? null : 'tasks';
              setActivePopover(next);
              if (next === 'tasks') onRefreshTasks?.();
            }}
            title={t('topbar.tasks')}
            aria-haspopup="dialog"
            aria-expanded={activePopover === 'tasks'}
            data-testid="topbar-tasks-btn"
          >
            <TasksPulseIcon />
            <span className={styles.tasksBtnLabel}>{t('topbar.tasks')}</span>
            {runningTasksCount > 0 && (
              <span className={styles.tasksCountBadge} data-testid="topbar-tasks-badge">
                {runningTasksCount}
              </span>
            )}
          </button>

          {activePopover === 'tasks' && (
            <BackgroundTasksPopover
              tasksData={tasksData}
              loading={tasksLoading}
              channel={webAccessStatus?.channel || 'loopback'}
              permissionLevel={webAccessStatus?.permissionLevel || 'L2'}
              activeSessionId={activeSessionId}
              activeSessionTitle={sessionTitle}
              activeProjectPath={activeProjectPath}
              activeProjectName={activeProjectName}
              filterProject={taskFilters?.project}
              filterSessionId={taskFilters?.sessionId}
              onFiltersChange={onTaskFiltersChange}
              onRefresh={onRefreshTasks}
              onStopTask={onStopTask}
              onSelectSession={onSelectTaskSession}
              focusedTaskRequest={focusedTaskRequest}
              onClose={closePopover}
            />
          )}
        </div>

        <div ref={mobileQrAnchorRef} className={styles.mobileQrAnchor}>
          {activePopover === 'mobile-qr' && (
            <MobileQrPopover
              remoteStatus={remoteStatus}
              remoteLoading={remoteLoading}
              onRefreshRemote={onRefreshRemote}
              onOpenSettings={(pluginId) => {
                openTab('plugins', pluginId, onOpenPlugins);
              }}
              onClose={closePopover}
            />
          )}
        </div>

        <div ref={customMenuAnchorRef} className={styles.mobileQrAnchor}>
          <button
            type="button"
            className={`${styles.triggerBtn} ${styles.menuTriggerBtn} ${activePopover === 'custom-menu' ? styles.triggerBtnActive : ''}`.trim()}
            onClick={() => setActivePopover((prev) => (prev === 'custom-menu' ? null : 'custom-menu'))}
            title={t('topbar.customMenu')}
            aria-label={t('topbar.customMenu')}
            aria-haspopup="menu"
            aria-expanded={activePopover === 'custom-menu'}
            data-testid="topbar-custom-menu-btn"
          >
            <MenuHamburgerIcon />
          </button>

          {activePopover === 'custom-menu' && (
            <CustomMenuPopover
              connectionLabel={conn.label}
              connectionStatus={connectionStatus}
              rpcConnected={rpcConnected}
              channelLabel={channelCapsuleText}
              channel={webAccessStatus?.channel || 'loopback'}
              permissionLevel={webAccessStatus?.permissionLevel || 'L2'}
              panels={panels}
              runningTasksCount={runningTasksCount}
              onRefreshSession={onRefreshSession}
              onOpenHostAdmin={(tab, pluginId) => {
                if (tab === 'plugins') {
                  openTab('plugins', pluginId, onOpenPlugins);
                } else if (tab === 'commands') {
                  openTab('commands', undefined, onOpenCommandPalette);
                } else if (tab === 'doctor') {
                  openTab('doctor', undefined, onOpenDoctor);
                } else {
                  openTab(tab || 'appearance', pluginId);
                }
              }}
              onOpenMobileQr={() => setActivePopover('mobile-qr')}
              onOpenTasks={() => {
                setActivePopover('tasks');
                onRefreshTasks?.();
              }}
              onPluginsChanged={onPluginsChanged}
              onClose={closePopover}
            />
          )}
        </div>
      </div>
    </div>
  );
}
