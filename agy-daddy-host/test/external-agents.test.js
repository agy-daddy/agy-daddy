'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ExternalAgentManager, buildCombinedPrompt } = require('../src/core/external-agent-manager');
const { assertWorkerIpcAllowed, getCapabilityPolicy } = require('../src/contracts/capability-policy');
const { createMockDocument, createMockElement } = require('../sdk/mock-harness');
const { mountExternalAgentsPanel } = require('../src/renderer/external-agents-ui');
const { createHostRuntime } = require('../src/renderer/host-runtime');

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code !== 'ESRCH';
  }
}

async function waitForExit(pid, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) return true;
    await new Promise((r) => setTimeout(r, 40));
  }
  return !isPidAlive(pid);
}

test('capability policy: agents:adapter is registered and enforced for worker IPC', () => {
  const policy = getCapabilityPolicy('agents:adapter');
  assert.ok(policy);
  assert.equal(policy.trust.T0, 'auto');
  assert.equal(policy.trust.T1, 'warn-auto');
  assert.equal(policy.trust.T2, 'confirm');

  assert.throws(
    () => assertWorkerIpcAllowed('agents:registerAdapter', 'T1', ['dom:read']),
    /PERMISSION_DENIED/
  );
  assert.doesNotThrow(
    () => assertWorkerIpcAllowed('agents:registerAdapter', 'T1', ['agents:adapter'])
  );
});

test('ExternalAgentManager rejects registerAdapter when plugin lacks agents:adapter', () => {
  const mgr = new ExternalAgentManager();
  const deniedAudits = [];
  const scopedDenied = mgr.createScopedApi('community.unauthorized', {
    permissions: ['dom:read'],
    auditFn: (entry) => deniedAudits.push(entry)
  });

  assert.throws(
    () => scopedDenied.registerAdapter({ id: 'mock', sendMessage: async () => ({ ok: true }) }),
    (err) => err && err.code === 'PERMISSION_DENIED'
  );
  assert.equal(deniedAudits.length, 1);
  assert.equal(deniedAudits[0].outcome, 'denied');
  assert.equal(mgr.listAdapters().length, 0);
});

test('ExternalAgentManager mock adapter supports streaming, context handoff, and incremental poll', async () => {
  const mgr = new ExternalAgentManager();
  const scoped = mgr.createScopedApi('community.mock-agent', {
    permissions: ['agents:adapter']
  });

  let receivedPrompt = '';
  let receivedCtxCount = 0;
  scoped.registerAdapter({
    id: 'mock',
    displayName: 'Mock Agent',
    async sendMessage(ctx, input) {
      receivedPrompt = input.fullPrompt;
      receivedCtxCount = (input.contextItems || []).length;
      ctx.emit({ type: 'text', text: 'Hello ' });
      ctx.emit({ type: 'text', text: 'World' });
      return { ok: true };
    }
  });

  const session = await mgr.sendMessage({
    adapterId: 'community.mock-agent:mock',
    prompt: 'Summarize',
    contextItems: [{ id: 'c1', role: 'user', label: 'Turn 1', text: 'Only selected snippet' }]
  });

  assert.equal(session.status, 'completed');
  assert.equal(session.outputText, 'Hello World');
  assert.equal(receivedCtxCount, 1);
  assert.match(receivedPrompt, /Only selected snippet/);
  assert.match(receivedPrompt, /Summarize/);

  const poll0 = mgr.getSession(session.sessionId, { sinceSeq: 0 });
  assert.ok(poll0.events.length >= 3);
  const pollLatest = mgr.getSession(session.sessionId, { sinceSeq: poll0.nextSeq });
  assert.equal(pollLatest.events.length, 0);

  assert.equal(buildCombinedPrompt('Task only', []), 'Task only');
});

test('ExternalAgentManager cancelSession kills child process and leaves no orphan', async () => {
  const mgr = new ExternalAgentManager({ killGraceMs: 100 });
  const scoped = mgr.createScopedApi('community.mock-proc', { permissions: ['agents:adapter'] });

  let spawnedPid = null;
  scoped.registerAdapter({
    id: 'sleeper',
    async sendMessage(ctx) {
      const proc = await ctx.spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {});
      spawnedPid = proc.pid;
      ctx.emit({ type: 'text', text: 'started' });
      await proc.wait();
    }
  });

  const started = await mgr.startSession({ adapterId: 'community.mock-proc:sleeper' });
  const sendPromise = mgr.sendMessage({ sessionId: started.sessionId, prompt: 'run' });

  while (!spawnedPid) {
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.equal(isPidAlive(spawnedPid), true);

  const cancelRes = await mgr.cancelSession(started.sessionId);
  assert.equal(cancelRes.ok, true);
  assert.equal(cancelRes.session.status, 'cancelled');

  await sendPromise;
  const exited = await waitForExit(spawnedPid, 3000);
  assert.equal(exited, true, `Process ${spawnedPid} should have exited after cancel`);
});

