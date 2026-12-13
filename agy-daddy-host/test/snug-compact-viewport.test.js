'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHostRuntime } = require('../src/renderer/host-runtime');
const { createMockDocument } = require('../sdk/mock-harness');
const { buildHostRenderer } = require('../scripts/build-renderer');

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

function createResizableMockWindow(width, height) {
  const listeners = new Map();
  return {
    innerWidth: width,
    innerHeight: height,
    location: { href: 'https://127.0.0.1:51410/' },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    resizeTo(w, h) {
      this.innerWidth = w;
      this.innerHeight = h;
      for (const fn of listeners.get('resize') || []) {
        fn({ type: 'resize' });
      }
    }
  };
}

test('Snug 窄屏与矮屏契约：四视口下 data-agy-compact-viewport / data-agy-short-viewport / --ag-safe-bottom 与动态 resize 切换', async () => {
  const doc = createMockDocument();
  const win = createResizableMockWindow(390, 844);
  const runtime = createHostRuntime({ document: doc, window: win });

  try {
    await runtime.mountPlugin('demo.p1', {
      mount(ctx) {
        ctx.topbar.registerUnit({ id: 'u1', label: 'U1', order: 1 });
      }
    });
    const hostEl = doc.getElementById('agy-daddy-host');
    assert.ok(hostEl, 'hostEl should be mounted');
    assert.ok(hostEl.shadowRoot, 'shadow root should exist');

    // 1. 390x844 (Snug 手机竖屏 + 2级缩放)
    assert.equal(doc.documentElement.getAttribute('data-agy-compact-viewport'), 'true');
    assert.equal(hostEl.getAttribute('data-agy-compact-viewport'), 'true');
    assert.equal(doc.documentElement.getAttribute('data-agy-short-viewport'), null);
    assert.equal(doc.documentElement.style.getPropertyValue('--ag-safe-bottom'), '36px');
    assert.equal(hostEl.style.getPropertyValue('--ag-safe-bottom'), '36px');

    // 2. 540x950 (Snug 手机竖屏 100% 缩放)
    win.resizeTo(540, 950);
    assert.equal(doc.documentElement.getAttribute('data-agy-compact-viewport'), 'true');
    assert.equal(hostEl.getAttribute('data-agy-compact-viewport'), 'true');
    assert.equal(doc.documentElement.getAttribute('data-agy-short-viewport'), null);
    assert.equal(doc.documentElement.style.getPropertyValue('--ag-safe-bottom'), '36px');

    // 3. 957x525 (Snug 手机横屏矮视口)
    win.resizeTo(957, 525);
    assert.equal(doc.documentElement.getAttribute('data-agy-compact-viewport'), null);
    assert.equal(hostEl.getAttribute('data-agy-compact-viewport'), null);
    assert.equal(doc.documentElement.getAttribute('data-agy-short-viewport'), 'true');
    assert.equal(hostEl.getAttribute('data-agy-short-viewport'), 'true');
    assert.equal(doc.documentElement.style.getPropertyValue('--ag-safe-bottom'), '36px');

    // 4. 1280x800 (桌面常规视口)
    win.resizeTo(1280, 800);
    assert.equal(doc.documentElement.getAttribute('data-agy-compact-viewport'), null);
    assert.equal(hostEl.getAttribute('data-agy-compact-viewport'), null);
    assert.equal(doc.documentElement.getAttribute('data-agy-short-viewport'), null);
    assert.equal(hostEl.getAttribute('data-agy-short-viewport'), null);
    assert.equal(doc.documentElement.style.getPropertyValue('--ag-safe-bottom'), '0px');
  } finally {
    runtime.dispose();
  }
});

