import { createTranslator, LOCALE_STORAGE_KEY, normalizeLocale } from '../i18n';
import type {
  ArchiveSessionRequest,
  ArchiveSessionResponse,
  ArtifactItem,
  ArchivedSessionMeta,
  BackgroundTaskDetailDto,
  BackgroundTasksListResponse,
  BootstrapResponse,
  CancelRemoteJobResponse,
  ChannelsListResponse,
  ChatMode,
  ComposerStateResponse,
  DeleteSessionResponse,
  DiagnosticsResponse,
  DispatchMode,
  FsTreeEntry,
  GetRemoteJobResponse,
  GitDiffResponse,
  GithubReposResponse,
  GitWorktreeInfo,
  HostApprovalPolicy,
  HostApprovalRecord,
  HostProject,
  LocaleResponse,
  OrchestratorMasterKey,
  OrchestratorThinkingMap,
  OrchestratorThinkingTier,
  OrgReorderRequest,
  OrgReorderResponse,
  PinKind,
  ProjectRemoteMeta,
  PtySessionInfo,
  QueuedMessage,
  RedeemTicketResponse,
  RemotePreflightResponse,
  SafeCommandsResponse,
  SessionDetail,
  SessionEvent,
  SessionGroup,
  SessionOrderMap,
  SessionOrgSnapshot,
  SessionPins,
  SessionSummary,
  StartRemoteJobRequest,
  StartRemoteJobResponse,
  StopBackgroundTaskResponse,
  SupportedLocale,
  SwitchTicketResponse,
  TelemetryPanels,
  WorkspaceBrowseResponse,
  WorkspaceMkdirResponse,
  ZoneOrder
} from '../types';
import { getClientId, getDeviceHint } from './token';

export interface ApiError extends Error {
  status?: number;
  code?: string;
  confirmHint?: string;
  reasonCode?: string;
  canFallbackLocalHide?: boolean;
  data?: Record<string, unknown>;
}

export interface ConfirmRequestInfo {
  hint: string;
  action?: string;
  confirmId?: string;
  expiresAt?: number;
}

export type ConfirmCallback = (info: ConfirmRequestInfo) => Promise<string>;

const API_ORIGIN_KEY = 'agy_remote_api_origin';

let tokenProvider: () => string = () => '';
let pinSessionProvider: () => string = () => '';
let pinRequiredCallback: () => void = () => {};
let confirmCallback: ConfirmCallback = async () => '';
let apiBaseOrigin = '';

try {
  if (typeof window !== 'undefined') {
    const saved = window.sessionStorage?.getItem(API_ORIGIN_KEY) || '';
    if (saved) apiBaseOrigin = saved.replace(/\/+$/, '');
  }
} catch {}

export function setApiBaseOrigin(origin: string): void {
  apiBaseOrigin = String(origin || '').trim().replace(/\/+$/, '');
  try {
    if (typeof window !== 'undefined') {
      if (apiBaseOrigin) window.sessionStorage?.setItem(API_ORIGIN_KEY, apiBaseOrigin);
      else window.sessionStorage?.removeItem(API_ORIGIN_KEY);
    }
  } catch {}
}

export function getApiBaseOrigin(): string {
  return apiBaseOrigin;
}

export function resolveApiUrl(path: string): string {
  if (!path.startsWith('/')) return path;
  if (!apiBaseOrigin) return path;
  try {
    if (typeof window !== 'undefined' && window.location?.origin === apiBaseOrigin) {
      return path;
    }
  } catch {}
  return `${apiBaseOrigin}${path}`;
}

export function configureApiClient(opts: {
  getToken: () => string;
  onConfirmRequired: ConfirmCallback;
  getPinSession?: () => string;
  onPinRequired?: () => void;
}): void {
  tokenProvider = opts.getToken;
  confirmCallback = opts.onConfirmRequired;
  pinSessionProvider = opts.getPinSession || (() => '');
  pinRequiredCallback = opts.onPinRequired || (() => {});
}

export function getPinSessionToken(): string {
  try {
    return String(pinSessionProvider() || '').trim();
  } catch {
    return '';
  }
}

function getDefaultConfirmHint(): string {
  const stored =
    typeof window !== 'undefined'
      ? normalizeLocale(window.localStorage?.getItem(LOCALE_STORAGE_KEY))
      : null;
  return createTranslator(stored || 'zh-CN')('store.l2ConfirmHint');
}

export async function ensureCloudflareWriteAuthorization(
  customHint?: string,
  action = '/ws/pty',
  target?: Record<string, unknown>
): Promise<{ credential: string; confirmId: string }> {
  const hint = (customHint && customHint.trim()) || getDefaultConfirmHint();
  try {
    const requested = await requestJson<{
      ok: boolean;
      confirmId?: string;
      action?: string;
      expiresAt?: number;
    }>('/api/v1/confirm/request', {
      method: 'POST',
      confirmable: false,
      body: JSON.stringify(target ? { action, target } : { action })
    });
    const confirmId = String(requested?.confirmId || '').trim();
    const credential = String(
      await confirmCallback({
        hint,
        action: requested?.action || action,
        confirmId: confirmId || undefined,
        expiresAt: requested?.expiresAt
      })
    ).trim();
    return { credential, confirmId };
  } catch {
    const credential = String(await confirmCallback({ hint, action })).trim();
    return { credential, confirmId: '' };
  }
}

