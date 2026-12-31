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
  detectActiveWorkspaceRoot,
  McpToolCallLedger,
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
const renderer = require('../src/renderer');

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
  const nativeMarketTab = createMockElement('a', doc);
  nativeMarketTab.setAttribute('data-testid', 'plugins-tab-browse');
  nativeMarketTab.setAttribute('href', '/customizations');
  nativeMarketTab.textContent = '插件市场';
  let nativeMarketClicks = 0;
  nativeMarketTab.addEventListener('click', () => {
    nativeMarketClicks += 1;
    nativeMarketTab.setAttribute('aria-selected', 'true');
  });
  mainPage.appendChild(nativeTitle);
  mainPage.appendChild(nativeMarketTab);

  layout.appendChild(aside);
  layout.appendChild(mainPage);
  doc.body.appendChild(layout);

  let hostPluginsCalls = 0;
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
        hostPluginsCalls += 1;
        return { ok: true, catalog: [] };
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

    // 4b. Open Import/Install modal & verify Option A: clicking Marketplace tab closes modal, switches to native view & clicks native Marketplace tab without calling /host/plugins
    sr.querySelector('#agy-custom-open-install-btn').click();
    assert.ok(sr.querySelector('#agy-custom-install-modal'));
    sr.querySelector('[data-install-tab="market"]').click();
    await waitFor(() => mainPage.getAttribute('data-agy-custom-mode') === 'native' && nativeMarketClicks === 1);
    assert.equal(sr.querySelector('#agy-custom-install-modal'), null, 'Install modal must close when switching to native Marketplace');
    assert.equal(enhancedRoot.hidden, true, 'Enhanced overlay must hide in native view');
    assert.equal(togglePillRoot.hidden, false, 'Top-right native/enhanced toggle must remain visible');
    assert.equal(nativeMarketClicks, 1, 'Native Marketplace tab must be clicked');
    assert.equal(hostPluginsCalls, 0, 'Must NOT call /host/plugins when opening Marketplace');
    togglePillRoot.shadowRoot.querySelector('#agy-custom-enter-enhanced-btn').click();
    await waitFor(() => mainPage.getAttribute('data-agy-custom-mode') === 'enhanced');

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

    // Switching scope inside modal must reuse modal shell (no cc-dialog-in replay flicker)
    sr.querySelector('[data-install-scope="workspace"]').click();
    assert.equal(sr.querySelector('#agy-custom-install-modal-backdrop'), initialBackdrop, 'Scope switch must reuse backdrop');
    assert.equal(sr.querySelector('#agy-custom-install-modal'), initialDialog, 'Scope switch must reuse dialog');

    sr.querySelector('[data-install-scope="global"]').click();
    assert.equal(sr.querySelector('#agy-custom-install-modal-backdrop'), initialBackdrop, 'Scope switch back must reuse backdrop');
    assert.equal(sr.querySelector('#agy-custom-install-modal'), initialDialog, 'Scope switch back must reuse dialog');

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
    assert.equal(sr.querySelector('.cc-page-title').textContent, '插件增强');
    assert.equal(sr.querySelector('#agy-custom-budget-card .cc-section-title').textContent, '上下文预算');
    assert.match(sr.querySelector('[data-custom-type="skills"]').textContent, /^技能 \(\d+\)$/);
    const zhCard = sr.querySelector('[data-custom-card-id="global:skill:linked-skill"]');
    const zhBadges = zhCard.querySelectorAll('.cc-card-badges .cc-chip').map((el) => el.textContent);
    assert.deepEqual(zhBadges, ['技能', '全局', '本地链接']);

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
    assert.deepEqual(enBadges, ['Skill', 'Global', 'Linked']);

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

