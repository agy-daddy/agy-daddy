// @ts-check
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const url = require('node:url');
const zlib = require('node:zlib');

const { normalizeInputRoot, isForbiddenSystemRoot } = require('./workspace-service');
const { resolveWorkspaceOrg } = require('./session-org-bridge');
const { normalizeDispatchMode, readAppSendPreferences } = require('./harness-adapter');

const workspaceOrg = resolveWorkspaceOrg(null);
const {
  DEFAULT_CONFIRM_TTL_MS,
  LOOPBACK_BIND_HOST,
  SESSION_CONFIRM_ACTION,
  SESSION_CONFIRM_TTL_MS,
  assertBindableHost,
  buildChannelEndpoints,
  buildChannelUrls,
  classifyRequestChannel,
  createConfirmToken,
  isChannelAllowed,
  isPermissionAtLeast,
  isTrustedProxyRequest,
  normalizeBindHostMode,
  normalizeChannelConfig,
  normalizePermissionLevel,
  normalizeTunnelHostname,
  resolveBindHost,
  resolvePrimaryChannel,
  verifyConfirmToken
} = require('./channel-config');

const ALLOWED_LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1']);
const WRITE_METHODS = new Set(['POST', 'PUT', 'DELETE', 'PATCH']);
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const DEFAULT_MAX_BODY_BYTES = 4 * 1024 * 1024;
const DEFAULT_RING_BUFFER_SIZE = 200;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 15000;
const DEFAULT_IDLE_DELTA_POLL_INTERVAL_MS = 400;
const DEFAULT_ACTIVE_DELTA_POLL_INTERVAL_MS = 200;
const DEFAULT_FOCUSED_DELTA_POLL_INTERVAL_MS = 50;
const DEFAULT_BURST_WINDOW_MS = 2500;
const DEFAULT_MAX_POLL_BACKOFF_MS = 5000;
const DEFAULT_MAX_ACTIVE_POLL_SESSIONS = 8;
const SWITCH_TICKET_TTL_MS = 60 * 1000;
const SWITCH_TICKET_MAX_SIZE = 64;
const AUTH_RATE_LIMIT_MAX_FAILS = 15;
const AUTH_RATE_LIMIT_WINDOW_MS = 60 * 1000;

const SECURITY_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-src 'self' blob: data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
});

function isSafeHostHeader(host) {
  return Boolean(host) && (/^[A-Za-z0-9.-]+(?::\d{1,5})?$/.test(host) || /^\[[0-9a-fA-F:]+\](?::\d{1,5})?$/.test(host));
}

const PING_CORS_HEADERS = Object.freeze({
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Accept',
  'Access-Control-Allow-Private-Network': 'true',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'Cache-Control': 'no-store'
});

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8'
});

function normalizeConnectHost(host) {
  const clean = String(host || LOOPBACK_BIND_HOST).trim().toLowerCase();
  if (clean === '0.0.0.0' || clean === '::' || clean === '*') return LOOPBACK_BIND_HOST;
  return clean || LOOPBACK_BIND_HOST;
}

function safeTokenEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function parseCookies(cookieHeader) {
  const out = Object.create(null);
  const raw = String(cookieHeader || '');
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

function parseCookieValues(cookieHeader, targetName) {
  const values = [];
  const raw = String(cookieHeader || '');
  if (!raw || !targetName) return values;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    if (key !== targetName) continue;
    const val = part.slice(idx + 1).trim();
    try {
      values.push(decodeURIComponent(val));
    } catch {
      values.push(val);
    }
  }
  return values;
}

function parseHostHeader(raw, defaultPort) {
  const text = String(raw || '').trim();
  if (!text) return null;
  try {
    const parsed = new URL(`http://${text}`);
    return {
      hostname: parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase(),
      port: Number(parsed.port) || Number(defaultPort) || 0
    };
  } catch {
    return null;
  }
}

/**
 * Same-origin rule for the write CSRF gate. Loopback keeps the historical
 * loopback-origin rule; every other channel must match the request Host
 * header exactly, which is what LAN IPs, `*.ts.net` and tunnel hostnames all
 * satisfy in a browser.
 */
function isLoopbackSameOrigin(originHeader, serverPort, reqHostHeader, channel = 'loopback') {
  if (!originHeader) return true;
  let parsed;
  try {
    parsed = new URL(String(originHeader));
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!hostname) return false;
  const schemeDefaultPort = parsed.protocol === 'https:' ? 443 : 80;
  const originPort = Number(parsed.port) || schemeDefaultPort;
  const hostHeader = parseHostHeader(reqHostHeader, schemeDefaultPort);
  if (hostHeader && hostHeader.hostname === hostname && hostHeader.port === originPort) {
    return true;
  }
  if (channel !== 'loopback') return false;
  if (parsed.protocol !== 'http:') return false;
  if (!ALLOWED_LOOPBACK_HOSTS.has(hostname) && hostname !== 'localhost') return false;
  const expectedPort = Number(serverPort) || 0;
  if (expectedPort && originPort !== expectedPort) return false;
  return true;
}

function safeDecodeURIComponent(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return String(raw || '');
  }
}

function classifyDeleteRpcError(err) {
  const raw = `${err?.code || ''} ${err?.message || ''}`.trim();
  let reasonCode = 'RPC_ERROR';
  if (/RPC_UNAVAILABLE|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|socket hang up|fetch failed|not connected|no hub|HARNESS_ADAPTER_UNAVAILABLE/i.test(raw)) {
    reasonCode = 'RPC_OFFLINE';
  } else if (/RPC_METHOD_BLOCKED|RPC_PERMISSION_DENIED|UNIMPLEMENTED|404|501|not supported/i.test(raw)) {
    reasonCode = 'RPC_UNSUPPORTED';
  }
  return {
    reasonCode,
    message: err?.message || 'Host session delete unavailable'
  };
}

function isSessionNotFoundError(errOrRes) {
  if (!errOrRes || typeof errOrRes !== 'object') return false;
  const code = String(errOrRes.code || errOrRes.error || '').trim().toUpperCase();
  const statusCode = Number(errOrRes.statusCode ?? errOrRes.status ?? 0);
  const message = String(errOrRes.message || errOrRes.error || '');
  if (code === 'SESSION_NOT_FOUND') return true;
  if (/unknown service|unknown method|unimplemented|not found.*method|method.*not allowed|rpc_method_blocked/i.test(message)) {
    return false;
  }
  if (/conversation not found|trajectory not found|cascade not found|session not found|no such conversation|does not exist/i.test(message)) {
    return true;
  }
  if (statusCode === 404) {
    return true;
  }
  return false;
}

/**
 * Required permission tier per route for non-loopback channels.
 *   L0 read-only · L1 chat/session lifecycle · L2 workspace + host admin
 */
function requiredPermissionFor(method, pathname) {
  if (
    pathname === '/api/v1/workspace/browse'
    || pathname === '/api/v1/workspace/remote-preflight'
    || pathname === '/api/v1/workspace/github-repos'
    || /^\/api\/v1\/projects\/remote-jobs(?:\/[^/]+(?:\/cancel)?)?$/.test(pathname)
  ) {
    return 'L2';
  }
  if (/^\/api\/v1\/terminal\/sessions\/[^/]+\/stream$/.test(pathname)) {
    return 'L2';
  }
  const taskDetailMatch = pathname.match(/^\/api\/v1\/tasks\/([^/]+)$/);
  if (taskDetailMatch) {
    const taskId = safeDecodeURIComponent(taskDetailMatch[1]);
    if (taskId.startsWith('pty:')) return 'L2';
  }
  if (READ_METHODS.has(method)) return 'L0';
  if (pathname === '/api/v1/web/switch-ticket' || pathname === '/api/v1/web/auth') return 'L0';
  if (pathname === '/api/v1/pet/interact') return 'L0';
  if (pathname.startsWith('/api/v1/pet/themes')) return 'L1';
  if (pathname === '/api/v1/confirm') return 'L1';
  if (/^\/api\/v1\/approvals\/[^/]+\/resolve$/.test(pathname)) return 'L2';
  if (method === 'DELETE' && /^\/api\/v1\/sessions\/[^/]+$/.test(pathname)) return 'L2';
  if (pathname.startsWith('/api/v1/sessions') || pathname.startsWith('/api/sessions/')) return 'L1';
  if (pathname.startsWith('/api/v1/project-groups')) return 'L1';
  if (method === 'PATCH' && /^\/api\/v1\/projects\/[^/]+$/.test(pathname)) return 'L1';
  if (pathname.startsWith('/api/v1/composer')) return 'L1';
  if (pathname.startsWith('/api/v1/side-chat')) return 'L1';
  const taskStopMatch = pathname.match(/^\/api\/v1\/tasks\/([^/]+)\/stop$/);
  if (taskStopMatch) {
    const taskId = safeDecodeURIComponent(taskStopMatch[1]);
    return taskId.startsWith('pty:') ? 'L2' : 'L1';
  }
  return 'L2';
}

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function extractPatch(body) {
  if (!isPlainObject(body)) return null;
  if ('patch' in body) {
    return isPlainObject(body.patch) ? body.patch : null;
  }
  if ('values' in body) {
    return isPlainObject(body.values) ? body.values : null;
  }
  return body;
}

function readJsonBody(req, maxBytes = DEFAULT_MAX_BODY_BYTES) {
  const contentLen = Number(req.headers['content-length'] || 0);
  if (Number.isFinite(contentLen) && contentLen > maxBytes) {
    return Promise.reject(Object.assign(new Error('PAYLOAD_TOO_LARGE'), { statusCode: 413, code: 'PAYLOAD_TOO_LARGE' }));
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        chunks.length = 0;
        reject(Object.assign(new Error('PAYLOAD_TOO_LARGE'), { statusCode: 413, code: 'PAYLOAD_TOO_LARGE' }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!isPlainObject(parsed)) {
          reject(Object.assign(new Error('INVALID_JSON'), { statusCode: 400, code: 'INVALID_JSON' }));
          return;
        }
        resolve(parsed);
      } catch {
        reject(Object.assign(new Error('INVALID_JSON'), { statusCode: 400, code: 'INVALID_JSON' }));
      }
    });
    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
}

