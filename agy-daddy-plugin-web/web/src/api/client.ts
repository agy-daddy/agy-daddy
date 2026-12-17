import type {
  AccessChannel,
  AnswerQuestionRequest,
  AnswerQuestionResponse,
  ApprovalsListResponse,
  ApproveStepRequest,
  ApproveStepResponse,
  ArchiveSessionRequest,
  ArchiveSessionResponse,
  ArtifactPreviewersResponse,
  ArtifactReadResponse,
  ArtifactsListResponse,
  AssignSessionProjectResponse,
  AuthorizeWorkspaceRootResponse,
  BackgroundTaskDetailResponse,
  BackgroundTasksListResponse,
  CancelRemoteJobResponse,
  CancelSessionResponse,
  CollapseNodeRequest,
  CollapseNodeResponse,
  ComposerStateResponse,
  CreateProjectRequest,
  CreateSessionRequest,
  CreateSessionResponse,
  CreateTerminalSessionRequest,
  CreateTerminalSessionResponse,
  CustomizationContentResponse,
  CustomizationMcpBackupsResponse,
  CustomizationMcpConfigResponse,
  CustomizationScanResponse,
  DefaultSessionPathResponse,
  DeleteEntityResponse,
  DeleteSessionResponse,
  DoctorReport,
  ExportMarkdownResponse,
  ForkSessionResponse,
  ForkSessionTarget,
  FsReadResponse,
  FsTreeResponse,
  FsWriteRequest,
  FsWriteResponse,
  GetRemoteJobResponse,
  GitCommitRequest,
  GitCommitResponse,
  GitDiffResponse,
  GithubReposResponse,
  GitPushRequest,
  GitPushResponse,
  GitStageRequest,
  GitStageResponse,
  GitWorktreeMutationRequest,
  GitWorktreesResponse,
  HealthInfo,
  HostLocaleResponse,
  HostPluginAction,
  HostPluginActionResponse,
  HostPluginsResponse,
  HostSettingsResponse,
  HostUpdateSettings,
  HostUpdatesApplyRequest,
  HostUpdatesApplyResponse,
  HostUpdatesCheckRequest,
  HostUpdatesCheckResponse,
  HostUpdatesPinResponse,
  HostUpdatesRollbackResponse,
  HostUpdatesStatusResponse,
  MarkSessionReadResponse,
  RenameSessionResponse,
  ModelsResponse,
  OptimizePromptResponse,
  OrgGroupMutationRequest,
  OrgReorderRequest,
  OrgReorderResponse,
  PetInteractRequest,
  PetStateResponse,
  PetThemeSummary,
  PinSessionResponse,
  PluginArtifactPreviewResponse,
  PluginSettingsResponse,
  ProjectGroupMutationResponse,
  ProjectMutationResponse,
  ProjectsResponse,
  QueueListResponse,
  RemotePreflightResponse,
  RemoteProvisionJob,
  RemoteStatusResponse,
  RemoveQueueResponse,
  ResolveApprovalRequest,
  ResolveApprovalResponse,
  RunCommandRequest,
  RunCommandResponse,
  SendMessageRequest,
  SendMessageResponse,
  SessionDetailResponse,
  SessionEvent,
  SessionOrgSnapshot,
  SessionsListResponse,
  SideChatCancelResponse,
  SideChatCompletionRequest,
  SideChatDeltaEvent,
  SideChatDoneEvent,
  SideChatErrorEvent,
  SideChatMetaEvent,
  SseDeltaPayload,
  SseHeartbeatPayload,
  SseHostEventPayload,
  SseOrgUpdatedPayload,
  SseQueueUpdatePayload,
  SseResyncPayload,
  SseStatePatchPayload,
  SseTaskUpdatedPayload,
  SseWorktreeUpdatedPayload,
  StartRemoteJobRequest,
  StartRemoteJobResponse,
  SteerQueueResponse,
  StopBackgroundTaskResponse,
  SwitchTicketResponse,
  TerminalCloseResponse,
  TerminalInputResponse,
  TerminalResizeResponse,
  TerminalSessionsListResponse,
  TerminalSseExitEvent,
  TerminalSseOutputEvent,
  ToggleOrgPinRequest,
  ToggleOrgPinResponse,
  TopbarResponse,
  UpdateProjectGroupRequest,
  UpdateProjectRequest,
  PinStatusResponse,
  VerifyPinResponse,
  WebAccessStatusResponse,
  WebAuthResponse,
  WorkspaceBrowseResponse,
  WorkspaceMkdirResponse,
  WorktreeSessionsResponse,
} from '../types';

export function getAppBasePrefix(
  pathname = typeof window !== 'undefined' ? window.location.pathname : '/',
): string {
  return pathname === '/pc' || pathname.startsWith('/pc/') ? '/pc' : '';
}

export function resolveApiUrl(logicalPath: string): string {
  const prefix = getAppBasePrefix();
  if (!prefix || !logicalPath.startsWith('/')) return logicalPath;
  if (logicalPath === '/pc' || logicalPath.startsWith('/pc/')) return logicalPath;
  return `${prefix}${logicalPath}`;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly payload?: unknown;

  constructor(message: string, status: number, code = 'API_ERROR', payload?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

const CSRF_METHODS = new Set(['POST', 'PUT', 'DELETE', 'PATCH']);
const CONFIRM_REFRESH_THRESHOLD_MS = 45_000;
const SESSION_CONFIRM_FALLBACK_TTL_MS = 12 * 60 * 60 * 1000;
const SESSION_CONFIRM_EXPIRY_SKEW_MS = 15_000;

export interface WriteConfirmChallenge {
  action: string;
  channel: string;
  confirmToken: string;
  sessionConfirmToken?: string;
  sessionConfirmExpiresAt?: number;
  confirmScope?: 'session' | 'action';
  confirmHint?: string;
  method: string;
  path: string;
}

export type ConfirmWriteHandler = (challenge: WriteConfirmChallenge) => Promise<boolean>;

let confirmWriteHandler: ConfirmWriteHandler | null = null;
let cachedSessionConfirm: { key: string; token: string; expiresAt: number } | null = null;
let pendingSessionConfirmPromise: Promise<string | null> | null = null;

function getSessionConfirmStorageKey(): string {
  const prefix = getAppBasePrefix() || '/';
  return `agy_web_cf_write_session_confirm:${prefix}`;
}

export function listApprovals(
  opts?: { status?: string; sessionId?: string; worktreePath?: string; limit?: number },
  signal?: AbortSignal,
): Promise<ApprovalsListResponse> {
  const qs = buildQuery({
    status: opts?.status,
    sessionId: opts?.sessionId,
    worktreePath: opts?.worktreePath,
    limit: opts?.limit,
  });
  return apiRequest<ApprovalsListResponse>(`/api/v1/approvals${qs}`, { signal });
}

export async function resolveApproval(
  approvalId: string,
  req: ResolveApprovalRequest,
): Promise<ResolveApprovalResponse> {
  try {
    return await apiRequest<ResolveApprovalResponse>(
      `/api/v1/approvals/${encodeURIComponent(approvalId)}/resolve`,
      {
        method: 'POST',
        body: req,
      },
    );
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) {
      const data = err.payload as Record<string, unknown> | undefined;
      if (data?.error === 'APPROVAL_ALREADY_RESOLVED' || data?.alreadyResolved === true) {
        return {
          ok: true,
          alreadyResolved: true,
          record: (data.record as ResolveApprovalResponse['record']) ?? null,
          error: 'APPROVAL_ALREADY_RESOLVED',
        };
      }
    }
    throw err;
  }
}

export function listWorktreeSessions(
  opts?: { repoRoot?: string; worktreePath?: string; status?: string; refresh?: boolean },
  signal?: AbortSignal,
): Promise<WorktreeSessionsResponse> {
  const qs = buildQuery({
    repoRoot: opts?.repoRoot,
    worktreePath: opts?.worktreePath,
    status: opts?.status,
    refresh: opts?.refresh ? '1' : undefined,
  });
  return apiRequest<WorktreeSessionsResponse>(`/api/v1/worktree-sessions${qs}`, { signal });
}

export function getSessionConfirmToken(): string {
  const key = getSessionConfirmStorageKey();
  const now = Date.now();
  if (
    cachedSessionConfirm &&
    cachedSessionConfirm.key === key &&
    cachedSessionConfirm.token &&
    cachedSessionConfirm.expiresAt > now + SESSION_CONFIRM_EXPIRY_SKEW_MS
  ) {
    return cachedSessionConfirm.token;
  }
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const raw = window.sessionStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as { token?: unknown; expiresAt?: unknown };
        const token = typeof parsed?.token === 'string' ? parsed.token.trim() : '';
        const expiresAt = typeof parsed?.expiresAt === 'number' ? parsed.expiresAt : 0;
        if (token && expiresAt > now + SESSION_CONFIRM_EXPIRY_SKEW_MS) {
          cachedSessionConfirm = { key, token, expiresAt };
          return token;
        }
        window.sessionStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore restricted sessionStorage contexts
  }
  if (cachedSessionConfirm && cachedSessionConfirm.key === key) {
    cachedSessionConfirm = null;
  }
  return '';
}

