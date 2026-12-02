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
const { createMockDocument, createMockHostHarness } = require('../sdk/mock-harness');

const VALID_SVG = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5" stroke="currentColor"/></svg>';

function makeManifest(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'third.sidebar-demo',
    publisher: 'third',
    version: '1.0.0',
    displayName: { 'zh-CN': '右侧边栏示例', en: 'Right Sidebar Demo' },
    engines: { agyDaddy: '^1.0.0', antigravity: '>=2.32.0' },
    renderer: './src/renderer.js',
    world: 'isolated',
    permissions: ['dom:write'],
    ...overrides
  };
}

test('manifest 契约支持 contributes["rightSidebar.entries"] 声明与字段校验', () => {
  assert.equal(CONTRIBUTION_POINTS.includes('rightSidebar.entries'), true);

  const okRes = validateManifest(makeManifest({
    contributes: {
      'rightSidebar.entries': [
        { id: 'notes', label: { 'zh-CN': '笔记', en: 'Notes' }, title: '打开笔记面板', order: 20 },
        { id: 'quick-run', label: 'Quick Run', order: 30 }
      ]
    }
  }));
  assert.equal(okRes.ok, true, okRes.errors.join('; '));

  // 非数组、重复 ID、非法 ID、空 label、非有限 order 均被拒绝
  assert.equal(validateManifest(makeManifest({ contributes: { 'rightSidebar.entries': {} } })).ok, false);
  const dupRes = validateManifest(makeManifest({
    contributes: {
      'rightSidebar.entries': [
        { id: 'dup', label: 'A' },
        { id: 'dup', label: 'B' }
      ]
    }
  }));
  assert.equal(dupRes.ok, false);
  assert.match(dupRes.errors.join(' '), /duplicates "dup"/);

  const badId = validateManifest(makeManifest({
    contributes: { 'rightSidebar.entries': [{ id: 'bad id!', label: 'A' }] }
  }));
  assert.equal(badId.ok, false);

  const badLabel = validateManifest(makeManifest({
    contributes: { 'rightSidebar.entries': [{ id: 'ok', label: '   ' }] }
  }));
  assert.equal(badLabel.ok, false);

  const badOrder = validateManifest(makeManifest({
    contributes: { 'rightSidebar.entries': [{ id: 'ok', order: '10' }] }
  }));
  assert.equal(badOrder.ok, false);
});

