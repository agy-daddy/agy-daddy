#!/usr/bin/env node
// @ts-check
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { getStateDir } = require('./paths');

const BRIDGE_FILENAME = 'agents-mcp-bridge.json';
const BRIDGE_TOKEN_HEADER = 'x-agy-agents-token';
const DEFAULT_RUN_TIMEOUT_MS = 300_000;
const MAX_RUN_TIMEOUT_MS = 30 * 60 * 1000;
const BRIDGE_TIMEOUT_PADDING_MS = 15_000;

const SAFE_ACP_MODES = new Set([
  'read-only',
  'workspace-write',
  'agent',
  'plan',
  'ask',
  'default'
]);

const SAFE_READ_ONLY_ACP_MODES = new Set([
  'read-only',
  'plan'
]);

const ALLOWED_CONFIG_OPTION_KEYS = new Set([
  'model',
  'reasoning_effort',
  'reasoningEffort',
  'profile',
  'effort'
]);

const FORBIDDEN_PARAMS = Object.freeze([
  'bypassPermissions',
  'allowMainWorkspace',
  'sessionGrant',
  'yolo',
  'skipApproval',
  'bypassApproval'
]);

const ALLOWED_RUN_KEYS = new Set([
  'adapterId',
  'prompt',
  'cwd',
  'worktreePath',
  'repoRoot',
  'branch',
  'mode',
  'readOnly',
  'timeoutMs',
  'configOptions'
]);

const READ_ONLY_PROMPT_PREFIX = [
  '[READ-ONLY REVIEW CONSTRAINT]',
  'Operate strictly in read-only review mode.',
  'Do NOT modify, create, or delete files, do NOT run destructive commands, and do NOT run git commit/push/merge.',
  'Inspect the code and report structured findings (severity, file/line, root cause, suggested fix).',
  ''
].join('\n');

const TOOLS = Object.freeze([
  {
    name: 'external_agent_list_adapters',
    description: 'List registered external agent adapters (e.g. codex, claude, pi), their availability probes, and capabilities.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    }
  },
  {
    name: 'external_agent_run',
    description: 'Run a delegated task or read-only code review using an external agent adapter via ExternalAgentManager, returning outputText and structured handoffReport. Never grants bypassPermissions or allowMainWorkspace.',
    inputSchema: {
      type: 'object',
      properties: {
        adapterId: { type: 'string', description: 'Adapter id or fullId (e.g. codex, claude, pi)' },
        prompt: { type: 'string', description: 'Task or code review prompt' },
        cwd: { type: 'string', description: 'Working directory (defaults to worktreePath or host default)' },
        worktreePath: { type: 'string', description: 'Git worktree path to scope the session' },
        repoRoot: { type: 'string', description: 'Repository root path' },
        branch: { type: 'string', description: 'Git branch name for handoff context' },
        mode: { type: 'string', enum: ['read-only', 'workspace-write', 'agent', 'plan', 'ask', 'default'], description: 'Optional safe ACP mode (permission-elevating modes are rejected)' },
        readOnly: { type: 'boolean', description: 'If true, prepends strict read-only review constraints to the prompt' },
        timeoutMs: { type: 'number', minimum: 200, maximum: MAX_RUN_TIMEOUT_MS, description: 'Turn timeout in milliseconds' },
        configOptions: {
          type: 'object',
          properties: {
            model: { type: 'string' },
            reasoning_effort: { type: 'string' },
            reasoningEffort: { type: 'string' },
            profile: { type: 'string' },
            effort: { type: 'string' }
          },
          additionalProperties: false,
          description: 'Optional per-turn model/effort/profile overrides only (mode and permission keys are forbidden)'
        }
      },
      required: ['adapterId', 'prompt'],
      additionalProperties: false
    }
  },
  {
    name: 'external_agent_get_handoff',
    description: 'Read structured handoffReport for a specific sessionId or list recent handoff records filtered by worktreePath.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: 'External agent session id' },
        worktreePath: { type: 'string', description: 'Optional worktree path filter when listing history' },
        limit: { type: 'number', minimum: 1, maximum: 200, description: 'Max number of history records (default 50)' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'external_agent_cancel',
    description: 'Cancel a running external agent session by sessionId.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: 'External agent session id to cancel' }
      },
      required: ['sessionId'],
      additionalProperties: false
    }
  }
]);

