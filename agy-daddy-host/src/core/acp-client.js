// @ts-check
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { isForbiddenFsPath } = require('../contracts/capability-policy');

const VALID_HANDOFF_STATUSES = new Set(['completed', 'blocked', 'partial']);
const DEFAULT_RPC_TIMEOUT_MS = 30000;

const REPORT_HANDOFF_RESULT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['status', 'summary'],
  properties: {
    status: {
      type: 'string',
      enum: ['completed', 'blocked', 'partial']
    },
    summary: {
      type: 'string',
      minLength: 1
    },
    verification: {
      type: 'array',
      items: { type: 'string' }
    },
    remainingRisks: {
      type: 'array',
      items: { type: 'string' }
    },
    followUpSuggestions: {
      type: 'array',
      items: { type: 'string' }
    },
    artifacts: {
      type: 'array',
      items: {
        oneOf: [
          { type: 'string' },
          {
            type: 'object',
            properties: {
              path: { type: 'string' },
              kind: { type: 'string' },
              title: { type: 'string' },
              summary: { type: 'string' }
            }
          }
        ]
      }
    }
  }
};

const REPORT_HANDOFF_RESULT_TOOL_DEF = {
  name: 'report_handoff_result',
  description: 'Submit the structured semantic handoff result for this delegated task without writing temporary files to the worktree.',
  inputSchema: REPORT_HANDOFF_RESULT_SCHEMA
};

function makeAcpError(code, message) {
  const err = /** @type {Error & Record<string, any>} */ (new Error(`${code}: ${message}`));
  err.code = code;
  return err;
}

function normalizeStringArray(value, maxItems = 50) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean)
    .slice(0, maxItems);
}

function normalizeArtifacts(value, maxItems = 50) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value.slice(0, maxItems)) {
    if (typeof item === 'string' && item.trim()) {
      out.push(item.trim());
    } else if (item && typeof item === 'object' && !Array.isArray(item)) {
      const entry = {};
      if (typeof item.path === 'string' && item.path.trim()) entry.path = item.path.trim();
      if (typeof item.kind === 'string' && item.kind.trim()) entry.kind = item.kind.trim();
      if (typeof item.title === 'string' && item.title.trim()) entry.title = item.title.trim();
      if (typeof item.summary === 'string' && item.summary.trim()) entry.summary = item.summary.trim();
      if (Object.keys(entry).length > 0) out.push(entry);
    }
  }
  return out;
}

function validateHandoffReport(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'report_handoff_result arguments must be an object' };
  }
  const status = typeof raw.status === 'string' ? raw.status.trim() : '';
  if (!VALID_HANDOFF_STATUSES.has(status)) {
    return { ok: false, error: `status must be one of completed, blocked, partial (got "${status}")` };
  }
  const summary = typeof raw.summary === 'string' ? raw.summary.trim() : '';
  if (!summary) {
    return { ok: false, error: 'summary must be a non-empty string' };
  }
  return {
    ok: true,
    value: {
      status,
      summary,
      verification: normalizeStringArray(raw.verification),
      remainingRisks: normalizeStringArray(raw.remainingRisks),
      followUpSuggestions: normalizeStringArray(raw.followUpSuggestions),
      artifacts: normalizeArtifacts(raw.artifacts)
    }
  };
}

function expandHome(rawPath, homeDir = os.homedir()) {
  const input = String(rawPath || '').trim();
  if (!input || !homeDir) return input;
  if (input === '~') return homeDir;
  if (input.startsWith('~/') || input.startsWith('~\\')) {
    return path.join(homeDir, input.slice(2));
  }
  return input;
}

function resolveCanonicalPath(rawPath, baseDir, options = {}) {
  const fsImpl = options.fsImpl || fs;
  const homeDir = options.homeDir || os.homedir();
  const expanded = expandHome(rawPath, homeDir);
  if (!expanded) return '';
  const resolved = path.isAbsolute(expanded)
    ? path.resolve(expanded)
    : path.resolve(baseDir || process.cwd(), expanded);

  // If exact path exists (including symlink), realpathSync resolves it directly.
  try {
    return fsImpl.realpathSync(resolved);
  } catch {}

  // Walk up to nearest existing ancestor so new files inside symlinked dirs are caught.
  const trailing = [];
  let cursor = resolved;
  while (cursor && cursor !== path.dirname(cursor)) {
    const parent = path.dirname(cursor);
    trailing.unshift(path.basename(cursor));
    cursor = parent;
    try {
      const realAncestor = fsImpl.realpathSync(cursor);
      return path.join(realAncestor, ...trailing);
    } catch {}
  }
  return resolved;
}

