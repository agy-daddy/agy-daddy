'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHostRuntime } = require('../src/renderer/host-runtime');
const { loadAnchorsRegistry } = require('../src/core/anchors');
const { CONTRIBUTION_POINTS } = require('../src/contracts/constants');
const { validateManifest } = require('../src/contracts/manifest-validator');
const { createMockDocument, createMockElement, createMockHostHarness } = require('../sdk/mock-harness');

const VALID_SVG = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5" stroke="currentColor"/></svg>';

function makeManifest(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'third.settings-demo',
    publisher: 'third',
    version: '1.0.0',
    displayName: { 'zh-CN': '设置页注入示例', en: 'Settings Page Demo' },
    engines: { agyDaddy: '^1.0.0', antigravity: '>=2.32.0' },
    renderer: './src/renderer.js',
    world: 'isolated',
    permissions: ['dom:write'],
    ...overrides
  };
}

function buildNativeSettingsFixture(doc, opts = {}) {
  const modalWrap = createMockElement('div', doc);
  modalWrap.className = 'relative w-full h-full flex flex-col overflow-hidden';

  const splitRow = createMockElement('div', doc);
  splitRow.className = 'flex-1 min-h-0 w-full relative flex';

  const sidebar = createMockElement('div', doc);
  sidebar.className = 'h-full w-full flex flex-col bg-sidebar';
  sidebar.setAttribute('data-testid', 'settings-sidebar');

  const closeBtn = createMockElement('button', doc);
  closeBtn.setAttribute('data-testid', 'close-settings-button');
  closeBtn.setAttribute('aria-label', 'Close Settings');
  closeBtn.textContent = 'Close Settings';
  let closedCount = 0;
  closeBtn.addEventListener('click', () => {
    closedCount += 1;
    modalWrap.remove();
  });
  sidebar.appendChild(closeBtn);

  const scrollList = createMockElement('div', doc);
  scrollList.className = 'flex-1 flex flex-col gap-1 py-3 overflow-y-auto';

  const settingsHead = createMockElement('div', doc);
  settingsHead.className = 'px-4';
  settingsHead.textContent = 'Settings';
  scrollList.appendChild(settingsHead);

  const generalBtn = createMockElement('button', doc);
  generalBtn.setAttribute('data-testid', 'settings-nav-item-General');
  generalBtn.textContent = 'General';
  scrollList.appendChild(generalBtn);

  const projectsHead = createMockElement('div', doc);
  projectsHead.className = 'px-4 mt-2';
  projectsHead.textContent = 'Projects';
  scrollList.appendChild(projectsHead);

  const projBtn = createMockElement('button', doc);
  projBtn.setAttribute('data-testid', 'settings-nav-item-project-alpha');
  projBtn.textContent = opts.projectName || 'agy-daddy';
  scrollList.appendChild(projBtn);

  sidebar.appendChild(scrollList);

  const rightPane = createMockElement('div', doc);
  rightPane.className = 'relative w-full h-full min-h-0 flex-grow flex flex-col';
  const scrollContent = createMockElement('div', doc);
  scrollContent.className = 'flex w-full h-full overflow-auto min-h-0';
  const column = createMockElement('div', doc);
  column.className = 'max-w-3xl mx-auto w-full flex flex-col gap-4';
  scrollContent.appendChild(column);
  rightPane.appendChild(scrollContent);

  splitRow.appendChild(sidebar);
  splitRow.appendChild(rightPane);
  modalWrap.appendChild(splitRow);
  doc.body.appendChild(modalWrap);

  function renderProjectPage({ name = 'agy-daddy', subtitle = '管理项目文件夹与设置。', origSubtitle = 'Manage project folders and settings.', folders = ['/Volumes/external/Projects/agy-daddy'] } = {}) {
    generalBtn.removeAttribute('aria-current');
    projBtn.setAttribute('aria-current', 'page');
    projBtn.textContent = name;
    column.textContent = '';

    const header = createMockElement('div', doc);
    header.className = 'project-header';
    const h1 = createMockElement('h1', doc);
    h1.textContent = name;
    const sub = createMockElement('p', doc);
    sub.textContent = subtitle;
    if (origSubtitle) sub.setAttribute('data-agy-orig-text', origSubtitle);
    header.appendChild(h1);
    header.appendChild(sub);

    const foldersSection = createMockElement('section', doc);
    foldersSection.setAttribute('data-testid', 'project-folders-section');
    const foldersHead = createMockElement('h3', doc);
    foldersHead.textContent = '项目文件夹';
    foldersHead.setAttribute('data-agy-orig-text', 'Project Folders');
    foldersSection.appendChild(foldersHead);

    for (const folderPath of folders) {
      const row = createMockElement('div', doc);
      const pathSpan = createMockElement('span', doc);
      pathSpan.textContent = folderPath;
      row.appendChild(pathSpan);
      foldersSection.appendChild(row);
    }

    const addBtn = createMockElement('button', doc);
    addBtn.textContent = '+ 添加项目文件夹';
    addBtn.setAttribute('data-agy-orig-text', '+ Add Project Folder');
    foldersSection.appendChild(addBtn);

    column.appendChild(header);
    column.appendChild(foldersSection);
    return { header, foldersSection, h1, sub, addBtn };
  }

  function renderGeneralPage() {
    projBtn.removeAttribute('aria-current');
    generalBtn.setAttribute('aria-current', 'page');
    column.textContent = '';

    const header = createMockElement('div', doc);
    const h1 = createMockElement('h1', doc);
    h1.textContent = 'General';
    const sub = createMockElement('p', doc);
    sub.textContent = 'Configure general application preferences.';
    header.appendChild(h1);
    header.appendChild(sub);

    const body = createMockElement('section', doc);
    body.setAttribute('data-testid', 'general-options');
    body.textContent = 'Appearance & Startup';
    column.appendChild(header);
    column.appendChild(body);
    return { header, body };
  }

  return {
    modalWrap,
    sidebar,
    scrollContent,
    column,
    generalBtn,
    projBtn,
    closeBtn,
    getClosedCount: () => closedCount,
    renderProjectPage,
    renderGeneralPage
  };
}