test('E2E 工作区探测加固：冷启动空工作区提示与进入页面自动重扫 + 切换工作区刷新不钉死旧路径', async () => {
  const fx = createTempFixture();
  const wsRoot2 = path.join(fx.root, 'workspace-beta');
  fs.mkdirSync(path.join(wsRoot2, '.agents', 'skills'), { recursive: true });
  const prevGeminiDir = process.env.AGY_DADDY_GEMINI_CONFIG_DIR;
  process.env.AGY_DADDY_GEMINI_CONFIG_DIR = fx.geminiConfigDir;

  // 1. Unit: detectActiveWorkspaceRoot sends antigravity metadata + 6000ms timeout + retryOnTimeout:true
  let capturedRpcCall = null;
  const detected = await detectActiveWorkspaceRoot({
    rpc: {
      async call(method, body, opts) {
        capturedRpcCall = { method, body, opts };
        return {
          trajectorySummaries: {
            'ses-unit': {
              status: 'CASCADE_RUN_STATUS_RUNNING',
              lastModifiedTime: '2026-12-02T08:00:00Z',
              workspaces: [{ workspaceFolderAbsoluteUri: `file://${fx.workspaceRoot}` }]
            }
          }
        };
      }
    }
  });
  assert.equal(detected.root, path.resolve(fx.workspaceRoot));
  assert.equal(detected.source, 'rpc-trajectory');
  assert.equal(capturedRpcCall?.method, 'GetAllCascadeTrajectories');
  assert.deepEqual(capturedRpcCall?.body, { metadata: { ideName: 'antigravity', extensionName: 'antigravity' } });
  assert.equal(capturedRpcCall?.opts?.timeoutMs, 6000);
  assert.equal(capturedRpcCall?.opts?.retryOnTimeout, true);

  // 2. E2E: Startup without active workspace -> disabled promote button shows Shadow DOM tooltip;
  //         later entering /customizations auto-redetects workspace; Refresh picks up switched workspace.
  const doc = createMockDocument();
  const mainPage = createMockElement('main', doc);
  mainPage.setAttribute('data-testid', 'customizations-page');
  doc.body.appendChild(mainPage);

  let activeRpcWorkspace = null;
  let rpcCount = 0;

  const harness = createMockHostHarness({
    document: doc,
    pageUrl: 'https://127.0.0.1:51410/customizations',
    onRpc: (method) => {
      if (method === 'GetAllCascadeTrajectories') {
        rpcCount += 1;
        if (!activeRpcWorkspace) {
          return { trajectorySummaries: {} };
        }
        return {
          trajectorySummaries: {
            'ses-live': {
              status: 'CASCADE_RUN_STATUS_RUNNING',
              lastModifiedTime: '2026-12-02T08:30:00Z',
              workspaces: [{ workspaceFolderAbsoluteUri: `file://${activeRpcWorkspace}` }]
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

    // Initial scan has no active workspace -> promote button is disabled with custom Shadow DOM tooltip
    const disabledPromoteBtn = await waitFor(() => {
      const btn = sr.querySelector('[data-custom-promote="global:skill:alpha-skill"]');
      return btn && btn.disabled ? btn : null;
    });
    assert.equal(disabledPromoteBtn.disabled, true);
    const wrap = disabledPromoteBtn.parentElement;
    assert.ok(wrap && wrap.className.includes('cc-btn-tooltip-wrap'), 'Promote button must be wrapped in tooltip container');
    assert.equal(wrap.getAttribute('data-disabled'), 'true');
    assert.match(wrap.getAttribute('title') || '', /未检测到活动工作区路径/);
    const tipEl = sr.querySelector('[data-custom-promote-tooltip="global:skill:alpha-skill"]');
    assert.ok(tipEl, 'Custom Shadow DOM tooltip element must exist for disabled promote button');
    assert.equal(tipEl.getAttribute('role'), 'tooltip');
    assert.match(tipEl.textContent, /未检测到活动工作区路径/);

    // Simulate user switching away (native mode) then opening a workspace & re-entering enhanced view
    sr.querySelector('#agy-custom-exit-enhanced-btn').click();
    await waitFor(() => mainPage.getAttribute('data-agy-custom-mode') === 'native');

    activeRpcWorkspace = fx.workspaceRoot;
    const countBeforeReenter = rpcCount;
    const toggleRoot = mainPage.querySelector('#agy-customizations-native-toggle-root');
    const enterBtn = toggleRoot?.shadowRoot?.querySelector('#agy-custom-enter-enhanced-btn');
    assert.ok(enterBtn, 'Native view toggle button must exist');
    enterBtn.click();

    // Entering enhanced view must auto-redetect workspace without manual Refresh
    await waitFor(() => {
      const btn = sr.querySelector('[data-custom-promote="global:skill:alpha-skill"]');
      return rpcCount > countBeforeReenter && btn && !btn.disabled;
    });
    const enabledPromoteBtn = sr.querySelector('[data-custom-promote="global:skill:alpha-skill"]');
    assert.equal(enabledPromoteBtn.disabled, false, 'Promote button must become enabled automatically on entering enhanced view');
    assert.equal(enabledPromoteBtn.parentElement.getAttribute('data-disabled'), 'false');

    // Switch active workspace on RPC & click Refresh -> must redetect wsRoot2 instead of pinning workspace-alpha
    sr.querySelector('[data-custom-scope="workspace"]').click();
    await waitFor(() => {
      const banner = sr.querySelector('#agy-custom-workspace-banner');
      return banner && banner.textContent.includes('workspace-alpha');
    });

    activeRpcWorkspace = wsRoot2;
    sr.querySelector('#agy-custom-refresh-btn').click();
    await waitFor(() => {
      const banner = sr.querySelector('#agy-custom-workspace-banner');
      return banner && banner.textContent.includes('workspace-beta');
    });

    await harness.unloadPlugin('agy-daddy.customizations');
    harness.assertCleanDispose('agy-daddy.customizations');
  } finally {
    if (prevGeminiDir === undefined) delete process.env.AGY_DADDY_GEMINI_CONFIG_DIR;
    else process.env.AGY_DADDY_GEMINI_CONFIG_DIR = prevGeminiDir;
    await harness.cleanup();
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('E2E 顶栏胶囊浮窗：移除 MCP 策略快捷切换，展示预算/资产分布/MCP 统计/Top3 与空态/错误态', async () => {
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
    onRpc: (method) => {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'ses-pop': {
              status: 'CASCADE_RUN_STATUS_RUNNING',
              lastModifiedTime: '2026-12-02T09:00:00Z',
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
    await waitFor(() => enhancedRoot.shadowRoot.querySelector('[data-custom-card-id="global:skill:alpha-skill"]'));

    const hostShadow = doc.getElementById('agy-daddy-host')?.shadowRoot;
    const unitBtn = await waitFor(() => hostShadow?.querySelector('[data-unit-id="customizations-center"]'));
    assert.ok(unitBtn, 'Topbar capsule button must exist');

    // Open popover
    unitBtn.click();
    const popRoot = await waitFor(() => hostShadow?.querySelector('.agy-cc-pop'));
    assert.ok(popRoot, 'Popover content must render on capsule click');

    // 1. Old MCP quick switch must be completely gone
    assert.equal(popRoot.querySelector('[data-pop-mcp-toggle]'), null, 'Old MCP quick toggle buttons must be removed');
    assert.equal(popRoot.textContent.includes('MCP 加载策略快捷切换'), false, 'Old MCP quick switch title must be removed');

    // 2. Header workspace & active ratio
    const wsEl = popRoot.querySelector('[data-pop-workspace]');
    assert.ok(wsEl && wsEl.textContent.includes('workspace-alpha'), 'Popover must show active workspace name');
    const activeEl = popRoot.querySelector('[data-pop-active-summary]');
    assert.ok(activeEl && /\d+\/\d+/.test(activeEl.getAttribute('data-pop-active-summary') || ''), 'Popover must show active/total ratio');

    // 3. Rules independent budget & scope KPIs
    assert.ok(popRoot.querySelector('[data-pop-stats="rules-budget"]'), 'Popover must display rules independent budget');
    assert.ok(popRoot.querySelector('[data-pop-kpi="global"]'), 'Popover must display global count');
    assert.ok(popRoot.querySelector('[data-pop-kpi="workspace"]'), 'Popover must display workspace count');
    assert.ok(popRoot.querySelector('[data-pop-kpi="excluded"]'), 'Popover must display excluded count');

    // 4. Asset breakdown covers all 6 asset kinds
    const kindSec = popRoot.querySelector('[data-pop-stats="kinds"]');
    assert.ok(kindSec, 'Popover must render asset breakdown section');
    for (const kind of ['skills', 'mcp', 'plugins', 'rules', 'agents', 'hooks']) {
      const cell = kindSec.querySelector(`[data-pop-kind="${kind}"]`);
      assert.ok(cell, `Asset breakdown must include ${kind}`);
      assert.match(cell.textContent, /\d+\/\d+/);
    }

    // 5. MCP servers & tools statistics
    const mcpSec = popRoot.querySelector('[data-pop-stats="mcp"]');
    assert.ok(mcpSec, 'Popover must render MCP overview section');
    const serversKpi = mcpSec.querySelector('[data-pop-mcp-kpi="servers"]');
    const toolsKpi = mcpSec.querySelector('[data-pop-mcp-kpi="tools"]');
    const splitKpi = mcpSec.querySelector('[data-pop-mcp-kpi="split"]');
    assert.ok(serversKpi && toolsKpi && splitKpi);
    assert.match(serversKpi.textContent, /1\/1/);
    assert.match(toolsKpi.textContent, /3/);
    assert.match(splitKpi.textContent, /3 \/ 0/);

    // 6. MCP Tool Calls section replaces Top 3 Context Consumers:
    //    initially empty -> receives incremental telemetry:mcp-tool-calls@1 events -> deduplicates & ranks accurately
    assert.equal(popRoot.querySelector('[data-pop-stats="top-consumers"]'), null, 'Old Top 3 context consumers section must be removed');
    const callsSec = popRoot.querySelector('[data-pop-stats="mcp-calls"]');
    assert.ok(callsSec, 'Popover must render MCP tool call stats section');
    assert.ok(callsSec.querySelector('[data-pop-mcp-calls-empty]'), 'Empty hint must show before any MCP calls arrive');

    // Emit incremental MCP tool calls onto host telemetry channel (including duplicate callId to test dedup)
    harness.bus.emitEvent('agy-daddy.context', 'telemetry:mcp-tool-calls@1', {
      cascadeId: 'ses-pop',
      calls: [
        { callId: 'c1', rawToolName: 'mcp_agy-fast_fast_batch_search', serverName: 'agy-fast', toolName: 'fast_batch_search', timestamp: Date.now() - 3000 },
        { callId: 'c2', rawToolName: 'mcp_agy-fast_fast_batch_search', serverName: 'agy-fast', toolName: 'fast_batch_search', timestamp: Date.now() - 2000 },
        { callId: 'c2', rawToolName: 'mcp_agy-fast_fast_batch_search', serverName: 'agy-fast', toolName: 'fast_batch_search', timestamp: Date.now() - 2000 },
        { callId: 'c3', serverName: 'magpie', toolName: 'memory_search', timestamp: Date.now() - 1000 }
      ]
    });

    // Sync pushed sticky state to rendererHost (mirrors host daemon bus -> renderer bridge)
    const pushedSummary = await waitFor(() => {
      const s = harness.bus.getState('state:customizations.summary@1')?.value;
      return s?.mcpCallStats?.totalCalls === 3 ? s : null;
    });
    assert.equal(pushedSummary.mcpCallStats.totalCalls, 3, 'Duplicate callId c2 must be deduplicated');
    assert.equal(pushedSummary.mcpCallStats.topTools[0].toolName, 'batch_search', 'Configured agy-fast/fast tool name must resolve cleanly');
    assert.equal(pushedSummary.mcpCallStats.topTools[0].serverName, 'agy-fast/fast');
    assert.equal(pushedSummary.mcpCallStats.topTools[0].count, 2);
    assert.equal(pushedSummary.mcpCallStats.topTools[1].toolName, 'memory_search');
    assert.equal(pushedSummary.mcpCallStats.topTools[1].count, 1);

    harness.rendererHost.setStickyState('state:customizations.summary@1', pushedSummary);

    await waitFor(() => {
      const totalBadge = hostShadow?.querySelector('[data-pop-mcp-calls-total]');
      return totalBadge && totalBadge.getAttribute('data-pop-mcp-calls-total') === '3';
    });
    const callRows = hostShadow.querySelectorAll('[data-pop-mcp-call-item]');
    assert.equal(callRows.length, 2, 'Popover must list 2 distinct called MCP tools');
    assert.match(callRows[0].textContent, /batch_search/);
    assert.match(callRows[0].textContent, /2 次/);
    assert.match(callRows[1].textContent, /memory_search/);
    assert.match(callRows[1].textContent, /1 次/);

    // 7. Close popover by toggling capsule button again, then reopen
    unitBtn.click();
    unitBtn.click();
    const reopenedOpenBtn = await waitFor(() => hostShadow?.querySelector('#agy-custom-pop-open-center'));
    assert.ok(reopenedOpenBtn, 'Popover must remain toggleable and render open center CTA');

    await harness.unloadPlugin('agy-daddy.customizations');
    harness.assertCleanDispose('agy-daddy.customizations');
  } finally {
    if (prevGeminiDir === undefined) delete process.env.AGY_DADDY_GEMINI_CONFIG_DIR;
    else process.env.AGY_DADDY_GEMINI_CONFIG_DIR = prevGeminiDir;
    await harness.cleanup();
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('core: McpToolCallLedger 持久化落盘与重启后去重累加', () => {
  let persisted = null;
  const memStorage = {
    readJson: () => ({ data: persisted ? JSON.parse(JSON.stringify(persisted)) : null, corrupted: false }),
    writeJson: (_file, val) => { persisted = JSON.parse(JSON.stringify(val)); }
  };

  const ledger1 = new McpToolCallLedger(memStorage);
  ledger1.load();
  const r1 = ledger1.recordCalls([
    { callId: 'k-1', serverName: 'magpie', toolName: 'search', timestamp: 1000 },
    { callId: 'k-2', serverName: 'magpie', toolName: 'search', timestamp: 2000 },
    { callId: 'k-1', serverName: 'magpie', toolName: 'search', timestamp: 1000 }
  ]);
  assert.equal(r1.changed, true);
  assert.equal(r1.addedCount, 2);
  assert.equal(r1.totalCalls, 2);

  // Reload into a fresh ledger instance -> old callIds ignored, new callIds increment
  const ledger2 = new McpToolCallLedger(memStorage);
  ledger2.load();
  assert.equal(ledger2.getSummary().totalCalls, 2);
  const r2 = ledger2.recordCalls([
    { callId: 'k-2', serverName: 'magpie', toolName: 'search', timestamp: 2000 },
    { callId: 'k-3', serverName: 'github', toolName: 'list_issues', timestamp: 3000 }
  ]);
  assert.equal(r2.addedCount, 1);
  const summary = ledger2.getSummary();
  assert.equal(summary.totalCalls, 3);
  assert.equal(summary.uniqueTools, 2);
  assert.equal(summary.topTools[0].toolName, 'search');
  assert.equal(summary.topTools[0].count, 2);
  assert.equal(summary.topTools[1].toolName, 'list_issues');
  assert.equal(summary.topTools[1].count, 1);
});

test('renderer 顶栏浮窗边界态：无资产空态与扫描异常重试态', async () => {
  const rendererMod = require('../src/renderer');
  const doc = createMockDocument();
  let popoverRenderFn = null;
  let scanMode = 'error';
  let scanCalls = 0;
  const popContainer = createMockElement('div', doc);

  const mockCtx = {
    document: doc,
    window: { location: { pathname: '/', href: 'https://127.0.0.1:51410/' }, addEventListener() {}, removeEventListener() {} },
    state: {
      get: (key) => {
        if (key === 'state:host.locale@1') return { locale: 'zh-CN' };
        if (key === 'state:host.theme@1') return { theme: 'dark' };
        return null;
      }
    },
    settings: { get: () => ({ displayMode: 'replace-native', viewMode: 'enhanced', showTopbarUnit: true, tokenBudget: 20000 }) },
    styles: { inject: () => () => {} },
    topbar: {
      registerUnit: () => () => {},
      updateUnit: () => {},
      registerPopover: (cfg) => {
        popoverRenderFn = cfg.render;
        return { toggle() {}, dispose() {} };
      }
    },
    bridge: {
      async post(route) {
        if (route === '/scan') {
          scanCalls += 1;
          if (scanMode === 'error') throw new Error('daemon offline');
          return {
            ok: true,
            workspacePath: '',
            workspaceName: '',
            items: [],
            budgets: {
              customizations: { limit: 20000, used: 0, warnThreshold: 16000, excludedCount: 0 },
              rules: { limit: 20000, used: 0, warnThreshold: 16000, excludedCount: 0 }
            }
          };
        }
        return { ok: true };
      }
    }
  };

  await rendererMod.mount(mockCtx);
  try {
    assert.equal(typeof popoverRenderFn, 'function');
    popoverRenderFn(popContainer);

    // Wait for initial failing scan -> error state + retry button
    const retryBtn = await waitFor(() => popContainer.querySelector('[data-pop-retry]'));
    assert.ok(popContainer.querySelector('[data-pop-state="error"]'), 'Error state must be rendered on scan failure');
    assert.match(popContainer.textContent, /daemon offline/);

    // Switch scan to return empty items and click Retry -> empty state rendered, error cleared
    scanMode = 'empty';
    const beforeRetry = scanCalls;
    retryBtn.click();
    await waitFor(() => scanCalls > beforeRetry && popContainer.querySelector('[data-pop-state="empty"]'));
    assert.equal(popContainer.querySelector('[data-pop-state="error"]'), null, 'Error banner must clear after retry succeeds');
    assert.match(popContainer.textContent, /暂无自定义项资产/);
    assert.equal(popContainer.querySelector('[data-pop-stats="mcp"]'), null, 'MCP section must stay hidden when 0 items');
    assert.equal(popContainer.querySelector('[data-pop-mcp-toggle]'), null);
  } finally {
    rendererMod.dispose();
  }
});

test('E2E 原生设置「管理项目文件夹与设置」页注入跳转入口：点击关闭设置并直达该项目增强自定义视图', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-custom-sp-e2e-'));
  const stateDir = path.join(tmpRoot, 'state');
  const projectDir = path.join(tmpRoot, 'demo-project');
  const skillDir = path.join(projectDir, '.agents', 'skills', 'proj-demo-skill');
  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '# Project Demo Skill\nWorkspace-specific skill.\n', 'utf8');

  const harness = createMockHostHarness({ stateDir });
  try {
    const doc = harness.mockDoc;

    // 构造原生 /customizations 容器（点击入口后通过 navigatePath 跳转并原地替换）
    const nativeMain = createMockElement('main', doc);
    nativeMain.setAttribute('data-testid', 'customizations-page');
    nativeMain.textContent = 'Native Customizations';
    doc.body.appendChild(nativeMain);

    // 构造 Antigravity 原生设置弹窗 -> 项目「管理项目文件夹与设置。」页面
    const modalWrap = createMockElement('div', doc);
    modalWrap.className = 'relative w-full h-full flex flex-col overflow-hidden';
    const splitRow = createMockElement('div', doc);
    splitRow.className = 'flex-1 min-h-0 w-full relative flex';

    const sidebar = createMockElement('div', doc);
    sidebar.setAttribute('data-testid', 'settings-sidebar');
    const closeBtn = createMockElement('button', doc);
    closeBtn.setAttribute('data-testid', 'close-settings-button');
    closeBtn.setAttribute('aria-label', 'Close Settings');
    let settingsClosedCount = 0;
    closeBtn.addEventListener('click', () => {
      settingsClosedCount += 1;
      modalWrap.remove();
    });
    sidebar.appendChild(closeBtn);

    const scrollList = createMockElement('div', doc);
    scrollList.className = 'flex-1 flex flex-col gap-1 py-3 overflow-y-auto';
    const projectsHead = createMockElement('div', doc);
    projectsHead.className = 'px-4 mt-2';
    projectsHead.textContent = 'Projects';
    scrollList.appendChild(projectsHead);
    const projNavBtn = createMockElement('button', doc);
    projNavBtn.setAttribute('aria-current', 'page');
    projNavBtn.textContent = 'demo-project';
    scrollList.appendChild(projNavBtn);
    sidebar.appendChild(scrollList);

    const rightPane = createMockElement('div', doc);
    rightPane.className = 'relative w-full h-full min-h-0 flex-grow flex flex-col';
    const scrollContent = createMockElement('div', doc);
    scrollContent.className = 'flex w-full h-full overflow-auto min-h-0';
    const column = createMockElement('div', doc);
    column.className = 'max-w-3xl mx-auto w-full flex flex-col gap-4';

    const header = createMockElement('div', doc);
    const h1 = createMockElement('h1', doc);
    h1.textContent = 'demo-project';
    const subtitle = createMockElement('p', doc);
    subtitle.textContent = '管理项目文件夹与设置。';
    subtitle.setAttribute('data-agy-orig-text', 'Manage project folders and settings.');
    header.appendChild(h1);
    header.appendChild(subtitle);

    const foldersSection = createMockElement('section', doc);
    const foldersTitle = createMockElement('h3', doc);
    foldersTitle.textContent = '项目文件夹';
    foldersTitle.setAttribute('data-agy-orig-text', 'Project Folders');
    const folderPathEl = createMockElement('span', doc);
    folderPathEl.textContent = projectDir;
    const addFolderBtn = createMockElement('button', doc);
    addFolderBtn.textContent = '+ 添加项目文件夹';
    addFolderBtn.setAttribute('data-agy-orig-text', '+ Add Project Folder');
    foldersSection.appendChild(foldersTitle);
    foldersSection.appendChild(folderPathEl);
    foldersSection.appendChild(addFolderBtn);

    column.appendChild(header);
    column.appendChild(foldersSection);
    scrollContent.appendChild(column);
    rightPane.appendChild(scrollContent);
    splitRow.appendChild(sidebar);
    splitRow.appendChild(rightPane);
    modalWrap.appendChild(splitRow);
    doc.body.appendChild(modalWrap);

    await harness.loadAndRunPlugin(PLUGIN_DIR, {
      trustLevel: 'T0',
      grantedPermissions: [
        'dom:read',
        'dom:write',
        'rpc:read',
        'bridge:route',
        'fs:plugin-data',
        'fs:user-files',
        'process:spawn',
        'host:control'
      ]
    });

    harness.rendererHost.syncNativeSettings();
    const injectedHost = await waitFor(() =>
      doc.querySelector('[data-agy-slot="settings-page:agy-daddy.customizations:project-customizations-entry"]')
    );
    assert.ok(injectedHost, 'Project settings page must contain injected customizations entry');
    assert.equal(column.children.indexOf(injectedHost), column.children.indexOf(header) + 1);
    assert.equal(injectedHost.shadowRoot.querySelector('.ag-sp-title')?.textContent, '技能与扩展');

    const jumpBtn = injectedHost.shadowRoot.querySelector('[data-agy-settings-btn="open-enhanced"]');
    assert.ok(jumpBtn, 'Injected entry must expose primary jump button');
    assert.equal(jumpBtn.getAttribute('data-variant'), 'primary');

    // 先将视图模式置为 native，验证点击入口后会强制切入增强视图并打开该项目的自定义项
    await harness.updatePluginSettings('agy-daddy.customizations', { viewMode: 'native' });
    jumpBtn.click();

    await waitFor(() => settingsClosedCount === 1);
    const enhancedRoot = await waitFor(() => {
      const el = doc.getElementById('agy-customizations-enhanced-root');
      return el && !el.hidden ? el : null;
    });
    assert.ok(enhancedRoot, 'Clicking project settings entry must open enhanced customizations view');
    assert.equal(nativeMain.getAttribute('data-agy-custom-mode'), 'enhanced');

    // 验证已自动按该项目的文件夹路径完成扫描并展示工作区技能
    await waitFor(() => {
      const text = enhancedRoot.shadowRoot?.textContent || '';
      return text.includes('demo-project') && text.includes('proj-demo-skill');
    });

    await harness.unloadPlugin('agy-daddy.customizations');
    harness.assertCleanDispose('agy-daddy.customizations');
  } finally {
    await harness.cleanup();
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
  }
});

test('显示层级不变量：自定义项增强中心各视图层 z-index 严格高于对话栏增强插件且不截断内部弹窗', () => {
  const { HOST_TOGGLE_CSS, SHADOW_CSS } = require('../src/styles');
  const { CHAT_NAV_STYLES } = require('../../agy-daddy-plugin-chat-nav/src/styles');

  const chatNavMaxZ = Math.max(...Array.from(CHAT_NAV_STYLES.matchAll(/z-index:\s*(\d+)/g), (m) => Number(m[1])));
  const pageShellMatch = SHADOW_CSS.match(/\.cc-page-shell\s*\{[\s\S]*?\}/);
  assert.ok(pageShellMatch, '.cc-page-shell rule must exist');
  assert.match(pageShellMatch[0], /position:\s*relative;/);
  const pageShellZ = Number(pageShellMatch[0].match(/z-index:\s*(\d+)/)?.[1]);
  assert.ok(Number.isFinite(pageShellZ) && pageShellZ > chatNavMaxZ, `cc-page-shell z-index (${pageShellZ}) must exceed chat-nav max (${chatNavMaxZ})`);

  const enhancedRootMatch = HOST_TOGGLE_CSS.match(/#agy-customizations-enhanced-root\s*\{[\s\S]*?\}/);
  assert.ok(enhancedRootMatch, '#agy-customizations-enhanced-root rule must exist');
  assert.equal(/z-index\s*:/.test(enhancedRootMatch[0]), false, '#agy-customizations-enhanced-root must stay z-index: auto so .cc-modal-backdrop (z-index: 60) is not trapped');

  const nativeToggleZ = Number(HOST_TOGGLE_CSS.match(/#agy-customizations-native-toggle-root\s*\{[\s\S]*?z-index:\s*(\d+)/)?.[1]);
  const modalBackdropZ = Number(SHADOW_CSS.match(/\.cc-modal-backdrop\s*\{[\s\S]*?z-index:\s*(\d+)/)?.[1]);
  const overlayZ = Number(HOST_TOGGLE_CSS.match(/#agy-customizations-page-overlay\s*\{[\s\S]*?z-index:\s*(\d+)/)?.[1]);

  assert.ok(nativeToggleZ > chatNavMaxZ, `native toggle z-index (${nativeToggleZ}) must exceed chat-nav max (${chatNavMaxZ})`);
  assert.ok(modalBackdropZ > pageShellZ && modalBackdropZ > chatNavMaxZ, `modal backdrop z-index (${modalBackdropZ}) must exceed pageShell (${pageShellZ}) and chat-nav max (${chatNavMaxZ})`);
  assert.ok(overlayZ > modalBackdropZ, `standalone overlay z-index (${overlayZ}) must exceed modal backdrop (${modalBackdropZ})`);
});

test('P1 customizations: capability negotiation falls back to subtree observer without data-agy-shared-dom-signal and uses shared signal with it', async () => {
  const { mount: mountCustom, dispose: disposeCustom } = require('../src/renderer');
  const observers = [];
  const origMO = globalThis.MutationObserver;
  class SpyMO {
    constructor(cb) {
      this.cb = cb;
      this.observed = [];
      observers.push(this);
    }
    observe(target, opts) { this.observed.push({ target, opts }); }
    disconnect() {}
  }
  globalThis.MutationObserver = SpyMO;

  const makeCtx = () => ({
    pluginId: 'agy-daddy.customizations',
    hostVersion: '1.2.0',
    hostDom: { getSessionId: () => 's1' },
    anchors: { query: () => null, queryAll: () => [], observe: () => () => {} },
    styles: { inject: () => () => {} },
    topbar: { registerUnit: () => () => {}, updateUnit: () => {}, setAvailable: () => {} },
    rightSidebar: { registerEntry: () => ({ dispose: () => {} }) },
    settingsPage: { register: () => () => {} },
    services: { provide: () => () => {} },
    state: { subscribe: () => () => {}, get: () => null, set: async () => {} },
    events: { on: () => () => {}, emit: () => {} },
    settings: { get: () => ({ viewMode: 'native' }), onChange: () => () => {} },
    commands: { register: () => () => {} },
    bridge: { post: async () => ({ ok: true }) }
  });

  try {
    const docBase = createMockDocument();
    globalThis.document = docBase;
    await mountCustom(makeCtx());
    const baseSubtree = observers.some((o) => o.observed.some((r) => r.opts?.subtree === true));
    assert.equal(baseSubtree, true, 'Baseline host without shared capability flag must attach subtree:true MutationObserver');
    disposeCustom();

    observers.length = 0;
    const docShared = createMockDocument();
    docShared.documentElement.setAttribute('data-agy-shared-dom-signal', '1');
    globalThis.document = docShared;
    await mountCustom(makeCtx());
    const sharedSubtree = observers.some((o) => o.observed.some((r) => r.opts?.subtree === true));
    assert.equal(sharedSubtree, false, 'Shared signal host must NOT attach subtree:true MutationObserver');
    disposeCustom();
  } finally {
    disposeCustom();
    delete globalThis.document;
    globalThis.MutationObserver = origMO;
  }
});

test('renderer 布局对齐: 增强页与原生 /customizations 宽屏/窄屏几何基线、滚动条补偿及右侧切换开关顺序一致', async () => {
  const { SHADOW_CSS } = require('../src/styles');
  const fx = createTempFixture();
  const prevGeminiDir = process.env.AGY_DADDY_GEMINI_CONFIG_DIR;
  process.env.AGY_DADDY_GEMINI_CONFIG_DIR = fx.geminiConfigDir;

  // CSS invariants: seamless header without full-width bottom border, stable scrollbar gutter, scoped narrow fallback
  const headerCssMatch = SHADOW_CSS.match(/\.cc-page-header\s*\{([^}]+)\}/);
  assert.ok(headerCssMatch, '.cc-page-header rule must exist in SHADOW_CSS');
  assert.equal(/border-bottom\s*:/.test(headerCssMatch[1]), false, '.cc-page-header must not have full-width border-bottom');
  const scrollCssMatch = SHADOW_CSS.match(/\.cc-page-scroll\s*\{([^}]+)\}/);
  assert.ok(scrollCssMatch && /scrollbar-gutter\s*:\s*stable/.test(scrollCssMatch[1]), '.cc-page-scroll must declare scrollbar-gutter: stable');
  assert.ok(SHADOW_CSS.includes('.cc-page-shell:not([data-layout-aligned="native"]) .cc-page-header'), 'narrow media query must not override aligned native padding');

  let viewportMode = 'wide';
  const doc = createMockDocument();
  const origCreateElement = doc.createElement.bind(doc);
  doc.createElement = (tag, opts) => {
    const el = origCreateElement(tag, opts);
    if (String(tag).toLowerCase() === 'div') {
      Object.defineProperty(el, 'offsetWidth', {
        configurable: true,
        get() { return this.className === 'cc-page-scroll' && viewportMode === 'narrow' ? 680 : 0; }
      });
      Object.defineProperty(el, 'clientWidth', {
        configurable: true,
        get() { return this.className === 'cc-page-scroll' && viewportMode === 'narrow' ? 665 : 0; }
      });
    }
    return el;
  };
  const mainPage = createMockElement('main', doc);
  mainPage.setAttribute('data-testid', 'customizations-page');
  mainPage.getBoundingClientRect = () => (
    viewportMode === 'wide'
      ? { left: 256, top: 40, right: 1456, bottom: 840, width: 1200, height: 800 }
      : { left: 0, top: 40, right: 680, bottom: 760, width: 680, height: 720 }
  );

  const headerRow = createMockElement('div', doc);
  const titleEl = createMockElement('h1', doc);
  titleEl.textContent = '自定义扩展';
  titleEl.getBoundingClientRect = () => (
    viewportMode === 'wide'
      ? { left: 416, top: 72, right: 516, bottom: 104, width: 100, height: 32 }
      : { left: 24, top: 64, right: 124, bottom: 96, width: 100, height: 32 }
  );

  const segGroup = createMockElement('div', doc);
  segGroup.className = 'inline-flex items-center rounded-full border';
  segGroup.getBoundingClientRect = () => (
    viewportMode === 'wide'
      ? { left: 1090, top: 72, right: 1250, bottom: 104, width: 160, height: 32 }
      : { left: 450, top: 64, right: 610, bottom: 96, width: 160, height: 32 }
  );

  const marketTab = createMockElement('button', doc);
  marketTab.textContent = '插件市场';
  marketTab.getBoundingClientRect = () => (
    viewportMode === 'wide'
      ? { left: 1092, top: 74, right: 1170, bottom: 102, width: 78, height: 28 }
      : { left: 452, top: 66, right: 530, bottom: 94, width: 78, height: 28 }
  );

  const installedTab = createMockElement('button', doc);
  installedTab.textContent = '已安装';
  installedTab.getBoundingClientRect = () => (
    viewportMode === 'wide'
      ? { left: 1172, top: 74, right: 1248, bottom: 102, width: 76, height: 28 }
      : { left: 532, top: 66, right: 608, bottom: 94, width: 76, height: 28 }
  );

  segGroup.appendChild(marketTab);
  segGroup.appendChild(installedTab);
  headerRow.appendChild(titleEl);
  headerRow.appendChild(segGroup);
  mainPage.appendChild(headerRow);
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
    await waitFor(() => sr.querySelector('#agy-custom-exit-enhanced-btn'));

    // 1. Switch button must be the rightmost control in .cc-header-right
    const hRight = sr.querySelector('.cc-header-right');
    assert.ok(hRight && hRight.children.length >= 3, '.cc-header-right must contain install, refresh, and switch');
    const lastRightChild = hRight.children[hRight.children.length - 1];
    assert.equal(lastRightChild.getAttribute('data-role'), 'view-mode-switch', 'view-mode-switch must be the rightmost child of .cc-header-right');
    assert.ok(lastRightChild.querySelector('#agy-custom-exit-enhanced-btn'), 'exit-enhanced switch must live in the rightmost slot');
    assert.equal(hRight.children[0].id, 'agy-custom-open-install-btn');
    assert.equal(hRight.children[1].id, 'agy-custom-refresh-btn');

    // 2. Wide viewport (~1200px): enhanced shell CSS vars match native title left/top & switch right/cy
    const shell = sr.querySelector('[data-role="enhanced-mount"]');
    assert.equal(shell.getAttribute('data-layout-aligned'), 'native');
    // native title left=416, host left=256 => pad-left = 160px; title top=72, host top=40 => pad-top = 32px
    assert.equal(shell.style.getPropertyValue('--cc-align-pad-left'), '160px');
    assert.equal(shell.style.getPropertyValue('--cc-align-pad-top'), '32px');
    // native switch left = 1250 - 256 + 10 = 1004, switchW = 36 => rightInHost = 1040, hostW = 1200 => pad-right = 160px
    assert.equal(shell.style.getPropertyValue('--cc-align-pad-right'), '160px');
    assert.equal(shell.style.getPropertyValue('--cc-align-max-width'), 'none');
    assert.equal(shell.style.getPropertyValue('--cc-align-title-h'), '32px');
    assert.equal(shell.style.getPropertyValue('--cc-align-right-offset-y'), '0px');

    // Switch to native and verify nativeToggleRootEl aligns to same right/cx/cy
    sr.querySelector('#agy-custom-exit-enhanced-btn').click();
    await waitFor(() => mainPage.getAttribute('data-agy-custom-mode') === 'native');
    const toggleRoot = mainPage.querySelector('#agy-customizations-native-toggle-root');
    assert.equal(toggleRoot.style.getPropertyValue('left'), '1004px');
    assert.equal(toggleRoot.style.getPropertyValue('top'), '48px');

    // 3. Narrow viewport (<=720px) + scrollbar gutter compensation
    viewportMode = 'narrow';
    toggleRoot.shadowRoot.querySelector('#agy-custom-enter-enhanced-btn').click();
    await waitFor(() => mainPage.getAttribute('data-agy-custom-mode') === 'enhanced');
    await waitFor(() => shell.style.getPropertyValue('--cc-scrollbar-gutter') === '15px');

    // narrow: title left=24, host left=0 => 24px; title top=64, host top=40 => 24px;
    // switch left = 610 - 0 + 10 = 620, rightInHost = 656, hostW = 680 => pad-right = 24px; scrollbar = 15px
    assert.equal(shell.style.getPropertyValue('--cc-align-pad-left'), '24px');
    assert.equal(shell.style.getPropertyValue('--cc-align-pad-top'), '24px');
    assert.equal(shell.style.getPropertyValue('--cc-align-pad-right'), '24px');
    assert.equal(shell.style.getPropertyValue('--cc-scrollbar-gutter'), '15px');

    await harness.unloadPlugin('agy-daddy.customizations');
    harness.assertCleanDispose('agy-daddy.customizations');
  } finally {
    if (prevGeminiDir === undefined) delete process.env.AGY_DADDY_GEMINI_CONFIG_DIR;
    else process.env.AGY_DADDY_GEMINI_CONFIG_DIR = prevGeminiDir;
    await harness.cleanup();
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('改名与元数据契约：原生插件增强视图命名、locales 一致性与内部 ID 保留', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'package.json'), 'utf8'));
  const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'agy-plugin.json'), 'utf8'));
  const schema = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'settings.schema.json'), 'utf8'));
  const zh = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'locales/zh-CN.json'), 'utf8'));
  const en = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'locales/en.json'), 'utf8'));

  assert.equal(manifest.id, 'agy-daddy.customizations');
  assert.equal(manifest.version, pkg.version);
  assert.equal(manifest.displayName['zh-CN'], '技能与扩展');
  assert.equal(manifest.displayName.en, 'Skills & Extensions');
  assert.equal(manifest.contributes['settingsPage.injections'][0].title['zh-CN'], '技能与扩展');
  assert.equal(manifest.contributes['settingsPage.injections'][0].title.en, 'Skills & Extensions');
  assert.equal(manifest.contributes.commands[0].id, 'customizations.openCenter');
  assert.equal(manifest.contributes.commands[0].title['zh-CN'], '打开技能与扩展');
  assert.equal(manifest.contributes.commands[0].title.en, 'Open Skills & Extensions');

  assert.equal(schema.title['zh-CN'], '技能与扩展');
  assert.equal(schema.title.en, 'Skills & Extensions');
  assert.deepEqual(schema.fields.map((f) => f.key), [
    'displayMode',
    'viewMode',
    'showTopbarUnit'
  ]);
  assert.equal(schema.actions[0].label['zh-CN'], '打开增强视图');
  assert.equal(schema.actions[0].label.en, 'Open Enhanced View');

  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort(), 'zh-CN and en locale keys must match exactly');
  for (const [k, v] of Object.entries(zh)) {
    assert.ok(typeof v === 'string' && v.trim().length > 0, `zh-CN key ${k} must be non-empty`);
  }
  for (const [k, v] of Object.entries(en)) {
    assert.ok(typeof v === 'string' && v.trim().length > 0, `en key ${k} must be non-empty`);
  }
  assert.equal(zh['settingsEntry.title'], '技能与扩展');
  assert.equal(en['settingsEntry.title'], 'Skills & Extensions');
});

