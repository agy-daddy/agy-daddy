'use strict';

const os = require('node:os');
const test = require('node:test');
const assert = require('node:assert/strict');
const petNode = require('../src/node');
const petRenderer = require('../src/renderer');

test('pet adapts overlay bounds above 36px safe bottom and disables roam in Snug compact/short viewports, restoring desktop bounds at 1280x800', async () => {
  const routes = new Map();
  const stateHandlers = new Map();
  const boundsCalls = [];
  const updateCalls = [];
  const winListeners = new Map();

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;

  globalThis.window = {
    innerWidth: 390,
    innerHeight: 844,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    }
  };
  globalThis.document = {
    documentElement: {
      clientWidth: 390,
      clientHeight: 844,
      getAttribute(name) {
        if (name === 'data-agy-compact-viewport') return globalThis.window.innerWidth <= 600 ? 'true' : null;
        if (name === 'data-agy-short-viewport') return globalThis.window.innerHeight <= 560 ? 'true' : null;
        return null;
      }
    }
  };

  const host = {
    settings: {
      get: () => ({ enabled: true, displayMode: 'both', desktopVisible: true, roamMode: 'bottom-edge', petScale: 1.0 }),
      set: async () => {},
      onChange: () => () => {}
    },
    storage: { dir: os.tmpdir(), getDataDir: () => os.tmpdir(), readJson: () => null, writeJson: () => {} },
    rpc: { call: async () => null },
    services: { provide: () => () => {} },
    events: { emit: () => {}, subscribe: () => () => {} },
    commands: { register: () => () => {}, execute: async () => null },
    state: {
      set: () => {},
      get: async () => null,
      subscribe: (k, fn) => {
        stateHandlers.set(k, fn);
        return () => stateHandlers.delete(k);
      }
    },
    bridge: {
      registerRoute: async (route, fn) => {
        routes.set(route, fn);
        return () => routes.delete(route);
      }
    },
    overlay: {
      isSupported: async () => ({ supported: true, backend: 'macos-appkit' }),
      createWindow: async (def) => {
        boundsCalls.push(def.bounds);
        return {
          onInteraction: () => {},
          setScene: async () => {},
          setBounds: async (b) => { boundsCalls.push(b); },
          updateState: async (s) => { updateCalls.push(s); },
          dispose: async () => {}
        };
      },
      disposeAll: async () => {}
    },
    tray: { create: async () => ({ update: async () => {}, dispose: () => {} }) }
  };

  try {
    await petNode.activate(host);
    const activeRoute = routes.get('/active-session');
    assert.ok(activeRoute, '/active-session route should be registered');

    await petRenderer.mount({
      hostDom: { getSessionId: () => 's1', isAssistantBusy: () => false },
      schedule: { every: () => () => {} },
      bridge: { post: (r, body) => routes.get(r)?.(body) }
    });

    await new Promise((r) => setTimeout(r, 40));

    // 1. 390x844 compact viewport: pet must stay above 36px safe area + input clearance, with roam disabled
    const compactBounds = boundsCalls[boundsCalls.length - 1];
    assert.ok(compactBounds, 'compact bounds should be applied');
    assert.ok(compactBounds.y + compactBounds.height <= 844 - 36, `pet bottom ${compactBounds.y + compactBounds.height} must not enter 36px safe area`);
    assert.ok(compactBounds.width < 248 && compactBounds.height < 264, 'pet uses compact dimensions');

    const compactState = updateCalls[updateCalls.length - 1];
    assert.equal(compactState.roam.enabled, false, 'roam must be disabled in compact viewport');
    assert.ok(compactState.scale <= 0.72, 'pet scale must be compact');

    // 2. 957x525 short landscape viewport: still clears 36px safe area
    globalThis.window.innerWidth = 957;
    globalThis.window.innerHeight = 525;
    for (const fn of winListeners.get('resize') || []) fn();
    await new Promise((r) => setTimeout(r, 40));
    const shortBounds = boundsCalls[boundsCalls.length - 1];
    assert.ok(shortBounds.y + shortBounds.height <= 525 - 36, 'pet clears 36px safe area on 957x525');

    // 3. 1280x800 desktop viewport: restores normal desktop bounds and roam
    globalThis.window.innerWidth = 1280;
    globalThis.window.innerHeight = 800;
    for (const fn of winListeners.get('resize') || []) fn();
    await new Promise((r) => setTimeout(r, 40));
    const desktopBounds = boundsCalls[boundsCalls.length - 1];
    assert.equal(desktopBounds.width, 248);
    assert.equal(desktopBounds.height, 264);
    const desktopState = updateCalls[updateCalls.length - 1];
    assert.equal(desktopState.roam.enabled, true, 'roam restored on 1280x800 desktop');
    assert.equal(desktopState.scale, 1.0);
  } finally {
    petRenderer.dispose();
    await petNode.deactivate?.();
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
  }
});