function saveSessionConfirmToken(token: string, expiresAt?: number): void {
  const clean = String(token || '').trim();
  if (!clean) return;
  const key = getSessionConfirmStorageKey();
  const resolvedExp =
    typeof expiresAt === 'number' && Number.isFinite(expiresAt) && expiresAt > Date.now()
      ? expiresAt
      : Date.now() + SESSION_CONFIRM_FALLBACK_TTL_MS;
  cachedSessionConfirm = { key, token: clean, expiresAt: resolvedExp };
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(key, JSON.stringify({ token: clean, expiresAt: resolvedExp }));
    }
  } catch {
    // Ignore restricted sessionStorage contexts
  }
}

export function clearSessionConfirmToken(): void {
  const key = getSessionConfirmStorageKey();
  cachedSessionConfirm = null;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore restricted sessionStorage contexts
  }
}

export function setConfirmWriteHandler(handler: ConfirmWriteHandler | null): void {
  confirmWriteHandler = handler;
  if (!handler) {
    pendingSessionConfirmPromise = null;
  }
}

async function resolveSessionOrActionConfirm(
  challenge: WriteConfirmChallenge,
  challengedAt: number,
  signal?: AbortSignal,
): Promise<{ approved: boolean; tokenToUse: string }> {
  if (!confirmWriteHandler) {
    return { approved: false, tokenToUse: '' };
  }
  const hasSessionToken = Boolean(challenge.sessionConfirmToken);
  if (hasSessionToken && pendingSessionConfirmPromise) {
    const sharedToken = await pendingSessionConfirmPromise;
    if (sharedToken) {
      return { approved: true, tokenToUse: sharedToken };
    }
    return { approved: false, tokenToUse: '' };
  }

  const runPrompt = async (): Promise<{ approved: boolean; tokenToUse: string }> => {
    const approved = await confirmWriteHandler!(challenge);
    if (!approved) {
      return { approved: false, tokenToUse: '' };
    }

    if (challenge.sessionConfirmToken) {
      let sessionTok = challenge.sessionConfirmToken;
      let sessionExp = challenge.sessionConfirmExpiresAt;
      if (Date.now() - challengedAt > CONFIRM_REFRESH_THRESHOLD_MS) {
        try {
          const refreshed = await apiRequest<{
            ok: boolean;
            confirmToken?: string;
            sessionConfirmToken?: string;
            expiresAt?: number;
          }>('/api/v1/confirm', {
            method: 'POST',
            body: { scope: 'session' },
            signal,
            interactiveConfirm: false,
          });
          const nextTok = refreshed?.sessionConfirmToken || refreshed?.confirmToken;
          if (typeof nextTok === 'string' && nextTok) {
            sessionTok = nextTok;
            sessionExp = refreshed?.expiresAt ?? sessionExp;
          }
        } catch {
          // Fall back to originally issued session token
        }
      }
      saveSessionConfirmToken(sessionTok, sessionExp);
      return { approved: true, tokenToUse: sessionTok };
    }

    let tokenToUse = challenge.confirmToken;
    if (Date.now() - challengedAt > CONFIRM_REFRESH_THRESHOLD_MS && challenge.action) {
      try {
        const refreshed = await apiRequest<{ ok: boolean; confirmToken?: string }>(
          '/api/v1/confirm',
          {
            method: 'POST',
            body: { action: challenge.action },
            signal,
            interactiveConfirm: false,
          },
        );
        if (typeof refreshed?.confirmToken === 'string' && refreshed.confirmToken) {
          tokenToUse = refreshed.confirmToken;
        }
      } catch {
        // Fall back to original token if minting refresh fails
      }
    }
    return { approved: true, tokenToUse };
  };

  if (hasSessionToken) {
    const p = runPrompt().then((res) => (res.approved ? res.tokenToUse : null));
    pendingSessionConfirmPromise = p;
    try {
      const tok = await p;
      return tok ? { approved: true, tokenToUse: tok } : { approved: false, tokenToUse: '' };
    } finally {
      if (pendingSessionConfirmPromise === p) {
        pendingSessionConfirmPromise = null;
      }
    }
  }

  return runPrompt();
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  body?: unknown;
  signal?: AbortSignal;
  timeoutMs?: number;
  headers?: Record<string, string>;
  interactiveConfirm?: boolean;
  confirmToken?: string;
  onConfirmTokenRenewed?: (token: string) => void;
  _isConfirmRetry?: boolean;
}

const DEFAULT_API_TIMEOUT_MS = 15_000;

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(options.headers || {}),
  };

  let usedCachedSessionConfirm = false;
  if (options.confirmToken && !headers['X-Agy-Confirm']) {
    headers['X-Agy-Confirm'] = options.confirmToken;
  } else if (
    CSRF_METHODS.has(method) &&
    !headers['X-Agy-Confirm'] &&
    options.interactiveConfirm !== false
  ) {
    const sessionConfirm = getSessionConfirmToken();
    if (sessionConfirm) {
      headers['X-Agy-Confirm'] = sessionConfirm;
      usedCachedSessionConfirm = true;
    }
  }

  if (CSRF_METHODS.has(method)) {
    headers['X-Agy-Csrf'] = '1';
  }

  let body: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  } else if (method === 'POST' || method === 'PUT') {
    headers['Content-Type'] = 'application/json';
    body = '{}';
  }

  const timeoutMs =
    typeof options.timeoutMs === 'number'
      ? options.timeoutMs
      : DEFAULT_API_TIMEOUT_MS;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timedOut = false;
  let timerId: ReturnType<typeof setTimeout> | null = null;
  const callerSignal = options.signal;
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

  let response: Response;
  try {
    response = await fetch(resolveApiUrl(path), {
      method,
      credentials: 'same-origin',
      headers,
      body,
      signal: controller ? controller.signal : options.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new ApiError('Request timed out', 408, 'REQUEST_TIMEOUT');
    }
    throw err;
  } finally {
    if (timerId !== null) clearTimeout(timerId);
    if (callerSignal) callerSignal.removeEventListener('abort', onCallerAbort);
  }

  const text = await response.text();
  let parsed: unknown = null;
  let isJson = false;
  if (text) {
    try {
      parsed = JSON.parse(text);
      isJson = true;
    } catch {
      parsed = { ok: false, error: text };
    }
  }

  const dataObj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;

  // Writes on the Cloudflare channel are challenged once per browser session
  // (or per action for legacy servers) and require explicit user confirmation before retrying.
  const confirmToken =
    response.status === 403 && dataObj?.error === 'CONFIRMATION_REQUIRED'
      ? dataObj.confirmToken
      : null;
  if (confirmToken && usedCachedSessionConfirm) {
    clearSessionConfirmToken();
  }
  const hasExplicitCallerConfirm = Boolean(options.headers?.['X-Agy-Confirm']);
  const canPromptConfirm = !options._isConfirmRetry && !hasExplicitCallerConfirm;
  if (
    typeof confirmToken === 'string' &&
    confirmToken &&
    canPromptConfirm &&
    options.interactiveConfirm !== false &&
    confirmWriteHandler
  ) {
    const challengedAt = Date.now();
    const action =
      typeof dataObj?.action === 'string' && dataObj.action
        ? dataObj.action
        : `${method} ${path.split('?')[0]}`;
    const sessionConfirmToken =
      typeof dataObj?.sessionConfirmToken === 'string' && dataObj.sessionConfirmToken
        ? dataObj.sessionConfirmToken
        : undefined;
    const sessionConfirmExpiresAt =
      typeof dataObj?.sessionConfirmExpiresAt === 'number' &&
      Number.isFinite(dataObj.sessionConfirmExpiresAt)
        ? dataObj.sessionConfirmExpiresAt
        : undefined;
    const challenge: WriteConfirmChallenge = {
      action,
      channel: typeof dataObj?.channel === 'string' && dataObj.channel ? dataObj.channel : 'cloudflare',
      confirmToken,
      sessionConfirmToken,
      sessionConfirmExpiresAt,
      confirmScope: sessionConfirmToken ? 'session' : 'action',
      confirmHint: typeof dataObj?.confirmHint === 'string' ? dataObj.confirmHint : undefined,
      method,
      path,
    };
    const { approved, tokenToUse } = await resolveSessionOrActionConfirm(
      challenge,
      challengedAt,
      options.signal,
    );
    if (!approved || !tokenToUse) {
      throw new ApiError('CONFIRMATION_CANCELLED', 403, 'CONFIRMATION_CANCELLED', parsed);
    }

    options.onConfirmTokenRenewed?.(tokenToUse);

    return apiRequest<T>(path, {
      ...options,
      confirmToken: undefined,
      _isConfirmRetry: true,
      headers: { ...(options.headers || {}), 'X-Agy-Confirm': tokenToUse },
    });
  }

  if (!response.ok || dataObj?.ok === false) {
    const isHtmlError = !isJson && /^\s*(?:<!doctype\s+html|<html[\s>])/i.test(text);
    const rawError =
      typeof dataObj?.error === 'string' && dataObj.error.trim()
        ? dataObj.error.trim()
        : typeof dataObj?.errorCode === 'string' && dataObj.errorCode.trim()
          ? dataObj.errorCode.trim()
          : '';
    const rawMessage =
      typeof dataObj?.message === 'string' && dataObj.message.trim()
        ? dataObj.message.trim()
        : '';
    const fallbackCode = response.status === 502 ? 'BAD_GATEWAY' : `HTTP_${response.status}`;
    const code = isHtmlError ? fallbackCode : rawError || fallbackCode;
    const msg = isHtmlError ? fallbackCode : rawMessage || code;
    throw new ApiError(msg, response.status, code, parsed);
  }

  return (parsed ?? { ok: true }) as T;
}

