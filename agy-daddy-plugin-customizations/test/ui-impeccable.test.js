'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { SHADOW_CSS, POPOVER_CSS, NATIVE_TOGGLE_SHADOW_CSS } = require('../src/styles');
const { bundlePluginRendererSource } = require('../../agy-daddy-host/src/core/injector');

const RENDERER_PATH = path.resolve(__dirname, '../src/renderer.js');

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

test('customizations UI styles & renderer enforce reduced-motion, overscroll containment, focus-visible, and semantic ARIA', () => {
  assert.match(SHADOW_CSS, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(NATIVE_TOGGLE_SHADOW_CSS, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(SHADOW_CSS, /textarea:focus-visible/);
  assert.match(SHADOW_CSS, /\.cc-modal-dialog[\s\S]*?overscroll-behavior:\s*contain/);
  assert.match(SHADOW_CSS, /\.cc-modal-body[\s\S]*?min-height:\s*0/);
  assert.match(SHADOW_CSS, /\.cc-modal-footer[\s\S]*?flex-shrink:\s*0/);
  assert.ok(POPOVER_CSS.includes('.agy-cc-pop'));

  const src = fs.readFileSync(RENDERER_PATH, 'utf8');
  assert.match(src, /aria-labelledby/);
  assert.match(src, /role',\s*'progressbar'/);
  assert.match(src, /role',\s*'status'/);
  assert.match(src, /role',\s*'alert'/);
});

test('customizations enhanced view & modals satisfy real-browser Playwright geometry, alignment, and focus invariants across 1280x800 and 1024x680', async (t) => {
  const pw = loadPlaywright();
  if (!pw) {
    if (process.env.AGY_REQUIRE_PLAYWRIGHT === '1') {
      assert.fail('Playwright is required when AGY_REQUIRE_PLAYWRIGHT=1');
    }
    t.skip('Playwright not installed in this environment');
    return;
  }

  const bundledRenderer = bundlePluginRendererSource(RENDERER_PATH);
  const browser = await pw.chromium.launch({ headless: true });

  const sampleItems = [
    {
      id: 'skills:global:alpha-skill',
      name: 'alpha-skill',
      displayName: 'Alpha Skill',
      kind: 'skills',
      scope: 'global',
      repo: 'cloudflare/skills',
      enabled: true,
      canToggle: true,
      canView: true,
      tokens: 1200,
      description: 'Global sample skill for testing',
      sourcePath: '/Users/demo/.gemini/skills/alpha-skill/SKILL.md'
    },
    {
      id: 'skills:global:zeta-skill',
      name: 'zeta-skill',
      displayName: 'Zeta Skill',
      kind: 'skills',
      scope: 'global',
      repo: 'Cloudflare/skills',
      enabled: true,
      canToggle: true,
      canView: true,
      tokens: 450,
      description: 'Second skill in the same repo for merge check',
      sourcePath: '/Users/demo/.gemini/skills/zeta-skill/SKILL.md'
    },
    {
      id: 'skills:global:local-skill',
      name: 'local-skill',
      displayName: 'Local Skill',
      kind: 'skills',
      scope: 'global',
      repo: null,
      enabled: true,
      canToggle: true,
      canView: true,
      tokens: 900,
      description: 'Standalone skill without repo',
      sourcePath: '/Users/demo/.gemini/skills/local-skill/SKILL.md'
    },
    {
      id: 'mcp:global:fast',
      name: 'fast',
      displayName: 'Agy Fast MCP',
      kind: 'mcp',
      scope: 'global',
      enabled: true,
      canToggle: true,
      canEdit: true,
      tokens: 3400,
      description: 'Fast MCP server with multiple tools',
      sourcePath: '/Users/demo/.gemini/plugins/agy-fast/mcp_config.json',
      mcp: {
        policy: 'eager',
        configPath: '/Users/demo/.gemini/plugins/agy-fast/mcp_config.json',
        totalTools: 3,
        excludedTools: [],
        tools: [
          { name: 'batch_search', tokens: 1200, eager: true, excluded: false },
          { name: 'apply_edits', tokens: 1100, eager: true, excluded: false },
          { name: 'read_slices', tokens: 1100, eager: true, excluded: false }
        ]
      }
    }
  ];

  try {
    const viewports = [
      { width: 1280, height: 800 },
      { width: 1024, height: 680 }
    ];
    const themes = ['light', 'dark'];

    for (const vp of viewports) {
      for (const theme of themes) {
        const context = await browser.newContext({ viewport: vp });
        const page = await context.newPage();
        try {
          const html = `<!doctype html>
<html data-theme="${theme}" class="${theme === 'dark' ? 'dark' : ''}">
<head><meta charset="utf-8"><style>
html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: ${theme === 'light' ? '#ffffff' : '#101010'}; color: ${theme === 'light' ? '#0a0a0c' : '#e4e4e7'}; font-family: system-ui, sans-serif; }
.app-shell { display: flex; flex-direction: column; width: 100%; height: 100%; }
.titlebar { height: 40px; flex-shrink: 0; border-bottom: 1px solid rgba(128,128,128,0.2); }
.app-body { display: flex; flex: 1 1 0%; min-height: 0; width: 100%; }
.app-sidebar { width: 260px; flex-shrink: 0; border-right: 1px solid rgba(128,128,128,0.2); position: relative; z-index: 20; }
.native-host { flex: 1 1 0%; min-width: 0; min-height: 0; overflow-y: auto; box-sizing: border-box; }
.native-inner { max-width: 896px; margin: 0 auto; padding: 28px 32px; box-sizing: border-box; display: flex; flex-direction: column; gap: 16px; }
.native-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px; }
.native-title { margin: 0; font-size: 18px; font-weight: 600; line-height: 1.35; }
.native-right-group { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.contents { display: contents; }
.native-tabs { display: inline-flex; align-items: center; gap: 4px; height: 32px; padding: 2px; border-radius: 8px; border: 1px solid rgba(128,128,128,0.25); box-sizing: border-box; }
.native-tab { padding: 4px 10px; border-radius: 6px; border: 0; background: transparent; color: inherit; }
.native-env-btn { height: 32px; padding: 0 12px; border-radius: 8px; border: 1px solid rgba(128,128,128,0.25); background: transparent; color: inherit; white-space: nowrap; }
</style></head>
<body>
  <div class="app-shell">
    <div class="titlebar"></div>
    <div class="app-body">
      <aside class="app-sidebar" aria-label="Sidebar"></aside>
      <main id="native-plugins-container" class="native-host">
        <div class="native-inner">
          <div class="native-head">
            <h1 class="native-title">Plugins</h1>
            <div class="native-right-group">
              <div class="contents">
                <nav class="native-tabs" data-testid="plugins-tabs">
                  <a class="native-tab" data-testid="plugins-tab-browse">Browse</a>
                  <a class="native-tab" data-testid="plugins-tab-installed" aria-selected="true">Installed</a>
                </nav>
              </div>
              <button type="button" class="native-env-btn" data-testid="customizations-environment-switcher">This Computer</button>
            </div>
          </div>
          <div style="height: 900px;">Native content placeholder</div>
        </div>
      </main>
    </div>
  </div>
</body>
</html>`;
          await page.route('http://localhost/plugins', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: html }));
          await page.goto('http://localhost/plugins');

          const result = await page.evaluate(async ({ rendererSource, items, vpSize }) => {
            const mod = { exports: {} };
            const fn = new Function('module', 'exports', 'require', rendererSource);
            fn(mod, mod.exports, () => ({}));

            const hostCtx = {
              state: {
                get: (k) => (k === 'state:host.locale@1' ? { locale: 'en' } : null),
                onChange: () => () => {}
              },
              settings: {
                get: () => ({ viewMode: 'native', tokenBudget: 20000 }),
                set: async () => {},
                onChange: () => () => {}
              },
              ui: {
                registerTopbarUnit: () => () => {},
                registerSettingsPage: () => () => {}
              },
              styles: {
                inject: (cssText, opts) => {
                  if (opts?.scope !== 'document') return () => {};
                  const style = document.createElement('style');
                  style.textContent = cssText;
                  document.head.appendChild(style);
                  return () => style.remove();
                }
              },
              bridge: {
                post: async (action, payload) => {
                  if (action === '/scan') {
                    return {
                      ok: true,
                      workspacePath: '/Users/demo/project',
                      workspaceName: 'project',
                      items,
                      budgets: {
                        customizations: { limit: 20000, used: 4600, warnThreshold: 17000, excludedCount: 0 },
                        rules: { limit: 20000, used: 0, warnThreshold: 17000, excludedCount: 0 }
                      }
                    };
                  }
                  if (action === '/read-content') {
                    return { ok: true, filePath: payload.sourcePath || '/demo/SKILL.md', lines: 12, bytes: 240, content: '# Alpha Skill\nSample content' };
                  }
                  if (action === '/mcp/read') {
                    return {
                      ok: true,
                      configPath: '/Users/demo/.gemini/plugins/agy-fast/mcp_config.json',
                      serverName: 'fast',
                      serverConfig: {
                        command: 'node',
                        args: ['server.js'],
                        tools: {
                          batch_search: { eager: true },
                          apply_edits: { eager: true },
                          read_slices: { eager: true }
                        }
                      },
                      cachedTools: ['batch_search', 'apply_edits', 'read_slices']
                    };
                  }
                  return { ok: true };
                }
              }
            };

            const mountRes = await mod.exports.mount(hostCtx);
            const waitFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 80)));
            await waitFrame();

            const nativeTitleRect = document.querySelector('.native-title').getBoundingClientRect();
            const nativeHeadRect = document.querySelector('.native-head').getBoundingClientRect();
            const nativeEnvRect = document.querySelector('[data-testid="customizations-environment-switcher"]').getBoundingClientRect();
            const nativeToggleBtn = document.querySelector('#agy-customizations-native-toggle-root')?.shadowRoot?.querySelector('button');
            assertRect(nativeToggleBtn, 'nativeToggleBtn');
            const nativeToggleRect = nativeToggleBtn.getBoundingClientRect();
            const nativeEnvToSwitchGap = nativeToggleRect.left - nativeEnvRect.right;
            const nativeRightEdgeDelta = Math.abs(nativeToggleRect.right - nativeHeadRect.right);

            function assertRect(el, label) {
              if (!el) throw new Error('Missing element: ' + label);
            }

            // Switch to enhanced view
            nativeToggleBtn.click();
            await waitFrame();
            await waitFrame();

            const sr = document.querySelector('#agy-customizations-enhanced-root')?.shadowRoot;
            const enhTitle = sr?.querySelector('.cc-page-title');
            const enhToggle = sr?.querySelector('#agy-custom-exit-enhanced-btn');
            const enhTitleRect = enhTitle.getBoundingClientRect();
            const enhToggleRect = enhToggle.getBoundingClientRect();

            const titleDx = Math.abs(enhTitleRect.left - nativeTitleRect.left);
            const titleDy = Math.abs(enhTitleRect.top - nativeTitleRect.top);
            const nativeCx = nativeToggleRect.left + nativeToggleRect.width / 2;
            const nativeCy = nativeToggleRect.top + nativeToggleRect.height / 2;
            const enhCx = enhToggleRect.left + enhToggleRect.width / 2;
            const enhCy = enhToggleRect.top + enhToggleRect.height / 2;
            const toggleDx = Math.abs(enhCx - nativeCx);
            const toggleDy = Math.abs(enhCy - nativeCy);

            const scrollEl = sr?.querySelector('.cc-page-scroll');
            const hasHorizOverflow = scrollEl.scrollWidth > scrollEl.clientWidth + 1;

            const budgetProgress = sr?.querySelector('#agy-custom-budget-card [role="progressbar"]');
            const budgetVal = budgetProgress?.getAttribute('aria-valuenow');

            // Verify empty search clear button
            const searchIn = sr?.querySelector('#agy-custom-search-input');
            searchIn.value = 'nonexistent-xyz';
            searchIn.dispatchEvent(new Event('input', { bubbles: true }));
            await waitFrame();
            const clearSearchBtn = sr?.querySelector('#agy-custom-clear-search-btn');
            const hasClearBtn = Boolean(clearSearchBtn);
            clearSearchBtn?.click();
            await waitFrame();
            const cardsAfterClear = sr?.querySelectorAll('.cc-asset-card')?.length || 0;

            // Verify Skills tab defaults to repo grouping, and supports toggling to flat sorted view
            sr?.querySelector('[data-custom-type="skills"]')?.click();
            await waitFrame();
            sr?.querySelector('[data-skill-sort="tokens"]')?.click();
            await waitFrame();
            const repoGroupKeys = Array.from(sr?.querySelectorAll('.cc-repo-group') || [])
              .map((el) => el.getAttribute('data-repo-group'));
            const repoGroupDescCount = sr?.querySelectorAll('[data-repo-group-desc]')?.length || 0;
            const groupedOverflow = scrollEl.scrollWidth > scrollEl.clientWidth + 1;
            sr?.querySelector('#agy-custom-skills-group-repo')?.click();
            await waitFrame();
            const tokenSortedIds = Array.from(sr?.querySelectorAll('#agy-custom-asset-grid .cc-asset-card') || [])
              .map((el) => el.getAttribute('data-custom-card-id'));
            sr?.querySelector('[data-custom-type="all"]')?.click();
            await waitFrame();

            // Helper to check modal geometry and A11y
            async function checkModal(triggerSelector, modalSelector, closeKeyOrSelector) {
              const trigger = sr.querySelector(triggerSelector);
              if (!trigger) throw new Error('Trigger not found: ' + triggerSelector);
              trigger.focus();
              trigger.click();
              await waitFrame();
              await waitFrame();
              const modal = sr.querySelector(modalSelector);
              if (!modal) throw new Error('Modal did not open: ' + modalSelector);
              const hostRect = document.querySelector('#native-plugins-container').getBoundingClientRect();
              const rect = modal.getBoundingClientRect();
              const titleId = modal.getAttribute('aria-labelledby');
              const titleEl = titleId ? sr.getElementById(titleId) : null;
              const closeBtn = modal.querySelector('.cc-modal-header .cc-icon-btn');
              const footerBtns = Array.from(modal.querySelectorAll('.cc-modal-footer button'));
              const footerBtnsVisible = footerBtns.every((b) => {
                const r = b.getBoundingClientRect();
                return r.top >= hostRect.top && r.bottom <= hostRect.bottom && r.left >= hostRect.left && r.right <= hostRect.right;
              });
              const activeInsideModal = modal.contains(sr.activeElement);

              if (closeKeyOrSelector === 'Escape') {
                document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
              } else {
                modal.querySelector(closeKeyOrSelector).click();
              }
              await waitFrame();

              return {
                leftOk: rect.left >= hostRect.left - 0.5,
                rightOk: rect.right <= hostRect.right + 0.5,
                topOk: rect.top >= hostRect.top - 0.5,
                bottomOk: rect.bottom <= hostRect.bottom + 0.5,
                hasAriaLabelledBy: Boolean(titleId && titleEl),
                closeHasAriaLabel: Boolean(closeBtn?.getAttribute('aria-label')),
                footerBtnsVisible,
                activeInsideModal,
                focusReturnedToTrigger: sr.activeElement === sr.querySelector(triggerSelector)
              };
            }

            const installModalCheck = await checkModal('#agy-custom-open-install-btn', '#agy-custom-install-modal', 'Escape');
            const viewerModalCheck = await checkModal('[data-custom-view]', '#agy-custom-viewer-modal', '#agy-custom-viewer-close');
            const mcpEditorCheck = await checkModal('[data-custom-mcp-edit]', '#agy-custom-mcp-modal', 'Escape');
            const mcpDetailsCheck = await checkModal('[data-custom-mcp-details]', '#agy-custom-mcp-details-modal', 'Escape');

            if (mountRes && typeof mountRes.dispose === 'function') mountRes.dispose();
            else if (typeof mod.exports.dispose === 'function') mod.exports.dispose();
            return {
              titleDx,
              titleDy,
              toggleDx,
              toggleDy,
              nativeEnvToSwitchGap,
              nativeRightEdgeDelta,
              hasHorizOverflow,
              budgetVal,
              hasClearBtn,
              cardsAfterClear,
              tokenSortedIds,
              repoGroupKeys,
              repoGroupDescCount,
              groupedOverflow,
              installModalCheck,
              viewerModalCheck,
              mcpEditorCheck,
              mcpDetailsCheck
            };
          }, { rendererSource: bundledRenderer, items: sampleItems, vpSize: vp });

          assert.ok(result.titleDx <= 4, `${vp.width}x${vp.height} (${theme}) titleDx=${result.titleDx} > 4`);
          assert.ok(result.titleDy <= 4, `${vp.width}x${vp.height} (${theme}) titleDy=${result.titleDy} > 4`);
          assert.ok(result.toggleDx <= 4, `${vp.width}x${vp.height} (${theme}) toggleDx=${result.toggleDx} > 4`);
          assert.ok(result.toggleDy <= 4, `${vp.width}x${vp.height} (${theme}) toggleDy=${result.toggleDy} > 4`);
          assert.ok(result.nativeEnvToSwitchGap >= 8, `${vp.width}x${vp.height} (${theme}) switch overlaps environment switcher (gap=${result.nativeEnvToSwitchGap})`);
          assert.ok(result.nativeRightEdgeDelta <= 2, `${vp.width}x${vp.height} (${theme}) switch right edge misaligned with header (${result.nativeRightEdgeDelta}px)`);
          assert.equal(result.hasHorizOverflow, false, `${vp.width}x${vp.height} (${theme}) horizontal overflow`);
          assert.equal(result.budgetVal, '23');
          assert.equal(result.hasClearBtn, true);
          assert.equal(result.cardsAfterClear, 4);
          assert.deepEqual(result.tokenSortedIds, [
            'skills:global:alpha-skill',
            'skills:global:local-skill',
            'skills:global:zeta-skill'
          ]);
          assert.deepEqual(result.repoGroupKeys, ['cloudflare/skills', '__unassigned__']);
          assert.equal(result.repoGroupDescCount, 2, 'Each repo group must display a brief summary');
          assert.equal(result.groupedOverflow, false, `${vp.width}x${vp.height} (${theme}) grouped skills horizontal overflow`);

          for (const [name, m] of Object.entries({
            installModal: result.installModalCheck,
            viewerModal: result.viewerModalCheck,
            mcpEditorModal: result.mcpEditorCheck,
            mcpDetailsModal: result.mcpDetailsCheck
          })) {
            assert.equal(m.leftOk, true, `${name} left clipped by sidebar`);
            assert.equal(m.rightOk, true, `${name} right overflowed pane`);
            assert.equal(m.topOk, true, `${name} top clipped by titlebar`);
            assert.equal(m.bottomOk, true, `${name} bottom > pane height`);
            assert.equal(m.hasAriaLabelledBy, true, `${name} missing aria-labelledby`);
            assert.equal(m.closeHasAriaLabel, true, `${name} close button missing aria-label`);
            assert.equal(m.footerBtnsVisible, true, `${name} footer buttons clipped`);
            assert.equal(m.activeInsideModal, true, `${name} focus did not move inside modal`);
            assert.equal(m.focusReturnedToTrigger, true, `${name} focus did not return to trigger`);
          }
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
});
