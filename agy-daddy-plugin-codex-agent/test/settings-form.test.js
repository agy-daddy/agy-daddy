'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const { createMockDocument } = require('../../agy-daddy-host/sdk/mock-harness');
const { createHostRuntime } = require('../../agy-daddy-host/src/renderer/host-runtime');
const { activate, formatProbeResult } = require('../src/node');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const MANIFEST = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'agy-plugin.json'), 'utf8'));
const SCHEMA = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'settings.schema.json'), 'utf8'));
const ANCHORS = JSON.parse(fs.readFileSync(path.resolve(PLUGIN_ROOT, '..', 'agy-daddy-host', 'data', 'anchors.json'), 'utf8'));
const HOST_RENDERER_DIST = path.resolve(PLUGIN_ROOT, '..', 'agy-daddy-host', 'dist', 'host-renderer.js');

function loadPlaywright() {
  const mods = ['playwright', 'playwright-core'];
  for (const mod of mods) {
    try { return require(mod); } catch {}
  }
  const execDir = path.dirname(process.execPath);
  const candidateRoots = [
    path.resolve(execDir, '../lib/node_modules'),
    path.join(execDir, 'node_modules')
  ];
  try {
    const cleanEnv = { ...process.env };
    delete cleanEnv.npm_config_prefix;
    delete cleanEnv.NPM_CONFIG_PREFIX;
    const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const globalRoot = execFileSync(npmBin, ['root', '-g'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: cleanEnv
    }).trim();
    if (globalRoot) candidateRoots.push(globalRoot);
  } catch {}
  for (const root of candidateRoots) {
    for (const mod of mods) {
      const cand = path.join(root, mod);
      if (fs.existsSync(cand)) return require(cand);
    }
  }
  return null;
}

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

    // 1. Primary fields render immediately; advanced fields collapse under #agy-plugin-advanced-toggle; NO global YOLO field exists
    for (const key of ['binPath', 'model', 'reasoningEffort']) {
      assert.ok(shadow.querySelector(`[data-setting-key="${key}"]`), `missing primary setting control for ${key}`);
    }
    assert.equal(shadow.querySelector('[data-setting-key="profile"]'), null);
    const advToggle = shadow.querySelector('#agy-plugin-advanced-toggle');
    assert.ok(advToggle, 'expected advanced disclosure toggle');
    advToggle.click();
    assert.ok(shadow.querySelector('[data-setting-key="profile"]'), 'missing advanced setting control for profile');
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

