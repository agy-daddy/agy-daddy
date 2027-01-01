// @ts-check
'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');
const childProcess = require('child_process');
const { PluginDataStore } = require('./storage');
const { NATIVE_RPC_CAPABILITIES } = require('../contracts/constants');
const { createWorkspaceOrgRuntime } = require('./workspace-org');
const { createRedactor } = require('./redactor');
const {
  getEnvValue,
  buildPermissionNodeOptions,
  hasPermissionFlagInNodeOptions,
  applyPermissionNodeOptionsToEnv
} = require('./worker-isolation');

function isPlainOptionsObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Node 24.22.1 permission propagation concatenates `process.execArgv` into child `NODE_OPTIONS`
 * without quoting whitespace (breaking macOS `Application Support` and Windows `Program Files`
 * paths and truncating every subsequent `--allow-*` option). Pre-populating properly quoted
 * `--permission` flags in `NODE_OPTIONS` prevents Node from appending unquoted flags.
 *
 * @param {string} methodName
 * @param {any[]} rawArgs
 * @param {string[]} [execArgv]
 * @param {NodeJS.ProcessEnv | Record<string, any>} [baseEnv]
 * @param {NodeJS.Platform} [platform]
 * @returns {any[]}
 */
function patchChildProcessArgsWithPermissionEnv(
  methodName,
  rawArgs,
  execArgv = process.execArgv,
  baseEnv = process.env,
  platform = process.platform
) {
  const args = Array.isArray(rawArgs) ? [...rawArgs] : [];
  if (!buildPermissionNodeOptions(execArgv)) {
    return args;
  }

  let optIndex = -1;
  let insertIndex = -1;

  if (methodName === 'exec') {
    if (isPlainOptionsObject(args[1])) {
      optIndex = 1;
    } else if (typeof args[1] === 'function') {
      insertIndex = 1;
    } else {
      optIndex = 1;
    }
  } else if (methodName === 'execSync') {
    optIndex = 1;
  } else if (methodName === 'execFile') {
    if (Array.isArray(args[1])) {
      if (isPlainOptionsObject(args[2])) {
        optIndex = 2;
      } else if (typeof args[2] === 'function') {
        insertIndex = 2;
      } else {
        optIndex = 2;
      }
    } else if (isPlainOptionsObject(args[1])) {
      optIndex = 1;
    } else if (typeof args[1] === 'function') {
      insertIndex = 1;
    } else {
      optIndex = 1;
    }
  } else {
    // spawn, spawnSync, fork, execFileSync
    optIndex = Array.isArray(args[1]) ? 2 : 1;
  }

  const existingOptions = optIndex >= 0 && isPlainOptionsObject(args[optIndex]) ? args[optIndex] : null;
  const hasExplicitEnv = Boolean(
    existingOptions
    && Object.prototype.hasOwnProperty.call(existingOptions, 'env')
    && existingOptions.env !== undefined
    && existingOptions.env !== null
  );

  if (!hasExplicitEnv) {
    const baseNodeOptions = getEnvValue(baseEnv, 'NODE_OPTIONS', platform);
    if (typeof baseNodeOptions === 'string' && hasPermissionFlagInNodeOptions(baseNodeOptions)) {
      return args;
    }
  }

  const sourceEnv = hasExplicitEnv ? existingOptions.env : baseEnv;
  const nextEnv = applyPermissionNodeOptionsToEnv(sourceEnv, execArgv, { platform, mutate: false });
  const nextOptions = existingOptions ? { ...existingOptions, env: nextEnv } : { env: nextEnv };

  if (insertIndex >= 0) {
    args.splice(insertIndex, 0, nextOptions);
  } else if (optIndex >= 0) {
    args[optIndex] = nextOptions;
  }
  return args;
}

function matchOutboundDomain(hostname, permissions) {
  const host = String(hostname || '').toLowerCase();
  if (!host) return false;
  for (const perm of permissions) {
    if (!perm.startsWith('net:outbound:')) continue;
    const rule = perm.slice('net:outbound:'.length).toLowerCase();
    if (rule === '*') return true;
    if (rule.startsWith('*.')) {
      const suffix = rule.slice(1);
      if (host === rule.slice(2) || host.endsWith(suffix)) return true;
    } else if (host === rule) {
      return true;
    }
  }
  return false;
}

function createScopedNetFetch(pluginId, permissions, bus = null, fetchImpl = globalThis.fetch, onAudit = null) {
  const perms = Array.isArray(permissions) ? permissions : [];
  const emitAudit = async (entry) => {
    if (typeof onAudit !== 'function') return;
    try {
      await onAudit(entry);
    } catch {}
  };
  return async function scopedFetch(urlStr, init = {}) {
    let parsed;
    try {
      parsed = new URL(String(urlStr));
    } catch {
      throw new Error(`Invalid URL: ${String(urlStr)}`);
    }
    const method = String(init?.method || 'GET').toUpperCase();
    const capability = `net:outbound:${parsed.hostname}`;
    if (!matchOutboundDomain(parsed.hostname, perms)) {
      await emitAudit({
        capability,
        action: 'fetch',
        target: parsed.href,
        outcome: 'denied',
        errorCode: 'NET_PERMISSION_DENIED',
        detail: { method }
      });
      throw new Error(`NET_PERMISSION_DENIED: ${pluginId} lacks net:outbound:${parsed.hostname}`);
    }
    if (typeof fetchImpl !== 'function') {
      throw new Error('fetch implementation unavailable');
    }
    if (bus && bus.hasService('proxy')) {
      try {
        const proxyRes = await bus.callService('proxy', 'getAgentOptions', [parsed.href], { optional: true });
        if (proxyRes?.value?.proxyUrl && !init.headers?.['x-agy-proxy-hint']) {
          // 透传代理配置供支持自定义 dispatcher 的环境使用
          init = { ...init, proxyUrl: proxyRes.value.proxyUrl };
        }
      } catch {}
    }
    const start = Date.now();
    try {
      const response = await fetchImpl(parsed.href, init);
      await emitAudit({
        capability,
        action: 'fetch',
        target: parsed.href,
        outcome: 'allowed',
        statusCode: typeof response?.status === 'number' ? response.status : null,
        durationMs: Date.now() - start,
        detail: { method }
      });
      return response;
    } catch (err) {
      await emitAudit({
        capability,
        action: 'fetch',
        target: parsed.href,
        outcome: 'failed',
        durationMs: Date.now() - start,
        errorCode: err?.code || err?.name || 'FETCH_ERROR',
        errorMessage: err?.message || String(err),
        detail: { method }
      });
      throw err;
    }
  };
}