test('manifest 契约支持 contributes["settingsPage.injections"] 声明与字段校验', () => {
  assert.equal(CONTRIBUTION_POINTS.includes('settingsPage.injections'), true);

  const okRes = validateManifest(makeManifest({
    contributes: {
      'settingsPage.injections': [
        { id: 'proj-entry', page: 'project', title: { 'zh-CN': '项目快捷入口', en: 'Project Shortcut' }, order: 20 },
        { id: 'general-banner', page: 'general', order: 40 }
      ]
    }
  }));
  assert.equal(okRes.ok, true, okRes.errors.join('; '));

  assert.equal(validateManifest(makeManifest({ contributes: { 'settingsPage.injections': {} } })).ok, false);
  const dupRes = validateManifest(makeManifest({
    contributes: {
      'settingsPage.injections': [
        { id: 'dup', page: 'project' },
        { id: 'dup', page: 'general' }
      ]
    }
  }));
  assert.equal(dupRes.ok, false);
  assert.match(dupRes.errors.join(' '), /duplicates "dup"/);

  assert.equal(validateManifest(makeManifest({
    contributes: { 'settingsPage.injections': [{ id: 'bad id!', page: 'project' }] }
  })).ok, false);

  assert.equal(validateManifest(makeManifest({
    contributes: { 'settingsPage.injections': [{ id: 'ok', page: '   ' }] }
  })).ok, false);

  assert.equal(validateManifest(makeManifest({
    contributes: { 'settingsPage.injections': [{ id: 'ok', order: '20' }] }
  })).ok, false);
});

