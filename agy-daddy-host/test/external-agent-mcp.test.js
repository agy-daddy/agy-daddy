'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { ExternalAgentManager } = require('../src/core/external-agent-manager');
const {
  BRIDGE_FILENAME,
  READ_ONLY_PROMPT_PREFIX,
  TOOLS,
  resolveBridgeTimeoutMs,
  readBridgeInfo,
  startAgentsMcpBridge,
  handleRpcMessage
} = require('../src/core/external-agent-mcp-server');
const { syncHostAgentsMcp } = require('../src/core/native-sync');

function postRaw(port, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const raw = JSON.stringify(body);
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: '/mcp',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(raw, 'utf8'),
        ...headers
      }
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode,
          body: JSON.parse(Buffer.concat(chunks).toString('utf8'))
        });
      });
    });
    req.on('error', reject);
    req.end(raw);
  });
}

test('external-agent MCP server exposes 4 safe tools without bypassPermissions', async () => {
  const initRes = await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'initialize' });
  assert.equal(initRes.result.serverInfo.name, 'agy-daddy-agents-mcp');

  const listRes = await handleRpcMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const names = listRes.result.tools.map((t) => t.name);
  assert.deepEqual(names, [
    'external_agent_list_adapters',
    'external_agent_run',
    'external_agent_get_handoff',
    'external_agent_cancel'
  ]);
  for (const tool of TOOLS) {
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.equal('bypassPermissions' in (tool.inputSchema.properties || {}), false);
    assert.equal('allowMainWorkspace' in (tool.inputSchema.properties || {}), false);
  }
});