test('主世界 ctx.rightSidebar 完整生命周期：动态渲染、面板切换、更新、注销、自动清理与层级联动', async () => {
  const doc = createMockDocument();
  const portalCalls = [];
  const win = {
    innerWidth: 1440,
    innerHeight: 900,
    location: { href: 'https://127.0.0.1:51410/' },
    electronNative: {
      wcvBrowser: {
        setPortalOverlayOpen(open) {
          portalCalls.push(Boolean(open));
          return Promise.resolve();
        }
      }
    }
  };

  const host = createHostRuntime({
    document: doc,
    window: win,
    anchorsRegistry: loadAnchorsRegistry(),
    locale: 'zh-CN'
  });

  try {
    let actionClicks = 0;
    let lastClickCtx = null;
    let commandRuns = [];
    let panelARenderCount = 0;
    let panelACleanupCount = 0;
    let panelAToggles = [];
    let panelBToggles = [];
    let handleA = null;
    let handleAction = null;

    await host.mountPlugin('p.alpha', {
      mount(ctx) {
        // 同时挂载已有顶栏胶囊，验证与右侧边栏共存互不干扰
        ctx.topbar.registerUnit({ id: 'top-a', order: 10, label: 'AlphaTop' });
        ctx.commands.register('alpha.ping', (val) => {
          commandRuns.push(val);
          return `pong:${val}`;
        });

        handleA = ctx.rightSidebar.registerEntry({
          id: 'notes',
          label: { 'zh-CN': '随手记', en: 'Notes' },
          title: { 'zh-CN': '打开随手记', en: 'Open Notes' },
          panelTitle: { 'zh-CN': '随手记面板', en: 'Notes Panel' },
          iconSvg: VALID_SVG,
          badge: 3,
          tone: 'accent',
          order: 20,
          panelWidth: 420,
          render(bodyEl, renderCtx) {
            panelARenderCount += 1;
            const p = doc.createElement('p');
            p.id = 'alpha-notes-content';
            p.textContent = `Rendered:${renderCtx.fullId}`;
            bodyEl.appendChild(p);
            return () => {
              panelACleanupCount += 1;
            };
          },
          onToggle(open) {
            panelAToggles.push(open);
          }
        });

        handleAction = ctx.rightSidebar.registerEntry({
          id: 'quick',
          label: '快捷执行',
          icon: '⚡',
          order: 10,
          command: 'alpha.ping',
          args: ['now'],
          onClick(clickCtx) {
            actionClicks += 1;
            lastClickCtx = clickCtx;
          }
        });
      }
    });

    await host.mountPlugin('p.beta', {
      mount(ctx) {
        ctx.rightSidebar.registerEntry({
          id: 'inspector',
          label: 'Inspector',
          order: 30,
          panelWidth: 9999, // 超过上限应安全裁剪到 640
          render(bodyEl) {
            const box = doc.createElement('div');
            box.id = 'beta-inspector-content';
            box.textContent = 'Beta Panel';
            bodyEl.appendChild(box);
          },
          onToggle(open) {
            panelBToggles.push(open);
          }
        });
      }
    });

    const hostEl = doc.getElementById('agy-daddy-host');
    const shadow = hostEl.shadowRoot;
    const railEl = shadow.querySelector('#agy-right-sidebar-rail');
    const panelEl = shadow.querySelector('#agy-right-sidebar-panel');
    const panelTitleEl = shadow.querySelector('#agy-right-panel-title');
    const closeBtn = shadow.querySelector('#agy-right-panel-close-btn');
    const settingsBtn = shadow.querySelector('#agy-right-panel-settings-btn');

    // 1. 顶栏原有胶囊不受影响；右侧边栏按 order 升序渲染 3 个入口
    assert.ok(shadow.querySelector('[data-agy-slot="unit:p.alpha:top-a"]'));
    assert.equal(railEl.hidden, false);
    assert.equal(railEl.getAttribute('data-entry-count'), '3');
    assert.deepEqual(
      railEl.children.map((el) => `${el.getAttribute('data-plugin-id')}:${el.getAttribute('data-entry-id')}`),
      ['p.alpha:quick', 'p.alpha:notes', 'p.beta:inspector']
    );

    const quickBtn = shadow.querySelector('[data-agy-slot="right-sidebar-entry:p.alpha:quick"]');
    const notesBtn = shadow.querySelector('[data-agy-slot="right-sidebar-entry:p.alpha:notes"]');
    const betaBtn = shadow.querySelector('[data-agy-slot="right-sidebar-entry:p.beta:inspector"]');

    assert.equal(quickBtn.querySelector('.ag-right-entry-icon-text')?.textContent, '⚡');
    assert.equal(notesBtn.querySelector('.ag-right-entry-badge')?.textContent, '3');
    assert.equal(notesBtn.getAttribute('aria-label'), '随手记');
    assert.equal(notesBtn.getAttribute('title'), '打开随手记');
    // 未指定 iconSvg/icon 时自动生成首字母缩写
    assert.equal(betaBtn.querySelector('.ag-right-entry-icon-text')?.textContent, 'I');

    // 2. 点击动作型入口：触发 onClick 与 command，但不展开空面板
    quickBtn.click();
    assert.equal(actionClicks, 1);
    assert.equal(lastClickCtx.id, 'quick');
    assert.equal(lastClickCtx.fullId, 'p.alpha:quick');
    assert.equal(lastClickCtx.open, false);
    assert.deepEqual(commandRuns, ['now']);
    assert.equal(panelEl.hidden, true);

    // 3. 点击面板型入口 notes：展开抽屉、懒渲染一次、激活 occluder 与 elevation
    notesBtn.click();
    assert.equal(panelEl.hidden, false);
    assert.equal(panelTitleEl.textContent, '随手记面板');
    assert.equal(panelEl.style.getPropertyValue('--ag-right-panel-width'), '420px');
    assert.equal(notesBtn.getAttribute('data-active'), 'true');
    assert.equal(notesBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(panelARenderCount, 1);
    assert.equal(shadow.querySelector('#alpha-notes-content')?.textContent, 'Rendered:p.alpha:notes');
    assert.deepEqual(panelAToggles, [true]);
    assert.equal(hostEl.getAttribute('data-elevated'), 'true');
    assert.equal(portalCalls[portalCalls.length - 1], true);

    // 4. 切换语言时动态更新右侧边栏标题与标签
    host.setStickyState('state:host.locale@1', { locale: 'en' });
    assert.equal(notesBtn.getAttribute('aria-label'), 'Notes');
    assert.equal(notesBtn.getAttribute('title'), 'Open Notes');
    assert.equal(panelTitleEl.textContent, 'Notes Panel');

    // 5. 点击另一个插件的面板入口 beta：平滑切换并通知前一个关闭
    betaBtn.click();
    assert.equal(host.getActiveRightSidebarEntry(), 'p.beta:inspector');
    assert.equal(panelEl.style.getPropertyValue('--ag-right-panel-width'), '640px');
    assert.equal(notesBtn.getAttribute('data-active'), 'false');
    assert.equal(betaBtn.getAttribute('data-active'), 'true');
    assert.deepEqual(panelAToggles, [true, false]);
    assert.deepEqual(panelBToggles, [true]);
    assert.equal(shadow.querySelector('[data-agy-slot="right-sidebar-panel:p.alpha:notes"]').hidden, true);
    assert.equal(shadow.querySelector('[data-agy-slot="right-sidebar-panel:p.beta:inspector"]').hidden, false);

    // 6. 点击关闭按钮关闭面板，再次点击 notes 复用已渲染 DOM 不重复渲染
    closeBtn.click();
    assert.equal(panelEl.hidden, true);
    assert.equal(host.getActiveRightSidebarEntry(), null);
    assert.deepEqual(panelBToggles, [true, false]);

    notesBtn.click();
    assert.equal(panelEl.hidden, false);
    assert.equal(panelARenderCount, 1); // 未重新 render

    // 7. 动态 update：修改 badge/order/panelTitle 与替换 render（触发旧 cleanup 并原地重绘）
    const updRes = handleA.update({
      badge: '9+',
      tone: 'warn',
      order: 5,
      panelTitle: 'Updated Notes',
      render(bodyEl) {
        const p = doc.createElement('p');
        p.id = 'alpha-notes-v2';
        p.textContent = 'V2 Content';
        bodyEl.appendChild(p);
      }
    });
    assert.equal(updRes.ok, true);
    assert.equal(panelACleanupCount, 1);
    assert.equal(shadow.querySelector('#alpha-notes-v2')?.textContent, 'V2 Content');
    assert.equal(notesBtn.querySelector('.ag-right-entry-badge')?.textContent, '9+');
    assert.equal(notesBtn.getAttribute('data-tone'), 'warn');
    assert.equal(panelTitleEl.textContent, 'Updated Notes');
    assert.deepEqual(
      railEl.children.map((el) => el.getAttribute('data-entry-id')),
      ['notes', 'quick', 'inspector']
    );

    // 8. 按 Esc 关闭右侧边栏面板
    doc.dispatchEvent({ type: 'keydown', key: 'Escape' });
    assert.equal(panelEl.hidden, true);

    // 9. 点击设置齿轮可跳转对应插件设置
    betaBtn.click();
    assert.equal(settingsBtn.getAttribute('data-right-panel-settings'), 'p.beta');
    settingsBtn.click();
    assert.equal(panelEl.hidden, true);
    assert.equal(host.getSettingsMode(), 'modal');
    host.closeSettings();

    // 10. 显式注销单个入口（幂等），不影响其他入口
    assert.equal(handleAction.dispose(), true);
    assert.equal(handleAction.dispose(), false);
    assert.equal(shadow.querySelector('[data-agy-slot="right-sidebar-entry:p.alpha:quick"]'), null);
    assert.equal(railEl.children.length, 2);

    // 11. 卸载 p.alpha 自动清理其剩余右侧边栏入口与顶栏胶囊，p.beta 完整保留
    assert.equal(host.getPluginUsageStats('p.alpha').domNodes, 2); // 1 topbar unit + 1 rightSidebar entry
    await host.disposePlugin('p.alpha');
    assert.equal(host.getPluginUsageStats('p.alpha').domNodes, 0);
    assert.equal(shadow.querySelector('[data-agy-slot="right-sidebar-entry:p.alpha:notes"]'), null);
    assert.equal(shadow.querySelector('[data-agy-slot="right-sidebar-panel:p.alpha:notes"]'), null);
    assert.equal(railEl.hidden, false);
    assert.equal(railEl.children.length, 1);
    assert.equal(host.getRightSidebarEntries().length, 1);

    // 12. 卸载最后一个插件 p.beta 后，右侧边栏自动隐藏且零残留
    await host.disposePlugin('p.beta');
    assert.equal(host.getPluginUsageStats('p.beta').domNodes, 0);
    assert.equal(railEl.hidden, true);
    assert.equal(railEl.getAttribute('data-entry-count'), '0');
    assert.equal(panelEl.hidden, true);
  } finally {
    await host.dispose();
  }
});

test('主世界 ctx.rightSidebar 严格校验重复注册、缺失/非法参数与故障隔离', async () => {
  const doc = createMockDocument();
  const host = createHostRuntime({
    document: doc,
    window: { innerWidth: 1280, innerHeight: 800, location: { href: 'https://127.0.0.1:51410/' } },
    anchorsRegistry: loadAnchorsRegistry()
  });

  try {
    let ctxRef = null;
    await host.mountPlugin('p.validate', {
      mount(ctx) {
        ctxRef = ctx;
      }
    });

    // 参数缺失/非法
    assert.throws(() => ctxRef.rightSidebar.registerEntry(null), /RIGHT_SIDEBAR_INVALID_ENTRY/);
    assert.throws(() => ctxRef.rightSidebar.registerEntry({}), /RIGHT_SIDEBAR_INVALID_ID/);
    assert.throws(() => ctxRef.rightSidebar.registerEntry({ id: 'bad id', label: 'X', onClick() {} }), /RIGHT_SIDEBAR_INVALID_ID/);
    assert.throws(() => ctxRef.rightSidebar.registerEntry({ id: 'a', label: '   ', onClick() {} }), /RIGHT_SIDEBAR_INVALID_LABEL/);
    assert.throws(() => ctxRef.rightSidebar.registerEntry({ id: 'a', label: 'A' }), /RIGHT_SIDEBAR_MISSING_ACTION/);
    assert.throws(
      () => ctxRef.rightSidebar.registerEntry({ id: 'a', label: 'A', iconSvg: '<svg><script>alert(1)</script></svg>', onClick() {} }),
      /RIGHT_SIDEBAR_INVALID_ICON/
    );
    assert.throws(
      () => ctxRef.rightSidebar.registerEntry({ id: 'a', label: 'A', iconSvg: '<svg onload="evil()"></svg>', onClick() {} }),
      /RIGHT_SIDEBAR_INVALID_ICON/
    );
    assert.throws(
      () => ctxRef.rightSidebar.registerEntry({ id: 'a', label: 'A', icon: '<b>x</b>', onClick() {} }),
      /RIGHT_SIDEBAR_INVALID_ICON/
    );
    assert.throws(
      () => ctxRef.rightSidebar.registerEntry({ id: 'a', label: 'A', order: NaN, onClick() {} }),
      /RIGHT_SIDEBAR_INVALID_ORDER/
    );
    assert.throws(
      () => ctxRef.rightSidebar.registerEntry({ id: 'a', label: 'A', tone: 'rainbow', onClick() {} }),
      /RIGHT_SIDEBAR_INVALID_TONE/
    );
    assert.throws(
      () => ctxRef.rightSidebar.registerEntry({ id: 'a', label: 'A', accentColor: 'not-a-hex', onClick() {} }),
      /RIGHT_SIDEBAR_INVALID_ACCENT_COLOR/
    );
    assert.throws(
      () => ctxRef.rightSidebar.registerEntry({ id: 'a', label: 'A', panelWidth: -100, onClick() {} }),
      /RIGHT_SIDEBAR_INVALID_PANEL_WIDTH/
    );
    assert.throws(
      () => ctxRef.rightSidebar.registerEntry({ id: 'a', label: 'A', onClick: 'not-fn' }),
      /RIGHT_SIDEBAR_INVALID_CALLBACK/
    );

    // 重复注册校验
    const h = ctxRef.rightSidebar.registerEntry({ id: 'unique', label: 'Unique', onClick() {} });
    assert.throws(
      () => ctxRef.rightSidebar.registerEntry({ id: 'unique', label: 'Unique 2', onClick() {} }),
      /RIGHT_SIDEBAR_DUPLICATE_ENTRY/
    );

    // updateEntry 校验：不能移除唯一行为、不存在返回结构化错误
    assert.throws(() => h.update({ onClick: null }), /RIGHT_SIDEBAR_MISSING_ACTION/);
    const notFound = ctxRef.rightSidebar.updateEntry('non-existent', { label: 'New' });
    assert.equal(notFound.ok, false);
    assert.match(notFound.error, /RIGHT_SIDEBAR_ENTRY_NOT_FOUND/);

    // 注销后允许以相同 ID 重新注册
    assert.equal(h.dispose(), true);
    const h2 = ctxRef.rightSidebar.registerEntry({ id: 'unique', label: 'Re-registered', onClick() {} });
    assert.equal(h2.id, 'unique');
    assert.equal(ctxRef.rightSidebar.listEntries().length, 1);

    // 故障隔离：回调抛错不影响其他插件入口
    let healthyClicked = 0;
    await host.mountPlugin('p.buggy', {
      mount(ctx) {
        ctx.rightSidebar.registerEntry({
          id: 'boom',
          label: 'Boom',
          onClick() {
            throw new Error('plugin click exploded');
          }
        });
      }
    });
    await host.mountPlugin('p.healthy', {
      mount(ctx) {
        ctx.rightSidebar.registerEntry({
          id: 'ok',
          label: 'OK',
          onClick() {
            healthyClicked += 1;
          }
        });
      }
    });

    const shadow = doc.getElementById('agy-daddy-host').shadowRoot;
    assert.doesNotThrow(() => {
      shadow.querySelector('[data-agy-slot="right-sidebar-entry:p.buggy:boom"]').click();
    });
    shadow.querySelector('[data-agy-slot="right-sidebar-entry:p.healthy:ok"]').click();
    assert.equal(healthyClicked, 1);
  } finally {
    await host.dispose();
  }
});

test('隔离世界（world="isolated"）第三方插件通过 SDK Mock Harness 端到端注册、交互、更新与零泄漏卸载', async () => {
  const harness = createMockHostHarness();
  await harness.bridge.start();
  harness.rendererHost.configure({
    bridgePort: harness.bridge.port,
    hostToken: harness.bridge.hostToken
  });
  const tmpPluginDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-rs-third-party-'));
  try {
    fs.mkdirSync(path.join(tmpPluginDir, 'src'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpPluginDir, 'agy-plugin.json'),
      JSON.stringify(makeManifest({
        id: 'third.notes',
        publisher: 'third',
        main: './src/node.js',
        renderer: './src/renderer.js',
        contributes: {
          'rightSidebar.entries': [
            { id: 'notes-panel', label: '第三方笔记', order: 15 },
            { id: 'quick-note', label: '快速记录', order: 25 }
          ],
          commands: [
            { id: 'notes.log', title: '记录日志' }
          ]
        }
      }), null, 2)
    );

    fs.writeFileSync(
      path.join(tmpPluginDir, 'src', 'node.js'),
      `'use strict';
let stopCmd = null;
const logs = [];
module.exports = {
  async activate(host) {
    stopCmd = await host.commands.register('notes.log', (msg) => {
      logs.push(String(msg || ''));
      return logs.length;
    });
    host.services.provide('notesLog', { getLogs: () => [...logs] });
  },
  async deactivate() {
    if (typeof stopCmd === 'function') stopCmd();
    stopCmd = null;
  }
};
`
    );

    fs.writeFileSync(
      path.join(tmpPluginDir, 'src', 'renderer.js'),
      `'use strict';
let panelHandle = null;
let actionHandle = null;

module.exports = {
  mount(ctx) {
    globalThis.__rsState = {
      clicks: 0,
      toggles: [],
      renders: 0,
      cleanups: 0,
      duplicateError: null
    };

    panelHandle = ctx.rightSidebar.registerEntry({
      id: 'notes-panel',
      label: '第三方笔记',
      panelTitle: '第三方笔记抽屉',
      iconSvg: '${VALID_SVG}',
      badge: '1',
      order: 15,
      render(bodyEl, renderCtx) {
        globalThis.__rsState.renders += 1;
        const div = document.createElement('div');
        div.id = 'third-party-panel-body';
        div.textContent = 'Isolated:' + renderCtx.fullId;
        bodyEl.appendChild(div);
        return () => {
          globalThis.__rsState.cleanups += 1;
        };
      },
      onToggle(open) {
        globalThis.__rsState.toggles.push(open);
      }
    });

    // 验证隔离世界内同步拦阻重复注册
    try {
      ctx.rightSidebar.registerEntry({ id: 'notes-panel', label: 'Dup', onClick() {} });
    } catch (err) {
      globalThis.__rsState.duplicateError = err.message;
    }

    actionHandle = ctx.rightSidebar.registerEntry({
      id: 'quick-note',
      label: '快速记录',
      icon: '✎',
      order: 25,
      command: 'notes.log',
      args: ['from-sidebar'],
      onClick(clickCtx) {
        globalThis.__rsState.clicks += 1;
        globalThis.__rsState.lastClickId = clickCtx.fullId;
      }
    });

    globalThis.__rsApi = {
      updateBadge: (badge) => panelHandle.update({ badge }),
      togglePanel: (force) => panelHandle.toggle(force),
      listEntries: () => ctx.rightSidebar.listEntries(),
      disposeAction: () => actionHandle.dispose()
    };
  },
  dispose() {
    // 故意保留 panelHandle 未手动 dispose，验证卸载时自动回收无泄漏
    panelHandle = null;
    actionHandle = null;
  }
};
`
    );

    const loaded = await harness.loadAndRunPlugin(tmpPluginDir, {
      trustLevel: 'T2',
      grantedPermissions: ['dom:write']
    });
    assert.equal(loaded.trust.world, 'isolated');

    const isoCtx = harness.isolatedWorlds.get('third.notes');
    assert.ok(isoCtx);
    assert.match(isoCtx.__rsState.duplicateError || '', /RIGHT_SIDEBAR_DUPLICATE_ENTRY/);

    const hostEl = harness.mockDoc.getElementById('agy-daddy-host');
    const shadow = hostEl.shadowRoot;
    const railEl = shadow.querySelector('#agy-right-sidebar-rail');
    const panelEl = shadow.querySelector('#agy-right-sidebar-panel');
    assert.equal(railEl.hidden, false);
    assert.equal(railEl.children.length, 2);

    // 1. 点击面板入口：跨世界事件驱动 isolated render() 写入 Shadow DOM 槽位
    const panelBtn = shadow.querySelector('[data-agy-slot="right-sidebar-entry:third.notes:notes-panel"]');
    panelBtn.click();
    assert.equal(panelEl.hidden, false);
    assert.equal(shadow.querySelector('#third-party-panel-body')?.textContent, 'Isolated:third.notes:notes-panel');
    assert.equal(isoCtx.__rsState.renders, 1);
    assert.deepEqual(Array.from(isoCtx.__rsState.toggles), [true]);

    // 2. 隔离世界调用 update & listEntries
    const updRes = await isoCtx.__rsApi.updateBadge('5');
    assert.equal(updRes.ok, true);
    assert.equal(panelBtn.querySelector('.ag-right-entry-badge')?.textContent, '5');

    const listed = await isoCtx.__rsApi.listEntries();
    assert.equal(listed.length, 2);
    assert.equal(listed[0].id, 'notes-panel');
    assert.equal(listed[0].active, true);

    // 3. 点击动作入口：触发隔离世界 onClick 与 Node 命令执行
    const actionBtn = shadow.querySelector('[data-agy-slot="right-sidebar-entry:third.notes:quick-note"]');
    actionBtn.click();
    assert.equal(isoCtx.__rsState.clicks, 1);
    assert.equal(isoCtx.__rsState.lastClickId, 'third.notes:quick-note');

    // 等待异步命令执行完成
    let logRes = await harness.bus.callService('notesLog', 'getLogs', []);
    for (let i = 0; i < 100 && !(logRes.value || []).length; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
      logRes = await harness.bus.callService('notesLog', 'getLogs', []);
    }
    assert.deepEqual(logRes.value, ['from-sidebar']);

    // 4. 显式注销动作入口
    const removed = await isoCtx.__rsApi.disposeAction();
    assert.equal(removed, true);
    assert.equal(railEl.children.length, 1);

    // 5. 卸载插件：自动清理未显式注销的 panelHandle，触发 render cleanup，且通过零泄漏门禁
    await harness.unloadPlugin('third.notes');
    assert.equal(isoCtx.__rsState.cleanups, 1);
    assert.equal(railEl.hidden, true);
    assert.equal(panelEl.hidden, true);
    harness.assertCleanDispose('third.notes');
  } finally {
    await harness.cleanup();
    try { fs.rmSync(tmpPluginDir, { recursive: true, force: true }); } catch {}
  }
});
