#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const TOOLS = [
  {
    name: 'lifecycle_list_tasks',
    description: 'List issues/tasks and derived lifecycle stages (Plan/Work/Review/Ship/Done) for a repository.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: { type: 'string', description: 'Absolute path to the git repository' },
        state: { type: 'string', enum: ['open', 'closed', 'all'], default: 'open' },
        stage: { type: 'string', enum: ['Plan', 'Work', 'Review', 'Ship', 'Verify', 'Done'] }
      },
      required: ['repoPath'],
      additionalProperties: false
    }
  },
  {
    name: 'lifecycle_derive_worktree',
    description: 'Idempotently create or reuse a git worktree for a task and inject .agents/CURRENT_TASK.md (ignored via .git/info/exclude).',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: { type: 'string' },
        taskId: { type: 'string' },
        branch: { type: 'string' },
        worktreePath: { type: 'string' }
      },
      required: ['repoPath', 'taskId'],
      additionalProperties: false
    }
  },
  {
    name: 'lifecycle_batch_derive_worktrees',
    description: 'Batch-derive worktrees for multiple tasks.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: { type: 'string' },
        taskIds: { type: 'array', items: { type: 'string' } }
      },
      required: ['repoPath', 'taskIds'],
      additionalProperties: false
    }
  },
  {
    name: 'lifecycle_start_session',
    description: 'Start or queue a headless background coding session for a task in its worktree.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: { type: 'string' },
        taskId: { type: 'string' },
        role: { type: 'string', enum: ['code', 'review'], default: 'code', description: 'Session role so code and review sessions for the same task do not collide' },
        runner: { type: 'string', enum: ['agy', 'external'], description: 'Optional per-session runner override' },
        adapterId: { type: 'string', description: 'Optional external agent adapter id when runner=external (e.g. codex)' },
        prompt: { type: 'string' }
      },
      required: ['repoPath', 'taskId'],
      additionalProperties: false
    }
  },
  {
    name: 'lifecycle_pause_session',
    description: 'Pause a running or queued headless session while preserving the worktree and branch.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string' },
        role: { type: 'string', enum: ['code', 'review'], default: 'code' }
      },
      required: ['taskId'],
      additionalProperties: false
    }
  },
  {
    name: 'lifecycle_list_sessions',
    description: 'List all headless background sessions (with log tails) and host worktree sessions.',
    inputSchema: {
      type: 'object',
      properties: {
        repoRoot: { type: 'string' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'lifecycle_submit_review',
    description: 'Commit local changes in the task worktree (creating a RecoveryPoint) and move to Review.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: { type: 'string' },
        taskId: { type: 'string' },
        message: { type: 'string' }
      },
      required: ['repoPath', 'taskId'],
      additionalProperties: false
    }
  },
  {
    name: 'lifecycle_list_pulls',
    description: 'List Pull Requests via agy-daddy.github service.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: { type: 'string' },
        state: { type: 'string', enum: ['open', 'closed', 'all'], default: 'open' }
      },
      required: ['repoPath'],
      additionalProperties: false
    }
  },
  {
    name: 'lifecycle_create_pull',
    description: 'Push branch (ApprovalQueue-protected) and create a Pull Request via agy-daddy.github service.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: { type: 'string' },
        taskId: { type: 'string' },
        title: { type: 'string' },
        body: { type: 'string' },
        base: { type: 'string' },
        draft: { type: 'boolean' },
        autoCloseIssue: { type: 'boolean', description: 'If false (default), append Refs #N so the issue stays open for local verification; if true, append Closes #N' }
      },
      required: ['repoPath', 'taskId'],
      additionalProperties: false
    }
  },
  {
    name: 'lifecycle_get_pull_checks',
    description: 'Get CI checks and optionally failed check logs for a PR via agy-daddy.github service.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: { type: 'string' },
        number: { type: 'number' },
        includeFailedLogs: { type: 'boolean' }
      },
      required: ['repoPath', 'number'],
      additionalProperties: false
    }
  },
  {
    name: 'lifecycle_merge_pull',
    description: 'Merge a Pull Request (ApprovalQueue-protected) and optionally remove its worktree.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: { type: 'string' },
        number: { type: 'number' },
        mergeMethod: { type: 'string', enum: ['merge', 'squash', 'rebase'] },
        method: { type: 'string', enum: ['merge', 'squash', 'rebase'], description: 'Deprecated alias for mergeMethod' },
        requireChecksPassing: { type: 'boolean', description: 'When true, fail-closed block merge unless all PR checks are passing' },
        cleanupWorktree: { type: 'boolean' },
        worktreePath: { type: 'string' },
        taskId: { type: 'string' }
      },
      required: ['repoPath', 'number'],
      additionalProperties: false
    }
  },
  {
    name: 'lifecycle_list_releases',
    description: 'List GitHub Releases via agy-daddy.github service.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: { type: 'string' },
        limit: { type: 'number' }
      },
      required: ['repoPath'],
      additionalProperties: false
    }
  },
  {
    name: 'lifecycle_create_issue',
    description: 'Create a GitHub Issue via agy-daddy.github service.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: { type: 'string' },
        title: { type: 'string' },
        body: { type: 'string' },
        labels: { type: 'array', items: { type: 'string' } },
        assignees: { type: 'array', items: { type: 'string' } }
      },
      required: ['repoPath', 'title'],
      additionalProperties: false
    }
  },
  {
    name: 'lifecycle_update_issue',
    description: 'Update or close/reopen a GitHub Issue via agy-daddy.github service.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: { type: 'string' },
        number: { type: 'number' },
        title: { type: 'string' },
        body: { type: 'string' },
        state: { type: 'string', enum: ['open', 'closed'] },
        stateReason: { type: 'string', enum: ['completed', 'not_planned'] },
        addLabels: { type: 'array', items: { type: 'string' } },
        removeLabels: { type: 'array', items: { type: 'string' } },
        addAssignees: { type: 'array', items: { type: 'string' } },
        removeAssignees: { type: 'array', items: { type: 'string' } }
      },
      required: ['repoPath', 'number'],
      additionalProperties: false
    }
  },
  {
    name: 'lifecycle_comment_issue',
    description: 'Post a comment on a GitHub Issue via agy-daddy.github service.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: { type: 'string' },
        number: { type: 'number' },
        body: { type: 'string' }
      },
      required: ['repoPath', 'number', 'body'],
      additionalProperties: false
    }
  },
  {
    name: 'lifecycle_get_pull_diff',
    description: 'Fetch unified diff for a Pull Request via agy-daddy.github service.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: { type: 'string' },
        number: { type: 'number' }
      },
      required: ['repoPath', 'number'],
      additionalProperties: false
    }
  },
  {
    name: 'lifecycle_comment_pull',
    description: 'Post a comment on a Pull Request via agy-daddy.github service.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: { type: 'string' },
        number: { type: 'number' },
        body: { type: 'string' }
      },
      required: ['repoPath', 'number', 'body'],
      additionalProperties: false
    }
  },
  {
    name: 'lifecycle_review_pull',
    description: 'Submit a Pull Request review (approve, comment, request_changes) via agy-daddy.github service.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: { type: 'string' },
        number: { type: 'number' },
        event: { type: 'string', enum: ['approve', 'comment', 'request_changes'] },
        body: { type: 'string' }
      },
      required: ['repoPath', 'number', 'event'],
      additionalProperties: false
    }
  },
  {
    name: 'lifecycle_get_failed_check_logs',
    description: 'Fetch failed CI check logs for a Pull Request via agy-daddy.github service.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: { type: 'string' },
        number: { type: 'number' },
        runId: { type: 'number' },
        maxLines: { type: 'number' },
        maxBytes: { type: 'number' }
      },
      required: ['repoPath', 'number'],
      additionalProperties: false
    }
  },
  {
    name: 'lifecycle_merge_local',
    description: 'Merge a local task branch into the target branch (ApprovalQueue-protected) and mark local task done.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: { type: 'string' },
        taskId: { type: 'string' },
        sourceBranch: { type: 'string' },
        targetBranch: { type: 'string' }
      },
      required: ['repoPath', 'sourceBranch'],
      additionalProperties: false
    }
  },
  {
    name: 'lifecycle_configure_watcher',
    description: 'Configure new Issue watcher settings for a repository (defaults to requireConfirmation=true).',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: { type: 'string' },
        enabled: { type: 'boolean' },
        requireConfirmation: { type: 'boolean' },
        requiredLabel: { type: 'string' },
        allowAuthors: { type: 'array', items: { type: 'string' } },
        ttlMs: { type: 'number' }
      },
      required: ['repoPath'],
      additionalProperties: false
    }
  }
];

