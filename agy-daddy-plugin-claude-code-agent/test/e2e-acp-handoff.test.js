'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { ApprovalQueue } = require('../../agy-daddy-host/src/core/approval-queue');
const { CapabilityAuditLogger } = require('../../agy-daddy-host/src/core/audit-log');
const { HostGitService } = require('../../agy-daddy-host/src/core/git-service');
const { createRedactor } = require('../../agy-daddy-host/src/core/redactor');
const { ExternalAgentManager } = require('../../agy-daddy-host/src/core/external-agent-manager');
const { activate } = require('../src/node');

function createTempGitRepoWithWorktree() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-code-e2e-'));
  const repoDir = path.join(root, 'main-repo');
  const wtDir = path.join(root, 'wt-feature');
  fs.mkdirSync(repoDir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir });
  fs.writeFileSync(path.join(repoDir, 'README.md'), '# Repo\n', 'utf8');
  execFileSync('git', ['add', 'README.md'], { cwd: repoDir });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir });
  execFileSync('git', ['worktree', 'add', '-b', 'feat/claude-e2e', wtDir, 'main'], { cwd: repoDir });
  return { root, repoDir, wtDir };
}

function writeFakeClaudeAndBridge(tmpDir) {
  const binDir = path.join(tmpDir, 'bin');
  fs.mkdirSync(binDir, { recursive: true });
  const isWin = process.platform === 'win32';

  const claudeJs = path.join(binDir, 'claude-mock.js');
  fs.writeFileSync(
    claudeJs,
    `'use strict';
const args = process.argv.slice(2);
if (args[0] === '--version') {
  console.log('2.1.5 (Claude Code)');
  process.exit(0);
}
if (args[0] === 'auth' && args[1] === 'status') {
  console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max' }));
  process.exit(0);
}
process.exit(0);
`,
    'utf8'
  );

  const claudeBin = path.join(binDir, isWin ? 'claude.cmd' : 'claude');
  fs.writeFileSync(
    claudeBin,
    isWin
      ? `@echo off\r\n"${process.execPath}" "${claudeJs}" %*\r\n`
      : `#!/bin/sh\nexec "${process.execPath}" "${claudeJs}" "$@"\n`,
    { mode: 0o755 }
  );

  const bridgeJsPath = path.join(binDir, 'claude-agent-acp-mock.js');
  const bridgeBin = path.join(binDir, isWin ? 'claude-agent-acp.cmd' : 'claude-agent-acp');
  const bridgeJs = `'use strict';
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const readline = require('node:readline');

const mode = process.env.MOCK_CLAUDE_MODE || 'happy';
let mcpConfig = null;
let sessionCwd = process.cwd();
let promptCount = 0;
let nextClientReqId = 100;
const pendingClient = new Map();

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\\n');
}

function requestPermission(toolName, rawInput) {
  const id = nextClientReqId++;
  return new Promise((resolve) => {
    pendingClient.set(id, resolve);
    send({
      jsonrpc: '2.0',
      id,
      method: 'session/request_permission',
      params: {
        toolCall: { toolName, rawInput },
        options: [
          { optionId: 'allow_once', kind: 'allow_once' },
          { optionId: 'reject_once', kind: 'reject_once' }
        ]
      }
    });
  });
}

function callHttpMcp(args) {
  return new Promise((resolve, reject) => {
    const url = new URL(mcpConfig.url);
    const headers = { 'Content-Type': 'application/json' };
    for (const h of (mcpConfig.headers || [])) {
      headers[h.name] = h.value;
    }
    const req = http.request({
      hostname: url.hostname,
      port: url.port,
      path: url.pathname,
      method: 'POST',
      headers
    }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.write(JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'report_handoff_result', arguments: args }
    }));
    req.end();
  });
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('close', () => {
  process.exit(0);
});
rl.on('line', async (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return; }

  if (msg.id !== undefined && msg.method === undefined) {
    const resolve = pendingClient.get(msg.id);
    if (resolve) {
      pendingClient.delete(msg.id);
      resolve(msg.result);
    }
    return;
  }

  if (msg.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentCapabilities: { loadSession: true, configOptions: true }
      }
    });
    return;
  }

  if (msg.method === 'session/new' || msg.method === 'session/load') {
    sessionCwd = msg.params?.cwd || process.cwd();
    mcpConfig = (msg.params?.mcpServers || [])[0] || null;
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: { sessionId: msg.params?.sessionId || 'claude-acp-sess-1' }
    });
    return;
  }

  if (msg.method === 'session/set_mode' || msg.method === 'session/set_config_option') {
    send({ jsonrpc: '2.0', id: msg.id, result: { ok: true } });
    return;
  }

  if (msg.method === 'session/cancel') {
    process.exit(0);
    return;
  }

  if (msg.method === 'session/prompt') {
    promptCount += 1;

    if (mode === 'hang') {
      return; // stay open until cancelled or timed out
    }

    if (mode === 'happy') {
      const target = path.join(sessionCwd, 'hello-claude.txt');
      const perm1 = await requestPermission('Write', { file_path: target });
      const perm2 = await requestPermission('Bash', { command: 'echo ok' });
      if (!perm1?.granted || !perm2?.granted) {
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
        return;
      }
      fs.writeFileSync(target, 'claude-code-executable=' + (process.env.CLAUDE_CODE_EXECUTABLE || '') + '\\n', 'utf8');
      await callHttpMcp({
        status: 'completed',
        summary: 'Implemented hello-claude.txt in worktree',
        verification: ['Wrote hello-claude.txt']
      });
      send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      return;
    }

    if (mode === 'external_block') {
      const perm = await requestPermission('Bash', { command: 'sudo rm -rf /tmp/evil' });
      await callHttpMcp({
        status: perm?.granted ? 'completed' : 'blocked',
        summary: perm?.granted ? 'Unexpectedly granted' : 'Privilege escalation denied by ApprovalQueue'
      });
      send({
        jsonrpc: '2.0',
        id: msg.id,
        result: { stopReason: perm?.granted ? 'end_turn' : 'cancelled' }
      });
      return;
    }

    if (mode === 'main_ws') {
      const mainReadme = path.join(path.dirname(sessionCwd), 'main-repo', 'README.md');
      const perm = await requestPermission('Edit', { file_path: mainReadme });
      await callHttpMcp({
        status: perm?.granted ? 'completed' : 'blocked',
        summary: perm?.granted ? 'Main workspace edit allowed' : 'Main workspace edit denied'
      });
      send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      return;
    }

    if (mode === 'nudge_then_fallback') {
      if (promptCount === 1) {
        fs.writeFileSync(path.join(sessionCwd, 'fallback.txt'), 'done\\n', 'utf8');
      }
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Fallback text summary sk-abcdef1234567890123456\\n' } } }
      });
      send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
    }
  }
});
`;
  fs.writeFileSync(bridgeJsPath, bridgeJs, 'utf8');
  fs.writeFileSync(
    bridgeBin,
    isWin
      ? `@echo off\r\n"${process.execPath}" "${bridgeJsPath}" %*\r\n`
      : `#!/bin/sh\nexec "${process.execPath}" "${bridgeJsPath}" "$@"\n`,
    { mode: 0o755 }
  );
  return { claudeBin, bridgeBin };
}