test('Snug 窄屏顶栏收折、Popover 全宽定位与安全模式浮标避让 36px 安全区', async () => {
  const doc = createMockDocument();
  const win = createResizableMockWindow(390, 844);
  const runtime = createHostRuntime({ document: doc, window: win });

  try {
    let popCtrl = null;
    await runtime.mountPlugin('demo.p1', {
      mount(ctx) {
        for (let i = 1; i <= 3; i += 1) {
          ctx.topbar.registerUnit({
            id: `unit-${i}`,
            label: `Unit ${i}`,
            order: i,
            onClick: () => popCtrl?.toggle()
          });
        }
        popCtrl = ctx.topbar.registerPopover({
          id: 'pop-1',
          title: 'Demo Popover',
          anchorId: 'unit-1',
          render(body) {
            const div = doc.createElement('div');
            div.textContent = 'Body';
            body.appendChild(div);
          }
        });
      }
    });

    const hostEl = doc.getElementById('agy-daddy-host');
    const shadow = hostEl.shadowRoot;

    // 390px 下 pinned 插件全部进入左侧可横滑轨道，不强制收折进溢出菜单；unpinned 仍进溢出菜单
    const barTrack = shadow.querySelector('#agy-topbar-track');
    const overflowBtn = shadow.querySelector('#agy-topbar-overflow-btn');
    const settingsBtn = shadow.querySelector('#agy-btn-settings');
    const overflowList = shadow.querySelector('#agy-topbar-overflow-list');
    const sheetBackdrop = shadow.querySelector('#agy-sheet-backdrop');
    assert.ok(barTrack, 'barTrack should exist');
    assert.equal(barTrack.children.length, 3);
    assert.equal(overflowBtn.hidden, true);
    assert.equal(settingsBtn.hidden, false);
    assert.equal(overflowList.children.length, 0);

    // 打开 Popover 断言窄屏切换为 BottomSheet（data-sheet="true" 且显示遮罩）
    popCtrl.toggle(true);
    const popEl = Array.from(shadow.querySelectorAll('.ag-panel')).find(
      (el) => el.id !== 'agy-topbar-overflow-menu' && el.id !== 'agy-plugin-alert-popover'
    );
    assert.ok(popEl, 'popover element should exist');
    assert.equal(popEl.hidden, false);
    assert.equal(popEl.getAttribute('data-sheet'), 'true');
    assert.equal(sheetBackdrop.hidden, false);

    // 切回 1280x800 后，顶栏恢复展示，Popover 清除 data-sheet 并隐藏遮罩
    win.resizeTo(1280, 800);
    assert.equal(overflowBtn.hidden, true);
    assert.equal(popEl.getAttribute('data-sheet'), null);
    assert.equal(sheetBackdrop.hidden, true);
    assert.equal(popEl.style.getPropertyValue('width'), '');

    // 安全模式浮标在 390x844 默认 bottom 为 36px，1280x800 为 16px
    runtime.configure({
      healthAnchors: {
        missing: ['composer.input']
      }
    });
    const pillHost = doc.getElementById('agy-safe-mode-pill-host');
    if (pillHost) {
      win.resizeTo(390, 844);
      assert.equal(pillHost.style.getPropertyValue('bottom'), '36px');
      win.resizeTo(1280, 800);
      assert.equal(pillHost.style.getPropertyValue('bottom'), '16px');
    }
  } finally {
    runtime.dispose();
  }
});

