'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { ApprovalQueue } = require('../../agy-daddy-host/src/core/approval-queue');
const { HostGitService } = require('../../agy-daddy-host/src/core/git-service');
const { extractDeclaredNativeSpec, syncPluginNativeArtifacts } = require('../../agy-daddy-host/src/core/native-sync');
const { activate, deactivate } = require('../src/node');
const { TOOLS, handleRpcMessage, readBridgeInfo } = require('../native/mcp-server');

function makeTempGitRepo(remoteUrl) {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-lc-mcp-'));
  const repoDir = path.join(baseDir, 'repo');
  execFileSync('git', ['init', '-b', 'main', repoDir], { stdio: 'ignore' });
  execFileSync('git', ['-C', repoDir, 'config', 'user.email', 'test@example.com'], { stdio: 'ignore' });
  execFileSync('git', ['-C', repoDir, 'config', 'user.name', 'Test User'], { stdio: 'ignore' });
  fs.writeFileSync(path.join(repoDir, 'README.md'), '# mcp\n', 'utf8');
  execFileSync('git', ['-C', repoDir, 'add', 'README.md'], { stdio: 'ignore' });
  execFileSync('git', ['-C', repoDir, 'commit', '-m', 'init'], { stdio: 'ignore' });
  execFileSync('git', ['-C', repoDir, 'remote', 'add', 'origin', remoteUrl], { stdio: 'ignore' });
  return { baseDir, repoDir };
}

async function waitForPending(queue, count = 1, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const list = queue.list({ status: 'pending' });
    if (list.length >= count) return list;
    await new Promise((r) => setTimeout(r, 20));
  }
  return queue.list({ status: 'pending' });
}

