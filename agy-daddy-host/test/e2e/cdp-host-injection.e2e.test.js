'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { AgyDaddyDaemon } = require('../../src/core/daemon');
const { writeInstalledIndex } = require('../../src/core/installer');
const { resolveActiveCdpTarget, fetchHttpJsonLoopback, destroyCdpAgents, CdpClient } = require('../../src/core/cdp');
const { buildHostRenderer } = require('../../scripts/build-renderer');
const {
  sleep,
  waitFor,
  findChromeBinary,
  startSimulatedPageServer,
  launchHeadlessChrome,
  attachCdpErrorCollector
} = require('./helpers/chrome-cdp-harness');
const {
  createBridgePanelFixturePlugin,
  createMainWorldFixturePlugin
} = require('./helpers/fixture-plugins');

const REPO_ROOT = path.resolve(__dirname, '../../..');
const HOST_BUNDLE_PATH = path.resolve(__dirname, '../../dist/host-renderer.js');
const THEME_PLUGIN_DIR = path.join(REPO_ROOT, 'agy-daddy-plugin-theme');
const CONTEXT_PLUGIN_DIR = path.join(REPO_ROOT, 'agy-daddy-plugin-context');

function checkChromeAvailableOrThrow() {
  try {
    return findChromeBinary();
  } catch (err) {
    if (process.env.AGY_E2E_ALLOW_MISSING_CHROME === '1') {
      return null;
    }
    throw err;
  }
}

