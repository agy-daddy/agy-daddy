'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const PLUGIN_DIR = path.resolve(__dirname, '..');
const HOST_DIR = path.resolve(PLUGIN_DIR, '..', 'agy-daddy-host');

const {
  scanCustomizations,
  buildUiPayload,
  setCustomizationEnabled,
  setWorkspaceOverride,
  installCustomization,
  uninstallCustomization,
  migrateCustomizationToWorkspace,
  listMcpConfigBackups,
  rollbackMcpConfig,
  applyMcpPolicy,
  probeMcpServerTools
} = require('../src/core');
const {
  createMockHostHarness,
  createMockDocument,
  createMockElement
} = require(path.join(HOST_DIR, 'sdk', 'mock-harness'));
const { bundlePluginRendererSource } = require(path.join(HOST_DIR, 'src', 'core', 'injector'));

function createTempFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-plugin-custom-'));
  const geminiConfigDir = path.join(root, 'gemini-config');
  const workspaceRoot = path.join(root, 'workspace-alpha');
  const stateDir = path.join(root, 'state');

  fs.mkdirSync(path.join(geminiConfigDir, 'plugins', 'agy-fast'), { recursive: true });
  fs.mkdirSync(path.join(geminiConfigDir, 'skills', 'alpha-skill'), { recursive: true });
  fs.mkdirSync(path.join(geminiConfigDir, 'rules'), { recursive: true });
  fs.mkdirSync(path.join(workspaceRoot, '.agents', 'skills', 'ws-skill'), { recursive: true });
  fs.mkdirSync(path.join(workspaceRoot, '.agents', 'rules'), { recursive: true });
  fs.mkdirSync(stateDir, { recursive: true });

  fs.writeFileSync(
    path.join(geminiConfigDir, 'plugins', 'agy-fast', 'plugin.json'),
    JSON.stringify({ name: 'agy-fast', displayName: 'Agy Fast', version: '1.2.0', description: 'Fast MCP tools' }, null, 2)
  );
  fs.writeFileSync(
    path.join(geminiConfigDir, 'plugins', 'agy-fast', 'mcp_config.json'),
    JSON.stringify({
      mcpServers: {
        fast: {
          command: 'node',
          args: ['server.js'],
          tools: {
            batch_search: { eager: true, description: 'Parallel batch search across repo' },
            apply_edits: { eager: true, description: 'Atomic multi-file edits' },
            read_slices: { eager: true, description: 'Batch file outlines and slices' }
          }
        }
      }
    }, null, 2)
  );

  fs.writeFileSync(
    path.join(geminiConfigDir, 'skills', 'alpha-skill', 'SKILL.md'),
    '---\nname: Alpha Skill\ndescription: Global sample skill for testing\n---\n# Alpha\n'
  );
  fs.writeFileSync(
    path.join(geminiConfigDir, 'rules', 'global-rule.md'),
    '---\ntrigger: always_on\ndescription: Global coding rule\n---\nAlways write tests.\n'
  );
  fs.writeFileSync(
    path.join(geminiConfigDir, 'hooks.json'),
    JSON.stringify({ hooks: { preToolGuard: { enabled: true, PreToolUse: [{ command: 'echo ok' }] } } }, null, 2)
  );
  fs.writeFileSync(
    path.join(workspaceRoot, '.agents', 'skills', 'ws-skill', 'SKILL.md'),
    '---\nname: Workspace Skill\ndescription: Workspace isolated skill\n---\n# WS\n'
  );
  fs.writeFileSync(
    path.join(workspaceRoot, '.agents', 'rules', 'ws-rule.md'),
    '---\ntrigger: manual\ndescription: Workspace rule\n---\nWorkspace specific.\n'
  );
  fs.writeFileSync(
    path.join(workspaceRoot, 'AGENTS.md'),
    '# Project Agents Guide\nKeep modules clean.\n'
  );

  return { root, geminiConfigDir, workspaceRoot, stateDir };
}

async function waitFor(fn, timeoutMs = 2000, intervalMs = 15) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return fn();
}