test('main MCP server connects to live plugin bridge, executes lifecycle tools, and enforces ApprovalQueue on high-risk writes', async (t) => {
  const { baseDir, repoDir } = makeTempGitRepo('https://github.com/agy-daddy/demo.git');
  const dataDir = path.join(baseDir, 'plugin-data');
  fs.mkdirSync(dataDir, { recursive: true });

  const queue = new ApprovalQueue();
  const gitService = new HostGitService({ approvalQueue: queue, recoveryDir: path.join(baseDir, 'recovery') });

  t.after(async () => {
    await deactivate();
    queue.dispose();
    fs.rmSync(baseDir, { recursive: true, force: true });
  });

  const host = {
    git: gitService.createScopedApi('agy-daddy.lifecycle', { permissions: ['git:read', 'git:write'] }),
    approvals: queue.createScopedApi('agy-daddy.lifecycle', { permissions: ['approvals:request'], trustLevel: 'T0' }),
    settings: {
      get: () => ({ maxConcurrency: 2 }),
      onChange: () => () => {}
    },
    storage: {
      async writeJson(name, data) {
        fs.writeFileSync(path.join(dataDir, name), JSON.stringify(data), 'utf8');
      },
      async remove(name) {
        fs.rmSync(path.join(dataDir, name), { force: true });
      }
    },
    services: {
      async provide() {},
      async call(_svc, method, args) {
        assert.ok(Array.isArray(args), 'services.call args must be an array');
        const params = args[0] || {};
        if (method === 'listIssues') {
          return { ok: true, value: { ok: true, issues: [{ number: 5, title: 'MCP test issue', state: 'open' }] } };
        }
        if (method === 'getIssue') {
          return { ok: true, value: { ok: true, issue: { number: 5, title: 'MCP test issue', body: 'Body', state: 'open' } } };
        }
        if (method === 'listPulls') {
          return { ok: true, value: { ok: true, pulls: [{ number: 12, state: 'open', headRefName: 'feat/issue-5', title: 'PR 12' }] } };
        }
        if (method === 'getPullChecks') {
          return { ok: true, value: { ok: true, checks: [{ name: 'ci', conclusion: 'failure' }] } };
        }
        if (method === 'getFailedCheckLogs') {
          return { ok: true, value: { ok: true, runId: 777, logs: 'ERR: test failed at line 10' } };
        }
        if (method === 'listReleases') {
          return { ok: true, value: { ok: true, releases: [{ tagName: 'v1.2.0', name: 'Release 1.2.0' }] } };
        }
        if (method === 'mergePull') {
          // Simulate ApprovalQueue guard inside agy-daddy.github
          const dec = await queue.requestAndWait({
            actionType: 'github.mergePull',
            riskLevel: 'high',
            title: `Merge PR #${params.number}`
          }, { requesterPluginId: 'agy-daddy.github', trustLevel: 'T0' });
          if (dec.status !== 'approved') {
            const err = new Error('Merge rejected by ApprovalQueue');
            err.code = 'APPROVAL_REJECTED';
            throw err;
          }
          return { ok: true, value: { ok: true, merged: true } };
        }
        return { ok: true, value: { ok: true } };
      }
    },
    workspace: {
      async listWorktreeSessions() {
        return [{ id: 'wt-1', worktreePath: repoDir, status: 'idle' }];
      }
    }
  };

  await activate(host, {
    cliCommand: process.execPath,
    disableMcpBridge: false
  });

  // Verify mcp-bridge.json was written
  const bridgeInfo = readBridgeInfo(dataDir);
  assert.ok(bridgeInfo && bridgeInfo.port > 0 && bridgeInfo.token);

  // 1. initialize & tools/list
  const initRes = await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'initialize' }, { dataDir });
  assert.equal(initRes.result.serverInfo.name, 'agy-daddy-lifecycle-mcp');

  const listToolsRes = await handleRpcMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { dataDir });
  assert.ok(listToolsRes.result.tools.some((tool) => tool.name === 'lifecycle_list_tasks'));
  assert.ok(listToolsRes.result.tools.some((tool) => tool.name === 'lifecycle_merge_pull'));

  // 2. lifecycle_list_tasks
  const tasksRes = await handleRpcMessage({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'lifecycle_list_tasks', arguments: { repoPath: repoDir } }
  }, { dataDir });
  assert.equal(tasksRes.result.structuredContent.ok, true);
  assert.equal(tasksRes.result.structuredContent.result.tasks[0].id, '#5');

  // 3. lifecycle_derive_worktree
  const wtRes = await handleRpcMessage({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: { name: 'lifecycle_derive_worktree', arguments: { repoPath: repoDir, taskId: '#5' } }
  }, { dataDir });
  assert.equal(wtRes.result.structuredContent.ok, true);
  assert.equal(wtRes.result.structuredContent.result.branch, 'feat/issue-5');

  // 4. lifecycle_get_pull_checks + failed logs + lifecycle_list_releases
  const checksRes = await handleRpcMessage({
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: { name: 'lifecycle_get_pull_checks', arguments: { repoPath: repoDir, number: 12, includeFailedLogs: true } }
  }, { dataDir });
  assert.equal(checksRes.result.structuredContent.result.failedLogs.logs, 'ERR: test failed at line 10');

  const relRes = await handleRpcMessage({
    jsonrpc: '2.0',
    id: 6,
    method: 'tools/call',
    params: { name: 'lifecycle_list_releases', arguments: { repoPath: repoDir } }
  }, { dataDir });
  assert.equal(relRes.result.structuredContent.result.releases[0].tagName, 'v1.2.0');

  // 5. High-risk write lifecycle_merge_pull is blocked when ApprovalQueue rejects
  const mergeCall = handleRpcMessage({
    jsonrpc: '2.0',
    id: 7,
    method: 'tools/call',
    params: { name: 'lifecycle_merge_pull', arguments: { repoPath: repoDir, number: 12 } }
  }, { dataDir });
  const pending = await waitForPending(queue, 1);
  assert.equal(pending.length, 1);
  queue.resolve(pending[0].approvalId, { decision: 'rejected', actor: 'hubert' });

  const mergeRes = await mergeCall;
  assert.equal(mergeRes.result.isError, true);
  assert.equal(mergeRes.result.structuredContent.errorCode, 'APPROVAL_REJECTED');

  // 6. deactivate removes mcp-bridge.json cleanly
  await deactivate();
  assert.equal(readBridgeInfo(dataDir), null);
});