function isPathInside(candidatePath, parentPath, platform = process.platform) {
  if (!candidatePath || !parentPath) return false;
  const normCandidate = path.resolve(candidatePath);
  const normParent = path.resolve(parentPath);
  const a = platform === 'win32' ? normCandidate.toLowerCase() : normCandidate;
  const b = platform === 'win32' ? normParent.toLowerCase() : normParent;
  const rel = path.relative(b, a);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function isGitMetadataPath(candidatePath, rootPath, platform = process.platform) {
  if (!candidatePath) return false;
  const base = path.basename(candidatePath).toLowerCase();
  if (base === '.git') return true;
  if (rootPath && isPathInside(candidatePath, rootPath, platform)) {
    const rel = path.relative(path.resolve(rootPath), path.resolve(candidatePath));
    const segments = rel.split(/[\\/]+/).filter(Boolean);
    if (segments.some((seg) => seg.toLowerCase() === '.git')) return true;
  }
  return /[\\/]\.git(?:[\\/]|$)/i.test(candidatePath);
}

function extractFileToolPaths(toolName, rawInput = {}) {
  const candidates = [];
  const push = (v) => {
    if (typeof v === 'string' && v.trim()) candidates.push(v.trim());
  };
  if (rawInput && typeof rawInput === 'object') {
    const inputObj = /** @type {Record<string, any>} */ (rawInput);
    push(inputObj.file_path);
    push(inputObj.filePath);
    push(inputObj.target_file);
    push(inputObj.targetFile);
    push(inputObj.path);
    push(inputObj.notebook_path);
    push(inputObj.cwd);
    if (Array.isArray(inputObj.paths)) {
      for (const p of inputObj.paths) push(p);
    }
    if (Array.isArray(inputObj.files)) {
      for (const f of inputObj.files) {
        if (typeof f === 'string') push(f);
        else if (f && typeof f === 'object') push(f.path || f.file_path || f.filePath);
      }
    }
  }
  return Array.from(new Set(candidates));
}

const FILE_TOOL_NAMES = new Set([
  'read', 'edit', 'write', 'multiedit', 'notebookedit', 'glob', 'grep',
  'read_file', 'write_file', 'edit_file', 'delete_file', 'list_dir', 'fs_write', 'fs_read'
]);

const SHELL_TOOL_NAMES = new Set([
  'bash', 'shell', 'execute_command', 'run_command', 'terminal', 'exec', 'sh'
]);

function classifyToolKind(toolName = '', rawInput = {}) {
  const lower = String(toolName || '').trim().toLowerCase();
  if (SHELL_TOOL_NAMES.has(lower) || typeof rawInput?.command === 'string' || typeof rawInput?.cmd === 'string') {
    return 'shell';
  }
  if (FILE_TOOL_NAMES.has(lower) || extractFileToolPaths(lower, rawInput).length > 0) {
    return 'file';
  }
  return 'other';
}

function analyzeShellCommand(command, options = {}) {
  const raw = String(command || '').trim();
  const worktreePath = options.worktreePath ? path.resolve(options.worktreePath) : '';
  const worktreeRealPath = options.worktreeRealPath || worktreePath;
  const repoRoot = options.repoRoot ? path.resolve(options.repoRoot) : '';
  const homeDir = options.homeDir || os.homedir();
  const platform = options.platform || process.platform;
  const fsImpl = options.fsImpl || fs;

  if (!raw) {
    return { risk: null, reasons: [] };
  }

  const reasons = [];

  // 1. Privilege escalation
  if (/(?:^|[;&|\s(])(sudo|su|doas|pkexec)(?:\s|$)/i.test(raw)
    || /\bchmod\s+[ugo]*\+s\b/i.test(raw)
    || /\bchown\s+root\b/i.test(raw)) {
    reasons.push('privilege_escalation');
  }

  // 2. Destructive Git or main-branch mutation
  if (/\bgit\s+push\b/i.test(raw)
    || /\bgit\s+reset\s+--hard\b/i.test(raw)
    || /\bgit\s+clean\s+-[a-zA-Z]*[fd]/i.test(raw)
    || /\bgit\s+branch\s+-D\b/i.test(raw)
    || /\bgit\s+(?:filter-branch|update-ref\s+-d)\b/i.test(raw)
    || /\bgit\s+(?:checkout|switch|rebase|merge)\s+(?:origin\/)?(?:main|master)\b/i.test(raw)) {
    reasons.push('destructive_git');
  }

  // 3. External paths (absolute paths outside worktree, ~/ paths, ../ escaping worktree, main repoRoot outside worktree)
  const tokens = raw.match(/(?:"[^"]*"|'[^']*'|[^\s;|&><]+)/g) || [];
  for (let tok of tokens) {
    tok = tok.replace(/^["']|["']$/g, '');
    if (!tok || tok.startsWith('-')) continue;
    // Strip key=value prefix like --cwd=/outside
    const eqIdx = tok.indexOf('=');
    if (eqIdx > 0 && tok.startsWith('--')) {
      tok = tok.slice(eqIdx + 1);
    }
    if (!tok) continue;
    if (tok === '/dev/null' || tok === '/dev/stdin' || tok === '/dev/stdout' || tok === '/dev/stderr') continue;

    const looksLikePath = tok.startsWith('/')
      || tok.startsWith('~/')
      || tok === '~'
      || tok.includes('../')
      || tok.includes('..\\')
      || tok === '..'
      || /^[a-zA-Z]:[\\/]/.test(tok);

    if (!looksLikePath) continue;

    const resolved = resolveCanonicalPath(tok, worktreeRealPath || worktreePath, { homeDir, fsImpl });
    if (isForbiddenFsPath(tok, { homeDir }) || isForbiddenFsPath(resolved, { homeDir })) {
      reasons.push('forbidden_path');
      break;
    }
    if (worktreeRealPath && !isPathInside(resolved, worktreeRealPath, platform)) {
      if (repoRoot && isPathInside(resolved, repoRoot, platform)) {
        reasons.push('main_workspace_path');
      } else {
        reasons.push('external_path');
      }
      break;
    }
  }

  return {
    risk: reasons.length > 0 ? reasons[0] : null,
    reasons: Array.from(new Set(reasons))
  };
}

function evaluatePermissionDecision(params = {}, options = {}) {
  const worktreePath = options.worktreePath ? path.resolve(options.worktreePath) : '';
  const fsImpl = options.fsImpl || fs;
  const homeDir = options.homeDir || os.homedir();
  const platform = options.platform || process.platform;
  const worktreeRealPath = worktreePath ? resolveCanonicalPath(worktreePath, worktreePath, { fsImpl, homeDir }) : '';
  const repoRootRealPath = options.repoRoot
    ? resolveCanonicalPath(options.repoRoot, options.repoRoot, { fsImpl, homeDir })
    : '';
  const sessionGrant = options.sessionGrant && typeof options.sessionGrant === 'object' ? options.sessionGrant : {};

  const toolCall = params.toolCall && typeof params.toolCall === 'object' ? params.toolCall : params;
  const toolName = String(toolCall.toolName || toolCall.title || toolCall.kind || params.toolName || '').trim();
  const rawInput = toolCall.rawInput && typeof toolCall.rawInput === 'object'
    ? toolCall.rawInput
    : (params.rawInput && typeof params.rawInput === 'object' ? params.rawInput : {});
  const kind = classifyToolKind(toolName, rawInput);

  if (kind === 'file') {
    const paths = extractFileToolPaths(toolName, rawInput);
    if (paths.length === 0) {
      return { action: 'require_approval', reason: 'missing_file_path', kind, toolName, paths: [] };
    }
    const resolvedPaths = [];
    for (const p of paths) {
      const real = resolveCanonicalPath(p, worktreeRealPath || worktreePath, { fsImpl, homeDir });
      resolvedPaths.push(real);
      if (isForbiddenFsPath(p, { homeDir }) || isForbiddenFsPath(real, { homeDir })) {
        return { action: 'require_approval', reason: 'forbidden_fs_path', kind, toolName, paths: resolvedPaths };
      }
      if (isGitMetadataPath(real, worktreeRealPath || worktreePath, platform)) {
        return { action: 'require_approval', reason: 'git_metadata_path', kind, toolName, paths: resolvedPaths };
      }
      if (worktreeRealPath && isPathInside(real, worktreeRealPath, platform)) {
        continue;
      }
      if (sessionGrant.bypassPermissions === true) {
        continue;
      }
      if (sessionGrant.allowMainWorkspace === true && repoRootRealPath && isPathInside(real, repoRootRealPath, platform)) {
        continue;
      }
      if (repoRootRealPath && isPathInside(real, repoRootRealPath, platform)) {
        return { action: 'require_approval', reason: 'main_workspace_outside_worktree', kind, toolName, paths: resolvedPaths };
      }
      return { action: 'require_approval', reason: 'outside_worktree', kind, toolName, paths: resolvedPaths };
    }
    return {
      action: 'allow',
      reason: sessionGrant.bypassPermissions
        ? 'session_grant_bypass'
        : (sessionGrant.allowMainWorkspace ? 'within_worktree_or_granted_main' : 'within_worktree'),
      kind,
      toolName,
      paths: resolvedPaths
    };
  }

  if (kind === 'shell') {
    const cmd = String(rawInput.command || rawInput.cmd || rawInput.script || '').trim();
    const analysis = analyzeShellCommand(cmd, {
      worktreePath,
      worktreeRealPath,
      repoRoot: repoRootRealPath || options.repoRoot,
      homeDir,
      platform,
      fsImpl
    });
    if (analysis.reasons.length === 0) {
      return { action: 'allow', reason: 'routine_worktree_command', kind, toolName, command: cmd, reasons: [] };
    }
    if (sessionGrant.bypassPermissions === true
      && !analysis.reasons.includes('forbidden_path')
      && !analysis.reasons.includes('destructive_git')) {
      return { action: 'allow', reason: 'session_grant_bypass', kind, toolName, command: cmd, reasons: analysis.reasons };
    }
    if (sessionGrant.allowMainWorkspace === true
      && analysis.reasons.length === 1
      && analysis.reasons[0] === 'main_workspace_path') {
      return { action: 'allow', reason: 'session_grant_main_workspace', kind, toolName, command: cmd, reasons: analysis.reasons };
    }
    return {
      action: 'require_approval',
      reason: analysis.risk || 'unsafe_shell_command',
      reasons: analysis.reasons,
      kind,
      toolName,
      command: cmd
    };
  }

  if (sessionGrant.bypassPermissions === true) {
    return { action: 'allow', reason: 'session_grant_bypass', kind, toolName };
  }
  return { action: 'require_approval', reason: 'unclassified_tool', kind, toolName };
}

function createHandoffMcpServer(options = {}) {
  const token = crypto.randomBytes(16).toString('hex');
  const onReport = typeof options.onReport === 'function' ? options.onReport : null;
  let capturedResult = null;
  let server = null;
  let listenUrl = '';

  const handleJsonRpc = (msg) => {
    if (!msg || typeof msg !== 'object') {
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
    }
    const id = msg.id !== undefined ? msg.id : null;
    const method = msg.method;
    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'agy-handoff', version: '1.0.0' }
        }
      };
    }
    if (method === 'notifications/initialized' || method === 'initialized') {
      return id !== null ? { jsonrpc: '2.0', id, result: {} } : null;
    }
    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: [REPORT_HANDOFF_RESULT_TOOL_DEF] }
      };
    }
    if (method === 'tools/call') {
      const name = msg.params?.name;
      if (name !== 'report_handoff_result') {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Unknown tool: ${name}` }
        };
      }
      const validated = validateHandoffReport(msg.params?.arguments);
      if (!validated.ok) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: validated.error }]
          }
        };
      }
      capturedResult = validated.value;
      if (onReport) {
        try { onReport(capturedResult); } catch {}
      }
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify({ ok: true, accepted: true }) }]
        }
      };
    }
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` }
    };
  };

  return {
    async start() {
      if (server) return listenUrl;
      server = http.createServer((req, res) => {
        if (req.url !== '/mcp') {
          res.writeHead(404);
          res.end();
          return;
        }
        const auth = String(req.headers.authorization || '');
        if (auth !== `Bearer ${token}`) {
          res.writeHead(401);
          res.end('Unauthorized');
          return;
        }
        if (req.method !== 'POST') {
          res.writeHead(405);
          res.end('Method Not Allowed');
          return;
        }
        let body = '';
        req.setEncoding('utf8');
        req.on('data', (chunk) => {
          body += chunk;
        });
        req.on('end', () => {
          try {
            const parsed = JSON.parse(body || '{}');
            const reply = handleJsonRpc(parsed);
            if (!reply) {
              res.writeHead(202);
              res.end();
              return;
            }
            const json = JSON.stringify(reply);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(json);
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              jsonrpc: '2.0',
              id: null,
              error: { code: -32700, message: err?.message || 'Parse error' }
            }));
          }
        });
      });
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          const port = typeof addr === 'object' && addr ? addr.port : 0;
          listenUrl = `http://127.0.0.1:${port}/mcp`;
          resolve(undefined);
        });
      });
      return listenUrl;
    },
    handleDirectCall(args) {
      const validated = validateHandoffReport(args);
      if (!validated.ok) return validated;
      capturedResult = validated.value;
      if (onReport) {
        try { onReport(capturedResult); } catch {}
      }
      return validated;
    },
    getMcpServerConfig() {
      return {
        name: 'agy-handoff',
        type: 'http',
        url: listenUrl,
        headers: [{ name: 'Authorization', value: `Bearer ${token}` }]
      };
    },
    getResult() {
      return capturedResult ? { ...capturedResult } : null;
    },
    async close() {
      if (!server) return;
      const s = server;
      server = null;
      await new Promise((resolve) => {
        try { s.closeAllConnections?.(); } catch {}
        s.close(() => resolve(undefined));
      });
    }
  };
}