function buildQuery(params: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      search.set(k, String(v));
    }
  }
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

export function getHealth(signal?: AbortSignal): Promise<HealthInfo> {
  return apiRequest<HealthInfo>('/api/v1/health', { signal });
}

export interface ListSessionsOptions {
  limit?: number;
  projectId?: string;
  includeInternal?: boolean;
  includeArchived?: boolean;
}

export function listSessions(limit?: number, signal?: AbortSignal): Promise<SessionsListResponse>;
export function listSessions(opts?: ListSessionsOptions, signal?: AbortSignal): Promise<SessionsListResponse>;
export function listSessions(
  optsOrLimit: number | ListSessionsOptions = 50,
  signal?: AbortSignal,
): Promise<SessionsListResponse> {
  const opts: ListSessionsOptions =
    typeof optsOrLimit === 'number' ? { limit: optsOrLimit } : optsOrLimit || {};
  const limit = opts.limit ?? 50;
  return apiRequest<SessionsListResponse>(
    `/api/v1/sessions${buildQuery({
      limit,
      projectId: opts.projectId,
      includeInternal: opts.includeInternal === true ? 1 : undefined,
      includeArchived: opts.includeArchived === true ? 1 : undefined,
    })}`,
    { signal, timeoutMs: 30_000 },
  );
}

export function markSessionRead(
  cascadeId: string,
  payload?: { lastReadStepCount?: number; lastReadAt?: string; unread?: boolean },
): Promise<MarkSessionReadResponse> {
  return apiRequest<MarkSessionReadResponse>(
    `/api/v1/sessions/${encodeURIComponent(cascadeId)}/read`,
    {
      method: 'PUT',
      body: payload ?? {},
      interactiveConfirm: false,
    },
  );
}

export function renameSession(
  cascadeId: string,
  title: string,
): Promise<RenameSessionResponse> {
  return apiRequest<RenameSessionResponse>(
    `/api/v1/sessions/${encodeURIComponent(cascadeId)}/rename`,
    {
      method: 'POST',
      body: { title },
    },
  );
}

export function forkSession(
  cascadeId: string,
  payload: { target?: ForkSessionTarget; forkAtStepIndex?: number } = {},
): Promise<ForkSessionResponse> {
  return apiRequest<ForkSessionResponse>(
    `/api/v1/sessions/${encodeURIComponent(cascadeId)}/fork`,
    {
      method: 'POST',
      body: payload,
    },
  );
}

export function createSession(req: CreateSessionRequest = {}): Promise<CreateSessionResponse> {
  return apiRequest<CreateSessionResponse>('/api/v1/sessions', {
    method: 'POST',
    body: req,
  });
}

export function pinSession(cascadeId: string, pinned: boolean): Promise<PinSessionResponse> {
  return apiRequest<PinSessionResponse>(`/api/v1/sessions/${encodeURIComponent(cascadeId)}/pin`, {
    method: 'PUT',
    body: { pinned },
  });
}

export interface GetSessionOrgOptions {
  includeArchived?: boolean;
  refreshWorktrees?: boolean;
}

export function getSessionOrg(
  optsOrIncludeArchived: boolean | GetSessionOrgOptions = false,
  signal?: AbortSignal,
): Promise<SessionOrgSnapshot> {
  const opts =
    typeof optsOrIncludeArchived === 'boolean'
      ? { includeArchived: optsOrIncludeArchived }
      : optsOrIncludeArchived || {};
  return apiRequest<SessionOrgSnapshot>(
    `/api/v1/sessions/org${buildQuery({
      includeArchived: opts.includeArchived ? 1 : undefined,
      refreshWorktrees: opts.refreshWorktrees ? 1 : undefined,
    })}`,
    { signal },
  );
}

export function setOrgNodeCollapsed(
  payload: CollapseNodeRequest,
): Promise<CollapseNodeResponse> {
  return apiRequest<CollapseNodeResponse>('/api/v1/sessions/org/collapse', {
    method: 'POST',
    body: payload,
  });
}

export function toggleOrgPin(payload: ToggleOrgPinRequest): Promise<ToggleOrgPinResponse> {
  return apiRequest<ToggleOrgPinResponse>('/api/v1/sessions/pin', {
    method: 'POST',
    body: payload,
  });
}

export function mutateOrgGroup(
  payload: OrgGroupMutationRequest,
): Promise<ProjectGroupMutationResponse> {
  return apiRequest<ProjectGroupMutationResponse>('/api/v1/sessions/groups', {
    method: 'POST',
    body: payload,
  });
}

export function reorderOrg(payload: OrgReorderRequest): Promise<OrgReorderResponse> {
  return apiRequest<OrgReorderResponse>('/api/v1/sessions/org/reorder', {
    method: 'POST',
    body: payload,
  });
}

export function archiveSession(
  cascadeId: string,
  payload: ArchiveSessionRequest,
): Promise<ArchiveSessionResponse> {
  return apiRequest<ArchiveSessionResponse>(
    `/api/v1/sessions/${encodeURIComponent(cascadeId)}/archive`,
    {
      method: 'POST',
      body: payload,
    },
  );
}

export function deleteSession(
  cascadeId: string,
  mode: 'auto' | 'local_hide' = 'auto',
): Promise<DeleteSessionResponse> {
  return apiRequest<DeleteSessionResponse>(
    `/api/v1/sessions/${encodeURIComponent(cascadeId)}${buildQuery({ mode })}`,
    {
      method: 'DELETE',
    },
  );
}

export function browseWorkspace(
  path?: string,
  showHidden = false,
  signal?: AbortSignal,
): Promise<WorkspaceBrowseResponse> {
  return apiRequest<WorkspaceBrowseResponse>(
    `/api/v1/workspace/browse${buildQuery({
      path: path || undefined,
      showHidden: showHidden ? 1 : undefined,
    })}`,
    { signal },
  );
}

export function mkdirWorkspace(
  parentDir: string,
  name: string,
): Promise<WorkspaceMkdirResponse> {
  return apiRequest<WorkspaceMkdirResponse>('/api/v1/workspace/mkdir', {
    method: 'POST',
    body: { parentDir, name },
  });
}

export function getRemotePreflight(
  provider: 'all' | 'github' | 'gdrive' = 'all',
  signal?: AbortSignal,
): Promise<RemotePreflightResponse> {
  return apiRequest<RemotePreflightResponse>(
    `/api/v1/workspace/remote-preflight${buildQuery({ provider })}`,
    { signal },
  );
}

export function listGithubRepos(
  owner?: string,
  limit = 30,
  signal?: AbortSignal,
): Promise<GithubReposResponse> {
  return apiRequest<GithubReposResponse>(
    `/api/v1/workspace/github-repos${buildQuery({ owner: owner || undefined, limit })}`,
    { signal },
  );
}

