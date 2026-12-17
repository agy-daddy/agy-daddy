import { useEffect, useRef, useState } from 'preact/hooks';
import {
  resolveNextActiveSessionId
} from '../hooks/useDrawerDragSort';
import {
  createTranslator,
  ensureLocaleLoaded,
  LOCALE_STORAGE_KEY,
  normalizeLocale,
  type I18nKey,
  type I18nParams
} from '../i18n';
import {
  COLOR_THEME_STORAGE_KEY,
  DRAWER_SPEED_STORAGE_KEY,
  normalizeColorTheme,
  normalizeDrawerSpeed
} from '../theme/ThemeProvider';
import type {
  ActiveSheetId,
  AppearanceMode,
  ArchivedSessionMeta,
  BootstrapResponse,
  ChannelEntryDto,
  ChatMode,
  CollapsedNodes,
  ColorThemeId,
  ComposerPreset,
  ComposerQuickPrompt,
  ComposerSettingsDto,
  ConfirmPromptState,
  DispatchMode,
  DrawerSpeedId,
  HostApprovalPolicy,
  HostApprovalRecord,
  HostProject,
  ImageAttachment,
  ModelPickerGroup,
  ModelPreferences,
  NormalizedModel,
  OptimisticUserPayload,
  OrchestratorMasterKey,
  OrchestratorThinkingMap,
  OrchestratorThinkingTier,
  OrgReorderRequest,
  PermissionInfo,
  PermissionLevel,
  PinKind,
  QueuedMessage,
  RemoteProvisionJob,
  RightTabId,
  SessionDetail,
  SessionEvent,
  SessionGroup,
  SessionOrderMap,
  SessionPins,
  SessionSummary,
  SupportedLocale,
  TelemetryPanels,
  ZoneOrder
} from '../types';
import {
  api,
  type ApiError,
  type ConfirmRequestInfo,
  configureApiClient,
  getApiBaseOrigin,
  setApiBaseOrigin
} from './api';
import {
  flushDraftSave,
  flushSnapshotSave,
  loadDraft,
  loadQueue,
  loadSessionsCache,
  loadSessionSnapshot,
  saveDraft,
  saveQueue,
  saveSessionsCache,
  saveSessionSnapshot,
  scheduleDraftSave,
  scheduleSnapshotSave
} from './idb';
import {
  applyModelPreferences,
  DEFAULT_ORCHESTRATOR_THINKING,
  formatCompactModelBadge,
  groupModelsForPicker,
  matchOrchestratorMasterKey,
  normalizeModelCatalog,
  normalizeModels,
  reconcileOrchestratorThinkingMap,
  resolveUnifiedModelName,
  sanitizeOrchestratorThinkingMap
} from './modelCatalog';
import {
  clearAppBadgeSafe,
  getActivePushSubscription,
  setAppBadgeSafe,
  subscribeWebPush,
  triggerForegroundAlert,
  unsubscribeWebPush
} from './push';
import { RemoteSseClient, type SseStatus } from './sse';
import { filterPendingHostApprovals, sortHostApprovals } from './approvalUtils';
import {
  clearSavedToken,
  extractTokenAndScrubUrl,
  loadSavedToken,
  saveToken,
  scrubSwitchTicketFromUrl,
  syncSessionUrl
} from './token';

export {
  applyModelPreferences,
  formatCompactModelBadge,
  groupModelsForPicker,
  normalizeModelCatalog,
  normalizeModels,
  resolveUnifiedModelName
};

const APPEARANCE_KEY = 'agy_remote_appearance';
const SOUND_KEY = 'agy_remote_sound_alert';
const VIBRATE_KEY = 'agy_remote_vibrate_alert';
const ORCH_THINKING_KEY = 'agy_remote_orch_thinking_v1';
const ORCH_ACTIVE_MASTER_KEY = 'agy_remote_orch_master_v1';

const EMPTY_PINS: SessionPins = { sessions: [], projects: [], groups: [] };
const EMPTY_ZONE_ORDER: ZoneOrder = { pinned: [], normal: [] };

export interface QuotaAlertItem {
  id: string;
  kind: 'quota_low' | 'local_share_high';
  severity: 'warning' | 'critical';
  accountId: string;
  accountLabel: string;
  poolId: string;
  poolTitle: string;
  windowKey: '5h' | 'weekly';
  remainingPercent: number;
  usedPercent: number;
  threshold: number;
  resetTimeText?: string;
  countdownText?: string;
  channels?: { pwa?: boolean; web?: boolean; pet?: boolean };
  triggeredAt?: number;
  cycleKey?: string;
}

export interface ToastAction {
  label: string;
  onAction: () => void;
}

export type BootStatus = 'idle' | 'loading' | 'ready' | 'error' | 'timeout';

export interface RemoteState {
  token: string;
  enteredFromLanding: boolean;
  ready: boolean;
  bootStatus: BootStatus;
  bootError: string;
  authError: string;
  pinRequired: boolean;
  pinVerified: boolean;
  pinError: string;
  pinBusy: boolean;
  pinLockedUntilMs: number | null;
  online: boolean;
  rpcConnected: boolean;
  sseStatus: SseStatus;
  bootstrap: BootstrapResponse | null;
  channel: string;
  apiBaseOrigin: string;
  permissionLevel: PermissionLevel;
  permissionInfo: PermissionInfo | null;
  models: NormalizedModel[];
  modelGroups: ModelPickerGroup[];
  modelPickerOpen: boolean;
  orchestratorThinking: OrchestratorThinkingMap;
  activeOrchestratorMaster: OrchestratorMasterKey | null;
  modelPreferences: ModelPreferences;
  sessions: SessionSummary[];
  archivedList: SessionSummary[];
  archivedSessions: Record<string, ArchivedSessionMeta>;
  archivedCount: number;
  groups: SessionGroup[];
  projects: HostProject[];
  collapsedNodes: CollapsedNodes;
  pins: SessionPins;
  orgRevision: number;
  groupOrder: ZoneOrder;
  projectOrder: Record<string, ZoneOrder>;
  sessionOrder: SessionOrderMap;
  defaultSessionPath: string;
  rightWorkspaceOverride: string | null;
  latestJobEvent: RemoteProvisionJob | null;
  activeSessionId: string;
  activeSession: SessionDetail | null;
  events: SessionEvent[];
  loadingSession: boolean;
  telemetry: TelemetryPanels;
  runningTasksCount: number;
  presets: ComposerPreset[];
  quickPrompts: ComposerQuickPrompt[];
  frequentPrompts: string[];
  composerSettings: ComposerSettingsDto;
  selectedModelId: string;
  chatMode: ChatMode;
  dispatchMode: DispatchMode;
  composerText: string;
  composerImages: ImageAttachment[];
  queue: QueuedMessage[];
  changedFilesCount: number;
  appearance: AppearanceMode;
  colorTheme: ColorThemeId;
  drawerSpeed: DrawerSpeedId;
  locale: SupportedLocale;
  soundAlert: boolean;
  vibrateAlert: boolean;
  enablePushNotifications: boolean;
  enableAppBadge: boolean;
  pushSubscribed: boolean;
  pushBusy: boolean;
  leftOpen: boolean;
  rightOpen: boolean;
  rightTab: RightTabId;
  sideChatDispatchReq: { id: number; text: string; sessionId: string | null } | null;
  contextExpanded: boolean;
  activeSheet: ActiveSheetId;
  telemetryTab: 'context' | 'usage' | 'quota';
  hideSystemEvents: boolean;
  thinkingExpandVersion: number;
  thinkingExpandTarget: boolean | null;
  confirmPrompt: ConfirmPromptState | null;
  toast: string;
  toastAction: ToastAction | null;
  inspectTargetFile: string;
  hostApprovals: HostApprovalRecord[];
  hostApprovalPolicy: HostApprovalPolicy | null;
  activeHostApprovalId: string | null;
  quotaAlerts: QuotaAlertItem[];
}

const PIN_ENABLED_HINT_KEY = 'agy_remote_pin_enabled';
const PENDING_LOGOUT_KEY = 'agy_remote_pending_logout';
const PENDING_LOGOUT_TARGET_KEY = 'agy_remote_pending_logout_target';

interface PendingLogoutTarget {
  origin: string;
  token: string;
}

function readPendingLogoutTarget(): PendingLogoutTarget | null {
  const raw = readJsonPref<{ origin?: unknown; token?: unknown } | null>(PENDING_LOGOUT_TARGET_KEY, null);
  if (!raw || typeof raw !== 'object') return null;
  return {
    origin: typeof raw.origin === 'string' ? raw.origin : '',
    token: typeof raw.token === 'string' ? raw.token : ''
  };
}

function writePendingLogoutTarget(target: PendingLogoutTarget): void {
  writeJsonPref(PENDING_LOGOUT_TARGET_KEY, target);
}

function clearPendingLogoutState(): void {
  removePref(PENDING_LOGOUT_KEY);
  removePref(PENDING_LOGOUT_TARGET_KEY);
}

function readBoolPref(key: string, fallback: boolean): boolean {
  try {
    const v = window.localStorage?.getItem(key);
    if (v === '1') return true;
    if (v === '0') return false;
  } catch {}
  return fallback;
}

function writeBoolPref(key: string, value: boolean): void {
  try {
    window.localStorage?.setItem(key, value ? '1' : '0');
  } catch {}
}

function removePref(key: string): void {
  try {
    window.localStorage?.removeItem(key);
  } catch {}
}

function readJsonPref<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage?.getItem(key);
    if (raw) return JSON.parse(raw) as T;
  } catch {}
  return fallback;
}

function writeJsonPref(key: string, val: unknown): void {
  try {
    window.localStorage?.setItem(key, JSON.stringify(val));
  } catch {}
}

function readAppearance(): AppearanceMode {
  try {
    const v = window.localStorage?.getItem(APPEARANCE_KEY);
    if (v === 'light' || v === 'dark' || v === 'auto') return v;
  } catch {}
  return 'auto';
}

function applyAppearance(mode: AppearanceMode): void {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-appearance', mode);
  }
}

function normalizePins(raw: Partial<SessionPins> | null | undefined): SessionPins {
  return {
    sessions: Array.isArray(raw?.sessions) ? Array.from(new Set(raw.sessions.map(String))) : [],
    projects: Array.isArray(raw?.projects) ? Array.from(new Set(raw.projects.map(String))) : [],
    groups: Array.isArray(raw?.groups) ? Array.from(new Set(raw.groups.map(String))) : []
  };
}

function normalizeZoneOrder(raw: unknown): ZoneOrder {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    pinned: Array.isArray(rec.pinned) ? Array.from(new Set(rec.pinned.map(String))) : [],
    normal: Array.isArray(rec.normal) ? Array.from(new Set(rec.normal.map(String))) : []
  };
}

function normalizeProjectOrderMap(raw: unknown): Record<string, ZoneOrder> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, ZoneOrder> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    out[k] = normalizeZoneOrder(v);
  }
  return out;
}

function normalizeSessionOrderMap(raw: unknown): SessionOrderMap {
  if (!raw || typeof raw !== 'object') return {};
  const out: SessionOrderMap = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (k === '__pinned__' && Array.isArray(v)) {
      out.__pinned__ = Array.from(new Set(v.map(String)));
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = normalizeZoneOrder(v);
    }
  }
  return out;
}

function normalizeCollapsedNodes(raw: unknown): CollapsedNodes {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const normalizeMap = (src: unknown): Record<string, boolean> => {
    if (!src || typeof src !== 'object') return {};
    const out: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(src as Record<string, unknown>)) {
      if (v === true) out[k] = true;
    }
    return out;
  };
  return {
    projects: normalizeMap(rec.projects),
    worktrees: normalizeMap(rec.worktrees)
  };
}

function syncProjectsCollapsedNodes(
  projects: HostProject[],
  collapsedNodes: CollapsedNodes
): HostProject[] {
  return projects.map((p) => {
    const nextProjCollapsed = Boolean(collapsedNodes.projects[p.id] ?? p.collapsed);
    const nextWts = Array.isArray(p.worktrees)
      ? p.worktrees.map((wt) => ({
          ...wt,
          collapsed: Boolean(collapsedNodes.worktrees[wt.worktreeId] ?? wt.collapsed)
        }))
      : p.worktrees;
    return {
      ...p,
      collapsed: nextProjCollapsed,
      ...(nextWts ? { worktrees: nextWts } : {})
    };
  });
}

function normalizeArchivedMap(raw: unknown): Record<string, ArchivedSessionMeta> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, ArchivedSessionMeta> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v && typeof v === 'object') {
      const rec = v as Record<string, unknown>;
      out[k] = {
        archivedAt: typeof rec.archivedAt === 'string' ? rec.archivedAt : new Date().toISOString(),
        ...(typeof rec.archivedAtStepCount === 'number'
          ? { archivedAtStepCount: rec.archivedAtStepCount }
          : {}),
        ...(typeof rec.archivedWasRunning === 'boolean'
          ? { archivedWasRunning: rec.archivedWasRunning }
          : {}),
        ...(typeof rec.projectId === 'string' || rec.projectId === null
          ? { projectId: rec.projectId as string | null }
          : {}),
        ...(typeof rec.projectName === 'string' || rec.projectName === null
          ? { projectName: rec.projectName as string | null }
          : {}),
        ...(typeof rec.titleSnapshot === 'string' ? { titleSnapshot: rec.titleSnapshot } : {})
      };
    }
  }
  return out;
}

function splitActiveAndArchivedSessions(
  rawSessions: SessionSummary[],
  archivedMap: Record<string, ArchivedSessionMeta>
): { active: SessionSummary[]; archived: SessionSummary[] } {
  const active: SessionSummary[] = [];
  const archived: SessionSummary[] = [];
  for (const s of rawSessions) {
    const meta = archivedMap[s.cascadeId];
    if (s.archived || meta) {
      archived.push({
        ...s,
        archived: true,
        archivedAt: s.archivedAt ?? meta?.archivedAt ?? null
      });
    } else {
      active.push({ ...s, archived: false });
    }
  }
  return { active, archived };
}

function applyPinsToOrg(
  sessions: SessionSummary[],
  projects: HostProject[],
  groups: SessionGroup[],
  pins: SessionPins
): { sessions: SessionSummary[]; projects: HostProject[]; groups: SessionGroup[] } {
  const sessSet = new Set(pins.sessions);
  const projSet = new Set(pins.projects);
  const grpSet = new Set(pins.groups);
  return {
    sessions: sessions.map((s) => ({ ...s, pinned: sessSet.has(s.cascadeId) })),
    projects: projects.map((p) => ({ ...p, pinned: projSet.has(p.id) })),
    groups: groups.map((g) => ({ ...g, pinned: grpSet.has(g.id) }))
  };
}

const INTERNAL_TEMP_WORKSPACE_PATH_RE =
  /(?:^|\/)(?:(?:private\/)?var\/folders\/[^/]+\/[^/]+\/T\/|(?:private\/)?tmp\/)(?:magpie-agy-bridge-|agy-model-probe-|agy-probe-|antigravity-probe-|route-score-|omb-claude-background-)/i;
const INTERNAL_TEMP_WORKSPACE_DIR_RE =
  /^(?:magpie-agy-bridge-|agy-model-probe-|agy-probe-|antigravity-probe-|route-score-|omb-claude-background-)[A-Za-z0-9_-]*$/i;

function isInternalTempWorkspacePath(uriOrPath: string | null | undefined): boolean {
  const clean = normalizeRootUri(uriOrPath).replace(/\/+$/, '');
  if (!clean) return false;
  if (INTERNAL_TEMP_WORKSPACE_PATH_RE.test(clean)) return true;
  const parts = clean.split('/').filter(Boolean);
  const base = parts[parts.length - 1] || '';
  return INTERNAL_TEMP_WORKSPACE_DIR_RE.test(base);
}

function buildFallbackProjects(
  sessions: SessionSummary[],
  workspaces: BootstrapResponse['workspaces'] | undefined,
  pins: SessionPins
): HostProject[] {
  const map = new Map<string, HostProject>();
  const pinSet = new Set(pins.projects);

  const upsert = (uriOrPath: string | null | undefined, branch?: string | null, nameHint?: string | null, lastMod?: string | null) => {
    const pathStr = normalizeRootUri(uriOrPath);
    if (!pathStr || isInternalTempWorkspacePath(pathStr)) return;
    const id = pathStr;
    const existing = map.get(id);
    const segments = pathStr.replace(/\/+$/, '').split('/');
    const derivedName = nameHint || segments[segments.length - 1] || pathStr;
    if (!existing) {
      map.set(id, {
        id,
        name: derivedName,
        uri: uriOrPath?.startsWith('file://') ? uriOrPath : `file://${pathStr}`,
        path: pathStr,
        groupId: null,
        pinned: pinSet.has(id),
        branchName: branch || null,
        sessionCount: 0,
        lastModifiedTime: lastMod || null
      });
    } else {
      if (!existing.branchName && branch) existing.branchName = branch;
      if (lastMod && (!existing.lastModifiedTime || lastMod > existing.lastModifiedTime)) {
        existing.lastModifiedTime = lastMod;
      }
    }
  };

  if (Array.isArray(workspaces)) {
    for (const ws of workspaces) {
      if (typeof ws === 'string') {
        upsert(ws);
      } else if (ws && typeof ws === 'object') {
        upsert(ws.uri || ws.path, ws.branchName, ws.name);
      }
    }
  }

  for (const s of sessions) {
    const key = normalizeRootUri(s.workspaceUri);
    if (!key) continue;
    upsert(s.workspaceUri, s.branchName, s.projectName, s.lastModifiedTime);
    const proj = map.get(key);
    if (proj) {
      proj.sessionCount = (proj.sessionCount || 0) + 1;
      if (s.groupId && !proj.groupId) proj.groupId = s.groupId;
    }
  }

  return Array.from(map.values());
}

function normalizeQueueItem(raw: unknown, fallbackSessionId: string): QueuedMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = String(r.id || r.queueId || '').trim();
  const sessionId = String(r.sessionId || r.cascadeId || fallbackSessionId || '').trim();
  const text = typeof r.text === 'string' ? r.text : '';
  if (!id || !sessionId) return null;
  const rawStatus = String(r.status || 'queued').toLowerCase();
  const status: QueuedMessage['status'] =
    rawStatus === 'sending' || rawStatus === 'dispatching'
      ? 'sending'
      : rawStatus === 'failed'
        ? 'failed'
        : 'queued';
  return {
    id,
    queueId: String(r.queueId || id),
    sessionId,
    cascadeId: sessionId,
    text,
    modelId: typeof r.modelId === 'string' ? r.modelId : undefined,
    mode: r.mode === 'plan' ? 'plan' : 'chat',
    images: Array.isArray(r.images) ? (r.images as Array<{ dataUrl: string; mime: string }>) : undefined,
    dispatchMode: r.dispatchMode === 'steer' ? 'steer' : 'queue',
    createdAt: Number(r.createdAt || r.enqueuedAt || Date.now()),
    enqueuedAt: Number(r.enqueuedAt || r.createdAt || Date.now()),
    status,
    error: typeof r.error === 'string' ? r.error : undefined,
    source: r.source === 'local' ? 'local' : 'server'
  };
}

function compareSessionEvents(a: SessionEvent, b: SessionEvent): number {
  const aNeg = a.seq < 0;
  const bNeg = b.seq < 0;
  if (aNeg !== bNeg) return aNeg ? 1 : -1;
  // Negative optimistic seqs (-1, -2, ...) sort by creation order (FIFO): -1 before -2
  if (aNeg) return b.seq - a.seq;
  return a.seq - b.seq;
}

function normalizeComparableUserText(ev: SessionEvent): string {
  const p = ev.payload || {};
  let raw = '';
  if (typeof p.userResponse === 'string' && p.userResponse) {
    raw = p.userResponse;
  } else if (typeof p.text === 'string' && p.text) {
    raw = p.text;
  } else if (Array.isArray(p.items)) {
    raw = p.items
      .map((item) =>
        typeof item === 'string' ? item : String((item as { text?: string })?.text || '')
      )
      .filter(Boolean)
      .join('\n');
  }
  return raw.trim().replace(/\s+/g, ' ');
}

function mergeSameSeqEvent(existing: SessionEvent, incoming: SessionEvent): SessionEvent {
  if (existing.kind === incoming.kind && existing.payload && incoming.payload) {
    // In-place merge preserving any fields omitted in lightweight delta patches
    return {
      ...existing,
      ...incoming,
      payload: {
        ...existing.payload,
        ...incoming.payload
      }
    };
  }
  return incoming;
}