function classifyFsCapability(rawPath, { pluginDataDir = '', homeDir = os.homedir() } = {}) {
  const p = typeof rawPath === 'string' ? path.resolve(rawPath) : '';
  if (!p) return 'fs:user-files';
  if (pluginDataDir && (p === pluginDataDir || p.startsWith(`${pluginDataDir}${path.sep}`))) {
    return 'fs:plugin-data';
  }
  const brainBases = [
    path.join(homeDir, '.gemini', 'antigravity'),
    path.join(homeDir, '.gemini', 'antigravity-cli')
  ];
  if (
    brainBases.some((base) => p === base || p.startsWith(`${base}${path.sep}`)) ||
    p.includes(`${path.sep}Antigravity${path.sep}User${path.sep}globalStorage`)
  ) {
    return 'fs:brain-read';
  }
  return 'fs:user-files';
}

function installWorkerCapabilityAuditors({ pluginDir = '', pluginDataDir = '', hostDir = '', onAudit }) {
  if (typeof onAudit !== 'function') return;
  let auditing = false;
  const safeEmit = (entry) => {
    if (auditing) return;
    auditing = true;
    try {
      onAudit(entry);
    } catch {} finally {
      auditing = false;
    }
  };

  const resolvedPluginDir = pluginDir ? path.resolve(pluginDir) : '';
  const resolvedHostDir = hostDir ? path.resolve(hostDir) : '';
  const resolvedDataDir = pluginDataDir ? path.resolve(pluginDataDir) : '';

  const shouldSkipFs = (rawPath, action) => {
    if (typeof rawPath !== 'string' || !rawPath) return true;
    const resolved = path.resolve(rawPath);
    if (resolvedDataDir && (resolved === resolvedDataDir || resolved.startsWith(`${resolvedDataDir}${path.sep}`))) {
      const base = path.basename(resolved);
      if (base.endsWith('.lock') || (base.startsWith('.') && base.endsWith('.tmp'))) return true;
      if (action === 'read') return true;
    }
    if (action === 'read') {
      if (resolvedPluginDir && (resolved === resolvedPluginDir || resolved.startsWith(`${resolvedPluginDir}${path.sep}`))) return true;
      if (resolvedHostDir && (resolved === resolvedHostDir || resolved.startsWith(`${resolvedHostDir}${path.sep}`))) return true;
    }
    return false;
  };

  const wrapSyncFs = (name, action) => {
    const orig = fs[name];
    if (typeof orig !== 'function') return;
    fs[name] = function auditedFsSync(filePath, ...rest) {
      const targetStr = typeof filePath === 'string' ? filePath : (Buffer.isBuffer(filePath) ? filePath.toString('utf8') : '');
      const skip = shouldSkipFs(targetStr, action);
      try {
        const res = orig.call(this, filePath, ...rest);
        if (!skip) {
          safeEmit({
            capability: classifyFsCapability(targetStr, { pluginDataDir: resolvedDataDir }),
            action: name,
            target: path.resolve(targetStr),
            outcome: 'allowed'
          });
        }
        return res;
      } catch (err) {
        if (!skip) {
          safeEmit({
            capability: classifyFsCapability(targetStr, { pluginDataDir: resolvedDataDir }),
            action: name,
            target: path.resolve(targetStr),
            outcome: err?.code === 'ERR_ACCESS_DENIED' ? 'denied' : 'failed',
            errorCode: err?.code || 'FS_ERROR',
            errorMessage: err?.message || String(err)
          });
        }
        throw err;
      }
    };
  };

  for (const [name, action] of [
    ['readFileSync', 'read'],
    ['writeFileSync', 'write'],
    ['appendFileSync', 'write'],
    ['rmSync', 'write'],
    ['unlinkSync', 'write'],
    ['copyFileSync', 'write'],
    ['openSync', 'write']
  ]) {
    wrapSyncFs(name, action);
  }

  const wrapCallbackFs = (name, action) => {
    const orig = fs[name];
    if (typeof orig !== 'function') return;
    fs[name] = function auditedFsCallback(filePath, ...rest) {
      const targetStr = typeof filePath === 'string' ? filePath : (Buffer.isBuffer(filePath) ? filePath.toString('utf8') : '');
      const skip = shouldSkipFs(targetStr, action);
      const lastIdx = rest.length - 1;
      const hasCb = lastIdx >= 0 && typeof rest[lastIdx] === 'function';
      const args = [...rest];
      if (!skip && hasCb) {
        const origCb = args[lastIdx];
        args[lastIdx] = function auditedCb(err, ...cbRest) {
          if (err) {
            safeEmit({
              capability: classifyFsCapability(targetStr, { pluginDataDir: resolvedDataDir }),
              action: name,
              target: path.resolve(targetStr),
              outcome: err?.code === 'ERR_ACCESS_DENIED' ? 'denied' : 'failed',
              errorCode: err?.code || 'FS_ERROR',
              errorMessage: err?.message || String(err)
            });
          } else {
            safeEmit({
              capability: classifyFsCapability(targetStr, { pluginDataDir: resolvedDataDir }),
              action: name,
              target: path.resolve(targetStr),
              outcome: 'allowed'
            });
          }
          return origCb.call(this, err, ...cbRest);
        };
      }
      try {
        return orig.call(this, filePath, ...args);
      } catch (err) {
        if (!skip) {
          safeEmit({
            capability: classifyFsCapability(targetStr, { pluginDataDir: resolvedDataDir }),
            action: name,
            target: path.resolve(targetStr),
            outcome: err?.code === 'ERR_ACCESS_DENIED' ? 'denied' : 'failed',
            errorCode: err?.code || 'FS_ERROR',
            errorMessage: err?.message || String(err)
          });
        }
        throw err;
      }
    };
  };

  for (const [name, action] of [
    ['readFile', 'read'],
    ['writeFile', 'write'],
    ['appendFile', 'write'],
    ['rm', 'write'],
    ['unlink', 'write'],
    ['copyFile', 'write'],
    ['open', 'write']
  ]) {
    wrapCallbackFs(name, action);
  }

  for (const [name, action] of [
    ['createReadStream', 'read'],
    ['createWriteStream', 'write']
  ]) {
    const orig = fs[name];
    if (typeof orig !== 'function') continue;
    fs[name] = function auditedFsStream(filePath, ...rest) {
      const targetStr = typeof filePath === 'string' ? filePath : (Buffer.isBuffer(filePath) ? filePath.toString('utf8') : '');
      const skip = shouldSkipFs(targetStr, action);
      try {
        const stream = orig.call(this, filePath, ...rest);
        if (!skip && stream && typeof stream.once === 'function') {
          let emitted = false;
          stream.once('open', () => {
            if (emitted) return;
            emitted = true;
            safeEmit({
              capability: classifyFsCapability(targetStr, { pluginDataDir: resolvedDataDir }),
              action: name,
              target: path.resolve(targetStr),
              outcome: 'allowed'
            });
          });
          stream.once('error', (err) => {
            if (emitted) return;
            emitted = true;
            safeEmit({
              capability: classifyFsCapability(targetStr, { pluginDataDir: resolvedDataDir }),
              action: name,
              target: path.resolve(targetStr),
              outcome: err?.code === 'ERR_ACCESS_DENIED' ? 'denied' : 'failed',
              errorCode: err?.code || 'FS_ERROR',
              errorMessage: err?.message || String(err)
            });
          });
        }
        return stream;
      } catch (err) {
        if (!skip) {
          safeEmit({
            capability: classifyFsCapability(targetStr, { pluginDataDir: resolvedDataDir }),
            action: name,
            target: path.resolve(targetStr),
            outcome: err?.code === 'ERR_ACCESS_DENIED' ? 'denied' : 'failed',
            errorCode: err?.code || 'FS_ERROR',
            errorMessage: err?.message || String(err)
          });
        }
        throw err;
      }
    };
  }

  if (fs.promises) {
    for (const [name, action] of [
      ['readFile', 'read'],
      ['writeFile', 'write'],
      ['appendFile', 'write'],
      ['rm', 'write'],
      ['unlink', 'write'],
      ['copyFile', 'write'],
      ['open', 'write']
    ]) {
      const orig = fs.promises[name];
      if (typeof orig !== 'function') continue;
      fs.promises[name] = async function auditedFsPromise(filePath, ...rest) {
        const targetStr = typeof filePath === 'string' ? filePath : (Buffer.isBuffer(filePath) ? filePath.toString('utf8') : '');
        const skip = shouldSkipFs(targetStr, action);
        try {
          const res = await orig.call(this, filePath, ...rest);
          if (!skip) {
            safeEmit({
              capability: classifyFsCapability(targetStr, { pluginDataDir: resolvedDataDir }),
              action: `promises.${name}`,
              target: path.resolve(targetStr),
              outcome: 'allowed'
            });
          }
          return res;
        } catch (err) {
          if (!skip) {
            safeEmit({
              capability: classifyFsCapability(targetStr, { pluginDataDir: resolvedDataDir }),
              action: `promises.${name}`,
              target: path.resolve(targetStr),
              outcome: err?.code === 'ERR_ACCESS_DENIED' ? 'denied' : 'failed',
              errorCode: err?.code || 'FS_ERROR',
              errorMessage: err?.message || String(err)
            });
          }
          throw err;
        }
      };
    }
  }

  for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
    const orig = childProcess[name];
    if (typeof orig !== 'function') continue;
    childProcess[name] = function auditedChildProcess(...rawCallArgs) {
      const [cmd, args] = rawCallArgs;
      const argList = Array.isArray(args) ? args.map(String) : [];
      const target = [String(cmd || ''), ...argList].filter(Boolean).join(' ');
      const callArgs = patchChildProcessArgsWithPermissionEnv(name, rawCallArgs, process.execArgv, process.env, process.platform);
      try {
        const res = orig.call(this, ...callArgs);
        if (res && res.error && res.error.code === 'ERR_ACCESS_DENIED') {
          safeEmit({
            capability: 'process:spawn',
            action: name,
            target,
            outcome: 'denied',
            errorCode: res.error.code,
            errorMessage: res.error.message
          });
        } else {
          safeEmit({
            capability: 'process:spawn',
            action: name,
            target,
            outcome: 'allowed'
          });
        }
        return res;
      } catch (err) {
        safeEmit({
          capability: 'process:spawn',
          action: name,
          target,
          outcome: err?.code === 'ERR_ACCESS_DENIED' ? 'denied' : 'failed',
          errorCode: err?.code || 'SPAWN_ERROR',
          errorMessage: err?.message || String(err)
        });
        throw err;
      }
    };
  }
}