const COMPRESSIBLE_STATIC_EXTS = new Set([
  '.html', '.js', '.mjs', '.css', '.json', '.svg', '.txt', '.map'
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

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  if (res.writableEnded) return;
  const rawBuf = Buffer.from(JSON.stringify(payload), 'utf8');
  /** @type {Record<string, any>} */
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    ...SECURITY_HEADERS,
    ...extraHeaders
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

function sendActionResult(res, result, defaultOkStatus = 200) {
  if (result && result.ok === false) {
    const status = Number.isInteger(result.statusCode) ? result.statusCode : 400;
    const body = { ...result };
    delete body.statusCode;
    sendJson(res, status, body);
    return;
  }
  const status = result && Number.isInteger(result.statusCode) ? result.statusCode : defaultOkStatus;
  if (isPlainObject(result)) {
    const body = { ...result };
    delete body.statusCode;
    sendJson(res, status, body);
    return;
  }
  sendJson(res, status, { ok: true, data: result });
}

/** @param {{ id?: any, event: any, data: any }} frame */
function formatSseFrame({ id, event, data }) {
  const lines = [];
  if (id !== undefined && id !== null) lines.push(`id: ${id}`);
  if (event) lines.push(`event: ${event}`);
  lines.push(`data: ${JSON.stringify(data === undefined ? null : data)}`);
  return `${lines.join('\n')}\n\n`;
}

/**
 * Multi-channel HTTP + SSE gateway server for agy-daddy-plugin-web.
 *
 * Channels: loopback (default), lan, tailscale, bonjour, cloudflare.
 * Loopback keeps the historical full read/write behaviour; every other
 * channel is gated by a permission tier (L0 read-only / L1 chat / L2 full).
 */
class WebServer {
  constructor(options = {}) {
    this.channels = normalizeChannelConfig(options.channels);
    this.getChannels = typeof options.getChannels === 'function' ? options.getChannels : null;
    this.bindHostMode = normalizeBindHostMode(options.bindHostMode);
    const initialHost = options.host === undefined || options.host === null
      ? resolveBindHost({ channels: this.channels, mode: this.bindHostMode })
      : String(options.host).trim();
    this.host = assertBindableHost(initialHost, this.channels, this.bindHostMode);
    this.requestedPort = Number.isInteger(options.port) ? options.port : 18767;
    this.pairingToken = typeof options.pairingToken === 'string' && options.pairingToken
      ? options.pairingToken
      : crypto.randomBytes(32).toString('hex');
    const sharedInitSecret = typeof options.sessionSecret === 'string' && options.sessionSecret
      ? options.sessionSecret
      : '';
    this.loopbackSessionSecret = typeof options.loopbackSessionSecret === 'string' && options.loopbackSessionSecret
      ? options.loopbackSessionSecret
      : (sharedInitSecret || crypto.randomBytes(32).toString('hex'));
    this.remoteSessionSecret = typeof options.remoteSessionSecret === 'string' && options.remoteSessionSecret
      ? options.remoteSessionSecret
      : (sharedInitSecret || crypto.randomBytes(32).toString('hex'));
    this.sessionSecret = this.remoteSessionSecret;
    this.permissionLevel = normalizePermissionLevel(
      options.permissionLevel === undefined ? 'L0' : options.permissionLevel
    );
    this.getPermissionLevel = typeof options.getPermissionLevel === 'function'
      ? options.getPermissionLevel
      : null;
    this.confirmSecret = typeof options.confirmSecret === 'string' && options.confirmSecret
      ? options.confirmSecret
      : this.remoteSessionSecret;
    this.proxySecret = typeof options.proxySecret === 'string' ? options.proxySecret : '';
    this.authEpoch = Number.isInteger(options.authEpoch) ? options.authEpoch : 1;
    this.tokenSource = options.tokenSource === 'remote' ? 'remote' : 'local';
    this.tunnelHostname = normalizeTunnelHostname(options.tunnelHostname);
    this.getTunnelHostname = typeof options.getTunnelHostname === 'function'
      ? options.getTunnelHostname
      : null;
    this.cloudflareMountPath = options.cloudflareMountPath === '/pc' ? '/pc' : '';
    this.getCloudflareMountPath = typeof options.getCloudflareMountPath === 'function'
      ? options.getCloudflareMountPath
      : null;
    this.cloudflareState = options.cloudflareState && typeof options.cloudflareState === 'object'
      ? { ...options.cloudflareState }
      : null;
    this.getCloudflareState = typeof options.getCloudflareState === 'function'
      ? options.getCloudflareState
      : null;
    this.enableNotifications = Boolean(options.enableNotifications);
    this.getEnableNotifications = typeof options.getEnableNotifications === 'function'
      ? options.getEnableNotifications
      : null;
    // Test seam: production always classifies from the socket + headers.
    this.resolveChannel = typeof options.resolveChannel === 'function' ? options.resolveChannel : null;
    this.harnessAdapter = options.harnessAdapter || null;
    this.workspaceService = options.workspaceService || null;
    this.workspaceBrowser = options.workspaceBrowser || null;
    this.remoteProvisioner = options.remoteProvisioner || null;
    this.workspaceMetaStore = options.workspaceMetaStore || null;
    this.sessionOrgBridge = options.sessionOrgBridge || null;
    this.worktreeDiscovery = options.worktreeDiscovery || null;
    this.refreshSessionRoots = typeof options.refreshSessionRoots === 'function'
      ? options.refreshSessionRoots
      : null;
    this.onReadStateChanged = typeof options.onReadStateChanged === 'function'
      ? options.onReadStateChanged
      : null;
    this.onSessionRenamed = typeof options.onSessionRenamed === 'function'
      ? options.onSessionRenamed
      : null;
    this.hostProxy = options.hostProxy || null;
    this.approvalsClient = options.approvalsClient || null;
    this.worktreeSessionsClient = options.worktreeSessionsClient || null;
    this.ptyManager = options.ptyManager || null;
    this.sideChatService = options.sideChatService || null;
    this.taskManager = options.taskManager || null;
    this.getHealthOverride = typeof options.getHealth === 'function' ? options.getHealth : null;
    this.getAppSendPreferences = typeof options.getAppSendPreferences === 'function'
      ? options.getAppSendPreferences
      : () => readAppSendPreferences();
    this.pluginVersion = String(options.pluginVersion || '1.0.0');
    this.staticDir = options.staticDir ? path.resolve(options.staticDir) : '';
    this.maxBodyBytes = Number(options.maxBodyBytes) > 0 ? Number(options.maxBodyBytes) : DEFAULT_MAX_BODY_BYTES;
    this.ringBufferSize = Number.isInteger(options.ringBufferSize) && options.ringBufferSize > 0
      ? options.ringBufferSize
      : DEFAULT_RING_BUFFER_SIZE;
    this.heartbeatIntervalMs = Number(options.heartbeatIntervalMs) > 0
      ? Number(options.heartbeatIntervalMs)
      : DEFAULT_HEARTBEAT_INTERVAL_MS;
    const disablePolling = options.deltaPollIntervalMs === 0 || options.deltaPollIntervalMs === false;
    if (disablePolling) {
      this.deltaPollIntervalMs = 0;
      this.idleDeltaPollIntervalMs = 0;
      this.activeDeltaPollIntervalMs = 0;
      this.focusedDeltaPollIntervalMs = 0;
    } else {
      let baseIdleMs = DEFAULT_IDLE_DELTA_POLL_INTERVAL_MS;
      if (options.idleDeltaPollIntervalMs !== undefined) {
        const parsedIdle = options.idleDeltaPollIntervalMs === false ? 0 : Number(options.idleDeltaPollIntervalMs);
        baseIdleMs = Number.isFinite(parsedIdle) && parsedIdle > 0 ? parsedIdle : 0;
      } else if (options.deltaPollIntervalMs !== undefined) {
        const parsedDelta = Number(options.deltaPollIntervalMs);
        baseIdleMs = Number.isFinite(parsedDelta) && parsedDelta > 0 ? parsedDelta : 0;
      }

      this.idleDeltaPollIntervalMs = baseIdleMs;
      this.deltaPollIntervalMs = baseIdleMs;

      if (baseIdleMs <= 0) {
        this.activeDeltaPollIntervalMs = 0;
      } else if (options.activeDeltaPollIntervalMs !== undefined) {
        const parsedActive = Number(options.activeDeltaPollIntervalMs);
        const activeVal = Number.isFinite(parsedActive) && parsedActive > 0
          ? parsedActive
          : DEFAULT_ACTIVE_DELTA_POLL_INTERVAL_MS;
        this.activeDeltaPollIntervalMs = Math.min(baseIdleMs, activeVal);
      } else {
        this.activeDeltaPollIntervalMs = Math.min(baseIdleMs, DEFAULT_ACTIVE_DELTA_POLL_INTERVAL_MS);
      }

      if (this.activeDeltaPollIntervalMs <= 0) {
        this.focusedDeltaPollIntervalMs = 0;
      } else if (options.focusedDeltaPollIntervalMs !== undefined) {
        const parsedFocused = Number(options.focusedDeltaPollIntervalMs);
        const focusedVal = Number.isFinite(parsedFocused) && parsedFocused > 0
          ? parsedFocused
          : DEFAULT_FOCUSED_DELTA_POLL_INTERVAL_MS;
        this.focusedDeltaPollIntervalMs = Math.min(this.activeDeltaPollIntervalMs, focusedVal);
      } else {
        this.focusedDeltaPollIntervalMs = Math.min(
          this.activeDeltaPollIntervalMs,
          DEFAULT_FOCUSED_DELTA_POLL_INTERVAL_MS
        );
      }
    }

    const parsedBurst = options.burstWindowMs === undefined ? DEFAULT_BURST_WINDOW_MS : Number(options.burstWindowMs);
    this.burstWindowMs = Number.isFinite(parsedBurst) && parsedBurst >= 0 ? parsedBurst : DEFAULT_BURST_WINDOW_MS;
    const parsedMaxBackoff = options.maxPollBackoffMs === undefined
      ? DEFAULT_MAX_POLL_BACKOFF_MS
      : Number(options.maxPollBackoffMs);
    this.maxPollBackoffMs = Number.isFinite(parsedMaxBackoff) && parsedMaxBackoff > 0
      ? parsedMaxBackoff
      : DEFAULT_MAX_POLL_BACKOFF_MS;
    const parsedMaxActiveSessions = options.maxActivePollSessions === undefined
      ? DEFAULT_MAX_ACTIVE_POLL_SESSIONS
      : Number(options.maxActivePollSessions);
    this.maxActivePollSessions = Number.isInteger(parsedMaxActiveSessions) && parsedMaxActiveSessions >= 0
      ? parsedMaxActiveSessions
      : DEFAULT_MAX_ACTIVE_POLL_SESSIONS;
    this.sessionDetailTimeoutMs = Number.isFinite(Number(options.sessionDetailTimeoutMs)) && Number(options.sessionDetailTimeoutMs) > 0
      ? Number(options.sessionDetailTimeoutMs)
      : 15000;

    this.server = null;
    this.port = null;
    this._sockets = new Set();
    this._sseClients = new Set();
    this._sessionPollers = new Map();
    this._inFlightSessionPolls = new Map();
    this._pollerFocusSeq = 0;
    this._sessionQueues = new Map();
    this._queueDispatching = new Set();
    this._ringBuffer = [];
    this._nextEventId = 0;
    this._switchTickets = new Map();
    this._authRateLimit = new Map();
    this.pinConfig = options.pinConfig && typeof options.pinConfig === 'object'
      ? {
          enabled: Boolean(options.pinConfig.enabled && options.pinConfig.pinHash && options.pinConfig.pinSalt),
          pinSalt: String(options.pinConfig.pinSalt || ''),
          pinHash: String(options.pinConfig.pinHash || ''),
          pinEpoch: Number(options.pinConfig.pinEpoch || 0)
        }
      : { enabled: false, pinSalt: '', pinHash: '', pinEpoch: 0 };
    this.getPinConfig = typeof options.getPinConfig === 'function' ? options.getPinConfig : null;
    this._pinSessions = new Map();
    this._pinRateLimits = new Map();
  }

  _resolveChannels() {
    return this.getChannels ? normalizeChannelConfig(this.getChannels()) : this.channels;
  }

  _resolvePermissionLevel() {
    return normalizePermissionLevel(
      this.getPermissionLevel ? this.getPermissionLevel() : this.permissionLevel
    );
  }

  _resolveTunnelHostname() {
    return normalizeTunnelHostname(
      this.getTunnelHostname ? this.getTunnelHostname() : this.tunnelHostname
    );
  }

  _resolveCloudflareMountPath() {
    const raw = this.getCloudflareMountPath ? this.getCloudflareMountPath() : this.cloudflareMountPath;
    return raw === '/pc' ? '/pc' : '';
  }

  _resolveCloudflareState() {
    if (this.getCloudflareState) {
      return this.getCloudflareState();
    }
    if (this.cloudflareState) {
      return { ...this.cloudflareState };
    }
    const channels = this._resolveChannels();
    const tunnelHostname = this._resolveTunnelHostname();
    if (!channels.cloudflare) {
      return {
        mode: 'disabled',
        tunnelMode: null,
        publicOrigin: '',
        mountPath: this._resolveCloudflareMountPath() || '/',
        reasonCode: 'CHANNEL_DISABLED',
        tokenSource: this.tokenSource
      };
    }
    if (tunnelHostname) {
      return {
        mode: 'legacy_standalone',
        tunnelMode: 'named',
        publicOrigin: tunnelHostname,
        mountPath: this._resolveCloudflareMountPath() || '/',
        reasonCode: 'LEGACY_HOSTNAME',
        tokenSource: this.tokenSource
      };
    }
    return {
      mode: 'remote_unavailable',
      tunnelMode: null,
      publicOrigin: '',
      mountPath: '/',
      reasonCode: 'REMOTE_PLUGIN_OFFLINE',
      tokenSource: this.tokenSource
    };
  }

  _resolveEnableNotifications() {
    return Boolean(this.getEnableNotifications ? this.getEnableNotifications() : this.enableNotifications);
  }

  /** @param {Record<string, any>} [opts] */
  updateNotificationConfig({ enableNotifications } = {}) {
    if (enableNotifications !== undefined) {
      this.enableNotifications = Boolean(enableNotifications);
    }
  }

  /** @param {Record<string, any>} [opts] */
  setAuthMaterial({ pairingToken, confirmSecret, proxySecret, authEpoch, tokenSource, pinConfig, rotateRemoteSession } = {}) {
    if (typeof pairingToken === 'string' && pairingToken) {
      this.pairingToken = pairingToken;
    }
    if (typeof confirmSecret === 'string' && confirmSecret) {
      this.confirmSecret = confirmSecret;
    }
    if (typeof proxySecret === 'string') {
      this.proxySecret = proxySecret;
    }
    if (Number.isInteger(authEpoch)) {
      this.authEpoch = authEpoch;
    }
    if (tokenSource === 'remote' || tokenSource === 'local') {
      this.tokenSource = tokenSource;
    }
    if (pinConfig && typeof pinConfig === 'object') {
      const prev = this.pinConfig || { enabled: false, pinSalt: '', pinHash: '', pinEpoch: 0 };
      const next = {
        enabled: Boolean(pinConfig.enabled && pinConfig.pinHash && pinConfig.pinSalt),
        pinSalt: String(pinConfig.pinSalt || ''),
        pinHash: String(pinConfig.pinHash || ''),
        pinEpoch: Number(pinConfig.pinEpoch || 0)
      };
      const pinChanged = prev.enabled !== next.enabled
        || prev.pinHash !== next.pinHash
        || prev.pinEpoch !== next.pinEpoch;
      this.pinConfig = next;
      if (pinChanged) {
        this.clearPinSessions();
        if (next.enabled) {
          for (const client of Array.from(this._sseClients)) {
            client.close();
          }
        }
      }
    }
    if (rotateRemoteSession) {
      this.remoteSessionSecret = crypto.randomBytes(32).toString('hex');
      this.sessionSecret = this.remoteSessionSecret;
      this._switchTickets.clear();
      for (const client of Array.from(this._sseClients)) {
        if (client.channel && client.channel !== 'loopback') {
          client.close();
        }
      }
    }
  }

  clearPinSessions() {
    this._pinSessions.clear();
  }

  _getCurrentPinConfig() {
    const raw = (this.getPinConfig ? this.getPinConfig() : this.pinConfig) || {};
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

  _extractPinSessionCandidates(req, urlObj) {
    const candidates = [];
    const headerVal = req.headers?.['x-agy-pin-session'];
    if (typeof headerVal === 'string' && headerVal.trim()) {
      candidates.push(headerVal.trim());
    }
    const queryVal = String(urlObj?.searchParams?.get('pin_session') || '').trim();
    if (queryVal) {
      candidates.push(queryVal);
    }
    for (const cookieVal of parseCookieValues(req.headers?.cookie, 'agy_web_pin_sid')) {
      if (cookieVal && cookieVal.trim()) {
        candidates.push(cookieVal.trim());
      }
    }
    return candidates;
  }

  _isPinSessionValid(req, urlObj, now = Date.now()) {
    const cfg = this._getCurrentPinConfig();
    if (!cfg.enabled) return true;
    const candidates = this._extractPinSessionCandidates(req, urlObj);
    if (candidates.length === 0) return false;
    const idleTtlMs = 24 * 60 * 60 * 1000;
    for (const tok of candidates) {
      const entry = this._pinSessions.get(tok);
      if (!entry) continue;
      if (entry.pinEpoch !== cfg.pinEpoch || now - entry.lastUsedAt > idleTtlMs) {
        this._pinSessions.delete(tok);
        continue;
      }
      entry.lastUsedAt = now;
      return true;
    }
    return false;
  }

  _getPinClientIp(req) {
    return String(req.socket?.remoteAddress || 'local');
  }

  _getPinLockStatus(req, now = Date.now()) {
    const ip = this._getPinClientIp(req);
    const prev = this._pinRateLimits.get(ip);
    if (!prev) return { locked: false, lockedUntilMs: null, retryAfterSec: 0, remainingAttempts: 5 };
    if (prev.lockedUntil && now < prev.lockedUntil) {
      const retryAfterSec = Math.max(1, Math.ceil((prev.lockedUntil - now) / 1000));
      return { locked: true, lockedUntilMs: prev.lockedUntil, retryAfterSec, remainingAttempts: 0 };
    }
    if (now >= prev.resetAt) {
      this._pinRateLimits.delete(ip);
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
    const ip = this._getPinClientIp(req);
    const windowMs = 60 * 1000;
    const maxAttempts = 5;
    const prev = this._pinRateLimits.get(ip);
    if (!prev || now >= prev.resetAt) {
      const entry = { count: 1, resetAt: now + windowMs, lockedUntil: 0 };
      this._pinRateLimits.set(ip, entry);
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

  _buildPinSessionCookie(pinSessionToken, channel, proxyPrefix = '') {
    const secure = channel === 'cloudflare' ? '; Secure' : '';
    const cookiePath = proxyPrefix === '/pc' ? '/pc' : '/';
    return `agy_web_pin_sid=${encodeURIComponent(pinSessionToken)}; HttpOnly; SameSite=Strict${secure}; Path=${cookiePath}; Max-Age=86400`;
  }

  /**
   * Apply a live access-policy change. Returns true when the listen address
   * must be rebound (channel or bind-host change).
   */
  /** @param {Record<string, any>} [opts] */
  updateAccessConfig({ channels, bindHostMode, permissionLevel, tunnelHostname } = {}) {
    const nextChannels = channels === undefined ? this.channels : normalizeChannelConfig(channels);
    const nextMode = bindHostMode === undefined ? this.bindHostMode : normalizeBindHostMode(bindHostMode);
    const rebind = JSON.stringify(nextChannels) !== JSON.stringify(this.channels)
      || nextMode !== this.bindHostMode;

    // Validate the whole policy before committing, so a rejected change cannot
    // leave channels and the listen address out of sync.
    const nextHost = rebind
      ? assertBindableHost(
        resolveBindHost({ channels: nextChannels, mode: nextMode }),
        nextChannels,
        nextMode
      )
      : this.host;

    this.channels = nextChannels;
    this.bindHostMode = nextMode;
    this.host = nextHost;
    if (permissionLevel !== undefined) {
      this.permissionLevel = normalizePermissionLevel(permissionLevel);
    }
    if (tunnelHostname !== undefined) {
      this.tunnelHostname = normalizeTunnelHostname(tunnelHostname);
    }
    return { rebind, host: this.host };
  }

  getLocalUrl() {
    if (!this.port) return '';
    const connectHost = normalizeConnectHost(this.host);
    const formattedHost = connectHost === '::1' ? '[::1]' : connectHost;
    return `http://${formattedHost}:${this.port}`;
  }

  getPairingUrl() {
    const base = this.getLocalUrl();
    const localPairingUrl = base ? `${base}/?token=${encodeURIComponent(this.pairingToken)}` : '';
    const { primaryUrl } = resolvePrimaryChannel(
      this.getChannelUrls({ includeToken: true }),
      this._resolveChannels()
    );
    return primaryUrl || localPairingUrl;
  }

  getChannelUrls({ includeToken = true } = {}) {
    return buildChannelUrls({
      port: this.port,
      token: this.pairingToken,
      includeToken,
      channels: this._resolveChannels(),
      connectHost: normalizeConnectHost(this.host),
      hostName: os.hostname(),
      tunnelHostname: this._resolveTunnelHostname(),
      cloudflareMountPath: this._resolveCloudflareMountPath()
    });
  }

  getChannelEndpoints() {
    return buildChannelEndpoints({
      port: this.port,
      channels: this._resolveChannels(),
      connectHost: normalizeConnectHost(this.host),
      hostName: os.hostname(),
      tunnelHostname: this._resolveTunnelHostname(),
      cloudflareMountPath: this._resolveCloudflareMountPath()
    });
  }

  getAccessStatus({ includeToken = true } = {}) {
    const channels = this._resolveChannels();
    const urls = this.getChannelUrls({ includeToken });
    const channelEndpoints = this.getChannelEndpoints();
    const { primaryChannel, primaryUrl } = resolvePrimaryChannel(urls, channels);
    const permissionLevel = this._resolvePermissionLevel();
    const cloudflareState = this._resolveCloudflareState();
    return {
      bindHost: this.host,
      connectHost: normalizeConnectHost(this.host),
      channels: { ...channels },
      activeChannels: Object.keys(channels).filter((key) => channels[key] === true),
      urls,
      channelEndpoints,
      primaryChannel,
      primaryUrl,
      permissionLevel,
      allowRemoteWrite: isPermissionAtLeast(permissionLevel, 'L1'),
      tunnelHostname: this._resolveTunnelHostname(),
      cloudflareState,
      pinEnabled: this._isPinRequired()
    };
  }

  /**
   * @param {string} eventName
   * @param {any} data
   * @param {Record<string, any>} [opts]
   */
  broadcast(eventName, data, { sessionId } = {}) {
    const id = ++this._nextEventId;
    const entry = {
      id,
      event: String(eventName || 'message'),
      data: data === undefined ? null : data,
      sessionId: sessionId ? String(sessionId) : null
    };
    this._ringBuffer.push(entry);
    while (this._ringBuffer.length > this.ringBufferSize) {
      this._ringBuffer.shift();
    }

    const frame = formatSseFrame(entry);
    for (const client of Array.from(this._sseClients)) {
      if (client.sessionId && entry.sessionId && client.sessionId !== entry.sessionId) {
        continue;
      }
      client.write(frame);
    }
    return id;
  }

  async start() {
    // Re-validate the chosen listen address against the live channel policy;
    // recomputing it here would silently discard an explicitly configured host.
    // Address changes are owned by updateAccessConfig().
    const liveChannels = this._resolveChannels();
    this.host = assertBindableHost(this.host, liveChannels, this.bindHostMode);
    if (this.server) {
      return { host: this.host, port: this.port, url: this.getLocalUrl(), pairingUrl: this.getPairingUrl() };
    }

    const srv = http.createServer((req, res) => {
      void this._handleRequest(req, res);
    });

    srv.on('connection', (socket) => {
      this._sockets.add(socket);
      socket.on('close', () => this._sockets.delete(socket));
    });

    await /** @type {Promise<void>} */ (new Promise((resolve, reject) => {
      const onError = (err) => {
        srv.removeListener('listening', onListen);
        reject(err);
      };
      const onListen = () => {
        srv.removeListener('error', onError);
        const addr = srv.address();
        this.server = srv;
        this.port = addr && typeof addr === 'object' ? addr.port : this.requestedPort;
        resolve();
      };
      srv.once('error', onError);
      srv.once('listening', onListen);
      srv.listen(this.requestedPort, this.host);
    }));

    return {
      host: this.host,
      port: this.port,
      url: this.getLocalUrl(),
      pairingUrl: this.getPairingUrl(),
      ...this.getAccessStatus()
    };
  }

  async stop() {
    this._stopAllSessionPollers();
    this._sessionQueues.clear();
    this._queueDispatching.clear();
    try { this.ptyManager?.disposeAll?.(); } catch {}
    for (const client of Array.from(this._sseClients)) {
      client.close();
    }
    this._sseClients.clear();

    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    this.port = null;

    try { srv.closeIdleConnections?.(); } catch {}
    try { srv.closeAllConnections?.(); } catch {}
    for (const sock of Array.from(this._sockets)) {
      try { sock.destroy(); } catch {}
    }
    this._sockets.clear();

    await /** @type {Promise<void>} */ (new Promise((resolve) => srv.close(() => resolve())));
  }

  _hasValidSessionCookie(req, channel = 'loopback') {
    const sidValues = parseCookieValues(req.headers?.cookie, 'agy_web_sid');
    const expectedSecret = channel === 'loopback' ? this.loopbackSessionSecret : this.remoteSessionSecret;
    for (const sidVal of sidValues) {
      if (safeTokenEqual(sidVal, expectedSecret)) {
        return true;
      }
    }
    return false;
  }

  _authenticateApiRequest(req, channel = 'loopback', proxyInfo = null) {
    const authHeader = String(req.headers?.authorization || '');
    if (authHeader.toLowerCase().startsWith('bearer ')) {
      const token = authHeader.slice(7).trim();
      if (safeTokenEqual(token, this.pairingToken)) {
        return { ok: true, mode: 'bearer' };
      }
      return { ok: false };
    }

    if (this._hasValidSessionCookie(req, channel)) {
      return { ok: true, mode: 'cookie' };
    }

    if (
      proxyInfo?.trusted &&
      proxyInfo.prefix === '/pc' &&
      req.headers?.['x-agy-proxy-remote-auth'] === '1'
    ) {
      return { ok: true, mode: 'cookie' };
    }
    return { ok: false };
  }

  _purgeExpiredTickets(now = Date.now()) {
    for (const [id, item] of this._switchTickets.entries()) {
      if (!item || item.expiresAt <= now) {
        this._switchTickets.delete(id);
      }
    }
  }

  _isSwitchTicketChannelMatch(ticket, reqChannel) {
    if (!ticket) return false;
    if (reqChannel === 'loopback') {
      return ticket.targetChannel === 'loopback';
    }
    if (ticket.targetChannel === reqChannel) {
      return true;
    }
    if (ticket.targetChannel === 'bonjour' && reqChannel === 'lan') {
      return true;
    }
    return false;
  }

  _buildCleanRedirectLocation(urlObj, proxyPrefix = '') {
    const base = proxyPrefix === '/pc' ? '/pc/' : '/';
    const session = String(urlObj.searchParams.get('session') || '').trim();
    return session ? `${base}?session=${encodeURIComponent(session)}` : base;
  }

  async _handleRequest(req, res) {
    try {
      const method = String(req.method || 'GET').toUpperCase();
      const urlObj = new URL(req.url || '/', `http://${this.host.includes(':') ? `[${this.host}]` : this.host}`);
      const pathname = urlObj.pathname;
      const proxyInfo = isTrustedProxyRequest(req, { proxySecret: this.proxySecret });
      const channel = this.resolveChannel
        ? this.resolveChannel(req)
        : classifyRequestChannel(req, {
            tunnelHostname: this._resolveTunnelHostname(),
            proxySecret: this.proxySecret
          });
      const proxyPrefix = proxyInfo.trusted && proxyInfo.prefix === '/pc' ? '/pc' : '';
      const channels = this._resolveChannels();

      if (!isChannelAllowed(channel, channels)) {
        sendJson(res, 403, {
          ok: false,
          error: 'CHANNEL_DISABLED',
          channel,
          allowedChannels: Object.keys(channels).filter((key) => channels[key] === true)
        }, pathname === '/api/v1/ping' ? PING_CORS_HEADERS : {});
        return;
      }

      if (pathname === '/api/v1/ping') {
        if (method === 'OPTIONS') {
          res.writeHead(204, {
            ...SECURITY_HEADERS,
            ...PING_CORS_HEADERS
          });
          res.end();
          return;
        }
        if (method === 'GET' || method === 'HEAD') {
          if (method === 'HEAD') {
            res.writeHead(200, {
              'Content-Type': 'application/json; charset=utf-8',
              ...SECURITY_HEADERS,
              ...PING_CORS_HEADERS
            });
            res.end();
            return;
          }
          sendJson(res, 200, {
            ok: true,
            service: 'agy-daddy-web',
            channel,
            ts: Date.now()
          }, PING_CORS_HEADERS);
          return;
        }
      }

      if (method === 'POST' && pathname === '/api/v1/web/auth') {
        const originOk = isLoopbackSameOrigin(
          req.headers.origin,
          this.port,
          req.headers.host,
          channel
        );
        if (!originOk) {
          sendJson(res, 403, { ok: false, error: 'CSRF_REQUIRED' });
          return;
        }
        const rateKey = `${channel}:${String(req.socket?.remoteAddress || 'local')}`;
        const now = Date.now();
        const entry = this._authRateLimit.get(rateKey);
        if (entry && now - entry.windowStart < AUTH_RATE_LIMIT_WINDOW_MS && entry.fails >= AUTH_RATE_LIMIT_MAX_FAILS) {
          sendJson(res, 429, { ok: false, error: 'RATE_LIMITED' });
          return;
        }
        const body = await readJsonBody(req, this.maxBodyBytes);
        const providedToken = String(body.token || '').trim();
        if (!safeTokenEqual(providedToken, this.pairingToken)) {
          const nextEntry = (!entry || now - entry.windowStart >= AUTH_RATE_LIMIT_WINDOW_MS)
            ? { fails: 1, windowStart: now }
            : { fails: entry.fails + 1, windowStart: entry.windowStart };
          this._authRateLimit.set(rateKey, nextEntry);
          sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED' });
          return;
        }
        this._authRateLimit.delete(rateKey);
        sendJson(res, 200, {
          ok: true,
          channel,
          pinRequired: this._isPinRequired()
        }, {
          'Set-Cookie': this._buildSessionCookie(channel, proxyPrefix)
        });
        return;
      }

      if (method === 'GET' && pathname === '/' && urlObj.searchParams.has('token')) {
        const providedToken = urlObj.searchParams.get('token') || '';
        if (!safeTokenEqual(providedToken, this.pairingToken)) {
          sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED' });
          return;
        }
        res.writeHead(302, {
          Location: this._buildCleanRedirectLocation(urlObj, proxyPrefix),
          'Set-Cookie': this._buildSessionCookie(channel, proxyPrefix),
          ...SECURITY_HEADERS
        });
        res.end();
        return;
      }

      if (method === 'GET' && pathname === '/' && urlObj.searchParams.has('switch_ticket')) {
        const now = Date.now();
        this._purgeExpiredTickets(now);
        const ticketId = String(urlObj.searchParams.get('switch_ticket') || '').trim();
        const ticket = ticketId ? this._switchTickets.get(ticketId) : null;
        if (ticketId) this._switchTickets.delete(ticketId);
        if (
          !ticket ||
          ticket.expiresAt <= now ||
          ticket.authEpoch !== this.authEpoch ||
          !this._isSwitchTicketChannelMatch(ticket, channel)
        ) {
          sendJson(res, 401, { ok: false, error: 'SWITCH_TICKET_INVALID' });
          return;
        }
        res.writeHead(302, {
          Location: this._buildCleanRedirectLocation(urlObj, proxyPrefix),
          'Set-Cookie': this._buildSessionCookie(channel, proxyPrefix),
          ...SECURITY_HEADERS
        });
        res.end();
        return;
      }

      if (pathname === '/api' || pathname.startsWith('/api/')) {
        const auth = this._authenticateApiRequest(req, channel, proxyInfo);
        if (!auth.ok) {
          sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED' });
          return;
        }
        if (auth.mode === 'cookie' && WRITE_METHODS.has(method)) {
          const csrf = String(req.headers['x-agy-csrf'] || '').trim();
          const originOk = isLoopbackSameOrigin(
            req.headers.origin,
            this.port,
            req.headers.host,
            channel
          );
          if (!csrf || !originOk) {
            sendJson(res, 403, { ok: false, error: 'CSRF_REQUIRED' });
            return;
          }
        }
        if (method === 'GET' && pathname === '/api/v1/auth/pin-status') {
          const lock = this._getPinLockStatus(req);
          const pinRequired = this._isPinRequired();
          const pinVerified = pinRequired ? this._isPinSessionValid(req, urlObj) : true;
          sendJson(res, 200, {
            ok: true,
            pinRequired,
            pinVerified,
            lockedUntilMs: lock.lockedUntilMs
          });
          return;
        }
        if (method === 'POST' && pathname === '/api/v1/auth/verify-pin') {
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
          const body = await readJsonBody(req, this.maxBodyBytes);
          const pin = typeof body?.pin === 'string' ? body.pin : '';
          if (!this._verifyPinCandidate(pin, cfg)) {
            const fail = this._recordPinFailure(req, now);
            sendJson(res, 401, {
              ok: false,
              error: 'INVALID_PIN',
              remainingAttempts: fail.remainingAttempts,
              lockedUntilMs: fail.lockedUntilMs
            });
            return;
          }
          this._pinRateLimits.delete(this._getPinClientIp(req));
          const pinSessionToken = crypto.randomBytes(32).toString('hex');
          this._pinSessions.set(pinSessionToken, {
            pinEpoch: cfg.pinEpoch,
            createdAt: now,
            lastUsedAt: now
          });
          sendJson(res, 200, {
            ok: true,
            pinRequired: true,
            pinVerified: true,
            pinSessionToken
          }, {
            'Set-Cookie': this._buildPinSessionCookie(pinSessionToken, channel, proxyPrefix)
          });
          return;
        }
        if (this._isPinRequired() && !this._isPinSessionValid(req, urlObj)) {
          sendJson(res, 401, { ok: false, error: 'PIN_REQUIRED', pinRequired: true });
          return;
        }
        await this._handleApiRequest(req, res, method, urlObj, channel);
        return;
      }

      if (method === 'GET' || method === 'HEAD') {
        const extraHeaders =
          proxyInfo.trusted &&
          proxyPrefix === '/pc' &&
          req.headers?.['x-agy-proxy-remote-auth'] === '1' &&
          !this._hasValidSessionCookie(req, channel)
            ? { 'Set-Cookie': this._buildSessionCookie(channel, proxyPrefix) }
            : {};
        this._serveStatic(res, method, pathname, extraHeaders);
        return;
      }

      sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
    } catch (err) {
      const status = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
      sendJson(res, status, {
        ok: false,
        error: err?.code || err?.message || 'INTERNAL_ERROR'
      });
    }
  }

  _requireDep(dep, name) {
    if (!dep) {
      throw Object.assign(new Error(`${name}_UNAVAILABLE`), { statusCode: 503, code: `${name}_UNAVAILABLE` });
    }
    return dep;
  }

  _buildSessionCookie(channel, proxyPrefix = '') {
    // Every channel is a first-party context (the console is served from the
    // same host the browser navigated to), so SameSite=Strict stays correct and
    // Strict + HttpOnly is what blocks cross-site cookie attachment.
    // Secure is added only for the HTTPS tunnel channel: on plain http LAN the
    // Secure attribute would make browsers drop the cookie entirely.
    // Proxied /pc requests scope the cookie to Path=/pc so mobile PWA at / is isolated.
    const secret = channel === 'loopback' ? this.loopbackSessionSecret : this.remoteSessionSecret;
    const secure = channel === 'cloudflare' ? '; Secure' : '';
    const cookiePath = proxyPrefix === '/pc' ? '/pc' : '/';
    return `agy_web_sid=${encodeURIComponent(secret)}; HttpOnly; SameSite=Strict${secure}; Path=${cookiePath}; Max-Age=2592000`;
  }

  _confirmActionId(method, pathname) {
    return `${method} ${pathname}`;
  }

  _requireChannelPermission(req, res, method, pathname, channel) {
    if (channel === 'loopback') return true;
    const required = requiredPermissionFor(method, pathname);
    const current = this._resolvePermissionLevel();
    if (!isPermissionAtLeast(current, required)) {
      sendJson(res, 403, {
        ok: false,
        error: 'PERMISSION_DENIED',
        required,
        current,
        channel
      });
      return false;
    }
    // Minting a confirm token or a same-user channel switch ticket cannot itself require one.
    if (
      !READ_METHODS.has(method) &&
      required !== 'L0' &&
      channel === 'cloudflare' &&
      pathname !== '/api/v1/confirm' &&
      pathname !== '/api/v1/web/switch-ticket' &&
      pathname !== '/api/v1/side-chat/cancel' &&
      !/^\/api\/v1\/projects\/remote-jobs\/[^/]+\/cancel$/.test(pathname)
    ) {
      const termWriteMatch = method === 'POST'
        ? pathname.match(/^\/api\/v1\/terminal\/sessions\/([^/]+)\/(input|resize)$/)
        : null;
      const ptyLeaseAction = termWriteMatch
        ? `PTY_WRITE:${decodeURIComponent(termWriteMatch[1])}`
        : null;
      const action = this._confirmActionId(method, pathname);
      const provided = String(req.headers['x-agy-confirm'] || '').trim();
      const verified = provided && (
        verifyConfirmToken(provided, this.confirmSecret, { action, allowSession: true })
        || (ptyLeaseAction && verifyConfirmToken(provided, this.confirmSecret, { action: ptyLeaseAction }))
      );
      if (verified) {
        return true;
      }
      const promptAction = ptyLeaseAction || action;
      const ttlMs = ptyLeaseAction ? 300_000 : DEFAULT_CONFIRM_TTL_MS;
      const sessionConfirmToken = createConfirmToken(this.confirmSecret, {
        scope: 'session',
        ttlMs: SESSION_CONFIRM_TTL_MS
      });
      sendJson(res, 403, {
        ok: false,
        error: 'CONFIRMATION_REQUIRED',
        channel,
        action: promptAction,
        confirmScope: 'session',
        confirmToken: createConfirmToken(this.confirmSecret, { action: promptAction, ttlMs }),
        sessionConfirmToken,
        sessionConfirmExpiresAt: Date.now() + SESSION_CONFIRM_TTL_MS,
        confirmHint: '当前通过 Cloudflare Tunnel 公网通道访问，授权本次浏览器会话后，会话内写操作将不再重复弹窗'
      });
      return false;
    }
    return true;
  }

  async _handleApiRequest(req, res, method, urlObj, channel = 'loopback') {
    const pathname = urlObj.pathname;

    if (!this._requireChannelPermission(req, res, method, pathname, channel)) {
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/web/status') {
      const currentTier = this._resolvePermissionLevel();
      const hidePairingToken = channel !== 'loopback' && !isPermissionAtLeast(currentTier, 'L1');
      const accessStatus = this.getAccessStatus({ includeToken: !hidePairingToken });
      sendJson(res, 200, {
        ok: true,
        running: Boolean(this.server && this.port),
        host: this.host,
        port: this.port,
        url: this.getLocalUrl(),
        pairingUrl: hidePairingToken ? '' : this.getPairingUrl(),
        channel,
        enableNotifications: this._resolveEnableNotifications(),
        ...accessStatus
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/web/switch-ticket') {
      const body = await readJsonBody(req, this.maxBodyBytes);
      const targetChannel = String(body.targetChannel || '').trim();
      const sessionId = String(body.sessionId || '').trim();
      const channels = this._resolveChannels();
      if (!targetChannel || !channels[targetChannel]) {
        sendJson(res, 403, { ok: false, error: 'CHANNEL_DISABLED', channel: targetChannel || 'unknown' });
        return;
      }
      const endpoints = this.getChannelEndpoints();
      const targetEndpoint = endpoints[targetChannel];
      if (!targetEndpoint) {
        sendJson(res, 400, { ok: false, error: 'TARGET_CHANNEL_UNAVAILABLE', channel: targetChannel });
        return;
      }
      const now = Date.now();
      this._purgeExpiredTickets(now);
      if (this._switchTickets.size >= SWITCH_TICKET_MAX_SIZE) {
        const oldestKey = this._switchTickets.keys().next().value;
        if (oldestKey) this._switchTickets.delete(oldestKey);
      }
      const ticketId = crypto.randomBytes(24).toString('hex');
      this._switchTickets.set(ticketId, {
        id: ticketId,
        targetChannel,
        authEpoch: this.authEpoch,
        expiresAt: now + SWITCH_TICKET_TTL_MS
      });
      const sessionQuery = sessionId ? `&session=${encodeURIComponent(sessionId)}` : '';
      const switchUrl = `${targetEndpoint.origin}${targetEndpoint.basePath}/?switch_ticket=${encodeURIComponent(ticketId)}${sessionQuery}`;
      sendJson(res, 200, {
        ok: true,
        targetChannel,
        switchUrl,
        expiresInMs: SWITCH_TICKET_TTL_MS
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/v1/confirm') {
      const body = await readJsonBody(req, this.maxBodyBytes);
      const scope = String(body.scope || '').trim().toLowerCase();
      const action = String(body.action || '').trim();
      if (scope === 'session' || action === SESSION_CONFIRM_ACTION) {
        const sessionToken = createConfirmToken(this.confirmSecret, {
          scope: 'session',
          ttlMs: SESSION_CONFIRM_TTL_MS
        });
        sendJson(res, 200, {
          ok: true,
          scope: 'session',
          action: SESSION_CONFIRM_ACTION,
          confirmToken: sessionToken,
          sessionConfirmToken: sessionToken,
          expiresInMs: SESSION_CONFIRM_TTL_MS,
          expiresAt: Date.now() + SESSION_CONFIRM_TTL_MS
        });
        return;
      }
      if (!action) {
        sendJson(res, 400, { ok: false, error: 'MISSING_ACTION' });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        action,
        confirmToken: createConfirmToken(this.confirmSecret, { action }),
        expiresInMs: DEFAULT_CONFIRM_TTL_MS
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/health') {
      let health = { ok: true, rpcConnected: Boolean(this.harnessAdapter), hubOrigin: null };
      if (this.getHealthOverride) {
        health = await this.getHealthOverride();
      } else if (typeof this.harnessAdapter?.getHealth === 'function') {
        health = await this.harnessAdapter.getHealth();
      }
      const appSendDefaults = this.getAppSendPreferences();
      const composerDispatchMode = typeof this.hostProxy?.getComposerDispatchMode === 'function'
        ? this.hostProxy.getComposerDispatchMode()
        : null;
      sendJson(res, 200, {
        ok: true,
        defaultDispatchMode: composerDispatchMode || appSendDefaults.dispatchMode,
        appSendDefaults,
        ...health,
        pluginVersion: this.pluginVersion
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/stream') {
      this._handleSseStream(req, res, urlObj, channel);
      return;
    }

    try {
      if (method === 'GET' && pathname === '/api/v1/sessions') {
        const adapter = this._requireDep(this.harnessAdapter, 'HARNESS_ADAPTER');
        const limitRaw = urlObj.searchParams.get('limit');
        const limit = limitRaw !== null ? Number(limitRaw) : 50;
        const includeInternal = urlObj.searchParams.get('includeInternal') === '1'
          || urlObj.searchParams.get('includeInternal') === 'true';
        const includeArchived = urlObj.searchParams.get('includeArchived') === '1'
          || urlObj.searchParams.get('includeArchived') === 'true';
        const result = await adapter.listSessions({
          limit: Number.isFinite(limit) && limit > 0 ? limit : 50,
          includeArchived
        });
        if (result?.ok !== false && Array.isArray(result?.sessions)) {
          this.refreshSessionRoots?.(result.sessions);
          if (this.workspaceMetaStore) {
            const enrichedRes = typeof this.workspaceMetaStore.enrichSessionsWithMeta === 'function'
              ? this.workspaceMetaStore.enrichSessionsWithMeta(result.sessions, { includeInternal, includeArchived })
              : {
                  sessions: this.workspaceMetaStore.enrichSessions(result.sessions, { includeInternal, includeArchived }),
                  hiddenInternalCount: 0
                };
            let sessions = Array.isArray(enrichedRes?.sessions) ? enrichedRes.sessions : [];
            const hiddenInternalCount = Number.isFinite(Number(enrichedRes?.hiddenInternalCount))
              ? Number(enrichedRes.hiddenInternalCount)
              : 0;
            const archivedCount = Number.isFinite(Number(enrichedRes?.archivedCount))
              ? Number(enrichedRes.archivedCount)
              : 0;
            const projectIdFilter = urlObj.searchParams.get('projectId');
            if (projectIdFilter) {
              sessions = projectIdFilter === '__none__'
                ? sessions.filter((s) => !s.projectId)
                : sessions.filter((s) => s.projectId === projectIdFilter);
            }
            sendActionResult(res, { ...result, sessions, hiddenInternalCount, archivedCount });
            return;
          }
        }
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/sessions') {
        const adapter = this._requireDep(this.harnessAdapter, 'HARNESS_ADAPTER');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const nowIso = new Date().toISOString();
        const cleanTitle = typeof body.title === 'string' ? body.title.trim() : '';

        if (!this.workspaceMetaStore && !body.worktreePath) {
          if (body.projectId) {
            this._requireDep(this.workspaceMetaStore, 'WORKSPACE_META_STORE');
          }
          const result = await adapter.createSession(body);
          sendActionResult(res, {
            ...result,
            createdTime: result?.createdTime || nowIso,
            lastModifiedTime: result?.lastModifiedTime || nowIso,
            status: result?.status || 'CASCADE_RUN_STATUS_IDLE',
            stepCount: Number.isFinite(Number(result?.stepCount)) ? Number(result.stepCount) : 0,
            title: result?.title || cleanTitle,
            hasTitle: Boolean(result?.title || cleanTitle)
          });
          return;
        }

        const defaultPath = this.workspaceMetaStore ? this.workspaceMetaStore.getState().defaultSessionPath : '';
        const target = await workspaceOrg.resolveAndValidateSessionTarget(body, {
          getAllowedRoots: this.workspaceService
            ? () => {
                // Allow workspaceService.getAllowedRoots or metaStore roots when worktreePath/workspaceUri is checked
                const roots = [];
                if (this.workspaceMetaStore) roots.push(...this.workspaceMetaStore.getProjectRootPaths());
                if (defaultPath) roots.push(defaultPath);
                if (this.worktreeDiscovery) {
                  return this.worktreeDiscovery.getAuthorizedWorktreeRoots(roots);
                }
                return roots;
              }
            : null,
          worktreeDiscovery: this.worktreeDiscovery,
          resolveProjectById: this.workspaceMetaStore
            ? (pid, opts) => this.workspaceMetaStore.getProjectById(pid, opts)
            : null,
          resolveGroupById: this.workspaceMetaStore
            ? (gid) => {
                const st = this.workspaceMetaStore.getState?.() || {};
                const grp = Array.isArray(st.groups) ? st.groups.find((g) => g.id === gid) : null;
                if (!grp) return null;
                const memberProjects = Array.isArray(st.projects)
                  ? st.projects.filter((p) => p.groupId === gid || (Array.isArray(grp.projectIds) && grp.projectIds.includes(p.id)))
                  : [];
                return { ...grp, projects: memberProjects };
              }
            : null,
          defaultSessionPath: defaultPath
        });
        if (!target.ok) {
          sendJson(res, target.statusCode || 400, { ok: false, error: target.error });
          return;
        }

        const cleanProjectId = target.projectId;
        const targetUris = Array.isArray(target.workspaceUris) && target.workspaceUris.length > 0
          ? target.workspaceUris
          : (target.workspaceUri ? [target.workspaceUri] : []);
        let resolvedWorkspaceUri = targetUris[0] || undefined;
        const resolvedProject = target.resolvedProject;
        if (!resolvedWorkspaceUri && !cleanProjectId && !target.groupId && body.standalone && defaultPath && !isForbiddenSystemRoot(defaultPath)) {
          resolvedWorkspaceUri = url.pathToFileURL(defaultPath).href;
        }

        const finalTargetUris = targetUris.length > 0
          ? targetUris
          : (resolvedWorkspaceUri ? [resolvedWorkspaceUri] : []);

        const result = await adapter.createSession({
          ...(cleanTitle ? { title: cleanTitle } : {}),
          ...(resolvedWorkspaceUri ? { workspaceUri: resolvedWorkspaceUri } : {}),
          ...(finalTargetUris.length > 0 ? { workspaceUris: finalTargetUris } : {})
        });
        let assignedProjectId = cleanProjectId;
        if (result?.ok !== false && result?.cascadeId) {
          if (this.workspaceMetaStore) {
            this.workspaceMetaStore.recordUserCreatedSession?.(result.cascadeId);
            this.workspaceMetaStore.markSessionRead?.(result.cascadeId, { lastReadStepCount: 0 });
            this.onReadStateChanged?.();
            if (target.worktreeId || target.workspacePath || target.groupId || (Array.isArray(target.workspaceUris) && target.workspaceUris.length > 0)) {
              this.workspaceMetaStore.bindSessionWorkspace?.(result.cascadeId, {
                ...(target.groupId ? { groupId: target.groupId } : {}),
                ...(target.targetScope ? { targetScope: target.targetScope } : {}),
                worktreeId: target.worktreeId,
                workspacePath: target.workspacePath,
                workspaceUri: resolvedWorkspaceUri,
                workspaceUris: finalTargetUris
              });
            }
            if (cleanProjectId && resolvedProject) {
              const assignRes = this.workspaceMetaStore.assignSessionProject(result.cascadeId, cleanProjectId, {
                workspaceUri: resolvedWorkspaceUri,
                sourceWorktreeId: target.worktreeId || null
              });
              if (assignRes?.ok !== false && assignRes?.projectId) {
                assignedProjectId = assignRes.projectId;
              }
            } else if (body.standalone === true && !target.worktreeId && !target.groupId) {
              this.workspaceMetaStore.assignSessionProject(result.cascadeId, null);
            }
          }
        }
        const finalWorkspaceUri = resolvedWorkspaceUri || result?.workspaceUri || null;
        sendActionResult(res, {
          ...result,
          ...(finalWorkspaceUri ? { workspaceUri: finalWorkspaceUri } : {}),
          ...(finalTargetUris.length > 0 ? { workspaceUris: finalTargetUris } : {}),
          ...(target.targetScope ? { targetScope: target.targetScope } : {}),
          ...(target.groupId ? { groupId: target.groupId } : {}),
          ...(target.groupName ? { groupName: target.groupName } : {}),
          ...(target.worktreeId ? { worktreeId: target.worktreeId } : {}),
          projectId: assignedProjectId || result?.projectId || null,
          projectName: resolvedProject?.name || null,
          createdTime: result?.createdTime || nowIso,
          lastModifiedTime: result?.lastModifiedTime || nowIso,
          status: result?.status || 'CASCADE_RUN_STATUS_IDLE',
          stepCount: Number.isFinite(Number(result?.stepCount)) ? Number(result.stepCount) : 0,
          title: result?.title || cleanTitle,
          hasTitle: Boolean(result?.title || cleanTitle)
        });
        return;
      }

      if (method === 'GET' && (pathname === '/api/sessions/org' || pathname === '/api/v1/sessions/org')) {
        const includeArchived = urlObj.searchParams.get('includeArchived') === '1'
          || urlObj.searchParams.get('includeArchived') === 'true';
        const refreshWorktrees = urlObj.searchParams.get('refreshWorktrees') === '1'
          || urlObj.searchParams.get('refreshWorktrees') === 'true';
        if (this.worktreeDiscovery) {
          const seedRoots = this.workspaceMetaStore ? this.workspaceMetaStore.getProjectRootPaths() : [];
          await this.worktreeDiscovery.warmRoots(seedRoots, {
            refresh: refreshWorktrees,
            softTimeoutMs: refreshWorktrees ? 1200 : 120
          }).catch(() => {});
        }
        const orgProvider = this.sessionOrgBridge || this.workspaceMetaStore;
        if (orgProvider && typeof orgProvider.getOrg === 'function') {
          const baseOrg = orgProvider.getOrg({ includeArchived });
          if (this.workspaceMetaStore && typeof this.workspaceMetaStore.listProjectsAndGroups === 'function') {
            let sessions = [];
            if (typeof this.harnessAdapter?.listSessions === 'function') {
              try {
                const listRes = await this.harnessAdapter.listSessions({ limit: 500 });
                if (listRes?.ok !== false && Array.isArray(listRes?.sessions)) {
                  sessions = listRes.sessions;
                }
              } catch {}
            }
            const listed = this.workspaceMetaStore.listProjectsAndGroups(sessions);
            sendActionResult(res, {
              ...baseOrg,
              groups: listed.groups || baseOrg.groups,
              projects: listed.projects || baseOrg.projects,
              collapsedNodes: listed.collapsedNodes || baseOrg.collapsedNodes || { projects: {}, worktrees: {} },
              worktreeTombstones: listed.worktreeTombstones || baseOrg.worktreeTombstones || {},
              archivedProjects: listed.archivedProjects || baseOrg.archivedProjects || {},
              archivedProjectCount: Number.isFinite(Number(listed.archivedProjectCount))
                ? Number(listed.archivedProjectCount)
                : Number(baseOrg.archivedProjectCount || 0),
              defaultSessionPath: listed.defaultSessionPath || baseOrg.defaultSessionPath
            });
            return;
          }
          sendActionResult(res, baseOrg);
          return;
        }
        if (typeof this.harnessAdapter?.getSessionOrg === 'function') {
          sendActionResult(res, await this.harnessAdapter.getSessionOrg({ includeArchived, refreshWorktrees }));
          return;
        }
        sendJson(res, 200, { ok: true, groups: [], projects: [], pins: { sessions: [], projects: [], groups: [] } });
        return;
      }

      if (method === 'POST' && (pathname === '/api/sessions/pin' || pathname === '/api/v1/sessions/pin')) {
        const body = await readJsonBody(req, this.maxBodyBytes);
        const orgProvider = this.sessionOrgBridge || this.workspaceMetaStore;
        if (orgProvider && typeof orgProvider.togglePin === 'function') {
          let pinBody = body;
          if (String(body?.type || '').toLowerCase().startsWith('project') && !body.rootPath && !body.workspaceUri && this.workspaceMetaStore) {
            const proj = this.workspaceMetaStore.getProjectById?.(body.id);
            if (proj?.rootPath) {
              pinBody = { ...body, rootPath: proj.rootPath, projectName: proj.name };
            }
          }
          sendActionResult(res, orgProvider.togglePin(pinBody));
          return;
        }
        if (typeof this.harnessAdapter?.togglePin === 'function') {
          sendActionResult(res, await this.harnessAdapter.togglePin(body));
          return;
        }
        sendJson(res, 503, { ok: false, error: 'SESSION_ORG_UNAVAILABLE' });
        return;
      }

      if (method === 'POST' && (pathname === '/api/sessions/groups' || pathname === '/api/v1/sessions/groups')) {
        const body = await readJsonBody(req, this.maxBodyBytes);
        const orgProvider = this.sessionOrgBridge || this.workspaceMetaStore;
        if (orgProvider && typeof orgProvider.mutateGroup === 'function') {
          let grpBody = body;
          if (String(body?.action || '').toLowerCase() === 'assign' && body.projectId && !body.rootPath && !body.workspaceUri && this.workspaceMetaStore) {
            const proj = this.workspaceMetaStore.getProjectById?.(body.projectId);
            if (proj?.rootPath) {
              grpBody = { ...body, rootPath: proj.rootPath };
            }
          }
          sendActionResult(res, orgProvider.mutateGroup(grpBody));
          return;
        }
        if (typeof this.harnessAdapter?.mutateGroup === 'function') {
          sendActionResult(res, await this.harnessAdapter.mutateGroup(body));
          return;
        }
        sendJson(res, 503, { ok: false, error: 'SESSION_ORG_UNAVAILABLE' });
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/sessions/org/reorder') {
        const orgProvider = this.sessionOrgBridge || this.workspaceMetaStore;
        if (!orgProvider || typeof orgProvider.reorderOrg !== 'function') {
          sendJson(res, 503, { ok: false, error: 'SESSION_ORG_UNAVAILABLE' });
          return;
        }
        const body = await readJsonBody(req, this.maxBodyBytes);
        if (body?.movedProject?.projectId && !body.movedProject.workspaceUri && this.workspaceMetaStore) {
          const proj = this.workspaceMetaStore.getProjectById?.(body.movedProject.projectId);
          if (proj?.rootPath) {
            body.movedProject = { ...body.movedProject, workspaceUri: url.pathToFileURL(proj.rootPath).href };
          }
        }
        const result = orgProvider.reorderOrg(body);
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/sessions/org/collapse') {
        const orgProvider = this.sessionOrgBridge || this.workspaceMetaStore;
        if (!orgProvider || typeof orgProvider.setNodeCollapsed !== 'function') {
          sendJson(res, 503, { ok: false, error: 'SESSION_ORG_UNAVAILABLE' });
          return;
        }
        const body = await readJsonBody(req, this.maxBodyBytes);
        sendActionResult(res, orgProvider.setNodeCollapsed(body));
        return;
      }

      let match;
      if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/archive$/))) {
        const orgProvider = this.sessionOrgBridge || this.workspaceMetaStore;
        if (!orgProvider || typeof orgProvider.archiveSession !== 'function') {
          sendJson(res, 503, { ok: false, error: 'SESSION_ORG_UNAVAILABLE' });
          return;
        }
        const id = decodeURIComponent(match[1]);
        const body = await readJsonBody(req, this.maxBodyBytes);
        if (typeof body.archived !== 'boolean') {
          sendJson(res, 400, { ok: false, error: 'INVALID_ARCHIVE_FLAG' });
          return;
        }
        let stepCount = Number.isFinite(Number(body.stepCount)) ? Number(body.stepCount) : 0;
        let isRunning = Boolean(body.isRunning);
        let projectId = body.projectId || null;
        let projectName = body.projectName || null;
        let titleSnapshot = typeof body.titleSnapshot === 'string' ? body.titleSnapshot : '';
        if (body.archived && typeof this.harnessAdapter?.listSessions === 'function' && !body.skipLookup) {
          try {
            const listRes = await this.harnessAdapter.listSessions({ limit: 500 });
            const found = Array.isArray(listRes?.sessions) ? listRes.sessions.find((s) => s?.cascadeId === id) : null;
            if (found) {
              stepCount = Number.isFinite(Number(found.stepCount)) ? Number(found.stepCount) : stepCount;
              isRunning = /RUNNING|GENERATING/i.test(String(found.status || '')) || Boolean(found.notFullyIdle);
              titleSnapshot = titleSnapshot || found.title || '';
              if (this.workspaceMetaStore && !projectId) {
                const enriched = this.workspaceMetaStore.enrichSessions([found], { includeInternal: true, includeArchived: true });
                if (enriched[0]) {
                  projectId = enriched[0].projectId || projectId;
                  projectName = enriched[0].projectName || projectName;
                }
              }
            }
          } catch {}
        }
        if (typeof this.harnessAdapter?.archiveSession === 'function') {
          try {
            const hostArchRes = await this.harnessAdapter.archiveSession(id, body.archived);
            if (hostArchRes?.alreadyRemovedOnHost) {
              const delRes = typeof orgProvider.deleteSessionOrgRecord === 'function'
                ? orgProvider.deleteSessionOrgRecord(id, { mode: 'host_deleted' })
                : null;
              this.workspaceMetaStore?.cleanupSessionTelemetry?.(id);
              if (!body.archived) {
                sendJson(res, 404, { ok: false, error: 'SESSION_NOT_FOUND' });
                return;
              }
              sendActionResult(res, {
                ok: true,
                cascadeId: id,
                archived: true,
                alreadyRemovedOnHost: true,
                nativeSynced: true,
                ...(Number.isFinite(Number(delRes?.revision)) ? { revision: Number(delRes.revision) } : {}),
                ...(Number.isFinite(Number(delRes?.archivedCount)) ? { archivedCount: Number(delRes.archivedCount) } : {})
              });
              return;
            }
          } catch (archErr) {
            if (archErr?.code === 'HOST_ARCHIVE_SYNC_FAILED') {
              sendJson(res, 503, {
                ok: false,
                error: 'HOST_ARCHIVE_SYNC_FAILED',
                message: archErr.message || 'HOST_ARCHIVE_SYNC_FAILED'
              });
              return;
            }
          }
        }
        const result = orgProvider.archiveSession(id, {
          archived: body.archived,
          stepCount,
          isRunning,
          projectId,
          projectName,
          titleSnapshot
        });
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/rename$/))) {
        const adapter = this._requireDep(this.harnessAdapter, 'HARNESS_ADAPTER');
        const id = decodeURIComponent(match[1]);
        const body = await readJsonBody(req, this.maxBodyBytes);
        const title = typeof body.title === 'string' ? body.title.trim() : '';
        if (!title || title.length > 200) {
          sendJson(res, 400, { ok: false, error: 'INVALID_SESSION_TITLE' });
          return;
        }
        if (typeof adapter.renameSession !== 'function') {
          sendJson(res, 503, { ok: false, error: 'RENAME_SESSION_UNAVAILABLE' });
          return;
        }
        const result = await adapter.renameSession(id, title);
        if (result?.ok !== false) {
          this.onSessionRenamed?.({ cascadeId: id, title });
          this.broadcast('org.updated', {
            action: 'session.renamed',
            cascadeId: id,
            title,
            updatedAt: new Date().toISOString()
          });
        }
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/fork$/))) {
        const adapter = this._requireDep(this.harnessAdapter, 'HARNESS_ADAPTER');
        const id = decodeURIComponent(match[1]);
        const body = await readJsonBody(req, this.maxBodyBytes);
        if (typeof adapter.forkSession !== 'function') {
          sendJson(res, 503, { ok: false, error: 'FORK_SESSION_UNAVAILABLE' });
          return;
        }
        const target = typeof body.target === 'string' && body.target.trim()
          ? body.target.trim()
          : 'FORK_TARGET_CURRENT_WORKSPACE';
        const forkAtStepIndex = body.forkAtStepIndex !== undefined ? body.forkAtStepIndex : undefined;
        const result = await adapter.forkSession(id, { target, forkAtStepIndex });
        if (result?.ok !== false) {
          if (target === 'FORK_TARGET_NEW_WORKTREE' && this.worktreeDiscovery) {
            try {
              const allowedRoots = typeof this.workspaceService?.listRoots === 'function'
                ? this.workspaceService.listRoots().roots.map((r) => r.path)
                : [];
              if (allowedRoots.length > 0) {
                await this.worktreeDiscovery.warmRoots(allowedRoots, { refresh: true });
              }
            } catch {}
          }
          this.broadcast('org.updated', {
            action: 'session.forked',
            sourceCascadeId: id,
            cascadeId: result.cascadeId,
            target,
            updatedAt: new Date().toISOString()
          });
        }
        sendActionResult(res, result);
        return;
      }

      if (method === 'DELETE' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)$/))) {
        const id = decodeURIComponent(match[1]);
        const mode = String(urlObj.searchParams.get('mode') || 'auto').trim().toLowerCase();
        if (mode !== 'auto' && mode !== 'local_hide') {
          sendJson(res, 400, { ok: false, error: 'INVALID_DELETE_MODE' });
          return;
        }
        const orgProvider = this.sessionOrgBridge || this.workspaceMetaStore;
        if (mode === 'local_hide') {
          if (!orgProvider || typeof orgProvider.deleteSessionOrgRecord !== 'function') {
            sendJson(res, 503, { ok: false, error: 'SESSION_ORG_UNAVAILABLE' });
            return;
          }
          const resRec = orgProvider.deleteSessionOrgRecord(id, { mode: 'local_tombstone' });
          this.workspaceMetaStore?.cleanupSessionTelemetry?.(id);
          sendActionResult(res, resRec);
          return;
        }
        if (typeof this.harnessAdapter?.deleteSession !== 'function') {
          sendJson(res, 503, {
            ok: false,
            error: 'HOST_DELETE_UNAVAILABLE',
            reasonCode: 'RPC_OFFLINE',
            canFallbackLocalHide: true
          });
          return;
        }
        try {
          if (typeof this.harnessAdapter.listSessions === 'function' && typeof this.harnessAdapter.cancelSession === 'function') {
            try {
              const listRes = await this.harnessAdapter.listSessions({ limit: 500 });
              const cur = Array.isArray(listRes?.sessions) ? listRes.sessions.find((s) => s?.cascadeId === id) : null;
              if (cur && (/RUNNING|GENERATING/i.test(String(cur.status || '')) || cur.notFullyIdle)) {
                await this.harnessAdapter.cancelSession(id).catch(() => {});
              }
            } catch {}
          }
          await this.harnessAdapter.deleteSession(id);
          this._stopSessionPoller(id);
          let revision = 0;
          if (orgProvider && typeof orgProvider.deleteSessionOrgRecord === 'function') {
            const cleanRes = orgProvider.deleteSessionOrgRecord(id, { mode: 'host_deleted' });
            revision = cleanRes?.revision ?? 0;
          }
          this.workspaceMetaStore?.cleanupSessionTelemetry?.(id);
          sendJson(res, 200, {
            ok: true,
            cascadeId: id,
            deletionMode: 'host_deleted',
            hostCleaned: true,
            revision
          });
        } catch (err) {
          const info = classifyDeleteRpcError(err);
          sendJson(res, 503, {
            ok: false,
            error: 'HOST_DELETE_UNAVAILABLE',
            reasonCode: info.reasonCode,
            canFallbackLocalHide: true,
            message: info.message
          });
        }
        return;
      }
      if (method === 'PUT' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/pin$/))) {
        const store = this._requireDep(this.workspaceMetaStore, 'WORKSPACE_META_STORE');
        const id = decodeURIComponent(match[1]);
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = store.setSessionPin(id, Boolean(body.pinned));
        sendActionResult(res, result);
        return;
      }

      if ((method === 'PUT' || method === 'PATCH') && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/project$/))) {
        const store = this._requireDep(this.workspaceMetaStore, 'WORKSPACE_META_STORE');
        const id = decodeURIComponent(match[1]);
        const body = await readJsonBody(req, this.maxBodyBytes);
        let existingSession = null;
        if (typeof this.harnessAdapter?.listSessions === 'function') {
          try {
            const listRes = await this.harnessAdapter.listSessions({ limit: 500 });
            const rawSession = Array.isArray(listRes?.sessions) ? listRes.sessions.find((s) => s?.cascadeId === id) : null;
            if (rawSession) {
              const enriched = store.enrichSessions([rawSession], { includeInternal: true, includeArchived: true });
              existingSession = enriched[0] || rawSession;
            }
          } catch {}
        }
        const result = store.assignSessionProject(id, body.projectId ?? null, {
          worktreeId: body.worktreeId,
          targetWorktreeId: body.targetWorktreeId,
          sourceWorktreeId: body.sourceWorktreeId ?? existingSession?.worktreeId ?? null,
          sourceWorkspacePath: existingSession?.worktreePath || existingSession?.workspacePath || existingSession?.workspaceUri || ''
        });
        if (result?.ok !== false && typeof this.harnessAdapter?.syncSessionProjectAnnotation === 'function') {
          const syncRes = await this.harnessAdapter.syncSessionProjectAnnotation(id, result.projectId ?? null).catch(() => null);
          if (syncRes && typeof syncRes.nativeSynced === 'boolean') {
            result.nativeSynced = syncRes.nativeSynced;
          }
        }
        sendActionResult(res, result);
        return;
      }

      if (method === 'PUT' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/read$/))) {
        const store = this._requireDep(this.workspaceMetaStore, 'WORKSPACE_META_STORE');
        const id = decodeURIComponent(match[1]);
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = store.markSessionRead(id, {
          lastReadStepCount: body.lastReadStepCount,
          lastReadAt: body.lastReadAt,
          unread: typeof body.unread === 'boolean' ? body.unread : undefined
        });
        if (result?.ok !== false) {
          this.onReadStateChanged?.();
          this.broadcast('state.patch', {
            key: 'state:session.readState@1',
            value: store.getReadStateSnapshot()
          });
        }
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)$/))) {
        const adapter = this._requireDep(this.harnessAdapter, 'HARNESS_ADAPTER');
        const id = decodeURIComponent(match[1]);
        const result = await new Promise((resolve, reject) => {
          let settled = false;
          const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            /** @type {Error & { statusCode?: number, code?: string }} */
            const err = new Error('Session timeline request timed out');
            err.statusCode = 504;
            err.code = 'SESSION_DETAIL_TIMEOUT';
            reject(err);
          }, this.sessionDetailTimeoutMs);
          Promise.resolve(adapter.getSessionDetail(id)).then(
            (val) => {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              resolve(val);
            },
            (err) => {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              reject(err);
            }
          );
        });
        if (!result) {
          sendJson(res, 404, { ok: false, error: 'SESSION_NOT_FOUND' });
          return;
        }
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/queue$/))) {
        const id = decodeURIComponent(match[1]);
        sendJson(res, 200, { ok: true, cascadeId: id, queue: this._listQueue(id) });
        return;
      }

      if (method === 'DELETE' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/queue\/([^/]+)$/))) {
        const id = decodeURIComponent(match[1]);
        const queueId = decodeURIComponent(match[2]);
        const result = this._removeQueuedMessage(id, queueId);
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/queue\/([^/]+)\/steer$/))) {
        const adapter = this._requireDep(this.harnessAdapter, 'HARNESS_ADAPTER');
        const id = decodeURIComponent(match[1]);
        const queueId = decodeURIComponent(match[2]);
        await readJsonBody(req, this.maxBodyBytes);
        const result = await this._steerQueuedMessage(id, queueId, adapter);
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/messages$/))) {
        const adapter = this._requireDep(this.harnessAdapter, 'HARNESS_ADAPTER');
        const id = decodeURIComponent(match[1]);
        const messageMaxBytes = Math.max(this.maxBodyBytes, 24 * 1024 * 1024);
        const body = await readJsonBody(req, messageMaxBytes);
        const hasText = typeof body.text === 'string' && body.text.trim().length > 0;
        const hasImages = Array.isArray(body.images) && body.images.length > 0;
        const hasAttachments = Array.isArray(body.attachments) && body.attachments.length > 0;
        if (!hasText && !hasImages && !hasAttachments) {
          sendJson(res, 400, { ok: false, error: 'INVALID_MESSAGE_TEXT' });
          return;
        }
        const requestedDispatch = normalizeDispatchMode(body.dispatchMode);
        const composerDispatchMode = typeof this.hostProxy?.getComposerDispatchMode === 'function'
          ? this.hostProxy.getComposerDispatchMode()
          : null;
        const effectiveDispatch = requestedDispatch || composerDispatchMode || this.getAppSendPreferences().dispatchMode;
        if (effectiveDispatch === 'queue') {
          const existingQueue = this._sessionQueues.get(id);
          const isRunning = (existingQueue && existingQueue.length > 0)
            ? true
            : await this._isSessionCurrentlyRunning(id, adapter);
          if (isRunning) {
            const enq = this._enqueueMessage(id, body);
            sendJson(res, 200, {
              ok: true,
              cascadeId: id,
              queued: true,
              queueId: enq.queueId,
              item: enq.item,
              queue: enq.queue
            });
            return;
          }
        }
        const sendPayload = requestedDispatch ? { ...body, dispatchMode: requestedDispatch } : body;
        const result = await adapter.sendMessage(id, sendPayload);
        if (!result || result.ok !== false) {
          this.workspaceMetaStore?.unarchiveOnSendMessage?.(id);
          this._nudgeSessionPoller(id);
        }
        const responseObj = isPlainObject(result) ? { ...result, queued: false } : { ok: true, cascadeId: id, queued: false };
        sendActionResult(res, responseObj);
        return;
      }

      if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/cancel$/))) {
        const adapter = this._requireDep(this.harnessAdapter, 'HARNESS_ADAPTER');
        const id = decodeURIComponent(match[1]);
        await readJsonBody(req, this.maxBodyBytes);
        const result = await adapter.cancelSession(id);
        sendActionResult(res, result);
        if (!result || result.ok !== false) {
          this._nudgeSessionPoller(id);
        }
        return;
      }

      if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/steps\/(\d+)\/approve$/))) {
        const id = decodeURIComponent(match[1]);
        const stepIdx = Number(match[2]);
        const body = await readJsonBody(req, this.maxBodyBytes);
        if (typeof this.harnessAdapter?.approveStep === 'function') {
          const result = await this.harnessAdapter.approveStep(id, stepIdx, body.decision, body.payload);
          if (result && result.ok === true) {
            sendActionResult(res, result);
            this._nudgeSessionPoller(id);
            return;
          }
          const status = Number.isInteger(result?.statusCode) ? result.statusCode : 501;
          const payload = { ...result };
          delete payload.statusCode;
          sendJson(res, status, {
            ok: false,
            supported: false,
            error: payload.error || 'APPROVAL_RPC_UNAVAILABLE_IN_2_34',
            ...payload
          });
          return;
        }
        sendJson(res, 501, {
          ok: false,
          supported: false,
          error: 'APPROVAL_RPC_UNAVAILABLE_IN_2_34'
        });
        return;
      }

      if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/steps\/(\d+)\/answer$/))) {
        const adapter = this._requireDep(this.harnessAdapter, 'HARNESS_ADAPTER');
        const id = decodeURIComponent(match[1]);
        const stepIdx = Number(match[2]);
        const body = await readJsonBody(req, this.maxBodyBytes);
        if (typeof adapter.answerQuestion !== 'function') {
          sendJson(res, 501, { ok: false, supported: false, error: 'ANSWER_QUESTION_UNAVAILABLE' });
          return;
        }
        const result = await adapter.answerQuestion(id, stepIdx, body.answers ?? [], body.payload ?? {});
        sendActionResult(res, result);
        if (!result || result.ok !== false) {
          this._nudgeSessionPoller(id);
        }
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/models') {
        const adapter = this._requireDep(this.harnessAdapter, 'HARNESS_ADAPTER');
        const result = await adapter.listModels();
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/fs/tree') {
        const ws = this._requireDep(this.workspaceService, 'WORKSPACE_SERVICE');
        const root = urlObj.searchParams.get('root') || '';
        const relPath = urlObj.searchParams.get('path') || '';
        const depthRaw = urlObj.searchParams.get('depth');
        const depth = depthRaw !== null ? Number(depthRaw) : 2;
        const result = await ws.listTree({ root, path: relPath, depth: Number.isFinite(depth) ? depth : 2 });
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/fs/read') {
        const ws = this._requireDep(this.workspaceService, 'WORKSPACE_SERVICE');
        const root = urlObj.searchParams.get('root') || '';
        const relPath = urlObj.searchParams.get('path') || '';
        const result = await ws.readFile({ root, path: relPath });
        sendActionResult(res, result);
        return;
      }

      if (method === 'PUT' && pathname === '/api/v1/fs/write') {
        const ws = this._requireDep(this.workspaceService, 'WORKSPACE_SERVICE');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await ws.writeFile({ root: body.root, path: body.path, content: body.content });
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/fs/mkdir') {
        const ws = this._requireDep(this.workspaceService, 'WORKSPACE_SERVICE');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await ws.mkdir({ root: body.root, path: body.path });
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/fs/rename') {
        const ws = this._requireDep(this.workspaceService, 'WORKSPACE_SERVICE');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await ws.renamePath({
          root: body.root,
          fromPath: body.fromPath,
          toPath: body.toPath
        });
        sendActionResult(res, result);
        return;
      }

      if ((method === 'DELETE' || method === 'POST') && pathname === '/api/v1/fs/delete') {
        const ws = this._requireDep(this.workspaceService, 'WORKSPACE_SERVICE');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await ws.deletePath({
          root: body.root,
          path: body.path,
          recursive: Boolean(body.recursive)
        });
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/git/diff') {
        const ws = this._requireDep(this.workspaceService, 'WORKSPACE_SERVICE');
        const root = urlObj.searchParams.get('root') || '';
        const relPath = urlObj.searchParams.get('path') || undefined;
        const result = await ws.getGitDiff({ root, path: relPath });
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/git/worktrees') {
        const ws = this._requireDep(this.workspaceService, 'WORKSPACE_SERVICE');
        const root = urlObj.searchParams.get('root') || '';
        const refresh = urlObj.searchParams.get('refresh') === '1' || urlObj.searchParams.get('refresh') === 'true';
        const result = await ws.listWorktrees({ root, refresh });
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/git/stage') {
        const ws = this._requireDep(this.workspaceService, 'WORKSPACE_SERVICE');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await ws.gitStage({
          root: body.root,
          paths: body.paths,
          unstage: Boolean(body.unstage),
          all: Boolean(body.all)
        });
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/git/commit') {
        const ws = this._requireDep(this.workspaceService, 'WORKSPACE_SERVICE');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await ws.gitCommit({
          root: body.root,
          message: body.message
        });
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/git/push') {
        const ws = this._requireDep(this.workspaceService, 'WORKSPACE_SERVICE');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await ws.gitPush({
          root: body.root,
          remote: body.remote,
          branch: body.branch,
          setUpstream: Boolean(body.setUpstream)
        });
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/git/worktree') {
        const ws = this._requireDep(this.workspaceService, 'WORKSPACE_SERVICE');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await ws.gitWorktree({
          root: body.root,
          action: body.action,
          path: body.path,
          branch: body.branch,
          createBranch: Boolean(body.createBranch)
        });
        if (!this.worktreeDiscovery && result?.ok && result.action && result.action !== 'list') {
          this.broadcast('worktree.updated', result);
        }
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/artifacts/previewers') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const result = await proxy.getArtifactPreviewers();
        sendActionResult(res, result);
        return;
      }

      if ((method === 'GET' || method === 'HEAD') && (match = pathname.match(/^\/api\/v1\/artifacts\/([^/]+)\/raw$/))) {
        const ws = this._requireDep(this.workspaceService, 'WORKSPACE_SERVICE');
        const sessionId = decodeURIComponent(match[1]);
        const file = urlObj.searchParams.get('file') || '';
        const result = await ws.readArtifactRaw(sessionId, file);
        if (!result || result.ok === false) {
          sendActionResult(res, result);
          return;
        }
        const mime = String(result.mime || 'application/octet-stream');
        const contentType = mime.startsWith('text/') || mime === 'image/svg+xml'
          ? `${mime}; charset=utf-8`
          : mime;
        const safeBasename = path.basename(String(result.name || file || 'artifact')).replace(/["\\\r\n]/g, '_');
        let rawCsp = "default-src 'none'; frame-ancestors 'self'";
        if (mime === 'text/html' || mime === 'image/svg+xml') {
          rawCsp = "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox; frame-ancestors 'self'";
        } else if (mime === 'application/pdf') {
          rawCsp = "default-src 'none'; object-src 'self'; frame-ancestors 'self'";
        }
        const buf = Buffer.isBuffer(result.buffer)
          ? result.buffer
          : Buffer.from(result.buffer || '');
        res.writeHead(200, {
          'Content-Type': contentType,
          'Content-Length': String(buf.length),
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer',
          'Cache-Control': 'no-store',
          'Content-Disposition': `inline; filename="${safeBasename}"`,
          'Content-Security-Policy': rawCsp
        });
        if (method === 'HEAD') {
          res.end();
          return;
        }
        res.end(buf);
        return;
      }

      if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/artifacts\/([^/]+)\/plugin-preview$/))) {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const sessionId = decodeURIComponent(match[1]);
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await proxy.renderPluginArtifactPreview({
          pluginId: body.pluginId,
          sessionId,
          file: body.file,
          mime: body.mime
        });
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/artifacts') {
        const ws = this._requireDep(this.workspaceService, 'WORKSPACE_SERVICE');
        const sessionId = urlObj.searchParams.get('sessionId') || '';
        const file = urlObj.searchParams.get('file') || '';
        const result = file
          ? await ws.readArtifact(sessionId, file)
          : await ws.listArtifacts(sessionId);
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/projects') {
        const store = this._requireDep(this.workspaceMetaStore, 'WORKSPACE_META_STORE');
        let sessions = [];
        if (typeof this.harnessAdapter?.listSessions === 'function') {
          try {
            const listRes = await this.harnessAdapter.listSessions({ limit: 500 });
            if (listRes?.ok !== false && Array.isArray(listRes?.sessions)) {
              sessions = listRes.sessions;
              this.refreshSessionRoots?.(sessions);
            }
          } catch {
            // Soft-ignore session listing failure when computing project list
          }
        }
        sendActionResult(res, store.listProjectsAndGroups(sessions));
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/projects') {
        const store = this._requireDep(this.workspaceMetaStore, 'WORKSPACE_META_STORE');
        const body = await readJsonBody(req, this.maxBodyBytes);
        sendActionResult(res, store.createProject(body));
        return;
      }

      if (method === 'PATCH' && (match = pathname.match(/^\/api\/v1\/projects\/([^/]+)$/))) {
        const store = this._requireDep(this.workspaceMetaStore, 'WORKSPACE_META_STORE');
        const id = decodeURIComponent(match[1]);
        const body = await readJsonBody(req, this.maxBodyBytes);
        sendActionResult(res, store.updateProject(id, body));
        return;
      }

      if (method === 'DELETE' && (match = pathname.match(/^\/api\/v1\/projects\/([^/]+)$/))) {
        const store = this._requireDep(this.workspaceMetaStore, 'WORKSPACE_META_STORE');
        const id = decodeURIComponent(match[1]);
        sendActionResult(res, store.deleteProject(id));
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/project-groups') {
        const store = this._requireDep(this.workspaceMetaStore, 'WORKSPACE_META_STORE');
        const listed = store.listProjectsAndGroups([]);
        sendActionResult(res, { ok: true, groups: listed.groups });
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/project-groups') {
        const store = this._requireDep(this.workspaceMetaStore, 'WORKSPACE_META_STORE');
        const body = await readJsonBody(req, this.maxBodyBytes);
        sendActionResult(res, store.createGroup(body));
        return;
      }

      if (method === 'PATCH' && (match = pathname.match(/^\/api\/v1\/project-groups\/([^/]+)$/))) {
        const store = this._requireDep(this.workspaceMetaStore, 'WORKSPACE_META_STORE');
        const id = decodeURIComponent(match[1]);
        const body = await readJsonBody(req, this.maxBodyBytes);
        sendActionResult(res, store.updateGroup(id, body));
        return;
      }

      if (method === 'DELETE' && (match = pathname.match(/^\/api\/v1\/project-groups\/([^/]+)$/))) {
        const store = this._requireDep(this.workspaceMetaStore, 'WORKSPACE_META_STORE');
        const id = decodeURIComponent(match[1]);
        sendActionResult(res, store.deleteGroup(id));
        return;
      }

      if (method === 'PUT' && pathname === '/api/v1/workspace/default-path') {
        const store = this._requireDep(this.workspaceMetaStore, 'WORKSPACE_META_STORE');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = store.setDefaultSessionPath(body.defaultSessionPath ?? body.path ?? '');
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/workspace/authorize-root') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const normalized = normalizeInputRoot(body?.root);
        if (!normalized) {
          sendJson(res, 400, { ok: false, error: 'INVALID_ROOT' });
          return;
        }
        if (isForbiddenSystemRoot(normalized)) {
          sendJson(res, 403, { ok: false, error: 'FORBIDDEN_SYSTEM_ROOT' });
          return;
        }
        let realRoot;
        try {
          realRoot = workspaceOrg.resolveRealPath(normalized);
        } catch {
          sendJson(res, 404, { ok: false, error: 'ROOT_NOT_FOUND' });
          return;
        }
        if (isForbiddenSystemRoot(realRoot)) {
          sendJson(res, 403, { ok: false, error: 'FORBIDDEN_SYSTEM_ROOT' });
          return;
        }
        let st;
        try {
          st = fs.statSync(realRoot);
        } catch {
          sendJson(res, 404, { ok: false, error: 'ROOT_NOT_FOUND' });
          return;
        }
        if (!st.isDirectory()) {
          sendJson(res, 400, { ok: false, error: 'ROOT_NOT_DIRECTORY' });
          return;
        }

        const currentSettings = await proxy.getPluginSettings('agy-daddy.web');
        const existingRoots = Array.isArray(currentSettings?.values?.allowedRoots)
          ? currentSettings.values.allowedRoots
          : [];
        const caseInsensitive = process.platform === 'darwin' || process.platform === 'win32';
        const seen = new Set();
        const nextRoots = [];
        for (const entry of [...existingRoots, realRoot]) {
          if (typeof entry !== 'string' || !entry.trim()) continue;
          const normEntry = normalizeInputRoot(entry) || entry.trim();
          const key = caseInsensitive ? normEntry.toLowerCase() : normEntry;
          if (seen.has(key)) continue;
          seen.add(key);
          nextRoots.push(entry === realRoot ? realRoot : normEntry);
        }

        const saveRes = await proxy.setPluginSettings('agy-daddy.web', { allowedRoots: nextRoots });
        if (saveRes?.ok === false) {
          sendActionResult(res, saveRes);
          return;
        }
        sendJson(res, 200, { ok: true, root: realRoot, allowedRoots: nextRoots });
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/workspace/browse') {
        const browser = this._requireDep(this.workspaceBrowser, 'WORKSPACE_BROWSER');
        const rawPath = urlObj.searchParams.get('path') || '';
        const showHidden = urlObj.searchParams.get('showHidden') === '1' || urlObj.searchParams.get('showHidden') === 'true';
        const result = await browser.browse({ path: rawPath, showHidden });
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/workspace/mkdir') {
        const browser = this._requireDep(this.workspaceBrowser, 'WORKSPACE_BROWSER');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await browser.mkdir(body);
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/workspace/remote-preflight') {
        const provisioner = this._requireDep(this.remoteProvisioner, 'REMOTE_PROVISIONER');
        const provider = urlObj.searchParams.get('provider') || '';
        const result = await provisioner.preflight({ provider });
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/workspace/github-repos') {
        const provisioner = this._requireDep(this.remoteProvisioner, 'REMOTE_PROVISIONER');
        const owner = urlObj.searchParams.get('owner') || '';
        const limitParam = urlObj.searchParams.get('limit');
        const result = await provisioner.listGithubRepos({
          owner,
          limit: limitParam ? Number(limitParam) : undefined
        });
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/projects/remote-jobs') {
        const provisioner = this._requireDep(this.remoteProvisioner, 'REMOTE_PROVISIONER');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await provisioner.startJob(body);
        sendActionResult(res, result, 202);
        return;
      }

      if (method === 'GET' && (match = pathname.match(/^\/api\/v1\/projects\/remote-jobs\/([^/]+)$/))) {
        const provisioner = this._requireDep(this.remoteProvisioner, 'REMOTE_PROVISIONER');
        const jobId = decodeURIComponent(match[1]);
        sendActionResult(res, provisioner.getJob(jobId));
        return;
      }

      if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/projects\/remote-jobs\/([^/]+)\/cancel$/))) {
        const provisioner = this._requireDep(this.remoteProvisioner, 'REMOTE_PROVISIONER');
        const jobId = decodeURIComponent(match[1]);
        const result = await provisioner.cancelJob(jobId);
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/host/locale') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const result = await proxy.getHostLocale();
        sendActionResult(res, result);
        return;
      }

      if (method === 'PUT' && pathname === '/api/v1/host/locale') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const rawLocale = body?.locale ?? body?.lang;
        const result = await proxy.setHostLocale(rawLocale);
        if (result?.ok !== false) {
          this.broadcast('state.patch', {
            key: 'state:host.locale@1',
            value: {
              bcp47: result.locale,
              locale: result.locale,
              lang: result.hostLang
            }
          });
        }
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/host/plugins') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const scope = urlObj.searchParams.get('scope') || undefined;
        const result = scope ? await proxy.getPlugins({ scope }) : await proxy.getPlugins();
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/host\/plugins\/([^/]+)\/reload$/))) {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const pluginId = decodeURIComponent(match[1]);
        const body = await readJsonBody(req, this.maxBodyBytes);
        if (pluginId === 'agy-daddy.web') {
          sendJson(res, 200, {
            ok: true,
            scheduled: true,
            selfReload: true,
            tokenPreserved: true,
            pluginId
          });
          const t = setTimeout(() => {
            Promise.resolve(proxy.reloadPlugin(pluginId, body)).catch(() => {});
          }, 120);
          if (typeof t.unref === 'function') t.unref();
          return;
        }
        const result = await proxy.reloadPlugin(pluginId, body);
        if (result?.ok !== false) {
          this.broadcast('state.patch', {
            key: 'state:host.plugins@1',
            value: { pluginId, action: 'reload', updatedAt: Date.now() }
          });
        }
        sendActionResult(res, { ...result, tokenPreserved: true });
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/host/reload-all') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const body = await readJsonBody(req, this.maxBodyBytes);
        sendJson(res, 200, {
          ok: true,
          scheduled: true,
          tokenPreserved: true
        });
        const t = setTimeout(() => {
          Promise.resolve(proxy.reloadAllPlugins(body)).catch(() => {});
        }, 120);
        if (typeof t.unref === 'function') t.unref();
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/host/restart') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await proxy.restartHost(body);
        sendActionResult(res, { ...result, tokenPreserved: true });
        return;
      }

      if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/host\/plugins\/([^/]+)\/([^/]+)$/))) {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const pluginId = decodeURIComponent(match[1]);
        const action = decodeURIComponent(match[2]);
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await proxy.pluginAction(pluginId, action, body);
        if (result?.ok !== false) {
          this.broadcast('state.patch', {
            key: 'state:host.plugins@1',
            value: { pluginId, action, updatedAt: Date.now() }
          });
        }
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/host/settings') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const result = await proxy.getHostSettings();
        sendActionResult(res, result);
        return;
      }

      if (method === 'PUT' && pathname === '/api/v1/host/settings') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const patch = extractPatch(body);
        if (!patch) {
          sendJson(res, 400, { ok: false, error: 'INVALID_SETTINGS_PATCH' });
          return;
        }
        const result = await proxy.setHostSettings(patch);
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && (match = pathname.match(/^\/api\/v1\/host\/plugins\/([^/]+)\/settings$/))) {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const pluginId = decodeURIComponent(match[1]);
        const scope = urlObj.searchParams.get('scope') || undefined;
        const result = scope
          ? await proxy.getPluginSettings(pluginId, { scope })
          : await proxy.getPluginSettings(pluginId);
        const normalizedResult = pluginId === 'agy-daddy.web' && result?.ok !== false
          ? {
              ...result,
              values: {
                ...(isPlainObject(result?.values) ? result.values : {}),
                enableNotifications:
                  isPlainObject(result?.values) && typeof result.values.enableNotifications === 'boolean'
                    ? result.values.enableNotifications
                    : this._resolveEnableNotifications()
              }
            }
          : result;
        sendActionResult(res, normalizedResult);
        return;
      }

      if (method === 'PUT' && (match = pathname.match(/^\/api\/v1\/host\/plugins\/([^/]+)\/settings$/))) {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const pluginId = decodeURIComponent(match[1]);
        const body = await readJsonBody(req, this.maxBodyBytes);
        const patch = extractPatch(body);
        if (!patch) {
          sendJson(res, 400, { ok: false, error: 'INVALID_SETTINGS_PATCH' });
          return;
        }
        const result = await proxy.setPluginSettings(pluginId, patch);
        if (result?.ok !== false) {
          const nextValues = result?.values ?? patch;
          if (pluginId === 'agy-daddy.web' && isPlainObject(nextValues) && typeof nextValues.enableNotifications === 'boolean') {
            this.updateNotificationConfig({ enableNotifications: nextValues.enableNotifications });
          }
          this.broadcast('state.patch', {
            key: 'state:plugin.settings@1',
            value: {
              pluginId,
              values: nextValues,
              updatedAt: Date.now()
            }
          });
        }
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/host\/commands\/([^/]+)$/))) {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const cmdId = decodeURIComponent(match[1]);
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await proxy.runCommand(cmdId, body);
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/customizations/scan') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const workspaceRoot = urlObj.searchParams.get('workspaceRoot') || undefined;
        const result = await proxy.customizationsScan(workspaceRoot ? { workspaceRoot } : {});
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/customizations/toggle') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await proxy.customizationsToggle(body);
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/customizations/batch-toggle') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await proxy.customizationsBatchToggle(body);
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/customizations/install') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await proxy.customizationsInstall(body);
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/customizations/uninstall') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await proxy.customizationsUninstall(body);
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/customizations/migrate') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await proxy.customizationsMigrate(body);
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/customizations/read-content') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await proxy.customizationsReadContent(body);
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/customizations/mcp/policy') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await proxy.customizationsMcpPolicy(body);
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/customizations/mcp/read') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const serverName = urlObj.searchParams.get('serverName') || undefined;
        const configPath = urlObj.searchParams.get('configPath') || undefined;
        const result = await proxy.customizationsMcpRead({ serverName, configPath });
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/customizations/mcp/save') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await proxy.customizationsMcpSave(body);
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/customizations/mcp/backups') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const result = await proxy.customizationsMcpBackups({});
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/customizations/mcp/rollback') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await proxy.customizationsMcpRollback(body);
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/customizations/market/catalog') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const result = await proxy.customizationsMarketCatalog({});
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/host/doctor') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const result = await proxy.getDoctor();
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/host/updates') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const result = await proxy.getUpdatesStatus();
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/host/updates/check') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await proxy.checkUpdates(body);
        if (result?.ok !== false || result?.summary) {
          this.broadcast('state.patch', {
            key: 'state:host.updates@1',
            value: {
              summary: result?.summary || null,
              scheduler: result?.scheduler || null,
              updatedAt: Date.now()
            }
          });
        }
        if (result && result.ok === false && !result.error && Array.isArray(result.errors) && result.errors.length > 0) {
          const firstErr = result.errors[0];
          const code = firstErr?.errorCode || result.errorCode || 'UPDATE_CHECK_FAILED';
          sendActionResult(res, {
            ...result,
            errorCode: result.errorCode || code,
            error: code,
            message: result.message || firstErr?.errorMessage || code
          });
          return;
        }
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/host/updates/apply') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await proxy.applyUpdates(body);
        const hasDiskOrStateEffect = Boolean(
          result?.ok !== false ||
          (Array.isArray(result?.results) && result.results.some((r) => r.outcome === 'succeeded' || r.outcome === 'rolled_back'))
        );
        if (hasDiskOrStateEffect) {
          this.broadcast('state.patch', {
            key: 'state:host.updates@1',
            value: {
              summary: result?.summary || null,
              updatedAt: Date.now()
            }
          });
          this.broadcast('state.patch', {
            key: 'state:host.plugins@1',
            value: { action: 'updates-apply', updatedAt: Date.now() }
          });
        }
        if (result && result.ok === false && !result.error) {
          const badItem = Array.isArray(result.results)
            ? result.results.find((r) => r.outcome === 'rolled_back' || r.outcome === 'failed' || r.outcome === 'blocked')
            : null;
          const code = result.errorCode || badItem?.errorCode || 'UPDATE_APPLY_FAILED';
          sendActionResult(res, {
            ...result,
            errorCode: result.errorCode || code,
            error: code,
            message: result.message || badItem?.errorMessage || code
          });
          return;
        }
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/host/updates/rollback') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await proxy.rollbackUpdate(body);
        if (result?.ok !== false) {
          this.broadcast('state.patch', {
            key: 'state:host.updates@1',
            value: {
              summary: result?.updatesSummary || result?.summary || null,
              updatedAt: Date.now()
            }
          });
          this.broadcast('state.patch', {
            key: 'state:host.plugins@1',
            value: { action: 'updates-rollback', updatedAt: Date.now() }
          });
        }
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/host/updates/pin') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await proxy.pinPluginUpdate(body);
        if (result?.ok !== false) {
          this.broadcast('state.patch', {
            key: 'state:host.updates@1',
            value: {
              summary: result?.updatesSummary || result?.summary || null,
              updatedAt: Date.now()
            }
          });
          this.broadcast('state.patch', {
            key: 'state:host.plugins@1',
            value: { action: 'updates-pin', updatedAt: Date.now() }
          });
        }
        sendActionResult(res, result);
        return;
      }

      if (method === 'PUT' && pathname === '/api/v1/host/update-settings') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const patch = ('patch' in (body || {}))
          ? extractPatch(body)
          : (isPlainObject(body?.values) ? body.values : (isPlainObject(body) && Object.keys(body).length > 0 ? body : null));
        if (!patch) {
          sendJson(res, 400, { ok: false, error: 'INVALID_SETTINGS_PATCH' });
          return;
        }
        const result = await proxy.setHostUpdateSettings(patch);
        if (result?.ok !== false) {
          const safePatch = { ...patch };
          delete safePatch.githubToken;
          this.broadcast('state.patch', {
            key: 'state:host.updates@1',
            value: {
              settings: result?.values || safePatch,
              updatedAt: Date.now()
            }
          });
        }
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/topbar') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const cascadeId = String(
          urlObj.searchParams.get('cascadeId') || urlObj.searchParams.get('sessionId') || ''
        ).trim();
        const isNewChatRaw = String(urlObj.searchParams.get('isNewChat') || '').trim().toLowerCase();
        const isNewChat = isNewChatRaw === '1' || isNewChatRaw === 'true';
        const topbarOpts = (cascadeId || isNewChat)
          ? { ...(cascadeId ? { cascadeId } : {}), ...(isNewChat ? { isNewChat: true } : {}) }
          : undefined;
        const result = topbarOpts ? await proxy.getTopbar(topbarOpts) : await proxy.getTopbar();
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/quota/alerts/dismiss') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const alertId = String(body?.id || body?.alertId || '').trim();
        if (!alertId) {
          sendJson(res, 400, { ok: false, error: 'ALERT_ID_REQUIRED' });
          return;
        }
        const result = typeof proxy.dismissQuotaAlert === 'function'
          ? await proxy.dismissQuotaAlert(alertId)
          : { ok: false, statusCode: 503, error: 'QUOTA_SERVICE_UNAVAILABLE' };
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/remote/status') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const result = await proxy.getRemoteStatus();
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/composer/state') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const result = await proxy.getComposerState();
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/composer/optimize') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await proxy.optimizePrompt(body.text || '');
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/composer/export') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const body = await readJsonBody(req, this.maxBodyBytes);
        let events = Array.isArray(body.events) ? body.events : null;
        if (!events && body.cascadeId && this.harnessAdapter) {
          try {
            const detail = await this.harnessAdapter.getSessionDetail(body.cascadeId);
            events = detail?.events || [];
          } catch {
            events = [];
          }
        }
        const result = await proxy.exportSessionMarkdown({
          cascadeId: body.cascadeId,
          title: body.title,
          events: events || []
        });
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/terminal/sessions') {
        const mgr = this._requireDep(this.ptyManager, 'PTY_MANAGER');
        const runtime = await mgr.checkRuntime();
        const writable = channel === 'loopback' || isPermissionAtLeast(this._resolvePermissionLevel(), 'L2');
        const cwdFilter = urlObj.searchParams.get('cwd') || '';
        sendJson(res, 200, {
          ok: true,
          runtimeAvailable: runtime.available,
          ...(runtime.reason ? { unavailableReason: runtime.reason } : {}),
          writable,
          requiredPermission: 'L2',
          maxSessions: mgr.maxSessions,
          sessions: mgr.listSessions(cwdFilter ? { cwd: cwdFilter } : {})
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/terminal/sessions') {
        const mgr = this._requireDep(this.ptyManager, 'PTY_MANAGER');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = await mgr.createOrGetSession(body);
        if (result.ok && channel === 'cloudflare' && result.session?.sessionId) {
          const ttlMs = 300_000;
          result.writeConfirmToken = createConfirmToken(this.confirmSecret, {
            action: `PTY_WRITE:${result.session.sessionId}`,
            ttlMs
          });
          result.writeConfirmExpiresAt = Date.now() + ttlMs;
        }
        sendActionResult(res, result, result.created ? 201 : 200);
        return;
      }

      if (method === 'GET' && (match = pathname.match(/^\/api\/v1\/terminal\/sessions\/([^/]+)\/stream$/))) {
        const mgr = this._requireDep(this.ptyManager, 'PTY_MANAGER');
        const sessionId = decodeURIComponent(match[1]);
        const rawAfterSeq = req.headers['last-event-id'] ?? urlObj.searchParams.get('afterSeq');
        const afterSeq = rawAfterSeq !== undefined && rawAfterSeq !== null && String(rawAfterSeq).trim() !== ''
          ? Number(rawAfterSeq)
          : null;

        let headersWritten = false;
        let closed = false;
        let heartbeatTimer = null;
        const closeListeners = [];

        const ensureHeaders = () => {
          if (headersWritten) return;
          headersWritten = true;
          req.setTimeout?.(0);
          res.setTimeout?.(0);
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no',
            ...SECURITY_HEADERS
          });
          res.write(': connected\n\n');
          heartbeatTimer = setInterval(() => {
            if (!closed && !res.writableEnded) {
              try { res.write(formatSseFrame({ event: 'heartbeat', data: { ts: Date.now() } })); } catch { client.close(); }
            }
          }, this.heartbeatIntervalMs);
          heartbeatTimer.unref?.();
        };

        const client = {
          sendOutput(seq, chunk, alive) {
            ensureHeaders();
            if (!closed && !res.writableEnded) {
              try {
                res.write(formatSseFrame({ id: seq, event: 'pty.output', data: { seq, chunk, alive } }));
              } catch {
                client.close();
              }
            }
          },
          sendExit(payload) {
            ensureHeaders();
            if (!closed && !res.writableEnded) {
              try {
                res.write(formatSseFrame({ event: 'pty.exit', data: payload }));
              } catch {}
            }
          },
          onClose(fn) {
            if (typeof fn === 'function') closeListeners.push(fn);
          },
          close() {
            if (closed) return;
            closed = true;
            if (heartbeatTimer) {
              clearInterval(heartbeatTimer);
              heartbeatTimer = null;
            }
            for (const fn of closeListeners) {
              try { fn(); } catch {}
            }
            try { if (headersWritten && !res.writableEnded) res.end(); } catch {}
          }
        };

        const attachRes = mgr.attachSseClient(sessionId, client, { afterSeq });
        if (!attachRes.ok) {
          sendActionResult(res, attachRes);
          return;
        }
        ensureHeaders();
        req.on('close', () => client.close());
        res.on('close', () => client.close());
        res.on('error', () => client.close());
        return;
      }

      if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/terminal\/sessions\/([^/]+)\/input$/))) {
        const mgr = this._requireDep(this.ptyManager, 'PTY_MANAGER');
        const sessionId = decodeURIComponent(match[1]);
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = mgr.writeInput(sessionId, body.data);
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/terminal\/sessions\/([^/]+)\/resize$/))) {
        const mgr = this._requireDep(this.ptyManager, 'PTY_MANAGER');
        const sessionId = decodeURIComponent(match[1]);
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = mgr.resizeSession(sessionId, body.cols, body.rows);
        sendActionResult(res, result);
        return;
      }

      if (method === 'DELETE' && (match = pathname.match(/^\/api\/v1\/terminal\/sessions\/([^/]+)$/))) {
        const mgr = this._requireDep(this.ptyManager, 'PTY_MANAGER');
        const sessionId = decodeURIComponent(match[1]);
        const result = mgr.closeSession(sessionId);
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/side-chat/completions') {
        const svc = this._requireDep(this.sideChatService, 'SIDE_CHAT_SERVICE');
        const body = await readJsonBody(req, this.maxBodyBytes);
        await svc.handleCompletionStream(req, res, body);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/side-chat/cancel') {
        const svc = this._requireDep(this.sideChatService, 'SIDE_CHAT_SERVICE');
        const body = await readJsonBody(req, this.maxBodyBytes);
        const result = svc.cancel(body.requestId);
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/tasks') {
        const mgr = this._requireDep(this.taskManager, 'TASK_MANAGER');
        const sessionId = String(urlObj.searchParams.get('sessionId') || '').trim() || null;
        const project = String(urlObj.searchParams.get('project') || '').trim() || null;
        const result = await mgr.listTasks({ sessionId, project });
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && (match = pathname.match(/^\/api\/v1\/tasks\/([^/]+)$/))) {
        const mgr = this._requireDep(this.taskManager, 'TASK_MANAGER');
        const taskId = decodeURIComponent(match[1]);
        const result = await mgr.getTaskDetail(taskId);
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/tasks\/([^/]+)\/stop$/))) {
        const mgr = this._requireDep(this.taskManager, 'TASK_MANAGER');
        const taskId = decodeURIComponent(match[1]);
        const result = await mgr.stopTask(taskId);
        if (result?.ok) {
          const listRes = await mgr.listTasks().catch(() => null);
          this.broadcast('task.updated', {
            runningCount: listRes?.totalRunningCount ?? listRes?.runningCount ?? 0,
            taskId,
            status: result.status
          });
        }
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/pet/state') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        if (typeof proxy.getPetState !== 'function') {
          sendJson(res, 200, { ok: true, available: false, state: null, scene: null, themes: [] });
          return;
        }
        const result = await proxy.getPetState();
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/pet/interact') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const body = await readJsonBody(req, Math.max(this.maxBodyBytes, 8 * 1024 * 1024));
        if (body?.action === 'import-theme' || body?.action === 'delete-theme') {
          if (!this._requireChannelPermission(req, res, 'POST', '/api/v1/pet/themes', channel)) {
            return;
          }
        }
        if (typeof proxy.interactPet !== 'function') {
          sendJson(res, 404, { ok: false, error: 'PET_SERVICE_UNAVAILABLE' });
          return;
        }
        const result = await proxy.interactPet(body || {});
        sendActionResult(res, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/pet/themes') {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const body = await readJsonBody(req, Math.max(this.maxBodyBytes, 8 * 1024 * 1024));
        if (typeof proxy.interactPet !== 'function') {
          sendJson(res, 404, { ok: false, error: 'PET_SERVICE_UNAVAILABLE' });
          return;
        }
        const result = await proxy.interactPet({ ...(body || {}), action: 'import-theme' });
        sendActionResult(res, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/approvals') {
        if (!this.approvalsClient || typeof this.approvalsClient.list !== 'function') {
          sendJson(res, 200, {
            ok: true,
            available: false,
            items: [],
            pendingCount: 0,
            updatedAt: new Date().toISOString()
          });
          return;
        }
        const filters = {};
        const status = urlObj.searchParams.get('status')?.trim();
        const sessionId = urlObj.searchParams.get('sessionId')?.trim();
        const worktreePath = urlObj.searchParams.get('worktreePath')?.trim();
        const rawLimit = Number(urlObj.searchParams.get('limit'));
        if (status) filters.status = status;
        if (sessionId) filters.sessionId = sessionId;
        if (worktreePath) filters.worktreePath = worktreePath;
        if (Number.isInteger(rawLimit) && rawLimit > 0) filters.limit = rawLimit;
        const items = await Promise.resolve(this.approvalsClient.list(filters));
        const list = Array.isArray(items) ? items : [];
        let pendingCount = list.filter((item) => item && item.status === 'pending').length;
        if (status && status !== 'pending') {
          const allPending = await Promise.resolve(this.approvalsClient.list({ status: 'pending' }));
          pendingCount = Array.isArray(allPending) ? allPending.length : 0;
        }
        sendJson(res, 200, {
          ok: true,
          available: true,
          items: list,
          pendingCount,
          updatedAt: new Date().toISOString()
        });
        return;
      }

      if (method === 'POST' && (match = pathname.match(/^\/api\/v1\/approvals\/([^/]+)\/resolve$/))) {
        const approvalId = decodeURIComponent(match[1]);
        const body = await readJsonBody(req, this.maxBodyBytes);
        const decision = typeof body.decision === 'string' ? body.decision.trim() : '';
        if (decision !== 'approved' && decision !== 'rejected') {
          sendJson(res, 400, { ok: false, error: 'INVALID_APPROVAL_DECISION' });
          return;
        }
        if (!this.approvalsClient || typeof this.approvalsClient.resolve !== 'function') {
          sendJson(res, 503, { ok: false, error: 'APPROVALS_UNAVAILABLE' });
          return;
        }
        const reason = typeof body.reason === 'string' && body.reason.trim()
          ? body.reason.trim().slice(0, 500)
          : undefined;
        const actor = typeof body.actor === 'string' && body.actor.trim()
          ? body.actor.trim().slice(0, 128)
          : `web:${channel}`;
        try {
          const record = await Promise.resolve(this.approvalsClient.resolve(approvalId, {
            decision,
            channel: 'web',
            actor,
            ...(reason ? { reason } : {})
          }));
          sendJson(res, 200, {
            ok: true,
            alreadyResolved: false,
            record
          });
        } catch (err) {
          const code = err?.code || '';
          const msg = String(err?.message || '');
          if (code === 'APPROVAL_ALREADY_RESOLVED' || msg.includes('APPROVAL_ALREADY_RESOLVED')) {
            let latest = null;
            if (typeof this.approvalsClient.get === 'function') {
              try {
                latest = await Promise.resolve(this.approvalsClient.get(approvalId));
              } catch {}
            }
            sendJson(res, 409, {
              ok: false,
              error: 'APPROVAL_ALREADY_RESOLVED',
              alreadyResolved: true,
              record: latest
            });
            return;
          }
          if (code === 'APPROVAL_NOT_FOUND' || msg.includes('APPROVAL_NOT_FOUND')) {
            sendJson(res, 404, { ok: false, error: 'APPROVAL_NOT_FOUND', message: msg });
            return;
          }
          throw err;
        }
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/worktree-sessions') {
        if (!this.worktreeSessionsClient || typeof this.worktreeSessionsClient.list !== 'function') {
          sendJson(res, 200, {
            ok: true,
            available: false,
            exposure: { enabled: true, mode: 'all', includePaths: [], excludePaths: [] },
            items: [],
            count: 0,
            updatedAt: new Date().toISOString()
          });
          return;
        }
        const filters = {};
        const repoRoot = urlObj.searchParams.get('repoRoot')?.trim();
        const worktreePath = urlObj.searchParams.get('worktreePath')?.trim();
        const status = urlObj.searchParams.get('status')?.trim();
        const refresh = urlObj.searchParams.get('refresh');
        if (repoRoot) filters.repoRoot = repoRoot;
        if (worktreePath) filters.worktreePath = worktreePath;
        if (status) filters.status = status;
        if (refresh === '1' || refresh === 'true') filters.refresh = true;
        const snapshot = await Promise.resolve(this.worktreeSessionsClient.list(filters));
        sendJson(res, 200, {
          ok: true,
          available: true,
          ...(snapshot && typeof snapshot === 'object' ? snapshot : { items: [], count: 0 })
        });
        return;
      }

      if (method === 'DELETE' && (match = pathname.match(/^\/api\/v1\/pet\/themes\/([^/]+)$/))) {
        const proxy = this._requireDep(this.hostProxy, 'HOST_PROXY');
        const themeId = decodeURIComponent(match[1]);
        if (typeof proxy.interactPet !== 'function') {
          sendJson(res, 404, { ok: false, error: 'PET_SERVICE_UNAVAILABLE' });
          return;
        }
        const result = await proxy.interactPet({ action: 'delete-theme', themeId });
        sendActionResult(res, result);
        return;
      }

      sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
    } catch (err) {
      const isHarnessRoute = pathname.startsWith('/api/v1/sessions') || pathname === '/api/v1/models';
      const defaultStatus = isHarnessRoute ? 502 : 500;
      const status = Number.isInteger(err?.statusCode) ? err.statusCode : defaultStatus;
      const rawCode = typeof err?.code === 'string' && err.code.trim()
        ? err.code.trim()
        : (typeof err?.code === 'number' && Number.isFinite(err.code) ? `ERROR_${err.code}` : '');
      const rawMessage = typeof err?.message === 'string' && err.message.trim()
        ? err.message.trim()
        : '';
      let error = rawCode || rawMessage || 'INTERNAL_ERROR';
      if (status === 502 && error === 'HTTP_502') {
        error = 'UPSTREAM_BAD_GATEWAY';
      }
      sendJson(res, status, {
        ok: false,
        error,
        ...(rawMessage && rawMessage !== error ? { message: rawMessage } : {})
      });
    }
  }

  _handleSseStream(req, res, urlObj, channel = 'loopback') {
    const sessionId = String(urlObj.searchParams.get('sessionId') || '').trim() || null;
    const rawLastId = req.headers['last-event-id'] ?? urlObj.searchParams.get('lastEventId');

    req.setTimeout?.(0);
    res.setTimeout?.(0);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      ...SECURITY_HEADERS
    });
    res.write(': connected\n\n');

    if (rawLastId !== undefined && rawLastId !== null && String(rawLastId).trim() !== '') {
      const lastId = Number(rawLastId);
      if (Number.isInteger(lastId) && lastId >= 0) {
        if (this._ringBuffer.length > 0) {
          const oldestId = this._ringBuffer[0].id;
          const latestId = this._ringBuffer[this._ringBuffer.length - 1].id;
          if (lastId < oldestId - 1 || lastId > latestId) {
            res.write(formatSseFrame({
              event: 'session.resync',
              data: {
                reason: 'OUT_OF_WINDOW',
                lastEventId: lastId,
                oldestBufferedId: oldestId,
                latestEventId: latestId
              }
            }));
          } else {
            for (const entry of this._ringBuffer) {
              if (entry.id <= lastId) continue;
              if (sessionId && entry.sessionId && sessionId !== entry.sessionId) continue;
              res.write(formatSseFrame(entry));
            }
          }
        } else if (this._nextEventId > 0 && lastId !== this._nextEventId) {
          res.write(formatSseFrame({
            event: 'session.resync',
            data: {
              reason: 'OUT_OF_WINDOW',
              lastEventId: lastId,
              oldestBufferedId: null,
              latestEventId: this._nextEventId
            }
          }));
        }
      }
    }

    let closed = false;
    let heartbeatTimer = null;
    const client = {
      channel,
      sessionId,
      write(chunk) {
        if (!closed && !res.writableEnded) {
          try { res.write(chunk); } catch { client.close(); }
        }
      },
      close() {
        if (closed) return;
        closed = true;
        if (heartbeatTimer) {
          clearInterval(heartbeatTimer);
          heartbeatTimer = null;
        }
        thisRef._sseClients.delete(client);
        if (sessionId) {
          thisRef._maybeStopSessionPoller(sessionId);
        }
        try { if (!res.writableEnded) res.end(); } catch {}
      }
    };
    const thisRef = this;
    this._sseClients.add(client);
    if (sessionId) {
      this._ensureSessionPoller(sessionId, { touchFocus: true });
    }

    heartbeatTimer = setInterval(() => {
      client.write(formatSseFrame({ event: 'heartbeat', data: { ts: Date.now() } }));
    }, this.heartbeatIntervalMs);
    heartbeatTimer.unref?.();

    req.on('close', () => client.close());
    res.on('close', () => client.close());
    res.on('error', () => client.close());
  }

  _isRunningStatus(status) {
    return typeof status === 'string' && /RUNNING|GENERATING/i.test(status);
  }

  _hasSseClientForSession(sessionId) {
    for (const client of this._sseClients) {
      if (client.sessionId === sessionId) return true;
    }
    return false;
  }

  _shouldKeepSessionPoller(sessionId, entry) {
    if (!sessionId || !entry) return false;
    if (this._hasSseClientForSession(sessionId)) return true;
    const pendingQ = this._sessionQueues.get(sessionId);
    if (pendingQ && pendingQ.length > 0) return true;
    if (this._queueDispatching.has(sessionId)) return true;
    if (this._isRunningStatus(entry.lastStatus)) return true;
    return false;
  }

  _computeActivePollSessionIds(now = Date.now()) {
    if (this.maxActivePollSessions <= 0) {
      return new Set();
    }
    const candidates = [];
    for (const [sid, entry] of this._sessionPollers.entries()) {
      const inBurst = entry.burstUntil > 0 && now < entry.burstUntil;
      if (this._isRunningStatus(entry.lastStatus) || inBurst) {
        candidates.push({
          sid,
          hasSseClient: this._hasSseClientForSession(sid) ? 1 : 0,
          lastFocusedSeq: entry.lastFocusedSeq || 0
        });
      }
    }
    if (candidates.length <= this.maxActivePollSessions) {
      return new Set(candidates.map((c) => c.sid));
    }
    candidates.sort((a, b) => (
      b.hasSseClient - a.hasSseClient ||
      b.lastFocusedSeq - a.lastFocusedSeq
    ));
    return new Set(candidates.slice(0, this.maxActivePollSessions).map((c) => c.sid));
  }

  _computePollerDelayMs(entry, isActiveSlot, isFocused = false) {
    const baseMs = isActiveSlot
      ? (isFocused ? this.focusedDeltaPollIntervalMs : this.activeDeltaPollIntervalMs)
      : this.idleDeltaPollIntervalMs;
    if (baseMs <= 0) return 0;
    if (entry.consecutiveFailures > 0) {
      const exp = Math.min(entry.consecutiveFailures, 20);
      const maxBackoff = Math.max(this.maxPollBackoffMs, baseMs);
      return Math.min(maxBackoff, baseMs * (2 ** exp));
    }
    return baseMs;
  }

  _scheduleSessionPoller(sessionId, entry, delayMs, { forceReschedule = false } = {}) {
    if (!entry || this._sessionPollers.get(sessionId) !== entry) return;
    if (delayMs <= 0) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = null;
      entry.currentIntervalMs = 0;
      return;
    }
    if (!forceReschedule && entry.timer && entry.currentIntervalMs === delayMs) return;
    if (entry.timer) clearTimeout(entry.timer);
    entry.currentIntervalMs = delayMs;
    entry.timer = setTimeout(() => {
      if (this._sessionPollers.get(sessionId) !== entry) return;
      entry.timer = null;
      void this._pollSessionDelta(sessionId);
    }, delayMs);
    entry.timer.unref?.();
  }

  _rebalanceSessionPollers(forceSessionId = null) {
    const now = Date.now();
    const activeIds = this._computeActivePollSessionIds(now);
    for (const [sid, entry] of this._sessionPollers.entries()) {
      if (entry.running) continue;
      if (entry.consecutiveFailures > 0 && entry.timer && sid !== forceSessionId) {
        continue;
      }
      const isActiveSlot = activeIds.has(sid);
      const isFocused = isActiveSlot && this._hasSseClientForSession(sid);
      const delayMs = this._computePollerDelayMs(entry, isActiveSlot, isFocused);
      this._scheduleSessionPoller(sid, entry, delayMs, {
        forceReschedule: sid === forceSessionId || !entry.timer
      });
    }
  }

  _syncSessionPollerInterval(sessionId, entry, _isRunningNow = false) {
    if (!entry || this._sessionPollers.get(sessionId) !== entry) return;
    this._rebalanceSessionPollers(sessionId);
  }

  _ensureSessionPoller(sessionId, { touchFocus = false } = {}) {
    if (!sessionId || this.idleDeltaPollIntervalMs <= 0 || typeof this.harnessAdapter?.pollDelta !== 'function') {
      return;
    }
    const existing = this._sessionPollers.get(sessionId);
    if (existing) {
      if (touchFocus) {
        existing.lastFocusedSeq = ++this._pollerFocusSeq;
        this._rebalanceSessionPollers();
      }
      return;
    }
    const entry = {
      timer: null,
      running: false,
      lastStatus: undefined,
      pending: false,
      burstUntil: 0,
      currentIntervalMs: 0,
      consecutiveFailures: 0,
      lastFocusedSeq: touchFocus ? ++this._pollerFocusSeq : 0
    };
    this._sessionPollers.set(sessionId, entry);
    void this._pollSessionDelta(sessionId);
    this._rebalanceSessionPollers();
  }

  _nudgeSessionPoller(sessionId) {
    const entry = this._sessionPollers.get(sessionId);
    if (!entry) return;
    entry.burstUntil = Date.now() + this.burstWindowMs;
    if (entry.running) {
      entry.pending = true;
      this._rebalanceSessionPollers();
      return;
    }
    if (entry.consecutiveFailures > 0) {
      this._rebalanceSessionPollers();
      return;
    }
    void this._pollSessionDelta(sessionId);
    this._rebalanceSessionPollers();
  }

  _maybeStopSessionPoller(sessionId) {
    if (!sessionId) return;
    const entry = this._sessionPollers.get(sessionId);
    if (!entry) return;
    if (this._shouldKeepSessionPoller(sessionId, entry)) {
      this._rebalanceSessionPollers();
      return;
    }
    if (entry.running) {
      if (entry.timer) {
        clearTimeout(entry.timer);
        entry.timer = null;
      }
      return;
    }
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = null;
    this._sessionPollers.delete(sessionId);
    this._rebalanceSessionPollers();
  }

  _stopSessionPoller(sessionId) {
    if (!sessionId) return;
    this._sessionQueues.delete(sessionId);
    const inFlight = this._inFlightSessionPolls.get(sessionId);
    if (inFlight) {
      inFlight.invalidated = true;
    }
    const entry = this._sessionPollers.get(sessionId);
    if (!entry) return;
    entry.deleted = true;
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = null;
    entry.pending = false;
    this._sessionPollers.delete(sessionId);
    this._rebalanceSessionPollers();
  }

  _listQueue(sessionId) {
    const id = typeof sessionId === 'string' ? sessionId.trim() : '';
    const queue = this._sessionQueues.get(id);
    return queue ? queue.map((item) => ({ ...item })) : [];
  }

  async _isSessionCurrentlyRunning(sessionId, adapter) {
    const poller = this._sessionPollers.get(sessionId);
    if (poller && poller.lastStatus !== undefined) {
      return this._isRunningStatus(poller.lastStatus);
    }
    if (typeof adapter?.listSessions === 'function') {
      try {
        const res = await adapter.listSessions({ limit: 80 });
        const sessions = Array.isArray(res?.sessions) ? res.sessions : [];
        const matched = sessions.find((s) => s && (s.cascadeId === sessionId || s.id === sessionId));
        if (matched && matched.status !== undefined) {
          return this._isRunningStatus(matched.status);
        }
      } catch {
        // Fall through
      }
    }
    if (typeof adapter?.getSessionDetail === 'function') {
      try {
        const detail = await adapter.getSessionDetail(sessionId);
        if (detail?.session?.status !== undefined) {
          return this._isRunningStatus(detail.session.status);
        }
      } catch {
        // Fall through
      }
    }
    return false;
  }

  _enqueueMessage(sessionId, body) {
    const id = String(sessionId || '').trim();
    const queueId = crypto.randomUUID();
    const now = Date.now();
    const entry = {
      id: queueId,
      queueId,
      sessionId: id,
      cascadeId: id,
      text: String(body?.text || ''),
      modelId: body?.modelId || undefined,
      thinkingLevel: body?.thinkingLevel ?? undefined,
      mode: body?.mode || undefined,
      images: Array.isArray(body?.images) && body.images.length > 0 ? body.images : undefined,
      attachments: Array.isArray(body?.attachments) && body.attachments.length > 0 ? body.attachments : undefined,
      dispatchMode: 'queue',
      status: 'queued',
      createdAt: now,
      enqueuedAt: now
    };
    let queue = this._sessionQueues.get(id);
    if (!queue) {
      queue = [];
      this._sessionQueues.set(id, queue);
    }
    queue.push(entry);
    const snapshot = queue.map((q) => ({ ...q }));
    this.broadcast('queue.update', {
      cascadeId: id,
      sessionId: id,
      action: 'enqueued',
      item: { ...entry },
      remaining: snapshot.length,
      queue: snapshot
    }, { sessionId: id });
    this._ensureSessionPoller(id);
    return { queueId, item: { ...entry }, queue: snapshot };
  }

  _removeQueuedMessage(sessionId, queueId) {
    const id = String(sessionId || '').trim();
    const qid = String(queueId || '').trim();
    const queue = this._sessionQueues.get(id);
    if (!queue) {
      return { ok: true, removed: false, cascadeId: id, queueId: qid, queue: [] };
    }
    const idx = queue.findIndex((item) => item.queueId === qid || item.id === qid);
    if (idx < 0) {
      return { ok: true, removed: false, cascadeId: id, queueId: qid, queue: queue.map((q) => ({ ...q })) };
    }
    const [removedItem] = queue.splice(idx, 1);
    if (queue.length === 0) {
      this._sessionQueues.delete(id);
    }
    const snapshot = queue.map((q) => ({ ...q }));
    this.broadcast('queue.update', {
      cascadeId: id,
      sessionId: id,
      action: 'removed',
      item: removedItem,
      remaining: snapshot.length,
      queue: snapshot
    }, { sessionId: id });
    this._maybeStopSessionPoller(id);
    return {
      ok: true,
      removed: true,
      cascadeId: id,
      queueId: removedItem.queueId,
      item: removedItem,
      queue: snapshot
    };
  }

  async _steerQueuedMessage(sessionId, queueId, adapter) {
    const id = String(sessionId || '').trim();
    const qid = String(queueId || '').trim();
    const queue = this._sessionQueues.get(id);
    if (!queue) {
      return { ok: false, statusCode: 404, error: 'QUEUE_ITEM_NOT_FOUND', cascadeId: id, queue: [] };
    }
    const idx = queue.findIndex((item) => item.queueId === qid || item.id === qid);
    if (idx < 0) {
      return { ok: false, statusCode: 404, error: 'QUEUE_ITEM_NOT_FOUND', cascadeId: id, queue: queue.map((q) => ({ ...q })) };
    }
    const [removedItem] = queue.splice(idx, 1);
    if (queue.length === 0) {
      this._sessionQueues.delete(id);
    }
    const snapshot = queue.map((q) => ({ ...q }));
    const steerItem = { ...removedItem, dispatchMode: 'steer' };
    const result = await adapter.sendMessage(id, {
      text: steerItem.text,
      modelId: steerItem.modelId,
      thinkingLevel: steerItem.thinkingLevel,
      mode: steerItem.mode,
      images: steerItem.images,
      attachments: steerItem.attachments,
      dispatchMode: 'steer'
    });
    if (!result || result.ok !== false) {
      this.workspaceMetaStore?.unarchiveOnSendMessage?.(id);
      this._nudgeSessionPoller(id);
    }
    this.broadcast('queue.update', {
      cascadeId: id,
      sessionId: id,
      action: 'steered',
      item: steerItem,
      remaining: snapshot.length,
      queue: snapshot,
      result
    }, { sessionId: id });
    this._maybeStopSessionPoller(id);
    return {
      ok: true,
      steered: true,
      cascadeId: id,
      queueId: removedItem.queueId,
      item: steerItem,
      queue: snapshot,
      result
    };
  }

  async _dispatchNextQueuedMessage(sessionId) {
    const id = String(sessionId || '').trim();
    if (!id || this._queueDispatching.has(id) || typeof this.harnessAdapter?.sendMessage !== 'function') {
      return;
    }
    const queue = this._sessionQueues.get(id);
    if (!queue || queue.length === 0) return;

    this._queueDispatching.add(id);
    const item = queue.shift();
    if (queue.length === 0) {
      this._sessionQueues.delete(id);
    }
    const snapshot = queue.map((q) => ({ ...q }));
    this.broadcast('queue.update', {
      cascadeId: id,
      sessionId: id,
      action: 'dispatching',
      item: { ...item, status: 'sending' },
      remaining: snapshot.length,
      queue: snapshot
    }, { sessionId: id });

    try {
      const result = await this.harnessAdapter.sendMessage(id, {
        text: item.text,
        modelId: item.modelId,
        thinkingLevel: item.thinkingLevel,
        mode: item.mode,
        images: item.images,
        attachments: item.attachments,
        dispatchMode: 'steer'
      });
      if (!result || result.ok !== false) {
        this.workspaceMetaStore?.unarchiveOnSendMessage?.(id);
      }
      this.broadcast('queue.update', {
        cascadeId: id,
        sessionId: id,
        action: 'dispatched',
        item,
        remaining: snapshot.length,
        queue: snapshot,
        result
      }, { sessionId: id });
      this._nudgeSessionPoller(id);
    } catch (err) {
      this.broadcast('queue.update', {
        cascadeId: id,
        sessionId: id,
        action: 'failed',
        item: { ...item, status: 'failed', error: err?.message || 'QUEUE_DISPATCH_FAILED' },
        remaining: snapshot.length,
        queue: snapshot,
        error: err?.message || 'QUEUE_DISPATCH_FAILED'
      }, { sessionId: id });
    } finally {
      this._queueDispatching.delete(id);
      this._maybeStopSessionPoller(id);
    }
  }

  _stopAllSessionPollers() {
    for (const entry of this._sessionPollers.values()) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = null;
    }
    this._sessionPollers.clear();
  }

  _finalizeSessionPoll(sessionId, entry) {
    entry.running = false;
    if (this._sessionPollers.get(sessionId) !== entry) return;
    if (!this._shouldKeepSessionPoller(sessionId, entry)) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = null;
      this._sessionPollers.delete(sessionId);
      this._rebalanceSessionPollers();
    } else if (entry.consecutiveFailures > 0) {
      entry.pending = false;
      this._rebalanceSessionPollers(sessionId);
    } else if (entry.pending) {
      entry.pending = false;
      void this._pollSessionDelta(sessionId);
      this._rebalanceSessionPollers();
    } else {
      this._rebalanceSessionPollers(sessionId);
    }
  }

  _applySessionPollResult(sessionId, entry, res) {
    if (res && res.ok === false) {
      if (isSessionNotFoundError(res)) {
        this._stopSessionPoller(sessionId);
        return;
      }
      entry.consecutiveFailures += 1;
      return;
    }
    entry.consecutiveFailures = 0;
    let isRunningNow = this._isRunningStatus(entry.lastStatus);
    if (res) {
      isRunningNow = this._isRunningStatus(res.status);
    }
    if (res && (res.hasChanges || res.status !== entry.lastStatus)) {
      const wasRunning = this._isRunningStatus(entry.lastStatus);
      entry.lastStatus = res.status;
      this.broadcast('session.delta', {
        cascadeId: sessionId,
        status: res.status,
        totalSteps: res.totalSteps,
        stepOffset: res.stepOffset,
        events: res.events || []
      }, { sessionId });
      if (wasRunning && !isRunningNow && this.workspaceMetaStore) {
        this.workspaceMetaStore.recordSessionCompletion?.(sessionId, { stepCount: res.totalSteps });
        this.onReadStateChanged?.();
        this.broadcast('state.patch', {
          key: 'state:session.readState@1',
          value: {
            ...(this.workspaceMetaStore.getReadStateSnapshot?.() || {}),
            completedSessionId: sessionId
          }
        });
      }
    }
    if (!isRunningNow && this._sessionQueues.get(sessionId)?.length > 0) {
      void this._dispatchNextQueuedMessage(sessionId);
    }
  }

  _handleSessionPollError(sessionId, entry, err) {
    if (this._sessionPollers.get(sessionId) !== entry) return;
    if (isSessionNotFoundError(err)) {
      this._stopSessionPoller(sessionId);
      return;
    }
    entry.consecutiveFailures += 1;
  }

  async _pollSessionDelta(sessionId) {
    const entry = this._sessionPollers.get(sessionId);
    if (!entry || typeof this.harnessAdapter?.pollDelta !== 'function') return;
    if (entry.running) {
      entry.pending = true;
      return;
    }
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    entry.running = true;
    const existingInFlight = this._inFlightSessionPolls.get(sessionId);
    if (existingInFlight) {
      try {
        const res = await existingInFlight.promise;
        if (existingInFlight.invalidated) return;
        if (this._sessionPollers.get(sessionId) === entry) {
          this._applySessionPollResult(sessionId, entry, res);
        }
      } catch (err) {
        if (existingInFlight.invalidated) return;
        this._handleSessionPollError(sessionId, entry, err);
      } finally {
        this._finalizeSessionPoll(sessionId, entry);
      }
      return;
    }
    let pollPromise;
    try {
      pollPromise = Promise.resolve(this.harnessAdapter.pollDelta(sessionId));
    } catch (syncErr) {
      pollPromise = Promise.reject(syncErr);
    }
    const inFlightRecord = { promise: null, invalidated: false };
    const tracked = pollPromise.finally(() => {
      if (this._inFlightSessionPolls.get(sessionId) === inFlightRecord) {
        this._inFlightSessionPolls.delete(sessionId);
      }
    });
    tracked.catch(() => {});
    inFlightRecord.promise = tracked;
    this._inFlightSessionPolls.set(sessionId, inFlightRecord);
    try {
      const res = await pollPromise;
      if (inFlightRecord.invalidated) return;
      if (this._sessionPollers.get(sessionId) !== entry) {
        if (
          !entry.deleted &&
          !this._sessionPollers.has(sessionId) &&
          res &&
          res.ok !== false &&
          res.hasChanges &&
          Array.isArray(res.events) &&
          res.events.length > 0
        ) {
          this.broadcast('session.delta', {
            cascadeId: sessionId,
            status: res.status,
            totalSteps: res.totalSteps,
            stepOffset: res.stepOffset,
            events: res.events
          }, { sessionId });
        }
        return;
      }
      this._applySessionPollResult(sessionId, entry, res);
    } catch (err) {
      if (inFlightRecord.invalidated) return;
      this._handleSessionPollError(sessionId, entry, err);
    } finally {
      this._finalizeSessionPoll(sessionId, entry);
    }
  }

  _buildHtmlCsp(req, nonce) {
    const cleanNonce = String(nonce || '').replace(/[^A-Za-z0-9+/=_-]/g, '');
    const connectOrigins = new Set(["'self'"]);
    const reqHost = String(req?.headers?.host || '').trim();
    if (isSafeHostHeader(reqHost)) {
      const isHttps =
        String(req?.headers?.['x-forwarded-proto'] || '').toLowerCase().includes('https') ||
        String(req?.headers?.['x-agy-proxy-channel'] || '').trim().toLowerCase() === 'cloudflare' ||
        Boolean(req?.socket?.encrypted);
      if (isHttps) {
        connectOrigins.add(`wss://${reqHost}`);
      } else {
        connectOrigins.add(`ws://${reqHost}`);
        connectOrigins.add(`wss://${reqHost}`);
      }
    }
    try {
      const endpoints = this.getChannelEndpoints() || {};
      for (const meta of Object.values(endpoints)) {
        if (!meta || typeof meta !== 'object') continue;
        for (const candidate of [meta.origin, meta.probeUrl, meta.url]) {
          if (!candidate || typeof candidate !== 'string') continue;
          try {
            const u = new URL(candidate);
            if (u.protocol === 'http:' || u.protocol === 'https:') {
              connectOrigins.add(u.origin);
            }
          } catch {}
        }
      }
    } catch {}
    const scriptSrc = cleanNonce ? `'self' 'nonce-${cleanNonce}'` : "'self'";
    return [
      "default-src 'self'",
      `script-src ${scriptSrc}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      `connect-src ${Array.from(connectOrigins).join(' ')}`,
      "frame-src 'self' blob: data:",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'"
    ].join('; ');
  }

  _serveStatic(res, method, pathname, extraHeaders = {}) {
    if (!this.staticDir || !fs.existsSync(this.staticDir)) {
      sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
      return;
    }

    const realRoot = workspaceOrg.resolveRealPath(this.staticDir);
    let cleanRel = '/';
    try {
      cleanRel = decodeURIComponent(pathname || '/');
    } catch {
      sendJson(res, 400, { ok: false, error: 'INVALID_PATH' });
      return;
    }

    const normalizedRel = cleanRel.replace(/^\/+/, '');
    const candidate = path.resolve(realRoot, normalizedRel || 'index.html');
    if (!workspaceOrg.isSameOrInside(candidate, realRoot)) {
      sendJson(res, 403, { ok: false, error: 'FORBIDDEN' });
      return;
    }

    let targetFile = null;
    if (fs.existsSync(candidate)) {
      const realTarget = workspaceOrg.resolveRealPath(candidate);
      if (workspaceOrg.isSameOrInside(realTarget, realRoot)) {
        const st = fs.statSync(realTarget);
        if (st.isFile()) {
          targetFile = realTarget;
        } else if (st.isDirectory()) {
          const dirIndex = path.join(realTarget, 'index.html');
          if (fs.existsSync(dirIndex) && fs.statSync(dirIndex).isFile()) {
            targetFile = workspaceOrg.resolveRealPath(dirIndex);
          }
        }
      }
    }

    if (!targetFile && !path.extname(normalizedRel)) {
      const spaIndex = path.join(realRoot, 'index.html');
      if (fs.existsSync(spaIndex) && fs.statSync(spaIndex).isFile()) {
        targetFile = workspaceOrg.resolveRealPath(spaIndex);
      }
    }

    if (!targetFile || !workspaceOrg.isSameOrInside(targetFile, realRoot)) {
      sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
      return;
    }

    const ext = path.extname(targetFile).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const relFromRoot = path.relative(realRoot, targetFile).split(path.sep).join('/');
    const isImmutableAsset = relFromRoot.startsWith('assets/');
    const stat = fs.statSync(targetFile);
    let content = fs.readFileSync(targetFile);
    /** @type {Record<string, any>} */
    const headers = {
      'Content-Type': contentType,
      ...SECURITY_HEADERS,
      'Cache-Control': isImmutableAsset ? 'public, max-age=31536000, immutable' : 'no-store'
    };
    const isHtml = ext === '.html';
    if (isHtml) {
      const nonce = crypto.randomBytes(16).toString('base64');
      const htmlWithNonce = content.toString('utf8').replace(
        /<script(?![^>]*\bnonce=)([^>]*)>/gi,
        `<script nonce="${nonce}"$1>`
      );
      content = Buffer.from(htmlWithNonce, 'utf8');
      headers['Content-Security-Policy'] = this._buildHtmlCsp(res.req, nonce);
      Object.assign(headers, extraHeaders);
    }
    if (COMPRESSIBLE_STATIC_EXTS.has(ext) && content.byteLength >= GZIP_MIN_BYTES && acceptsGzip(res.req)) {
      const gz = isHtml
        ? zlib.gzipSync(content, { level: 6 })
        : getCachedGzip(`web:${targetFile}:${stat.mtimeMs}:${stat.size}`, content);
      headers['Content-Encoding'] = 'gzip';
      headers['Content-Length'] = String(gz.byteLength);
      headers.Vary = mergeVaryHeader(headers.Vary, 'Accept-Encoding');
      res.writeHead(200, headers);
      if (method === 'HEAD') {
        res.end();
        return;
      }
      res.end(gz);
      return;
    }
    headers['Content-Length'] = String(content.length);
    res.writeHead(200, headers);
    if (method === 'HEAD') {
      res.end();
      return;
    }
    res.end(content);
  }
}

function createWebServer(options = {}) {
  return new WebServer(options);
}

module.exports = {
  ALLOWED_LOOPBACK_HOSTS,
  SECURITY_HEADERS,
  isLoopbackSameOrigin,
  requiredPermissionFor,
  WebServer,
  createWebServer
};