test('Playwright geometry: compiled dist/host-renderer.js renders community.codex-agent settings across themes and viewports', async (t) => {
  const pw = loadPlaywright();
  if (!pw) {
    t.skip('Playwright not installed in environment');
    return;
  }
  if (!fs.existsSync(HOST_RENDERER_DIST)) {
    t.skip('agy-daddy-host/dist/host-renderer.js not built');
    return;
  }

  const hostRendererJs = fs.readFileSync(HOST_RENDERER_DIST, 'utf8');
  const readyProbeResult = formatProbeResult(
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
  );
  const missingProbeResult = formatProbeResult({ found: false, reason: 'command_not_found' }, null, '');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-settings-pw-'));
  const htmlPath = path.join(tmpDir, 'preview.html');
  const screenshotDir = process.env.AGY_CODEX_SCREENSHOT_DIR
    ? path.resolve(process.env.AGY_CODEX_SCREENSHOT_DIR)
    : '';
  if (screenshotDir) {
    fs.mkdirSync(screenshotDir, { recursive: true });
  }

  const html = `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8" /><title>Codex Settings Geometry Test</title>
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; }
  body[data-theme="dark"] { background: #141416; color: #f4f4f5; }
  body[data-theme="light"] { background: #f5f5f7; color: #18181b; }
</style>
</head>
<body>
<script>
(function () {
  const qs = new URLSearchParams(window.location.search);
  const theme = qs.get('theme') === 'light' ? 'light' : 'dark';
  const probeState = qs.get('state') === 'missing' ? 'missing' : 'ready';
  const scrollField = qs.get('scroll') || 'binPath';
  document.body.setAttribute('data-theme', theme);
  document.documentElement.classList.toggle('dark', theme === 'dark');
  const MANIFEST = ${JSON.stringify(MANIFEST)};
  const SCHEMA = ${JSON.stringify(SCHEMA)};
  const READY = ${JSON.stringify(readyProbeResult)};
  const MISSING = ${JSON.stringify(missingProbeResult)};
  const currentSettings = { binPath: '', runtimeTarget: 'auto', wslDistro: '', model: '', reasoningEffort: '', profile: '', timeoutMs: 120000, extraArgs: '' };
  window.fetch = async (url, init = {}) => {
    const parsed = new URL(String(url));
    const body = init.body ? JSON.parse(init.body) : {};
    let data = { ok: true };
    if (parsed.pathname === '/host/plugins') data = { ok: true, plugins: [], catalog: [] };
    else if (parsed.pathname === '/host/settings') {
      Object.assign(currentSettings, body.values || {});
      data = { ok: true, values: { ...currentSettings }, changedKeys: Object.keys(body.values || {}) };
    } else if (parsed.pathname === '/host/commands/run') {
      if (body.commandId === 'codex-agent.probeBinPath') data = { ok: true, result: probeState === 'missing' ? MISSING : READY };
      else if (body.commandId === 'codex-agent.listWslDistros') data = { ok: true, result: [] };
    }
    return new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  window.__AGY_DADDY_BOOT_OPTIONS__ = {
    bridgePort: 19998,
    hostToken: 'pw-token',
    anchorsRegistry: { schemaVersion: 1, anchors: {} },
    hostSettings: { themeMode: theme, injectNativeSettings: false },
    pluginMeta: {
      [MANIFEST.id]: {
        id: MANIFEST.id,
        displayName: MANIFEST.displayName,
        description: MANIFEST.description,
        version: MANIFEST.version,
        trustLevel: 'T1',
        tier: 'T1',
        world: MANIFEST.world,
        permissions: MANIFEST.permissions,
        enabled: true,
        active: true,
        permissionReport: { trustLevel: 'T1', trustTier: 'T1', isolation: { isolated: true, running: true } },
        settingsSchema: SCHEMA,
        settingsValues: { ...currentSettings }
      }
    }
  };
  window.addEventListener('DOMContentLoaded', async () => {
    if (!window.__AGYDaddyHost) return;
    await window.__AGYDaddyHost.openSettings({ tab: 'plugins', pluginId: MANIFEST.id });
    setTimeout(() => {
      const sr = document.getElementById('agy-daddy-host')?.shadowRoot;
      const sc = sr?.querySelector('.ag-sv-scroll');
      const el = sr?.querySelector('[data-setting-key="' + scrollField + '"]');
      if (sc && el) {
        const scRect = sc.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        sc.scrollTop = Math.max(0, sc.scrollTop + (r.top - scRect.top) - 88);
      }
    }, 180);
  });
})();
</script>
<script>${hostRendererJs.replace(/<\/script>/gi, '<\\/script>')}</script>
</body></html>`;
  fs.writeFileSync(htmlPath, html, 'utf8');

  let browser;
  try {
    browser = await pw.chromium.launch({ headless: true });
  } catch (err) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    t.skip(`Chromium unavailable in environment: ${err?.message || err}`);
    return;
  }

  try {
    const fileUrl = pathToFileURL(htmlPath).href;
    const cases = [
      { name: 'pw-dark-1280x800-runtime-ready', query: 'theme=dark&state=ready&scroll=binPath', width: 1280, height: 800, expectStatus: 'ok' },
      { name: 'pw-dark-1280x800-models', query: 'theme=dark&state=ready&scroll=model', width: 1280, height: 800, expectStatus: 'ok' },
      { name: 'pw-light-1280x800-runtime-ready', query: 'theme=light&state=ready&scroll=binPath', width: 1280, height: 800, expectStatus: 'ok' },
      { name: 'pw-dark-1024x680-missing', query: 'theme=dark&state=missing&scroll=binPath', width: 1024, height: 680, expectStatus: 'error' }
    ];
    for (const c of cases) {
      const page = await browser.newPage({ viewport: { width: c.width, height: c.height } });
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`${fileUrl}?${c.query}`, { waitUntil: 'load' });
      await page.waitForTimeout(350);

      const report = await page.evaluate(() => {
        const sr = document.getElementById('agy-daddy-host')?.shadowRoot;
        if (!sr) return { ok: false };
        const panel = sr.querySelector('.settings-modal, .settings-panel, [role="dialog"]');
        const rect = panel ? panel.getBoundingClientRect() : null;
        const keys = ['binPath', 'model', 'reasoningEffort'];
        return {
          ok: true,
          rect: rect ? { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, width: rect.width, height: rect.height } : null,
          missingKeys: keys.filter((k) => !sr.querySelector(`[data-setting-key="${k}"]`)),
          hasYolo: Boolean(sr.querySelector('[data-setting-key="yolo"], [data-setting-key="bypassPermissions"]')),
          probeStatus: sr.querySelector('[data-field-probe-status]')?.getAttribute('data-field-probe-status') || null,
          hasBrowse: Boolean(sr.querySelector('[data-field-browse="binPath"]')),
          hasProbeBtn: Boolean(sr.querySelector('[data-field-probe="binPath"]')),
          viewportH: window.innerHeight
        };
      });

      assert.deepEqual(errors, [], `${c.name}: unexpected pageerror: ${errors.join('; ')}`);
      assert.equal(report.ok, true, `${c.name}: shadowRoot missing`);
      assert.deepEqual(report.missingKeys, [], `${c.name}: missing setting keys`);
      assert.equal(report.hasYolo, false, `${c.name}: global YOLO setting must not exist`);
      assert.equal(report.probeStatus, c.expectStatus, `${c.name}: unexpected probe status`);
      assert.equal(report.hasBrowse, true, `${c.name}: missing browse button`);
      assert.equal(report.hasProbeBtn, true, `${c.name}: missing probe button`);
      assert.ok(report.rect && report.rect.top >= -1 && report.rect.bottom <= report.viewportH + 1, `${c.name}: modal overflows viewport`);
      if (screenshotDir) {
        await page.screenshot({ path: path.join(screenshotDir, `${c.name}.png`) });
      }
      await page.close();
    }
  } finally {
    await browser.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
