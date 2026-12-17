// @ts-check
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const zlib = require('zlib');
const crypto = require('crypto');

const MAX_HTML_BYTES = 32 * 1024 * 1024;
const MAX_BOOTSTRAP_BODY_BYTES = 64 * 1024;
const SESSION_COOKIE_NAME = 'agy_daddy_hub_sid';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_SESSIONS = 256;
const BOOTSTRAP_RETRY_ATTEMPTS = 40;
const BOOTSTRAP_RETRY_BASE_MS = 300;
const BOOTSTRAP_RETRY_MAX_MS = 1500;

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade'
]);

function decompressBody(buffer, contentEncoding) {
  const enc = String(contentEncoding || '').trim().toLowerCase();
  if (!enc || enc === 'identity') return buffer;
  if (enc === 'gzip' || enc === 'x-gzip') {
    return zlib.gunzipSync(buffer);
  }
  if (enc === 'deflate') {
    return zlib.inflateSync(buffer);
  }
  if (enc === 'br') {
    return zlib.brotliDecompressSync(buffer);
  }
  return buffer;
}

function buildThinBootstrapScript() {
  return `<script data-agy-daddy-hub-bootstrap="1">(function(){
'use strict';
if (window.__AGY_DADDY_HUB_BOOTSTRAPPED__) return;
window.__AGY_DADDY_HUB_BOOTSTRAPPED__ = true;
var attempt = 0;
var MAX_ATTEMPTS = ${BOOTSTRAP_RETRY_ATTEMPTS};
var BASE_DELAY_MS = ${BOOTSTRAP_RETRY_BASE_MS};
var MAX_DELAY_MS = ${BOOTSTRAP_RETRY_MAX_MS};
function delay(ms) {
  return new Promise(function(resolve) { setTimeout(resolve, ms); });
}
function loadScript(src) {
  return new Promise(function(resolve, reject) {
    var s = document.createElement('script');
    s.src = src;
    s.async = false;
    s.onload = function() { resolve(true); };
    s.onerror = function() { reject(new Error('Failed to load ' + src)); };
    (document.head || document.documentElement || document.body).appendChild(s);
  });
}
function runPluginScript(code) {
  try {
    var fn = new Function(String(code || ''));
    return Promise.resolve(fn());
  } catch (err) {
    return Promise.reject(err);
  }
}
function requestBootstrap() {
  return fetch('/__agy_daddy/bootstrap', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: '{}'
  }).then(function(res) {
    if (res.status === 401 || res.status === 403) {
      var err = new Error('Bootstrap unauthorized: ' + res.status);
      err.retryable = true;
      throw err;
    }
    if (!res.ok) throw new Error('Bootstrap failed: ' + res.status);
    return res.json();
  });
}
function mount(payload) {
  if (!payload || !payload.ok) throw new Error('Invalid bootstrap payload');
  var plugins = Array.isArray(payload.plugins) ? payload.plugins : [];
  var bootOpts = Object.assign({}, payload);
  delete bootOpts.ok;
  delete bootOpts.plugins;
  window.__AGY_DADDY_BOOT_OPTIONS__ = bootOpts;
  return loadScript('/__agy_daddy/host-renderer.js').then(function() {
    if (!window.__AGYDaddyHost && typeof window.createHostRuntime === 'function') {
      window.createHostRuntime(bootOpts);
    }
    var chain = Promise.resolve();
    plugins.forEach(function(item) {
      if (!item || !item.script) return;
      chain = chain.then(function() {
        return runPluginScript(item.script).catch(function() {});
      });
    });
    return chain;
  });
}
function retryOrWarn(err) {
  if (err && err.retryable && attempt < MAX_ATTEMPTS) {
    attempt++;
    var wait = Math.min(BASE_DELAY_MS * Math.pow(1.25, attempt), MAX_DELAY_MS);
    delay(wait).then(run);
    return;
  }
  if (typeof console !== 'undefined' && console.warn) {
    console.warn('[agy-daddy hub] bootstrap unavailable:', err && err.message ? err.message : err,
      '（请使用带 #t=<bootstrapToken> 的反代地址完成登录后刷新页面）');
  }
}
function run() {
  requestBootstrap().then(mount).catch(retryOrWarn);
}
run();
})();</script>`;
}