test('external-agent MCP bridge supports list, read-only run with handoffReport, get_handoff, cancel, token auth, and cleanup', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-agents-mcp-'));
  const wtDir = path.join(tmpDir, 'wt');
  fs.mkdirSync(wtDir, { recursive: true });

  const manager = new ExternalAgentManager({ stateDir: tmpDir, defaultCwd: wtDir });
  let capturedPrompt = '';
  let capturedGrant = null;
  let cancelCalled = 0;

  manager.registerPluginAdapter('community.codex-agent', {
    id: 'codex',
    displayName: 'OpenAI Codex',
    capabilities: { streaming: true, cancel: true, acp: true, handoff: true },
    async sendMessage(ctx, input) {
      capturedPrompt = input.prompt;
      capturedGrant = ctx.sessionGrant;
      if (input.prompt.includes('HOLD_FOR_CANCEL')) {
        await new Promise((resolve) => {
          const timer = setInterval(() => {
            if (ctx.signal.aborted) {
              clearInterval(timer);
              resolve();
            }
          }, 10);
        });
        return { ok: false, error: 'cancelled' };
      }
      return {
        ok: true,
        outputText: 'Review finished: 0 blocking issues',
        handoffReport: {
          status: 'completed',
          summary: 'Clean diff, no blocking issues found',
          verification: ['checked tests'],
          remainingRisks: []
        }
      };
    },
    async cancelSession() {
      cancelCalled += 1;
    }
  });

  const bridge = await startAgentsMcpBridge({ manager, stateDir: tmpDir });
  t.after(async () => {
    await bridge.close();
    await manager.disposeAll();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // 1. Bridge file exists with restricted permissions
  const info = readBridgeInfo(tmpDir);
  assert.ok(info && info.port === bridge.port && info.token === bridge.token);

  // 2. Rejects invalid token with 403
  const badAuth = await postRaw(bridge.port, { action: 'external_agent_list_adapters' }, { 'X-Agy-Agents-Token': 'wrong-token' });
  assert.equal(badAuth.statusCode, 403);
  assert.equal(badAuth.body.errorCode, 'FORBIDDEN');

  // 3. Lists adapters
  const listAdapters = await handleRpcMessage({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'external_agent_list_adapters', arguments: {} }
  }, { stateDir: tmpDir });
  assert.equal(listAdapters.result.structuredContent.ok, true);
  assert.equal(listAdapters.result.structuredContent.result.adapters[0].id, 'codex');

  // 4. Rejects bypassPermissions and unknown params
  const bypassRes = await handleRpcMessage({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: {
      name: 'external_agent_run',
      arguments: { adapterId: 'codex', prompt: 'hi', bypassPermissions: true }
    }
  }, { stateDir: tmpDir });
  assert.equal(bypassRes.result.isError, true);
  assert.equal(bypassRes.result.structuredContent.errorCode, 'FORBIDDEN_PARAM');

  const unknownRes = await handleRpcMessage({
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: {
      name: 'external_agent_run',
      arguments: { adapterId: 'codex', prompt: 'hi', extraBogus: 1 }
    }
  }, { stateDir: tmpDir });
  assert.equal(unknownRes.result.isError, true);
  assert.equal(unknownRes.result.structuredContent.errorCode, 'UNKNOWN_PARAM');

  // 5. Read-only run returns outputText + structured handoff without elevating grants
  const runRes = await handleRpcMessage({
    jsonrpc: '2.0',
    id: 6,
    method: 'tools/call',
    params: {
      name: 'external_agent_run',
      arguments: {
        adapterId: 'codex',
        prompt: 'Review changes against main',
        worktreePath: wtDir,
        readOnly: true,
        timeoutMs: 10_000
      }
    }
  }, { stateDir: tmpDir });
  assert.equal(runRes.result.isError, false);
  const runData = runRes.result.structuredContent.result;
  assert.equal(runData.ok, true);
  assert.equal(runData.status, 'completed');
  assert.match(runData.outputText, /0 blocking issues/);
  assert.equal(runData.handoff.summary, 'Clean diff, no blocking issues found');
  assert.ok(capturedPrompt.startsWith(READ_ONLY_PROMPT_PREFIX));
  assert.equal(capturedGrant, null);

  // 6. Get handoff by sessionId and by worktreePath
  const bySid = await handleRpcMessage({
    jsonrpc: '2.0',
    id: 7,
    method: 'tools/call',
    params: { name: 'external_agent_get_handoff', arguments: { sessionId: runData.sessionId } }
  }, { stateDir: tmpDir });
  assert.equal(bySid.result.structuredContent.result.handoff.summary, 'Clean diff, no blocking issues found');

  const byWt = await handleRpcMessage({
    jsonrpc: '2.0',
    id: 8,
    method: 'tools/call',
    params: { name: 'external_agent_get_handoff', arguments: { worktreePath: wtDir, limit: 5 } }
  }, { stateDir: tmpDir });
  assert.equal(byWt.result.structuredContent.result.handoffs.length, 1);

  // 7. Cancel running session & verify failed run surfaces isError=true
  const started = await manager.startSession({ adapterId: 'codex', cwd: wtDir });
  const runningPromise = manager.sendMessage({ sessionId: started.sessionId, prompt: 'HOLD_FOR_CANCEL' });
  await new Promise((r) => setTimeout(r, 30));
  const cancelRes = await handleRpcMessage({
    jsonrpc: '2.0',
    id: 9,
    method: 'tools/call',
    params: { name: 'external_agent_cancel', arguments: { sessionId: started.sessionId } }
  }, { stateDir: tmpDir });
  assert.equal(cancelRes.result.structuredContent.ok, true);
  assert.equal(cancelRes.result.structuredContent.result.ok, true);
  await runningPromise;
  assert.ok(cancelCalled >= 1);

  // 7b. Reject elevated ACP mode and non-read-only mode when readOnly=true
  const elevatedModeRes = await handleRpcMessage({
    jsonrpc: '2.0',
    id: 91,
    method: 'tools/call',
    params: { name: 'external_agent_run', arguments: { adapterId: 'codex', prompt: 'hi', mode: 'agent-full-access' } }
  }, { stateDir: tmpDir });
  assert.equal(elevatedModeRes.result.isError, true);
  assert.equal(elevatedModeRes.result.structuredContent.errorCode, 'FORBIDDEN_MODE');

  const writeModeOnReadOnly = await handleRpcMessage({
    jsonrpc: '2.0',
    id: 92,
    method: 'tools/call',
    params: { name: 'external_agent_run', arguments: { adapterId: 'codex', prompt: 'hi', readOnly: true, mode: 'workspace-write' } }
  }, { stateDir: tmpDir });
  assert.equal(writeModeOnReadOnly.result.isError, true);
  assert.equal(writeModeOnReadOnly.result.structuredContent.errorCode, 'FORBIDDEN_MODE');

  const configModeBypass = await handleRpcMessage({
    jsonrpc: '2.0',
    id: 921,
    method: 'tools/call',
    params: { name: 'external_agent_run', arguments: { adapterId: 'codex', prompt: 'hi', readOnly: true, configOptions: { mode: 'bypassPermissions' } } }
  }, { stateDir: tmpDir });
  assert.equal(configModeBypass.result.isError, true);
  assert.equal(configModeBypass.result.structuredContent.errorCode, 'FORBIDDEN_CONFIG_OPTION');

  // 7c. Failed run result propagates isError=true
  manager.registerPluginAdapter('community.codex-agent', {
    id: 'failing',
    displayName: 'Failing Mock',
    async sendMessage() {
      return { ok: false, error: 'boom' };
    }
  });
  const failRunRes = await handleRpcMessage({
    jsonrpc: '2.0',
    id: 93,
    method: 'tools/call',
    params: { name: 'external_agent_run', arguments: { adapterId: 'failing', prompt: 'trigger fail' } }
  }, { stateDir: tmpDir });
  assert.equal(failRunRes.result.isError, true);
  assert.equal(failRunRes.result.structuredContent.result.ok, false);

  // 7d. get_handoff falls back to persisted handoff history when live session is absent
  const persistedMgr = new ExternalAgentManager({ stateDir: tmpDir, defaultCwd: wtDir });
  const persistedBridge = await startAgentsMcpBridge({ manager: persistedMgr, stateDir: path.join(tmpDir, 'restarted') });
  t.after(async () => {
    await persistedBridge.close();
    await persistedMgr.disposeAll();
  });
  const fallbackRes = await handleRpcMessage({
    jsonrpc: '2.0',
    id: 94,
    method: 'tools/call',
    params: { name: 'external_agent_get_handoff', arguments: { sessionId: runData.sessionId } }
  }, { stateDir: path.join(tmpDir, 'restarted') });
  assert.equal(fallbackRes.result.isError, false);
  assert.equal(fallbackRes.result.structuredContent.result.handoff.summary, 'Clean diff, no blocking issues found');

  // 8. Timeout helper defaults to 300s + 15s padding and pads explicit timeoutMs
  assert.equal(resolveBridgeTimeoutMs('external_agent_run', {}), 315_000);
  assert.equal(resolveBridgeTimeoutMs('external_agent_run', { timeoutMs: 60_000 }), 75_000);

  // 9. Bridge close removes agents-mcp-bridge.json cleanly
  await bridge.close();
  assert.equal(fs.existsSync(path.join(tmpDir, BRIDGE_FILENAME)), false);

  const missingRes = await handleRpcMessage({
    jsonrpc: '2.0',
    id: 10,
    method: 'tools/call',
    params: { name: 'external_agent_list_adapters', arguments: {} }
  }, { stateDir: tmpDir });
  assert.equal(missingRes.result.isError, true);
  assert.equal(missingRes.result.structuredContent.errorCode, 'AGENTS_BRIDGE_NOT_RUNNING');
});

