import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useI18n } from '../i18n';
import { compressImageFile } from '../store/image';
import {
  formatCompactModelBadge,
  groupModelsForPicker,
  normalizeModelCatalog
} from '../store/modelCatalog';
import { sanitizePresets } from '../store/useRemoteStore';
import type {
  BackendModelGroup,
  ChatMode,
  ComposerPreset,
  ComposerQuickPrompt,
  ComposerSettingsDto,
  ComposerStateResponse,
  DispatchMode,
  ImageAttachment,
  ModelCatalogTree,
  ModelOption,
  ModelPickerGroup,
  OrchestratorMasterKey,
  OrchestratorThinkingMap,
  OrchestratorThinkingTier,
  PermissionInfo,
  PermissionLevel,
  QueuedMessage,
  TelemetryPanels
} from '../types';
import {
  detectHighRiskPrompt,
  getGhostSuggestions,
  normalizeCacheHitRatePct,
  resolveQuickPrompts,
  truncateGhostLabel
} from './composerUtils';
import { ModelPickerSheet } from './ModelPickerSheet';
import styles from './Composer.module.css';

export interface ComposerProps {
  text: string;
  images: ImageAttachment[];
  presets: ComposerPreset[];
  models: Array<ModelOption | string>;
  modelGroups?: ModelPickerGroup[];
  backendModelGroups?: BackendModelGroup[];
  modelTree?: ModelCatalogTree | null;
  selectedModelId: string;
  orchestratorThinking?: OrchestratorThinkingMap;
  activeOrchestratorMaster?: OrchestratorMasterKey | null;
  chatMode: ChatMode;
  dispatchMode?: DispatchMode;
  permissionLevel: PermissionLevel;
  permissionInfo?: PermissionInfo | null;
  bootstrapping?: boolean;
  running: boolean;
  voiceSupported: boolean;
  activeSessionId?: string;
  queue?: QueuedMessage[];
  telemetry?: TelemetryPanels;
  composerSettings?: ComposerSettingsDto;
  quickPrompts?: ComposerQuickPrompt[];
  frequentPrompts?: string[];
  composerState?: ComposerStateResponse | null;
  onTextChange: (next: string) => void;
  onAddImage: (img: ImageAttachment) => void;
  onRemoveImage: (id: string) => void;
  onModelChange: (modelId: string) => void;
  onSelectOrchestrator?: (
    modelId: string,
    masterKey: OrchestratorMasterKey,
    thinkingLevel: OrchestratorThinkingTier
  ) => void;
  onOpenModelPicker?: () => void;
  onOpenTelemetry?: () => void;
  onCompact?: () => Promise<boolean> | void;
  onChatModeChange: (mode: ChatMode) => void;
  onDispatchModeChange?: (mode: DispatchMode) => void;
  onSend: (overrideDispatch?: DispatchMode) => void;
  onCancel: () => void;
  onOptimize: () => Promise<string | null | void>;
  onSteerQueueItem?: (id: string) => Promise<void> | void;
  onEditQueueItem?: (id: string) => void;
  onRetryQueueItem?: (id: string) => Promise<void> | void;
  onSendQueueToSideChat?: (id: string) => Promise<void> | void;
  onRemoveQueueItem?: (id: string) => Promise<void> | void;
}

const PERM_LEVEL_KEYS: PermissionLevel[] = ['L0', 'L1', 'L2'];

const TEXTAREA_MIN_HEIGHT = 66; // 3 lines default
const TEXTAREA_MAX_HEIGHT = 156;

function SendArrowIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 12h14" />
      <path d="m12 5 7 7-7 7" />
    </svg>
  );
}

function SparkleIcon({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" />
      <path d="M20 3v4" />
      <path d="M22 5h-4" />
    </svg>
  );
}

function SpinnerIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeOpacity="0.24" strokeWidth="1.8" />
      <path
        d="M8 2.5A5.5 5.5 0 0 1 13.5 8"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function UndoIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11" />
    </svg>
  );
}

function OrchestratorIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-testid="model-orchestrator-icon"
      style={{ flexShrink: 0 }}
    >
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="18" cy="6" r="2.5" />
      <circle cx="12" cy="18" r="2.5" />
      <path d="M8.3 7.2 15.7 7.2" />
      <path d="M7.3 8.2 10.7 15.8" />
      <path d="M16.7 8.2 13.3 15.8" />
    </svg>
  );
}