export function mergeEvents(prev: SessionEvent[], incoming: SessionEvent[]): SessionEvent[] {
  if (!incoming || incoming.length === 0) return prev;
  if (prev.length === 0) {
    return incoming.slice().sort(compareSessionEvents);
  }

  // O(K) streaming tail fast path: prev has no pending negative optimistic events,
  // and incoming is non-decreasing at or after the tail of prev.
  const lastPrev = prev[prev.length - 1];
  if (prev[0].seq >= 0 && lastPrev.seq >= 0 && incoming[0].seq >= lastPrev.seq) {
    let isAscending = true;
    for (let i = 1; i < incoming.length; i++) {
      if (incoming[i].seq < incoming[i - 1].seq) {
        isAscending = false;
        break;
      }
    }
    if (isAscending) {
      const next = prev.slice();
      for (const ev of incoming) {
        const tail = next[next.length - 1];
        if (tail && ev.seq === tail.seq) {
          next[next.length - 1] = mergeSameSeqEvent(tail, ev);
        } else {
          next.push(ev);
        }
      }
      return next;
    }
  }

  const prevSeqs = new Set<number>();
  const bySeq = new Map<number, SessionEvent>();
  const optimisticUsers: SessionEvent[] = [];
  for (const ev of prev) {
    prevSeqs.add(ev.seq);
    bySeq.set(ev.seq, ev);
    if (ev.seq < 0 && ev.kind === 'user') {
      optimisticUsers.push(ev);
    }
  }
  // Ensure FIFO consumption order (-1 created before -2)
  optimisticUsers.sort(compareSessionEvents);

  for (const ev of incoming) {
    if (ev.seq >= 0 && ev.kind === 'user' && !prevSeqs.has(ev.seq)) {
      prevSeqs.add(ev.seq);
      if (optimisticUsers.length > 0) {
        const incomingText = normalizeComparableUserText(ev);
        const matchIdx = optimisticUsers.findIndex(
          (opt) => normalizeComparableUserText(opt) === incomingText
        );
        const [removed] = optimisticUsers.splice(matchIdx >= 0 ? matchIdx : 0, 1);
        if (removed) {
          bySeq.delete(removed.seq);
        }
      }
    }

    const existing = bySeq.get(ev.seq);
    bySeq.set(ev.seq, existing ? mergeSameSeqEvent(existing, ev) : ev);
  }
  return Array.from(bySeq.values()).sort(compareSessionEvents);
}

export function normalizeRootUri(uriOrPath: string | null | undefined): string {
  const s = String(uriOrPath || '').trim();
  if (!s) return '';
  if (s.startsWith('file://')) {
    try {
      return decodeURIComponent(new URL(s).pathname);
    } catch {
      return s.slice(7);
    }
  }
  return s;
}

