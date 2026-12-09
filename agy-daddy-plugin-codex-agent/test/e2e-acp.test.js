'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');

const { ExternalAgentManager } = require('../../agy-daddy-host/src/core/external-agent-manager');
const { HostGitService } = require('../../agy-daddy-host/src/core/git-service');
const {
  activate,
  buildAcpLaunchSpec,
  resolveEffectiveOverrides,
  DEFAULT_CODEX_ACP_PATH
} = require('../src/node');

function createTempGitRepoWithWorktree() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-e2e-'));
  const repoDir = path.join(root, 'repo');
  const wtDir = path.join(root, 'wt');
  fs.mkdirSync(repoDir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repoDir });
  fs.writeFileSync(path.join(repoDir, 'README.md'), '# Test Repo\n');
  execFileSync('git', ['add', 'README.md'], { cwd: repoDir });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir });
  execFileSync('git', ['worktree', 'add', '-b', 'feat/codex-wt', wtDir, 'main'], { cwd: repoDir });
  return { root, repoDir, wtDir };
}

function writeMockCodexAcpScript(dir) {
  const scriptPath = path.join(dir, 'mock-codex-acp.js');
  const script = `
const fs = require('node:fs');
const path = require('node:path');

const state = {
  codexPath: process.env.CODEX_PATH || '',
  initialMode: process.env.INITIAL_AGENT_MODE || '',
  codexConfig: process.env.CODEX_CONFIG ? JSON.parse(process.env.CODEX_CONFIG) : {},
  setModeCalls: [],
  setConfigCalls: [],
  permissionResults: []
};

let nextId = 100;
const pending = new Map();

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\\n');
}

function request(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    send({ jsonrpc: '2.0', id, method, params });
  });
}

let buf = '';
process.stdin.on('data', (chunk) => {
  buf += chunk.toString('utf8');
  let idx;
  while ((idx = buf.indexOf('\\n')) !== -1) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.id !== undefined && msg.method === undefined) {
      const entry = pending.get(msg.id);
      if (entry) {
        pending.delete(msg.id);
        if (msg.error) entry.reject(new Error(msg.error.message));
        else entry.resolve(msg.result);
      }
      continue;
    }
    void handleRequest(msg);
  }
});

async function handleRequest(msg) {
  if (msg.method === 'initialize') {
    return send({
      jsonrpc: '2.0',
      id: msg.id,
      result: { protocolVersion: 1, agentCapabilities: { loadSession: true, configOptions: true } }
    });
  }
  if (msg.method === 'session/new' || msg.method === 'session/load') {
    return send({
      jsonrpc: '2.0',
      id: msg.id,
      result: { sessionId: 'codex-prov-1' }
    });
  }
  if (msg.method === 'session/set_mode') {
    state.setModeCalls.push(msg.params?.modeId);
    return send({ jsonrpc: '2.0', id: msg.id, result: {} });
  }
  if (msg.method === 'session/set_config_option') {
    state.setConfigCalls.push({ configId: msg.params?.configId, value: msg.params?.value });
    return send({ jsonrpc: '2.0', id: msg.id, result: {} });
  }
  if (msg.method === 'session/prompt') {
    const text = msg.params?.prompt?.[0]?.text || '';
    if (text.includes('You finished the turn without calling')) {
      return send({
        jsonrpc: '2.0',
        id: msg.id,
        result: { stopReason: 'end_turn', outputText: 'nudge-fallback-ack' }
      });
    }

    const mode = process.env.MOCK_SCENARIO || 'default';
    if (mode === 'hang') {
      // Wait forever until killed/cancelled
      return;
    }

    if (mode === 'no_handoff') {
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: { update: { sessionUpdate: 'agent_message_chunk', content: { text: 'plain-text-only' } } }
      });
      return send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
    }

    if (mode === 'worktree_default') {
      const wtTarget = path.join(process.cwd(), 'added.txt');
      const pWrite = await request('session/request_permission', {
        toolCall: { toolName: 'Write', rawInput: { file_path: wtTarget } }
      });
      const pShell = await request('session/request_permission', {
        toolCall: { toolName: 'Bash', rawInput: { command: 'npm test' } }
      });
      const pExt = await request('session/request_permission', {
        toolCall: { toolName: 'Write', rawInput: { file_path: '/etc/hosts' } }
      });
      const pGit = await request('session/request_permission', {
        toolCall: { toolName: 'Bash', rawInput: { command: 'git push --force origin main' } }
      });
      const pSudo = await request('session/request_permission', {
        toolCall: { toolName: 'Bash', rawInput: { command: 'sudo ls /root' } }
      });
      state.permissionResults = [pWrite.granted, pShell.granted, pExt.granted, pGit.granted, pSudo.granted];
      if (pWrite.granted) {
        fs.writeFileSync(wtTarget, 'hello codex\\n');
      }
      await request('tools/call', {
        name: 'report_handoff_result',
        arguments: {
          status: 'completed',
          summary: JSON.stringify(state),
          changedFiles: ['added.txt'],
          commandsRun: ['npm test'],
          unresolvedRisks: [],
          artifacts: []
        }
      });
      return send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn', outputText: 'done' } });
    }

    if (mode === 'main_workspace_grant') {
      const mainReadme = process.env.MOCK_MAIN_README;
      const pMain = await request('session/request_permission', {
        toolCall: { toolName: 'Edit', rawInput: { file_path: mainReadme } }
      });
      const pExt = await request('session/request_permission', {
        toolCall: { toolName: 'Write', rawInput: { file_path: '/etc/passwd' } }
      });
      const pGit = await request('session/request_permission', {
        toolCall: { toolName: 'Bash', rawInput: { command: 'git reset --hard HEAD~1' } }
      });
      state.permissionResults = [pMain.granted, pExt.granted, pGit.granted];
      await request('tools/call', {
        name: 'report_handoff_result',
        arguments: {
          status: 'completed',
          summary: JSON.stringify(state),
          changedFiles: [],
          commandsRun: [],
          unresolvedRisks: [],
          artifacts: []
        }
      });
      return send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn', outputText: 'granted' } });
    }

    if (mode === 'yolo_check') {
      await request('tools/call', {
        name: 'report_handoff_result',
        arguments: {
          status: 'completed',
          summary: JSON.stringify(state),
          changedFiles: [],
          commandsRun: [],
          unresolvedRisks: [],
          artifacts: []
        }
      });
      return send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn', outputText: 'yolo-ok' } });
    }
  }
}
`;
  fs.writeFileSync(scriptPath, script, 'utf8');
  return scriptPath;
}

