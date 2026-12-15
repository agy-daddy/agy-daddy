const SHELL_CACHE = 'agy-remote-shell-v3';
const ASSET_CACHE = 'agy-remote-assets-v3';
const SHELL_URLS = [
  '/?enter=1',
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
  '/icon.svg'
];
const STATIC_PUBLIC_PATHS = new Set([
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
  '/manifest.webmanifest'
]);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_URLS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== SHELL_CACHE && k !== ASSET_CACHE)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws/') || url.pathname === '/entry') {
    return;
  }

  // Never intercept or cache tokenized manifest requests so Add-to-Home-Screen gets fresh start_url
  if (url.pathname === '/manifest.webmanifest' && (url.searchParams.has('t') || url.searchParams.has('token'))) {
    return;
  }

  // CacheFirst for hashed Vite assets & static shell icons
  if (url.pathname.startsWith('/assets/') || STATIC_PUBLIC_PATHS.has(url.pathname)) {
    event.respondWith(
      caches.open(ASSET_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        const fresh = await fetch(req);
        if (fresh && fresh.ok) {
          cache.put(req, fresh.clone()).catch(() => {});
        }
        return fresh;
      })
    );
    return;
  }

  // NetworkFirst for / and HTML navigation (keep '/' landing and '/?enter=1' console caches isolated)
  if (req.mode === 'navigate' || url.pathname === '/' || url.pathname === '/index.html') {
    const isConsoleNav =
      url.pathname === '/index.html' ||
      url.searchParams.get('enter') === '1' ||
      url.searchParams.get('direct') === '1' ||
      url.searchParams.has('switch_ticket');
    const hasUrlToken = url.searchParams.has('t') || url.searchParams.has('token');
    const cacheKey = isConsoleNav ? '/?enter=1' : '/';
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok && !hasUrlToken) {
            const copy = res.clone();
            caches.open(SHELL_CACHE).then((c) => c.put(cacheKey, copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const cached =
            (await caches.match(cacheKey)) ||
            (await caches.match('/?enter=1')) ||
            (await caches.match('/'));
          return cached || new Response('Offline', { status: 503, statusText: 'Offline' });
        })
    );
  }
});

function resolveBadgeCountFromPayload(payload) {
  if (!payload || typeof payload !== 'object') return 0;
  if (payload.badgeEnabled === false || payload.enableAppBadge === false) return -1;
  const raw = payload.badgeCount ?? payload.unreadCount ?? payload.pendingCount ?? payload.count;
  const parsed = Number(raw);
  if (Number.isFinite(parsed)) {
    return parsed > 0 ? Math.floor(parsed) : 0;
  }
  const hasReminder =
    payload.type === 'attention' ||
    payload.type === 'test' ||
    payload.status === 'DONE' ||
    payload.status === 'PENDING' ||
    payload.status === 'ERROR' ||
    Boolean(payload.title || payload.body);
  return hasReminder ? 1 : 0;
}

function updateSwAppBadge(count) {
  try {
    const nav = typeof self !== 'undefined' ? self.navigator : undefined;
    if (!nav || typeof nav !== 'object') return Promise.resolve();
    if (count > 0 && 'setAppBadge' in nav && typeof nav.setAppBadge === 'function') {
      return Promise.resolve().then(() => nav.setAppBadge(count)).catch(() => {});
    }
    if (count === 0 && 'clearAppBadge' in nav && typeof nav.clearAppBadge === 'function') {
      return Promise.resolve().then(() => nav.clearAppBadge()).catch(() => {});
    }
  } catch {}
  return Promise.resolve();
}

function clearSwAppBadge() {
  try {
    const nav = typeof self !== 'undefined' ? self.navigator : undefined;
    if (!nav || typeof nav !== 'object') return Promise.resolve();
    if ('clearAppBadge' in nav && typeof nav.clearAppBadge === 'function') {
      return Promise.resolve().then(() => nav.clearAppBadge()).catch(() => {});
    }
  } catch {}
  return Promise.resolve();
}

self.addEventListener('push', (event) => {
  let payload = { title: 'Agy-Daddy Remote', body: '会话状态更新' };
  try {
    if (event.data) {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') payload = { ...payload, ...parsed };
    }
  } catch {
    try {
      const txt = event.data ? event.data.text() : '';
      if (txt) payload.body = txt;
    } catch {}
  }
  const sessionId = payload.sessionId || (payload.data && payload.data.sessionId) || '';
  const approvalId = payload.approvalId || (payload.data && payload.data.approvalId) || '';
  const alertId = payload.alertId || (payload.data && payload.data.alertId) || '';
  const rawExplicitUrl =
    (typeof payload.url === 'string' && payload.url.trim()) ||
    (payload.data && typeof payload.data.url === 'string' && payload.data.url.trim()) ||
    '';
  const safeExplicitUrl =
    rawExplicitUrl.startsWith('/') && !rawExplicitUrl.startsWith('//') ? rawExplicitUrl : '';
  const isHostApproval = payload.type === 'host_approval' && Boolean(approvalId);
  let targetUrl = safeExplicitUrl
    || (sessionId ? `/?enter=1&session=${encodeURIComponent(sessionId)}` : '/?enter=1');
  if (isHostApproval && !safeExplicitUrl) {
    targetUrl = `/?enter=1&approvalId=${encodeURIComponent(approvalId)}${sessionId ? `&session=${encodeURIComponent(sessionId)}` : ''}`;
  }
  const badgeCount = resolveBadgeCountFromPayload(payload);
  const badgeTask = badgeCount >= 0
    ? updateSwAppBadge(badgeCount)
    : (payload.clearBadge === true ? clearSwAppBadge() : Promise.resolve());
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(payload.title || 'Agy-Daddy Remote', {
        body: payload.body || '',
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        tag: payload.tag || (isHostApproval ? `agy-approval-${approvalId}` : (sessionId ? `agy-session-${sessionId}` : 'agy-remote')),
        renotify: true,
        data: { url: targetUrl, sessionId, approvalId, alertId, type: payload.type || '' }
      }),
      badgeTask
    ])
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const sessionId = data.sessionId || '';
  const approvalId = data.approvalId || '';
  const alertId = data.alertId || '';
  const targetUrl = data.url || (approvalId ? `/?enter=1&approvalId=${encodeURIComponent(approvalId)}` : (sessionId ? `/?session=${encodeURIComponent(sessionId)}` : '/'));
  const isQuotaAlert = data.type === 'quota_alert' || (typeof targetUrl === 'string' && targetUrl.includes('sheet=telemetry') && targetUrl.includes('tab=quota'));

  event.waitUntil(
    Promise.all([
      clearSwAppBadge(),
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clientList) => {
        for (const client of clientList) {
          if ('focus' in client) {
            await client.focus();
            if (approvalId) {
              client.postMessage({ type: 'NAVIGATE_APPROVAL', approvalId, sessionId });
            } else if (isQuotaAlert) {
              client.postMessage({ type: 'NAVIGATE_QUOTA', url: targetUrl, alertId });
            } else if (sessionId) {
              client.postMessage({ type: 'NAVIGATE_SESSION', sessionId });
            }
            return;
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
    ])
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'CLEAR_APP_BADGE') {
    event.waitUntil(clearSwAppBadge());
  }
});