export function startRemoteProjectJob(
  payload: StartRemoteJobRequest,
): Promise<StartRemoteJobResponse> {
  return apiRequest<StartRemoteJobResponse>('/api/v1/projects/remote-jobs', {
    method: 'POST',
    body: payload,
  });
}

export function getRemoteProjectJob(
  jobId: string,
  signal?: AbortSignal,
): Promise<GetRemoteJobResponse> {
  return apiRequest<GetRemoteJobResponse>(
    `/api/v1/projects/remote-jobs/${encodeURIComponent(jobId)}`,
    { signal },
  );
}

export function cancelRemoteProjectJob(jobId: string): Promise<CancelRemoteJobResponse> {
  return apiRequest<CancelRemoteJobResponse>(
    `/api/v1/projects/remote-jobs/${encodeURIComponent(jobId)}/cancel`,
    {
      method: 'POST',
      body: {},
      interactiveConfirm: false,
    },
  );
}

export function assignSessionProject(
  cascadeId: string,
  projectId: string | null,
): Promise<AssignSessionProjectResponse> {
  return apiRequest<AssignSessionProjectResponse>(
    `/api/v1/sessions/${encodeURIComponent(cascadeId)}/project`,
    {
      method: 'PUT',
      body: { projectId },
    },
  );
}

export function listProjects(signal?: AbortSignal): Promise<ProjectsResponse> {
  return apiRequest<ProjectsResponse>('/api/v1/projects', { signal });
}

export function createProject(payload: CreateProjectRequest): Promise<ProjectMutationResponse> {
  return apiRequest<ProjectMutationResponse>('/api/v1/projects', {
    method: 'POST',
    body: payload,
  });
}

