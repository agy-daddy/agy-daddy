// @ts-check
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const {
  RPC_READ_ALLOWLIST,
  RPC_WRITE_ALLOWLIST,
  FORK_CONVERSATION_TARGETS,
  NATIVE_RPC_CAPABILITIES
} = require('../contracts/constants');
const { resolveActiveCdpTarget, CdpClient } = require('./cdp');

let sharedHttpAgent = null;
let sharedHttpsAgent = null;

function getRpcHttpAgent() {
  if (!sharedHttpAgent) {
    sharedHttpAgent = new http.Agent({
      keepAlive: true,
      maxSockets: 16,
      keepAliveMsecs: 15000
    });
    sharedHttpAgent.on('free', (socket) => {
      if (typeof socket?.unref === 'function') socket.unref();
    });
  }
  return sharedHttpAgent;
}

function getRpcHttpsAgent() {
  if (!sharedHttpsAgent) {
    sharedHttpsAgent = new https.Agent({
      keepAlive: true,
      maxSockets: 16,
      keepAliveMsecs: 15000,
      rejectUnauthorized: false
    });
    sharedHttpsAgent.on('free', (socket) => {
      if (typeof socket?.unref === 'function') socket.unref();
    });
  }
  return sharedHttpsAgent;
}

function destroyRpcAgents() {
  if (sharedHttpAgent) {
    try { sharedHttpAgent.destroy(); } catch {}
    sharedHttpAgent = null;
  }
  if (sharedHttpsAgent) {
    try { sharedHttpsAgent.destroy(); } catch {}
    sharedHttpsAgent = null;
  }
}

function loopbackRequest(url, body, token, timeoutMs = 20000) {
  const limit = Math.max(1000, Math.min(60000, Number(timeoutMs) || 20000));
  return new Promise((resolve, reject) => {
    const isHttps = url.startsWith('https:');
    const mod = isHttps ? https : http;
    const req = mod.request(url, {
      rejectUnauthorized: false,
      agent: isHttps ? getRpcHttpsAgent() : getRpcHttpAgent(),
      method: body ? 'POST' : 'GET',
      headers: body
        ? {
            'Content-Type': 'application/json',
            'Connect-Protocol-Version': '1',
            'x-codeium-csrf-token': token,
            'x-antigravity-csrf-token': token
          }
        : {}
    }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (response.statusCode === 200) {
          resolve(text);
        } else {
          reject(new Error(`HTTP ${response.statusCode}: ${text.slice(0, 200)}`));
        }
      });
    });
    req.on('socket', (socket) => {
      if (typeof socket?.ref === 'function') socket.ref();
    });
    req.setTimeout(limit, () => req.destroy(new Error('Local API timeout')));
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

function defaultIsPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function discoverFromHubDaemonFiles(options = {}) {
  const fsImpl = options.fs || fs;
  const isPidAlive = typeof options.isPidAlive === 'function' ? options.isPidAlive : defaultIsPidAlive;
  const home = options.homeDir || os.homedir();
  const daemonDirs = Array.isArray(options.daemonDirs)
    ? options.daemonDirs
    : ['antigravity', 'antigravity-ide', 'antigravity-cli'].map((dir) => path.join(home, '.gemini', dir, 'daemon'));

  const candidates = [];
  for (const dirPath of daemonDirs) {
    let entries;
    try {
      entries = fsImpl.readdirSync(dirPath);
    } catch {
      continue;
    }
    for (const name of entries) {
      if (!/^hub_\d+\.json$/.test(name)) continue;
      const fullPath = path.join(dirPath, name);
      try {
        const stat = fsImpl.statSync(fullPath);
        const parsed = JSON.parse(fsImpl.readFileSync(fullPath, 'utf8'));
        if (parsed?.pid !== undefined && parsed?.pid !== null && !options.skipPidCheck) {
          if (!isPidAlive(Number(parsed.pid))) continue;
        }
        const csrfToken = typeof parsed?.csrfToken === 'string' ? parsed.csrfToken.trim() : '';
        const httpsPort = typeof parsed?.httpsPort === 'number' && parsed.httpsPort > 0 ? parsed.httpsPort : null;
        const httpPort = typeof parsed?.httpPort === 'number' && parsed.httpPort > 0 ? parsed.httpPort : null;
        const port = httpsPort || httpPort;
        if (!csrfToken || !port) continue;
        const protocol = httpsPort ? 'https' : 'http';
        const subclientType = typeof parsed?.subclientType === 'string' ? parsed.subclientType.trim() : '';
        const lsVersion = typeof parsed?.lsVersion === 'string' ? parsed.lsVersion.trim() : '';
        const isCliDir = dirPath.endsWith(`${path.sep}antigravity-cli${path.sep}daemon`) || dirPath.endsWith('/antigravity-cli/daemon');
        const targetKind = subclientType === 'hub' || isCliDir ? 'hub' : 'desktop';
        candidates.push({
          mtimeMs: stat.mtimeMs,
          origin: `${protocol}://127.0.0.1:${port}`,
          csrfToken,
          source: 'hub-daemon',
          subclientType: subclientType || null,
          lsVersion: lsVersion || null,
          httpPort,
          httpsPort,
          targetKind
        });
      } catch {}
    }
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return candidates[0] || null;
}

async function resolveHostCredentials(options = {}) {
  // 1. 尝试从活跃 CDP 页面提取 window.__APP_CONFIG__ 凭据
  if (!options.skipCdp) {
    try {
      const { targets } = await resolveActiveCdpTarget({ timeoutMs: options.timeoutMs || 1800, ...options });
      const page = targets[0];
      if (page) {
        const origin = new URL(page.url).origin;
        if (page.webSocketDebuggerUrl) {
          const client = new CdpClient(page.webSocketDebuggerUrl, options);
          try {
            await client.connect();
            const rawToken = await client.evaluate('window.__APP_CONFIG__?.csrfToken || ""');
            const token = typeof rawToken === 'string' ? rawToken.trim() : '';
            if (token) {
              return { origin, csrfToken: token, page, source: 'cdp-app-config', subclientType: null, targetKind: 'desktop' };
            }
          } finally {
            client.close();
          }
        }
        // 2. 页面 HTML 回退
        try {
          const reqFn = options.request || loopbackRequest;
          const html = await reqFn(origin + '/');
          const match = String(html).match(/window\.__APP_CONFIG__\s*=\s*(.*?);/);
          if (match) {
            const parsed = JSON.parse(match[1]);
            const htmlToken = typeof parsed?.csrfToken === 'string' ? parsed.csrfToken.trim() : '';
            if (htmlToken) {
              return { origin, csrfToken: htmlToken, page, source: 'http-html-bootstrap', subclientType: null, targetKind: 'desktop' };
            }
          }
        } catch {}
      }
    } catch {}
  }

  // 3. 回退到 daemon/hub_<port>.json
  const hub = discoverFromHubDaemonFiles(options);
  if (hub) {
    return {
      origin: hub.origin,
      csrfToken: hub.csrfToken,
      page: null,
      source: hub.source,
      subclientType: hub.subclientType || null,
      lsVersion: hub.lsVersion || null,
      targetKind: hub.targetKind || 'desktop'
    };
  }

  throw new Error('Unable to resolve LanguageServer RPC credentials');
}

function createRpcTransport(options = {}) {
  const reqFn = options.request || loopbackRequest;
  const resolveCredsFn = options.resolveCredentials || resolveHostCredentials;
  let cached = null;
  let inflightCredsPromise = null;
  let cacheGen = 0;

  async function ensureCreds(forceRefresh = false, staleCreds = null) {
    if (!forceRefresh && cached) {
      return cached;
    }
    if (forceRefresh && staleCreds && cached && cached !== staleCreds) {
      return cached;
    }
    if (inflightCredsPromise) {
      return inflightCredsPromise;
    }
    const gen = cacheGen;
    const promise = Promise.resolve()
      .then(() => resolveCredsFn(options))
      .then((nextCreds) => {
        if (gen === cacheGen) {
          cached = nextCreds;
        }
        return nextCreds;
      })
      .finally(() => {
        if (inflightCredsPromise === promise) {
          inflightCredsPromise = null;
        }
      });
    inflightCredsPromise = promise;
    return promise;
  }

  return {
    async getOrigin() {
      const creds = await ensureCreds(false);
      return creds.origin;
    },
    async call(method, body = {}, opts = {}) {
      const callTimeoutMs = opts?.timeoutMs ? Math.max(1000, Math.min(60000, Number(opts.timeoutMs))) : 20000;
      const servicePath = String(method || '').includes('/')
        ? String(method).replace(/^\/+/, '')
        : `exa.language_server_pb.LanguageServerService/${method}`;
      let creds = await ensureCreds(false);
      try {
        const text = await reqFn(
          `${creds.origin}/${servicePath}`,
          body,
          creds.csrfToken,
          callTimeoutMs
        );
        return JSON.parse(text);
      } catch (err) {
        const msg = String(err?.message || '');
        const isConnOrAuthErr = /HTTP 401|HTTP 403|ECONNREFUSED|ECONNRESET|EPIPE|socket hang up/i.test(msg);
        const isTimeoutErr = opts?.retryOnTimeout !== false && /timeout/i.test(msg);
        if (isConnOrAuthErr || isTimeoutErr) {
          creds = await ensureCreds(true, creds);
          const text = await reqFn(
            `${creds.origin}/${servicePath}`,
            body,
            creds.csrfToken,
            callTimeoutMs
          );
          return JSON.parse(text);
        }
        throw err;
      }
    },
    resetCache() {
      cached = null;
      cacheGen += 1;
      inflightCredsPromise = null;
    },
    destroy() {
      cached = null;
      cacheGen += 1;
      inflightCredsPromise = null;
      destroyRpcAgents();
    }
  };
}

function validateForkConversationBody(body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw Object.assign(new Error('RPC_INVALID_PARAMS: ForkConversation requires a request object'), {
      code: 'RPC_INVALID_PARAMS'
    });
  }
  const bodyObj = /** @type {Record<string, any>} */ (body);
  const sourceCascadeId = typeof bodyObj.sourceCascadeId === 'string' ? bodyObj.sourceCascadeId.trim() : '';
  if (!sourceCascadeId) {
    throw Object.assign(new Error('RPC_INVALID_PARAMS: ForkConversation requires non-empty sourceCascadeId'), {
      code: 'RPC_INVALID_PARAMS'
    });
  }
  const stepRaw = bodyObj.forkAtStepIndex;
  const stepNum = Number(stepRaw);
  if (stepRaw === undefined || stepRaw === null || !Number.isInteger(stepNum) || stepNum < 0) {
    throw Object.assign(
      new Error('RPC_INVALID_PARAMS: ForkConversation requires a non-negative integer forkAtStepIndex pointing to a non-user-message step'),
      { code: 'RPC_INVALID_PARAMS' }
    );
  }
  if (typeof bodyObj.stepType === 'string' && /USER_INPUT|USER_MESSAGE/i.test(bodyObj.stepType)) {
    throw Object.assign(
      new Error('RPC_INVALID_PARAMS: ForkConversation forkAtStepIndex must point to a non-user-message step'),
      { code: 'RPC_INVALID_PARAMS' }
    );
  }
  const target = bodyObj.target;
  if (target !== undefined && target !== null) {
    const isValidString = typeof target === 'string' && FORK_CONVERSATION_TARGETS.includes(target);
    const isValidEnumIndex = typeof target === 'number' && Number.isInteger(target) && target >= 0 && target < FORK_CONVERSATION_TARGETS.length;
    if (!isValidString && !isValidEnumIndex) {
      throw Object.assign(
        new Error(`RPC_INVALID_PARAMS: ForkConversation target must be one of ${FORK_CONVERSATION_TARGETS.join(', ')}`),
        { code: 'RPC_INVALID_PARAMS' }
      );
    }
  }
}