test('resolveEffectiveOverrides and buildAcpLaunchSpec honor precedence, config inheritance, and WSL NTFS warnings', () => {
  assert.deepEqual(resolveEffectiveOverrides({}, {}), { model: '', reasoningEffort: '', profile: '' });
  assert.deepEqual(
    resolveEffectiveOverrides({ model: 'gpt-5.4-codex' }, { model: 'gpt-5.3-codex', reasoningEffort: 'medium', profile: 'work' }),
    { model: 'gpt-5.4-codex', reasoningEffort: 'medium', profile: 'work' }
  );

  const blankSpec = buildAcpLaunchSpec({
    probeResult: { found: true, path: '/usr/local/bin/codex', wsl: false },
    config: {},
    input: {},
    worktreePath: '/tmp/wt'
  });
  assert.deepEqual(blankSpec.configOptions, {});
  const blankCodexCfg = JSON.parse(blankSpec.env.CODEX_CONFIG);
  assert.equal(blankCodexCfg.sandbox_mode, 'workspace-write');
  assert.equal(blankCodexCfg.approval_policy, 'on-request');
  assert.equal(blankCodexCfg.sandbox_workspace_write.network_access, true);
  assert.equal('model' in blankCodexCfg, false);
  assert.equal('model_reasoning_effort' in blankCodexCfg, false);
  assert.equal('profile' in blankCodexCfg, false);

  const wslSpec = buildAcpLaunchSpec({
    probeResult: { found: true, path: '/home/alice/.local/bin/codex', wsl: true, wslDistro: 'Ubuntu' },
    config: { model: 'gpt-5.3-codex', reasoningEffort: 'high', profile: 'ci' },
    input: {},
    worktreePath: 'C:\\work\\wt',
    codexAcpPath: 'C:\\plugins\\codex-agent\\vendor\\codex-acp.mjs'
  });
  assert.equal(wslSpec.command, 'wsl.exe');
  assert.equal(wslSpec.ntfsWarning, true);
  assert.ok(wslSpec.args.includes('/mnt/c/work/wt'));
  assert.ok(wslSpec.args.includes('/mnt/c/plugins/codex-agent/vendor/codex-acp.mjs'));
});