export function updateProject(
  id: string,
  patch: UpdateProjectRequest,
): Promise<ProjectMutationResponse> {
  return apiRequest<ProjectMutationResponse>(`/api/v1/projects/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: patch,
  });
}

export function deleteProject(id: string): Promise<DeleteEntityResponse> {
  return apiRequest<DeleteEntityResponse>(`/api/v1/projects/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function createProjectGroup(
  name: string,
  icon?: string | null,
): Promise<ProjectGroupMutationResponse> {
  return apiRequest<ProjectGroupMutationResponse>('/api/v1/project-groups', {
    method: 'POST',
    body: icon !== undefined ? { name, icon } : { name },
  });
}

export function updateProjectGroup(
  id: string,
  patch: UpdateProjectGroupRequest,
): Promise<ProjectGroupMutationResponse> {
  return apiRequest<ProjectGroupMutationResponse>(
    `/api/v1/project-groups/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: patch,
    },
  );
}

export function deleteProjectGroup(id: string): Promise<DeleteEntityResponse> {
  return apiRequest<DeleteEntityResponse>(`/api/v1/project-groups/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function setDefaultSessionPath(
  defaultSessionPath: string,
): Promise<DefaultSessionPathResponse> {
  return apiRequest<DefaultSessionPathResponse>('/api/v1/workspace/default-path', {
    method: 'PUT',
    body: { defaultSessionPath },
  });
}

export function authorizeWorkspaceRoot(root: string): Promise<AuthorizeWorkspaceRootResponse> {
  return apiRequest<AuthorizeWorkspaceRootResponse>('/api/v1/workspace/authorize-root', {
    method: 'POST',
    body: { root },
  });
}

export const SESSION_DETAIL_TIMEOUT_MS = 18_000;

export async function getSessionDetail(
  sessionId: string,
  signal?: AbortSignal,
  timeoutMs: number = SESSION_DETAIL_TIMEOUT_MS,
): Promise<SessionDetailResponse> {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(signal?.reason);
  };

  if (signal) {
    if (signal.aborted) {
      controller.abort(signal.reason);
    } else {
      signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer =
    timeoutMs > 0 && Number.isFinite(timeoutMs)
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  try {
    return await apiRequest<SessionDetailResponse>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}`,
      { signal: controller.signal },
    );
  } catch (err) {
    if (timedOut && !signal?.aborted) {
      throw new ApiError('SESSION_DETAIL_TIMEOUT', 504, 'SESSION_DETAIL_TIMEOUT');
    }
    throw err;
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

export function sendMessage(sessionId: string, req: SendMessageRequest): Promise<SendMessageResponse> {
  return apiRequest<SendMessageResponse>(`/api/v1/sessions/${encodeURIComponent(sessionId)}/messages`, {
    method: 'POST',
    body: req,
  });
}

export function listSessionQueue(
  sessionId: string,
  signal?: AbortSignal,
): Promise<QueueListResponse> {
  return apiRequest<QueueListResponse>(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/queue`,
    { signal },
  );
}

export function removeQueuedMessage(
  sessionId: string,
  queueId: string,
): Promise<RemoveQueueResponse> {
  return apiRequest<RemoveQueueResponse>(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(queueId)}`,
    { method: 'DELETE' },
  );
}

export function steerQueuedMessage(
  sessionId: string,
  queueId: string,
): Promise<SteerQueueResponse> {
  return apiRequest<SteerQueueResponse>(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(queueId)}/steer`,
    { method: 'POST', body: {} },
  );
}

export function cancelSession(sessionId: string): Promise<CancelSessionResponse> {
  return apiRequest<CancelSessionResponse>(`/api/v1/sessions/${encodeURIComponent(sessionId)}/cancel`, {
    method: 'POST',
    body: {},
  });
}

export function approveStep(
  sessionId: string,
  stepIdx: number,
  req: ApproveStepRequest,
): Promise<ApproveStepResponse> {
  return apiRequest<ApproveStepResponse>(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/steps/${stepIdx}/approve`,
    {
      method: 'POST',
      body: req,
    },
  );
}

export function answerQuestion(
  sessionId: string,
  stepIdx: number,
  req: AnswerQuestionRequest,
): Promise<AnswerQuestionResponse> {
  return apiRequest<AnswerQuestionResponse>(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/steps/${stepIdx}/answer`,
    {
      method: 'POST',
      body: req,
    },
  );
}

export function listModels(signal?: AbortSignal): Promise<ModelsResponse> {
  return apiRequest<ModelsResponse>('/api/v1/models', { signal });
}

export function getFsTree(
  params: { root: string; path?: string; depth?: number },
  signal?: AbortSignal,
): Promise<FsTreeResponse> {
  return apiRequest<FsTreeResponse>(
    `/api/v1/fs/tree${buildQuery({ root: params.root, path: params.path, depth: params.depth })}`,
    { signal },
  );
}

export function readFsFile(
  params: { root: string; path: string },
  signal?: AbortSignal,
): Promise<FsReadResponse> {
  return apiRequest<FsReadResponse>(
    `/api/v1/fs/read${buildQuery({ root: params.root, path: params.path })}`,
    { signal },
  );
}

export function writeFsFile(req: FsWriteRequest): Promise<FsWriteResponse> {
  return apiRequest<FsWriteResponse>('/api/v1/fs/write', {
    method: 'PUT',
    body: req,
  });
}

export function mkdirFs(req: { root: string; path: string }): Promise<{ ok: boolean; path: string }> {
  return apiRequest<{ ok: boolean; path: string }>('/api/v1/fs/mkdir', {
    method: 'POST',
    body: req,
  });
}

export function renameFsPath(req: {
  root: string;
  fromPath: string;
  toPath: string;
}): Promise<{ ok: boolean; fromPath: string; toPath: string }> {
  return apiRequest<{ ok: boolean; fromPath: string; toPath: string }>('/api/v1/fs/rename', {
    method: 'POST',
    body: req,
  });
}

export function deleteFsPath(req: {
  root: string;
  path: string;
  recursive?: boolean;
}): Promise<{ ok: boolean; path: string; type?: string }> {
  return apiRequest<{ ok: boolean; path: string; type?: string }>('/api/v1/fs/delete', {
    method: 'DELETE',
    body: req,
  });
}

export function getGitDiff(
  params: { root: string; path?: string },
  signal?: AbortSignal,
): Promise<GitDiffResponse> {
  return apiRequest<GitDiffResponse>(
    `/api/v1/git/diff${buildQuery({ root: params.root, path: params.path })}`,
    { signal },
  );
}

export function getGitWorktrees(
  params: { root: string },
  signal?: AbortSignal,
): Promise<GitWorktreesResponse> {
  return apiRequest<GitWorktreesResponse>(
    `/api/v1/git/worktrees${buildQuery({ root: params.root })}`,
    { signal },
  );
}

export function gitStage(req: GitStageRequest): Promise<GitStageResponse> {
  return apiRequest<GitStageResponse>('/api/v1/git/stage', {
    method: 'POST',
    body: req,
  });
}

export function gitCommit(req: GitCommitRequest): Promise<GitCommitResponse> {
  return apiRequest<GitCommitResponse>('/api/v1/git/commit', {
    method: 'POST',
    body: req,
  });
}

export function gitPush(req: GitPushRequest): Promise<GitPushResponse> {
  return apiRequest<GitPushResponse>('/api/v1/git/push', {
    method: 'POST',
    body: req,
  });
}

export function gitWorktree(req: GitWorktreeMutationRequest): Promise<GitWorktreesResponse> {
  return apiRequest<GitWorktreesResponse>('/api/v1/git/worktree', {
    method: 'POST',
    body: req,
  });
}

export function listArtifacts(sessionId: string, signal?: AbortSignal): Promise<ArtifactsListResponse> {
  return apiRequest<ArtifactsListResponse>(
    `/api/v1/artifacts${buildQuery({ sessionId })}`,
    { signal },
  );
}

export function readArtifact(
  sessionId: string,
  file: string,
  signal?: AbortSignal,
): Promise<ArtifactReadResponse> {
  return apiRequest<ArtifactReadResponse>(
    `/api/v1/artifacts${buildQuery({ sessionId, file })}`,
    { signal },
  );
}

export function getArtifactRawUrl(sessionId: string, file: string): string {
  return resolveApiUrl(`/api/v1/artifacts/${encodeURIComponent(sessionId)}/raw?file=${encodeURIComponent(file)}`);
}

export function listArtifactPreviewers(
  signal?: AbortSignal,
): Promise<ArtifactPreviewersResponse> {
  return apiRequest<ArtifactPreviewersResponse>('/api/v1/artifacts/previewers', { signal });
}

export function renderPluginArtifactPreview(
  sessionId: string,
  payload: { pluginId: string; file: string; mime?: string },
): Promise<PluginArtifactPreviewResponse> {
  return apiRequest<PluginArtifactPreviewResponse>(
    `/api/v1/artifacts/${encodeURIComponent(sessionId)}/plugin-preview`,
    {
      method: 'POST',
      body: payload,
    },
  );
}

export function getHostLocale(signal?: AbortSignal): Promise<HostLocaleResponse> {
  return apiRequest<HostLocaleResponse>('/api/v1/host/locale', { signal });
}

export function setHostLocale(locale: string): Promise<HostLocaleResponse> {
  return apiRequest<HostLocaleResponse>('/api/v1/host/locale', {
    method: 'PUT',
    body: { locale },
  });
}

export function getHostPlugins(signal?: AbortSignal): Promise<HostPluginsResponse>;
export function getHostPlugins(
  scope?: 'web' | 'all',
  signal?: AbortSignal,
): Promise<HostPluginsResponse>;
export function getHostPlugins(
  scopeOrSignal?: 'web' | 'all' | AbortSignal,
  maybeSignal?: AbortSignal,
): Promise<HostPluginsResponse> {
  const scope = typeof scopeOrSignal === 'string' ? scopeOrSignal : undefined;
  const signal = typeof scopeOrSignal === 'string' ? maybeSignal : scopeOrSignal;
  return apiRequest<HostPluginsResponse>(`/api/v1/host/plugins${buildQuery({ scope })}`, { signal });
}

export function runHostPluginAction(
  pluginId: string,
  action: HostPluginAction,
  body: Record<string, unknown> = {},
): Promise<HostPluginActionResponse> {
  return apiRequest<HostPluginActionResponse>(
    `/api/v1/host/plugins/${encodeURIComponent(pluginId)}/${encodeURIComponent(action)}`,
    {
      method: 'POST',
      body,
    },
  );
}

export interface HostRestartResponse {
  ok: boolean;
  scheduled?: boolean;
  selfReload?: boolean;
  tokenPreserved?: boolean;
  pluginId?: string;
  mode?: string;
  pid?: number;
  error?: string;
}

export function reloadHostPlugin(
  pluginId: string,
  body: { resetCircuit?: boolean } = {},
): Promise<HostRestartResponse> {
  return apiRequest<HostRestartResponse>(
    `/api/v1/host/plugins/${encodeURIComponent(pluginId)}/reload`,
    {
      method: 'POST',
      body,
    },
  );
}

export function reloadAllHostPlugins(
  body: { rebuildRenderer?: boolean; resetCircuit?: boolean } = {},
): Promise<HostRestartResponse> {
  return apiRequest<HostRestartResponse>('/api/v1/host/reload-all', {
    method: 'POST',
    body,
  });
}

export function restartHostDaemon(
  body: { rebuildRenderer?: boolean; reason?: string } = {},
): Promise<HostRestartResponse> {
  return apiRequest<HostRestartResponse>('/api/v1/host/restart', {
    method: 'POST',
    body,
  });
}

export function getHostSettings(signal?: AbortSignal): Promise<HostSettingsResponse> {
  return apiRequest<HostSettingsResponse>('/api/v1/host/settings', { signal });
}

export function saveHostSettings(patch: Record<string, unknown>): Promise<HostSettingsResponse> {
  return apiRequest<HostSettingsResponse>('/api/v1/host/settings', {
    method: 'PUT',
    body: { patch },
  });
}

export function getPluginSettings(
  pluginId: string,
  signal?: AbortSignal,
): Promise<PluginSettingsResponse>;
export function getPluginSettings(
  pluginId: string,
  scope?: 'web' | 'all',
  signal?: AbortSignal,
): Promise<PluginSettingsResponse>;
export function getPluginSettings(
  pluginId: string,
  scopeOrSignal?: 'web' | 'all' | AbortSignal,
  maybeSignal?: AbortSignal,
): Promise<PluginSettingsResponse> {
  const scope = typeof scopeOrSignal === 'string' ? scopeOrSignal : undefined;
  const signal = typeof scopeOrSignal === 'string' ? maybeSignal : scopeOrSignal;
  return apiRequest<PluginSettingsResponse>(
    `/api/v1/host/plugins/${encodeURIComponent(pluginId)}/settings${buildQuery({ scope })}`,
    { signal },
  );
}

export function savePluginSettings(
  pluginId: string,
  patch: Record<string, unknown>,
): Promise<PluginSettingsResponse> {
  return apiRequest<PluginSettingsResponse>(
    `/api/v1/host/plugins/${encodeURIComponent(pluginId)}/settings`,
    {
      method: 'PUT',
      body: { patch },
    },
  );
}

export function runHostCommand(cmdId: string, req: RunCommandRequest = {}): Promise<RunCommandResponse> {
  return apiRequest<RunCommandResponse>(`/api/v1/host/commands/${encodeURIComponent(cmdId)}`, {
    method: 'POST',
    body: req,
  });
}

export function getHostDoctor(signal?: AbortSignal): Promise<DoctorReport> {
  return apiRequest<DoctorReport>('/api/v1/host/doctor', { signal });
}

export function getHostUpdates(signal?: AbortSignal): Promise<HostUpdatesStatusResponse> {
  return apiRequest<HostUpdatesStatusResponse>('/api/v1/host/updates', { signal });
}

export async function checkHostUpdates(
  body: HostUpdatesCheckRequest = {},
): Promise<HostUpdatesCheckResponse> {
  try {
    return await apiRequest<HostUpdatesCheckResponse>('/api/v1/host/updates/check', {
      method: 'POST',
      body,
    });
  } catch (err) {
    if (err instanceof ApiError && err.payload && typeof err.payload === 'object') {
      const parsed = err.payload as HostUpdatesCheckResponse;
      const firstErr = Array.isArray(parsed.errors) ? parsed.errors[0] : null;
      if (firstErr) {
        const code = firstErr.errorCode || firstErr.code || err.code;
        const msg = firstErr.errorMessage || firstErr.message || code;
        throw new ApiError(msg, err.status, code, parsed);
      }
    }
    throw err;
  }
}

export async function applyHostUpdates(
  body: HostUpdatesApplyRequest,
): Promise<HostUpdatesApplyResponse> {
  try {
    return await apiRequest<HostUpdatesApplyResponse>('/api/v1/host/updates/apply', {
      method: 'POST',
      body,
    });
  } catch (err) {
    if (err instanceof ApiError && err.payload && typeof err.payload === 'object') {
      const parsed = err.payload as Record<string, unknown>;
      if (parsed.needsPermissionConfirm || parsed.needsMajorConfirm || Array.isArray(parsed.results)) {
        return parsed as unknown as HostUpdatesApplyResponse;
      }
    }
    throw err;
  }
}

export function rollbackHostUpdate(
  body: { target: string },
): Promise<HostUpdatesRollbackResponse> {
  return apiRequest<HostUpdatesRollbackResponse>('/api/v1/host/updates/rollback', {
    method: 'POST',
    body,
  });
}

export function pinHostPlugin(
  body: { pluginId: string; pinned: boolean },
): Promise<HostUpdatesPinResponse> {
  return apiRequest<HostUpdatesPinResponse>('/api/v1/host/updates/pin', {
    method: 'POST',
    body,
  });
}

export function saveHostUpdateSettings(
  patch: Partial<HostUpdateSettings>,
): Promise<HostSettingsResponse> {
  return apiRequest<HostSettingsResponse>('/api/v1/host/update-settings', {
    method: 'PUT',
    body: { patch },
  });
}

export interface GetTopbarParams {
  cascadeId?: string | null;
  isNewChat?: boolean;
}

export function getTopbar(
  paramsOrSignal?: GetTopbarParams | AbortSignal,
  signal?: AbortSignal,
): Promise<TopbarResponse> {
  const isSignal = isAbortSignalLike(paramsOrSignal);
  const resolvedSignal = isSignal ? paramsOrSignal : signal;
  const params = isSignal ? undefined : paramsOrSignal;
  const cascadeId =
    typeof params?.cascadeId === 'string' && params.cascadeId.trim()
      ? params.cascadeId.trim()
      : undefined;
  const isNewChat = !cascadeId && params?.isNewChat === true ? '1' : undefined;
  const qs = buildQuery({ cascadeId, isNewChat });
  return apiRequest<TopbarResponse>(`/api/v1/topbar${qs}`, { signal: resolvedSignal });
}

export function dismissQuotaAlert(
  alertId: string,
): Promise<{ ok: boolean; dismissed?: boolean; activeAlerts?: Array<Record<string, unknown>> }> {
  return apiRequest('/api/v1/quota/alerts/dismiss', {
    method: 'POST',
    body: JSON.stringify({ id: alertId }),
  });
}

export function getRemoteStatus(signal?: AbortSignal): Promise<RemoteStatusResponse> {
  return apiRequest<RemoteStatusResponse>('/api/v1/remote/status', { signal });
}

export function getWebAccessStatus(signal?: AbortSignal): Promise<WebAccessStatusResponse> {
  return apiRequest<WebAccessStatusResponse>('/api/v1/web/status', { signal });
}

export function createChannelSwitchTicket(
  targetChannel: AccessChannel,
  sessionId?: string | null,
): Promise<SwitchTicketResponse> {
  return apiRequest<SwitchTicketResponse>('/api/v1/web/switch-ticket', {
    method: 'POST',
    body: {
      targetChannel,
      ...(sessionId ? { sessionId } : {}),
    },
  });
}

export function authenticateWithToken(token: string): Promise<WebAuthResponse> {
  return apiRequest<WebAuthResponse>('/api/v1/web/auth', {
    method: 'POST',
    body: { token },
  });
}

export function getPinStatus(signal?: AbortSignal): Promise<PinStatusResponse> {
  return apiRequest<PinStatusResponse>('/api/v1/auth/pin-status', { signal });
}

export function verifyPin(pin: string): Promise<VerifyPinResponse> {
  return apiRequest<VerifyPinResponse>('/api/v1/auth/verify-pin', {
    method: 'POST',
    body: { pin },
    interactiveConfirm: false,
  });
}

export async function probeChannelPing(
  probeUrl: string,
  timeoutMs = 2000,
): Promise<{ state: 'ok' | 'timeout' | 'unreachable'; rttMs?: number }> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
  try {
    const sep = probeUrl.includes('?') ? '&' : '?';
    const res = await fetch(`${probeUrl}${sep}_=${Date.now()}`, {
      method: 'GET',
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
      signal: controller.signal,
    });
    const end = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!res.ok) {
      return { state: 'unreachable' };
    }
    return {
      state: 'ok',
      rttMs: Math.max(1, Math.round(end - start)),
    };
  } catch (err) {
    const isAbort =
      controller.signal.aborted ||
      (err instanceof Error && err.name === 'AbortError');
    return { state: isAbort ? 'timeout' : 'unreachable' };
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export async function copyTextWithFallback(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback for non-secure HTTP LAN contexts
  }
  if (typeof document === 'undefined' || !document.body) return false;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', 'true');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  let copied = false;
  try {
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    copied = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
  } catch {
    copied = false;
  } finally {
    textarea.remove();
  }
  return copied;
}

export interface SessionStreamHandlers {
  onDelta?: (payload: SseDeltaPayload, lastEventId?: string) => void;
  onQueueUpdate?: (payload: SseQueueUpdatePayload, lastEventId?: string) => void;
  onStatePatch?: (payload: SseStatePatchPayload, lastEventId?: string) => void;
  onHostEvent?: (payload: SseHostEventPayload, lastEventId?: string) => void;
  onOrgUpdated?: (payload: SseOrgUpdatedPayload, lastEventId?: string) => void;
  onWorktreeUpdated?: (payload: SseWorktreeUpdatedPayload, lastEventId?: string) => void;
  onTaskUpdated?: (payload: SseTaskUpdatedPayload, lastEventId?: string) => void;
  onProjectJob?: (payload: RemoteProvisionJob, lastEventId?: string) => void;
  onResync?: (payload: SseResyncPayload) => void;
  onHeartbeat?: (payload: SseHeartbeatPayload) => void;
  onOpen?: () => void;
  onError?: (event: Event) => void;
}

function parseSseJson<T>(event: Event): T | null {
  const msg = event as MessageEvent<string>;
  if (typeof msg.data !== 'string' || !msg.data) return null;
  try {
    return JSON.parse(msg.data) as T;
  } catch {
    return null;
  }
}

export function subscribeSessionStream(
  sessionId: string | null | undefined,
  handlers: SessionStreamHandlers,
): () => void {
  const url = resolveApiUrl(`/api/v1/stream${buildQuery({ sessionId: sessionId || undefined })}`);
  const es = new EventSource(url, { withCredentials: true });

  if (handlers.onOpen) {
    es.addEventListener('open', () => handlers.onOpen?.());
  }
  if (handlers.onError) {
    es.addEventListener('error', (ev) => handlers.onError?.(ev));
  }

  es.addEventListener('session.delta', (ev) => {
    const payload = parseSseJson<SseDeltaPayload>(ev);
    if (payload) handlers.onDelta?.(payload, (ev as MessageEvent).lastEventId);
  });

  es.addEventListener('queue.update', (ev) => {
    const payload = parseSseJson<SseQueueUpdatePayload>(ev);
    if (payload) handlers.onQueueUpdate?.(payload, (ev as MessageEvent).lastEventId);
  });

  es.addEventListener('state.patch', (ev) => {
    const payload = parseSseJson<SseStatePatchPayload>(ev);
    if (payload) handlers.onStatePatch?.(payload, (ev as MessageEvent).lastEventId);
  });

  es.addEventListener('host.event', (ev) => {
    const payload = parseSseJson<SseHostEventPayload>(ev);
    if (payload) handlers.onHostEvent?.(payload, (ev as MessageEvent).lastEventId);
  });

  es.addEventListener('org.updated', (ev) => {
    const payload = parseSseJson<SseOrgUpdatedPayload>(ev);
    if (payload) handlers.onOrgUpdated?.(payload, (ev as MessageEvent).lastEventId);
  });

  es.addEventListener('worktree.updated', (ev) => {
    const payload = parseSseJson<SseWorktreeUpdatedPayload>(ev);
    if (payload) handlers.onWorktreeUpdated?.(payload, (ev as MessageEvent).lastEventId);
  });

  es.addEventListener('task.updated', (ev) => {
    const payload = parseSseJson<SseTaskUpdatedPayload>(ev);
    if (payload) handlers.onTaskUpdated?.(payload, (ev as MessageEvent).lastEventId);
  });

  es.addEventListener('project.job', (ev) => {
    const payload = parseSseJson<RemoteProvisionJob>(ev);
    if (payload) handlers.onProjectJob?.(payload, (ev as MessageEvent).lastEventId);
  });

  es.addEventListener('session.resync', (ev) => {
    const payload = parseSseJson<SseResyncPayload>(ev);
    if (payload) handlers.onResync?.(payload);
  });

  es.addEventListener('heartbeat', (ev) => {
    const payload = parseSseJson<SseHeartbeatPayload>(ev);
    if (payload) handlers.onHeartbeat?.(payload);
  });

  return () => {
    es.close();
  };
}

export function getComposerState(signal?: AbortSignal): Promise<ComposerStateResponse> {
  return apiRequest<ComposerStateResponse>('/api/v1/composer/state', { signal });
}

export function optimizePrompt(text: string): Promise<OptimizePromptResponse> {
  return apiRequest<OptimizePromptResponse>('/api/v1/composer/optimize', {
    method: 'POST',
    body: { text },
  });
}

export function exportSessionMarkdown(
  cascadeId: string,
  title?: string,
  events?: SessionEvent[],
): Promise<ExportMarkdownResponse> {
  return apiRequest<ExportMarkdownResponse>('/api/v1/composer/export', {
    method: 'POST',
    body: { cascadeId, title, events },
  });
}

export interface ListTerminalSessionsOptions {
  cwd?: string;
}

export function listTerminalSessions(
  optsOrSignal?: ListTerminalSessionsOptions | AbortSignal,
  signal?: AbortSignal,
): Promise<TerminalSessionsListResponse> {
  const resolvedSignal = isAbortSignalLike(optsOrSignal) ? optsOrSignal : signal;
  const opts = isAbortSignalLike(optsOrSignal) ? undefined : optsOrSignal;
  const qs = buildQuery({
    cwd: opts?.cwd?.trim() || undefined,
  });
  return apiRequest<TerminalSessionsListResponse>(`/api/v1/terminal/sessions${qs}`, {
    signal: resolvedSignal,
  });
}

export function createTerminalSession(
  req: CreateTerminalSessionRequest = {},
): Promise<CreateTerminalSessionResponse> {
  return apiRequest<CreateTerminalSessionResponse>('/api/v1/terminal/sessions', {
    method: 'POST',
    body: req,
  });
}

export interface TerminalStreamHandlers {
  afterSeq?: number;
  onOutput?: (payload: TerminalSseOutputEvent, lastEventId?: string) => void;
  onExit?: (payload: TerminalSseExitEvent) => void;
  onOpen?: () => void;
  onError?: (event: Event) => void;
}

export function subscribeTerminalStream(
  sessionId: string,
  handlers: TerminalStreamHandlers,
): () => void {
  const query = buildQuery({ afterSeq: handlers.afterSeq });
  const url = resolveApiUrl(`/api/v1/terminal/sessions/${encodeURIComponent(sessionId)}/stream${query}`);
  const es = new EventSource(url, { withCredentials: true });

  if (handlers.onOpen) {
    es.addEventListener('open', () => handlers.onOpen?.());
  }
  if (handlers.onError) {
    es.addEventListener('error', (ev) => handlers.onError?.(ev));
  }
  es.addEventListener('pty.output', (ev) => {
    const payload = parseSseJson<TerminalSseOutputEvent>(ev);
    if (payload) handlers.onOutput?.(payload, (ev as MessageEvent).lastEventId);
  });
  es.addEventListener('pty.exit', (ev) => {
    const payload = parseSseJson<TerminalSseExitEvent>(ev);
    if (payload) handlers.onExit?.(payload);
  });

  return () => {
    es.close();
  };
}

export function sendTerminalInput(
  sessionId: string,
  data: string,
  opts?: { confirmToken?: string; onConfirmTokenRenewed?: (token: string) => void },
): Promise<TerminalInputResponse> {
  return apiRequest<TerminalInputResponse>(
    `/api/v1/terminal/sessions/${encodeURIComponent(sessionId)}/input`,
    {
      method: 'POST',
      body: { data },
      confirmToken: opts?.confirmToken,
      onConfirmTokenRenewed: opts?.onConfirmTokenRenewed,
    },
  );
}

export function resizeTerminalSession(
  sessionId: string,
  cols: number,
  rows: number,
  opts?: { confirmToken?: string; onConfirmTokenRenewed?: (token: string) => void },
): Promise<TerminalResizeResponse> {
  return apiRequest<TerminalResizeResponse>(
    `/api/v1/terminal/sessions/${encodeURIComponent(sessionId)}/resize`,
    {
      method: 'POST',
      body: { cols, rows },
      confirmToken: opts?.confirmToken,
      onConfirmTokenRenewed: opts?.onConfirmTokenRenewed,
    },
  );
}

export function closeTerminalSession(sessionId: string): Promise<TerminalCloseResponse> {
  return apiRequest<TerminalCloseResponse>(
    `/api/v1/terminal/sessions/${encodeURIComponent(sessionId)}`,
    { method: 'DELETE' },
  );
}

export interface SideChatStreamHandlers {
  signal?: AbortSignal;
  onMeta?: (payload: SideChatMetaEvent) => void;
  onDelta?: (payload: SideChatDeltaEvent) => void;
  onDone?: (payload: SideChatDoneEvent) => void;
  onError?: (payload: SideChatErrorEvent) => void;
}

export async function streamSideChatCompletion(
  req: SideChatCompletionRequest,
  handlers: SideChatStreamHandlers,
  extraHeaders: Record<string, string> = {},
): Promise<void> {
  const path = '/api/v1/side-chat/completions';
  const headers: Record<string, string> = {
    Accept: 'text/event-stream',
    'Content-Type': 'application/json',
    'X-Agy-Csrf': '1',
    ...extraHeaders,
  };
  let usedCachedSessionConfirm = false;
  if (!headers['X-Agy-Confirm']) {
    const sessionConfirm = getSessionConfirmToken();
    if (sessionConfirm) {
      headers['X-Agy-Confirm'] = sessionConfirm;
      usedCachedSessionConfirm = true;
    }
  }

  const response = await fetch(resolveApiUrl(path), {
    method: 'POST',
    credentials: 'same-origin',
    headers,
    body: JSON.stringify(req),
    signal: handlers.signal,
  });

  if (!response.ok) {
    const text = await response.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      const raw = JSON.parse(text);
      if (raw && typeof raw === 'object') parsed = raw as Record<string, unknown>;
    } catch {
      parsed = null;
    }

    const confirmToken =
      response.status === 403 && parsed?.error === 'CONFIRMATION_REQUIRED'
        ? parsed.confirmToken
        : null;
    if (confirmToken && usedCachedSessionConfirm) {
      clearSessionConfirmToken();
    }
    if (
      typeof confirmToken === 'string' &&
      confirmToken &&
      !extraHeaders['X-Agy-Confirm'] &&
      confirmWriteHandler
    ) {
      const challengedAt = Date.now();
      const sessionConfirmToken =
        typeof parsed?.sessionConfirmToken === 'string' && parsed.sessionConfirmToken
          ? parsed.sessionConfirmToken
          : undefined;
      const sessionConfirmExpiresAt =
        typeof parsed?.sessionConfirmExpiresAt === 'number' &&
        Number.isFinite(parsed.sessionConfirmExpiresAt)
          ? parsed.sessionConfirmExpiresAt
          : undefined;
      const challenge: WriteConfirmChallenge = {
        action: typeof parsed?.action === 'string' && parsed.action ? parsed.action : `POST ${path}`,
        channel: typeof parsed?.channel === 'string' && parsed.channel ? parsed.channel : 'cloudflare',
        confirmToken,
        sessionConfirmToken,
        sessionConfirmExpiresAt,
        confirmScope: sessionConfirmToken ? 'session' : 'action',
        confirmHint: typeof parsed?.confirmHint === 'string' ? parsed.confirmHint : undefined,
        method: 'POST',
        path,
      };
      const { approved, tokenToUse } = await resolveSessionOrActionConfirm(
        challenge,
        challengedAt,
        handlers.signal,
      );
      if (!approved || !tokenToUse) {
        throw new ApiError('CONFIRMATION_CANCELLED', 403, 'CONFIRMATION_CANCELLED', parsed);
      }
      return streamSideChatCompletion(req, handlers, {
        ...extraHeaders,
        'X-Agy-Confirm': tokenToUse,
      });
    }

    const code = typeof parsed?.error === 'string' ? parsed.error : `HTTP_${response.status}`;
    const msg = typeof parsed?.message === 'string' ? parsed.message : code;
    throw new ApiError(msg, response.status, code, parsed);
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
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      return;
    }
    if (eventName === 'meta' && parsed) handlers.onMeta?.(parsed as SideChatMetaEvent);
    else if (eventName === 'delta' && parsed) handlers.onDelta?.(parsed as SideChatDeltaEvent);
    else if (eventName === 'done' && parsed) handlers.onDone?.(parsed as SideChatDoneEvent);
    else if (eventName === 'error' && parsed) handlers.onError?.(parsed as SideChatErrorEvent);
  };

  if (!response.body) {
    const full = await response.text();
    for (const block of full.split('\n\n')) processBlock(block);
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        processBlock(block);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const block of buffer.split('\n\n')) processBlock(block);
    }
  } finally {
    reader.releaseLock?.();
  }
}

