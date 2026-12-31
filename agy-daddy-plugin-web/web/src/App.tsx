import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, apiClient, type WriteConfirmChallenge } from './api/client';
import type { RightDockTab } from './dock/RightDock';
import {
  ChatNavDock,
  collectSessionEditedFiles,
  Composer,
  serializeEventsToHtml,
  serializeEventsToMarkdown,
  SessionSidebar,
  SessionStream,
  type ChatSearchState,
} from './harness';
import { ApprovalCenterDrawer } from './harness/ApprovalCenterDrawer';
import { resolveNextActiveSessionId } from './harness/useSidebarDragSort';
import {
  TopbarCapsules,
  type ConnectionStatus,
  type HostAdminTab,
} from './host-admin/TopbarCapsules';
import type { TopbarPopoverKind } from './host-admin/TopbarPopover';
import { WriteConfirmModal } from './host-admin/WriteConfirmModal';
import { formatSessionTitle, normalizeLocale, useI18n, type TranslateFn } from './i18n';
import { ThreeColumnShell } from './layout/ThreeColumnShell';
import {
  createNotificationManager,
  getNotificationPermission,
  isNotificationSupported,
  requestNotificationPermission,
  type NotificationManager,
  type NotificationPermissionState,
} from './notifications/notificationManager';
import { useTheme } from './theme/ThemeProvider';
import type {
  ApprovalRecord,
  BackgroundTaskStatus,
  BackgroundTasksListResponse,
  CollapsedNodesState,
  ComposerAttachment,
  ComposerStateResponse,
  ContextDisplayLocation,
  CreateProjectRequest,
  CreateSessionRequest,
  CreateSessionResponse,
  DispatchMode,
  GitWorktreeMutationRequest,
  GitWorktreesResponse,
  HealthInfo,
  ModelCatalogTree,
  ModelItem,
  ModelTreeLeafNode,
  ModelTreeNode,
  OrgReorderRequest,
  PetBusState,
  PetStateResponse,
  ProjectGroup,
  ProjectItem,
  QueuedMessage,
  QuotaAlertItem,
  RemoteProvisionJob,
  RemoteStatusResponse,
  SessionDetail,
  SessionEvent,
  SessionOrderMap,
  SessionRunStatus,
  SessionSummary,
  StopBackgroundTaskResponse,
  TopbarPanels,
  UpdateProjectRequest,
  UserEventPayload,
  WebAccessStatusResponse,
  WorktreeSessionEntry,
  ZoneOrder,
} from './types';
import styles from './App.module.css';

const LazyNewProjectModal = lazy(() => import('./harness/NewProjectModal'));
const LazyRightDock = lazy(() =>
  import('./dock/RightDock').then((m) => ({ default: m.RightDock })),
);
const LazyHostAdminModal = lazy(() =>
  import('./host-admin/HostAdminModal').then((m) => ({ default: m.HostAdminModal })),
);
const LazyWebPetOverlay = lazy(() =>
  import('./pet/WebPetOverlay').then((m) => ({ default: m.WebPetOverlay })),
);

function isPinRequiredError(err: unknown): boolean {
  if (err instanceof ApiError) {
    const payload = err.payload as { error?: unknown; pinRequired?: unknown } | undefined;
    return err.code === 'PIN_REQUIRED' || payload?.error === 'PIN_REQUIRED' || payload?.pinRequired === true;
  }
  if (err && typeof err === 'object') {
    const rec = err as { code?: unknown; error?: unknown; pinRequired?: unknown };
    return rec.code === 'PIN_REQUIRED' || rec.error === 'PIN_REQUIRED' || rec.pinRequired === true;
  }
  return false;
}

function isUnauthorizedError(err: unknown): boolean {
  if (isPinRequiredError(err)) return false;
  if (err instanceof ApiError) {
    return err.status === 401 || err.code === 'UNAUTHORIZED';
  }
  if (err && typeof err === 'object') {
    const rec = err as { status?: unknown; code?: unknown };
    return rec.status === 401 || rec.code === 'UNAUTHORIZED';
  }
  return false;
}

const MODEL_STORAGE_KEY = 'agy.web.selectedModel';
const THINKING_STORAGE_KEY = 'agy.web.selectedThinkingLevel';
const RECENT_SESSION_TTL_MS = 30_000;

function readStoredModelId(): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.localStorage.getItem(MODEL_STORAGE_KEY);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

function writeStoredModelId(modelId: string): void {
  try {
    if (typeof window !== 'undefined' && modelId) {
      window.localStorage.setItem(MODEL_STORAGE_KEY, modelId);
    }
  } catch {
    // Ignore storage failures in restricted contexts
  }
}

function readStoredThinkingLevel(): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.localStorage.getItem(THINKING_STORAGE_KEY);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

function writeStoredThinkingLevel(level: string | null): void {
  try {
    if (typeof window === 'undefined') return;
    if (level && level.trim()) {
      window.localStorage.setItem(THINKING_STORAGE_KEY, level.trim());
    } else {
      window.localStorage.removeItem(THINKING_STORAGE_KEY);
    }
  } catch {
    // Ignore storage failures in restricted contexts
  }
}

function readSessionIdFromUrl(): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const val = new URLSearchParams(window.location.search).get('session');
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

function syncSessionUrl(cascadeId: string | null): void {
  try {
    if (typeof window === 'undefined' || !window.history?.replaceState) return;
    const url = new URL(window.location.href);
    if (cascadeId) {
      url.searchParams.set('session', cascadeId);
    } else {
      url.searchParams.delete('session');
    }
    const nextUrl = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState(window.history.state, '', nextUrl);
  } catch {
    // Ignore history API restrictions
  }
}

function buildOptimisticSession(
  created: CreateSessionResponse,
  projects: ProjectItem[],
  fallbackWorkspaceUri?: string | null,
  fallbackProjectId?: string | null,
  fallbackWorktreePath?: string | null,
  fallbackGroupId?: string | null,
): SessionSummary {
  const nowIso = new Date().toISOString();
  const resolvedProjectId = created.projectId !== undefined ? created.projectId : (fallbackProjectId ?? null);
  const resolvedGroupId = created.groupId !== undefined ? created.groupId : (fallbackGroupId ?? null);
  const matchedProj = resolvedProjectId
    ? projects.find((p) => p.id === resolvedProjectId)
    : undefined;
  const resolvedWorkspaceUris =
    Array.isArray(created.workspaceUris) && created.workspaceUris.length > 0
      ? created.workspaceUris
      : [];
  const resolvedWorkspaceUri =
    created.workspaceUri ||
    resolvedWorkspaceUris[0] ||
    fallbackWorkspaceUri ||
    (matchedProj?.rootPath ? `file://${matchedProj.rootPath}` : null);
  const resolvedWorktreePath =
    created.worktreePath !== undefined ? created.worktreePath : (fallbackWorktreePath ?? null);
  const title = typeof created.title === 'string' && created.title.trim() ? created.title.trim() : '';
  const workspaces =
    resolvedWorkspaceUris.length > 0
      ? resolvedWorkspaceUris.map((u) => ({ workspaceUri: u }))
      : resolvedWorkspaceUri
        ? [{ workspaceUri: resolvedWorkspaceUri }]
        : [];

  return {
    cascadeId: created.cascadeId,
    shortId: created.cascadeId.slice(0, 8),
    hasTitle: Boolean(title),
    titleSource: title ? 'title' : 'none',
    title: title || created.cascadeId,
    summary: '',
    status: 'CASCADE_RUN_STATUS_IDLE',
    stepCount: 0,
    lastModifiedTime: nowIso,
    createdTime: nowIso,
    workspaceUri: resolvedWorkspaceUri,
    gitRootUri: null,
    repoName: matchedProj?.name ?? null,
    branchName: null,
    workspaces,
    projectId: resolvedProjectId,
    projectName: matchedProj?.name ?? null,
    groupId: resolvedGroupId ?? matchedProj?.groupId ?? null,
    worktreeId: created.worktreeId ?? null,
    worktreePath: resolvedWorktreePath,
    worktreeBranch: null,
  };
}

function collectModelTreeLeaves(nodes: ModelTreeNode[] | undefined): ModelTreeLeafNode[] {
  if (!Array.isArray(nodes)) return [];
  const leaves: ModelTreeLeafNode[] = [];
  for (const node of nodes) {
    if (node.kind === 'leaf') {
      leaves.push(node);
    } else if (Array.isArray(node.children)) {
      leaves.push(...collectModelTreeLeaves(node.children));
    }
  }
  return leaves;
}

function resolveValidModelId(
  candidate: string | null,
  models: ModelItem[],
  tree: ModelCatalogTree | null,
): string | null {
  if (!candidate) return null;
  const direct = models.find(
    (m) => !m.disabled && (m.id === candidate || m.model === candidate || m.modelId === candidate),
  );
  if (direct) return direct.id;
  const leaves = collectModelTreeLeaves(tree?.nodes);
  const leaf = leaves.find(
    (l) =>
      !l.disabled &&
      (l.selection.requestedModel === candidate || l.selection.modelId === candidate),
  );
  if (leaf) return leaf.selection.requestedModel;
  if (candidate.startsWith('orchestrator:')) {
    const familyId = candidate.slice('orchestrator:'.length).trim();
    const hasFamily = models.some(
      (m) =>
        !m.disabled &&
        String(m.modelId || '').toLowerCase().startsWith(`${familyId.toLowerCase()}-`),
    );
    if (hasFamily) return candidate;
  }
  return null;
}

function resolveModelDisplayLabel(
  selectedModelId: string | null,
  models: ModelItem[],
  tree: ModelCatalogTree | null,
): string | null {
  if (!selectedModelId) return null;
  const leaves = collectModelTreeLeaves(tree?.nodes);
  const matchingLeaf = leaves.find(
    (l) => l.selection.requestedModel === selectedModelId || l.selection.modelId === selectedModelId,
  );
  if (matchingLeaf?.selectedDisplayLabel) {
    return matchingLeaf.selectedDisplayLabel;
  }
  if (selectedModelId.startsWith('orchestrator:')) {
    const familyId = selectedModelId.slice('orchestrator:'.length).trim();
    const backing = models.find((m) =>
      String(m.modelId || '').toLowerCase().startsWith(`${familyId.toLowerCase()}-`),
    );
    const cleanName =
      String(backing?.displayName || backing?.label || familyId)
        .replace(/\s*\((?:low|medium|high|xhigh)\)\s*$/i, '')
        .trim() || familyId;
    return `Orchestrator · ${cleanName}`;
  }
  const matchingModel = models.find(
    (m) => m.id === selectedModelId || m.model === selectedModelId || m.modelId === selectedModelId,
  );
  return matchingModel?.label || selectedModelId;
}

function sanitizeContextSlotForSession(
  slot: TopbarPanels['context'] | undefined,
  targetCascadeId: string | null,
): TopbarPanels['context'] {
  if (!slot || !slot.available) {
    return slot || { available: false };
  }
  const data =
    slot.data && typeof slot.data === 'object' ? (slot.data as Record<string, unknown>) : null;
  const dataCid =
    typeof data?.cascadeId === 'string' && data.cascadeId.trim() ? data.cascadeId.trim() : null;
  const hasExplicitNullCid = Boolean(data && 'cascadeId' in data && data.cascadeId === null);
  const isMismatched = targetCascadeId
    ? Boolean(
        (dataCid && dataCid !== targetCascadeId) ||
          data?.hasSession === false ||
          hasExplicitNullCid,
      )
    : Boolean(
        dataCid ||
          data?.hasSession === true ||
          (typeof data?.used === 'number' && data.used > 0),
      );
  if (!isMismatched) {
    return slot;
  }
  return {
    ...slot,
    data: {
      ok: true,
      hasSession: Boolean(targetCascadeId),
      cascadeId: targetCascadeId,
      status: 'idle',
      used: null,
      budget: null,
      percent: null,
      remainPercent: null,
      cacheHitRate: null,
      speed: null,
      cacheCliffRisk: 'none',
      cacheDropDetected: false,
      stepsCount: 0,
      alerts: [],
      ...(data?.displayLocation !== undefined ? { displayLocation: data.displayLocation } : {}),
      ...(data?.showSpeed !== undefined ? { showSpeed: data.showSpeed } : {}),
      ...(data?.showCost !== undefined ? { showCost: data.showCost } : {}),
      ...(data?.compactPolicy !== undefined ? { compactPolicy: data.compactPolicy } : {}),
    },
  };
}

function extractContextUsagePct(panels: TopbarPanels | null): number | null {
  const data = panels?.context?.data;
  if (!data) return null;
  for (const key of ['pct', 'percent', 'usagePct', 'usedPercent']) {
    const val = data[key];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
  }
  const used = typeof data.used === 'number' ? data.used : null;
  const limit = typeof data.limit === 'number' ? data.limit : null;
  if (used !== null && limit !== null && limit > 0) {
    return Math.round((used / limit) * 100);
  }
  return null;
}

function isRunningStatus(status: SessionRunStatus | null | undefined): boolean {
  const upper = String(status || '').toUpperCase();
  return upper.includes('RUNNING') || upper.includes('GENERATING');
}

const UUID_TITLE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function hasRealSessionTitle(session: SessionSummary | null | undefined): boolean {
  if (!session) return false;
  if (session.hasTitle === true) {
    const t = String(session.title || '').trim();
    if (t && t !== session.cascadeId && !UUID_TITLE_RE.test(t)) return true;
  }
  const rawTitle = String(session.title || '').trim();
  if (rawTitle && rawTitle !== session.cascadeId && !UUID_TITLE_RE.test(rawTitle)) return true;
  const rawSummary = String(session.summary || '').trim();
  if (rawSummary && rawSummary !== session.cascadeId && !UUID_TITLE_RE.test(rawSummary)) return true;
  return false;
}

export function compareSessionEvents(a: SessionEvent, b: SessionEvent): number {
  const aNeg = a.seq < 0;
  const bNeg = b.seq < 0;
  if (aNeg !== bNeg) return aNeg ? 1 : -1;
  // Negative optimistic seqs (-1, -2, ...) preserve insertion order (FIFO): -1 before -2
  if (aNeg) return b.seq - a.seq;
  return a.seq - b.seq;
}

function normalizeComparableUserText(ev: SessionEvent): string {
  const p = (ev.payload || {}) as UserEventPayload;
  let raw = '';
  if (typeof p.userResponse === 'string' && p.userResponse) {
    raw = p.userResponse;
  } else if (typeof p.text === 'string' && p.text) {
    raw = p.text;
  } else if (Array.isArray(p.items)) {
    raw = p.items
      .map((item) => (typeof item === 'string' ? item : String((item as { text?: string })?.text || '')))
      .filter(Boolean)
      .join('\n');
  }
  return raw.trim().replace(/\s+/g, ' ');
}

function consumeMatchingOptimistic(
  ev: SessionEvent,
  optimisticUsers: SessionEvent[],
  bySeq: Map<number, SessionEvent>,
): void {
  if (optimisticUsers.length === 0) return;
  const incomingText = normalizeComparableUserText(ev);
  const matchIdx = optimisticUsers.findIndex(
    (opt) => normalizeComparableUserText(opt) === incomingText,
  );
  const [removed] = optimisticUsers.splice(matchIdx >= 0 ? matchIdx : 0, 1);
  if (removed) {
    bySeq.delete(removed.seq);
  }
}

export function mergeEventsBySeq(prev: SessionEvent[], incoming: SessionEvent[]): SessionEvent[] {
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
          next[next.length - 1] = ev;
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
  optimisticUsers.sort(compareSessionEvents);

  for (const ev of incoming) {
    if (ev.seq >= 0 && ev.kind === 'user' && !prevSeqs.has(ev.seq)) {
      prevSeqs.add(ev.seq);
      consumeMatchingOptimistic(ev, optimisticUsers, bySeq);
    }
    bySeq.set(ev.seq, ev);
  }
  return Array.from(bySeq.values()).sort(compareSessionEvents);
}

export function reconcileFullSessionEvents(
  prev: SessionEvent[],
  serverEvents: SessionEvent[],
  pendingOptimistic: SessionEvent[],
  detailSeqAtStart: number,
): SessionEvent[] {
  const serverSorted = serverEvents.slice().sort(compareSessionEvents);
  if (pendingOptimistic.length === 0) {
    return serverSorted;
  }
  const prevPositiveSeqs = new Set<number>();
  for (const ev of prev) {
    if (ev.seq >= 0) prevPositiveSeqs.add(ev.seq);
  }
  const bySeq = new Map<number, SessionEvent>();
  for (const ev of serverSorted) {
    bySeq.set(ev.seq, ev);
  }
  const reconcileCandidates: SessionEvent[] = [];
  for (const opt of pendingOptimistic) {
    bySeq.set(opt.seq, opt);
    if (Math.abs(opt.seq) <= detailSeqAtStart) {
      reconcileCandidates.push(opt);
    }
  }
  reconcileCandidates.sort(compareSessionEvents);

  if (reconcileCandidates.length > 0) {
    for (const ev of serverSorted) {
      if (ev.seq >= 0 && ev.kind === 'user' && !prevPositiveSeqs.has(ev.seq)) {
        prevPositiveSeqs.add(ev.seq);
        consumeMatchingOptimistic(ev, reconcileCandidates, bySeq);
      }
    }
  }
  return Array.from(bySeq.values()).sort(compareSessionEvents);
}