function readBridgeInfo(dataDir) {
  const dir = dataDir || process.env.AGY_DADDY_PLUGIN_DATA_DIR || '';
  if (!dir) return null;
  const p = path.join(dir, 'mcp-bridge.json');
  if (!fs.existsSync(p)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (parsed && parsed.port && parsed.token) return parsed;
  } catch {}
  return null;
}

function callLocalBridge(bridgeInfo, action, params = {}) {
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
        'X-Agy-Lifecycle-Token': bridgeInfo.token
      },
      timeout: 30_000
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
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
      resolve({ ok: false, errorCode: 'BRIDGE_TIMEOUT', message: 'Lifecycle plugin bridge timed out' });
    });
    req.end(body);
  });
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
        serverInfo: { name: 'agy-daddy-lifecycle-mcp', version: '1.0.0' }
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

    let payload;
    if (typeof options.dispatchFn === 'function') {
      try {
        const result = await options.dispatchFn(toolName, msg.params?.arguments || {});
        payload = { ok: true, result };
      } catch (err) {
        payload = {
          ok: false,
          errorCode: err?.code || 'LIFECYCLE_ERROR',
          message: err?.message || String(err),
          ...(err?.hint ? { hint: err.hint } : {})
        };
      }
    } else {
      const bridgeInfo = readBridgeInfo(options.dataDir);
      if (!bridgeInfo) {
        payload = {
          ok: false,
          errorCode: 'LIFECYCLE_PLUGIN_NOT_RUNNING',
          message: 'agy-daddy.lifecycle plugin is not active. Start agy-daddy host daemon first.'
        };
      } else {
        payload = await callLocalBridge(bridgeInfo, toolName, msg.params?.arguments || {});
      }
    }

    return {
      jsonrpc: '2.0',
      id: msg.id ?? null,
      result: {
        content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
        isError: payload.ok === false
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

function startStdioServer(dataDir) {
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
    buf = Buffer.concat([buf, chunk]);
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
            sendReply(await handleRpcMessage(JSON.parse(bodyRaw), { dataDir }));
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
          sendReply(await handleRpcMessage(JSON.parse(line), { dataDir }));
        } catch {}
      });
    }
  });
  process.stdin.on('end', () => process.exit(0));
}

if (require.main === module) {
  startStdioServer(process.env.AGY_DADDY_PLUGIN_DATA_DIR || '');
}

module.exports = {
  TOOLS,
  readBridgeInfo,
  callLocalBridge,
  handleRpcMessage,
  startStdioServer
};
