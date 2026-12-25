'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHostRuntime } = require('../src/renderer/host-runtime');
const { createMockDocument } = require('../sdk/mock-harness');
const { buildHostRenderer } = require('../scripts/build-renderer');
const { bundlePluginRendererSource } = require('../src/core/injector');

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

function findByAttr(root, attr, val) {
  const out = [];
  const walk = (node) => {
    if (!node) return;
    if (typeof node.getAttribute === 'function') {
      const got = node.getAttribute(attr);
      if (val === undefined ? got !== null : got === val) {
        out.push(node);
      }
    }
    if (Array.isArray(node.children)) {
      for (const c of node.children) walk(c);
    }
    if (node.shadowRoot) walk(node.shadowRoot);
  };
  walk(root);
  return out;
}

test('Stage 6 settings form base: a11y attributes, secret toggle aria-pressed, combobox listbox, and inline action result banner', async () => {
  const doc = createMockDocument();
  let executedCmd = null;

  const runtime = createHostRuntime({
    document: doc,
    bridgePort: 45123,
    hostToken: 'test-token',
    fetch: async (url, init = {}) => {
      const pathname = new URL(url).pathname;
      const body = init.body ? JSON.parse(init.body) : {};
      if (pathname === '/host/plugins') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            plugins: [
              {
                id: 'test.stage6',
                name: 'Stage 6 Demo',
                enabled: true,
                trustTier: 'T0',
                settingsSchema: {
                  title: { 'zh-CN': 'Stage 6 Demo' },
                  fields: [
                    {
                      key: 'enabled',
                      type: 'boolean',
                      default: true,
                      label: { 'zh-CN': '启用开关' }
                    },
                    {
                      key: 'apiKey',
                      type: 'string',
                      secret: true,
                      default: '',
                      label: { 'zh-CN': 'API 密钥' }
                    },
                    {
                      key: 'preset',
                      type: 'string',
                      default: 'a',
                      options: [
                        { value: 'a', label: 'Option A' },
                        { value: 'b', label: 'Option B' }
                      ],
                      label: { 'zh-CN': '预设选项' }
                    }
                  ],
                  actions: [
                    {
                      id: 'probe',
                      command: 'demo.probe',
                      label: { 'zh-CN': '探测连通性' }
                    }
                  ]
                },
                settings: { enabled: true, apiKey: '', preset: 'a' }
              }
            ]
          })
        };
      }
      if (pathname === '/host/commands/run') {
        executedCmd = body;
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, result: { message: '直连正常 (12ms)' } })
        };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
  });

  await runtime.openSettings({ tab: 'plugins', pluginId: 'test.stage6' });
  await new Promise((r) => setTimeout(r, 30));
  const hostEl = doc.getElementById('agy-daddy-host');
  assert.ok(hostEl && hostEl.shadowRoot, 'host shadowRoot should exist');
  const root = hostEl.shadowRoot;

  // 1. Boolean toggle has role="switch" and aria-checked
  const toggleInputs = findByAttr(root, 'data-setting-key', 'enabled');
  assert.equal(toggleInputs.length, 1);
  assert.equal(toggleInputs[0].getAttribute('role'), 'switch');
  assert.equal(toggleInputs[0].getAttribute('aria-checked'), 'true');
  assert.ok(toggleInputs[0].id, 'toggle input should have an id matching label[for]');

  // 2. Secret toggle has aria-pressed and updates on click
  const secretToggle = findByAttr(root, 'data-secret-toggle', 'apiKey')[0];
  const secretInput = findByAttr(root, 'data-setting-key', 'apiKey')[0];
  assert.ok(secretToggle && secretInput);
  assert.equal(secretToggle.getAttribute('aria-pressed'), 'false');
  assert.equal(secretInput.type, 'password');
  secretToggle.click();
  assert.equal(secretToggle.getAttribute('aria-pressed'), 'true');
  assert.equal(secretInput.type, 'text');

  // 3. Combobox has role="combobox", listbox, and option roles
  const comboInput = findByAttr(root, 'data-combobox-input', 'preset')[0];
  const comboMenu = findByAttr(root, 'data-combobox-menu', 'preset')[0];
  const comboOptions = findByAttr(root, 'role', 'option');
  assert.equal(comboInput.getAttribute('role'), 'combobox');
  assert.equal(comboMenu.getAttribute('role'), 'listbox');
  assert.equal(comboInput.getAttribute('aria-controls'), comboMenu.id);
  assert.equal(comboOptions.length, 2);

  // 4. Schema action renders inline result banner under #agy-plugin-detail-actions
  const probeBtn = findByAttr(root, 'data-schema-action', 'probe')[0];
  assert.ok(probeBtn);
  probeBtn.click();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(executedCmd?.commandId || executedCmd?.command, 'demo.probe');
  const resultBanners = findByAttr(root, 'data-action-result', 'probe');
  assert.equal(resultBanners.length, 1);
  assert.equal(resultBanners[0].getAttribute('data-tone'), 'ok');
  assert.equal(resultBanners[0].getAttribute('role'), 'status');
  assert.match(resultBanners[0].textContent, /直连正常 \(12ms\)/);

  runtime.dispose();
});