function injectHtmlBootstrap(html) {
  const snippet = buildThinBootstrapScript();
  const lower = html.toLowerCase();
  const bodyCloseIdx = lower.lastIndexOf('</body>');
  if (bodyCloseIdx !== -1) {
    return html.slice(0, bodyCloseIdx) + snippet + html.slice(bodyCloseIdx);
  }
  const htmlCloseIdx = lower.lastIndexOf('</html>');
  if (htmlCloseIdx !== -1) {
    return html.slice(0, htmlCloseIdx) + snippet + html.slice(htmlCloseIdx);
  }
  return html + snippet;
}

function appendSetCookie(existing, cookie) {
  if (!existing) return [cookie];
  return Array.isArray(existing) ? [...existing, cookie] : [existing, cookie];
}

function parseCookieHeader(header) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const part of String(header || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (!name) continue;
    out[name] = part.slice(idx + 1).trim();
  }
  return out;
}

function stripSessionCookie(header) {
  const parts = String(header || '').split(';').map((part) => part.trim()).filter(Boolean);
  const kept = parts.filter((part) => !part.startsWith(`${SESSION_COOKIE_NAME}=`));
  return kept.join('; ');
}

function stripSessionCookieValue(value) {
  if (Array.isArray(value)) {
    return value.map((item) => stripSessionCookie(item)).filter(Boolean);
  }
  return stripSessionCookie(value);
}

class HubProxyServer {
  /**
   * @param {{
   *   hubPort?: number,
   *   upstreamHost?: string,
   *   hostBundlePath?: string,
   *   bridge?: any,
   *   getBootstrapPayload?: () => Promise<Record<string, any>> | Record<string, any>
   * }} [options]
   */
  constructor(options = {}) {
    this.hubPort = Number(options.hubPort || 4400);
    this.upstreamHost = String(options.upstreamHost || '127.0.0.1');
    this.bindHost = '127.0.0.1';
    this.port = 0;
    this.hostBundlePath = options.hostBundlePath || path.resolve(__dirname, '..', '..', 'dist', 'host-renderer.js');
    this.bridge = options.bridge || null;
    this.getBootstrapPayload = typeof options.getBootstrapPayload === 'function' ? options.getBootstrapPayload : null;
    /** @type {Map<string, { createdAt: number, lastSeenAt: number }>} */
    this.sessions = new Map();
    /** @type {string[]} */
    this.registeredOrigins = [];
    /** @type {http.Server | null} */
    this.server = null;
    /** @type {Set<import('net').Socket>} */
    this.activeSockets = new Set();
  }

  get proxyOrigin() {
    return this.port ? `http://127.0.0.1:${this.port}` : '';
  }

  getAllowedProxyOrigins() {
    if (!this.port) return [];
    return [`http://127.0.0.1:${this.port}`, `http://localhost:${this.port}`];
  }

  isAllowedHostHeader(hostHeader) {
    const raw = String(hostHeader || '').trim().toLowerCase();
    if (!raw || !this.port) return false;
    return raw === `127.0.0.1:${this.port}` || raw === `localhost:${this.port}`;
  }

  isAllowedProxyOrigin(origin) {
    const raw = String(origin || '').trim();
    if (!raw || !this.port) return false;
    return raw === `http://127.0.0.1:${this.port}` || raw === `http://localhost:${this.port}`;
  }

  pruneSessions() {
    const now = Date.now();
    for (const [key, entry] of this.sessions.entries()) {
      if (now - entry.lastSeenAt > SESSION_TTL_MS) {
        this.sessions.delete(key);
      }
    }
  }

  issueSession() {
    this.pruneSessions();
    if (this.sessions.size >= MAX_SESSIONS) {
      const oldest = this.sessions.keys().next();
      if (!oldest.done) this.sessions.delete(oldest.value);
    }
    const now = Date.now();
    const sid = crypto.randomBytes(32).toString('hex');
    this.sessions.set(sid, { createdAt: now, lastSeenAt: now });
    return sid;
  }