test('core: 多层级扫描、UI payload 归一化、启停、本地安装/卸载、工作区迁移与 MCP 策略回滚', async () => {
  const fx = createTempFixture();
  const opts = {
    geminiConfigDir: fx.geminiConfigDir,
    workspaceRoot: fx.workspaceRoot,
    stateDir: fx.stateDir,
    skipRpc: true
  };

  try {
    // 1. Scan & buildUiPayload
    const rawScan = await scanCustomizations(opts);
    assert.equal(rawScan.ok, true);
    assert.equal(rawScan.items.plugins.length, 1);
    assert.equal(rawScan.items.skills.length, 2);
    assert.equal(rawScan.items.rules.length, 3); // global-rule.md + ws-rule.md + AGENTS.md
    assert.equal(rawScan.items.hooks.length, 1);
    assert.equal(rawScan.items.mcpServers.length, 1);

    const payload = buildUiPayload(rawScan, opts);
    assert.equal(payload.ok, true);
    assert.equal(payload.workspacePath, fx.workspaceRoot);
    assert.equal(payload.workspaceName, 'workspace-alpha');
    assert.equal(payload.items.length, 8);
    assert.ok(payload.budgets.customizations.used > 0);
    assert.ok(payload.budgets.rules.used > 0);

    // 2. Toggle skill & hook & MCP server
    const tSkill = setCustomizationEnabled({ type: 'skill', name: 'alpha-skill', scope: 'global', enabled: false }, opts);
    assert.equal(tSkill.ok, true);
    assert.equal(tSkill.enabled, false);

    const tHook = setCustomizationEnabled({ type: 'hook', name: 'preToolGuard', scope: 'global', enabled: false }, opts);
    assert.equal(tHook.ok, true);

    const tMcp = setCustomizationEnabled({ type: 'mcp', serverName: 'fast', pluginName: 'agy-fast', scope: 'global', enabled: false }, opts);
    assert.equal(tMcp.ok, true);

    const afterToggle = buildUiPayload(await scanCustomizations(opts), opts);
    assert.equal(afterToggle.items.find((x) => x.id === 'global:skill:alpha-skill').enabled, false);
    assert.equal(afterToggle.items.find((x) => x.id === 'global:hook:preToolGuard').enabled, false);
    assert.equal(afterToggle.items.find((x) => x.id === 'global:plugin:agy-fast:fast').enabled, false);

    // 3. Migrate global skill -> workspace & verify promotedToWorkspace flag
    const migRes = migrateCustomizationToWorkspace({
      type: 'skill',
      name: 'alpha-skill',
      direction: 'to-workspace',
      mode: 'copy'
    }, opts);
    assert.equal(migRes.ok, true);
    assert.ok(fs.existsSync(path.join(fx.workspaceRoot, '.agents', 'skills', 'alpha-skill', 'SKILL.md')));

    const afterMig = buildUiPayload(await scanCustomizations(opts), opts);
    assert.equal(afterMig.items.find((x) => x.id === 'global:skill:alpha-skill').promotedToWorkspace, true);

    // 4. Local auto-detect install & uninstall + path traversal guard
    const srcSkillDir = path.join(fx.root, 'ext-skill');
    fs.mkdirSync(srcSkillDir, { recursive: true });
    fs.writeFileSync(path.join(srcSkillDir, 'SKILL.md'), '---\nname: Ext Skill\n---\n');
    const instRes = installCustomization({ sourcePath: srcSkillDir, kind: 'auto', scope: 'workspace', copy: true }, opts);
    assert.equal(instRes.ok, true);
    assert.equal(instRes.type, 'skill');

    const uninstRes = uninstallCustomization({ type: 'skill', name: 'ext-skill', scope: 'workspace' }, opts);
    assert.equal(uninstRes.ok, true);
    assert.equal(fs.existsSync(path.join(fx.workspaceRoot, '.agents', 'skills', 'ext-skill')), false);

    assert.throws(
      () => uninstallCustomization({ type: 'skill', name: '../escape', scope: 'global' }, opts),
      (err) => err?.code === 'INVALID_NAME'
    );

    // 5. MCP Smart Lazy policy + backup + rollback
    const polRes = await applyMcpPolicy({
      mode: 'smart-lazy',
      pluginName: 'agy-fast',
      serverName: 'fast',
      scope: 'global'
    }, opts);
    assert.equal(polRes.ok, true);
    assert.ok(polRes.backup?.backupId);
    assert.equal(polRes.servers.fast.summary.toolLoading, 'lazy');

    const backups = listMcpConfigBackups({ pluginName: 'agy-fast', scope: 'global' }, opts);
    assert.equal(backups.length, 1);

    const afterLazy = buildUiPayload(await scanCustomizations(opts), opts);
    const mcpItem = afterLazy.items.find((x) => x.id === 'global:plugin:agy-fast:fast');
    assert.equal(mcpItem.mcp.policy, 'lazy');
    assert.equal(mcpItem.mcp.backupCount, 1);

    const rbRes = rollbackMcpConfig({ pluginName: 'agy-fast', scope: 'global' }, opts);
    assert.equal(rbRes.ok, true);
    assert.equal(rbRes.rolledBack, true);

    const afterRb = buildUiPayload(await scanCustomizations(opts), opts);
    const mcpItemRb = afterRb.items.find((x) => x.id === 'global:plugin:agy-fast:fast');
    assert.equal(mcpItemRb.mcp.policy, 'eager');
    assert.equal(mcpItemRb.mcp.backupCount, 0);
  } finally {
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('core: 本工作区禁用的全局 Skill 与常驻 MCP 不计入 20,000 Token 预算池', async () => {
  const fx = createTempFixture();
  const opts = {
    geminiConfigDir: fx.geminiConfigDir,
    workspaceRoot: fx.workspaceRoot,
    stateDir: fx.stateDir,
    skipRpc: true
  };

  try {
    const before = buildUiPayload(await scanCustomizations(opts), opts);
    const skillItem = before.items.find((x) => x.id === 'global:skill:alpha-skill');
    const mcpItem = before.items.find((x) => x.id === 'global:plugin:agy-fast:fast');
    assert.ok(skillItem && skillItem.tokens > 0);
    assert.ok(mcpItem && mcpItem.tokens > 0);
    const baseUsed = before.budgets.customizations.used;

    const disableSkill = setWorkspaceOverride({ type: 'skill', name: 'alpha-skill', disabled: true }, opts);
    assert.equal(disableSkill.ok, true);
    const afterSkillDisabled = buildUiPayload(await scanCustomizations(opts), opts);
    const skillAfter = afterSkillDisabled.items.find((x) => x.id === 'global:skill:alpha-skill');
    assert.equal(skillAfter.enabled, true);
    assert.equal(skillAfter.workspaceDisabled, true);
    assert.equal(afterSkillDisabled.budgets.customizations.used, baseUsed - skillItem.tokens);

    const disableMcp = setWorkspaceOverride({ type: 'mcp', serverName: 'fast', disabled: true }, opts);
    assert.equal(disableMcp.ok, true);
    const afterMcpDisabled = buildUiPayload(await scanCustomizations(opts), opts);
    const mcpAfter = afterMcpDisabled.items.find((x) => x.id === 'global:plugin:agy-fast:fast');
    assert.equal(mcpAfter.enabled, true);
    assert.equal(mcpAfter.workspaceDisabled, true);
    assert.equal(afterMcpDisabled.budgets.customizations.used, baseUsed - skillItem.tokens - mcpItem.tokens);

    assert.equal(setWorkspaceOverride({ type: 'skill', name: 'alpha-skill', disabled: false }, opts).ok, true);
    assert.equal(setWorkspaceOverride({ type: 'mcp', serverName: 'fast', disabled: false }, opts).ok, true);
    const restored = buildUiPayload(await scanCustomizations(opts), opts);
    assert.equal(restored.budgets.customizations.used, baseUsed);
  } finally {
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('core: stdio MCP Server tools/list 探测 (probeMcpServerTools)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mcp-probe-'));
  const srvScript = path.join(tmp, 'mock-mcp.js');
  fs.writeFileSync(srvScript, `
    const rl = require('node:readline').createInterface({ input: process.stdin });
    rl.on('line', (line) => {
      if (!line.trim()) return;
      const msg = JSON.parse(line);
      if (msg.id === 1) {
        process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2024-11-05', capabilities: {} } }) + '\\n');
      } else if (msg.id === 2) {
        process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 2, result: { tools: [{ name: 'tool_a', description: 'Tool A' }, { name: 'tool_b', description: 'Tool B' }] } }) + '\\n');
      }
    });
  `);
  try {
    const res = await probeMcpServerTools({ command: process.execPath, args: [srvScript] }, { timeoutMs: 3000 });
    assert.equal(res.ok, true);
    assert.deepEqual(res.tools.map((t) => t.name), ['tool_a', 'tool_b']);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('plugin E2E: 原地替换原生 /customizations、切回原生/切回增强、独立完整页模式、自动降级与顶栏胶囊', async () => {
  const fx = createTempFixture();
  const prevGeminiDir = process.env.AGY_DADDY_GEMINI_CONFIG_DIR;
  process.env.AGY_DADDY_GEMINI_CONFIG_DIR = fx.geminiConfigDir;

  const doc = createMockDocument();
  // Seed native sidebar + native customizations page container
  const layout = createMockElement('div', doc);
  const aside = createMockElement('aside', doc);
  aside.setAttribute('data-testid', 'sidebar-panel');
  const navWrap = createMockElement('div', doc);
  navWrap.setAttribute('data-testid', 'sidebar-navigation-items');
  const customLink = createMockElement('a', doc);
  customLink.setAttribute('href', '/customizations');
  customLink.textContent = 'Customizations';
  navWrap.appendChild(customLink);
  aside.appendChild(navWrap);

  const mainPage = createMockElement('main', doc);
  mainPage.setAttribute('data-testid', 'customizations-page');
  const nativeTitle = createMockElement('h1', doc);
  nativeTitle.textContent = 'Native Antigravity Customizations';
  mainPage.appendChild(nativeTitle);

  layout.appendChild(aside);
  layout.appendChild(mainPage);
  doc.body.appendChild(layout);

  const harness = createMockHostHarness({
    document: doc,
    pageUrl: 'https://127.0.0.1:51410/customizations',
    onRpc: (method) => {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'ses-1': {
              status: 'CASCADE_RUN_STATUS_IDLE',
              lastModifiedTime: '2026-12-01T10:00:00Z',
              workspaces: [{ workspaceFolderAbsoluteUri: `file://${fx.workspaceRoot}` }]
            }
          }
        };
      }
      return { ok: true };
    },
    onHostControl: async (routePath, body) => {
      if (routePath === '/host/plugins') {
        return {
          ok: true,
          catalog: [
            {
              id: 'agy-daddy.sample-market',
              displayName: 'Sample Market Plugin',
              description: 'Demo market entry',
              sourceId: 'official',
              sourceType: 'official',
              installSpec: '@agy-daddy/plugin-sample'
            }
          ]
        };
      }
      return { ok: true, routePath, body };
    }
  });

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR, { trustLevel: 'T0' });

    // 1. Native /customizations page is replaced in-place with Shadow DOM enhanced view (native DOM preserved!)
    const enhancedRoot = await waitFor(() => mainPage.querySelector('#agy-customizations-enhanced-root'));
    assert.ok(enhancedRoot, 'Enhanced root must be mounted inside native customizations container');
    assert.equal(mainPage.getAttribute('data-agy-custom-host'), '1');
    assert.equal(mainPage.getAttribute('data-agy-custom-mode'), 'enhanced');
    assert.equal(enhancedRoot.hidden, false);
    assert.ok(mainPage.contains(nativeTitle), 'Native DOM nodes must be preserved, not destroyed');

    const sr = enhancedRoot.shadowRoot;
    await waitFor(() => sr.querySelector('[data-custom-card-id="global:plugin:agy-fast:fast"]'));
    assert.ok(sr.querySelector('#agy-custom-budget-card'));
    assert.ok(sr.querySelector('#agy-custom-budget-figure'));

    // 2. Scope & Type filters + Search work inside replaced view
    sr.querySelector('[data-custom-scope="workspace"]').click();
    assert.ok(sr.querySelector('[data-custom-card-id="workspace:skill:ws-skill"]'));
    assert.equal(sr.querySelector('[data-custom-card-id="global:skill:alpha-skill"]'), null);

    sr.querySelector('[data-custom-scope="all"]').click();
    sr.querySelector('[data-custom-type="mcp"]').click();
    assert.ok(sr.querySelector('[data-custom-card-id="global:plugin:agy-fast:fast"]'));
    assert.equal(sr.querySelector('[data-custom-card-id="global:skill:alpha-skill"]'), null);

    // 3. Switch MCP to Smart Lazy -> creates backup & shows rollback button -> rollback restores Force Eager
    sr.querySelector('[data-custom-mcp-policy="global:plugin:agy-fast:fast:lazy"]').click();
    const rollbackBtn = await waitFor(() => sr.querySelector('[data-custom-mcp-rollback="global:plugin:agy-fast:fast"]'));
    assert.ok(rollbackBtn, 'Rollback button must appear after MCP policy change');
    assert.equal(
      sr.querySelector('[data-custom-mcp-policy="global:plugin:agy-fast:fast:lazy"]').getAttribute('data-active'),
      'true'
    );

    rollbackBtn.click();
    await waitFor(() => (
      sr.querySelector('[data-custom-mcp-policy="global:plugin:agy-fast:fast:eager"]')?.getAttribute('data-active') === 'true'
    ));
    assert.equal(sr.querySelector('[data-custom-mcp-rollback="global:plugin:agy-fast:fast"]'), null);

    // 4. Switch to Native View & back to Enhanced View via floating pill
    sr.querySelector('[data-view-mode="native"]').click();
    await waitFor(() => mainPage.getAttribute('data-agy-custom-mode') === 'native');
    assert.equal(enhancedRoot.hidden, true);
    const togglePillRoot = mainPage.querySelector('#agy-customizations-native-toggle-root');
    assert.ok(togglePillRoot);
    assert.equal(togglePillRoot.hidden, false);

    togglePillRoot.shadowRoot.querySelector('#agy-custom-enter-enhanced-btn').click();
    await waitFor(() => mainPage.getAttribute('data-agy-custom-mode') === 'enhanced');
    assert.equal(enhancedRoot.hidden, false);
    assert.equal(togglePillRoot.hidden, true);

    // 4b. Open Import/Install modal (local + market tabs) & verify market catalog loads
    sr.querySelector('#agy-custom-open-install-btn').click();
    assert.ok(sr.querySelector('#agy-custom-install-modal'));
    sr.querySelector('[data-install-tab="market"]').click();
    const marketRow = await waitFor(() => sr.querySelector('[data-custom-market-item="agy-daddy.sample-market"]'));
    assert.ok(marketRow, 'Market catalog item should render in install modal');
    sr.querySelector('#agy-custom-install-close').click();
    assert.equal(sr.querySelector('#agy-custom-install-modal'), null);

    // 4c. Topbar capsule & popover registered and interactive
    const hostShadow = doc.getElementById('agy-daddy-host')?.shadowRoot;
    const unitBtn = await waitFor(() => hostShadow?.querySelector('[data-unit-id="customizations-center"]'));
    assert.ok(unitBtn, 'Topbar unit must be registered');
    unitBtn.click();
    const popOpenBtn = await waitFor(() => hostShadow?.querySelector('#agy-custom-pop-open-center'));
    assert.ok(popOpenBtn, 'Popover must render open center button');

    // 5. Switch displayMode to standalone-page -> detaches native replacement and opens standalone full-page overlay
    const svcRes = await harness.rendererHost.mountPlugin('test.caller', {
      mount(ctx) {
        this._ctx = ctx;
      }
    });
    assert.ok(svcRes);
    const hostApi = harness.rendererHost;
    // Call via exported plugin service in renderer
    await harness.rendererHost.mountPlugin('test.custom.driver', {
      async mount(ctx) {
        await ctx.services.call('customizations', 'setDisplayMode', ['standalone-page']);
        await ctx.services.call('customizations', 'openCenter', []);
      }
    });

    await waitFor(() => {
      const ov = doc.querySelector('#agy-customizations-page-overlay');
      return ov && !ov.hidden;
    });
    assert.equal(mainPage.getAttribute('data-agy-custom-mode'), null, 'Standalone mode must not alter native container');
    const overlay = doc.querySelector('#agy-customizations-page-overlay');
    assert.ok(overlay.shadowRoot.querySelector('#agy-customization-center'));

    // Close overlay via close button
    overlay.shadowRoot.querySelector('#agy-custom-overlay-close-btn').click();
    assert.equal(overlay.hidden, true);

    // 6. In replace-native mode with no native container in DOM, openCenter auto-falls back to standalone overlay
    mainPage.remove();
    await harness.rendererHost.mountPlugin('test.custom.fallback', {
      async mount(ctx) {
        await ctx.services.call('customizations', 'setDisplayMode', ['replace-native']);
        const openRes = await ctx.services.call('customizations', 'openCenter', []);
        assert.equal(openRes.ok, true);
        assert.equal(openRes.mode, 'standalone-fallback');
      }
    });
    assert.equal(overlay.hidden, false);

    await harness.rendererHost.disposePlugin('test.caller');
    await harness.rendererHost.disposePlugin('test.custom.driver');
    await harness.rendererHost.disposePlugin('test.custom.fallback');

    await harness.unloadPlugin('agy-daddy.customizations');
    harness.assertCleanDispose('agy-daddy.customizations');
    assert.equal(doc.querySelector('#agy-customizations-page-overlay'), null);
  } finally {
    if (prevGeminiDir === undefined) delete process.env.AGY_DADDY_GEMINI_CONFIG_DIR;
    else process.env.AGY_DADDY_GEMINI_CONFIG_DIR = prevGeminiDir;
    await harness.cleanup();
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('renderer: 适配 Antigravity 2.36 sidebar-split + aux-pane-split 真实 DOM 结构，保留 40px 顶栏并原地替换下方内容区', () => {
  const { findNativeCustomizationsContainer } = require('../src/renderer');
  const doc = createMockDocument();

  // Build exact Antigravity 2.36 DOM tree: sidebar-split -> [sidebar, sash, rightPane -> agy-sheet -> aux-pane-split -> [primaryPane -> titlebar + contentBody]]
  const sidebarSplit = createMockElement('div', doc);
  sidebarSplit.setAttribute('data-testid', 'sidebar-split');
  sidebarSplit.className = 'relative flex w-full h-full outline-none';

  const leftCol = createMockElement('div', doc);
  leftCol.className = 'flex';
  const navRole = createMockElement('div', doc);
  navRole.setAttribute('role', 'navigation');
  navRole.className = 'h-full w-full flex flex-col pb-2 bg-sidebar';
  const navItems = createMockElement('div', doc);
  navItems.setAttribute('data-testid', 'sidebar-navigation-items');
  navRole.appendChild(navItems);
  leftCol.appendChild(navRole);

  const sashWrap = createMockElement('div', doc);
  sashWrap.className = 'flex-shrink-0 relative z-30 bg-transparent w-[1px] h-full';
  const sash = createMockElement('div', doc);
  sash.setAttribute('data-testid', 'sidebar-sash');
  sashWrap.appendChild(sash);

  const rightCol = createMockElement('div', doc);
  const sheet = createMockElement('div', doc);
  sheet.className = 'agy-sheet relative z-0 flex-1 flex min-w-0 min-h-0';
  const auxSplit = createMockElement('div', doc);
  auxSplit.setAttribute('data-testid', 'aux-pane-split');
  const primaryPane = createMockElement('div', doc);
  primaryPane.className = 'flex';
  const colOuter = createMockElement('div', doc);
  colOuter.className = 'flex-1 flex flex-col min-w-0 h-full';
  const colInner = createMockElement('div', doc);
  colInner.className = 'flex-1 flex flex-col min-w-0 min-h-0';

  const titlebarWrap = createMockElement('div', doc);
  titlebarWrap.className = 'shrink-0';
  const titlebar = createMockElement('div', doc);
  titlebar.className = 'flex w-full min-w-0 items-center justify-between @container/titlebar';
  const toolbar = createMockElement('div', doc);
  toolbar.setAttribute('data-testid', 'pane-titlebar-toolbar');
  titlebar.appendChild(toolbar);
  titlebarWrap.appendChild(titlebar);

  const pageBody = createMockElement('div', doc);
  pageBody.className = 'flex-1 min-h-0 flex flex-col';
  pageBody.setAttribute('data-marker', 'native-body');

  colInner.appendChild(titlebarWrap);
  colInner.appendChild(pageBody);
  colOuter.appendChild(colInner);
  primaryPane.appendChild(colOuter);
  auxSplit.appendChild(primaryPane);
  sheet.appendChild(auxSplit);
  rightCol.appendChild(sheet);

  sidebarSplit.appendChild(leftCol);
  sidebarSplit.appendChild(sashWrap);
  sidebarSplit.appendChild(rightCol);
  doc.body.appendChild(sidebarSplit);

  const found = findNativeCustomizationsContainer(doc);
  assert.equal(found, pageBody, 'Must select the flex-1 body directly below @container/titlebar so topbar remains intact');
});

test('bundlePluginRendererSource 可零依赖内联 customizations 渲染层供隔离世界执行', () => {
  const bundled = bundlePluginRendererSource(path.join(PLUGIN_DIR, 'src', 'renderer.js'), PLUGIN_DIR);
  assert.ok(bundled.length > 10000);
  const sandbox = { module: { exports: {} }, exports: {}, console };
  sandbox.exports = sandbox.module.exports;
  vm.runInNewContext(bundled, sandbox, { filename: 'customizations-browser-bundle.js' });
  assert.equal(typeof sandbox.module.exports.mount, 'function');
  assert.equal(typeof sandbox.module.exports.dispose, 'function');
});

test('renderer 回归: 重复 syncNative 与弹窗内部状态更新不得销毁重建弹窗外壳，防止持续闪烁', async () => {
  const fx = createTempFixture();
  const prevGeminiDir = process.env.AGY_DADDY_GEMINI_CONFIG_DIR;
  process.env.AGY_DADDY_GEMINI_CONFIG_DIR = fx.geminiConfigDir;

  const doc = createMockDocument();
  const mainPage = createMockElement('main', doc);
  mainPage.setAttribute('data-testid', 'customizations-page');
  doc.body.appendChild(mainPage);

  const harness = createMockHostHarness({
    document: doc,
    pageUrl: 'https://127.0.0.1:51410/customizations',
    onHostControl: async (routePath) => {
      if (routePath === '/host/plugins') {
        return {
          ok: true,
          catalog: [
            {
              id: 'agy-daddy.sample-market',
              displayName: 'Sample Market Plugin',
              description: 'Demo market entry',
              sourceId: 'official',
              sourceType: 'official',
              installSpec: '@agy-daddy/plugin-sample'
            }
          ]
        };
      }
      return { ok: true };
    }
  });

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR, { trustLevel: 'T0' });

    const enhancedRoot = await waitFor(() => mainPage.querySelector('#agy-customizations-enhanced-root'));
    const sr = enhancedRoot.shadowRoot;
    await waitFor(() => sr.querySelector('#agy-custom-open-install-btn'));

    // Open install modal
    sr.querySelector('#agy-custom-open-install-btn').click();
    const initialBackdrop = sr.querySelector('#agy-custom-install-modal-backdrop');
    const initialDialog = sr.querySelector('#agy-custom-install-modal');
    const initialCenter = sr.querySelector('#agy-customization-center');
    assert.ok(initialBackdrop, 'Install modal backdrop should open');
    assert.ok(initialDialog, 'Install modal dialog should open');

    // Repeated syncNative calls (simulating 1200ms poll, MutationObserver, click capture) must be no-op
    await harness.rendererHost.mountPlugin('test.sync.driver', {
      async mount(ctx) {
        await ctx.services.call('customizations', 'syncNative', []);
        await ctx.services.call('customizations', 'syncNative', []);
        await ctx.services.call('customizations', 'syncNative', []);
      }
    });
    assert.equal(sr.querySelector('#agy-customization-center'), initialCenter, 'syncNative must not rebuild mounted page DOM');
    assert.equal(sr.querySelector('#agy-custom-install-modal-backdrop'), initialBackdrop, 'syncNative must not recreate modal backdrop');
    assert.equal(sr.querySelector('#agy-custom-install-modal'), initialDialog, 'syncNative must not recreate modal dialog');

    // Switching tabs & scope inside modal must reuse modal shell (no cc-dialog-in replay flicker)
    sr.querySelector('[data-install-tab="market"]').click();
    await waitFor(() => sr.querySelector('[data-custom-market-item="agy-daddy.sample-market"]'));
    assert.equal(sr.querySelector('#agy-custom-install-modal-backdrop'), initialBackdrop, 'Tab switch must reuse backdrop');
    assert.equal(sr.querySelector('#agy-custom-install-modal'), initialDialog, 'Tab switch must reuse dialog');

    sr.querySelector('[data-install-scope="workspace"]').click();
    assert.equal(sr.querySelector('#agy-custom-install-modal-backdrop'), initialBackdrop, 'Scope switch must reuse backdrop');
    assert.equal(sr.querySelector('#agy-custom-install-modal'), initialDialog, 'Scope switch must reuse dialog');

    // Closing modal removes backdrop cleanly, reopening works
    sr.querySelector('#agy-custom-install-close').click();
    assert.equal(sr.querySelector('#agy-custom-install-modal-backdrop'), null);

    sr.querySelector('#agy-custom-open-install-btn').click();
    assert.ok(sr.querySelector('#agy-custom-install-modal'), 'Modal should reopen cleanly after close');

    await harness.rendererHost.disposePlugin('test.sync.driver');
    await harness.unloadPlugin('agy-daddy.customizations');
    harness.assertCleanDispose('agy-daddy.customizations');
  } finally {
    if (prevGeminiDir === undefined) delete process.env.AGY_DADDY_GEMINI_CONFIG_DIR;
    else process.env.AGY_DADDY_GEMINI_CONFIG_DIR = prevGeminiDir;
    await harness.cleanup();
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('renderer: 原生自定义项中“已安装”右侧展示单个进入增强版 Toggle 开关，悬停提示准确且不影响原布局与点击', async () => {
  const { findNativeInstalledAnchor } = require('../src/renderer');
  const fx = createTempFixture();
  const prevGeminiDir = process.env.AGY_DADDY_GEMINI_CONFIG_DIR;
  process.env.AGY_DADDY_GEMINI_CONFIG_DIR = fx.geminiConfigDir;

  const doc = createMockDocument();
  const mainPage = createMockElement('main', doc);
  mainPage.setAttribute('data-testid', 'customizations-page');
  mainPage.getBoundingClientRect = () => ({ left: 100, top: 40, right: 1100, bottom: 840, width: 1000, height: 800 });

  const headerRow = createMockElement('div', doc);
  const titleEl = createMockElement('h1', doc);
  titleEl.textContent = '自定义扩展';
  const segGroup = createMockElement('div', doc);
  segGroup.className = 'inline-flex items-center rounded-full border';
  segGroup.getBoundingClientRect = () => ({ left: 740, top: 84, right: 900, bottom: 116, width: 160, height: 32 });

  const marketTab = createMockElement('button', doc);
  marketTab.textContent = '插件市场';
  marketTab.getBoundingClientRect = () => ({ left: 742, top: 86, right: 820, bottom: 114, width: 78, height: 28 });

  const installedTab = createMockElement('button', doc);
  installedTab.textContent = '已安装';
  installedTab.getBoundingClientRect = () => ({ left: 822, top: 86, right: 898, bottom: 114, width: 76, height: 28 });
  let installedClickCount = 0;
  installedTab.addEventListener('click', () => { installedClickCount += 1; });

  segGroup.appendChild(marketTab);
  segGroup.appendChild(installedTab);
  headerRow.appendChild(titleEl);
  headerRow.appendChild(segGroup);
  mainPage.appendChild(headerRow);

  // Noise card badge also saying "已安装" should lose to segmented tablist option
  const cardBadge = createMockElement('button', doc);
  cardBadge.textContent = '已安装';
  mainPage.appendChild(cardBadge);
  doc.body.appendChild(mainPage);

  const detected = findNativeInstalledAnchor(mainPage);
  assert.ok(detected, 'Should find native Installed tab anchor');
  assert.equal(detected.installedEl, installedTab, 'Must prefer Installed tab paired with Marketplace');
  assert.equal(detected.anchorEl, segGroup, 'Must anchor outside segmented control border');

  const harness = createMockHostHarness({
    document: doc,
    pageUrl: 'https://127.0.0.1:51410/customizations'
  });

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR, { trustLevel: 'T0' });

    const enhancedRoot = await waitFor(() => mainPage.querySelector('#agy-customizations-enhanced-root'));
    const sr = enhancedRoot.shadowRoot;
    await waitFor(() => sr.querySelector('[data-view-mode="native"]'));

    // Switch to native view -> toggle switch appears anchored to the right of "已安装"
    sr.querySelector('[data-view-mode="native"]').click();
    await waitFor(() => mainPage.getAttribute('data-agy-custom-mode') === 'native');

    const toggleRoot = mainPage.querySelector('#agy-customizations-native-toggle-root');
    assert.ok(toggleRoot, 'Native toggle root must exist');
    assert.equal(toggleRoot.hidden, false);
    assert.equal(toggleRoot.getAttribute('data-anchored'), 'true');
    assert.equal(toggleRoot.getAttribute('data-anchor-target'), 'installed');
    // Positioned 10px to the right of segGroup (right=900, hostLeft=100 => left=810px) and vertically centered (centerY=100, hostTop=40 => top=60px)
    assert.equal(toggleRoot.style.getPropertyValue('left'), '810px');
    assert.equal(toggleRoot.style.getPropertyValue('top'), '60px');

    // Original layout & child order of native header & tablist remain completely untouched
    assert.equal(headerRow.children.length, 2);
    assert.equal(headerRow.children[0], titleEl);
    assert.equal(headerRow.children[1], segGroup);
    assert.equal(segGroup.children.length, 2);
    assert.equal(segGroup.children[0], marketTab);
    assert.equal(segGroup.children[1], installedTab);

    // Existing "已安装" tab click behavior remains intact
    installedTab.click();
    assert.equal(installedClickCount, 1);

    // Control is a single Toggle switch with hover tooltip "进入增强版"
    const switchEl = toggleRoot.shadowRoot.querySelector('#agy-custom-enter-enhanced-btn');
    const tooltipEl = toggleRoot.shadowRoot.querySelector('[role="tooltip"]');
    assert.ok(switchEl, 'Switch element must exist');
    assert.equal(switchEl.getAttribute('role'), 'switch');
    assert.equal(switchEl.getAttribute('aria-checked'), 'false');
    assert.equal(switchEl.getAttribute('aria-label'), '进入增强版');
    assert.equal(switchEl.getAttribute('data-tooltip'), '进入增强版');
    assert.ok(tooltipEl, 'Hover tooltip element must exist');
    assert.equal(tooltipEl.textContent, '进入增强版');

    // Clicking the switch toggles state to ON and enters enhanced view
    switchEl.click();
    await waitFor(() => mainPage.getAttribute('data-agy-custom-mode') === 'enhanced');
    assert.equal(switchEl.getAttribute('aria-checked'), 'true');
    assert.equal(toggleRoot.hidden, true);
    assert.equal(enhancedRoot.hidden, false);

    await harness.unloadPlugin('agy-daddy.customizations');
    harness.assertCleanDispose('agy-daddy.customizations');
  } finally {
    if (prevGeminiDir === undefined) delete process.env.AGY_DADDY_GEMINI_CONFIG_DIR;
    else process.env.AGY_DADDY_GEMINI_CONFIG_DIR = prevGeminiDir;
    await harness.cleanup();
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('renderer i18n: 中英文标题、上下文预算、技能/全局/软链标签完整多语言适配', async () => {
  const fx = createTempFixture();
  const prevGeminiDir = process.env.AGY_DADDY_GEMINI_CONFIG_DIR;
  process.env.AGY_DADDY_GEMINI_CONFIG_DIR = fx.geminiConfigDir;

  // Create a symlinked skill to verify Symlink / 软链 badge localization
  const linkedTarget = path.join(fx.root, 'linked-skill-src');
  fs.mkdirSync(linkedTarget, { recursive: true });
  fs.writeFileSync(path.join(linkedTarget, 'SKILL.md'), '---\nname: Linked Skill\ndescription: Symlinked skill\n---\n');
  fs.symlinkSync(linkedTarget, path.join(fx.geminiConfigDir, 'skills', 'linked-skill'), 'dir');

  const doc = createMockDocument();
  const mainPage = createMockElement('main', doc);
  mainPage.setAttribute('data-testid', 'customizations-page');
  doc.body.appendChild(mainPage);

  const harness = createMockHostHarness({
    document: doc,
    pageUrl: 'https://127.0.0.1:51410/customizations'
  });

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR, { trustLevel: 'T0' });

    const enhancedRoot = await waitFor(() => mainPage.querySelector('#agy-customizations-enhanced-root'));
    const sr = enhancedRoot.shadowRoot;
    await waitFor(() => sr.querySelector('[data-custom-card-id="global:skill:linked-skill"]'));

    // Default zh-CN assertions
    assert.equal(sr.querySelector('.cc-page-title').textContent, '自定义');
    assert.equal(sr.querySelector('#agy-custom-budget-card .cc-section-title').textContent, '上下文预算');
    assert.match(sr.querySelector('[data-custom-type="skills"]').textContent, /^技能 \(\d+\)$/);
    const zhCard = sr.querySelector('[data-custom-card-id="global:skill:linked-skill"]');
    const zhBadges = zhCard.querySelectorAll('.cc-card-badges .cc-chip').map((el) => el.textContent);
    assert.deepEqual(zhBadges, ['技能', '全局', '软链']);

    // Switch host locale state to en -> UI updates to English
    await harness.rendererHost.mountPlugin('test.locale.driver', {
      mount(ctx) {
        ctx.state.set('state:host.locale@1', { locale: 'en-US' });
      }
    });
    await waitFor(() => sr.querySelector('.cc-page-title')?.textContent === 'Customizations');
    assert.equal(sr.querySelector('#agy-custom-budget-card .cc-section-title').textContent, 'Context Budget');
    assert.match(sr.querySelector('[data-custom-type="skills"]').textContent, /^Skills \(\d+\)$/);
    const enCard = sr.querySelector('[data-custom-card-id="global:skill:linked-skill"]');
    const enBadges = enCard.querySelectorAll('.cc-card-badges .cc-chip').map((el) => el.textContent);
    assert.deepEqual(enBadges, ['Skill', 'Global', 'Symlink']);

    await harness.rendererHost.disposePlugin('test.locale.driver');
    await harness.unloadPlugin('agy-daddy.customizations');
    harness.assertCleanDispose('agy-daddy.customizations');
  } finally {
    if (prevGeminiDir === undefined) delete process.env.AGY_DADDY_GEMINI_CONFIG_DIR;
    else process.env.AGY_DADDY_GEMINI_CONFIG_DIR = prevGeminiDir;
    await harness.cleanup();
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('E2E 新能力全链路: 顶部开关、magpie 常驻错误与缓存发现、MCP 落位与编辑(GUI/JSON)、工作区禁用、批量启停、查看/打开与智能体', async () => {
  const fx = createTempFixture();
  const prevGeminiDir = process.env.AGY_DADDY_GEMINI_CONFIG_DIR;
  const prevCacheDir = process.env.AGY_DADDY_MCP_CACHE_DIR;
  const mcpCacheDir = path.join(fx.root, 'mcp-cache');
  fs.mkdirSync(mcpCacheDir, { recursive: true });
  process.env.AGY_DADDY_GEMINI_CONFIG_DIR = fx.geminiConfigDir;
  process.env.AGY_DADDY_MCP_CACHE_DIR = mcpCacheDir;

  // Seed global standalone mcp_config.json with a magpie-like HTTP server (tools: []) and a cached server
  fs.writeFileSync(
    path.join(fx.geminiConfigDir, 'mcp_config.json'),
    JSON.stringify({
      mcpServers: {
        magpie_empty: {
          serverUrl: 'http://127.0.0.1:1/unreachable-mcp',
          tools: []
        },
        magpie_cached: {
          serverUrl: 'http://127.0.0.1:1/cached-mcp',
          tools: []
        }
      }
    }, null, 2)
  );
  // Seed Antigravity local MCP schema cache for magpie_cached
  fs.mkdirSync(path.join(mcpCacheDir, 'magpie_cached'), { recursive: true });
  fs.writeFileSync(
    path.join(mcpCacheDir, 'magpie_cached', 'memory_search.json'),
    JSON.stringify({ name: 'memory_search', description: 'Search remembered user preferences' }, null, 2)
  );

  // Seed a global custom agent and a workspace custom agent
  fs.mkdirSync(path.join(fx.geminiConfigDir, 'agents'), { recursive: true });
  fs.writeFileSync(
    path.join(fx.geminiConfigDir, 'agents', 'reviewer.md'),
    '---\nname: code-reviewer\ndescription: Reviews code diffs\ntools: read_file, run_command\ncolor: cyan\n---\n# Reviewer\nCheck bugs.\n'
  );
  fs.mkdirSync(path.join(fx.workspaceRoot, '.agents', 'agents'), { recursive: true });
  fs.writeFileSync(
    path.join(fx.workspaceRoot, '.agents', 'agents', 'ws-helper.md'),
    '---\nname: ws-helper\ndescription: Workspace helper agent\ntools: read_file\n---\n# WS Helper\n'
  );

  const doc = createMockDocument();
  const mainPage = createMockElement('main', doc);
  mainPage.setAttribute('data-testid', 'customizations-page');
  doc.body.appendChild(mainPage);

  const harness = createMockHostHarness({
    document: doc,
    pageUrl: 'https://127.0.0.1:51410/customizations',
    onRpc: (method) => {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'ses-1': {
              status: 'CASCADE_RUN_STATUS_IDLE',
              lastModifiedTime: '2026-12-01T12:00:00Z',
              workspaces: [{ workspaceFolderAbsoluteUri: `file://${fx.workspaceRoot}` }]
            }
          }
        };
      }
      return { ok: true };
    }
  });

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR, { trustLevel: 'T0' });

    const enhancedRoot = await waitFor(() => mainPage.querySelector('#agy-customizations-enhanced-root'));
    const sr = enhancedRoot.shadowRoot;
    await waitFor(() => sr.querySelector('[data-custom-card-id="global:magpie_empty"]'));

    // 1. Header switch matches native toggle style & top workspace clutter is removed
    const headerSwitch = sr.querySelector('#agy-custom-exit-enhanced-btn');
    assert.ok(headerSwitch, 'Header toggle switch must exist');
    assert.equal(headerSwitch.getAttribute('role'), 'switch');
    assert.equal(headerSwitch.getAttribute('aria-checked'), 'true');
    assert.equal(sr.querySelector('#agy-custom-workspace-banner'), null, 'Workspace banner hidden in All scope');

    // Switching to Workspace scope shows workspace context banner
    sr.querySelector('[data-custom-scope="workspace"]').click();
    assert.ok(sr.querySelector('#agy-custom-workspace-banner'), 'Workspace banner appears in Workspace scope');
    sr.querySelector('[data-custom-scope="all"]').click();

    // 2. magpie_empty (HTTP, tools:[], unreachable, no cache) fails with clear inline reason
    sr.querySelector('[data-custom-mcp-policy="global:magpie_empty:eager"]').click();
    const inlineErr = await waitFor(() => sr.querySelector('[data-custom-mcp-error="global:magpie_empty"]'));
    assert.ok(inlineErr, 'Inline MCP policy failure reason must be rendered');
    assert.match(inlineErr.textContent, /未声明 tools|工具列表/);

    // magpie_cached discovers tools from Antigravity local MCP cache and switches to eager
    sr.querySelector('[data-custom-mcp-policy="global:magpie_cached:eager"]').click();
    await waitFor(() => sr.querySelector('[data-custom-mcp-policy="global:magpie_cached:eager"]')?.getAttribute('data-active') === 'true');

    // 3. MCP promote to workspace (.agents/mcp_config.json)
    const mcpPromoteBtn = sr.querySelector('[data-custom-promote="global:magpie_cached"]');
    assert.ok(mcpPromoteBtn, 'Global MCP must provide promote-to-workspace button');
    mcpPromoteBtn.click();
    await waitFor(() => sr.querySelector('[data-custom-card-id="workspace:magpie_cached"]'));
    assert.ok(fs.existsSync(path.join(fx.workspaceRoot, '.agents', 'mcp_config.json')));

    // 4. Workspace override disable on global skill & global MCP while global remains enabled
    const skillWsBtn = sr.querySelector('[data-custom-ws-override="global:skill:alpha-skill"]');
    assert.ok(skillWsBtn, 'Global skill must support workspace-only disable');
    skillWsBtn.click();
    await waitFor(() => {
      const card = sr.querySelector('[data-custom-card-id="global:skill:alpha-skill"]');
      return card && card.getAttribute('data-enabled') === 'true' && card.textContent.includes('本工作区已禁用');
    });
    const wsSkillsJson = JSON.parse(fs.readFileSync(path.join(fx.workspaceRoot, '.agents', 'skills.json'), 'utf8'));
    assert.ok(wsSkillsJson.exclude.includes('alpha-skill'));

    const mcpWsBtn = sr.querySelector('[data-custom-ws-override="global:magpie_empty"]');
    assert.ok(mcpWsBtn, 'Global MCP must support workspace-only disable');
    mcpWsBtn.click();
    await waitFor(() => {
      const card = sr.querySelector('[data-custom-card-id="global:magpie_empty"]');
      return card && card.getAttribute('data-enabled') === 'true' && card.textContent.includes('本工作区已禁用');
    });

    // 5. Status filters (All/Enabled/Disabled) + Checkbox Batch Disable & Enable
    sr.querySelector('[data-custom-type="skills"]').click();
    sr.querySelector('[data-custom-select="global:skill:alpha-skill"]').checked = true;
    sr.querySelector('[data-custom-select="global:skill:alpha-skill"]').dispatchEvent({ type: 'change' });
    sr.querySelector('[data-custom-select="workspace:skill:ws-skill"]').checked = true;
    sr.querySelector('[data-custom-select="workspace:skill:ws-skill"]').dispatchEvent({ type: 'change' });
    assert.ok(sr.querySelector('#agy-custom-batch-disable'));
    sr.querySelector('#agy-custom-batch-disable').click();
    await waitFor(() => sr.querySelector('[data-custom-card-id="global:skill:alpha-skill"]')?.getAttribute('data-enabled') === 'false');
    assert.equal(sr.querySelector('[data-custom-card-id="workspace:skill:ws-skill"]')?.getAttribute('data-enabled'), 'false');

    // Filter by Disabled status shows both; Enabled shows 0
    sr.querySelector('[data-custom-status="disabled"]').click();
    assert.ok(sr.querySelector('[data-custom-card-id="global:skill:alpha-skill"]'));
    sr.querySelector('[data-custom-status="enabled"]').click();
    assert.equal(sr.querySelector('[data-custom-card-id="global:skill:alpha-skill"]'), null);
    sr.querySelector('[data-custom-status="disabled"]').click();

    // Select all & batch re-enable
    sr.querySelector('#agy-custom-batch-select-all').click();
    sr.querySelector('#agy-custom-batch-enable').click();
    await waitFor(() => sr.querySelector('[data-custom-status="enabled"]')?.textContent.includes('(2)'));
    sr.querySelector('[data-custom-status="all"]').click();

    // 6. Skill View + Reveal, Rule View, Agent tab + View
    sr.querySelector('[data-custom-view="global:skill:alpha-skill"]').click();
    const skillContent = await waitFor(() => sr.querySelector('#agy-custom-viewer-content')?.textContent);
    assert.match(skillContent, /Alpha Skill/);
    sr.querySelector('#agy-custom-viewer-close').click();
    assert.equal(sr.querySelector('#agy-custom-viewer-modal'), null);

    // Reveal button (dryRun in test mode)
    sr.querySelector('[data-custom-reveal="global:skill:alpha-skill"]').click();
    await waitFor(() => sr.querySelector('#agy-custom-toast')?.textContent.includes('文件管理器'));

    // Rules View
    sr.querySelector('[data-custom-type="rules"]').click();
    sr.querySelector('[data-custom-view="global:rule:global-rule.md"]').click();
    const ruleContent = await waitFor(() => sr.querySelector('#agy-custom-viewer-content')?.textContent);
    assert.match(ruleContent, /Always write tests/);
    sr.querySelector('#agy-custom-viewer-close').click();

    // Agents & hooks do not consume context budget and must not render .cc-token-box
    sr.querySelector('[data-custom-type="agents"]').click();
    const agentCard = sr.querySelector('[data-custom-card-id="global:agent:reviewer.md"]');
    assert.ok(agentCard);
    assert.equal(agentCard.querySelector('.cc-token-box'), null, 'Agent card must not display context token bar');
    assert.ok(sr.querySelector('[data-custom-card-id="workspace:agent:ws-helper.md"]'));
    sr.querySelector('[data-custom-view="global:agent:reviewer.md"]').click();
    const agentContent = await waitFor(() => sr.querySelector('#agy-custom-viewer-content')?.textContent);
    assert.match(agentContent, /Check bugs/);
    sr.querySelector('#agy-custom-viewer-close').click();

    sr.querySelector('[data-custom-type="hooks"]').click();
    const hookCard = sr.querySelector('[data-custom-card-id="global:hook:preToolGuard"]');
    assert.ok(hookCard);
    assert.equal(hookCard.querySelector('.cc-token-box'), null, 'Hook card must not display context token bar');

    // 7. Card title single-line ellipsis + hover tooltip, MCP Details Modal & MCP Edit Modal
    sr.querySelector('[data-custom-type="mcp"]').click();
    const mcpCard = sr.querySelector('[data-custom-card-id="global:magpie_cached"]');
    const mcpTitleEl = mcpCard?.querySelector('.cc-card-title');
    assert.ok(mcpTitleEl, 'MCP card must render .cc-card-title');
    assert.equal(mcpTitleEl.getAttribute('title'), mcpTitleEl.textContent, 'Card title must expose full title on hover');
    const styleText = sr.querySelector('style')?.textContent || '';
    assert.match(styleText, /\.cc-card-title-group\s*\{[^}]*flex-wrap:\s*nowrap/);
    assert.match(styleText, /\.cc-card-title\s*\{[^}]*text-overflow:\s*ellipsis[^}]*white-space:\s*nowrap/);

    const detailsBtn = sr.querySelector('[data-custom-mcp-details="global:magpie_cached"]');
    assert.ok(detailsBtn, 'MCP card with tools must provide View Details button');
    detailsBtn.click();
    assert.ok(sr.querySelector('#agy-custom-mcp-details-modal'), 'MCP details modal must open');
    assert.ok(sr.querySelector('#agy-custom-mcp-details-list').textContent.includes('memory_search'));
    sr.querySelector('#agy-custom-mcp-details-close').click();
    assert.equal(sr.querySelector('#agy-custom-mcp-details-modal'), null);

    sr.querySelector('[data-custom-mcp-edit="global:magpie_empty"]').click();
    await waitFor(() => sr.querySelector('#agy-mcp-edit-url'));
    sr.querySelector('[data-mcp-editor-tab="json"]').click();
    const jsonTa = sr.querySelector('#agy-mcp-edit-json');
    assert.ok(jsonTa, 'JSON editor textarea must appear');
    jsonTa.value = JSON.stringify({
      serverUrl: 'http://127.0.0.1:3425/mcp/edited',
      tools: { edited_tool: { eager: true } }
    }, null, 2);
    jsonTa.dispatchEvent({ type: 'input' });
    sr.querySelector('#agy-custom-mcp-editor-save').click();
    await waitFor(() => sr.querySelector('#agy-custom-mcp-modal') === null);

    const savedCfg = JSON.parse(fs.readFileSync(path.join(fx.geminiConfigDir, 'mcp_config.json'), 'utf8'));
    assert.equal(savedCfg.mcpServers.magpie_empty.serverUrl, 'http://127.0.0.1:3425/mcp/edited');
    assert.equal(savedCfg.mcpServers.magpie_empty.tools.edited_tool.eager, true);

    await harness.unloadPlugin('agy-daddy.customizations');
    harness.assertCleanDispose('agy-daddy.customizations');
  } finally {
    if (prevGeminiDir === undefined) delete process.env.AGY_DADDY_GEMINI_CONFIG_DIR;
    else process.env.AGY_DADDY_GEMINI_CONFIG_DIR = prevGeminiDir;
    if (prevCacheDir === undefined) delete process.env.AGY_DADDY_MCP_CACHE_DIR;
    else process.env.AGY_DADDY_MCP_CACHE_DIR = prevCacheDir;
    await harness.cleanup();
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('E2E 插件技能来源展示、前往插件跳转与插件本工作区禁用联动', async () => {
  const fx = createTempFixture();
  const prevGeminiDir = process.env.AGY_DADDY_GEMINI_CONFIG_DIR;
  process.env.AGY_DADDY_GEMINI_CONFIG_DIR = fx.geminiConfigDir;

  // Seed a real plugin skill and a non-skill helper folder (references/) under plugin agy-fast/skills
  fs.mkdirSync(path.join(fx.geminiConfigDir, 'plugins', 'agy-fast', 'skills', 'fast-routing'), { recursive: true });
  fs.writeFileSync(
    path.join(fx.geminiConfigDir, 'plugins', 'agy-fast', 'skills', 'fast-routing', 'SKILL.md'),
    '---\nname: Fast Routing\ndescription: Bundled skill inside agy-fast plugin\n---\n# Fast Routing\n'
  );
  fs.mkdirSync(path.join(fx.geminiConfigDir, 'plugins', 'agy-fast', 'skills', 'references'), { recursive: true });
  fs.writeFileSync(
    path.join(fx.geminiConfigDir, 'plugins', 'agy-fast', 'skills', 'references', 'notes.md'),
    '# Helper doc (not a skill)\n'
  );

  const doc = createMockDocument();
  const mainPage = createMockElement('main', doc);
  mainPage.setAttribute('data-testid', 'customizations-page');
  doc.body.appendChild(mainPage);

  const harness = createMockHostHarness({
    document: doc,
    pageUrl: 'https://127.0.0.1:51410/customizations',
    onRpc: (method) => {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'ses-1': {
              status: 'CASCADE_RUN_STATUS_IDLE',
              lastModifiedTime: '2026-12-01T12:00:00Z',
              workspaces: [{ workspaceFolderAbsoluteUri: `file://${fx.workspaceRoot}` }]
            }
          }
        };
      }
      return { ok: true };
    }
  });

  try {
    // 1. Core scan & budget verification for plugin-bundled skills and plugin workspace override
    const opts = { geminiConfigDir: fx.geminiConfigDir, workspaceRoot: fx.workspaceRoot, stateDir: fx.stateDir, skipRpc: true };
    const before = buildUiPayload(await scanCustomizations(opts), opts);
    const bundledSkill = before.items.find((x) => x.id === 'global:plugin:agy-fast:skill:fast-routing');
    assert.ok(bundledSkill, 'Plugin-bundled skill must appear in skills list');
    assert.equal(bundledSkill.pluginName, 'agy-fast');
    assert.equal(bundledSkill.pluginDisplayName, 'Agy Fast');
    assert.equal(bundledSkill.canToggle, false);
    assert.equal(bundledSkill.canWorkspaceOverride, false);
    assert.equal(bundledSkill.canUninstall, false);
    assert.equal(
      before.items.find((x) => x.id === 'global:plugin:agy-fast:skill:references'),
      undefined,
      'Subfolders without SKILL.md must not be treated as plugin skills'
    );

    const pluginBefore = before.items.find((x) => x.id === 'global:plugin:agy-fast');
    assert.equal(pluginBefore.canWorkspaceOverride, true);

    // 2. UI E2E: render Skills tab -> verify plugin badge, hint, disabled toggle, and Go-to-Plugin button
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR, { trustLevel: 'T0' });

    const enhancedRoot = await waitFor(() => mainPage.querySelector('#agy-customizations-enhanced-root'));
    const sr = enhancedRoot.shadowRoot;
    await waitFor(() => sr.querySelector('[data-custom-card-id="global:plugin:agy-fast:skill:fast-routing"]'));

    sr.querySelector('[data-custom-type="skills"]').click();
    const skillCard = sr.querySelector('[data-custom-card-id="global:plugin:agy-fast:skill:fast-routing"]');
    assert.ok(skillCard, 'Bundled plugin skill card must render under Skills tab');
    assert.ok(skillCard.querySelector('[data-custom-plugin-source="agy-fast"]'), 'Plugin source badge must be visible');
    const hintEl = skillCard.querySelector('[data-custom-plugin-hint="global:plugin:agy-fast:skill:fast-routing"]');
    assert.ok(hintEl, 'Plugin-managed hint must be rendered on skill card');
    assert.match(hintEl.textContent, /插件/);
    const skillToggle = skillCard.querySelector('[data-custom-toggle="global:plugin:agy-fast:skill:fast-routing"]');
    assert.equal(skillToggle.disabled, true, 'Bundled plugin skill toggle must be disabled');
    assert.equal(skillCard.querySelector('[data-custom-select="global:plugin:agy-fast:skill:fast-routing"]'), null, 'Bundled plugin skill must not be batch-selectable');

    // Click "前往插件" jumps to Plugins tab filtered to agy-fast
    const gotoBtn = skillCard.querySelector('[data-custom-goto-plugin="agy-fast"]');
    assert.ok(gotoBtn, 'Go-to-plugin button must exist');
    gotoBtn.click();
    const pluginCard = await waitFor(() => sr.querySelector('[data-custom-card-id="global:plugin:agy-fast"]'));
    assert.ok(pluginCard, 'Clicking go-to-plugin must switch to Plugins tab and show the plugin card');

    // 3. Click "本工作区禁用" on the global plugin card
    const pluginWsBtn = pluginCard.querySelector('[data-custom-ws-override="global:plugin:agy-fast"]');
    assert.ok(pluginWsBtn, 'Global plugin card must provide workspace-only disable button');
    pluginWsBtn.click();
    await waitFor(() => {
      const card = sr.querySelector('[data-custom-card-id="global:plugin:agy-fast"]');
      return card && card.getAttribute('data-enabled') === 'true' && card.textContent.includes('本工作区已禁用');
    });

    const wsPluginsJson = JSON.parse(fs.readFileSync(path.join(fx.workspaceRoot, '.agents', 'plugins.json'), 'utf8'));
    assert.ok(wsPluginsJson.exclude.includes('agy-fast'), '.agents/plugins.json must exclude disabled plugin');
    const wsConfigJson = JSON.parse(fs.readFileSync(path.join(fx.workspaceRoot, '.agents', 'config.json'), 'utf8'));
    assert.equal(wsConfigJson.plugins['agy-fast'].enabled, false);

    // Budget deducts plugin + its bundled skill + its eager MCP when plugin is workspace-disabled
    const afterDisable = buildUiPayload(await scanCustomizations(opts), opts);
    const bundledSkillAfter = afterDisable.items.find((x) => x.id === 'global:plugin:agy-fast:skill:fast-routing');
    const bundledMcpAfter = afterDisable.items.find((x) => x.id === 'global:plugin:agy-fast:fast');
    assert.equal(bundledSkillAfter.workspaceDisabled, true, 'Bundled skill must inherit plugin workspaceDisabled');
    assert.equal(bundledMcpAfter.workspaceDisabled, true, 'Bundled MCP must inherit plugin workspaceDisabled');
    assert.equal(
      afterDisable.budgets.customizations.used,
      before.budgets.customizations.used - pluginBefore.tokens - bundledSkill.tokens - bundledMcpAfter.tokens
    );

    // Bundled skill card also reflects "本工作区已禁用"
    sr.querySelector('[data-custom-type="skills"]').click();
    const skillCardAfter = sr.querySelector('[data-custom-card-id="global:plugin:agy-fast:skill:fast-routing"]');
    assert.ok(skillCardAfter && skillCardAfter.textContent.includes('本工作区已禁用'));

    // Re-enable plugin in workspace restores budget & removes exclude
    sr.querySelector('[data-custom-type="plugins"]').click();
    sr.querySelector('[data-custom-ws-override="global:plugin:agy-fast"]').click();
    await waitFor(() => {
      const card = sr.querySelector('[data-custom-card-id="global:plugin:agy-fast"]');
      return card && !card.textContent.includes('本工作区已禁用');
    });
    const restored = buildUiPayload(await scanCustomizations(opts), opts);
    assert.equal(restored.budgets.customizations.used, before.budgets.customizations.used);

    await harness.unloadPlugin('agy-daddy.customizations');
    harness.assertCleanDispose('agy-daddy.customizations');
  } finally {
    if (prevGeminiDir === undefined) delete process.env.AGY_DADDY_GEMINI_CONFIG_DIR;
    else process.env.AGY_DADDY_GEMINI_CONFIG_DIR = prevGeminiDir;
    await harness.cleanup();
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});