test('Stage 6 CSS and plugin UI hygiene: responsive flex-wrap, focus-visible, and reduced-motion', () => {
  const repoRoot = path.resolve(__dirname, '../..');
  const stylesCss = fs.readFileSync(path.join(repoRoot, 'agy-daddy-host/src/renderer/styles.css'), 'utf8');
  assert.match(stylesCss, /\.ag-field-top\s*\{[^}]*flex-wrap:\s*wrap;/s);
  assert.match(stylesCss, /\.ag-secret-input-wrap\s*\{[^}]*flex-wrap:\s*wrap;/s);
  assert.match(stylesCss, /\.agy-settings-view\s+select\.settings-input\s*\{[^}]*max-width:\s*100%;/s);
  assert.match(stylesCss, /\.ag-action-result-banner\[data-tone="error"\]/);
  assert.match(stylesCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

  const themeRenderer = fs.readFileSync(path.join(repoRoot, 'agy-daddy-plugin-theme/src/renderer.js'), 'utf8');
  assert.match(themeRenderer, /\.agy-theme-preset-btn:focus-visible/);
  assert.match(themeRenderer, /data-swatch-native/);

  const cotOverlay = fs.readFileSync(path.join(repoRoot, 'agy-daddy-plugin-zh-cn/src/cot-overlay.js'), 'utf8');
  assert.match(cotOverlay, /\.agy-cot-btn:focus-visible/);
  assert.match(cotOverlay, /var\(--ag-font-sans/);
  assert.match(cotOverlay, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
});

test('Stage 6 real-browser Playwright geometry, responsive wrapping, theme, and a11y invariants across 1280x800 and 1024x680', async (t) => {
  const pw = loadPlaywright();
  if (!pw) {
    if (process.env.AGY_REQUIRE_PLAYWRIGHT === '1') {
      assert.fail('Playwright is required when AGY_REQUIRE_PLAYWRIGHT=1');
    }
    t.skip('Playwright not installed in this environment');
    return;
  }

  const repoRoot = path.resolve(__dirname, '../..');
  const { outFile } = buildHostRenderer();
  const hostBundle = fs.readFileSync(outFile, 'utf8');
  const themeBundle = bundlePluginRendererSource(path.join(repoRoot, 'agy-daddy-plugin-theme/src/renderer.js'));
  const cotBundle = bundlePluginRendererSource(path.join(repoRoot, 'agy-daddy-plugin-zh-cn/src/cot-overlay.js'));

  const browser = await pw.chromium.launch({ headless: true });
  try {
    const viewports = [
      { width: 1280, height: 800 },
      { width: 1024, height: 680 }
    ];
    const themes = ['dark', 'light'];

    for (const vp of viewports) {
      for (const theme of themes) {
        const context = await browser.newContext({ viewport: vp });
        const page = await context.newPage();
        try {
          await page.setContent(`<!doctype html>
<html lang="zh-CN" class="${theme}" data-theme="${theme}">
<head><meta charset="utf-8"><style>
:root {
  color-scheme: ${theme};
  --background: ${theme === 'light' ? '#ffffff' : '#101012'};
  --foreground: ${theme === 'light' ? '#18181b' : '#f4f4f5'};
  --ag-font-sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
  --ag-bg-panel: ${theme === 'light' ? '#ffffff' : '#141417'};
  --ag-bg-card: ${theme === 'light' ? '#f8fafc' : '#18181b'};
  --ag-bg-subcard: ${theme === 'light' ? 'rgba(15,23,42,0.05)' : 'rgba(161,161,170,0.09)'};
  --ag-bg-control-hover: ${theme === 'light' ? 'rgba(15,23,42,0.08)' : 'rgba(161,161,170,0.16)'};
  --ag-border-panel: ${theme === 'light' ? 'rgba(15,23,42,0.16)' : 'rgba(161,161,170,0.24)'};
  --ag-border-card: ${theme === 'light' ? 'rgba(15,23,42,0.14)' : 'rgba(161,161,170,0.22)'};
  --ag-text-primary: ${theme === 'light' ? '#0f172a' : '#f4f4f5'};
  --ag-text-secondary: ${theme === 'light' ? '#475569' : '#a1a1aa'};
  --ag-text-muted: ${theme === 'light' ? '#64748b' : '#8e8e98'};
  --ag-effective-accent: ${theme === 'light' ? '#7c3aed' : '#a78bfa'};
  --ag-accent-bg: ${theme === 'light' ? 'rgba(124,58,237,0.10)' : 'rgba(167,139,250,0.16)'};
  --ag-accent-border: ${theme === 'light' ? 'rgba(124,58,237,0.34)' : 'rgba(167,139,250,0.38)'};
  --ag-focus-ring: ${theme === 'light' ? 'rgba(124,58,237,0.55)' : 'rgba(167,139,250,0.65)'};
}
html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: var(--background); color: var(--foreground); font-family: var(--ag-font-sans); }
#theme-popover-host { position: fixed; top: 16px; left: 16px; width: 280px; z-index: 2; }
#cot-chat-pane { position: fixed; top: 16px; right: 16px; width: ${vp.width <= 1024 ? '320px' : '460px'}; z-index: 2; }
</style></head>
<body>
  <div id="theme-popover-host"></div>
  <div id="cot-chat-pane">
    <div class="thinking-wrapper">
      <button type="button" data-testid="thinking-collapsible-trigger" aria-expanded="true">Thought for 4s</button>
      <div data-testid="thinking-content">Checking agy-daddy-host/src/renderer/host-runtime.js:16972 for inline banner rendering and narrow-viewport wrapping behavior.</div>
    </div>
  </div>
</body>
</html>`);

          const metrics = await page.evaluate(async ({ hostCode, themeCode, cotCode, mode }) => {
            window.fetch = async (url, init = {}) => {
              const pathname = new URL(String(url), 'http://127.0.0.1:45123').pathname;
              const body = init.body ? JSON.parse(init.body) : {};
              if (pathname === '/host/plugins') {
                return new Response(JSON.stringify({
                  ok: true,
                  plugins: [
                    {
                      id: 'agy-daddy.proxy',
                      name: '网络代理网关',
                      version: '1.0.0',
                      enabled: true,
                      active: true,
                      trustTier: 'T1',
                      settingsSchema: {
                        title: { 'zh-CN': '网络代理网关' },
                        fields: [
                          { key: 'gatewayEnabled', type: 'boolean', default: true, group: { 'zh-CN': '转发与网关' }, label: { 'zh-CN': '启用本地代理网关' } },
                          {
                            key: 'mode',
                            type: 'enum',
                            default: 'upstream',
                            group: { 'zh-CN': '转发与网关' },
                            label: { 'zh-CN': '转发模式（含超长下拉项防溢出检验）' },
                            options: [
                              { value: 'direct', label: { 'zh-CN': '直连 (Direct)' } },
                              { value: 'upstream', label: { 'zh-CN': '上游代理 (Upstream Enterprise Gateway With Long Description Label)' } }
                            ]
                          },
                          {
                            key: 'binPath',
                            type: 'string',
                            default: '/usr/local/bin/pi',
                            group: { 'zh-CN': '运行时与凭据' },
                            label: { 'zh-CN': '可执行文件路径' },
                            browse: { command: 'pi-agent.browseBinPath', label: { 'zh-CN': '浏览选择' } },
                            probe: { command: 'pi-agent.probeBinPath', buttonLabel: { 'zh-CN': '重新检测' } }
                          },
                          { key: 'apiToken', type: 'string', secret: true, default: 'demo-token-value', group: { 'zh-CN': '运行时与凭据' }, label: { 'zh-CN': '代理认证令牌' } }
                        ],
                        actions: [
                          { id: 'probe', command: 'proxy.probe', label: { 'zh-CN': '探测代理连通性' } }
                        ]
                      },
                      settings: { gatewayEnabled: true, mode: 'upstream', binPath: '/usr/local/bin/pi', apiToken: 'demo-token-value' }
                    }
                  ]
                }), { status: 200, headers: { 'content-type': 'application/json' } });
              }
              if (pathname === '/host/commands/run') {
                return new Response(JSON.stringify({
                  ok: true,
                  result: { message: `直连正常 (${body.command || body.commandId}, 14ms)` }
                }), { status: 200, headers: { 'content-type': 'application/json' } });
              }
              if (pathname === '/host/notifications/state') {
                return new Response(JSON.stringify({
                  ok: true,
                  state: {
                    enabled: true,
                    channels: [
                      {
                        id: 'telegram',
                        name: 'Telegram Bot',
                        enabled: true,
                        secretState: { botToken: true },
                        config: { botToken: '', chatId: '10001', silent: false },
                        configSchema: {
                          fields: [
                            { key: 'botToken', type: 'string', secret: true, label: 'Bot Token', placeholder: '123456:ABC-DEF' },
                            { key: 'chatId', type: 'string', label: 'Chat ID', placeholder: '-1001234567890' },
                            { key: 'silent', type: 'boolean', label: '静默推送', default: false }
                          ]
                        }
                      }
                    ]
                  }
                }), { status: 200, headers: { 'content-type': 'application/json' } });
              }
              return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
            };

            window.__AGY_DADDY_BOOT_OPTIONS__ = {
              bridgePort: 45123,
              hostToken: 'test-token',
              themeMode: mode,
              hostSettings: { themeMode: mode }
            };
            (0, eval)(hostCode);

            const host = window.__AGYDaddyHost;
            await host.openSettings({ tab: 'plugins', pluginId: 'agy-daddy.proxy' });
            await new Promise((r) => setTimeout(r, 60));

            const hostEl = document.getElementById('agy-daddy-host');
            const shadow = hostEl.shadowRoot;
            const viewEl = shadow.querySelector('.agy-settings-view');
            const scrollEl = shadow.querySelector('#agy-settings-scroll');
            const selectEl = shadow.querySelector('select[data-setting-key="mode"]');
            const secretBtn = shadow.querySelector('[data-secret-toggle="apiToken"]');
            const secretInput = shadow.querySelector('[data-setting-key="apiToken"]');
            const probeBtn = shadow.querySelector('[data-schema-action="probe"]');

            secretBtn.click();
            probeBtn.click();
            await new Promise((r) => setTimeout(r, 60));

            const bannerEl = shadow.querySelector('[data-action-result="probe"]');
            const viewRect = viewEl.getBoundingClientRect();
            const selectRect = selectEl.getBoundingClientRect();
            const bannerRect = bannerEl ? bannerEl.getBoundingClientRect() : null;
            const fieldOverflows = Array.from(shadow.querySelectorAll('.ag-field-row, .ag-field-top, .ag-secret-input-wrap'))
              .filter((el) => el.scrollWidth > el.clientWidth + 2)
              .length;

            // Check Notifications Telegram secret toggle
            await host.openSettings({ tab: 'notifications' });
            await new Promise((r) => setTimeout(r, 60));
            const telegramHeader = shadow.querySelector('#agy-notify-card-telegram .ag-sv-row-info');
            if (telegramHeader && !shadow.querySelector('[data-secret-toggle="botToken"]')) {
              telegramHeader.click();
              await new Promise((r) => setTimeout(r, 30));
            }
            const notifSecretBtn = shadow.querySelector('[data-secret-toggle="botToken"]');
            const notifSwitch = shadow.querySelector('input[role="switch"]');
            const notifOverflow = scrollEl ? scrollEl.scrollWidth > scrollEl.clientWidth + 2 : false;

            host.closeSettings();

            // Mount Theme Studio Popover directly to assert geometry + native swatch
            const themeFactory = new Function('module', 'exports', themeCode + '\nreturn module.exports;');
            const themeMod = { exports: {} };
            const themeExports = themeFactory(themeMod, themeMod.exports);
            const themeCtx = {
              settings: { get: () => ({ enabled: true, showTopbarUnit: true, preset: 'native', powerSaveMode: false }), onChange: () => () => {} },
              styles: {
                inject: (css) => {
                  const s = document.createElement('style');
                  s.textContent = css;
                  document.head.appendChild(s);
                  return () => s.remove();
                }
              },
              topbar: {
                registerPopover: (opts) => {
                  const box = document.getElementById('theme-popover-host');
                  if (opts && typeof opts.render === 'function') {
                    opts.render(box);
                  }
                  return { toggle: () => {}, dispose: () => {} };
                },
                registerUnit: () => () => {}
              },
              commands: { execute: async () => ({ ok: true }) }
            };
            await themeExports.mount(themeCtx);
            const themeCard = document.querySelector('.agy-theme-studio-card');
            const themeBtns = Array.from(document.querySelectorAll('.agy-theme-preset-btn'));
            const nativeSwatch = document.querySelector('.agy-theme-swatch[data-swatch-native="true"]');
            const nativeSwatchBg = nativeSwatch ? getComputedStyle(nativeSwatch).backgroundImage : '';
            const minPresetHeight = themeBtns.reduce((min, el) => Math.min(min, el.getBoundingClientRect().height), Infinity);
            const themeOverflow = themeCard ? themeCard.scrollWidth > themeCard.clientWidth + 2 : true;

            // Mount zh-cn CoT Overlay and verify wrapping, ARIA, and geometry
            const cotFactory = new Function('module', 'exports', cotCode + '\nreturn module.exports;');
            const cotMod = { exports: {} };
            const cotExports = cotFactory(cotMod, cotMod.exports);
            const cotCtrl = cotExports.createCotOverlayController({
              doc: document,
              trailingDebounceMs: 0,
              getConfig: () => ({ lang: 'zh', thinkingTranslationMode: 'free', thinkingDisplayMode: 'translated' }),
              ctx: {
                styles: {
                  inject: (css) => {
                    const s = document.createElement('style');
                    s.textContent = css;
                    document.head.appendChild(s);
                    return () => s.remove();
                  }
                },
                bridge: {
                  post: async (route) => {
                    if (route === '/cot/translate') {
                      return {
                        ok: true,
                        done: true,
                        translatedText: '正在检查 agy-daddy-host/src/renderer/host-runtime.js:16972 的动作结果内联横幅与窄屏换行布局。'
                      };
                    }
                    return { ok: true };
                  }
                }
              }
            });
            cotCtrl.scanNow();
            await new Promise((r) => setTimeout(r, 80));

            const cotPanel = document.querySelector('.agy-cot-panel');
            const cotHeader = document.querySelector('.agy-cot-header');
            const cotBtn = document.querySelector('.agy-cot-btn');
            const cotPanelRect = cotPanel ? cotPanel.getBoundingClientRect() : null;
            const cotBtnRect = cotBtn ? cotBtn.getBoundingClientRect() : null;

            return {
              viewOverflow: viewEl.scrollWidth > viewEl.clientWidth + 2,
              scrollOverflow: scrollEl ? scrollEl.scrollWidth > scrollEl.clientWidth + 2 : false,
              fieldOverflows,
              selectFits: selectRect.right <= viewRect.right + 1,
              secretPressed: secretBtn.getAttribute('aria-pressed'),
              secretType: secretInput.type,
              bannerTone: bannerEl?.getAttribute('data-tone') || null,
              bannerVisible: Boolean(bannerRect && bannerRect.width > 0 && bannerRect.height > 0 && bannerRect.right <= viewRect.right + 1),
              hasNotifSecretBtn: Boolean(notifSecretBtn),
              hasNotifSwitch: Boolean(notifSwitch),
              notifOverflow,
              themeBtnCount: themeBtns.length,
              minPresetHeight,
              nativeSwatchBg,
              themeOverflow,
              cotMounted: Boolean(cotPanel && cotHeader && cotBtn),
              cotFlexWrap: cotHeader ? getComputedStyle(cotHeader).flexWrap : '',
              cotOverflow: cotPanel ? cotPanel.scrollWidth > cotPanel.clientWidth + 2 : true,
              cotBtnFits: Boolean(cotPanelRect && cotBtnRect && cotBtnRect.right <= cotPanelRect.right + 1),
              cotAriaPressed: cotBtn?.getAttribute('aria-pressed') || null,
              cotAriaLabel: cotBtn?.getAttribute('aria-label') || null
            };
          }, { hostCode: hostBundle, themeCode: themeBundle, cotCode: cotBundle, mode: theme });

          assert.equal(metrics.viewOverflow, false, `${vp.width}x${vp.height} ${theme}: settings view must not overflow horizontally`);
          assert.equal(metrics.scrollOverflow, false, `${vp.width}x${vp.height} ${theme}: settings scroll area must not overflow horizontally`);
          assert.equal(metrics.fieldOverflows, 0, `${vp.width}x${vp.height} ${theme}: field rows/controls must not overflow horizontally`);
          assert.equal(metrics.selectFits, true, `${vp.width}x${vp.height} ${theme}: long select must fit within settings view`);
          assert.equal(metrics.secretPressed, 'true');
          assert.equal(metrics.secretType, 'text');
          assert.equal(metrics.bannerTone, 'ok');
          assert.equal(metrics.bannerVisible, true, `${vp.width}x${vp.height} ${theme}: inline action result banner must be visible inside view`);
          assert.equal(metrics.hasNotifSecretBtn, true, `${vp.width}x${vp.height} ${theme}: notifications secret field must render reveal button`);
          assert.equal(metrics.hasNotifSwitch, true);
          assert.equal(metrics.notifOverflow, false);
          assert.ok(metrics.themeBtnCount >= 2);
          assert.ok(metrics.minPresetHeight >= 32, `${vp.width}x${vp.height} ${theme}: preset button height (${metrics.minPresetHeight}) must be >= 32px`);
          assert.match(metrics.nativeSwatchBg, /linear-gradient/i, `${vp.width}x${vp.height} ${theme}: native swatch must render diagonal gradient`);
          assert.equal(metrics.themeOverflow, false);
          assert.equal(metrics.cotMounted, true);
          assert.equal(metrics.cotFlexWrap, 'wrap');
          assert.equal(metrics.cotOverflow, false);
          assert.equal(metrics.cotBtnFits, true);
          assert.equal(metrics.cotAriaPressed, 'true');
          assert.ok(metrics.cotAriaLabel && metrics.cotAriaLabel.length > 0);
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
});