test('ExternalAgentManager timeout kills child process and disposeAll cleans up', async () => {
  const mgr = new ExternalAgentManager({ killGraceMs: 100 });
  const scoped = mgr.createScopedApi('community.mock-timeout', { permissions: ['agents:adapter'] });

  let timeoutPid = null;
  scoped.registerAdapter({
    id: 'hang',
    async sendMessage(ctx) {
      const proc = await ctx.spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {});
      timeoutPid = proc.pid;
      await proc.wait();
    }
  });

  const session = await mgr.sendMessage({
    adapterId: 'community.mock-timeout:hang',
    prompt: 'hang',
    timeoutMs: 250
  });
  assert.equal(session.status, 'timed_out');
  assert.ok(timeoutPid);
  assert.equal(await waitForExit(timeoutPid, 3000), true, 'Timed-out process must exit');

  // Verify disposeAll kills any active process
  let orphanPid = null;
  const s2 = await mgr.startSession({ adapterId: 'community.mock-timeout:hang' });
  const p2 = mgr.sendMessage({ sessionId: s2.sessionId, prompt: 'keepalive', timeoutMs: 30000 });
  timeoutPid = null;
  while (!timeoutPid) {
    await new Promise((r) => setTimeout(r, 20));
  }
  orphanPid = timeoutPid;
  assert.equal(isPidAlive(orphanPid), true);
  await mgr.disposeAll();
  await p2;
  assert.equal(await waitForExit(orphanPid, 3000), true, 'disposeAll must kill all processes');
});

test('External Agents UI panel: context defaults to unchecked, streams output, and backfills composer', async () => {
  const doc = createMockDocument();
  const editor = createMockElement('div', doc);
  editor.setAttribute('data-lexical-editor', 'true');
  editor.setAttribute('contenteditable', 'true');
  doc.body.appendChild(editor);

  const turn = createMockElement('div', doc);
  turn.setAttribute('data-testid', 'turn-cards-container');
  const msg1 = createMockElement('div', doc);
  msg1.setAttribute('data-testid', 'agent-response');
  msg1.textContent = 'Antigravity previous response snippet';
  turn.appendChild(msg1);
  doc.body.appendChild(turn);

  const host = createHostRuntime({
    window: { location: { href: 'http://localhost/' }, addEventListener() {}, removeEventListener() {} },
    document: doc,
    enableExternalAgentsPanel: true
  });

  const hostEl = doc.getElementById('agy-daddy-host');
  assert.ok(hostEl, 'Host shadow root should mount');
  const entryBtn = hostEl.shadowRoot.querySelector('[data-agy-slot="right-sidebar-entry:__host__:external-agents"]');
  assert.ok(entryBtn, 'External Agents right-sidebar entry should be rendered');

  // Also test mountExternalAgentsPanel directly with mocked handlers
  const bodyEl = createMockElement('div', doc);
  let sentPayload = null;
  let backfilled = '';
  const cleanup = mountExternalAgentsPanel(bodyEl, {
    doc,
    initialAdapters: [{ id: 'pi', fullId: 'community.pi-agent:pi', displayName: 'Pi Coding Agent' }],
    collectContext: () => [{ id: 'ctx-1', role: 'assistant', label: '助手回复 #1', text: 'Selected snippet' }],
    async sendMessage(payload) {
      sentPayload = payload;
      return {
        ok: true,
        session: {
          sessionId: 'sess-1',
          status: 'completed',
          outputText: 'External agent answer',
          eventSeq: 2
        }
      };
    },
    onBackfillComposer(text) {
      backfilled = text;
      editor.textContent = text;
      return true;
    }
  });

  // Read context -> checkboxes default to unchecked
  const readCtxBtn = bodyEl.querySelector('#agy-ext-agent-read-ctx-btn');
  readCtxBtn.click();
  const cbs = bodyEl.querySelectorAll('[data-ctx-id]');
  assert.equal(cbs.length, 1);
  assert.equal(cbs[0].checked, false, 'Context items must default to unchecked');

  // Check it, enter prompt, send
  cbs[0].checked = true;
  cbs[0].dispatchEvent({ type: 'change' });
  const promptEl = bodyEl.querySelector('#agy-ext-agent-prompt');
  promptEl.value = 'Review this';
  promptEl.dispatchEvent({ type: 'input' });

  await bodyEl.querySelector('#agy-ext-agent-send-btn').click();
  await new Promise((r) => setTimeout(r, 20));

  assert.ok(sentPayload);
  assert.equal(sentPayload.contextItems.length, 1);
  assert.equal(sentPayload.prompt, 'Review this');
  assert.equal(bodyEl.querySelector('#agy-ext-agent-output').textContent, 'External agent answer');

  // Backfill to composer
  bodyEl.querySelector('#agy-ext-agent-backfill-btn').click();
  assert.equal(backfilled, 'External agent answer');
  assert.equal(editor.textContent, 'External agent answer');

  cleanup();
  host.dispose();
});