export function cancelSideChat(requestId: string): Promise<SideChatCancelResponse> {
  return apiRequest<SideChatCancelResponse>('/api/v1/side-chat/cancel', {
    method: 'POST',
    body: { requestId },
    interactiveConfirm: false,
  });
}

export interface ListBackgroundTasksParams {
  sessionId?: string | null;
  project?: string | null;
}

function isAbortSignalLike(value: unknown): value is AbortSignal {
  return (
    typeof value === 'object' &&
    value !== null &&
    'aborted' in value &&
    typeof (value as AbortSignal).addEventListener === 'function'
  );
}

export function listBackgroundTasks(
  paramsOrSignal?: ListBackgroundTasksParams | AbortSignal,
  signal?: AbortSignal,
): Promise<BackgroundTasksListResponse> {
  const resolvedSignal = isAbortSignalLike(paramsOrSignal) ? paramsOrSignal : signal;
  const params = isAbortSignalLike(paramsOrSignal) ? undefined : paramsOrSignal;
  const qs = buildQuery({
    sessionId: params?.sessionId?.trim() || undefined,
    project: params?.project?.trim() || undefined,
  });
  return apiRequest<BackgroundTasksListResponse>(`/api/v1/tasks${qs}`, {
    signal: resolvedSignal,
  });
}