  buildSessionCookie(sid) {
    return `${SESSION_COOKIE_NAME}=${sid}; Path=/; HttpOnly; SameSite=Strict`;
  }

  hasValidSession(req) {
    const cookies = parseCookieHeader(req.headers?.cookie);
    const sid = String(cookies[SESSION_COOKIE_NAME] || '');
    if (!sid) return false;
    const entry = this.sessions.get(sid);
    if (!entry) return false;
    if (Date.now() - entry.lastSeenAt > SESSION_TTL_MS) {
      this.sessions.delete(sid);
      return false;
    }
    entry.lastSeenAt = Date.now();
    return true;
  }

  rewriteForwardHeaders(reqHeaders, { forceIdentityEncoding = false, keepUpgrade = false } = {}) {
    /** @type {Record<string, string | string[]>} */
    const out = {};
    for (const [rawKey, val] of Object.entries(reqHeaders || {})) {
      if (val === undefined) continue;
      const key = rawKey.toLowerCase();
      if (!keepUpgrade && HOP_BY_HOP_HEADERS.has(key)) continue;
      if (key === 'host' || key === 'origin' || key === 'referer') continue;
      if (key === 'cookie') {
        const forwardedCookie = stripSessionCookieValue(val);
        if (Array.isArray(forwardedCookie) ? forwardedCookie.length > 0 : forwardedCookie) {
          out.cookie = forwardedCookie;
        }
        continue;
      }
      out[key] = val;
    }
    out.host = `127.0.0.1:${this.hubPort}`;
    if (reqHeaders?.origin) {
      out.origin = `http://127.0.0.1:${this.hubPort}`;
    }
    if (reqHeaders?.referer) {
      const ref = String(reqHeaders.referer);
      for (const allowedOrigin of this.getAllowedProxyOrigins()) {
        if (ref.startsWith(allowedOrigin)) {
          out.referer = `http://127.0.0.1:${this.hubPort}${ref.slice(allowedOrigin.length)}`;
          break;
        }
      }
    }
    if (forceIdentityEncoding) {
      out['accept-encoding'] = 'identity';
    }
    return out;
  }