test('syncHostAgentsMcp writes mcp.json, mcp_config.json, and plugin.json with AGY_DADDY_STATE_DIR', (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-agents-sync-'));
  const nativeDir = path.join(tmpDir, 'native-plugins');
  const stateDir = path.join(tmpDir, 'state');
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const res = syncHostAgentsMcp({ nativePluginsDir: nativeDir, stateDir });
  assert.equal(res.ok, true);
  assert.equal(res.synced, true);

  const mcpCfg = JSON.parse(fs.readFileSync(path.join(res.targetDir, 'mcp.json'), 'utf8'));
  const srv = mcpCfg.mcpServers['agy-daddy-agents'];
  assert.ok(srv);
  assert.ok(path.isAbsolute(srv.args[0]));
  assert.ok(srv.args[0].endsWith('external-agent-mcp-server.js'));
  assert.equal(srv.env.AGY_DADDY_STATE_DIR, stateDir);

  const meta = JSON.parse(fs.readFileSync(path.join(res.targetDir, 'plugin.json'), 'utf8'));
  assert.equal(meta.managedBy, 'agy-daddy');
  assert.equal(meta.sourcePluginId, 'host.agents');

  const electronRes = syncHostAgentsMcp({ nativePluginsDir: nativeDir, stateDir, electronRunAsNode: true });
  const electronCfg = JSON.parse(fs.readFileSync(path.join(electronRes.targetDir, 'mcp.json'), 'utf8'));
  assert.equal(electronCfg.mcpServers['agy-daddy-agents'].env.ELECTRON_RUN_AS_NODE, '1');
});