function makeError(code, message) {
  const err = /** @type {Error & { code?: string }} */ (new Error(message));
  err.code = code;
  return err;
}

function safeTokenEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function assertNoForbiddenParams(params) {
  if (!params || typeof params !== 'object') return;
  for (const key of FORBIDDEN_PARAMS) {
    if (Object.prototype.hasOwnProperty.call(params, key) && params[key] !== undefined) {
      throw makeError('FORBIDDEN_PARAM', `Parameter "${key}" is strictly forbidden in external-agent MCP`);
    }
  }
}

function getBridgeFilePath(stateDir) {
  const dir = stateDir || process.env.AGY_DADDY_STATE_DIR || getStateDir();
  return path.join(dir, BRIDGE_FILENAME);
}

function readBridgeInfo(stateDir) {
  const dir = stateDir || process.env.AGY_DADDY_STATE_DIR || '';
  if (!dir) return null;
  const p = path.join(dir, BRIDGE_FILENAME);
  if (!fs.existsSync(p)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (parsed && Number(parsed.port) > 0 && typeof parsed.token === 'string' && parsed.token) {
      return parsed;
    }
  } catch {}
  return null;
}

function resolveBridgeTimeoutMs(action, params = {}) {
  if (action === 'external_agent_run') {
    const requested = Number(params?.timeoutMs);
    const base = Number.isFinite(requested) && requested > 0
      ? Math.min(MAX_RUN_TIMEOUT_MS, Math.round(requested))
      : DEFAULT_RUN_TIMEOUT_MS;
    return base + BRIDGE_TIMEOUT_PADDING_MS;
  }
  return 30_000;
}

function callLocalBridge(bridgeInfo, action, params = {}) {
  const timeoutMs = resolveBridgeTimeoutMs(action, params);
  return new Promise((resolve) => {
    const body = JSON.stringify({ action, params });
    const req = http.request({
      hostname: '127.0.0.1',
      port: Number(bridgeInfo.port),
      path: '/mcp',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body, 'utf8'),
        'X-Agy-Agents-Token': bridgeInfo.token
      },
      timeout: timeoutMs
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          resolve(parsed);
        } catch (err) {
          resolve({ ok: false, errorCode: 'INVALID_BRIDGE_RESPONSE', message: err.message });
        }
      });
    });
    req.on('error', (err) => {
      resolve({ ok: false, errorCode: 'BRIDGE_CONNECT_FAILED', message: err.message });
    });
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, errorCode: 'BRIDGE_TIMEOUT', message: `Agents MCP bridge timed out after ${timeoutMs}ms` });
    });
    req.end(body);
  });
}

function buildEffectiveRunPrompt(prompt, readOnly) {
  const cleanPrompt = String(prompt || '').trim();
  if (!readOnly) return cleanPrompt;
  return `${READ_ONLY_PROMPT_PREFIX}${cleanPrompt}`;
}

