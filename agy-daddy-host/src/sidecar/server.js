// @ts-check
'use strict';

const http = require('http');
const crypto = require('crypto');
const { renderSidecarHtml } = require('./ui');
const { SidecarCoordinator } = require('./coordinator');

const MAX_BODY_BYTES = 1024 * 1024;
const LOOPBACK_REMOTE_ADDRS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function hasSidecarEnv(env = process.env) {
  return Boolean(
    env.ANTIGRAVITY_SIDECAR_WEB_PORT
    || env.ANTIGRAVITY_LS_ADDRESS
    || env.ANTIGRAVITY_CSRF_TOKEN
  );
}

function safeTokenEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function buildSecurityHeaders({ nonce = '', standalone = true } = {}) {
  const cspDirectives = [
    "default-src 'none'",
    nonce ? `style-src 'nonce-${nonce}'` : "style-src 'self'",
    nonce ? `script-src 'nonce-${nonce}'` : "script-src 'none'",
    "img-src 'self' data:",
    "connect-src 'self'",
    standalone ? "frame-ancestors 'none'" : "frame-ancestors 'self'"
  ];
  /** @type {Record<string, string>} */
  const headers = {
    'Cache-Control': 'no-store',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': cspDirectives.join('; ')
  };
  if (standalone) {
    headers['X-Frame-Options'] = 'DENY';
  }
  return headers;
}

function isAllowedLoopbackHost(hostHeader, port) {
  if (typeof hostHeader !== 'string' || !hostHeader) return false;
  const norm = hostHeader.trim().toLowerCase();
  return norm === `127.0.0.1:${port}`
    || norm === `localhost:${port}`
    || norm === `[::1]:${port}`;
}

function isAllowedLoopbackOrigin(originHeader, port) {
  if (typeof originHeader !== 'string' || !originHeader) return false;
  const norm = originHeader.trim().toLowerCase();
  return norm === `http://127.0.0.1:${port}`
    || norm === `http://localhost:${port}`
    || norm === `http://[::1]:${port}`;
}

function extractRequestToken(headers = {}) {
  const direct = headers['x-agy-sidecar-token'] || headers['x-codeium-csrf-token'];
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  const auth = headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        const err = Object.assign(new Error('Payload Too Large'), { statusCode: 413 });
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { statusCode: 400 }));
      }
    });
    req.on('error', (err) => reject(err));
  });
}

function resolveLocaleAndTheme(parsedUrl, coordinator) {
  const cfg = coordinator.getConfig();
  const qLang = parsedUrl.searchParams.get('lang');
  const qTheme = parsedUrl.searchParams.get('theme');
  const locale = qLang === 'en' || qLang === 'zh-CN'
    ? qLang
    : (cfg.locale === 'en' ? 'en' : 'zh-CN');
  const theme = qTheme === 'dark' || qTheme === 'light' || qTheme === 'auto'
    ? qTheme
    : cfg.theme;
  return { locale, theme };
}