export function getBackgroundTaskDetail(
  taskId: string,
  signal?: AbortSignal,
): Promise<BackgroundTaskDetailResponse> {
  return apiRequest<BackgroundTaskDetailResponse>(
    `/api/v1/tasks/${encodeURIComponent(taskId)}`,
    { signal },
  );
}

export function stopBackgroundTask(taskId: string): Promise<StopBackgroundTaskResponse> {
  return apiRequest<StopBackgroundTaskResponse>(
    `/api/v1/tasks/${encodeURIComponent(taskId)}/stop`,
    {
      method: 'POST',
      body: {},
    },
  );
}

export function getPetState(signal?: AbortSignal): Promise<PetStateResponse> {
  return apiRequest<PetStateResponse>('/api/v1/pet/state', { signal });
}

export function interactPet(payload: PetInteractRequest): Promise<Record<string, unknown>> {
  return apiRequest<Record<string, unknown>>('/api/v1/pet/interact', {
    method: 'POST',
    body: payload,
    interactiveConfirm: false,
  });
}

export function importPetTheme(payload: {
  fileName: string;
  jsonText?: string;
  svgText?: string;
  archiveBase64?: string;
}): Promise<{ ok: boolean; theme?: PetThemeSummary; error?: string }> {
  return apiRequest<{ ok: boolean; theme?: PetThemeSummary; error?: string }>('/api/v1/pet/themes', {
    method: 'POST',
    body: payload,
  });
}

