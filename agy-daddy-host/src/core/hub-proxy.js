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
const BOOT_NONCE_TTL_MS = 60 * 1000;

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

function buildThinBootstrapScript(bootNonce) {
  const nonceJson = JSON.stringify(String(bootNonce || ''));
  return `<script data-agy-daddy-hub-bootstrap="1">(function(){
'use strict';
if (window.__AGY_DADDY_HUB_BOOTSTRAPPED__) return;
window.__AGY_DADDY_HUB_BOOTSTRAPPED__ = true;
var bootNonce = ${nonceJson};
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
fetch('/__agy_daddy/bootstrap', {
  method: 'POST',
  credentials: 'same-origin',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ bootNonce: bootNonce })
}).then(function(res) {
  if (!res.ok) throw new Error('Bootstrap failed: ' + res.status);
  return res.json();
}).then(function(payload) {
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
}).catch(function(err) {
  if (typeof console !== 'undefined' && console.warn) {
    console.warn('[agy-daddy hub] bootstrap error:', err && err.message ? err.message : err);
  }
});
})();</script>`;
}

function injectHtmlBootstrap(html, bootNonce) {
  const snippet = buildThinBootstrapScript(bootNonce);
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
    /** @type {Map<string, { createdAt: number }>} */
    this.bootNonces = new Map();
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

  issueBootNonce() {
    const now = Date.now();
    for (const [key, entry] of this.bootNonces.entries()) {
      if (now - entry.createdAt > BOOT_NONCE_TTL_MS) {
        this.bootNonces.delete(key);
      }
    }
    const nonce = crypto.randomBytes(24).toString('hex');
    this.bootNonces.set(nonce, { createdAt: now });
    return nonce;
  }

  consumeBootNonce(nonce) {
    const key = String(nonce || '').trim();
    if (!key) return false;
    const entry = this.bootNonces.get(key);
    if (!entry) return false;
    this.bootNonces.delete(key);
    return Date.now() - entry.createdAt <= BOOT_NONCE_TTL_MS;
  }

  rewriteForwardHeaders(reqHeaders, { forceIdentityEncoding = false, keepUpgrade = false } = {}) {
    /** @type {Record<string, string | string[]>} */
    const out = {};
    for (const [rawKey, val] of Object.entries(reqHeaders || {})) {
      if (val === undefined) continue;
      const key = rawKey.toLowerCase();
      if (!keepUpgrade && HOP_BY_HOP_HEADERS.has(key)) continue;
      if (key === 'host' || key === 'origin' || key === 'referer') continue;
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
      let parsed = {};
      try {
        const raw = (await this.readRequestBody(req)).toString('utf8').trim();
        parsed = raw ? JSON.parse(raw) : {};
      } catch (err) {
        const status = err?.statusCode || 400;
        res.writeHead(status, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
        return;
      }
      if (!this.consumeBootNonce(parsed?.bootNonce)) {
        res.writeHead(403, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ ok: false, error: 'Invalid or expired bootNonce' }));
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
        res.writeHead(statusCode, upRes.headers);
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
          const injected = injectHtmlBootstrap(html, this.issueBootNonce());
          const outHeaders = { ...upRes.headers };
          delete outHeaders['content-encoding'];
          delete outHeaders['content-length'];
          delete outHeaders['transfer-encoding'];
          outHeaders['content-length'] = String(Buffer.byteLength(injected, 'utf8'));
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
    this.bootNonces.clear();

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