function formatWorkspaceChip(session: SessionSummary | null): string | null {
  if (!session) return null;
  if (session.repoName) return session.repoName;
  const raw = session.workspaceUri || session.gitRootUri;
  if (!raw) return null;
  const cleaned = raw.replace(/^file:\/\//i, '').replace(/\/+$/, '');
  const parts = cleaned.split('/').filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : cleaned;
}

function formatErrorMessage(err: unknown, fallback: string, t: TranslateFn): string {
  if (err instanceof ApiError) {
    if (err.status === 401) {
      return t('errors.authExpired');
    }
    if (err.code === 'CONFIRMATION_CANCELLED') {
      return t('errors.confirmationCancelled');
    }
    if (err.code === 'SESSION_DETAIL_TIMEOUT' || err.status === 504) {
      return t('errors.sessionDetailTimeout');
    }
    if (
      err.status === 502 &&
      (!err.message ||
        err.message === 'HTTP_502' ||
        err.message === 'BAD_GATEWAY' ||
        err.code === 'BAD_GATEWAY' ||
        /^\s*(?:<!doctype\s+html|<html[\s>])/i.test(err.message))
    ) {
      return `${fallback}: ${t('errors.badGateway')}`;
    }
    return `${fallback}: ${err.message || err.code}`;
  }
  if (err instanceof Error && err.message) {
    return `${fallback}: ${err.message}`;
  }
  return fallback;
}

export function App() {
  const { locale, supportedLanguages, setLocale, syncHostLocale, t } = useI18n();
  const { hydrateFromSettings } = useTheme();
  const tRef = useRef<TranslateFn>(t);
  tRef.current = t;

  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState<boolean>(true);
  const [creatingSession, setCreatingSession] = useState<boolean>(false);
  const [composerFocusNonce, setComposerFocusNonce] = useState<number>(0);
  const [includeInternal, setIncludeInternal] = useState<boolean>(false);
  const [hiddenInternalCount, setHiddenInternalCount] = useState<number>(0);
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [projectGroups, setProjectGroups] = useState<ProjectGroup[]>([]);
  const [groupOrder, setGroupOrder] = useState<ZoneOrder | undefined>(undefined);
  const [projectOrder, setProjectOrder] = useState<Record<string, ZoneOrder> | undefined>(undefined);
  const [sessionOrder, setSessionOrder] = useState<SessionOrderMap | undefined>(undefined);
  const [archivedCount, setArchivedCount] = useState<number>(0);
  const [archivedSessions, setArchivedSessions] = useState<SessionSummary[]>([]);
  const [loadingArchived, setLoadingArchived] = useState<boolean>(false);
  const [sidebarViewMode, setSidebarViewMode] = useState<'active' | 'archived'>('active');
  const [autoSortByLatestReply, setAutoSortByLatestReply] = useState<boolean>(false);
  const [sidebarWorktreeBasePath, setSidebarWorktreeBasePath] = useState<string>('');
  const lastTitleSyncAtRef = useRef<number>(0);
  const [newProjectModalOpen, setNewProjectModalOpen] = useState<boolean>(false);
  const [latestProjectJob, setLatestProjectJob] = useState<RemoteProvisionJob | null>(null);
  const [deleteModalState, setDeleteModalState] = useState<{
    session: SessionSummary;
    stage: 'confirm' | 'fallback';
    reasonCode?: string;
    submitting?: boolean;
  } | null>(null);
  const [sidebarToast, setSidebarToast] = useState<{
    id: number;
    message: string;
    actionLabel?: string;
    onAction?: () => void;
  } | null>(null);
  const [defaultSessionPath, setDefaultSessionPath] = useState<string>('');
  const [selectedProjectFilter, setSelectedProjectFilter] = useState<string>('all');
  const [orgRevision, setOrgRevision] = useState<number>(0);
  const [collapsedNodes, setCollapsedNodes] = useState<CollapsedNodesState>({
    projects: {},
    worktrees: {},
  });
  const [requestedDockRoot, setRequestedDockRoot] = useState<{ root: string; nonce: number } | null>(
    null,
  );
  const [dockWorkspaceRoot, setDockWorkspaceRoot] = useState<string>('');

  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [sessionDetail, setSessionDetail] = useState<SessionDetail | null>(null);
  const [events, setEvents] = useState<SessionEvent[]>([]);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [models, setModels] = useState<ModelItem[]>([]);
  const [modelTree, setModelTree] = useState<ModelCatalogTree | null>(null);
  const [selectedModelId, setSelectedModelId] = useState<string | null>(() => readStoredModelId());
  const [selectedThinkingLevel, setSelectedThinkingLevel] = useState<string | null>(() =>
    readStoredThinkingLevel(),
  );
  const [sending, setSending] = useState<boolean>(false);
  const [canceling, setCanceling] = useState<boolean>(false);
  const [dispatchMode, setDispatchMode] = useState<DispatchMode>('queue');
  const [sessionQueue, setSessionQueue] = useState<QueuedMessage[]>([]);
  const sessionQueueRef = useRef<QueuedMessage[]>([]);
  sessionQueueRef.current = sessionQueue;
  const [busyQueueIds, setBusyQueueIds] = useState<Record<string, boolean>>({});
  const [composerState, setComposerState] = useState<ComposerStateResponse | null>(null);
  const [sideChatPromptRequest, setSideChatPromptRequest] = useState<{
    id: number;
    text: string;
  } | null>(null);
  const [exportingMarkdown, setExportingMarkdown] = useState<boolean>(false);

  const [topbarPanels, setTopbarPanels] = useState<TopbarPanels | null>(null);
  const [topbarLoading, setTopbarLoading] = useState<boolean>(true);
  const [quotaAlerts, setQuotaAlerts] = useState<QuotaAlertItem[]>([]);
  const [openTopbarPopoverReq, setOpenTopbarPopoverReq] = useState<{
    key: TopbarPopoverKind;
    nonce: number;
  } | null>(null);
  const [remoteStatus, setRemoteStatus] = useState<RemoteStatusResponse | null>(null);
  const [remoteLoading, setRemoteLoading] = useState<boolean>(true);
  const [webAccessStatus, setWebAccessStatus] = useState<WebAccessStatusResponse | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('disconnected');
  const [authLocked, setAuthLocked] = useState<boolean>(false);
  const [unlockToken, setUnlockToken] = useState<string>('');
  const [unlockLoading, setUnlockLoading] = useState<boolean>(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [pinLocked, setPinLocked] = useState<boolean>(false);
  const [pinInput, setPinInput] = useState<string>('');
  const [pinLoading, setPinLoading] = useState<boolean>(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [bootstrapNonce, setBootstrapNonce] = useState<number>(0);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [approvals, setApprovals] = useState<ApprovalRecord[]>([]);
  const [alreadyResolvedApprovalIds, setAlreadyResolvedApprovalIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [approvalDrawerOpen, setApprovalDrawerOpen] = useState<boolean>(false);
  const [worktreeSessions, setWorktreeSessions] = useState<WorktreeSessionEntry[]>([]);

  const [thinkingExpandOverride, setThinkingExpandOverride] = useState<boolean | null>(null);
  const [chatSearchState, setChatSearchState] = useState<ChatSearchState | null>(null);
  const [scrollToSeqState, setScrollToSeqState] = useState<{ seq: number; nonce: number }>({
    seq: 0,
    nonce: 0,
  });

  const [rightbarOpen, setRightbarOpen] = useState<boolean>(true);
  const [dockTab, setDockTab] = useState<RightDockTab>('files');
  const [dockRefreshKey, setDockRefreshKey] = useState<number>(0);
  const [gitSummaryNonce, setGitSummaryNonce] = useState<number>(0);
  const [focusedDiffFile, setFocusedDiffFile] = useState<{ path: string; nonce: number } | null>(null);
  const [focusedFilePath, setFocusedFilePath] = useState<{ path: string; nonce: number } | null>(null);
  const [gitDiffSummary, setGitDiffSummary] = useState<{
    isGitRepo: boolean;
    branch: string;
    files: Array<{ path: string; additions: number; deletions: number }>;
  } | null>(null);
  const [reviewBarDismissedSessionId, setReviewBarDismissedSessionId] = useState<string | null>(null);

  const [adminOpen, setAdminOpen] = useState<boolean>(
    () =>
      typeof window !== 'undefined' &&
      (window.location.pathname === '/settings' || window.location.pathname === '/pc/settings'),
  );
  const [adminTab, setAdminTab] = useState<HostAdminTab>('plugins');
  const [adminSelectedPluginId, setAdminSelectedPluginId] = useState<string | null>(null);
  const [updatesRevision, setUpdatesRevision] = useState<number>(0);
  const [tasksData, setTasksData] = useState<BackgroundTasksListResponse | null>(null);
  const [tasksLoading, setTasksLoading] = useState<boolean>(false);
  const [taskFilters, setTaskFilters] = useState<{ project: string; sessionId: string }>({
    project: '',
    sessionId: '',
  });
  const taskFiltersRef = useRef<{ project: string; sessionId: string }>(taskFilters);
  taskFiltersRef.current = taskFilters;
  const [composerDraftPatch, setComposerDraftPatch] = useState<{ text: string; nonce: number } | null>(null);
  const [contextLocationOverride, setContextLocationOverride] = useState<ContextDisplayLocation | null>(null);
  const [contextShowSpeedOverride, setContextShowSpeedOverride] = useState<boolean | null>(null);
  const [petData, setPetData] = useState<PetStateResponse | null>(null);

  const refreshPet = useCallback(async () => {
    if (typeof apiClient.getPetState !== 'function') return;
    try {
      const res = await apiClient.getPetState();
      setPetData(res);
    } catch {
      // Companion pet soft-degrades when plugin is disabled
    }
  }, []);
  const [enableNotifications, setEnableNotifications] = useState<boolean>(false);
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermissionState>(() =>
    getNotificationPermission(),
  );
  const [notificationPromptDismissed, setNotificationPromptDismissed] = useState<boolean>(false);
  const [focusedTaskRequest, setFocusedTaskRequest] = useState<{ taskId: string; nonce: number } | null>(null);
  const notificationManagerRef = useRef<NotificationManager | null>(null);
  if (!notificationManagerRef.current) {
    notificationManagerRef.current = createNotificationManager(false);
  }
  const prevTaskStatusesRef = useRef<Map<string, BackgroundTaskStatus> | null>(null);
  const recentSessionNotifyRef = useRef<Map<string, number>>(new Map());
  const notifiedApprovalKeysRef = useRef<Set<string>>(new Set());

  const [bannerErrorState, setBannerErrorState] = useState<{
    message: string;
    source: 'sessions' | 'other';
  } | null>(null);
  const bannerError = bannerErrorState?.message ?? null;
  const setBannerError = useCallback(
    (message: string | null, source: 'sessions' | 'other' = 'other') => {
      setBannerErrorState(message ? { message, source } : null);
    },
    [],
  );
  const clearBannerErrorIfSource = useCallback((source: 'sessions' | 'other') => {
    setBannerErrorState((prev) => (prev?.source === source ? null : prev));
  }, []);
  const [confirmQueue, setConfirmQueue] = useState<
    Array<{ challenge: WriteConfirmChallenge; resolve: (confirmed: boolean) => void }>
  >([]);
  const confirmQueueRef = useRef<
    Array<{ challenge: WriteConfirmChallenge; resolve: (confirmed: boolean) => void }>
  >([]);
  confirmQueueRef.current = confirmQueue;

  useEffect(() => {
    apiClient.setConfirmWriteHandler?.((challenge) =>
      new Promise<boolean>((resolve) => {
        setConfirmQueue((prev) => [...prev, { challenge, resolve }]);
      }),
    );
    return () => {
      apiClient.setConfirmWriteHandler?.(null);
      for (const item of confirmQueueRef.current) {
        item.resolve(false);
      }
    };
  }, []);

  const settleCurrentConfirm = useCallback((confirmed: boolean) => {
    setConfirmQueue((prev) => {
      const [current, ...rest] = prev;
      if (current) {
        current.resolve(confirmed);
      }
      return rest;
    });
  }, []);

  const activeSessionIdRef = useRef<string | null>(null);
  activeSessionIdRef.current = activeSessionId;
  const topbarReqSeqRef = useRef<number>(0);

  const sessionDetailRef = useRef<SessionDetail | null>(sessionDetail);
  sessionDetailRef.current = sessionDetail;

  const sessionsRef = useRef<SessionSummary[]>(sessions);
  sessionsRef.current = sessions;

  const projectsRef = useRef<ProjectItem[]>(projects);
  projectsRef.current = projects;

  const projectGroupsRef = useRef<ProjectGroup[]>(projectGroups);
  projectGroupsRef.current = projectGroups;

  const archivedSessionsRef = useRef<SessionSummary[]>(archivedSessions);
  archivedSessionsRef.current = archivedSessions;
  const archivedCountRef = useRef<number>(archivedCount);
  archivedCountRef.current = archivedCount;
  const lastOrgRefreshAtRef = useRef<number>(0);

  const isDraggingRef = useRef<boolean>(false);
  const pendingOrgPatchRef = useRef<boolean>(false);
  const sidebarViewModeRef = useRef<'active' | 'archived'>(sidebarViewMode);
  sidebarViewModeRef.current = sidebarViewMode;
  const toastTimerRef = useRef<number | null>(null);

  const includeInternalRef = useRef<boolean>(includeInternal);
  includeInternalRef.current = includeInternal;

  const streamScrollRef = useRef<HTMLDivElement | null>(null);
  const recentCreatedSessionsRef = useRef<
    Map<string, { session: SessionSummary; expiresAt: number }>
  >(new Map());

  const optimisticSeqRef = useRef<number>(0);
  const optimisticEventsRef = useRef<
    Map<string, { sessionId: string; event: SessionEvent<UserEventPayload> }>
  >(new Map());
  const detailAbortControllerRef = useRef<AbortController | null>(null);
  const eventsSessionIdRef = useRef<string | null>(null);

  const syncOptimisticRefForSession = useCallback((sessionId: string, nextEvents: SessionEvent[]) => {
    const activeTempIds = new Set<string>();
    for (const ev of nextEvents) {
      const tempId = (ev.payload as UserEventPayload | undefined)?.clientTempId;
      if (typeof tempId === 'string' && tempId) {
        activeTempIds.add(tempId);
      }
    }
    for (const [tempId, entry] of optimisticEventsRef.current.entries()) {
      if (entry.sessionId === sessionId && !activeTempIds.has(tempId)) {
        optimisticEventsRef.current.delete(tempId);
      }
    }
  }, []);

  const lastMarkedReadRef = useRef<{ cascadeId: string; stepCount: number } | null>(null);

  const prevRunningRef = useRef<boolean>(false);

  const applyWebPluginSettings = useCallback(
    (values: Record<string, unknown> | null | undefined) => {
      if (!values || typeof values !== 'object') return;
      hydrateFromSettings(values);
      if (typeof values.enableNotifications === 'boolean') {
        setEnableNotifications(values.enableNotifications);
        notificationManagerRef.current?.setEnabled(values.enableNotifications);
        if (values.enableNotifications) {
          setNotificationPromptDismissed(false);
        }
        setNotificationPermission(getNotificationPermission());
      }
    },
    [hydrateFromSettings],
  );

  useEffect(() => {
    notificationManagerRef.current?.setEnabled(enableNotifications);
  }, [enableNotifications]);

  const markActiveSessionAsRead = useCallback(
    (sessionId: string, stepCount?: number, force = false) => {
      if (!sessionId) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      const session = sessionsRef.current.find((s) => s.cascadeId === sessionId);
      const resolvedStep =
        typeof stepCount === 'number' && Number.isFinite(stepCount)
          ? Math.max(0, Math.floor(stepCount))
          : session?.stepCount ?? 0;

      const prevMarked = lastMarkedReadRef.current;
      const alreadyMarkedSame =
        prevMarked?.cascadeId === sessionId && prevMarked.stepCount === resolvedStep;

      if (!force && !session?.unread && alreadyMarkedSame) {
        return;
      }
      if (
        !force &&
        !session?.unread &&
        prevMarked?.cascadeId === sessionId &&
        resolvedStep <= prevMarked.stepCount
      ) {
        return;
      }

      lastMarkedReadRef.current = { cascadeId: sessionId, stepCount: resolvedStep };
      setSessions((prev) =>
        prev.map((s) =>
          s.cascadeId === sessionId && s.unread
            ? { ...s, unread: false, lastReadAt: new Date().toISOString() }
            : s,
        ),
      );
      void apiClient
        .markSessionRead(sessionId, { lastReadStepCount: resolvedStep })
        .catch(() => {});
    },
    [],
  );

  const refreshHealth = useCallback(async () => {
    try {
      const res = await apiClient.getHealth();
      setHealth(res);
      if (res.defaultDispatchMode === 'queue' || res.defaultDispatchMode === 'steer') {
        setDispatchMode(res.defaultDispatchMode);
      }
    } catch (err) {
      setBannerError(formatErrorMessage(err, t('errors.healthFailed'), t));
    }
  }, [t]);

  const refreshTopbar = useCallback(
    async (override?: { cascadeId?: string | null; isNewChat?: boolean }) => {
      const reqSeq = ++topbarReqSeqRef.current;
      const targetCascadeId =
        override !== undefined ? (override.cascadeId ?? null) : activeSessionIdRef.current;
      const isNewChat = override?.isNewChat ?? !targetCascadeId;
      setTopbarLoading(true);
      try {
        const res = await apiClient.getTopbar(
          targetCascadeId ? { cascadeId: targetCascadeId } : { isNewChat },
        );
        if (reqSeq !== topbarReqSeqRef.current) return;
        if (activeSessionIdRef.current !== targetCascadeId) return;
        setTopbarPanels({
          ...res.panels,
          context: sanitizeContextSlotForSession(res.panels.context, targetCascadeId),
        });
        if (Array.isArray(res.quotaAlerts)) {
          setQuotaAlerts(res.quotaAlerts.filter((item) => item && item.id && item.channels?.web !== false));
        }
      } catch {
        // Topbar panels soft-degrade cleanly when unavailable
      } finally {
        if (reqSeq === topbarReqSeqRef.current) {
          setTopbarLoading(false);
        }
      }
    },
    [],
  );

  const refreshRemoteStatus = useCallback(async () => {
    setRemoteLoading(true);
    try {
      const res = await apiClient.getRemoteStatus();
      setRemoteStatus(res);
    } catch {
      // Remote status soft-degrades cleanly when unavailable
    } finally {
      setRemoteLoading(false);
    }
  }, []);

  const refreshWebAccessStatus = useCallback(async () => {
    if (typeof apiClient.getWebAccessStatus !== 'function') return;
    try {
      const res = await apiClient.getWebAccessStatus();
      setWebAccessStatus(res);
    } catch (err) {
      if (isPinRequiredError(err)) {
        setPinLocked(true);
      } else if (isUnauthorizedError(err)) {
        setAuthLocked(true);
      }
    }
  }, []);

  const refreshTasks = useCallback(
    async (overrideFilters?: { project?: string; sessionId?: string }) => {
      if (typeof apiClient.listBackgroundTasks !== 'function') return;
      const active = overrideFilters
        ? {
            project: overrideFilters.project ?? '',
            sessionId: overrideFilters.sessionId ?? '',
          }
        : taskFiltersRef.current;
      setTasksLoading(true);
      try {
        const hasAny = Boolean(active.project || active.sessionId);
        const res = hasAny
          ? await apiClient.listBackgroundTasks({
              project: active.project || undefined,
              sessionId: active.sessionId || undefined,
            })
          : await apiClient.listBackgroundTasks();
        setTasksData(res);
      } catch {
        // Background tasks panel soft-degrades cleanly when unavailable
      } finally {
        setTasksLoading(false);
      }
    },
    [],
  );

  const handleTaskFiltersChange = useCallback(
    (next: { project: string; sessionId: string }) => {
      taskFiltersRef.current = next;
      setTaskFilters(next);
      void refreshTasks(next);
    },
    [refreshTasks],
  );

  const handleStopTask = useCallback(
    async (taskId: string): Promise<StopBackgroundTaskResponse | void> => {
      if (typeof apiClient.stopBackgroundTask !== 'function') return;
      const res = await apiClient.stopBackgroundTask(taskId);
      await refreshTasks();
      return res;
    },
    [refreshTasks],
  );

  const mergeRecentCreatedSessions = useCallback((incoming: SessionSummary[]): SessionSummary[] => {
    const now = Date.now();
    const incomingIds = new Set(incoming.map((s) => s.cascadeId));
    const preserved: SessionSummary[] = [];
    for (const [cascadeId, entry] of recentCreatedSessionsRef.current.entries()) {
      if (incomingIds.has(cascadeId) || entry.expiresAt <= now) {
        recentCreatedSessionsRef.current.delete(cascadeId);
      } else {
        preserved.push(entry.session);
      }
    }
    return preserved.length > 0 ? [...preserved, ...incoming] : incoming;
  }, []);

  const refreshSessions = useCallback(
    async (overrideIncludeInternal?: boolean) => {
      setSessionsLoading(true);
      const effectiveIncludeInternal =
        overrideIncludeInternal !== undefined
          ? overrideIncludeInternal
          : includeInternalRef.current;
      try {
        const res = await apiClient.listSessions({
          limit: 80,
          includeInternal: effectiveIncludeInternal,
        });
        setBootstrapError(null);
        clearBannerErrorIfSource('sessions');
        const merged = mergeRecentCreatedSessions(res.sessions);
        setSessions(merged);
        setHiddenInternalCount(res.hiddenInternalCount ?? 0);
        if (typeof res.archivedCount === 'number') {
          setArchivedCount(res.archivedCount);
        }
        setActiveSessionId((prev) => {
          if (
            prev &&
            (merged.some((s) => s.cascadeId === prev) ||
              archivedSessionsRef.current.some((s) => s.cascadeId === prev))
          ) {
            return prev;
          }
          const firstVisible =
            merged.find((s) => !s.isInternalSession) || merged[0] || null;
          const nextId = firstVisible ? firstVisible.cascadeId : null;
          if (nextId !== prev) {
            syncSessionUrl(nextId);
          }
          return nextId;
        });
        return merged;
      } catch (err) {
        if (isPinRequiredError(err)) {
          setPinLocked(true);
          return null;
        }
        if (isUnauthorizedError(err)) {
          setAuthLocked(true);
        }
        setBannerError(formatErrorMessage(err, t('errors.sessionsFailed'), t), 'sessions');
        return null;
      } finally {
        setSessionsLoading(false);
      }
    },
    [clearBannerErrorIfSource, mergeRecentCreatedSessions, setBannerError, t],
  );

  const refreshArchivedSessions = useCallback(async () => {
    setLoadingArchived(true);
    try {
      const res = await apiClient.listSessions({
        limit: 200,
        includeInternal: includeInternalRef.current,
        includeArchived: true,
      });
      const onlyArchived = (res.sessions || []).filter((s) => s.archived === true);
      setArchivedSessions(onlyArchived);
      if (typeof res.archivedCount === 'number') {
        setArchivedCount(res.archivedCount);
      } else {
        setArchivedCount(onlyArchived.length);
      }
      setActiveSessionId((prev) => {
        if (!prev) return prev;
        if (
          sessionsRef.current.some((s) => s.cascadeId === prev) ||
          onlyArchived.some((s) => s.cascadeId === prev)
        ) {
          return prev;
        }
        const firstVisible =
          sessionsRef.current.find((s) => !s.isInternalSession) ||
          sessionsRef.current[0] ||
          null;
        const nextId = firstVisible ? firstVisible.cascadeId : null;
        if (nextId !== prev) {
          syncSessionUrl(nextId);
        }
        return nextId;
      });
    } catch {
      // Soft-ignore archived list load failure
    } finally {
      setLoadingArchived(false);
    }
  }, []);

  const refreshProjects = useCallback(async () => {
    try {
      const res = await apiClient.listProjects();
      setProjects(res.projects);
      setProjectGroups(res.groups);
      if (res.groupOrder) setGroupOrder(res.groupOrder);
      if (res.projectOrder) setProjectOrder(res.projectOrder);
      if (res.sessionOrder) setSessionOrder(res.sessionOrder);
      if (typeof res.archivedCount === 'number') setArchivedCount(res.archivedCount);
      if (res.defaultSessionPath) {
        setDefaultSessionPath(res.defaultSessionPath);
      }
      if (typeof res.revision === 'number') {
        setOrgRevision(res.revision);
      }
      if (res.collapsedNodes) {
        setCollapsedNodes(res.collapsedNodes);
      }
      return res;
    } catch {
      return null;
    }
  }, []);

  const loadSessionDetail = useCallback(
    async (sessionId: string) => {
      detailAbortControllerRef.current?.abort();
      const controller = new AbortController();
      detailAbortControllerRef.current = controller;
      const detailSeqAtStart = optimisticSeqRef.current;
      setDetailLoading(true);
      setDetailError(null);
      try {
        const res = await apiClient.getSessionDetail(sessionId, controller.signal);
        if (controller.signal.aborted || activeSessionIdRef.current !== sessionId) return;
        setSessionDetail(res.session);
        const prevWasSameSession = eventsSessionIdRef.current === sessionId;
        eventsSessionIdRef.current = sessionId;
        const pendingForSession = Array.from(optimisticEventsRef.current.values())
          .filter((entry) => entry.sessionId === sessionId)
          .map((entry) => entry.event);
        setEvents((prev) => {
          const next = reconcileFullSessionEvents(
            prevWasSameSession ? prev : [],
            res.events,
            pendingForSession,
            detailSeqAtStart,
          );
          syncOptimisticRefForSession(sessionId, next);
          return next;
        });
        for (const ev of res.events) {
          if (
            ev.seq >= 0 &&
            ev.kind !== 'user' &&
            (ev.status === 'pending' || (ev.kind === 'ask_question' && ev.status === 'running'))
          ) {
            notifiedApprovalKeysRef.current.add(`${sessionId}:${ev.seq}`);
          }
        }
        prevRunningRef.current = isRunningStatus(res.session.status);
        markActiveSessionAsRead(sessionId, res.session.numTotalSteps);
      } catch (err) {
        if (controller.signal.aborted || activeSessionIdRef.current !== sessionId) return;
        if (err instanceof Error && err.name === 'AbortError') return;
        setDetailError(formatErrorMessage(err, t('errors.sessionDetailFailed'), t));
      } finally {
        if (detailAbortControllerRef.current === controller) {
          detailAbortControllerRef.current = null;
        }
        if (!controller.signal.aborted && activeSessionIdRef.current === sessionId) {
          setDetailLoading(false);
        }
      }
    },
    [markActiveSessionAsRead, syncOptimisticRefForSession, t],
  );

  // Initial critical-first parallel bootstrap (non-blocking progressive hydration)
  useEffect(() => {
    let cancelled = false;
    setSessionsLoading(true);
    setTopbarLoading(true);
    setRemoteLoading(true);
    setBootstrapError(null);
    const initialUrlSessionId = readSessionIdFromUrl();

    // Critical path 1: Sessions list (drives immediate activeSessionId + detail fetch)
    void apiClient
      .listSessions({ limit: 80, includeInternal: false })
      .then((sessionsVal) => {
        if (cancelled) return;
        setBootstrapError(null);
        clearBannerErrorIfSource('sessions');
        const list = mergeRecentCreatedSessions(sessionsVal.sessions);
        setSessions(list);
        setHiddenInternalCount(sessionsVal.hiddenInternalCount ?? 0);
        if (typeof sessionsVal.archivedCount === 'number') {
          setArchivedCount(sessionsVal.archivedCount);
        }
        const urlMatched =
          initialUrlSessionId &&
          (list.some((s) => s.cascadeId === initialUrlSessionId) || list.length === 0)
            ? initialUrlSessionId
            : null;
        const firstVisible = list.find((s) => !s.isInternalSession) || list[0] || null;
        const targetInitialId = urlMatched || firstVisible?.cascadeId || null;
        if (targetInitialId) {
          setActiveSessionId((prev) => prev || targetInitialId);
          syncSessionUrl(targetInitialId);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        if (isPinRequiredError(err)) {
          setPinLocked(true);
        } else if (isUnauthorizedError(err)) {
          setAuthLocked(true);
        } else {
          const translate = tRef.current;
          const isTimeout = err instanceof ApiError && err.code === 'REQUEST_TIMEOUT';
          const msg = isTimeout
            ? translate('errors.sessionDetailTimeout')
            : formatErrorMessage(err, translate('errors.sessionsFailed'), translate);
          setBootstrapError(msg);
          setBannerError(msg, 'sessions');
        }
        if (initialUrlSessionId) {
          setActiveSessionId((prev) => prev || initialUrlSessionId);
        }
      })
      .finally(() => {
        if (!cancelled) setSessionsLoading(false);
      });

    // Critical path 2: Projects / org hierarchy
    void apiClient
      .listProjects()
      .then((projectsVal) => {
        if (cancelled) return;
        setProjects(projectsVal.projects);
        setProjectGroups(projectsVal.groups);
        if (projectsVal.groupOrder) setGroupOrder(projectsVal.groupOrder);
        if (projectsVal.projectOrder) setProjectOrder(projectsVal.projectOrder);
        if (projectsVal.sessionOrder) setSessionOrder(projectsVal.sessionOrder);
        if (typeof projectsVal.archivedCount === 'number') {
          setArchivedCount(projectsVal.archivedCount);
        }
        if (projectsVal.defaultSessionPath) {
          setDefaultSessionPath(projectsVal.defaultSessionPath);
        }
        if (typeof projectsVal.revision === 'number') {
          setOrgRevision(projectsVal.revision);
        }
        if (projectsVal.collapsedNodes) {
          setCollapsedNodes(projectsVal.collapsedNodes);
        }
      })
      .catch(() => {
        if (cancelled || typeof apiClient.getSessionOrg !== 'function') return;
        void apiClient
          .getSessionOrg({ includeArchived: false })
          .then((org) => {
            if (cancelled) return;
            if (Array.isArray(org.projects)) setProjects(org.projects);
            if (Array.isArray(org.groups)) setProjectGroups(org.groups);
            if (typeof org.revision === 'number') setOrgRevision(org.revision);
            if (org.collapsedNodes) setCollapsedNodes(org.collapsedNodes);
          })
          .catch(() => {});
      });

    // Critical path 3: Gateway health
    void apiClient
      .getHealth()
      .then((healthVal) => {
        if (cancelled) return;
        setHealth(healthVal);
        if (healthVal.defaultDispatchMode === 'queue' || healthVal.defaultDispatchMode === 'steer') {
          setDispatchMode(healthVal.defaultDispatchMode);
        }
        if (healthVal.defaultSessionPath) {
          setDefaultSessionPath((prev) => prev || healthVal.defaultSessionPath || '');
        }
      })
      .catch((err) => {
        if (cancelled) return;
        if (isPinRequiredError(err)) {
          setPinLocked(true);
          return;
        }
        if (isUnauthorizedError(err)) {
          setAuthLocked(true);
        }
        const translate = tRef.current;
        setBannerError(formatErrorMessage(err, translate('errors.healthFailed'), translate));
      });

    // Secondary path: independent non-blocking requests
    void apiClient
      .listModels()
      .then((modelsVal) => {
        if (cancelled) return;
        const nextModels = modelsVal.models;
        const nextTree = modelsVal.tree || null;
        setModels(nextModels);
        setModelTree(nextTree);
        const fallbackModel =
          modelsVal.defaultModelId ||
          nextModels.find((m) => m.isDefault && !m.disabled)?.id ||
          nextModels.find((m) => !m.disabled)?.id ||
          null;
        setSelectedModelId((prev) => {
          const valid = resolveValidModelId(prev, nextModels, nextTree);
          if (valid) return valid;
          const resolvedFallback = resolveValidModelId(fallbackModel, nextModels, nextTree) || fallbackModel;
          if (resolvedFallback) writeStoredModelId(resolvedFallback);
          return resolvedFallback;
        });
      })
      .catch(() => {});

    const bootTopbarSeq = ++topbarReqSeqRef.current;
    const bootTopbarTarget = initialUrlSessionId || activeSessionIdRef.current || null;
    void apiClient
      .getTopbar(bootTopbarTarget ? { cascadeId: bootTopbarTarget } : { isNewChat: true })
      .then((topbarVal) => {
        if (cancelled) return;
        if (bootTopbarSeq === topbarReqSeqRef.current) {
          setTopbarPanels({
            ...topbarVal.panels,
            context: sanitizeContextSlotForSession(
              topbarVal.panels.context,
              activeSessionIdRef.current,
            ),
          });
        } else {
          setTopbarPanels((prev) => ({
            context: prev?.context ?? sanitizeContextSlotForSession(
              topbarVal.panels.context,
              activeSessionIdRef.current,
            ),
            usage: topbarVal.panels.usage,
            quota: topbarVal.panels.quota,
          }));
        }
        if (Array.isArray(topbarVal.quotaAlerts)) {
          setQuotaAlerts(topbarVal.quotaAlerts.filter((item) => item && item.id && item.channels?.web !== false));
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled && bootTopbarSeq === topbarReqSeqRef.current) {
          setTopbarLoading(false);
        }
      });

    const webSettingsPromise = apiClient
      .getPluginSettings('agy-daddy.web')
      .then((res) => {
        if (!cancelled && res?.values) {
          applyWebPluginSettings(res.values);
        }
        return res;
      })
      .catch(() => null);

    void apiClient
      .getHostLocale()
      .then((res) => {
        if (!cancelled) {
          syncHostLocale(res.locale, res.supportedLanguages);
        }
      })
      .catch(() => {});

    void apiClient
      .getComposerState()
      .then((res) => {
        if (!cancelled) setComposerState(res);
      })
      .catch(() => {});

    void apiClient
      .getRemoteStatus()
      .then((res) => {
        if (!cancelled) setRemoteStatus(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setRemoteLoading(false);
      });

    if (typeof apiClient.getWebAccessStatus === 'function') {
      void Promise.all([apiClient.getWebAccessStatus().catch(() => null), webSettingsPromise]).then(
        ([webAccessVal, webSettingsVal]) => {
          if (cancelled || !webAccessVal) return;
          setWebAccessStatus(webAccessVal);
          const hasExplicitSetting =
            typeof webSettingsVal?.values?.enableNotifications === 'boolean';
          if (!hasExplicitSetting && typeof webAccessVal.enableNotifications === 'boolean') {
            setEnableNotifications(webAccessVal.enableNotifications);
            notificationManagerRef.current?.setEnabled(webAccessVal.enableNotifications);
          }
        },
      );
    }

    if (typeof apiClient.listBackgroundTasks === 'function') {
      void apiClient
        .listBackgroundTasks()
        .then((res) => {
          if (!cancelled && res) setTasksData(res);
        })
        .catch(() => {});
    }

    if (typeof apiClient.getPetState === 'function') {
      void apiClient
        .getPetState()
        .then((res) => {
          if (!cancelled && res) setPetData(res);
        })
        .catch(() => {});
    }

    if (typeof apiClient.getPluginSettings === 'function') {
      void apiClient
        .getPluginSettings('agy-daddy.sidebar')
        .then((res) => {
          if (cancelled || !res?.values) return;
          setAutoSortByLatestReply(Boolean(res.values.autoSortByLatestReply));
          if (typeof res.values.worktreeBasePath === 'string') {
            setSidebarWorktreeBasePath(res.values.worktreeBasePath.trim());
          }
        })
        .catch(() => {});
    }

    if (typeof apiClient.listApprovals === 'function') {
      void apiClient
        .listApprovals()
        .then((res) => {
          if (!cancelled && Array.isArray(res?.items)) {
            setApprovals(res.items);
          }
        })
        .catch(() => {});
    }

    if (typeof apiClient.listWorktreeSessions === 'function') {
      void apiClient
        .listWorktreeSessions()
        .then((res) => {
          if (!cancelled && Array.isArray(res?.items)) {
            setWorktreeSessions(res.items);
          }
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
    };
  }, [
    applyWebPluginSettings,
    bootstrapNonce,
    clearBannerErrorIfSource,
    mergeRecentCreatedSessions,
    setBannerError,
    syncHostLocale,
  ]);

  // Load detail whenever activeSessionId changes
  useEffect(() => {
    setThinkingExpandOverride(null);
    setScrollToSeqState({ seq: 0, nonce: 0 });
    setTopbarPanels((prev) =>
      prev
        ? {
            ...prev,
            context: sanitizeContextSlotForSession(prev.context, activeSessionId),
          }
        : prev,
    );
    void refreshTopbar(activeSessionId ? { cascadeId: activeSessionId } : { isNewChat: true });
    if (!activeSessionId) {
      detailAbortControllerRef.current?.abort();
      detailAbortControllerRef.current = null;
      setDetailLoading(false);
      setSessionDetail(null);
      eventsSessionIdRef.current = null;
      setEvents([]);
      setSessionQueue([]);
      setDetailError(null);
      prevRunningRef.current = false;
      return;
    }
    if (eventsSessionIdRef.current !== activeSessionId) {
      eventsSessionIdRef.current = activeSessionId;
      setSessionDetail(null);
      setEvents([]);
      setSessionQueue([]);
      setDetailError(null);
    }
    void loadSessionDetail(activeSessionId);
    let queueCancelled = false;
    if (typeof apiClient.listSessionQueue === 'function') {
      void apiClient
        .listSessionQueue(activeSessionId)
        .then((res) => {
          if (queueCancelled || activeSessionIdRef.current !== activeSessionId) return;
          if (Array.isArray(res?.queue)) {
            setSessionQueue(res.queue);
          }
        })
        .catch(() => {});
    }
    return () => {
      queueCancelled = true;
      detailAbortControllerRef.current?.abort();
      detailAbortControllerRef.current = null;
    };
  }, [activeSessionId, loadSessionDetail, refreshTopbar]);

  useEffect(() => {
    if (typeof apiClient.interactPet !== 'function') return;
    void apiClient
      .interactPet({ action: 'set-active-session', cascadeId: activeSessionId || null })
      .catch(() => {});
  }, [activeSessionId]);

  // Live SSE subscription per active session
  useEffect(() => {
    if (!activeSessionId) {
      setConnectionStatus('disconnected');
      return;
    }

    setConnectionStatus('connecting');
    let topbarRefreshTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleTopbarRefresh = () => {
      if (topbarRefreshTimer) return;
      topbarRefreshTimer = setTimeout(() => {
        topbarRefreshTimer = null;
        void refreshTopbar();
      }, 250);
    };

    const unsubscribe = apiClient.subscribeSessionStream(activeSessionId, {
      onOpen: () => {
        setConnectionStatus('connected');
        if (typeof apiClient.listApprovals === 'function') {
          void apiClient
            .listApprovals()
            .then((res) => {
              if (Array.isArray(res?.items)) setApprovals(res.items);
            })
            .catch(() => {});
        }
        if (typeof apiClient.listWorktreeSessions === 'function') {
          void apiClient
            .listWorktreeSessions()
            .then((res) => {
              if (Array.isArray(res?.items)) setWorktreeSessions(res.items);
            })
            .catch(() => {});
        }
      },
      onError: () => {
        setConnectionStatus('reconnecting');
      },
      onHeartbeat: () => {
        setConnectionStatus('connected');
      },
      onQueueUpdate: (payload) => {
        const targetId = payload.cascadeId || payload.sessionId;
        if (targetId && targetId !== activeSessionId) return;
        if (Array.isArray(payload.queue)) {
          setSessionQueue(payload.queue);
        }
      },
      onDelta: (delta) => {
        setConnectionStatus('connected');
        if (delta.cascadeId && delta.cascadeId !== activeSessionId) return;

        if (Array.isArray(delta.events) && delta.events.length > 0) {
          const prevWasSameSession = eventsSessionIdRef.current === activeSessionId;
          eventsSessionIdRef.current = activeSessionId;
          setDetailError(null);
          setEvents((prev) => {
            const next = mergeEventsBySeq(prevWasSameSession ? prev : [], delta.events);
            syncOptimisticRefForSession(activeSessionId, next);
            return next;
          });
        }

        setSessionDetail((prev) => {
          if (!prev) return prev;
          if (prev.status === delta.status && prev.numTotalSteps === delta.totalSteps) {
            return prev;
          }
          return {
            ...prev,
            status: delta.status,
            numTotalSteps: delta.totalSteps,
          };
        });

        setSessions((prev) => {
          const target = prev.find((s) => s.cascadeId === activeSessionId);
          if (target && target.status === delta.status && target.stepCount === delta.totalSteps) {
            return prev;
          }
          const nowIso = new Date().toISOString();
          return prev.map((s) =>
            s.cascadeId === activeSessionId
              ? {
                  ...s,
                  status: delta.status,
                  stepCount: delta.totalSteps,
                  lastModifiedTime: nowIso,
                }
              : s,
          );
        });

        const wasRunning = prevRunningRef.current;
        const nowRunning = isRunningStatus(delta.status);
        const deltaSessionId = delta.cascadeId || activeSessionId;
        const translate = tRef.current;
        const deltaSessionSummary =
          sessionsRef.current.find((s) => s.cascadeId === deltaSessionId) ?? null;
        const deltaSessionTitle = formatSessionTitle(deltaSessionSummary, translate);

        if (Array.isArray(delta.events)) {
          for (const ev of delta.events) {
            const needsIntervention =
              ev.seq >= 0 &&
              ev.kind !== 'user' &&
              (ev.status === 'pending' || (ev.kind === 'ask_question' && ev.status === 'running'));
            if (!needsIntervention) continue;
            const approvalKey = `${deltaSessionId}:${ev.seq}`;
            if (notifiedApprovalKeysRef.current.has(approvalKey)) continue;
            notifiedApprovalKeysRef.current.add(approvalKey);
            notificationManagerRef.current?.notify({
              id: `approval:${approvalKey}`,
              title: translate('notifications.approvalTitle', { session: deltaSessionTitle }),
              body: ev.title ? String(ev.title) : translate('notifications.approvalBody'),
              tag: `approval:${deltaSessionId}`,
              onClick: () => {
                setActiveSessionId(deltaSessionId);
                syncSessionUrl(deltaSessionId);
                setScrollToSeqState((prev) => ({ seq: ev.seq, nonce: prev.nonce + 1 }));
              },
            });
          }
        }

        if (wasRunning && !nowRunning) {
          recentSessionNotifyRef.current.set(deltaSessionId, Date.now());
          const tailEv =
            Array.isArray(delta.events) && delta.events.length > 0
              ? delta.events[delta.events.length - 1]
              : null;
          const hasError = tailEv?.kind === 'error' || tailEv?.status === 'error';
          notificationManagerRef.current?.notify({
            id: `session-done:${deltaSessionId}:${delta.totalSteps}`,
            title: translate(
              hasError ? 'notifications.sessionErrorTitle' : 'notifications.sessionDoneTitle',
              { session: deltaSessionTitle },
            ),
            body: translate(
              hasError ? 'notifications.sessionErrorBody' : 'notifications.sessionDoneBody',
            ),
            tag: `session-done:${deltaSessionId}`,
            onClick: () => {
              setActiveSessionId(deltaSessionId);
              syncSessionUrl(deltaSessionId);
              if (tailEv && tailEv.seq >= 0) {
                setScrollToSeqState((prev) => ({ seq: tailEv.seq, nonce: prev.nonce + 1 }));
              }
            },
          });
          setDockRefreshKey((k) => k + 1);
          markActiveSessionAsRead(activeSessionId, delta.totalSteps, true);
          void refreshSessions();
          scheduleTopbarRefresh();
        } else if (typeof document === 'undefined' || document.visibilityState === 'visible') {
          markActiveSessionAsRead(activeSessionId, delta.totalSteps);
          if (
            delta.totalSteps > 0 &&
            !hasRealSessionTitle(deltaSessionSummary) &&
            Date.now() - lastTitleSyncAtRef.current >= 2000
          ) {
            lastTitleSyncAtRef.current = Date.now();
            void refreshSessions();
          }
        }
        prevRunningRef.current = nowRunning;
      },
      onResync: () => {
        setConnectionStatus('connected');
        void loadSessionDetail(activeSessionId);
      },
      onTaskUpdated: () => {
        void refreshTasks();
      },
      onProjectJob: (job) => {
        setLatestProjectJob(job);
      },
      onHostEvent: (ev) => {
        if (ev.topic === 'host:approval-requested@1' || ev.topic === 'host:approval-resolved@1') {
          const rec =
            ev.payload && typeof ev.payload === 'object'
              ? (ev.payload as unknown as ApprovalRecord)
              : null;
          if (rec?.approvalId) {
            setApprovals((prev) => {
              const idx = prev.findIndex((item) => item.approvalId === rec.approvalId);
              if (idx >= 0) {
                const next = [...prev];
                next[idx] = rec;
                return next;
              }
              return [rec, ...prev];
            });
          }
          return;
        }
        if (ev.topic === 'quota:alert@1') {
          const al =
            ev.payload && typeof ev.payload === 'object'
              ? (ev.payload as Record<string, unknown>)
              : null;
          if (!al || typeof al.id !== 'string' || !al.id) return;
          const channels = al.channels && typeof al.channels === 'object'
            ? (al.channels as Record<string, unknown>)
            : null;
          if (channels && channels.web === false) return;
          const translate = tRef.current;
          const isCrit = al.severity === 'critical';
          const poolName = String(al.poolTitle || al.poolId || 'Quota');
          const winLabel = al.windowKey === 'weekly' ? 'Week' : '5h';
          const accountPrefix = typeof al.accountLabel === 'string' && al.accountLabel
            ? `[${al.accountLabel}] `
            : '';
          const title = translate(isCrit ? 'quotaAlert.criticalTitle' : 'quotaAlert.warningTitle', {
            pool: `${accountPrefix}${poolName} (${winLabel})`,
          });
          const isLocalShare = al.kind === 'local_share_high';
          const body = translate(isLocalShare ? 'quotaAlert.localShareBody' : 'quotaAlert.remainingBody', {
            percent: Number(isLocalShare ? al.usedPercent : al.remainingPercent) || 0,
            threshold: Number(al.threshold) || 0,
          });
          const openQuotaPopover = () => {
            setOpenTopbarPopoverReq((prev) => ({
              key: 'quota',
              nonce: (prev?.nonce ?? 0) + 1,
            }));
          };
          setQuotaAlerts((prev) => {
            const nextItem = al as unknown as QuotaAlertItem;
            return [nextItem, ...prev.filter((item) => item.id !== nextItem.id)];
          });
          showSidebarToast(`${title} · ${body}`, {
            actionLabel: translate('quotaAlert.viewAction'),
            onAction: openQuotaPopover,
          });
          notificationManagerRef.current?.notify({
            id: `quota-alert:${al.id}`,
            title,
            body,
            tag: `agy-quota-alert-${al.id}`,
            onClick: openQuotaPopover,
          });
          return;
        }
        if (ev.topic === 'host:worktree-sessions-changed@1') {
          const val =
            ev.payload && typeof ev.payload === 'object'
              ? (ev.payload as Record<string, unknown>)
              : null;
          if (Array.isArray(val?.items)) {
            setWorktreeSessions(val.items as WorktreeSessionEntry[]);
          }
        }
      },
      onStatePatch: (patch) => {
        if (patch.key === 'state:host.locale@1' || patch.key === 'state:zh-cn.lang@1') {
          const valObj =
            patch.value && typeof patch.value === 'object'
              ? (patch.value as Record<string, unknown>)
              : null;
          syncHostLocale(
            valObj ? (valObj.bcp47 || valObj.locale || valObj.lang) : patch.value,
          );
          return;
        }
        if (patch.key === 'state:session.readState@1') {
          const val =
            patch.value && typeof patch.value === 'object'
              ? (patch.value as Record<string, unknown>)
              : null;
          const readMap = (
            (val?.sessions && typeof val.sessions === 'object' ? val.sessions : null) ||
            (val?.sessionReadState && typeof val.sessionReadState === 'object'
              ? val.sessionReadState
              : null)
          ) as Record<
            string,
            { lastReadAt?: string; lastReadStepCount?: number; forceUnread?: boolean }
          > | null;
          const completedSessionId =
            typeof val?.completedSessionId === 'string' ? val.completedSessionId : null;

          if (readMap) {
            setSessions((prev) =>
              prev.map((s) => {
                const entry = readMap[s.cascadeId];
                if (!entry) return s;
                if (entry.forceUnread === true && !isRunningStatus(s.status)) {
                  if (!s.unread) {
                    return { ...s, unread: true };
                  }
                  return s;
                }
                const readMs = entry.lastReadAt ? Date.parse(entry.lastReadAt) : NaN;
                const completedMs = Date.parse(
                  s.lastCompletedTime || s.lastModifiedTime || '',
                );
                const timeOk =
                  Number.isFinite(readMs) &&
                  (!Number.isFinite(completedMs) || readMs >= completedMs);
                const stepOk =
                  typeof entry.lastReadStepCount === 'number' &&
                  s.stepCount <= entry.lastReadStepCount;
                if (s.unread && (entry.forceUnread === false || (timeOk && stepOk))) {
                  return {
                    ...s,
                    unread: false,
                    lastReadAt: entry.lastReadAt || s.lastReadAt,
                  };
                }
                return s;
              }),
            );
          }

          if (completedSessionId) {
            const lastNotifiedAt = recentSessionNotifyRef.current.get(completedSessionId);
            if (lastNotifiedAt === undefined || Date.now() - lastNotifiedAt >= 5000) {
              recentSessionNotifyRef.current.set(completedSessionId, Date.now());
              const translate = tRef.current;
              const targetSummary =
                sessionsRef.current.find((s) => s.cascadeId === completedSessionId) ?? null;
              const sessionTitle = formatSessionTitle(targetSummary, translate);
              notificationManagerRef.current?.notify({
                id: `session-done:${completedSessionId}`,
                title: translate('notifications.sessionDoneTitle', { session: sessionTitle }),
                body: translate('notifications.sessionDoneBody'),
                tag: `session-done:${completedSessionId}`,
                onClick: () => {
                  setActiveSessionId(completedSessionId);
                  syncSessionUrl(completedSessionId);
                  markActiveSessionAsRead(completedSessionId, undefined, true);
                },
              });
            }
          }

          if (completedSessionId && completedSessionId !== activeSessionIdRef.current) {
            setSessions((prev) =>
              prev.map((s) =>
                s.cascadeId === completedSessionId
                  ? {
                      ...s,
                      unread: true,
                      isRunning: false,
                      status: 'CASCADE_RUN_STATUS_IDLE',
                      lastCompletedTime: new Date().toISOString(),
                    }
                  : s,
              ),
            );
            void refreshSessions();
          } else if (completedSessionId && completedSessionId === activeSessionIdRef.current) {
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
              void refreshSessions();
            } else {
              const current = sessionsRef.current.find(
                (s) => s.cascadeId === completedSessionId,
              );
              markActiveSessionAsRead(completedSessionId, current?.stepCount, true);
            }
          }
          return;
        }
        if (patch.key === 'state:web.status@1') {
          void refreshWebAccessStatus();
          return;
        }
        if (patch.key === 'state:host.updates@1' || patch.key === 'state:host.plugins@1') {
          setUpdatesRevision((n) => n + 1);
          return;
        }
        if (patch.key === 'state:remote.status@1') {
          const valObj =
            patch.value && typeof patch.value === 'object'
              ? (patch.value as Record<string, unknown>)
              : null;
          if (valObj) {
            setRemoteStatus((prev) => ({
              ok: true,
              available: true,
              ...(prev || {}),
              ...(valObj as Partial<RemoteStatusResponse>),
            }));
          } else {
            void refreshRemoteStatus();
          }
          void refreshWebAccessStatus();
          return;
        }
        if (
          patch.key === 'state:session.org@1' ||
          patch.key === 'state:projects@1' ||
          patch.key === 'state:workspaces@1'
        ) {
          if (isDraggingRef.current) {
            pendingOrgPatchRef.current = true;
            return;
          }
          const valObj =
            patch.value && typeof patch.value === 'object'
              ? (patch.value as Record<string, unknown>)
              : null;
          const incomingArchivedIds = Array.isArray(valObj?.archivedSessionIds)
            ? new Set((valObj.archivedSessionIds as unknown[]).map((x) => String(x || '').trim()).filter(Boolean))
            : null;
          const incomingDeletedIds = new Set<string>(
            Array.isArray(valObj?.deletedSessionIds)
              ? (valObj.deletedSessionIds as unknown[]).map((x) => String(x || '').trim()).filter(Boolean)
              : [],
          );
          const lastMutation =
            valObj?.lastMutation && typeof valObj.lastMutation === 'object'
              ? (valObj.lastMutation as { type?: string; cascadeId?: string })
              : null;
          if (lastMutation?.type === 'session.deleted' && typeof lastMutation.cascadeId === 'string' && lastMutation.cascadeId.trim()) {
            incomingDeletedIds.add(lastMutation.cascadeId.trim());
          }
          if (incomingDeletedIds.size > 0 || incomingArchivedIds) {
            setSessions((prev) =>
              prev.filter(
                (s) =>
                  !incomingDeletedIds.has(s.cascadeId) &&
                  !(incomingArchivedIds && incomingArchivedIds.has(s.cascadeId)),
              ),
            );
            setArchivedSessions((prev) =>
              prev.filter(
                (s) =>
                  !incomingDeletedIds.has(s.cascadeId) &&
                  (!incomingArchivedIds || incomingArchivedIds.has(s.cascadeId)),
              ),
            );
          }
          const incomingArchivedCount =
            typeof valObj?.archivedCount === 'number'
              ? valObj.archivedCount
              : incomingArchivedIds
                ? incomingArchivedIds.size
                : archivedCountRef.current;
          if (typeof valObj?.archivedCount === 'number') {
            setArchivedCount(valObj.archivedCount);
          }
          lastOrgRefreshAtRef.current = Date.now();
          void Promise.all([refreshProjects(), refreshSessions()]);
          if (
            sidebarViewModeRef.current === 'archived' ||
            archivedSessionsRef.current.length > 0 ||
            archivedCountRef.current > 0 ||
            incomingArchivedCount > 0 ||
            Boolean(lastMutation)
          ) {
            void refreshArchivedSessions();
          }
          return;
        }
        if (patch.key === 'state:composer.settings@1') {
          void apiClient
            .getComposerState()
            .then((res) => setComposerState(res))
            .catch(() => {});
          return;
        }
        if (patch.key === 'state:pet.state@1') {
          const valObj =
            patch.value && typeof patch.value === 'object'
              ? (patch.value as PetBusState)
              : null;
          if (valObj) {
            let needsSceneRefresh = false;
            setPetData((prev) => {
              if (!prev) {
                needsSceneRefresh = true;
                return { ok: true, available: true, state: valObj, scene: null, themes: [] };
              }
              if (prev.state?.themeId !== valObj.themeId || !prev.scene) {
                needsSceneRefresh = true;
              }
              return { ...prev, available: true, state: valObj };
            });
            if (needsSceneRefresh) {
              void refreshPet();
            }
          }
          return;
        }
        if (patch.key === 'state:host.approvals@1') {
          if (typeof apiClient.listApprovals === 'function') {
            void apiClient
              .listApprovals()
              .then((res) => {
                if (Array.isArray(res?.items)) setApprovals(res.items);
              })
              .catch(() => {});
          }
          return;
        }
        if (patch.key === 'state:host.worktree-sessions@1') {
          const valObj =
            patch.value && typeof patch.value === 'object'
              ? (patch.value as Record<string, unknown>)
              : null;
          if (Array.isArray(valObj?.items)) {
            setWorktreeSessions(valObj.items as WorktreeSessionEntry[]);
          }
          return;
        }
        if (patch.key === 'state:host.plugins@1') {
          void refreshHealth();
          void refreshTopbar();
          void apiClient
            .getComposerState()
            .then((res) => setComposerState(res))
            .catch(() => {});
          return;
        }
        if (patch.key === 'state:plugin.settings@1') {
          const valObj =
            patch.value && typeof patch.value === 'object'
              ? (patch.value as Record<string, unknown>)
              : null;
          const targetPlugin = typeof valObj?.pluginId === 'string' ? valObj.pluginId : '';
          const isPlainRecord = (v: unknown): v is Record<string, unknown> =>
            Boolean(v) && typeof v === 'object' && !Array.isArray(v);
          const pSettings = isPlainRecord(valObj?.values)
            ? valObj.values
            : isPlainRecord(valObj?.settings)
              ? valObj.settings
              : null;
          if (targetPlugin === 'agy-daddy.context' && pSettings) {
            if (pSettings.displayLocation === 'composer' || pSettings.displayLocation === 'topbar') {
              setContextLocationOverride(pSettings.displayLocation);
            }
            if (typeof pSettings.showSpeed === 'boolean') {
              setContextShowSpeedOverride(pSettings.showSpeed);
            }
            void refreshTopbar();
          } else if (targetPlugin === 'agy-daddy.web' && pSettings) {
            applyWebPluginSettings(pSettings);
          } else if (targetPlugin === 'agy-daddy.composer') {
            void apiClient
              .getComposerState()
              .then((res) => setComposerState(res))
              .catch(() => {});
          } else if (targetPlugin === 'agy-daddy.pet') {
            void refreshPet();
          } else if (targetPlugin === 'agy-daddy.sidebar' && pSettings) {
            if (typeof pSettings.autoSortByLatestReply === 'boolean') {
              setAutoSortByLatestReply(pSettings.autoSortByLatestReply);
            }
            if (typeof pSettings.worktreeBasePath === 'string') {
              setSidebarWorktreeBasePath(pSettings.worktreeBasePath.trim());
            }
          }
          return;
        }
        if (patch.key === 'state:quota.alerts@1') {
          const valObj =
            patch.value && typeof patch.value === 'object'
              ? (patch.value as Record<string, unknown>)
              : null;
          const rawList = Array.isArray(valObj?.alerts)
            ? (valObj.alerts as QuotaAlertItem[])
            : Array.isArray(patch.value)
              ? (patch.value as QuotaAlertItem[])
              : [];
          setQuotaAlerts(
            rawList.filter((item) => item && typeof item.id === 'string' && item.id && item.channels?.web !== false),
          );
          return;
        }
        const match = /^state:(context|usage|quota)\.(snapshot|status|summary)@1$/.exec(patch.key);
        if (match) {
          const panelKey = match[1] as 'context' | 'usage' | 'quota';
          const valObj =
            patch.value && typeof patch.value === 'object'
              ? (patch.value as Record<string, unknown>)
              : undefined;
          if (panelKey === 'context' && valObj) {
            if (valObj.displayLocation === 'composer' || valObj.displayLocation === 'topbar') {
              setContextLocationOverride(valObj.displayLocation);
            }
            if (typeof valObj.showSpeed === 'boolean') {
              setContextShowSpeedOverride(valObj.showSpeed);
            }
          }
          const activeId = activeSessionIdRef.current;
          const patchCid =
            panelKey === 'context' && typeof valObj?.cascadeId === 'string' && valObj.cascadeId.trim()
              ? valObj.cascadeId.trim()
              : null;
          const patchHasExplicitNullCid = Boolean(
            panelKey === 'context' && valObj && 'cascadeId' in valObj && valObj.cascadeId === null,
          );
          const isMismatchedContextPatch =
            panelKey === 'context' &&
            Boolean(valObj) &&
            (activeId
              ? Boolean(
                  (patchCid && patchCid !== activeId) ||
                    valObj?.hasSession === false ||
                    patchHasExplicitNullCid,
                )
              : Boolean(
                  patchCid ||
                    valObj?.hasSession === true ||
                    (typeof valObj?.used === 'number' && valObj.used > 0),
                ));

          setTopbarPanels((prev) => {
            const base: TopbarPanels = prev || {
              context: { available: false },
              usage: { available: false },
              quota: { available: false },
            };
            const nextContextSettings =
              panelKey === 'context' && valObj
                ? {
                    displayLocation: (
                      valObj.displayLocation === 'topbar' ? 'topbar' : 'composer'
                    ) as ContextDisplayLocation,
                    showSpeed: valObj.showSpeed === undefined ? true : Boolean(valObj.showSpeed),
                    compactPolicy:
                      typeof valObj.compactPolicy === 'string' ? valObj.compactPolicy : undefined,
                  }
                : undefined;
            if (isMismatchedContextPatch) {
              return {
                ...base,
                context: {
                  ...sanitizeContextSlotForSession(
                    base.context?.available ? base.context : { available: true, source: 'state', data: valObj },
                    activeId,
                  ),
                  ...(nextContextSettings ? { settings: nextContextSettings } : {}),
                },
              };
            }
            return {
              ...base,
              [panelKey]: {
                available: Boolean(valObj),
                source: 'state',
                data: valObj,
                ...(nextContextSettings ? { settings: nextContextSettings } : {}),
              },
            };
          });
          if (isMismatchedContextPatch) {
            return;
          }
        }
        scheduleTopbarRefresh();
      },
      onOrgUpdated: (evt) => {
        if (isDraggingRef.current) {
          pendingOrgPatchRef.current = true;
          return;
        }
        const evtRec = evt as Record<string, unknown>;
        if (typeof evt.revision === 'number') {
          setOrgRevision(evt.revision);
        }
        if (evt.collapsedNodes) {
          setCollapsedNodes(evt.collapsedNodes);
        }
        const incomingArchivedIds = Array.isArray(evtRec.archivedSessionIds)
          ? new Set((evtRec.archivedSessionIds as unknown[]).map((x) => String(x || '').trim()).filter(Boolean))
          : null;
        const incomingDeletedIds = new Set<string>(
          Array.isArray(evtRec.deletedSessionIds)
            ? (evtRec.deletedSessionIds as unknown[]).map((x) => String(x || '').trim()).filter(Boolean)
            : [],
        );
        const lastMutation =
          evtRec.lastMutation && typeof evtRec.lastMutation === 'object'
            ? (evtRec.lastMutation as { type?: string; cascadeId?: string })
            : null;
        if (lastMutation?.type === 'session.deleted' && typeof lastMutation.cascadeId === 'string' && lastMutation.cascadeId.trim()) {
          incomingDeletedIds.add(lastMutation.cascadeId.trim());
        }
        if (incomingDeletedIds.size > 0 || incomingArchivedIds) {
          setSessions((prev) =>
            prev.filter(
              (s) =>
                !incomingDeletedIds.has(s.cascadeId) &&
                !(incomingArchivedIds && incomingArchivedIds.has(s.cascadeId)),
            ),
          );
          setArchivedSessions((prev) =>
            prev.filter(
              (s) =>
                !incomingDeletedIds.has(s.cascadeId) &&
                (!incomingArchivedIds || incomingArchivedIds.has(s.cascadeId)),
            ),
          );
        }
        const incomingArchivedCount =
          typeof evtRec.archivedCount === 'number'
            ? evtRec.archivedCount
            : incomingArchivedIds
              ? incomingArchivedIds.size
              : archivedCountRef.current;
        if (typeof evtRec.archivedCount === 'number') {
          setArchivedCount(evtRec.archivedCount);
        }
        const nowMs = Date.now();
        if (nowMs - lastOrgRefreshAtRef.current < 80) {
          return;
        }
        lastOrgRefreshAtRef.current = nowMs;
        void Promise.all([refreshProjects(), refreshSessions()]);
        if (
          sidebarViewModeRef.current === 'archived' ||
          archivedSessionsRef.current.length > 0 ||
          archivedCountRef.current > 0 ||
          incomingArchivedCount > 0 ||
          Boolean(lastMutation)
        ) {
          void refreshArchivedSessions();
        }
      },
      onWorktreeUpdated: () => {
        if (isDraggingRef.current) {
          pendingOrgPatchRef.current = true;
          return;
        }
        void refreshProjects();
      },
    });

    return () => {
      if (topbarRefreshTimer) clearTimeout(topbarRefreshTimer);
      unsubscribe();
    };
  }, [
    activeSessionId,
    applyWebPluginSettings,
    loadSessionDetail,
    markActiveSessionAsRead,
    refreshArchivedSessions,
    refreshHealth,
    refreshPet,
    refreshProjects,
    refreshRemoteStatus,
    refreshSessions,
    refreshTasks,
    refreshTopbar,
    syncHostLocale,
    syncOptimisticRefForSession,
  ]);

  // Keep App-synced projects fresh on window focus and via 30s visibility-aware polling
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible') {
        void refreshProjects();
      }
    };
    const timer = window.setInterval(refreshIfVisible, 30_000);
    window.addEventListener('focus', refreshIfVisible);
    document.addEventListener('visibilitychange', refreshIfVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshIfVisible);
      document.removeEventListener('visibilitychange', refreshIfVisible);
    };
  }, [refreshProjects]);

  // Auto-refresh session titles while any active session lacks a generated title or is running
  const hasPendingSessionTitles = useMemo(
    () =>
      sessions.some(
        (s) => s.archived !== true && (!hasRealSessionTitle(s) || isRunningStatus(s.status)),
      ),
    [sessions],
  );
  useEffect(() => {
    if (!hasPendingSessionTitles || typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !isDraggingRef.current) {
        void refreshSessions();
      }
    }, 3000);
    return () => {
      window.clearInterval(timer);
    };
  }, [hasPendingSessionTitles, refreshSessions]);

  // Mark active session read when tab regains focus or visibility
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const handleFocusOrVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const currentId = activeSessionIdRef.current;
      if (!currentId) return;
      const current = sessionsRef.current.find((s) => s.cascadeId === currentId);
      if (current?.unread) {
        markActiveSessionAsRead(currentId, current.stepCount, true);
      }
    };
    window.addEventListener('focus', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);
    return () => {
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
    };
  }, [markActiveSessionAsRead]);

  // Notify when background tasks transition from running -> done/error/pending while page is inactive
  useEffect(() => {
    if (!tasksData) return;
    const allTasks = [...(tasksData.running || []), ...(tasksData.recent || [])];
    const nextMap = new Map<string, BackgroundTaskStatus>();
    for (const task of allTasks) {
      nextMap.set(task.taskId, task.status);
    }

    const prevMap = prevTaskStatusesRef.current;
    prevTaskStatusesRef.current = nextMap;
    if (!prevMap) {
      return;
    }

    const translate = tRef.current;
    for (const task of allTasks) {
      const prevStatus = prevMap.get(task.taskId);
      if (prevStatus !== 'running') continue;

      if (task.status === 'done' || task.status === 'error') {
        if (task.kind === 'session' && task.sessionId) {
          const lastAt = recentSessionNotifyRef.current.get(task.sessionId);
          if (lastAt !== undefined && Date.now() - lastAt < 5000) {
            continue;
          }
          recentSessionNotifyRef.current.set(task.sessionId, Date.now());
        }

        const kindLabel = translate(`tasks.kind.${task.kind}` as Parameters<TranslateFn>[0]);
        notificationManagerRef.current?.notify({
          id: `task:${task.taskId}:${task.status}`,
          title: translate(
            task.status === 'error' ? 'notifications.taskErrorTitle' : 'notifications.taskDoneTitle',
            { title: task.title },
          ),
          body: translate(
            task.status === 'error' ? 'notifications.taskErrorBody' : 'notifications.taskDoneBody',
            { kind: kindLabel },
          ),
          tag: `task:${task.taskId}`,
          onClick: () => {
            if (task.sessionId) {
              setActiveSessionId(task.sessionId);
              syncSessionUrl(task.sessionId);
              markActiveSessionAsRead(task.sessionId);
            }
            setFocusedTaskRequest((prev) => ({
              taskId: task.taskId,
              nonce: (prev?.nonce ?? 0) + 1,
            }));
          },
        });
      } else if (task.status === 'pending') {
        const sessionLabel = task.sessionTitle || task.title;
        notificationManagerRef.current?.notify({
          id: `task-approval:${task.taskId}`,
          title: translate('notifications.approvalTitle', { session: sessionLabel }),
          body: task.commandLine || translate('notifications.approvalBody'),
          tag: `task-approval:${task.taskId}`,
          onClick: () => {
            if (task.sessionId) {
              setActiveSessionId(task.sessionId);
              syncSessionUrl(task.sessionId);
            }
            setFocusedTaskRequest((prev) => ({
              taskId: task.taskId,
              nonce: (prev?.nonce ?? 0) + 1,
            }));
          },
        });
      }
    }
  }, [markActiveSessionAsRead, tasksData]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.cascadeId === activeSessionId) ?? null,
    [sessions, activeSessionId],
  );

  const activeWorkspaceRoot = useMemo(() => {
    const raw =
      activeSession?.workspaceUri ||
      activeSession?.gitRootUri ||
      health?.allowedRoots?.[0] ||
      defaultSessionPath ||
      '';
    if (!raw) return '';
    return raw.replace(/^file:\/\//i, '').replace(/\/+$/, '');
  }, [activeSession?.workspaceUri, activeSession?.gitRootUri, health?.allowedRoots, defaultSessionPath]);

  useEffect(() => {
    setReviewBarDismissedSessionId(null);
    if (!activeWorkspaceRoot) {
      setGitDiffSummary(null);
      return;
    }
    const controller = new AbortController();
    void apiClient
      .getGitDiff({ root: activeWorkspaceRoot }, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setGitDiffSummary({
          isGitRepo: Boolean(res.isGitRepo),
          branch: res.branch || '',
          files: Array.isArray(res.files) ? res.files : [],
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setGitDiffSummary(null);
        }
      });
    return () => {
      controller.abort();
    };
  }, [activeWorkspaceRoot, activeSessionId, dockRefreshKey, gitSummaryNonce]);

  const effectiveStatus: SessionRunStatus =
    sessionDetail?.status || activeSession?.status || 'CASCADE_RUN_STATUS_IDLE';
  const isRunning = isRunningStatus(effectiveStatus);

  const lastSentMessage = useMemo(() => {
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const ev = events[i];
      if (ev.kind !== 'user') continue;
      const payload = (ev.payload || {}) as UserEventPayload;
      const raw =
        (typeof payload.userResponse === 'string' && payload.userResponse) ||
        (typeof payload.text === 'string' && payload.text) ||
        (Array.isArray(payload.items)
          ? payload.items
              .map((item) => (typeof item === 'string' ? item : item?.text || ''))
              .filter(Boolean)
              .join('\n')
          : '');
      if (raw.trim().length > 0) return raw;
    }
    return '';
  }, [events]);

  const handleSelectSession = useCallback(
    (cascadeId: string) => {
      setActiveSessionId(cascadeId);
      syncSessionUrl(cascadeId);
      setBannerError(null);
      markActiveSessionAsRead(cascadeId);
    },
    [markActiveSessionAsRead],
  );

  const handleToggleIncludeInternal = useCallback(
    (next: boolean) => {
      includeInternalRef.current = next;
      setIncludeInternal(next);
      void Promise.all([refreshSessions(next), refreshProjects()]);
    },
    [refreshProjects, refreshSessions],
  );

  const handleCreateSession = useCallback(
    async (opts?: {
      projectId?: string | null;
      groupId?: string | null;
      targetScope?: 'worktree' | 'repo' | 'group';
      workspaceUri?: string;
      worktreePath?: string;
      standalone?: boolean;
    }) => {
      setCreatingSession(true);
      setBannerError(null);
      try {
        const payload: CreateSessionRequest = {};
        if (opts?.projectId !== undefined) {
          payload.projectId = opts.projectId;
        }
        if (opts?.groupId) {
          payload.groupId = opts.groupId;
        }
        if (opts?.targetScope) {
          payload.targetScope = opts.targetScope;
        }
        if (opts?.standalone !== undefined) {
          payload.standalone = opts.standalone;
        }
        if (opts?.worktreePath) {
          payload.worktreePath = opts.worktreePath;
        }
        if (opts?.workspaceUri) {
          payload.workspaceUri = opts.workspaceUri;
        } else if (opts?.worktreePath) {
          payload.workspaceUri = `file://${opts.worktreePath}`;
        } else if (opts?.projectId) {
          const matchedProject = projectsRef.current.find((p) => p.id === opts.projectId);
          if (matchedProject?.rootPath) {
            payload.workspaceUri = `file://${matchedProject.rootPath}`;
          }
        } else if (!opts?.standalone && !opts?.groupId) {
          const workspaceRoot = health?.allowedRoots?.[0];
          if (workspaceRoot) {
            payload.workspaceUri = `file://${workspaceRoot}`;
          }
        }
        const created = await apiClient.createSession(payload);
        const optimistic = buildOptimisticSession(
          created,
          projectsRef.current,
          payload.workspaceUri,
          opts?.projectId,
          opts?.worktreePath,
          opts?.groupId,
        );
        recentCreatedSessionsRef.current.set(created.cascadeId, {
          session: optimistic,
          expiresAt: Date.now() + RECENT_SESSION_TTL_MS,
        });
        setSessions((prev) => [
          optimistic,
          ...prev.filter((s) => s.cascadeId !== created.cascadeId),
        ]);
        eventsSessionIdRef.current = created.cascadeId;
        setEvents([]);
        setSessionDetail(null);
        setDetailError(null);
        activeSessionIdRef.current = created.cascadeId;
        setActiveSessionId(created.cascadeId);
        syncSessionUrl(created.cascadeId);
        setCreatingSession(false);
        setComposerFocusNonce((n) => n + 1);
        void Promise.all([refreshSessions(), refreshProjects()]);
      } catch (err) {
        setBannerError(formatErrorMessage(err, t('errors.createSessionFailed'), t));
      } finally {
        setCreatingSession(false);
      }
    },
    [health?.allowedRoots, refreshProjects, refreshSessions, t],
  );

  const showSidebarToast = useCallback(
    (message: string, opts?: { actionLabel?: string; onAction?: () => void; durationMs?: number }) => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      const id = Date.now();
      setSidebarToast({
        id,
        message,
        actionLabel: opts?.actionLabel,
        onAction: opts?.onAction,
      });
      const duration = opts?.durationMs ?? 4500;
      toastTimerRef.current = window.setTimeout(() => {
        setSidebarToast((prev) => (prev?.id === id ? null : prev));
        toastTimerRef.current = null;
      }, duration);
    },
    [],
  );

  const handleDraggingChange = useCallback(
    (dragging: boolean) => {
      isDraggingRef.current = dragging;
      if (!dragging && pendingOrgPatchRef.current) {
        pendingOrgPatchRef.current = false;
        void Promise.all([refreshProjects(), refreshSessions()]);
      }
    },
    [refreshProjects, refreshSessions],
  );

  const handleViewModeChange = useCallback(
    (mode: 'active' | 'archived') => {
      setSidebarViewMode(mode);
      if (mode === 'archived') {
        void refreshArchivedSessions();
      }
    },
    [refreshArchivedSessions],
  );

  const handleSidebarSearchChange = useCallback(
    (query: string) => {
      if (query.trim() && archivedCount > 0 && archivedSessions.length === 0) {
        void refreshArchivedSessions();
      }
    },
    [archivedCount, archivedSessions.length, refreshArchivedSessions],
  );

  const handlePinSession = useCallback(
    async (cascadeId: string, pinned: boolean) => {
      setBannerError(null);
      const prevSessions = sessionsRef.current;
      setSessions((prev) =>
        prev.map((s) =>
          s.cascadeId === cascadeId
            ? {
                ...s,
                pinned,
                pinnedAt: pinned ? new Date().toISOString() : null,
              }
            : s,
        ),
      );
      try {
        const res =
          typeof apiClient.toggleOrgPin === 'function'
            ? await apiClient.toggleOrgPin({ type: 'session', id: cascadeId, pinned })
            : await apiClient.pinSession(cascadeId, pinned);
        setSessions((prev) =>
          prev.map((s) =>
            s.cascadeId === cascadeId
              ? {
                  ...s,
                  pinned,
                  pinnedAt: res.pinnedAt ?? (pinned ? new Date().toISOString() : null),
                }
              : s,
          ),
        );
        await Promise.all([refreshSessions(), refreshProjects()]);
      } catch (err) {
        setSessions(prevSessions);
        setBannerError(formatErrorMessage(err, t('errors.sessionsFailed'), t));
      }
    },
    [refreshProjects, refreshSessions, t],
  );

  const handlePinProject = useCallback(
    async (project: ProjectItem, pinned: boolean) => {
      setBannerError(null);
      const prevProjects = projectsRef.current;
      setProjects((prev) =>
        prev.map((p) =>
          p.id === project.id
            ? { ...p, pinned, pinnedAt: pinned ? new Date().toISOString() : null }
            : p,
        ),
      );
      try {
        if (typeof apiClient.toggleOrgPin === 'function') {
          await apiClient.toggleOrgPin({
            type: 'project',
            id: project.id,
            pinned,
            rootPath: project.rootPath,
            projectName: project.name,
          });
        }
        await refreshProjects();
      } catch (err) {
        setProjects(prevProjects);
        setBannerError(formatErrorMessage(err, t('dockErr.requestFailed'), t));
      }
    },
    [refreshProjects, t],
  );

  const handlePinGroup = useCallback(
    async (group: ProjectGroup, pinned: boolean) => {
      setBannerError(null);
      const prevGroups = projectGroupsRef.current;
      setProjectGroups((prev) =>
        prev.map((g) =>
          g.id === group.id
            ? { ...g, pinned, pinnedAt: pinned ? new Date().toISOString() : null }
            : g,
        ),
      );
      try {
        if (typeof apiClient.toggleOrgPin === 'function') {
          await apiClient.toggleOrgPin({ type: 'group', id: group.id, pinned });
        }
        await refreshProjects();
      } catch (err) {
        setProjectGroups(prevGroups);
        setBannerError(formatErrorMessage(err, t('dockErr.requestFailed'), t));
      }
    },
    [refreshProjects, t],
  );

  const handleReorderOrg = useCallback(
    async (req: OrgReorderRequest) => {
      if (typeof apiClient.reorderOrg !== 'function') return;
      setBannerError(null);
      const prevProjects = projectsRef.current;
      const prevGroups = projectGroupsRef.current;
      const prevGroupOrder = groupOrder;
      const prevProjectOrder = projectOrder;
      const prevSessionOrder = sessionOrder;

      if (req.targetType === 'group') {
        setGroupOrder((prev) => ({
          pinned: prev?.pinned ?? [],
          normal: prev?.normal ?? [],
          [req.zone]: req.orderedIds,
        }));
      } else if (req.targetType === 'project') {
        const cid = req.containerId || '__ungrouped__';
        if (req.movedProject) {
          const toGid = req.movedProject.toGroupId ?? null;
          setProjects((prev) =>
            prev.map((p) =>
              p.id === req.movedProject!.projectId ? { ...p, groupId: toGid } : p,
            ),
          );
        }
        setProjectOrder((prev) => ({
          ...(prev || {}),
          [cid]: {
            pinned: prev?.[cid]?.pinned ?? [],
            normal: prev?.[cid]?.normal ?? [],
            [req.zone]: req.orderedIds,
          },
        }));
      } else if (req.targetType === 'session') {
        const cid = req.containerId || '__standalone__';
        setSessionOrder((prev) => {
          const next = { ...(prev || {}) };
          if (cid === '__pinned__') {
            next.__pinned__ = req.orderedIds;
          } else {
            const curZone = next[cid] && !Array.isArray(next[cid]) ? (next[cid] as ZoneOrder) : undefined;
            next[cid] = {
              pinned: curZone?.pinned ?? [],
              normal: curZone?.normal ?? [],
              [req.zone]: req.orderedIds,
            };
          }
          return next;
        });
      }

      try {
        await apiClient.reorderOrg(req);
        await Promise.all([refreshProjects(), refreshSessions()]);
      } catch (err) {
        setProjects(prevProjects);
        setProjectGroups(prevGroups);
        setGroupOrder(prevGroupOrder);
        setProjectOrder(prevProjectOrder);
        setSessionOrder(prevSessionOrder);
        setBannerError(formatErrorMessage(err, t('dockErr.requestFailed'), t));
      }
    },
    [groupOrder, projectOrder, refreshProjects, refreshSessions, sessionOrder, t],
  );

  const handleArchiveSession = useCallback(
    async (session: SessionSummary, archived: boolean) => {
      if (typeof apiClient.archiveSession !== 'function') return;
      setBannerError(null);
      const prevSessions = sessionsRef.current;
      const prevArchived = archivedSessions;
      const prevActiveId = activeSessionIdRef.current;
      const prevCount = archivedCount;

      if (archived) {
        const nextActiveId = resolveNextActiveSessionId(
          prevSessions,
          session.cascadeId,
          prevActiveId,
        );
        setSessions((prev) => prev.filter((s) => s.cascadeId !== session.cascadeId));
        setArchivedSessions((prev) => [
          { ...session, archived: true, pinned: false, archivedAt: new Date().toISOString() },
          ...prev.filter((s) => s.cascadeId !== session.cascadeId),
        ]);
        setArchivedCount((c) => c + 1);
        if (nextActiveId !== prevActiveId) {
          setActiveSessionId(nextActiveId);
          syncSessionUrl(nextActiveId);
        }
      } else {
        setArchivedSessions((prev) => prev.filter((s) => s.cascadeId !== session.cascadeId));
        setArchivedCount((c) => Math.max(0, c - 1));
      }

      try {
        const archRes = await apiClient.archiveSession(session.cascadeId, {
          archived,
          stepCount: session.stepCount,
          isRunning: isRunningStatus(session.status),
          projectId: session.projectId ?? null,
          projectName: session.projectName ?? null,
          titleSnapshot: session.title,
        });
        if (archRes?.alreadyRemovedOnHost) {
          setSessions((prev) => prev.filter((s) => s.cascadeId !== session.cascadeId));
          setArchivedSessions((prev) => prev.filter((s) => s.cascadeId !== session.cascadeId));
        }
        await Promise.all([refreshSessions(), refreshProjects()]);
        if (
          sidebarViewModeRef.current === 'archived' ||
          archivedSessionsRef.current.length > 0 ||
          !archived
        ) {
          await refreshArchivedSessions();
        }
        if (archived && !archRes?.alreadyRemovedOnHost) {
          showSidebarToast(t('sidebarOrg.archivedToast'), {
            actionLabel: t('sidebarOrg.undo'),
            durationMs: 5000,
            onAction: () => {
              setSidebarToast(null);
              void handleArchiveSession(session, false);
            },
          });
        }
      } catch (err) {
        setSessions(prevSessions);
        setArchivedSessions(prevArchived);
        setArchivedCount(prevCount);
        setActiveSessionId(prevActiveId);
        syncSessionUrl(prevActiveId);
        setBannerError(formatErrorMessage(err, t('errors.sessionsFailed'), t));
      }
    },
    [
      archivedCount,
      archivedSessions,
      refreshArchivedSessions,
      refreshProjects,
      refreshSessions,
      showSidebarToast,
      t,
    ],
  );

  const handleRequestDeleteSession = useCallback((session: SessionSummary) => {
    setDeleteModalState({ session, stage: 'confirm', submitting: false });
  }, []);

  const handleConfirmDeleteSession = useCallback(
    async (mode: 'auto' | 'local_hide') => {
      const current = deleteModalState;
      if (!current || current.submitting || typeof apiClient.deleteSession !== 'function') return;
      const target = current.session;
      setDeleteModalState({ ...current, submitting: true });

      const prevSessions = sessionsRef.current;
      const prevArchived = archivedSessions;
      const prevActiveId = activeSessionIdRef.current;
      const prevCount = archivedCount;

      try {
        const res = await apiClient.deleteSession(target.cascadeId, mode);
        const nextActiveId = resolveNextActiveSessionId(
          prevSessions,
          target.cascadeId,
          prevActiveId,
        );
        setSessions((prev) => prev.filter((s) => s.cascadeId !== target.cascadeId));
        setArchivedSessions((prev) => prev.filter((s) => s.cascadeId !== target.cascadeId));
        if (target.archived) {
          setArchivedCount((c) => Math.max(0, c - 1));
        }
        if (nextActiveId !== prevActiveId) {
          setActiveSessionId(nextActiveId);
          syncSessionUrl(nextActiveId);
        }
        setDeleteModalState(null);
        showSidebarToast(
          res.deletionMode === 'local_tombstone'
            ? t('sidebarOrg.deletedLocalToast')
            : t('sidebarOrg.deletedHostToast'),
        );
        await Promise.all([refreshSessions(), refreshProjects()]);
        if (sidebarViewModeRef.current === 'archived' || archivedSessionsRef.current.length > 0) {
          await refreshArchivedSessions();
        }
      } catch (err) {
        const payload = err instanceof ApiError ? (err.payload as Record<string, unknown> | undefined) : undefined;
        if (
          mode === 'auto' &&
          err instanceof ApiError &&
          (err.code === 'HOST_DELETE_UNAVAILABLE' || payload?.canFallbackLocalHide === true)
        ) {
          const reasonCode =
            typeof payload?.reasonCode === 'string' ? payload.reasonCode : 'RPC_OFFLINE';
          setDeleteModalState({
            session: target,
            stage: 'fallback',
            reasonCode,
            submitting: false,
          });
          return;
        }
        setSessions(prevSessions);
        setArchivedSessions(prevArchived);
        setArchivedCount(prevCount);
        setActiveSessionId(prevActiveId);
        syncSessionUrl(prevActiveId);
        setDeleteModalState(null);
        setBannerError(formatErrorMessage(err, t('errors.sessionsFailed'), t));
      }
    },
    [
      archivedCount,
      archivedSessions,
      deleteModalState,
      refreshProjects,
      refreshSessions,
      showSidebarToast,
      t,
    ],
  );

  const handleRenameSession = useCallback(
    async (session: SessionSummary, nextTitle: string) => {
      const clean = nextTitle.trim();
      if (!clean || clean.length > 200 || typeof apiClient.renameSession !== 'function') return;
      setBannerError(null);
      const prevSessions = sessionsRef.current;
      const prevArchived = archivedSessionsRef.current;
      setSessions((prev) =>
        prev.map((s) =>
          s.cascadeId === session.cascadeId
            ? { ...s, title: clean, hasTitle: true, titleSource: 'title' }
            : s,
        ),
      );
      setArchivedSessions((prev) =>
        prev.map((s) =>
          s.cascadeId === session.cascadeId
            ? { ...s, title: clean, hasTitle: true, titleSource: 'title' }
            : s,
        ),
      );
      try {
        await apiClient.renameSession(session.cascadeId, clean);
        await refreshSessions();
        if (sidebarViewModeRef.current === 'archived' || archivedSessionsRef.current.length > 0) {
          await refreshArchivedSessions();
        }
      } catch (err) {
        setSessions(prevSessions);
        setArchivedSessions(prevArchived);
        setBannerError(formatErrorMessage(err, t('errors.sessionsFailed'), t));
      }
    },
    [refreshArchivedSessions, refreshSessions, t],
  );

  const handleForkSession = useCallback(
    async (
      session: SessionSummary,
      target: 'FORK_TARGET_CURRENT_WORKSPACE' | 'FORK_TARGET_NEW_WORKTREE',
    ) => {
      if (typeof apiClient.forkSession !== 'function') return;
      setBannerError(null);
      try {
        const res = await apiClient.forkSession(session.cascadeId, { target });
        await refreshSessions();
        if (target === 'FORK_TARGET_NEW_WORKTREE') {
          await refreshProjects();
        }
        if (res?.cascadeId) {
          setActiveSessionId(res.cascadeId);
        }
      } catch (err) {
        setBannerError(formatErrorMessage(err, t('errors.sessionsFailed'), t));
      }
    },
    [refreshProjects, refreshSessions, t],
  );

  const handleToggleSessionUnread = useCallback(
    async (session: SessionSummary, nextUnread: boolean) => {
      if (!nextUnread) {
        markActiveSessionAsRead(session.cascadeId, session.stepCount, true);
        return;
      }
      if (typeof apiClient.markSessionRead !== 'function') return;
      setBannerError(null);
      const prevSessions = sessionsRef.current;
      setSessions((prev) =>
        prev.map((s) => (s.cascadeId === session.cascadeId ? { ...s, unread: true } : s)),
      );
      try {
        await apiClient.markSessionRead(session.cascadeId, {
          lastReadStepCount: session.stepCount,
          unread: true,
        });
      } catch (err) {
        setSessions(prevSessions);
        setBannerError(formatErrorMessage(err, t('errors.sessionsFailed'), t));
      }
    },
    [markActiveSessionAsRead, t],
  );

  const handleCreateLocalProjectFromModal = useCallback(
    async (payload: CreateProjectRequest): Promise<ProjectItem | null> => {
      const res = await apiClient.createProject(payload);
      return res.project || null;
    },
    [],
  );

  const handleProjectCreatedFromModal = useCallback(
    (project: ProjectItem) => {
      setNewProjectModalOpen(false);
      setSidebarViewMode('active');
      setSelectedProjectFilter('all');
      void Promise.all([refreshProjects(), refreshHealth(), refreshSessions()]);
      showSidebarToast(t('newProject.createdToast', { name: project.name }), {
        actionLabel: t('newProject.createdNewSession'),
        durationMs: 6000,
        onAction: () => {
          setSidebarToast(null);
          void handleCreateSession({
            projectId: project.id,
            workspaceUri: project.rootPath ? `file://${project.rootPath}` : undefined,
          });
        },
      });
    },
    [handleCreateSession, refreshHealth, refreshProjects, refreshSessions, showSidebarToast, t],
  );

  const handleAssignSessionProject = useCallback(
    async (cascadeId: string, projectId: string | null) => {
      setBannerError(null);
      try {
        await apiClient.assignSessionProject(cascadeId, projectId);
        await Promise.all([refreshSessions(), refreshProjects()]);
      } catch (err) {
        setBannerError(formatErrorMessage(err, t('errors.sessionsFailed'), t));
      }
    },
    [refreshProjects, refreshSessions, t],
  );

  const handleCreateProject = useCallback(
    async (payload: CreateProjectRequest) => {
      setBannerError(null);
      try {
        await apiClient.createProject(payload);
        await Promise.all([refreshProjects(), refreshHealth(), refreshSessions()]);
      } catch (err) {
        setBannerError(formatErrorMessage(err, t('dockErr.requestFailed'), t));
      }
    },
    [refreshHealth, refreshProjects, refreshSessions, t],
  );

  const handleUpdateProject = useCallback(
    async (id: string, patch: UpdateProjectRequest) => {
      setBannerError(null);
      try {
        await apiClient.updateProject(id, patch);
        await Promise.all([refreshProjects(), refreshSessions()]);
      } catch (err) {
        setBannerError(formatErrorMessage(err, t('dockErr.requestFailed'), t));
      }
    },
    [refreshProjects, refreshSessions, t],
  );

  const handleDeleteProject = useCallback(
    async (id: string) => {
      setBannerError(null);
      try {
        await apiClient.deleteProject(id);
        setSelectedProjectFilter((prev) => (prev === id ? 'all' : prev));
        await Promise.all([refreshProjects(), refreshSessions(), refreshHealth()]);
      } catch (err) {
        setBannerError(formatErrorMessage(err, t('dockErr.requestFailed'), t));
      }
    },
    [refreshHealth, refreshProjects, refreshSessions, t],
  );

  const handleCreateGroup = useCallback(
    async (name: string, icon?: string | null) => {
      setBannerError(null);
      try {
        await apiClient.createProjectGroup(name, icon);
        await refreshProjects();
      } catch (err) {
        setBannerError(formatErrorMessage(err, t('dockErr.requestFailed'), t));
      }
    },
    [refreshProjects, t],
  );

  const handleUpdateGroup = useCallback(
    async (id: string, patch: { name?: string; collapsed?: boolean; icon?: string | null }) => {
      setBannerError(null);
      try {
        await apiClient.updateProjectGroup(id, patch);
        await refreshProjects();
      } catch (err) {
        setBannerError(formatErrorMessage(err, t('dockErr.requestFailed'), t));
      }
    },
    [refreshProjects, t],
  );

  const handleToggleGroupCollapsed = useCallback(
    async (id: string, collapsed: boolean) => {
      setProjectGroups((prev) =>
        prev.map((g) => (g.id === id ? { ...g, collapsed } : g)),
      );
      try {
        await apiClient.updateProjectGroup(id, { collapsed });
        await refreshProjects();
      } catch (err) {
        setBannerError(formatErrorMessage(err, t('dockErr.requestFailed'), t));
        await refreshProjects();
      }
    },
    [refreshProjects, t],
  );

  const handleRenameGroup = useCallback(
    async (id: string, name: string) => {
      setBannerError(null);
      try {
        await apiClient.updateProjectGroup(id, { name });
        await refreshProjects();
      } catch (err) {
        setBannerError(formatErrorMessage(err, t('dockErr.requestFailed'), t));
      }
    },
    [refreshProjects, t],
  );

  const handleDeleteGroup = useCallback(
    async (id: string) => {
      setBannerError(null);
      try {
        await apiClient.deleteProjectGroup(id);
        await refreshProjects();
      } catch (err) {
        setBannerError(formatErrorMessage(err, t('dockErr.requestFailed'), t));
      }
    },
    [refreshProjects, t],
  );

  const handleToggleNodeCollapsed = useCallback(
    async (nodeType: 'group' | 'project' | 'worktree', id: string, collapsed: boolean) => {
      if (nodeType === 'group') {
        setProjectGroups((prev) => prev.map((g) => (g.id === id ? { ...g, collapsed } : g)));
      } else {
        setCollapsedNodes((prev) => {
          const bucket = nodeType === 'project' ? 'projects' : 'worktrees';
          const nextBucket = { ...prev[bucket] };
          if (collapsed) {
            nextBucket[id] = true;
          } else {
            delete nextBucket[id];
          }
          return { ...prev, [bucket]: nextBucket };
        });
      }
      try {
        if (typeof apiClient.setOrgNodeCollapsed === 'function') {
          const res = await apiClient.setOrgNodeCollapsed({ nodeType, id, collapsed });
          if (typeof res.revision === 'number') setOrgRevision(res.revision);
          if (res.collapsedNodes) setCollapsedNodes(res.collapsedNodes);
        } else if (nodeType === 'group') {
          await apiClient.updateProjectGroup(id, { collapsed });
        }
        await refreshProjects();
      } catch (err) {
        setBannerError(formatErrorMessage(err, t('dockErr.requestFailed'), t));
        await refreshProjects();
      }
    },
    [refreshProjects, t],
  );

  const handleRefreshWorktrees = useCallback(async () => {
    try {
      if (typeof apiClient.getSessionOrg === 'function') {
        const org = await apiClient.getSessionOrg({ refreshWorktrees: true });
        if (Array.isArray(org.projects)) setProjects(org.projects);
        if (Array.isArray(org.groups)) setProjectGroups(org.groups);
        if (typeof org.revision === 'number') setOrgRevision(org.revision);
        if (org.collapsedNodes) setCollapsedNodes(org.collapsedNodes);
      } else {
        await refreshProjects();
      }
    } catch {
      await refreshProjects();
    }
  }, [refreshProjects]);

  const handleMutateWorktree = useCallback(
    async (req: GitWorktreeMutationRequest): Promise<GitWorktreesResponse | void> => {
      setBannerError(null);
      try {
        const res = await apiClient.gitWorktree(req);
        if (req.action === 'add') {
          showSidebarToast(t('worktree.createdToast', { branch: req.branch || req.path || '' }));
        } else if (req.action === 'remove') {
          showSidebarToast(t('worktree.removedToast', { path: req.path || '' }));
        } else if (req.action === 'prune') {
          showSidebarToast(t('worktree.prunedToast'));
        }
        await Promise.all([handleRefreshWorktrees(), refreshSessions()]);
        return res;
      } catch (err) {
        const msg = formatErrorMessage(err, t('dockErr.requestFailed'), t);
        showSidebarToast(msg);
        throw err;
      }
    },
    [handleRefreshWorktrees, refreshSessions, showSidebarToast, t],
  );

  const handleOpenWorktreeTerminal = useCallback((worktreePath: string) => {
    setRightbarOpen(true);
    setDockTab('terminal');
    setRequestedDockRoot((prev) => ({ root: worktreePath, nonce: (prev?.nonce ?? 0) + 1 }));
    setDockWorkspaceRoot(worktreePath);
  }, []);

  const handleOpenWorktreeDiff = useCallback((worktreePath: string) => {
    setRightbarOpen(true);
    setDockTab('diff');
    setRequestedDockRoot((prev) => ({ root: worktreePath, nonce: (prev?.nonce ?? 0) + 1 }));
    setDockWorkspaceRoot(worktreePath);
  }, []);

  const handleResolveApproval = useCallback(
    async (approvalId: string, decision: 'approved' | 'rejected', reason?: string) => {
      const res = await apiClient.resolveApproval(approvalId, { decision, reason });
      if (res.record) {
        const updated = res.record;
        setApprovals((prev) => {
          const idx = prev.findIndex((item) => item.approvalId === updated.approvalId);
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = updated;
            return next;
          }
          return [updated, ...prev];
        });
      }
      if (res.alreadyResolved) {
        setAlreadyResolvedApprovalIds((prev) => new Set([...prev, approvalId]));
      }
    },
    [],
  );

  const canRespondApprovals =
    !webAccessStatus ||
    webAccessStatus.channel === 'loopback' ||
    webAccessStatus.permissionLevel === 'L2';

  const pendingApprovalCount = useMemo(
    () => approvals.filter((item) => item.status === 'pending').length,
    [approvals],
  );

  const sessionApprovals = useMemo(() => {
    const activeWtNorm = (activeWorkspaceRoot || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    return approvals.filter((item) => {
      if (activeSessionId && item.sessionId === activeSessionId) return true;
      if (!item.sessionId && item.worktreePath && activeWtNorm) {
        const itemWtNorm = item.worktreePath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
        return itemWtNorm === activeWtNorm;
      }
      return false;
    });
  }, [approvals, activeSessionId, activeWorkspaceRoot]);

  const handleAuthorizeRoot = useCallback(
    async (root: string) => {
      await apiClient.authorizeWorkspaceRoot(root);
      await refreshHealth();
    },
    [refreshHealth],
  );

  const handleSendMessage = useCallback(
    async (
      text: string,
      modelId?: string,
      thinkingLevel?: string | null,
      attachments?: ComposerAttachment[],
    ) => {
      setSending(true);
      setBannerError(null);
      let targetSessionId = activeSessionId;
      let clientTempId: string | null = null;
      let prevSessionStatus: SessionRunStatus = 'CASCADE_RUN_STATUS_IDLE';
      let prevDetailStatus: SessionRunStatus | undefined;
      let prevRunning = prevRunningRef.current;

      const safeAttachments = Array.isArray(attachments) ? attachments : [];
      const imagePayloads = safeAttachments
        .filter((a) => a.kind === 'image' && Boolean(a.dataUrl))
        .map((a) => ({
          mimeType: a.mimeType || 'image/png',
          dataUrl: a.dataUrl,
          name: a.name,
        }));
      const filePayloads = safeAttachments
        .filter((a) => a.kind === 'file' && typeof a.textContent === 'string')
        .map((a) => ({
          name: a.name,
          text: `[Attachment: ${a.name}]\n${a.textContent || ''}`,
        }));
      const optimisticDisplayText =
        text ||
        (safeAttachments.length > 0
          ? safeAttachments.map((a) => `[${a.kind === 'image' ? 'Image' : 'File'}: ${a.name}]`).join(' ')
          : '');

      try {
        let createdNewSession = false;
        if (!targetSessionId) {
          const workspaceRoot = health?.allowedRoots?.[0];
          const workspaceUri = workspaceRoot ? `file://${workspaceRoot}` : undefined;
          const created = await apiClient.createSession(
            workspaceUri ? { workspaceUri } : {},
          );
          targetSessionId = created.cascadeId;
          createdNewSession = true;
          const optimistic = buildOptimisticSession(
            created,
            projectsRef.current,
            workspaceUri,
          );
          recentCreatedSessionsRef.current.set(created.cascadeId, {
            session: optimistic,
            expiresAt: Date.now() + RECENT_SESSION_TTL_MS,
          });
          setSessions((prev) => [
            optimistic,
            ...prev.filter((s) => s.cascadeId !== created.cascadeId),
          ]);
          eventsSessionIdRef.current = targetSessionId;
          setEvents([]);
          setSessionDetail(null);
          setDetailError(null);
          activeSessionIdRef.current = targetSessionId;
          setActiveSessionId(targetSessionId);
          syncSessionUrl(targetSessionId);
          void Promise.all([refreshSessions(), refreshProjects()]);
        }

        const existingSession = sessionsRef.current.find(
          (s) => s.cascadeId === targetSessionId,
        );
        prevSessionStatus = existingSession?.status ?? 'CASCADE_RUN_STATUS_IDLE';
        prevDetailStatus =
          sessionDetailRef.current?.cascadeId === targetSessionId
            ? sessionDetailRef.current.status
            : undefined;
        prevRunning = prevRunningRef.current;

        const sessionCurrentlyRunning =
          isRunningStatus(prevSessionStatus) ||
          isRunningStatus(prevDetailStatus) ||
          (activeSessionIdRef.current === targetSessionId && prevRunning);
        const expectQueued =
          !createdNewSession &&
          dispatchMode === 'queue' &&
          (sessionCurrentlyRunning || sessionQueueRef.current.length > 0);

        if (!expectQueued) {
          const nextOptSeq = ++optimisticSeqRef.current;
          clientTempId = `opt_${Date.now()}_${nextOptSeq}`;
          const optimisticEvent: SessionEvent<UserEventPayload> = {
            seq: -nextOptSeq,
            kind: 'user',
            status: 'pending',
            rawType: 'CORTEX_STEP_TYPE_USER_INPUT',
            payload: {
              text: optimisticDisplayText,
              userResponse: optimisticDisplayText,
              items: [{ text: optimisticDisplayText }],
              clientTempId,
              optimistic: true,
            },
          };
          optimisticEventsRef.current.set(clientTempId, {
            sessionId: targetSessionId,
            event: optimisticEvent,
          });

          if (activeSessionIdRef.current === targetSessionId) {
            const sameSession = !createdNewSession && eventsSessionIdRef.current === targetSessionId;
            eventsSessionIdRef.current = targetSessionId;
            setEvents((prev) => mergeEventsBySeq(sameSession ? prev : [], [optimisticEvent]));
            prevRunningRef.current = true;
          }
          setSessionDetail((prev) =>
            prev && prev.cascadeId === targetSessionId
              ? { ...prev, status: 'CASCADE_RUN_STATUS_RUNNING' }
              : prev,
          );
          setSessions((prev) =>
            prev.map((s) =>
              s.cascadeId === targetSessionId
                ? {
                    ...s,
                    status: 'CASCADE_RUN_STATUS_RUNNING',
                    lastModifiedTime: new Date().toISOString(),
                  }
                : s,
            ),
          );
        }

        const effectiveThinkingLevel =
          thinkingLevel !== undefined ? thinkingLevel : selectedThinkingLevel;
        const sendRes = await apiClient.sendMessage(targetSessionId, {
          text,
          modelId: modelId || selectedModelId || undefined,
          thinkingLevel: effectiveThinkingLevel ?? undefined,
          dispatchMode,
          ...(imagePayloads.length > 0 ? { images: imagePayloads } : {}),
          ...(filePayloads.length > 0 ? { attachments: filePayloads } : {}),
        });

        if (sendRes?.queued) {
          if (clientTempId) {
            const tempIdToRemove = clientTempId;
            optimisticEventsRef.current.delete(tempIdToRemove);
            setEvents((prev) =>
              prev.filter(
                (ev) =>
                  (ev.payload as UserEventPayload | undefined)?.clientTempId !== tempIdToRemove,
              ),
            );
            if (activeSessionIdRef.current === targetSessionId) {
              prevRunningRef.current = prevRunning;
            }
          }
          if (activeSessionIdRef.current === targetSessionId) {
            if (Array.isArray(sendRes.queue)) {
              setSessionQueue(sendRes.queue);
            } else if (sendRes.item) {
              setSessionQueue((prev) => [
                ...prev.filter((q) => q.id !== sendRes.item!.id),
                sendRes.item!,
              ]);
            }
          }
        }
      } catch (err) {
        if (targetSessionId && clientTempId) {
          const failedTempId = clientTempId;
          const rollbackSessionId = targetSessionId;
          optimisticEventsRef.current.delete(failedTempId);
          setEvents((prev) =>
            prev.filter(
              (ev) => (ev.payload as UserEventPayload | undefined)?.clientTempId !== failedTempId,
            ),
          );
          if (activeSessionIdRef.current === rollbackSessionId) {
            prevRunningRef.current = prevRunning;
          }
          setSessionDetail((prev) =>
            prev && prev.cascadeId === rollbackSessionId
              ? { ...prev, status: prevDetailStatus ?? prevSessionStatus }
              : prev,
          );
          setSessions((prev) =>
            prev.map((s) =>
              s.cascadeId === rollbackSessionId ? { ...s, status: prevSessionStatus } : s,
            ),
          );
        }
        setBannerError(formatErrorMessage(err, t('errors.sendMessageFailed'), t));
        throw err;
      } finally {
        setSending(false);
      }
    },
    [
      activeSessionId,
      health?.allowedRoots,
      refreshProjects,
      refreshSessions,
      selectedModelId,
      selectedThinkingLevel,
      dispatchMode,
      t,
    ],
  );

  useEffect(() => {
    const pluginMode = composerState?.settings?.dispatchMode;
    if (pluginMode === 'queue' || pluginMode === 'steer') {
      setDispatchMode(pluginMode);
    }
  }, [composerState?.settings?.dispatchMode]);

  const handleSteerQueuedMessage = useCallback(
    async (queueId: string) => {
      const targetId = activeSessionIdRef.current;
      if (!targetId || !queueId) return;
      setBusyQueueIds((prev) => ({ ...prev, [queueId]: true }));
      setBannerError(null);
      try {
        const res = await apiClient.steerQueuedMessage(targetId, queueId);
        if (activeSessionIdRef.current === targetId && Array.isArray(res?.queue)) {
          setSessionQueue(res.queue);
        }
      } catch (err) {
        setBannerError(formatErrorMessage(err, t('errors.sendMessageFailed'), t));
      } finally {
        setBusyQueueIds((prev) => {
          const next = { ...prev };
          delete next[queueId];
          return next;
        });
      }
    },
    [t],
  );

  const handleRemoveQueuedMessage = useCallback(
    async (queueId: string) => {
      const targetId = activeSessionIdRef.current;
      if (!targetId || !queueId) return;
      setBusyQueueIds((prev) => ({ ...prev, [queueId]: true }));
      try {
        const res = await apiClient.removeQueuedMessage(targetId, queueId);
        if (activeSessionIdRef.current === targetId && Array.isArray(res?.queue)) {
          setSessionQueue(res.queue);
        }
      } catch (err) {
        setBannerError(formatErrorMessage(err, t('errors.sendMessageFailed'), t));
      } finally {
        setBusyQueueIds((prev) => {
          const next = { ...prev };
          delete next[queueId];
          return next;
        });
      }
    },
    [t],
  );

  const handleEditQueuedMessage = useCallback(
    async (item: QueuedMessage) => {
      const targetId = activeSessionIdRef.current;
      if (!targetId || !item?.id) return;
      await handleRemoveQueuedMessage(item.id);
      if (item.text) {
        setComposerDraftPatch((prev) => ({
          text: item.text,
          nonce: (prev?.nonce ?? 0) + 1,
        }));
      }
      setComposerFocusNonce((n) => n + 1);
    },
    [handleRemoveQueuedMessage],
  );

  const handleSendQueuedToSideChat = useCallback(
    async (item: QueuedMessage) => {
      if (!item?.id || !item.text?.trim()) return;
      await handleRemoveQueuedMessage(item.id);
      setRightbarOpen(true);
      setDockTab('sideChat');
      setSideChatPromptRequest((prev) => ({
        id: (prev?.id ?? 0) + 1,
        text: item.text.trim(),
      }));
    },
    [handleRemoveQueuedMessage],
  );

  const handleCancelSession = useCallback(async () => {
    if (!activeSessionId) return;
    setCanceling(true);
    setBannerError(null);
    try {
      await apiClient.cancelSession(activeSessionId);
    } catch (err) {
      setBannerError(formatErrorMessage(err, t('errors.cancelSessionFailed'), t));
    } finally {
      setCanceling(false);
    }
  }, [activeSessionId, t]);

  const handleSelectModel = useCallback((nextId: string) => {
    setSelectedModelId(nextId);
    writeStoredModelId(nextId);
  }, []);

  const handleSelectThinkingLevel = useCallback((nextLevel: string | null) => {
    setSelectedThinkingLevel(nextLevel);
    writeStoredThinkingLevel(nextLevel);
  }, []);

  const handleRunCompact = useCallback(() => {
    if (sending || creatingSession) return;
    void handleSendMessage('/compact');
  }, [creatingSession, handleSendMessage, sending]);

  const handleOpenAdmin = useCallback((tab: HostAdminTab = 'plugins', selectedPluginId?: string) => {
    setAdminSelectedPluginId(selectedPluginId ?? null);
    setAdminTab(tab);
    setAdminOpen(true);
  }, []);

  const handleInsertFromSideChat = useCallback((text: string) => {
    setComposerDraftPatch((prev) => ({ text, nonce: (prev?.nonce ?? 0) + 1 }));
  }, []);

  const handlePluginsChanged = useCallback(() => {
    void refreshHealth();
    void refreshTopbar();
    void refreshRemoteStatus();
    void apiClient
      .getComposerState()
      .then((res) => setComposerState(res))
      .catch(() => {});
    void apiClient
      .getHostLocale()
      .then((res) => syncHostLocale(res.locale, res.supportedLanguages))
      .catch(() => {});
    void refreshPet();
    void apiClient
      .getPluginSettings('agy-daddy.web')
      .then((res) => {
        if (res?.values) applyWebPluginSettings(res.values);
      })
      .catch(() => {});
  }, [applyWebPluginSettings, refreshHealth, refreshPet, refreshRemoteStatus, refreshTopbar, syncHostLocale]);

  const handleCommandExecuted = useCallback(() => {
    void refreshTopbar();
    void refreshRemoteStatus();
    void refreshHealth();
  }, [refreshHealth, refreshRemoteStatus, refreshTopbar]);

  const handleInspectFile = useCallback((filePath: string) => {
    setRightbarOpen(true);
    setDockTab('files');
    if (filePath) {
      setFocusedFilePath((prev) => ({ path: filePath, nonce: (prev?.nonce ?? 0) + 1 }));
    }
  }, []);

  const handleReviewDiff = useCallback((filePath?: string) => {
    setRightbarOpen(true);
    setDockTab('diff');
    if (filePath) {
      setFocusedDiffFile((prev) => ({ path: filePath, nonce: (prev?.nonce ?? 0) + 1 }));
    }
  }, []);

  const sessionEditedFiles = useMemo(() => collectSessionEditedFiles(events), [events]);

  const reviewFilesSummary = useMemo(() => {
    if (gitDiffSummary?.isGitRepo && gitDiffSummary.files.length > 0) {
      let additions = 0;
      let deletions = 0;
      const items = gitDiffSummary.files.map((f) => {
        additions += f.additions || 0;
        deletions += f.deletions || 0;
        const parts = f.path.split('/').filter(Boolean);
        return {
          path: f.path,
          basename: parts.length > 0 ? parts[parts.length - 1] : f.path,
          additions: f.additions || 0,
          deletions: f.deletions || 0,
        };
      });
      return {
        source: 'git' as const,
        count: items.length,
        additions,
        deletions,
        files: items,
      };
    }
    if (sessionEditedFiles.length > 0) {
      let additions = 0;
      let deletions = 0;
      for (const f of sessionEditedFiles) {
        additions += f.additions;
        deletions += f.deletions;
      }
      return {
        source: 'session' as const,
        count: sessionEditedFiles.length,
        additions,
        deletions,
        files: sessionEditedFiles,
      };
    }
    return null;
  }, [gitDiffSummary, sessionEditedFiles]);

  const showReviewBar =
    Boolean(reviewFilesSummary && reviewFilesSummary.count > 0) &&
    reviewBarDismissedSessionId !== (activeSessionId || '__none__');

  const workspaceChip = formatWorkspaceChip(activeSession);
  const headerTitle = formatSessionTitle(activeSession, t);
  const activeModelLabel = useMemo(
    () => resolveModelDisplayLabel(selectedModelId, models, modelTree),
    [selectedModelId, models, modelTree],
  );
  const contextUsagePct = useMemo(() => extractContextUsagePct(topbarPanels), [topbarPanels]);

  const handleOptimizePrompt = useCallback(async (text: string): Promise<string | null> => {
    try {
      const res = await apiClient.optimizePrompt(text);
      return typeof res.optimized === 'string' && res.optimized.trim() ? res.optimized : null;
    } catch {
      return null;
    }
  }, []);

  const handleExportMarkdown = useCallback(async () => {
    const targetId = activeSessionId || 'session';
    setExportingMarkdown(true);
    try {
      let markdown = '';
      let filename = `${targetId}.md`;
      try {
        const res = await apiClient.exportSessionMarkdown(targetId, headerTitle, events);
        markdown = res.markdown || '';
        if (res.filename) filename = res.filename;
      } catch {
        markdown = serializeEventsToMarkdown(headerTitle, events);
      }
      if (!markdown) {
        markdown = serializeEventsToMarkdown(headerTitle, events);
      }
      if (typeof document !== 'undefined' && typeof URL !== 'undefined') {
        const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
        const href = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = href;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(href);
      }
    } finally {
      setExportingMarkdown(false);
    }
  }, [activeSessionId, events, headerTitle]);

  const handleExportHtml = useCallback(() => {
    const targetId = activeSessionId || 'session';
    const html = serializeEventsToHtml(headerTitle, events, {
      sessionId: activeSessionId,
      modelName: activeModelLabel,
      expandThinking: thinkingExpandOverride === true,
    });
    if (typeof document !== 'undefined' && typeof URL !== 'undefined') {
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const href = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = href;
      link.download = `${targetId}.html`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(href);
    }
  }, [activeModelLabel, activeSessionId, events, headerTitle, thinkingExpandOverride]);

  const handleJumpToEventSeq = useCallback((seq: number) => {
    setScrollToSeqState((prev) => ({ seq, nonce: prev.nonce + 1 }));
  }, []);

  const effectiveContextDisplayLocation: ContextDisplayLocation =
    contextLocationOverride ??
    (topbarPanels?.context?.settings?.displayLocation === 'composer' ? 'composer' : 'topbar');
  const effectiveContextShowSpeed =
    contextShowSpeedOverride ?? Boolean(topbarPanels?.context?.settings?.showSpeed);

  return (
    <>
      <ThreeColumnShell
        rightbarOpen={rightbarOpen}
        onRightbarOpenChange={setRightbarOpen}
        onOpenSettings={() => handleOpenAdmin('plugins')}
        topbar={
          <div className={styles.topbarWrap}>
            <TopbarCapsules
              panels={topbarPanels}
              loading={topbarLoading}
              connectionStatus={connectionStatus}
              rpcConnected={Boolean(health?.rpcConnected)}
              hubOrigin={health?.hubOrigin ?? null}
              remoteStatus={remoteStatus}
              remoteLoading={remoteLoading}
              webAccessStatus={webAccessStatus}
              activeSessionId={activeSessionId}
              sessionTitle={headerTitle}
              sessionRunning={isRunning}
              workspaceName={workspaceChip}
              branchName={activeSession?.branchName || null}
              diffCount={reviewFilesSummary?.count ?? 0}
              contextDisplayLocation={effectiveContextDisplayLocation}
              tasksData={tasksData}
              tasksLoading={tasksLoading}
              activeProjectPath={activeWorkspaceRoot || null}
              activeProjectName={workspaceChip || null}
              taskFilters={taskFilters}
              onTaskFiltersChange={handleTaskFiltersChange}
              onRefreshTasks={() => void refreshTasks()}
              onStopTask={handleStopTask}
              onSelectTaskSession={(sid) => handleSelectSession(sid)}
              focusedTaskRequest={focusedTaskRequest}
              openPopoverRequest={openTopbarPopoverReq}
              quotaAlerts={quotaAlerts}
              onDismissQuotaAlert={(alertId) => {
                setQuotaAlerts((prev) => prev.filter((item) => item.id !== alertId));
                void apiClient.dismissQuotaAlert?.(alertId).catch(() => {});
              }}
              onRefreshSession={
                activeSessionId ? () => void loadSessionDetail(activeSessionId) : undefined
              }
              onOpenDiffReview={() => handleReviewDiff()}
              pendingApprovalCount={pendingApprovalCount}
              onOpenApprovals={() => setApprovalDrawerOpen(true)}
              onPluginsChanged={handlePluginsChanged}
              onRefreshTopbar={() => void refreshTopbar()}
              onRefreshRemote={() => void refreshRemoteStatus()}
              onRefreshWebAccess={() => void refreshWebAccessStatus()}
              onRunCompact={handleRunCompact}
              onOpenHostAdmin={handleOpenAdmin}
              onOpenPlugins={() => handleOpenAdmin('plugins')}
              onOpenCommandPalette={() => handleOpenAdmin('commands')}
              onOpenDoctor={() => handleOpenAdmin('doctor')}
            />
          </div>
        }
        sidebar={
          <SessionSidebar
            sessions={sessions}
            activeSessionId={activeSessionId}
            onSelectSession={handleSelectSession}
            onCreateSession={(opts) => void handleCreateSession(opts)}
            loading={sessionsLoading}
            creating={creatingSession}
            onSearchQueryChange={handleSidebarSearchChange}
            projects={projects}
            projectGroups={projectGroups}
            selectedProjectFilter={selectedProjectFilter}
            onSelectProjectFilter={setSelectedProjectFilter}
            defaultSessionPath={defaultSessionPath || health?.defaultSessionPath}
            hiddenInternalCount={hiddenInternalCount}
            includeInternal={includeInternal}
            onToggleIncludeInternal={handleToggleIncludeInternal}
            permissionLevel={webAccessStatus?.permissionLevel || 'L2'}
            channel={webAccessStatus?.channel || 'loopback'}
            orgRevision={orgRevision}
            collapsedNodes={collapsedNodes}
            activeWorkspaceRoot={dockWorkspaceRoot || undefined}
            groupOrder={groupOrder}
            projectOrder={projectOrder}
            sessionOrder={sessionOrder}
            archivedCount={archivedCount}
            archivedSessions={archivedSessions}
            loadingArchived={loadingArchived}
            viewMode={sidebarViewMode}
            autoSortByLatestReply={autoSortByLatestReply}
            onViewModeChange={handleViewModeChange}
            onPinSession={handlePinSession}
            onPinProject={handlePinProject}
            onPinGroup={handlePinGroup}
            onAssignSessionProject={handleAssignSessionProject}
            onArchiveSession={handleArchiveSession}
            onRequestDeleteSession={handleRequestDeleteSession}
            onReorderOrg={handleReorderOrg}
            onToggleNodeCollapsed={handleToggleNodeCollapsed}
            onRefreshWorktrees={handleRefreshWorktrees}
            onMutateWorktree={handleMutateWorktree}
            onOpenWorktreeTerminal={handleOpenWorktreeTerminal}
            onOpenWorktreeDiff={handleOpenWorktreeDiff}
            onOpenNewProjectModal={() => setNewProjectModalOpen(true)}
            onDraggingChange={handleDraggingChange}
            onCreateProject={handleCreateProject}
            onUpdateProject={handleUpdateProject}
            onDeleteProject={handleDeleteProject}
            onCreateGroup={handleCreateGroup}
            onToggleGroupCollapsed={handleToggleGroupCollapsed}
            onRenameGroup={handleRenameGroup}
            onUpdateGroup={handleUpdateGroup}
            onDeleteGroup={handleDeleteGroup}
            onMarkSessionRead={(cid) => markActiveSessionAsRead(cid, undefined, true)}
            onToggleSessionUnread={handleToggleSessionUnread}
            onRenameSession={handleRenameSession}
            onForkSession={handleForkSession}
            onLoadArchivedSessions={() => void refreshArchivedSessions()}
            worktreeSessions={worktreeSessions}
            approvals={approvals}
          />
        }
        sidebarCollapsedContent={
          <div className={styles.collapsedRail}>
            <button
              type="button"
              className={`${styles.railBtn} ${styles.railBtnPrimary}`}
              onClick={() =>
                void handleCreateSession(
                  selectedProjectFilter !== 'all' && selectedProjectFilter !== '__none__'
                    ? { projectId: selectedProjectFilter }
                    : { standalone: true },
                )
              }
              disabled={creatingSession}
              title={t('sidebar.newSession')}
              aria-label={t('sidebar.newSession')}
            >
              +
            </button>
          </div>
        }
        center={
          <div className={styles.centerColumn}>
            {bannerError && (
              <div className={styles.errorBanner} role="alert">
                <span>{bannerError}</span>
                <button
                  type="button"
                  className={styles.dismissBtn}
                  onClick={() => setBannerError(null)}
                >
                  {t('common.close')}
                </button>
              </div>
            )}

            {enableNotifications &&
              isNotificationSupported() &&
              notificationPermission === 'default' &&
              !notificationPromptDismissed && (
                <div
                  className={styles.notificationBanner}
                  role="status"
                  data-testid="notification-permission-banner"
                >
                  <span>{t('notifications.permissionPromptTitle')}</span>
                  <div className={styles.notificationBannerActions}>
                    <button
                      type="button"
                      className={styles.notificationGrantBtn}
                      data-testid="notification-grant-btn"
                      onClick={() => {
                        void requestNotificationPermission().then((perm) => {
                          setNotificationPermission(perm);
                        });
                      }}
                    >
                      {t('notifications.permissionGrantBtn')}
                    </button>
                    <button
                      type="button"
                      className={styles.dismissBtn}
                      aria-label={t('common.close')}
                      onClick={() => setNotificationPromptDismissed(true)}
                    >
                      ×
                    </button>
                  </div>
                </div>
              )}

            <div className={styles.streamRegion}>
              {sessionsLoading && sessions.length === 0 && !activeSessionId ? (
                <div className={styles.initialLoadingStage} role="status" aria-live="polite" data-testid="web-initial-loading">
                  <div className={styles.initialLoadingRow}>
                    <span className={styles.initialLoadingSpinner} aria-hidden="true" />
                    <span>{t('sidebar.loading')}</span>
                  </div>
                  <div className={styles.initialSkeletonCard}>
                    <div className={styles.initialSkeletonLine} style={{ width: '38%' }} />
                    <div className={styles.initialSkeletonLine} style={{ width: '88%' }} />
                    <div className={styles.initialSkeletonLine} style={{ width: '72%' }} />
                  </div>
                  <div className={styles.initialSkeletonCard}>
                    <div className={styles.initialSkeletonLine} style={{ width: '48%' }} />
                    <div className={styles.initialSkeletonLine} style={{ width: '82%' }} />
                  </div>
                </div>
              ) : bootstrapError && sessions.length === 0 && !activeSessionId && !authLocked && !pinLocked ? (
                <div className={styles.initialErrorStage} role="alert" data-testid="web-initial-error">
                  <div className={styles.initialErrorCard}>
                    <div className={styles.initialErrorMsg}>{bootstrapError}</div>
                    <button
                      type="button"
                      className={styles.initialRetryBtn}
                      data-testid="web-initial-retry"
                      onClick={() => {
                        setBannerError(null);
                        setBootstrapError(null);
                        setBootstrapNonce((n) => n + 1);
                      }}
                    >
                      {t('common.retry')}
                    </button>
                  </div>
                </div>
              ) : (
                <SessionStream
                  events={events}
                  sessionId={activeSessionId}
                  loading={detailLoading}
                  error={detailError}
                  approvals={sessionApprovals}
                  canRespondApprovals={canRespondApprovals}
                  permissionLevel={webAccessStatus?.permissionLevel || 'L2'}
                  alreadyResolvedApprovalIds={alreadyResolvedApprovalIds}
                  onResolveApproval={handleResolveApproval}
                  onViewApprovalDiff={handleOpenWorktreeDiff}
                  emptyTitle={
                    activeSessionId ? t('session.emptyTitleNoSteps') : t('session.emptyTitleNoSession')
                  }
                  emptyDescription={
                    activeSessionId ? t('session.emptyDescNoSteps') : t('session.emptyDescNoSession')
                  }
                  onRetry={activeSessionId ? () => void loadSessionDetail(activeSessionId) : undefined}
                  onInspectFile={handleInspectFile}
                  onReviewDiff={handleReviewDiff}
                  onApproveStep={
                    activeSessionId
                      ? async (seq, decision, payload) => {
                          const trajId =
                            sessionDetailRef.current?.cascadeId === activeSessionId
                              ? sessionDetailRef.current?.trajectoryId || undefined
                              : undefined;
                          await apiClient.approveStep(activeSessionId, seq, {
                            decision,
                            payload: trajId ? { ...(payload || {}), trajectoryId: trajId } : payload,
                          });
                          void loadSessionDetail(activeSessionId);
                        }
                      : undefined
                  }
                  onAnswerQuestion={
                    activeSessionId
                      ? async (seq, answers, payload) => {
                          const trajId =
                            sessionDetailRef.current?.cascadeId === activeSessionId
                              ? sessionDetailRef.current?.trajectoryId || undefined
                              : undefined;
                          await apiClient.answerQuestion(activeSessionId, seq, {
                            answers,
                            payload: trajId ? { ...(payload || {}), trajectoryId: trajId } : payload,
                          });
                          void loadSessionDetail(activeSessionId);
                        }
                      : undefined
                  }
                  scrollContainerRef={streamScrollRef}
                  thinkingExpandOverride={thinkingExpandOverride}
                  searchQuery={chatSearchState?.open ? chatSearchState.query : undefined}
                  searchRegex={chatSearchState?.regex ?? false}
                  searchCaseSensitive={chatSearchState?.caseSensitive ?? false}
                  activeSearchMatchSeq={chatSearchState?.open ? chatSearchState.activeMatchSeq : null}
                  scrollToSeq={scrollToSeqState.nonce > 0 ? scrollToSeqState.seq : null}
                  scrollToSeqNonce={scrollToSeqState.nonce}
                />
              )}
              <ChatNavDock
                events={events}
                sessionId={activeSessionId}
                sessionTitle={headerTitle}
                modelName={activeModelLabel}
                scrollContainerRef={streamScrollRef}
                thinkingExpandOverride={thinkingExpandOverride}
                onThinkingExpandChange={setThinkingExpandOverride}
                onSearchStateChange={setChatSearchState}
                onJumpToEventSeq={handleJumpToEventSeq}
                onExportMarkdown={handleExportMarkdown}
                onExportHtml={handleExportHtml}
                exporting={exportingMarkdown}
              />
            </div>

            {showReviewBar && reviewFilesSummary && (
              <div className={styles.reviewStrip} data-testid="change-review-bar">
                <div className={styles.reviewStripLeft}>
                  <span className={styles.reviewBadge}>
                    {reviewFilesSummary.source === 'git'
                      ? t('review.barTitle', { count: reviewFilesSummary.count })
                      : t('review.sessionEdits', { count: reviewFilesSummary.count })}
                  </span>
                  {(reviewFilesSummary.additions > 0 || reviewFilesSummary.deletions > 0) && (
                    <span className={styles.reviewStats}>
                      <span className={styles.diffAddText}>+{reviewFilesSummary.additions}</span>
                      <span className={styles.diffDelText}>-{reviewFilesSummary.deletions}</span>
                    </span>
                  )}
                  <div className={styles.reviewFileChips}>
                    {reviewFilesSummary.files.slice(0, 3).map((file) => (
                      <button
                        key={file.path}
                        type="button"
                        className={styles.reviewFileChip}
                        title={file.path}
                        onClick={() => handleReviewDiff(file.path)}
                      >
                        {file.basename}
                      </button>
                    ))}
                  </div>
                </div>
                <div className={styles.reviewStripRight}>
                  <button
                    type="button"
                    className={styles.reviewOpenBtn}
                    onClick={() => handleReviewDiff()}
                    data-testid="change-review-open-btn"
                  >
                    {t('review.openDiff')}
                  </button>
                  <button
                    type="button"
                    className={styles.reviewDismissBtn}
                    onClick={() => setReviewBarDismissedSessionId(activeSessionId || '__none__')}
                    aria-label={t('review.dismiss')}
                    title={t('review.dismiss')}
                  >
                    ×
                  </button>
                </div>
              </div>
            )}

            <div className={styles.composerRegion}>
              {sessionQueue.length > 0 && (
                <div
                  className={styles.queueTray}
                  aria-label={t('queue.title', { count: sessionQueue.length })}
                  data-testid="web-queue-list"
                >
                  <div className={styles.queueTrayHeader}>
                    <span className={styles.queueTrayTitle}>
                      {t('queue.title', { count: sessionQueue.length })}
                    </span>
                  </div>
                  <div className={styles.queueTrayItems}>
                    {sessionQueue.map((item, idx) => {
                      const isBusy = Boolean(busyQueueIds[item.id]) || item.status === 'sending';
                      return (
                        <div
                          key={item.id}
                          className={`${styles.queueItem} ${
                            item.status === 'failed' ? styles.queueItemFailed : ''
                          }`}
                          data-testid={`web-queued-msg-${item.id}`}
                        >
                          <span className={styles.queueItemIndex}>#{idx + 1}</span>
                          <span className={styles.queueItemText} title={item.text}>
                            {item.text}
                          </span>
                          {item.status === 'sending' && (
                            <span className={styles.queueItemStatus}>{t('queue.sending')}</span>
                          )}
                          {item.status === 'failed' && (
                            <span className={styles.queueItemStatusError}>
                              {item.error || t('queue.failed')}
                            </span>
                          )}
                          <div className={styles.queueItemActions}>
                            <button
                              type="button"
                              className={styles.queueActionPrimary}
                              disabled={isBusy}
                              onClick={() => void handleSteerQueuedMessage(item.id)}
                              data-testid={`web-queue-steer-${item.id}`}
                            >
                              {t('queue.sendNow')}
                            </button>
                            <button
                              type="button"
                              className={styles.queueActionBtn}
                              disabled={isBusy || !item.text?.trim()}
                              onClick={() => void handleSendQueuedToSideChat(item)}
                              data-testid={`web-queue-sidechat-${item.id}`}
                            >
                              {t('queue.sendToSideChat')}
                            </button>
                            <button
                              type="button"
                              className={styles.queueActionBtn}
                              disabled={isBusy}
                              onClick={() => void handleEditQueuedMessage(item)}
                              data-testid={`web-queue-edit-${item.id}`}
                            >
                              {t('queue.edit')}
                            </button>
                            <button
                              type="button"
                              className={styles.queueActionBtn}
                              disabled={isBusy}
                              onClick={() => void handleRemoveQueuedMessage(item.id)}
                              data-testid={`web-queue-remove-${item.id}`}
                            >
                              {t('queue.remove')}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
              <Composer
                models={models}
                modelTree={modelTree}
                selectedModelId={selectedModelId}
                onSelectModel={handleSelectModel}
                selectedThinkingLevel={selectedThinkingLevel}
                onSelectThinkingLevel={handleSelectThinkingLevel}
                dispatchMode={dispatchMode}
                onSend={handleSendMessage}
                onCancel={() => void handleCancelSession()}
                isRunning={isRunning}
                sendDisabled={creatingSession}
                focusNonce={composerFocusNonce}
                sending={sending}
                canceling={canceling}
                composerState={composerState}
                contextUsagePct={contextUsagePct}
                contextPanel={topbarPanels?.context ?? null}
                contextDisplayLocation={effectiveContextDisplayLocation}
                contextShowSpeed={effectiveContextShowSpeed}
                onRefreshContext={() => void refreshTopbar()}
                onRunCompact={handleRunCompact}
                externalDraftPatch={composerDraftPatch}
                sessionKey={activeSessionId}
                lastSentMessage={lastSentMessage}
                onOptimizePrompt={handleOptimizePrompt}
                onExportMarkdown={handleExportMarkdown}
                exportingMarkdown={exportingMarkdown}
              />
            </div>
          </div>
        }
        rightbar={
          <Suspense fallback={<div className={styles.dockSkeleton} aria-hidden="true" />}>
            <LazyRightDock
              activeSessionId={activeSessionId}
              activeSession={activeSession}
              allowedRoots={health?.allowedRoots}
              projects={projects}
              defaultWorkspaceRoot={health?.defaultSessionPath || defaultSessionPath || undefined}
              requestedRoot={requestedDockRoot}
              onWorkspaceRootChange={setDockWorkspaceRoot}
              onAuthorizeRoot={handleAuthorizeRoot}
              activeTab={dockTab}
              onTabChange={setDockTab}
              refreshKey={dockRefreshKey}
              diffBadgeCount={reviewFilesSummary?.source === 'git' ? reviewFilesSummary.count : 0}
              focusedDiffFile={focusedDiffFile}
              focusedFilePath={focusedFilePath}
              channel={webAccessStatus?.channel || 'loopback'}
              permissionLevel={webAccessStatus?.permissionLevel || 'L2'}
              models={models}
              activeModelId={selectedModelId}
              onInsertToComposer={handleInsertFromSideChat}
              sideChatPromptRequest={sideChatPromptRequest}
              onGitMutated={() => setGitSummaryNonce((n) => n + 1)}
            />
          </Suspense>
        }
      />

      {adminOpen && (
        <Suspense fallback={null}>
          <LazyHostAdminModal
            open={adminOpen}
            activeTab={adminTab}
            initialSelectedPluginId={adminSelectedPluginId}
            updatesRevision={updatesRevision}
            onTabChange={setAdminTab}
            channel={webAccessStatus?.channel}
            permissionLevel={webAccessStatus?.permissionLevel}
            onClose={() => {
              setAdminOpen(false);
              setAdminSelectedPluginId(null);
              void refreshWebAccessStatus();
            }}
            onPluginsChanged={handlePluginsChanged}
            onWebSettingsUpdated={applyWebPluginSettings}
            onCommandExecuted={handleCommandExecuted}
          />
        </Suspense>
      )}

      <WriteConfirmModal
        challenge={confirmQueue[0]?.challenge ?? null}
        onConfirm={() => settleCurrentConfirm(true)}
        onCancel={() => settleCurrentConfirm(false)}
      />

      {newProjectModalOpen && (
        <Suspense fallback={null}>
          <LazyNewProjectModal
            open={newProjectModalOpen}
            groups={projectGroups}
            defaultSessionPath={
              /^(?:~(?:[\\/]|$)|\/|[A-Za-z]:[\\/])/.test(sidebarWorktreeBasePath)
                ? sidebarWorktreeBasePath
                : defaultSessionPath || health?.defaultSessionPath
            }
            canAdminWorkspace={
              !webAccessStatus?.channel ||
              webAccessStatus.channel === 'loopback' ||
              webAccessStatus.permissionLevel === 'L2'
            }
            latestJobEvent={latestProjectJob}
            onClose={() => setNewProjectModalOpen(false)}
            onCreateLocalProject={handleCreateLocalProjectFromModal}
            onProjectCreated={handleProjectCreatedFromModal}
          />
        </Suspense>
      )}

      {deleteModalState && (
        <div
          className={styles.modalBackdrop}
          onClick={(ev) => {
            if (ev.target === ev.currentTarget && !deleteModalState.submitting) {
              setDeleteModalState(null);
            }
          }}
        >
          <div
            className={styles.confirmDialog}
            role="dialog"
            aria-modal="true"
            data-testid="delete-session-modal"
          >
            <h3 className={styles.confirmTitle}>
              {deleteModalState.stage === 'fallback'
                ? t('sidebarOrg.deleteModalFallbackTitle')
                : t('sidebarOrg.deleteModalTitle')}
            </h3>
            <p className={styles.confirmDesc}>
              {deleteModalState.stage === 'fallback'
                ? t('sidebarOrg.deleteModalFallbackDesc', {
                    title: formatSessionTitle(deleteModalState.session, t),
                    reason: deleteModalState.reasonCode || 'RPC_OFFLINE',
                  })
                : t('sidebarOrg.deleteModalDesc', {
                    title: formatSessionTitle(deleteModalState.session, t),
                  })}
            </p>
            {deleteModalState.session.projectName && (
              <div className={styles.confirmMeta}>
                {t('sidebarOrg.deleteModalProject', {
                  name: deleteModalState.session.projectName,
                })}
              </div>
            )}
            <div className={styles.confirmFooter}>
              <button
                type="button"
                className={styles.confirmCancelBtn}
                disabled={deleteModalState.submitting}
                data-testid="delete-session-cancel"
                onClick={() => setDeleteModalState(null)}
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className={styles.confirmDangerBtn}
                disabled={deleteModalState.submitting}
                data-testid={
                  deleteModalState.stage === 'fallback'
                    ? 'delete-session-hide-local'
                    : 'delete-session-confirm'
                }
                onClick={() =>
                  void handleConfirmDeleteSession(
                    deleteModalState.stage === 'fallback' ? 'local_hide' : 'auto',
                  )
                }
              >
                {deleteModalState.stage === 'fallback'
                  ? t('sidebarOrg.deleteModalHideLocal')
                  : t('sidebarOrg.deleteModalConfirm')}
              </button>
            </div>
          </div>
        </div>
      )}

      {sidebarToast && (
        <div className={styles.toastStack} role="status" data-testid="sidebar-toast">
          <div className={styles.toastCard}>
            <span>{sidebarToast.message}</span>
            {sidebarToast.actionLabel && sidebarToast.onAction && (
              <button
                type="button"
                className={styles.toastActionBtn}
                data-testid="sidebar-toast-action"
                onClick={sidebarToast.onAction}
              >
                {sidebarToast.actionLabel}
              </button>
            )}
            <button
              type="button"
              className={styles.toastDismissBtn}
              aria-label={t('common.close')}
              onClick={() => setSidebarToast(null)}
            >
              ×
            </button>
          </div>
        </div>
      )}

      {authLocked && (
        <div
          className={styles.authUnlockOverlay}
          role="dialog"
          aria-modal="true"
          aria-labelledby="auth-unlock-title"
          data-testid="auth-unlock-card"
        >
          <form
            className={styles.authUnlockCard}
            onSubmit={(ev) => {
              ev.preventDefault();
              const trimmed = unlockToken.trim();
              if (!trimmed || unlockLoading || typeof apiClient.authenticateWithToken !== 'function') return;
              setUnlockLoading(true);
              setUnlockError(null);
              void apiClient
                .authenticateWithToken(trimmed)
                .then((res) => {
                  setAuthLocked(false);
                  setUnlockToken('');
                  setBannerError(null);
                  if (res?.pinRequired) {
                    setPinLocked(true);
                  } else {
                    setPinLocked(false);
                    setBootstrapNonce((n) => n + 1);
                  }
                })
                .catch(() => {
                  setUnlockError(t('authUnlock.invalid'));
                })
                .finally(() => {
                  setUnlockLoading(false);
                });
            }}
          >
            <div className={styles.authUnlockHeader}>
              <h2 id="auth-unlock-title" className={styles.authUnlockTitle}>
                {t('authUnlock.title')}
              </h2>
              <select
                className={styles.authUnlockLocaleSelect}
                value={locale}
                onChange={(ev) => setLocale(normalizeLocale(ev.target.value) || 'en')}
                aria-label={t('menu.language')}
                data-testid="auth-unlock-locale-select"
              >
                {supportedLanguages.map((lang) => (
                  <option key={lang.bcp47} value={lang.bcp47}>
                    {lang.nativeName}
                  </option>
                ))}
              </select>
            </div>
            <p className={styles.authUnlockDesc}>{t('authUnlock.description')}</p>
            <input
              type="password"
              className={styles.authUnlockInput}
              value={unlockToken}
              onChange={(ev) => setUnlockToken(ev.target.value)}
              placeholder={t('authUnlock.placeholder')}
              aria-label={t('authUnlock.placeholder')}
              autoFocus
              data-testid="auth-unlock-token-input"
            />
            {unlockError && (
              <div className={styles.authUnlockError} role="alert" data-testid="auth-unlock-error">
                {unlockError}
              </div>
            )}
            <button
              type="submit"
              className={styles.authUnlockSubmit}
              disabled={unlockLoading || !unlockToken.trim()}
              data-testid="auth-unlock-submit-btn"
            >
              {unlockLoading ? t('authUnlock.submitting') : t('authUnlock.submit')}
            </button>
          </form>
        </div>
      )}

      {!authLocked && pinLocked && (
        <div
          className={styles.authUnlockOverlay}
          role="dialog"
          aria-modal="true"
          aria-labelledby="pin-gate-title"
          data-testid="pin-gate-card"
        >
          <form
            className={styles.authUnlockCard}
            onSubmit={(ev) => {
              ev.preventDefault();
              const trimmed = pinInput.trim();
              if (!trimmed || pinLoading || typeof apiClient.verifyPin !== 'function') return;
              setPinLoading(true);
              setPinError(null);
              void apiClient
                .verifyPin(trimmed)
                .then(() => {
                  setPinLocked(false);
                  setPinInput('');
                  setPinError(null);
                  setBannerError(null);
                  setBootstrapNonce((n) => n + 1);
                })
                .catch((err) => {
                  const payload =
                    err instanceof ApiError
                      ? (err.payload as {
                          error?: string;
                          remainingAttempts?: number;
                          retryAfterSec?: number;
                          lockedUntilMs?: number;
                        } | undefined)
                      : undefined;
                  if (
                    (err instanceof ApiError && (err.status === 429 || err.code === 'PIN_RATE_LIMITED')) ||
                    payload?.error === 'PIN_RATE_LIMITED'
                  ) {
                    const sec =
                      typeof payload?.retryAfterSec === 'number' && payload.retryAfterSec > 0
                        ? payload.retryAfterSec
                        : payload?.lockedUntilMs
                          ? Math.max(1, Math.ceil((payload.lockedUntilMs - Date.now()) / 1000))
                          : 60;
                    setPinError(t('pinGate.rateLimited', { seconds: sec }));
                  } else if (
                    typeof payload?.remainingAttempts === 'number' &&
                    payload.remainingAttempts > 0
                  ) {
                    setPinError(
                      t('pinGate.invalidWithRemaining', { count: payload.remainingAttempts }),
                    );
                  } else if (
                    typeof payload?.lockedUntilMs === 'number' &&
                    payload.lockedUntilMs > Date.now()
                  ) {
                    const sec = Math.max(1, Math.ceil((payload.lockedUntilMs - Date.now()) / 1000));
                    setPinError(t('pinGate.rateLimited', { seconds: sec }));
                  } else {
                    setPinError(t('pinGate.invalid'));
                  }
                })
                .finally(() => {
                  setPinLoading(false);
                });
            }}
          >
            <div className={styles.authUnlockHeader}>
              <h2 id="pin-gate-title" className={styles.authUnlockTitle}>
                {t('pinGate.title')}
              </h2>
              <select
                className={styles.authUnlockLocaleSelect}
                value={locale}
                onChange={(ev) => setLocale(normalizeLocale(ev.target.value) || 'en')}
                aria-label={t('menu.language')}
                data-testid="pin-gate-locale-select"
              >
                {supportedLanguages.map((lang) => (
                  <option key={lang.bcp47} value={lang.bcp47}>
                    {lang.nativeName}
                  </option>
                ))}
              </select>
            </div>
            <p className={styles.authUnlockDesc}>{t('pinGate.description')}</p>
            <input
              type="password"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={8}
              className={styles.authUnlockInput}
              value={pinInput}
              onChange={(ev) => setPinInput(ev.target.value)}
              placeholder={t('pinGate.placeholder')}
              aria-label={t('pinGate.placeholder')}
              autoFocus
              data-testid="pin-gate-input"
            />
            {pinError && (
              <div className={styles.authUnlockError} role="alert" data-testid="pin-gate-error">
                {pinError}
              </div>
            )}
            <button
              type="submit"
              className={styles.authUnlockSubmit}
              disabled={pinLoading || !pinInput.trim()}
              data-testid="pin-gate-submit-btn"
            >
              {pinLoading ? t('pinGate.submitting') : t('pinGate.submit')}
            </button>
          </form>
        </div>
      )}
      {petData && (
        <Suspense fallback={null}>
          <LazyWebPetOverlay
            petData={petData}
            onSelectSession={handleSelectSession}
            onOpenQuota={() =>
              setOpenTopbarPopoverReq((prev) => ({
                key: 'quota',
                nonce: (prev?.nonce ?? 0) + 1,
              }))
            }
            onOpenSettings={() => handleOpenAdmin('plugins', 'agy-daddy.pet')}
            onRefreshPet={refreshPet}
          />
        </Suspense>
      )}
      <ApprovalCenterDrawer
        open={approvalDrawerOpen}
        approvals={approvals}
        canRespond={canRespondApprovals}
        permissionLevel={webAccessStatus?.permissionLevel || 'L2'}
        alreadyResolvedIds={alreadyResolvedApprovalIds}
        onClose={() => setApprovalDrawerOpen(false)}
        onResolve={handleResolveApproval}
        onJumpToSession={(sid, wtPath) => {
          if (sid) {
            handleSelectSession(sid);
          } else if (wtPath) {
            handleOpenWorktreeDiff(wtPath);
          }
        }}
        onViewDiff={handleOpenWorktreeDiff}
      />
    </>
  );
}

export default App;