function createAgentsMcpDispatcher(manager) {
  if (!manager) throw new Error('ExternalAgentManager instance is required');

  return async function dispatchAgentsMcp(action, rawParams = {}) {
    /** @type {Record<string, any>} */
    const params = rawParams && typeof rawParams === 'object' && !Array.isArray(rawParams) ? rawParams : {};
    assertNoForbiddenParams(params);

    switch (action) {
      case 'external_agent_list_adapters': {
        return {
          ok: true,
          adapters: manager.listAdapters()
        };
      }
      case 'external_agent_run': {
        for (const key of Object.keys(params)) {
          if (!ALLOWED_RUN_KEYS.has(key)) {
            throw makeError('UNKNOWN_PARAM', `Unknown parameter "${key}" for external_agent_run`);
          }
        }
        const adapterId = typeof params.adapterId === 'string' ? params.adapterId.trim() : '';
        if (!adapterId) throw makeError('INVALID_INPUT', 'adapterId is required');
        const rawPrompt = typeof params.prompt === 'string' ? params.prompt.trim() : '';
        if (!rawPrompt) throw makeError('INVALID_INPUT', 'prompt is required');

        const readOnly = params.readOnly === true;
        const requestedMode = typeof params.mode === 'string' && params.mode.trim() ? params.mode.trim() : '';
        if (requestedMode) {
          const allowedSet = readOnly ? SAFE_READ_ONLY_ACP_MODES : SAFE_ACP_MODES;
          if (!allowedSet.has(requestedMode)) {
            throw makeError(
              'FORBIDDEN_MODE',
              readOnly
                ? `ACP mode "${requestedMode}" is not allowed when readOnly=true`
                : `ACP mode "${requestedMode}" is not allowed in external-agent MCP`
            );
          }
        }
        let safeConfigOptions = null;
        if (params.configOptions !== undefined) {
          if (!params.configOptions || typeof params.configOptions !== 'object' || Array.isArray(params.configOptions)) {
            throw makeError('INVALID_INPUT', 'configOptions must be an object');
          }
          safeConfigOptions = {};
          for (const [k, v] of Object.entries(params.configOptions)) {
            if (!ALLOWED_CONFIG_OPTION_KEYS.has(k)) {
              throw makeError('FORBIDDEN_CONFIG_OPTION', `configOptions key "${k}" is not allowed in external-agent MCP`);
            }
            safeConfigOptions[k] = v;
          }
        }
        const rawTimeout = Number(params.timeoutMs);
        const effectiveTimeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0
          ? Math.min(MAX_RUN_TIMEOUT_MS, Math.max(200, Math.round(rawTimeout)))
          : DEFAULT_RUN_TIMEOUT_MS;
        const prompt = buildEffectiveRunPrompt(rawPrompt, readOnly);
        const startParams = {
          adapterId,
          ...(typeof params.cwd === 'string' && params.cwd.trim() ? { cwd: params.cwd.trim() } : {}),
          ...(typeof params.worktreePath === 'string' && params.worktreePath.trim() ? { worktreePath: params.worktreePath.trim() } : {}),
          ...(typeof params.repoRoot === 'string' && params.repoRoot.trim() ? { repoRoot: params.repoRoot.trim() } : {}),
          ...(typeof params.branch === 'string' && params.branch.trim() ? { branch: params.branch.trim() } : {}),
          timeoutMs: effectiveTimeoutMs
        };

        const started = await manager.startSession(startParams);
        const session = await manager.sendMessage({
          sessionId: started.sessionId,
          adapterId: started.adapterId,
          prompt,
          ...(requestedMode ? { mode: requestedMode } : {}),
          ...(safeConfigOptions ? { configOptions: safeConfigOptions } : {}),
          timeoutMs: effectiveTimeoutMs
        });

        return {
          ok: session?.status === 'completed',
          sessionId: session?.sessionId || started.sessionId,
          adapterId: session?.adapterId || started.adapterId,
          status: session?.status || 'unknown',
          outputText: session?.outputText || '',
          error: session?.error || null,
          handoff: session?.lastHandoff || null
        };
      }
      case 'external_agent_get_handoff': {
        for (const key of Object.keys(params)) {
          if (!['sessionId', 'worktreePath', 'limit'].includes(key)) {
            throw makeError('UNKNOWN_PARAM', `Unknown parameter "${key}" for external_agent_get_handoff`);
          }
        }
        const sessionId = typeof params.sessionId === 'string' ? params.sessionId.trim() : '';
        if (sessionId) {
          let handoff = null;
          try {
            handoff = manager.getSessionHandoff(sessionId);
          } catch (err) {
            if (err?.code !== 'SESSION_NOT_FOUND') throw err;
            const hist = manager.getHandoffHistory({ sessionId, limit: 1 });
            handoff = Array.isArray(hist) && hist.length > 0 ? hist[0] : null;
          }
          return {
            ok: true,
            sessionId,
            handoff
          };
        }
        const filters = {};
        if (typeof params.worktreePath === 'string' && params.worktreePath.trim()) {
          filters.worktreePath = params.worktreePath.trim();
        }
        if (Number.isFinite(Number(params.limit)) && Number(params.limit) > 0) {
          filters.limit = Math.min(200, Math.round(Number(params.limit)));
        }
        return {
          ok: true,
          handoffs: manager.getHandoffHistory(filters)
        };
      }
      case 'external_agent_cancel': {
        for (const key of Object.keys(params)) {
          if (key !== 'sessionId') {
            throw makeError('UNKNOWN_PARAM', `Unknown parameter "${key}" for external_agent_cancel`);
          }
        }
        const sessionId = typeof params.sessionId === 'string' ? params.sessionId.trim() : '';
        if (!sessionId) throw makeError('INVALID_INPUT', 'sessionId is required');
        return manager.cancelSession(sessionId);
      }
      default:
        throw makeError('UNKNOWN_ACTION', `Unknown external-agent MCP action: ${action}`);
    }
  };
}

