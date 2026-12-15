import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionEvent, SseDeltaPayload } from './types';
import { ThemeProvider } from './theme/ThemeProvider';
import { I18nProvider } from './i18n';

const mockSseCallbacks: {
  onOpen?: () => void;
  onError?: () => void;
  onHeartbeat?: () => void;
  onDelta?: (delta: SseDeltaPayload) => void;
  onResync?: () => void;
  onStatePatch?: (patch: { key: string; value: unknown }) => void;
  onTaskUpdated?: (payload: { runningCount: number }) => void;
} = {};

const mocks = vi.hoisted(() => ({
  getHealth: vi.fn(),
  listSessions: vi.fn(),
  markSessionRead: vi.fn(),
  createSession: vi.fn(),
  listModels: vi.fn(),
  getTopbar: vi.fn(),
  getPluginSettings: vi.fn(),
  getHostLocale: vi.fn(),
  listProjects: vi.fn(),
  getComposerState: vi.fn(),
  getRemoteStatus: vi.fn(),
  getWebAccessStatus: vi.fn(),
  authenticateWithToken: vi.fn(),
  getPinStatus: vi.fn(),
  verifyPin: vi.fn(),
  listBackgroundTasks: vi.fn(),
  getSessionDetail: vi.fn(),
  sendMessage: vi.fn(),
  cancelSession: vi.fn(),
  getGitDiff: vi.fn(),
  getFsTree: vi.fn(),
  listArtifacts: vi.fn(),
  subscribeSessionStream: vi.fn(),
  setConfirmWriteHandler: vi.fn(),
  toggleOrgPin: vi.fn(),
  mutateOrgGroup: vi.fn(),
  reorderOrg: vi.fn(),
  archiveSession: vi.fn(),
  deleteSession: vi.fn(),
  browseWorkspace: vi.fn(),
  mkdirWorkspace: vi.fn(),
  getRemotePreflight: vi.fn(),
  listGithubRepos: vi.fn(),
  startRemoteProjectJob: vi.fn(),
  getRemoteProjectJob: vi.fn(),
  cancelRemoteProjectJob: vi.fn(),
}));

vi.mock('./api/client', () => {
  class MockApiError extends Error {
    status: number;
    code: string;
    payload?: unknown;
    constructor(message: string, status = 500, code = 'API_ERROR', payload?: unknown) {
      super(message);
      this.status = status;
      this.code = code;
      this.payload = payload;
    }
  }
  return {
    ApiError: MockApiError,
    apiClient: {
      getHealth: mocks.getHealth,
      listSessions: mocks.listSessions,
      markSessionRead: mocks.markSessionRead,
      createSession: mocks.createSession,
      pinSession: vi.fn().mockResolvedValue({ ok: true }),
      toggleOrgPin: mocks.toggleOrgPin.mockResolvedValue({ ok: true, pinned: true, pinnedAt: null }),
      mutateOrgGroup: mocks.mutateOrgGroup.mockResolvedValue({ ok: true }),
      reorderOrg: mocks.reorderOrg.mockResolvedValue({ ok: true }),
      archiveSession: mocks.archiveSession.mockResolvedValue({ ok: true, archived: true, unpinned: false }),
      deleteSession: mocks.deleteSession.mockResolvedValue({ ok: true, deletionMode: 'host_deleted', hostCleaned: true }),
      browseWorkspace: mocks.browseWorkspace.mockResolvedValue({ ok: true, entries: [], breadcrumbs: [], shortcuts: [], exists: true, requestedPath: '', resolvedPath: '', willCreateRelative: '', parentPath: null }),
      mkdirWorkspace: mocks.mkdirWorkspace.mockResolvedValue({ ok: true, name: 'x', path: '/x', parentPath: '/' }),
      getRemotePreflight: mocks.getRemotePreflight.mockResolvedValue({ ok: true }),
      listGithubRepos: mocks.listGithubRepos.mockResolvedValue({ ok: true, repos: [] }),
      startRemoteProjectJob: mocks.startRemoteProjectJob,
      getRemoteProjectJob: mocks.getRemoteProjectJob,
      cancelRemoteProjectJob: mocks.cancelRemoteProjectJob,
      assignSessionProject: vi.fn().mockResolvedValue({ ok: true }),
      listProjects: mocks.listProjects,
      createProject: vi.fn().mockResolvedValue({ ok: true }),
      updateProject: vi.fn().mockResolvedValue({ ok: true }),
      deleteProject: vi.fn().mockResolvedValue({ ok: true }),
      createProjectGroup: vi.fn().mockResolvedValue({ ok: true }),
      updateProjectGroup: vi.fn().mockResolvedValue({ ok: true }),
      deleteProjectGroup: vi.fn().mockResolvedValue({ ok: true }),
      setDefaultSessionPath: vi.fn().mockResolvedValue({ ok: true }),
      authorizeWorkspaceRoot: vi.fn().mockResolvedValue({ ok: true }),
      getSessionDetail: mocks.getSessionDetail,
      sendMessage: mocks.sendMessage,
      cancelSession: mocks.cancelSession,
      approveStep: vi.fn().mockResolvedValue({ ok: true, supported: true }),
      listModels: mocks.listModels,
      getFsTree: mocks.getFsTree,
      readFsFile: vi.fn().mockResolvedValue({ ok: true, content: '' }),
      writeFsFile: vi.fn().mockResolvedValue({ ok: true }),
      getGitDiff: mocks.getGitDiff,
      listArtifacts: mocks.listArtifacts,
      readArtifact: vi.fn().mockResolvedValue({ ok: true, content: '' }),
      getArtifactRawUrl: vi.fn().mockReturnValue(''),
      listArtifactPreviewers: vi.fn().mockResolvedValue({ ok: true, previewers: [] }),
      renderPluginArtifactPreview: vi.fn().mockResolvedValue({ ok: true, html: '' }),
      getHostLocale: mocks.getHostLocale,
      setHostLocale: vi.fn().mockResolvedValue({ ok: true }),
      getHostPlugins: vi.fn().mockResolvedValue({ ok: true, plugins: [] }),
      runHostPluginAction: vi.fn().mockResolvedValue({ ok: true }),
      getHostSettings: vi.fn().mockResolvedValue({ ok: true, values: {} }),
      saveHostSettings: vi.fn().mockResolvedValue({ ok: true }),
      getPluginSettings: mocks.getPluginSettings,
      savePluginSettings: vi.fn().mockResolvedValue({ ok: true }),
      runHostCommand: vi.fn().mockResolvedValue({ ok: true }),
      getHostDoctor: vi.fn().mockResolvedValue({ ok: true, checks: [] }),
      getTopbar: mocks.getTopbar,
      getRemoteStatus: mocks.getRemoteStatus,
      getWebAccessStatus: mocks.getWebAccessStatus,
      listBackgroundTasks: mocks.listBackgroundTasks,
      stopBackgroundTask: vi.fn().mockResolvedValue({ ok: true, alreadyFinished: false }),
      listTerminalSessions: vi.fn().mockResolvedValue({
        ok: true,
        runtimeAvailable: true,
        writable: true,
        requiredPermission: 'L2',
        maxSessions: 8,
        sessions: [],
      }),
      subscribeTerminalStream: vi.fn(() => () => {}),
      streamSideChatCompletion: vi.fn().mockResolvedValue(undefined),
      cancelSideChat: vi.fn().mockResolvedValue({ ok: true, cancelled: true }),
      authenticateWithToken: mocks.authenticateWithToken,
      getPinStatus: mocks.getPinStatus,
      verifyPin: mocks.verifyPin,
      getComposerState: mocks.getComposerState,
      optimizePrompt: vi.fn().mockResolvedValue({ ok: true, optimizedText: '' }),
      exportSessionMarkdown: vi.fn().mockResolvedValue({ ok: true, markdown: '' }),
      subscribeSessionStream: mocks.subscribeSessionStream,
      setConfirmWriteHandler: mocks.setConfirmWriteHandler,
    },
  };
});