export async function ensureCloudflareWriteAuthorized(
  customHint?: string,
  action = '/ws/pty',
  target?: Record<string, unknown>
): Promise<string> {
  const auth = await ensureCloudflareWriteAuthorization(customHint, action, target);
  return auth.credential;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

async function requestJson<T>(
  path: string,
  init: RequestInit & {
    confirmable?: boolean;
    skipAuth?: boolean;
    timeoutMs?: number;
    forceSameOrigin?: boolean;
    originOverride?: string;
    bearerToken?: string;
  } = {}
): Promise<T> {
  const explicitBearer = typeof init.bearerToken === 'string' ? init.bearerToken.trim() : '';
  const token = explicitBearer || (init.skipAuth ? '' : tokenProvider());
  const pinSession = init.skipAuth ? '' : getPinSessionToken();
  const headers = new Headers(init.headers || {});
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (pinSession) {
    headers.set('X-Agy-Pin-Session', pinSession);
  }
  headers.set('X-AG-Client-Id', getClientId());
  headers.set('X-AG-Device-Hint', getDeviceHint());
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const cleanOriginOverride = typeof init.originOverride === 'string'
    ? init.originOverride.trim().replace(/\/+$/, '')
    : '';
  const targetUrl = cleanOriginOverride
    ? (path.startsWith('/') ? `${cleanOriginOverride}${path}` : path)
    : (init.forceSameOrigin ? path : resolveApiUrl(path));
  const timeoutMs =
    typeof init.timeoutMs === 'number' && init.timeoutMs > 0
      ? init.timeoutMs
      : DEFAULT_REQUEST_TIMEOUT_MS;

  const doFetch = async (extraConfirm?: string, extraConfirmId?: string) => {
    const reqHeaders = new Headers(headers);
    if (extraConfirm) {
      reqHeaders.set('X-Agy-Confirm', extraConfirm);
    }
    if (extraConfirmId) {
      reqHeaders.set('X-Agy-Confirm-Id', extraConfirmId);
    }
    const {
      confirmable: _c,
      skipAuth: _s,
      timeoutMs: _t,
      forceSameOrigin: _f,
      originOverride: _o,
      bearerToken: _b,
      signal: callerSignal,
      ...fetchInit
    } = init;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timedOut = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const onCallerAbort = () => {
      controller?.abort();
    };
    if (callerSignal && controller) {
      if (callerSignal.aborted) {
        controller.abort();
      } else {
        callerSignal.addEventListener('abort', onCallerAbort, { once: true });
      }
    }
    if (controller && timeoutMs > 0) {
      timerId = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
    }
    try {
      const res = await fetch(targetUrl, {
        ...fetchInit,
        headers: reqHeaders,
        credentials: 'same-origin',
        cache: 'no-store',
        ...(controller ? { signal: controller.signal } : {})
      });
      const text = await res.text();
      let data: Record<string, unknown> = {};
      try {
        data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      } catch {
        data = {};
      }
      return { res, data };
    } catch (err) {
      if (timedOut) {
        const timeoutErr = new Error('REQUEST_TIMEOUT') as ApiError;
        timeoutErr.status = 408;
        timeoutErr.code = 'REQUEST_TIMEOUT';
        throw timeoutErr;
      }
      throw err;
    } finally {
      if (timerId !== null) clearTimeout(timerId);
      if (callerSignal) callerSignal.removeEventListener('abort', onCallerAbort);
    }
  };

  let { res, data } = await doFetch();

  if (
    res.status === 403 &&
    data.error === 'CONFIRMATION_REQUIRED' &&
    init.confirmable !== false
  ) {
    const hint =
      typeof data.confirmHint === 'string' && data.confirmHint
        ? data.confirmHint
        : getDefaultConfirmHint();
    const action = typeof data.action === 'string' && data.action ? data.action : undefined;
    const confirmId = typeof data.confirmId === 'string' && data.confirmId ? data.confirmId : undefined;
    const expiresAt =
      typeof data.expiresAt === 'number' && Number.isFinite(data.expiresAt)
        ? data.expiresAt
        : undefined;

    const credential = String(
      (await confirmCallback({ hint, action, confirmId, expiresAt })) || ''
    ).trim();

    if (credential) {
      ({ res, data } = await doFetch(credential, confirmId));
    }
  }

  if (!res.ok || data.ok === false) {
    if (res.status === 401 && data.error === 'PIN_REQUIRED') {
      try {
        pinRequiredCallback();
      } catch {}
    }
    const err = new Error(
      typeof data.message === 'string' && data.message
        ? data.message
        : typeof data.error === 'string'
          ? data.error
          : `HTTP_${res.status}`
    ) as ApiError;
    err.status = res.status;
    err.code = typeof data.error === 'string' ? data.error : `HTTP_${res.status}`;
    if (typeof data.confirmHint === 'string') {
      err.confirmHint = data.confirmHint;
    }
    if (typeof data.reasonCode === 'string') {
      err.reasonCode = data.reasonCode;
    }
    if (typeof data.canFallbackLocalHide === 'boolean') {
      err.canFallbackLocalHide = data.canFallbackLocalHide;
    }
    err.data = data;
    throw err;
  }

  return data as unknown as T;
}

export const api = {
  getPinStatus: () =>
    requestJson<{
      ok: boolean;
      pinRequired: boolean;
      pinVerified: boolean;
      lockedUntilMs?: number | null;
    }>('/api/v1/auth/pin-status'),

  verifyPin: (pin: string) =>
    requestJson<{
      ok: boolean;
      pinRequired: boolean;
      pinVerified: boolean;
      pinSessionToken?: string;
    }>('/api/v1/auth/verify-pin', {
      method: 'POST',
      body: JSON.stringify({ pin })
    }),

  bootstrap: () => requestJson<BootstrapResponse>('/api/v1/bootstrap'),

  snapshotFallback: () =>
    requestJson<{ ok?: boolean; panels?: TelemetryPanels; channel?: string }>('/api/snapshot'),

  listSessions: (opts?: { limit?: number; includeSubagents?: boolean; includeArchived?: boolean }) => {
    const params = new URLSearchParams();
    params.set('limit', String(opts?.limit ?? 200));
    if (opts?.includeSubagents) params.set('includeSubagents', 'true');
    if (opts?.includeArchived) params.set('includeArchived', 'true');
    const qs = params.toString();
    return requestJson<{
      ok: boolean;
      version?: number;
      revision?: number;
      rpcConnected?: boolean;
      offline?: boolean;
      sessions: SessionSummary[];
      groups?: SessionGroup[];
      projects?: HostProject[];
      collapsedNodes?: import('../types').CollapsedNodes;
      pins?: SessionPins;
      groupOrder?: ZoneOrder;
      projectOrder?: Record<string, ZoneOrder>;
      sessionOrder?: SessionOrderMap;
      worktreeTombstones?: Record<string, unknown>;
      archivedCount?: number;
      archivedSessions?: Record<string, ArchivedSessionMeta>;
      defaultSessionPath?: string;
    }>(`/api/v1/sessions${qs ? `?${qs}` : ''}`);
  },

  getSessionOrg: (includeArchived = false, refreshWorktrees = false) => {
    const params = new URLSearchParams();
    if (includeArchived) params.set('includeArchived', '1');
    if (refreshWorktrees) params.set('refreshWorktrees', '1');
    const qs = params.toString();
    return requestJson<SessionOrgSnapshot>(
      `/api/v1/sessions/org${qs ? `?${qs}` : ''}`
    );
  },

  setNodeCollapsed: (payload: {
    nodeType: 'group' | 'project' | 'worktree';
    id: string;
    collapsed: boolean;
  }) =>
    requestJson<{
      ok: boolean;
      nodeType: 'group' | 'project' | 'worktree';
      id: string;
      collapsed: boolean;
      collapsedNodes?: import('../types').CollapsedNodes;
      groups?: SessionGroup[];
      revision?: number;
    }>('/api/v1/sessions/org/collapse', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  assignSessionProject: (
    cascadeId: string,
    payload: { projectId: string | null; worktreeId?: string | null }
  ) =>
    requestJson<{
      ok: boolean;
      cascadeId: string;
      projectId: string | null;
      revision?: number;
    }>(`/api/v1/sessions/${encodeURIComponent(cascadeId)}/project`, {
      method: 'PATCH',
      body: JSON.stringify(payload)
    }),

  forkSession: (
    cascadeId: string,
    payload: {
      target?: 'FORK_TARGET_CURRENT_WORKSPACE' | 'FORK_TARGET_NEW_WORKTREE' | 'FORK_TARGET_NEW_WORKSPACE';
      forkAtStepIndex?: number;
    } = {}
  ) =>
    requestJson<{
      ok: boolean;
      sourceCascadeId: string;
      cascadeId: string;
      target: string;
      forkAtStepIndex: number;
    }>(`/api/v1/sessions/${encodeURIComponent(cascadeId)}/fork`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  toggleSessionPin: (payload: {
    type: PinKind;
    id: string;
    pinned?: boolean;
    workspaceUri?: string;
    rootPath?: string;
    projectName?: string;
  }) =>
    requestJson<{
      ok: boolean;
      type: PinKind;
      id: string;
      pinned: boolean;
      pinnedAt?: string | null;
      pins: SessionPins;
      revision?: number;
    }>('/api/v1/sessions/pin', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  mutateSessionGroups: (
    payload:
      | {
          action?: 'upsert';
          id?: string;
          name?: string;
          icon?: string | null;
          source?: string;
          collapsed?: boolean;
          projectIds?: string[];
          workspaceUris?: string[];
          sessionIds?: string[];
          order?: number;
        }
      | { action: 'delete'; id: string }
      | {
          action: 'assign';
          groupId: string | null;
          projectId?: string;
          sessionId?: string;
          workspaceUri?: string;
          rootPath?: string;
        }
  ) =>
    requestJson<{
      ok: boolean;
      groups: SessionGroup[];
      pins?: SessionPins;
      revision?: number;
    }>('/api/v1/sessions/groups', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  reorderOrg: (payload: OrgReorderRequest) =>
    requestJson<OrgReorderResponse>('/api/v1/sessions/org/reorder', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  archiveSession: (cascadeId: string, payload: ArchiveSessionRequest) =>
    requestJson<ArchiveSessionResponse>(
      `/api/v1/sessions/${encodeURIComponent(cascadeId)}/archive`,
      {
        method: 'POST',
        body: JSON.stringify(payload)
      }
    ),

  renameSession: (cascadeId: string, title: string) =>
    requestJson<{ ok: boolean; cascadeId: string; title: string }>(
      `/api/v1/sessions/${encodeURIComponent(cascadeId)}/rename`,
      {
        method: 'POST',
        body: JSON.stringify({ title })
      }
    ),

  markSessionRead: (
    cascadeId: string,
    payload: { lastReadStepCount?: number; lastReadAt?: string; unread?: boolean }
  ) =>
    requestJson<{ ok: boolean; cascadeId: string; unread?: boolean }>(
      `/api/v1/sessions/${encodeURIComponent(cascadeId)}/read`,
      {
        method: 'PUT',
        body: JSON.stringify(payload)
      }
    ),

  deleteSession: (cascadeId: string, mode: 'auto' | 'local_hide' = 'auto') =>
    requestJson<DeleteSessionResponse>(
      `/api/v1/sessions/${encodeURIComponent(cascadeId)}?mode=${encodeURIComponent(mode)}`,
      {
        method: 'DELETE'
      }
    ),

  createProject: (payload: {
    name: string;
    rootPath: string;
    groupId?: string | null;
    createDir?: boolean;
    source?: string;
    remote?: ProjectRemoteMeta | null;
    icon?: string | null;
  }) =>
    requestJson<{
      ok: boolean;
      project: HostProject;
      projects?: HostProject[];
      groups?: SessionGroup[];
      pins?: SessionPins;
      revision?: number;
      defaultSessionPath?: string;
    }>('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  updateProject: (
    id: string,
    patch: {
      name?: string;
      icon?: string | null;
      groupId?: string | null;
      pinned?: boolean;
      workspaceUri?: string;
      rootPath?: string;
    }
  ) =>
    requestJson<{
      ok: boolean;
      project: HostProject;
      revision?: number;
    }>(`/api/v1/projects/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    }),

  deleteProject: (id: string) =>
    requestJson<{ ok: boolean; id?: string; deleted?: boolean; revision?: number }>(
      `/api/v1/projects/${encodeURIComponent(id)}`,
      {
        method: 'DELETE'
      }
    ),

  browseWorkspace: (path?: string, showHidden = false, signal?: AbortSignal) => {
    const params = new URLSearchParams();
    if (path) params.set('path', path);
    if (showHidden) params.set('showHidden', '1');
    const qs = params.toString();
    return requestJson<WorkspaceBrowseResponse>(
      `/api/v1/workspace/browse${qs ? `?${qs}` : ''}`,
      { signal }
    );
  },

  mkdirWorkspace: (parentDir: string, name: string) =>
    requestJson<WorkspaceMkdirResponse>('/api/v1/workspace/mkdir', {
      method: 'POST',
      body: JSON.stringify({ parentDir, name })
    }),

  getRemotePreflight: (
    provider: 'all' | 'github' | 'gdrive' = 'all',
    signal?: AbortSignal
  ) =>
    requestJson<RemotePreflightResponse>(
      `/api/v1/workspace/remote-preflight?provider=${encodeURIComponent(provider)}`,
      { signal }
    ),

  listGithubRepos: (owner?: string, limit = 30, signal?: AbortSignal) => {
    const params = new URLSearchParams();
    if (owner) params.set('owner', owner);
    params.set('limit', String(limit));
    return requestJson<GithubReposResponse>(
      `/api/v1/workspace/github-repos?${params.toString()}`,
      { signal }
    );
  },

  startRemoteProjectJob: (payload: StartRemoteJobRequest) =>
    requestJson<StartRemoteJobResponse>('/api/v1/projects/remote-jobs', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  getRemoteProjectJob: (jobId: string, signal?: AbortSignal) =>
    requestJson<GetRemoteJobResponse>(
      `/api/v1/projects/remote-jobs/${encodeURIComponent(jobId)}`,
      { signal }
    ),

  cancelRemoteProjectJob: (jobId: string) =>
    requestJson<CancelRemoteJobResponse>(
      `/api/v1/projects/remote-jobs/${encodeURIComponent(jobId)}/cancel`,
      {
        method: 'POST',
        confirmable: false,
        body: '{}'
      }
    ),

  getSession: (id: string) =>
    requestJson<{ ok: boolean; session: SessionDetail; events: SessionEvent[] }>(
      `/api/v1/sessions/${encodeURIComponent(id)}`
    ),

  createSession: (payload: {
    title?: string;
    workspaceUri?: string;
    worktreePath?: string;
    projectId?: string | null;
    standalone?: boolean;
  }) =>
    requestJson<{
      ok: boolean;
      cascadeId: string;
      workspaceUri?: string;
      worktreeId?: string;
      worktreePath?: string;
      projectId?: string | null;
      projectName?: string | null;
      session?: SessionSummary;
    }>('/api/v1/sessions', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  sendMessage: (
    sessionId: string,
    payload: {
      text: string;
      modelId?: string;
      mode?: ChatMode;
      images?: Array<{ dataUrl: string; mime: string }>;
      dispatchMode?: DispatchMode;
    }
  ) =>
    requestJson<{
      ok: boolean;
      queued?: boolean;
      queueId?: string;
      item?: QueuedMessage;
      queue?: QueuedMessage[];
    }>(`/api/v1/sessions/${encodeURIComponent(sessionId)}/messages`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  compactSession: (sessionId: string) =>
    requestJson<{ ok: boolean; action?: string; sessionId?: string; dispatched?: boolean }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/compact`,
      {
        method: 'POST',
        confirmable: true,
        body: '{}'
      }
    ),

  listSessionQueue: (sessionId: string) =>
    requestJson<{ ok: boolean; cascadeId: string; queue: QueuedMessage[] }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/queue`
    ),

  removeQueuedMessage: (sessionId: string, queueId: string) =>
    requestJson<{
      ok: boolean;
      removed?: boolean;
      cascadeId?: string;
      queueId?: string;
      queue?: QueuedMessage[];
    }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(queueId)}`,
      {
        method: 'DELETE'
      }
    ),

  steerQueuedMessage: (sessionId: string, queueId: string) =>
    requestJson<{
      ok: boolean;
      steered?: boolean;
      cascadeId?: string;
      queueId?: string;
      queue?: QueuedMessage[];
    }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(queueId)}/steer`,
      {
        method: 'POST',
        body: '{}'
      }
    ),

  cancelSession: (sessionId: string) =>
    requestJson<{ ok: boolean }>(`/api/v1/sessions/${encodeURIComponent(sessionId)}/cancel`, {
      method: 'POST',
      body: '{}'
    }),

  approveStep: (sessionId: string, seq: number, decision: 'allow' | 'deny') =>
    requestJson<{ ok: boolean; supported?: boolean }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/steps/${seq}/approve`,
      {
        method: 'POST',
        body: JSON.stringify({ decision })
      }
    ),

  answerStep: (sessionId: string, seq: number, answers: unknown) =>
    requestJson<{ ok: boolean }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/steps/${seq}/answer`,
      {
        method: 'POST',
        body: JSON.stringify({ answers })
      }
    ),

  getPresets: () => requestJson<ComposerStateResponse>('/api/v1/composer/presets'),

  getComposerState: () => requestJson<ComposerStateResponse>('/api/v1/composer/state'),

  optimizePrompt: (text: string) =>
    requestJson<{
      ok: boolean;
      optimizedText?: string;
      text?: string;
      source?: string;
      unchanged?: boolean;
    }>('/api/v1/composer/optimize', {
      method: 'POST',
      body: JSON.stringify({ text })
    }),

  updateOrchestratorThinking: (payload: {
    master?: OrchestratorMasterKey;
    thinkingLevel?: OrchestratorThinkingTier;
    map?: Partial<OrchestratorThinkingMap>;
  }) =>
    requestJson<{ ok: boolean; orchestratorThinking: OrchestratorThinkingMap }>(
      '/api/v1/orchestrator/thinking',
      {
        method: 'POST',
        body: JSON.stringify(payload)
      }
    ),

  getGitDiff: (root: string) =>
    requestJson<GitDiffResponse>(`/api/v1/git/diff?root=${encodeURIComponent(root)}`),

  getFsTree: (root: string, path = '') =>
    requestJson<{ ok: boolean; root?: string; path?: string; entries: FsTreeEntry[] }>(
      `/api/v1/fs/tree?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`
    ),

  readFsFile: (root: string, path: string) =>
    requestJson<{ ok: boolean; path: string; size?: number; truncated?: boolean; content: string }>(
      `/api/v1/fs/read?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`
    ),

  writeFsFile: (root: string, path: string, content: string) =>
    requestJson<{ ok: boolean; path: string; bytes?: number }>('/api/v1/fs/write', {
      method: 'PUT',
      confirmable: true,
      body: JSON.stringify({ root, path, content })
    }),

  getGitWorktrees: (root: string, refresh = false) =>
    requestJson<{
      ok: boolean;
      repoRoot?: string;
      isMultiWorktree?: boolean;
      isGitRepo?: boolean;
      worktrees: GitWorktreeInfo[];
      current?: string;
    }>(`/api/v1/git/worktrees?root=${encodeURIComponent(root)}${refresh ? '&refresh=1' : ''}`),

  gitStage: (root: string, paths: string[], unstage = false) =>
    requestJson<{ ok: boolean }>('/api/v1/git/stage', {
      method: 'POST',
      confirmable: true,
      body: JSON.stringify({ root, paths, unstage })
    }),

  gitCommit: (root: string, message: string) =>
    requestJson<{ ok: boolean; hash?: string }>('/api/v1/git/commit', {
      method: 'POST',
      confirmable: true,
      body: JSON.stringify({ root, message })
    }),

  gitPush: (root: string, remote?: string, branch?: string) =>
    requestJson<{ ok: boolean }>('/api/v1/git/push', {
      method: 'POST',
      confirmable: true,
      body: JSON.stringify({ root, remote, branch })
    }),

  gitWorktree: (payload: {
    root: string;
    action: 'add' | 'create' | 'switch' | 'remove' | 'prune';
    path?: string;
    branch?: string;
    createBranch?: boolean;
  }) =>
    requestJson<{
      ok: boolean;
      action?: string;
      targetPath?: string;
      repoRoot?: string;
      isMultiWorktree?: boolean;
      worktrees?: GitWorktreeInfo[];
    }>('/api/v1/git/worktree', {
      method: 'POST',
      confirmable: true,
      body: JSON.stringify(payload)
    }),

  listArtifacts: (sessionId: string) =>
    requestJson<{ ok: boolean; sessionId: string; items: ArtifactItem[] }>(
      `/api/v1/artifacts?sessionId=${encodeURIComponent(sessionId)}`
    ),

  readArtifact: (sessionId: string, name: string) =>
    requestJson<{ ok: boolean; name: string; mime?: string; content?: string; dataUrl?: string }>(
      `/api/v1/artifacts/${encodeURIComponent(sessionId)}/${encodeURIComponent(name)}`
    ),

  listPtySessions: (cwd?: string) =>
    requestJson<{
      ok: boolean;
      channel?: string;
      confirmRequired?: boolean;
      runtimeAvailable?: boolean;
      unavailableReason?: string;
      sessions: PtySessionInfo[];
    }>(`/api/v1/pty/sessions${cwd ? `?cwd=${encodeURIComponent(cwd)}` : ''}`),

  listTasks: (params?: { sessionId?: string | null; project?: string | null }) => {
    const qs = new URLSearchParams();
    if (params?.sessionId?.trim()) qs.set('sessionId', params.sessionId.trim());
    if (params?.project?.trim()) qs.set('project', params.project.trim());
    const suffix = qs.toString();
    return requestJson<BackgroundTasksListResponse>(
      suffix ? `/api/v1/tasks?${suffix}` : '/api/v1/tasks'
    );
  },

  getTaskDetail: (taskId: string) =>
    requestJson<{ ok: boolean; task: BackgroundTaskDetailDto }>(
      `/api/v1/tasks/${encodeURIComponent(taskId)}`
    ),

  stopTask: (taskId: string) =>
    requestJson<StopBackgroundTaskResponse>(
      `/api/v1/tasks/${encodeURIComponent(taskId)}/stop`,
      {
        method: 'POST',
        confirmable: true,
        body: '{}'
      }
    ),

  getChannels: () => requestJson<ChannelsListResponse>('/api/v1/channels'),

  createSwitchTicket: (payload: {
    targetChannel: string;
    sessionId?: string | null;
    draftText?: string;
  }) =>
    requestJson<SwitchTicketResponse>('/api/v1/channels/switch-ticket', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  redeemSwitchTicket: (ticket: string) =>
    requestJson<RedeemTicketResponse>('/api/v1/channels/redeem-ticket', {
      method: 'POST',
      skipAuth: true,
      body: JSON.stringify({ ticket })
    }),

  getLocale: () => requestJson<LocaleResponse>('/api/v1/locale'),

  setLocale: (locale: SupportedLocale) =>
    requestJson<{
      ok: boolean;
      locale: SupportedLocale;
      syncedToHost: boolean;
      localOnly: boolean;
    }>('/api/v1/locale', {
      method: 'PUT',
      body: JSON.stringify({ locale })
    }),

  getDiagnostics: () => requestJson<DiagnosticsResponse>('/api/v1/diagnostics'),

  listCommands: () => requestJson<SafeCommandsResponse>('/api/v1/commands'),

  runCommand: (commandId: string) =>
    requestJson<{ ok: boolean; commandId: string; result?: unknown }>('/api/v1/commands/run', {
      method: 'POST',
      body: JSON.stringify({ commandId })
    }),

  getVapidKey: () =>
    requestJson<{
      ok: boolean;
      publicKey?: string;
      vapidPublicKey?: string;
      enablePushNotifications?: boolean;
      enableAppBadge?: boolean;
    }>('/api/v1/push/vapid-key'),

  getPushStatus: () =>
    requestJson<{
      ok: boolean;
      available?: boolean;
      enablePushNotifications: boolean;
      enableAppBadge: boolean;
      subscriptionsCount?: number;
    }>('/api/v1/push/status'),

  subscribePush: (subscription: PushSubscriptionJSON) =>
    requestJson<{ ok: boolean }>('/api/v1/push/subscribe', {
      method: 'POST',
      body: JSON.stringify({ subscription })
    }),

  unsubscribePush: (endpoint: string) =>
    requestJson<{ ok: boolean }>('/api/v1/push/subscribe', {
      method: 'DELETE',
      body: JSON.stringify({ endpoint })
    }),

  testPush: () =>
    requestJson<{
      ok: boolean;
      sent?: number;
      disabled?: boolean;
      skipped?: boolean;
      reason?: string;
    }>('/api/v1/push/test', {
      method: 'POST',
      body: '{}'
    }),

  streamSideChatCompletion: async (
    payload: {
      prompt: string;
      model?: string;
      contextScope?: 'none' | 'session_summary';
      sessionId?: string | null;
      history?: Array<{ role: 'user' | 'assistant'; content: string }>;
    },
    handlers: {
      signal?: AbortSignal;
      onMeta?: (meta: { requestId?: string; model?: string; label?: string }) => void;
      onDelta?: (evt: { delta?: string }) => void;
      onDone?: (evt: { requestId?: string; text?: string; model?: string }) => void;
      onError?: (evt: { error?: string; message?: string }) => void;
    },
    extraConfirm?: string,
    extraConfirmId?: string
  ): Promise<void> => {
    const path = '/api/v1/side-chat/completions';
    const token = tokenProvider();
    const pinSession = getPinSessionToken();
    const headers = new Headers({
      Accept: 'text/event-stream',
      'Content-Type': 'application/json'
    });
    if (token) headers.set('Authorization', `Bearer ${token}`);
    if (pinSession) headers.set('X-Agy-Pin-Session', pinSession);
    headers.set('X-AG-Client-Id', getClientId());
    headers.set('X-AG-Device-Hint', getDeviceHint());
    if (extraConfirm) headers.set('X-Agy-Confirm', extraConfirm);
    if (extraConfirmId) headers.set('X-Agy-Confirm-Id', extraConfirmId);

    const res = await fetch(resolveApiUrl(path), {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      credentials: 'same-origin',
      cache: 'no-store',
      signal: handlers.signal
    });

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      let parsed: Record<string, unknown> = {};
      try {
        parsed = txt ? (JSON.parse(txt) as Record<string, unknown>) : {};
      } catch {
        parsed = {};
      }
      if (
        res.status === 403 &&
        parsed.error === 'CONFIRMATION_REQUIRED' &&
        !extraConfirm
      ) {
        const hint =
          typeof parsed.confirmHint === 'string' && parsed.confirmHint
            ? parsed.confirmHint
            : getDefaultConfirmHint();
        const confirmId = typeof parsed.confirmId === 'string' ? parsed.confirmId : undefined;
        const confirmed = String(
          (await confirmCallback({
            hint,
            action: typeof parsed.action === 'string' ? parsed.action : '/api/v1/side-chat/completions',
            confirmId,
            expiresAt: typeof parsed.expiresAt === 'number' ? parsed.expiresAt : undefined
          })) || ''
        ).trim();
        if (confirmed) {
          return api.streamSideChatCompletion(payload, handlers, confirmed, confirmId);
        }
        const cancelErr = new Error('CONFIRMATION_CANCELLED') as ApiError;
        cancelErr.status = 403;
        cancelErr.code = 'CONFIRMATION_CANCELLED';
        throw cancelErr;
      }
      const err = new Error(
        typeof parsed.message === 'string'
          ? parsed.message
          : typeof parsed.error === 'string'
            ? parsed.error
            : `HTTP_${res.status}`
      ) as ApiError;
      err.status = res.status;
      err.code = typeof parsed.error === 'string' ? parsed.error : `HTTP_${res.status}`;
      throw err;
    }

    const processBlock = (rawBlock: string) => {
      const lines = rawBlock.split('\n').filter((l) => l && !l.startsWith(':'));
      if (lines.length === 0) return;
      let eventName = 'message';
      const dataLines: string[] = [];
      for (const line of lines) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      const rawData = dataLines.join('\n');
      if (!rawData) return;
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(rawData) as Record<string, unknown>;
      } catch {
        return;
      }
      if (eventName === 'meta') handlers.onMeta?.(parsed as { requestId?: string; model?: string; label?: string });
      else if (eventName === 'delta') handlers.onDelta?.(parsed as { delta?: string });
      else if (eventName === 'done') handlers.onDone?.(parsed as { requestId?: string; text?: string; model?: string });
      else if (eventName === 'error') handlers.onError?.(parsed as { error?: string; message?: string });
    };

    if (!res.body || typeof res.body.getReader !== 'function') {
      const fullText = await res.text();
      for (const block of fullText.replace(/\r\n/g, '\n').split('\n\n')) {
        if (block.trim()) processBlock(block);
      }
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let sep = buffer.indexOf('\n\n');
      while (sep !== -1) {
        const block = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        if (block.trim()) processBlock(block);
        sep = buffer.indexOf('\n\n');
      }
    }
    if (buffer.trim()) processBlock(buffer);
  },

  cancelSideChat: (requestId: string) =>
    requestJson<{ ok: boolean; cancelled?: boolean }>('/api/v1/side-chat/cancel', {
      method: 'POST',
      body: JSON.stringify({ requestId })
    }),

  exchangeAuthToken: (token: string) =>
    requestJson<{
      ok: boolean;
      sessionToken?: string;
      deviceId?: string;
      expiresAt?: number;
    }>('/api/v1/auth/exchange', {
      method: 'POST',
      skipAuth: true,
      confirmable: false,
      body: JSON.stringify({ token })
    }),

  checkAuthSession: (opts?: { sameOriginOnly?: boolean }) =>
    requestJson<{
      ok: boolean;
      authenticated: boolean;
      deviceId?: string;
      expiresAt?: number;
      sessionToken?: string;
    }>('/api/v1/auth/session', {
      skipAuth: true,
      confirmable: false,
      forceSameOrigin: Boolean(opts?.sameOriginOnly)
    }),

  logoutAuthSession: (opts?: {
    forceSameOrigin?: boolean;
    skipAuth?: boolean;
    originOverride?: string;
    bearerToken?: string;
  }) =>
    requestJson<{ ok: boolean; loggedOut?: boolean }>('/api/v1/auth/logout', {
      method: 'POST',
      confirmable: false,
      skipAuth: Boolean(opts?.skipAuth),
      forceSameOrigin: Boolean(opts?.forceSameOrigin),
      originOverride: opts?.originOverride,
      bearerToken: opts?.bearerToken
    }),

  getConfirmStatus: (confirmId: string) =>
    requestJson<{
      ok: boolean;
      confirmId: string;
      action: string;
      status: 'pending' | 'approved' | 'denied' | 'expired' | 'consumed';
      expiresAt: number;
      confirmToken?: string;
    }>(`/api/v1/confirm/status?id=${encodeURIComponent(confirmId)}`, {
      confirmable: false
    }),

  pingLatency: async (probeUrl?: string, timeoutMs = 2200): Promise<number> => {
    const target = probeUrl || resolveApiUrl('/api/ping');
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetch(target, {
        cache: 'no-store',
        signal: ctrl?.signal
      });
      if (!res.ok) throw new Error('PING_FAILED');
      const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      return Math.max(1, Math.round(t1 - t0));
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  },

  listApprovals: (status = 'pending') =>
    requestJson<{
      ok: boolean;
      approvals: HostApprovalRecord[];
      policy?: HostApprovalPolicy;
      unavailable?: boolean;
    }>(`/api/v1/approvals${status ? `?status=${encodeURIComponent(status)}` : ''}`, {
      confirmable: false
    }),

  getApprovalDetail: (approvalId: string, decision?: 'approved' | 'rejected') =>
    requestJson<{
      ok: boolean;
      approval: HostApprovalRecord;
      canResolve: boolean;
      expired?: boolean;
      requireStepUpPin?: boolean;
      policy?: HostApprovalPolicy;
      resolveNonce?: string;
    }>(
      `/api/v1/approvals/${encodeURIComponent(approvalId)}${decision ? `?decision=${encodeURIComponent(decision)}` : ''}`,
      { confirmable: false }
    ),

  resolveApproval: (
    approvalId: string,
    payload: {
      decision: 'approved' | 'rejected';
      resolveNonce: string;
      reason?: string;
      pin?: string;
    }
  ) =>
    requestJson<{
      ok: boolean;
      approval: HostApprovalRecord;
    }>(`/api/v1/approvals/${encodeURIComponent(approvalId)}/resolve`, {
      method: 'POST',
      confirmable: false,
      body: JSON.stringify(payload)
    }),

  dismissQuotaAlert: (alertId: string) =>
    requestJson<{
      ok: boolean;
      dismissed?: boolean;
      activeAlerts?: Array<Record<string, unknown>>;
    }>('/api/v1/quota/alerts/dismiss', {
      method: 'POST',
      confirmable: false,
      body: JSON.stringify({ id: alertId })
    })
};