if (require.main === module) {
  if (buildPermissionNodeOptions(process.execArgv)) {
    applyPermissionNodeOptionsToEnv(process.env, process.execArgv, { platform: process.platform, mutate: true });
  }
  const routeHandlers = new Map();
  const serviceMethods = new Map();
  const commandHandlers = new Map();
  const hookHandlers = new Map();
  const trayHandlers = new Map();
  const overlayInteractionHandlers = new Map();
  const notificationChannelHandlers = new Map();
  const notificationConfigHandlers = new Map();
  const externalAgentAdapters = new Map();
  const workerAgentProcesses = new Map();
  const activeWorkerSessions = new Map();
  const eventHandlers = new Map();
  const stateHandlers = new Map();
  const settingsListeners = new Set();
  const pendingRpc = new Map();
  let rpcSeq = 0;
  let hookSeq = 0;
  let pluginMod = null;
  let pluginId = '';
  let currentSettings = {};
  let hostProxyRef = null;

  function sendParent(msg) {
    if (typeof process.send === 'function') {
      process.send(msg);
    }
  }

  const DEFAULT_APPROVAL_IPC_TIMEOUT_MS = 302000;
  const MAX_WORKER_IPC_TIMEOUT_MS = 310000;

  function resolveApprovalIpcTimeoutMs(approvalTimeoutMs) {
    const raw = Number(approvalTimeoutMs);
    if (Number.isFinite(raw) && raw > 0) {
      return Math.min(MAX_WORKER_IPC_TIMEOUT_MS, Math.max(1000, Math.floor(raw) + 2000));
    }
    return DEFAULT_APPROVAL_IPC_TIMEOUT_MS;
  }

  function callParent(action, payload, timeoutMs) {
    const id = ++rpcSeq;
    const defaultTimeout = action === 'rpcCall' ? 25000 : 8000;
    const limit = Number(timeoutMs) > 0
      ? Math.min(MAX_WORKER_IPC_TIMEOUT_MS, Math.max(1000, Number(timeoutMs)))
      : defaultTimeout;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingRpc.delete(id);
        reject(new Error(`Worker IPC timeout: ${action}`));
      }, limit);
      pendingRpc.set(id, { resolve, reject, timer });
      sendParent({ type: 'ipc-call', id, action, payload });
    });
  }

  process.on('message', async (/** @type {Record<string, any>} */ msg) => {
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'ipc-reply') {
      const pending = pendingRpc.get(msg.id);
      if (!pending) return;
      pendingRpc.delete(msg.id);
      clearTimeout(pending.timer);
      if (msg.error) {
        const err = /** @type {Error & Record<string, any>} */ (new Error(msg.error));
        if (msg.errorCode) err.code = msg.errorCode;
        if (msg.errorDetails && typeof msg.errorDetails === 'object' && !Array.isArray(msg.errorDetails)) {
          err.details = msg.errorDetails;
        }
        pending.reject(err);
      } else pending.resolve(msg.result);
      return;
    }

    if (msg.type === 'bridge-invoke') {
      const handler = routeHandlers.get(msg.subPath);
      try {
        if (!handler) throw new Error(`Route not found in worker: ${msg.subPath}`);
        const result = await handler(msg.body, { pluginId, subPath: msg.subPath });
        sendParent({ type: 'bridge-reply', reqId: msg.reqId, result });
      } catch (err) {
        sendParent({ type: 'bridge-reply', reqId: msg.reqId, error: err?.message || String(err) });
      }
      return;
    }

    if (msg.type === 'service-invoke') {
      const methods = serviceMethods.get(msg.serviceName);
      try {
        const fn = methods?.[msg.method];
        if (typeof fn !== 'function') throw new Error(`Method not found: ${msg.serviceName}.${msg.method}`);
        const result = await fn(...(msg.args || []));
        sendParent({ type: 'service-reply', reqId: msg.reqId, result });
      } catch (err) {
        sendParent({ type: 'service-reply', reqId: msg.reqId, error: err?.message || String(err) });
      }
      return;
    }

    if (msg.type === 'command-invoke') {
      const fn = commandHandlers.get(msg.commandId);
      try {
        if (typeof fn !== 'function') throw new Error(`Command not found in worker: ${msg.commandId}`);
        const result = await fn(...(Array.isArray(msg.args) ? msg.args : []));
        sendParent({ type: 'command-reply', reqId: msg.reqId, result: result === undefined ? null : result });
      } catch (err) {
        sendParent({ type: 'command-reply', reqId: msg.reqId, error: err?.message || String(err) });
      }
      return;
    }

    if (msg.type === 'hook-invoke') {
      const fn = hookHandlers.get(msg.hookId);
      try {
        if (typeof fn !== 'function') throw new Error(`Hook not found in worker: ${msg.hookId}`);
        const result = await fn(msg.ctx);
        sendParent({ type: 'hook-reply', reqId: msg.reqId, result: result === undefined ? null : result });
      } catch (err) {
        sendParent({ type: 'hook-reply', reqId: msg.reqId, error: err?.message || String(err) });
      }
      return;
    }

    if (msg.type === 'tray-click') {
      const fn = trayHandlers.get(msg.itemId);
      try {
        if (typeof fn !== 'function') throw new Error(`Tray handler not found in worker: ${msg.itemId}`);
        const ctx = {
          ...(msg.ctx || {}),
          update: (patch) => hostProxyRef?.tray?.updateMenuItem(msg.itemId, patch)
        };
        const result = await fn(ctx);
        sendParent({ type: 'tray-click-reply', reqId: msg.reqId, result: result === undefined ? null : result });
      } catch (err) {
        sendParent({ type: 'tray-click-reply', reqId: msg.reqId, error: err?.message || String(err) });
      }
      return;
    }

    if (msg.type === 'settings-changed') {
      currentSettings = msg.values && typeof msg.values === 'object' ? { ...msg.values } : {};
      const changedKeys = Array.isArray(msg.changedKeys) ? [...msg.changedKeys] : [];
      for (const fn of Array.from(settingsListeners)) {
        try { fn({ ...currentSettings }, changedKeys); } catch {}
      }
      return;
    }

    if (msg.type === 'event-deliver') {
      const set = eventHandlers.get(msg.topic);
      if (set) {
        for (const fn of set) {
          try { fn(msg.payload, msg.meta); } catch {}
        }
      }
      return;
    }

    if (msg.type === 'state-deliver') {
      const set = stateHandlers.get(msg.key);
      if (set) {
        for (const fn of set) {
          try { fn(msg.value, msg.meta); } catch {}
        }
      }
      return;
    }

    if (msg.type === 'overlay-interaction') {
      const set = overlayInteractionHandlers.get(msg.windowId);
      if (set) {
        for (const fn of Array.from(set)) {
          try { fn(msg.event); } catch {}
        }
      }
      return;
    }

    if (msg.type === 'notification-send') {
      const entry = notificationChannelHandlers.get(msg.channelId);
      try {
        if (!entry) throw new Error(`Notification channel not found in worker: ${msg.channelId}`);
        const fn = msg.isTest && typeof entry.test === 'function' ? entry.test : entry.send;
        const result = await fn(msg.event, {
          channelId: `${pluginId}:${msg.channelId}`,
          localId: msg.channelId,
          pluginId,
          config: msg.config || {},
          isTest: Boolean(msg.isTest)
        });
        sendParent({
          type: 'notification-send-reply',
          reqId: msg.reqId,
          result: result === undefined ? { ok: true } : result
        });
      } catch (err) {
        sendParent({
          type: 'notification-send-reply',
          reqId: msg.reqId,
          error: err?.message || String(err)
        });
      }
      return;
    }

    if (msg.type === 'notification-config-changed') {
      const listeners = notificationConfigHandlers.get(msg.localId);
      if (listeners) {
        for (const fn of Array.from(listeners)) {
          try { fn(msg.snapshot); } catch {}
        }
      }
      return;
    }

    if (msg.type === 'agent-process-event') {
      const proc = workerAgentProcesses.get(msg.processId);
      if (!proc) return;
      if (msg.event === 'stdout') {
        try { proc.onStdout?.(msg.data); } catch {}
      } else if (msg.event === 'stderr') {
        try { proc.onStderr?.(msg.data); } catch {}
      } else if (msg.event === 'error') {
        try { proc.onError?.(msg.error); } catch {}
      } else if (msg.event === 'exit') {
        workerAgentProcesses.delete(msg.processId);
        try { proc.onExit?.(msg.data); } catch {}
        proc.resolveWait?.(msg.data || { code: null, signal: null });
      }
      return;
    }

    if (msg.type === 'agent-invoke') {
      const adapter = externalAgentAdapters.get(msg.adapterId);
      try {
        if (!adapter) throw new Error(`External agent adapter not found in worker: ${msg.adapterId}`);
        const sessionId = msg.sessionId;
        let sessionState = activeWorkerSessions.get(sessionId);
        if (!sessionState) {
          sessionState = { aborted: false };
          activeWorkerSessions.set(sessionId, sessionState);
        }
        if (msg.op === 'cancelSession' || msg.op === 'stopSession') {
          sessionState.aborted = true;
        } else if (msg.op === 'sendMessage' || msg.op === 'startSession') {
          sessionState.aborted = false;
        }
        const ctx = {
          sessionId,
          adapterId: `${pluginId}:${msg.adapterId}`,
          cwd: msg.cwd || process.cwd(),
          config: msg.config || {},
          signal: {
            get aborted() {
              return Boolean(sessionState.aborted);
            }
          },
          emit(event) {
            void callParent('agents:sessionEvent', { sessionId, event }).catch(() => {});
          },
          async spawn(command, args = [], opts = {}) {
            const res = await callParent('agents:spawnProcess', {
              sessionId,
              command,
              args: Array.isArray(args) ? args.map(String) : [],
              cwd: opts?.cwd,
              env: opts?.env,
              stdin: opts?.stdin
            });
            const processId = res?.processId;
            let resolveWait;
            const waitPromise = new Promise((resolve) => {
              resolveWait = resolve;
            });
            workerAgentProcesses.set(processId, {
              onStdout: opts?.onStdout,
              onStderr: opts?.onStderr,
              onError: opts?.onError,
              onExit: opts?.onExit,
              resolveWait
            });
            return {
              processId,
              pid: res?.pid ?? null,
              write: (data) => callParent('agents:killProcess', { processId, op: 'write', data }),
              endStdin: () => callParent('agents:killProcess', { processId, op: 'endStdin' }),
              kill: (signal = 'SIGTERM') => callParent('agents:killProcess', { processId, signal }),
              wait: () => waitPromise
            };
          },
          runAcp(spec = {}, turnOverrides = {}) {
            return callParent('agents:runAcp', { sessionId, spec, turnOverrides }, (spec?.turnTimeoutMs || spec?.requestTimeoutMs || 120000) + 10000);
          }
        };
        const fn = adapter[msg.op];
        const result = typeof fn === 'function' ? await fn(ctx, msg.payload || {}) : undefined;
        if (msg.op === 'stopSession') activeWorkerSessions.delete(sessionId);
        sendParent({
          type: 'agent-invoke-reply',
          reqId: msg.reqId,
          result: result === undefined ? { ok: true } : result
        });
      } catch (err) {
        sendParent({
          type: 'agent-invoke-reply',
          reqId: msg.reqId,
          error: err?.message || String(err),
          code: err?.code || null
        });
      }
      return;
    }

    if (msg.type === 'init') {
      pluginId = msg.pluginId;
      currentSettings = msg.settingsValues && typeof msg.settingsValues === 'object'
        ? { ...msg.settingsValues }
        : {};
      if (!process.env.AGY_DADDY_HOST_DIR) {
        process.env.AGY_DADDY_HOST_DIR = path.resolve(__dirname, '..', '..');
      }
      const sendAuditSync = (entry) => {
        sendParent({ type: 'audit-record', entry });
      };
      const store = new PluginDataStore(pluginId, {
        stateDir: msg.stateDir,
        onAudit: sendAuditSync
      });
      const workerRedactor = createRedactor({
        rules: Array.isArray(msg.redactionRules) ? msg.redactionRules : []
      });
      const workspaceOrg = createWorkspaceOrgRuntime();
      const perms = msg.grantedPermissions || [];
      const hostProxy = {
        pluginId,
        manifest: msg.manifest || null,
        permissions: [...perms],
        storage: store,
        workspaceOrg,
        redactor: workerRedactor,
        bridge: {
          async registerRoute(subPath, handler, opts = {}) {
            const clean = subPath.startsWith('/') ? subPath : `/${subPath}`;
            routeHandlers.set(clean, handler);
            await callParent('registerRoute', { subPath: clean, timeoutMs: opts?.timeoutMs });
            return () => routeHandlers.delete(clean);
          }
        },
        rpc: {
          capabilities: NATIVE_RPC_CAPABILITIES,
          getCapabilities: () => NATIVE_RPC_CAPABILITIES,
          getOrigin: () => callParent('rpcGetOrigin', {}),
          call: (method, body, opts = {}) => callParent(
            'rpcCall',
            { method, body, timeoutMs: opts?.timeoutMs, retryOnTimeout: opts?.retryOnTimeout },
            opts?.timeoutMs
          )
        },
        services: {
          async provide(name, methods, opts = {}) {
            const mObj = methods?.methods || methods || {};
            serviceMethods.set(name, mObj);
            await callParent('provideService', {
              name,
              version: opts.version || methods?.version || '1.0.0',
              realm: 'node',
              methodNames: Object.keys(mObj)
            });
          },
          call: (name, method, args = [], opts = {}) => callParent('callService', { name, method, args, opts }),
          get: (name, opts = {}) => new Proxy({}, {
            get(_, prop) {
              if (prop === 'then') return undefined;
              return async (...args) => {
                const res = await callParent('callService', { name, method: String(prop), args, opts });
                return res && typeof res === 'object' && 'value' in res ? res.value : res;
              };
            }
          }),
          has: (name) => callParent('hasService', { name })
        },
        events: {
          emit: (topic, payload) => callParent('emitEvent', { topic, payload }),
          on: async (topic, fn) => {
            if (!eventHandlers.has(topic)) eventHandlers.set(topic, new Set());
            eventHandlers.get(topic).add(fn);
            await callParent('subscribeEvent', { topic });
            return () => eventHandlers.get(topic)?.delete(fn);
          }
        },
        state: {
          set: (key, value) => callParent('setState', { key, value }),
          get: (key) => callParent('getState', { key }),
          subscribe: async (key, fn) => {
            if (!stateHandlers.has(key)) stateHandlers.set(key, new Set());
            stateHandlers.get(key).add(fn);
            const current = await callParent('subscribeState', { key });
            if (current) {
              try { fn(current.value, { key, version: current.version, replay: true }); } catch {}
            }
            return () => stateHandlers.get(key)?.delete(fn);
          }
        },
        net: {
          fetch: createScopedNetFetch(pluginId, perms, null, globalThis.fetch, sendAuditSync)
        },
        hooks: {
          register(hookName, fn) {
            if (typeof hookName !== 'string' || !hookName.trim()) {
              throw new Error('hookName must be a non-empty string');
            }
            if (typeof fn !== 'function') {
              throw new Error(`Hook handler for ${hookName} must be a function`);
            }
            const cleanName = hookName.trim();
            if ((cleanName === 'hostLaunchArgs' || cleanName === 'hostLaunchEnv') && !perms.includes('host:launch-args')) {
              throw new Error(`HOOK_PERMISSION_DENIED: ${pluginId} requires host:launch-args`);
            }
            const hookId = ++hookSeq;
            hookHandlers.set(hookId, fn);
            void callParent('registerHook', { hookId, hookName: cleanName }).catch(() => {
              hookHandlers.delete(hookId);
            });
            return () => {
              hookHandlers.delete(hookId);
              void callParent('unregisterHook', { hookId }).catch(() => {});
            };
          }
        },
        control: perms.includes('host:control')
          ? {
              invoke(routePath, body = {}) {
                const raw = String(routePath || '').trim();
                const normalized = raw.startsWith('/') ? raw : `/${raw}`;
                return callParent('hostControl', { routePath: normalized, body });
              }
            }
          : undefined,
        settings: {
          get() {
            return { ...currentSettings };
          },
          async update(patch) {
            const res = await callParent('updateSettings', { patch: patch || {} });
            if (res && res.values && typeof res.values === 'object') {
              currentSettings = { ...res.values };
            }
            return res;
          },
          async save(values) {
            const res = await callParent('updateSettings', { patch: values || {} });
            if (res && res.values && typeof res.values === 'object') {
              currentSettings = { ...res.values };
            }
            return res;
          },
          onChange(fn) {
            if (typeof fn !== 'function') return () => {};
            settingsListeners.add(fn);
            return () => settingsListeners.delete(fn);
          }
        },
        commands: {
          async register(commandId, handler) {
            if (typeof commandId !== 'string' || !commandId.trim()) {
              throw new Error('commandId must be a non-empty string');
            }
            if (typeof handler !== 'function') {
              throw new Error(`Command handler for ${commandId} must be a function`);
            }
            commandHandlers.set(commandId, handler);
            await callParent('registerCommand', { commandId });
            return () => {
              if (commandHandlers.get(commandId) === handler) {
                commandHandlers.delete(commandId);
              }
              void callParent('unregisterCommand', { commandId }).catch(() => {});
            };
          },
          execute(commandId, args = []) {
            return callParent('executeCommand', { commandId, args: Array.isArray(args) ? args : [] });
          }
        },
        tray: (() => {
          const serializeTrayObj = (obj, fallbackId = '') => {
            if (!obj || typeof obj !== 'object') return obj;
            const out = { ...obj };
            const itemId = typeof out.id === 'string' && out.id.trim() ? out.id.trim() : fallbackId;
            if (typeof out.onClick === 'function') {
              if (itemId) trayHandlers.set(itemId, out.onClick);
              out.hasOnClick = true;
              delete out.onClick;
            }
            if (Array.isArray(out.submenu)) {
              out.submenu = out.submenu.map((sub) => serializeTrayObj(sub));
            }
            return out;
          };
          return {
            async registerMenuItem(def) {
              if (!def || typeof def !== 'object' || typeof def.id !== 'string' || !def.id.trim()) {
                throw new Error('Tray menu item id must be a non-empty string');
              }
              const localId = def.id.trim();
              const payloadDef = serializeTrayObj(def, localId);
              const res = await callParent('registerTrayMenuItem', { def: payloadDef });
              return {
                id: res?.id || localId,
                fullId: res?.fullId || `${pluginId}:${localId}`,
                update: (patch) => hostProxy.tray.updateMenuItem(localId, patch),
                dispose: () => hostProxy.tray.unregisterMenuItem(localId)
              };
            },
            updateMenuItem(itemId, patch) {
              const payloadPatch = serializeTrayObj(patch, itemId);
              return callParent('updateTrayMenuItem', { itemId, patch: payloadPatch });
            },
            unregisterMenuItem(itemId) {
              trayHandlers.delete(itemId);
              return callParent('unregisterTrayMenuItem', { itemId });
            },
            listMenuItems() {
              return callParent('listTrayMenuItems', {});
            }
          };
        })(),
        overlay: {
          isSupported: () => callParent('overlay:isSupported', {}),
          async createWindow(def) {
            const res = await callParent('overlay:createWindow', { def: def || {} });
            const localId = res.id;
            return {
              id: localId,
              fullId: res.fullId,
              setScene: (scene) => callParent('overlay:setScene', { windowId: localId, scene }),
              updateState: (patch) => callParent('overlay:updateState', { windowId: localId, patch }),
              setBounds: (bounds) => callParent('overlay:setBounds', { windowId: localId, bounds }),
              setVisible: (visible) => callParent('overlay:setVisible', { windowId: localId, visible }),
              onInteraction(handler) {
                if (typeof handler !== 'function') return () => {};
                if (!overlayInteractionHandlers.has(localId)) overlayInteractionHandlers.set(localId, new Set());
                overlayInteractionHandlers.get(localId).add(handler);
                return () => overlayInteractionHandlers.get(localId)?.delete(handler);
              },
              dispose: async () => {
                overlayInteractionHandlers.delete(localId);
                return callParent('overlay:dispose', { windowId: localId });
              }
            };
          },
          listWindows: () => callParent('overlay:listWindows', {}),
          disposeAll: async () => {
            overlayInteractionHandlers.clear();
            return callParent('overlay:disposeAll', {});
          }
        },
        notifications: {
          async registerChannel(def) {
            if (!def || typeof def !== 'object' || typeof def.id !== 'string' || !def.id.trim()) {
              throw new Error('Notification channel id must be a non-empty string');
            }
            if (typeof def.send !== 'function') {
              throw new Error(`Notification channel ${def.id} must provide a send function`);
            }
            const localId = def.id.trim();
            notificationChannelHandlers.set(localId, {
              send: def.send,
              test: typeof def.test === 'function' ? def.test : null
            });
            try {
              const res = await callParent('notifications:registerChannel', {
                def: {
                  id: localId,
                  displayName: def.displayName,
                  description: def.description,
                  configSchema: def.configSchema,
                  hasTest: typeof def.test === 'function'
                }
              });
              return {
                id: res?.id || localId,
                fullId: res?.fullId || `${pluginId}:${localId}`,
                dispose: () => hostProxy.notifications.unregisterChannel(localId)
              };
            } catch (err) {
              notificationChannelHandlers.delete(localId);
              throw err;
            }
          },
          unregisterChannel(localId) {
            notificationChannelHandlers.delete(localId);
            return callParent('notifications:unregisterChannel', { localId });
          },
          listChannels() {
            return callParent('notifications:listChannels', {});
          },
          getChannelConfig(localId) {
            return callParent('notifications:getChannelConfig', { localId });
          },
          async onChannelConfigChange(localId, handler) {
            const cleanId = typeof localId === 'string' ? localId.trim() : '';
            if (!cleanId) throw new Error('localId must be a non-empty string');
            if (typeof handler !== 'function') throw new Error('handler must be a function');
            if (!notificationConfigHandlers.has(cleanId)) {
              notificationConfigHandlers.set(cleanId, new Set());
              await callParent('notifications:subscribeChannelConfig', { localId: cleanId });
            }
            const set = notificationConfigHandlers.get(cleanId);
            set.add(handler);
            return () => {
              set.delete(handler);
            };
          }
        },
        git: {
          getStatus: (params = {}) => callParent('git:status', params || {}),
          listChanges: (params = {}) => callParent('git:changes', params || {}),
          getDiff: (params = {}) => callParent('git:diff', params || {}),
          listRecoveryPoints: (params = {}) => callParent('git:listRecoveryPoints', params || {}),
          accept: (params = {}) => callParent('git:accept', params || {}),
          reject: (params = {}) => callParent('git:reject', params || {}),
          restoreRecoveryPoint: (params = {}) => callParent(
            'git:restoreRecoveryPoint',
            params || {},
            resolveApprovalIpcTimeoutMs(params?.approvalTimeoutMs)
          ),
          listBranches: (params = {}) => callParent('git:listBranches', params || {}),
          createBranch: (params = {}) => callParent('git:createBranch', params || {}),
          checkoutBranch: (params = {}) => callParent('git:checkoutBranch', params || {}),
          commit: (params = {}) => callParent('git:commit', params || {}),
          push: (params = {}) => callParent(
            'git:push',
            params || {},
            resolveApprovalIpcTimeoutMs(params?.approvalTimeoutMs)
          ),
          merge: (params = {}) => callParent(
            'git:merge',
            params || {},
            resolveApprovalIpcTimeoutMs(params?.approvalTimeoutMs)
          ),
          listWorktrees: (params = {}) => callParent('git:listWorktrees', params || {}),
          createWorktree: (params = {}) => callParent('git:createWorktree', params || {}, 185_000),
          removeWorktree: (params = {}) => callParent(
            'git:removeWorktree',
            params || {},
            resolveApprovalIpcTimeoutMs(params?.approvalTimeoutMs)
          )
        },
        github: {
          getRepoInfo: (params = {}) => callParent('github:repoInfo', params || {}),
          listIssues: (params = {}) => callParent('github:listIssues', params || {}),
          getIssue: (params = {}) => callParent('github:getIssue', params || {}),
          listPulls: (params = {}) => callParent('github:listPulls', params || {}),
          getPull: (params = {}) => callParent('github:getPull', params || {}),
          getPullDiff: (params = {}) => callParent('github:getPullDiff', params || {}),
          getPullChecks: (params = {}) => callParent('github:getPullChecks', params || {}),
          listWorkflowRuns: (params = {}) => callParent('github:listWorkflowRuns', params || {}),
          listReleases: (params = {}) => callParent('github:listReleases', params || {}),
          commentIssue: (params = {}) => callParent('github:commentIssue', params || {}),
          commentPull: (params = {}) => callParent('github:commentPull', params || {}),
          reviewPull: (params = {}) => callParent('github:reviewPull', params || {}),
          createIssue: (params = {}) => callParent('github:createIssue', params || {}),
          updateIssue: (params = {}) => callParent('github:updateIssue', params || {}),
          createPull: (params = {}) => callParent('github:createPull', params || {}),
          mergePull: (params = {}) => callParent(
            'github:mergePull',
            params || {},
            resolveApprovalIpcTimeoutMs(params?.approvalTimeoutMs)
          )
        },
        approvals: {
          request: (input = {}) => callParent('approvals:request', input || {}),
          waitForDecision: (approvalId, options = {}) => callParent(
            'approvals:waitForDecision',
            { approvalId, options: {} },
            options?.timeoutMs || DEFAULT_APPROVAL_IPC_TIMEOUT_MS
          ),
          requestAndWait: (input = {}, options = {}) => callParent(
            'approvals:requestAndWait',
            { input: input || {}, options: {} },
            options?.timeoutMs || resolveApprovalIpcTimeoutMs(input?.ttlMs)
          ),
          resolve: (approvalId, input = {}) => callParent('approvals:resolve', { approvalId, input: input || {} }),
          cancel: (approvalId, input = {}) => callParent('approvals:cancel', { approvalId, input: input || {} }),
          get: (approvalId) => callParent('approvals:get', { approvalId }),
          list: (filters = {}) => callParent('approvals:list', filters || {})
        },
        agents: {
          async registerAdapter(def) {
            if (!def || typeof def !== 'object' || typeof def.id !== 'string' || !def.id.trim()) {
              throw new Error('External agent adapter id must be a non-empty string');
            }
            if (typeof def.sendMessage !== 'function') {
              throw new Error(`External agent adapter ${def.id} must provide a sendMessage function`);
            }
            const localId = def.id.trim();
            externalAgentAdapters.set(localId, {
              startSession: typeof def.startSession === 'function' ? def.startSession : null,
              sendMessage: def.sendMessage,
              cancelSession: typeof def.cancelSession === 'function' ? def.cancelSession : null,
              stopSession: typeof def.stopSession === 'function' ? def.stopSession : null
            });
            try {
              const res = await callParent('agents:registerAdapter', {
                def: {
                  id: localId,
                  displayName: def.displayName,
                  description: def.description,
                  capabilities: def.capabilities,
                  defaultTimeoutMs: def.defaultTimeoutMs,
                  runtimeCheck: def.runtimeCheck,
                  installGuide: def.installGuide,
                  hasStartSession: typeof def.startSession === 'function',
                  hasCancelSession: typeof def.cancelSession === 'function',
                  hasStopSession: typeof def.stopSession === 'function'
                }
              });
              return {
                id: res?.id || localId,
                fullId: res?.fullId || `${pluginId}:${localId}`,
                dispose: () => hostProxy.agents.unregisterAdapter(localId)
              };
            } catch (err) {
              externalAgentAdapters.delete(localId);
              throw err;
            }
          },
          unregisterAdapter(localId) {
            externalAgentAdapters.delete(localId);
            return callParent('agents:unregisterAdapter', { localId });
          },
          listAdapters() {
            return callParent('agents:listAdapters', {});
          },
          probeRuntime(opts = {}) {
            return callParent('agents:probeRuntime', opts || {});
          },
          browseExecutable(opts = {}) {
            return callParent('agents:browseExecutable', opts || {});
          },
          startSession(params = {}) {
            return callParent('agents:startSession', params || {});
          },
          sendMessage(params = {}) {
            return callParent('agents:sendMessage', params || {}, (Number(params?.timeoutMs) || 120000) + 10000);
          },
          getSession(sessionId, options = {}) {
            return callParent('agents:getSession', { sessionId, options });
          },
          listSessions() {
            return callParent('agents:listSessions', {});
          },
          cancelSession(sessionId) {
            return callParent('agents:cancelSession', { sessionId });
          },
          stopSession(sessionId) {
            return callParent('agents:stopSession', { sessionId });
          },
          grantSessionPermission(sessionId, grant = {}, actor = {}) {
            return callParent('agents:grantSessionPermission', { sessionId, grant, actor });
          },
          getSessionHandoff(sessionId) {
            return callParent('agents:getSessionHandoff', { sessionId });
          },
          getHandoffHistory(filters = {}) {
            return callParent('agents:getHandoffHistory', filters || {});
          },
          listWslDistros(opts = {}) {
            return callParent('agents:listWslDistros', opts || {});
          }
        },
        workspace: {
          listWorktreeSessions: (filters = {}) => callParent('workspace:listWorktreeSessions', filters || {}),
          getWorktreeExposureConfig: () => callParent('workspace:getWorktreeExposureConfig', {}),
          setWorktreeExposureConfig: (config = {}) => callParent('workspace:setWorktreeExposureConfig', config || {})
        }
      };
      hostProxyRef = hostProxy;

      try {
        installWorkerCapabilityAuditors({
          pluginDir: msg.pluginDir,
          pluginDataDir: store.dir,
          hostDir: process.env.AGY_DADDY_HOST_DIR,
          onAudit: sendAuditSync
        });
        const entryFile = path.resolve(msg.pluginDir, msg.mainPath);
        pluginMod = require(entryFile);
        if (typeof pluginMod?.activate === 'function') {
          await pluginMod.activate(hostProxy);
        }
        sendParent({ type: 'ready' });
      } catch (err) {
        sendParent({ type: 'init-error', error: err?.stack || err?.message || String(err) });
      }
      return;
    }

    if (msg.type === 'deactivate') {
      try {
        if (typeof pluginMod?.deactivate === 'function') {
          await pluginMod.deactivate();
        }
      } catch {}
      sendParent({ type: 'deactivated' });
      process.exit(0);
    }
  });
}

module.exports = {
  matchOutboundDomain,
  createScopedNetFetch,
  classifyFsCapability,
  patchChildProcessArgsWithPermissionEnv
};