test('MCP server forwards autoCloseIssue and mergeMethod/method correctly', async (t) => {
  const { baseDir, repoDir } = makeTempGitRepo('https://github.com/agy-daddy/demo.git');
  const dataDir = path.join(baseDir, 'plugin-data');
  fs.mkdirSync(dataDir, { recursive: true });
  const queue = new ApprovalQueue();
  const gitService = new HostGitService({ approvalQueue: queue, recoveryDir: path.join(baseDir, 'recovery') });
  const captured = [];

  t.after(async () => {
    await deactivate();
    queue.dispose();
    fs.rmSync(baseDir, { recursive: true, force: true });
  });

  const host = {
    git: {
      ...gitService.createScopedApi('agy-daddy.lifecycle', { permissions: ['git:read', 'git:write'] }),
      async push() { return { ok: true }; }
    },
    approvals: queue.createScopedApi('agy-daddy.lifecycle', { permissions: ['approvals:request'], trustLevel: 'T0' }),
    settings: { get: () => ({ maxConcurrency: 2 }), onChange: () => () => {} },
    storage: {
      async writeJson(name, data) { fs.writeFileSync(path.join(dataDir, name), JSON.stringify(data), 'utf8'); },
      async remove(name) { fs.rmSync(path.join(dataDir, name), { force: true }); }
    },
    services: {
      async provide() {},
      async call(_svc, method, args) {
        assert.ok(Array.isArray(args), 'services.call args must be an array');
        const params = args[0] || {};
        captured.push({ method, params });
        if (method === 'getIssue') {
          return { ok: true, value: { ok: true, issue: { number: 8, title: 'MCP PR body', body: 'Desc', state: 'open' } } };
        }
        if (method === 'createPull') {
          return { ok: true, value: { ok: true, pull: { number: 22, body: params.body } } };
        }
        if (method === 'mergePull') {
          return { ok: true, value: { ok: true, merged: true, mergeMethod: params.mergeMethod } };
        }
        return { ok: true, value: { ok: true } };
      }
    }
  };

  await activate(host, { cliCommand: process.execPath, disableMcpBridge: false });

  const prRes = await handleRpcMessage({
    jsonrpc: '2.0',
    id: 10,
    method: 'tools/call',
    params: {
      name: 'lifecycle_create_pull',
      arguments: { repoPath: repoDir, taskId: '#8', body: 'Manual verify first', autoCloseIssue: false }
    }
  }, { dataDir });
  assert.equal(prRes.result.structuredContent.ok, true);
  assert.match(prRes.result.structuredContent.result.pull.body, /Refs #8/);
  assert.doesNotMatch(prRes.result.structuredContent.result.pull.body, /Closes #8/);

  const mergeRes = await handleRpcMessage({
    jsonrpc: '2.0',
    id: 11,
    method: 'tools/call',
    params: {
      name: 'lifecycle_merge_pull',
      arguments: { repoPath: repoDir, number: 22, method: 'squash' }
    }
  }, { dataDir });
  assert.equal(mergeRes.result.structuredContent.ok, true);
  const mergeCall = captured.find((c) => c.method === 'mergePull');
  assert.equal(mergeCall.params.mergeMethod, 'squash');
  assert.equal('method' in mergeCall.params, false);
});

test('MCP server exposes Issue CRUD and PR review tools plus role-scoped start_session', async (t) => {
  const { baseDir, repoDir } = makeTempGitRepo('https://github.com/agy-daddy/demo.git');
  const dataDir = path.join(baseDir, 'plugin-data');
  fs.mkdirSync(dataDir, { recursive: true });
  const queue = new ApprovalQueue();
  const gitService = new HostGitService({ approvalQueue: queue, recoveryDir: path.join(baseDir, 'recovery') });
  const captured = [];

  t.after(async () => {
    await deactivate();
    queue.dispose();
    fs.rmSync(baseDir, { recursive: true, force: true });
  });

  const host = {
    git: gitService.createScopedApi('agy-daddy.lifecycle', { permissions: ['git:read', 'git:write'] }),
    approvals: queue.createScopedApi('agy-daddy.lifecycle', { permissions: ['approvals:request'], trustLevel: 'T0' }),
    agents: {
      async startSession() { return { sessionId: 'ext-1' }; },
      async sendMessage() { return { status: 'completed', outputText: 'LGTM' }; },
      async stopSession() {}
    },
    settings: { get: () => ({ maxConcurrency: 2 }), onChange: () => () => {} },
    storage: {
      async writeJson(name, data) { fs.writeFileSync(path.join(dataDir, name), JSON.stringify(data), 'utf8'); },
      async remove(name) { fs.rmSync(path.join(dataDir, name), { force: true }); }
    },
    services: {
      async provide() {},
      async call(_svc, method, args) {
        assert.ok(Array.isArray(args), 'services.call args must be an array');
        const params = args[0] || {};
        captured.push({ method, params });
        if (method === 'getIssue') return { ok: true, value: { ok: true, issue: { number: 33, title: 'T', body: 'B', state: 'open' } } };
        if (method === 'createIssue') return { ok: true, value: { ok: true, number: 33, url: 'https://github.com/agy-daddy/demo/issues/33' } };
        if (method === 'updateIssue') return { ok: true, value: { ok: true, number: params.number, state: params.state, updated: true } };
        if (method === 'commentIssue') return { ok: true, value: { ok: true, number: params.number } };
        if (method === 'getPullDiff') return { ok: true, value: { ok: true, number: params.number, rawDiff: 'diff --git a/x b/x' } };
        if (method === 'commentPull') return { ok: true, value: { ok: true, number: params.number } };
        if (method === 'reviewPull') return { ok: true, value: { ok: true, number: params.number, event: params.event } };
        return { ok: true, value: { ok: true } };
      }
    }
  };

  await activate(host, { cliCommand: process.execPath, disableMcpBridge: false });

  const calls = [
    ['lifecycle_create_issue', { repoPath: repoDir, title: 'New issue', body: 'Body', labels: ['bug'] }],
    ['lifecycle_update_issue', { repoPath: repoDir, number: 33, state: 'closed', stateReason: 'completed' }],
    ['lifecycle_comment_issue', { repoPath: repoDir, number: 33, body: 'Verified' }],
    ['lifecycle_get_pull_diff', { repoPath: repoDir, number: 44 }],
    ['lifecycle_comment_pull', { repoPath: repoDir, number: 44, body: 'Nice' }],
    ['lifecycle_review_pull', { repoPath: repoDir, number: 44, event: 'comment', body: 'Check edge case' }],
    ['lifecycle_start_session', { repoPath: repoDir, taskId: '#33', role: 'review', runner: 'external', adapterId: 'codex', prompt: 'Review PR #44' }]
  ];

  for (let i = 0; i < calls.length; i++) {
    const [name, args] = calls[i];
    const res = await handleRpcMessage({
      jsonrpc: '2.0',
      id: 200 + i,
      method: 'tools/call',
      params: { name, arguments: args }
    }, { dataDir });
    assert.equal(res.result.isError, false, `tool ${name} should succeed`);
  }

  assert.deepEqual(
    captured.filter((c) => c.method !== 'getIssue').map((c) => c.method),
    ['createIssue', 'updateIssue', 'commentIssue', 'getPullDiff', 'commentPull', 'reviewPull']
  );
  assert.equal(captured.find((c) => c.method === 'updateIssue').params.state, 'closed');
  assert.equal(captured.find((c) => c.method === 'reviewPull').params.event, 'comment');
});

test('MCP server exposes all 21 lifecycle tools including failed logs, local merge, and watcher configuration', async (t) => {
  const { baseDir, repoDir } = makeTempGitRepo('https://github.com/agy-daddy/demo.git');
  const dataDir = path.join(baseDir, 'plugin-data');
  fs.mkdirSync(dataDir, { recursive: true });
  const mergeCalls = [];

  t.after(async () => {
    await deactivate();
    fs.rmSync(baseDir, { recursive: true, force: true });
  });

  const host = {
    git: {
      async merge(params) {
        mergeCalls.push(params);
        return { ok: true, merged: true };
      }
    },
    settings: { get: () => ({ maxConcurrency: 2 }), onChange: () => () => {} },
    storage: {
      async writeJson(name, data) { fs.writeFileSync(path.join(dataDir, name), JSON.stringify(data), 'utf8'); },
      async remove(name) { fs.rmSync(path.join(dataDir, name), { force: true }); }
    },
    services: {
      async provide() {},
      async call(_svc, method, args) {
        assert.ok(Array.isArray(args), 'services.call args must be an array');
        const params = args[0] || {};
        if (method === 'getFailedCheckLogs') {
          return { ok: true, value: { ok: true, number: params.number, runId: params.runId || 101, logs: 'AssertionError' } };
        }
        return { ok: true, value: { ok: true } };
      }
    }
  };

  await activate(host, { cliCommand: process.execPath, disableMcpBridge: false });

  assert.equal(TOOLS.length, 21);
  const toolNames = new Set(TOOLS.map((item) => item.name));
  for (const name of ['lifecycle_get_failed_check_logs', 'lifecycle_merge_local', 'lifecycle_configure_watcher']) {
    assert.ok(toolNames.has(name), `TOOLS must expose ${name}`);
  }

  const logsRes = await handleRpcMessage({
    jsonrpc: '2.0',
    id: 301,
    method: 'tools/call',
    params: { name: 'lifecycle_get_failed_check_logs', arguments: { repoPath: repoDir, number: 55, runId: 909, maxLines: 50 } }
  }, { dataDir });
  assert.equal(logsRes.result.isError, false);
  assert.equal(logsRes.result.structuredContent.result.runId, 909);

  const mergeLocalRes = await handleRpcMessage({
    jsonrpc: '2.0',
    id: 302,
    method: 'tools/call',
    params: { name: 'lifecycle_merge_local', arguments: { repoPath: repoDir, sourceBranch: 'feat/local-1', targetBranch: 'main' } }
  }, { dataDir });
  assert.equal(mergeLocalRes.result.isError, false);
  assert.equal(mergeCalls.length, 1);
  assert.equal(mergeCalls[0].sourceBranch, 'feat/local-1');

  const watchRes = await handleRpcMessage({
    jsonrpc: '2.0',
    id: 303,
    method: 'tools/call',
    params: { name: 'lifecycle_configure_watcher', arguments: { repoPath: repoDir, enabled: true, requiredLabel: 'agy:auto', requireConfirmation: true } }
  }, { dataDir });
  assert.equal(watchRes.result.isError, false);
  assert.equal(watchRes.result.structuredContent.result.config.enabled, true);
});

test('bundled /workflow native skill declares valid frontmatter, references real MCP tools, and syncs via native-sync', (t) => {
  const pluginDir = path.resolve(__dirname, '..');
  const manifest = JSON.parse(fs.readFileSync(path.join(pluginDir, 'agy-plugin.json'), 'utf8'));
  const skillPath = path.join(pluginDir, 'native', 'skills', 'workflow', 'SKILL.md');
  assert.equal(fs.existsSync(skillPath), true, 'native/skills/workflow/SKILL.md must exist');

  const skillText = fs.readFileSync(skillPath, 'utf8');
  assert.match(skillText, /^---\r?\n[\s\S]*?\bname:\s*workflow\b[\s\S]*?\bdescription:/);

  const validTools = new Set(TOOLS.map((item) => item.name));
  const referencedTools = Array.from(new Set(skillText.match(/\blifecycle_[a-z0-9_]+\b/g) || []));
  assert.ok(referencedTools.length >= 15, 'SKILL.md should route the lifecycle MCP tools');
  for (const name of referencedTools) {
    assert.ok(validTools.has(name), `SKILL.md referenced unknown MCP tool: ${name}`);
  }

  const declared = extractDeclaredNativeSpec(manifest, pluginDir);
  assert.deepEqual(declared.skills, ['workflow']);
  assert.ok(manifest.permissions.includes('native:install'), 'manifest permissions must include native:install');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-lc-skill-sync-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const syncRes = syncPluginNativeArtifacts(pluginDir, manifest, {
    grantedPermissions: manifest.permissions,
    nativePluginsDir: path.join(tmpDir, 'native-plugins'),
    stateDir: path.join(tmpDir, 'state')
  });
  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.synced, true);
  assert.ok(syncRes.assets.skills.includes('skills/workflow'));
  assert.equal(syncRes.assets.mcp, 'mcp.json');
  const syncedSkill = path.join(syncRes.targetDir, 'skills', 'workflow', 'SKILL.md');
  const syncedMcp = path.join(syncRes.targetDir, 'mcp.json');
  assert.equal(fs.existsSync(syncedSkill), true, 'synced skills/workflow/SKILL.md must exist');
  assert.equal(fs.existsSync(syncedMcp), true, 'synced mcp.json must exist');
});
