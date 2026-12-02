const TOKEN_KEY = 'agy_remote_token';
const CID_KEY = 'agy_remote_client_id';
const DID_KEY = 'agy_remote_device_hint';

export interface InitialUrlState {
  token: string;
  sessionId: string;
  enteredFromLanding: boolean;
  switchTicket: string;
}

export function getClientId(): string {
  try {
    const existing = window.sessionStorage?.getItem(CID_KEY);
    if (existing) return existing;
    const next = `cli_${Math.random().toString(36).slice(2, 10)}`;
    window.sessionStorage?.setItem(CID_KEY, next);
    return next;
  } catch {
    return 'cli_default';
  }
}

export function getDeviceHint(): string {
  try {
    const existing = window.localStorage?.getItem(DID_KEY);
    if (existing) return existing;
    const next = `dev_${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage?.setItem(DID_KEY, next);
    return next;
  } catch {
    return 'dev_default';
  }
}

export function syncManifestLinkWithToken(token: string): void {
  try {
    if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
    const link = document.querySelector('link[rel="manifest"]');
    if (!link) return;
    const clean = String(token || '').trim();
    const nextHref = clean
      ? `/manifest.webmanifest?t=${encodeURIComponent(clean)}`
      : '/manifest.webmanifest';
    if (link.getAttribute('href') !== nextHref) {
      link.setAttribute('href', nextHref);
    }
  } catch {}
}

export function saveToken(token: string): void {
  const clean = token.trim();
  if (!clean) return;
  try {
    window.sessionStorage?.setItem(TOKEN_KEY, clean);
  } catch {}
  try {
    window.localStorage?.setItem(TOKEN_KEY, clean);
  } catch {}
  syncManifestLinkWithToken(clean);
}

export function loadSavedToken(): string {
  let localToken = '';
  let sessionToken = '';
  try {
    localToken = (window.localStorage?.getItem(TOKEN_KEY) || '').trim();
  } catch {}
  try {
    sessionToken = (window.sessionStorage?.getItem(TOKEN_KEY) || '').trim();
  } catch {}

  const resolved = localToken || sessionToken;
  if (!resolved) return '';

  if (localToken && sessionToken !== localToken) {
    try {
      window.sessionStorage?.setItem(TOKEN_KEY, localToken);
    } catch {}
  } else if (!localToken && sessionToken) {
    try {
      window.localStorage?.setItem(TOKEN_KEY, sessionToken);
    } catch {}
  }
  return resolved;
}

export function clearSavedToken(): void {
  try {
    window.sessionStorage?.removeItem(TOKEN_KEY);
  } catch {}
  try {
    window.localStorage?.removeItem(TOKEN_KEY);
  } catch {}
  syncManifestLinkWithToken('');
}

export function scrubSwitchTicketFromUrl(): void {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('switch_ticket')) return;
    url.searchParams.delete('switch_ticket');
    if (!url.searchParams.has('enter') && !url.searchParams.has('direct')) {
      url.searchParams.set('enter', '1');
    }
    const nextSearch = url.searchParams.toString();
    const nextUrl = `${url.pathname}${nextSearch ? `?${nextSearch}` : ''}${url.hash}`;
    window.history?.replaceState?.(null, '', nextUrl);
  } catch {}
}

export function syncSessionUrl(sessionId: string | null | undefined): void {
  try {
    const url = new URL(window.location.href);
    const clean = String(sessionId || '').trim();
    if (clean) {
      if (url.searchParams.get('session') === clean) return;
      url.searchParams.set('session', clean);
    } else {
      if (!url.searchParams.has('session')) return;
      url.searchParams.delete('session');
    }
    const nextSearch = url.searchParams.toString();
    const nextUrl = `${url.pathname}${nextSearch ? `?${nextSearch}` : ''}${url.hash}`;
    window.history?.replaceState?.(null, '', nextUrl);
  } catch {}
}

export function extractTokenAndScrubUrl(): InitialUrlState {
  let token = '';
  let sessionId = '';
  let enteredFromLanding = false;
  let switchTicket = '';

  try {
    const url = new URL(window.location.href);
    const urlToken = (url.searchParams.get('t') || url.searchParams.get('token') || '').trim();
    sessionId = (url.searchParams.get('session') || '').trim();
    switchTicket = (url.searchParams.get('switch_ticket') || '').trim();
    enteredFromLanding =
      url.searchParams.get('enter') === '1' || url.searchParams.get('direct') === '1';

    if (urlToken) {
      token = urlToken;
      saveToken(urlToken);
      url.searchParams.delete('t');
      url.searchParams.delete('token');
      const nextSearch = url.searchParams.toString();
      const nextUrl = `${url.pathname}${nextSearch ? `?${nextSearch}` : ''}${url.hash}`;
      window.history?.replaceState?.(null, '', nextUrl);
    } else {
      token = loadSavedToken();
      if (token) {
        syncManifestLinkWithToken(token);
      }
    }
  } catch {
    token = loadSavedToken();
    if (token) {
      syncManifestLinkWithToken(token);
    }
  }

  return { token, sessionId, enteredFromLanding, switchTicket };
}