export function sanitizePresets(raw: unknown): ComposerPreset[] {
  if (!Array.isArray(raw)) return [];
  const out: ComposerPreset[] = [];
  const seenPrompts = new Set<string>();
  for (const item of raw) {
    if (!item) continue;
    if (typeof item === 'string') {
      const s = item.trim();
      const lower = s.toLowerCase();
      if (s && lower !== '/plan' && !seenPrompts.has(lower)) {
        seenPrompts.add(lower);
        out.push({ label: s, prompt: s });
      }
      continue;
    }
    if (typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim() : undefined;
    const prompt =
      typeof rec.prompt === 'string'
        ? rec.prompt.trim()
        : typeof rec.text === 'string'
          ? rec.text.trim()
          : '';
    const rawLabel =
      typeof rec.label === 'string'
        ? rec.label.trim()
        : typeof rec.title === 'string'
          ? rec.title.trim()
          : typeof rec.name === 'string'
            ? rec.name.trim()
            : '';
    const label = rawLabel || prompt;
    const finalPrompt = prompt || label;
    if (!label && !finalPrompt) continue;
    const lowerPrompt = finalPrompt.toLowerCase();
    // 手机端已提供原生 Plan 模式开关（presets-plan-toggle），过滤重复的 /plan 快捷词入口
    if (lowerPrompt === '/plan') continue;
    if (id && id.toLowerCase() === 'plan' && /^\/?plan$/i.test(lowerPrompt)) continue;
    if (seenPrompts.has(lowerPrompt)) continue;
    seenPrompts.add(lowerPrompt);
    out.push({
      id,
      label,
      prompt: finalPrompt,
      category: typeof rec.category === 'string' ? rec.category : undefined
    });
  }
  return out;
}

function buildDefaultPermissionInfo(
  level: PermissionLevel,
  locale: SupportedLocale = 'zh-CN'
): PermissionInfo {
  const tr = createTranslator(locale);
  return {
    level,
    canRead: true,
    canChat: level === 'L1' || level === 'L2',
    canWriteFsGitPty: level === 'L2',
    hostOnlyElevation: true,
    levels: [
      { level: 'L0', label: tr('perm.L0.label'), description: tr('perm.L0.desc') },
      { level: 'L1', label: tr('perm.L1.label'), description: tr('perm.L1.desc') },
      { level: 'L2', label: tr('perm.L2.label'), description: tr('perm.L2.desc') }
    ]
  };
}

export class RemoteStoreController {
  private state: RemoteState;
  private listeners = new Set<() => void>();
  private sse: RemoteSseClient | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private flushingQueue = false;
  private prevAttentionIds = new Set<string>();
  private unreadAttentionIds = new Set<string>();
  private initialized = false;
  private pendingUserModelId = '';
  private pinSessionToken = '';
  private isDraggingOrg = false;
  private pendingOrgRefresh = false;
  private includeArchivedSynced = false;
  private userTouchedDispatchMode = false;

  private t(key: I18nKey, params?: I18nParams): string {
    return createTranslator(this.state.locale)(key, params);
  }
  private optimisticSeq = 0;
  private authMutationSeq = 0;
  private pendingSwitchTicket = '';
  private pendingDeepLinkApprovalId = '';

  constructor() {
    const urlInit = extractTokenAndScrubUrl();
    this.pendingSwitchTicket = urlInit.switchTicket;
    let initialDeepLinkSheet: ActiveSheetId = null;
    let initialDeepLinkTelemetryTab: 'context' | 'usage' | 'quota' = 'context';
    if (typeof window !== 'undefined') {
      try {
        const curParams = new URLSearchParams(window.location.search);
        let dirtyUrl = false;
        const deepApprovalId = String(curParams.get('approvalId') || '').trim();
        if (deepApprovalId) {
          this.pendingDeepLinkApprovalId = deepApprovalId;
          curParams.delete('approvalId');
          dirtyUrl = true;
        }
        const deepSheet = String(curParams.get('sheet') || '').trim();
        const deepTab = String(curParams.get('tab') || '').trim();
        if (deepSheet === 'telemetry') {
          initialDeepLinkSheet = 'telemetry';
          if (deepTab === 'quota' || deepTab === 'usage' || deepTab === 'context') {
            initialDeepLinkTelemetryTab = deepTab;
          }
          curParams.delete('sheet');
          if (deepTab) curParams.delete('tab');
          dirtyUrl = true;
        }
        if (dirtyUrl) {
          const nextQs = curParams.toString();
          const nextUrl = `${window.location.pathname}${nextQs ? `?${nextQs}` : ''}${window.location.hash || ''}`;
          window.history.replaceState({}, '', nextUrl);
        }
      } catch {}
    }
    const appearance = readAppearance();
    applyAppearance(appearance);
    let colorTheme: ColorThemeId = 'monochrome';
    let drawerSpeed: DrawerSpeedId = 'normal';
    let locale: SupportedLocale = 'zh-CN';
    try {
      colorTheme =
        normalizeColorTheme(window.localStorage?.getItem(COLOR_THEME_STORAGE_KEY)) || 'monochrome';
      drawerSpeed =
        normalizeDrawerSpeed(window.localStorage?.getItem(DRAWER_SPEED_STORAGE_KEY)) || 'normal';
      locale = normalizeLocale(window.localStorage?.getItem(LOCALE_STORAGE_KEY)) || 'zh-CN';
    } catch {}
    const cachedOrchThinking = sanitizeOrchestratorThinkingMap(
      readJsonPref<Partial<OrchestratorThinkingMap>>(ORCH_THINKING_KEY, DEFAULT_ORCHESTRATOR_THINKING)
    );
    const cachedOrchMaster = readJsonPref<OrchestratorMasterKey | null>(ORCH_ACTIVE_MASTER_KEY, null);

    const pinHint = readBoolPref(PIN_ENABLED_HINT_KEY, false);
    this.state = {
      token: urlInit.token,
      enteredFromLanding: urlInit.enteredFromLanding || Boolean(initialDeepLinkSheet),
      ready: false,
      bootStatus: urlInit.token ? 'loading' : 'idle',
      bootError: '',
      authError: '',
      pinRequired: pinHint,
      pinVerified: !pinHint,
      pinError: '',
      pinBusy: false,
      pinLockedUntilMs: null,
      online: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
      rpcConnected: true,
      sseStatus: 'disconnected',
      bootstrap: null,
      channel: 'loopback',
      apiBaseOrigin: getApiBaseOrigin(),
      permissionLevel: 'L0',
      permissionInfo: buildDefaultPermissionInfo('L0', locale),
      models: [],
      modelGroups: [],
      modelPickerOpen: false,
      orchestratorThinking: cachedOrchThinking,
      activeOrchestratorMaster: matchOrchestratorMasterKey(cachedOrchMaster),
      modelPreferences: { sortMode: 'custom', filterOrder: [], usageCounts: {} },
      sessions: [],
      archivedList: [],
      archivedSessions: {},
      archivedCount: 0,
      groups: [],
      projects: [],
      collapsedNodes: { projects: {}, worktrees: {} },
      pins: EMPTY_PINS,
      orgRevision: 0,
      groupOrder: EMPTY_ZONE_ORDER,
      projectOrder: {},
      sessionOrder: {},
      defaultSessionPath: '',
      rightWorkspaceOverride: null,
      latestJobEvent: null,
      activeSessionId: urlInit.sessionId || readJsonPref<string>('agy_remote_last_session_v1', ''),
      activeSession: null,
      events: [],
      loadingSession: false,
      telemetry: {},
      runningTasksCount: 0,
      presets: [],
      quickPrompts: [],
      frequentPrompts: [],
      composerSettings: { showQuickBar: true, ghostSuggest: true, showPromptOptimizer: true },
      selectedModelId: '',
      chatMode: 'chat',
      dispatchMode: 'queue',
      composerText: '',
      composerImages: [],
      queue: [],
      changedFilesCount: 0,
      appearance,
      colorTheme,
      drawerSpeed,
      locale,
      soundAlert: readBoolPref(SOUND_KEY, true),
      vibrateAlert: readBoolPref(VIBRATE_KEY, true),
      enablePushNotifications: true,
      enableAppBadge: true,
      pushSubscribed: false,
      pushBusy: false,
      leftOpen: false,
      rightOpen: false,
      rightTab: 'diff',
      sideChatDispatchReq: null,
      contextExpanded: false,
      activeSheet: initialDeepLinkSheet,
      telemetryTab: initialDeepLinkTelemetryTab,
      hideSystemEvents: false,
      thinkingExpandVersion: 0,
      thinkingExpandTarget: null,
      confirmPrompt: null,
      toast: '',
      toastAction: null,
      inspectTargetFile: '',
      hostApprovals: [],
      hostApprovalPolicy: null,
      activeHostApprovalId: null,
      quotaAlerts: []
    };

    configureApiClient({
      getToken: () => this.state.token,
      onConfirmRequired: (info) => this.requestConfirm(info),
      getPinSession: () => this.pinSessionToken,
      onPinRequired: () => this.handlePinRequired()
    });
  }

  public getState = (): RemoteState => this.state;

  public subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private setState(patch: Partial<RemoteState>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  public showToast(msg: string, ms = 2600, action: ToastAction | null = null): void {
    if (this.toastTimer !== null) clearTimeout(this.toastTimer);
    this.setState({ toast: msg, toastAction: action });
    this.toastTimer = setTimeout(() => {
      this.setState({ toast: '', toastAction: null });
      this.toastTimer = null;
    }, ms);
  }

  public dismissToast(): void {
    if (this.toastTimer !== null) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    this.setState({ toast: '', toastAction: null });
  }

  private requestConfirm(info: ConfirmRequestInfo): Promise<string> {
    return new Promise((resolve) => {
      let settled = false;
      let pollTimer: ReturnType<typeof setInterval> | null = null;
      const finish = (credential: string) => {
        if (settled) return;
        settled = true;
        if (pollTimer !== null) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
        this.setState({ confirmPrompt: null });
        resolve(credential);
      };

      this.setState({
        confirmPrompt: {
          title: this.t('store.l2ConfirmTitle'),
          hint: info.hint,
          action: info.action,
          confirmId: info.confirmId,
          expiresAt: info.expiresAt,
          resolve: finish
        }
      });

      if (info.confirmId) {
        const confirmId = info.confirmId;
        pollTimer = setInterval(async () => {
          if (settled) return;
          try {
            const st = await api.getConfirmStatus(confirmId);
            if (settled) return;
            if (st.status === 'approved' && st.confirmToken) {
              finish(st.confirmToken);
            } else if (st.status === 'denied' || st.status === 'expired' || st.status === 'consumed') {
              this.showToast(this.t('store.l2ConfirmDenied'));
              finish('');
            }
          } catch {}
        }, 1200);
      }
    });
  }

  private async recoverCookieSession(
    currentToken = '',
    opts: { forceResetOrigin?: boolean } = {}
  ): Promise<string> {
    if (readBoolPref(PENDING_LOGOUT_KEY, false)) {
      if (typeof api.logoutAuthSession === 'function') {
        const seqBefore = this.authMutationSeq;
        const target = readPendingLogoutTarget() || { origin: '', token: '' };
        try {
          const res = await api.logoutAuthSession({
            originOverride: target.origin || undefined,
            forceSameOrigin: !target.origin,
            bearerToken: target.token || undefined,
            skipAuth: !target.token
          });
          if (res?.ok !== false && seqBefore === this.authMutationSeq) {
            clearPendingLogoutState();
            if (target.origin) {
              void api.logoutAuthSession({ forceSameOrigin: true, skipAuth: true }).catch(() => {});
            }
          }
        } catch {}
      }
      return '';
    }
    if (typeof api.checkAuthSession !== 'function') return '';
    try {
      const localSess = await api.checkAuthSession({ sameOriginOnly: true });
      if (localSess?.authenticated && typeof localSess.sessionToken === 'string' && localSess.sessionToken) {
        const isNewCookieSession = Boolean(opts.forceResetOrigin) || !currentToken || localSess.sessionToken !== currentToken;
        if (isNewCookieSession && getApiBaseOrigin()) {
          setApiBaseOrigin('');
          this.setState({ apiBaseOrigin: '' });
        }
        saveToken(localSess.sessionToken);
        return localSess.sessionToken;
      }
    } catch {}

    if (getApiBaseOrigin()) {
      try {
        const crossSess = await api.checkAuthSession();
        if (crossSess?.authenticated && typeof crossSess.sessionToken === 'string' && crossSess.sessionToken) {
          saveToken(crossSess.sessionToken);
          return crossSess.sessionToken;
        }
      } catch {}
    }
    return '';
  }

  public async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    const refreshed = extractTokenAndScrubUrl();
    const switchTicket = this.pendingSwitchTicket || refreshed.switchTicket;
    if (switchTicket) {
      this.pendingSwitchTicket = '';
      try {
        const redeemed = await api.redeemSwitchTicket(switchTicket);
        if (redeemed?.authToken) {
          this.authMutationSeq += 1;
          clearPendingLogoutState();
          saveToken(redeemed.authToken);
          this.setState({
            token: redeemed.authToken,
            authError: '',
            activeSessionId: redeemed.sessionId || this.state.activeSessionId || refreshed.sessionId,
            composerText: redeemed.draftText || this.state.composerText,
            enteredFromLanding: true
          });
          if (redeemed.sessionId && redeemed.draftText) {
            saveDraft(redeemed.sessionId, redeemed.draftText).catch(() => {});
          }
        }
      } catch {
        this.showToast(this.t('store.ticketExpired'));
      } finally {
        scrubSwitchTicketFromUrl();
      }
    } else if (refreshed.token) {
      this.authMutationSeq += 1;
      clearPendingLogoutState();
      let resolvedToken = refreshed.token;
      let exchanged = false;
      if (!resolvedToken.startsWith('ags_') && typeof api.exchangeAuthToken === 'function') {
        try {
          const ex = await api.exchangeAuthToken(resolvedToken);
          if (typeof ex?.sessionToken === 'string' && ex.sessionToken) {
            resolvedToken = ex.sessionToken;
            saveToken(resolvedToken);
            exchanged = true;
          }
        } catch {}
      }
      if (!exchanged) {
        const cookieToken = await this.recoverCookieSession(resolvedToken);
        if (cookieToken) {
          resolvedToken = cookieToken;
        }
      }
      this.setState({
        token: resolvedToken,
        authError: '',
        activeSessionId: this.state.activeSessionId || refreshed.sessionId,
        enteredFromLanding: this.state.enteredFromLanding || refreshed.enteredFromLanding
      });
    } else {
      const cookieToken = await this.recoverCookieSession('');
      if (cookieToken) {
        this.authMutationSeq += 1;
        this.setState({
          token: cookieToken,
          authError: '',
          activeSessionId: this.state.activeSessionId || refreshed.sessionId,
          enteredFromLanding: this.state.enteredFromLanding || refreshed.enteredFromLanding
        });
      }
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        this.setState({ online: true });
        if (this.state.token && !this.state.bootstrap) {
          void this.connectAndSync();
        }
        this.flushPendingQueue();
      });
      window.addEventListener('offline', () => {
        this.setState({ online: false });
      });
      window.addEventListener('focus', this.handleAppForegroundActive);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.addEventListener('message', (ev) => {
          const data = ev.data as { type?: string; sessionId?: string } | null;
          if (data?.type === 'NAVIGATE_SESSION' && data.sessionId) {
            this.unreadAttentionIds.delete(data.sessionId);
            void clearAppBadgeSafe();
            this.selectSession(data.sessionId);
          } else if (data?.type === 'NAVIGATE_APPROVAL' && (data as { approvalId?: string }).approvalId) {
            const aid = String((data as { approvalId?: string }).approvalId || '').trim();
            if (aid) {
              void clearAppBadgeSafe();
              this.openHostApproval(aid);
              void this.refreshHostApprovals();
            }
          } else if (data?.type === 'NAVIGATE_QUOTA') {
            void clearAppBadgeSafe();
            this.setState({
              activeSheet: 'telemetry',
              telemetryTab: 'quota',
              enteredFromLanding: true
            });
          }
        });
      }
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }

    this.sse = new RemoteSseClient({
      onStatusChange: (sseStatus) => {
        const prevStatus = this.state.sseStatus;
        this.setState({ sseStatus });
        if (sseStatus === 'connected' && prevStatus !== 'connected') {
          void this.refreshHostApprovals();
        }
      },
      onSessionDelta: (payload) => this.handleSessionDelta(payload),
      onAttentionUpdate: (payload) => this.handleAttentionUpdate(payload),
      onTelemetryPatch: (payload) => this.handleTelemetryPatch(payload),
      onQueueUpdate: (payload) => this.handleQueueUpdate(payload),
      onStatePatch: (payload) => this.handleStatePatch(payload),
      onTaskUpdated: (payload) => this.handleTaskUpdated(payload),
      onOrgUpdated: (payload) => this.handleOrgUpdated(payload),
      onWorktreeUpdated: (payload) => this.handleWorktreeUpdated(payload),
      onProjectJob: (payload) => this.handleProjectJob(payload),
      onApprovalRequested: (payload) => this.handleHostApprovalRequested(payload),
      onApprovalResolved: (payload) => this.handleHostApprovalResolved(payload),
      onQuotaAlert: (payload) => this.handleQuotaAlert(payload),
      onAuthRevoked: () => this.handleAuthRevoked()
    });

    getActivePushSubscription()
      .then((sub) => this.setState({ pushSubscribed: Boolean(sub) }))
      .catch(() => {});

    if (this.state.token) {
      const canProceed = await this.checkPinGateBeforeSync();
      if (!canProceed) return;
      await this.hydrateCachesAndSync();
    } else {
      this.setState({ ready: true, bootStatus: 'ready', bootError: '' });
    }
  }

  private async hydrateCachesAndSync(): Promise<void> {
    const [cachedSessions, cachedQueue] = await Promise.all([
      loadSessionsCache(),
      loadQueue()
    ]);

    const initialSessionId =
      this.state.activeSessionId || (cachedSessions[0]?.cascadeId ?? '');
    const [cachedSnap, cachedDraft] = initialSessionId
      ? await Promise.all([loadSessionSnapshot(initialSessionId), loadDraft(initialSessionId)])
      : [null, ''];

    if (initialSessionId) {
      writeJsonPref('agy_remote_last_session_v1', initialSessionId);
    }

    this.setState({
      sessions: cachedSessions.length > 0 ? cachedSessions : this.state.sessions,
      activeSessionId: initialSessionId,
      activeSession: cachedSnap?.session ?? null,
      events: cachedSnap?.events ?? [],
      queue: cachedQueue,
      composerText: cachedDraft || this.state.composerText,
      ready: cachedSessions.length > 0,
      bootStatus: cachedSessions.length > 0 ? 'ready' : (this.state.token ? 'loading' : 'idle'),
      bootError: ''
    });

    await this.connectAndSync();
  }

  private handlePinRequired(): void {
    this.pinSessionToken = '';
    this.sse?.disconnect();
    writeBoolPref(PIN_ENABLED_HINT_KEY, true);
    this.setState({
      pinRequired: true,
      pinVerified: false,
      pinError: '',
      pinBusy: false,
      sseStatus: 'disconnected',
      ready: true,
      bootStatus: 'idle',
      bootError: ''
    });
  }

  private async checkPinGateBeforeSync(): Promise<boolean> {
    if (!this.state.token) return false;
    if (typeof api.getPinStatus !== 'function') {
      return true;
    }
    try {
      const st = await api.getPinStatus();
      const pinRequired = Boolean(st?.pinRequired);
      const pinVerified = pinRequired ? Boolean(st?.pinVerified && this.pinSessionToken) : true;
      writeBoolPref(PIN_ENABLED_HINT_KEY, pinRequired);
      if (pinRequired && !pinVerified) {
        this.pinSessionToken = '';
        this.sse?.disconnect();
        this.setState({
          pinRequired: true,
          pinVerified: false,
          pinError: '',
          pinBusy: false,
          pinLockedUntilMs: st?.lockedUntilMs ?? null,
          ready: true,
          bootStatus: 'idle',
          bootError: ''
        });
        return false;
      }
      this.setState({
        pinRequired,
        pinVerified: true,
        pinError: '',
        pinBusy: false,
        pinLockedUntilMs: null
      });
      return true;
    } catch (err) {
      const e = err as ApiError;
      if (e.status === 401 && e.code !== 'PIN_REQUIRED') {
        const recovered = await this.recoverCookieSession(this.state.token, { forceResetOrigin: true });
        if (recovered && recovered !== this.state.token) {
          this.setState({ token: recovered });
          return await this.checkPinGateBeforeSync();
        }
        this.setState({
          authError: this.t('store.authInvalid'),
          bootStatus: 'error',
          bootError: '',
          ready: true
        });
        return false;
      }
      if (e.code === 'PIN_REQUIRED' || readBoolPref(PIN_ENABLED_HINT_KEY, false)) {
        this.pinSessionToken = '';
        this.setState({
          pinRequired: true,
          pinVerified: false,
          ready: true,
          bootStatus: 'idle',
          bootError: ''
        });
        return false;
      }
      return true;
    }
  }

  private isDocumentHidden(): boolean {
    return typeof document !== 'undefined' && (document.visibilityState === 'hidden' || document.hidden);
  }

  private computeBackgroundBadgeCount(): number {
    const ids = new Set<string>(this.unreadAttentionIds);
    for (const s of this.state.sessions) {
      const st = String(s.status || '').toUpperCase();
      if (s.needsAttention || st.includes('PENDING') || st.includes('WAITING')) {
        ids.add(s.cascadeId);
      }
    }
    return Math.max(ids.size, this.state.runningTasksCount > 0 ? this.state.runningTasksCount : 0);
  }

  private syncAppBadge(): void {
    if (!this.state.enableAppBadge) return;
    if (!this.isDocumentHidden()) return;
    const count = this.computeBackgroundBadgeCount();
    if (count > 0) {
      void setAppBadgeSafe(count, { enabled: this.state.enableAppBadge });
    } else {
      void clearAppBadgeSafe();
    }
  }

  private handleAppForegroundActive = (): void => {
    this.unreadAttentionIds.clear();
    void clearAppBadgeSafe();
    if (typeof navigator !== 'undefined' && navigator.serviceWorker?.controller) {
      try {
        navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_APP_BADGE' });
      } catch {}
    }
    if (this.state.token && this.state.pinVerified) {
      void this.refreshHostApprovals();
    }
  };

  private handleVisibilityChange = (): void => {
    if (typeof document === 'undefined') return;
    if (document.visibilityState === 'hidden' || document.hidden) {
      void flushDraftSave().catch(() => {});
      void flushSnapshotSave().catch(() => {});
      this.syncAppBadge();
    } else {
      this.handleAppForegroundActive();
    }
  };

  public destroy(): void {
    this.sse?.destroy();
    this.sse = null;
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', this.handleAppForegroundActive);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    this.unreadAttentionIds.clear();
    void flushDraftSave().catch(() => {});
    void flushSnapshotSave().catch(() => {});
    this.initialized = false;
  }

  public async submitManualToken(rawToken: string): Promise<void> {
    let clean = rawToken.trim();
    if (!clean) return;
    if (!clean.startsWith('ags_') && typeof api.exchangeAuthToken === 'function') {
      try {
        const ex = await api.exchangeAuthToken(clean);
        if (typeof ex?.sessionToken === 'string' && ex.sessionToken) {
          clean = ex.sessionToken;
        }
      } catch {}
    }
    this.authMutationSeq += 1;
    this.pinSessionToken = '';
    this.sse?.setPinSession('');
    clearPendingLogoutState();
    saveToken(clean);
    this.setState({ token: clean, authError: '', pinError: '' });
    const canProceed = await this.checkPinGateBeforeSync();
    if (!canProceed) return;
    await this.hydrateCachesAndSync();
  }

  public async verifyPin(rawPin: string): Promise<boolean> {
    const clean = rawPin.trim();
    if (!clean || this.state.pinBusy) return false;
    this.setState({ pinBusy: true, pinError: '' });
    try {
      const res = await api.verifyPin(clean);
      const nextSession = String(res?.pinSessionToken || '').trim();
      this.pinSessionToken = nextSession;
      this.sse?.setPinSession(nextSession);
      writeBoolPref(PIN_ENABLED_HINT_KEY, Boolean(res?.pinRequired));
      this.setState({
        pinRequired: Boolean(res?.pinRequired),
        pinVerified: true,
        pinError: '',
        pinBusy: false,
        pinLockedUntilMs: null
      });
      await this.hydrateCachesAndSync();
      return true;
    } catch (err) {
      const e = err as ApiError;
      if (e.status === 401 && e.code === 'UNAUTHORIZED') {
        this.setState({
          pinBusy: false,
          authError: this.t('store.authInvalid'),
          bootStatus: 'error',
          bootError: '',
          ready: true
        });
        return false;
      }
      let msg = this.t('pin.invalid');
      if (e.code === 'PIN_RATE_LIMITED' || e.status === 429) {
        const retryAfterSec = Math.max(1, Number(e.data?.retryAfterSec || 60));
        msg = this.t('pin.rateLimited', { seconds: retryAfterSec });
      } else if (typeof e.data?.remainingAttempts === 'number') {
        msg = this.t('pin.invalidRemaining', { count: e.data.remainingAttempts });
      } else if (e.message && e.code !== 'INVALID_PIN') {
        msg = e.message;
      }
      this.setState({
        pinBusy: false,
        pinError: msg,
        pinLockedUntilMs: typeof e.data?.lockedUntilMs === 'number' ? e.data.lockedUntilMs : null
      });
      return false;
    }
  }

  public logoutToken(): void {
    const activeToken = (this.state.token || loadSavedToken()).trim();
    const activeOrigin = getApiBaseOrigin() || '';
    const hadPendingLogout = readBoolPref(PENDING_LOGOUT_KEY, false);
    const savedTarget = readPendingLogoutTarget();
    const seq = ++this.authMutationSeq;
    if (activeToken || hadPendingLogout) {
      const target: PendingLogoutTarget = activeToken
        ? { origin: activeOrigin, token: activeToken }
        : (savedTarget || { origin: activeOrigin, token: '' });
      writeBoolPref(PENDING_LOGOUT_KEY, true);
      writePendingLogoutTarget(target);
      const logoutReq = api.logoutAuthSession?.({
        originOverride: target.origin || undefined,
        forceSameOrigin: !target.origin,
        bearerToken: target.token || undefined,
        skipAuth: !target.token
      });
      if (logoutReq && typeof logoutReq.then === 'function') {
        void logoutReq.then(
          (res) => {
            if (seq !== this.authMutationSeq) {
              return;
            }
            if (res?.ok !== false) {
              clearPendingLogoutState();
              if (target.origin) {
                void api.logoutAuthSession?.({ forceSameOrigin: true, skipAuth: true }).catch(() => {});
              }
              return;
            }
            if (!this.state.token) {
              const msg = this.t('store.logoutFailed');
              this.setState({ authError: msg });
              this.showToast(msg);
            }
          },
          () => {
            if (seq === this.authMutationSeq && !this.state.token) {
              const msg = this.t('store.logoutFailed');
              this.setState({ authError: msg });
              this.showToast(msg);
            }
          }
        );
      } else if (seq === this.authMutationSeq) {
        clearPendingLogoutState();
      }
    }
    clearSavedToken();
    removePref(PIN_ENABLED_HINT_KEY);
    removePref('agy_remote_last_session_v1');
    this.pinSessionToken = '';
    this.sse?.disconnect();
    void flushDraftSave().catch(() => {});
    void flushSnapshotSave().catch(() => {});
    this.setState({
      token: '',
      bootstrap: null,
      authError: '',
      pinRequired: false,
      pinVerified: true,
      pinError: '',
      pinBusy: false,
      pinLockedUntilMs: null,
      sseStatus: 'disconnected',
      activeSessionId: '',
      activeSession: null,
      events: [],
      sessions: [],
      queue: [],
      composerText: '',
      composerImages: []
    });
  }

  public async retryConnect(): Promise<void> {
    if (!this.state.token) return;
    await this.connectAndSync();
  }

  public async connectAndSync(): Promise<void> {
    if (!this.state.token) return;
    if (!this.state.ready) {
      this.setState({ bootStatus: 'loading', bootError: '' });
    }
    try {
      const presetsPromise = api.getPresets().catch(() => null);
      const boot = await api.bootstrap();
      const initialTelemetry: TelemetryPanels =
        boot.telemetry?.panels || boot.panels || this.state.telemetry;

      const modelPreferences: ModelPreferences = {
        sortMode: boot.modelPreferences?.sortMode || 'custom',
        filterOrder: Array.isArray(boot.modelPreferences?.filterOrder) ? boot.modelPreferences.filterOrder : [],
        usageCounts: boot.modelPreferences?.usageCounts || {}
      };
      const catalog = normalizeModelCatalog(boot.models, boot.modelGroups, boot.modelTree);
      const modelGroups = groupModelsForPicker(
        boot.models,
        boot.modelGroups,
        modelPreferences,
        boot.modelTree
      );

      const rawOrchThinking = boot.orchestratorThinking
        ? sanitizeOrchestratorThinkingMap({ ...this.state.orchestratorThinking, ...boot.orchestratorThinking })
        : this.state.orchestratorThinking;
      const orchestratorThinking = reconcileOrchestratorThinkingMap(rawOrchThinking, modelGroups);
      writeJsonPref(ORCH_THINKING_KEY, orchestratorThinking);

      const currentValid = catalog.some((m) => m.id === this.state.selectedModelId)
        ? this.state.selectedModelId
        : '';
      const bootDefault =
        boot.defaultModelId && catalog.some((m) => m.id === boot.defaultModelId)
          ? boot.defaultModelId
          : '';
      const selectedModelId =
        currentValid ||
        bootDefault ||
        catalog.find((m) => m.isDefault && !m.disabled)?.id ||
        catalog.find((m) => !m.disabled)?.id ||
        catalog[0]?.id ||
        '';

      const permissionLevel: PermissionLevel =
        boot.permissionLevel || (boot.writeEnabled ? 'L1' : 'L0');
      const permissionInfo: PermissionInfo =
        boot.permissionInfo || buildDefaultPermissionInfo(permissionLevel, this.state.locale);

      const bootPins = boot.pins ? normalizePins(boot.pins) : this.state.pins;
      const bootGroups = Array.isArray(boot.groups) ? boot.groups : this.state.groups;
      const bootCollapsedNodes = boot.collapsedNodes
        ? normalizeCollapsedNodes(boot.collapsedNodes)
        : this.state.collapsedNodes;
      const bootProjects = Array.isArray(boot.projects)
        ? syncProjectsCollapsedNodes(boot.projects, bootCollapsedNodes)
        : this.state.projects;
      const bootGroupOrder = boot.groupOrder ? normalizeZoneOrder(boot.groupOrder) : this.state.groupOrder;
      const bootProjectOrder = boot.projectOrder
        ? normalizeProjectOrderMap(boot.projectOrder)
        : this.state.projectOrder;
      const bootSessionOrder = boot.sessionOrder
        ? normalizeSessionOrderMap(boot.sessionOrder)
        : this.state.sessionOrder;
      const bootArchivedSessions = boot.archivedSessions
        ? normalizeArchivedMap(boot.archivedSessions)
        : this.state.archivedSessions;
      const bootArchivedCount =
        typeof boot.archivedCount === 'number'
          ? boot.archivedCount
          : Object.keys(bootArchivedSessions).length;
      const enablePushNotifications =
        (boot.notifications?.enablePushNotifications ?? boot.enablePushNotifications) !== false;
      const enableAppBadge =
        (boot.notifications?.enableAppBadge ?? boot.enableAppBadge) !== false;
      const bootDefaultDispatch: DispatchMode | null =
        boot.defaultDispatchMode === 'queue' || boot.defaultDispatchMode === 'steer'
          ? boot.defaultDispatchMode
          : null;

      this.setState({
        bootstrap: { ...boot, models: catalog },
        models: catalog,
        modelGroups,
        orchestratorThinking,
        modelPreferences,
        channel: boot.channel || 'loopback',
        rpcConnected: boot.rpcConnected !== false,
        runningTasksCount: Number(boot.runningTasksCount ?? boot.telemetry?.runningTasksCount ?? 0),
        permissionLevel,
        permissionInfo,
        selectedModelId,
        ...(!this.userTouchedDispatchMode && bootDefaultDispatch
          ? { dispatchMode: bootDefaultDispatch }
          : {}),
        telemetry: initialTelemetry,
        ...(Array.isArray(boot.quotaAlerts)
          ? {
              quotaAlerts: (boot.quotaAlerts as unknown as QuotaAlertItem[]).filter(
                (item) => item && typeof item.id === 'string' && item.id && item.channels?.pwa !== false
              )
            }
          : {}),
        groups: bootGroups,
        projects: bootProjects,
        collapsedNodes: bootCollapsedNodes,
        pins: bootPins,
        orgRevision: typeof boot.revision === 'number' ? boot.revision : this.state.orgRevision,
        groupOrder: bootGroupOrder,
        projectOrder: bootProjectOrder,
        sessionOrder: bootSessionOrder,
        archivedSessions: bootArchivedSessions,
        archivedCount: bootArchivedCount,
        defaultSessionPath: boot.defaultSessionPath ?? this.state.defaultSessionPath,
        enablePushNotifications,
        enableAppBadge,
        authError: '',
        bootStatus: 'ready',
        bootError: '',
        ready: true
      });
      if (!enableAppBadge) {
        void clearAppBadgeSafe();
      } else {
        if (!this.isDocumentHidden()) {
          void clearAppBadgeSafe();
        } else {
          this.syncAppBadge();
        }
      }
      void this.refreshHostApprovals();

      const hasBootSessions = Array.isArray(boot.sessions) && !this.includeArchivedSynced;
      const [sessRes, presetsRes] = await Promise.all([
        hasBootSessions
          ? Promise.resolve({
              ok: true,
              sessions: boot.sessions!,
              rpcConnected: boot.rpcConnected,
              pins: boot.pins,
              groups: boot.groups,
              projects: boot.projects,
              collapsedNodes: boot.collapsedNodes,
              archivedSessions: boot.archivedSessions,
              archivedCount: boot.archivedCount,
              revision: boot.revision,
              groupOrder: boot.groupOrder,
              projectOrder: boot.projectOrder,
              sessionOrder: boot.sessionOrder,
              defaultSessionPath: boot.defaultSessionPath
            })
          : api.listSessions({ limit: 200, includeArchived: this.includeArchivedSynced }),
        presetsPromise
      ]);

      const rawSessions = Array.isArray(sessRes.sessions) ? sessRes.sessions : [];
      const resolvedPins = normalizePins(sessRes.pins || boot.pins || this.state.pins);
      const resolvedGroups = Array.isArray(sessRes.groups)
        ? sessRes.groups
        : bootGroups;
      const resolvedCollapsedNodes = sessRes.collapsedNodes
        ? normalizeCollapsedNodes(sessRes.collapsedNodes)
        : bootCollapsedNodes;
      const resolvedProjects = Array.isArray(sessRes.projects)
        ? syncProjectsCollapsedNodes(sessRes.projects, resolvedCollapsedNodes)
        : bootProjects.length > 0
          ? bootProjects
          : buildFallbackProjects(rawSessions, boot.workspaces, resolvedPins);
      const resolvedArchivedMap = sessRes.archivedSessions
        ? normalizeArchivedMap(sessRes.archivedSessions)
        : bootArchivedSessions;
      const resolvedArchivedCount =
        typeof sessRes.archivedCount === 'number'
          ? sessRes.archivedCount
          : Math.max(bootArchivedCount, Object.keys(resolvedArchivedMap).length);
      const resolvedRevision =
        typeof sessRes.revision === 'number'
          ? sessRes.revision
          : typeof boot.revision === 'number'
            ? boot.revision
            : this.state.orgRevision;
      const resolvedGroupOrder = sessRes.groupOrder
        ? normalizeZoneOrder(sessRes.groupOrder)
        : bootGroupOrder;
      const resolvedProjectOrder = sessRes.projectOrder
        ? normalizeProjectOrderMap(sessRes.projectOrder)
        : bootProjectOrder;
      const resolvedSessionOrder = sessRes.sessionOrder
        ? normalizeSessionOrderMap(sessRes.sessionOrder)
        : bootSessionOrder;
      const resolvedDefaultSessionPath =
        sessRes.defaultSessionPath ?? boot.defaultSessionPath ?? this.state.defaultSessionPath;

      const split = splitActiveAndArchivedSessions(rawSessions, resolvedArchivedMap);
      const pinnedOrg = applyPinsToOrg(split.active, resolvedProjects, resolvedGroups, resolvedPins);
      saveSessionsCache(pinnedOrg.sessions).catch(() => {});
      this.recordAttentionSet(pinnedOrg.sessions);

      const presets: ComposerPreset[] = presetsRes
        ? sanitizePresets([
            ...(Array.isArray(presetsRes.presets) ? presetsRes.presets : []),
            ...(Array.isArray(presetsRes.quickPrompts) ? presetsRes.quickPrompts : []),
            ...(Array.isArray(presetsRes.frequentPrompts) ? presetsRes.frequentPrompts : [])
          ])
        : [];
      const quickPrompts: ComposerQuickPrompt[] = Array.isArray(presetsRes?.quickPrompts)
        ? presetsRes.quickPrompts
            .map((item, idx) => {
              const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
              const tpl = String(r.template ?? r.prompt ?? r.text ?? '').trim();
              const lbl = String(r.label ?? r.title ?? tpl).trim();
              if (!tpl || !lbl) return null;
              return {
                id: String(r.id || `qp-${idx}`),
                label: lbl,
                template: tpl,
                category: typeof r.category === 'string' ? r.category : undefined
              } as ComposerQuickPrompt;
            })
            .filter((x): x is ComposerQuickPrompt => Boolean(x))
        : [];
      const frequentPrompts: string[] = Array.isArray(presetsRes?.frequentPrompts)
        ? presetsRes.frequentPrompts
            .map((item) => {
              if (typeof item === 'string') return item.trim();
              if (item && typeof item === 'object') {
                const r = item as Record<string, unknown>;
                return String(r.template ?? r.prompt ?? r.text ?? r.label ?? '').trim();
              }
              return '';
            })
            .filter(Boolean)
        : [];
      const composerSettings: ComposerSettingsDto = presetsRes?.settings
        ? {
            ...(presetsRes.settings.dispatchMode === 'queue' || presetsRes.settings.dispatchMode === 'steer'
              ? { dispatchMode: presetsRes.settings.dispatchMode }
              : {}),
            showQuickBar: presetsRes.settings.showQuickBar !== false,
            ghostSuggest: presetsRes.settings.ghostSuggest !== false,
            showPromptOptimizer: presetsRes.settings.showPromptOptimizer !== false,
            ...(presetsRes.settings.autoCompactThresholdTokens !== undefined
              ? { autoCompactThresholdTokens: presetsRes.settings.autoCompactThresholdTokens }
              : {})
          }
        : this.state.composerSettings;

      const prevActiveId = this.state.activeSessionId;
      const targetId =
        (prevActiveId &&
          pinnedOrg.sessions.some((s) => s.cascadeId === prevActiveId) &&
          prevActiveId) ||
        pinnedOrg.sessions[0]?.cascadeId ||
        '';
      if (prevActiveId && targetId !== prevActiveId) {
        syncSessionUrl(targetId || null);
      }
      if (targetId) {
        writeJsonPref('agy_remote_last_session_v1', targetId);
      }

      let resolvedDraft = this.state.composerText;
      if (targetId && targetId !== prevActiveId) {
        resolvedDraft = await loadDraft(targetId).catch(() => '');
      } else if (targetId && !resolvedDraft) {
        const draftForTarget = await loadDraft(targetId).catch(() => '');
        if (draftForTarget) {
          resolvedDraft = draftForTarget;
        }
      } else if (!targetId && prevActiveId) {
        resolvedDraft = '';
      }

      this.setState({
        sessions: pinnedOrg.sessions,
        archivedList: this.includeArchivedSynced ? split.archived : this.state.archivedList,
        archivedSessions: resolvedArchivedMap,
        archivedCount: resolvedArchivedCount,
        groups: pinnedOrg.groups,
        projects: pinnedOrg.projects,
        collapsedNodes: resolvedCollapsedNodes,
        pins: resolvedPins,
        orgRevision: resolvedRevision,
        groupOrder: resolvedGroupOrder,
        projectOrder: resolvedProjectOrder,
        sessionOrder: resolvedSessionOrder,
        defaultSessionPath: resolvedDefaultSessionPath,
        presets,
        quickPrompts,
        frequentPrompts,
        composerSettings,
        ...(composerSettings.dispatchMode ? { dispatchMode: composerSettings.dispatchMode } : {}),
        rpcConnected: sessRes.rpcConnected !== false && boot.rpcConnected !== false,
        activeSessionId: targetId,
        composerText: resolvedDraft
      });

      if (targetId) {
        await this.loadSessionDetail(targetId);
        this.syncSessionQueue(targetId);
      }

      this.sse?.connect(
        this.state.token,
        targetId || '',
        this.state.apiBaseOrigin,
        this.pinSessionToken
      );
      this.refreshDiffBadge();
      if (!initialTelemetry?.context) {
        api
          .snapshotFallback()
          .then((snap) => {
            if (snap?.panels) this.setState({ telemetry: snap.panels });
          })
          .catch(() => {});
      }
    } catch (err) {
      const e = err as { status?: number; code?: string; message?: string };
      if (e.status === 401 && e.code === 'PIN_REQUIRED') {
        this.handlePinRequired();
      } else if (e.status === 401 || e.status === 403) {
        this.setState({ authError: this.t('store.authInvalid'), bootStatus: 'error', bootError: '', ready: true });
      } else {
        const isTimeout = e.code === 'REQUEST_TIMEOUT' || e.status === 408;
        const errMsg = isTimeout
          ? this.t('app.bootTimeout')
          : (e.message || this.t('store.networkUnreachable'));
        this.setState({
          ready: true,
          bootStatus: isTimeout ? 'timeout' : 'error',
          bootError: errMsg
        });
        this.showToast(
          this.t('store.connectFailed', {
            msg: errMsg
          })
        );
      }
    }
  }

  private ensureOrgWriteAllowed(requireL2 = false): boolean {
    if (this.state.permissionLevel === 'L0') {
      this.showToast(this.t('store.l0ReadOnly'));
      return false;
    }
    if (requireL2 && this.state.permissionLevel !== 'L2') {
      this.showToast(this.t('store.l1DeleteDisabled'));
      return false;
    }
    if (!this.state.token || !this.state.online) {
      this.showToast(this.t('store.networkUnreachable'));
      return false;
    }
    return true;
  }

  private applyOrgSnapshot(
    raw: Record<string, unknown>,
    opts?: { skipIfDragging?: boolean }
  ): void {
    if (opts?.skipIfDragging && this.isDraggingOrg) {
      this.pendingOrgRefresh = true;
      return;
    }
    const src =
      raw.org && typeof raw.org === 'object' ? (raw.org as Record<string, unknown>) : raw;

    const nextPins = src.pins ? normalizePins(src.pins as Partial<SessionPins>) : this.state.pins;
    const nextGroups = Array.isArray(src.groups) ? (src.groups as SessionGroup[]) : this.state.groups;
    const nextCollapsedNodes = src.collapsedNodes
      ? normalizeCollapsedNodes(src.collapsedNodes)
      : this.state.collapsedNodes;
    const nextProjects = Array.isArray(src.projects)
      ? syncProjectsCollapsedNodes(src.projects as HostProject[], nextCollapsedNodes)
      : syncProjectsCollapsedNodes(this.state.projects, nextCollapsedNodes);
    const nextGroupOrder = src.groupOrder
      ? normalizeZoneOrder(src.groupOrder)
      : this.state.groupOrder;
    const nextProjectOrder = src.projectOrder
      ? normalizeProjectOrderMap(src.projectOrder)
      : this.state.projectOrder;
    const nextSessionOrder = src.sessionOrder
      ? normalizeSessionOrderMap(src.sessionOrder)
      : this.state.sessionOrder;
    const archivedIdList = Array.isArray(src.archivedSessionIds)
      ? (src.archivedSessionIds as unknown[]).map((x) => String(x || '').trim()).filter(Boolean)
      : null;
    const deletedIdSet = new Set<string>(
      Array.isArray(src.deletedSessionIds)
        ? (src.deletedSessionIds as unknown[]).map((x) => String(x || '').trim()).filter(Boolean)
        : []
    );
    const lastMutation =
      src.lastMutation && typeof src.lastMutation === 'object'
        ? (src.lastMutation as { type?: string; cascadeId?: string; archived?: boolean })
        : null;
    if (lastMutation?.type === 'session.deleted' && typeof lastMutation.cascadeId === 'string' && lastMutation.cascadeId.trim()) {
      deletedIdSet.add(lastMutation.cascadeId.trim());
    }

    let nextArchivedMap: Record<string, ArchivedSessionMeta>;
    if (src.archivedSessions) {
      nextArchivedMap = normalizeArchivedMap(src.archivedSessions);
    } else if (archivedIdList) {
      const rebuilt: Record<string, ArchivedSessionMeta> = {};
      for (const cid of archivedIdList) {
        if (deletedIdSet.has(cid)) continue;
        rebuilt[cid] = this.state.archivedSessions[cid] || {
          archivedAt: typeof src.updatedAt === 'string' ? src.updatedAt : new Date().toISOString()
        };
      }
      nextArchivedMap = rebuilt;
    } else {
      nextArchivedMap = { ...this.state.archivedSessions };
      for (const cid of deletedIdSet) {
        delete nextArchivedMap[cid];
      }
      if (lastMutation?.type === 'session.archived' && lastMutation.cascadeId) {
        nextArchivedMap[lastMutation.cascadeId] = nextArchivedMap[lastMutation.cascadeId] || {
          archivedAt: new Date().toISOString()
        };
      } else if (lastMutation?.type === 'session.unarchived' && lastMutation.cascadeId) {
        delete nextArchivedMap[lastMutation.cascadeId];
      }
    }
    const nextArchivedCount =
      typeof src.archivedCount === 'number'
        ? src.archivedCount
        : src.archivedSessions || archivedIdList
          ? Object.keys(nextArchivedMap).length
          : this.state.archivedCount;
    const nextRevision =
      typeof src.revision === 'number' ? src.revision : this.state.orgRevision;
    const nextDefaultPath =
      typeof src.defaultSessionPath === 'string'
        ? src.defaultSessionPath
        : this.state.defaultSessionPath;

    const newlyArchivedFromActive: SessionSummary[] = [];
    const remainingActive = this.state.sessions.filter((s) => {
      if (deletedIdSet.has(s.cascadeId)) return false;
      if (nextArchivedMap[s.cascadeId]) {
        newlyArchivedFromActive.push({
          ...s,
          archived: true,
          pinned: false,
          archivedAt: nextArchivedMap[s.cascadeId]?.archivedAt || s.archivedAt || new Date().toISOString()
        });
        return false;
      }
      return true;
    });
    const pinnedOrg = applyPinsToOrg(remainingActive, nextProjects, nextGroups, nextPins);
    const seenArchived = new Set<string>();
    const nextArchivedList: SessionSummary[] = [];
    for (const s of [...newlyArchivedFromActive, ...this.state.archivedList]) {
      if (deletedIdSet.has(s.cascadeId)) continue;
      if (!nextArchivedMap[s.cascadeId]) continue;
      if (seenArchived.has(s.cascadeId)) continue;
      seenArchived.add(s.cascadeId);
      nextArchivedList.push({ ...s, archived: true });
    }

    let nextActiveId = this.state.activeSessionId;
    if (nextActiveId && (nextArchivedMap[nextActiveId] || deletedIdSet.has(nextActiveId))) {
      nextActiveId =
        resolveNextActiveSessionId(pinnedOrg.sessions, nextActiveId, nextActiveId) || '';
      syncSessionUrl(nextActiveId || null);
      if (nextActiveId) {
        void this.selectSession(nextActiveId);
      }
    }

    this.setState({
      sessions: pinnedOrg.sessions,
      archivedList: nextArchivedList,
      archivedSessions: nextArchivedMap,
      archivedCount: nextArchivedCount,
      groups: pinnedOrg.groups,
      projects: pinnedOrg.projects,
      collapsedNodes: nextCollapsedNodes,
      pins: nextPins,
      orgRevision: nextRevision,
      groupOrder: nextGroupOrder,
      projectOrder: nextProjectOrder,
      sessionOrder: nextSessionOrder,
      defaultSessionPath: nextDefaultPath,
      activeSessionId: nextActiveId,
      ...(nextActiveId ? {} : { activeSession: null, events: [], loadingSession: false })
    });
  }

  public setDraggingOrg(dragging: boolean): void {
    this.isDraggingOrg = dragging;
    if (!dragging && this.pendingOrgRefresh) {
      this.pendingOrgRefresh = false;
      void this.refreshSessionsAndOrg(this.includeArchivedSynced);
    }
  }

  public async loadArchivedSessions(): Promise<void> {
    this.includeArchivedSynced = true;
    await this.refreshSessionsAndOrg(true);
  }

  public async refreshSessionsAndOrg(includeArchived = this.includeArchivedSynced): Promise<void> {
    if (!this.state.token) return;
    try {
      const sessRes = await api.listSessions({ limit: 200, includeArchived });
      const rawSessions = Array.isArray(sessRes.sessions) ? sessRes.sessions : [];
      const resolvedPins = normalizePins(sessRes.pins || this.state.pins);
      const resolvedGroups = Array.isArray(sessRes.groups) ? sessRes.groups : this.state.groups;
      const resolvedCollapsedNodes = sessRes.collapsedNodes
        ? normalizeCollapsedNodes(sessRes.collapsedNodes)
        : this.state.collapsedNodes;
      const resolvedProjects = Array.isArray(sessRes.projects)
        ? syncProjectsCollapsedNodes(sessRes.projects, resolvedCollapsedNodes)
        : buildFallbackProjects(rawSessions, this.state.bootstrap?.workspaces, resolvedPins);
      const resolvedArchivedMap = sessRes.archivedSessions
        ? normalizeArchivedMap(sessRes.archivedSessions)
        : this.state.archivedSessions;
      const resolvedArchivedCount =
        typeof sessRes.archivedCount === 'number'
          ? sessRes.archivedCount
          : Math.max(this.state.archivedCount, Object.keys(resolvedArchivedMap).length);
      const split = splitActiveAndArchivedSessions(rawSessions, resolvedArchivedMap);
      const pinnedOrg = applyPinsToOrg(split.active, resolvedProjects, resolvedGroups, resolvedPins);
      saveSessionsCache(pinnedOrg.sessions).catch(() => {});

      const prevSessions = this.state.sessions;
      const prevArchivedList = this.state.archivedList;
      let nextActiveId = this.state.activeSessionId;
      const stillInActive = pinnedOrg.sessions.some((s) => s.cascadeId === nextActiveId);
      const stillInArchived = (includeArchived ? split.archived : prevArchivedList).some(
        (s) => s.cascadeId === nextActiveId
      );
      if (nextActiveId && !stillInActive && !stillInArchived) {
        nextActiveId = pinnedOrg.sessions[0]?.cascadeId || '';
        syncSessionUrl(nextActiveId || null);
      }
      void prevSessions;

      this.setState({
        sessions: pinnedOrg.sessions,
        archivedList: includeArchived ? split.archived : this.state.archivedList,
        archivedSessions: resolvedArchivedMap,
        archivedCount: resolvedArchivedCount,
        groups: pinnedOrg.groups,
        projects: pinnedOrg.projects,
        collapsedNodes: resolvedCollapsedNodes,
        pins: resolvedPins,
        orgRevision:
          typeof sessRes.revision === 'number' ? sessRes.revision : this.state.orgRevision,
        groupOrder: sessRes.groupOrder
          ? normalizeZoneOrder(sessRes.groupOrder)
          : this.state.groupOrder,
        projectOrder: sessRes.projectOrder
          ? normalizeProjectOrderMap(sessRes.projectOrder)
          : this.state.projectOrder,
        sessionOrder: sessRes.sessionOrder
          ? normalizeSessionOrderMap(sessRes.sessionOrder)
          : this.state.sessionOrder,
        defaultSessionPath: sessRes.defaultSessionPath ?? this.state.defaultSessionPath,
        activeSessionId: nextActiveId
      });
    } catch {}
  }

  public async togglePin(kind: PinKind, id: string, explicitPinned?: boolean): Promise<void> {
    if (!id) return;
    if (!this.ensureOrgWriteAllowed(false)) return;

    const key = kind === 'session' ? 'sessions' : kind === 'project' ? 'projects' : 'groups';
    const currentList = this.state.pins[key];
    const isCurrentlyPinned = currentList.includes(id);
    const targetPinned = typeof explicitPinned === 'boolean' ? explicitPinned : !isCurrentlyPinned;

    const prevState = {
      pins: this.state.pins,
      sessions: this.state.sessions,
      projects: this.state.projects,
      groups: this.state.groups
    };

    const optimisticPins: SessionPins = {
      ...this.state.pins,
      [key]: targetPinned
        ? Array.from(new Set([id, ...currentList]))
        : currentList.filter((item) => item !== id)
    };
    const optimisticOrg = applyPinsToOrg(
      this.state.sessions,
      this.state.projects,
      this.state.groups,
      optimisticPins
    );
    this.setState({
      pins: optimisticPins,
      sessions: optimisticOrg.sessions,
      projects: optimisticOrg.projects,
      groups: optimisticOrg.groups
    });

    try {
      const proj =
        kind === 'project' ? this.state.projects.find((p) => p.id === id) : undefined;
      const res = await api.toggleSessionPin({
        type: kind,
        id,
        pinned: targetPinned,
        workspaceUri: proj?.uri || undefined,
        rootPath: proj?.path || undefined,
        projectName: proj?.name || undefined
      });
      if (res.pins) {
        const syncedPins = normalizePins(res.pins);
        const syncedOrg = applyPinsToOrg(
          this.state.sessions,
          this.state.projects,
          this.state.groups,
          syncedPins
        );
        this.setState({
          pins: syncedPins,
          sessions: syncedOrg.sessions,
          projects: syncedOrg.projects,
          groups: syncedOrg.groups,
          orgRevision:
            typeof res.revision === 'number' ? res.revision : this.state.orgRevision
        });
      }
    } catch (err) {
      this.setState(prevState);
      const code = (err as { code?: string })?.code;
      if (code === 'PERMISSION_DENIED') {
        this.showToast(this.t('store.l0ReadOnly'));
      } else {
        this.showToast(this.t('store.groupUpdateFailed', { msg: (err as Error).message }));
      }
    }
  }

  public async createGroup(
    name: string,
    opts?: {
      id?: string;
      icon?: string | null;
      pinned?: boolean;
      projectIds?: string[];
      workspaceUris?: string[];
      sessionIds?: string[];
    }
  ): Promise<void> {
    const clean = name.trim();
    if (!clean) return;
    if (!this.ensureOrgWriteAllowed(false)) return;

    try {
      const res = await api.mutateSessionGroups({
        action: 'upsert',
        ...(opts?.id ? { id: opts.id } : {}),
        ...(opts?.icon ? { icon: opts.icon } : {}),
        ...(typeof opts?.pinned === 'boolean' ? { pinned: opts.pinned } : {}),
        name: clean,
        projectIds: opts?.projectIds,
        workspaceUris: opts?.workspaceUris,
        sessionIds: opts?.sessionIds
      });
      if (Array.isArray(res.groups)) {
        const syncedPins = res.pins ? normalizePins(res.pins) : this.state.pins;
        const syncedOrg = applyPinsToOrg(
          this.state.sessions,
          this.state.projects,
          res.groups,
          syncedPins
        );
        this.setState({
          groups: syncedOrg.groups,
          pins: syncedPins,
          orgRevision:
            typeof res.revision === 'number' ? res.revision : this.state.orgRevision
        });
      }
      this.showToast(this.t('store.groupCreated', { name: clean }));
    } catch (err) {
      this.showToast(this.t('store.groupCreateFailed', { msg: (err as Error).message }));
    }
  }

  public async renameGroup(groupId: string, name: string): Promise<void> {
    const clean = name.trim();
    if (!groupId || !clean) return;
    if (!this.ensureOrgWriteAllowed(false)) return;

    const prevGroups = this.state.groups;
    this.setState({
      groups: prevGroups.map((g) => (g.id === groupId ? { ...g, name: clean } : g))
    });
    try {
      const res = await api.mutateSessionGroups({ action: 'upsert', id: groupId, name: clean });
      if (Array.isArray(res.groups)) {
        const syncedPins = res.pins ? normalizePins(res.pins) : this.state.pins;
        const syncedOrg = applyPinsToOrg(
          this.state.sessions,
          this.state.projects,
          res.groups,
          syncedPins
        );
        this.setState({
          groups: syncedOrg.groups,
          pins: syncedPins,
          orgRevision:
            typeof res.revision === 'number' ? res.revision : this.state.orgRevision
        });
      }
    } catch (err) {
      this.setState({ groups: prevGroups });
      this.showToast(this.t('store.groupUpdateFailed', { msg: (err as Error).message }));
    }
  }

  public async setGroupIcon(groupId: string, icon: string | null): Promise<void> {
    if (!groupId) return;
    if (!this.ensureOrgWriteAllowed(false)) return;

    const current = this.state.groups.find((g) => g.id === groupId);
    if (!current) return;
    const prevGroups = this.state.groups;
    this.setState({
      groups: prevGroups.map((g) => (g.id === groupId ? { ...g, icon } : g))
    });
    try {
      const res = await api.mutateSessionGroups({
        action: 'upsert',
        id: groupId,
        name: current.name,
        ...(current.source ? { source: current.source } : {}),
        icon
      });
      if (Array.isArray(res.groups)) {
        const syncedPins = res.pins ? normalizePins(res.pins) : this.state.pins;
        const syncedOrg = applyPinsToOrg(
          this.state.sessions,
          this.state.projects,
          res.groups,
          syncedPins
        );
        this.setState({
          groups: syncedOrg.groups,
          pins: syncedPins,
          orgRevision:
            typeof res.revision === 'number' ? res.revision : this.state.orgRevision
        });
      }
      this.showToast(this.t('store.groupIconUpdated'));
    } catch (err) {
      this.setState({ groups: prevGroups });
      this.showToast(this.t('store.groupUpdateFailed', { msg: (err as Error).message }));
    }
  }

  public async setNodeCollapsed(
    nodeType: 'group' | 'project' | 'worktree',
    id: string,
    collapsed: boolean
  ): Promise<void> {
    if (!id) return;
    if (!this.ensureOrgWriteAllowed(false)) return;

    const prevGroups = this.state.groups;
    const prevProjects = this.state.projects;
    const prevCollapsedNodes = this.state.collapsedNodes;

    if (nodeType === 'group') {
      this.setState({
        groups: prevGroups.map((g) => (g.id === id ? { ...g, collapsed } : g))
      });
    } else {
      const bucket = nodeType === 'project' ? 'projects' : 'worktrees';
      const nextBucket = { ...prevCollapsedNodes[bucket] };
      if (collapsed) nextBucket[id] = true;
      else delete nextBucket[id];
      const nextCollapsedNodes: CollapsedNodes = {
        ...prevCollapsedNodes,
        [bucket]: nextBucket
      };
      this.setState({
        collapsedNodes: nextCollapsedNodes,
        projects: syncProjectsCollapsedNodes(prevProjects, nextCollapsedNodes)
      });
    }

    try {
      const res = await api.setNodeCollapsed({ nodeType, id, collapsed });
      const syncedCollapsedNodes = res.collapsedNodes
        ? normalizeCollapsedNodes(res.collapsedNodes)
        : this.state.collapsedNodes;
      const syncedGroups = Array.isArray(res.groups)
        ? applyPinsToOrg(this.state.sessions, this.state.projects, res.groups, this.state.pins).groups
        : this.state.groups;
      this.setState({
        groups: syncedGroups,
        collapsedNodes: syncedCollapsedNodes,
        projects: syncProjectsCollapsedNodes(this.state.projects, syncedCollapsedNodes),
        orgRevision:
          typeof res.revision === 'number' ? res.revision : this.state.orgRevision
      });
    } catch (err) {
      this.setState({
        groups: prevGroups,
        projects: prevProjects,
        collapsedNodes: prevCollapsedNodes
      });
      this.showToast(this.t('store.collapseFailed', { msg: (err as Error).message }));
    }
  }

  public async toggleGroupCollapsed(groupId: string, collapsed?: boolean): Promise<void> {
    if (!groupId) return;
    const current = this.state.groups.find((g) => g.id === groupId);
    if (!current) return;
    const nextCollapsed = typeof collapsed === 'boolean' ? collapsed : !current.collapsed;
    await this.setNodeCollapsed('group', groupId, nextCollapsed);
  }

  public async assignSessionProject(cascadeId: string, projectId: string | null): Promise<boolean> {
    if (!cascadeId) return false;
    if (!this.ensureOrgWriteAllowed(false)) return false;

    const prevSessions = this.state.sessions;
    const targetProj = projectId
      ? this.state.projects.find((p) => p.id === projectId) || null
      : null;
    this.setState({
      sessions: prevSessions.map((s) =>
        s.cascadeId === cascadeId
          ? { ...s, projectId, projectName: targetProj ? targetProj.name : null }
          : s
      )
    });

    try {
      const res = await api.assignSessionProject(cascadeId, { projectId });
      if (typeof res.revision === 'number') {
        this.setState({ orgRevision: res.revision });
      }
      this.showToast(this.t('store.sessionProjectUpdated'));
      await this.refreshSessionsAndOrg(this.includeArchivedSynced);
      return true;
    } catch (err) {
      this.setState({ sessions: prevSessions });
      this.showToast(this.t('store.sessionProjectFailed', { msg: (err as Error).message }));
      return false;
    }
  }

  public async forkSession(
    cascadeId: string,
    target: 'FORK_TARGET_CURRENT_WORKSPACE' | 'FORK_TARGET_NEW_WORKTREE' = 'FORK_TARGET_CURRENT_WORKSPACE'
  ): Promise<boolean> {
    if (!cascadeId) return false;
    if (!this.ensureOrgWriteAllowed(false)) return false;
    try {
      const res = await api.forkSession(cascadeId, { target });
      this.showToast(this.t('store.sessionForked'));
      await this.refreshSessionsAndOrg(this.includeArchivedSynced);
      if (res?.cascadeId) {
        await this.selectSession(res.cascadeId);
      }
      return true;
    } catch (err) {
      this.showToast(this.t('store.sessionForkFailed', { msg: (err as Error).message }));
      return false;
    }
  }

  public async refreshWorktrees(rootPath?: string): Promise<void> {
    if (!this.state.token) return;
    try {
      if (rootPath) {
        await api.getGitWorktrees(rootPath, true).catch(() => null);
      }
      await this.refreshSessionsAndOrg(this.includeArchivedSynced);
      this.showToast(this.t('store.wtRefreshedToast'));
    } catch (err) {
      this.showToast(this.t('store.wtMutateFailed', { msg: (err as Error).message }));
    }
  }

  public async mutateWorktree(payload: {
    root: string;
    action: 'add' | 'remove' | 'prune';
    path?: string;
    branch?: string;
    createBranch?: boolean;
  }): Promise<boolean> {
    if (!this.ensureOrgWriteAllowed(true)) return false;
    try {
      await api.gitWorktree(payload);
      await this.refreshSessionsAndOrg(this.includeArchivedSynced);
      if (payload.action === 'add') {
        this.showToast(this.t('store.wtCreatedToast'));
      } else if (payload.action === 'remove') {
        this.showToast(this.t('store.wtRemovedToast'));
      } else if (payload.action === 'prune') {
        this.showToast(this.t('store.wtPrunedToast'));
      }
      return true;
    } catch (err) {
      this.showToast(this.t('store.wtMutateFailed', { msg: (err as Error).message }));
      return false;
    }
  }

  public async deleteGroup(groupId: string): Promise<void> {
    if (!groupId) return;
    if (!this.ensureOrgWriteAllowed(false)) return;

    const prevState = {
      groups: this.state.groups,
      projects: this.state.projects,
      sessions: this.state.sessions,
      pins: this.state.pins
    };
    const nextGroups = prevState.groups.filter((g) => g.id !== groupId);
    const nextProjects = prevState.projects.map((p) =>
      p.groupId === groupId ? { ...p, groupId: null } : p
    );
    const nextSessions = prevState.sessions.map((s) =>
      s.groupId === groupId ? { ...s, groupId: null } : s
    );
    this.setState({ groups: nextGroups, projects: nextProjects, sessions: nextSessions });

    try {
      const res = await api.mutateSessionGroups({ action: 'delete', id: groupId });
      if (Array.isArray(res.groups)) {
        const syncedPins = res.pins ? normalizePins(res.pins) : this.state.pins;
        const syncedOrg = applyPinsToOrg(nextSessions, nextProjects, res.groups, syncedPins);
        this.setState({
          groups: syncedOrg.groups,
          projects: syncedOrg.projects,
          sessions: syncedOrg.sessions,
          pins: syncedPins,
          orgRevision:
            typeof res.revision === 'number' ? res.revision : this.state.orgRevision
        });
      }
    } catch (err) {
      this.setState(prevState);
      this.showToast(this.t('store.groupDeleteFailed', { msg: (err as Error).message }));
    }
  }

  public async assignProjectGroup(
    groupId: string | null,
    target: { projectId?: string; sessionId?: string; workspaceUri?: string }
  ): Promise<void> {
    if (!this.ensureOrgWriteAllowed(false)) return;

    const prevState = {
      groups: this.state.groups,
      projects: this.state.projects,
      sessions: this.state.sessions,
      pins: this.state.pins
    };

    const optimisticProjects = this.state.projects.map((p) =>
      (target.projectId && p.id === target.projectId) ||
      (target.workspaceUri && p.uri === target.workspaceUri)
        ? { ...p, groupId }
        : p
    );
    const optimisticSessions = this.state.sessions.map((s) =>
      target.sessionId && s.cascadeId === target.sessionId ? { ...s, groupId } : s
    );
    this.setState({ projects: optimisticProjects, sessions: optimisticSessions });

    try {
      const res = await api.mutateSessionGroups({
        action: 'assign',
        groupId,
        projectId: target.projectId,
        sessionId: target.sessionId,
        workspaceUri: target.workspaceUri
      });
      if (Array.isArray(res.groups)) {
        const syncedPins = res.pins ? normalizePins(res.pins) : this.state.pins;
        const syncedOrg = applyPinsToOrg(
          optimisticSessions,
          optimisticProjects,
          res.groups,
          syncedPins
        );
        this.setState({
          groups: syncedOrg.groups,
          projects: syncedOrg.projects,
          sessions: syncedOrg.sessions,
          pins: syncedPins,
          orgRevision:
            typeof res.revision === 'number' ? res.revision : this.state.orgRevision
        });
      }
    } catch (err) {
      this.setState(prevState);
      this.showToast(this.t('store.groupUpdateFailed', { msg: (err as Error).message }));
    }
  }

  public async reorderOrg(req: OrgReorderRequest): Promise<void> {
    if (!this.ensureOrgWriteAllowed(false)) return;

    const prevState = {
      groupOrder: this.state.groupOrder,
      projectOrder: this.state.projectOrder,
      sessionOrder: this.state.sessionOrder,
      projects: this.state.projects,
      sessions: this.state.sessions,
      groups: this.state.groups
    };

    if (req.targetType === 'group') {
      this.setState({
        groupOrder: {
          ...this.state.groupOrder,
          [req.zone]: req.orderedIds
        }
      });
    } else if (req.targetType === 'project') {
      const containerKey = req.movedProject?.toGroupId || req.containerId || '__ungrouped__';
      const nextProjOrder = {
        ...this.state.projectOrder,
        [containerKey]: {
          ...(this.state.projectOrder[containerKey] || EMPTY_ZONE_ORDER),
          [req.zone]: req.orderedIds
        }
      };
      let nextProjects = this.state.projects;
      if (
        req.movedProject &&
        req.movedProject.fromGroupId !== req.movedProject.toGroupId
      ) {
        const movedId = req.movedProject.projectId;
        const toGid = req.movedProject.toGroupId ?? null;
        nextProjects = nextProjects.map((p) =>
          p.id === movedId ? { ...p, groupId: toGid } : p
        );
      }
      this.setState({ projectOrder: nextProjOrder, projects: nextProjects });
    } else if (req.targetType === 'session') {
      const containerKey = req.containerId || '__standalone__';
      if (containerKey === '__pinned__') {
        this.setState({
          sessionOrder: {
            ...this.state.sessionOrder,
            __pinned__: req.orderedIds
          }
        });
      } else {
        const existing = this.state.sessionOrder[containerKey];
        const baseZone =
          existing && !Array.isArray(existing) ? existing : EMPTY_ZONE_ORDER;
        this.setState({
          sessionOrder: {
            ...this.state.sessionOrder,
            [containerKey]: {
              ...baseZone,
              [req.zone]: req.orderedIds
            }
          }
        });
      }
    }

    try {
      const res = await api.reorderOrg({
        ...req,
        expectedRevision: req.expectedRevision ?? this.state.orgRevision
      });
      if (res.org) {
        this.applyOrgSnapshot(res.org as unknown as Record<string, unknown>);
      } else if (typeof res.revision === 'number') {
        this.setState({ orgRevision: res.revision });
      }
    } catch (err) {
      this.setState(prevState);
      this.showToast(this.t('store.reorderFailed', { msg: (err as Error).message }));
    }
  }

  public async archiveSession(cascadeId: string, archived: boolean): Promise<boolean> {
    if (!cascadeId) return false;
    if (!this.ensureOrgWriteAllowed(false)) return false;

    const prevState = {
      sessions: this.state.sessions,
      archivedList: this.state.archivedList,
      archivedSessions: this.state.archivedSessions,
      archivedCount: this.state.archivedCount,
      pins: this.state.pins,
      sessionOrder: this.state.sessionOrder,
      activeSessionId: this.state.activeSessionId,
      activeSession: this.state.activeSession,
      events: this.state.events,
      loadingSession: this.state.loadingSession
    };

    if (archived) {
      const target = prevState.sessions.find((s) => s.cascadeId === cascadeId);
      const nextSessions = prevState.sessions.filter((s) => s.cascadeId !== cascadeId);
      const nextPins: SessionPins = {
        ...prevState.pins,
        sessions: prevState.pins.sessions.filter((id) => id !== cascadeId)
      };
      const targetStatus = String(target?.status || '').toUpperCase();
      const targetRunning = targetStatus.includes('RUNNING') || targetStatus.includes('GENERATING');
      const meta: ArchivedSessionMeta = {
        archivedAt: new Date().toISOString(),
        archivedAtStepCount: target?.stepCount,
        archivedWasRunning: targetRunning,
        projectId: target?.projectId ?? null,
        projectName: target?.projectName ?? null,
        titleSnapshot: target?.title
      };
      const nextArchivedMap = { ...prevState.archivedSessions, [cascadeId]: meta };
      const nextArchivedList = target
        ? [
            { ...target, archived: true, archivedAt: meta.archivedAt, pinned: false },
            ...prevState.archivedList.filter((s) => s.cascadeId !== cascadeId)
          ]
        : prevState.archivedList;

      const nextActiveId =
        resolveNextActiveSessionId(prevState.sessions, cascadeId, prevState.activeSessionId) || '';
      const activeChanged = nextActiveId !== prevState.activeSessionId;

      this.setState({
        sessions: nextSessions,
        archivedList: nextArchivedList,
        archivedSessions: nextArchivedMap,
        archivedCount: Math.max(prevState.archivedCount + 1, Object.keys(nextArchivedMap).length),
        pins: nextPins,
        sessionOrder: {
          ...prevState.sessionOrder,
          ...(Array.isArray(prevState.sessionOrder.__pinned__)
            ? {
                __pinned__: prevState.sessionOrder.__pinned__.filter((id) => id !== cascadeId)
              }
            : {})
        },
        activeSessionId: nextActiveId,
        ...(activeChanged && !nextActiveId
          ? { activeSession: null, events: [], loadingSession: false }
          : {})
      });
      if (activeChanged) {
        syncSessionUrl(nextActiveId || null);
      }

      try {
        const res = await api.archiveSession(cascadeId, {
          archived: true,
          stepCount: target?.stepCount,
          isRunning: targetRunning,
          projectId: target?.projectId ?? null,
          projectName: target?.projectName ?? null,
          titleSnapshot: target?.title
        });
        this.setState({
          orgRevision:
            typeof res.revision === 'number' ? res.revision : this.state.orgRevision,
          archivedCount:
            typeof res.archivedCount === 'number'
              ? res.archivedCount
              : this.state.archivedCount
        });
        if (activeChanged && nextActiveId) {
          void this.selectSession(nextActiveId);
        }
        this.showToast(this.t('store.archivedToast'), 5000, {
          label: this.t('left.undo'),
          onAction: () => {
            void this.archiveSession(cascadeId, false);
          }
        });
        return true;
      } catch (err) {
        this.setState(prevState);
        if (activeChanged) {
          syncSessionUrl(prevState.activeSessionId || null);
        }
        this.showToast(this.t('store.archiveFailed', { msg: (err as Error).message }));
        return false;
      }
    }

    // Restore from archive
    const target = prevState.archivedList.find((s) => s.cascadeId === cascadeId);
    const nextArchivedMap = { ...prevState.archivedSessions };
    delete nextArchivedMap[cascadeId];
    const nextArchivedList = prevState.archivedList.filter((s) => s.cascadeId !== cascadeId);
    const nextSessions = target
      ? [{ ...target, archived: false, archivedAt: null }, ...prevState.sessions]
      : prevState.sessions;

    this.setState({
      sessions: nextSessions,
      archivedList: nextArchivedList,
      archivedSessions: nextArchivedMap,
      archivedCount: Math.max(0, prevState.archivedCount - 1)
    });

    try {
      const res = await api.archiveSession(cascadeId, { archived: false });
      this.setState({
        orgRevision: typeof res.revision === 'number' ? res.revision : this.state.orgRevision,
        archivedCount:
          typeof res.archivedCount === 'number' ? res.archivedCount : this.state.archivedCount
      });
      await this.refreshSessionsAndOrg(this.includeArchivedSynced);
      if (!this.state.activeSessionId) {
        await this.selectSession(cascadeId);
      }
      this.showToast(this.t('store.restoredToast'));
      return true;
    } catch (err) {
      this.setState(prevState);
      this.showToast(this.t('store.archiveFailed', { msg: (err as Error).message }));
      return false;
    }
  }

  public async renameSession(cascadeId: string, title: string): Promise<boolean> {
    const cleanId = String(cascadeId || '').trim();
    const cleanTitle = String(title || '').trim();
    if (!cleanId || !cleanTitle) return false;
    if (!this.ensureOrgWriteAllowed(false)) return false;

    const prevSessions = this.state.sessions;
    const prevArchived = this.state.archivedList;
    const prevActive = this.state.activeSession;

    this.setState({
      sessions: prevSessions.map((s) =>
        s.cascadeId === cleanId ? { ...s, title: cleanTitle } : s
      ),
      archivedList: prevArchived.map((s) =>
        s.cascadeId === cleanId ? { ...s, title: cleanTitle } : s
      ),
      ...(prevActive && prevActive.cascadeId === cleanId
        ? { activeSession: { ...prevActive, title: cleanTitle } }
        : {})
    });

    try {
      await api.renameSession(cleanId, cleanTitle);
      return true;
    } catch (err) {
      this.setState({
        sessions: prevSessions,
        archivedList: prevArchived,
        activeSession: prevActive
      });
      this.showToast(this.t('store.projectUpdateFailed', { msg: (err as Error).message }));
      return false;
    }
  }

  public async toggleSessionUnread(cascadeId: string, unread: boolean): Promise<boolean> {
    const cleanId = String(cascadeId || '').trim();
    if (!cleanId) return false;
    if (!this.ensureOrgWriteAllowed(false)) return false;

    const prevSessions = this.state.sessions;
    const prevArchived = this.state.archivedList;
    const target =
      prevSessions.find((s) => s.cascadeId === cleanId) ||
      prevArchived.find((s) => s.cascadeId === cleanId);

    this.setState({
      sessions: prevSessions.map((s) =>
        s.cascadeId === cleanId ? { ...s, unread } : s
      ),
      archivedList: prevArchived.map((s) =>
        s.cascadeId === cleanId ? { ...s, unread } : s
      )
    });

    try {
      await api.markSessionRead(cleanId, {
        unread,
        lastReadStepCount: target?.stepCount ?? 0,
        lastReadAt: new Date().toISOString()
      });
      return true;
    } catch (err) {
      this.setState({
        sessions: prevSessions,
        archivedList: prevArchived
      });
      this.showToast(this.t('store.projectUpdateFailed', { msg: (err as Error).message }));
      return false;
    }
  }

  public async deleteSession(
    cascadeId: string,
    mode: 'auto' | 'local_hide' = 'auto'
  ): Promise<{
    ok: boolean;
    canFallbackLocalHide?: boolean;
    reasonCode?: string;
    message?: string;
  }> {
    if (!cascadeId) return { ok: false };
    if (!this.ensureOrgWriteAllowed(true)) return { ok: false };

    const prevState = {
      sessions: this.state.sessions,
      archivedList: this.state.archivedList,
      archivedSessions: this.state.archivedSessions,
      archivedCount: this.state.archivedCount,
      pins: this.state.pins,
      sessionOrder: this.state.sessionOrder,
      activeSessionId: this.state.activeSessionId,
      activeSession: this.state.activeSession,
      events: this.state.events,
      loadingSession: this.state.loadingSession
    };

    const nextSessions = prevState.sessions.filter((s) => s.cascadeId !== cascadeId);
    const nextArchivedList = prevState.archivedList.filter((s) => s.cascadeId !== cascadeId);
    const nextArchivedMap = { ...prevState.archivedSessions };
    const wasArchived = Boolean(nextArchivedMap[cascadeId]);
    delete nextArchivedMap[cascadeId];

    const nextActiveId =
      resolveNextActiveSessionId(prevState.sessions, cascadeId, prevState.activeSessionId) || '';
    const activeChanged = nextActiveId !== prevState.activeSessionId;

    this.setState({
      sessions: nextSessions,
      archivedList: nextArchivedList,
      archivedSessions: nextArchivedMap,
      archivedCount: wasArchived
        ? Math.max(0, prevState.archivedCount - 1)
        : prevState.archivedCount,
      pins: {
        ...prevState.pins,
        sessions: prevState.pins.sessions.filter((id) => id !== cascadeId)
      },
      activeSessionId: nextActiveId,
      ...(activeChanged && !nextActiveId
        ? { activeSession: null, events: [], loadingSession: false }
        : {})
    });
    if (activeChanged) {
      syncSessionUrl(nextActiveId || null);
    }

    try {
      await api.deleteSession(cascadeId, mode);
      if (activeChanged && nextActiveId) {
        void this.selectSession(nextActiveId);
      }
      this.showToast(
        mode === 'local_hide' ? this.t('store.deletedLocalToast') : this.t('store.deletedHostToast')
      );
      void this.refreshSessionsAndOrg(this.includeArchivedSynced);
      return { ok: true };
    } catch (err) {
      this.setState(prevState);
      if (activeChanged) {
        syncSessionUrl(prevState.activeSessionId || null);
      }
      const apiErr = err as ApiError;
      if (apiErr?.status === 503 && apiErr.canFallbackLocalHide) {
        return {
          ok: false,
          canFallbackLocalHide: true,
          reasonCode: apiErr.reasonCode,
          message: apiErr.message
        };
      }
      this.showToast(this.t('store.deleteFailed', { msg: (err as Error).message }));
      return { ok: false, message: (err as Error).message };
    }
  }

  public async createLocalProject(req: {
    path?: string;
    rootPath?: string;
    name?: string;
    groupId?: string | null;
    createDir?: boolean;
  }): Promise<HostProject | null> {
    if (!this.ensureOrgWriteAllowed(true)) return null;
    const rootPath = (req.rootPath || req.path || '').trim();
    if (!rootPath) return null;
    const fallbackName =
      rootPath.replace(/\/+$/, '').split('/').filter(Boolean).pop() || rootPath;
    const name = (req.name || '').trim() || fallbackName;
    try {
      const res = await api.createProject({
        name,
        rootPath,
        groupId: req.groupId,
        createDir: req.createDir
      });
      this.applyOrgSnapshot(res as unknown as Record<string, unknown>);
      await this.refreshSessionsAndOrg(this.includeArchivedSynced);
      this.showToast(this.t('store.projectCreatedToast', { name: res.project.name }));
      return res.project;
    } catch (err) {
      this.showToast(this.t('store.projectCreateFailed', { msg: (err as Error).message }));
      return null;
    }
  }

  public async renameProject(projectId: string, name: string): Promise<void> {
    const clean = name.trim();
    if (!projectId || !clean) return;
    if (!this.ensureOrgWriteAllowed(false)) return;

    const prevProjects = this.state.projects;
    this.setState({
      projects: prevProjects.map((p) => (p.id === projectId ? { ...p, name: clean } : p))
    });
    try {
      const res = await api.updateProject(projectId, { name: clean });
      if (res.project) {
        this.setState({
          projects: this.state.projects.map((p) =>
            p.id === projectId ? { ...p, ...res.project } : p
          ),
          orgRevision:
            typeof res.revision === 'number' ? res.revision : this.state.orgRevision
        });
      }
      this.showToast(this.t('store.projectRenamedToast', { name: clean }));
    } catch (err) {
      this.setState({ projects: prevProjects });
      this.showToast(this.t('store.projectUpdateFailed', { msg: (err as Error).message }));
    }
  }

  public async setProjectIcon(projectId: string, icon: string | null): Promise<void> {
    if (!projectId) return;
    if (!this.ensureOrgWriteAllowed(false)) return;

    const current = this.state.projects.find((p) => p.id === projectId);
    const prevProjects = this.state.projects;
    this.setState({
      projects: prevProjects.map((p) => (p.id === projectId ? { ...p, icon } : p))
    });
    try {
      const res = await api.updateProject(projectId, {
        icon,
        ...(current?.uri ? { workspaceUri: current.uri } : {}),
        ...(current?.rootPath || current?.path
          ? { rootPath: current.rootPath || current.path || undefined }
          : {})
      });
      if (res.project) {
        this.setState({
          projects: this.state.projects.map((p) =>
            p.id === projectId ? { ...p, ...res.project } : p
          ),
          orgRevision:
            typeof res.revision === 'number' ? res.revision : this.state.orgRevision
        });
      }
      this.showToast(this.t('store.projectIconUpdated'));
    } catch (err) {
      this.setState({ projects: prevProjects });
      this.showToast(this.t('store.projectUpdateFailed', { msg: (err as Error).message }));
    }
  }

  public async removeProject(projectId: string): Promise<void> {
    if (!projectId) return;
    if (!this.ensureOrgWriteAllowed(true)) return;

    const prevState = {
      projects: this.state.projects,
      pins: this.state.pins
    };
    const targetProject = prevState.projects.find((p) => p.id === projectId);
    this.setState({
      projects: prevState.projects.filter((p) => p.id !== projectId),
      pins: {
        ...prevState.pins,
        projects: prevState.pins.projects.filter((id) => id !== projectId)
      }
    });
    try {
      const res = await api.deleteProject(projectId);
      if (typeof res.revision === 'number') {
        this.setState({ orgRevision: res.revision });
      }
      this.showToast(
        this.t('store.projectRemovedToast', { name: targetProject?.name || projectId })
      );
      void this.refreshSessionsAndOrg(this.includeArchivedSynced);
    } catch (err) {
      this.setState(prevState);
      this.showToast(this.t('store.projectUpdateFailed', { msg: (err as Error).message }));
    }
  }

  public async handleRemoteProjectCreated(project?: HostProject | null): Promise<void> {
    await this.refreshSessionsAndOrg(this.includeArchivedSynced);
    if (project?.name) {
      this.showToast(this.t('store.projectCreatedToast', { name: project.name }));
    }
  }

  public async selectSession(cascadeId: string): Promise<void> {
    if (!cascadeId) return;
    this.unreadAttentionIds.delete(cascadeId);
    if (!this.isDocumentHidden()) {
      void clearAppBadgeSafe();
    } else {
      this.syncAppBadge();
    }
    const prevId = this.state.activeSessionId;
    await Promise.all([
      flushDraftSave(prevId).catch(() => {}),
      prevId !== cascadeId ? flushSnapshotSave().catch(() => {}) : Promise.resolve()
    ]);
    const [snap, draft] = await Promise.all([
      loadSessionSnapshot(cascadeId),
      loadDraft(cascadeId)
    ]);

    const selectedSession =
      this.state.sessions.find((s) => s.cascadeId === cascadeId) ||
      this.state.archivedList.find((s) => s.cascadeId === cascadeId);
    const shouldClearUnread = Boolean(selectedSession?.unread);

    writeJsonPref('agy_remote_last_session_v1', cascadeId);

    const isSelectedEmpty =
      (snap?.events?.length ?? 0) === 0 && (selectedSession?.stepCount ?? 0) === 0;

    this.setState({
      activeSessionId: cascadeId,
      activeSession: snap?.session ?? null,
      events: snap?.events ?? [],
      composerText: draft,
      leftOpen: false,
      rightWorkspaceOverride: null,
      ...(isSelectedEmpty
        ? {
            telemetry: {
              ...this.state.telemetry,
              context: { available: false, data: null }
            }
          }
        : {}),
      ...(shouldClearUnread
        ? {
            sessions: this.state.sessions.map((s) =>
              s.cascadeId === cascadeId ? { ...s, unread: false } : s
            ),
            archivedList: this.state.archivedList.map((s) =>
              s.cascadeId === cascadeId ? { ...s, unread: false } : s
            )
          }
        : {})
    });
    if (shouldClearUnread && this.state.token && this.state.permissionLevel !== 'L0') {
      void api
        .markSessionRead(cascadeId, {
          unread: false,
          lastReadStepCount: selectedSession?.stepCount ?? 0,
          lastReadAt: new Date().toISOString()
        })
        .catch(() => {});
    }

    if (this.state.token) {
      this.sse?.connect(this.state.token, cascadeId);
      await this.loadSessionDetail(cascadeId);
      this.syncSessionQueue(cascadeId);
      this.refreshDiffBadge();
    }
  }

  public async loadSessionDetail(cascadeId: string): Promise<void> {
    if (!cascadeId || !this.state.token) return;
    const seqAtStart = this.optimisticSeq;
    this.setState({ loadingSession: true });
    try {
      const res = await api.getSession(cascadeId);
      if (this.state.activeSessionId !== cascadeId) return;
      const serverEvents = Array.isArray(res.events) ? res.events : [];
      const inFlightOptimistic = this.state.events.filter(
        (ev) => ev.seq < 0 && Math.abs(ev.seq) > seqAtStart
      );
      const events =
        inFlightOptimistic.length > 0
          ? mergeEvents(serverEvents, inFlightOptimistic)
          : serverEvents.slice().sort(compareSessionEvents);
      const isLoadedEmpty =
        events.length === 0 && Number(res.session?.numTotalSteps ?? 0) === 0;
      this.setState({
        activeSession: res.session || null,
        events,
        loadingSession: false,
        ...(isLoadedEmpty
          ? {
              telemetry: {
                ...this.state.telemetry,
                context: { available: false, data: null }
              }
            }
          : {})
      });
      saveSessionSnapshot(
        cascadeId,
        res.session || null,
        events.filter((ev) => ev.seq >= 0)
      ).catch(() => {});
    } catch {
      this.setState({ loadingSession: false });
    }
  }

  public async syncSessionQueue(cascadeId: string): Promise<void> {
    if (!cascadeId || !this.state.token || !this.state.online) return;
    try {
      const res = await api.listSessionQueue(cascadeId);
      if (Array.isArray(res.queue)) {
        this.replaceServerQueueForSession(cascadeId, res.queue);
      }
    } catch {}
  }

  private replaceServerQueueForSession(
    sessionId: string,
    rawQueue: unknown[],
    eventsOverride?: SessionEvent[]
  ): void {
    const normalizedServer = rawQueue
      .map((item) => normalizeQueueItem(item, sessionId))
      .filter((item): item is QueuedMessage => Boolean(item));
    const others = this.state.queue.filter(
      (q) => q.sessionId !== sessionId || (q.source === 'local' && !this.state.online)
    );
    const next = [...others, ...normalizedServer];
    const unchanged =
      next.length === this.state.queue.length &&
      next.every((item, idx) => {
        const cur = this.state.queue[idx];
        return (
          cur &&
          cur.id === item.id &&
          cur.queueId === item.queueId &&
          cur.status === item.status &&
          cur.dispatchMode === item.dispatchMode &&
          cur.text === item.text &&
          cur.source === item.source
        );
      });
    if (unchanged) {
      if (eventsOverride) {
        this.setState({ events: eventsOverride });
      }
      return;
    }
    this.setState(eventsOverride ? { queue: next, events: eventsOverride } : { queue: next });
    saveQueue(next).catch(() => {});
  }

  public async createNewSession(
    title?: string,
    workspaceUri?: string,
    opts?: { worktreePath?: string; projectId?: string | null; standalone?: boolean }
  ): Promise<void> {
    try {
      const res = await api.createSession({
        title,
        workspaceUri,
        ...(opts?.worktreePath ? { worktreePath: opts.worktreePath } : {}),
        ...(opts?.projectId !== undefined ? { projectId: opts.projectId } : {}),
        ...(opts?.standalone !== undefined ? { standalone: opts.standalone } : {})
      });
      await this.refreshSessionsAndOrg(this.includeArchivedSynced);
      if (res.cascadeId) {
        await this.selectSession(res.cascadeId);
      }
      this.setState({ leftOpen: false });
    } catch (err) {
      this.showToast(this.t('store.newSessionFailed', { msg: (err as Error).message }));
    }
  }

  public getActiveWorkspaceContext(): {
    rootPath: string;
    sessionRootPath: string;
    worktreeId: string | null;
    worktreeBranch: string | null;
    worktreeStatus: string | null;
    isMissing: boolean;
    missingPath: string | null;
    isOverride: boolean;
  } {
    const active = this.state.sessions.find((s) => s.cascadeId === this.state.activeSessionId);
    const sessionWtPath = normalizeRootUri(active?.worktreePath || active?.workspaceUri);

    let matchedWt = null as import('../types').WorktreeDto | null;
    for (const p of this.state.projects) {
      if (!Array.isArray(p.worktrees)) continue;
      for (const wt of p.worktrees) {
        if (active?.worktreeId && wt.worktreeId === active.worktreeId) {
          matchedWt = wt;
          break;
        }
        if (sessionWtPath && normalizeRootUri(wt.path) === sessionWtPath) {
          matchedWt = wt;
          break;
        }
      }
      if (matchedWt) break;
    }

    const sessionIsMissing = Boolean(
      active &&
        (active.worktreeStatus === 'missing' ||
          matchedWt?.status === 'missing' ||
          matchedWt?.prunable === true ||
          matchedWt?.exists === false)
    );
    const missingPath = sessionIsMissing
      ? normalizeRootUri(matchedWt?.path || active?.worktreePath || active?.workspaceUri) || null
      : null;

    if (this.state.rightWorkspaceOverride) {
      const overridePath = normalizeRootUri(this.state.rightWorkspaceOverride);
      let overrideWt = null as import('../types').WorktreeDto | null;
      for (const p of this.state.projects) {
        const hit = p.worktrees?.find((w) => normalizeRootUri(w.path) === overridePath);
        if (hit) {
          overrideWt = hit;
          break;
        }
      }
      const overrideMissing = Boolean(
        overrideWt && (overrideWt.status === 'missing' || overrideWt.prunable || overrideWt.exists === false)
      );
      return {
        rootPath: overrideMissing ? '' : overridePath,
        sessionRootPath: sessionWtPath,
        worktreeId: overrideWt?.worktreeId || null,
        worktreeBranch: overrideWt?.branch || overrideWt?.displayLabel || null,
        worktreeStatus: overrideWt?.status || null,
        isMissing: overrideMissing,
        missingPath: overrideMissing ? overridePath : null,
        isOverride: true
      };
    }

    if (sessionIsMissing) {
      return {
        rootPath: '',
        sessionRootPath: sessionWtPath,
        worktreeId: active?.worktreeId || matchedWt?.worktreeId || null,
        worktreeBranch: active?.worktreeBranch || matchedWt?.branch || matchedWt?.displayLabel || null,
        worktreeStatus: 'missing',
        isMissing: true,
        missingPath,
        isOverride: false
      };
    }

    if (sessionWtPath) {
      return {
        rootPath: sessionWtPath,
        sessionRootPath: sessionWtPath,
        worktreeId: active?.worktreeId || matchedWt?.worktreeId || null,
        worktreeBranch:
          active?.worktreeBranch || matchedWt?.branch || matchedWt?.displayLabel || active?.branchName || null,
        worktreeStatus: active?.worktreeStatus || matchedWt?.status || null,
        isMissing: false,
        missingPath: null,
        isOverride: false
      };
    }

    const firstProj = this.state.projects[0];
    let fallbackRoot = '';
    if (firstProj?.path || firstProj?.uri) {
      fallbackRoot = normalizeRootUri(firstProj.path || firstProj.uri);
    } else {
      const firstWs = this.state.bootstrap?.workspaces?.[0];
      fallbackRoot =
        typeof firstWs === 'string'
          ? normalizeRootUri(firstWs)
          : normalizeRootUri(firstWs?.path || firstWs?.uri);
    }

    return {
      rootPath: fallbackRoot,
      sessionRootPath: '',
      worktreeId: null,
      worktreeBranch: firstProj?.branchName || null,
      worktreeStatus: null,
      isMissing: false,
      missingPath: null,
      isOverride: false
    };
  }

  public getActiveWorkspaceRoot(): string {
    return this.getActiveWorkspaceContext().rootPath;
  }

  public setRightWorkspaceOverride(path: string | null, tab?: RightTabId): void {
    const clean = path ? normalizeRootUri(path) : null;
    this.setState({
      rightWorkspaceOverride: clean || null,
      ...(tab ? { rightOpen: true, leftOpen: false, rightTab: tab } : {})
    });
    void this.refreshDiffBadge();
  }

  public async refreshDiffBadge(): Promise<void> {
    const ctx = this.getActiveWorkspaceContext();
    if (!ctx.rootPath || ctx.isMissing || !this.state.token) {
      this.setState({ changedFilesCount: 0 });
      return;
    }
    try {
      const diff = await api.getGitDiff(ctx.rootPath);
      this.setState({ changedFilesCount: Array.isArray(diff.files) ? diff.files.length : 0 });
    } catch {}
  }

  private recordAttentionSet(sessions: SessionSummary[]): void {
    const nextIds = new Set<string>();
    const hidden = this.isDocumentHidden();
    let newlyTriggered = false;
    for (const s of sessions) {
      if (s.needsAttention) {
        nextIds.add(s.cascadeId);
        if (!this.prevAttentionIds.has(s.cascadeId)) {
          newlyTriggered = true;
          if (hidden) {
            this.unreadAttentionIds.add(s.cascadeId);
          }
        }
      } else {
        this.unreadAttentionIds.delete(s.cascadeId);
      }
    }
    this.prevAttentionIds = nextIds;
    if (newlyTriggered) {
      triggerForegroundAlert({
        sound: this.state.soundAlert,
        vibrate: this.state.vibrateAlert
      });
    }
    this.syncAppBadge();
  }

  private handleSessionDelta(payload: Record<string, unknown>): void {
    const sessObj =
      payload.session && typeof payload.session === 'object'
        ? (payload.session as Record<string, unknown>)
        : null;

    const cascadeId = String(
      payload.cascadeId || payload.sessionId || sessObj?.cascadeId || ''
    ).trim();
    const status = String(
      (typeof payload.status === 'string' && payload.status) ||
        (typeof sessObj?.status === 'string' && sessObj.status) ||
        ''
    );
    const rawTotal = payload.totalSteps ?? sessObj?.numTotalSteps;
    const totalSteps =
      typeof rawTotal === 'number' && Number.isFinite(rawTotal) ? rawTotal : undefined;
    const incomingEvents = Array.isArray(payload.events) ? (payload.events as SessionEvent[]) : [];

    const patch: Partial<RemoteState> = {};

    if (cascadeId) {
      let sessionsChanged = false;
      const nextSessions = this.state.sessions.map((s) => {
        if (s.cascadeId !== cascadeId) return s;
        const nextStatus = status || s.status;
        const nextStepCount = totalSteps !== undefined ? totalSteps : s.stepCount;
        if (nextStatus === s.status && nextStepCount === s.stepCount) {
          return s;
        }
        sessionsChanged = true;
        return {
          ...s,
          status: nextStatus,
          stepCount: nextStepCount
        };
      });
      if (sessionsChanged) {
        patch.sessions = nextSessions;
      }
    }

    const isActive = Boolean(cascadeId && cascadeId === this.state.activeSessionId);
    let mergedEvents = this.state.events;
    let nextDetail = this.state.activeSession;

    if (isActive) {
      mergedEvents = mergeEvents(this.state.events, incomingEvents);
      if (mergedEvents !== this.state.events) {
        patch.events = mergedEvents;
      }

      if (this.state.activeSession) {
        const nextStatus = status || this.state.activeSession.status;
        const nextNumTotalSteps =
          totalSteps !== undefined ? totalSteps : this.state.activeSession.numTotalSteps;
        if (
          nextStatus !== this.state.activeSession.status ||
          nextNumTotalSteps !== this.state.activeSession.numTotalSteps
        ) {
          nextDetail = {
            ...this.state.activeSession,
            status: nextStatus,
            numTotalSteps: nextNumTotalSteps
          };
          patch.activeSession = nextDetail;
        }
      } else if (sessObj) {
        nextDetail = {
          cascadeId,
          trajectoryId: typeof sessObj.trajectoryId === 'string' ? sessObj.trajectoryId : null,
          status: status || 'IDLE',
          numTotalSteps: totalSteps ?? mergedEvents.length,
          metadata:
            sessObj.metadata && typeof sessObj.metadata === 'object'
              ? (sessObj.metadata as Record<string, unknown>)
              : null
        };
        patch.activeSession = nextDetail;
      }
    }

    if (Object.keys(patch).length > 0) {
      this.setState(patch);
    }

    if (isActive) {
      const activeSummaryStatus =
        this.state.sessions.find((s) => s.cascadeId === cascadeId)?.status || '';
      const effectiveStatus = (status || nextDetail?.status || activeSummaryStatus).toUpperCase();
      const isStreaming =
        effectiveStatus.includes('RUNNING') || effectiveStatus.includes('GENERATING');
      const confirmedEvents = mergedEvents.filter((ev) => ev.seq >= 0);
      if (isStreaming) {
        scheduleSnapshotSave(cascadeId, nextDetail, confirmedEvents);
      } else {
        scheduleSnapshotSave(cascadeId, nextDetail, confirmedEvents);
        void flushSnapshotSave(cascadeId).catch(() => {});
      }

      if (status && status.toUpperCase().includes('IDLE')) {
        this.flushPendingQueue();
      }
    }
  }

  private handleAttentionUpdate(payload: Record<string, unknown>): void {
    if (Array.isArray(payload.sessions)) {
      const list = payload.sessions as SessionSummary[];
      const pinnedOrg = applyPinsToOrg(list, this.state.projects, this.state.groups, this.state.pins);
      this.recordAttentionSet(pinnedOrg.sessions);
      this.setState({ sessions: pinnedOrg.sessions });
      saveSessionsCache(pinnedOrg.sessions).catch(() => {});
      return;
    }
    const cascadeId = String(payload.cascadeId || payload.sessionId || '');
    if (!cascadeId) return;
    const nextSessions = this.state.sessions.map((s) =>
      s.cascadeId === cascadeId
        ? {
            ...s,
            status: typeof payload.status === 'string' && payload.status ? payload.status : s.status,
            needsAttention: Boolean(payload.needsAttention),
            attentionReason:
              typeof payload.attentionReason === 'string'
                ? payload.attentionReason
                : s.attentionReason
          }
        : s
    );
    this.recordAttentionSet(nextSessions);
    this.setState({ sessions: nextSessions });
  }

  private handleAuthRevoked(): void {
    clearSavedToken();
    removePref(PIN_ENABLED_HINT_KEY);
    removePref('agy_remote_last_session_v1');
    this.pinSessionToken = '';
    this.sse?.disconnect();
    this.setState({
      token: '',
      bootstrap: null,
      authError: this.t('store.authInvalid'),
      pinRequired: false,
      pinVerified: true,
      pinError: '',
      pinBusy: false,
      pinLockedUntilMs: null,
      sseStatus: 'disconnected',
      activeSessionId: '',
      activeSession: null,
      events: [],
      sessions: [],
      queue: [],
      composerText: '',
      composerImages: [],
      ready: true,
      bootStatus: 'idle',
      bootError: ''
    });
  }

  private handleTelemetryPatch(payload: Record<string, unknown>): void {
    const panels = (payload.panels as TelemetryPanels | undefined) || (payload as TelemetryPanels);
    const merged: TelemetryPanels = { ...this.state.telemetry, ...panels };
    const activeIsEmpty =
      Boolean(this.state.activeSessionId) &&
      this.state.events.length === 0 &&
      Number(this.state.activeSession?.numTotalSteps ?? 0) === 0;
    if (activeIsEmpty) {
      merged.context = { available: false, data: null };
    }
    if (this.pendingUserModelId && merged.context?.available && merged.context.data) {
      const chosen = this.state.models.find((m) => m.id === this.pendingUserModelId);
      merged.context = {
        ...merged.context,
        data: {
          ...merged.context.data,
          model: chosen?.label || this.pendingUserModelId
        }
      };
    }
    const patch: Partial<RemoteState> = { telemetry: merged };
    if (typeof payload.runningTasksCount === 'number' && Number.isFinite(payload.runningTasksCount)) {
      patch.runningTasksCount = payload.runningTasksCount;
    }
    this.setState(patch);
  }

  private handleStatePatch(payload: Record<string, unknown>): void {
    const key = typeof payload.key === 'string' ? payload.key : '';
    const val = payload.value as Record<string, unknown> | undefined;
    if (key === 'state:host.permission@1' && val) {
      const rawPerm = String(val.permissionLevel || '').trim().toUpperCase();
      const nextPerm: PermissionLevel =
        rawPerm === 'L2' || rawPerm === 'L1' || rawPerm === 'L0'
          ? (rawPerm as PermissionLevel)
          : val.allowRemoteWrite === true
            ? 'L1'
            : 'L0';
      const nextInfo = buildDefaultPermissionInfo(nextPerm, this.state.locale);
      const nextBootstrap = this.state.bootstrap
        ? {
            ...this.state.bootstrap,
            permissionLevel: nextPerm,
            permissionInfo: nextInfo,
            writeEnabled: nextPerm !== 'L0'
          }
        : null;
      this.setState({
        permissionLevel: nextPerm,
        permissionInfo: nextInfo,
        ...(nextBootstrap ? { bootstrap: nextBootstrap } : {})
      });
    } else if (key === 'state:quota.alerts@1' && val) {
      const rawList = Array.isArray(val.alerts) ? (val.alerts as QuotaAlertItem[]) : [];
      this.setState({
        quotaAlerts: rawList.filter((item) => item && item.id && item.channels?.pwa !== false)
      });
    } else if (key === 'state:host.locale@1' && val) {
      const nextLocale = normalizeLocale(val.bcp47 || val.locale || val.lang);
      if (nextLocale) {
        try {
          window.localStorage?.setItem(LOCALE_STORAGE_KEY, nextLocale);
        } catch {}
        if (typeof document !== 'undefined') document.documentElement.lang = nextLocale;
        this.setState({ locale: nextLocale });
      }
    } else if (key === 'state:composer.settings@1' && val) {
      const raw = (val.settings && typeof val.settings === 'object'
        ? val.settings
        : val) as Record<string, unknown>;
      const nextDispatch = raw.dispatchMode === 'queue' || raw.dispatchMode === 'steer'
        ? raw.dispatchMode
        : undefined;
      this.setState({
        composerSettings: {
          ...(nextDispatch ? { dispatchMode: nextDispatch } : {}),
          showQuickBar: raw.showQuickBar !== false,
          ghostSuggest: raw.ghostSuggest !== false,
          showPromptOptimizer: raw.showPromptOptimizer !== false,
          ...(Number.isFinite(Number(raw.autoCompactThresholdTokens))
            ? { autoCompactThresholdTokens: Number(raw.autoCompactThresholdTokens) }
            : {})
        },
        ...(nextDispatch ? { dispatchMode: nextDispatch } : {})
      });
    } else if (key === 'state:session.org@1' && val) {
      this.applyOrgSnapshot(val, { skipIfDragging: true });
      if (this.state.token && this.state.online && !this.isDraggingOrg) {
        const incomingArchivedCount =
          typeof val.archivedCount === 'number'
            ? val.archivedCount
            : Array.isArray(val.archivedSessionIds)
              ? val.archivedSessionIds.length
              : this.state.archivedCount;
        const needArchived =
          this.includeArchivedSynced ||
          this.state.archivedList.length > 0 ||
          incomingArchivedCount > 0;
        void this.refreshSessionsAndOrg(needArchived);
      }
    } else if (key === 'state:session.readState@1' && val) {
      const readMap =
        val.sessions && typeof val.sessions === 'object'
          ? (val.sessions as Record<string, { forceUnread?: boolean; lastReadStepCount?: number }>)
          : val.sessionReadState && typeof val.sessionReadState === 'object'
            ? (val.sessionReadState as Record<
                string,
                { forceUnread?: boolean; lastReadStepCount?: number }
              >)
            : null;
      if (readMap) {
        const applyUnread = (list: SessionSummary[]) =>
          list.map((s) => {
            const entry = readMap[s.cascadeId];
            if (!entry || typeof entry !== 'object') return s;
            const status = String(s.status || '').toUpperCase();
            if (status.includes('RUNNING') || status.includes('GENERATING')) {
              return s.unread ? { ...s, unread: false } : s;
            }
            if (typeof entry.forceUnread === 'boolean') {
              return s.unread === entry.forceUnread ? s : { ...s, unread: entry.forceUnread };
            }
            return s;
          });
        this.setState({
          sessions: applyUnread(this.state.sessions),
          archivedList: applyUnread(this.state.archivedList)
        });
      }
    } else if (key === 'state:remote.notifications@1' && val) {
      const nextPush = val.enablePushNotifications !== false;
      const nextBadge = val.enableAppBadge !== false;
      const prevBadge = this.state.enableAppBadge;
      this.setState({
        enablePushNotifications: nextPush,
        enableAppBadge: nextBadge
      });
      if (prevBadge && !nextBadge) {
        void clearAppBadgeSafe();
      } else if (nextBadge) {
        this.syncAppBadge();
      }
    }
  }

  private handleOrgUpdated(payload: Record<string, unknown>): void {
    if (this.isDraggingOrg) {
      this.pendingOrgRefresh = true;
      return;
    }
    if (
      payload.action === 'session.renamed' &&
      typeof payload.cascadeId === 'string' &&
      typeof payload.title === 'string' &&
      payload.title.trim()
    ) {
      const cid = payload.cascadeId.trim();
      const nextTitle = payload.title.trim();
      this.setState({
        sessions: this.state.sessions.map((s) =>
          s.cascadeId === cid ? { ...s, title: nextTitle } : s
        ),
        archivedList: this.state.archivedList.map((s) =>
          s.cascadeId === cid ? { ...s, title: nextTitle } : s
        ),
        ...(this.state.activeSession && this.state.activeSession.cascadeId === cid
          ? { activeSession: { ...this.state.activeSession, title: nextTitle } }
          : {})
      });
      return;
    }
    this.applyOrgSnapshot(payload);
    if (this.state.token && this.state.online) {
      const incomingArchivedCount =
        typeof payload.archivedCount === 'number'
          ? payload.archivedCount
          : Array.isArray(payload.archivedSessionIds)
            ? payload.archivedSessionIds.length
            : this.state.archivedCount;
      const needArchived =
        this.includeArchivedSynced ||
        this.state.archivedList.length > 0 ||
        incomingArchivedCount > 0;
      void this.refreshSessionsAndOrg(needArchived);
    }
  }

  private handleWorktreeUpdated(_payload: Record<string, unknown>): void {
    if (this.isDraggingOrg) {
      this.pendingOrgRefresh = true;
      return;
    }
    if (this.state.token && this.state.online) {
      void this.refreshSessionsAndOrg(this.includeArchivedSynced);
    }
  }

  private handleProjectJob(payload: Record<string, unknown>): void {
    const job = payload as unknown as RemoteProvisionJob;
    if (!job || typeof job.jobId !== 'string') return;
    this.setState({ latestJobEvent: job });
    if (job.status === 'succeeded') {
      void this.refreshSessionsAndOrg(this.includeArchivedSynced);
    }
  }

  private handleTaskUpdated(payload: Record<string, unknown>): void {
    const count = payload.totalRunningCount ?? payload.runningCount;
    if (typeof count === 'number' && Number.isFinite(count)) {
      this.setState({ runningTasksCount: count });
      this.syncAppBadge();
    }
  }

  private handleQueueUpdate(payload: Record<string, unknown>): void {
    const cascadeId = String(payload.cascadeId || payload.sessionId || this.state.activeSessionId || '');
    if (Array.isArray(payload.queue)) {
      if (cascadeId) {
        this.replaceServerQueueForSession(cascadeId, payload.queue);
      } else {
        const next = payload.queue
          .map((item) => normalizeQueueItem(item, this.state.activeSessionId))
          .filter((item): item is QueuedMessage => Boolean(item));
        this.setState({ queue: next });
        saveQueue(next).catch(() => {});
      }
      return;
    }
    const action = String(payload.action || '');
    const item = normalizeQueueItem(payload.item, cascadeId);
    if (!item) return;
    if (action === 'removed' || action === 'dispatched' || action === 'steered') {
      const next = this.state.queue.filter((q) => q.id !== item.id && q.queueId !== item.id);
      this.setState({ queue: next });
      saveQueue(next).catch(() => {});
    } else if (action === 'failed') {
      const next = this.state.queue.map((q) =>
        q.id === item.id || q.queueId === item.id
          ? {
              ...q,
              status: 'failed' as const,
              error: typeof payload.error === 'string' ? payload.error : this.t('store.sendFailed')
            }
          : q
      );
      this.setState({ queue: next });
      saveQueue(next).catch(() => {});
    } else if (action === 'dispatching') {
      const next = this.state.queue.map((q) =>
        q.id === item.id || q.queueId === item.id ? { ...q, status: 'sending' as const } : q
      );
      this.setState({ queue: next });
      saveQueue(next).catch(() => {});
    }
  }

  public setComposerText(text: string): void {
    this.setState({ composerText: text });
    scheduleDraftSave(this.state.activeSessionId, text);
  }

  public injectQuoteToComposer(snippet: string): void {
    const prev = this.state.composerText.trim();
    const next = prev ? `${prev}\n\n${snippet}\n` : `${snippet}\n`;
    this.setComposerText(next);
    this.setState({ rightOpen: false });
    this.showToast(this.t('store.injectedToComposer'));
  }

  public addComposerImage(img: ImageAttachment): void {
    this.setState({ composerImages: [...this.state.composerImages, img].slice(0, 4) });
  }

  public removeComposerImage(id: string): void {
    this.setState({
      composerImages: this.state.composerImages.filter((i) => i.id !== id)
    });
  }

  public setModelId(modelId: string): void {
    this.pendingUserModelId = modelId;
    const chosen = this.state.models.find((m) => m.id === modelId);
    const nextMaster = chosen?.isOrchestrator
      ? (matchOrchestratorMasterKey(chosen.orchestratorMaster || chosen.orchestratorVariant || chosen.label || modelId) ?? this.state.activeOrchestratorMaster)
      : null;
    writeJsonPref(ORCH_ACTIVE_MASTER_KEY, nextMaster);
    const nextTelemetry: TelemetryPanels =
      this.state.telemetry.context?.available && this.state.telemetry.context.data
        ? {
            ...this.state.telemetry,
            context: {
              ...this.state.telemetry.context,
              data: {
                ...this.state.telemetry.context.data,
                model: chosen?.label || modelId
              }
            }
          }
        : this.state.telemetry;
    this.setState({
      selectedModelId: modelId,
      activeOrchestratorMaster: nextMaster,
      telemetry: nextTelemetry
    });
  }

  public async setOrchestratorModel(
    modelId: string,
    masterKey: OrchestratorMasterKey,
    thinkingLevel: OrchestratorThinkingTier
  ): Promise<void> {
    const nextMap: OrchestratorThinkingMap = {
      ...this.state.orchestratorThinking,
      [masterKey]: thinkingLevel
    };
    writeJsonPref(ORCH_THINKING_KEY, nextMap);
    writeJsonPref(ORCH_ACTIVE_MASTER_KEY, masterKey);
    this.pendingUserModelId = modelId;

    const chosen = this.state.models.find((m) => m.id === modelId);
    const displayLabel = this.t('store.orchestratorSelected', {
      master: masterKey,
      tier: thinkingLevel
    });
    const nextTelemetry: TelemetryPanels =
      this.state.telemetry.context?.available && this.state.telemetry.context.data
        ? {
            ...this.state.telemetry,
            context: {
              ...this.state.telemetry.context,
              data: {
                ...this.state.telemetry.context.data,
                model: chosen?.label || displayLabel
              }
            }
          }
        : this.state.telemetry;

    this.setState({
      selectedModelId: modelId,
      orchestratorThinking: nextMap,
      activeOrchestratorMaster: masterKey,
      telemetry: nextTelemetry
    });

    if (
      this.state.token &&
      this.state.online &&
      (this.state.permissionLevel === 'L1' || this.state.permissionLevel === 'L2')
    ) {
      try {
        const res = await api.updateOrchestratorThinking({ master: masterKey, thinkingLevel });
        if (res?.orchestratorThinking) {
          const synced = reconcileOrchestratorThinkingMap(
            res.orchestratorThinking,
            this.state.modelGroups
          );
          writeJsonPref(ORCH_THINKING_KEY, synced);
          this.setState({ orchestratorThinking: synced });
        }
      } catch {}
    }
  }

  public setChatMode(chatMode: ChatMode): void {
    this.setState({ chatMode });
  }

  public setDispatchMode(dispatchMode: DispatchMode): void {
    this.userTouchedDispatchMode = true;
    this.setState({ dispatchMode });
  }

  public isSessionRunning(): boolean {
    const active = this.state.sessions.find((s) => s.cascadeId === this.state.activeSessionId);
    const st = (this.state.activeSession?.status || active?.status || '').toUpperCase();
    return st.includes('RUNNING');
  }

  public async sendMessage(overrideDispatch?: DispatchMode): Promise<void> {
    const text = this.state.composerText.trim();
    const images = this.state.composerImages;
    if (!text && images.length === 0) return;

    const initialActiveId = this.state.activeSessionId;
    let sessionId = initialActiveId;
    if (!sessionId && this.state.online && this.state.token) {
      const created = await api.createSession({ title: text.slice(0, 32) });
      sessionId = created.cascadeId;
      this.setState({ activeSessionId: sessionId });
      this.sse?.connect(this.state.token, sessionId);
    }
    if (!sessionId) {
      this.showToast(this.t('store.selectSessionFirst'));
      return;
    }

    const mode = this.state.chatMode;
    const modelId = this.state.selectedModelId || undefined;
    const dispatchMode: DispatchMode = overrideDispatch || this.state.dispatchMode || 'queue';
    const payloadImages = images.map((i) => ({ dataUrl: i.dataUrl, mime: i.mime }));

    if (!this.state.online) {
      const qItem: QueuedMessage = {
        id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        sessionId,
        cascadeId: sessionId,
        text,
        modelId,
        mode,
        images: payloadImages.length > 0 ? payloadImages : undefined,
        dispatchMode,
        createdAt: Date.now(),
        status: 'queued',
        source: 'local'
      };
      const nextQ = [...this.state.queue, qItem];
      this.setState({ queue: nextQ, composerText: '', composerImages: [] });
      await Promise.all([
        saveQueue(nextQ),
        saveDraft(sessionId, ''),
        initialActiveId !== sessionId ? saveDraft(initialActiveId, '') : Promise.resolve()
      ]);
      this.showToast(this.t('store.queuedOffline'));
      return;
    }

    const willQueue =
      dispatchMode === 'queue' &&
      (this.isSessionRunning() ||
        this.state.queue.some((q) => q.sessionId === sessionId && q.status !== 'failed'));
    const nextOptId = ++this.optimisticSeq;
    const clientTempId = `opt_${Date.now()}_${nextOptId}`;
    const optimisticEvent: SessionEvent<OptimisticUserPayload> = {
      seq: -nextOptId,
      kind: 'user',
      status: 'pending',
      rawType: 'CORTEX_STEP_TYPE_USER_INPUT',
      payload: {
        text,
        images: payloadImages,
        clientTempId,
        optimistic: true
      }
    };

    try {
      this.pendingUserModelId = '';
      const optimisticEvents =
        !willQueue && this.state.activeSessionId === sessionId
          ? [...this.state.events, optimisticEvent].sort(compareSessionEvents)
          : this.state.events;
      this.setState({
        composerText: '',
        composerImages: [],
        events: optimisticEvents
      });
      saveDraft(sessionId, '').catch(() => {});
      if (initialActiveId !== sessionId) {
        saveDraft(initialActiveId, '').catch(() => {});
      }

      const res = await api.sendMessage(sessionId, {
        text,
        modelId,
        mode,
        images: payloadImages.length > 0 ? payloadImages : undefined,
        dispatchMode
      });

      if (res.queued) {
        const cleanedEvents = this.state.events.filter(
          (ev) => ev.payload?.clientTempId !== clientTempId
        );
        if (Array.isArray(res.queue)) {
          this.replaceServerQueueForSession(sessionId, res.queue, cleanedEvents);
        } else {
          const item = normalizeQueueItem(
            res.item || {
              id: res.queueId || `q_${Date.now()}`,
              queueId: res.queueId,
              sessionId,
              text,
              modelId,
              mode,
              images: payloadImages.length > 0 ? payloadImages : undefined,
              dispatchMode,
              createdAt: Date.now(),
              status: 'queued',
              source: 'server'
            },
            sessionId
          );
          const exists = item ? this.state.queue.some((q) => q.id === item.id) : true;
          const nextQ = item && !exists ? [...this.state.queue, item] : this.state.queue;
          this.setState({
            events: cleanedEvents,
            ...(nextQ !== this.state.queue ? { queue: nextQ } : {})
          });
          if (item && !exists) {
            await saveQueue(nextQ);
          }
        }
        this.showToast(this.t('store.queuedWhileRunning'));
        return;
      }

      if (this.state.sseStatus !== 'connected') {
        void this.loadSessionDetail(sessionId);
      }
    } catch (err) {
      const cleanedEvents = this.state.events.filter(
        (ev) => ev.payload?.clientTempId !== clientTempId
      );
      const canRestoreComposer =
        this.state.activeSessionId === sessionId &&
        !this.state.composerText &&
        this.state.composerImages.length === 0;
      this.setState({
        events: cleanedEvents,
        ...(canRestoreComposer ? { composerText: text, composerImages: images } : {})
      });
      if (canRestoreComposer && text) {
        saveDraft(sessionId, text).catch(() => {});
      }
      this.showToast(this.t('store.sendFailedMsg', { msg: (err as Error).message }));
    }
  }

  public async steerQueuedMessage(id: string): Promise<void> {
    const target = this.state.queue.find((q) => q.id === id || q.queueId === id);
    if (!target) return;

    // Mark sending optimistically
    this.setState({
      queue: this.state.queue.map((q) =>
        q.id === target.id ? { ...q, status: 'sending' as const, dispatchMode: 'steer' } : q
      )
    });

    try {
      if (this.state.online && this.state.token && target.source !== 'local') {
        const res = await api.steerQueuedMessage(target.sessionId, target.queueId || target.id);
        if (Array.isArray(res.queue)) {
          this.replaceServerQueueForSession(target.sessionId, res.queue);
        } else {
          const remaining = this.state.queue.filter((q) => q.id !== target.id);
          this.setState({ queue: remaining });
          await saveQueue(remaining);
        }
        this.showToast(this.t('store.steered'));
        if (this.state.sseStatus !== 'connected') {
          void this.loadSessionDetail(target.sessionId);
        }
        return;
      }

      // Local-only queue item fallback: send directly as steer
      await api.sendMessage(target.sessionId, {
        text: target.text,
        modelId: target.modelId,
        mode: target.mode,
        images: target.images,
        dispatchMode: 'steer'
      });
      const remaining = this.state.queue.filter((q) => q.id !== target.id);
      this.setState({ queue: remaining });
      await saveQueue(remaining);
      this.showToast(this.t('store.steered'));
      if (this.state.sseStatus !== 'connected') {
        void this.loadSessionDetail(target.sessionId);
      }
    } catch (err) {
      const failed = this.state.queue.map((q) =>
        q.id === target.id
          ? { ...q, status: 'failed' as const, error: (err as Error).message }
          : q
      );
      this.setState({ queue: failed });
      await saveQueue(failed);
      this.showToast(this.t('store.steerFailed', { msg: (err as Error).message }));
    }
  }

  public async editQueuedMessage(id: string): Promise<void> {
    const target = this.state.queue.find((q) => q.id === id || q.queueId === id);
    if (!target) return;
    const prevText = this.state.composerText.trim();
    const mergedText = prevText ? `${target.text}\n${prevText}` : target.text;
    this.setComposerText(mergedText);
    if (target.mode === 'plan') {
      this.setChatMode('plan');
    }
    await this.removeQueuedMessage(target.id);
    this.showToast(this.t('store.movedToEditor'));
  }

  public async sendQueuedToSideChat(id: string): Promise<void> {
    const target = this.state.queue.find((q) => q.id === id || q.queueId === id);
    if (!target || !target.text.trim()) return;
    await this.removeQueuedMessage(target.id);
    const nextId = (this.state.sideChatDispatchReq?.id ?? 0) + 1;
    this.setState({
      leftOpen: false,
      rightTab: 'sideChat',
      rightOpen: true,
      sideChatDispatchReq: {
        id: nextId,
        text: target.text.trim(),
        sessionId: target.sessionId || this.state.activeSessionId || null
      }
    });
  }

  public insertTextFromSideChat(text: string): void {
    const clean = text.trim();
    if (!clean) return;
    const prev = this.state.composerText.trim();
    this.setComposerText(prev ? `${prev}\n${clean}` : clean);
    this.setState({ rightOpen: false });
  }

  public async retryQueuedMessage(id: string): Promise<void> {
    const target = this.state.queue.find((q) => q.id === id || q.queueId === id);
    if (!target) return;
    if (!this.state.online) {
      this.showToast(this.t('store.offlineRetryLater'));
      return;
    }
    this.setState({
      queue: this.state.queue.map((q) =>
        q.id === target.id ? { ...q, status: 'sending' as const, error: undefined } : q
      )
    });
    try {
      const res = await api.sendMessage(target.sessionId, {
        text: target.text,
        modelId: target.modelId,
        mode: target.mode,
        images: target.images,
        dispatchMode: target.dispatchMode || 'queue'
      });
      if (res.queued && Array.isArray(res.queue)) {
        this.replaceServerQueueForSession(target.sessionId, res.queue);
      } else {
        const remaining = this.state.queue.filter((q) => q.id !== target.id);
        this.setState({ queue: remaining });
        await saveQueue(remaining);
        if (this.state.sseStatus !== 'connected') {
          void this.loadSessionDetail(target.sessionId);
        }
      }
    } catch (err) {
      const failed = this.state.queue.map((q) =>
        q.id === target.id
          ? { ...q, status: 'failed' as const, error: (err as Error).message }
          : q
      );
      this.setState({ queue: failed });
      await saveQueue(failed);
      this.showToast(this.t('store.retryFailed', { msg: (err as Error).message }));
    }
  }

  public async flushPendingQueue(): Promise<void> {
    if (this.flushingQueue || !this.state.online || !this.state.token) return;
    if (this.isSessionRunning()) return;
    // Only flush locally-queued items (server-queued items are dispatched by sse-broker)
    const pending = this.state.queue.filter(
      (q) =>
        q.status === 'queued' &&
        q.source === 'local' &&
        q.sessionId === this.state.activeSessionId
    );
    if (pending.length === 0) return;

    this.flushingQueue = true;
    try {
      const next = pending[0];
      const updating = this.state.queue.map((q) =>
        q.id === next.id ? { ...q, status: 'sending' as const } : q
      );
      this.setState({ queue: updating });

      await api.sendMessage(next.sessionId, {
        text: next.text,
        modelId: next.modelId,
        mode: next.mode,
        images: next.images,
        dispatchMode: next.dispatchMode
      });

      const remaining = this.state.queue.filter((q) => q.id !== next.id);
      this.setState({ queue: remaining });
      await saveQueue(remaining);
      if (this.state.sseStatus !== 'connected') {
        void this.loadSessionDetail(next.sessionId);
      }
    } catch (err) {
      const failed = this.state.queue.map((q) =>
        q.status === 'sending'
          ? { ...q, status: 'failed' as const, error: (err as Error).message }
          : q
      );
      this.setState({ queue: failed });
      await saveQueue(failed);
    } finally {
      this.flushingQueue = false;
    }
  }

  public async removeQueuedMessage(id: string): Promise<void> {
    const target = this.state.queue.find((q) => q.id === id || q.queueId === id);
    const next = this.state.queue.filter((q) => q.id !== id && q.queueId !== id);
    this.setState({ queue: next });
    await saveQueue(next);
    if (target && this.state.online && this.state.token && target.source !== 'local') {
      try {
        const res = await api.removeQueuedMessage(target.sessionId, target.queueId || target.id);
        if (Array.isArray(res.queue)) {
          this.replaceServerQueueForSession(target.sessionId, res.queue);
        }
      } catch {}
    }
  }

  public async cancelActiveSession(): Promise<void> {
    if (!this.state.activeSessionId) return;
    try {
      await api.cancelSession(this.state.activeSessionId);
      this.showToast(this.t('store.cancelSent'));
    } catch (err) {
      this.showToast(this.t('store.cancelFailed', { msg: (err as Error).message }));
    }
  }

  public async approveStep(seq: number, decision: 'allow' | 'deny'): Promise<void> {
    if (!this.state.activeSessionId) return;
    try {
      await api.approveStep(this.state.activeSessionId, seq, decision);
      await this.loadSessionDetail(this.state.activeSessionId);
    } catch (err) {
      this.showToast(this.t('store.approveFailed', { msg: (err as Error).message }));
    }
  }

  public async answerStep(seq: number, answers: unknown): Promise<void> {
    if (!this.state.activeSessionId) return;
    try {
      await api.answerStep(this.state.activeSessionId, seq, answers);
      await this.loadSessionDetail(this.state.activeSessionId);
    } catch (err) {
      this.showToast(this.t('store.answerFailed', { msg: (err as Error).message }));
    }
  }

  public async optimizeComposerPrompt(): Promise<string | null> {
    const text = this.state.composerText.trim();
    if (!text) return null;
    try {
      const res = await api.optimizePrompt(text);
      const next = res.optimizedText || res.text || text;
      this.setComposerText(next);
      this.showToast(
        res.unchanged ? this.t('store.promptClearEnough') : this.t('store.promptOptimized')
      );
      return next;
    } catch (err) {
      this.showToast(this.t('store.optimizeFailed', { msg: (err as Error).message }));
      return null;
    }
  }

  public setAppearance(next: AppearanceMode): void {
    applyAppearance(next);
    try {
      window.localStorage?.setItem(APPEARANCE_KEY, next);
    } catch {}
    this.setState({ appearance: next });
  }

  public cycleAppearance(): void {
    const order: AppearanceMode[] = ['auto', 'light', 'dark'];
    const next = order[(order.indexOf(this.state.appearance) + 1) % order.length];
    this.setAppearance(next);
  }

  public setColorTheme(next: ColorThemeId): void {
    try {
      window.localStorage?.setItem(COLOR_THEME_STORAGE_KEY, next);
    } catch {}
    this.setState({ colorTheme: next });
  }

  public setDrawerSpeed(next: DrawerSpeedId): void {
    try {
      window.localStorage?.setItem(DRAWER_SPEED_STORAGE_KEY, next);
    } catch {}
    this.setState({ drawerSpeed: next });
  }

  public async setLocale(next: SupportedLocale): Promise<void> {
    try {
      window.localStorage?.setItem(LOCALE_STORAGE_KEY, next);
    } catch {}
    if (typeof document !== 'undefined') {
      document.documentElement.lang = next;
    }
    await ensureLocaleLoaded(next).catch(() => {});
    this.setState({ locale: next });
    if (this.state.token && this.state.online) {
      try {
        const res = await api.setLocale(next);
        if (res?.localOnly) {
          this.showToast(this.t('store.localeLocalOnly'));
        }
      } catch {}
    }
  }

  public toggleSoundAlert(): void {
    const next = !this.state.soundAlert;
    try {
      window.localStorage?.setItem(SOUND_KEY, next ? '1' : '0');
    } catch {}
    this.setState({ soundAlert: next });
  }

  public toggleVibrateAlert(): void {
    const next = !this.state.vibrateAlert;
    try {
      window.localStorage?.setItem(VIBRATE_KEY, next ? '1' : '0');
    } catch {}
    this.setState({ vibrateAlert: next });
  }

  public async togglePushSubscription(): Promise<void> {
    if (!this.state.enablePushNotifications && !this.state.pushSubscribed) {
      this.showToast(this.t('store.pushHostDisabled'));
      return;
    }
    this.setState({ pushBusy: true });
    try {
      if (this.state.pushSubscribed) {
        await unsubscribeWebPush();
        this.setState({ pushSubscribed: false, pushBusy: false });
        this.showToast(this.t('store.pushDisabled'));
      } else {
        await subscribeWebPush(this.state.bootstrap?.vapidPublicKey, this.state.locale);
        this.setState({ pushSubscribed: true, pushBusy: false });
        this.showToast(this.t('store.pushEnabled'));
      }
    } catch (err) {
      this.setState({ pushBusy: false });
      this.showToast((err as Error).message || this.t('store.pushFailed'));
    }
  }

  public async sendTestPush(): Promise<void> {
    if (!this.state.enablePushNotifications) {
      this.showToast(this.t('store.pushHostDisabled'));
      return;
    }
    try {
      const res = await api.testPush();
      if (res?.disabled) {
        this.showToast(this.t('store.pushHostDisabled'));
        return;
      }
      if (typeof res?.sent === 'number' && res.sent === 0) {
        this.showToast(this.t('store.testPushNoSubscribers'));
        return;
      }
      this.showToast(this.t('store.testPushSent'));
    } catch (err) {
      this.showToast(this.t('store.testPushFailed', { msg: (err as Error).message }));
    }
  }

  public setLeftOpen(open: boolean): void {
    this.setState({ leftOpen: open, rightOpen: open ? false : this.state.rightOpen });
  }

  public setRightOpen(open: boolean, tab?: RightTabId): void {
    this.setState({
      rightOpen: open,
      leftOpen: open ? false : this.state.leftOpen,
      rightTab: tab || this.state.rightTab
    });
  }

  public setRightTab(tab: RightTabId): void {
    this.setState({ rightTab: tab });
  }

  public inspectFileInDrawer(filePath: string): void {
    this.setState({
      inspectTargetFile: filePath,
      rightOpen: true,
      leftOpen: false,
      rightTab: 'files'
    });
  }

  public openRightDrawerDiffForFile(filePath: string): void {
    this.setState({
      inspectTargetFile: filePath,
      rightOpen: true,
      leftOpen: false,
      rightTab: 'diff'
    });
  }

  public setModelPickerOpen(open: boolean): void {
    this.setState({
      modelPickerOpen: open,
      activeSheet: open ? 'modelPicker' : this.state.activeSheet === 'modelPicker' ? null : this.state.activeSheet
    });
  }

  public setActiveSheet(sheet: ActiveSheetId, telemetryTab?: 'context' | 'usage' | 'quota'): void {
    this.setState({
      activeSheet: sheet,
      contextExpanded: sheet === 'telemetry',
      modelPickerOpen: sheet === 'modelPicker',
      ...(telemetryTab ? { telemetryTab } : {})
    });
  }

  public setTelemetryTab(tab: 'context' | 'usage' | 'quota'): void {
    this.setState({ telemetryTab: tab });
  }

  public toggleContextPanel(force?: boolean): void {
    const next = typeof force === 'boolean' ? force : !this.state.contextExpanded;
    this.setState({
      contextExpanded: next,
      activeSheet: next ? 'telemetry' : this.state.activeSheet === 'telemetry' ? null : this.state.activeSheet
    });
  }

  public setHideSystemEvents(hide: boolean): void {
    this.setState({ hideSystemEvents: hide });
  }

  public setThinkingExpandAll(expand: boolean): void {
    this.setState({
      thinkingExpandVersion: this.state.thinkingExpandVersion + 1,
      thinkingExpandTarget: expand
    });
  }

  public setRunningTasksCount(runningTasksCount: number): void {
    this.setState({ runningTasksCount: Math.max(0, Number(runningTasksCount) || 0) });
  }

  public reconnectSse(): void {
    this.sse?.reconnect();
    if (this.state.token) {
      void this.connectAndSync();
    }
  }

  public async compactActiveSession(): Promise<boolean> {
    if (!this.state.activeSessionId) {
      this.showToast(this.t('store.selectSessionAction'));
      return false;
    }
    try {
      await api.compactSession(this.state.activeSessionId);
      this.showToast(this.t('store.compactSent'));
      return true;
    } catch (err) {
      this.showToast(this.t('store.compactFailed', { msg: (err as Error).message }));
      return false;
    }
  }

  public async switchApiChannelInPage(entry: ChannelEntryDto): Promise<void> {
    setApiBaseOrigin(entry.origin);
    this.setState({
      channel: entry.key,
      apiBaseOrigin: entry.origin
    });
    this.sse?.setBaseOrigin(entry.origin);
    this.sse?.reconnect();
    this.showToast(this.t('channels.switchedToast', { label: entry.label }));
    try {
      const boot = await api.bootstrap();
      const nextTelemetry = boot.telemetry?.panels || boot.panels || this.state.telemetry;
      const bootDefaultDispatch: DispatchMode | null =
        boot.defaultDispatchMode === 'queue' || boot.defaultDispatchMode === 'steer'
          ? boot.defaultDispatchMode
          : null;
      this.setState({
        bootstrap: { ...boot, models: this.state.models.length > 0 ? this.state.models : normalizeModelCatalog(boot.models, boot.modelGroups) },
        channel: boot.channel || entry.key,
        ...(!this.userTouchedDispatchMode && bootDefaultDispatch
          ? { dispatchMode: bootDefaultDispatch }
          : {}),
        telemetry: nextTelemetry,
        runningTasksCount: Number(boot.runningTasksCount ?? this.state.runningTasksCount ?? 0),
        rpcConnected: boot.rpcConnected !== false
      });
    } catch {}
  }

  public async switchChannelWithTicket(entry: ChannelEntryDto): Promise<void> {
    const res = await api.createSwitchTicket({
      targetChannel: entry.key,
      sessionId: this.state.activeSessionId || null,
      draftText: this.state.composerText || ''
    });
    const nextUrl = `${entry.origin.replace(/\/+$/, '')}/?enter=1&switch_ticket=${encodeURIComponent(res.ticket)}`;
    if (typeof window !== 'undefined') {
      window.location.assign(nextUrl);
    }
  }
  public async refreshHostApprovals(): Promise<void> {
    if (!this.state.token) return;
    try {
      const res = await api.listApprovals('pending');
      const nowMs = Date.now();
      const filtered = sortHostApprovals(filterPendingHostApprovals(res.approvals || [], nowMs), nowMs);
      const activeId = this.state.activeHostApprovalId;
      const activeStillPending = activeId ? filtered.some((item) => item.approvalId === activeId) : false;
      const nextActiveId = this.pendingDeepLinkApprovalId && filtered.some((item) => item.approvalId === this.pendingDeepLinkApprovalId)
        ? this.pendingDeepLinkApprovalId
        : (activeStillPending ? activeId : null);
      if (this.pendingDeepLinkApprovalId) {
        this.pendingDeepLinkApprovalId = '';
      }
      this.setState({
        hostApprovals: filtered,
        hostApprovalPolicy: res.policy ?? this.state.hostApprovalPolicy,
        activeHostApprovalId: nextActiveId
      });
    } catch {}
  }

  public openHostApproval(approvalId: string): void {
    const clean = String(approvalId || '').trim();
    if (!clean) return;
    this.setState({ activeHostApprovalId: clean });
  }

  public closeHostApproval(): void {
    this.setState({ activeHostApprovalId: null });
  }

  private handleHostApprovalRequested(payload: Record<string, unknown>): void {
    const raw = (payload.approval && typeof payload.approval === 'object'
      ? payload.approval
      : payload) as HostApprovalRecord;
    if (!raw || typeof raw.approvalId !== 'string' || !raw.approvalId) return;
    const nowMs = Date.now();
    const merged = filterPendingHostApprovals(
      [...this.state.hostApprovals.filter((a) => a.approvalId !== raw.approvalId), raw],
      nowMs
    );
    this.setState({ hostApprovals: sortHostApprovals(merged, nowMs) });
  }

  private handleHostApprovalResolved(payload: Record<string, unknown>): void {
    const raw = (payload.approval && typeof payload.approval === 'object'
      ? payload.approval
      : payload) as HostApprovalRecord;
    const resolvedId = String(raw?.approvalId || '').trim();
    if (!resolvedId) return;
    const nextList = this.state.hostApprovals.filter((a) => a.approvalId !== resolvedId);
    const wasActive = this.state.activeHostApprovalId === resolvedId;
    this.setState({
      hostApprovals: nextList,
      ...(wasActive ? { activeHostApprovalId: null } : {})
    });
    if (wasActive) {
      const channel = raw?.resolution?.channel ? String(raw.resolution.channel) : '';
      const msg = raw?.status === 'expired'
        ? this.t('hostApproval.expiredNotice')
        : channel
          ? this.t('hostApproval.resolvedByChannel', { channel })
          : this.t('hostApproval.alreadyResolved');
      this.showToast(msg);
    }
  }

  private handleQuotaAlert(payload: Record<string, unknown>): void {
    const raw = (payload.alert && typeof payload.alert === 'object'
      ? payload.alert
      : payload) as Partial<QuotaAlertItem>;
    if (!raw || typeof raw.id !== 'string' || !raw.id) return;
    if (raw.channels && raw.channels.pwa === false) return;
    const item = raw as QuotaAlertItem;
    const nextList = [
      item,
      ...this.state.quotaAlerts.filter((a) => a.id !== item.id)
    ];
    this.setState({ quotaAlerts: nextList });

    const poolName = item.poolTitle || item.poolId || 'Quota';
    const winLabel = item.windowKey === 'weekly' ? 'Week' : '5h';
    const prefix = item.accountLabel ? `[${item.accountLabel}] ` : '';
    const titleKey = item.severity === 'critical' ? 'quotaAlert.criticalTitle' : 'quotaAlert.warningTitle';
    const bodyKey = item.kind === 'local_share_high' ? 'quotaAlert.localShareBody' : 'quotaAlert.remainingBody';
    const title = this.t(titleKey, { pool: `${prefix}${poolName} (${winLabel})` });
    const body = this.t(bodyKey, {
      percent: item.kind === 'local_share_high' ? item.usedPercent : item.remainingPercent,
      threshold: item.threshold
    });
    this.showToast(`${title} · ${body}`, 5000, {
      label: this.t('quotaAlert.viewAction'),
      onAction: () => {
        this.setState({ activeSheet: 'telemetry', telemetryTab: 'quota' });
      }
    });
  }

  public dismissQuotaAlert(alertId: string): void {
    const clean = String(alertId || '').trim();
    if (!clean) return;
    this.setState({
      quotaAlerts: this.state.quotaAlerts.filter((a) => a.id !== clean)
    });
    if (this.state.token && typeof api.dismissQuotaAlert === 'function') {
      void api.dismissQuotaAlert(clean).catch(() => {});
    }
  }

  public async preflightHostApproval(
    approvalId: string,
    decision: 'approved' | 'rejected'
  ): Promise<{
    canResolve: boolean;
    resolveNonce?: string;
    requireStepUpPin?: boolean;
    approval?: HostApprovalRecord;
    policy?: HostApprovalPolicy;
    notice?: string;
  }> {
    try {
      const res = await api.getApprovalDetail(approvalId, decision);
      const approval = res.approval;
      const nowMs = Date.now();
      const expired = Boolean(res.expired) || (
        approval.status === 'pending' &&
        Boolean(approval.expiresAt) &&
        new Date(approval.expiresAt).getTime() <= nowMs
      );
      if (approval.status !== 'pending' || expired) {
        const nextList = this.state.hostApprovals.filter((a) => a.approvalId !== approvalId);
        this.setState({
          hostApprovals: nextList,
          activeHostApprovalId: null
        });
        const channel = approval.resolution?.channel ? String(approval.resolution.channel) : '';
        const notice = expired || approval.status === 'expired'
          ? this.t('hostApproval.expiredNotice')
          : channel
            ? this.t('hostApproval.resolvedByChannel', { channel })
            : this.t('hostApproval.alreadyResolved');
        this.showToast(notice);
        return { canResolve: false, approval, notice };
      }
      if (res.policy) {
        this.setState({ hostApprovalPolicy: res.policy });
      }
      return {
        canResolve: res.canResolve,
        resolveNonce: res.resolveNonce,
        requireStepUpPin: res.requireStepUpPin,
        approval,
        policy: res.policy
      };
    } catch (err) {
      const e = err as ApiError;
      if (e.code === 'APPROVAL_NOT_FOUND') {
        this.setState({
          hostApprovals: this.state.hostApprovals.filter((a) => a.approvalId !== approvalId),
          activeHostApprovalId: null
        });
        const notice = this.t('hostApproval.alreadyResolved');
        this.showToast(notice);
        return { canResolve: false, notice };
      }
      throw err;
    }
  }

  public async resolveHostApproval(
    approvalId: string,
    payload: {
      decision: 'approved' | 'rejected';
      resolveNonce: string;
      reason?: string;
      pin?: string;
    }
  ): Promise<{ ok: boolean; error?: string; remainingAttempts?: number }> {
    try {
      const res = await api.resolveApproval(approvalId, payload);
      const nextList = this.state.hostApprovals.filter((a) => a.approvalId !== approvalId);
      this.setState({
        hostApprovals: nextList,
        activeHostApprovalId: null
      });
      this.showToast(
        res.approval.status === 'approved'
          ? this.t('hostApproval.approvedToast')
          : this.t('hostApproval.rejectedToast')
      );
      return { ok: true };
    } catch (err) {
      const e = err as ApiError;
      if (e.code === 'APPROVAL_ALREADY_RESOLVED' || e.code === 'APPROVAL_NOT_PENDING') {
        const data = (e.data || {}) as {
          currentStatus?: string;
          resolution?: { channel?: string } | null;
        };
        const nextList = this.state.hostApprovals.filter((a) => a.approvalId !== approvalId);
        this.setState({
          hostApprovals: nextList,
          activeHostApprovalId: null
        });
        const channel = data.resolution?.channel ? String(data.resolution.channel) : '';
        const notice = data.currentStatus === 'expired'
          ? this.t('hostApproval.expiredNotice')
          : channel
            ? this.t('hostApproval.resolvedByChannel', { channel })
            : this.t('hostApproval.alreadyResolved');
        this.showToast(notice);
        return { ok: false, error: e.code };
      }
      const errData = (e.data || {}) as { remainingAttempts?: number };
      return {
        ok: false,
        error: e.code || 'APPROVAL_RESOLVE_FAILED',
        remainingAttempts: errData.remainingAttempts
      };
    }
  }
}