/** @param {{ manager?: any, stateDir?: string }} [options] */
async function startAgentsMcpBridge(options = {}) {
  const { manager, stateDir } = options;
  if (!manager) throw new Error('ExternalAgentManager instance is required');
  const resolvedStateDir = stateDir || getStateDir();
  const dispatch = createAgentsMcpDispatcher(manager);
  const token = crypto.randomBytes(24).toString('hex');
  const bridgeFilePath = path.join(resolvedStateDir, BRIDGE_FILENAME);

  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/mcp') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, errorCode: 'NOT_FOUND', message: 'Not found' }));
      return;
    }
    const provided = String(req.headers[BRIDGE_TOKEN_HEADER] || '');
    if (!safeTokenEqual(provided, token)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, errorCode: 'FORBIDDEN', message: 'Invalid bridge token' }));
      return;
    }
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        const result = await dispatch(body.action, body.params || {});
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, result }));
      } catch (err) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: false,
          errorCode: err?.code || 'AGENTS_MCP_ERROR',
          message: err?.message || String(err)
        }));
      }
    });
  });

  await /** @type {Promise<void>} */ (new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  }));

  const addr = server.address();
  const port = addr && typeof addr === 'object' ? addr.port : 0;

  fs.mkdirSync(resolvedStateDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(
    bridgeFilePath,
    JSON.stringify({ port, token, pid: process.pid }),
    { encoding: 'utf8', mode: 0o600 }
  );

  let closed = false;
  return {
    port,
    token,
    bridgeFilePath,
    close: async () => {
      if (closed) return;
      closed = true;
      try {
        if (fs.existsSync(bridgeFilePath)) {
          const cur = JSON.parse(fs.readFileSync(bridgeFilePath, 'utf8'));
          if (!cur?.pid || Number(cur.pid) === process.pid) {
            fs.unlinkSync(bridgeFilePath);
          }
        }
      } catch {
        try { if (fs.existsSync(bridgeFilePath)) fs.unlinkSync(bridgeFilePath); } catch {}
      }
      await /** @type {Promise<void>} */ (new Promise((resolve) => {
        try {
          server.close(() => resolve());
          try { server.closeAllConnections?.(); } catch {}
        } catch {
          resolve();
        }
      }));
    }
  };
}