test('主世界 ctx.settingsPage 完整生命周期：项目页匹配、内容/按钮/自定义渲染、切页卸载、关闭设置与零泄漏回收', async () => {
  const doc = createMockDocument();
  const win = { location: { href: 'https://127.0.0.1:51410/' } };
  const fixture = buildNativeSettingsFixture(doc);
  const { header, foldersSection } = fixture.renderProjectPage({
    name: 'agy-daddy',
    folders: ['/Volumes/external/Projects/agy-daddy']
  });

  const host = createHostRuntime({
    document: doc,
    window: win,
    anchorsRegistry: loadAnchorsRegistry(),
    locale: 'zh-CN'
  });

  try {
    const clickEvents = [];
    const commandRuns = [];
    let customRenderPages = [];
    let customCleanups = 0;
    let unmountCount = 0;
    let cardHandle = null;

    await host.mountPlugin('p.alpha', {
      mount(ctx) {
        ctx.commands.register('alpha.openView', (arg) => {
          commandRuns.push(arg);
          return `opened:${arg}`;
        });

        cardHandle = ctx.settingsPage.register({
          id: 'project-entry',
          target: { page: 'project', placement: 'afterHeader' },
          order: 10,
          iconSvg: VALID_SVG,
          title: { 'zh-CN': '增强自定义视图', en: 'Enhanced Customizations' },
          description: { 'zh-CN': '管理当前项目 .agents/ 资产', en: 'Manage project .agents/ assets' },
          badge: '增强版',
          buttons: [
            {
              id: 'jump',
              label: { 'zh-CN': '前往增强视图', en: 'Open Enhanced' },
              variant: 'primary',
              command: 'alpha.openView',
              args: ['enhanced'],
              async onClick(clickCtx) {
                clickEvents.push({
                  buttonId: clickCtx.buttonId,
                  projectName: clickCtx.page.projectName,
                  projectFolders: clickCtx.page.projectFolders
                });
              }
            }
          ],
          onUnmount() {
            unmountCount += 1;
          }
        });

        ctx.settingsPage.register({
          id: 'custom-widget',
          target: { page: 'project', selector: '[data-testid="project-folders-section"]', placement: 'afterAnchor' },
          kind: 'custom',
          order: 20,
          render(slotEl, renderCtx) {
            customRenderPages.push(renderCtx.page.projectName);
            const box = doc.createElement('div');
            box.id = 'alpha-custom-widget';
            box.textContent = `Widget:${renderCtx.page.projectName}`;
            slotEl.appendChild(box);
            return () => {
              customCleanups += 1;
            };
          }
        });
      }
    });

    await host.mountPlugin('p.beta', {
      mount(ctx) {
        ctx.settingsPage.register({
          id: 'quick-btn',
          target: { page: 'project', placement: 'afterHeader' },
          kind: 'button',
          order: 20,
          label: '项目快捷按钮',
          async onClick(clickCtx) {
            clickEvents.push({ buttonId: clickCtx.buttonId, closed: (await clickCtx.closeSettings()).closed });
          }
        });
      }
    });

    // 1. 两个 afterHeader 注入项严格按 order 升序紧随 header 之后，且位于 foldersSection 之前
    const kids = fixture.column.children;
    const headerIdx = kids.indexOf(header);
    const foldersIdx = kids.indexOf(foldersSection);
    const alphaHost = doc.querySelector('[data-agy-slot="settings-page:p.alpha:project-entry"]');
    const betaHost = doc.querySelector('[data-agy-slot="settings-page:p.beta:quick-btn"]');
    const customHost = doc.querySelector('[data-agy-slot="settings-page:p.alpha:custom-widget"]');
    assert.ok(alphaHost && betaHost && customHost);
    assert.equal(kids.indexOf(alphaHost), headerIdx + 1);
    assert.equal(kids.indexOf(betaHost), headerIdx + 2);
    assert.ok(kids.indexOf(betaHost) < foldersIdx);
    assert.equal(kids.indexOf(customHost), foldersIdx + 1);

    // 2. Shadow DOM 内容、标题、按钮与自定义 render 均正确呈现
    const alphaTitle = alphaHost.shadowRoot.querySelector('.ag-sp-title');
    assert.equal(alphaTitle?.textContent, '增强自定义视图');
    const jumpBtn = alphaHost.shadowRoot.querySelector('[data-agy-settings-btn="jump"]');
    assert.ok(jumpBtn);
    assert.equal(jumpBtn.getAttribute('data-variant'), 'primary');
    assert.equal(customHost.shadowRoot.querySelector('#alpha-custom-widget')?.textContent, 'Widget:agy-daddy');

    // 3. 点击主按钮：传递项目上下文并触发命令
    jumpBtn.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(clickEvents.length, 1);
    assert.equal(clickEvents[0].buttonId, 'jump');
    assert.equal(clickEvents[0].projectName, 'agy-daddy');
    assert.deepEqual(clickEvents[0].projectFolders, ['/Volumes/external/Projects/agy-daddy']);
    assert.deepEqual(commandRuns, ['enhanced']);

    // 4. 切换项目 A -> 项目 B：自动重新挂载并刷新 projectName / projectFolders
    fixture.renderProjectPage({
      name: 'demo-app',
      folders: ['/Users/dev/demo-app']
    });
    host.syncNativeSettings();
    assert.deepEqual(customRenderPages, ['agy-daddy', 'demo-app']);
    assert.equal(customCleanups, 1);
    assert.equal(customHost.shadowRoot.querySelector('#alpha-custom-widget')?.textContent, 'Widget:demo-app');

    // 5. 切到 General 设置页：project 专属注入全部自动卸载并触发 onUnmount / renderCleanup
    fixture.renderGeneralPage();
    host.syncNativeSettings();
    assert.equal(doc.querySelector('[data-agy-slot="settings-page:p.alpha:project-entry"]'), null);
    assert.equal(doc.querySelector('[data-agy-slot="settings-page:p.beta:quick-btn"]'), null);
    assert.equal(customCleanups, 2);
    assert.equal(unmountCount, 1);

    // 6. 切回 Project 页后恢复挂载，更新文案，再点快捷按钮关闭原生设置
    fixture.renderProjectPage({ name: 'demo-app', folders: ['/Users/dev/demo-app'] });
    host.syncNativeSettings();
    const updRes = cardHandle.update({ title: '已更新标题' });
    assert.equal(updRes.ok, true);
    assert.equal(
      doc.querySelector('[data-agy-slot="settings-page:p.alpha:project-entry"]').shadowRoot.querySelector('.ag-sp-title')?.textContent,
      '已更新标题'
    );

    const betaBtn = doc.querySelector('[data-agy-slot="settings-page:p.beta:quick-btn"]').shadowRoot.querySelector('[data-agy-settings-btn="primary"]');
    betaBtn.click();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(fixture.getClosedCount(), 1);
    assert.equal(clickEvents[clickEvents.length - 1].closed, true);

    // 7. 卸载插件零泄漏校验
    await host.disposePlugin('p.alpha');
    assert.equal(host.getPluginUsageStats('p.alpha').domNodes, 0);
    await host.disposePlugin('p.beta');
    assert.equal(host.getPluginUsageStats('p.beta').domNodes, 0);
  } finally {
    await host.dispose();
  }
});