test('Playwright 真实 Chromium 几何回归：覆盖 390x844 / 540x950 / 957x525 / 1280x800 四视口及 5 类宿主视图', async (t) => {
  const pw = loadPlaywright();
  if (!pw?.chromium) {
    t.skip('Playwright/Chromium not installed');
    return;
  }

  const built = buildHostRenderer();
  const bundleCode = fs.readFileSync(built.outFile, 'utf8');

  let browser;
  try {
    browser = await pw.chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#101010;color:#e4e4e7;"></body></html>');
    await page.addScriptTag({ content: bundleCode });

    const setupResult = await page.evaluate(async () => {
      const runtime = window.__AGYDaddyHost;
      if (!runtime) return { ok: false, reason: 'no runtime' };
      window.__TEST_RT__ = runtime;
      window.__TEST_POP__ = null;
      window.__TEST_RS__ = null;

      await runtime.mountPlugin('test.p1', {
        mount(ctx) {
          for (let i = 1; i <= 4; i += 1) {
            ctx.topbar.registerUnit({
              id: `u${i}`,
              label: `插件${i}`,
              order: i,
              onClick: () => window.__TEST_POP__?.toggle()
            });
          }
          window.__TEST_POP__ = ctx.topbar.registerPopover({
            id: 'pop1',
            title: '测试浮窗面板',
            anchorId: 'u1',
            render(body) {
              for (let i = 0; i < 20; i += 1) {
                const row = document.createElement('div');
                row.className = 'ag-panel-mini-cell';
                row.textContent = `测试长内容条目 ${i} - 足够长以验证不产生横向滚动条`;
                body.appendChild(row);
              }
            }
          });
          window.__TEST_RS__ = ctx.rightSidebar.registerEntry({
            id: 'rs1',
            label: '右侧测试面板',
            icon: 'RS',
            panelTitle: '右侧抽屉面板',
            render(body) {
              for (let i = 0; i < 16; i += 1) {
                const box = document.createElement('div');
                box.className = 'settings-card-box';
                box.textContent = `右侧面板内容块 ${i}`;
                body.appendChild(box);
              }
            }
          });
        }
      });

      return { ok: true };
    });
    assert.equal(setupResult.ok, true);

    const viewports = [
      { width: 390, height: 844, compact: true, short: false },
      { width: 540, height: 950, compact: true, short: false },
      { width: 957, height: 525, compact: false, short: true },
      { width: 1280, height: 800, compact: false, short: false }
    ];

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.waitForFunction(
        (expectedCompact) => {
          const el = document.getElementById('agy-daddy-host');
          return Boolean(el) && (el.getAttribute('data-agy-compact-viewport') === 'true') === expectedCompact;
        },
        vp.compact,
        { timeout: 3000 }
      );
      await page.waitForTimeout(80);

      // 1. 检查契约属性 + 溢出菜单 + Popover + 右侧边栏面板
      const barCheck = await page.evaluate(() => {
        const host = document.getElementById('agy-daddy-host');
        const sr = host.shadowRoot;
        const compactAttr = document.documentElement.getAttribute('data-agy-compact-viewport');
        const shortAttr = document.documentElement.getAttribute('data-agy-short-viewport');
        const safeBottom = getComputedStyle(document.documentElement).getPropertyValue('--ag-safe-bottom').trim();

        const overflowBtn = sr.getElementById('agy-topbar-overflow-btn');
        const settingsBtn = sr.getElementById('agy-btn-settings');
        const barRect = sr.getElementById('agy-topbar-slots').getBoundingClientRect();

        let menuRect = null;
        let menuItemMinH = null;
        let menuScrollOverflow = false;
        if (overflowBtn && !overflowBtn.hidden) {
          overflowBtn.click();
          const menu = sr.getElementById('agy-topbar-overflow-menu');
          menuRect = menu.getBoundingClientRect();
          menuScrollOverflow = menu.scrollWidth > menu.clientWidth + 1;
          const items = Array.from(sr.querySelectorAll('#agy-topbar-overflow-list .ag-unit'));
          menuItemMinH = items.reduce((m, el) => Math.min(m, el.getBoundingClientRect().height), Infinity);
          overflowBtn.click();
        }

        // 打开 Popover
        window.__TEST_POP__.toggle(true);
        const pop = Array.from(sr.querySelectorAll('.ag-panel')).find(
          (el) => el.id !== 'agy-topbar-overflow-menu' && el.id !== 'agy-plugin-alert-popover'
        );
        const popRect = pop.getBoundingClientRect();
        const popOverflow = pop.scrollWidth > pop.clientWidth + 1;
        const popCloseBtn = pop.querySelector('.ag-popover-close-btn');
        const popCloseRect = popCloseBtn ? popCloseBtn.getBoundingClientRect() : null;
        window.__TEST_POP__.toggle(false);

        // 打开右侧边栏面板
        window.__TEST_RS__.toggle(true);
        const rail = sr.getElementById('agy-right-sidebar-rail');
        const railRect = rail.getBoundingClientRect();
        const rPanel = sr.getElementById('agy-right-sidebar-panel');
        const rPanelRect = rPanel.getBoundingClientRect();
        const rPanelOverflow = rPanel.scrollWidth > rPanel.clientWidth + 1;
        const rCloseRect = sr.getElementById('agy-right-panel-close-btn').getBoundingClientRect();
        window.__TEST_RS__.toggle(false);

        return {
          compactAttr,
          shortAttr,
          safeBottom,
          barRect: { left: barRect.left, right: barRect.right, top: barRect.top, bottom: barRect.bottom },
          settingsVisible: !settingsBtn.hidden,
          menuRect: menuRect ? { left: menuRect.left, right: menuRect.right, top: menuRect.top, bottom: menuRect.bottom } : null,
          menuItemMinH,
          menuScrollOverflow,
          popRect: { left: popRect.left, right: popRect.right, top: popRect.top, bottom: popRect.bottom },
          popOverflow,
          popCloseRect: popCloseRect ? { width: popCloseRect.width, height: popCloseRect.height, right: popCloseRect.right, bottom: popCloseRect.bottom } : null,
          railRect: { left: railRect.left, right: railRect.right, top: railRect.top, bottom: railRect.bottom },
          rPanelRect: { left: rPanelRect.left, right: rPanelRect.right, top: rPanelRect.top, bottom: rPanelRect.bottom },
          rPanelOverflow,
          rCloseRect: { width: rCloseRect.width, height: rCloseRect.height, right: rCloseRect.right, bottom: rCloseRect.bottom }
        };
      });

      assert.equal(barCheck.compactAttr, vp.compact ? 'true' : null);
      assert.equal(barCheck.shortAttr, vp.short ? 'true' : null);
      assert.equal(barCheck.safeBottom, (vp.compact || vp.short) ? '36px' : '0px');
      assert.equal(barCheck.settingsVisible, true);
      assert.ok(barCheck.barRect.left >= 0 && barCheck.barRect.right <= vp.width, `bar horizontal overflow at ${vp.width}`);

      const safeBottom = (vp.compact || vp.short) ? 36 : 0;
      if (barCheck.menuRect) {
        assert.ok(barCheck.menuRect.left >= 0 && barCheck.menuRect.right <= vp.width, `menu horizontal overflow at ${vp.width}`);
        if (vp.compact) {
          assert.ok(barCheck.menuRect.top >= 0 && barCheck.menuRect.bottom <= vp.height + 1, `menu bottom overflow at ${vp.width}x${vp.height}`);
        } else {
          assert.ok(barCheck.menuRect.top >= 0 && barCheck.menuRect.bottom <= vp.height - safeBottom + 1, `menu bottom overflow at ${vp.width}x${vp.height}`);
        }
        assert.equal(barCheck.menuScrollOverflow, false);
        if (vp.compact) {
          assert.ok(barCheck.menuItemMinH >= 36, `overflow item height (${barCheck.menuItemMinH}) should >= 36px`);
        }
      }

      assert.ok(barCheck.popRect.left >= 0 && barCheck.popRect.right <= vp.width, `popover horizontal overflow at ${vp.width}`);
      if (vp.compact) {
        assert.ok(barCheck.popRect.top >= 0 && barCheck.popRect.bottom <= vp.height + 1, `popover bottomSheet overflow at ${vp.width}x${vp.height}`);
      } else {
        assert.ok(barCheck.popRect.top >= 0 && barCheck.popRect.bottom <= vp.height - safeBottom + 1, `popover bottom overflow at ${vp.width}x${vp.height}`);
      }
      assert.equal(barCheck.popOverflow, false);
      if (vp.compact && barCheck.popCloseRect) {
        assert.ok(barCheck.popCloseRect.width >= 32 && barCheck.popCloseRect.height >= 32, 'popover close btn >= 32px');
      }

      assert.ok(barCheck.railRect.bottom <= vp.height - safeBottom + 1, `right rail bottom overflow at ${vp.width}x${vp.height}`);
      assert.ok(barCheck.rPanelRect.left >= 0 && barCheck.rPanelRect.right <= vp.width, `right panel horizontal overflow at ${vp.width}`);
      assert.ok(barCheck.rPanelRect.top >= 0 && barCheck.rPanelRect.bottom <= vp.height - safeBottom + 1, `right panel bottom overflow at ${vp.width}x${vp.height}`);
      assert.equal(barCheck.rPanelOverflow, false);
      if (vp.compact) {
        assert.ok(barCheck.rCloseRect.width >= 32 && barCheck.rCloseRect.height >= 32, 'right panel close btn >= 32px');
      }

      // 2. 点击设置按钮打开独立设置模态窗 (.ag-modal-dialog) 验证无横向溢出与安全区
      const settingsCheck = await page.evaluate(async () => {
        const sr = document.getElementById('agy-daddy-host').shadowRoot;
        sr.getElementById('agy-btn-settings').click();
        await new Promise((r) => setTimeout(r, 40));
        const dialog = sr.getElementById('agy-settings-modal');
        const svRoot = sr.getElementById('agy-modal-settings-root');
        const svScroll = svRoot.querySelector('.ag-sv-scroll');
        const rect = dialog.getBoundingClientRect();
        const overflow = svScroll ? (svScroll.scrollWidth > svScroll.clientWidth + 1) : false;
        const closeBtn = sr.getElementById('agy-settings-close-btn');
        closeBtn?.click();
        return {
          rect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
          overflow
        };
      });
      assert.ok(settingsCheck.rect.left >= 0 && settingsCheck.rect.right <= vp.width, `settings modal horizontal overflow at ${vp.width}`);
      assert.ok(settingsCheck.rect.top >= 0 && settingsCheck.rect.bottom <= vp.height - safeBottom + 1, `settings modal bottom overflow at ${vp.width}x${vp.height}`);
      assert.equal(settingsCheck.overflow, false, `settings scroll should have no horizontal overflow at ${vp.width}`);

      if (vp.compact) {
        const trackCheck = await page.evaluate(async () => {
          await window.__TEST_RT__.mountPlugin('test.p2', {
            mount(ctx) {
              for (let i = 5; i <= 10; i += 1) {
                ctx.topbar.registerUnit({
                  id: `u${i}`,
                  label: `高频胶囊${i}`,
                  order: i
                });
              }
            }
          });
          await new Promise((r) => setTimeout(r, 20));
          const sr = document.getElementById('agy-daddy-host').shadowRoot;
          const track = sr.getElementById('agy-topbar-track');
          const initialScrollW = track.scrollWidth;
          const initialClientW = track.clientWidth;
          const initialFade = track.getAttribute('data-fade');
          track.dispatchEvent(new WheelEvent('wheel', { deltaY: 60, bubbles: true, cancelable: true }));
          track.dispatchEvent(new Event('scroll'));
          await new Promise((r) => setTimeout(r, 20));
          const afterScrollLeft = track.scrollLeft;
          const afterFade = track.getAttribute('data-fade');

          // 点击胶囊打开 BottomSheet，再点击遮罩关闭
          const firstUnit = track.querySelector('.ag-unit');
          firstUnit.click();
          await new Promise((r) => setTimeout(r, 20));
          const pop = Array.from(sr.querySelectorAll('.ag-panel')).find((el) => el.getAttribute('data-agy-popover'));
          const backdrop = sr.getElementById('agy-sheet-backdrop');
          const openedAsSheet = Boolean(pop && !pop.hidden && pop.getAttribute('data-sheet') === 'true' && backdrop && !backdrop.hidden);
          backdrop.click();
          await new Promise((r) => setTimeout(r, 20));
          const closedAfterBackdrop = Boolean(pop && pop.hidden && backdrop && backdrop.hidden);
          return {
            unitCount: track.querySelectorAll('.ag-unit').length,
            initialScrollW,
            initialClientW,
            initialFade,
            afterScrollLeft,
            afterFade,
            openedAsSheet,
            closedAfterBackdrop
          };
        });
        assert.ok(trackCheck.unitCount >= 3, `compact topbar should show >=3 units, got ${trackCheck.unitCount}`);
        assert.ok(trackCheck.initialScrollW > trackCheck.initialClientW, `topbar track should overflow horizontally (${trackCheck.initialScrollW} <= ${trackCheck.initialClientW})`);
        assert.equal(trackCheck.initialFade, 'right');
        assert.ok(trackCheck.afterScrollLeft > 0, `wheel should scroll barTrack horizontally, got ${trackCheck.afterScrollLeft}`);
        assert.ok(['both', 'left'].includes(trackCheck.afterFade), `fade after scroll should be both/left, got ${trackCheck.afterFade}`);
        assert.equal(trackCheck.openedAsSheet, true);
        assert.equal(trackCheck.closedAfterBackdrop, true);
      }
    }
  } finally {
    if (browser) await browser.close();
  }
});