test('原生「插件 / Plugins」入口与路由双兼容：/plugins、plugins-button 与旧版 /customizations 均可识别', () => {
  const doc = createMockDocument();
  const win = { location: { pathname: '/plugins' } };
  assert.equal(renderer.isCustomizationsRouteActive(win, doc), true);

  const docLegacy = createMockDocument();
  assert.equal(renderer.isCustomizationsRouteActive({ location: { pathname: '/customizations/installed' } }, docLegacy), true);

  // Real Antigravity 2.36 sidebar trigger: <a href="/customizations" data-testid="plugins-button">插件</a>
  const navDoc = createMockDocument('https://127.0.0.1:51410/');
  const nav = createMockElement('div', navDoc);
  nav.setAttribute('data-testid', 'sidebar-navigation-items');
  const pluginsBtn = createMockElement('a', navDoc);
  pluginsBtn.setAttribute('data-testid', 'plugins-button');
  pluginsBtn.setAttribute('href', '/customizations');
  pluginsBtn.textContent = '插件';
  nav.appendChild(pluginsBtn);
  navDoc.body.appendChild(nav);
  assert.equal(renderer.findNativeCustomizationsNavTrigger(navDoc), pluginsBtn);

  // English /plugins trigger without testid
  const enDoc = createMockDocument('https://127.0.0.1:51410/');
  const enNav = createMockElement('div', enDoc);
  enNav.setAttribute('data-testid', 'sidebar-navigation-items');
  const enPluginsBtn = createMockElement('button', enDoc);
  enPluginsBtn.setAttribute('aria-label', 'Plugins');
  enPluginsBtn.textContent = 'Plugins';
  enNav.appendChild(enPluginsBtn);
  enDoc.body.appendChild(enNav);
  assert.equal(renderer.findNativeCustomizationsNavTrigger(enDoc), enPluginsBtn);
});

