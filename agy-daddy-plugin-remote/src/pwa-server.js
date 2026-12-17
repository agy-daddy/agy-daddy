// @ts-check
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const zlib = require('node:zlib');
const {
  DEFAULT_CHANNELS,
  DEFAULT_SESSION_TTL_MS,
  DEFAULT_CONFIRM_TTL_MS,
  classifyRequestChannel,
  isChannelAllowed,
  isLanIp,
  isTailscaleIp,
  normalizePermissionLevel,
  isPermissionAtLeast,
  generateConfirmCode,
  createConfirmToken,
  verifyConfirmToken,
  safeTokenEqual,
  redactSensitiveText
} = require('./tunnel-security');
const { generatePwaHtml } = require('./pwa-html');
const { generateTunnelLandingHtml } = require('./tunnel-landing-html');
const { resolveWorkspaceOrg } = require('./session-org-store');
const { isCriticalApproval, enrichApprovalRecord } = require('./approval-helpers');

const workspaceOrg = resolveWorkspaceOrg(null);

const MAX_ACTION_BODY_BYTES = 15 * 1024 * 1024;
const MAX_RATE_LIMIT_ENTRIES = 2048;
const PING_GIF_BUFFER = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const FORBIDDEN_SECRET_KEYS = new Set(['pairingUrl', 'pairingToken', 'pcWeb', 'pendingConfirmations']);
const MOBILE_UA_RE = /\b(?:iPhone|iPod|Android|Mobile|Mobi|Phone|Windows Phone|IEMobile|BlackBerry|BB10|Opera Mini|Opera Mobi|HarmonyOS|OpenHarmony|Symbian|webOS)\b/i;
const DESKTOP_UA_RE = /\b(?:Macintosh|Mac OS X|Windows NT|Windows|Win64|WOW64|X11|CrOS|Linux|Electron)\b/i;

function detectClientPlatform(req) {
  const headers = req?.headers || {};
  const chMobile = String(headers['sec-ch-ua-mobile'] || '').trim();
  if (chMobile === '?1') return 'mobile';
  const ua = String(headers['user-agent'] || '').trim();
  if (!ua) {
    return chMobile === '?0' ? 'desktop' : 'unknown';
  }
  if (MOBILE_UA_RE.test(ua)) return 'mobile';
  if (chMobile === '?0') return 'desktop';
  if (DESKTOP_UA_RE.test(ua) || /\b(?:Mozilla\/5\.0|Chrome\/|Safari\/|Firefox\/|Edg\/)\b/i.test(ua)) {
    return 'desktop';
  }
  return 'unknown';
}

const STATIC_CSP_DIRECTIVES =
  "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

const SECURITY_HEADERS = Object.freeze({
  'Content-Security-Policy': STATIC_CSP_DIRECTIVES,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store'
});

const LANDING_SECURITY_HEADERS = Object.freeze({
  'Content-Security-Policy': STATIC_CSP_DIRECTIVES,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store'
});

function isSafeHostHeader(host) {
  return Boolean(host) && (/^[A-Za-z0-9.-]+(?::\d{1,5})?$/.test(host) || /^\[[0-9a-fA-F:]+\](?::\d{1,5})?$/.test(host));
}

const STATIC_MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8'
});

const LEGACY_COMPAT_TEMPLATE = [
  '<template id="agy-legacy-compat" hidden data-token-var="--ag-primary-bg" data-client-header="X-AG-Client-Id" data-client-key="agy_remote_client_id">',
  '<style>/* --ag-primary-bg */</style>',
  '<div id="agy-remote-context-drawer"><div id="agy-remote-context-detail"></div></div>',
  '<button id="agy-switch-channel-btn" type="button"></button>',
  '<button class="agy-speed-probe-btn" data-probe="/api/ping" type="button"></button>',
  '<details class="ctx-help"><summary>renderContextMobile</summary></details>',
  '</template>'
].join('');

const SESSION_COOKIE_NAME = 'agy_remote_session';

function parseCookies(req) {
  const raw = String(req?.headers?.cookie || '');
  const out = {};
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function extractRequestToken(req, urlObj) {
  const authHeader = String(req.headers?.authorization || '');
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  const headerToken = req.headers?.['x-agy-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  const cookies = parseCookies(req);
  if (typeof cookies[SESSION_COOKIE_NAME] === 'string' && cookies[SESSION_COOKIE_NAME].trim()) {
    return cookies[SESSION_COOKIE_NAME].trim();
  }
  return String(urlObj.searchParams.get('token') || urlObj.searchParams.get('t') || '').trim();
}

function stripPairingSecrets(value, seen = new WeakSet()) {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (seen.has(value)) return undefined;
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => stripPairingSecrets(item, seen));
  }
  if (Buffer.isBuffer(value)) {
    return value;
  }

  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN_SECRET_KEYS.has(k)) continue;
    out[k] = stripPairingSecrets(v, seen);
  }
  return out;
}

function normalizeTreeEntries(entries) {
  if (!Array.isArray(entries)) return [];
  return entries.map((ent) => {
    if (!ent || typeof ent !== 'object') return ent;
    const mapped = {
      ...ent,
      type: ent.type === 'directory' ? 'dir' : ent.type
    };
    if (Array.isArray(ent.children)) {
      mapped.children = normalizeTreeEntries(ent.children);
    }
    return mapped;
  });
}

const COMPRESSIBLE_STATIC_EXTS = new Set([
  '.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.txt', '.map'
]);
const GZIP_MIN_BYTES = 512;
const JSON_GZIP_MIN_BYTES = 1024;
const GZIP_CACHE_MAX = 64;
const staticGzipCache = new Map();

function acceptsGzip(req) {
  const enc = String(req?.headers?.['accept-encoding'] || '');
  return /\bgzip\b/i.test(enc);
}

function mergeVaryHeader(existing, token) {
  if (!existing) return token;
  const parts = String(existing).split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.some((p) => p.toLowerCase() === token.toLowerCase())) return parts.join(', ');
  parts.push(token);
  return parts.join(', ');
}

function getCachedGzip(cacheKey, buf) {
  if (cacheKey && staticGzipCache.has(cacheKey)) {
    return staticGzipCache.get(cacheKey);
  }
  const gz = zlib.gzipSync(buf, { level: 6 });
  if (cacheKey) {
    if (staticGzipCache.size >= GZIP_CACHE_MAX) {
      const oldest = staticGzipCache.keys().next().value;
      if (oldest !== undefined) staticGzipCache.delete(oldest);
    }
    staticGzipCache.set(cacheKey, gz);
  }
  return gz;
}

function sendJson(res, statusCode, payload, extraHeaders = null) {
  if (res.writableEnded) return;
  const sanitized = stripPairingSecrets(payload);
  const rawBuf = Buffer.from(JSON.stringify(sanitized), 'utf8');
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    ...SECURITY_HEADERS,
    ...(extraHeaders || {})
  };
  if (rawBuf.byteLength >= JSON_GZIP_MIN_BYTES && acceptsGzip(res.req)) {
    const gz = zlib.gzipSync(rawBuf, { level: 6 });
    headers['Content-Encoding'] = 'gzip';
    headers['Content-Length'] = String(gz.byteLength);
    headers.Vary = mergeVaryHeader(headers.Vary, 'Accept-Encoding');
    res.writeHead(statusCode, headers);
    res.end(gz);
    return;
  }
  headers['Content-Length'] = String(rawBuf.byteLength);
  res.writeHead(statusCode, headers);
  res.end(rawBuf);
}

function sendResult(res, result, defaultOkStatus = 200) {
  if (result && result.ok === false) {
    const status = Number.isInteger(result.statusCode) ? result.statusCode : 400;
    const body = { ...result };
    delete body.statusCode;
    sendJson(res, status, body);
    return;
  }
  const status = result && Number.isInteger(result.statusCode) ? result.statusCode : defaultOkStatus;
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    const body = { ...result };
    delete body.statusCode;
    sendJson(res, status, body);
    return;
  }
  sendJson(res, status, { ok: true, data: result });
}

function canonicalizeJsonValue(value) {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Buffer.isBuffer(value)) {
    return value.toString('base64');
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeJsonValue(item));
  }
  const out = {};
  for (const key of Object.keys(value).sort()) {
    const v = value[key];
    if (v !== undefined) {
      out[key] = canonicalizeJsonValue(v);
    }
  }
  return out;
}

function canonicalJsonString(value) {
  return JSON.stringify(canonicalizeJsonValue(value ?? null));
}

function sha256Hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function normalizeConfirmRoot(rawRoot) {
  const clean = String(rawRoot || '').trim();
  if (!clean) return '';
  try {
    return workspaceOrg.resolveRealPath(clean);
  } catch {
    return path.resolve(clean);
  }
}

function readJsonBody(req) {
  if (req && req._parsedJsonBodyPromise) {
    return req._parsedJsonBodyPromise;
  }
  const promise = new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > MAX_ACTION_BODY_BYTES) {
        settled = true;
        reject(Object.assign(new Error('PAYLOAD_TOO_LARGE'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        if (!raw) {
          resolve({});
          return;
        }
        const parsed = JSON.parse(raw);
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        reject(Object.assign(new Error('INVALID_JSON'), { statusCode: 400 }));
      }
    });
    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
  if (req) {
    req._parsedJsonBodyPromise = promise;
  }
  return promise;
}

function injectLegacyCompatHtml(html) {
  if (!html || html.includes('id="agy-remote-context-drawer"')) {
    return html;
  }
  if (html.includes('</body>')) {
    return html.replace('</body>', `${LEGACY_COMPAT_TEMPLATE}</body>`);
  }
  return `${html}${LEGACY_COMPAT_TEMPLATE}`;
}

function isInsideDir(targetPath, baseDir) {
  return workspaceOrg.isSameOrInside(targetPath, baseDir);
}

class MobileRemoteServer {
  constructor(options = {}) {
    this.requestedPort = Number.isInteger(options.port) ? options.port : 18765;
    this.host = options.host || '127.0.0.1';
    this.staticDir = options.staticDir !== undefined
      ? (options.staticDir ? path.resolve(options.staticDir) : '')
      : path.resolve(__dirname, '..', 'dist', 'web');
    this.getToken = typeof options.getToken === 'function' ? options.getToken : () => '';
    this.getConfirmSecret = typeof options.getConfirmSecret === 'function'
      ? options.getConfirmSecret
      : () => String(this.getToken() || 'agy-remote-confirm');
    this.getPermissionLevel = typeof options.getPermissionLevel === 'function'
      ? options.getPermissionLevel
      : () => (this.isWriteEnabled() ? 'L1' : 'L0');
    this.getSnapshot = typeof options.getSnapshot === 'function' ? options.getSnapshot : async () => ({ ok: true, panels: {} });
    this.getChannels = typeof options.getChannels === 'function' ? options.getChannels : () => DEFAULT_CHANNELS;
    this.getChannelEntries = typeof options.getChannelEntries === 'function'
      ? options.getChannelEntries
      : () => ({ tunnelMode: 'quick', writeEnabled: false, entries: [] });
    this.getTunnelHostname = typeof options.getTunnelHostname === 'function' ? options.getTunnelHostname : () => '';
    this.getProxySecret = typeof options.getProxySecret === 'function' ? options.getProxySecret : () => '';
    this.getPcWebProxyTarget = typeof options.getPcWebProxyTarget === 'function' ? options.getPcWebProxyTarget : () => null;
    this.isWriteEnabled = typeof options.isWriteEnabled === 'function' ? options.isWriteEnabled : () => false;
    this.onAction = typeof options.onAction === 'function' ? options.onAction : async () => ({ ok: true });
    this.v1Handlers = options.v1Handlers && typeof options.v1Handlers === 'object' ? options.v1Handlers : {};
    this.sseBroker = options.sseBroker || null;
    this.ptyManager = options.ptyManager || null;
    this.taskManager = options.taskManager || null;
    this.sideChatService = options.sideChatService || null;
    this.webPush = options.webPush || null;
    this.getNotificationConfig = typeof options.getNotificationConfig === 'function'
      ? options.getNotificationConfig
      : () => ({
          enablePushNotifications: this.webPush?.isEnabled ? this.webPush.isEnabled() !== false : true,
          enableAppBadge: this.webPush?.isBadgeEnabled ? this.webPush.isBadgeEnabled() !== false : true
        });
    this.mobileWorkspace = options.mobileWorkspace || null;
    this.workspaceBrowser = options.workspaceBrowser || null;
    this.remoteProvisioner = options.remoteProvisioner || null;
    this.getPinConfig = typeof options.getPinConfig === 'function'
      ? options.getPinConfig
      : () => ({ enabled: false, pinSalt: '', pinHash: '', pinEpoch: 0 });
    this.verifyPinSecret = typeof options.verifyPinSecret === 'function' ? options.verifyPinSecret : null;
    this.approvalsService = options.approvalsService || null;
    this.getWorktreeSessions = typeof options.getWorktreeSessions === 'function' ? options.getWorktreeSessions : () => null;
    this.onPtyUpgrade = typeof options.onPtyUpgrade === 'function' ? options.onPtyUpgrade : null;
    this.getSessionTtlMs = typeof options.getSessionTtlMs === 'function'
      ? options.getSessionTtlMs
      : () => DEFAULT_SESSION_TTL_MS;
    this.onSessionsChanged = typeof options.onSessionsChanged === 'function' ? options.onSessionsChanged : null;
    this.onConfirmRequested = typeof options.onConfirmRequested === 'function' ? options.onConfirmRequested : null;
    this.onConfirmUpdated = typeof options.onConfirmUpdated === 'function' ? options.onConfirmUpdated : null;

    this.server = null;
    this.port = null;
    this.sockets = new Set();
    this.clients = new Map();
    this.devices = new Map();
    this.switchTickets = new Map();
    this.redeemRateLimits = new Map();
    this.pinSessions = new Map();
    this.pinRateLimits = new Map();
    this.maxRateLimitEntries = Number.isInteger(options.maxRateLimitEntries) && options.maxRateLimitEntries > 0
      ? options.maxRateLimitEntries
      : MAX_RATE_LIMIT_ENTRIES;
    this.maintenanceTimer = null;
    this.pendingConfirmations = new Map();
    this.confirmAttemptLimits = new Map();
    this.confirmMaxAttempts = Number.isInteger(options.confirmMaxAttempts) && options.confirmMaxAttempts > 0
      ? options.confirmMaxAttempts
      : 5;
    this.confirmLockWindowMs = Number.isFinite(Number(options.confirmLockWindowMs)) && Number(options.confirmLockWindowMs) >= 1000
      ? Number(options.confirmLockWindowMs)
      : 5 * 60 * 1000;
    this.usedConfirmNonces = new Map();
    this.deviceSessions = new Map();
    this.authGeneration = 0;
    this.pairingTickets = new Map();
    this.activePairingTicket = '';
    this.activePtySockets = new Map();
    this.sessionPruneTimer = null;

    if (Array.isArray(options.initialDeviceSessions)) {
      const now = Date.now();
      for (const s of options.initialDeviceSessions) {
        if (s && typeof s.token === 'string' && s.token && Number.isFinite(Number(s.expiresAt)) && Number(s.expiresAt) > now) {
          this.deviceSessions.set(s.token, {
            id: String(s.id || `dev_${crypto.randomBytes(8).toString('hex')}`),
            token: s.token,
            deviceHint: String(s.deviceHint || 'device'),
            clientId: String(s.clientId || 'default'),
            userAgent: String(s.userAgent || ''),
            channel: String(s.channel || 'loopback'),
            createdAt: Number(s.createdAt || now),
            lastSeenAt: Number(s.lastSeenAt || now),
            expiresAt: Number(s.expiresAt)
          });
        }
      }
    }
  }

  _resolveSessionTtlMs() {
    const raw = Number(this.getSessionTtlMs?.());
    if (!Number.isFinite(raw) || raw < 60_000) return DEFAULT_SESSION_TTL_MS;
    return Math.min(90 * 24 * 60 * 60 * 1000, Math.floor(raw));
  }

  _isHttpsRequest(req, channel = 'loopback') {
    if (req?.socket?.encrypted === true) return true;
    if (channel === 'cloudflare') return true;
    const remoteIp = String(req?.socket?.remoteAddress || req?.remoteAddress || '')
      .replace(/^::ffff:/i, '')
      .trim()
      .toLowerCase();
    const fromLoopback = !remoteIp || remoteIp === '127.0.0.1' || remoteIp === '::1' || remoteIp === 'localhost';
    const xfProto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    const extractHost = (raw) => {
      const first = String(raw || '').split(',')[0].trim();
      if (!first) return '';
      try { return new URL(`http://${first}`).hostname.replace(/^\[|\]$/g, '').toLowerCase(); } catch { return first.split(':')[0].trim().toLowerCase(); }
    };
    if (channel === 'tailscale') {
      if (!fromLoopback) return false;
      const hostHeader = extractHost(req?.headers?.host);
      const forwardedHost = extractHost(req?.headers?.['x-forwarded-host']);
      return (
        xfProto === 'https' ||
        hostHeader.endsWith('.ts.net') ||
        forwardedHost.endsWith('.ts.net') ||
        Boolean(req?.headers?.['tailscale-user-login'])
      );
    }
    return fromLoopback && xfProto === 'https';
  }

  _buildDeviceSessionCookie(sessionToken, ttlMs, channel = 'loopback', req = null) {
    const maxAgeSec = Math.max(60, Math.floor(Number(ttlMs || DEFAULT_SESSION_TTL_MS) / 1000));
    const isHttpsChannel = this._isHttpsRequest(req, channel);
    return `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionToken)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}${isHttpsChannel ? '; Secure' : ''}`;
  }

  _buildClearDeviceSessionCookie(channel = 'loopback', req = null) {
    const isHttpsChannel = this._isHttpsRequest(req, channel);
    return `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${isHttpsChannel ? '; Secure' : ''}`;
  }

  _pruneExpiredPairingTickets(now = Date.now()) {
    for (const [k, v] of this.pairingTickets.entries()) {
      if (!v || now > v.expiresAt) {
        this.pairingTickets.delete(k);
        if (this.activePairingTicket === k) {
          this.activePairingTicket = '';
        }
      }
    }
  }

  issuePairingTicket({ ttlMs = 5 * 60 * 1000, now = Date.now(), reuseActive = false } = {}) {
    this._pruneExpiredPairingTickets(now);
    if (reuseActive && this.activePairingTicket) {
      const existing = this.pairingTickets.get(this.activePairingTicket);
      if (existing && existing.expiresAt - now >= 60_000) {
        return {
          ticket: this.activePairingTicket,
          expiresAt: existing.expiresAt,
          ttlMs: existing.expiresAt - now
        };
      }
    }
    while (this.pairingTickets.size >= 128) {
      const oldestKey = this.pairingTickets.keys().next().value;
      if (oldestKey === undefined) break;
      this.pairingTickets.delete(oldestKey);
      if (this.activePairingTicket === oldestKey) {
        this.activePairingTicket = '';
      }
    }
    const parsedTtl = Number.isFinite(Number(ttlMs)) ? Math.floor(Number(ttlMs)) : 5 * 60 * 1000;
    const boundedTtl = Math.max(1000, Math.min(10 * 60 * 1000, parsedTtl));
    const ticket = `agp_${crypto.randomBytes(24).toString('hex')}`;
    const expiresAt = now + boundedTtl;
    this.pairingTickets.set(ticket, { createdAt: now, expiresAt });
    if (reuseActive) {
      this.activePairingTicket = ticket;
    }
    return { ticket, expiresAt, ttlMs: boundedTtl };
  }

  consumePairingTicket(candidate, now = Date.now()) {
    const clean = String(candidate || '').trim();
    this._pruneExpiredPairingTickets(now);
    if (!clean) return false;
    const entry = this.pairingTickets.get(clean);
    if (!entry) return false;
    this.pairingTickets.delete(clean);
    if (this.activePairingTicket === clean) {
      this.activePairingTicket = '';
    }
    return now <= entry.expiresAt;
  }

  clearPairingTickets() {
    this.pairingTickets.clear();
    this.activePairingTicket = '';
  }