export const remoteStore = new RemoteStoreController();

export function shallowEqual<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!Object.is(a[i], b[i])) return false;
    }
    return true;
  }
  const keysA = Object.keys(a as Record<string, unknown>);
  const keysB = Object.keys(b as Record<string, unknown>);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (
      !Object.prototype.hasOwnProperty.call(b, key) ||
      !Object.is((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])
    ) {
      return false;
    }
  }
  return true;
}

export function useRemoteSelector<T>(
  selector: (s: RemoteState) => T,
  isEqual: (a: T, b: T) => boolean = shallowEqual
): T {
  const selectorRef = useRef(selector);
  const isEqualRef = useRef(isEqual);
  selectorRef.current = selector;
  isEqualRef.current = isEqual;

  const [slice, setSlice] = useState<T>(() => selector(remoteStore.getState()));
  const sliceRef = useRef(slice);
  sliceRef.current = slice;

  useEffect(() => {
    const syncIfChanged = () => {
      const next = selectorRef.current(remoteStore.getState());
      if (!isEqualRef.current(sliceRef.current, next)) {
        sliceRef.current = next;
        setSlice(() => next);
      }
    };
    syncIfChanged();
    return remoteStore.subscribe(syncIfChanged);
  }, []);

  return slice;
}

export function useRemoteStore(): RemoteState {
  const [snap, setSnap] = useState<RemoteState>(remoteStore.getState);
  useEffect(() => remoteStore.subscribe(() => setSnap(remoteStore.getState())), []);
  return snap;
}