function formatHandoffPromptText(prompt, handoffEnvelope) {
  const cleanPrompt = String(prompt || '').trim();
  if (!handoffEnvelope || typeof handoffEnvelope !== 'object') return cleanPrompt;
  const header = JSON.stringify(handoffEnvelope, null, 2);
  return [
    'Antigravity Structured Handoff Context (read-only envelope; do not write temporary handoff files to the worktree):',
    '```json',
    header,
    '```',
    '',
    'When you finish, call the `report_handoff_result` MCP tool with your structured semantic summary.',
    '',
    'Task:',
    cleanPrompt
  ].join('\n');
}

function selectPermissionOptionId(params = {}, allow = false) {
  const options = Array.isArray(params.options) ? params.options : [];
  if (allow) {
    const match = options.find((o) => o && (o.kind === 'allow_once' || o.kind === 'allow_always' || /allow/i.test(String(o.optionId || o.name || ''))));
    return match?.optionId || 'allow_once';
  }
  const reject = options.find((o) => o && (o.kind === 'reject_once' || o.kind === 'reject_always' || /reject|deny/i.test(String(o.optionId || o.name || ''))));
  return reject?.optionId || 'reject_once';
}

class AcpClient {
  constructor(options = {}) {
    this.spawnProcess = options.spawnProcess;
    this.worktreePath = options.worktreePath || process.cwd();
    this.repoRoot = options.repoRoot || this.worktreePath;
    this.sessionId = options.sessionId || '';
    this.pluginId = options.pluginId || 'host';
    this.approvalQueue = options.approvalQueue || null;
    this.getSessionGrant = typeof options.getSessionGrant === 'function' ? options.getSessionGrant : () => ({});
    this.onEvent = typeof options.onEvent === 'function' ? options.onEvent : () => {};
    this.redactText = typeof options.redactText === 'function' ? options.redactText : (s) => String(s ?? '');
    this.auditFn = typeof options.auditFn === 'function' ? options.auditFn : () => {};
    this.requestTimeoutMs = Number(options.requestTimeoutMs) > 0 ? Number(options.requestTimeoutMs) : DEFAULT_RPC_TIMEOUT_MS;
    this.approvalTimeoutMs = Number(options.approvalTimeoutMs) > 0 ? Number(options.approvalTimeoutMs) : 60000;
  }