test('主世界 ctx.settingsPage 参数校验、重复注册拦截与故障隔离', async () => {
  const doc = createMockDocument();
  const fixture = buildNativeSettingsFixture(doc);
  fixture.renderProjectPage();

  const host = createHostRuntime({
    document: doc,
    window: { location: { href: 'https://127.0.0.1:51410/' } },
    anchorsRegistry: loadAnchorsRegistry()
  });

  try {
    let api = null;
    await host.mountPlugin('p.strict', {
      mount(ctx) {
        api = ctx.settingsPage;
      }
    });

    assert.throws(() => api.register(null), /SETTINGS_PAGE_INVALID_ENTRY/);
    assert.throws(() => api.register({ id: 'bad id!', title: 'X' }), /SETTINGS_PAGE_INVALID_ID/);
    assert.throws(() => api.register({ id: 'empty' }), /SETTINGS_PAGE_EMPTY_INJECTION/);
    assert.throws(() => api.register({ id: 'bad-target', target: { placement: 'middle' }, title: 'X' }), /SETTINGS_PAGE_INVALID_TARGET/);
    assert.throws(() => api.register({ id: 'bad-svg', title: 'X', iconSvg: '<svg><script>alert(1)</script></svg>' }), /SETTINGS_PAGE_INVALID_ICON/);
    assert.throws(() => api.register({ id: 'bad-btn', title: 'X', buttons: [{ id: 'b1', label: 'NoAction' }] }), /SETTINGS_PAGE_MISSING_ACTION/);

    const h = api.register({
      id: 'dup-check',
      target: { page: 'project' },
      title: 'Safe Card',
      render() { throw new Error('boom-render'); },
      buttons: [{ id: 'b', label: 'Throw', onClick() { throw new Error('boom-click'); } }]
    });
    assert.throws(() => api.register({ id: 'dup-check', title: 'Again' }), /SETTINGS_PAGE_DUPLICATE_ENTRY/);

    // 点击抛错按钮不会崩溃宿主
    const hostNode = doc.querySelector('[data-agy-slot="settings-page:p.strict:dup-check"]');
    assert.ok(hostNode);
    hostNode.shadowRoot.querySelector('[data-agy-settings-btn="b"]').click();
    assert.equal(h.dispose(), true);
    assert.equal(h.dispose(), false);
  } finally {
    await host.dispose();
  }
});