async function handleRpcMessage(msg, options = {}) {
  if (!msg || typeof msg !== 'object') return null;
  if (msg.method === 'notifications/initialized') return null;

  if (msg.method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id: msg.id ?? null,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'agy-daddy-agents-mcp', version: '1.0.0' }
      }
    };
  }

  if (msg.method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id: msg.id ?? null,
      result: { tools: TOOLS }
    };
  }

  if (msg.method === 'tools/call') {
    const toolName = msg.params?.name;
    const known = TOOLS.find((t) => t.name === toolName);
    if (!known) {
      return {
        jsonrpc: '2.0',
        id: msg.id ?? null,
        error: { code: -32601, message: `Unknown tool: ${toolName}` }
      };
    }

    const args = msg.params?.arguments || {};
    let payload;
    try {
      assertNoForbiddenParams(args);
      if (typeof options.dispatchFn === 'function') {
        const result = await options.dispatchFn(toolName, args);
        payload = { ok: true, result };
      } else {
        const bridgeInfo = readBridgeInfo(options.stateDir);
        if (!bridgeInfo) {
          payload = {
            ok: false,
            errorCode: 'AGENTS_BRIDGE_NOT_RUNNING',
            message: 'agy-daddy host external-agent MCP bridge is not active. Start agy-daddy daemon first.'
          };
        } else {
          payload = await callLocalBridge(bridgeInfo, toolName, args);
        }
      }
    } catch (err) {
      payload = {
        ok: false,
        errorCode: err?.code || 'AGENTS_MCP_ERROR',
        message: err?.message || String(err)
      };
    }

    return {
      jsonrpc: '2.0',
      id: msg.id ?? null,
      result: {
        content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
        isError: payload.ok === false || payload.result?.ok === false
      }
    };
  }

  if (msg.id !== undefined) {
    return {
      jsonrpc: '2.0',
      id: msg.id,
      error: { code: -32601, message: `Method not found: ${msg.method}` }
    };
  }
  return null;
}

function startStdioServer(stateDir) {
  let buf = Buffer.alloc(0);
  let useContentLength = false;

  const sendReply = (obj) => {
    if (!obj) return;
    const json = JSON.stringify(obj);
    if (useContentLength) {
      const byteLen = Buffer.byteLength(json, 'utf8');
      process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${json}`);
    } else {
      process.stdout.write(`${json}\n`);
    }
  };

  process.stdin.on('data', (chunk) => {
    const chunkBuf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    buf = Buffer.concat([buf, chunkBuf]);
    while (buf.length > 0) {
      const str = buf.toString('utf8');
      if (/^Content-Length:\s*(\d+)/i.test(str)) {
        useContentLength = true;
        const headerEnd = buf.indexOf('\r\n\r\n');
        const altEnd = headerEnd < 0 ? buf.indexOf('\n\n') : -1;
        const sepIdx = headerEnd >= 0 ? headerEnd : altEnd;
        const sepLen = headerEnd >= 0 ? 4 : 2;
        if (sepIdx < 0) return;
        const headerText = buf.subarray(0, sepIdx).toString('utf8');
        const m = headerText.match(/Content-Length:\s*(\d+)/i);
        const bodyLen = m ? Number(m[1]) : 0;
        const totalNeed = sepIdx + sepLen + bodyLen;
        if (buf.length < totalNeed) return;
        const bodyRaw = buf.subarray(sepIdx + sepLen, totalNeed).toString('utf8');
        buf = buf.subarray(totalNeed);
        void Promise.resolve().then(async () => {
          try {
            sendReply(await handleRpcMessage(JSON.parse(bodyRaw), { stateDir }));
          } catch {}
        });
        continue;
      }
      const nlIdx = buf.indexOf(10);
      if (nlIdx < 0) return;
      const line = buf.subarray(0, nlIdx).toString('utf8').trim();
      buf = buf.subarray(nlIdx + 1);
      if (!line) continue;
      void Promise.resolve().then(async () => {
        try {
          sendReply(await handleRpcMessage(JSON.parse(line), { stateDir }));
        } catch {}
      });
    }
  });
  process.stdin.on('end', () => process.exit(0));
}

if (require.main === module) {
  startStdioServer(process.env.AGY_DADDY_STATE_DIR || '');
}

module.exports = {
  BRIDGE_FILENAME,
  BRIDGE_TOKEN_HEADER,
  READ_ONLY_PROMPT_PREFIX,
  TOOLS,
  assertNoForbiddenParams,
  buildEffectiveRunPrompt,
  resolveBridgeTimeoutMs,
  getBridgeFilePath,
  readBridgeInfo,
  callLocalBridge,
  createAgentsMcpDispatcher,
  startAgentsMcpBridge,
  handleRpcMessage,
  startStdioServer
};