import { App, mergeEventsBySeq, reconcileFullSessionEvents } from './App';
import { ApiError } from './api/client';

function makeUserEvent(seq: number, text: string, extraPayload: Record<string, unknown> = {}): SessionEvent {
  return {
    seq,
    kind: 'user',
    status: seq < 0 ? 'pending' : 'done',
    rawType: 'CORTEX_STEP_TYPE_USER_INPUT',
    payload: {
      text,
      userResponse: text,
      items: [{ text }],
      ...extraPayload,
    },
  };
}

function makeAssistantEvent(seq: number, response: string): SessionEvent {
  return {
    seq,
    kind: 'thinking_and_text',
    status: 'done',
    rawType: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
    payload: { response },
  };
}

function renderApp() {
  return render(
    <ThemeProvider>
      <I18nProvider defaultLocale="en">
        <App />
      </I18nProvider>
    </ThemeProvider>,
  );
}

describe('mergeEventsBySeq & reconcileFullSessionEvents', () => {
  it('keeps real events sorted ascending before negative optimistic events in insertion order', () => {
    const prev: SessionEvent[] = [
      makeUserEvent(-1, 'first opt', { clientTempId: 'opt_1', optimistic: true }),
      makeUserEvent(-2, 'second opt', { clientTempId: 'opt_2', optimistic: true }),
      makeUserEvent(0, 'server zero'),
    ];
    const incoming: SessionEvent[] = [makeAssistantEvent(1, 'assistant reply')];

    const merged = mergeEventsBySeq(prev, incoming);
    expect(merged.map((e) => e.seq)).toEqual([0, 1, -1, -2]);
  });

  it('deduplicates optimistic user event by normalized text and falls back to FIFO', () => {
    const prev: SessionEvent[] = [
      makeUserEvent(0, 'old user'),
      makeUserEvent(-1, 'hello   world', { clientTempId: 'opt_1', optimistic: true }),
      makeUserEvent(-2, 'second msg', { clientTempId: 'opt_2', optimistic: true }),
    ];

    // Normalized whitespace match consumes -2 first
    const afterMatch = mergeEventsBySeq(prev, [makeUserEvent(2, 'second\n  msg')]);
    expect(afterMatch.map((e) => e.seq)).toEqual([0, 2, -1]);

    // Existing seq 0 repeated does not consume -1; new seq 3 with different text consumes -1 via FIFO
    const afterRepeat = mergeEventsBySeq(afterMatch, [makeUserEvent(0, 'old user')]);
    expect(afterRepeat.map((e) => e.seq)).toEqual([0, 2, -1]);

    const afterFifo = mergeEventsBySeq(afterRepeat, [makeUserEvent(3, 'normalized by server')]);
    expect(afterFifo.map((e) => e.seq)).toEqual([0, 2, 3]);
  });

  it('reconciles full session refresh without wiping in-flight optimistic events', () => {
    const prev = [makeUserEvent(0, 'history')];
    const optBeforeLoad = makeUserEvent(-1, 'sent before load', {
      clientTempId: 'opt_1',
      optimistic: true,
    });
    const optDuringLoad = makeUserEvent(-2, 'history', {
      clientTempId: 'opt_2',
      optimistic: true,
    });

    // Server does not have opt_1 yet, and opt_2 was created after detailSeqAtStart=1
    const keptBoth = reconcileFullSessionEvents(
      prev,
      [makeUserEvent(0, 'history'), makeAssistantEvent(1, 'reply')],
      [optBeforeLoad, optDuringLoad],
      1,
    );
    expect(keptBoth.map((e) => e.seq)).toEqual([0, 1, -1, -2]);

    // Server now returns seq 2 matching opt_1
    const reconciled = reconcileFullSessionEvents(
      keptBoth,
      [
        makeUserEvent(0, 'history'),
        makeAssistantEvent(1, 'reply'),
        makeUserEvent(2, 'sent before load'),
      ],
      [optBeforeLoad],
      2,
    );
    expect(reconciled.map((e) => e.seq)).toEqual([0, 1, 2]);
  });

  it('appends and patches 200-step tail increments via O(K) fast path and falls back on out-of-order replay', () => {
    const history: SessionEvent[] = Array.from({ length: 200 }, (_, seq) =>
      seq % 2 === 0 ? makeUserEvent(seq, `user-${seq}`) : makeAssistantEvent(seq, `assistant-${seq}`),
    );

    const tailUpdate = makeAssistantEvent(199, 'assistant-199-updated');
    const tailAppend = makeUserEvent(200, 'user-200');
    const fastMerged = mergeEventsBySeq(history, [tailUpdate, tailAppend]);

    expect(fastMerged).toHaveLength(201);
    expect(fastMerged[199]).toEqual(tailUpdate);
    expect(fastMerged[200]).toEqual(tailAppend);
    expect(fastMerged.slice(0, 199)).toEqual(history.slice(0, 199));

    // Out-of-order incoming falls back cleanly to full Map + sort
    const outOfOrder = mergeEventsBySeq(fastMerged, [
      makeAssistantEvent(202, 'assistant-202'),
      makeUserEvent(201, 'user-201'),
    ]);
    expect(outOfOrder.slice(199).map((e) => e.seq)).toEqual([199, 200, 201, 202]);

    // Earlier replay falls back cleanly
    const replayed = mergeEventsBySeq(outOfOrder, [makeAssistantEvent(50, 'user-50-replayed')]);
    expect(replayed).toHaveLength(203);
    expect(replayed[50].payload).toEqual({ response: 'user-50-replayed' });
  });
});