function createRouteHandlers(coordinator, { token, adapterName, standalone }) {
  async function handleRequest({ method, url, headers = {}, getBody }) {
    const parsedUrl = new URL(url || '/', 'http://127.0.0.1');
    const pathname = parsedUrl.pathname;
    const upperMethod = String(method || 'GET').toUpperCase();
    const isMutating = upperMethod === 'POST' || upperMethod === 'PUT' || upperMethod === 'PATCH' || upperMethod === 'DELETE';

    if (isMutating) {
      const providedToken = extractRequestToken(headers);
      if (!safeTokenEqual(providedToken, token)) {
        return {
          status: 403,
          headers: { ...buildSecurityHeaders({ standalone }), 'Content-Type': 'application/json; charset=utf-8' },
          body: JSON.stringify({ ok: false, error: 'Forbidden: invalid or missing CSRF token' })
        };
      }
    }

    if (upperMethod === 'GET' && (pathname === '/' || pathname === '/full')) {
      const nonce = crypto.randomBytes(16).toString('base64');
      const { locale, theme } = resolveLocaleAndTheme(parsedUrl, coordinator);
      const html = renderSidecarHtml({
        view: pathname === '/full' ? 'full' : 'aux',
        token,
        locale,
        theme,
        nonce
      });
      return {
        status: 200,
        headers: {
          ...buildSecurityHeaders({ nonce, standalone }),
          'Content-Type': 'text/html; charset=utf-8'
        },
        body: html
      };
    }

    const jsonHeaders = {
      ...buildSecurityHeaders({ standalone }),
      'Content-Type': 'application/json; charset=utf-8'
    };

    try {
      if (upperMethod === 'GET' && pathname === '/api/health') {
        return {
          status: 200,
          headers: jsonHeaders,
          body: JSON.stringify({ ok: true, adapter: adapterName, mode: coordinator.getConfig().mode })
        };
      }
      if (upperMethod === 'GET' && pathname === '/api/status') {
        const status = await coordinator.getStatus();
        return { status: 200, headers: jsonHeaders, body: JSON.stringify(status) };
      }
      if (upperMethod === 'GET' && pathname === '/api/plugins') {
        const cfg = coordinator.getConfig();
        const locale = cfg.locale === 'en' ? 'en' : 'zh-CN';
        return {
          status: 200,
          headers: jsonHeaders,
          body: JSON.stringify({ ok: true, plugins: coordinator.listInstalledPluginsView(locale) })
        };
      }
      if (upperMethod === 'GET' && pathname === '/api/discover') {
        const cfg = coordinator.getConfig();
        const locale = cfg.locale === 'en' ? 'en' : 'zh-CN';
        const refresh = parsedUrl.searchParams.get('refresh') === '1';
        const catalog = await coordinator.listDiscoverCatalog({ refresh, locale });
        return { status: 200, headers: jsonHeaders, body: JSON.stringify(catalog) };
      }

      if (upperMethod === 'POST' && pathname === '/api/plugins/toggle') {
        const body = await getBody();
        const res = await coordinator.togglePlugin(body?.pluginId, Boolean(body?.enabled));
        return { status: 200, headers: jsonHeaders, body: JSON.stringify(res) };
      }
      if (upperMethod === 'POST' && pathname === '/api/plugins/install') {
        const body = await getBody();
        const res = await coordinator.installFromDiscover(body?.specOrId);
        return { status: 200, headers: jsonHeaders, body: JSON.stringify(res) };
      }
      if (upperMethod === 'POST' && pathname === '/api/mode') {
        const body = await getBody();
        const res = await coordinator.setMode(body?.mode);
        return { status: 200, headers: jsonHeaders, body: JSON.stringify(res) };
      }
      if (upperMethod === 'POST' && pathname === '/api/preferences') {
        const body = await getBody();
        const config = coordinator.updatePreferences(body || {});
        return { status: 200, headers: jsonHeaders, body: JSON.stringify({ ok: true, config }) };
      }

      return {
        status: 404,
        headers: jsonHeaders,
        body: JSON.stringify({ ok: false, error: 'Not Found' })
      };
    } catch (err) {
      const status = Number(err?.statusCode) || 500;
      return {
        status,
        headers: jsonHeaders,
        body: JSON.stringify({ ok: false, error: err?.message || String(err) })
      };
    }
  }

  return { handleRequest };
}

async function tryLoadSidecarSdk(options = {}) {
  if (options.sidecarSdk) return options.sidecarSdk;
  try {
    const modName = 'sidecar_sdk';
    return await import(modName);
  } catch {
    return null;
  }
}

