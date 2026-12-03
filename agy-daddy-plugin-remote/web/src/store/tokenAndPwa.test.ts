import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import swCode from '../../public/sw.js?raw';
import { getApiBaseOrigin, setApiBaseOrigin } from './api';
import {
  clearSavedToken,
  extractTokenAndScrubUrl,
  loadSavedToken,
  saveToken,
  scrubSwitchTicketFromUrl
} from './token';
import { RemoteStoreController } from './useRemoteStore';

describe('Token persistence, URL scrubbing, and reload reconnect', () => {
  beforeEach(() => {
    window.localStorage?.clear();
    window.sessionStorage?.clear();
    setApiBaseOrigin('');
    window.history.replaceState(null, '', '/');
  });

  afterEach(() => {
    setApiBaseOrigin('');
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('scrubSwitchTicketFromUrl removes switch_ticket while preserving or ensuring enter=1', () => {
    window.history.replaceState(null, '', '/?enter=1&switch_ticket=st_abc&session=cid-7');
    scrubSwitchTicketFromUrl();
    expect(window.location.search).toBe('?enter=1&session=cid-7');

    window.history.replaceState(null, '', '/?switch_ticket=st_xyz&session=cid-8');
    scrubSwitchTicketFromUrl();
    const params = new URLSearchParams(window.location.search);
    expect(params.has('switch_ticket')).toBe(false);
    expect(params.get('enter')).toBe('1');
    expect(params.get('session')).toBe('cid-8');

    window.history.replaceState(null, '', '/?enter=1&session=cid-9');
    scrubSwitchTicketFromUrl();
    expect(window.location.search).toBe('?enter=1&session=cid-9');
  });

  it('loadSavedToken prioritizes localStorage, syncs across storages, and isolates storage exceptions', () => {
    window.localStorage.setItem('agy_remote_token', 'tok_device_new');
    window.sessionStorage.setItem('agy_remote_token', 'tok_tab_old');
    expect(loadSavedToken()).toBe('tok_device_new');
    expect(window.sessionStorage.getItem('agy_remote_token')).toBe('tok_device_new');

    window.localStorage.clear();
    window.sessionStorage.setItem('agy_remote_token', 'tok_session_fallback');
    expect(loadSavedToken()).toBe('tok_session_fallback');
    expect(window.localStorage.getItem('agy_remote_token')).toBe('tok_session_fallback');

    // Throwing sessionStorage does not block localStorage read
    const origSessionStorage = Object.getOwnPropertyDescriptor(window, 'sessionStorage');
    const origLocalStorage = Object.getOwnPropertyDescriptor(window, 'localStorage');
    const throwingStorage = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('SecurityError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      }
    };

    try {
      Object.defineProperty(window, 'sessionStorage', { configurable: true, value: throwingStorage });
      window.localStorage.setItem('agy_remote_token', 'tok_local_only');
      expect(loadSavedToken()).toBe('tok_local_only');

      if (origSessionStorage) Object.defineProperty(window, 'sessionStorage', origSessionStorage);
      Object.defineProperty(window, 'localStorage', { configurable: true, value: throwingStorage });
      window.sessionStorage.setItem('agy_remote_token', 'tok_session_resilient');
      expect(loadSavedToken()).toBe('tok_session_resilient');
    } finally {
      if (origSessionStorage) Object.defineProperty(window, 'sessionStorage', origSessionStorage);
      if (origLocalStorage) Object.defineProperty(window, 'localStorage', origLocalStorage);
    }
  });

  it('extractTokenAndScrubUrl falls back to cached token when URL has no token', () => {
    const manifestLink = document.createElement('link');
    manifestLink.setAttribute('rel', 'manifest');
    manifestLink.setAttribute('href', '/manifest.webmanifest');
    document.head.appendChild(manifestLink);
    try {
      saveToken('tok_cached_123');
      expect(manifestLink.getAttribute('href')).toBe('/manifest.webmanifest');
      window.history.replaceState(null, '', '/?enter=1&session=s1');
      const state = extractTokenAndScrubUrl();
      expect(state.token).toBe('tok_cached_123');
      expect(state.enteredFromLanding).toBe(true);
      expect(state.sessionId).toBe('s1');
      expect(window.location.search).toBe('?enter=1&session=s1');
      expect(manifestLink.getAttribute('href')).toBe('/manifest.webmanifest');
      clearSavedToken();
      expect(manifestLink.getAttribute('href')).toBe('/manifest.webmanifest');
    } finally {
      manifestLink.remove();
    }
  });

  it('RemoteStoreController.init auto-connects with cached token, preserves token on transient network error, and surfaces authError on 401', async () => {
    window.localStorage.setItem('agy_remote_token', 'tok_reload_1');
    window.history.replaceState(null, '', '/?enter=1');

    vi.stubGlobal(
      'EventSource',
      class MockEventSource {
        addEventListener() {}
        close() {}
      }
    );

    const authHeaders: string[] = [];
    let mode: 'network_fail' | 'unauthorized' | 'ok' = 'network_fail';

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        const auth = headers.get('Authorization') || '';
        if (auth) authHeaders.push(auth);

        if (mode === 'network_fail') {
          throw new TypeError('Failed to fetch');
        }
        if (mode === 'unauthorized') {
          return {
            ok: false,
            status: 401,
            text: async () => JSON.stringify({ ok: false, error: 'UNAUTHORIZED' })
          };
        }
        if (url.includes('/api/v1/bootstrap')) {
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                ok: true,
                channel: 'cloudflare',
                permissionLevel: 'L1',
                writeEnabled: true,
                models: [{ id: 'g25', shortName: 'G2.5' }],
                workspaces: ['/repo']
              })
          };
        }
        if (url.includes('/api/v1/sessions')) {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ ok: true, sessions: [] })
          };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
      })
    );

    const ctrl = new RemoteStoreController();
    await ctrl.init();

    // Attempted auto-connection using cached token; transient network error keeps cached token intact
    expect(authHeaders).toContain('Bearer tok_reload_1');
    expect(ctrl.getState().token).toBe('tok_reload_1');
    expect(ctrl.getState().authError).toBe('');
    expect(window.localStorage.getItem('agy_remote_token')).toBe('tok_reload_1');

    // Coming back online retries connectAndSync automatically; 401 exposes authError cleanly
    mode = 'unauthorized';
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => {
      expect(ctrl.getState().authError).not.toBe('');
    });

    // Next valid reconnect clears authError
    mode = 'ok';
    await ctrl.connectAndSync();
    expect(ctrl.getState().authError).toBe('');
    expect(ctrl.getState().bootstrap?.channel).toBe('cloudflare');

    ctrl.destroy();
    clearSavedToken();
  });

  it('sw.js uses /icon-192.png for notifications and isolates "/" and "/?enter=1" navigation caches', async () => {
    const listeners = new Map<string, Array<(ev: unknown) => void>>();
    const showNotification = vi.fn().mockResolvedValue(undefined);
    const putCalls: Array<{ cacheName: string; key: string; body: string }> = [];
    const cacheStore = new Map<string, Response>();

    const makeCache = (cacheName: string) => ({
      addAll: vi.fn().mockResolvedValue(undefined),
      match: vi.fn(async (req: Request | string) => {
        const key = typeof req === 'string' ? req : new URL(req.url).pathname + new URL(req.url).search;
        return cacheStore.get(`${cacheName}:${key}`);
      }),
      put: vi.fn(async (req: Request | string, res: Response) => {
        const key = typeof req === 'string' ? req : new URL(req.url).pathname + new URL(req.url).search;
        const txt = await res.clone().text();
        putCalls.push({ cacheName, key, body: txt });
        cacheStore.set(`${cacheName}:${key}`, new Response(txt, { status: 200 }));
      })
    });

    const cachesMock = {
      open: vi.fn(async (name: string) => makeCache(name)),
      keys: vi.fn().mockResolvedValue([]),
      delete: vi.fn().mockResolvedValue(true),
      match: vi.fn(async (req: Request | string) => {
        const key = typeof req === 'string' ? req : new URL(req.url).pathname + new URL(req.url).search;
        return cacheStore.get(`agy-remote-shell-v3:${key}`);
      })
    };

    const fetchMock = vi.fn(async (req: Request) => {
      const u = new URL(req.url);
      if (u.searchParams.get('enter') === '1') {
        return new Response('console-shell', { status: 200 });
      }
      return new Response('landing-shell', { status: 200 });
    });

    const selfCtx = {
      location: { origin: 'https://remote.example.com' },
      navigator: {},
      skipWaiting: vi.fn(),
      clients: { claim: vi.fn(), matchAll: vi.fn(), openWindow: vi.fn() },
      registration: { showNotification },
      addEventListener(type: string, fn: (ev: unknown) => void) {
        const list = listeners.get(type) || [];
        list.push(fn);
        listeners.set(type, list);
      }
    };

    const fn = new Function('self', 'URL', 'Response', 'Promise', 'caches', 'fetch', swCode);
    fn(selfCtx, URL, Response, Promise, cachesMock, fetchMock);

    // Push uses PNG icon
    const pushWaits: Promise<unknown>[] = [];
    for (const handler of listeners.get('push') || []) {
      handler({
        data: { json: () => ({ title: 'Done', body: 'Ready', sessionId: 's1' }) },
        waitUntil: (p: Promise<unknown>) => pushWaits.push(Promise.resolve(p))
      });
    }
    await Promise.all(pushWaits);
    expect(showNotification).toHaveBeenCalledWith(
      'Done',
      expect.objectContaining({
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        data: expect.objectContaining({ url: '/?enter=1&session=s1' })
      })
    );

    // Fetch '/' and '/?enter=1' store into isolated keys
    const handleFetch = async (urlStr: string) => {
      let respPromise: Promise<Response> | null = null;
      for (const handler of listeners.get('fetch') || []) {
        handler({
          request: { method: 'GET', mode: 'navigate', url: urlStr },
          respondWith: (p: Promise<Response>) => {
            respPromise = Promise.resolve(p);
          }
        });
      }
      expect(respPromise).not.toBeNull();
      return respPromise!;
    };

    const rLanding = await handleFetch('https://remote.example.com/');
    expect(await rLanding.text()).toBe('landing-shell');
    const rConsole = await handleFetch('https://remote.example.com/?enter=1');
    expect(await rConsole.text()).toBe('console-shell');

    await new Promise((r) => setTimeout(r, 10));
    expect(putCalls.some((c) => c.key === '/' && c.body === 'landing-shell')).toBe(true);
    expect(putCalls.some((c) => c.key === '/?enter=1' && c.body === 'console-shell')).toBe(true);
    expect(cacheStore.get('agy-remote-shell-v3:/')?.status).toBe(200);
    expect(await cacheStore.get('agy-remote-shell-v3:/')?.clone().text()).toBe('landing-shell');
    expect(await cacheStore.get('agy-remote-shell-v3:/?enter=1')?.clone().text()).toBe('console-shell');
  });

  it('RemoteStoreController.logoutToken calls /api/v1/auth/logout before clearing local token', async () => {
    window.localStorage.setItem('agy_remote_token', 'ags_logout_dev_1');
    const calls: Array<{ url: string; method: string; auth: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        calls.push({
          url: String(input),
          method: String(init?.method || 'GET'),
          auth: headers.get('Authorization') || ''
        });
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ ok: true, loggedOut: true })
        };
      })
    );

    const ctrl = new RemoteStoreController();
    ctrl.logoutToken();

    await Promise.resolve();
    expect(window.localStorage.getItem('agy_remote_token')).toBeNull();
    expect(ctrl.getState().token).toBe('');
    expect(calls.some((c) => c.url.endsWith('/api/v1/auth/logout') && c.method === 'POST' && c.auth === 'Bearer ags_logout_dev_1')).toBe(true);
    ctrl.destroy();
  });

  it('RemoteStoreController.init replaces stale cached token with fresh Cookie session on re-scan', async () => {
    window.localStorage.setItem('agy_remote_token', 'ags_stale_revoked_device');
    window.sessionStorage.setItem('agy_remote_token', 'ags_stale_revoked_device');
    window.history.replaceState(null, '', '/?enter=1');

    vi.stubGlobal(
      'EventSource',
      class MockEventSource {
        addEventListener() {}
        close() {}
      }
    );

    const bootstrapAuths: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        if (url.includes('/api/v1/auth/session')) {
          expect(headers.get('Authorization')).toBeNull();
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                ok: true,
                authenticated: true,
                deviceId: 'dev_fresh',
                sessionToken: 'ags_fresh_cookie_session'
              })
          };
        }
        if (url.includes('/api/v1/bootstrap')) {
          const auth = headers.get('Authorization') || '';
          bootstrapAuths.push(auth);
          if (auth !== 'Bearer ags_fresh_cookie_session') {
            return { ok: false, status: 401, text: async () => JSON.stringify({ ok: false, error: 'UNAUTHORIZED' }) };
          }
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                ok: true,
                channel: 'cloudflare',
                permissionLevel: 'L1',
                writeEnabled: true,
                models: [{ id: 'g25', shortName: 'G2.5' }],
                workspaces: ['/repo']
              })
          };
        }
        if (url.includes('/api/v1/sessions')) {
          return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, sessions: [] }) };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
      })
    );

    const ctrl = new RemoteStoreController();
    await ctrl.init();

    expect(ctrl.getState().token).toBe('ags_fresh_cookie_session');
    expect(ctrl.getState().authError).toBe('');
    expect(window.localStorage.getItem('agy_remote_token')).toBe('ags_fresh_cookie_session');
    expect(window.sessionStorage.getItem('agy_remote_token')).toBe('ags_fresh_cookie_session');
    expect(bootstrapAuths).toEqual(['Bearer ags_fresh_cookie_session']);

    ctrl.destroy();
    clearSavedToken();
  });

  it('RemoteStoreController.init recovers same-origin Cookie over stale switched apiBaseOrigin', async () => {
    setApiBaseOrigin('https://stale-channel.example.com');
    window.localStorage.setItem('agy_remote_token', 'ags_stale_switched_token');
    window.history.replaceState(null, '', '/?enter=1');

    vi.stubGlobal(
      'EventSource',
      class MockEventSource {
        addEventListener() {}
        close() {}
      }
    );

    const requestedUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        requestedUrls.push(url);
        const headers = new Headers(init?.headers);
        if (url === '/api/v1/auth/session') {
          expect(headers.get('Authorization')).toBeNull();
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                ok: true,
                authenticated: true,
                deviceId: 'dev_origin_recovered',
                sessionToken: 'ags_current_origin_cookie'
              })
          };
        }
        if (url === '/api/v1/bootstrap') {
          expect(headers.get('Authorization')).toBe('Bearer ags_current_origin_cookie');
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                ok: true,
                channel: 'cloudflare',
                permissionLevel: 'L1',
                writeEnabled: true,
                models: [{ id: 'g25', shortName: 'G2.5' }],
                workspaces: ['/repo']
              })
          };
        }
        if (url === '/api/v1/sessions') {
          return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, sessions: [] }) };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
      })
    );

    const ctrl = new RemoteStoreController();
    await ctrl.init();

    expect(requestedUrls.some((u) => u.startsWith('https://stale-channel.example.com'))).toBe(false);
    expect(requestedUrls[0]).toBe('/api/v1/auth/session');
    expect(getApiBaseOrigin()).toBe('');
    expect(ctrl.getState().apiBaseOrigin).toBe('');
    expect(ctrl.getState().token).toBe('ags_current_origin_cookie');
    expect(window.localStorage.getItem('agy_remote_token')).toBe('ags_current_origin_cookie');

    ctrl.destroy();
    clearSavedToken();
  });

  it('RemoteStoreController.init preserves switched apiBaseOrigin on normal reload with same Cookie session', async () => {
    setApiBaseOrigin('https://selected-channel.example.com');
    window.localStorage.setItem('agy_remote_token', 'ags_active_session');
    window.history.replaceState(null, '', '/?enter=1');

    vi.stubGlobal(
      'EventSource',
      class MockEventSource {
        addEventListener() {}
        close() {}
      }
    );

    const bootstrapUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/v1/auth/session') {
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                ok: true,
                authenticated: true,
                deviceId: 'dev_active',
                sessionToken: 'ags_active_session'
              })
          };
        }
        if (url.endsWith('/api/v1/bootstrap')) {
          bootstrapUrls.push(url);
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                ok: true,
                channel: 'tailscale',
                permissionLevel: 'L1',
                writeEnabled: true,
                models: [{ id: 'g25', shortName: 'G2.5' }],
                workspaces: ['/repo']
              })
          };
        }
        if (url.endsWith('/api/v1/sessions')) {
          return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, sessions: [] }) };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
      })
    );

    const ctrl = new RemoteStoreController();
    await ctrl.init();

    expect(getApiBaseOrigin()).toBe('https://selected-channel.example.com');
    expect(ctrl.getState().apiBaseOrigin).toBe('https://selected-channel.example.com');
    expect(bootstrapUrls).toEqual(['https://selected-channel.example.com/api/v1/bootstrap']);
    expect(ctrl.getState().token).toBe('ags_active_session');

    ctrl.destroy();
    clearSavedToken();
  });

  it('RemoteStoreController keeps signed-out state across reload when /api/v1/auth/logout fails', async () => {
    window.localStorage.setItem('agy_remote_token', 'ags_logout_fail_1');
    window.history.replaceState(null, '', '/?enter=1');

    vi.stubGlobal(
      'EventSource',
      class MockEventSource {
        addEventListener() {}
        close() {}
      }
    );

    let logoutAttempt = 0;
    let bootstrapCount = 0;
    let authSessionChecks = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        if (url.endsWith('/api/v1/auth/logout')) {
          logoutAttempt += 1;
          if (logoutAttempt === 1) {
            return {
              ok: false,
              status: 500,
              text: async () => JSON.stringify({ ok: false, error: 'LOGOUT_UNAVAILABLE' })
            };
          }
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ ok: true, loggedOut: true })
          };
        }
        if (url === '/api/v1/auth/session') {
          authSessionChecks += 1;
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                ok: true,
                authenticated: true,
                deviceId: 'dev_still_cookie',
                sessionToken: 'ags_still_valid_cookie'
              })
          };
        }
        if (url.endsWith('/api/v1/bootstrap')) {
          bootstrapCount += 1;
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                ok: true,
                channel: 'cloudflare',
                permissionLevel: 'L1',
                writeEnabled: true,
                models: [{ id: 'g25', shortName: 'G2.5' }],
                workspaces: ['/repo']
              })
          };
        }
        if (url.endsWith('/api/v1/sessions')) {
          return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, sessions: [] }) };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, auth: headers.get('Authorization') || '' }) };
      })
    );

    const ctrl1 = new RemoteStoreController();
    ctrl1.logoutToken();
    await new Promise((r) => setTimeout(r, 10));

    expect(ctrl1.getState().token).toBe('');
    expect(ctrl1.getState().authError).not.toBe('');
    expect(window.localStorage.getItem('agy_remote_pending_logout')).toBe('1');
    ctrl1.destroy();

    // Reload while server still had the old Cookie before retry revocation runs
    const ctrl2 = new RemoteStoreController();
    await ctrl2.init();

    expect(logoutAttempt).toBe(2);
    expect(authSessionChecks).toBe(0);
    expect(bootstrapCount).toBe(0);
    expect(ctrl2.getState().token).toBe('');
    expect(window.localStorage.getItem('agy_remote_pending_logout')).toBeNull();

    // Explicit sign-in works cleanly after logout completes
    await ctrl2.submitManualToken('ags_relogin_after_logout');
    expect(ctrl2.getState().token).toBe('ags_relogin_after_logout');
    expect(bootstrapCount).toBe(1);

    ctrl2.destroy();
    clearSavedToken();
  });

  it('RemoteStoreController.logoutToken is idempotent across repeated clicks and ignores stale logout resolution', async () => {
    window.localStorage.setItem('agy_remote_token', 'ags_repeat_logout_1');
    window.history.replaceState(null, '', '/?enter=1');

    vi.stubGlobal(
      'EventSource',
      class MockEventSource {
        addEventListener() {}
        close() {}
      }
    );

    const logoutResolvers: Array<(v: { ok: boolean; status: number; text: () => Promise<string> }) => void> = [];
    let logoutCall = 0;
    let bootstrapCount = 0;
    let authSessionChecks = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/v1/auth/logout')) {
          logoutCall += 1;
          if (logoutCall === 1) {
            // Delayed stale response that eventually succeeds AFTER a newer failing logoutToken() call
            return await new Promise((resolve) => {
              logoutResolvers.push(resolve);
            });
          }
          return {
            ok: false,
            status: 500,
            text: async () => JSON.stringify({ ok: false, error: 'LOGOUT_STILL_FAILING' })
          };
        }
        if (url === '/api/v1/auth/session') {
          authSessionChecks += 1;
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                ok: true,
                authenticated: true,
                deviceId: 'dev_repeat_cookie',
                sessionToken: 'ags_repeat_still_valid'
              })
          };
        }
        if (url.endsWith('/api/v1/bootstrap')) {
          bootstrapCount += 1;
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ ok: true, channel: 'cloudflare', permissionLevel: 'L1', writeEnabled: true })
          };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
      })
    );

    const ctrl1 = new RemoteStoreController();
    ctrl1.logoutToken();
    // Repeated logout while token already cleared must remain idempotent and keep pending flag
    ctrl1.logoutToken();
    await new Promise((r) => setTimeout(r, 10));

    // Even if first stale logout resolves ok later, newer pending logout must NOT be cleared
    logoutResolvers[0]?.({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ ok: true, loggedOut: true })
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(ctrl1.getState().token).toBe('');
    expect(window.localStorage.getItem('agy_remote_pending_logout')).toBe('1');
    ctrl1.destroy();

    // Reload after repeated logout: must NOT call /api/v1/auth/session or /api/v1/bootstrap
    const ctrl2 = new RemoteStoreController();
    await ctrl2.init();

    expect(authSessionChecks).toBe(0);
    expect(bootstrapCount).toBe(0);
    expect(ctrl2.getState().token).toBe('');
    expect(window.localStorage.getItem('agy_remote_pending_logout')).toBe('1');

    ctrl2.destroy();
    window.localStorage.removeItem('agy_remote_pending_logout');
    window.localStorage.removeItem('agy_remote_pending_logout_target');
    clearSavedToken();
  });

  it('RemoteStoreController retries cross-origin logout against selected channel with original bearer until target revokes', async () => {
    setApiBaseOrigin('https://selected-channel.example.com');
    window.localStorage.setItem('agy_remote_token', 'ags_cross_origin_1');
    window.history.replaceState(null, '', '/?enter=1');

    vi.stubGlobal(
      'EventSource',
      class MockEventSource {
        addEventListener() {}
        close() {}
      }
    );

    const logoutAttempts: Array<{ url: string; auth: string }> = [];
    let targetRevokeReady = false;
    let bootstrapCount = 0;
    let authSessionChecks = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        if (url.endsWith('/api/v1/auth/logout')) {
          const auth = headers.get('Authorization') || '';
          logoutAttempts.push({ url, auth });
          if (url.startsWith('https://selected-channel.example.com/')) {
            if (!targetRevokeReady) {
              throw new TypeError('network down to selected channel');
            }
            expect(auth).toBe('Bearer ags_cross_origin_1');
            return {
              ok: true,
              status: 200,
              text: async () => JSON.stringify({ ok: true, loggedOut: true })
            };
          }
          // Page same-origin returns no-op 200 because the target session lives on selected-channel
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ ok: true, loggedOut: true })
          };
        }
        if (url.includes('/api/v1/auth/session')) {
          authSessionChecks += 1;
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                ok: true,
                authenticated: true,
                deviceId: 'dev_cross',
                sessionToken: 'ags_page_origin_cookie'
              })
          };
        }
        if (url.endsWith('/api/v1/bootstrap')) {
          bootstrapCount += 1;
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ ok: true, channel: 'tailscale', permissionLevel: 'L1', writeEnabled: true })
          };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
      })
    );

    const ctrl1 = new RemoteStoreController();
    ctrl1.logoutToken();
    await new Promise((r) => setTimeout(r, 10));

    // Repeated logout while target channel fails must STILL target selected-channel with Bearer ags_cross_origin_1
    ctrl1.logoutToken();
    await new Promise((r) => setTimeout(r, 10));

    expect(window.localStorage.getItem('agy_remote_pending_logout')).toBe('1');
    expect(logoutAttempts.filter((a) => a.url === 'https://selected-channel.example.com/api/v1/auth/logout' && a.auth === 'Bearer ags_cross_origin_1').length).toBe(2);
    ctrl1.destroy();

    // Reload while target channel still fails -> page same-origin no-op 200 must NOT clear pending logout
    const ctrl2 = new RemoteStoreController();
    await ctrl2.init();
    expect(authSessionChecks).toBe(0);
    expect(bootstrapCount).toBe(0);
    expect(ctrl2.getState().token).toBe('');
    expect(window.localStorage.getItem('agy_remote_pending_logout')).toBe('1');
    ctrl2.destroy();

    // Once target channel succeeds, reload revokes original session on selected-channel and clears pending state
    targetRevokeReady = true;
    const ctrl3 = new RemoteStoreController();
    await ctrl3.init();
    expect(logoutAttempts.some((a) => a.url === 'https://selected-channel.example.com/api/v1/auth/logout' && a.auth === 'Bearer ags_cross_origin_1')).toBe(true);
    expect(authSessionChecks).toBe(0);
    expect(bootstrapCount).toBe(0);
    expect(ctrl3.getState().token).toBe('');
    expect(window.localStorage.getItem('agy_remote_pending_logout')).toBeNull();
    expect(window.localStorage.getItem('agy_remote_pending_logout_target')).toBeNull();

    ctrl3.destroy();
    setApiBaseOrigin('');
    clearSavedToken();
  });
});