  async runTurn(turnOptions = {}) {
    if (typeof this.spawnProcess !== 'function') {
      throw makeAcpError('ACP_SPAWN_REQUIRED', 'spawnProcess function is required');
    }

    const mcpServer = createHandoffMcpServer();
    await mcpServer.start();

    let nextRpcId = 1;
    const pendingRequests = new Map();
    let stdoutBuffer = '';
    let lastAssistantText = '';
    let providerSessionId = turnOptions.providerSessionId ? String(turnOptions.providerSessionId) : '';
    let proc = null;
    let closed = false;

    const rejectAllPending = (err) => {
      for (const [id, entry] of Array.from(pendingRequests.entries())) {
        pendingRequests.delete(id);
        if (entry.timer) clearTimeout(entry.timer);
        entry.reject(err);
      }
    };

    const sendJson = (payload) => {
      if (closed || !proc) return false;
      return proc.write(`${JSON.stringify(payload)}\n`);
    };

    const callRpc = (method, params = {}, timeoutMs = this.requestTimeoutMs) => {
      if (closed) return Promise.reject(makeAcpError('ACP_CLOSED', 'ACP client is closed'));
      const id = nextRpcId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pendingRequests.delete(id);
          reject(makeAcpError('ACP_RPC_TIMEOUT', `ACP request "${method}" timed out after ${timeoutMs}ms`));
        }, timeoutMs);
        timer.unref?.();
        pendingRequests.set(id, { resolve, reject, timer, method });
        const ok = sendJson({ jsonrpc: '2.0', id, method, params });
        if (!ok) {
          clearTimeout(timer);
          pendingRequests.delete(id);
          reject(makeAcpError('ACP_WRITE_FAILED', `Failed to write ACP request "${method}"`));
        }
      });
    };

    const sendNotification = (method, params = {}) => {
      sendJson({ jsonrpc: '2.0', method, params });
    };

    const handleServerRequest = async (msg) => {
      const { id, method, params } = msg;
      try {
        if (method === 'session/request_permission') {
          const decision = evaluatePermissionDecision(params || {}, {
            worktreePath: this.worktreePath,
            repoRoot: this.repoRoot,
            sessionGrant: this.getSessionGrant() || {}
          });

          let allowed = decision.action === 'allow';
          let approvalId = null;
          let resolutionStatus = decision.action === 'allow' ? 'auto_allowed' : 'denied';

          if (decision.action === 'require_approval') {
            if (this.approvalQueue && typeof this.approvalQueue.requestAndWait === 'function') {
              const reqRecord = await this.approvalQueue.requestAndWait({
                actionType: `acp.${decision.kind}.${decision.reason}`,
                riskLevel: 'high',
                title: `External agent permission request (${decision.toolName || decision.kind})`,
                summary: this.redactText(
                  decision.command
                    ? `Command: ${decision.command}`
                    : `Paths: ${(decision.paths || []).join(', ')}`
                ),
                payload: {
                  sessionId: this.sessionId,
                  toolName: decision.toolName,
                  kind: decision.kind,
                  reason: decision.reason,
                  ...(decision.command ? { command: this.redactText(decision.command) } : {}),
                  ...(decision.paths ? { paths: decision.paths } : {})
                },
                requesterPluginId: this.pluginId,
                worktreePath: this.worktreePath,
                sessionId: this.sessionId,
                ttlMs: this.approvalTimeoutMs
              }, {
                requesterPluginId: this.pluginId
              });
              approvalId = reqRecord?.approvalId || null;
              resolutionStatus = reqRecord?.status || 'expired';
              allowed = reqRecord?.status === 'approved';
            } else {
              allowed = false;
              resolutionStatus = 'no_approval_queue';
            }
          }

          try {
            this.auditFn({
              capability: 'agents:adapter',
              action: 'acp:request_permission',
              target: String(decision.toolName || decision.kind || 'unknown'),
              outcome: allowed ? 'allowed' : 'denied',
              detail: {
                sessionId: this.sessionId,
                reason: decision.reason,
                resolutionStatus,
                ...(approvalId ? { approvalId } : {})
              }
            });
          } catch {}

          const optionId = selectPermissionOptionId(params, allowed);
          sendJson({
            jsonrpc: '2.0',
            id,
            result: allowed
              ? { outcome: { outcome: 'selected', optionId }, granted: true }
              : { outcome: { outcome: 'cancelled' }, granted: false, reason: resolutionStatus }
          });
          return;
        }

        if (method === 'tools/call' || method === 'mcp/callTool') {
          if (params?.name === 'report_handoff_result') {
            const res = mcpServer.handleDirectCall(params?.arguments);
            if (!res.ok) {
              sendJson({ jsonrpc: '2.0', id, error: { code: -32602, message: res.error } });
            } else {
              sendJson({ jsonrpc: '2.0', id, result: { ok: true, accepted: true } });
            }
            return;
          }
        }

        sendJson({
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Unsupported client method: ${method}` }
        });
      } catch (err) {
        sendJson({
          jsonrpc: '2.0',
          id,
          error: { code: -32000, message: this.redactText(err?.message || String(err)) }
        });
      }
    };

    const handleNotification = (msg) => {
      if (msg.method !== 'session/update') return;
      const update = msg.params?.update || msg.params || {};
      const sessionUpdate = update.sessionUpdate || update.type || '';
      if (sessionUpdate === 'agent_message_chunk' || sessionUpdate === 'message_chunk') {
        const chunkText = typeof update.content?.text === 'string'
          ? update.content.text
          : (typeof update.text === 'string' ? update.text : '');
        if (chunkText) {
          lastAssistantText += chunkText;
          this.onEvent({ type: 'text', text: this.redactText(chunkText) });
        }
      } else if (sessionUpdate === 'agent_message' || sessionUpdate === 'final_message') {
        const fullText = typeof update.content?.text === 'string'
          ? update.content.text
          : (typeof update.text === 'string' ? update.text : '');
        if (fullText) {
          lastAssistantText = fullText;
          this.onEvent({ type: 'text', text: this.redactText(fullText) });
        }
      } else if (sessionUpdate === 'tool_call' || sessionUpdate === 'tool_call_update') {
        const title = String(update.title || update.toolName || 'tool').trim();
        const status = String(update.status || 'running').trim();
        this.onEvent({
          type: 'tool',
          text: this.redactText(`${title}: ${status}`),
          meta: { tool: title, status }
        });
      } else if (sessionUpdate) {
        this.onEvent({
          type: 'status',
          status: String(sessionUpdate)
        });
      }
    };

    const handleLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let msg;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      // Response to our outgoing request
      if (msg.id !== undefined && msg.method === undefined) {
        const entry = pendingRequests.get(msg.id);
        if (!entry) return;
        pendingRequests.delete(msg.id);
        if (entry.timer) clearTimeout(entry.timer);
        if (msg.error) {
          const err = makeAcpError(
            msg.error.code === -32601 ? 'ACP_METHOD_NOT_FOUND' : 'ACP_RPC_ERROR',
            msg.error.message || 'ACP error'
          );
          err.rpcCode = msg.error.code;
          entry.reject(err);
        } else {
          entry.resolve(msg.result);
        }
        return;
      }

      // Incoming request from server
      if (msg.id !== undefined && typeof msg.method === 'string') {
        void handleServerRequest(msg);
        return;
      }

      // Incoming notification
      if (typeof msg.method === 'string') {
        handleNotification(msg);
      }
    };

    try {
      proc = await this.spawnProcess(turnOptions.command, turnOptions.args || [], {
        cwd: this.worktreePath,
        env: turnOptions.env,
        onStdout: (chunk) => {
          stdoutBuffer += String(chunk || '');
          let idx;
          while ((idx = stdoutBuffer.indexOf('\n')) !== -1) {
            const line = stdoutBuffer.slice(0, idx);
            stdoutBuffer = stdoutBuffer.slice(idx + 1);
            handleLine(line);
          }
        },
        onStderr: (chunk) => {
          const text = this.redactText(String(chunk || '').trim());
          if (text) {
            this.onEvent({ type: 'status', status: 'stderr', text });
          }
        },
        onError: (err) => {
          rejectAllPending(makeAcpError('ACP_PROCESS_ERROR', err?.message || String(err)));
        },
        onExit: (info) => {
          if (stdoutBuffer.trim()) {
            handleLine(stdoutBuffer);
            stdoutBuffer = '';
          }
          rejectAllPending(makeAcpError('ACP_PROCESS_EXITED', `ACP process exited (${info?.code ?? info?.signal ?? 'unknown'})`));
        }
      });

      // 1. initialize
      const initResult = await callRpc('initialize', {
        protocolVersion: 1,
        clientInfo: { name: 'agy-daddy-host', version: '1.0.0' },
        clientCapabilities: {
          fs: { readTextFile: true, writeTextFile: true },
          terminal: true
        }
      });
      const agentCaps = initResult?.agentCapabilities || initResult?.capabilities || {};

      // 2. session/load or session/new
      const mcpServers = [mcpServer.getMcpServerConfig()];
      let sessionRes;
      if (providerSessionId && agentCaps.loadSession) {
        try {
          sessionRes = await callRpc('session/load', {
            sessionId: providerSessionId,
            cwd: this.worktreePath,
            mcpServers
          });
        } catch {
          sessionRes = await callRpc('session/new', {
            cwd: this.worktreePath,
            mcpServers
          });
        }
      } else {
        sessionRes = await callRpc('session/new', {
          cwd: this.worktreePath,
          mcpServers
        });
      }
      providerSessionId = String(sessionRes?.sessionId || providerSessionId || '');

      // 3. session/set_mode (optional)
      if (turnOptions.mode && providerSessionId) {
        try {
          await callRpc('session/set_mode', {
            sessionId: providerSessionId,
            modeId: String(turnOptions.mode)
          });
        } catch (err) {
          if (err?.code !== 'ACP_METHOD_NOT_FOUND') throw err;
        }
      }

      // 4. session/set_config_option (optional, e.g. Codex model/reasoningEffort/profile)
      if (turnOptions.configOptions && typeof turnOptions.configOptions === 'object' && providerSessionId) {
        const entries = Array.isArray(turnOptions.configOptions)
          ? turnOptions.configOptions
          : Object.entries(turnOptions.configOptions).map(([configId, value]) => ({ configId, value }));
        const supportsConfig = agentCaps.configOptions !== false;
        if (supportsConfig) {
          for (const item of entries) {
            if (!item || !item.configId || item.value === undefined || item.value === null || item.value === '') continue;
            try {
              await callRpc('session/set_config_option', {
                sessionId: providerSessionId,
                configId: String(item.configId),
                value: item.value
              });
            } catch (err) {
              if (err?.code !== 'ACP_METHOD_NOT_FOUND') throw err;
              break;
            }
          }
        }
      }

      // 5. session/prompt
      const promptTimeout = Number(turnOptions.turnTimeoutMs) > 0 ? Number(turnOptions.turnTimeoutMs) : this.requestTimeoutMs;
      const promptText = formatHandoffPromptText(turnOptions.prompt, turnOptions.handoffEnvelope);
      const promptRes = await callRpc('session/prompt', {
        sessionId: providerSessionId,
        prompt: [{ type: 'text', text: promptText }]
      }, promptTimeout);

      if (typeof promptRes?.outputText === 'string' && promptRes.outputText.trim()) {
        lastAssistantText = promptRes.outputText;
      }

      // 6. Double fallback: 1 nudge if report_handoff_result was not called
      let usedNudge = false;
      if (!mcpServer.getResult() && !turnOptions.skipNudge) {
        usedNudge = true;
        try {
          const nudgeRes = await callRpc('session/prompt', {
            sessionId: providerSessionId,
            prompt: [{
              type: 'text',
              text: 'You finished the turn without calling `report_handoff_result`. Do NOT modify any code; immediately call `report_handoff_result` to submit your structured summary.'
            }]
          }, Math.min(promptTimeout, 30000));
          if (typeof nudgeRes?.outputText === 'string' && nudgeRes.outputText.trim()) {
            lastAssistantText = nudgeRes.outputText;
          }
        } catch {}
      }

      const handoffReport = mcpServer.getResult();
      return {
        ok: true,
        providerSessionId: providerSessionId || null,
        handoffReport,
        usedNudge,
        fallbackUsed: !handoffReport,
        lastAssistantText: this.redactText(lastAssistantText),
        stopReason: promptRes?.stopReason || 'end_turn'
      };
    } catch (err) {
      if (providerSessionId && proc && !closed) {
        try { sendNotification('session/cancel', { sessionId: providerSessionId }); } catch {}
      }
      return {
        ok: false,
        providerSessionId: providerSessionId || null,
        handoffReport: mcpServer.getResult(),
        usedNudge: false,
        fallbackUsed: !mcpServer.getResult(),
        lastAssistantText: this.redactText(lastAssistantText),
        error: this.redactText(err?.message || String(err)),
        errorCode: err?.code || 'ACP_ERROR'
      };
    } finally {
      closed = true;
      rejectAllPending(makeAcpError('ACP_CLOSED', 'ACP client closed'));
      if (proc) {
        try { proc.endStdin(); } catch {}
        try { proc.kill('SIGTERM'); } catch {}
      }
      await mcpServer.close();
    }
  }
}

module.exports = {
  AcpClient,
  REPORT_HANDOFF_RESULT_SCHEMA,
  REPORT_HANDOFF_RESULT_TOOL_DEF,
  analyzeShellCommand,
  createHandoffMcpServer,
  evaluatePermissionDecision,
  formatHandoffPromptText,
  isGitMetadataPath,
  isPathInside,
  resolveCanonicalPath,
  validateHandoffReport
};