test('隔离世界（world="isolated"）第三方插件通过 SDK Mock Harness 端到端注册设置页内容/按钮、交互与零泄漏卸载', async () => {
  const tmpPluginDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sp-iso-'));
  fs.mkdirSync(path.join(tmpPluginDir, 'src'), { recursive: true });

  fs.writeFileSync(path.join(tmpPluginDir, 'agy-plugin.json'), JSON.stringify(makeManifest({
    id: 'third.sp-ext',
    main: './src/node.js',
    contributes: {
      'settingsPage.injections': [
        { id: 'proj-card', page: 'project', title: 'Project Helper', order: 15 }
      ],
      commands: [
        { id: 'spExt.record', title: 'Record Click' }
      ]
    }
  }), null, 2));

  fs.writeFileSync(path.join(tmpPluginDir, 'src', 'node.js'), `'use strict';
const logs = [];
let disposers = [];
async function activate(host) {
  const unreg = await host.commands.register('spExt.record', (tag) => {
    logs.push(String(tag || 'ok'));
    return { ok: true, count: logs.length };
  });
  if (typeof unreg === 'function') disposers.push(unreg);
  disposers.push(host.services.provide('spExtLog', {
    getLogs: () => [...logs]
  }));
}
function deactivate() {
  for (const fn of disposers.splice(0)) try { fn(); } catch {}
}
module.exports = { activate, deactivate };
`);

  fs.writeFileSync(path.join(tmpPluginDir, 'src', 'renderer.js'), `'use strict';
let handles = [];
function mount(ctx) {
  globalThis.__spState = { clicks: [], mounts: [], unmounts: 0, cleanups: 0 };
  const h1 = ctx.settingsPage.register({
    id: 'proj-card',
    target: { page: 'project', placement: 'afterHeader' },
    order: 15,
    title: { 'zh-CN': '项目工具卡', en: 'Project Helper Card' },
    description: '由隔离世界第三方插件注入',
    buttons: [
      {
        id: 'go',
        label: '立即执行',
        variant: 'primary',
        command: 'spExt.record',
        args: ['from-settings-page'],
        async onClick(clickCtx) {
          globalThis.__spState.clicks.push({
            buttonId: clickCtx.buttonId,
            projectName: clickCtx.page.projectName,
            folders: clickCtx.page.projectFolders
          });
          await clickCtx.closeSettings();
        }
      }
    ],
    render(slotEl, renderCtx) {
      globalThis.__spState.mounts.push(renderCtx.page.projectName);
      const badge = document.createElement('div');
      badge.id = 'iso-sp-custom-line';
      badge.textContent = 'IsoSlot:' + renderCtx.page.projectName;
      slotEl.appendChild(badge);
      return function() {
        globalThis.__spState.cleanups += 1;
      };
    },
    onUnmount() {
      globalThis.__spState.unmounts += 1;
    }
  });
  handles.push(h1);
  globalThis.__spApi = {
    updateTitle: (title) => h1.update({ title }),
    list: () => ctx.settingsPage.list()
  };
}
function dispose() {
  for (const h of handles.splice(0)) {
    try { void h.dispose(); } catch {}
  }
}
module.exports = { mount, dispose };
`);

  const harness = createMockHostHarness();
  await harness.bridge.start();
  harness.rendererHost.configure({
    bridgePort: harness.bridge.port,
    hostToken: harness.bridge.hostToken
  });
  try {
    const fixture = buildNativeSettingsFixture(harness.mockDoc);
    fixture.renderProjectPage({
      name: 'workspace-x',
      folders: ['/Volumes/external/Projects/workspace-x']
    });

    const loaded = await harness.loadAndRunPlugin(tmpPluginDir, {
      trustLevel: 'T2',
      grantedPermissions: ['dom:write']
    });
    harness.rendererHost.syncNativeSettings();
    await new Promise((r) => setTimeout(r, 30));

    const isoCtx = harness.isolatedWorlds.get('third.sp-ext');
    assert.ok(isoCtx);
    const hostNode = harness.mockDoc.querySelector('[data-agy-slot="settings-page:third.sp-ext:proj-card"]');
    assert.ok(hostNode, 'Isolated settingsPage card must mount on project settings page');
    assert.equal(hostNode.shadowRoot.querySelector('.ag-sp-title')?.textContent, '项目工具卡');
    assert.equal(hostNode.shadowRoot.querySelector('#iso-sp-custom-line')?.textContent, 'IsoSlot:workspace-x');
    assert.deepEqual(Array.from(isoCtx.__spState.mounts), ['workspace-x']);

    // 更新标题与列出注入项
    const updRes = await isoCtx.__spApi.updateTitle('新工具卡标题');
    assert.equal(updRes.ok, true);
    assert.equal(hostNode.shadowRoot.querySelector('.ag-sp-title')?.textContent, '新工具卡标题');
    const listed = await isoCtx.__spApi.list();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].mounted, true);

    // 点击按钮触发隔离世界 onClick + 关闭原生设置 + Node 命令执行
    hostNode.shadowRoot.querySelector('[data-agy-settings-btn="go"]').click();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(isoCtx.__spState.clicks.length, 1);
    assert.equal(isoCtx.__spState.clicks[0].projectName, 'workspace-x');
    assert.deepEqual(Array.from(isoCtx.__spState.clicks[0].folders), ['/Volumes/external/Projects/workspace-x']);
    assert.equal(fixture.getClosedCount(), 1);
    const logRes = await harness.bus.callService('spExtLog', 'getLogs', []);
    assert.deepEqual(logRes.value, ['from-settings-page']);

    // 卸载插件并验证零泄漏
    await harness.unloadPlugin('third.sp-ext');
    assert.ok(isoCtx.__spState.cleanups >= 1);
    harness.assertCleanDispose('third.sp-ext');
  } finally {
    await harness.cleanup();
    try { fs.rmSync(tmpPluginDir, { recursive: true, force: true }); } catch {}
  }
});