  readRequestBody(req, maxBytes = MAX_BOOTSTRAP_BODY_BYTES) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0;
      let settled = false;
      req.on('data', (chunk) => {
        if (settled) return;
        total += chunk.length;
        if (total > maxBytes) {
          settled = true;
          reject(Object.assign(new Error('Payload Too Large'), { statusCode: 413 }));
          try { req.destroy(); } catch {}
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (settled) return;
        settled = true;
        resolve(Buffer.concat(chunks));
      });
      req.on('error', (err) => {
        if (settled) return;
        settled = true;
        reject(err);
      });
    });
  }

  async handleLocalRoute(req, res, pathname) {
    if (pathname === '/__agy_daddy/host-renderer.js') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'text/plain', Allow: 'GET, HEAD' }).end('Method Not Allowed');
        return;
      }
      if (!this.hasValidSession(req)) {
        res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
          .end('Unauthorized: hub session required');
        return;
      }
      let source;
      try {
        source = fs.readFileSync(this.hostBundlePath, 'utf8');
      } catch {
        res.writeHead(404, { 'Content-Type': 'text/plain' }).end('host-renderer.js not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Length': Buffer.byteLength(source, 'utf8')
      });
      if (req.method === 'HEAD') {
        res.end();
      } else {
        res.end(source);
      }
      return;
    }

    if (pathname === '/__agy_daddy/bootstrap') {
      if (req.method !== 'POST') {
        res.writeHead(405, { 'Content-Type': 'application/json', Allow: 'POST' })
          .end(JSON.stringify({ ok: false, error: 'Method Not Allowed' }));
        return;
      }
      if (!this.isAllowedProxyOrigin(req.headers.origin)) {
        res.writeHead(403, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ ok: false, error: 'Forbidden Origin' }));
        return;
      }
      if (!this.hasValidSession(req)) {
        res.writeHead(401, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(JSON.stringify({ ok: false, error: 'Unauthorized: hub session required' }));
        return;
      }
      const contentType = String(req.headers['content-type'] || '').toLowerCase();
      if (!contentType.includes('application/json')) {
        res.writeHead(415, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ ok: false, error: 'Content-Type must be application/json' }));
        return;
      }
      try {
        const raw = (await this.readRequestBody(req)).toString('utf8').trim();
        if (raw) JSON.parse(raw);
      } catch (err) {
        const status = err?.statusCode || 400;
        res.writeHead(status, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
        return;
      }
      const payload = this.getBootstrapPayload ? await this.getBootstrapPayload() : {};
      const body = JSON.stringify({ ok: true, ...payload });
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(body, 'utf8')
      });
      res.end(body);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' })
      .end(JSON.stringify({ ok: false, error: 'Not Found' }));
  }

  async handleHttpRequest(req, res) {
    if (!this.isAllowedHostHeader(req.headers.host)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Forbidden Host');
      return;
    }
    if (req.headers.origin && !this.isAllowedProxyOrigin(req.headers.origin)) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' })
        .end(JSON.stringify({ ok: false, error: 'Forbidden Origin' }));
      return;
    }

    const reqUrl = String(req.url || '/');
    const pathname = reqUrl.split('?')[0];
    if (pathname.startsWith('/__agy_daddy/')) {
      await this.handleLocalRoute(req, res, pathname);
      return;
    }

    const mayBeHtml = (req.method === 'GET' || req.method === 'HEAD') &&
      (!req.headers.accept || String(req.headers.accept).includes('text/html') || String(req.headers.accept).includes('*/*'));
    const forwardHeaders = this.rewriteForwardHeaders(req.headers, {
      forceIdentityEncoding: mayBeHtml
    });
    const isAuthRequest = req.method === 'POST' && pathname === '/auth';

    const upReq = http.request({
      host: this.upstreamHost,
      port: this.hubPort,
      method: req.method,
      path: reqUrl,
      headers: forwardHeaders
    }, (upRes) => {
      const statusCode = upRes.statusCode || 502;
      const contentType = String(upRes.headers['content-type'] || '').toLowerCase();
      const isHtml = contentType.includes('text/html') && req.method !== 'HEAD' && statusCode !== 204 && statusCode !== 304;

      if (!isHtml) {
        const outHeaders = { ...upRes.headers };
        if (isAuthRequest && statusCode >= 200 && statusCode < 300) {
          outHeaders['set-cookie'] = appendSetCookie(outHeaders['set-cookie'], this.buildSessionCookie(this.issueSession()));
        }
        res.writeHead(statusCode, outHeaders);
        upRes.pipe(res);
        return;
      }

      const chunks = [];
      let total = 0;
      let aborted = false;
      upRes.on('data', (chunk) => {
        if (aborted) return;
        total += chunk.length;
        if (total > MAX_HTML_BYTES) {
          aborted = true;
          upRes.destroy();
          if (!res.headersSent) {
            res.writeHead(502, { 'Content-Type': 'text/plain' }).end('Upstream HTML too large');
          } else {
            res.destroy();
          }
          return;
        }
        chunks.push(chunk);
      });
      upRes.on('end', () => {
        if (aborted) return;
        try {
          const rawBuf = Buffer.concat(chunks);
          const decoded = decompressBody(rawBuf, upRes.headers['content-encoding']);
          const html = decoded.toString('utf8');
          const injected = injectHtmlBootstrap(html);
          const outHeaders = { ...upRes.headers };
          delete outHeaders['content-encoding'];
          delete outHeaders['content-length'];
          delete outHeaders['transfer-encoding'];
          outHeaders['content-length'] = String(Buffer.byteLength(injected, 'utf8'));
          if (isAuthRequest && statusCode >= 200 && statusCode < 300) {
            outHeaders['set-cookie'] = appendSetCookie(outHeaders['set-cookie'], this.buildSessionCookie(this.issueSession()));
          }
          res.writeHead(statusCode, outHeaders);
          res.end(injected);
        } catch (err) {
          if (!res.headersSent) {
            res.writeHead(502, { 'Content-Type': 'text/plain' }).end(`Proxy HTML transform error: ${err?.message || err}`);
          }
        }
      });
      upRes.on('error', () => {
        if (!res.headersSent) {
          res.writeHead(502, { 'Content-Type': 'text/plain' }).end('Upstream response error');
        } else {
          res.destroy();
        }
      });
    });

    upReq.on('error', (err) => {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' })
          .end(JSON.stringify({ ok: false, error: `Upstream unreachable: ${err?.message || err}` }));
      } else {
        res.destroy();
      }
    });

    req.on('aborted', () => {
      try { upReq.destroy(); } catch {}
    });

    req.pipe(upReq);
  }

  handleUpgrade(req, socket, head) {
    if (!this.isAllowedHostHeader(req.headers.host)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    if (req.headers.origin && !this.isAllowedProxyOrigin(req.headers.origin)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const upstreamSocket = net.connect({ host: this.upstreamHost, port: this.hubPort }, () => {
      const forwardHeaders = this.rewriteForwardHeaders(req.headers, { keepUpgrade: true });
      const lines = [`${req.method || 'GET'} ${req.url || '/'} HTTP/${req.httpVersion || '1.1'}`];
      for (const [k, v] of Object.entries(forwardHeaders)) {
        if (Array.isArray(v)) {
          for (const item of v) lines.push(`${k}: ${item}`);
        } else {
          lines.push(`${k}: ${v}`);
        }
      }
      lines.push('', '');
      upstreamSocket.write(lines.join('\r\n'));
      if (head && head.length > 0) {
        upstreamSocket.write(head);
      }
      socket.pipe(upstreamSocket);
      upstreamSocket.pipe(socket);
    });

    const cleanup = () => {
      try { socket.destroy(); } catch {}
      try { upstreamSocket.destroy(); } catch {}
    };
    upstreamSocket.on('error', cleanup);
    socket.on('error', cleanup);
    upstreamSocket.on('close', () => { try { socket.destroy(); } catch {} });
    socket.on('close', () => { try { upstreamSocket.destroy(); } catch {} });
  }

  async start(port = 0) {
    if (this.server) {
      return { port: this.port, proxyOrigin: this.proxyOrigin, hubPort: this.hubPort };
    }
    const server = http.createServer((req, res) => {
      void this.handleHttpRequest(req, res);
    });
    server.on('connection', (socket) => {
      this.activeSockets.add(socket);
      socket.once('close', () => this.activeSockets.delete(socket));
    });
    server.on('upgrade', (req, socket, head) => {
      this.handleUpgrade(req, socket, head);
    });

    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, this.bindHost, () => {
        server.removeListener('error', reject);
        const addr = server.address();
        this.port = typeof addr === 'object' && addr ? addr.port : 0;
        resolve(undefined);
      });
    });

    this.server = server;
    this.registeredOrigins = [];
    if (this.bridge && typeof this.bridge.addOrigin === 'function') {
      for (const origin of this.getAllowedProxyOrigins()) {
        if (this.bridge.addOrigin(origin)) {
          this.registeredOrigins.push(origin);
        }
      }
    }
    return { port: this.port, proxyOrigin: this.proxyOrigin, hubPort: this.hubPort };
  }

  async stop() {
    if (this.bridge && typeof this.bridge.removeOrigin === 'function') {
      for (const origin of this.registeredOrigins) {
        this.bridge.removeOrigin(origin);
      }
    }
    this.registeredOrigins = [];
    this.sessions.clear();

    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    this.port = 0;

    for (const sock of Array.from(this.activeSockets)) {
      try { sock.destroy(); } catch {}
    }
    this.activeSockets.clear();

    await new Promise((resolve) => {
      try {
        srv.close(() => resolve(undefined));
        try { srv.closeAllConnections?.(); } catch {}
      } catch {
        resolve(undefined);
      }
    });
  }
}

module.exports = {
  HubProxyServer,
  buildThinBootstrapScript,
  injectHtmlBootstrap,
  decompressBody
};