async function startWithSidecarSdk(sidecarSdk, coordinator, token, options = {}) {
  const { SidecarApp, Response: SdkResponse } = sidecarSdk;
  const ResponseImpl = SdkResponse || globalThis.Response;
  const app = new SidecarApp(options.sidecarAppOptions || {});
  const { handleRequest } = createRouteHandlers(coordinator, {
    token,
    adapterName: 'sidecar_sdk',
    standalone: false
  });

  const registerRoute = (method, routePath) => {
    const handler = async (req) => {
      const rawHeaders = {};
      if (req?.headers && typeof req.headers.forEach === 'function') {
        req.headers.forEach((v, k) => { rawHeaders[String(k).toLowerCase()] = String(v); });
      } else if (req?.headers && typeof req.headers === 'object') {
        for (const [k, v] of Object.entries(req.headers)) {
          rawHeaders[String(k).toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
        }
      }
      const res = await handleRequest({
        method,
        url: req?.url || routePath,
        headers: rawHeaders,
        getBody: async () => {
          if (typeof req?.json === 'function') return await req.json();
          if (typeof req?.text === 'function') {
            const txt = await req.text();
            return txt ? JSON.parse(txt) : {};
          }
          return req?.body && typeof req.body === 'object' ? req.body : {};
        }
      });
      return new ResponseImpl(res.body, { status: res.status, headers: res.headers });
    };

    const lower = method.toLowerCase();
    if (typeof app[lower] === 'function') {
      app[lower](routePath, handler);
    } else if (typeof app.route === 'function') {
      app.route(method, routePath, handler);
    }
  };

  for (const p of ['/', '/full', '/api/health', '/api/status', '/api/plugins', '/api/discover']) {
    registerRoute('GET', p);
  }
  for (const p of ['/api/plugins/toggle', '/api/plugins/install', '/api/mode', '/api/preferences']) {
    registerRoute('POST', p);
  }

  if (typeof app.listen === 'function') {
    await app.listen();
  } else if (typeof app.start === 'function') {
    await app.start();
  }

  return {
    adapter: 'sidecar_sdk',
    app,
    token,
    port: Number(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT) || 0,
    url: process.env.ANTIGRAVITY_SIDECAR_WEB_PORT ? `http://127.0.0.1:${process.env.ANTIGRAVITY_SIDECAR_WEB_PORT}` : null,
    coordinator,
    stop: async () => {
      if (typeof app.close === 'function') await app.close();
      else if (typeof app.stop === 'function') await app.stop();
      await coordinator.dispose();
    }
  };
}

/**
 * @param {{
 *   standalone?: boolean,
 *   port?: number,
 *   token?: string,
 *   mode?: 'sidecar-only' | 'dual',
 *   env?: NodeJS.ProcessEnv,
 *   sidecarSdk?: any,
 *   coordinator?: InstanceType<typeof SidecarCoordinator>,
 *   stateDir?: string,
 *   skipCdp?: boolean
 * }} [options]
 */
async function startSidecarServer(options = {}) {
  const env = options.env || process.env;
  const coordinator = options.coordinator || new SidecarCoordinator(options);
  if (options.mode) {
    await coordinator.initModeOnStartup(options.mode);
  } else {
    await coordinator.initModeOnStartup();
  }

  const token = options.token || env.ANTIGRAVITY_CSRF_TOKEN || crypto.randomBytes(24).toString('hex');
  const shouldUseSidecarSdk = !options.standalone && (Boolean(options.sidecarSdk) || hasSidecarEnv(env));

  if (shouldUseSidecarSdk) {
    const sdk = await tryLoadSidecarSdk(options);
    if (sdk && typeof sdk.SidecarApp === 'function') {
      return await startWithSidecarSdk(sdk, coordinator, token, options);
    }
  }

  const targetPort = options.port !== undefined
    ? Number(options.port)
    : (Number(env.ANTIGRAVITY_SIDECAR_WEB_PORT) || 0);

  let boundPort = targetPort;
  const { handleRequest } = createRouteHandlers(coordinator, {
    token,
    adapterName: 'standalone',
    standalone: true
  });

  const server = http.createServer(async (req, res) => {
    const remoteAddr = String(req.socket?.remoteAddress || '');
    const hostHeader = String(req.headers.host || '');
    const originHeader = req.headers.origin ? String(req.headers.origin) : '';

    if (!LOOPBACK_REMOTE_ADDRS.has(remoteAddr)
      || !isAllowedLoopbackHost(hostHeader, boundPort)
      || (originHeader && !isAllowedLoopbackOrigin(originHeader, boundPort))) {
      res.writeHead(403, { ...buildSecurityHeaders({ standalone: true }), 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    const normalizedHeaders = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (v !== undefined) {
        normalizedHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
      }
    }

    const out = await handleRequest({
      method: req.method || 'GET',
      url: req.url || '/',
      headers: normalizedHeaders,
      getBody: () => readJsonBody(req)
    });

    res.writeHead(out.status, out.headers);
    res.end(out.body);
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(targetPort, '127.0.0.1', () => {
      server.removeListener('error', reject);
      const addr = server.address();
      boundPort = typeof addr === 'object' && addr ? addr.port : targetPort;
      resolve(undefined);
    });
  });

  return {
    adapter: 'standalone',
    server,
    port: boundPort,
    url: `http://127.0.0.1:${boundPort}`,
    token,
    coordinator,
    stop: async () => {
      await new Promise((resolve) => {
        server.close(() => resolve(undefined));
      });
      await coordinator.dispose();
    }
  };
}

module.exports = {
  MAX_BODY_BYTES,
  hasSidecarEnv,
  safeTokenEqual,
  buildSecurityHeaders,
  isAllowedLoopbackHost,
  isAllowedLoopbackOrigin,
  startSidecarServer
};
