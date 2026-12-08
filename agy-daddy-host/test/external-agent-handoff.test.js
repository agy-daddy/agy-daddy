'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { ApprovalQueue } = require('../src/core/approval-queue');
const { FourRealmBus } = require('../src/core/bus');
const { CapabilityAuditLogger } = require('../src/core/audit-log');
const { HostGitService } = require('../src/core/git-service');
const { createRedactor } = require('../src/core/redactor');
const {
  ExternalAgentManager,
  isWindowsMountExecutableInWsl,
  listCommonAgentBinDirs,
  listWslDistros,
  resolveBinaryAvailability,
  windowsToWslPath,
  wslToWindowsPath
} = require('../src/core/external-agent-manager');
const { evaluatePermissionDecision } = require('../src/core/acp-client');

function createTempGitRepoWithWorktree() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-handoff-repo-'));
  const repoDir = path.join(root, 'main-repo');
  const wtDir = path.join(root, 'wt-feature');
  fs.mkdirSync(repoDir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir });
  fs.writeFileSync(path.join(repoDir, 'README.md'), '# Repo\n', 'utf8');
  execFileSync('git', ['add', 'README.md'], { cwd: repoDir });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir });
  execFileSync('git', ['worktree', 'add', '-b', 'feat/handoff', wtDir, 'main'], { cwd: repoDir });
  return { root, repoDir, wtDir };
}

function writeMockAcpScript(tmpDir) {
  const scriptPath = path.join(tmpDir, 'mock-acp-agent.js');
  const code = `'use strict';
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const readline = require('node:readline');

const mode = process.env.MOCK_ACP_MODE || 'happy';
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
      result: { sessionId: msg.params?.sessionId || 'acp-prov-1' }
    });
    return;
  }

  if (msg.method === 'session/set_mode' || msg.method === 'session/set_config_option') {
    send({ jsonrpc: '2.0', id: msg.id, result: { ok: true } });
    return;
  }

  if (msg.method === 'session/prompt') {
    promptCount += 1;
    const text = msg.params?.prompt?.[0]?.text || '';
    if (mode === 'happy') {
      const perm = await requestPermission('Edit', { file_path: path.join(sessionCwd, 'feature.txt') });
      if (!perm?.granted) {
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'denied' } });
        return;
      }
      fs.writeFileSync(path.join(sessionCwd, 'feature.txt'), 'implemented via acp\\n', 'utf8');
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: { update: { sessionUpdate: 'tool_call', title: 'Edit feature.txt', status: 'completed' } }
      });
      await callHttpMcp({
        status: 'completed',
        summary: 'Implemented feature.txt with token sk-secret1234567890abcdef123456',
        verification: ['unit-check'],
        remainingRisks: [],
        followUpSuggestions: ['Review diff'],
        artifacts: ['feature.txt']
      });
      send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      return;
    }

    if (mode === 'nudge') {
      if (promptCount === 1) {
        fs.writeFileSync(path.join(sessionCwd, 'nudged.txt'), 'from nudge\\n', 'utf8');
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
        return;
      }
      await callHttpMcp({
        status: 'completed',
        summary: 'Submitted after nudge',
        verification: ['nudge-verified']
      });
      send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      return;
    }

    if (mode === 'fallback') {
      fs.writeFileSync(path.join(sessionCwd, 'fallback.txt'), 'from fallback\\n', 'utf8');
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          update: {
            sessionUpdate: 'agent_message',
            content: { type: 'text', text: 'Fallback summary with sk-abcdef1234567890abcdef123456' }
          }
        }
      });
      send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      return;
    }

    if (mode === 'continuation') {
      const hasDelta = text.includes('deltaFromSha');
      await callHttpMcp({
        status: 'completed',
        summary: hasDelta ? 'Continuation saw deltaFromSha' : 'First turn completed'
      });
      send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      return;
    }
  }
});
`;
  fs.writeFileSync(scriptPath, code, 'utf8');
  return scriptPath;
}

