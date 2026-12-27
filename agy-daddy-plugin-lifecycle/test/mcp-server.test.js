'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { ApprovalQueue } = require('../../agy-daddy-host/src/core/approval-queue');
const { HostGitService } = require('../../agy-daddy-host/src/core/git-service');
const { activate, deactivate } = require('../src/node');
const { handleRpcMessage, readBridgeInfo } = require('../native/mcp-server');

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
      async call(_svc, method, params) {
        if (method === 'listIssues') {
          return { ok: true, issues: [{ number: 5, title: 'MCP test issue', state: 'open' }] };
        }
        if (method === 'getIssue') {
          return { ok: true, issue: { number: 5, title: 'MCP test issue', body: 'Body', state: 'open' } };
        }
        if (method === 'listPulls') {
          return { ok: true, pulls: [{ number: 12, state: 'open', headRefName: 'feat/issue-5', title: 'PR 12' }] };
        }
        if (method === 'getPullChecks') {
          return { ok: true, checks: [{ name: 'ci', conclusion: 'failure' }] };
        }
        if (method === 'getFailedCheckLogs') {
          return { ok: true, runId: 777, logs: 'ERR: test failed at line 10' };
        }
        if (method === 'listReleases') {
          return { ok: true, releases: [{ tagName: 'v1.2.0', name: 'Release 1.2.0' }] };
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
          return { ok: true, merged: true };
        }
        return { ok: true };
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
      async call(_svc, method, params) {
        captured.push({ method, params });
        if (method === 'getIssue') {
          return { ok: true, issue: { number: 8, title: 'MCP PR body', body: 'Desc', state: 'open' } };
        }
        if (method === 'createPull') {
          return { ok: true, pull: { number: 22, body: params.body } };
        }
        if (method === 'mergePull') {
          return { ok: true, merged: true, mergeMethod: params.mergeMethod };
        }
        return { ok: true };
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
