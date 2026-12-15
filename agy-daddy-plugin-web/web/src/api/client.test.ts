import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  apiRequest,
  archiveSession,
  browseWorkspace,
  cancelRemoteProjectJob,
  deleteSession,
  getAppBasePrefix,
  getRemotePreflight,
  getSessionDetail,
  getSessionOrg,
  listBackgroundTasks,
  listGithubRepos,
  markSessionRead,
  mkdirWorkspace,
  mutateOrgGroup,
  reorderOrg,
  resolveApiUrl,
  sendTerminalInput,
  clearSessionConfirmToken,
  getSessionConfirmToken,
  setConfirmWriteHandler,
  startRemoteProjectJob,
  stopBackgroundTask,
  streamSideChatCompletion,
  toggleOrgPin,
} from './client';

describe('apiRequest Cloudflare write confirmation gate', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    clearSessionConfirmToken();
    setConfirmWriteHandler(null);
  });

  afterEach(() => {
    clearSessionConfirmToken();
    setConfirmWriteHandler(null);
    vi.unstubAllGlobals();
  });

  it('does not silently auto-retry 403 CONFIRMATION_REQUIRED when no UI confirmation handler is registered', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: false,
          error: 'CONFIRMATION_REQUIRED',
          channel: 'cloudflare',
          action: 'POST /api/v1/sessions',
          confirmToken: 'tok-cf-123',
          confirmHint: 'Confirmation required',
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    await expect(
      apiRequest('/api/v1/sessions', { method: 'POST', body: { title: 'demo' } }),
    ).rejects.toMatchObject({
      status: 403,
      code: 'CONFIRMATION_REQUIRED',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('prompts the registered confirmation handler and retries once with X-Agy-Confirm on approval', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: false,
            error: 'CONFIRMATION_REQUIRED',
            channel: 'cloudflare',
            action: 'PUT /api/v1/fs/write',
            confirmToken: 'tok-cf-approve',
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

    const handler = vi.fn().mockResolvedValue(true);
    setConfirmWriteHandler(handler);

    const res = await apiRequest<{ ok: boolean }>('/api/v1/fs/write', {
      method: 'PUT',
      body: { root: '/ws', path: 'a.ts', content: 'x' },
    });

    expect(res).toEqual({ ok: true });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'PUT /api/v1/fs/write',
        channel: 'cloudflare',
        confirmToken: 'tok-cf-approve',
        method: 'PUT',
        path: '/api/v1/fs/write',
      }),
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const retryInit = fetchMock.mock.calls[1]?.[1] as RequestInit;
    const retryHeaders = retryInit.headers as Record<string, string>;
    expect(retryHeaders['X-Agy-Confirm']).toBe('tok-cf-approve');
    expect(retryHeaders['X-Agy-Csrf']).toBe('1');
  });

  it('aborts without retrying when the user cancels the confirmation prompt', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: false,
          error: 'CONFIRMATION_REQUIRED',
          channel: 'cloudflare',
          action: 'POST /api/v1/sessions',
          confirmToken: 'tok-cf-cancel',
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const handler = vi.fn().mockResolvedValue(false);
    setConfirmWriteHandler(handler);

    let caught: unknown = null;
    try {
      await apiRequest('/api/v1/sessions', { method: 'POST', body: { title: 'x' } });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ApiError);
    expect((caught as ApiError).status).toBe(403);
    expect((caught as ApiError).code).toBe('CONFIRMATION_CANCELLED');
    expect(handler).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('skips modal prompt for passive markSessionRead telemetry on Cloudflare channel', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: false,
          error: 'CONFIRMATION_REQUIRED',
          channel: 'cloudflare',
          action: 'PUT /api/v1/sessions/s1/read',
          confirmToken: 'tok-cf-read',
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const handler = vi.fn().mockResolvedValue(true);
    setConfirmWriteHandler(handler);

    await expect(markSessionRead('s1', { lastReadStepCount: 3 })).rejects.toMatchObject({
      status: 403,
      code: 'CONFIRMATION_REQUIRED',
    });
    expect(handler).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('prefixes API calls with /pc when mounted under /pc/ while preserving logical confirm action', async () => {
    const origLocation = window.location;
    Object.defineProperty(window, 'location', {
      value: { pathname: '/pc/' },
      configurable: true,
    });
    try {
      expect(getAppBasePrefix()).toBe('/pc');
      expect(resolveApiUrl('/api/v1/sessions')).toBe('/pc/api/v1/sessions');
      expect(resolveApiUrl('/pc/api/v1/sessions')).toBe('/pc/api/v1/sessions');

      fetchMock
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              ok: false,
              error: 'CONFIRMATION_REQUIRED',
              channel: 'cloudflare',
              action: 'POST /api/v1/sessions',
              confirmToken: 'tok-pc-1',
            }),
            { status: 403, headers: { 'Content-Type': 'application/json' } },
          ),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ ok: true }), { status: 200 }),
        );

      const handler = vi.fn().mockResolvedValue(true);
      setConfirmWriteHandler(handler);

      const res = await apiRequest<{ ok: boolean }>('/api/v1/sessions', {
        method: 'POST',
        body: { title: 'pc-test' },
      });
      expect(res).toEqual({ ok: true });
      expect(fetchMock.mock.calls[0]?.[0]).toBe('/pc/api/v1/sessions');
      expect(fetchMock.mock.calls[1]?.[0]).toBe('/pc/api/v1/sessions');
      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'POST /api/v1/sessions',
          path: '/api/v1/sessions',
        }),
      );
    } finally {
      Object.defineProperty(window, 'location', {
        value: origLocation,
        configurable: true,
      });
    }
  });

  it('renews expired PTY_WRITE lease token via confirmWriteHandler and streams Side Chat under /pc/', async () => {
    const origLocation = window.location;
    Object.defineProperty(window, 'location', {
      value: { pathname: '/pc/' },
      configurable: true,
    });
    try {
      fetchMock
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              ok: false,
              error: 'CONFIRMATION_REQUIRED',
              channel: 'cloudflare',
              action: 'PTY_WRITE:term-1',
              confirmToken: 'tok-renewed-5m',
            }),
            { status: 403, headers: { 'Content-Type': 'application/json' } },
          ),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ ok: true, sessionId: 'term-1' }), { status: 200 }),
        );

      const handler = vi.fn().mockResolvedValue(true);
      setConfirmWriteHandler(handler);
      const renewedTokens: string[] = [];

      const inputRes = await sendTerminalInput('term-1', 'ls\n', {
        confirmToken: 'tok-expired',
        onConfirmTokenRenewed: (t) => renewedTokens.push(t),
      });
      expect(inputRes).toEqual({ ok: true, sessionId: 'term-1' });
      expect(renewedTokens).toEqual(['tok-renewed-5m']);
      expect(fetchMock.mock.calls[0]?.[0]).toBe('/pc/api/v1/terminal/sessions/term-1/input');

      const sseBody = [
        'event: meta\ndata: {"requestId":"req-1","model":"gemini-4-flash","label":"Flash","contextScope":"none"}\n\n',
        'event: delta\ndata: {"delta":"Hello "}\n\n',
        'event: done\ndata: {"requestId":"req-1","text":"Hello ","model":"gemini-4-flash","label":"Flash","durationMs":12}\n\n',
      ].join('');
      fetchMock.mockResolvedValueOnce(
        new Response(sseBody, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
      );

      const deltas: string[] = [];
      let doneText = '';
      await streamSideChatCompletion(
        { prompt: 'hi' },
        {
          onDelta: (d) => deltas.push(d.delta),
          onDone: (d) => {
            doneText = d.text;
          },
        },
      );
      expect(deltas).toEqual(['Hello ']);
      expect(doneText).toBe('Hello ');
      expect(fetchMock.mock.calls[2]?.[0]).toBe('/pc/api/v1/side-chat/completions');

      fetchMock
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ ok: true, runningCount: 0, running: [], recent: [], serverTime: 1 }),
            { status: 200 },
          ),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ ok: true, taskId: 'session:c1', alreadyFinished: true, status: 'done', exitCode: null }),
            { status: 200 },
          ),
        );

      const tasksRes = await listBackgroundTasks();
      expect(tasksRes.runningCount).toBe(0);
      const stopRes = await stopBackgroundTask('session:c1');
      expect(stopRes.alreadyFinished).toBe(true);
    } finally {
      Object.defineProperty(window, 'location', {
        value: origLocation,
        configurable: true,
      });
    }
  });

  it('calls v2 session-org, archive/delete, and workspace provisioning APIs with /pc/ prefixing', async () => {
    const origLocation = window.location;
    Object.defineProperty(window, 'location', {
      value: { pathname: '/pc/' },
      configurable: true,
    });
    try {
      fetchMock.mockImplementation(() =>
        Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 })),
      );

      await getSessionOrg(true);
      await toggleOrgPin({ type: 'project', id: 'p1', pinned: true });
      await mutateOrgGroup({ action: 'upsert', name: 'G1' });
      await reorderOrg({
        targetType: 'project',
        containerId: '__ungrouped__',
        zone: 'normal',
        orderedIds: ['p2', 'p1'],
      });
      await archiveSession('c1', { archived: true });
      await deleteSession('c1', 'local_hide');
      await browseWorkspace('/Users/dev', true);
      await mkdirWorkspace('/Users/dev', 'app');
      await getRemotePreflight('github');
      await listGithubRepos('acme', 15);
      await startRemoteProjectJob({
        provider: 'github',
        mode: 'gh_clone',
        parentDir: '/Users/dev',
        projectName: 'demo',
        github: { repoSpec: 'acme/demo' },
      });

      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ok: false, error: 'CONFIRMATION_REQUIRED', confirmToken: 'tok-x' }),
          { status: 403 },
        ),
      );
      await expect(cancelRemoteProjectJob('pjob_1')).rejects.toMatchObject({
        code: 'CONFIRMATION_REQUIRED',
      });

      const urls = fetchMock.mock.calls.map((c) => c[0]);
      expect(urls).toEqual([
        '/pc/api/v1/sessions/org?includeArchived=1',
        '/pc/api/v1/sessions/pin',
        '/pc/api/v1/sessions/groups',
        '/pc/api/v1/sessions/org/reorder',
        '/pc/api/v1/sessions/c1/archive',
        '/pc/api/v1/sessions/c1?mode=local_hide',
        '/pc/api/v1/workspace/browse?path=%2FUsers%2Fdev&showHidden=1',
        '/pc/api/v1/workspace/mkdir',
        '/pc/api/v1/workspace/remote-preflight?provider=github',
        '/pc/api/v1/workspace/github-repos?owner=acme&limit=15',
        '/pc/api/v1/projects/remote-jobs',
        '/pc/api/v1/projects/remote-jobs/pjob_1/cancel',
      ]);
    } finally {
      Object.defineProperty(window, 'location', {
        value: origLocation,
        configurable: true,
      });
    }
  });

  it('aborts getSessionDetail on timeout with SESSION_DETAIL_TIMEOUT and builds /api/v1/tasks filter query', async () => {
    fetchMock.mockImplementationOnce(
      (_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    );

    await expect(getSessionDetail('sess-slow', undefined, 20)).rejects.toMatchObject({
      code: 'SESSION_DETAIL_TIMEOUT',
      status: 504,
    });

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ ok: true, runningCount: 0, totalRunningCount: 2, running: [], recent: [], serverTime: 1 }),
        { status: 200 },
      ),
    );
    await listBackgroundTasks({ sessionId: 'sess-1', project: '/work/repo' });
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/v1/tasks?sessionId=sess-1&project=%2Fwork%2Frepo',
      expect.any(Object),
    );
  });

  it('prompts only once per browser session when server issues sessionConfirmToken and reuses it across distinct write routes', async () => {
    const expiresAt = Date.now() + 60 * 60 * 1000;
    const handler = vi.fn().mockResolvedValue(true);
    setConfirmWriteHandler(handler);

    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: false,
            error: 'CONFIRMATION_REQUIRED',
            channel: 'cloudflare',
            action: 'POST /api/v1/sessions',
            confirmToken: 'tok-action-1',
            sessionConfirmToken: 'tok-session-browser',
            sessionConfirmExpiresAt: expiresAt,
          }),
          { status: 403 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, cascadeId: 'c-1' }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
      );

    await apiRequest('/api/v1/sessions', { method: 'POST', body: { title: 'first' } });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(getSessionConfirmToken()).toBe('tok-session-browser');

    await apiRequest('/api/v1/sessions/c-1/archive', { method: 'POST', body: { archived: true } });
    expect(handler).toHaveBeenCalledTimes(1);

    const thirdCallHeaders = (fetchMock.mock.calls[2]?.[1] as RequestInit)?.headers as Record<string, string>;
    expect(thirdCallHeaders['X-Agy-Confirm']).toBe('tok-session-browser');
  });

  it('normalizes 502 empty-body and HTML gateway errors to BAD_GATEWAY without leaking raw HTML', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 502 }));
    await expect(apiRequest('/api/v1/sessions')).rejects.toMatchObject({
      status: 502,
      code: 'BAD_GATEWAY',
      message: 'BAD_GATEWAY',
    });

    fetchMock.mockResolvedValueOnce(
      new Response('<!doctype html><html><body>502 Bad Gateway</body></html>', {
        status: 502,
        headers: { 'Content-Type': 'text/html' },
      }),
    );
    await expect(apiRequest('/api/v1/sessions')).rejects.toMatchObject({
      status: 502,
      code: 'BAD_GATEWAY',
      message: 'BAD_GATEWAY',
    });

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ ok: false, error: 'UPSTREAM_BAD_GATEWAY', message: 'LanguageServer unavailable' }),
        { status: 502, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    await expect(apiRequest('/api/v1/sessions')).rejects.toMatchObject({
      status: 502,
      code: 'UPSTREAM_BAD_GATEWAY',
      message: 'LanguageServer unavailable',
    });
  });
});