function fmtCtxTok(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '0';
  const n = Math.max(0, Number(v));
  if (n >= 1e6) return `${(n / 1e6).toFixed(2).replace(/\.?0+$/, '')}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, '')}K`;
  return String(Math.round(n));
}

export function Composer(props: ComposerProps) {
  const {
    text,
    images,
    presets,
    models,
    modelGroups,
    backendModelGroups,
    modelTree,
    selectedModelId,
    orchestratorThinking,
    activeOrchestratorMaster,
    chatMode,
    dispatchMode = 'queue',
    permissionLevel,
    permissionInfo,
    bootstrapping = false,
    running,
    voiceSupported,
    activeSessionId,
    queue,
    telemetry,
    composerSettings,
    quickPrompts,
    frequentPrompts,
    composerState,
    onTextChange,
    onAddImage,
    onRemoveImage,
    onModelChange,
    onSelectOrchestrator,
    onOpenModelPicker,
    onOpenTelemetry,
    onCompact: _onCompact,
    onChatModeChange,
    onSend,
    onCancel,
    onOptimize,
    onSteerQueueItem,
    onEditQueueItem,
    onRetryQueueItem,
    onSendQueueToSideChat,
    onRemoveQueueItem
  } = props;

  const { locale, t } = useI18n();
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [permOpen, setPermOpen] = useState(false);
  const [localModelPickerOpen, setLocalModelPickerOpen] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [preOptimizeText, setPreOptimizeText] = useState<string | null>(null);
  const [busyQueueIds, setBusyQueueIds] = useState<Record<string, boolean>>({});
  const [pendingHighRisk, setPendingHighRisk] = useState<{
    labels: string[];
    overrideDispatch?: DispatchMode;
  } | null>(null);
  const [quickFade, setQuickFade] = useState<'none' | 'right' | 'left' | 'both'>('right');
  const [kbdOffset, setKbdOffset] = useState(0);
  const [isFocused, setIsFocused] = useState(false);

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const quickBarRef = useRef<HTMLDivElement | null>(null);

  const isReadOnly = permissionLevel === 'L0' && !bootstrapping;
  const isInputDisabled = isReadOnly || bootstrapping;
  const sessionQueue = useMemo(() => {
    if (!Array.isArray(queue) || queue.length === 0) return [];
    if (!activeSessionId) return queue;
    return queue.filter((q) => {
      const sid = q.sessionId || q.cascadeId || '';
      return !sid || sid === activeSessionId;
    });
  }, [queue, activeSessionId]);

  const runQueueAction = async (
    id: string,
    fn?: (itemId: string) => Promise<void> | void
  ) => {
    if (!fn) return;
    setBusyQueueIds((prev) => ({ ...prev, [id]: true }));
    try {
      await fn(id);
    } finally {
      setBusyQueueIds((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }
  };

  const safePresets = useMemo(() => sanitizePresets(presets), [presets]);
  const catalog = useMemo(
    () => normalizeModelCatalog(models, backendModelGroups, modelTree),
    [models, backendModelGroups, modelTree]
  );
  const pickerGroups = useMemo(
    () =>
      Array.isArray(modelGroups) && modelGroups.length > 0
        ? modelGroups
        : groupModelsForPicker(models, backendModelGroups, undefined, modelTree),
    [modelGroups, models, backendModelGroups, modelTree]
  );

  const effectiveModelId = useMemo(() => {
    if (catalog.some((m) => m.id === selectedModelId)) return selectedModelId;
    return catalog[0]?.id || '';
  }, [catalog, selectedModelId]);

  const modelBadge = useMemo(() => {
    const raw = formatCompactModelBadge(
      effectiveModelId,
      models,
      backendModelGroups,
      activeOrchestratorMaster
        ? { master: activeOrchestratorMaster, thinkingMap: orchestratorThinking }
        : null,
      modelTree
    );
    if (raw.isOrchestrator && raw.shortName === '编排') {
      return {
        ...raw,
        name: t('model.orchestratorGroup'),
        shortName: t('model.orchestratorShort'),
        full: raw.tag ? `${t('model.orchestratorShort')} ${raw.tag}` : t('model.orchestratorGroup')
      };
    }
    if (raw.name === '选择模型') {
      return {
        ...raw,
        name: t('model.selectTitle'),
        shortName: t('model.selectShort'),
        full: t('model.selectTitle')
      };
    }
    return raw;
  }, [effectiveModelId, models, backendModelGroups, modelTree, activeOrchestratorMaster, orchestratorThinking, t]);

  const permDetails = useMemo(() => {
    if (permissionInfo?.levels && permissionInfo.levels.length > 0 && locale.startsWith('zh')) {
      return permissionInfo.levels;
    }
    return PERM_LEVEL_KEYS.map((lvl) => ({
      level: lvl,
      label: t(`perm.${lvl}.label`),
      description: t(`perm.${lvl}.desc`)
    }));
  }, [permissionInfo, locale, t]);

  const resolvedQuickPrompts = useMemo(
    () => resolveQuickPrompts(quickPrompts, locale),
    [quickPrompts, locale]
  );

  const ctxData = telemetry?.context?.available ? telemetry.context.data : undefined;
  const ctxUsed = ctxData ? (ctxData.usedTokens ?? ctxData.used ?? null) : null;
  const ctxLimit = ctxData ? (ctxData.maxTokens ?? ctxData.budget ?? null) : null;
  const ctxPct =
    ctxData && typeof ctxData.percent === 'number'
      ? Math.round(ctxData.percent)
      : ctxData && typeof ctxData.usageRatio === 'number'
        ? Math.round(ctxData.usageRatio * 100)
        : ctxUsed !== null && ctxLimit && ctxLimit > 0
          ? Math.round((ctxUsed / ctxLimit) * 100)
          : null;
  const ctxRiskRaw = ctxData?.cacheCliffRisk || ctxData?.riskLevel || '';
  const ctxLevel: 'ok' | 'warn' | 'critical' =
    ctxRiskRaw === 'critical' || (ctxPct !== null && ctxPct >= 92)
      ? 'critical'
      : ctxRiskRaw === 'warn' || (ctxPct !== null && ctxPct >= 80)
        ? 'warn'
        : 'ok';
  const autoCompactPct =
    composerSettings?.autoCompactThresholdTokens && ctxLimit && ctxLimit > 0
      ? Math.round((composerSettings.autoCompactThresholdTokens / ctxLimit) * 100)
      : 80;
  const showQuickBar = composerSettings?.showQuickBar !== false && !isReadOnly;
  const ghostEnabled = composerSettings?.ghostSuggest !== false && !isReadOnly;

  const ghostSuggestions = useMemo(() => {
    if (!ghostEnabled) return [];
    return getGhostSuggestions({
      text,
      frequentPrompts,
      quickPrompts: resolvedQuickPrompts,
      composerState,
      contextUsagePct: ctxPct,
      autoCompactThreshold: autoCompactPct
    });
  }, [
    ghostEnabled,
    text,
    frequentPrompts,
    resolvedQuickPrompts,
    composerState,
    ctxPct,
    autoCompactPct
  ]);

  const showGhostChip =
    ghostSuggestions.length > 0 &&
    (text.trim().length > 0 || (ctxPct !== null && ctxPct >= autoCompactPct));

  const updateQuickFade = () => {
    const el = quickBarRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    if (maxScroll <= 4) {
      setQuickFade('none');
      return;
    }
    const leftClip = el.scrollLeft > 4;
    const rightClip = el.scrollLeft < maxScroll - 4;
    if (leftClip && rightClip) setQuickFade('both');
    else if (leftClip) setQuickFade('left');
    else if (rightClip) setQuickFade('right');
    else setQuickFade('none');
  };

  useEffect(() => {
    updateQuickFade();
  }, [resolvedQuickPrompts.length, showQuickBar]);

  // Upgrade visualViewport listener for clean iOS Safari & Android Chrome keyboard lift (zero occlusion)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const root = document.documentElement;
    const vv = window.visualViewport;

    const updateViewport = () => {
      const vvh = vv ? vv.height : window.innerHeight;
      const offsetTop = vv ? vv.offsetTop : 0;
      const rawDiff = vv ? Math.max(0, window.innerHeight - vv.height - offsetTop) : 0;
      const nextKbd = rawDiff > 40 ? Math.round(rawDiff) : 0;

      root.style.setProperty('--ag-vvh', `${Math.round(vvh)}px`);
      root.style.setProperty('--ag-kbd-offset', `${nextKbd}px`);
      setKbdOffset(nextKbd);
    };

    updateViewport();
    vv?.addEventListener('resize', updateViewport);
    vv?.addEventListener('scroll', updateViewport);
    window.addEventListener('resize', updateViewport);

    return () => {
      vv?.removeEventListener('resize', updateViewport);
      vv?.removeEventListener('scroll', updateViewport);
      window.removeEventListener('resize', updateViewport);
      root.style.removeProperty('--ag-kbd-offset');
    };
  }, []);

  // Close popovers when tapping outside composer or pressing Escape
  useEffect(() => {
    if (!presetsOpen && !permOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setPresetsOpen(false);
        setPermOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPresetsOpen(false);
        setPermOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [presetsOpen, permOpen]);

  // Smooth auto-height starting from 3 lines (66px) up to 156px
  useEffect(() => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextH = Math.min(TEXTAREA_MAX_HEIGHT, Math.max(TEXTAREA_MIN_HEIGHT, el.scrollHeight));
    el.style.height = `${nextH}px`;
  }, [text]);

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    for (let i = 0; i < Math.min(files.length, 4 - images.length); i++) {
      const compressed = await compressImageFile(files[i]);
      onAddImage(compressed);
    }
    if (fileRef.current) fileRef.current.value = '';
  };

  const handleOptimize = async () => {
    if (!text.trim() || optimizing) return;
    const before = text;
    setOptimizing(true);
    try {
      const optimized = await onOptimize();
      if (optimized !== null) {
        setPreOptimizeText(before);
      }
    } finally {
      setOptimizing(false);
    }
  };

  const attemptSend = (overrideDispatch?: DispatchMode) => {
    if (!canSend) return;
    setPresetsOpen(false);
    setPermOpen(false);
    const risk = detectHighRiskPrompt(text);
    if (risk.risky) {
      setPendingHighRisk({ labels: risk.labels, overrideDispatch });
      return;
    }
    setPendingHighRisk(null);
    setPreOptimizeText(null);
    onSend(overrideDispatch);
  };

  const handleFocus = () => {
    setIsFocused(true);
    if (typeof window !== 'undefined') {
      const scrollInto = () => {
        wrapRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
      };
      requestAnimationFrame(scrollInto);
      setTimeout(scrollInto, 220);
    }
  };

  const handleOpenModelSelector = () => {
    setPresetsOpen(false);
    setPermOpen(false);
    if (onOpenModelPicker) {
      onOpenModelPicker();
    } else {
      setLocalModelPickerOpen(true);
    }
  };

  const canSend = !isInputDisabled && (text.trim().length > 0 || images.length > 0);
  const actionLabel = running && dispatchMode === 'queue' ? t('composer.enqueue') : t('composer.send');

  const permToneClass =
    permissionLevel === 'L2'
      ? styles.permL2
      : permissionLevel === 'L1'
        ? styles.permL1
        : styles.permL0;

  return (
    <div
      ref={wrapRef}
      className={styles.wrap}
      data-testid="composer-wrap"
      style={
        kbdOffset > 0
          ? { paddingBottom: `calc(8px + ${kbdOffset}px)` }
          : undefined
      }
    >
      {/* / 快捷词 + Plan 模式合并浮层 */}
      {presetsOpen && (
        <div className={styles.popover} data-testid="presets-popover">
          <button
            type="button"
            role="switch"
            aria-checked={chatMode === 'plan'}
            className={`${styles.planToggleRow} ${chatMode === 'plan' ? styles.planToggleRowActive : ''}`}
            data-testid="presets-plan-toggle"
            onClick={() => {
              if (text === '/') onTextChange('');
              onChatModeChange(chatMode === 'plan' ? 'chat' : 'plan');
              setPresetsOpen(false);
              taRef.current?.focus();
            }}
          >
            <div className={styles.planToggleText}>
              <div className={styles.planToggleTitle}>
                <span>{t('composer.planMode')}</span>
                {chatMode === 'plan' && (
                  <span className={styles.planOnBadge}>{t('composer.planEnabled')}</span>
                )}
              </div>
              <div className={styles.planToggleSub}>{t('composer.planDesc')}</div>
            </div>
            <span
              className={`${styles.switchTrack} ${chatMode === 'plan' ? styles.switchTrackOn : ''}`}
              aria-hidden="true"
            >
              <span className={styles.switchThumb} />
            </span>
          </button>

          <div className={styles.popDivider} />
          <div className={styles.popSectionLabel}>{t('composer.quickPromptsLabel')}</div>

          {safePresets.length === 0 ? (
            <div className={styles.popEmpty}>{t('composer.noPresets')}</div>
          ) : (
            <div className={styles.presetsList}>
              {safePresets.map((p, idx) => (
                <button
                  key={p.id || idx}
                  type="button"
                  className={styles.presetItem}
                  onClick={() => {
                    const cleaned = text === '/' ? '' : text;
                    onTextChange(cleaned ? `${cleaned}\n${p.prompt}` : p.prompt);
                    setPresetsOpen(false);
                    taRef.current?.focus();
                  }}
                >
                  <div className={styles.presetLabel}>{p.label || p.prompt}</div>
                  <div className={styles.presetPrompt}>{p.prompt}</div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 权限说明浮层 */}
      {permOpen && (
        <div className={styles.popover} data-testid="permission-popover">
          <div className={styles.permPopHeader}>
            <span className={styles.permPopTitle}>
              {t('composer.permTitle', { level: permissionLevel })}
            </span>
            <button
              type="button"
              className={styles.popCloseBtn}
              aria-label={t('composer.closePermInfo')}
              onClick={() => setPermOpen(false)}
            >
              ✕
            </button>
          </div>
          <div className={styles.permList}>
            {permDetails.map((item) => {
              const active = item.level === permissionLevel;
              return (
                <div
                  key={item.level}
                  className={`${styles.permRow} ${active ? styles.permRowActive : ''}`}
                >
                  <div className={styles.permRowTop}>
                    <span className={styles.permRowLabel}>{item.label}</span>
                    {active && <span className={styles.permCurrentTag}>{t('composer.currentTag')}</span>}
                  </div>
                  <div className={styles.permRowDesc}>{item.description}</div>
                </div>
              );
            })}
          </div>
          <div className={styles.permFootnote}>{t('composer.permFootnote')}</div>
        </div>
      )}

      {pendingHighRisk && (
        <div className={styles.highRiskBanner} data-testid="composer-high-risk-banner" role="alert">
          <div className={styles.highRiskText}>
            {t('composer.highRiskConfirm', { labels: pendingHighRisk.labels.join(' / ') })}
          </div>
          <div className={styles.highRiskActions}>
            <button
              type="button"
              className={styles.riskCancelBtn}
              onClick={() => setPendingHighRisk(null)}
              data-testid="composer-high-risk-cancel"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className={styles.riskProceedBtn}
              onClick={() => {
                const disp = pendingHighRisk.overrideDispatch;
                setPendingHighRisk(null);
                setPreOptimizeText(null);
                onSend(disp);
              }}
              data-testid="composer-high-risk-confirm"
            >
              {t('composer.sendAnyway')}
            </button>
          </div>
        </div>
      )}

      {sessionQueue.length > 0 && (
        <section
          className={styles.queueTray}
          data-testid="chat-queue-list"
          aria-label={t('chat.queueRegion')}
        >
          {sessionQueue.map((q) => {
            const isBusy = Boolean(busyQueueIds[q.id]) || q.status === 'sending';
            const isFailed = q.status === 'failed';
            return (
              <article
                key={q.id}
                className={`${styles.queuedCard} ${isFailed ? styles.queuedCardFailed : ''}`}
                data-testid={`queued-msg-${q.id}`}
                data-status={q.status}
              >
                <div className={styles.queuedTop}>
                  <span
                    className={`${styles.queuedBadge} ${
                      isFailed
                        ? styles.queuedBadgeFailed
                        : q.status === 'sending'
                          ? styles.queuedBadgeSending
                          : styles.queuedBadgeWaiting
                    }`}
                  >
                    {isFailed
                      ? t('chat.queueFailed')
                      : q.status === 'sending'
                        ? t('chat.sending')
                        : t('chat.queueQueued')}
                  </span>
                  {q.mode === 'plan' && <span className={styles.queuedModeTag}>Plan</span>}
                  {q.images && q.images.length > 0 && (
                    <span className={styles.queuedModeTag}>
                      {t('chat.imagesCount', { count: q.images.length })}
                    </span>
                  )}
                  {q.text && (
                    <span className={styles.queuedText} title={q.text}>
                      {q.text}
                    </span>
                  )}
                </div>
                {isFailed && q.error && <div className={styles.queuedError}>{q.error}</div>}
                <div className={styles.queuedActions}>
                  {q.status === 'queued' && onSteerQueueItem && (
                    <button
                      type="button"
                      className={`${styles.queueBtn} ${styles.queueBtnPrimary}`}
                      disabled={isReadOnly || isBusy}
                      onClick={() => void runQueueAction(q.id, onSteerQueueItem)}
                      data-testid={`queue-steer-${q.id}`}
                    >
                      {t('chat.steerNow')}
                    </button>
                  )}
                  {isFailed && onRetryQueueItem && (
                    <button
                      type="button"
                      className={`${styles.queueBtn} ${styles.queueBtnPrimary}`}
                      disabled={isReadOnly || isBusy}
                      onClick={() => void runQueueAction(q.id, onRetryQueueItem)}
                      data-testid={`queue-retry-${q.id}`}
                    >
                      {t('chat.retry')}
                    </button>
                  )}
                  {q.status !== 'sending' && onSendQueueToSideChat && q.text?.trim() && (
                    <button
                      type="button"
                      className={styles.queueBtn}
                      disabled={isReadOnly || isBusy}
                      onClick={() => void runQueueAction(q.id, onSendQueueToSideChat)}
                      data-testid={`queue-sidechat-${q.id}`}
                    >
                      {t('chat.sendToSideChat')}
                    </button>
                  )}
                  {q.status !== 'sending' && onEditQueueItem && (
                    <button
                      type="button"
                      className={styles.queueBtn}
                      disabled={isBusy}
                      onClick={() => onEditQueueItem(q.id)}
                      data-testid={`queue-edit-${q.id}`}
                    >
                      {t('chat.edit')}
                    </button>
                  )}
                  {q.status !== 'sending' && onRemoveQueueItem && (
                    <button
                      type="button"
                      className={`${styles.queueBtn} ${styles.queueBtnDanger}`}
                      disabled={isBusy}
                      onClick={() => void runQueueAction(q.id, onRemoveQueueItem)}
                      data-testid={`queue-remove-${q.id}`}
                    >
                      {t('chat.withdraw')}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      )}

      {showQuickBar && resolvedQuickPrompts.length > 0 && (
        <div
          ref={quickBarRef}
          className={styles.quickBar}
          data-hscroll="1"
          data-fade={quickFade}
          data-testid="composer-quick-bar"
          onScroll={updateQuickFade}
        >
          {resolvedQuickPrompts.map((qp) => (
            <button
              key={qp.id}
              type="button"
              className={styles.quickPill}
              onClick={() => {
                const cleaned = text === '/' ? '' : text;
                const next = cleaned ? `${cleaned.trimEnd()} ${qp.template}` : qp.template;
                onTextChange(next);
                setPendingHighRisk(null);
                taRef.current?.focus();
              }}
            >
              {qp.label}
            </button>
          ))}
        </div>
      )}

      {showGhostChip && (
        <div className={styles.ghostRow}>
          <button
            type="button"
            className={styles.ghostBtn}
            data-testid="composer-ghost-btn"
            onClick={() => {
              onTextChange(ghostSuggestions[0]);
              setPendingHighRisk(null);
              taRef.current?.focus();
            }}
          >
            <span>
              {t('composer.suggestPrefix')}: {truncateGhostLabel(ghostSuggestions[0], 26)}
            </span>
            <span>↵</span>
          </button>
        </div>
      )}

      {/* 统一圆角卡片输入框：所有操作控件均收纳在卡片内部 */}
      <div
        className={`${styles.card} ${isFocused ? styles.cardFocused : ''} ${isReadOnly ? styles.cardReadOnly : ''}`}
        data-testid="composer-card"
      >
        {/* 内部状态头：Plan 激活标签 & 图片附件缩略图 */}
        {(chatMode === 'plan' || images.length > 0) && (
          <div className={styles.cardHeader}>
            {chatMode === 'plan' && (
              <span className={styles.planChip} data-testid="composer-plan-chip">
                <span className={styles.planChipDot} />
                {t('composer.planMode')}
                <button
                  type="button"
                  className={styles.planChipClose}
                  aria-label={t('composer.exitPlan')}
                  onClick={() => onChatModeChange('chat')}
                >
                  ×
                </button>
              </span>
            )}
            {images.length > 0 && (
              <div className={styles.imgStrip} data-hscroll="1">
                {images.map((img) => (
                  <div key={img.id} className={styles.thumbWrap}>
                    <img src={img.dataUrl} alt={img.name} className={styles.thumbImg} />
                    <button
                      type="button"
                      className={styles.thumbDel}
                      aria-label={t('composer.removeImage')}
                      onClick={() => onRemoveImage(img.id)}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 3行高度主输入区 */}
        <textarea
          ref={taRef}
          rows={3}
          className={styles.textarea}
          data-testid="composer-textarea"
          disabled={isInputDisabled}
          placeholder={
            bootstrapping
              ? t('topbar.connWarn')
              : isReadOnly
                ? t('composer.placeholderReadOnly')
                : running
                  ? dispatchMode === 'queue'
                    ? t('composer.placeholderRunning')
                    : t('composer.placeholderRunningSteer')
                  : chatMode === 'plan'
                    ? t('composer.placeholderPlan')
                    : t('composer.placeholder')
          }
          value={text}
          onFocus={handleFocus}
          onBlur={() => setIsFocused(false)}
          onInput={(e) => {
            const val = (e.target as HTMLTextAreaElement).value;
            onTextChange(val);
            if (!val) {
              setPendingHighRisk(null);
              setPreOptimizeText(null);
            }
            if (val === '/') {
              setPermOpen(false);
              setPresetsOpen(true);
            } else if (presetsOpen) {
              setPresetsOpen(false);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && (presetsOpen || permOpen)) {
              e.preventDefault();
              setPresetsOpen(false);
              setPermOpen(false);
              return;
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
              e.preventDefault();
              if (canSend) attemptSend();
            }
          }}
        />

        {composerSettings?.showPromptOptimizer !== false && (
          <div className={styles.optRow}>
            {preOptimizeText !== null && (
              <button
                type="button"
                className={`${styles.optCircleBtn} ${styles.undoBtn}`}
                aria-label={t('composer.undoOptimize')}
                title={t('composer.undoOptimize')}
                data-testid="composer-undo-optimize-btn"
                disabled={isReadOnly}
                onClick={() => {
                  onTextChange(preOptimizeText);
                  setPreOptimizeText(null);
                  taRef.current?.focus();
                }}
              >
                <UndoIcon />
              </button>
            )}
            <button
              type="button"
              className={`${styles.optCircleBtn} ${optimizing ? styles.optimizing : ''}`}
              aria-label={t('composer.optimize')}
              title={t('composer.optimizeTitle')}
              data-testid="composer-optimize-btn"
              disabled={isReadOnly || !text.trim() || optimizing}
              onClick={handleOptimize}
            >
              {optimizing ? <SpinnerIcon className={styles.spinIcon} /> : <SparkleIcon size={14} />}
            </button>
          </div>
        )}

        {/* 内部底部工具栏：附件 + 模型选择 + 权限 + 发送/停止 */}
        <div className={styles.toolbar} data-testid="composer-toolbar">
          <div className={styles.toolLeft}>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => handleFiles((e.target as HTMLInputElement).files)}
            />
            <button
              type="button"
              className={styles.toolIconBtn}
              aria-label={t('composer.uploadImage')}
              title={t('composer.attachImageTitle')}
              data-testid="composer-attach-btn"
              disabled={isReadOnly}
              onClick={() => fileRef.current?.click()}
            >
              +
            </button>

            {catalog.length > 0 && (
              <button
                type="button"
                className={styles.modelTriggerBtn}
                aria-label={
                  modelBadge.isOrchestrator && !locale.startsWith('zh') && modelBadge.tag
                    ? `${t('model.orchestratorGroup')} · ${modelBadge.tag}`
                    : t('composer.switchModel')
                }
                data-testid="composer-model-btn"
                disabled={isReadOnly}
                onClick={handleOpenModelSelector}
                title={
                  modelBadge.isOrchestrator && !locale.startsWith('zh') && modelBadge.tag
                    ? `${t('model.orchestratorGroup')} · ${modelBadge.tag}`
                    : modelBadge.full
                }
              >
                {modelBadge.isOrchestrator ? (
                  <>
                    {locale.startsWith('zh') ? (
                      <span className={styles.modelOrchPrefix}>{t('model.orchestratorShort')}</span>
                    ) : (
                      <OrchestratorIcon />
                    )}
                    {modelBadge.tag && (
                      <span className={styles.modelNameText}>{modelBadge.tag}</span>
                    )}
                  </>
                ) : (
                  <>
                    <span className={styles.modelNameText}>{modelBadge.name}</span>
                    {modelBadge.tag && (
                      <span className={styles.modelTierParen}>({modelBadge.tag})</span>
                    )}
                  </>
                )}
                <span className={styles.modelChevron} aria-hidden="true">
                  ▾
                </span>
              </button>
            )}

            <button
              type="button"
              className={`${styles.permBtn} ${permToneClass}`}
              aria-label={t('composer.currentPermAria', { level: permissionLevel })}
              data-testid="composer-permission-btn"
              onClick={() => {
                setPresetsOpen(false);
                setPermOpen((o) => !o);
              }}
            >
              <span className={styles.permDot} />
              <span>{permissionLevel}</span>
            </button>
          </div>

          <div className={styles.toolRight}>
            {voiceSupported && (
              <button
                type="button"
                className={styles.toolIconBtn}
                aria-label={t('composer.voiceInput')}
                disabled={isReadOnly}
                data-testid="voice-input-btn"
              >
                🎙
              </button>
            )}

            {running && (
              <button
                type="button"
                className={styles.stopBtn}
                onClick={onCancel}
                aria-label={t('composer.stop')}
                title={t('composer.stop')}
                data-testid="composer-stop-btn"
              >
                <span className={styles.stopSquare} aria-hidden="true" />
              </button>
            )}

            <button
              type="button"
              className={styles.sendBtn}
              disabled={!canSend}
              aria-label={actionLabel}
              title={actionLabel}
              onClick={() => attemptSend()}
              data-testid="composer-send-btn"
            >
              <SendArrowIcon />
            </button>
          </div>
        </div>
      </div>

      {ctxData && ctxData.displayLocation === 'composer' && (
        <div className={styles.contextBar} data-testid="composer-context-bar">
          <button
            type="button"
            className={styles.contextBarMain}
            onClick={() => onOpenTelemetry?.()}
            aria-label={t('composer.viewTelemetry')}
          >
            <span className={styles.contextBarTrack}>
              <span
                className={styles.contextBarFill}
                data-tone={ctxLevel}
                style={{ width: `${Math.min(100, Math.max(0, ctxPct ?? 0))}%` }}
              />
            </span>
            <span className={styles.contextBarMeta}>
              {ctxPct ?? 0}% · {fmtCtxTok(ctxUsed)} / {fmtCtxTok(ctxLimit)}
              {(() => {
                const hitPct = normalizeCacheHitRatePct(ctxData.cacheHitRate);
                return hitPct !== null ? ` · ${t('composer.cacheHitShort')} ${hitPct}%` : '';
              })()}
            </span>
          </button>
        </div>
      )}

      {/* Standalone fallback sheet when Composer is rendered without a shared App-level ModelPickerSheet */}
      {!onOpenModelPicker && (
        <ModelPickerSheet
          open={localModelPickerOpen}
          models={models}
          modelGroups={pickerGroups}
          backendModelGroups={backendModelGroups}
          modelTree={modelTree}
          selectedModelId={effectiveModelId}
          orchestratorThinking={orchestratorThinking}
          activeOrchestratorMaster={activeOrchestratorMaster}
          disabled={isReadOnly}
          onSelectModel={onModelChange}
          onSelectOrchestrator={onSelectOrchestrator}
          onClose={() => setLocalModelPickerOpen(false)}
        />
      )}
    </div>
  );
}