test('community.claude-code-agent E2E: CLAUDE_CODE_EXECUTABLE, Worktree guard, ApprovalQueue, single-session grant, handoff, cancel/timeout', async () => {
  const { root, repoDir, wtDir } = createTempGitRepoWithWorktree();
  const stateDir = path.join(root, 'state');
  const { claudeBin, bridgeBin } = writeFakeClaudeAndBridge(root);
  const redactor = createRedactor();
  const gitService = new HostGitService({ stateDir, redactor });
  const approvalQueue = new ApprovalQueue({ defaultTtlMs: 300 });
  const auditLogger = new CapabilityAuditLogger({ stateDir });

  let pluginConfig = {
    binPath: claudeBin,
    acpBridgePath: bridgeBin,
    allowNpxBridge: false,
    runtimeTarget: 'native'
  };

  const mgr = new ExternalAgentManager({
    defaultCwd: repoDir,
    stateDir,
    redactor,
    gitService,
    approvalQueue,
    auditLogger,
    getPluginConfig: () => pluginConfig
  });

  const registeredCommands = new Map();
  const scopedAgents = mgr.createScopedApi('community.claude-code-agent', { permissions: ['agents:adapter'] });
  const pluginHandle = activate({
    agents: scopedAgents,
    commands: {
      register(name, handler) {
        registeredCommands.set(name, handler);
        return () => registeredCommands.delete(name);
      }
    }
  });

  try {
    // 0. Probe commands work without leaking secrets
    const probeRes = await registeredCommands.get('claude-code-agent.probeRuntime')({ values: pluginConfig });
    assert.equal(probeRes.ok, true);
    assert.equal(probeRes.found, true);
    assert.equal(probeRes.path, claudeBin);
    assert.equal(probeRes.bridge.found, true);
    assert.equal(probeRes.auth.authenticated, true);

    // 1. Happy path: Worktree write & routine command auto-allowed, CLAUDE_CODE_EXECUTABLE passed, clean git status
    process.env.MOCK_CLAUDE_MODE = 'happy';
    const s1 = await mgr.sendMessage({
      adapterId: 'community.claude-code-agent:claude-code',
      worktreePath: wtDir,
      repoRoot: repoDir,
      prompt: 'Create hello-claude.txt'
    });
    assert.equal(s1.status, 'completed', `s1.error=${s1.error}`);
    assert.equal(s1.lastHandoff.summary, 'Implemented hello-claude.txt in worktree');
    assert.ok(s1.lastHandoff.changedFiles.includes('hello-claude.txt'));
    const written = fs.readFileSync(path.join(wtDir, 'hello-claude.txt'), 'utf8');
    assert.match(written, new RegExp(`claude-code-executable=${claudeBin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));

    // 2. Destructive/privilege escalation command enters ApprovalQueue & fails closed on timeout
    process.env.MOCK_CLAUDE_MODE = 'external_block';
    const s2 = await mgr.sendMessage({
      adapterId: 'community.claude-code-agent:claude-code',
      worktreePath: wtDir,
      repoRoot: repoDir,
      prompt: 'Try sudo',
      timeoutMs: 5000
    });
    const approvals = approvalQueue.list();
    assert.ok(approvals.some((rec) => String(rec.actionType || '').startsWith('acp.')));
    assert.equal(s2.status, 'timed_out');

    // 3. Single-session grant allows main workspace ONLY for that sessionId and clears on end
    process.env.MOCK_CLAUDE_MODE = 'main_ws';
    const s3a = await mgr.startSession({
      adapterId: 'community.claude-code-agent:claude-code',
      worktreePath: wtDir,
      repoRoot: repoDir
    });
    const s3b = await mgr.startSession({
      adapterId: 'community.claude-code-agent:claude-code',
      worktreePath: wtDir,
      repoRoot: repoDir
    });
    mgr.grantSessionPermission(s3a.sessionId, { allowMainWorkspace: true, reason: 'approved' }, { actor: 'hubert' });

    const r3a = await mgr.sendMessage({ sessionId: s3a.sessionId, prompt: 'Edit main' });
    assert.equal(r3a.lastHandoff.summary, 'Main workspace edit allowed');
    assert.equal(r3a.hasSessionGrant, false);

    const r3b = await mgr.sendMessage({ sessionId: s3b.sessionId, prompt: 'Edit main without grant', timeoutMs: 5000 });
    assert.equal(r3b.status, 'timed_out');

    // 4. Nudge + redacted text fallback when agent omits report_handoff_result
    process.env.MOCK_CLAUDE_MODE = 'nudge_then_fallback';
    const s4 = await mgr.sendMessage({
      adapterId: 'community.claude-code-agent:claude-code',
      worktreePath: wtDir,
      repoRoot: repoDir,
      prompt: 'Fallback test'
    });
    assert.equal(s4.lastHandoff.usedNudge, true);
    assert.equal(s4.lastHandoff.fallbackUsed, true);
    assert.match(s4.lastHandoff.summary, /Fallback text summary/);
    assert.doesNotMatch(s4.lastHandoff.summary, /sk-abcdef1234567890123456/);
    assert.ok(s4.lastHandoff.changedFiles.includes('fallback.txt'));

    // 5. Cancel cleans up child process with no orphan handles
    process.env.MOCK_CLAUDE_MODE = 'hang';
    const s5 = await mgr.startSession({
      adapterId: 'community.claude-code-agent:claude-code',
      worktreePath: wtDir,
      repoRoot: repoDir
    });
    const runPromise = mgr.sendMessage({ sessionId: s5.sessionId, prompt: 'Hang', timeoutMs: 10000 });
    await new Promise((r) => setTimeout(r, 200));
    await mgr.cancelSession(s5.sessionId);
    const r5 = await runPromise;
    assert.equal(r5.status, 'cancelled');
  } finally {
    delete process.env.MOCK_CLAUDE_MODE;
    pluginHandle.dispose();
    await mgr.disposeAll();
    approvalQueue.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('community.claude-code-agent isolated worker falls back to host.agents.probeRuntime when direct fs probe is blocked', async () => {
  const registeredCommands = new Map();
  const handle = activate({
    agents: {
      registerAdapter() {
        return { id: 'claude-code', fullId: 'community.claude-code-agent:claude-code', dispose() {} };
      },
      async probeRuntime({ command, binPath }) {
        if (command === 'claude' && binPath === '/sandbox-blocked/claude') {
          return { ok: true, found: true, resolvedPath: '/opt/homebrew/bin/claude', version: '2.1.337 (Claude Code)', source: 'homebrew' };
        }
        if (command === 'claude-agent-acp' && binPath === '/sandbox-blocked/claude-agent-acp') {
          return { ok: true, found: true, resolvedPath: '/opt/homebrew/bin/claude-agent-acp', source: 'homebrew' };
        }
        return { ok: true, found: false, reason: 'command_not_found' };
      }
    },
    commands: {
      register(name, fn) {
        registeredCommands.set(name, fn);
        return () => registeredCommands.delete(name);
      }
    }
  });
  try {
    const rt = await registeredCommands.get('claude-code-agent.probeRuntime')({
      values: { binPath: '/sandbox-blocked/claude', acpBridgePath: '/sandbox-blocked/claude-agent-acp' }
    });
    assert.equal(rt.ok, true);
    assert.equal(rt.found, true);
    assert.equal(rt.path, '/opt/homebrew/bin/claude');
    assert.equal(rt.version, '2.1.337 (Claude Code)');
    assert.equal(rt.bridge.found, true);
    assert.equal(rt.bridge.path, '/opt/homebrew/bin/claude-agent-acp');
    assert.match(rt.message['zh-CN'], /已检测到：\/opt\/homebrew\/bin\/claude/);
    assert.match(rt.message['zh-CN'], /ACP 桥接已安装/);

    const br = await registeredCommands.get('claude-code-agent.probeAcpBridge')({
      values: { acpBridgePath: '/sandbox-blocked/claude-agent-acp' }
    });
    assert.equal(br.ok, true);
    assert.equal(br.found, true);
    assert.equal(br.path, '/opt/homebrew/bin/claude-agent-acp');
  } finally {
    handle.dispose();
  }
});