  _trackPtySocket(deviceId, socket) {
    const cleanId = String(deviceId || '').trim();
    if (!cleanId || !socket) return;
    let set = this.activePtySockets.get(cleanId);
    if (!set) {
      set = new Set();
      this.activePtySockets.set(cleanId, set);
    }
    set.add(socket);
    const cleanup = () => {
      const cur = this.activePtySockets.get(cleanId);
      if (!cur) return;
      cur.delete(socket);
      if (cur.size === 0) {
        this.activePtySockets.delete(cleanId);
      }
    };
    socket.once('close', cleanup);
  }

  _terminateDeviceConnections(deviceId) {
    const cleanId = String(deviceId || '').trim();
    if (!cleanId) return;
    try {
      this.sseBroker?.closeClientsByDeviceId?.(cleanId);
    } catch {}
    const ptySet = this.activePtySockets.get(cleanId);
    if (ptySet) {
      this.activePtySockets.delete(cleanId);
      for (const sock of Array.from(ptySet)) {
        try { sock.destroy(); } catch {}
      }
    }
  }

  _terminateAllDeviceConnections({ notify = false } = {}) {
    try {
      this.sseBroker?.closeAllClients?.({ notify });
    } catch {}
    for (const [devId, ptySet] of Array.from(this.activePtySockets.entries())) {
      this.activePtySockets.delete(devId);
      for (const sock of Array.from(ptySet)) {
        try { sock.destroy(); } catch {}
      }
    }
  }

  _notifySessionsChanged(now = Date.now()) {
    try {
      this.onSessionsChanged?.(this.exportDeviceSessions(now));
    } catch {}
  }

  _invalidateSwitchTicketsForDevice(deviceId) {
    const cleanId = String(deviceId || '').trim();
    if (!cleanId) return;
    for (const [tok, entry] of this.switchTickets.entries()) {
      if (entry && entry.sourceDeviceId === cleanId) {
        this.switchTickets.delete(tok);
      }
    }
  }

  _clearSwitchTickets() {
    this.switchTickets.clear();
  }

  _pruneExpiredDeviceSessions(now = Date.now()) {
    let changed = false;
    const removedDeviceIds = [];
    for (const [tok, sess] of this.deviceSessions.entries()) {
      if (!sess || !Number.isFinite(Number(sess.expiresAt)) || now > Number(sess.expiresAt)) {
        this.deviceSessions.delete(tok);
        if (sess?.id) removedDeviceIds.push(sess.id);
        changed = true;
      }
    }
    while (this.deviceSessions.size > 512) {
      let oldestTok = null;
      let oldestTs = Infinity;
      for (const [tok, sess] of this.deviceSessions.entries()) {
        const ts = Number(sess?.lastSeenAt || sess?.createdAt || 0);
        if (ts < oldestTs) {
          oldestTs = ts;
          oldestTok = tok;
        }
      }
      if (oldestTok === null) break;
      const oldestSess = this.deviceSessions.get(oldestTok);
      this.deviceSessions.delete(oldestTok);
      if (oldestSess?.id) removedDeviceIds.push(oldestSess.id);
      changed = true;
    }
    for (const devId of removedDeviceIds) {
      this._terminateDeviceConnections(devId);
      this._invalidateSwitchTicketsForDevice(devId);
    }
    if (changed) {
      this._notifySessionsChanged(now);
    }
    return changed;
  }

  issueDeviceSession(req, { channel = 'loopback', now = Date.now() } = {}) {
    this._pruneExpiredDeviceSessions(now);
    const ua = String(req?.headers?.['user-agent'] || '').trim();
    const clientId = String(req?.headers?.['x-ag-client-id'] || '').trim() || 'default';
    const rawHint = String(req?.headers?.['x-ag-device-hint'] || '').trim();
    const deviceHint = rawHint || ua.slice(0, 80) || `device:${channel}`;
    const id = `dev_${crypto.randomBytes(8).toString('hex')}`;
    const token = `ags_${crypto.randomBytes(24).toString('hex')}`;
    const ttlMs = this._resolveSessionTtlMs();
    const expiresAt = now + ttlMs;
    const entry = {
      id,
      token,
      deviceHint,
      clientId,
      userAgent: ua.slice(0, 160),
      channel: String(channel || 'loopback'),
      createdAt: now,
      lastSeenAt: now,
      expiresAt
    };
    this.deviceSessions.set(token, entry);
    this._notifySessionsChanged(now);
    return { id, token, expiresAt, ttlMs, deviceHint, channel: entry.channel };
  }

  verifyDeviceSession(candidate, now = Date.now()) {
    const clean = String(candidate || '').trim();
    if (!clean) return null;
    const entry = this.deviceSessions.get(clean);
    if (!entry) return null;
    if (!Number.isFinite(Number(entry.expiresAt)) || now > Number(entry.expiresAt)) {
      this.deviceSessions.delete(clean);
      this._terminateDeviceConnections(entry.id);
      this._invalidateSwitchTicketsForDevice(entry.id);
      this._notifySessionsChanged(now);
      return null;
    }
    entry.lastSeenAt = now;
    return entry;
  }

  revokeDeviceSession(deviceId) {
    const cleanId = String(deviceId || '').trim();
    if (!cleanId) return { ok: false, error: 'MISSING_DEVICE_ID', revoked: false };
    let count = 0;
    for (const [tok, sess] of this.deviceSessions.entries()) {
      if (sess && sess.id === cleanId) {
        this.deviceSessions.delete(tok);
        count += 1;
      }
    }
    this._terminateDeviceConnections(cleanId);
    this._invalidateSwitchTicketsForDevice(cleanId);
    if (count > 0) {
      this._notifySessionsChanged();
    }
    return { ok: true, id: cleanId, revoked: count > 0 };
  }

  clearDeviceSessions() {
    this.authGeneration += 1;
    this._terminateAllDeviceConnections({ notify: true });
    this.clearPairingTickets();
    this._clearSwitchTickets();
    if (this.deviceSessions.size > 0) {
      this.deviceSessions.clear();
      this._notifySessionsChanged();
    }
  }