test('Real Headless Chromium CDP E2E: host injection, multi-plugin lifecycle, reload idempotency, safe mode & geometry', { timeout: 90000 }, async (t) => {
  const chromeBin = checkChromeAvailableOrThrow();
  if (!chromeBin) {
    t.skip('AGY_E2E_ALLOW_MISSING_CHROME=1 and no Chrome/Chromium binary found');
    return;
  }

  if (!fs.existsSync(HOST_BUNDLE_PATH)) {
    buildHostRenderer();
  }
  assert.equal(fs.existsSync(HOST_BUNDLE_PATH), true, 'dist/host-renderer.js must exist');

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-daddy-cdp-e2e-'));
  const stateDir = path.join(tempRoot, 'state');
  const pluginsDir = path.join(tempRoot, 'plugins');
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(pluginsDir, { recursive: true });

  const bridgePlugin = createBridgePanelFixturePlugin(pluginsDir);
  const mainPlugin = createMainWorldFixturePlugin(pluginsDir);

  const pageServer = await startSimulatedPageServer({ workDir: tempRoot });
  let chrome = null;
  let daemon = null;
  let errorCollector = null;

  try {
    chrome = await launchHeadlessChrome({ timeoutMs: 30000 });
    const initialUrl = `${pageServer.baseUrl}/?theme=dark`;
    const { targetId } = await chrome.browserWs.send('Target.createTarget', { url: initialUrl });

    const discovery = await waitFor(async () => {
      if (pageServer.protocol === 'https') {
        const res = await resolveActiveCdpTarget({ ports: [chrome.port], allowLsof: false });
        const matched = (res.targets || []).find((tgt) => tgt.id === targetId);
        return matched ? { ...res, target: matched } : null;
      }
      const pages = await fetchHttpJsonLoopback(chrome.port, '/json/list', 1500).catch(() => []);
      const matched = (pages || []).find((tgt) => tgt.id === targetId && tgt.type === 'page');
      return matched ? { port: chrome.port, target: matched } : null;
    }, 8000, 50);
    assert.ok(discovery?.target, 'Headless Chrome target must be discoverable via resolveActiveCdpTarget');

    // Wait for initial navigation to commit and finish loading before CDP injection,
    // avoiding injecting into a pre-navigation about:blank context on slower CI runners.
    const probeClient = new CdpClient(discovery.target.webSocketDebuggerUrl, { timeoutMs: 8000 });
    try {
      await probeClient.connect();
      const pageReady = await waitFor(async () => {
        return await probeClient.evaluate(`(() => {
          return location.href.startsWith(${JSON.stringify(pageServer.baseUrl)}) &&
            document.readyState === 'complete' &&
            Boolean(document.querySelector('.titlebar'));
        })()`).catch(() => false);
      }, 10000, 30);
      assert.equal(pageReady, true, 'Initial target page must finish loading before CDP injection');
    } finally {
      probeClient.close();
    }

    const mockRpcTransport = {
      async invoke(method) {
        if (method === 'GetAllCascadeTrajectories') {
          return { trajectorySummaries: {} };
        }
        if (method === 'GetCascadeTrajectorySteps') {
          return { steps: [] };
        }
        return {};
      }
    };

    writeInstalledIndex({
      schemaVersion: 1,
      plugins: {
        'agy-daddy.theme': { id: 'agy-daddy.theme', trustLevel: 'T0', installPath: THEME_PLUGIN_DIR, enabled: true },
        'agy-daddy.context': { id: 'agy-daddy.context', trustLevel: 'T0', installPath: CONTEXT_PLUGIN_DIR, enabled: true },
        'agy-e2e.bridge': bridgePlugin,
        'agy-e2e.main': mainPlugin
      }
    }, { stateDir });

    daemon = new AgyDaddyDaemon({
      stateDir,
      pluginsDir,
      origin: '*',
      skipInject: true,
      rpcTransport: mockRpcTransport
    });

    const started = await daemon.start();
    assert.deepEqual(started.activationErrors, [], 'All E2E plugins must activate without errors');
    assert.equal(daemon.activePlugins.size, 4);

    let session = null;
    const activeEntries = Array.from(daemon.activePlugins.values());

    await t.test('1. 真实 CDP 通道与宿主注入', async () => {
      const injectRes = await daemon.injector.injectAllActiveTargets(activeEntries, {
        port: chrome.port,
        targets: [discovery.target]
      });
      assert.equal(injectRes.targetsInjected, 1, 'Expected exactly 1 target injected');
      assert.deepEqual(injectRes.errors, [], 'Initial CDP injection should have zero errors');

      session = daemon.injector.sessions.get(targetId);
      assert.ok(session?.client, 'Injector session must be active');
      errorCollector = attachCdpErrorCollector(session.client);

      await waitFor(async () => {
        const ready = await session.client.evaluate('document.readyState');
        return ready === 'complete';
      }, 5000, 30);

      const mountState = await waitFor(async () => {
        return await session.client.evaluate(`(() => {
          const hostEl = document.getElementById('agy-daddy-host');
          const sr = hostEl?.shadowRoot;
          if (!hostEl || !sr) return null;
          const unitSlots = Array.from(sr.querySelectorAll('[data-agy-slot^="unit:"]')).map((el) => el.getAttribute('data-agy-slot'));
          const mainMarker = document.querySelectorAll('#e2e-main-world-marker').length;
          const bridgeMarker = document.querySelectorAll('#e2e-bridge-anchor-marker').length;
          if (
            !unitSlots.includes('unit:agy-e2e.bridge:e2e-bridge-unit') ||
            !unitSlots.includes('unit:agy-e2e.main:e2e-main-unit') ||
            !unitSlots.includes('unit:agy-daddy.context:cache-hit') ||
            mainMarker !== 1 ||
            bridgeMarker !== 1
          ) {
            return null;
          }
          return {
            hostCount: document.querySelectorAll('#agy-daddy-host').length,
            unitSlots,
            mainMarker,
            bridgeMarker,
            mainWorldFlag: Boolean(globalThis.__AGY_E2E_MAIN_MOUNTED__)
          };
        })()`);
      }, 8000, 50);

      assert.ok(mountState, 'Host shadowRoot and plugin topbar units must mount');
      assert.equal(mountState.hostCount, 1);
      assert.equal(mountState.mainMarker, 1, 'Main world plugin marker must be unique');
      assert.equal(mountState.bridgeMarker, 1, 'Isolated bridge plugin anchor marker must be unique');
      assert.equal(mountState.mainWorldFlag, true, 'Main world global flag must be set');
    });

    await t.test('2. 多插件并发挂载与真实交互（isolated + main world + bridge:route）', async () => {
      await session.client.evaluate(`(() => {
        const sr = document.getElementById('agy-daddy-host').shadowRoot;
        const bridgeBtn = sr.querySelector('[data-agy-slot="unit:agy-e2e.bridge:e2e-bridge-unit"]');
        const mainBtn = sr.querySelector('[data-agy-slot="unit:agy-e2e.main:e2e-main-unit"]');
        bridgeBtn.click();
        mainBtn.click();
      })()`);

      const interactionRes = await waitFor(async () => {
        return await session.client.evaluate(`(() => {
          const sr = document.getElementById('agy-daddy-host')?.shadowRoot;
          const box = sr?.getElementById?.('e2e-bridge-panel-box');
          if (!box) return null;
          const echo = box.getAttribute('data-echo');
          const clicks = Number(box.getAttribute('data-clicks') || 0);
          if (!echo) return null;
          return {
            clicks,
            echo,
            mainClicks: Number(globalThis.__AGY_E2E_MAIN_CLICKS__ || 0)
          };
        })()`);
      }, 6000, 40);

      assert.ok(interactionRes, 'Bridge panel must render after click');
      assert.equal(interactionRes.clicks, 1);
      assert.equal(interactionRes.echo, 'hello-cdp-1', 'Isolated world bridge:route must return real Node response');
      assert.equal(interactionRes.mainClicks, 1, 'Main world unit click must increment once');
    });

    await t.test('3. 热重载与刷新幂等性（防重复挂载/泄漏）', async () => {
      assert.ok(session?.client, 'Active CDP session required before reload test');
      let reloadTimer = null;
      let onReloadReinject = null;
      const reinjectPromise = new Promise((resolve, reject) => {
        onReloadReinject = (ev) => {
          clearTimeout(reloadTimer);
          resolve(ev);
        };
        reloadTimer = setTimeout(() => {
          daemon.injector.off('reinjected', onReloadReinject);
          reject(new Error('Timed out waiting for Page.reload reinjected event'));
        }, 10000);
        daemon.injector.once('reinjected', onReloadReinject);
      });
      let reloadEv;
      try {
        await session.client.send('Page.reload', { ignoreCache: true });
        reloadEv = await reinjectPromise;
      } finally {
        clearTimeout(reloadTimer);
        if (onReloadReinject) daemon.injector.off('reinjected', onReloadReinject);
      }
      assert.equal(reloadEv.targetId, targetId);
      assert.deepEqual(reloadEv.errors, [], 'Page reload reinjection should have zero errors');

      const reload1 = await daemon.injector.reloadAllSessions(activeEntries);
      assert.equal(reload1.ok, true, 'Reload round 1 must succeed');
      const reload2 = await daemon.injector.reloadAllSessions(activeEntries);
      assert.equal(reload2.ok, true, 'Reload round 2 must succeed');
      const pluginReload = await daemon.reloadPlugin('agy-e2e.bridge');
      assert.equal(pluginReload.ok, true, 'Single plugin reload must succeed');

      const postReloadState = await waitFor(async () => {
        return await session.client.evaluate(`(() => {
          const sr = document.getElementById('agy-daddy-host')?.shadowRoot;
          if (!sr) return null;
          const bridgeUnits = sr.querySelectorAll('[data-agy-slot="unit:agy-e2e.bridge:e2e-bridge-unit"]').length;
          const mainUnits = sr.querySelectorAll('[data-agy-slot="unit:agy-e2e.main:e2e-main-unit"]').length;
          const contextUnits = sr.querySelectorAll('[data-agy-slot="unit:agy-daddy.context:cache-hit"]').length;
          const hostCount = document.querySelectorAll('#agy-daddy-host').length;
          const bridgeMarkers = document.querySelectorAll('#e2e-bridge-anchor-marker').length;
          const mainMarkers = document.querySelectorAll('#e2e-main-world-marker').length;
          if (bridgeUnits !== 1 || mainUnits !== 1 || contextUnits !== 1) return null;
          return { hostCount, bridgeUnits, mainUnits, contextUnits, bridgeMarkers, mainMarkers };
        })()`);
      }, 6000, 40);

      assert.deepEqual(postReloadState, {
        hostCount: 1,
        bridgeUnits: 1,
        mainUnits: 1,
        contextUnits: 1,
        bridgeMarkers: 1,
        mainMarkers: 1
      }, 'Reloads must be idempotent without duplicate host or plugin nodes');

      await session.client.evaluate(`(() => {
        const sr = document.getElementById('agy-daddy-host').shadowRoot;
        sr.querySelector('[data-agy-slot="unit:agy-e2e.bridge:e2e-bridge-unit"]').click();
      })()`);
      const postReloadClick = await waitFor(async () => {
        return await session.client.evaluate(`(() => {
          const sr = document.getElementById('agy-daddy-host')?.shadowRoot;
          const box = sr?.getElementById?.('e2e-bridge-panel-box');
          if (!box) return null;
          const echo = box.getAttribute('data-echo');
          if (!echo) return null;
          return { clicks: Number(box.getAttribute('data-clicks') || 0), echo };
        })()`);
      }, 6000, 40);
      assert.equal(postReloadClick.clicks, 1, 'Listener must not fire multiple times after reloads');
      assert.equal(postReloadClick.echo, 'hello-cdp-1');
    });

    await t.test('4. Safe Mode 降级与恢复', async () => {
      const safeModeEntered = await session.client.evaluate(`(() => {
        const tb = document.querySelector('.titlebar');
        if (tb) tb.remove();
        globalThis.__AGYDaddyHost.syncNativeSettings();
        const pillHost = document.getElementById('agy-safe-mode-pill-host');
        const pillBtn = pillHost?.shadowRoot?.querySelector('#agy-safe-mode-pill');
        return {
          safeState: globalThis.__AGYDaddyHost.getSafeModeState(),
          pillHidden: pillHost ? pillHost.hidden : null,
          pillText: pillBtn ? pillBtn.textContent : ''
        };
      })()`);
      assert.equal(safeModeEntered.safeState.active, true, 'Safe Mode must activate when topbar.rightCluster is missing');
      assert.equal(safeModeEntered.pillHidden, false, 'Safe Mode pill must be visible');
      assert.match(safeModeEntered.pillText, /锚点失效/, 'Safe Mode pill must display diagnostic text');

      const disableHttp = await fetch(`http://127.0.0.1:${daemon.bridge.port}/host/plugins/toggle`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-agy-host-token': daemon.bridge.hostToken
        },
        body: JSON.stringify({
          pluginId: 'agy-e2e.bridge',
          enabled: false
        })
      });
      const disableRes = await disableHttp.json();
      assert.equal(disableRes.ok, true);
      const afterDisable = await session.client.evaluate(`(() => {
        const sr = document.getElementById('agy-daddy-host')?.shadowRoot;
        return {
          bridgeUnitCount: sr ? sr.querySelectorAll('[data-agy-slot="unit:agy-e2e.bridge:e2e-bridge-unit"]').length : -1,
          mainUnitCount: sr ? sr.querySelectorAll('[data-agy-slot="unit:agy-e2e.main:e2e-main-unit"]').length : -1
        };
      })()`);
      assert.equal(afterDisable.bridgeUnitCount, 0, 'Disabled plugin unit must be removed');
      assert.equal(afterDisable.mainUnitCount, 1, 'Other plugins must remain mounted');

      const restoredSafeMode = await session.client.evaluate(`(() => {
        const frame = document.querySelector('.app-frame');
        const header = document.createElement('header');
        header.className = 'titlebar @container/titlebar';
        const right = document.createElement('div');
        right.className = 'tb-right shrink-0';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'native-aux-btn';
        btn.setAttribute('data-testid', 'toggle-aux-sidebar');
        right.appendChild(btn);
        header.appendChild(right);
        frame.insertBefore(header, frame.firstChild);
        globalThis.__AGYDaddyHost.syncNativeSettings();
        const pillHost = document.getElementById('agy-safe-mode-pill-host');
        return {
          safeState: globalThis.__AGYDaddyHost.getSafeModeState(),
          pillHidden: pillHost ? pillHost.hidden : null
        };
      })()`);
      assert.equal(restoredSafeMode.safeState.active, false, 'Safe Mode must exit after anchor recovery');
      assert.equal(restoredSafeMode.pillHidden, true, 'Safe Mode pill must hide after recovery');

      const enableHttp = await fetch(`http://127.0.0.1:${daemon.bridge.port}/host/plugins/toggle`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-agy-host-token': daemon.bridge.hostToken
        },
        body: JSON.stringify({
          pluginId: 'agy-e2e.bridge',
          enabled: true
        })
      });
      const enableRes = await enableHttp.json();
      assert.equal(enableRes.ok, true);
      const afterEnable = await waitFor(async () => {
        return await session.client.evaluate(`(() => {
          const sr = document.getElementById('agy-daddy-host')?.shadowRoot;
          const count = sr ? sr.querySelectorAll('[data-agy-slot="unit:agy-e2e.bridge:e2e-bridge-unit"]').length : 0;
          return count === 1 ? count : 0;
        })()`);
      }, 5000, 30);
      assert.equal(afterEnable, 1, 'Re-enabled plugin must recover and mount cleanly');
    });

    await t.test('5. 几何不变量自动断言（亮/暗双主题 + 1280x800 与 1024x680）', async () => {
      assert.ok(session?.client, 'Active CDP session required before geometry test');
      const themes = ['dark', 'light'];
      const viewports = [
        { width: 1280, height: 800 },
        { width: 1024, height: 680 }
      ];

      for (const theme of themes) {
        const themeUrl = `${pageServer.baseUrl}/?theme=${theme}`;
        let navTimer = null;
        let onNavReinject = null;
        const navReinject = new Promise((resolve, reject) => {
          onNavReinject = (ev) => {
            clearTimeout(navTimer);
            resolve(ev);
          };
          navTimer = setTimeout(() => {
            daemon.injector.off('reinjected', onNavReinject);
            reject(new Error(`Timed out waiting for reinject on ${theme}`));
          }, 10000);
          daemon.injector.once('reinjected', onNavReinject);
        });
        try {
          await session.client.send('Page.navigate', { url: themeUrl });
          await navReinject;
        } finally {
          clearTimeout(navTimer);
          if (onNavReinject) daemon.injector.off('reinjected', onNavReinject);
        }

        for (const vp of viewports) {
          await session.client.send('Emulation.setDeviceMetricsOverride', {
            width: vp.width,
            height: vp.height,
            deviceScaleFactor: 1,
            mobile: false
          });
          await sleep(80);

          const openRes = await daemon.injector.openSettingsPanel({ tab: 'plugins' });
          assert.equal(openRes.openedCount, 1, `Settings modal must open (${theme} ${vp.width}x${vp.height})`);

          const geom = await waitFor(async () => {
            return await session.client.evaluate(`(() => {
              const sr = document.getElementById('agy-daddy-host')?.shadowRoot;
              if (!sr) return null;
              const modal = sr.getElementById('agy-settings-modal');
              const closeBtn = sr.getElementById('agy-settings-close-btn');
              if (!modal || modal.hidden || !closeBtn) return null;
              const mRect = modal.getBoundingClientRect();
              const cRect = closeBtn.getBoundingClientRect();
              if (mRect.width === 0 || mRect.height === 0) return null;
              return {
                modal: { top: mRect.top, bottom: mRect.bottom, left: mRect.left, right: mRect.right, width: mRect.width, height: mRect.height },
                closeBtn: { top: cRect.top, bottom: cRect.bottom, left: cRect.left, right: cRect.right, width: cRect.width, height: cRect.height },
                docOverflow: {
                  scrollWidth: document.documentElement.scrollWidth,
                  clientWidth: document.documentElement.clientWidth
                }
              };
            })()`);
          }, 5000, 30);

          assert.ok(geom, `Modal geometry must be measurable (${theme} ${vp.width}x${vp.height})`);
          assert.ok(geom.modal.top >= 0, `modal.top >= 0 (${theme} ${vp.width}x${vp.height}, got ${geom.modal.top})`);
          assert.ok(geom.modal.bottom <= vp.height, `modal.bottom <= ${vp.height} (${theme}, got ${geom.modal.bottom})`);
          assert.ok(geom.closeBtn.width > 0 && geom.closeBtn.height > 0, 'Close button must have non-zero size');
          assert.ok(
            geom.closeBtn.top >= 0 && geom.closeBtn.bottom <= vp.height && geom.closeBtn.left >= 0 && geom.closeBtn.right <= vp.width,
            `Close button must be inside viewport (${theme} ${vp.width}x${vp.height})`
          );
          assert.ok(
            geom.docOverflow.scrollWidth <= geom.docOverflow.clientWidth + 1,
            `No horizontal overflow (${theme} ${vp.width}x${vp.height}: ${geom.docOverflow.scrollWidth} <= ${geom.docOverflow.clientWidth + 1})`
          );

          await session.client.evaluate(`(() => {
            const sr = document.getElementById('agy-daddy-host').shadowRoot;
            sr.getElementById('agy-settings-close-btn').click();
          })()`);
        }
      }

      assert.deepEqual(errorCollector.pageerrors, [], `Expected 0 pageerrors, got: ${JSON.stringify(errorCollector.pageerrors)}`);
      assert.deepEqual(errorCollector.consoleErrors, [], `Expected 0 console.errors, got: ${JSON.stringify(errorCollector.consoleErrors)}`);
    });
  } finally {
    if (errorCollector) errorCollector.detach();
    if (daemon) {
      await daemon.stop().catch(() => {});
    }
    try { destroyCdpAgents(); } catch {}
    if (chrome) {
      await chrome.close().catch(() => {});
    }
    await pageServer.close().catch(() => {});
    try { fs.rmSync(tempRoot, { recursive: true, force: true }); } catch {}
  }
});
