'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ExternalAgentManager, buildCombinedPrompt, resolveBinaryAvailability } = require('../src/core/external-agent-manager');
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

test('ExternalAgentManager runtimeCheck detects missing/present CLI via PATH and plugin config override', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ext-agent-bin-'));
  const binName = process.platform === 'win32' ? 'fake-agent.cmd' : 'fake-agent';
  const binFile = path.join(tmpDir, binName);
  fs.writeFileSync(binFile, process.platform === 'win32' ? '@echo off\r\n' : '#!/bin/sh\necho ok\n', { mode: 0o755 });

  try {
    let liveConfig = {};
    const mgr = new ExternalAgentManager({
      checkEnv: { PATH: '' },
      getPluginConfig: () => liveConfig
    });
    const scoped = mgr.createScopedApi('community.demo', { permissions: ['agents:adapter'] });
    scoped.registerAdapter({
      id: 'cli',
      displayName: 'Demo CLI',
      runtimeCheck: { command: 'fake-agent', configBinPathKey: 'binPath' },
      installGuide: {
        title: { 'zh-CN': '未检测到 Demo CLI' },
        command: 'npm install -g demo-cli',
        steps: { 'zh-CN': ['打开终端', '执行安装命令'] }
      },
      sendMessage: async () => ({ ok: true })
    });

    // Missing from PATH -> available: false
    const missingList = mgr.listAdapters();
    assert.equal(missingList.length, 1);
    assert.equal(missingList[0].availability.checked, true);
    assert.equal(missingList[0].availability.available, false);
    assert.equal(missingList[0].availability.command, 'fake-agent');
    assert.equal(missingList[0].installGuide.command, 'npm install -g demo-cli');

    // Configured absolute binPath -> available: true
    liveConfig = { binPath: binFile };
    const configuredList = mgr.listAdapters();
    assert.equal(configuredList[0].availability.available, true);
    assert.equal(configuredList[0].availability.resolvedPath, binFile);

    // Direct PATH resolution
    const foundViaPath = resolveBinaryAvailability('fake-agent', {
      env: { PATH: tmpDir, PATHEXT: '.CMD;.EXE' }
    });
    assert.equal(foundViaPath.available, true);
    assert.ok(foundViaPath.resolvedPath);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('External Agents UI panel shows install guide when CLI is missing, copies command, and clears on recheck', async () => {
  const doc = createMockDocument();
  const bodyEl = createMockElement('div', doc);
  let available = false;
  let copiedText = '';
  let fetchCalls = 0;

  const makeAdapter = () => ({
    id: 'demo',
    fullId: 'community.demo:demo',
    displayName: 'Demo CLI Agent',
    availability: {
      checked: true,
      available,
      command: 'demo-cli',
      resolvedPath: available ? '/usr/local/bin/demo-cli' : null
    },
    installGuide: {
      title: { 'zh-CN': '未检测到 demo-cli，请先安装' },
      summary: { 'zh-CN': '请先完成安装后再点击重新检测。' },
      command: 'npm install -g demo-cli',
      steps: {
        'zh-CN': ['打开终端', '粘贴并执行安装命令', '运行 demo-cli --version 验证']
      }
    }
  });

  const cleanup = mountExternalAgentsPanel(bodyEl, {
    doc,
    initialAdapters: [makeAdapter()],
    async fetchState() {
      fetchCalls += 1;
      return { ok: true, adapters: [makeAdapter()], sessions: [] };
    },
    async copyText(text) {
      copiedText = text;
      return true;
    }
  });

  // Initially missing -> install guide and warn badge are shown
  const badge = bodyEl.querySelector('#agy-ext-agent-availability-badge');
  assert.ok(badge);
  assert.equal(badge.getAttribute('data-tone'), 'warn');
  assert.match(badge.textContent, /未检测到 CLI/);

  const guide = bodyEl.querySelector('#agy-ext-agent-install-guide');
  assert.ok(guide, 'Install guide card must render when CLI is missing');
  assert.equal(bodyEl.querySelector('#agy-ext-agent-install-cmd').textContent, 'npm install -g demo-cli');
  assert.equal(bodyEl.querySelectorAll('#agy-ext-agent-install-steps li').length, 3);

  // Click copy button
  bodyEl.querySelector('#agy-ext-agent-copy-cmd-btn').click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(copiedText, 'npm install -g demo-cli');
  assert.match(bodyEl.querySelector('#agy-ext-agent-copy-notice').textContent, /已复制安装命令/);

  // Simulate user installing CLI and clicking recheck
  available = true;
  bodyEl.querySelector('#agy-ext-agent-recheck-btn').click();
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(fetchCalls, 1);
  assert.equal(bodyEl.querySelector('#agy-ext-agent-install-guide'), null, 'Install guide must disappear once CLI is ready');
  const okBadge = bodyEl.querySelector('#agy-ext-agent-availability-badge');
  assert.equal(okBadge.getAttribute('data-tone'), 'ok');
  assert.match(okBadge.textContent, /已就绪/);

  cleanup();
});

test('resolveBinaryAvailability expands ~, reports failure reasons, and probes nvm/volta/npm-global when PATH is empty', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ext-home-'));
  const nvmBinDir = path.join(tmpHome, '.nvm', 'versions', 'node', 'v22.12.0', 'bin');
  const voltaBinDir = path.join(tmpHome, '.volta', 'bin');
  fs.mkdirSync(nvmBinDir, { recursive: true });
  fs.mkdirSync(voltaBinDir, { recursive: true });

  const binName = process.platform === 'win32' ? 'pi.cmd' : 'pi';
  const nvmPi = path.join(nvmBinDir, binName);
  fs.writeFileSync(nvmPi, process.platform === 'win32' ? '@echo off\r\n' : '#!/bin/sh\necho 1.0.0\n', { mode: 0o755 });

  const nonExecFile = path.join(tmpHome, 'not-exec-pi');
  fs.writeFileSync(nonExecFile, '#!/bin/sh\necho no\n', { mode: 0o644 });

  try {
    if (process.platform !== 'win32') {
      // Bare command with empty PATH finds ~/.nvm/versions/node/*/bin/pi
      const foundNvm = resolveBinaryAvailability('pi', {
        platform: 'darwin',
        env: { PATH: '' },
        homeDir: tmpHome
      });
      assert.equal(foundNvm.available, true);
      assert.equal(foundNvm.resolvedPath, nvmPi);
      assert.equal(foundNvm.source, 'nvm');

      // ~ expansion works for configured binPath
      const tildeFound = resolveBinaryAvailability('~/.nvm/versions/node/v22.12.0/bin/pi', {
        platform: 'darwin',
        env: { PATH: '' },
        homeDir: tmpHome
      });
      assert.equal(tildeFound.available, true);
      assert.equal(tildeFound.resolvedPath, nvmPi);
      assert.equal(tildeFound.source, 'configured');

      // Explicit path failure reasons
      const missingPath = resolveBinaryAvailability('~/does-not-exist/pi', {
        platform: 'darwin',
        env: { PATH: '' },
        homeDir: tmpHome
      });
      assert.equal(missingPath.available, false);
      assert.equal(missingPath.reason, 'not_found');

      const dirPath = resolveBinaryAvailability(nvmBinDir, {
        platform: 'darwin',
        env: { PATH: '' },
        homeDir: tmpHome
      });
      assert.equal(dirPath.available, false);
      assert.equal(dirPath.reason, 'not_a_file');

      const noExec = resolveBinaryAvailability(nonExecFile, {
        platform: 'darwin',
        env: { PATH: '' },
        homeDir: tmpHome
      });
      assert.equal(noExec.available, false);
      assert.equal(noExec.reason, 'not_executable');
    }
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('ExternalAgentManager spawnForSession resolves bare command from common dirs and gates probeRuntime/browseExecutable', async () => {
  assert.throws(() => assertWorkerIpcAllowed('agents:probeRuntime', 'T1', ['dom:read']), /PERMISSION_DENIED/);
  assert.throws(() => assertWorkerIpcAllowed('agents:browseExecutable', 'T1', ['dom:read']), /PERMISSION_DENIED/);
  assert.doesNotThrow(() => assertWorkerIpcAllowed('agents:probeRuntime', 'T1', ['agents:adapter']));
  assert.doesNotThrow(() => assertWorkerIpcAllowed('agents:browseExecutable', 'T1', ['agents:adapter']));

  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ext-spawn-'));
  const nvmBinDir = path.join(tmpHome, '.nvm', 'versions', 'node', 'v22.12.0', 'bin');
  fs.mkdirSync(nvmBinDir, { recursive: true });
  const fakeCmdName = process.platform === 'win32' ? 'fake-pi-cli.cmd' : 'fake-pi-cli';
  const fakeCmdPath = path.join(nvmBinDir, fakeCmdName);
  fs.writeFileSync(
    fakeCmdPath,
    process.platform === 'win32' ? '@echo off\r\necho spawned-ok\r\n' : '#!/bin/sh\necho spawned-ok\n',
    { mode: 0o755 }
  );

  try {
    const mgr = new ExternalAgentManager({
      checkEnv: { PATH: '' },
      checkHomeDir: tmpHome,
      browseExecutable: async () => ({ ok: true, cancelled: false, path: fakeCmdPath })
    });

    const denied = mgr.createScopedApi('community.no-perm', { permissions: ['dom:read'] });
    assert.throws(() => denied.probeRuntime({ command: 'fake-pi-cli' }), /PERMISSION_DENIED/);
    await assert.rejects(() => denied.browseExecutable({}), /PERMISSION_DENIED/);

    const scoped = mgr.createScopedApi('community.pi-agent', { permissions: ['agents:adapter'] });
    if (process.platform !== 'win32') {
      const probe = scoped.probeRuntime({ command: 'fake-pi-cli', includeVersion: false });
      assert.equal(probe.found, true);
      assert.equal(probe.resolvedPath, fakeCmdPath);

      const browse = await scoped.browseExecutable({});
      assert.equal(browse.ok, true);
      assert.equal(browse.path, fakeCmdPath);

      scoped.registerAdapter({
        id: 'fake-pi',
        async sendMessage(ctx) {
          const proc = await ctx.spawn('fake-pi-cli', [], {});
          let out = '';
          const p = await mgr.spawnForSession('community.pi-agent', ctx.sessionId, {
            command: 'fake-pi-cli',
            onStdout: (chunk) => { out += chunk; }
          });
          await proc.wait();
          await p.wait();
          return { ok: true, outputText: out.trim() };
        }
      });

      const session = await mgr.sendMessage({
        adapterId: 'community.pi-agent:fake-pi',
        prompt: 'hello'
      });
      assert.equal(session.status, 'completed');
      assert.match(session.outputText, /spawned-ok/);
    }
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('External Agents UI panel supports in-panel binPath save, browse, and clear to auto-detect', async () => {
  const doc = createMockDocument();
  const bodyEl = createMockElement('div', doc);
  let configuredBinPath = '';
  let available = false;

  const makeAdapter = () => ({
    id: 'pi',
    fullId: 'community.pi-agent:pi',
    pluginId: 'community.pi-agent',
    displayName: 'Pi Coding Agent',
    availability: {
      checked: true,
      available,
      command: configuredBinPath || 'pi',
      resolvedPath: available ? (configuredBinPath || '/opt/homebrew/bin/pi') : null,
      configBinPathKey: 'binPath',
      configuredBinPath
    },
    installGuide: {
      title: { 'zh-CN': '未检测到 pi CLI，请先安装' },
      command: 'npm install -g @mariozechner/pi-coding-agent'
    }
  });

  const cleanup = mountExternalAgentsPanel(bodyEl, {
    doc,
    initialAdapters: [makeAdapter()],
    async fetchState() {
      return { ok: true, adapters: [makeAdapter()], sessions: [] };
    },
    async browseExecutable() {
      return { ok: true, cancelled: false, path: '/custom/bin/pi' };
    },
    async saveBinPath(_adapter, nextPath) {
      configuredBinPath = nextPath;
      available = nextPath === '/custom/bin/pi';
      return { ok: true };
    }
  });

  // Missing state renders manual binPath input + browse + save buttons inside install guide
  const input = bodyEl.querySelector('#agy-ext-agent-binpath-input');
  assert.ok(input, 'In-panel binPath input should render when unavailable');
  assert.ok(bodyEl.querySelector('#agy-ext-agent-browse-btn'), 'In-panel browse button should render');
  assert.ok(bodyEl.querySelector('#agy-ext-agent-save-binpath-btn'), 'In-panel save button should render');

  // Click browse -> saves /custom/bin/pi and transitions to Ready
  await bodyEl.querySelector('#agy-ext-agent-browse-btn').click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(configuredBinPath, '/custom/bin/pi');
  assert.equal(bodyEl.querySelector('#agy-ext-agent-install-guide'), null);
  assert.match(bodyEl.querySelector('#agy-ext-agent-resolved-path').textContent, /\/custom\/bin\/pi/);

  // Expand edit path and clear to restore auto-detection
  bodyEl.querySelector('#agy-ext-agent-edit-binpath-btn').click();
  await bodyEl.querySelector('#agy-ext-agent-clear-binpath-btn').click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(configuredBinPath, '');
  assert.ok(bodyEl.querySelector('#agy-ext-agent-install-guide'));

  cleanup();
});