describe('App optimistic send flow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    if (typeof window !== 'undefined' && window.location.search) {
      window.history.replaceState({}, '', window.location.pathname || '/');
    }
    mockSseCallbacks.onOpen = undefined;
    mockSseCallbacks.onError = undefined;
    mockSseCallbacks.onHeartbeat = undefined;
    mockSseCallbacks.onDelta = undefined;
    mockSseCallbacks.onResync = undefined;
    mockSseCallbacks.onStatePatch = undefined;
    mockSseCallbacks.onTaskUpdated = undefined;

    mocks.listBackgroundTasks.mockResolvedValue({
      ok: true,
      runningCount: 0,
      running: [],
      recent: [],
      serverTime: Date.now(),
    });

    mocks.getHealth.mockResolvedValue({
      ok: true,
      rpcConnected: true,
      allowedRoots: ['/workspace/demo'],
      defaultSessionPath: '/workspace/demo',
    });
    mocks.listSessions.mockResolvedValue({
      ok: true,
      sessions: [
        {
          cascadeId: 'sess-1',
          shortId: 'sess-1',
          hasTitle: true,
          titleSource: 'title',
          title: 'Demo Session',
          summary: '',
          status: 'CASCADE_RUN_STATUS_IDLE',
          stepCount: 2,
          lastModifiedTime: '2026-11-25T00:00:00Z',
          createdTime: '2026-11-25T00:00:00Z',
          workspaceUri: 'file:///workspace/demo',
          gitRootUri: null,
          repoName: 'demo',
          branchName: 'main',
          workspaces: [{ workspaceUri: 'file:///workspace/demo' }],
        },
      ],
      hiddenInternalCount: 0,
    });
    mocks.markSessionRead.mockResolvedValue({ ok: true });
    mocks.listModels.mockResolvedValue({
      ok: true,
      defaultModelId: 'model-1',
      models: [
        {
          id: 'model-1',
          model: 'model-1',
          label: 'Demo Model',
          displayName: 'Demo Model',
          maxTokens: 128000,
          disabled: false,
          supportsImages: true,
          isDefault: true,
          quotaInfo: null,
        },
      ],
    });
    mocks.getTopbar.mockResolvedValue({
      ok: true,
      panels: {
        context: { available: false },
        usage: { available: false },
        quota: { available: false },
      },
    });
    mocks.getPluginSettings.mockResolvedValue({ ok: true, values: {} });
    mocks.getHostLocale.mockResolvedValue({
      ok: true,
      locale: 'en',
      supportedLanguages: ['en', 'zh-CN'],
    });
    mocks.listProjects.mockResolvedValue({
      ok: true,
      projects: [],
      groups: [],
      defaultSessionPath: '/workspace/demo',
    });
    mocks.getComposerState.mockResolvedValue({
      ok: true,
      enabled: true,
      settings: {},
      quickPrompts: [],
      frequentPrompts: [],
    });
    mocks.getRemoteStatus.mockResolvedValue({ ok: true, available: false });
    mocks.getWebAccessStatus.mockResolvedValue({
      ok: true,
      channel: 'loopback',
      permissionLevel: 'L0',
      channelEndpoints: {},
    });
    mocks.authenticateWithToken.mockResolvedValue({ ok: true, channel: 'cloudflare' });
    mocks.getSessionDetail.mockResolvedValue({
      ok: true,
      session: {
        cascadeId: 'sess-1',
        trajectoryId: null,
        trajectoryType: null,
        status: 'CASCADE_RUN_STATUS_IDLE',
        numTotalSteps: 2,
        source: null,
        metadata: null,
        generatorMetadata: [],
      },
      events: [
        makeUserEvent(0, 'Initial question'),
        makeAssistantEvent(1, 'Initial answer'),
      ],
    });
    mocks.getGitDiff.mockResolvedValue({ ok: true, isGitRepo: false, branch: '', files: [] });
    mocks.getFsTree.mockResolvedValue({ ok: true, entries: [] });
    mocks.listArtifacts.mockResolvedValue({ ok: true, artifacts: [] });
    mocks.subscribeSessionStream.mockImplementation((_sessionId, callbacks) => {
      Object.assign(mockSseCallbacks, callbacks);
      return () => {};
    });
  });

  it('renders optimistic user bubble immediately while sendMessage is pending, scrolls to bottom, and deduplicates on SSE delta', async () => {
    let resolveSend!: (value: { ok: boolean; cascadeId: string }) => void;
    mocks.sendMessage.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSend = resolve;
        }),
    );

    renderApp();

    await waitFor(
      () => {
        expect(screen.getByTestId('session-event-0')).toBeInTheDocument();
      },
      { timeout: 5000 },
    );

    const scrollArea = screen.getByTestId('session-stream-scroll');
    Object.defineProperty(scrollArea, 'scrollHeight', { value: 900, configurable: true });
    scrollArea.scrollTop = 0;

    const textarea = screen.getByTestId('composer-textarea') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'Ship optimistic UI' } });
    fireEvent.click(screen.getByTestId('composer-send-btn'));

    // Immediately visible in timeline & composer cleared while sendMessage has NOT resolved yet
    await waitFor(
      () => {
        expect(screen.getByTestId('session-event--1')).toBeInTheDocument();
      },
      { timeout: 5000 },
    );
    const optCard = screen.getByTestId('session-event--1');
    expect(optCard).toHaveAttribute('data-optimistic', 'true');
    expect(optCard).toHaveTextContent('Ship optimistic UI');
    expect(textarea.value).toBe('');
    expect(scrollArea.scrollTop).toBe(900);
    expect(screen.getByTestId('composer-cancel-btn')).toBeInTheDocument();

    // SSE delta delivers real USER_INPUT (seq=2) and assistant step (seq=3)
    act(() => {
      mockSseCallbacks.onDelta?.({
        cascadeId: 'sess-1',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        totalSteps: 4,
        events: [
          makeUserEvent(2, 'Ship optimistic UI'),
          makeAssistantEvent(3, 'Working on it.'),
        ],
      });
    });

    expect(screen.queryByTestId('session-event--1')).not.toBeInTheDocument();
    const realCard = screen.getByTestId('session-event-2');
    expect(realCard).toHaveTextContent('Ship optimistic UI');
    expect(screen.getAllByText('Ship optimistic UI')).toHaveLength(1);
    expect(screen.getByTestId('session-event-3')).toHaveTextContent('Working on it.');

    await act(async () => {
      resolveSend({ ok: true, cascadeId: 'sess-1' });
    });
  });

  it('rolls back optimistic bubble, status, error banner, and restores draft on sendMessage failure', async () => {
    let rejectSend!: (err: Error) => void;
    mocks.sendMessage.mockImplementation(
      () =>
        new Promise((_, reject) => {
          rejectSend = reject;
        }),
    );

    renderApp();

    await waitFor(
      () => {
        expect(screen.getByTestId('session-event-0')).toBeInTheDocument();
      },
      { timeout: 5000 },
    );

    const textarea = screen.getByTestId('composer-textarea') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'Failed prompt' } });
    fireEvent.click(screen.getByTestId('composer-send-btn'));

    await waitFor(
      () => {
        expect(screen.getByTestId('session-event--1')).toBeInTheDocument();
      },
      { timeout: 5000 },
    );
    expect(screen.getByTestId('composer-cancel-btn')).toBeInTheDocument();
    expect(textarea.value).toBe('');

    await act(async () => {
      rejectSend(new ApiError('Bad Gateway', 502, 'HTTP_502'));
    });

    await waitFor(
      () => {
        expect(screen.queryByTestId('session-event--1')).not.toBeInTheDocument();
      },
      { timeout: 5000 },
    );
    expect(screen.queryByTestId('composer-cancel-btn')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Bad Gateway');
    expect(textarea.value).toBe('Failed prompt');
  });

  it('preserves and deduplicates optimistic message across SSE resync full refresh', async () => {
    let resolveSend!: (value: { ok: boolean; cascadeId: string }) => void;
    mocks.sendMessage.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSend = resolve;
        }),
    );

    renderApp();

    await waitFor(
      () => {
        expect(screen.getByTestId('session-event-0')).toBeInTheDocument();
      },
      { timeout: 5000 },
    );

    const textarea = screen.getByTestId('composer-textarea') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'Resync test msg' } });
    fireEvent.click(screen.getByTestId('composer-send-btn'));

    await waitFor(
      () => {
        expect(screen.getByTestId('session-event--1')).toBeInTheDocument();
      },
      { timeout: 5000 },
    );

    // 1. Resync before server persists user step -> optimistic bubble must stay
    await act(async () => {
      mockSseCallbacks.onResync?.();
    });
    expect(screen.getByTestId('session-event--1')).toBeInTheDocument();

    // 2. Resync after server persists user step (seq=2) -> optimistic bubble replaced, no duplicate
    mocks.getSessionDetail.mockResolvedValueOnce({
      ok: true,
      session: {
        cascadeId: 'sess-1',
        trajectoryId: null,
        trajectoryType: null,
        status: 'CASCADE_RUN_STATUS_RUNNING',
        numTotalSteps: 3,
        source: null,
        metadata: null,
        generatorMetadata: [],
      },
      events: [
        makeUserEvent(0, 'Initial question'),
        makeAssistantEvent(1, 'Initial answer'),
        makeUserEvent(2, 'Resync test msg'),
      ],
    });
    await act(async () => {
      mockSseCallbacks.onResync?.();
    });

    await waitFor(
      () => {
        expect(screen.getByTestId('session-event-2')).toBeInTheDocument();
      },
      { timeout: 5000 },
    );
    expect(screen.queryByTestId('session-event--1')).not.toBeInTheDocument();
    expect(screen.getAllByText('Resync test msg')).toHaveLength(1);

    await act(async () => {
      resolveSend({ ok: true, cascadeId: 'sess-1' });
    });
  });

  it('shows WriteConfirmModal on Cloudflare write challenges and settles confirm/cancel sequentially', async () => {
    mocks.getSessionDetail.mockResolvedValue({
      ok: true,
      session: {
        cascadeId: 'sess-1',
        trajectoryId: null,
        trajectoryType: null,
        status: 'CASCADE_RUN_STATUS_IDLE',
        numTotalSteps: 1,
        source: null,
        metadata: null,
        generatorMetadata: [],
      },
      events: [makeUserEvent(0, 'Hello')],
    });
    mocks.subscribeSessionStream.mockReturnValue(() => {});

    renderApp();

    await waitFor(() => {
      expect(mocks.setConfirmWriteHandler).toHaveBeenCalledWith(expect.any(Function));
    });

    const registeredHandler = mocks.setConfirmWriteHandler.mock.calls[0]?.[0] as (challenge: {
      action: string;
      channel: string;
      confirmToken: string;
      method: string;
      path: string;
    }) => Promise<boolean>;

    let p1!: Promise<boolean>;
    let p2!: Promise<boolean>;
    await act(async () => {
      p1 = registeredHandler({
        action: 'POST /api/v1/sessions/sess-1/messages',
        channel: 'cloudflare',
        confirmToken: 'tok-1',
        method: 'POST',
        path: '/api/v1/sessions/sess-1/messages',
      });
      p2 = registeredHandler({
        action: 'PUT /api/v1/fs/write',
        channel: 'cloudflare',
        confirmToken: 'tok-2',
        method: 'PUT',
        path: '/api/v1/fs/write',
      });
    });

    expect(screen.getByTestId('cloudflare-confirm-modal')).toBeInTheDocument();
    expect(screen.getByTestId('cloudflare-confirm-action')).toHaveTextContent(
      'POST /api/v1/sessions/sess-1/messages',
    );

    fireEvent.click(screen.getByTestId('cloudflare-confirm-submit'));
    await expect(p1).resolves.toBe(true);

    expect(screen.getByTestId('cloudflare-confirm-action')).toHaveTextContent(
      'PUT /api/v1/fs/write',
    );

    fireEvent.click(screen.getByTestId('cloudflare-confirm-cancel'));
    await expect(p2).resolves.toBe(false);
    expect(screen.queryByTestId('cloudflare-confirm-modal')).toBeNull();
  });

  it('opens settings modal on /pc/settings and unlocks via 401 token card', async () => {
    const origLocation = window.location;
    Object.defineProperty(window, 'location', {
      value: { pathname: '/pc/settings', search: '', origin: 'https://ag.example.com' },
      configurable: true,
    });
    try {
      mocks.getHealth.mockRejectedValueOnce(new ApiError('UNAUTHORIZED', 401, 'UNAUTHORIZED'));
      mocks.listSessions.mockRejectedValueOnce(new ApiError('UNAUTHORIZED', 401, 'UNAUTHORIZED'));

      renderApp();

      await waitFor(() => {
        expect(screen.getByTestId('auth-unlock-card')).toBeInTheDocument();
      });
      // HostAdminModal also initializes open on /pc/settings (loaded via React.lazy)
      expect(await screen.findByRole('dialog', { name: /Host Manager/i })).toBeInTheDocument();

      fireEvent.change(screen.getByTestId('auth-unlock-token-input'), {
        target: { value: 'shared-tok-xyz' },
      });
      fireEvent.click(screen.getByTestId('auth-unlock-submit-btn'));

      await waitFor(() => {
        expect(mocks.authenticateWithToken).toHaveBeenCalledWith('shared-tok-xyz');
      });
      await waitFor(() => {
        expect(screen.queryByTestId('auth-unlock-card')).toBeNull();
      });
    } finally {
      Object.defineProperty(window, 'location', {
        value: origLocation,
        configurable: true,
      });
    }
  });

  it('renders single-layer topbar without redundant sessionHeader/activeModelBadge and syncs Context capsule <-> ComposerContextBar via state.patch', async () => {
    mocks.getTopbar.mockResolvedValue({
      ok: true,
      panels: {
        context: {
          available: true,
          source: 'service',
          settings: { displayLocation: 'topbar', showSpeed: false, compactPolicy: 'remind' },
          data: { hasSession: true, used: 120_000, budget: 1_000_000, percent: 12 },
        },
        usage: { available: false },
        quota: { available: false },
      },
    });
    mocks.getSessionDetail.mockResolvedValue({
      ok: true,
      session: {
        cascadeId: 'sess-1',
        trajectoryId: null,
        trajectoryType: null,
        status: 'CASCADE_RUN_STATUS_IDLE',
        numTotalSteps: 1,
        source: null,
        metadata: null,
        generatorMetadata: [],
      },
      events: [makeUserEvent(0, 'Hello')],
    });
    mocks.subscribeSessionStream.mockImplementation((_sid, cbs) => {
      mockSseCallbacks.onStatePatch = cbs.onStatePatch;
      mockSseCallbacks.onTaskUpdated = cbs.onTaskUpdated;
      return () => {};
    });

    renderApp();

    await waitFor(() => {
      expect(screen.getByTestId('topbar-session-title')).toHaveTextContent('Demo Session');
    });

    // AC-1: zero secondary sessionHeader, session-header-dock-toggle, or activeModelBadge
    expect(screen.queryByTestId('session-header-dock-toggle')).toBeNull();
    expect(screen.queryByTestId('active-model-badge')).toBeNull();

    // Context starts in topbar
    expect(document.querySelector('[data-capsule="context"]')).toBeInTheDocument();
    expect(screen.queryByTestId('composer-context-bar')).toBeNull();

    // SSE state.patch moves Context to composer and hides topbar Context capsule
    act(() => {
      mockSseCallbacks.onStatePatch?.({
        key: 'state:context.snapshot@1',
        value: {
          hasSession: true,
          used: 150_000,
          budget: 1_000_000,
          percent: 15,
          displayLocation: 'composer',
          showSpeed: true,
          speed: { tps: 60 },
        },
      });
    });

    await waitFor(() => {
      expect(document.querySelector('[data-capsule="context"]')).toBeNull();
      expect(screen.getByTestId('composer-context-bar')).toBeInTheDocument();
      expect(screen.getByTestId('composer-context-speed')).toHaveTextContent('60 tok/s');
    });

    // SSE state.patch for a DIFFERENT session must NOT overwrite active session's composer context usage
    act(() => {
      mockSseCallbacks.onStatePatch?.({
        key: 'state:context.snapshot@1',
        value: {
          hasSession: true,
          cascadeId: 'other-desktop-session',
          used: 900_000,
          budget: 1_000_000,
          percent: 90,
          displayLocation: 'composer',
          showSpeed: true,
          speed: { tps: 12 },
        },
      });
    });

    expect(screen.getByTestId('composer-context-bar')).not.toHaveTextContent('900.0k');
    expect(screen.getByTestId('composer-context-bar')).toHaveTextContent('150.0k');
  });

  it('syncs agy-daddy.web, agy-daddy.context, and agy-daddy.composer when SSE state:plugin.settings@1 carries values', async () => {
    mocks.getTopbar.mockResolvedValue({
      ok: true,
      panels: {
        context: {
          available: true,
          source: 'service',
          settings: { displayLocation: 'topbar', showSpeed: false, compactPolicy: 'remind' },
          data: { hasSession: true, used: 120_000, budget: 1_000_000, percent: 12 },
        },
        usage: { available: false },
        quota: { available: false },
      },
    });
    mocks.getSessionDetail.mockResolvedValue({
      ok: true,
      session: {
        cascadeId: 'sess-1',
        trajectoryId: null,
        trajectoryType: null,
        status: 'CASCADE_RUN_STATUS_IDLE',
        numTotalSteps: 1,
        source: null,
        metadata: null,
        generatorMetadata: [],
      },
      events: [makeUserEvent(0, 'Hello')],
    });
    mocks.subscribeSessionStream.mockImplementation((_sid, cbs) => {
      mockSseCallbacks.onStatePatch = cbs.onStatePatch;
      mockSseCallbacks.onTaskUpdated = cbs.onTaskUpdated;
      return () => {};
    });

    renderApp();

    await waitFor(() => {
      expect(screen.getByTestId('topbar-session-title')).toHaveTextContent('Demo Session');
    });

    const initialTopbarCalls = mocks.getTopbar.mock.calls.length;
    const initialComposerCalls = mocks.getComposerState.mock.calls.length;

    act(() => {
      mockSseCallbacks.onStatePatch?.({
        key: 'state:plugin.settings@1',
        value: {
          pluginId: 'agy-daddy.web',
          values: { theme: 'light', drawerSpeed: 'fast' },
        },
      });
    });

    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe('light');
      expect(document.documentElement.dataset.drawerSpeed).toBe('fast');
    });

    act(() => {
      mockSseCallbacks.onStatePatch?.({
        key: 'state:plugin.settings@1',
        value: {
          pluginId: 'agy-daddy.context',
          values: { displayLocation: 'composer', showSpeed: true },
        },
      });
    });

    await waitFor(() => {
      expect(mocks.getTopbar.mock.calls.length).toBeGreaterThan(initialTopbarCalls);
      expect(document.querySelector('[data-capsule="context"]')).toBeNull();
      expect(screen.getByTestId('composer-context-bar')).toBeInTheDocument();
    });

    act(() => {
      mockSseCallbacks.onStatePatch?.({
        key: 'state:plugin.settings@1',
        value: {
          pluginId: 'agy-daddy.composer',
          values: { ghostSuggest: false, showQuickBar: true },
        },
      });
    });

    await waitFor(() => {
      expect(mocks.getComposerState.mock.calls.length).toBeGreaterThan(initialComposerCalls);
    });

    // Fallback to `settings` when `values` is absent or non-plain-object
    act(() => {
      mockSseCallbacks.onStatePatch?.({
        key: 'state:plugin.settings@1',
        value: {
          pluginId: 'agy-daddy.web',
          values: [],
          settings: { theme: 'dark', drawerSpeed: 'normal' },
        },
      });
    });

    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe('dark');
      expect(document.documentElement.dataset.drawerSpeed).toBe('normal');
    });
  });

  it('handles 503 HOST_DELETE_UNAVAILABLE fallback to local_hide with focus fallback, and SSE state:session.org@1 sync', async () => {
    mocks.listSessions.mockResolvedValue({
      ok: true,
      sessions: [
        {
          cascadeId: 'sess-1',
          title: 'First Session',
          summary: '',
          status: 'CASCADE_RUN_STATUS_IDLE',
          stepCount: 1,
          lastModifiedTime: '2026-11-24T05:00:00Z',
          createdTime: '2026-11-24T04:00:00Z',
          workspaceUri: null,
          gitRootUri: null,
          repoName: null,
          branchName: null,
          workspaces: [],
        },
        {
          cascadeId: 'sess-2',
          title: 'Second Session',
          summary: '',
          status: 'CASCADE_RUN_STATUS_IDLE',
          stepCount: 1,
          lastModifiedTime: '2026-11-24T04:00:00Z',
          createdTime: '2026-11-24T03:00:00Z',
          workspaceUri: null,
          gitRootUri: null,
          repoName: null,
          branchName: null,
          workspaces: [],
        },
      ],
      hiddenInternalCount: 0,
      archivedCount: 0,
    });
    mocks.getSessionDetail.mockResolvedValue({
      ok: true,
      session: {
        cascadeId: 'sess-1',
        trajectoryId: null,
        trajectoryType: null,
        status: 'CASCADE_RUN_STATUS_IDLE',
        numTotalSteps: 1,
        source: null,
        metadata: null,
        generatorMetadata: [],
      },
      events: [],
    });
    mocks.subscribeSessionStream.mockImplementation((_sid, cbs) => {
      mockSseCallbacks.onStatePatch = cbs.onStatePatch;
      return () => {};
    });

    renderApp();

    await waitFor(() => {
      expect(screen.getByTestId('topbar-session-title')).toHaveTextContent('First Session');
    });

    // SSE state:session.org@1 refreshes projects
    const prevProjectsCalls = mocks.listProjects.mock.calls.length;
    act(() => {
      mockSseCallbacks.onStatePatch?.({ key: 'state:session.org@1', value: { revision: 9 } });
    });
    await waitFor(() => {
      expect(mocks.listProjects.mock.calls.length).toBeGreaterThan(prevProjectsCalls);
    });

    // Open delete modal for sess-1 -> 503 HOST_DELETE_UNAVAILABLE -> fallback to local_hide
    mocks.deleteSession
      .mockRejectedValueOnce(
        new ApiError('HOST_DELETE_UNAVAILABLE', 503, 'HOST_DELETE_UNAVAILABLE', {
          ok: false,
          error: 'HOST_DELETE_UNAVAILABLE',
          reasonCode: 'RPC_OFFLINE',
          canFallbackLocalHide: true,
        }),
      )
      .mockResolvedValueOnce({
        ok: true,
        cascadeId: 'sess-1',
        deletionMode: 'local_tombstone',
        hostCleaned: false,
      });

    fireEvent.click(screen.getByTestId('session-actions-sess-1'));
    fireEvent.click(screen.getByTestId('delete-session-sess-1'));
    expect(screen.getByTestId('delete-session-modal')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('delete-session-confirm'));
    await waitFor(() => {
      expect(screen.getByTestId('delete-session-hide-local')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('delete-session-hide-local'));
    await waitFor(() => {
      expect(mocks.deleteSession).toHaveBeenLastCalledWith('sess-1', 'local_hide');
      expect(screen.getByTestId('sidebar-toast')).toHaveTextContent(
        'Removed from Web & PWA; desktop Antigravity history remains intact',
      );
      expect(screen.getByTestId('topbar-session-title')).toHaveTextContent('Second Session');
    });
  });

  it('aborts stale getSessionDetail on session switch, supports timeout retry, and clears skeleton on SSE delta', async () => {
    mocks.listSessions.mockResolvedValue({
      ok: true,
      sessions: [
        {
          cascadeId: 'sess-1',
          title: 'Session One',
          summary: '',
          status: 'CASCADE_RUN_STATUS_IDLE',
          stepCount: 1,
          lastModifiedTime: '2026-11-26T05:00:00Z',
          createdTime: '2026-11-26T04:00:00Z',
          workspaceUri: 'file:///workspace/demo',
          gitRootUri: null,
          repoName: 'demo',
          branchName: 'main',
          workspaces: [{ workspaceUri: 'file:///workspace/demo' }],
        },
        {
          cascadeId: 'sess-2',
          title: 'Session Two',
          summary: '',
          status: 'CASCADE_RUN_STATUS_RUNNING',
          stepCount: 1,
          lastModifiedTime: '2026-11-26T04:00:00Z',
          createdTime: '2026-11-26T03:00:00Z',
          workspaceUri: 'file:///workspace/demo',
          gitRootUri: null,
          repoName: 'demo',
          branchName: 'main',
          workspaces: [{ workspaceUri: 'file:///workspace/demo' }],
        },
      ],
      hiddenInternalCount: 0,
    });

    const signalsBySession: Record<string, AbortSignal | undefined> = {};
    mocks.getSessionDetail.mockImplementation((sessionId: string, signal?: AbortSignal) => {
      signalsBySession[sessionId] = signal;
      if (sessionId === 'sess-1') {
        return new Promise(() => {});
      }
      if (sessionId === 'sess-2' && mocks.getSessionDetail.mock.calls.filter((c) => c[0] === 'sess-2').length === 1) {
        return Promise.reject(new ApiError('SESSION_DETAIL_TIMEOUT', 504, 'SESSION_DETAIL_TIMEOUT'));
      }
      return Promise.resolve({
        ok: true,
        session: {
          cascadeId: 'sess-2',
          trajectoryId: null,
          trajectoryType: null,
          status: 'CASCADE_RUN_STATUS_IDLE',
          numTotalSteps: 1,
          source: null,
          metadata: null,
          generatorMetadata: [],
        },
        events: [makeUserEvent(0, 'Recovered session two')],
      });
    });

    mocks.subscribeSessionStream.mockImplementation((_sid, cbs) => {
      mockSseCallbacks.onDelta = cbs.onDelta;
      return () => {};
    });

    renderApp();

    await waitFor(
      () => {
        expect(screen.getByTestId('session-stream-loading')).toBeInTheDocument();
      },
      { timeout: 5000 },
    );

    // SSE first frame clears skeleton even while getSessionDetail is still pending
    act(() => {
      mockSseCallbacks.onDelta?.({
        cascadeId: 'sess-1',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        totalSteps: 1,
        events: [makeUserEvent(0, 'Streamed first event')],
      });
    });
    await waitFor(
      () => {
        expect(screen.queryByTestId('session-stream-loading')).not.toBeInTheDocument();
        expect(screen.getByTestId('session-event-0')).toHaveTextContent('Streamed first event');
      },
      { timeout: 5000 },
    );

    // Switching to sess-2 aborts sess-1's in-flight detail request
    fireEvent.click(screen.getByText('Session Two'));
    expect(signalsBySession['sess-1']?.aborted).toBe(true);

    // sess-2 fails once with 504 timeout -> shows error & Retry button -> clicking Retry recovers
    await waitFor(
      () => {
        expect(screen.getByTestId('session-stream-error')).toHaveTextContent('Timed out loading session timeline');
      },
      { timeout: 5000 },
    );
    fireEvent.click(screen.getByTestId('session-stream-retry-btn'));
    await waitFor(
      () => {
        expect(screen.getByTestId('session-event-0')).toHaveTextContent('Recovered session two');
      },
      { timeout: 5000 },
    );
  });

  it('HUB-332: sends browser notifications only when enabled, granted, and page inactive, and handles click focus', async () => {
    const originalNotification = window.Notification;
    const originalHasFocus = document.hasFocus;
    const originalVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');

    const createdNotifications: Array<{
      title: string;
      options?: NotificationOptions;
      close: ReturnType<typeof vi.fn>;
      onclick: ((this: Notification, ev: Event) => unknown) | null;
    }> = [];
    let mockPermission: NotificationPermission = 'default';
    const requestPermission = vi.fn().mockImplementation(async () => {
      mockPermission = 'granted';
      return 'granted' as NotificationPermission;
    });

    const MockNotification = vi.fn().mockImplementation(function (
      this: Record<string, unknown>,
      title: string,
      options?: NotificationOptions,
    ) {
      const inst = {
        title,
        options,
        close: vi.fn(),
        onclick: null as ((this: Notification, ev: Event) => unknown) | null,
      };
      createdNotifications.push(inst);
      return inst;
    }) as unknown as typeof Notification;

    Object.defineProperty(MockNotification, 'permission', {
      configurable: true,
      get: () => mockPermission,
    });
    (MockNotification as unknown as { requestPermission: typeof requestPermission }).requestPermission =
      requestPermission;

    Object.defineProperty(window, 'Notification', {
      configurable: true,
      writable: true,
      value: MockNotification,
    });

    const windowFocusSpy = vi.spyOn(window, 'focus').mockImplementation(() => {});
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    document.hasFocus = vi.fn(() => false);

    try {
      mocks.listSessions.mockResolvedValue({
        ok: true,
        sessions: [
          {
            cascadeId: 'sess-1',
            title: 'Session One',
            summary: '',
            status: 'CASCADE_RUN_STATUS_RUNNING',
            stepCount: 1,
            lastModifiedTime: '2026-11-26T00:00:00Z',
            createdTime: '2026-11-26T00:00:00Z',
            workspaceUri: null,
            gitRootUri: null,
            repoName: null,
            branchName: null,
            workspaces: [],
          },
          {
            cascadeId: 'sess-2',
            title: 'Session Two',
            summary: '',
            status: 'CASCADE_RUN_STATUS_IDLE',
            stepCount: 1,
            lastModifiedTime: '2026-11-26T00:01:00Z',
            createdTime: '2026-11-26T00:00:00Z',
            workspaceUri: null,
            gitRootUri: null,
            repoName: null,
            branchName: null,
            workspaces: [],
          },
        ],
      });
      mocks.getSessionDetail.mockResolvedValue({
        ok: true,
        session: {
          cascadeId: 'sess-1',
          trajectoryId: null,
          trajectoryType: null,
          status: 'CASCADE_RUN_STATUS_RUNNING',
          numTotalSteps: 1,
          source: null,
          metadata: null,
          generatorMetadata: [],
        },
        events: [makeUserEvent(0, 'Start task')],
      });
      mocks.getPluginSettings.mockResolvedValue({
        ok: true,
        values: { enableNotifications: false },
      });
      mocks.listBackgroundTasks.mockResolvedValue({
        ok: true,
        runningCount: 1,
        totalRunningCount: 1,
        running: [
          {
            taskId: 'cmd:sess-2:1',
            kind: 'command',
            title: 'npm run build',
            commandLine: 'npm run build',
            cwd: '/workspace',
            projectPath: '/workspace',
            projectName: 'workspace',
            sessionId: 'sess-2',
            sessionTitle: 'Session Two',
            status: 'running',
            startedAt: '2026-11-26T00:00:00Z',
            endedAt: null,
            durationMs: 1000,
            exitCode: null,
            stopCapability: { supported: true, scope: 'cascade_invocation', reason: null },
          },
        ],
        recent: [],
        serverTime: Date.now(),
      });
      mocks.subscribeSessionStream.mockImplementation((_sid, cbs) => {
        mockSseCallbacks.onDelta = cbs.onDelta;
        mockSseCallbacks.onStatePatch = cbs.onStatePatch;
        mockSseCallbacks.onTaskUpdated = cbs.onTaskUpdated;
        return () => {};
      });

      renderApp();

      await waitFor(() => {
        expect(screen.getByTestId('topbar-session-title')).toHaveTextContent('Session One');
      });

      // Never auto-requests permission on page load
      expect(requestPermission).not.toHaveBeenCalled();

      // Even if browser permission is granted, enableNotifications=false strictly blocks notifications
      mockPermission = 'granted';
      act(() => {
        mockSseCallbacks.onDelta?.({
          cascadeId: 'sess-1',
          status: 'CASCADE_RUN_STATUS_RUNNING',
          totalSteps: 2,
          events: [
            {
              seq: 1,
              kind: 'command',
              status: 'pending',
              rawType: 'CORTEX_STEP_TYPE_RUN_COMMAND',
              title: 'Run dangerous command',
              payload: { commandLine: 'rm -rf tmp' },
            },
          ],
        });
      });
      expect(MockNotification).not.toHaveBeenCalled();

      // Enable via SSE state.patch while browser permission is 'default' -> shows explicit grant banner
      mockPermission = 'default';
      act(() => {
        mockSseCallbacks.onStatePatch?.({
          key: 'state:plugin.settings@1',
          value: { pluginId: 'agy-daddy.web', values: { enableNotifications: true } },
        });
      });

      await waitFor(() => {
        expect(screen.getByTestId('notification-grant-btn')).toBeInTheDocument();
      });
      expect(requestPermission).not.toHaveBeenCalled();

      // Clicking explicit grant button requests permission
      fireEvent.click(screen.getByTestId('notification-grant-btn'));
      await waitFor(() => {
        expect(requestPermission).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('notification-permission-banner')).not.toBeInTheDocument();
      });

      // Now trigger agent approval step while page is hidden -> notifies
      act(() => {
        mockSseCallbacks.onDelta?.({
          cascadeId: 'sess-1',
          status: 'CASCADE_RUN_STATUS_RUNNING',
          totalSteps: 3,
          events: [
            {
              seq: 2,
              kind: 'command',
              status: 'pending',
              rawType: 'CORTEX_STEP_TYPE_RUN_COMMAND',
              title: 'Approve deploy',
              payload: { commandLine: 'npm publish' },
            },
          ],
        });
      });
      expect(createdNotifications).toHaveLength(1);
      expect(createdNotifications[0].title).toContain('Session One');

      // Trigger agent run completion -> notifies
      act(() => {
        mockSseCallbacks.onDelta?.({
          cascadeId: 'sess-1',
          status: 'CASCADE_RUN_STATUS_IDLE',
          totalSteps: 3,
          events: [],
        });
      });
      expect(createdNotifications).toHaveLength(2);

      // Trigger Task Manager transition running -> done -> notifies and clicking selects sess-2 + opens task detail
      mocks.listBackgroundTasks.mockResolvedValue({
        ok: true,
        runningCount: 0,
        totalRunningCount: 0,
        running: [],
        recent: [
          {
            taskId: 'cmd:sess-2:1',
            kind: 'command',
            title: 'npm run build',
            commandLine: 'npm run build',
            cwd: '/workspace',
            projectPath: '/workspace',
            projectName: 'workspace',
            sessionId: 'sess-2',
            sessionTitle: 'Session Two',
            status: 'done',
            startedAt: '2026-11-26T00:00:00Z',
            endedAt: '2026-11-26T00:01:00Z',
            durationMs: 60000,
            exitCode: 0,
            stopCapability: { supported: false, scope: 'none', reason: 'already_finished' },
          },
        ],
        serverTime: Date.now(),
      });

      act(() => {
        mockSseCallbacks.onTaskUpdated?.({ runningCount: 0 });
      });

      await waitFor(() => {
        expect(createdNotifications).toHaveLength(3);
      });
      expect(createdNotifications[2].title).toContain('npm run build');

      // Click the task notification -> window.focus(), close(), switches to sess-2
      act(() => {
        createdNotifications[2].onclick?.call(
          createdNotifications[2] as unknown as Notification,
          new Event('click'),
        );
      });
      expect(windowFocusSpy).toHaveBeenCalled();
      expect(createdNotifications[2].close).toHaveBeenCalled();
      await waitFor(() => {
        expect(screen.getByTestId('topbar-session-title')).toHaveTextContent('Session Two');
      });
    } finally {
      Object.defineProperty(window, 'Notification', {
        configurable: true,
        writable: true,
        value: originalNotification,
      });
      document.hasFocus = originalHasFocus;
      if (originalVisibility) {
        Object.defineProperty(document, 'visibilityState', originalVisibility);
      } else {
        delete (document as { visibilityState?: unknown }).visibilityState;
      }
    }
  });

  it('keeps composer textarea enabled and focused immediately after createSession resolves even while refreshSessions/refreshProjects are still pending', async () => {
    mocks.createSession.mockResolvedValue({
      ok: true,
      cascadeId: 'sess-new-1',
    });

    renderApp();

    await waitFor(() => {
      expect(screen.getByTestId('composer-textarea')).toBeInTheDocument();
    });

    // Make subsequent refreshSessions & refreshProjects hang (unresolved promises)
    let resolveListSessions!: (v: unknown) => void;
    let resolveListProjects!: (v: unknown) => void;
    mocks.listSessions.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveListSessions = resolve;
        }),
    );
    mocks.listProjects.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveListProjects = resolve;
        }),
    );

    const newSessionBtns = screen.getAllByRole('button', { name: /New Standalone Session/i });
    fireEvent.click(newSessionBtns[0]);

    await waitFor(() => {
      expect(mocks.createSession).toHaveBeenCalledTimes(1);
    });

    const textarea = screen.getByTestId('composer-textarea') as HTMLTextAreaElement;
    await waitFor(() => {
      expect(textarea.disabled).toBe(false);
      expect(document.activeElement).toBe(textarea);
    });

    fireEvent.change(textarea, { target: { value: 'Hello new session' } });
    expect(textarea.value).toBe('Hello new session');
    expect((screen.getByTestId('composer-send-btn') as HTMLButtonElement).disabled).toBe(false);

    // Cleanly settle pending mocks
    resolveListSessions?.({ ok: true, sessions: [{ cascadeId: 'sess-new-1', status: 'CASCADE_RUN_STATUS_IDLE' }] });
    resolveListProjects?.({ ok: true, projects: [], groups: [], defaultSessionPath: '/workspace/demo' });
  });

  it('renders sessions progressively without waiting for slow secondary endpoints and shows retry card on initial failure', async () => {
    mocks.getTopbar.mockImplementation(() => new Promise(() => {}));
    mocks.listBackgroundTasks.mockImplementation(() => new Promise(() => {}));
    mocks.getRemoteStatus.mockImplementation(() => new Promise(() => {}));
    mocks.listSessions.mockRejectedValueOnce(new ApiError('Request timed out', 408, 'REQUEST_TIMEOUT'));

    renderApp();

    expect(await screen.findByTestId('web-initial-error')).toBeInTheDocument();

    mocks.listSessions.mockResolvedValueOnce({
      ok: true,
      sessions: [
        {
          cascadeId: 'sess-fast-pc',
          title: 'Fast Progressive Session',
          summary: 'Fast Progressive Session',
          status: 'CASCADE_RUN_STATUS_IDLE',
          stepCount: 1,
          lastModifiedTime: '2026-12-01T10:00:00Z',
        },
      ],
      hiddenInternalCount: 0,
      archivedCount: 0,
    });

    fireEvent.click(screen.getByTestId('web-initial-retry'));
    await waitFor(() => {
      expect(screen.queryByTestId('web-initial-error')).toBeNull();
      expect(mocks.getSessionDetail).toHaveBeenCalledWith('sess-fast-pc', expect.anything());
    });
  });

  it('shows PIN verification gate (not token unlock card) on 401 PIN_REQUIRED and unlocks on valid PIN', async () => {
    mocks.getHealth.mockRejectedValueOnce(
      new ApiError('PIN_REQUIRED', 401, 'PIN_REQUIRED', { ok: false, error: 'PIN_REQUIRED', pinRequired: true }),
    );
    mocks.listSessions.mockRejectedValueOnce(
      new ApiError('PIN_REQUIRED', 401, 'PIN_REQUIRED', { ok: false, error: 'PIN_REQUIRED', pinRequired: true }),
    );
    mocks.verifyPin.mockResolvedValueOnce({
      ok: true,
      pinRequired: true,
      pinVerified: true,
      pinSessionToken: 'pin-tok-123',
    });

    renderApp();

    await waitFor(() => {
      expect(screen.getByTestId('pin-gate-card')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('auth-unlock-card')).toBeNull();

    fireEvent.change(screen.getByTestId('pin-gate-input'), { target: { value: '4321' } });
    fireEvent.click(screen.getByTestId('pin-gate-submit-btn'));

    await waitFor(() => {
      expect(mocks.verifyPin).toHaveBeenCalledWith('4321');
    });
    await waitFor(() => {
      expect(screen.queryByTestId('pin-gate-card')).toBeNull();
    });
  });

  it('allows switching locale directly inside auth-unlock-card and persists selection', async () => {
    mocks.getHealth.mockRejectedValueOnce(new ApiError('UNAUTHORIZED', 401, 'UNAUTHORIZED'));
    mocks.listSessions.mockRejectedValueOnce(new ApiError('UNAUTHORIZED', 401, 'UNAUTHORIZED'));

    renderApp();

    await waitFor(() => {
      expect(screen.getByTestId('auth-unlock-card')).toBeInTheDocument();
    });

    const select = screen.getByTestId('auth-unlock-locale-select') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'zh-CN' } });

    await waitFor(() => {
      expect(screen.getByTestId('auth-unlock-card')).toHaveTextContent('会话未授权 · 请输入配对 Token');
    });
    expect(window.localStorage.getItem('agy.web.locale')).toBe('zh-CN');
  });

  it('AGYD-253: formats 502 empty-body/BAD_GATEWAY without raw HTTP_502 and clears bannerError when refresh succeeds', async () => {
    mocks.listSessions
      .mockRejectedValueOnce(new ApiError('BAD_GATEWAY', 502, 'BAD_GATEWAY'))
      .mockResolvedValueOnce({
        ok: true,
        sessions: [
          {
            cascadeId: 'c-recovered',
            shortId: 'c-recove',
            hasTitle: true,
            titleSource: 'title',
            title: 'Recovered Session',
            summary: 'Recovered Session',
            status: 'CASCADE_RUN_STATUS_IDLE',
            stepCount: 1,
            lastModifiedTime: '2026-03-27T00:00:00.000Z',
          },
        ],
      });

    renderApp();

    await waitFor(() => {
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('Failed to load sessions: Bad gateway (502), please try again later');
      expect(alert.textContent).not.toContain('HTTP_502');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull();
    });
    expect(screen.getByTestId('topbar-session-title')).toHaveTextContent('Recovered Session');
  });

  it('AGYD-253: background refreshSessions success preserves non-session error banners and only clears session-load errors', async () => {
    const runningSession = {
      cascadeId: 'sess-running-1',
      shortId: 'sess-run',
      hasTitle: true,
      titleSource: 'title',
      title: 'Running Session',
      summary: 'Running Session',
      status: 'CASCADE_RUN_STATUS_RUNNING',
      stepCount: 2,
      lastModifiedTime: '2026-03-27T00:00:00.000Z',
    };

    mocks.listSessions.mockResolvedValue({
      ok: true,
      sessions: [runningSession],
    });
    mocks.getSessionDetail.mockResolvedValue({
      ok: true,
      session: runningSession,
      events: [makeUserEvent(0, 'hello'), makeAssistantEvent(1, 'working')],
      totalSteps: 2,
    });
    mocks.createSession.mockRejectedValueOnce(new ApiError('upstream refused', 500, 'UPSTREAM_ERROR'));
    mocks.subscribeSessionStream.mockImplementation((_sid, cbs) => {
      mockSseCallbacks.onDelta = cbs.onDelta;
      mockSseCallbacks.onStatePatch = cbs.onStatePatch;
      return () => {};
    });

    renderApp();

    await waitFor(() => {
      expect(screen.getByTestId('topbar-session-title')).toHaveTextContent('Running Session');
    });

    // Trigger a non-sessions failure (createSession)
    const newSessionBtns = screen.getAllByRole('button', { name: /New Standalone Session/i });
    fireEvent.click(newSessionBtns[0]);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Failed to create session: upstream refused');
    });

    // Trigger background refreshSessions() via SSE running -> idle delta
    const listCallsBefore = mocks.listSessions.mock.calls.length;
    act(() => {
      mockSseCallbacks.onDelta?.({
        cascadeId: 'sess-running-1',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        totalSteps: 2,
        events: [],
      });
    });
    act(() => {
      mockSseCallbacks.onDelta?.({
        cascadeId: 'sess-running-1',
        status: 'CASCADE_RUN_STATUS_IDLE',
        totalSteps: 3,
        events: [makeAssistantEvent(2, 'done')],
      });
    });

    await waitFor(() => {
      expect(mocks.listSessions.mock.calls.length).toBeGreaterThan(listCallsBefore);
    });

    // Non-sessions error banner MUST remain intact after background refreshSessions() succeeds
    expect(screen.getByRole('alert')).toHaveTextContent('Failed to create session: upstream refused');

    // Now simulate a refreshSessions() 502 failure followed by a successful refreshSessions() recovery
    mocks.listSessions
      .mockRejectedValueOnce(new ApiError('BAD_GATEWAY', 502, 'BAD_GATEWAY'))
      .mockResolvedValueOnce({
        ok: true,
        sessions: [{ ...runningSession, status: 'CASCADE_RUN_STATUS_IDLE' }],
      });

    act(() => {
      mockSseCallbacks.onStatePatch?.({
        key: 'state:session.readState@1',
        value: { completedSessionId: 'sess-other-2' },
      });
    });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Failed to load sessions: Bad gateway (502), please try again later',
      );
    });

    act(() => {
      mockSseCallbacks.onStatePatch?.({
        key: 'state:session.readState@1',
        value: { completedSessionId: 'sess-other-3' },
      });
    });

    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });
});