export function deletePetTheme(themeId: string): Promise<{ ok: boolean; error?: string }> {
  return apiRequest<{ ok: boolean; error?: string }>(
    `/api/v1/pet/themes/${encodeURIComponent(themeId)}`,
    {
      method: 'DELETE',
    },
  );
}

export function scanCustomizations(
  workspaceRoot?: string,
  signal?: AbortSignal,
): Promise<CustomizationScanResponse> {
  return apiRequest<CustomizationScanResponse>(
    `/api/v1/customizations/scan${buildQuery({ workspaceRoot })}`,
    { signal },
  );
}

export function toggleCustomization(body: Record<string, unknown>): Promise<CustomizationScanResponse> {
  return apiRequest<CustomizationScanResponse>('/api/v1/customizations/toggle', {
    method: 'POST',
    body,
  });
}

export function installCustomization(body: Record<string, unknown>): Promise<CustomizationScanResponse> {
  return apiRequest<CustomizationScanResponse>('/api/v1/customizations/install', {
    method: 'POST',
    body,
  });
}

export function uninstallCustomization(body: Record<string, unknown>): Promise<CustomizationScanResponse> {
  return apiRequest<CustomizationScanResponse>('/api/v1/customizations/uninstall', {
    method: 'POST',
    body,
  });
}

export function migrateCustomization(body: Record<string, unknown>): Promise<CustomizationScanResponse> {
  return apiRequest<CustomizationScanResponse>('/api/v1/customizations/migrate', {
    method: 'POST',
    body,
  });
}

export function readCustomizationContent(body: Record<string, unknown>): Promise<CustomizationContentResponse> {
  return apiRequest<CustomizationContentResponse>('/api/v1/customizations/read-content', {
    method: 'POST',
    body,
  });
}

export function readMcpConfig(params?: {
  serverName?: string;
  configPath?: string;
}): Promise<CustomizationMcpConfigResponse> {
  return apiRequest<CustomizationMcpConfigResponse>(
    `/api/v1/customizations/mcp/read${buildQuery({
      serverName: params?.serverName,
      configPath: params?.configPath,
    })}`,
  );
}

export function saveMcpConfig(body: Record<string, unknown>): Promise<CustomizationMcpConfigResponse> {
  return apiRequest<CustomizationMcpConfigResponse>('/api/v1/customizations/mcp/save', {
    method: 'POST',
    body,
  });
}

export function listMcpBackups(): Promise<CustomizationMcpBackupsResponse> {
  return apiRequest<CustomizationMcpBackupsResponse>('/api/v1/customizations/mcp/backups');
}

export function rollbackMcpConfig(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  return apiRequest<Record<string, unknown>>('/api/v1/customizations/mcp/rollback', {
    method: 'POST',
    body,
  });
}

export const apiClient = {
  getHealth,
  listSessions,
  markSessionRead,
  renameSession,
  forkSession,
  createSession,
  pinSession,
  getSessionOrg,
  setOrgNodeCollapsed,
  toggleOrgPin,
  mutateOrgGroup,
  reorderOrg,
  archiveSession,
  deleteSession,
  browseWorkspace,
  mkdirWorkspace,
  getRemotePreflight,
  listGithubRepos,
  startRemoteProjectJob,
  getRemoteProjectJob,
  cancelRemoteProjectJob,
  assignSessionProject,
  listProjects,
  createProject,
  updateProject,
  deleteProject,
  createProjectGroup,
  updateProjectGroup,
  deleteProjectGroup,
  setDefaultSessionPath,
  authorizeWorkspaceRoot,
  getSessionDetail,
  sendMessage,
  listSessionQueue,
  removeQueuedMessage,
  steerQueuedMessage,
  cancelSession,
  approveStep,
  answerQuestion,
  listModels,
  getFsTree,
  readFsFile,
  writeFsFile,
  mkdirFs,
  renameFsPath,
  deleteFsPath,
  getGitDiff,
  getGitWorktrees,
  gitStage,
  gitCommit,
  gitPush,
  gitWorktree,
  listArtifacts,
  readArtifact,
  getArtifactRawUrl,
  listArtifactPreviewers,
  renderPluginArtifactPreview,
  getHostLocale,
  setHostLocale,
  getHostPlugins,
  runHostPluginAction,
  reloadHostPlugin,
  reloadAllHostPlugins,
  restartHostDaemon,
  getHostSettings,
  saveHostSettings,
  getPluginSettings,
  savePluginSettings,
  runHostCommand,
  getHostDoctor,
  getHostUpdates,
  checkHostUpdates,
  applyHostUpdates,
  rollbackHostUpdate,
  pinHostPlugin,
  saveHostUpdateSettings,
  getTopbar,
  dismissQuotaAlert,
  getRemoteStatus,
  getWebAccessStatus,
  createChannelSwitchTicket,
  authenticateWithToken,
  getPinStatus,
  verifyPin,
  probeChannelPing,
  copyTextWithFallback,
  getAppBasePrefix,
  resolveApiUrl,
  getComposerState,
  optimizePrompt,
  exportSessionMarkdown,
  subscribeSessionStream,
  listTerminalSessions,
  createTerminalSession,
  subscribeTerminalStream,
  sendTerminalInput,
  resizeTerminalSession,
  closeTerminalSession,
  streamSideChatCompletion,
  cancelSideChat,
  listBackgroundTasks,
  getBackgroundTaskDetail,
  stopBackgroundTask,
  getPetState,
  interactPet,
  importPetTheme,
  deletePetTheme,
  scanCustomizations,
  toggleCustomization,
  installCustomization,
  uninstallCustomization,
  migrateCustomization,
  readCustomizationContent,
  readMcpConfig,
  saveMcpConfig,
  listMcpBackups,
  rollbackMcpConfig,
  listApprovals,
  resolveApproval,
  listWorktreeSessions,
  getSessionConfirmToken,
  clearSessionConfirmToken,
  setConfirmWriteHandler,
};