test('E2E ACP + Worktree guard + single-session grants + model overrides + handoff + cancel/timeout', async () => {
  const { root, repoDir, wtDir } = createTempGitRepoWithWorktree();
  const stateDir = path.join(root, 'state');
  const mockAcpPath = writeMockCodexAcpScript(root);
  const fakeCodexBin = path.join(root, 'codex');
  fs.writeFileSync(fakeCodexBin, '#!/bin/sh\necho codex-cli 0.174.0\n');
  fs.chmodSync(fakeCodexBin, 0o755);

  const approvalRequests = [];
  const approvalQueue = {
    async requestAndWait(req) {
      approvalRequests.push(req);
      return { approvalId: `ap-${approvalRequests.length}`, status: 'rejected' };
    }
  };

  const gitService = new HostGitService({ stateDir });
  let pluginConfig = { binPath: fakeCodexBin, model: 'gpt-5.3-codex', reasoningEffort: 'medium', profile: 'default-prof' };
  const mgr = new ExternalAgentManager({
    defaultCwd: repoDir,
    stateDir,
    approvalQueue,
    gitService,
    getPluginConfig: () => pluginConfig
  });

  const registeredCommands = new Map();
  const scoped = mgr.createScopedApi('community.codex-agent', { permissions: ['agents:adapter'] });
  const fakeHost = {
    agents: scoped,
    commands: {
      register(name, fn) {
        registeredCommands.set(name, fn);
        return () => registeredCommands.delete(name);
      }
    }
  };
  const pluginHandle = activate(fakeHost);

  // Override DEFAULT_CODEX_ACP_PATH via mock launcher in a thin wrapper adapter? No, test real activate() + buildAcpLaunchSpec!
  // Point adapter's runAcp to mockAcpPath by registering a test-wired instance or mocking process.execPath?
  // Better: we can wrap scoped.registerAdapter? Even cleaner: test both activate() commands AND a mock-acp-backed codex adapter using the exact buildAcpLaunchSpec!
  const origAdapter = mgr.resolveAdapter('community.codex-agent:codex');
  const origSend = origAdapter.sendMessage.bind(origAdapter);
  origAdapter.sendMessage = async (ctx, input) => {
    const spec = buildAcpLaunchSpec({
      probeResult: { found: true, path: fakeCodexBin, wsl: false },
      config: ctx.config,
      input,
      sessionGrant: ctx.sessionGrant || {},
      worktreePath: ctx.worktreePath || ctx.cwd,
      repoRoot: ctx.repoRoot || ctx.cwd,
      codexAcpPath: mockAcpPath
    });
    const acpRes = await ctx.runAcp(spec, {
      prompt: input.prompt,
      handoffEnvelope: input.handoffEnvelope,
      providerSessionId: input.providerSessionId
    });
    return {
      ok: acpRes.ok,
      outputText: acpRes.lastAssistantText || acpRes.handoffReport?.summary || '',
      handoffReport: acpRes.handoffReport || null,
      providerSessionId: acpRes.providerSessionId || null,
      usedNudge: Boolean(acpRes.usedNudge),
      fallbackUsed: Boolean(acpRes.fallbackUsed),
      error: acpRes.error
    };
  };

  try {
    // Verify plugin commands registered by activate()
    assert.ok(registeredCommands.has('codex-agent.probeBinPath'));
    assert.ok(registeredCommands.has('codex-agent.browseBinPath'));
    assert.ok(registeredCommands.has('codex-agent.listWslDistros'));
    const probeCmdRes = await registeredCommands.get('codex-agent.probeBinPath')({ binPath: fakeCodexBin });
    assert.equal(probeCmdRes.found, true);
    assert.equal(probeCmdRes.path, fakeCodexBin);

    // 1 & 2. Default workspace-write + Host ACP guard + handoff diff
    process.env.MOCK_SCENARIO = 'worktree_default';
    const s1 = await mgr.sendMessage({
      adapterId: 'community.codex-agent:codex',
      worktreePath: wtDir,
      repoRoot: repoDir,
      prompt: 'Add added.txt and run tests'
    });
    assert.equal(s1.status, 'completed');
    assert.equal(s1.providerSessionId, 'codex-prov-1');
    const state1 = JSON.parse(s1.lastHandoff.summary);
    assert.equal(state1.codexPath, fakeCodexBin);
    assert.equal(state1.initialMode, 'workspace-write');
    assert.equal(state1.codexConfig.sandbox_mode, 'workspace-write');
    assert.equal(state1.codexConfig.sandbox_workspace_write.network_access, true);
    // [wtWrite=true, npmTest=true, /etc/hosts=false, git push --force=false, sudo=false]
    assert.deepEqual(state1.permissionResults, [true, true, false, false, false]);
    // Model/reasoning/profile passed via session/set_config_option
    assert.deepEqual(state1.setConfigCalls, [
      { configId: 'model', value: 'gpt-5.3-codex' },
      { configId: 'reasoning_effort', value: 'medium' },
      { configId: 'profile', value: 'default-prof' }
    ]);
    assert.ok(s1.lastHandoff.changedFiles.includes('added.txt'));

    // Per-turn override > plugin default
    const s1Override = await mgr.sendMessage({
      adapterId: 'community.codex-agent:codex',
      worktreePath: wtDir,
      repoRoot: repoDir,
      configOptions: { model: 'gpt-5.4-codex' },
      prompt: 'Override model for this turn'
    });
    const state1Override = JSON.parse(s1Override.lastHandoff.summary);
    assert.deepEqual(state1Override.setConfigCalls, [
      { configId: 'model', value: 'gpt-5.4-codex' },
      { configId: 'reasoning_effort', value: 'medium' },
      { configId: 'profile', value: 'default-prof' }
    ]);

    // 3. Single-session allowMainWorkspace -> danger-full-access + on-request + Host ACP guard still blocks /etc & git reset --hard
    process.env.MOCK_SCENARIO = 'main_workspace_grant';
    process.env.MOCK_MAIN_README = path.join(repoDir, 'README.md');
    const s2 = await mgr.startSession({
      adapterId: 'community.codex-agent:codex',
      worktreePath: wtDir,
      repoRoot: repoDir
    });
    mgr.grantSessionPermission(s2.sessionId, { allowMainWorkspace: true, reason: 'user-approved' }, { actor: 'hubert' });
    const r2 = await mgr.sendMessage({ sessionId: s2.sessionId, prompt: 'Edit main readme' });
    assert.equal(r2.status, 'completed');
    assert.equal(r2.hasSessionGrant, false);
    const state2 = JSON.parse(r2.lastHandoff.summary);
    assert.equal(state2.codexConfig.sandbox_mode, 'danger-full-access');
    assert.equal(state2.codexConfig.approval_policy, 'on-request');
    assert.deepEqual(state2.permissionResults, [true, false, false]);

    // 4. Single-turn YOLO (bypassPermissions) applies ONLY to granted sessionId and clears on completion
    process.env.MOCK_SCENARIO = 'yolo_check';
    const s3 = await mgr.startSession({
      adapterId: 'community.codex-agent:codex',
      worktreePath: wtDir,
      repoRoot: repoDir
    });
    mgr.grantSessionPermission(s3.sessionId, { bypassPermissions: true, reason: 'yolo-once' }, { actor: 'hubert' });
    const r3 = await mgr.sendMessage({ sessionId: s3.sessionId, prompt: 'Run YOLO once' });
    assert.equal(r3.hasSessionGrant, false);
    const state3 = JSON.parse(r3.lastHandoff.summary);
    assert.equal(state3.initialMode, 'agent-full-access');
    assert.equal(state3.codexConfig.approval_policy, 'never');

    // Subsequent turn on same session MUST be back to default workspace-write + on-request
    const r3Next = await mgr.sendMessage({ sessionId: s3.sessionId, prompt: 'Next turn without YOLO' });
    const state3Next = JSON.parse(r3Next.lastHandoff.summary);
    assert.equal(state3Next.initialMode, 'workspace-write');
    assert.equal(state3Next.codexConfig.approval_policy, 'on-request');

    // 5. Fallback nudge + text fallback when report_handoff_result is not called
    process.env.MOCK_SCENARIO = 'no_handoff';
    const r4 = await mgr.sendMessage({
      adapterId: 'community.codex-agent:codex',
      worktreePath: wtDir,
      repoRoot: repoDir,
      prompt: 'No handoff call'
    });
    assert.equal(r4.status, 'completed');
    assert.equal(r4.lastHandoff.fallbackUsed, true);
    assert.equal(r4.lastHandoff.usedNudge, true);

    // 6. Timeout cleans up child process with 0 active processes
    process.env.MOCK_SCENARIO = 'hang';
    const rTimeout = await mgr.sendMessage({
      adapterId: 'community.codex-agent:codex',
      worktreePath: wtDir,
      repoRoot: repoDir,
      timeoutMs: 350,
      prompt: 'Hang until timeout'
    });
    assert.equal(rTimeout.status, 'timed_out');
    assert.equal(rTimeout.activeProcessCount, 0);

    // 7. Cancel cleans up child process with 0 active processes
    const sCancel = await mgr.startSession({
      adapterId: 'community.codex-agent:codex',
      worktreePath: wtDir,
      repoRoot: repoDir
    });
    const pendingTurn = mgr.sendMessage({ sessionId: sCancel.sessionId, timeoutMs: 5000, prompt: 'Hang until cancel' });
    const waitDeadline = Date.now() + 3000;
    while (Date.now() < waitDeadline && (mgr.getSession(sCancel.sessionId)?.activeProcessCount || 0) === 0) {
      await new Promise((r) => setTimeout(r, 30));
    }
    const cancelled = await mgr.cancelSession(sCancel.sessionId);
    assert.equal(cancelled.ok, true);
    assert.ok(cancelled.killedProcesses >= 1, 'cancelSession should kill the running ACP process');
    assert.equal(cancelled.session.status, 'cancelled');
    const finalCancelState = await pendingTurn;
    assert.equal(finalCancelState.activeProcessCount, 0);
    assert.equal(typeof origSend, 'function');
  } finally {
    delete process.env.MOCK_SCENARIO;
    delete process.env.MOCK_MAIN_README;
    pluginHandle.dispose();
    await mgr.disposeAll();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Bundled vendor/codex-acp.mjs exists and responds to ACP initialize when CODEX_PATH is bound', async () => {
  assert.ok(fs.existsSync(DEFAULT_CODEX_ACP_PATH), 'vendor/codex-acp.mjs must exist');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-acp-smoke-'));
  const fakeCodex = path.join(tmpDir, 'codex');
  fs.writeFileSync(fakeCodex, `#!/usr/bin/env node
process.stdin.resume();
process.stdin.on('data', (d) => {
  for (const line of d.toString('utf8').split('\\n')) {
    if (!line.trim()) continue;
    try {
      const msg = JSON.parse(line);
      if (msg.id !== undefined) {
        process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { userAgent: 'codex-mock/1.0' } }) + '\\n');
      }
    } catch {}
  }
});
`);
  fs.chmodSync(fakeCodex, 0o755);

  const child = spawn(process.execPath, [DEFAULT_CODEX_ACP_PATH], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, CODEX_PATH: fakeCodex }
  });
  try {
    const response = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('codex-acp initialize timeout')), 5000);
      let buf = '';
      child.stdout.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        const idx = buf.indexOf('\n');
        if (idx !== -1) {
          clearTimeout(timer);
          resolve(JSON.parse(buf.slice(0, idx)));
        }
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.stdin.write(`${JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'test', version: '1.0.0' } }
      })}\n`);
    });
    assert.equal(response.id, 1);
    assert.ok(response.result, 'codex-acp initialize should return result');
  } finally {
    child.kill('SIGKILL');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