function validateCreateWorktreeBody(body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw Object.assign(new Error('RPC_INVALID_PARAMS: CreateWorktree requires a request object'), {
      code: 'RPC_INVALID_PARAMS'
    });
  }
  const bodyObj = /** @type {Record<string, any>} */ (body);
  const repoUri = typeof bodyObj.repoUri === 'string' ? bodyObj.repoUri.trim() : '';
  if (!repoUri) {
    throw Object.assign(new Error('RPC_INVALID_PARAMS: CreateWorktree requires non-empty repoUri'), {
      code: 'RPC_INVALID_PARAMS'
    });
  }
}

function createScopedRpcClient(pluginId, permissions = [], transport, options = {}) {
  const perms = new Set(Array.isArray(permissions) ? permissions : []);
  const canRead = perms.has('rpc:read');
  const canWrite = perms.has('rpc:write');
  const onAudit = typeof options?.onAudit === 'function' ? options.onAudit : null;

  const emitAudit = (entry) => {
    if (!onAudit) return;
    try {
      const res = onAudit(entry);
      if (res && typeof res.catch === 'function') res.catch(() => {});
    } catch {}
  };

  return {
    capabilities: NATIVE_RPC_CAPABILITIES,
    getCapabilities() {
      return NATIVE_RPC_CAPABILITIES;
    },
    getOrigin() {
      if (!canRead && !canWrite) {
        emitAudit({
          capability: 'rpc:read',
          action: 'getOrigin',
          target: 'rpc:origin',
          outcome: 'denied',
          errorCode: 'RPC_PERMISSION_DENIED'
        });
        throw new Error(`RPC_PERMISSION_DENIED: ${pluginId} lacks rpc:read/rpc:write`);
      }
      return transport.getOrigin();
    },
    async call(method, body = {}, opts = {}) {
      const m = String(method || '').trim();
      const start = Date.now();
      if (RPC_READ_ALLOWLIST.includes(m)) {
        if (!canRead && !canWrite) {
          emitAudit({
            capability: 'rpc:read',
            action: 'rpcCall',
            target: m,
            outcome: 'denied',
            errorCode: 'RPC_PERMISSION_DENIED'
          });
          throw new Error(`RPC_PERMISSION_DENIED: ${pluginId} cannot call read method ${m}`);
        }
        return transport.call(m, body, opts);
      }
      if (RPC_WRITE_ALLOWLIST.includes(m)) {
        if (!canWrite) {
          emitAudit({
            capability: 'rpc:write',
            action: 'rpcCall',
            target: m,
            outcome: 'denied',
            errorCode: 'RPC_PERMISSION_DENIED'
          });
          throw new Error(`RPC_PERMISSION_DENIED: ${pluginId} requires rpc:write to call ${m}`);
        }
        try {
          if (m === 'ForkConversation') {
            validateForkConversationBody(body);
          } else if (m === 'CreateWorktree') {
            validateCreateWorktreeBody(body);
          }
          const out = await transport.call(m, body, opts);
          emitAudit({
            capability: 'rpc:write',
            action: 'rpcCall',
            target: m,
            outcome: 'allowed',
            durationMs: Date.now() - start
          });
          return out;
        } catch (err) {
          emitAudit({
            capability: 'rpc:write',
            action: 'rpcCall',
            target: m,
            outcome: 'failed',
            durationMs: Date.now() - start,
            errorCode: err?.code || 'RPC_CALL_FAILED',
            errorMessage: err?.message || String(err)
          });
          throw err;
        }
      }
      emitAudit({
        capability: 'rpc:write',
        action: 'rpcCall',
        target: m,
        outcome: 'denied',
        errorCode: 'RPC_METHOD_BLOCKED'
      });
      throw new Error(`RPC_METHOD_BLOCKED: ${m} is not in the LanguageServer allowlist`);
    }
  };
}

module.exports = {
  loopbackRequest,
  discoverFromHubDaemonFiles,
  resolveHostCredentials,
  createRpcTransport,
  createScopedRpcClient,
  validateForkConversationBody,
  validateCreateWorktreeBody,
  destroyRpcAgents
};