  listDeviceSessions(now = Date.now()) {
    this._pruneExpiredDeviceSessions(now);
    const list = [];
    for (const sess of this.deviceSessions.values()) {
      list.push({
        id: sess.id,
        deviceHint: sess.deviceHint,
        clientId: sess.clientId,
        channel: sess.channel,
        createdAt: sess.createdAt,
        lastSeenAt: sess.lastSeenAt,
        expiresAt: sess.expiresAt
      });
    }
    list.sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0));
    return list;
  }

  exportDeviceSessions(now = Date.now()) {
    const list = [];
    for (const sess of this.deviceSessions.values()) {
      if (sess && Number.isFinite(Number(sess.expiresAt)) && now <= Number(sess.expiresAt)) {
        list.push({ ...sess });
      }
    }
    return list;
  }

  recordClientVisit(req, channel) {
    const clientId = String(req.headers?.['x-ag-client-id'] || '').trim() || 'default';
    const deviceHint = String(req.headers?.['x-ag-device-hint'] || req.headers?.['user-agent'] || '').trim() || `device:${channel}`;
    const now = Date.now();
    this.clients.set(clientId, { clientId, deviceHint, channel, lastSeenAt: now });
    const prevDev = this.devices.get(deviceHint) || { deviceHint, channelsSeen: [], clientIds: [], firstSeenAt: now };
    if (!prevDev.channelsSeen.includes(channel)) prevDev.channelsSeen.push(channel);
    if (!prevDev.clientIds.includes(clientId)) prevDev.clientIds.push(clientId);
    prevDev.lastChannel = channel;
    prevDev.lastSeenAt = now;
    this.devices.set(deviceHint, prevDev);
    return { clientId, deviceHint };
  }

  getTrackedDevices() {
    return {
      devices: Array.from(this.devices.values()),
      clients: Array.from(this.clients.values())
    };
  }

  clearTrackedDevices() {
    this.devices.clear();
    this.clients.clear();
    this.clearPinSessions();
  }

  clearPinSessions() {
    this.pinSessions.clear();
  }

  async start() {
    if (this.server) {
      return { host: this.host, port: this.port, url: this.getLocalUrl() };
    }

    this.server = http.createServer(async (req, res) => {
      try {
        await this._handleRequest(req, res);
      } catch (err) {
        const code = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
        const safeErr = redactSensitiveText(err?.code || err?.message || 'INTERNAL_ERROR');
        sendJson(res, code, { ok: false, error: safeErr });
      }
    });

    this.server.on('connection', (socket) => {
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
    });

    this.server.on('upgrade', (req, socket, head) => {
      this.sockets.add(socket);
      socket.on('error', () => {});
      socket.on('close', () => this.sockets.delete(socket));
      Promise.resolve(this._handleUpgrade(req, socket, head)).catch(() => {
        try {
          socket.destroy();
        } catch {}
      });
    });

    await /** @type {Promise<void>} */ (new Promise((resolve, reject) => {
      const onError = (err) => {
        this.server.removeListener('listening', onListen);
        reject(err);
      };
      const onListen = () => {
        this.server.removeListener('error', onError);
        const addr = this.server.address();
        this.port = addr && typeof addr === 'object' ? addr.port : this.requestedPort;
        resolve();
      };
      this.server.once('error', onError);
      this.server.once('listening', onListen);
      this.server.listen(this.requestedPort, this.host);
    }));

    if (!this.maintenanceTimer) {
      this.maintenanceTimer = setInterval(() => {
        const now = Date.now();
        this._pruneRateLimitMap(this.redeemRateLimits, now);
        this._pruneRateLimitMap(this.pinRateLimits, now);
        this._pruneConfirmState(now);
      }, 30_000);
      this.maintenanceTimer.unref?.();
    }

    if (!this.sessionPruneTimer) {
      this.sessionPruneTimer = setInterval(() => {
        const now = Date.now();
        this._pruneExpiredDeviceSessions(now);
        this._pruneExpiredPairingTickets(now);
        this._pruneExpiredSwitchTickets(now);
      }, 30_000);
      this.sessionPruneTimer.unref?.();
    }
    return {
      host: this.host,
      port: this.port,
      url: this.getLocalUrl()
    };
  }

  getLocalUrl() {
    if (!this.port) return '';
    const connectHost = this.host === '0.0.0.0' ? '127.0.0.1' : this.host;
    return `http://${connectHost}:${this.port}`;
  }

  _resolvePermission() {
    return normalizePermissionLevel(this.getPermissionLevel(), this.isWriteEnabled());
  }

  _extractPinSession(req, urlObj) {
    const headerVal = req.headers?.['x-agy-pin-session'];
    if (typeof headerVal === 'string' && headerVal.trim()) return headerVal.trim();
    return String(urlObj?.searchParams?.get('pin_session') || '').trim();
  }

  _getCurrentPinConfig() {
    const raw = this.getPinConfig?.() || {};
    const enabled = Boolean(raw.enabled && raw.pinHash && raw.pinSalt);
    return {
      enabled,
      pinSalt: String(raw.pinSalt || ''),
      pinHash: String(raw.pinHash || ''),
      pinEpoch: Number(raw.pinEpoch || 0)
    };
  }

  _isPinRequired() {
    return this._getCurrentPinConfig().enabled;
  }

  _isPinSessionValid(pinSessionToken, now = Date.now()) {
    const cfg = this._getCurrentPinConfig();
    if (!cfg.enabled) return true;
    const tok = String(pinSessionToken || '').trim();
    if (!tok) return false;
    const entry = this.pinSessions.get(tok);
    if (!entry) return false;
    const idleTtlMs = 24 * 60 * 60 * 1000;
    if (entry.pinEpoch !== cfg.pinEpoch || now - entry.lastUsedAt > idleTtlMs) {
      this.pinSessions.delete(tok);
      return false;
    }
    entry.lastUsedAt = now;
    return true;
  }

  _isAuthenticatedToken(provided, now = Date.now()) {
    const clean = String(provided || '').trim();
    if (!clean) return false;
    return Boolean(this.verifyDeviceSession(clean, now));
  }

  _authenticateTokenOnly(req, res, urlObj) {
    const provided = extractRequestToken(req, urlObj);
    const sess = this.verifyDeviceSession(provided);
    if (sess) {
      req._deviceSession = sess;
      return provided;
    }
    sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED' });
    return null;
  }

  _authenticate(req, res, urlObj) {
    const provided = this._authenticateTokenOnly(req, res, urlObj);
    if (!provided) return null;
    if (this._isPinRequired()) {
      const pinSession = this._extractPinSession(req, urlObj);
      if (!this._isPinSessionValid(pinSession)) {
        sendJson(res, 401, { ok: false, error: 'PIN_REQUIRED', pinRequired: true });
        return null;
      }
    }
    return provided;
  }

  _requirePermission(res, minLevel) {
    const current = this._resolvePermission();
    if (!isPermissionAtLeast(current, minLevel)) {
      sendJson(res, 403, {
        ok: false,
        error: 'PERMISSION_DENIED',
        required: minLevel,
        current
      });
      return false;
    }
    return true;
  }

  _resolveConfirmDeviceId(req, urlObj = null) {
    const sessId = String(req?._deviceSession?.id || '').trim();
    if (sessId) return sessId;
    const clientId = String(req?.headers?.['x-ag-client-id'] || urlObj?.searchParams?.get('clientId') || '').trim();
    if (clientId) return `client_${clientId}`;
    const parsedUrl = urlObj || (() => {
      try { return new URL(req?.url || '/', 'http://127.0.0.1'); } catch { return new URL('/', 'http://127.0.0.1'); }
    })();
    const tok = extractRequestToken(req, parsedUrl);
    const ip = String(req?.socket?.remoteAddress || req?.remoteAddress || '').trim();
    return `tok_${sha256Hex(`${tok}|${ip}`).slice(0, 16)}`;
  }

  _pruneConfirmState(now = Date.now()) {
    for (const [nonce, exp] of this.usedConfirmNonces.entries()) {
      if (!Number.isFinite(Number(exp)) || now > Number(exp)) {
        this.usedConfirmNonces.delete(nonce);
      }
    }
    for (const [id, entry] of this.pendingConfirmations.entries()) {
      if (!entry) {
        this.pendingConfirmations.delete(id);
        continue;
      }
      if (entry.status === 'pending' && now > entry.expiresAt) {
        entry.status = 'expired';
      }
      if (now > entry.expiresAt + 60 * 1000) {
        this.pendingConfirmations.delete(id);
      }
    }
    for (const [k, bucket] of this.confirmAttemptLimits.entries()) {
      if (!bucket) {
        this.confirmAttemptLimits.delete(k);
        continue;
      }
      if (bucket.lockedUntil > 0 && now >= bucket.lockedUntil) {
        this.confirmAttemptLimits.delete(k);
        continue;
      }
      if (!bucket.lockedUntil && now > Number(bucket.updatedAt || 0) + this.confirmLockWindowMs) {
        this.confirmAttemptLimits.delete(k);
      }
    }
  }

  _confirmAttemptKey(deviceId = '', action = '') {
    const dev = String(deviceId || '').trim() || 'anon';
    const act = String(action || '').trim();
    return `${dev}::${act}`;
  }

  _getConfirmLockState(deviceId = '', action = '', now = Date.now()) {
    this._pruneConfirmState(now);
    const key = this._confirmAttemptKey(deviceId, action);
    const bucket = this.confirmAttemptLimits.get(key);
    if (bucket && bucket.lockedUntil > now) {
      return { locked: true, lockedUntil: bucket.lockedUntil, attempts: bucket.attempts, remainingAttempts: 0 };
    }
    if (!bucket && this.confirmAttemptLimits.size >= this.maxRateLimitEntries) {
      return { locked: true, lockedUntil: now + this.confirmLockWindowMs, attempts: this.confirmMaxAttempts, remainingAttempts: 0 };
    }
    const attempts = bucket ? Number(bucket.attempts || 0) : 0;
    return {
      locked: false,
      lockedUntil: 0,
      attempts,
      remainingAttempts: Math.max(0, this.confirmMaxAttempts - attempts)
    };
  }

  _recordFailedConfirmAttempt(deviceId = '', action = '', now = Date.now()) {
    this._pruneConfirmState(now);
    const key = this._confirmAttemptKey(deviceId, action);
    let bucket = this.confirmAttemptLimits.get(key);
    if (!bucket) {
      if (this.confirmAttemptLimits.size >= this.maxRateLimitEntries) {
        return { locked: true, lockedUntil: now + this.confirmLockWindowMs, attempts: this.confirmMaxAttempts, remainingAttempts: 0 };
      }
      bucket = { attempts: 0, lockedUntil: 0, updatedAt: now };
      this.confirmAttemptLimits.set(key, bucket);
    }
    if (bucket.lockedUntil > now) {
      return { locked: true, lockedUntil: bucket.lockedUntil, attempts: bucket.attempts, remainingAttempts: 0 };
    }
    bucket.attempts += 1;
    bucket.updatedAt = now;
    if (bucket.attempts >= this.confirmMaxAttempts) {
      bucket.lockedUntil = now + this.confirmLockWindowMs;
      const cleanDev = String(deviceId || '').trim();
      const cleanAct = String(action || '').trim();
      for (const entry of this.pendingConfirmations.values()) {
        if (!entry || entry.status !== 'pending') continue;
        if (entry.action !== cleanAct) continue;
        if ((entry.deviceId || '') !== cleanDev) continue;
        entry.status = 'locked';
        entry.confirmToken = '';
        try {
          this.onConfirmUpdated?.({
            id: entry.id,
            action: entry.action,
            channel: entry.channel,
            deviceId: entry.deviceId,
            targetSummary: entry.targetSummary || '',
            status: entry.status,
            expiresAt: entry.expiresAt
          });
        } catch {}
      }
      return { locked: true, lockedUntil: bucket.lockedUntil, attempts: bucket.attempts, remainingAttempts: 0 };
    }
    return {
      locked: false,
      lockedUntil: 0,
      attempts: bucket.attempts,
      remainingAttempts: Math.max(0, this.confirmMaxAttempts - bucket.attempts)
    };
  }

  _clearConfirmAttempts(deviceId = '', action = '') {
    this.confirmAttemptLimits.delete(this._confirmAttemptKey(deviceId, action));
  }

  async _buildConfirmTargetBinding(action, { method = 'POST', pathname = '', urlObj = null, body = {}, isConfirmRequestEndpoint = false } = {}) {
    const cleanAction = String(action || '').trim();
    const cleanPath = String(pathname || cleanAction || '').trim();
    const safeBody = /** @type {Record<string, any>} */ (body && typeof body === 'object' && !Array.isArray(body) ? body : {});

    if (cleanAction === '/ws/pty' || cleanPath === '/ws/pty') {
      const targetSrc = safeBody.target && typeof safeBody.target === 'object' ? safeBody.target : safeBody;
      const rawCwd = String(urlObj?.searchParams?.get('cwd') || targetSrc.cwd || '').trim();
      const normCwd = rawCwd ? normalizeConfirmRoot(rawCwd) : '';
      const sessionId = String(urlObj?.searchParams?.get('sessionId') || targetSrc.sessionId || '').trim();
      const target = { kind: 'ws.pty', cwd: normCwd, sessionId };
      const targetSummary = `终端会话 ${normCwd ? path.basename(normCwd) || normCwd : 'workspace'}${sessionId ? ` (${sessionId})` : ''}`;
      return {
        ok: true,
        target,
        targetHash: sha256Hex(canonicalJsonString({ action: cleanAction, target })).slice(0, 32),
        targetSummary
      };
    }

    if (cleanPath === '/api/v1/fs/write') {
      if (this.mobileWorkspace && typeof this.mobileWorkspace.prepareWriteTarget === 'function') {
        const prep = this.mobileWorkspace.prepareWriteTarget({
          root: safeBody.root,
          path: safeBody.path,
          content: safeBody.content
        });
        if (!prep.ok) {
          return prep;
        }
        const target = {
          kind: 'fs.write',
          root: prep.realRoot,
          path: prep.relPath,
          bytes: prep.bytes,
          contentSha256: sha256Hex(prep.contentBuf)
        };
        const rootLabel = path.basename(prep.realRoot) || prep.realRoot;
        return {
          ok: true,
          target,
          execParams: {
            root: prep.realRoot,
            path: prep.relPath,
            content: prep.contentBuf
          },
          targetHash: sha256Hex(canonicalJsonString({ action: cleanAction, target })).slice(0, 32),
          targetSummary: `写入文件 ${prep.relPath} (${prep.bytes} B · ${rootLabel})`
        };
      }
      const rawPath = typeof safeBody.path === 'string' ? safeBody.path : '';
      if (!rawPath || rawPath.includes('\0')) {
        return { ok: false, statusCode: 400, error: 'INVALID_PATH' };
      }
      let contentBuf;
      if (typeof safeBody.content === 'string') {
        contentBuf = Buffer.from(safeBody.content, 'utf8');
      } else if (Buffer.isBuffer(safeBody.content)) {
        contentBuf = safeBody.content;
      } else {
        return { ok: false, statusCode: 400, error: 'INVALID_CONTENT' };
      }
      const normRoot = normalizeConfirmRoot(safeBody.root || '');
      const target = {
        kind: 'fs.write',
        root: normRoot,
        path: rawPath,
        bytes: contentBuf.byteLength,
        contentSha256: sha256Hex(contentBuf)
      };
      const rootLabel = normRoot ? (path.basename(normRoot) || normRoot) : 'workspace';
      return {
        ok: true,
        target,
        targetHash: sha256Hex(canonicalJsonString({ action: cleanAction, target })).slice(0, 32),
        targetSummary: `写入文件 ${rawPath} (${contentBuf.byteLength} B · ${rootLabel})`
      };
    }

    if (cleanPath === '/api/v1/sessions' && String(method || '').toUpperCase() === 'POST') {
      const targetSrc = isConfirmRequestEndpoint && safeBody.target && typeof safeBody.target === 'object'
        ? safeBody.target
        : safeBody;
      if (typeof this.v1Handlers?.resolveCreateSessionTarget === 'function') {
        const resolved = await this.v1Handlers.resolveCreateSessionTarget(targetSrc);
        if (!resolved || resolved.ok === false) {
          return {
            ok: false,
            statusCode: Number.isInteger(resolved?.statusCode) ? resolved.statusCode : 400,
            error: resolved?.error || 'INVALID_SESSION_TARGET'
          };
        }
        const target = {
          kind: 'session.create',
          workspacePath: String(resolved.workspacePath || ''),
          workspaceUri: String(resolved.workspaceUri || ''),
          projectId: String(resolved.projectId || ''),
          worktreeId: String(resolved.worktreeId || ''),
          bodyDigest: sha256Hex(canonicalJsonString(targetSrc))
        };
        const wsDisplay = target.workspacePath || target.workspaceUri || '默认工作区';
        const titleHint = typeof targetSrc.title === 'string' && targetSrc.title.trim()
          ? ` (${targetSrc.title.trim().slice(0, 32)})`
          : '';
        const sanitizedBody = { ...targetSrc };
        delete sanitizedBody._resolvedTarget;
        return {
          ok: true,
          target,
          execParams: {
            body: sanitizedBody,
            resolvedTarget: resolved
          },
          targetHash: sha256Hex(canonicalJsonString({ action: cleanAction, target })).slice(0, 32),
          targetSummary: `新建会话 @ ${wsDisplay}${titleHint}`
        };
      }
      const target = {
        kind: 'session.create',
        method: 'POST',
        pathname: cleanPath,
        bodyDigest: sha256Hex(canonicalJsonString(targetSrc))
      };
      const wsHint = [
        targetSrc.workspacePath,
        targetSrc.workspaceUri,
        targetSrc.cwd,
        targetSrc.projectPath,
        targetSrc.projectId
      ].find((v) => typeof v === 'string' && v.trim());
      return {
        ok: true,
        target,
        targetHash: sha256Hex(canonicalJsonString({ action: cleanAction, target })).slice(0, 32),
        targetSummary: wsHint
          ? `新建会话 @ ${String(wsHint).trim().slice(0, 80)}`
          : `新建会话 #${sha256Hex(canonicalJsonString(target)).slice(0, 8)}`
      };
    }

    if (cleanPath === '/api/v1/git/stage') {
      if (!Array.isArray(safeBody.paths) || safeBody.paths.length === 0) {
        return { ok: false, statusCode: 400, error: 'MISSING_STAGE_PATHS' };
      }
      const normRoot = normalizeConfirmRoot(safeBody.root || '');
      const paths = safeBody.paths.map((p) => String(p ?? ''));
      const unstage = Boolean(safeBody.unstage);
      const target = { kind: 'git.stage', root: normRoot, unstage, paths };
      const preview = paths.slice(0, 3).join(', ') + (paths.length > 3 ? ` 等 ${paths.length} 项` : '');
      return {
        ok: true,
        target,
        targetHash: sha256Hex(canonicalJsonString({ action: cleanAction, target })).slice(0, 32),
        targetSummary: `${unstage ? '取消暂存' : 'Git 暂存'} ${preview}${normRoot ? ` · ${path.basename(normRoot) || normRoot}` : ''}`
      };
    }

    if (cleanPath === '/api/v1/git/commit') {
      const msg = typeof safeBody.message === 'string' ? safeBody.message.trim() : '';
      if (!msg) {
        return { ok: false, statusCode: 400, error: 'EMPTY_COMMIT_MESSAGE' };
      }
      const normRoot = normalizeConfirmRoot(safeBody.root || '');
      const target = { kind: 'git.commit', root: normRoot, messageSha256: sha256Hex(msg) };
      return {
        ok: true,
        target,
        targetHash: sha256Hex(canonicalJsonString({ action: cleanAction, target })).slice(0, 32),
        targetSummary: `Git 提交 ${normRoot ? `${path.basename(normRoot) || normRoot}: ` : ''}"${msg.slice(0, 48)}"`
      };
    }

    if (cleanPath === '/api/v1/git/push') {
      const normRoot = normalizeConfirmRoot(safeBody.root || '');
      const remote = String(safeBody.remote || '').trim();
      const branch = String(safeBody.branch || '').trim();
      const target = { kind: 'git.push', root: normRoot, remote, branch };
      return {
        ok: true,
        target,
        targetHash: sha256Hex(canonicalJsonString({ action: cleanAction, target })).slice(0, 32),
        targetSummary: `Git 推送 ${remote || 'origin'} ${branch || 'HEAD'}${normRoot ? ` · ${path.basename(normRoot) || normRoot}` : ''}`
      };
    }

    if (cleanPath === '/api/v1/git/worktree') {
      const targetSrc = isConfirmRequestEndpoint && safeBody.target && typeof safeBody.target === 'object'
        ? safeBody.target
        : safeBody;
      const rawWtAct = String(targetSrc.action || '').trim().toLowerCase();
      if (this.mobileWorkspace && typeof this.mobileWorkspace.prepareWorktreeTarget === 'function' && rawWtAct !== 'switch') {
        const prep = this.mobileWorkspace.prepareWorktreeTarget({
          root: targetSrc.root,
          action: targetSrc.action,
          path: targetSrc.path,
          branch: targetSrc.branch,
          createBranch: Boolean(targetSrc.createBranch)
        });
        if (!prep.ok) {
          return prep;
        }
        const target = {
          kind: 'git.worktree',
          root: prep.realRoot,
          action: prep.action,
          targetPath: prep.targetPath || '',
          branch: prep.branch || '',
          createBranch: Boolean(prep.createBranch)
        };
        const pathPart = prep.targetPath || prep.realRoot;
        const branchPart = prep.branch ? ` [${prep.branch}]` : '';
        return {
          ok: true,
          target,
          execParams: {
            root: prep.realRoot,
            action: prep.action,
            path: prep.targetPath || targetSrc.path,
            branch: prep.branch,
            createBranch: Boolean(prep.createBranch)
          },
          targetHash: sha256Hex(canonicalJsonString({ action: cleanAction, target })).slice(0, 32),
          targetSummary: `Worktree ${prep.action} ${pathPart}${branchPart}`
        };
      }
      const normRoot = normalizeConfirmRoot(targetSrc.root || '');
      const wtAction = rawWtAct;
      const wtPath = typeof targetSrc.path === 'string' ? targetSrc.path : '';
      const branch = String(targetSrc.branch || '').trim();
      const target = { kind: 'git.worktree', root: normRoot, action: wtAction, path: wtPath, branch, createBranch: Boolean(targetSrc.createBranch) };
      const pathPart = wtPath || normRoot;
      const branchPart = branch ? ` [${branch}]` : '';
      return {
        ok: true,
        target,
        targetHash: sha256Hex(canonicalJsonString({ action: cleanAction, target })).slice(0, 32),
        targetSummary: `Worktree ${wtAction || 'op'} ${pathPart}${branchPart}`.trim()
      };
    }

    if (cleanPath.startsWith('/api/v1/tasks/') && cleanPath.endsWith('/stop')) {
      const taskMatch = cleanPath.match(/^\/api\/v1\/tasks\/([^/]+)\/stop$/);
      const taskId = taskMatch ? decodeURIComponent(taskMatch[1]) : '';
      const target = { kind: 'tasks.stop', taskId };
      return {
        ok: true,
        target,
        targetHash: sha256Hex(canonicalJsonString({ action: cleanAction, target })).slice(0, 32),
        targetSummary: `终止任务 ${taskId || ''}`.trim()
      };
    }

    if (cleanPath === '/api/action') {
      const act = String(safeBody.action || '').trim();
      const sessionId = String(safeBody.sessionId || safeBody.cascadeId || '').trim();
      const target = {
        kind: 'legacy.action',
        action: act,
        sessionId,
        bodyDigest: sha256Hex(canonicalJsonString(safeBody))
      };
      return {
        ok: true,
        target,
        targetHash: sha256Hex(canonicalJsonString({ action: cleanAction, target })).slice(0, 32),
        targetSummary: `动作 ${act || 'default'}${sessionId ? ` · ${sessionId.slice(0, 12)}` : ''}`
      };
    }

    const queryEntries = urlObj
      ? Array.from(urlObj.searchParams.entries()).sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])))
      : [];
    const targetPayload = isConfirmRequestEndpoint && safeBody.target && typeof safeBody.target === 'object'
      ? safeBody.target
      : safeBody;
    const target = {
      kind: 'generic',
      method: String(method || '').toUpperCase(),
      pathname: cleanPath,
      query: queryEntries,
      bodyDigest: sha256Hex(canonicalJsonString(targetPayload))
    };
    const hintParts = [];
    for (const key of ['projectName', 'localDirName', 'name', 'id', 'sessionId', 'cascadeId', 'parentDir', 'workspacePath', 'workspaceUri']) {
      if (typeof targetPayload[key] === 'string' && targetPayload[key].trim()) {
        hintParts.push(`${key}=${targetPayload[key].trim().slice(0, 36)}`);
      }
    }
    const summaryText = hintParts.length > 0
      ? `${cleanAction} (${hintParts.slice(0, 2).join(', ')})`
      : `${cleanAction} #${sha256Hex(canonicalJsonString(target)).slice(0, 8)}`;
    return {
      ok: true,
      target,
      targetHash: sha256Hex(canonicalJsonString({ action: cleanAction, target })).slice(0, 32),
      targetSummary: summaryText
    };
  }

  _consumeConfirmNonce(nonce, exp, now = Date.now()) {
    this._pruneConfirmState(now);
    const cleanNonce = String(nonce || '').trim();
    if (!cleanNonce || this.usedConfirmNonces.has(cleanNonce)) {
      return false;
    }
    if (this.usedConfirmNonces.size >= 4096) {
      return false;
    }
    const parsedExp = Number(exp);
    this.usedConfirmNonces.set(
      cleanNonce,
      Number.isFinite(parsedExp) ? parsedExp : (now + DEFAULT_CONFIRM_TTL_MS)
    );
    return true;
  }

  _createPendingConfirmation({ action, channel = 'cloudflare', deviceId = '', targetHash = '', targetSummary = '', now = Date.now() }) {
    this._pruneConfirmState(now);
    if (this.pendingConfirmations.size >= 64) {
      let evictId;
      for (const [k, v] of this.pendingConfirmations.entries()) {
        if (!v || v.status !== 'pending' || now > v.expiresAt) {
          evictId = k;
          break;
        }
      }
      if (evictId === undefined) {
        evictId = this.pendingConfirmations.keys().next().value;
      }
      if (evictId !== undefined) this.pendingConfirmations.delete(evictId);
    }
    const id = `cfm_${crypto.randomBytes(8).toString('hex')}`;
    const code = generateConfirmCode();
    const expiresAt = now + DEFAULT_CONFIRM_TTL_MS;
    const entry = {
      id,
      code,
      action: String(action || '').trim(),
      channel: String(channel || 'cloudflare'),
      deviceId: String(deviceId || '').trim(),
      targetHash: String(targetHash || '').trim(),
      targetSummary: String(targetSummary || '').trim(),
      attempts: 0,
      maxAttempts: this.confirmMaxAttempts,
      createdAt: now,
      expiresAt,
      status: 'pending',
      confirmToken: ''
    };
    this.pendingConfirmations.set(id, entry);
    try {
      this.onConfirmRequested?.({
        id: entry.id,
        code: entry.code,
        action: entry.action,
        channel: entry.channel,
        deviceId: entry.deviceId,
        targetSummary: entry.targetSummary,
        createdAt: entry.createdAt,
        expiresAt: entry.expiresAt,
        status: entry.status
      });
    } catch {}
    return entry;
  }

  listPendingConfirmations(now = Date.now()) {
    this._pruneConfirmState(now);
    const list = [];
    for (const entry of this.pendingConfirmations.values()) {
      if (entry.status === 'pending' && now <= entry.expiresAt) {
        list.push({
          id: entry.id,
          code: entry.code,
          action: entry.action,
          channel: entry.channel,
          deviceId: entry.deviceId,
          targetSummary: entry.targetSummary || '',
          createdAt: entry.createdAt,
          expiresAt: entry.expiresAt,
          status: entry.status
        });
      }
    }
    return list;
  }

  decidePendingConfirmation(confirmId, decision, now = Date.now()) {
    this._pruneConfirmState(now);
    const id = String(confirmId || '').trim();
    const entry = id ? this.pendingConfirmations.get(id) : null;
    if (!entry) {
      return { ok: false, error: 'CONFIRM_NOT_FOUND' };
    }
    if (entry.status !== 'pending' || now > entry.expiresAt) {
      if (entry.status === 'pending' && now > entry.expiresAt) {
        entry.status = 'expired';
      }
      return { ok: false, error: 'CONFIRM_EXPIRED_OR_RESOLVED', status: entry.status };
    }
    const normalized = String(decision || '').trim().toLowerCase();
    const approved = decision === true || normalized === 'approve' || normalized === 'approved' || normalized === 'allow';
    if (approved) {
      const secret = String(this.getConfirmSecret() || '');
      const remainingMs = Math.max(1000, entry.expiresAt - now);
      entry.status = 'approved';
      entry.confirmToken = createConfirmToken(secret, {
        action: entry.action,
        ttlMs: remainingMs,
        now,
        deviceId: entry.deviceId,
        confirmId: entry.id,
        targetHash: entry.targetHash
      });
    } else {
      entry.status = 'denied';
      entry.confirmToken = '';
    }
    try {
      this.onConfirmUpdated?.({
        id: entry.id,
        action: entry.action,
        channel: entry.channel,
        deviceId: entry.deviceId,
        targetSummary: entry.targetSummary || '',
        status: entry.status,
        expiresAt: entry.expiresAt
      });
    } catch {}
    return {
      ok: true,
      id: entry.id,
      action: entry.action,
      targetSummary: entry.targetSummary || '',
      status: entry.status,
      expiresAt: entry.expiresAt
    };
  }

  _consumeConfirmCredential(provided, action, { deviceId = '', confirmId = '', targetHash = '', now = Date.now() } = {}) {
    const cleanProvided = String(provided || '').trim();
    const cleanAction = String(action || '').trim();
    const cleanDeviceId = String(deviceId || '').trim();
    const cleanConfirmId = String(confirmId || '').trim();
    const cleanTargetHash = String(targetHash || '').trim();
    if (!cleanProvided || !cleanAction) return { ok: false, reason: 'INVALID_CONFIRM' };
    this._pruneConfirmState(now);

    const lockState = this._getConfirmLockState(cleanDeviceId, cleanAction, now);
    if (lockState.locked) {
      return { ok: false, reason: 'CONFIRM_ATTEMPTS_EXCEEDED', lockedUntil: lockState.lockedUntil };
    }

    if (!cleanConfirmId) {
      return { ok: false, reason: 'CONFIRM_ID_REQUIRED' };
    }

    const entry = this.pendingConfirmations.get(cleanConfirmId);
    if (!entry) {
      return { ok: false, reason: 'CONFIRM_NOT_FOUND' };
    }
    if (entry.deviceId && entry.deviceId !== cleanDeviceId) {
      return { ok: false, reason: 'CONFIRM_DEVICE_MISMATCH' };
    }
    if (entry.action !== cleanAction) {
      return { ok: false, reason: 'CONFIRM_ACTION_MISMATCH' };
    }
    if (cleanTargetHash && entry.targetHash && entry.targetHash !== cleanTargetHash) {
      return { ok: false, reason: 'CONFIRM_TARGET_MISMATCH' };
    }

    if (/^\d{6}$/.test(cleanProvided)) {
      if (entry.status !== 'pending' || now > entry.expiresAt) {
        return { ok: false, reason: 'CONFIRM_NOT_PENDING' };
      }
      if (safeTokenEqual(cleanProvided, entry.code)) {
        entry.status = 'consumed';
        entry.confirmToken = '';
        this._clearConfirmAttempts(cleanDeviceId, cleanAction);
        try {
          this.onConfirmUpdated?.({
            id: entry.id,
            action: entry.action,
            channel: entry.channel,
            deviceId: entry.deviceId,
            targetSummary: entry.targetSummary || '',
            status: entry.status,
            expiresAt: entry.expiresAt
          });
        } catch {}
        return { ok: true, entry };
      }

      entry.attempts = Number(entry.attempts || 0) + 1;
      const attemptRes = this._recordFailedConfirmAttempt(cleanDeviceId, cleanAction, now);
      if (attemptRes.locked) {
        return { ok: false, reason: 'CONFIRM_ATTEMPTS_EXCEEDED', lockedUntil: attemptRes.lockedUntil };
      }
      return {
        ok: false,
        reason: 'INVALID_CONFIRM_CODE',
        remainingAttempts: attemptRes.remainingAttempts
      };
    }

    if (entry.status !== 'approved' || now > entry.expiresAt || !entry.confirmToken || !safeTokenEqual(cleanProvided, entry.confirmToken)) {
      return { ok: false, reason: 'CONFIRM_NOT_APPROVED' };
    }

    const secret = String(this.getConfirmSecret() || '');
    const effectiveTargetHash = cleanTargetHash || entry.targetHash || '';
    const valid = verifyConfirmToken(cleanProvided, secret, {
      action: cleanAction,
      now,
      deviceId: cleanDeviceId,
      confirmId: cleanConfirmId,
      targetHash: effectiveTargetHash,
      consumeNonce: (nonce, exp) => this._consumeConfirmNonce(nonce, exp, now)
    });
    if (!valid) return { ok: false, reason: 'INVALID_CONFIRM_TOKEN' };

    entry.status = 'consumed';
    entry.confirmToken = '';
    this._clearConfirmAttempts(cleanDeviceId, cleanAction);
    try {
      this.onConfirmUpdated?.({
        id: entry.id,
        action: entry.action,
        channel: entry.channel,
        deviceId: entry.deviceId,
        targetSummary: entry.targetSummary || '',
        status: entry.status,
        expiresAt: entry.expiresAt
      });
    } catch {}
    return { ok: true, entry };
  }

  _findActivePendingConfirmation({ action, channel = 'cloudflare', deviceId = '', targetHash = '', confirmId = '', now = Date.now() }) {
    this._pruneConfirmState(now);
    const cleanAction = String(action || '').trim();
    const cleanDeviceId = String(deviceId || '').trim();
    const cleanTargetHash = String(targetHash || '').trim();
    const cleanConfirmId = String(confirmId || '').trim();
    if (cleanConfirmId) {
      const byId = this.pendingConfirmations.get(cleanConfirmId);
      if (
        byId &&
        (byId.status === 'pending' || byId.status === 'approved') &&
        now <= byId.expiresAt &&
        byId.action === cleanAction &&
        byId.channel === channel &&
        byId.deviceId === cleanDeviceId &&
        (!cleanTargetHash || byId.targetHash === cleanTargetHash)
      ) {
        return byId;
      }
      return null;
    }
    let latest = null;
    for (const entry of this.pendingConfirmations.values()) {
      if (
        entry.status === 'pending' &&
        now <= entry.expiresAt &&
        entry.action === cleanAction &&
        entry.channel === channel &&
        entry.deviceId === cleanDeviceId &&
        (!cleanTargetHash || entry.targetHash === cleanTargetHash)
      ) {
        latest = entry;
      }
    }
    return latest;
  }

  async _requireCloudflareConfirm(req, res, channel, action, urlObjOrOpts = null) {
    const isPlainOpts = urlObjOrOpts && typeof urlObjOrOpts === 'object' && ('urlObj' in urlObjOrOpts || 'minPermission' in urlObjOrOpts || 'requireWriteEnabled' in urlObjOrOpts);
    const urlObj = isPlainOpts ? urlObjOrOpts.urlObj : urlObjOrOpts;
    const minPermission = isPlainOpts ? urlObjOrOpts.minPermission : '';
    const requireWriteEnabled = isPlainOpts ? Boolean(urlObjOrOpts.requireWriteEnabled) : false;

    const body = await readJsonBody(req);
    const parsedUrl = urlObj || new URL(req.url || '/', 'http://127.0.0.1');
    if (!this._authenticate(req, res, parsedUrl)) {
      return false;
    }
    if (requireWriteEnabled && this.isWriteEnabled() !== true) {
      sendJson(res, 403, {
        ok: false,
        error: 'REMOTE_WRITE_DISABLED',
        message: 'Remote write actions are disabled by default'
      });
      return false;
    }
    if (minPermission && !this._requirePermission(res, minPermission)) {
      return false;
    }
    if (channel !== 'cloudflare') return true;
    const deviceId = this._resolveConfirmDeviceId(req, parsedUrl);
    const binding = await this._buildConfirmTargetBinding(action, {
      method: req.method,
      pathname: parsedUrl.pathname,
      urlObj: parsedUrl,
      body
    });
    if (!binding.ok) {
      sendJson(res, binding.statusCode || 400, { ok: false, error: binding.error || 'INVALID_REQUEST' });
      return false;
    }

    // _buildConfirmTargetBinding 异步解析完成后，重采样时间并复核实时认证、写开关与权限级别
    const now = Date.now();
    if (!this._authenticate(req, res, parsedUrl)) {
      return false;
    }
    if (req._deviceSession && typeof this.verifyDeviceSession === 'function') {
      const liveToken = extractRequestToken(req, parsedUrl);
      const liveSess = this.verifyDeviceSession(liveToken, now);
      if (!liveSess || liveSess.id !== req._deviceSession.id) {
        sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED' });
        return false;
      }
      req._deviceSession = liveSess;
    }
    if (requireWriteEnabled && this.isWriteEnabled() !== true) {
      sendJson(res, 403, {
        ok: false,
        error: 'REMOTE_WRITE_DISABLED',
        message: 'Remote write actions are disabled by default'
      });
      return false;
    }
    if (minPermission && !this._requirePermission(res, minPermission)) {
      return false;
    }

    const lockState = this._getConfirmLockState(deviceId, action, now);
    if (lockState.locked) {
      sendJson(res, 403, {
        ok: false,
        error: 'CONFIRM_ATTEMPTS_EXCEEDED',
        channel,
        action,
        lockedUntil: lockState.lockedUntil
      });
      return false;
    }

    const confirmId = String(req.headers?.['x-agy-confirm-id'] || '').trim();
    const provided = String(req.headers?.['x-agy-confirm'] || '').trim();
    if (provided) {
      const check = this._consumeConfirmCredential(provided, action, {
        deviceId,
        confirmId,
        targetHash: binding.targetHash,
        now
      });
      if (check.ok) {
        if (binding.execParams) {
          req._confirmedExecParams = binding.execParams;
        }
        return true;
      }
      if (check.reason === 'CONFIRM_ATTEMPTS_EXCEEDED') {
        sendJson(res, 403, {
          ok: false,
          error: 'CONFIRM_ATTEMPTS_EXCEEDED',
          channel,
          action,
          lockedUntil: check.lockedUntil
        });
        return false;
      }
      const existing = this._findActivePendingConfirmation({
        action,
        channel,
        deviceId,
        targetHash: binding.targetHash,
        confirmId,
        now
      });
      if (existing) {
        const currentRemaining = check.remainingAttempts ?? this._getConfirmLockState(deviceId, action, now).remainingAttempts;
        sendJson(res, 403, {
          ok: false,
          error: 'CONFIRMATION_REQUIRED',
          reason: check.reason,
          channel,
          action,
          confirmId: existing.id,
          targetSummary: existing.targetSummary || binding.targetSummary,
          expiresAt: existing.expiresAt,
          remainingAttempts: currentRemaining,
          confirmHint: '当前通过 Cloudflare Tunnel 公网通道访问，请在宿主机查看一次性 6 位确认码或点击允许（60 秒内有效，仅限本次操作）'
        });
        return false;
      }
    }
    const entry = this._createPendingConfirmation({
      action,
      channel,
      deviceId,
      targetHash: binding.targetHash,
      targetSummary: binding.targetSummary,
      now
    });
    sendJson(res, 403, {
      ok: false,
      error: 'CONFIRMATION_REQUIRED',
      channel,
      action,
      confirmId: entry.id,
      targetSummary: entry.targetSummary,
      expiresAt: entry.expiresAt,
      remainingAttempts: lockState.remainingAttempts,
      confirmHint: '当前通过 Cloudflare Tunnel 公网通道访问，请在宿主机查看一次性 6 位确认码或点击允许（60 秒内有效，仅限本次操作）'
    });
    return false;
  }

  _buildApprovalPolicy(channel, permissionLevel) {
    const pinCfg = this._getCurrentPinConfig();
    const isCloudflare = channel === 'cloudflare';
    const hasL2 = isPermissionAtLeast(permissionLevel, 'L2');
    const cloudflarePinRequired = isCloudflare && !pinCfg.enabled;
    return {
      permissionLevel,
      canRespond: hasL2 && !cloudflarePinRequired,
      channel,
      pinEnabled: pinCfg.enabled,
      cloudflarePinRequired,
      stepUpPinForCritical: isCloudflare && pinCfg.enabled
    };
  }

  _issueApprovalResolveNonce(approvalId, decision, deviceId) {
    const secret = String(this.getConfirmSecret?.() || this.getToken?.() || 'agy-remote-confirm');
    return createConfirmToken(secret, {
      action: `approval.resolve:${decision}`,
      ttlMs: DEFAULT_CONFIRM_TTL_MS,
      deviceId,
      confirmId: approvalId
    });
  }

  _isNonceUnused(token) {
    try {
      const payloadB64 = String(token || '').trim().split('.')[0] || '';
      if (!payloadB64) return false;
      const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
      const nonce = typeof payload?.nonce === 'string' ? payload.nonce.trim() : '';
      return Boolean(nonce) && !this.usedConfirmNonces.has(nonce);
    } catch {
      return false;
    }
  }

  async _handleApprovalsRoute(req, res, urlObj, channel, permissionLevel, pathname, method) {
    const policy = this._buildApprovalPolicy(channel, permissionLevel);
    const worktreeSessions = this.getWorktreeSessions?.() || null;

    if (method === 'GET' && pathname === '/api/v1/approvals') {
      if (!this.approvalsService) {
        sendJson(res, 200, { ok: true, approvals: [], unavailable: true, policy });
        return true;
      }
      const statusFilter = String(urlObj.searchParams.get('status') || '').trim();
      const rawList = await Promise.resolve(
        this.approvalsService.list(statusFilter ? { status: statusFilter } : {})
      );
      const nowMs = Date.now();
      const items = (Array.isArray(rawList) ? rawList : [])
        .filter((rec) => {
          if (!rec || typeof rec !== 'object') return false;
          if (statusFilter === 'pending') {
            if (rec.status !== 'pending') return false;
            const expMs = rec.expiresAt ? new Date(rec.expiresAt).getTime() : NaN;
            if (Number.isFinite(expMs) && expMs <= nowMs) return false;
          }
          return true;
        })
        .map((rec) => enrichApprovalRecord(rec, worktreeSessions));
      sendJson(res, 200, { ok: true, approvals: items, policy });
      return true;
    }

    const match = pathname.match(/^\/api\/v1\/approvals\/([^/]+?)(\/resolve)?$/);
    if (!match) return false;

    let approvalId = '';
    try {
      approvalId = decodeURIComponent(match[1]).trim();
    } catch {
      sendJson(res, 400, { ok: false, error: 'INVALID_APPROVAL_ID' });
      return true;
    }
    if (!approvalId) {
      sendJson(res, 400, { ok: false, error: 'INVALID_APPROVAL_ID' });
      return true;
    }

    const isResolve = Boolean(match[2]);

    if (!isResolve && method === 'GET') {
      if (!this.approvalsService) {
        sendJson(res, 503, { ok: false, error: 'APPROVALS_UNAVAILABLE' });
        return true;
      }
      const record = await Promise.resolve(this.approvalsService.get(approvalId));
      if (!record) {
        sendJson(res, 404, { ok: false, error: 'APPROVAL_NOT_FOUND', approvalId });
        return true;
      }
      const enriched = enrichApprovalRecord(record, worktreeSessions);
      const nowMs = Date.now();
      const expMs = enriched.expiresAt ? new Date(enriched.expiresAt).getTime() : NaN;
      const expired = enriched.status === 'pending' && Number.isFinite(expMs) && expMs <= nowMs;
      const isPending = enriched.status === 'pending' && !expired;
      const canResolve = isPending && policy.canRespond;

      const decisionParam = String(urlObj.searchParams.get('decision') || '').trim();
      let resolveNonce = '';
      if (canResolve && (decisionParam === 'approved' || decisionParam === 'rejected')) {
        const deviceId = this._resolveConfirmDeviceId(req, urlObj);
        resolveNonce = this._issueApprovalResolveNonce(approvalId, decisionParam, deviceId);
      }

      sendJson(res, 200, {
        ok: true,
        approval: enriched,
        canResolve,
        expired,
        requireStepUpPin: channel === 'cloudflare' && Boolean(enriched.isCritical),
        policy,
        ...(resolveNonce ? { resolveNonce } : {})
      });
      return true;
    }

    if (isResolve && method === 'POST') {
      if (!this._requirePermission(res, 'L2')) return true;
      if (!this.approvalsService) {
        sendJson(res, 503, { ok: false, error: 'APPROVALS_UNAVAILABLE' });
        return true;
      }

      const body = await readJsonBody(req);
      const decision = typeof body?.decision === 'string' ? body.decision.trim() : '';
      if (decision !== 'approved' && decision !== 'rejected') {
        sendJson(res, 400, { ok: false, error: 'INVALID_APPROVAL_DECISION' });
        return true;
      }

      const pinCfg = this._getCurrentPinConfig();
      if (channel === 'cloudflare' && !pinCfg.enabled) {
        sendJson(res, 403, {
          ok: false,
          error: 'CLOUDFLARE_PIN_REQUIRED',
          message: 'Cloudflare 公网通道需先在宿主机开启远程访问 PIN 后方可执行审批'
        });
        return true;
      }

      const record = await Promise.resolve(this.approvalsService.get(approvalId));
      if (!record) {
        sendJson(res, 404, { ok: false, error: 'APPROVAL_NOT_FOUND', approvalId });
        return true;
      }

      const nowMs = Date.now();
      if (record.status !== 'pending') {
        sendJson(res, 409, {
          ok: false,
          error: 'APPROVAL_ALREADY_RESOLVED',
          approvalId,
          currentStatus: record.status,
          resolution: record.resolution || null
        });
        return true;
      }

      const expMs = record.expiresAt ? new Date(record.expiresAt).getTime() : NaN;
      if (Number.isFinite(expMs) && expMs <= nowMs) {
        sendJson(res, 409, {
          ok: false,
          error: 'APPROVAL_NOT_PENDING',
          approvalId,
          currentStatus: 'expired'
        });
        return true;
      }

      const deviceId = this._resolveConfirmDeviceId(req, urlObj);
      const resolveNonce = typeof body?.resolveNonce === 'string' ? body.resolveNonce.trim() : '';
      const secret = String(this.getConfirmSecret?.() || this.getToken?.() || 'agy-remote-confirm');
      const nonceValidBeforeConsume =
        Boolean(resolveNonce) &&
        this._isNonceUnused(resolveNonce) &&
        verifyConfirmToken(resolveNonce, secret, {
          action: `approval.resolve:${decision}`,
          now: nowMs,
          deviceId,
          confirmId: approvalId
        });
      if (!nonceValidBeforeConsume) {
        sendJson(res, 403, {
          ok: false,
          error: 'INVALID_OR_REPLAYED_NONCE'
        });
        return true;
      }

      const critical = isCriticalApproval(record);
      if (channel === 'cloudflare' && critical) {
        const lock = this._getPinLockStatus(req, nowMs);
        if (lock.locked) {
          sendJson(res, 429, {
            ok: false,
            error: 'PIN_RATE_LIMITED',
            retryAfterSec: lock.retryAfterSec,
            lockedUntilMs: lock.lockedUntilMs
          });
          return true;
        }
        const pinCandidate = typeof body?.pin === 'string' ? body.pin.trim() : '';
        if (!pinCandidate) {
          sendJson(res, 403, {
            ok: false,
            error: 'STEP_UP_PIN_REQUIRED',
            remainingAttempts: lock.remainingAttempts ?? 5
          });
          return true;
        }
        if (!this._verifyPinCandidate(pinCandidate, pinCfg)) {
          const fail = this._recordPinFailure(req, nowMs);
          sendJson(res, 403, {
            ok: false,
            error: 'INVALID_STEP_UP_PIN',
            remainingAttempts: fail.remainingAttempts,
            lockedUntilMs: fail.lockedUntilMs
          });
          return true;
        }
        this.pinRateLimits.delete(this._getClientIp(req));
      }

      const consumed = verifyConfirmToken(resolveNonce, secret, {
        action: `approval.resolve:${decision}`,
        now: Date.now(),
        deviceId,
        confirmId: approvalId,
        consumeNonce: (nonce, exp) => this._consumeConfirmNonce(nonce, exp, Date.now())
      });
      if (!consumed) {
        sendJson(res, 403, {
          ok: false,
          error: 'INVALID_OR_REPLAYED_NONCE'
        });
        return true;
      }

      const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
      try {
        const resolved = await Promise.resolve(
          this.approvalsService.resolve(approvalId, {
            decision,
            actor: deviceId,
            channel: `remote:${channel}`,
            ...(reason ? { reason } : {})
          })
        );
        sendJson(res, 200, {
          ok: true,
          approval: enrichApprovalRecord(resolved, worktreeSessions)
        });
      } catch (err) {
        const code = err?.code || 'APPROVAL_RESOLVE_FAILED';
        if (code === 'APPROVAL_ALREADY_RESOLVED' || code === 'APPROVAL_NOT_PENDING') {
          sendJson(res, 409, {
            ok: false,
            error: code,
            approvalId,
            currentStatus: err?.currentStatus || 'resolved'
          });
          return true;
        }
        if (code === 'APPROVAL_NOT_FOUND') {
          sendJson(res, 404, { ok: false, error: code, approvalId });
          return true;
        }
        sendJson(res, 500, { ok: false, error: code, message: redactSensitiveText(err?.message || code) });
      }
      return true;
    }

    return false;
  }

  async _handleUpgrade(req, socket, head) {
    let urlObj;
    try {
      urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    if (urlObj.pathname !== '/ws/pty') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const channel = classifyRequestChannel(req, {
      tunnelHostname: this.getTunnelHostname(),
      proxySecret: this.getProxySecret()
    });
    if (!isChannelAllowed(channel, this.getChannels())) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const provided = extractRequestToken(req, urlObj);
    const deviceSess = this.verifyDeviceSession(provided);
    if (!deviceSess) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    req._deviceSession = deviceSess;

    if (this._isPinRequired() && !this._isPinSessionValid(this._extractPinSession(req, urlObj))) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const perm = this._resolvePermission();
    if (!isPermissionAtLeast(perm, 'L2')) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    if (channel === 'cloudflare') {
      const confirmHeader = String(
        req.headers?.['x-agy-confirm'] || urlObj.searchParams.get('confirm') || ''
      ).trim();
      const confirmId = String(req.headers?.['x-agy-confirm-id'] || urlObj.searchParams.get('confirmId') || '').trim();
      const deviceId = this._resolveConfirmDeviceId(req, urlObj);
      const targetBinding = await this._buildConfirmTargetBinding('/ws/pty', {
        method: 'GET',
        pathname: '/ws/pty',
        urlObj,
        body: {}
      });
      if (!confirmHeader || !this._consumeConfirmCredential(confirmHeader, '/ws/pty', {
        deviceId,
        confirmId,
        targetHash: targetBinding.targetHash
      }).ok) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
    }

    this._trackPtySocket(deviceSess.id, socket);

    if (this.onPtyUpgrade) {
      this.onPtyUpgrade(req, socket, head, { channel, urlObj, deviceId: deviceSess.id });
      return;
    }
    if (this.ptyManager && typeof this.ptyManager.handleUpgrade === 'function') {
      this.ptyManager.handleUpgrade(req, socket, head);
      return;
    }

    socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
    socket.destroy();
  }

  _isPcWebChannelAllowed(target, channel) {
    if (!isChannelAllowed(channel, this.getChannels())) {
      return { ok: false, status: 403, error: 'CHANNEL_DISABLED', channel };
    }
    const targetRunning = Boolean(target && (target.proxyRunning ?? target.running) && target.port);
    if (!targetRunning) {
      return { ok: false, status: 503, error: 'PC_WEB_UNAVAILABLE', channel };
    }
    const targetChannels = target.channels && typeof target.channels === 'object' ? target.channels : null;
    const allowedOnTarget = targetChannels
      ? (channel === 'loopback' ? targetChannels.loopback !== false : targetChannels[channel] === true)
      : channel === 'loopback';
    if (!allowedOnTarget) {
      return { ok: false, status: 403, error: 'CHANNEL_DISABLED', channel };
    }
    return { ok: true };
  }

  _handlePcWebProxy(req, res, method, urlObj, channel) {
    const target = this.getPcWebProxyTarget();
    const access = this._isPcWebChannelAllowed(target, channel);
    if (!access.ok) {
      sendJson(res, access.status, {
        ok: false,
        error: access.error,
        ...(access.status === 403 ? { channel } : {})
      });
      return;
    }

    if ((method === 'GET' || method === 'HEAD') && (urlObj.pathname === '/pc' || urlObj.pathname === '/pc/')) {
      const urlQueryToken = String(urlObj.searchParams.get('token') || urlObj.searchParams.get('t') || '').trim();
      if (urlQueryToken) {
        const now = Date.now();
        if (!this._checkRedeemRateLimit(req, now)) {
          sendJson(res, 429, { ok: false, error: 'TOO_MANY_REQUESTS' });
          return;
        }
        if (this.consumePairingTicket(urlQueryToken, now)) {
          const sess = this.issueDeviceSession(req, { channel, now });
          const ttlMs = Math.max(60_000, sess.expiresAt - now);
          const cookie = this._buildDeviceSessionCookie(sess.token, ttlMs, channel, req);
          const cleanParams = new URLSearchParams(urlObj.searchParams.toString());
          cleanParams.delete('token');
          cleanParams.delete('t');
          const nextSearch = cleanParams.toString();
          res.writeHead(302, {
            Location: nextSearch ? `/pc/?${nextSearch}` : '/pc/',
            'Set-Cookie': cookie,
            ...SECURITY_HEADERS,
            'Cache-Control': 'private, no-store'
          });
          res.end();
          return;
        }
      }
    }

    if (urlObj.pathname === '/pc') {
      res.writeHead(302, {
        Location: `/pc/${urlObj.search || ''}`,
        ...SECURITY_HEADERS
      });
      res.end();
      return;
    }

    const strippedPath = urlObj.pathname.slice(3) || '/';
    const upstreamPath = `${strippedPath}${urlObj.search || ''}`;
    const forwardHeaders = {};
    for (const [key, val] of Object.entries(req.headers || {})) {
      if (val === undefined) continue;
      const lower = key.toLowerCase();
      if (lower.startsWith('x-agy-proxy-') || lower === 'connection') continue;
      forwardHeaders[key] = val;
    }
    forwardHeaders['x-agy-proxy-source'] = 'agy-daddy-remote';
    forwardHeaders['x-agy-proxy-channel'] = channel;
    forwardHeaders['x-agy-proxy-prefix'] = '/pc';
    forwardHeaders['x-agy-proxy-secret'] = String(this.getProxySecret() || '');
    const provided = extractRequestToken(req, urlObj);
    if (this._isAuthenticatedToken(provided)) {
      forwardHeaders['x-agy-proxy-remote-auth'] = '1';
    }

    req.setTimeout?.(0);
    res.setTimeout?.(0);

    const proxyReq = http.request({
      hostname: '127.0.0.1',
      port: target.port,
      method,
      path: upstreamPath,
      headers: forwardHeaders
    }, (proxyRes) => {
      if (res.writableEnded || res.destroyed) {
        proxyRes.destroy();
        return;
      }
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      if (typeof res.flushHeaders === 'function') {
        res.flushHeaders();
      }
      proxyRes.on('data', (chunk) => {
        if (!res.writableEnded && !res.destroyed) {
          res.write(chunk);
        }
      });
      proxyRes.on('end', () => {
        if (!res.writableEnded) res.end();
      });
      proxyRes.on('error', () => {
        if (!res.writableEnded) res.end();
      });
    });

    proxyReq.setTimeout(0);
    const abortUpstream = () => {
      if (!res.writableEnded && !proxyReq.destroyed) {
        proxyReq.destroy();
      }
    };
    res.on('close', abortUpstream);
    req.on('aborted', abortUpstream);
    req.on('error', abortUpstream);
    proxyReq.on('error', () => {
      if (!res.headersSent) {
        sendJson(res, 502, { ok: false, error: 'PC_WEB_PROXY_ERROR' });
      } else if (!res.writableEnded) {
        res.end();
      }
    });

    if (method === 'GET' || method === 'HEAD') {
      proxyReq.end();
    } else {
      req.pipe(proxyReq);
    }
  }

  _tryServeStatic(res, method, pathname, opts = {}) {
    if (!this.staticDir) return false;
    let realStaticDir;
    try {
      realStaticDir = workspaceOrg.resolveRealPath(this.staticDir);
    } catch {
      return false;
    }

    const rawRel = pathname === '/' || pathname === '/index.html' ? 'index.html' : pathname.replace(/^\/+/, '');
    if (!rawRel || rawRel.includes('\0')) return false;

    const candidate = path.resolve(realStaticDir, rawRel);
    if (!isInsideDir(candidate, realStaticDir)) return false;

    let realFile;
    let stat;
    try {
      realFile = workspaceOrg.resolveRealPath(candidate);
      if (!isInsideDir(realFile, realStaticDir)) return false;
      stat = fs.statSync(realFile);
    } catch {
      return false;
    }
    if (!stat.isFile()) return false;

    const ext = path.extname(realFile).toLowerCase();
    const contentType = STATIC_MIME_TYPES[ext] || 'application/octet-stream';
    const isImmutableAsset = rawRel.startsWith('assets/');
    const authToken = typeof opts?.authToken === 'string' && opts.authToken ? opts.authToken : '';
    /** @type {Record<string, any>} */
    const headers = {
      ...SECURITY_HEADERS,
      'Content-Type': contentType,
      'Cache-Control': authToken
        ? 'private, no-store'
        : (isImmutableAsset ? 'public, max-age=31536000, immutable' : 'no-store')
    };

    if (rawRel === 'index.html') {
      const nonce = crypto.randomBytes(16).toString('base64');
      let html = injectLegacyCompatHtml(fs.readFileSync(realFile, 'utf8'));
      html = html.replace(/<script(?![^>]*\bnonce=)([^>]*)>/gi, `<script nonce="${nonce}"$1>`);
      if (authToken) {
        const tokenizedManifestHref = `/manifest.webmanifest?t=${encodeURIComponent(authToken)}`;
        html = html.replace(
          /<link\s+rel="manifest"\s+href="\/manifest\.webmanifest"/,
          `<link rel="manifest" href="${tokenizedManifestHref}"`
        );
      }
      headers['Content-Security-Policy'] = this._buildPageCspHeader(res.req, {
        nonce,
        channel: opts?.channel || 'loopback',
        isLanding: false
      });
      if (opts?.varyUa) {
        headers.Vary = mergeVaryHeader(headers.Vary, 'User-Agent, Sec-CH-UA-Mobile');
      }
      const htmlBuf = Buffer.from(html, 'utf8');
      if (htmlBuf.byteLength >= GZIP_MIN_BYTES && acceptsGzip(res.req)) {
        const gz = zlib.gzipSync(htmlBuf, { level: 6 });
        headers['Content-Encoding'] = 'gzip';
        headers['Content-Length'] = String(gz.byteLength);
        headers.Vary = mergeVaryHeader(headers.Vary, 'Accept-Encoding');
        res.writeHead(200, headers);
        res.end(method === 'HEAD' ? undefined : gz);
        return true;
      }
      headers['Content-Length'] = String(htmlBuf.byteLength);
      res.writeHead(200, headers);
      if (method === 'HEAD') {
        res.end();
      } else {
        res.end(htmlBuf);
      }
      return true;
    }

    if (rawRel === 'manifest.webmanifest' && authToken) {
      try {
        const manifest = JSON.parse(fs.readFileSync(realFile, 'utf8'));
        manifest.start_url = `/?t=${encodeURIComponent(authToken)}&enter=1`;
        const body = Buffer.from(JSON.stringify(manifest, null, 2), 'utf8');
        res.writeHead(200, {
          ...headers,
          'Content-Length': String(body.byteLength)
        });
        if (method === 'HEAD') {
          res.end();
        } else {
          res.end(body);
        }
        return true;
      } catch {
        // Fall through to static file serving on JSON parse error
      }
    }

    const buf = fs.readFileSync(realFile);
    if (COMPRESSIBLE_STATIC_EXTS.has(ext) && buf.byteLength >= GZIP_MIN_BYTES && acceptsGzip(res.req)) {
      const gz = getCachedGzip(`file:${realFile}:${stat.mtimeMs}:${stat.size}`, buf);
      res.writeHead(200, {
        ...headers,
        'Content-Encoding': 'gzip',
        'Content-Length': String(gz.byteLength),
        Vary: mergeVaryHeader(headers.Vary, 'Accept-Encoding')
      });
      if (method === 'HEAD') {
        res.end();
      } else {
        res.end(gz);
      }
      return true;
    }
    res.writeHead(200, {
      ...headers,
      'Content-Length': String(buf.byteLength)
    });
    if (method === 'HEAD') {
      res.end();
    } else {
      res.end(buf);
    }
    return true;
  }

  _buildPageCspHeader(req, { nonce = '', channel = 'loopback', isLanding = false, entries = null } = {}) {
    const cleanNonce = String(nonce || '').replace(/[^A-Za-z0-9+/=_-]/g, '');
    const connectOrigins = new Set(["'self'"]);
    const imgOrigins = new Set(["'self'", 'data:', 'blob:']);

    const reqHost = String(req?.headers?.host || '').trim();
    if (isSafeHostHeader(reqHost)) {
      const isHttps =
        channel === 'cloudflare' ||
        String(req?.headers?.['x-forwarded-proto'] || '').toLowerCase().includes('https') ||
        Boolean(req?.socket?.encrypted);
      if (isHttps) {
        connectOrigins.add(`wss://${reqHost}`);
      } else {
        connectOrigins.add(`ws://${reqHost}`);
        connectOrigins.add(`wss://${reqHost}`);
      }
    }

    const addOriginUrl = (rawCandidate, includeImg = false) => {
      if (!rawCandidate || typeof rawCandidate !== 'string' || rawCandidate.startsWith('/')) return;
      try {
        const u = new URL(rawCandidate);
        if (u.protocol === 'http:' || u.protocol === 'https:') {
          connectOrigins.add(u.origin);
          if (includeImg) imgOrigins.add(u.origin);
        }
      } catch {}
    };

    let resolvedEntries = Array.isArray(entries) ? entries : null;
    if (!resolvedEntries) {
      try {
        const bundle = this.getChannelEntries(this.getToken(), { req, channel }) || {};
        resolvedEntries = Array.isArray(bundle.entries) ? bundle.entries : [];
      } catch {
        resolvedEntries = [];
      }
    }
    for (const ent of resolvedEntries) {
      if (!ent || typeof ent !== 'object') continue;
      addOriginUrl(ent.origin, isLanding);
      addOriginUrl(ent.probeUrl, isLanding);
      addOriginUrl(ent.fallbackProbeUrl, isLanding);
      addOriginUrl(ent.enterUrl, false);
      addOriginUrl(ent.httpEntryUrl, false);
    }

    if (!isLanding) {
      addOriginUrl(this.getTunnelHostname(), false);
      const channelsCfg = this.getChannels();
      if (channelsCfg?.loopback === true && this.port) {
        connectOrigins.add(`http://127.0.0.1:${this.port}`);
        connectOrigins.add(`http://localhost:${this.port}`);
        connectOrigins.add(`ws://127.0.0.1:${this.port}`);
        connectOrigins.add(`ws://localhost:${this.port}`);
      }
    }

    const scriptSrc = cleanNonce ? `'self' 'nonce-${cleanNonce}'` : "'self'";
    return [
      "default-src 'self'",
      `img-src ${Array.from(imgOrigins).join(' ')}`,
      "style-src 'self' 'unsafe-inline'",
      `script-src ${scriptSrc}`,
      `connect-src ${Array.from(connectOrigins).join(' ')}`,
      "worker-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'"
    ].join('; ');
  }

  _isAllowedCorsOrigin(origin, req, channel) {
    if (!origin || typeof origin !== 'string') return false;
    let parsed;
    try {
      parsed = new URL(origin);
    } catch {
      return false;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const hostname = String(parsed.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
    if (!hostname) return false;

    if (hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1') {
      return true;
    }
    if (isLanIp(hostname) || hostname.endsWith('.local')) {
      return true;
    }
    if (isTailscaleIp(hostname) || hostname.endsWith('.ts.net')) {
      return true;
    }

    const reqHost = String(req?.headers?.host || '').trim().toLowerCase();
    if (reqHost && parsed.host.toLowerCase() === reqHost) {
      return true;
    }

    const tunnelCfg = String(this.getTunnelHostname() || '').trim();
    if (tunnelCfg) {
      try {
        if (new URL(tunnelCfg).origin === parsed.origin) return true;
      } catch {}
    }

    if (channel === 'cloudflare' || this.getChannels()?.cloudflare === true) {
      try {
        const bundle = this.getChannelEntries(this.getToken(), { req, channel }) || {};
        for (const ent of Array.isArray(bundle.entries) ? bundle.entries : []) {
          if (ent?.key !== 'cloudflare') continue;
          for (const rawCandidate of [ent.origin, ent.probeUrl, ent.enterUrl]) {
            if (!rawCandidate || rawCandidate.startsWith('/')) continue;
            try {
              if (new URL(rawCandidate).origin === parsed.origin) return true;
            } catch {}
          }
          if (ent.displayHost && parsed.host.toLowerCase() === String(ent.displayHost).toLowerCase()) {
            return true;
          }
        }
      } catch {}
    }

    return false;
  }

  _applyApiCorsHeaders(req, res, pathname, channel) {
    if (!pathname.startsWith('/api/')) return {};
    const origin = String(req.headers?.origin || '').trim();
    if (!origin) return {};
    if (!this._isAllowedCorsOrigin(origin, req, channel)) {
      res.setHeader('Vary', 'Origin');
      return { Vary: 'Origin' };
    }
    const headers = {
      'Access-Control-Allow-Origin': origin,
      Vary: 'Origin',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-AG-Client-Id, X-AG-Device-Hint, X-Agy-Confirm, X-Agy-Confirm-Id, X-Agy-Token, X-Agy-Pin-Session, Last-Event-ID',
      'Access-Control-Max-Age': '600'
    };
    for (const [k, v] of Object.entries(headers)) {
      res.setHeader(k, v);
    }
    return headers;
  }

  _pruneExpiredSwitchTickets(now = Date.now()) {
    for (const [k, v] of this.switchTickets.entries()) {
      if (!v || now > v.expiresAt) {
        this.switchTickets.delete(k);
      }
    }
  }

  _pruneRateLimitMap(map, now = Date.now()) {
    for (const [k, v] of map.entries()) {
      if (!v || (now >= v.resetAt && (!v.lockedUntil || now >= v.lockedUntil))) {
        map.delete(k);
      }
    }
  }

  _resolveRateLimitKey(req) {
    const socketIp = String(req?.socket?.remoteAddress || req?.remoteAddress || '')
      .replace(/^::ffff:/i, '')
      .trim()
      .toLowerCase();
    if (socketIp === '127.0.0.1' || socketIp === '::1' || socketIp === 'localhost') {
      const cfIp = String(req?.headers?.['cf-connecting-ip'] || '')
        .split(',')[0]
        .trim()
        .toLowerCase();
      if (cfIp) {
        return `cf:${cfIp}`;
      }
    }
    return socketIp || 'unknown';
  }

  _checkRedeemRateLimit(req, now = Date.now()) {
    const ip = this._resolveRateLimitKey(req);
    const windowMs = 60 * 1000;
    const maxAttempts = 20;
    this._pruneRateLimitMap(this.redeemRateLimits, now);
    const prev = this.redeemRateLimits.get(ip);
    if (!prev || now >= prev.resetAt) {
      if (!prev && this.redeemRateLimits.size >= this.maxRateLimitEntries) {
        return false;
      }
      this.redeemRateLimits.set(ip, { count: 1, resetAt: now + windowMs });
      return true;
    }
    if (prev.count >= maxAttempts) {
      return false;
    }
    prev.count += 1;
    return true;
  }

  _getClientIp(req) {
    return this._resolveRateLimitKey(req);
  }

  _getPinLockStatus(req, now = Date.now()) {
    const ip = this._getClientIp(req);
    this._pruneRateLimitMap(this.pinRateLimits, now);
    const prev = this.pinRateLimits.get(ip);
    if (!prev) {
      if (this.pinRateLimits.size >= this.maxRateLimitEntries) {
        return { locked: true, lockedUntilMs: now + 60_000, retryAfterSec: 60, remainingAttempts: 0 };
      }
      return { locked: false, lockedUntilMs: null, retryAfterSec: 0, remainingAttempts: 5 };
    }
    if (prev.lockedUntil && now < prev.lockedUntil) {
      const retryAfterSec = Math.max(1, Math.ceil((prev.lockedUntil - now) / 1000));
      return { locked: true, lockedUntilMs: prev.lockedUntil, retryAfterSec, remainingAttempts: 0 };
    }
    if (now >= prev.resetAt) {
      this.pinRateLimits.delete(ip);
      return { locked: false, lockedUntilMs: null, retryAfterSec: 0, remainingAttempts: 5 };
    }
    return {
      locked: false,
      lockedUntilMs: null,
      retryAfterSec: 0,
      remainingAttempts: Math.max(0, 5 - prev.count)
    };
  }

  _recordPinFailure(req, now = Date.now()) {
    const ip = this._getClientIp(req);
    const windowMs = 60 * 1000;
    const maxAttempts = 5;
    this._pruneRateLimitMap(this.pinRateLimits, now);
    const prev = this.pinRateLimits.get(ip);
    if (!prev || now >= prev.resetAt) {
      if (!prev && this.pinRateLimits.size >= this.maxRateLimitEntries) {
        return { remainingAttempts: 0, lockedUntilMs: now + windowMs };
      }
      const entry = { count: 1, resetAt: now + windowMs, lockedUntil: 0 };
      this.pinRateLimits.set(ip, entry);
      return { remainingAttempts: maxAttempts - 1, lockedUntilMs: null };
    }
    prev.count += 1;
    if (prev.count >= maxAttempts) {
      prev.lockedUntil = now + windowMs;
      prev.resetAt = prev.lockedUntil;
      return { remainingAttempts: 0, lockedUntilMs: prev.lockedUntil };
    }
    return { remainingAttempts: Math.max(0, maxAttempts - prev.count), lockedUntilMs: null };
  }

  _verifyPinCandidate(candidate, cfg) {
    const clean = typeof candidate === 'string' ? candidate.trim() : '';
    if (!clean || !cfg.pinSalt || !cfg.pinHash) return false;
    if (this.verifyPinSecret) {
      try {
        return Boolean(this.verifyPinSecret(clean, cfg));
      } catch {
        return false;
      }
    }
    try {
      const actualHex = crypto.scryptSync(clean, Buffer.from(cfg.pinSalt, 'hex'), 32).toString('hex');
      const a = Buffer.from(actualHex, 'hex');
      const b = Buffer.from(cfg.pinHash, 'hex');
      if (a.length === 0 || a.length !== b.length) return false;
      return crypto.timingSafeEqual(a, b);
    } catch {
      return false;
    }
  }

  async _handleRedeemSwitchTicket(req, res, channel = 'loopback') {
    if (!this._checkRedeemRateLimit(req, Date.now())) {
      sendJson(res, 429, { ok: false, error: 'TOO_MANY_REQUESTS' });
      return;
    }
    const body = await readJsonBody(req);
    const now = Date.now();
    const ticket = typeof body?.ticket === 'string' ? body.ticket.trim() : '';
    this._pruneExpiredSwitchTickets(now);
    const entry = ticket ? this.switchTickets.get(ticket) : null;
    if (ticket) {
      this.switchTickets.delete(ticket);
    }
    if (!entry || now > entry.expiresAt || entry.authGeneration !== this.authGeneration) {
      sendJson(res, 401, { ok: false, error: 'INVALID_OR_EXPIRED_TICKET' });
      return;
    }
    let sourceValid = false;
    if (entry.sourceSessionToken) {
      const srcSess = this.verifyDeviceSession(entry.sourceSessionToken, now);
      sourceValid = Boolean(srcSess && (!entry.sourceDeviceId || srcSess.id === entry.sourceDeviceId));
    } else if (entry.sourceDeviceId) {
      for (const s of this.deviceSessions.values()) {
        if (s && s.id === entry.sourceDeviceId && Number.isFinite(Number(s.expiresAt)) && now <= Number(s.expiresAt)) {
          sourceValid = true;
          break;
        }
      }
    }
    if (!sourceValid) {
      sendJson(res, 401, { ok: false, error: 'INVALID_OR_EXPIRED_TICKET' });
      return;
    }
    const channelsCfg = this.getChannels();
    if (entry.sourceChannel && !isChannelAllowed(entry.sourceChannel, channelsCfg)) {
      sendJson(res, 403, { ok: false, error: 'CHANNEL_DISABLED', channel: entry.sourceChannel });
      return;
    }
    if (entry.targetChannel) {
      if (!isChannelAllowed(entry.targetChannel, channelsCfg)) {
        sendJson(res, 403, { ok: false, error: 'CHANNEL_DISABLED', channel: entry.targetChannel });
        return;
      }
      if (channel !== 'loopback' && channel !== entry.targetChannel) {
        sendJson(res, 403, { ok: false, error: 'CHANNEL_MISMATCH', channel, targetChannel: entry.targetChannel });
        return;
      }
    }
    const sess = this.issueDeviceSession(req, { channel, now });
    const cookie = this._buildDeviceSessionCookie(sess.token, sess.ttlMs, channel, req);
    sendJson(res, 200, {
      ok: true,
      authToken: sess.token,
      deviceId: sess.id,
      expiresAt: sess.expiresAt,
      sessionId: entry.sessionId ?? null,
      draftText: entry.draftText || '',
      targetChannel: entry.targetChannel || ''
    }, {
      'Set-Cookie': cookie
    });
  }

  async _handleRequest(req, res) {
    const method = String(req.method || 'GET').toUpperCase();
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = urlObj.pathname;

    // 后端逐通道 403 门禁检查
    const channel = classifyRequestChannel(req, {
      tunnelHostname: this.getTunnelHostname(),
      proxySecret: this.getProxySecret()
    });
    if (!isChannelAllowed(channel, this.getChannels())) {
      sendJson(res, 403, { ok: false, error: 'CHANNEL_DISABLED', channel });
      return;
    }

    if (pathname.startsWith('/api/')) {
      const corsHeaders = this._applyApiCorsHeaders(req, res, pathname, channel);
      if (method === 'OPTIONS') {
        res.writeHead(204, {
          ...SECURITY_HEADERS,
          ...corsHeaders
        });
        res.end();
        return;
      }
    }

    if (pathname === '/pc' || pathname.startsWith('/pc/')) {
      this._handlePcWebProxy(req, res, method, urlObj, channel);
      return;
    }

    if ((method === 'GET' || method === 'HEAD') && (pathname === '/' || pathname === '/index.html' || pathname === '/entry')) {
      const channelsCfg = this.getChannels();
      const enterConsole =
        urlObj.searchParams.get('enter') === '1' ||
        urlObj.searchParams.get('direct') === '1' ||
        Boolean(urlObj.searchParams.get('switch_ticket'));
      const stayLanding =
        pathname === '/entry' ||
        urlObj.searchParams.get('landing') === '1' ||
        urlObj.searchParams.get('stay') === '1' ||
        urlObj.searchParams.get('channels') === '1';
      const viewParam = String(urlObj.searchParams.get('view') || urlObj.searchParams.get('client') || '').trim().toLowerCase();
      const platform = viewParam === 'pc'
        ? 'desktop'
        : (viewParam === 'mobile' ? 'mobile' : detectClientPlatform(req));
      const shouldDispatchPc =
        (pathname === '/' || pathname === '/index.html') &&
        !stayLanding &&
        (viewParam === 'pc' || (platform === 'desktop' && !enterConsole));
      const pcAccess = shouldDispatchPc
        ? this._isPcWebChannelAllowed(this.getPcWebProxyTarget(), channel)
        : { ok: false };

      // S5: URL ?token= / ?t= is strictly one-time short-lived pairing ticket redemption -> issue per-device cookie & 302 redirect stripping token from URL
      const urlQueryToken = String(urlObj.searchParams.get('token') || urlObj.searchParams.get('t') || '').trim();
      if (urlQueryToken) {
        const now = Date.now();
        if (!this._checkRedeemRateLimit(req, now)) {
          sendJson(res, 429, { ok: false, error: 'TOO_MANY_REQUESTS' });
          return;
        }
        if (this.consumePairingTicket(urlQueryToken, now)) {
          const sess = this.issueDeviceSession(req, { channel, now });
          const ttlMs = Math.max(60_000, sess.expiresAt - now);
          const cookie = this._buildDeviceSessionCookie(sess.token, ttlMs, channel, req);
          let location;
          if (shouldDispatchPc && pcAccess.ok) {
            const pcParams = new URLSearchParams();
            const sessionId = String(urlObj.searchParams.get('session') || '').trim();
            if (sessionId) pcParams.set('session', sessionId);
            const qs = pcParams.toString();
            location = qs ? `/pc/?${qs}` : '/pc/';
          } else {
            const cleanParams = new URLSearchParams(urlObj.searchParams.toString());
            cleanParams.delete('token');
            cleanParams.delete('t');
            const nextSearch = cleanParams.toString();
            location = `${pathname}${nextSearch ? `?${nextSearch}` : ''}`;
          }
          res.writeHead(302, {
            Location: location,
            'Set-Cookie': cookie,
            Vary: 'User-Agent, Sec-CH-UA-Mobile',
            ...SECURITY_HEADERS,
            'Cache-Control': 'private, no-store'
          });
          res.end();
          return;
        }
      }

      if (shouldDispatchPc && pcAccess.ok) {
        const nextParams = new URLSearchParams();
        const sessionId = String(urlObj.searchParams.get('session') || '').trim();
        if (sessionId) {
          nextParams.set('session', sessionId);
        }
        const qs = nextParams.toString();
        res.writeHead(302, {
          Location: qs ? `/pc/?${qs}` : '/pc/',
          Vary: 'User-Agent, Sec-CH-UA-Mobile',
          ...SECURITY_HEADERS,
          'Cache-Control': 'private, no-store'
        });
        res.end();
        return;
      }

      const shouldShowLanding =
        (pathname === '/entry' && channelsCfg?.cloudflare === true) ||
        ((pathname === '/' || pathname === '/index.html') && channel === 'cloudflare' && channelsCfg?.cloudflare === true && !enterConsole);

      if (shouldShowLanding) {
        const provided = extractRequestToken(req, urlObj);
        const authenticated = this._isAuthenticatedToken(provided);
        const bundle = authenticated
          ? (this.getChannelEntries(provided, { req, channel }) || {})
          : (this.getChannelEntries('', { req, channel, unauthenticated: true }) || {});
        const landingEntries = authenticated && Array.isArray(bundle.entries) ? bundle.entries : [];
        const currentHost = String(req.headers?.host || '').trim();
        const nonce = crypto.randomBytes(16).toString('base64');
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          Vary: 'User-Agent, Sec-CH-UA-Mobile',
          ...LANDING_SECURITY_HEADERS,
          'Content-Security-Policy': this._buildPageCspHeader(req, {
            nonce,
            channel,
            isLanding: true,
            entries: landingEntries
          })
        });
        if (method === 'HEAD') {
          res.end();
          return;
        }
        res.end(generateTunnelLandingHtml({
          version: '2.0.0',
          nonce,
          authenticated,
          manifestToken: '',
          writeEnabled: Boolean(bundle.writeEnabled ?? this.isWriteEnabled()),
          tunnelMode: bundle.tunnelMode === 'named' ? 'named' : 'quick',
          currentChannel: channel,
          currentHost,
          entries: landingEntries
        }));
        return;
      }

      if (pathname === '/entry') {
        sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
        return;
      }

      if (this._tryServeStatic(res, method, '/index.html', { varyUa: true, channel })) {
        return;
      }

      const nonce = crypto.randomBytes(16).toString('base64');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        Vary: 'User-Agent, Sec-CH-UA-Mobile',
        ...SECURITY_HEADERS,
        'Content-Security-Policy': this._buildPageCspHeader(req, { nonce, channel, isLanding: false })
      });
      if (method === 'HEAD') {
        res.end();
        return;
      }
      res.end(generatePwaHtml({ version: '2.0.0', nonce }));
      return;
    }

    // Serve static Vite assets, sw.js, manifest.webmanifest, icon.svg
    if ((method === 'GET' || method === 'HEAD') && !pathname.startsWith('/api/') && !pathname.startsWith('/ws/')) {
      if (this._tryServeStatic(res, method, pathname, {})) {
        return;
      }
    }

    // Legacy endpoints (Step 1 compatibility)
    if (method === 'GET' && pathname === '/api/channels') {
      const provided = this._authenticate(req, res, urlObj);
      if (!provided) return;
      const bundle = this.getChannelEntries(provided, { req, channel }) || {};
      sendJson(res, 200, {
        ok: true,
        channel,
        permissionLevel: this._resolvePermission(),
        writeEnabled: Boolean(bundle.writeEnabled ?? this.isWriteEnabled()),
        tunnelMode: bundle.tunnelMode === 'named' ? 'named' : 'quick',
        entries: Array.isArray(bundle.entries) ? bundle.entries : []
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/ping') {
      sendJson(res, 200, {
        ok: true,
        service: 'agy-daddy-remote',
        channel,
        permissionLevel: this._resolvePermission(),
        writeEnabled: Boolean(this.isWriteEnabled())
      }, {
        'Access-Control-Allow-Origin': '*',
        'Cross-Origin-Resource-Policy': 'cross-origin'
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/ping-gif') {
      res.writeHead(200, {
        'Content-Type': 'image/gif',
        'Content-Length': String(PING_GIF_BUFFER.length),
        ...SECURITY_HEADERS,
        'Access-Control-Allow-Origin': '*',
        'Cross-Origin-Resource-Policy': 'cross-origin'
      });
      res.end(PING_GIF_BUFFER);
      return;
    }

    if (method === 'GET' && pathname === '/api/snapshot') {
      if (!this._authenticate(req, res, urlObj)) return;
      const { clientId, deviceHint } = this.recordClientVisit(req, channel);
      const snapshot = await this.getSnapshot();
      sendJson(res, 200, { ...snapshot, clientId, deviceHint, channel });
      return;
    }

    if (method === 'GET' && pathname === '/api/devices') {
      if (!this._authenticate(req, res, urlObj)) return;
      sendJson(res, 200, { ok: true, ...this.getTrackedDevices(), sessions: this.listDeviceSessions() });
      return;
    }

    if (method === 'POST' && pathname === '/api/action') {
      if (!this._authenticate(req, res, urlObj)) return;
      const { clientId } = this.recordClientVisit(req, channel);
      if (this.isWriteEnabled() !== true) {
        sendJson(res, 403, {
          ok: false,
          error: 'REMOTE_WRITE_DISABLED',
          message: 'Remote write actions are disabled by default'
        });
        return;
      }
      const body = await readJsonBody(req);
      const act = String(body?.action || '').trim();
      const confirmAction = act ? `POST /api/action:${act}` : 'POST /api/action';
      if (!(await this._requireCloudflareConfirm(req, res, channel, confirmAction, { urlObj, requireWriteEnabled: true }))) return;
      const result = await this.onAction(body, { clientId, channel });
      if (result && result.ok === false && Number.isInteger(result.statusCode)) {
        sendResult(res, result);
        return;
      }
      sendJson(res, 200, result && typeof result === 'object' ? result : { ok: true });
      return;
    }

    // Step 3 Mobile Remote v1 API
    if (pathname.startsWith('/api/v1/')) {
      await this._handleV1Request(req, res, method, urlObj, channel);
      return;
    }

    sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
  }

  async _handleV1Request(req, res, method, urlObj, channel) {
    const pathname = urlObj.pathname;
    const h = this.v1Handlers;

    // 免 Bearer 跨协议一次性票据兑换（置于鉴权守卫前，内置 IP 限速与单次消费）
    if (method === 'POST' && pathname === '/api/v1/channels/redeem-ticket') {
      await this._handleRedeemSwitchTicket(req, res, channel);
      return;
    }

    // S5: 短期单次配对票据兑换按设备过期会话令牌
    if (method === 'POST' && pathname === '/api/v1/auth/exchange') {
      if (!this._checkRedeemRateLimit(req, Date.now())) {
        sendJson(res, 429, { ok: false, error: 'TOO_MANY_REQUESTS' });
        return;
      }
      const body = await readJsonBody(req);
      const now = Date.now();
      const provided = String(body?.token || '').trim() || extractRequestToken(req, urlObj);
      const existing = this.verifyDeviceSession(provided, now);
      if (existing) {
        const cookie = this._buildDeviceSessionCookie(existing.token, Math.max(60_000, existing.expiresAt - now), channel, req);
        sendJson(res, 200, {
          ok: true,
          sessionToken: existing.token,
          deviceId: existing.id,
          expiresAt: existing.expiresAt
        }, { 'Set-Cookie': cookie });
        return;
      }
      if (!this.consumePairingTicket(provided, now)) {
        sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED' });
        return;
      }
      const sess = this.issueDeviceSession(req, { channel, now });
      const cookie = this._buildDeviceSessionCookie(sess.token, sess.ttlMs, channel, req);
      sendJson(res, 200, {
        ok: true,
        sessionToken: sess.token,
        deviceId: sess.id,
        expiresAt: sess.expiresAt
      }, { 'Set-Cookie': cookie });
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/auth/session') {
      const provided = extractRequestToken(req, urlObj);
      const sess = this.verifyDeviceSession(provided);
      if (sess) {
        sendJson(res, 200, {
          ok: true,
          authenticated: true,
          deviceId: sess.id,
          expiresAt: sess.expiresAt,
          sessionToken: sess.token
        });
        return;
      }
      sendJson(res, 200, { ok: true, authenticated: false });
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/auth/logout') {
      const provided = extractRequestToken(req, urlObj);
      const sess = this.verifyDeviceSession(provided);
      if (sess) {
        this.revokeDeviceSession(sess.id);
      }
      const clearCookie = this._buildClearDeviceSessionCookie(channel, req);
      sendJson(res, 200, { ok: true, loggedOut: true }, { 'Set-Cookie': clearCookie });
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/auth/pin-status') {
      if (!this._authenticateTokenOnly(req, res, urlObj)) return;
      const lock = this._getPinLockStatus(req);
      const pinRequired = this._isPinRequired();
      const pinVerified = pinRequired
        ? this._isPinSessionValid(this._extractPinSession(req, urlObj))
        : true;
      sendJson(res, 200, {
        ok: true,
        pinRequired,
        pinVerified,
        lockedUntilMs: lock.lockedUntilMs
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/auth/verify-pin') {
      if (!this._authenticateTokenOnly(req, res, urlObj)) return;
      const now = Date.now();
      const lock = this._getPinLockStatus(req, now);
      if (lock.locked) {
        sendJson(res, 429, {
          ok: false,
          error: 'PIN_RATE_LIMITED',
          retryAfterSec: lock.retryAfterSec,
          lockedUntilMs: lock.lockedUntilMs
        });
        return;
      }
      const cfg = this._getCurrentPinConfig();
      if (!cfg.enabled) {
        sendJson(res, 200, {
          ok: true,
          pinRequired: false,
          pinVerified: true,
          pinSessionToken: ''
        });
        return;
      }
      const body = await readJsonBody(req);
      const verifyNow = Date.now();
      const liveLock = this._getPinLockStatus(req, verifyNow);
      if (liveLock.locked) {
        sendJson(res, 429, {
          ok: false,
          error: 'PIN_RATE_LIMITED',
          retryAfterSec: liveLock.retryAfterSec,
          lockedUntilMs: liveLock.lockedUntilMs
        });
        return;
      }
      const liveCfg = this._getCurrentPinConfig();
      if (!liveCfg.enabled) {
        sendJson(res, 200, {
          ok: true,
          pinRequired: false,
          pinVerified: true,
          pinSessionToken: ''
        });
        return;
      }
      const pin = typeof body?.pin === 'string' ? body.pin : '';
      if (!this._verifyPinCandidate(pin, liveCfg)) {
        const fail = this._recordPinFailure(req, verifyNow);
        sendJson(res, 401, {
          ok: false,
          error: 'INVALID_PIN',
          remainingAttempts: fail.remainingAttempts,
          lockedUntilMs: fail.lockedUntilMs
        });
        return;
      }
      this.pinRateLimits.delete(this._getClientIp(req));
      const pinSessionToken = crypto.randomBytes(32).toString('hex');
      this.pinSessions.set(pinSessionToken, {
        pinEpoch: liveCfg.pinEpoch,
        createdAt: verifyNow,
        lastUsedAt: verifyNow
      });
      sendJson(res, 200, {
        ok: true,
        pinRequired: true,
        pinVerified: true,
        pinSessionToken
      });
      return;
    }

    if (!this._authenticate(req, res, urlObj)) return;
    const { clientId } = this.recordClientVisit(req, channel);
    const permissionLevel = this._resolvePermission();

    if (pathname === '/api/v1/approvals' || pathname.startsWith('/api/v1/approvals/')) {
      const handled = await this._handleApprovalsRoute(req, res, urlObj, channel, permissionLevel, pathname, method);
      if (handled) return;
    }

    if (method === 'GET' && pathname === '/api/v1/bootstrap') {
      if (typeof h.getBootstrap === 'function') {
        const result = await h.getBootstrap({ req, channel, clientId, permissionLevel });
        sendResult(res, result);
        return;
      }
      const snap = await this.getSnapshot();
      const taskSummary = this.taskManager ? await this.taskManager.listTasks(permissionLevel).catch(() => null) : null;
      const rawNotif = this.getNotificationConfig() || {};
      const enablePushNotifications = rawNotif.enablePushNotifications !== false;
      const enableAppBadge = rawNotif.enableAppBadge !== false;
      sendJson(res, 200, {
        ok: true,
        channel,
        permissionLevel,
        permissionInfo: {
          level: permissionLevel,
          canRead: true,
          canChat: isPermissionAtLeast(permissionLevel, 'L1'),
          canWriteFsGitPty: isPermissionAtLeast(permissionLevel, 'L2'),
          hostOnlyElevation: true,
          levels: [
            { level: 'L0', label: '只读观察', description: '仅查看会话、文件、Diff 与监控面板' },
            { level: 'L1', label: '对话与审批', description: '可发送消息、队列插队、审批步骤与回答提问' },
            { level: 'L2', label: '工作区与终端', description: '允许文件写入、Git 提交推送与 PTY 终端（需宿主机授权）' }
          ]
        },
        writeEnabled: isPermissionAtLeast(permissionLevel, 'L1'),
        models: [],
        modelGroups: [],
        workspaces: this.mobileWorkspace ? this.mobileWorkspace.listRoots().roots : [],
        groups: [],
        projects: [],
        pins: { sessions: [], projects: [], groups: [] },
        vapidPublicKey: this.webPush ? this.webPush.getPublicKey() : null,
        enablePushNotifications,
        enableAppBadge,
        notifications: { enablePushNotifications, enableAppBadge },
        voiceSupported: false,
        runningTasksCount: taskSummary?.runningCount ?? 0,
        telemetry: snap
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/stream') {
      if (!this.sseBroker) {
        sendJson(res, 503, { ok: false, error: 'SSE_BROKER_UNAVAILABLE' });
        return;
      }
      const sessionId = String(urlObj.searchParams.get('sessionId') || '').trim() || null;
      const lastEventId = urlObj.searchParams.get('lastEventId') ?? undefined;
      const stepOffsetRaw = urlObj.searchParams.get('stepOffset');
      const stepOffset = stepOffsetRaw !== null ? Number(stepOffsetRaw) : undefined;
      this.sseBroker.handleStreamRequest(req, res, {
        sessionId,
        clientId,
        deviceId: req._deviceSession?.id || '',
        channel,
        permissionLevel,
        lastEventId,
        stepOffset
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/confirm') {
      sendJson(res, 403, {
        ok: false,
        error: 'CONFIRM_SELF_ISSUE_DISABLED',
        message: 'Confirmation tokens can only be issued by host approval or host-displayed one-time code'
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/confirm/request') {
      if (!this._requirePermission(res, 'L1')) return;
      const body = await readJsonBody(req);
      const now = Date.now();
      const action = String(body.action || '').trim();
      if (!action) {
        sendJson(res, 400, { ok: false, error: 'MISSING_ACTION' });
        return;
      }
      const deviceId = this._resolveConfirmDeviceId(req, urlObj);
      const lockState = this._getConfirmLockState(deviceId, action, now);
      if (lockState.locked) {
        sendJson(res, 403, {
          ok: false,
          error: 'CONFIRM_ATTEMPTS_EXCEEDED',
          channel,
          action,
          lockedUntil: lockState.lockedUntil
        });
        return;
      }
      const binding = await this._buildConfirmTargetBinding(action, {
        method: 'POST',
        pathname: action.startsWith('/') ? action : pathname,
        urlObj,
        body,
        isConfirmRequestEndpoint: true
      });
      if (!binding.ok) {
        sendJson(res, binding.statusCode || 400, { ok: false, error: binding.error || 'INVALID_REQUEST' });
        return;
      }
      const entry = this._createPendingConfirmation({
        action,
        channel,
        deviceId,
        targetHash: binding.targetHash,
        targetSummary: binding.targetSummary,
        now
      });
      sendJson(res, 200, {
        ok: true,
        confirmId: entry.id,
        action: entry.action,
        targetSummary: entry.targetSummary,
        expiresAt: entry.expiresAt
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/confirm/status') {
      if (!this._requirePermission(res, 'L1')) return;
      const confirmId = String(urlObj.searchParams.get('id') || '').trim();
      this._pruneConfirmState();
      const entry = confirmId ? this.pendingConfirmations.get(confirmId) : null;
      if (!entry) {
        sendJson(res, 404, { ok: false, error: 'CONFIRM_NOT_FOUND' });
        return;
      }
      const reqDeviceId = this._resolveConfirmDeviceId(req, urlObj);
      if (entry.deviceId && entry.deviceId !== reqDeviceId) {
        sendJson(res, 403, { ok: false, error: 'CONFIRM_DEVICE_MISMATCH' });
        return;
      }
      const payload = {
        ok: true,
        confirmId: entry.id,
        action: entry.action,
        targetSummary: entry.targetSummary || '',
        status: entry.status,
        expiresAt: entry.expiresAt
      };
      if (entry.status === 'approved' && entry.confirmToken) {
        payload.confirmToken = entry.confirmToken;
      }
      sendJson(res, 200, payload);
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/sessions') {
      if (typeof h.listSessions !== 'function') {
        sendJson(res, 503, { ok: false, error: 'SESSIONS_UNAVAILABLE' });
        return;
      }
      const limitRaw = urlObj.searchParams.get('limit');
      const limit = limitRaw !== null ? Number(limitRaw) : 200;
      const includeSubagentsRaw = String(urlObj.searchParams.get('includeSubagents') || '').trim().toLowerCase();
      const includeSubagents = includeSubagentsRaw === 'true' || includeSubagentsRaw === '1';
      const includeArchivedRaw = String(urlObj.searchParams.get('includeArchived') || '').trim().toLowerCase();
      const includeArchived = includeArchivedRaw === 'true' || includeArchivedRaw === '1';
      const result = await h.listSessions({
        limit: Number.isFinite(limit) && limit > 0 ? limit : 200,
        includeSubagents,
        includeArchived
      });
      sendResult(res, result);
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/sessions') {
      if (!this._requirePermission(res, 'L1')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, `${method} ${pathname}`, { urlObj, minPermission: 'L1' }))) return;
      if (typeof h.createSession !== 'function') {
        sendJson(res, 503, { ok: false, error: 'SESSIONS_UNAVAILABLE' });
        return;
      }
      const body = await readJsonBody(req);
      const confirmed = req._confirmedExecParams;
      if (confirmed && confirmed.body && typeof confirmed.body === 'object') {
        const execBody = { ...confirmed.body };
        delete execBody._resolvedTarget;
        const execOpts = confirmed.resolvedTarget ? { resolvedTarget: confirmed.resolvedTarget } : {};
        const result = await h.createSession(execBody, execOpts);
        sendResult(res, result);
        return;
      }
      const safeBody = body && typeof body === 'object' && !Array.isArray(body) ? { ...body } : {};
      delete safeBody._resolvedTarget;
      const result = await h.createSession(safeBody);
      sendResult(res, result);
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/sessions/org') {
      const includeArchivedRaw = String(urlObj.searchParams.get('includeArchived') || '').trim().toLowerCase();
      const includeArchived = includeArchivedRaw === 'true' || includeArchivedRaw === '1';
      const refreshWtRaw = String(urlObj.searchParams.get('refreshWorktrees') || '').trim().toLowerCase();
      const refreshWorktrees = refreshWtRaw === 'true' || refreshWtRaw === '1';
      if (typeof h.getSessionOrg === 'function') {
        const result = await h.getSessionOrg({ includeArchived, refreshWorktrees });
        sendResult(res, result);
        return;
      }
      sendJson(res, 200, { ok: true, groups: [], projects: [], pins: { sessions: [], projects: [], groups: [] } });
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/sessions/pin') {
      if (!this._requirePermission(res, 'L1')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, `${method} ${pathname}`, { urlObj, minPermission: 'L1' }))) return;
      if (typeof h.togglePin !== 'function') {
        sendJson(res, 503, { ok: false, error: 'SESSION_ORG_UNAVAILABLE' });
        return;
      }
      const body = await readJsonBody(req);
      const result = await h.togglePin(body);
      sendResult(res, result);
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/sessions/groups') {
      if (!this._requirePermission(res, 'L1')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, `${method} ${pathname}`, { urlObj, minPermission: 'L1' }))) return;
      if (typeof h.mutateGroup !== 'function') {
        sendJson(res, 503, { ok: false, error: 'SESSION_ORG_UNAVAILABLE' });
        return;
      }
      const body = await readJsonBody(req);
      const result = await h.mutateGroup(body);
      sendResult(res, result);
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/sessions/org/reorder') {
      if (!this._requirePermission(res, 'L1')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, `${method} ${pathname}`, { urlObj, minPermission: 'L1' }))) return;
      if (typeof h.reorderOrg !== 'function') {
        sendJson(res, 503, { ok: false, error: 'SESSION_ORG_UNAVAILABLE' });
        return;
      }
      const body = await readJsonBody(req);
      const result = await h.reorderOrg(body);
      sendResult(res, result);
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/sessions/org/collapse') {
      if (!this._requirePermission(res, 'L1')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, `${method} ${pathname}`, { urlObj, minPermission: 'L1' }))) return;
      if (typeof h.setNodeCollapsed !== 'function') {
        sendJson(res, 503, { ok: false, error: 'SESSION_ORG_UNAVAILABLE' });
        return;
      }
      const body = await readJsonBody(req);
      const result = await h.setNodeCollapsed(body);
      sendResult(res, result);
      return;
    }

    let match;
    if ((method === 'PUT' || method === 'PATCH') && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/project$/))) {
      if (!this._requirePermission(res, 'L1')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, `${method} ${pathname}`, { urlObj, minPermission: 'L1' }))) return;
      if (typeof h.assignSessionProject !== 'function') {
        sendJson(res, 503, { ok: false, error: 'SESSION_ORG_UNAVAILABLE' });
        return;
      }
      const id = decodeURIComponent(match[1]);
      const body = await readJsonBody(req);
      const result = await h.assignSessionProject(id, body);
      sendResult(res, result);
      return;
    }
    if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/archive$/))) {
      if (!this._requirePermission(res, 'L1')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, `${method} ${pathname}`, { urlObj, minPermission: 'L1' }))) return;
      if (typeof h.archiveSession !== 'function') {
        sendJson(res, 503, { ok: false, error: 'SESSION_ORG_UNAVAILABLE' });
        return;
      }
      const id = decodeURIComponent(match[1]);
      const body = await readJsonBody(req);
      const result = await h.archiveSession(id, body);
      sendResult(res, result);
      return;
    }

    if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/rename$/))) {
      if (!this._requirePermission(res, 'L1')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, `${method} ${pathname}`, { urlObj, minPermission: 'L1' }))) return;
      if (typeof h.renameSession !== 'function') {
        sendJson(res, 503, { ok: false, error: 'RENAME_SESSION_UNAVAILABLE' });
        return;
      }
      const id = decodeURIComponent(match[1]);
      const body = await readJsonBody(req);
      const result = await h.renameSession(id, body);
      sendResult(res, result);
      return;
    }

    if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/fork$/))) {
      if (!this._requirePermission(res, 'L1')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, `${method} ${pathname}`, { urlObj, minPermission: 'L1' }))) return;
      if (typeof h.forkSession !== 'function') {
        sendJson(res, 503, { ok: false, error: 'FORK_SESSION_UNAVAILABLE' });
        return;
      }
      const id = decodeURIComponent(match[1]);
      const body = await readJsonBody(req);
      const result = await h.forkSession(id, body);
      sendResult(res, result);
      return;
    }

    if (method === 'PUT' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/read$/))) {
      if (!this._requirePermission(res, 'L1')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, `${method} ${pathname}`, { urlObj, minPermission: 'L1' }))) return;
      if (typeof h.markSessionRead !== 'function') {
        sendJson(res, 503, { ok: false, error: 'SESSION_ORG_UNAVAILABLE' });
        return;
      }
      const id = decodeURIComponent(match[1]);
      const body = await readJsonBody(req);
      const result = await h.markSessionRead(id, body);
      sendResult(res, result);
      return;
    }

    if (method === 'DELETE' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)$/))) {
      if (!this._requirePermission(res, 'L2')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, `${method} ${pathname}`, { urlObj, minPermission: 'L2' }))) return;
      if (typeof h.deleteSession !== 'function') {
        sendJson(res, 503, {
          ok: false,
          error: 'HOST_DELETE_UNAVAILABLE',
          reasonCode: 'RPC_OFFLINE',
          canFallbackLocalHide: true
        });
        return;
      }
      const id = decodeURIComponent(match[1]);
      const mode = String(urlObj.searchParams.get('mode') || 'auto').trim().toLowerCase();
      const result = await h.deleteSession(id, { mode });
      sendResult(res, result);
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/workspace/browse') {
      if (!this._requirePermission(res, 'L2')) return;
      if (!this.workspaceBrowser) {
        sendJson(res, 503, { ok: false, error: 'WORKSPACE_BROWSER_UNAVAILABLE' });
        return;
      }
      const rawPath = urlObj.searchParams.get('path') || '';
      const showHidden = urlObj.searchParams.get('showHidden') === '1' || urlObj.searchParams.get('showHidden') === 'true';
      sendResult(res, await this.workspaceBrowser.browse({ path: rawPath, showHidden }));
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/workspace/mkdir') {
      if (!this._requirePermission(res, 'L2')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, `${method} ${pathname}`, { urlObj, minPermission: 'L2' }))) return;
      if (!this.workspaceBrowser) {
        sendJson(res, 503, { ok: false, error: 'WORKSPACE_BROWSER_UNAVAILABLE' });
        return;
      }
      const body = await readJsonBody(req);
      sendResult(res, await this.workspaceBrowser.mkdir(body));
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/workspace/remote-preflight') {
      if (!this._requirePermission(res, 'L2')) return;
      if (!this.remoteProvisioner) {
        sendJson(res, 503, { ok: false, error: 'REMOTE_PROVISIONER_UNAVAILABLE' });
        return;
      }
      const provider = urlObj.searchParams.get('provider') || '';
      sendResult(res, await this.remoteProvisioner.preflight({ provider }));
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/workspace/github-repos') {
      if (!this._requirePermission(res, 'L2')) return;
      if (!this.remoteProvisioner) {
        sendJson(res, 503, { ok: false, error: 'REMOTE_PROVISIONER_UNAVAILABLE' });
        return;
      }
      const owner = urlObj.searchParams.get('owner') || '';
      const limitParam = urlObj.searchParams.get('limit');
      sendResult(res, await this.remoteProvisioner.listGithubRepos({
        owner,
        limit: limitParam ? Number(limitParam) : undefined
      }));
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/projects/remote-jobs') {
      if (!this._requirePermission(res, 'L2')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, `${method} ${pathname}`, { urlObj, minPermission: 'L2' }))) return;
      if (!this.remoteProvisioner) {
        sendJson(res, 503, { ok: false, error: 'REMOTE_PROVISIONER_UNAVAILABLE' });
        return;
      }
      const body = await readJsonBody(req);
      sendResult(res, await this.remoteProvisioner.startJob(body), 202);
      return;
    }

    if (method === 'GET' && (match = pathname.match(/^\/api\/v1\/projects\/remote-jobs\/([^/]+)$/))) {
      if (!this._requirePermission(res, 'L2')) return;
      if (!this.remoteProvisioner) {
        sendJson(res, 503, { ok: false, error: 'REMOTE_PROVISIONER_UNAVAILABLE' });
        return;
      }
      const jobId = decodeURIComponent(match[1]);
      sendResult(res, this.remoteProvisioner.getJob(jobId));
      return;
    }

    if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/projects\/remote-jobs\/([^/]+)\/cancel$/))) {
      if (!this._requirePermission(res, 'L2')) return;
      if (!this.remoteProvisioner) {
        sendJson(res, 503, { ok: false, error: 'REMOTE_PROVISIONER_UNAVAILABLE' });
        return;
      }
      const jobId = decodeURIComponent(match[1]);
      sendResult(res, await this.remoteProvisioner.cancelJob(jobId));
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/projects') {
      if (typeof h.listProjects === 'function') {
        sendResult(res, await h.listProjects());
        return;
      }
      if (typeof h.getSessionOrg === 'function') {
        sendResult(res, await h.getSessionOrg());
        return;
      }
      sendJson(res, 200, { ok: true, projects: [], groups: [] });
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/projects') {
      if (!this._requirePermission(res, 'L2')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, `${method} ${pathname}`, { urlObj, minPermission: 'L2' }))) return;
      if (typeof h.createProject !== 'function') {
        sendJson(res, 503, { ok: false, error: 'SESSION_ORG_UNAVAILABLE' });
        return;
      }
      const body = await readJsonBody(req);
      sendResult(res, await h.createProject(body));
      return;
    }

    if (method === 'PATCH' && (match = pathname.match(/^\/api\/v1\/projects\/([^/]+)$/))) {
      if (!this._requirePermission(res, 'L1')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, `${method} ${pathname}`, { urlObj, minPermission: 'L1' }))) return;
      if (typeof h.updateProject !== 'function') {
        sendJson(res, 503, { ok: false, error: 'SESSION_ORG_UNAVAILABLE' });
        return;
      }
      const id = decodeURIComponent(match[1]);
      const body = await readJsonBody(req);
      sendResult(res, await h.updateProject(id, body));
      return;
    }

    if (method === 'DELETE' && (match = pathname.match(/^\/api\/v1\/projects\/([^/]+)$/))) {
      if (!this._requirePermission(res, 'L2')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, `${method} ${pathname}`, { urlObj, minPermission: 'L2' }))) return;
      if (typeof h.deleteProject !== 'function') {
        sendJson(res, 503, { ok: false, error: 'SESSION_ORG_UNAVAILABLE' });
        return;
      }
      const id = decodeURIComponent(match[1]);
      sendResult(res, await h.deleteProject(id));
      return;
    }

    if (method === 'GET' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/queue$/))) {
      const id = decodeURIComponent(match[1]);
      if (typeof h.listQueue === 'function') {
        const result = await h.listQueue(id);
        sendResult(res, result);
        return;
      }
      const queue = this.sseBroker ? this.sseBroker.listQueue(id) : [];
      sendJson(res, 200, { ok: true, cascadeId: id, queue });
      return;
    }

    if (method === 'DELETE' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/queue\/([^/]+)$/))) {
      if (!this._requirePermission(res, 'L1')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, `${method} ${pathname}`, { urlObj, minPermission: 'L1' }))) return;
      const id = decodeURIComponent(match[1]);
      const queueId = decodeURIComponent(match[2]);
      if (typeof h.removeQueuedMessage === 'function') {
        const result = await h.removeQueuedMessage(id, queueId);
        sendResult(res, result);
        return;
      }
      if (!this.sseBroker) {
        sendJson(res, 503, { ok: false, error: 'SSE_BROKER_UNAVAILABLE' });
        return;
      }
      const result = this.sseBroker.removeQueuedMessage(id, queueId);
      sendResult(res, result);
      return;
    }

    if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/queue\/([^/]+)\/steer$/))) {
      if (!this._requirePermission(res, 'L1')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, `${method} ${pathname}`, { urlObj, minPermission: 'L1' }))) return;
      const id = decodeURIComponent(match[1]);
      const queueId = decodeURIComponent(match[2]);
      await readJsonBody(req);
      if (typeof h.steerQueuedMessage === 'function') {
        const result = await h.steerQueuedMessage(id, queueId);
        sendResult(res, result);
        return;
      }
      if (!this.sseBroker || typeof this.sseBroker.steerQueuedMessage !== 'function') {
        sendJson(res, 503, { ok: false, error: 'SSE_BROKER_UNAVAILABLE' });
        return;
      }
      const result = await this.sseBroker.steerQueuedMessage(id, queueId);
      sendResult(res, result);
      return;
    }

    if (method === 'GET' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)$/))) {
      if (typeof h.getSessionDetail !== 'function') {
        sendJson(res, 503, { ok: false, error: 'SESSIONS_UNAVAILABLE' });
        return;
      }
      const id = decodeURIComponent(match[1]);
      const result = await h.getSessionDetail(id);
      if (!result) {
        sendJson(res, 404, { ok: false, error: 'SESSION_NOT_FOUND' });
        return;
      }
      sendResult(res, result);
      return;
    }

    if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/messages$/))) {
      if (!this._requirePermission(res, 'L1')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, `${method} ${pathname}`, { urlObj, minPermission: 'L1' }))) return;
      if (typeof h.sendMessage !== 'function') {
        sendJson(res, 503, { ok: false, error: 'SESSIONS_UNAVAILABLE' });
        return;
      }
      const id = decodeURIComponent(match[1]);
      const body = await readJsonBody(req);
      const hasText = typeof body.text === 'string' && body.text.trim().length > 0;
      const hasImages = Array.isArray(body.images) && body.images.length > 0;
      if (!hasText && !hasImages) {
        sendJson(res, 400, { ok: false, error: 'INVALID_MESSAGE_TEXT' });
        return;
      }
      const result = await h.sendMessage(id, body);
      sendResult(res, result);
      return;
    }

    if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/compact$/))) {
      if (!this._requirePermission(res, 'L1')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, '/api/v1/sessions/compact', { urlObj, minPermission: 'L1' }))) return;
      const id = decodeURIComponent(match[1]);
      const body = await readJsonBody(req);
      if (typeof h.compactSession === 'function') {
        const result = await h.compactSession(id, body);
        sendResult(res, result);
        return;
      }
      if (typeof h.sendMessage === 'function') {
        const result = await h.sendMessage(id, { text: '/compact', dispatchMode: 'queue' });
        sendResult(res, { ...(result && typeof result === 'object' ? result : { ok: true }), action: 'compact', sessionId: id, dispatched: true });
        return;
      }
      sendJson(res, 503, { ok: false, error: 'SESSIONS_UNAVAILABLE' });
      return;
    }

    if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/cancel$/))) {
      if (!this._requirePermission(res, 'L1')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, `${method} ${pathname}`, { urlObj, minPermission: 'L1' }))) return;
      if (typeof h.cancelSession !== 'function') {
        sendJson(res, 503, { ok: false, error: 'SESSIONS_UNAVAILABLE' });
        return;
      }
      const id = decodeURIComponent(match[1]);
      await readJsonBody(req);
      const result = await h.cancelSession(id);
      sendResult(res, result);
      return;
    }

    if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/steps\/(\d+)\/approve$/))) {
      if (!this._requirePermission(res, 'L1')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, `${method} ${pathname}`, { urlObj, minPermission: 'L1' }))) return;
      if (typeof h.approveStep !== 'function') {
        sendJson(res, 503, { ok: false, error: 'APPROVAL_UNAVAILABLE' });
        return;
      }
      const id = decodeURIComponent(match[1]);
      const seq = Number(match[2]);
      const body = await readJsonBody(req);
      const result = await h.approveStep(id, seq, body.decision, body.payload || body);
      sendResult(res, result);
      return;
    }

    if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/steps\/(\d+)\/answer$/))) {
      if (!this._requirePermission(res, 'L1')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, `${method} ${pathname}`, { urlObj, minPermission: 'L1' }))) return;
      if (typeof h.answerStep !== 'function') {
        sendJson(res, 503, { ok: false, error: 'ANSWER_UNAVAILABLE' });
        return;
      }
      const id = decodeURIComponent(match[1]);
      const seq = Number(match[2]);
      const body = await readJsonBody(req);
      const result = await h.answerStep(id, seq, body.answers, body);
      sendResult(res, result);
      return;
    }

    if (method === 'GET' && (pathname === '/api/v1/composer/presets' || pathname === '/api/v1/composer/state')) {
      if (typeof h.getComposerPresets === 'function') {
        const result = await h.getComposerPresets();
        sendResult(res, result);
        return;
      }
      sendJson(res, 200, {
        ok: true,
        available: false,
        settings: {
          showQuickBar: true,
          ghostSuggest: true,
          showPromptOptimizer: true
        },
        presets: [],
        quickPrompts: [],
        frequentPrompts: []
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/composer/optimize') {
      if (!this._requirePermission(res, 'L1')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, `${method} ${pathname}`, { urlObj, minPermission: 'L1' }))) return;
      if (typeof h.optimizePrompt !== 'function') {
        sendJson(res, 503, { ok: false, error: 'COMPOSER_UNAVAILABLE' });
        return;
      }
      const body = await readJsonBody(req);
      const result = await h.optimizePrompt(body.text || '', body);
      sendResult(res, result);
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/side-chat/completions') {
      if (!this._requirePermission(res, 'L1')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, `${method} ${pathname}`, { urlObj, minPermission: 'L1' }))) return;
      if (!this.sideChatService || typeof this.sideChatService.handleCompletionStream !== 'function') {
        sendJson(res, 503, { ok: false, error: 'SIDE_CHAT_UNAVAILABLE' });
        return;
      }
      const body = await readJsonBody(req);
      await this.sideChatService.handleCompletionStream(req, res, body);
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/side-chat/cancel') {
      if (!this._requirePermission(res, 'L1')) return;
      if (!this.sideChatService || typeof this.sideChatService.cancel !== 'function') {
        sendJson(res, 503, { ok: false, error: 'SIDE_CHAT_UNAVAILABLE' });
        return;
      }
      const body = await readJsonBody(req);
      const result = this.sideChatService.cancel(body.requestId);
      sendResult(res, result);
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/orchestrator/thinking') {
      if (!this._requirePermission(res, 'L1')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, `${method} ${pathname}`, { urlObj, minPermission: 'L1' }))) return;
      if (typeof h.updateOrchestratorThinking !== 'function') {
        sendJson(res, 503, { ok: false, error: 'ORCHESTRATOR_CONFIG_UNAVAILABLE' });
        return;
      }
      const body = await readJsonBody(req);
      const result = await h.updateOrchestratorThinking(body);
      sendResult(res, result);
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/git/diff') {
      if (!this.mobileWorkspace) {
        sendJson(res, 503, { ok: false, error: 'WORKSPACE_UNAVAILABLE' });
        return;
      }
      const root = urlObj.searchParams.get('root') || '';
      const relPath = urlObj.searchParams.get('path') || undefined;
      const result = await this.mobileWorkspace.getGitDiff({ root, path: relPath });
      sendResult(res, result);
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/git/worktrees') {
      if (!this.mobileWorkspace) {
        sendJson(res, 503, { ok: false, error: 'WORKSPACE_UNAVAILABLE' });
        return;
      }
      const root = urlObj.searchParams.get('root') || '';
      const refreshRaw = String(urlObj.searchParams.get('refresh') || '').trim().toLowerCase();
      const refresh = refreshRaw === 'true' || refreshRaw === '1';
      const result = await this.mobileWorkspace.listWorktrees({ root, refresh });
      if (result && result.ok) {
        const cur = Array.isArray(result.worktrees) ? result.worktrees.find((w) => w.isCurrent) : null;
        sendResult(res, { ...result, current: cur ? cur.path : '' });
        return;
      }
      sendResult(res, result);
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/git/stage') {
      if (!this._requirePermission(res, 'L2')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, pathname, { urlObj, minPermission: 'L2' }))) return;
      if (!this.mobileWorkspace) {
        sendJson(res, 503, { ok: false, error: 'WORKSPACE_UNAVAILABLE' });
        return;
      }
      const body = await readJsonBody(req);
      const result = await this.mobileWorkspace.gitStage({
        root: body.root,
        paths: body.paths,
        unstage: Boolean(body.unstage)
      });
      sendResult(res, result);
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/git/commit') {
      if (!this._requirePermission(res, 'L2')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, pathname, { urlObj, minPermission: 'L2' }))) return;
      if (!this.mobileWorkspace) {
        sendJson(res, 503, { ok: false, error: 'WORKSPACE_UNAVAILABLE' });
        return;
      }
      const body = await readJsonBody(req);
      const result = await this.mobileWorkspace.gitCommit({
        root: body.root,
        message: body.message
      });
      if (result && result.ok && result.commitSha && !result.hash) {
        result.hash = result.commitSha;
      }
      sendResult(res, result);
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/git/push') {
      if (!this._requirePermission(res, 'L2')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, pathname, { urlObj, minPermission: 'L2' }))) return;
      if (!this.mobileWorkspace) {
        sendJson(res, 503, { ok: false, error: 'WORKSPACE_UNAVAILABLE' });
        return;
      }
      const body = await readJsonBody(req);
      const result = await this.mobileWorkspace.gitPush({
        root: body.root,
        remote: body.remote,
        branch: body.branch
      });
      sendResult(res, result);
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/git/worktree') {
      if (!this._requirePermission(res, 'L2')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, pathname, { urlObj, minPermission: 'L2' }))) return;
      if (!this.mobileWorkspace) {
        sendJson(res, 503, { ok: false, error: 'WORKSPACE_UNAVAILABLE' });
        return;
      }
      const body = await readJsonBody(req);
      const rawAction = String(body.action || '').trim().toLowerCase();
      if (rawAction === 'switch') {
        const wtRes = await this.mobileWorkspace.listWorktrees({ root: body.root });
        if (!wtRes.ok) {
          sendResult(res, wtRes);
          return;
        }
        const matched = (wtRes.worktrees || []).find((w) => w.path === body.path);
        if (!matched) {
          sendJson(res, 404, { ok: false, error: 'WORKTREE_NOT_FOUND' });
          return;
        }
        sendJson(res, 200, { ok: true, action: 'switch', current: matched.path, worktrees: wtRes.worktrees });
        return;
      }
      const mappedAction = rawAction === 'create' ? 'add' : rawAction;
      const result = await this.mobileWorkspace.gitWorktree(req._confirmedExecParams || {
        root: body.root,
        action: mappedAction,
        path: body.path,
        branch: body.branch,
        createBranch: Boolean(body.createBranch)
      });
      sendResult(res, result);
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/fs/tree') {
      if (!this.mobileWorkspace) {
        sendJson(res, 503, { ok: false, error: 'WORKSPACE_UNAVAILABLE' });
        return;
      }
      const root = urlObj.searchParams.get('root') || '';
      const relPath = urlObj.searchParams.get('path') || '';
      const depthRaw = urlObj.searchParams.get('depth');
      const depth = depthRaw !== null ? Number(depthRaw) : 2;
      const result = await this.mobileWorkspace.listTree({
        root,
        path: relPath,
        depth: Number.isFinite(depth) ? depth : 2
      });
      if (result && result.ok) {
        sendResult(res, { ...result, entries: normalizeTreeEntries(result.entries) });
        return;
      }
      sendResult(res, result);
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/fs/read') {
      if (!this.mobileWorkspace) {
        sendJson(res, 503, { ok: false, error: 'WORKSPACE_UNAVAILABLE' });
        return;
      }
      const root = urlObj.searchParams.get('root') || '';
      const relPath = urlObj.searchParams.get('path') || '';
      const result = await this.mobileWorkspace.readFile({ root, path: relPath });
      sendResult(res, result);
      return;
    }

    if (method === 'PUT' && pathname === '/api/v1/fs/write') {
      if (!this._requirePermission(res, 'L2')) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, pathname, { urlObj, minPermission: 'L2' }))) return;
      if (!this.mobileWorkspace) {
        sendJson(res, 503, { ok: false, error: 'WORKSPACE_UNAVAILABLE' });
        return;
      }
      const body = await readJsonBody(req);
      const execTarget = req._confirmedExecParams || {
        root: body.root,
        path: body.path,
        content: body.content
      };
      const result = await this.mobileWorkspace.writeFile(execTarget);
      sendResult(res, result);
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/artifacts') {
      if (!this.mobileWorkspace) {
        sendJson(res, 503, { ok: false, error: 'WORKSPACE_UNAVAILABLE' });
        return;
      }
      const sessionId = urlObj.searchParams.get('sessionId') || '';
      const file = urlObj.searchParams.get('file') || '';
      if (file) {
        const resArt = await this.mobileWorkspace.readArtifact(sessionId, file, { binary: true });
        if (resArt && resArt.ok && Buffer.isBuffer(resArt.content)) {
          const isImg = String(resArt.mime || '').startsWith('image/');
          sendResult(res, {
            ...resArt,
            ...(isImg
              ? {
                  dataUrl: `data:${resArt.mime};base64,${resArt.content.toString('base64')}`,
                  content: undefined
                }
              : { content: resArt.content.toString('utf8') })
          });
          return;
        }
        sendResult(res, resArt);
        return;
      }
      const result = await this.mobileWorkspace.listArtifacts(sessionId);
      sendResult(res, result);
      return;
    }

    if (method === 'GET' && (match = pathname.match(/^\/api\/v1\/artifacts\/([^/]+)\/(.+)$/))) {
      if (!this.mobileWorkspace) {
        sendJson(res, 503, { ok: false, error: 'WORKSPACE_UNAVAILABLE' });
        return;
      }
      const sessionId = decodeURIComponent(match[1]);
      const name = decodeURIComponent(match[2]);
      const resArt = await this.mobileWorkspace.readArtifact(sessionId, name, { binary: true });
      if (resArt && resArt.ok && Buffer.isBuffer(resArt.content)) {
        const isImg = String(resArt.mime || '').startsWith('image/');
        sendResult(res, {
          ...resArt,
          ...(isImg
            ? {
                dataUrl: `data:${resArt.mime};base64,${resArt.content.toString('base64')}`,
                content: undefined
              }
            : { content: resArt.content.toString('utf8') })
        });
        return;
      }
      sendResult(res, resArt);
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/push/vapid-key') {
      if (!this.webPush) {
        sendJson(res, 503, { ok: false, error: 'PUSH_UNAVAILABLE' });
        return;
      }
      const publicKey = this.webPush.getPublicKey();
      const notifCfg = this.getNotificationConfig() || {};
      sendJson(res, 200, {
        ok: true,
        publicKey,
        vapidPublicKey: publicKey,
        enablePushNotifications: notifCfg.enablePushNotifications !== false,
        enableAppBadge: notifCfg.enableAppBadge !== false
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/push/status') {
      const notifCfg = this.getNotificationConfig() || {};
      sendJson(res, 200, {
        ok: true,
        available: Boolean(this.webPush),
        enablePushNotifications: notifCfg.enablePushNotifications !== false,
        enableAppBadge: notifCfg.enableAppBadge !== false,
        subscriptionsCount: this.webPush ? this.webPush.listSubscriptions().length : 0
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/push/subscribe') {
      if (!this._requirePermission(res, 'L1')) return;
      if (!this.webPush) {
        sendJson(res, 503, { ok: false, error: 'PUSH_UNAVAILABLE' });
        return;
      }
      const body = await readJsonBody(req);
      const sub = body.subscription && typeof body.subscription === 'object' ? body.subscription : body;
      const result = this.webPush.subscribe(sub, { clientId, channel });
      sendResult(res, result);
      return;
    }

    if (method === 'DELETE' && pathname === '/api/v1/push/subscribe') {
      if (!this._requirePermission(res, 'L1')) return;
      if (!this.webPush) {
        sendJson(res, 503, { ok: false, error: 'PUSH_UNAVAILABLE' });
        return;
      }
      const body = await readJsonBody(req);
      const endpoint = body.endpoint || urlObj.searchParams.get('endpoint') || '';
      const result = this.webPush.unsubscribe(endpoint);
      sendResult(res, result);
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/push/test') {
      if (!this._requirePermission(res, 'L1')) return;
      if (!this.webPush) {
        sendJson(res, 503, { ok: false, error: 'PUSH_UNAVAILABLE' });
        return;
      }
      await readJsonBody(req);
      const notifCfg = this.getNotificationConfig() || {};
      const result = await this.webPush.sendTestNotification({
        badgeEnabled: notifCfg.enableAppBadge !== false
      });
      sendResult(res, result);
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/pty/sessions') {
      if (!this._requirePermission(res, 'L2')) return;
      if (!this.ptyManager) {
        sendJson(res, 503, { ok: false, error: 'PTY_UNAVAILABLE' });
        return;
      }
      const runtime = typeof this.ptyManager.checkRuntime === 'function'
        ? await this.ptyManager.checkRuntime()
        : { available: true, reason: null };
      const cwdFilter = urlObj.searchParams.get('cwd') || '';
      const list = this.ptyManager.listSessions(cwdFilter ? { cwd: cwdFilter } : {}).map((s) => ({
        ...s,
        id: s.sessionId || s.id
      }));
      sendJson(res, 200, {
        ok: true,
        channel,
        confirmRequired: channel === 'cloudflare',
        runtimeAvailable: runtime.available !== false,
        ...(runtime.reason ? { unavailableReason: runtime.reason } : {}),
        sessions: list
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/quota/alerts/dismiss') {
      const body = await readJsonBody(req);
      const alertId = String(body?.id || body?.alertId || '').trim();
      if (!alertId) {
        sendJson(res, 400, { ok: false, error: 'ALERT_ID_REQUIRED' });
        return;
      }
      if (typeof h.dismissQuotaAlert === 'function') {
        const result = await h.dismissQuotaAlert({ alertId, req, channel, clientId, permissionLevel });
        sendResult(res, result);
        return;
      }
      sendJson(res, 503, { ok: false, error: 'QUOTA_SERVICE_UNAVAILABLE' });
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/tasks') {
      const sessionId = (urlObj.searchParams.get('sessionId') || '').trim();
      const project = (urlObj.searchParams.get('project') || '').trim();
      const filterOpts = {
        ...(sessionId ? { sessionId } : {}),
        ...(project ? { project } : {})
      };
      if (typeof h.listTasks === 'function') {
        const result = await h.listTasks({ permissionLevel, ...filterOpts });
        sendResult(res, result);
        return;
      }
      if (this.taskManager) {
        const result = await this.taskManager.listTasks(permissionLevel, filterOpts);
        sendResult(res, result);
        return;
      }
      sendJson(res, 200, {
        ok: true,
        runningCount: 0,
        totalRunningCount: 0,
        running: [],
        recent: [],
        filters: { projects: [], sessions: [] }
      });
      return;
    }

    if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/tasks\/([^/]+)\/stop$/))) {
      const taskId = decodeURIComponent(match[1]);
      const requiredTaskPerm = taskId.startsWith('pty:') ? 'L2' : 'L1';
      if (!this._requirePermission(res, requiredTaskPerm)) return;
      if (!(await this._requireCloudflareConfirm(req, res, channel, '/api/v1/tasks/stop', { urlObj, minPermission: requiredTaskPerm }))) return;
      await readJsonBody(req);
      const livePerm = this._resolvePermission();
      let result;
      if (typeof h.stopTask === 'function') {
        result = await h.stopTask(taskId, { permissionLevel: livePerm });
      } else if (this.taskManager) {
        result = await this.taskManager.stopTask(taskId, livePerm);
      } else {
        sendJson(res, 503, { ok: false, error: 'TASK_MANAGER_UNAVAILABLE' });
        return;
      }
      if (result?.ok && !result.alreadyFinished && this.sseBroker) {
        const listRes = typeof h.listTasks === 'function'
          ? await h.listTasks({ permissionLevel: livePerm }).catch(() => null)
          : (this.taskManager ? await this.taskManager.listTasks(livePerm).catch(() => null) : null);
        this.sseBroker.emit('task.updated', {
          runningCount: listRes?.runningCount ?? 0,
          task: result.task
        });
      }
      sendResult(res, result);
      return;
    }

    if (method === 'GET' && (match = pathname.match(/^\/api\/v1\/tasks\/([^/]+)$/))) {
      const taskId = decodeURIComponent(match[1]);
      if (typeof h.getTaskDetail === 'function') {
        const result = await h.getTaskDetail(taskId, { permissionLevel });
        sendResult(res, result);
        return;
      }
      if (this.taskManager) {
        const result = await this.taskManager.getTaskDetail(taskId, permissionLevel);
        sendResult(res, result);
        return;
      }
      sendJson(res, 404, { ok: false, error: 'TASK_NOT_FOUND' });
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/channels') {
      if (typeof h.getChannels === 'function') {
        const result = await h.getChannels({ req, channel });
        sendResult(res, result);
        return;
      }
      const bundle = this.getChannelEntries('', { req, channel }) || {};
      const hostHdr = String(req.headers?.host || '').trim();
      const isHttpsReq = channel === 'cloudflare' || String(req.headers?.['x-forwarded-proto'] || '').toLowerCase().includes('https') || Boolean(req.socket?.encrypted);
      const currentOrigin = hostHdr ? `${isHttpsReq ? 'https' : 'http'}://${hostHdr}` : (this.getLocalUrl() || '');
      sendJson(res, 200, {
        ok: true,
        currentChannel: channel,
        currentOrigin,
        tunnelMode: bundle.tunnelMode === 'named' ? 'named' : 'quick',
        tunnelState: 'stopped',
        entries: []
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/channels/switch-ticket') {
      const body = await readJsonBody(req);
      const draftText = typeof body?.draftText === 'string' ? body.draftText : '';
      if (Buffer.byteLength(draftText, 'utf8') > 32 * 1024) {
        sendJson(res, 413, { ok: false, error: 'DRAFT_TOO_LARGE' });
        return;
      }
      const now = Date.now();
      this._pruneExpiredSwitchTickets(now);
      while (this.switchTickets.size >= 32) {
        const oldestKey = this.switchTickets.keys().next().value;
        if (!oldestKey) break;
        this.switchTickets.delete(oldestKey);
      }
      const ticket = `st_${crypto.randomBytes(24).toString('hex')}`;
      const targetChannel = String(body?.targetChannel || '').trim().toLowerCase();
      if (targetChannel && !isChannelAllowed(targetChannel, this.getChannels())) {
        sendJson(res, 403, { ok: false, error: 'CHANNEL_DISABLED', channel: targetChannel });
        return;
      }
      this.switchTickets.set(ticket, {
        targetChannel,
        sourceChannel: channel,
        sourceDeviceId: String(req._deviceSession?.id || '').trim(),
        sourceSessionToken: String(req._deviceSession?.token || '').trim(),
        authGeneration: this.authGeneration,
        sessionId: typeof body?.sessionId === 'string' && body.sessionId.trim() ? body.sessionId.trim() : null,
        draftText,
        createdAt: now,
        expiresAt: now + 30000
      });
      sendJson(res, 200, { ok: true, ticket, expiresInMs: 30000 });
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/locale') {
      if (typeof h.getLocale === 'function') {
        const result = await h.getLocale();
        sendResult(res, result);
        return;
      }
      sendJson(res, 200, { ok: true, locale: 'en', supportedLocales: [] });
      return;
    }

    if (method === 'PUT' && pathname === '/api/v1/locale') {
      const body = await readJsonBody(req);
      if (typeof h.setLocale === 'function') {
        const result = await h.setLocale(body, { permissionLevel });
        sendResult(res, result);
        return;
      }
      sendJson(res, 503, { ok: false, error: 'LOCALE_UNAVAILABLE' });
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/diagnostics') {
      if (typeof h.getDiagnostics === 'function') {
        const result = await h.getDiagnostics({ req, channel, permissionLevel });
        sendResult(res, result);
        return;
      }
      sendJson(res, 200, {
        ok: true,
        mode: 'readonly-safe',
        hostControlAvailable: false,
        checkedAt: Date.now(),
        summary: { okCount: 0, warnCount: 0, failCount: 0 },
        checks: []
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/commands') {
      if (typeof h.listCommands === 'function') {
        const result = await h.listCommands({ permissionLevel });
        sendResult(res, result);
        return;
      }
      sendJson(res, 200, { ok: true, commands: [] });
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/commands/run') {
      const body = await readJsonBody(req);
      if (typeof h.runCommand === 'function') {
        const result = await h.runCommand(body, {
          permissionLevel,
          channel,
          requirePermission: (minLevel) => isPermissionAtLeast(permissionLevel, minLevel)
        });
        sendResult(res, result);
        return;
      }
      sendJson(res, 403, { ok: false, error: 'COMMAND_FORBIDDEN_ON_MOBILE' });
      return;
    }

    sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
  }

  async stop() {
    if (this.maintenanceTimer) {
      clearInterval(this.maintenanceTimer);
      this.maintenanceTimer = null;
    }
    if (this.sessionPruneTimer) {
      clearInterval(this.sessionPruneTimer);
      this.sessionPruneTimer = null;
    }
    this._terminateAllDeviceConnections();
    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    this.port = null;
    try { srv.closeIdleConnections?.(); } catch {}
    try { srv.closeAllConnections?.(); } catch {}
    for (const sock of this.sockets) {
      try { sock.destroy(); } catch {}
    }
    this.sockets.clear();
    await /** @type {Promise<void>} */ (new Promise((resolve) => srv.close(() => resolve())));
  }
}

module.exports = {
  PING_GIF_BUFFER,
  SECURITY_HEADERS,
  detectClientPlatform,
  stripPairingSecrets,
  MobileRemoteServer,
  buildMobileHtml: generatePwaHtml
};
