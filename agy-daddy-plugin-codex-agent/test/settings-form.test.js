'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createMockDocument } = require('../../agy-daddy-host/sdk/mock-harness');
const { createHostRuntime } = require('../../agy-daddy-host/src/renderer/host-runtime');
const { activate, formatProbeResult } = require('../src/node');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const MANIFEST = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'agy-plugin.json'), 'utf8'));
const SCHEMA = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'settings.schema.json'), 'utf8'));
const ANCHORS = JSON.parse(fs.readFileSync(path.resolve(PLUGIN_ROOT, '..', 'agy-daddy-host', 'data', 'anchors.json'), 'utf8'));

test('Host generic settings form renders community.codex-agent schema, triggers runOnOpen probe, browse, and persists overrides', async () => {
  const doc = createMockDocument();
  const currentSettings = {
    binPath: '',
    runtimeTarget: 'auto',
    wslDistro: '',
    model: '',
    reasoningEffort: '',
    profile: '',
    timeoutMs: 120000,
    extraArgs: ''
  };

  let probeMode = 'ready';
  const registeredCommands = new Map();
  const pluginHandle = activate({
    agents: {
      registerAdapter() {
        return { dispose() {} };
      },
      browseExecutable: async () => ({ ok: true, cancelled: false, path: '/opt/homebrew/bin/codex' }),
      listWslDistros: () => ({ ok: true, distros: ['Ubuntu-24.04'] })
    },
    commands: {
      register(name, fn) {
        registeredCommands.set(name, fn);
        return () => registeredCommands.delete(name);
      }
    }
  });

  const commandCalls = [];
  const fetchFn = async (url, init = {}) => {
    const parsed = new URL(url);
    const body = init.body ? JSON.parse(init.body) : {};
    let data = { ok: true };
    if (parsed.pathname === '/host/plugins') {
      data = { ok: true, plugins: [], catalog: [] };
    } else if (parsed.pathname === '/host/settings') {
      Object.assign(currentSettings, body.values || {});
      data = { ok: true, values: { ...currentSettings }, changedKeys: Object.keys(body.values || {}) };
    } else if (parsed.pathname === '/host/commands/run') {
      commandCalls.push(body.commandId);
      if (body.commandId === 'codex-agent.probeBinPath') {
        if (probeMode === 'ready') {
          data = {
            ok: true,
            result: formatProbeResult(
              { found: true, resolvedPath: '/opt/homebrew/bin/codex', version: 'codex-cli 0.174.0', target: 'native', wsl: false },
              {
                authenticated: true,
                authMethod: 'chatgpt',
                warnings: [
                  {
                    code: 'chatgpt_and_api_key_conflict',
                    message: {
                      'zh-CN': '检测到同时存在 ChatGPT 订阅登录态与 OPENAI_API_KEY/CODEX_API_KEY 环境变量，Codex 可能优先使用环境变量 API Key，请确认计费方式。',
                      en: 'Both ChatGPT login and OPENAI_API_KEY/CODEX_API_KEY env var are present.'
                    }
                  }
                ]
              }
            )
          };
        } else {
          data = {
            ok: true,
            result: formatProbeResult({ found: false, reason: 'command_not_found' }, null, body.args?.[0]?.values?.binPath || '')
          };
        }
      } else if (registeredCommands.has(body.commandId)) {
        const res = await registeredCommands.get(body.commandId)(...(body.args || []));
        data = { ok: true, result: res };
      }
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return data;
      }
    };
  };

  const host = createHostRuntime({
    document: doc,
    window: { location: { href: 'https://127.0.0.1:51410/' } },
    fetch: fetchFn,
    bridgePort: 19996,
    hostToken: 'test-token',
    anchorsRegistry: ANCHORS,
    pluginMeta: {
      [MANIFEST.id]: {
        id: MANIFEST.id,
        displayName: MANIFEST.displayName,
        description: MANIFEST.description,
        version: MANIFEST.version,
        trustLevel: 'T1',
        world: MANIFEST.world,
        permissions: MANIFEST.permissions,
        enabled: true,
        active: true,
        settingsSchema: SCHEMA,
        settingsValues: { ...currentSettings }
      }
    }
  });

  try {
    await host.openSettings({ tab: 'plugins', pluginId: MANIFEST.id });
    await new Promise((r) => setTimeout(r, 40));
    const shadow = doc.getElementById('agy-daddy-host').shadowRoot;

    // 1. All 8 declared fields render and NO global YOLO field exists
    for (const key of ['binPath', 'runtimeTarget', 'wslDistro', 'model', 'reasoningEffort', 'profile', 'timeoutMs', 'extraArgs']) {
      assert.ok(shadow.querySelector(`[data-setting-key="${key}"]`), `missing setting control for ${key}`);
    }
    assert.equal(shadow.querySelector('[data-setting-key="yolo"]'), null);
    assert.equal(shadow.querySelector('[data-setting-key="bypassPermissions"]'), null);

    // 2. runOnOpen triggers codex-agent.probeBinPath and displays ready status + auth conflict note
    assert.ok(commandCalls.includes('codex-agent.probeBinPath'));
    const okStatus = shadow.querySelector('[data-field-probe-status="ok"]');
    assert.ok(okStatus, 'expected ready probe status element');
    assert.match(okStatus.textContent, /\/opt\/homebrew\/bin\/codex/);
    assert.match(okStatus.textContent, /认证已就绪（chatgpt）/);
    assert.match(okStatus.textContent, /ChatGPT 订阅登录态/);

    // 3. Re-check button reflects missing binary error state
    probeMode = 'missing';
    const probeBtn = shadow.querySelector('[data-field-probe="binPath"]');
    assert.ok(probeBtn, 'missing re-check button');
    probeBtn.click();
    await new Promise((r) => setTimeout(r, 40));
    const errStatus = shadow.querySelector('[data-field-probe-status="error"]');
    assert.ok(errStatus, 'expected error probe status when codex is missing');
    assert.match(errStatus.textContent, /未检测到 codex CLI/);

    // 4. Browse button invokes real registered codex-agent.browseBinPath command and persists path
    probeMode = 'ready';
    const browseBtn = shadow.querySelector('[data-field-browse="binPath"]');
    assert.ok(browseBtn, 'missing browse button');
    browseBtn.click();
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(commandCalls.includes('codex-agent.browseBinPath'));
    assert.equal(host.getPluginSettings(MANIFEST.id).binPath, '/opt/homebrew/bin/codex');

    // 5. Updating optional model / reasoningEffort / profile persists cleanly
    const modelInput = shadow.querySelector('[data-setting-key="model"]');
    modelInput.value = 'gpt-5.3-codex';
    modelInput.dispatchEvent({ type: 'change', target: modelInput });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(host.getPluginSettings(MANIFEST.id).model, 'gpt-5.3-codex');
  } finally {
    pluginHandle.dispose();
    await host.dispose();
  }
});