test('方案 A 兜底：standalone-page 模式下点击「从市场安装」关闭浮层并触发 deeplink/提示兜底', async () => {
  const fx = createTempFixture();
  const prevGeminiDir = process.env.AGY_DADDY_GEMINI_CONFIG_DIR;
  process.env.AGY_DADDY_GEMINI_CONFIG_DIR = fx.geminiConfigDir;

  const doc = createMockDocument();
  const harness = createMockHostHarness({
    document: doc,
    pageUrl: 'https://127.0.0.1:51410/chat',
    onRpc: (method) => (method === 'GetWorkspaceInfos'
      ? { workspaceInfos: [{ workspaceUri: `file://${fx.workspaceRoot}` }] }
      : { ok: true })
  });

  let mountedDriver = false;
  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_DIR, {
      trustLevel: 'T0',
      settings: { displayMode: 'standalone-page' }
    });

    await harness.rendererHost.mountPlugin('test.standalone.market', {
      async mount(ctx) {
        await ctx.services.call('customizations', 'openCenter', [{ standalone: true }]);
      }
    });
    mountedDriver = true;

    const overlay = await waitFor(() => doc.querySelector('#agy-customizations-page-overlay'));
    const sr = overlay.shadowRoot;
    await waitFor(() => sr.querySelector('#agy-custom-open-install-btn'));
    sr.querySelector('#agy-custom-open-install-btn').click();
    assert.ok(sr.querySelector('#agy-custom-install-modal'));

    sr.querySelector('[data-install-tab="market"]').click();
    await waitFor(() => overlay.hidden === true && sr.querySelector('#agy-custom-install-modal') === null);
    assert.equal(overlay.hidden, true, 'Standalone overlay must hide when switching to native Marketplace');
    assert.equal(sr.querySelector('#agy-custom-install-modal'), null, 'Install modal must close');

    await harness.unloadPlugin('agy-daddy.customizations');
    harness.assertCleanDispose('agy-daddy.customizations');
  } finally {
    if (mountedDriver) {
      try { await harness.rendererHost.disposePlugin('test.standalone.market'); } catch {}
    }
    if (prevGeminiDir === undefined) delete process.env.AGY_DADDY_GEMINI_CONFIG_DIR;
    else process.env.AGY_DADDY_GEMINI_CONFIG_DIR = prevGeminiDir;
    await harness.cleanup();
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('AGYD-166 v2.39 侧边栏兼容：缺失 sidebar-panel 时兜底定位容器，并识别 plugins-section 折叠区触发器', () => {
  const {
    findNativeCustomizationsContainer,
    findNativeCustomizationsNavTrigger,
    isCustomizationsRouteActive
  } = renderer;

  const doc = createMockDocument();
  const layout = createMockElement('div', doc);
  layout.setAttribute('class', 'layout');

  const aside = createMockElement('aside', doc);
  aside.setAttribute('class', 'bg-sidebar');

  const pluginsSection = createMockElement('div', doc);
  pluginsSection.setAttribute('data-testid', 'plugins-section');

  const pluginsHeaderBtn = createMockElement('button', doc);
  pluginsHeaderBtn.setAttribute('data-testid', 'plugins-section-header');
  pluginsHeaderBtn.setAttribute('type', 'button');
  pluginsHeaderBtn.textContent = 'Plugins';

  const pluginsActiveLink = createMockElement('a', doc);
  pluginsActiveLink.setAttribute('href', '/plugins');
  pluginsActiveLink.setAttribute('aria-current', 'page');
  pluginsActiveLink.textContent = 'Plugins';

  pluginsSection.appendChild(pluginsHeaderBtn);
  pluginsSection.appendChild(pluginsActiveLink);
  aside.appendChild(pluginsSection);

  const contentPane = createMockElement('div', doc);
  contentPane.setAttribute('class', 'content-pane');
  contentPane.setAttribute('data-testid', 'v239-content-pane');

  layout.appendChild(aside);
  layout.appendChild(contentPane);
  doc.body.appendChild(layout);

  const win = { location: { pathname: '/' } };
  assert.equal(isCustomizationsRouteActive(win, doc), true);

  const trigger = findNativeCustomizationsNavTrigger(doc);
  assert.ok(trigger, 'Must find nav trigger inside v2.39 plugins-section without sidebar-panel');
  assert.equal(trigger.getAttribute('data-testid'), 'plugins-section-header');

  const container = findNativeCustomizationsContainer(doc);
  assert.ok(container, 'Must resolve content pane sibling when aside[data-testid="sidebar-panel"] is absent');
  assert.equal(container.getAttribute('data-testid'), 'v239-content-pane');
});

test('renderer: Antigravity 2.43+ 原生头栏含环境切换按钮与 contents 包裹时，增强开关锚定到右侧控件组之后且零重叠', async () => {
  const { findNativeInstalledAnchor } = require('../src/renderer');
  const fx = createTempFixture();
  const prevGeminiDir = process.env.AGY_DADDY_GEMINI_CONFIG_DIR;
  process.env.AGY_DADDY_GEMINI_CONFIG_DIR = fx.geminiConfigDir;

  const doc = createMockDocument();
  const mainPage = createMockElement('main', doc);
  mainPage.setAttribute('data-testid', 'customizations-page');
  mainPage.getBoundingClientRect = () => ({ left: 257, top: 40, right: 1272, bottom: 700, width: 1015, height: 660 });

  const headerRow = createMockElement('div', doc);
  headerRow.className = 'flex flex-wrap items-center justify-between gap-2 sm:gap-4';
  headerRow.getBoundingClientRect = () => ({ left: 349, top: 116, right: 1181, bottom: 148, width: 832, height: 32 });

  const titleEl = createMockElement('h1', doc);
  titleEl.textContent = '插件';
  titleEl.getBoundingClientRect = () => ({ left: 349, top: 118, right: 408, bottom: 146, width: 59, height: 28 });

  const rightGroup = createMockElement('div', doc);
  rightGroup.className = 'flex flex-wrap items-center gap-2 sm:gap-3';
  // Simulate CSS spacer shifting rightGroup left by 46px when data-agy-custom-toggle-spacer="1" is present
  rightGroup.getBoundingClientRect = () => (
    rightGroup.getAttribute('data-agy-custom-toggle-spacer') === '1'
      ? { left: 863, top: 116, right: 1135, bottom: 148, width: 272, height: 32 }
      : { left: 909, top: 116, right: 1181, bottom: 148, width: 272, height: 32 }
  );

  const contentsWrap = createMockElement('div', doc);
  contentsWrap.className = 'contents';
  contentsWrap.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });

  const tabsNav = createMockElement('nav', doc);
  tabsNav.setAttribute('data-testid', 'plugins-tabs');
  tabsNav.getBoundingClientRect = () => ({ left: 863, top: 116, right: 1001, bottom: 148, width: 138, height: 32 });

  const browseTab = createMockElement('a', doc);
  browseTab.setAttribute('data-testid', 'plugins-tab-browse');
  browseTab.textContent = 'マーケットプレイス';
  browseTab.getBoundingClientRect = () => ({ left: 866, top: 119, right: 938, bottom: 145, width: 72, height: 26 });

  const installedTab = createMockElement('a', doc);
  installedTab.setAttribute('data-testid', 'plugins-tab-installed');
  installedTab.textContent = 'インストール済み';
  installedTab.getBoundingClientRect = () => ({ left: 940, top: 119, right: 998, bottom: 145, width: 58, height: 26 });

  const envSwitcherBtn = createMockElement('button', doc);
  envSwitcherBtn.setAttribute('data-testid', 'customizations-environment-switcher');
  envSwitcherBtn.textContent = '这台电脑';
  envSwitcherBtn.getBoundingClientRect = () => (
    rightGroup.getAttribute('data-agy-custom-toggle-spacer') === '1'
      ? { left: 1013, top: 116, right: 1135, bottom: 148, width: 122, height: 32 }
      : { left: 1059, top: 116, right: 1181, bottom: 148, width: 122, height: 32 }
  );

  tabsNav.appendChild(browseTab);
  tabsNav.appendChild(installedTab);
  contentsWrap.appendChild(tabsNav);
  rightGroup.appendChild(contentsWrap);
  rightGroup.appendChild(envSwitcherBtn);
  headerRow.appendChild(titleEl);
  headerRow.appendChild(rightGroup);
  mainPage.appendChild(headerRow);
  doc.body.appendChild(mainPage);

  const detected = findNativeInstalledAnchor(mainPage);
  assert.ok(detected, 'Should find native Installed tab even under non-zh/en locale via data-testid');
  assert.equal(detected.installedEl, installedTab);
  assert.equal(detected.anchorEl, rightGroup, 'Must expand past div.contents and plugins-tabs to full header rightGroup');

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
    await waitFor(() => sr.querySelector('#agy-custom-exit-enhanced-btn'));

    // Enhanced baseline must already align right edge with headerRow (1181 => padR = 1272 - 1181 = 91px)
    const shell = sr.querySelector('[data-role="enhanced-mount"]');
    assert.equal(shell.style.getPropertyValue('--cc-align-pad-left'), '92px');
    assert.equal(shell.style.getPropertyValue('--cc-align-pad-right'), '91px');

    // Switch to native mode -> toggle sits 10px to the right of envSwitcherBtn (1135 + 10 - 257 = 888px)
    sr.querySelector('#agy-custom-exit-enhanced-btn').click();
    await waitFor(() => mainPage.getAttribute('data-agy-custom-mode') === 'native');

    assert.equal(rightGroup.getAttribute('data-agy-custom-toggle-spacer'), '1');
    const toggleRoot = mainPage.querySelector('#agy-customizations-native-toggle-root');
    assert.equal(toggleRoot.style.getPropertyValue('left'), '888px');
    assert.equal(toggleRoot.style.getPropertyValue('top'), '92px');

    // Clean unload must remove spacer attribute from native DOM
    await harness.unloadPlugin('agy-daddy.customizations');
    assert.equal(rightGroup.getAttribute('data-agy-custom-toggle-spacer'), null);
    harness.assertCleanDispose('agy-daddy.customizations');
  } finally {
    if (prevGeminiDir === undefined) delete process.env.AGY_DADDY_GEMINI_CONFIG_DIR;
    else process.env.AGY_DADDY_GEMINI_CONFIG_DIR = prevGeminiDir;
    await harness.cleanup();
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('skills 排序与按 repo 合并分组: core repo 解析、sortSkillItems、groupSkillsByRepo 与渲染交互完整验证', async () => {
  const { normalizeRepoName, scanCustomizations, buildUiPayload } = require('../src/core');
  const { sortSkillItems, groupSkillsByRepo, summarizeRepoGroup } = require('../src/renderer');

  // 1. normalizeRepoName coverage
  assert.equal(normalizeRepoName('cloudflare/skills'), 'cloudflare/skills');
  assert.equal(normalizeRepoName('github:mattpocock/skills'), 'mattpocock/skills');
  assert.equal(normalizeRepoName('https://github.com/vercel-labs/agent-browser.git'), 'vercel-labs/agent-browser');
  assert.equal(normalizeRepoName('https://github.com/Egonex-AI/Understand-Anything/tree/main/skills/foo'), 'Egonex-AI/Understand-Anything');
  assert.equal(normalizeRepoName('git@github.com:WecomTeam/wecom-cli.git'), 'WecomTeam/wecom-cli');
  assert.equal(normalizeRepoName('/Users/local/only'), null);
  assert.equal(normalizeRepoName(''), null);

  // 2. core repo detection from lockfile, magpie library.json, frontmatter, and .git/config
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-custom-repo-test-'));
  const homeDir = path.join(root, 'home');
  const geminiConfigDir = path.join(homeDir, '.gemini', 'config');
  const wsRoot = path.join(root, 'my-repo');

  try {
    // Global skills
    const mkSkill = (baseDir, name, md) => {
      const dir = path.join(baseDir, name);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'SKILL.md'), md, 'utf8');
    };
    const globalSkillsDir = path.join(geminiConfigDir, 'skills');
    mkSkill(globalSkillsDir, 'cf-workers', '---\nname: cf-workers\ndescription: Cloudflare Workers helper with detailed docs\n---\n');
    mkSkill(globalSkillsDir, 'cf-d1', '---\nname: cf-d1\ndescription: D1 database\n---\n');
    mkSkill(globalSkillsDir, 'fm-skill', '---\nname: fm-skill\ndescription: Frontmatter repo skill\nrepo: https://github.com/Acme/Custom-Skills.git\n---\n');
    mkSkill(globalSkillsDir, 'local-only', '---\nname: local-only\ndescription: Standalone local skill without repo\n---\n');

    // ~/.agents/.skill-lock.json -> cf-workers
    fs.mkdirSync(path.join(homeDir, '.agents'), { recursive: true });
    fs.writeFileSync(
      path.join(homeDir, '.agents', '.skill-lock.json'),
      JSON.stringify({
        version: 3,
        skills: {
          'cf-workers': { source: 'cloudflare/skills', sourceUrl: 'https://github.com/cloudflare/skills.git' }
        }
      }),
      'utf8'
    );

    // ~/.config/magpie/library.json -> cf-d1 (different casing to test case-insensitive merge!)
    fs.mkdirSync(path.join(homeDir, '.config', 'magpie'), { recursive: true });
    fs.writeFileSync(
      path.join(homeDir, '.config', 'magpie', 'library.json'),
      JSON.stringify({
        skills: [
          { name: 'cf-d1', source: { kind: 'github', repo: 'Cloudflare/skills', path: 'skills/cf-d1' } }
        ]
      }),
      'utf8'
    );

    // Workspace skill inside a git checkout with package.json description
    fs.mkdirSync(path.join(wsRoot, '.git'), { recursive: true });
    fs.writeFileSync(
      path.join(wsRoot, '.git', 'config'),
      '[remote "origin"]\n\turl = git@github.com:agy-daddy/demo-ws.git\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(wsRoot, 'package.json'),
      JSON.stringify({ name: 'demo-ws', description: 'Demo workspace repository description' }),
      'utf8'
    );
    mkSkill(path.join(wsRoot, '.agents', 'skills'), 'ws-helper', '---\nname: ws-helper\ndescription: Workspace helper skill\n---\n');

    const scan = await scanCustomizations({ homeDir, geminiConfigDir, workspaceRoot: wsRoot });
    const ui = buildUiPayload(scan);
    const byName = new Map(ui.items.filter((i) => i.kind === 'skills').map((s) => [s.name, s]));

    assert.equal(byName.get('cf-workers')?.repo, 'cloudflare/skills');
    assert.equal(byName.get('cf-d1')?.repo, 'Cloudflare/skills');
    assert.equal(byName.get('fm-skill')?.repo, 'Acme/Custom-Skills');
    assert.equal(byName.get('ws-helper')?.repo, 'agy-daddy/demo-ws');
    assert.equal(byName.get('ws-helper')?.repoDescription, 'Demo workspace repository description');
    assert.equal(byName.get('local-only')?.repo, null);

    // 3. Pure sort, group & repo summary invariants
    const sampleSkills = [
      { id: '1', name: 'zeta', displayName: 'Zeta', kind: 'skills', repo: 'cloudflare/skills', tokens: 120, enabled: true, canToggle: true, description: 'Zeta detail' },
      { id: '2', name: 'alpha', displayName: 'Alpha', kind: 'skills', repo: 'Cloudflare/skills', tokens: 450, enabled: true, canToggle: true, description: 'Alpha detail' },
      { id: '3', name: 'beta', displayName: 'Beta', kind: 'skills', repo: 'acme/tools', repoDescription: 'Acme official toolkit', tokens: 800, enabled: false, canToggle: true, description: 'Beta detail' },
      { id: '4', name: 'local', displayName: 'Local', kind: 'skills', repo: null, tokens: 300, enabled: true, canToggle: true, description: 'Local detail' }
    ];

    assert.deepEqual(sortSkillItems(sampleSkills, 'name').map((s) => s.name), ['alpha', 'beta', 'local', 'zeta']);
    assert.deepEqual(sortSkillItems(sampleSkills, 'repo').map((s) => s.name), ['beta', 'alpha', 'zeta', 'local']);
    assert.deepEqual(sortSkillItems(sampleSkills, 'tokens').map((s) => s.name), ['beta', 'alpha', 'local', 'zeta']);

    const groupedByRepo = groupSkillsByRepo(sampleSkills, 'repo');
    assert.deepEqual(groupedByRepo.map((g) => g.key), ['acme/tools', 'cloudflare/skills', '__unassigned__']);
    assert.equal(groupedByRepo[1].items.length, 2, 'Case-insensitive repo names must merge into one group');
    assert.deepEqual(groupedByRepo[1].items.map((s) => s.name), ['alpha', 'zeta']);

    const groupedByTokens = groupSkillsByRepo(sampleSkills, 'tokens');
    assert.deepEqual(groupedByTokens.map((g) => g.key), ['acme/tools', 'cloudflare/skills', '__unassigned__']);
    assert.equal(groupedByTokens[0].totalTokens, 800);
    assert.equal(groupedByTokens[1].totalTokens, 570);
    assert.deepEqual(groupedByTokens[1].items.map((s) => s.name), ['alpha', 'zeta']);

    const mockT = (k, v = {}) => (k === 'skills.unassignedRepoDesc' ? '本地独立技能' : k === 'skills.repoSummaryIncludes' ? `涵盖 ${v.names}` : k);
    assert.equal(summarizeRepoGroup(groupedByRepo[0], mockT), 'Acme official toolkit');
    assert.equal(summarizeRepoGroup(groupedByRepo[1], mockT), '涵盖 Alpha、Zeta');
    assert.equal(summarizeRepoGroup(groupedByRepo[2], mockT), '本地独立技能');

    // 4. Full renderer interaction on Skills tab
    const prevGeminiDir = process.env.AGY_DADDY_GEMINI_CONFIG_DIR;
    process.env.AGY_DADDY_GEMINI_CONFIG_DIR = geminiConfigDir;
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
      await waitFor(() => sr.querySelector('[data-custom-card-id="global:skill:cf-workers"]'));

      // Controls only appear on Skills tab
      assert.equal(sr.querySelector('#agy-custom-skills-controls'), null);

      // Switch to Skills tab -> grouped by repo by default
      sr.querySelector('[data-custom-type="skills"]').click();
      await waitFor(() => sr.querySelector('#agy-custom-skills-controls'));
      assert.equal(sr.querySelector('#agy-custom-skills-group-repo').getAttribute('data-active'), 'true');
      assert.ok(sr.querySelector('#agy-custom-repo-groups'), 'Skills tab must default to repo-grouped view');

      // Sort by tokens descending while grouped, then toggle off grouping to verify flat list & repo badge
      sr.querySelector('[data-skill-sort="tokens"]').click();
      await waitFor(() => sr.querySelector('[data-skill-sort="tokens"][data-active="true"]'));
      sr.querySelector('#agy-custom-skills-group-repo').click();
      await waitFor(() => sr.querySelector('#agy-custom-asset-grid'));
      const tokenOrderCards = Array.from(sr.querySelectorAll('#agy-custom-asset-grid .cc-asset-card'));
      assert.equal(tokenOrderCards.length, 4);
      const fmCard = sr.querySelector('[data-custom-card-id="global:skill:fm-skill"]');
      assert.equal(fmCard.querySelectorAll('[data-custom-skill-repo]').length, 1, 'Flat skill card must show exactly one repo badge');

      // Toggle Group by Repo back on
      sr.querySelector('#agy-custom-skills-group-repo').click();
      await waitFor(() => sr.querySelector('#agy-custom-repo-groups'));
      const groups = Array.from(sr.querySelectorAll('.cc-repo-group'));
      assert.ok(groups.length >= 2, 'Must render merged repo groups');
      const firstKey = groups[0].getAttribute('data-repo-group');
      const firstDesc = sr.querySelector(`[data-repo-group-desc="${firstKey}"]`);
      assert.ok(firstDesc && firstDesc.textContent.trim().length > 0, 'Repo group header must render a brief description');

      // Collapse first repo group and verify cards inside it hide while description stays visible
      sr.querySelector(`[data-repo-group-toggle="${firstKey}"]`).click();
      await waitFor(() => sr.querySelector(`[data-repo-group="${firstKey}"][data-collapsed="true"]`));
      assert.equal(sr.querySelector(`[data-repo-group="${firstKey}"] .cc-repo-group-body`), null);
      assert.ok(sr.querySelector(`[data-repo-group-desc="${firstKey}"]`), 'Repo description must remain visible when group is collapsed');

      // Per-group select all toggles batch selection
      const selBtn = sr.querySelector(`[data-repo-group-select="${firstKey}"]`);
      assert.ok(selBtn, 'Repo group select button must exist');
      selBtn.click();
      await waitFor(() => sr.querySelector('#agy-custom-batch-enable'));

      // Search by repo name matches skills in that repo
      const searchInput = sr.querySelector('#agy-custom-search-input');
      searchInput.value = 'Acme/Custom-Skills';
      searchInput.dispatchEvent({ type: 'input' });
      await waitFor(() => sr.querySelectorAll('.cc-repo-group').length === 1);
      assert.equal(sr.querySelector('.cc-repo-group').getAttribute('data-repo-group'), 'acme/custom-skills');

      await harness.unloadPlugin('agy-daddy.customizations');
      harness.assertCleanDispose('agy-daddy.customizations');
    } finally {
      if (prevGeminiDir === undefined) delete process.env.AGY_DADDY_GEMINI_CONFIG_DIR;
      else process.env.AGY_DADDY_GEMINI_CONFIG_DIR = prevGeminiDir;
      await harness.cleanup();
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