test('Worktree handoff + report_handoff_result MCP + HostGitService diff + bus event + zero worktree pollution', async () => {
  const { root, repoDir, wtDir } = createTempGitRepoWithWorktree();
  const stateDir = path.join(root, 'state');
  const scriptPath = writeMockAcpScript(root);
  const redactor = createRedactor();
  const bus = new FourRealmBus();
  const auditLogger = new CapabilityAuditLogger({ stateDir, redactor });
  const approvalQueue = new ApprovalQueue({ bus, auditLogger, redactor });
  const gitService = new HostGitService({ stateDir, redactor, approvalQueue });
  const mgr = new ExternalAgentManager({
    defaultCwd: repoDir,
    stateDir,
    redactor,
    gitService,
    approvalQueue,
    bus,
    auditLogger
  });

  const busEvents = [];
  bus.onEvent('host', 'host:agent-handoff-completed@1', (payload) => busEvents.push(payload));

  let capturedEnvelope = null;
  const scoped = mgr.createScopedApi('community.mock-acp', { permissions: ['agents:adapter'] });
  scoped.registerAdapter({
    id: 'acp',
    capabilities: { acp: true, handoff: true },
    async sendMessage(ctx, input) {
      capturedEnvelope = input.handoffEnvelope;
      return await ctx.runAcp({
        command: process.execPath,
        args: [scriptPath],
        env: { MOCK_ACP_MODE: 'happy' },
        mode: 'code',
        configOptions: { model: 'gpt-5', reasoningEffort: 'high' }
      });
    }
  });

  try {
    const session = await mgr.sendMessage({
      adapterId: 'community.mock-acp:acp',
      worktreePath: wtDir,
      repoRoot: repoDir,
      taskGoal: 'Add feature.txt in worktree',
      constraints: ['No temp files'],
      expectedDeliverable: 'feature.txt',
      prompt: 'Create feature.txt'
    });

    assert.equal(session.status, 'completed');
    assert.equal(capturedEnvelope.handoffVersion, 1);
    assert.equal(fs.realpathSync(capturedEnvelope.worktreePath), fs.realpathSync(wtDir));
    assert.equal(capturedEnvelope.branch, 'feat/handoff');
    assert.ok(capturedEnvelope.baseSha);

    const handoff = mgr.getSessionHandoff(session.sessionId);
    assert.ok(handoff);
    assert.equal(handoff.status, 'completed');
    assert.equal(handoff.fallbackUsed, false);
    assert.equal(handoff.usedNudge, false);
    assert.deepEqual(handoff.changedFiles, ['feature.txt']);
    assert.equal(handoff.diffStat.filesChanged, 1);
    assert.ok(handoff.recoveryPointId);
    assert.equal(handoff.providerSessionId, 'acp-prov-1');
    assert.doesNotMatch(handoff.summary, /sk-secret1234567890/);
    assert.equal(busEvents.length, 1);
    assert.equal(mgr.getHandoffHistory({ sessionId: session.sessionId }).length, 1);

    const gitStatus = execFileSync('git', ['status', '--porcelain'], { cwd: wtDir, encoding: 'utf8' }).trim();
    assert.equal(gitStatus, '?? feature.txt');
  } finally {
    await mgr.disposeAll();
    approvalQueue.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Handoff double fallback: 1 nudge when tool omitted, then text fallback when still omitted', async () => {
  const { root, repoDir, wtDir } = createTempGitRepoWithWorktree();
  const stateDir = path.join(root, 'state');
  const scriptPath = writeMockAcpScript(root);
  const redactor = createRedactor();
  const gitService = new HostGitService({ stateDir, redactor });
  const mgr = new ExternalAgentManager({ defaultCwd: repoDir, stateDir, redactor, gitService });

  const scoped = mgr.createScopedApi('community.mock-acp', { permissions: ['agents:adapter'] });
  scoped.registerAdapter({
    id: 'nudge-acp',
    capabilities: { acp: true, handoff: true },
    async sendMessage(ctx) {
      return await ctx.runAcp({
        command: process.execPath,
        args: [scriptPath],
        env: { MOCK_ACP_MODE: process.env.TEST_SUBMODE || 'nudge' }
      });
    }
  });

  try {
    process.env.TEST_SUBMODE = 'nudge';
    const s1 = await mgr.sendMessage({
      adapterId: 'community.mock-acp:nudge-acp',
      worktreePath: wtDir,
      prompt: 'Run nudge case'
    });
    assert.equal(s1.lastHandoff.usedNudge, true);
    assert.equal(s1.lastHandoff.fallbackUsed, false);
    assert.equal(s1.lastHandoff.summary, 'Submitted after nudge');
    assert.ok(s1.lastHandoff.changedFiles.includes('nudged.txt'));

    process.env.TEST_SUBMODE = 'fallback';
    const s2 = await mgr.sendMessage({
      adapterId: 'community.mock-acp:nudge-acp',
      worktreePath: wtDir,
      prompt: 'Run fallback case'
    });
    assert.equal(s2.lastHandoff.usedNudge, true);
    assert.equal(s2.lastHandoff.fallbackUsed, true);
    assert.match(s2.lastHandoff.summary, /Fallback summary/);
    assert.doesNotMatch(s2.lastHandoff.summary, /sk-abcdef1234567890/);
    assert.ok(s2.lastHandoff.changedFiles.includes('fallback.txt'));
  } finally {
    delete process.env.TEST_SUBMODE;
    await mgr.disposeAll();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Permission boundary guard + ApprovalQueue fail-closed + single-session grant cleared on end', async () => {
  const { root, repoDir, wtDir } = createTempGitRepoWithWorktree();
  const outsideDir = path.join(root, 'outside');
  fs.mkdirSync(outsideDir, { recursive: true });
  fs.writeFileSync(path.join(outsideDir, 'secret.txt'), 'nope\n', 'utf8');
  fs.symlinkSync(path.join(outsideDir, 'secret.txt'), path.join(wtDir, 'escape-link.txt'));

  // 1. Routine file inside worktree & routine command auto-allowed
  assert.equal(
    evaluatePermissionDecision(
      { toolCall: { toolName: 'Edit', rawInput: { file_path: path.join(wtDir, 'src/app.js') } } },
      { worktreePath: wtDir, repoRoot: repoDir }
    ).action,
    'allow'
  );
  assert.equal(
    evaluatePermissionDecision(
      { toolCall: { toolName: 'Bash', rawInput: { command: 'npm test' } } },
      { worktreePath: wtDir, repoRoot: repoDir }
    ).action,
    'allow'
  );

  // 2. Symlink escape, .git metadata, main workspace write, external path, destructive git, sudo -> require_approval
  assert.equal(
    evaluatePermissionDecision(
      { toolCall: { toolName: 'Edit', rawInput: { file_path: path.join(wtDir, 'escape-link.txt') } } },
      { worktreePath: wtDir, repoRoot: repoDir }
    ).action,
    'require_approval'
  );
  assert.equal(
    evaluatePermissionDecision(
      { toolCall: { toolName: 'Write', rawInput: { file_path: path.join(repoDir, 'README.md') } } },
      { worktreePath: wtDir, repoRoot: repoDir }
    ).action,
    'require_approval'
  );
  assert.equal(
    evaluatePermissionDecision(
      { toolCall: { toolName: 'Bash', rawInput: { command: `cat ${path.join(outsideDir, 'secret.txt')}` } } },
      { worktreePath: wtDir, repoRoot: repoDir }
    ).action,
    'require_approval'
  );
  assert.equal(
    evaluatePermissionDecision(
      { toolCall: { toolName: 'Bash', rawInput: { command: 'git push origin main' } } },
      { worktreePath: wtDir, repoRoot: repoDir }
    ).action,
    'require_approval'
  );
  assert.equal(
    evaluatePermissionDecision(
      { toolCall: { toolName: 'Bash', rawInput: { command: 'git reset --hard HEAD~1' } } },
      { worktreePath: wtDir, repoRoot: repoDir }
    ).action,
    'require_approval'
  );
  assert.equal(
    evaluatePermissionDecision(
      { toolCall: { toolName: 'Bash', rawInput: { command: 'sudo rm -rf /tmp/x' } } },
      { worktreePath: wtDir, repoRoot: repoDir }
    ).action,
    'require_approval'
  );

  // 3. Single-session grant allows main workspace only for that sessionId and clears on session end
  const stateDir = path.join(root, 'state');
  const auditLogger = new CapabilityAuditLogger({ stateDir });
  const mgr = new ExternalAgentManager({ defaultCwd: repoDir, stateDir, auditLogger });
  const scoped = mgr.createScopedApi('community.mock-grant', { permissions: ['agents:adapter'] });
  scoped.registerAdapter({
    id: 'grant-test',
    async sendMessage(ctx) {
      const s = mgr.sessions.get(ctx.sessionId);
      const decision = evaluatePermissionDecision(
        { toolCall: { toolName: 'Edit', rawInput: { file_path: path.join(repoDir, 'README.md') } } },
        { worktreePath: wtDir, repoRoot: repoDir, sessionGrant: s.sessionGrant }
      );
      return { ok: decision.action === 'allow', outputText: decision.action };
    }
  });

  try {
    const s1 = await mgr.startSession({ adapterId: 'community.mock-grant:grant-test', worktreePath: wtDir, repoRoot: repoDir });
    const s2 = await mgr.startSession({ adapterId: 'community.mock-grant:grant-test', worktreePath: wtDir, repoRoot: repoDir });
    mgr.grantSessionPermission(s1.sessionId, { allowMainWorkspace: true, reason: 'user-approved' }, { actor: 'hubert' });

    const r1 = await mgr.sendMessage({ sessionId: s1.sessionId, prompt: 'edit main' });
    assert.equal(r1.outputText, 'allow');
    assert.equal(r1.hasSessionGrant, false); // cleared on completion

    const r2 = await mgr.sendMessage({ sessionId: s2.sessionId, prompt: 'edit main without grant' });
    assert.equal(r2.status, 'error');

    const audits = auditLogger.query({ capability: 'agents:adapter', action: 'grantSessionPermission' });
    const rows = Array.isArray(audits) ? audits : (audits.records || audits.items || audits.entries || []);
    assert.equal(rows.length, 1);
  } finally {
    await mgr.disposeAll();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Incremental continuation carries providerSessionId/deltaFromSha and legacy pi-agent adapter stays compatible', async () => {
  const { root, repoDir, wtDir } = createTempGitRepoWithWorktree();
  const stateDir = path.join(root, 'state');
  const scriptPath = writeMockAcpScript(root);
  const gitService = new HostGitService({ stateDir });
  const mgr = new ExternalAgentManager({ defaultCwd: repoDir, stateDir, gitService });

  const scoped = mgr.createScopedApi('community.compat', { permissions: ['agents:adapter'] });
  scoped.registerAdapter({
    id: 'acp-cont',
    capabilities: { acp: true, handoff: true },
    async sendMessage(ctx) {
      return await ctx.runAcp({
        command: process.execPath,
        args: [scriptPath],
        env: { MOCK_ACP_MODE: 'continuation' }
      });
    }
  });
  scoped.registerAdapter({
    id: 'pi-legacy',
    capabilities: { streaming: true, cancel: true, contextHandoff: true },
    async sendMessage(ctx, input) {
      ctx.emit({ type: 'text', text: `legacy:${input.fullPrompt}` });
      return { ok: true };
    }
  });

  try {
    const t1 = await mgr.sendMessage({
      adapterId: 'community.compat:acp-cont',
      worktreePath: wtDir,
      prompt: 'Turn 1'
    });
    assert.equal(t1.providerSessionId, 'acp-prov-1');
    const t2 = await mgr.sendMessage({
      sessionId: t1.sessionId,
      prompt: 'Turn 2'
    });
    assert.equal(t2.lastHandoff.summary, 'Continuation saw deltaFromSha');

    const legacy = await mgr.sendMessage({
      adapterId: 'community.compat:pi-legacy',
      prompt: 'Hello legacy',
      contextItems: [{ role: 'user', label: 'Ctx', text: 'Keep working' }]
    });
    assert.equal(legacy.status, 'completed');
    assert.match(legacy.outputText, /legacy:Selected Antigravity Context:/);
  } finally {
    await mgr.disposeAll();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Cross-platform listCommonAgentBinDirs and WSL path mapping / exe filtering', () => {
  const winDirs = listCommonAgentBinDirs('win32', 'C:\\Users\\Alice', {
    USERPROFILE: 'C:\\Users\\Alice',
    LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local',
    ProgramData: 'C:\\ProgramData',
    BUN_INSTALL: 'D:\\bun',
    PNPM_HOME: 'D:\\pnpm'
  }, { existsSync: () => false });
  const winPaths = winDirs.map((d) => d.dir);
  assert.ok(winPaths.includes('C:\\Users\\Alice\\.local\\bin'));
  assert.ok(winPaths.includes('C:\\Users\\Alice\\AppData\\Local\\Microsoft\\WinGet\\Links'));
  assert.ok(winPaths.includes('C:\\ProgramData\\chocolatey\\bin'));
  assert.ok(winPaths.includes('D:\\bun\\bin'));
  assert.ok(winPaths.includes('D:\\pnpm'));
  assert.ok(winPaths.includes('C:\\Users\\Alice\\.local\\share\\mise\\shims'));
  assert.ok(winPaths.includes('C:\\Users\\Alice\\.asdf\\shims'));

  const linuxDirs = listCommonAgentBinDirs('linux', '/home/alice', {
    BUN_INSTALL: '/opt/bun',
    PNPM_HOME: '/opt/pnpm'
  }, { existsSync: () => false });
  const linuxPaths = linuxDirs.map((d) => d.dir);
  assert.ok(linuxPaths.includes('/home/linuxbrew/.linuxbrew/bin'));
  assert.ok(linuxPaths.includes('/opt/bun/bin'));
  assert.ok(linuxPaths.includes('/opt/pnpm'));
  assert.ok(linuxPaths.includes('/home/alice/.local/share/mise/shims'));
  assert.ok(linuxPaths.includes('/home/alice/.asdf/shims'));

  assert.equal(windowsToWslPath('C:\\Users\\Alice\\proj'), '/mnt/c/Users/Alice/proj');
  assert.equal(windowsToWslPath('\\\\wsl.localhost\\Ubuntu\\home\\alice\\proj'), '/home/alice/proj');
  assert.equal(wslToWindowsPath('/mnt/c/Users/Alice/proj'), 'C:\\Users\\Alice\\proj');
  assert.equal(wslToWindowsPath('/home/alice/proj', 'Ubuntu-22.04'), '\\\\wsl.localhost\\Ubuntu-22.04\\home\\alice\\proj');
  assert.equal(isWindowsMountExecutableInWsl('/mnt/c/Users/Alice/claude.exe'), true);
  assert.equal(isWindowsMountExecutableInWsl('/usr/local/bin/claude'), false);

  const utf16 = Buffer.from('Ubuntu\r\nDebian\r\n', 'utf16le');
  const distros = listWslDistros({ execFileSync: () => utf16 });
  assert.equal(distros.ok, true);
  assert.deepEqual(distros.distros, ['Ubuntu', 'Debian']);

  // WSL exe filtering in resolveBinaryAvailability
  const fakeFs = {
    existsSync: () => false,
    statSync: (p) => ({ isFile: () => p === '/mnt/c/tools/claude.exe' || p === '/usr/local/bin/claude' }),
    accessSync: () => {}
  };
  const res = resolveBinaryAvailability('claude', {
    platform: 'linux',
    isWsl: true,
    env: { PATH: '/mnt/c/tools:/usr/local/bin' },
    fsImpl: fakeFs,
    skipCommonDirs: true
  });
  assert.equal(res.available, true);
  assert.equal(res.resolvedPath, '/usr/local/bin/claude');
});
