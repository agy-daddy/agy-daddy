'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const HOST_ROOT = path.resolve(__dirname, '..');
const RENDERER_BUNDLE_PATH = path.join(HOST_ROOT, 'dist', 'host-renderer.js');
const { createMockDocument, createMockElement } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
const {
  CdpInjector,
  bundlePluginRendererSource,
  buildIsolatedWorldPluginScript
} = require(path.join(HOST_ROOT, 'src', 'core', 'injector'));

function createFakeTimerEnv() {
  let nextId = 1;
  const intervals = new Map();
  const timeouts = new Map();
  return {
    intervals,
    timeouts,
    setInterval(fn, ms) {
      const id = nextId++;
      intervals.set(id, { id, fn, ms });
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
    },
    setTimeout(fn, ms) {
      const id = nextId++;
      const handle = { id, fn, ms, unref() {} };
      timeouts.set(id, handle);
      return handle;
    },
    clearTimeout(handle) {
      if (handle && typeof handle === 'object') timeouts.delete(handle.id);
      else timeouts.delete(handle);
    },
    fireAllIntervals() {
      for (const rec of Array.from(intervals.values())) {
        rec.fn();
      }
    },
    fireAllTimeouts() {
      const list = Array.from(timeouts.values());
      timeouts.clear();
      for (const rec of list) {
        rec.fn();
      }
    }
  };
}

function attachEventTracker(doc) {
  const listeners = new Map();
  const origAdd = typeof doc.addEventListener === 'function' ? doc.addEventListener.bind(doc) : null;
  const origRemove = typeof doc.removeEventListener === 'function' ? doc.removeEventListener.bind(doc) : null;
  const origDispatch = typeof doc.dispatchEvent === 'function' ? doc.dispatchEvent.bind(doc) : null;

  doc.addEventListener = (type, fn, opts) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
    if (origAdd) origAdd(type, fn, opts);
  };
  doc.removeEventListener = (type, fn, opts) => {
    listeners.get(type)?.delete(fn);
    if (origRemove) origRemove(type, fn, opts);
  };
  doc.dispatchEvent = (ev) => {
    if (origDispatch) return origDispatch(ev);
    const set = listeners.get(ev?.type);
    if (set) {
      for (const fn of Array.from(set)) fn(ev);
    }
    return true;
  };
  return listeners;
}

function createControllableDom() {
  const doc = createMockDocument([]);
  const enhance = (el) => {
    if (!el || el.__perfEnhanced) return el;
    el.__perfEnhanced = true;
    el.isConnected = true;
    el.getBoundingClientRect = () => ({ top: 0, left: 0, right: 800, bottom: 600, width: 800, height: 600 });
    const origAppend = el.appendChild;
    el.appendChild = (ch) => {
      enhance(ch);
      return origAppend.call(el, ch);
    };
    const origInsert = el.insertBefore;
    el.insertBefore = (ch, ref) => {
      enhance(ch);
      return origInsert.call(el, ch, ref);
    };
    const origAttachShadow = el.attachShadow;
    el.attachShadow = (init) => {
      const sr = origAttachShadow.call(el, init);
      enhance(sr);
      sr.getElementById = (id) => sr.querySelector(`#${id}`);
      return sr;
    };
    return el;
  };
  const origCreate = doc.createElement;
  doc.createElement = (tag) => enhance(origCreate.call(doc, tag));
  doc.createElementNS = (_ns, tag) => enhance(origCreate.call(doc, tag));
  enhance(doc.documentElement);
  enhance(doc.head);
  enhance(doc.body);
  return doc;
}

test('P2-4 Main World schedule.every: pauses >=2000ms timers when hidden, fires on visibilitychange, honors runInBackground, cleans up listeners', async () => {
  const doc = createControllableDom();
  doc.hidden = true;
  const listeners = attachEventTracker(doc);
  const fakeTimers = createFakeTimerEnv();

  const sandbox = {
    console,
    setTimeout: fakeTimers.setTimeout,
    clearTimeout: fakeTimers.clearTimeout,
    setInterval: fakeTimers.setInterval,
    clearInterval: fakeTimers.clearInterval,
    Promise,
    URL,
    Date,
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    RegExp,
    document: doc,
    navigator: { language: 'zh-CN' },
    fetch: async () => ({ ok: true, status: 200, async text() { return '{"ok":true}'; } }),
    requestAnimationFrame: (fn) => fakeTimers.setTimeout(fn, 0),
    cancelAnimationFrame: (id) => fakeTimers.clearTimeout(id),
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    MutationObserver: class MutationObserver { observe() {} disconnect() {} },
    __AGY_DADDY_BOOT_OPTIONS__: {
      document: doc,
      bridgePort: 0,
      hostToken: 'test-token',
      plugins: []
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  const bundle = fs.readFileSync(RENDERER_BUNDLE_PATH, 'utf8');
  vm.runInNewContext(bundle, sandbox, { filename: 'host-renderer.js' });
  const hostApi = sandbox.__AGYDaddyHost;

  let slowCount = 0;
  let bgCount = 0;
  let stopSlow = null;
  let stopBg = null;

  await hostApi.mountPlugin('test.main-schedule', {
    mount(ctx) {
      stopSlow = ctx.schedule.every(10000, () => { slowCount++; });
      stopBg = ctx.schedule.every(10000, () => { bgCount++; }, { runInBackground: true });
    }
  });

  const visBefore = listeners.get('visibilitychange')?.size || 0;
  assert.equal(visBefore, 1, 'Only non-runInBackground timer should attach visibilitychange listener');

  // While doc.hidden === true, firing interval must skip default 10s poller, but run runInBackground timer
  fakeTimers.fireAllIntervals();
  assert.equal(slowCount, 0, 'Default >=2000ms timer must pause when doc.hidden === true');
  assert.equal(bgCount, 1, 'runInBackground timer must still execute while hidden');

  // Becoming visible triggers the skipped timer once promptly
  doc.hidden = false;
  doc.dispatchEvent(new sandbox.CustomEvent('visibilitychange'));
  assert.equal(slowCount, 1, 'Skipped timer must fire promptly once window becomes visible');

  // A second visibilitychange without another skip must NOT double-fire
  doc.dispatchEvent(new sandbox.CustomEvent('visibilitychange'));
  assert.equal(slowCount, 1, 'Must not double-fire when not skipped');

  // Unsubscribe cleans up visibilitychange listener
  stopSlow();
  assert.equal(listeners.get('visibilitychange')?.size || 0, 0, 'Unsubscribe must remove visibilitychange listener');

  // Re-register and verify disposePlugin also removes visibilitychange listener
  let disposeTestCount = 0;
  await hostApi.mountPlugin('test.main-schedule-dispose', {
    mount(ctx) {
      ctx.schedule.every(3000, () => { disposeTestCount++; });
    }
  });
  assert.equal(listeners.get('visibilitychange')?.size || 0, 1);
  doc.hidden = true;
  fakeTimers.fireAllIntervals();
  await hostApi.disposePlugin('test.main-schedule-dispose');
  assert.equal(listeners.get('visibilitychange')?.size || 0, 0, 'disposePlugin must remove visibilitychange listener');
  doc.hidden = false;
  doc.dispatchEvent(new sandbox.CustomEvent('visibilitychange'));
  assert.equal(disposeTestCount, 0, 'Disposed timer must not run on visibilitychange');

  stopBg();
  await hostApi.dispose();
});

test('P2-4 & P0-5 Isolated World: schedule.every background pause + shared RAF-throttled observeAnchor', async () => {
  const doc = createControllableDom();
  doc.hidden = true;
  const listeners = attachEventTracker(doc);
  const fakeTimers = createFakeTimerEnv();

  const observerInstances = [];
  class FakeMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.connected = false;
      this.disconnectCount = 0;
      observerInstances.push(this);
    }
    observe() { this.connected = true; }
    disconnect() { this.connected = false; this.disconnectCount++; }
    trigger(records = []) { if (this.connected) this.cb(records); }
  }

  let fakeNow = 10000;
  const rafQueue = [];

  const pluginSource = `
    module.exports = {
      mount(ctx) {
        globalThis.__testApi = {
          ctx,
          slowRuns: 0,
          bgRuns: 0,
          anchorHitsA: [],
          anchorHitsB: []
        };
        globalThis.__testApi.stopSlow = ctx.schedule.every(60000, () => { globalThis.__testApi.slowRuns++; });
        globalThis.__testApi.stopBg = ctx.schedule.every(60000, () => { globalThis.__testApi.bgRuns++; }, { runInBackground: true });
        globalThis.__testApi.stopObsA = ctx.anchors.observe('anchorA', (el) => { globalThis.__testApi.anchorHitsA.push(el); });
        globalThis.__testApi.stopObsB = ctx.anchors.observe('anchorB', (el) => { globalThis.__testApi.anchorHitsB.push(el); });
      }
    };
  `;

  const script = buildIsolatedWorldPluginScript('test.isolated-perf', pluginSource, {
    xworldChannelName: '__agy_xworld_testnonce',
    xworldNonce: 'testnonce',
    anchorsRegistry: {
      anchors: {
        anchorA: { versions: [{ selectors: ['[data-testid="a-target"]'] }] },
        anchorB: { versions: [{ selectors: ['[data-testid="b-target"]'] }] }
      }
    }
  });

  const FakeDate = { now: () => fakeNow };
  const sandbox = {
    console,
    setTimeout: fakeTimers.setTimeout,
    clearTimeout: fakeTimers.clearTimeout,
    setInterval: fakeTimers.setInterval,
    clearInterval: fakeTimers.clearInterval,
    Promise,
    Date: FakeDate,
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    RegExp,
    Proxy,
    document: doc,
    fetch: async () => ({ ok: true, status: 200, async text() { return '{"ok":true}'; } }),
    requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    MutationObserver: FakeMutationObserver
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;

  await vm.runInNewContext(script, sandbox, { filename: 'isolated-plugin.js' });
  const api = sandbox.__testApi;

  // 1) schedule.every background pause
  assert.equal(listeners.get('visibilitychange')?.size || 0, 1);
  fakeTimers.fireAllIntervals();
  assert.equal(api.slowRuns, 0, 'Isolated 60s timer must pause when doc.hidden === true');
  assert.equal(api.bgRuns, 1, 'Isolated runInBackground timer must still run while hidden');

  doc.hidden = false;
  doc.dispatchEvent(new sandbox.CustomEvent('visibilitychange'));
  assert.equal(api.slowRuns, 1, 'Isolated skipped timer must fire promptly on visibilitychange');

  api.stopSlow();
  assert.equal(listeners.get('visibilitychange')?.size || 0, 0, 'Isolated unsubscribe must remove visibilitychange listener');

  // 2) Shared RAF-throttled MutationObserver across multiple observeAnchor calls
  assert.equal(observerInstances.length, 1, 'Multiple observeAnchor calls must share a single MutationObserver');
  assert.equal(observerInstances[0].connected, true);

  // First mutation runs on next RAF immediately
  const elA = createMockElement('div', doc);
  elA.setAttribute('data-testid', 'a-target');
  doc.body.appendChild(elA);
  observerInstances[0].trigger();
  assert.equal(rafQueue.length, 1, 'First mutation should schedule RAF immediately');
  rafQueue.shift()();
  assert.equal(api.anchorHitsA.length, 1);
  assert.equal(api.anchorHitsA[0], elA);

  // Rapid burst within 100ms window is throttled instead of immediately scheduling RAF
  fakeNow += 20;
  const elB = createMockElement('div', doc);
  elB.setAttribute('data-testid', 'b-target');
  doc.body.appendChild(elB);
  observerInstances[0].trigger();
  observerInstances[0].trigger();
  assert.equal(rafQueue.length, 0, 'Burst within 100ms must be throttled via timer before RAF');

  // When throttle timer fires, RAF runs and delivers elB
  fakeNow += 90;
  fakeTimers.fireAllTimeouts();
  assert.equal(rafQueue.length, 1);
  rafQueue.shift()();
  assert.equal(api.anchorHitsB.length, 1);
  assert.equal(api.anchorHitsB[0], elB);

  // Disconnecting one subscriber keeps shared observer alive; disconnecting last subscriber disconnects it
  api.stopObsA();
  assert.equal(observerInstances[0].connected, true, 'Observer must remain connected while subscriber B is active');
  api.stopObsB();
  assert.equal(observerInstances[0].connected, false, 'Observer must disconnect when subscriber set becomes empty');

  await sandbox.__agyIsolatedDispose();
});

test('P0-3 CdpInjector.refreshHealthProbes: skips CDP evaluate when runtimeHealthReport is fresh (<=15s) unless force=true', async () => {
  const injector = new CdpInjector({ antigravityVersion: '2.33.0' });

  const evalCalls = [];
  const makeSession = (id, wsUrl, runtimeHealthReport) => ({
    targetId: id,
    target: { id, webSocketDebuggerUrl: wsUrl },
    readyForNavEvents: true,
    closed: false,
    reinjectInFlight: false,
    xworldNonce: `nonce-${id}`,
    runtimeHealthReport,
    healthProbe: null,
    client: {
      async evaluate(expr) {
        evalCalls.push({ id, expr });
        return { items: [{ name: 'topbar.rightCluster', matchedSelector: '.topbar' }], settingsExpected: false };
      }
    }
  });

  const now = Date.now();
  const sFresh = makeSession('t-fresh', 'ws://127.0.0.1:9000/fresh', { at: now - 4000, items: [], plugins: new Map() });
  const sStale = makeSession('t-stale', 'ws://127.0.0.1:9000/stale', { at: now - 20000, items: [], plugins: new Map() });
  const sNone = makeSession('t-none', 'ws://127.0.0.1:9000/none', null);

  injector.sessions.set('t-fresh', sFresh);
  injector.sessions.set('t-stale', sStale);
  injector.sessions.set('t-none', sNone);

  const targets = [sFresh.target, sStale.target, sNone.target];
  await injector.refreshHealthProbes(targets);

  const probedIds = evalCalls.map((c) => c.id).sort();
  assert.deepEqual(probedIds, ['t-none', 't-stale'], 'Fresh runtimeHealthReport session must skip CDP evaluate');
  assert.equal(sFresh.healthProbe, null);
  assert.ok(Array.isArray(sStale.healthProbe?.items));
  assert.ok(Array.isArray(sNone.healthProbe?.items));

  // With options.force === true, fresh session IS probed
  evalCalls.length = 0;
  await injector.refreshHealthProbes([sFresh.target], { force: true });
  assert.deepEqual(evalCalls.map((c) => c.id), ['t-fresh'], 'force: true must probe even when runtimeHealthReport is fresh');
  assert.ok(Array.isArray(sFresh.healthProbe?.items));
});

test('P2-3 injector caching: bundlePluginRendererSource & readHostBundleSource hit mtime/size cache and invalidate on change', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-bundle-cache-'));
  try {
    const srcDir = path.join(tmpDir, 'src');
    fs.mkdirSync(srcDir, { recursive: true });
    const entryPath = path.join(srcDir, 'renderer.js');
    const helperPath = path.join(srcDir, 'helper.js');
    const hostBundlePath = path.join(tmpDir, 'host-renderer.js');

    fs.writeFileSync(helperPath, "module.exports = { tag: 'v1' };\n", 'utf8');
    fs.writeFileSync(entryPath, "const h = require('./helper'); module.exports = { mount() { return h.tag; } };\n", 'utf8');
    fs.writeFileSync(hostBundlePath, '/* host bundle v1 */\n', 'utf8');

    const origReadFileSync = fs.readFileSync;
    const readPaths = [];
    fs.readFileSync = function(p, ...rest) {
      readPaths.push(path.resolve(String(p)));
      return origReadFileSync.call(fs, p, ...rest);
    };

    try {
      // 1) bundlePluginRendererSource cache miss then cache hit
      const first = bundlePluginRendererSource(entryPath, tmpDir);
      assert.ok(first.includes("'v1'"));
      assert.equal(readPaths.length, 2, 'Initial bundle must read entry and helper');

      readPaths.length = 0;
      const second = bundlePluginRendererSource(entryPath, tmpDir);
      assert.equal(second, first);
      assert.equal(readPaths.length, 0, 'Unchanged files must hit mtime/size cache without fs.readFileSync');

      // Modifying a transitive dependency invalidates the cache
      fs.writeFileSync(helperPath, "module.exports = { tag: 'v2-updated' };\n", 'utf8');
      readPaths.length = 0;
      const third = bundlePluginRendererSource(entryPath, tmpDir);
      assert.ok(third.includes("'v2-updated'"));
      assert.equal(readPaths.length, 2, 'Modified dependency must invalidate cache and re-read');

      // 2) readHostBundleSource cache miss, hit, and invalidation
      const injector = new CdpInjector({ hostBundlePath });
      readPaths.length = 0;
      const h1 = injector.readHostBundleSource();
      assert.equal(h1, '/* host bundle v1 */\n');
      assert.equal(readPaths.length, 1);

      readPaths.length = 0;
      const h2 = injector.readHostBundleSource();
      assert.equal(h2, h1);
      assert.equal(readPaths.length, 0, 'Unchanged host bundle must hit cache');

      fs.writeFileSync(hostBundlePath, '/* host bundle v2 updated */\n', 'utf8');
      readPaths.length = 0;
      const h3 = injector.readHostBundleSource();
      assert.equal(h3, '/* host bundle v2 updated */\n');
      assert.equal(readPaths.length, 1, 'Modified host bundle must invalidate cache');
    } finally {
      fs.readFileSync = origReadFileSync;
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('P0-5 host-runtime: sharedObserver ignores chat/host streaming mutations for heavy checks and batches aux layout reads before writes', async () => {
  const doc = createControllableDom();
  const fakeTimers = createFakeTimerEnv();
  const rafQueue = [];
  const observers = [];
  let fakeNow = 20000;

  class TrackingMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.opts = null;
      observers.push(this);
    }
    observe(_target, opts) { this.opts = opts; }
    disconnect() {}
    trigger(records) { this.cb(records); }
  }

  const sandbox = {
    console,
    setTimeout: fakeTimers.setTimeout,
    clearTimeout: fakeTimers.clearTimeout,
    setInterval: fakeTimers.setInterval,
    clearInterval: fakeTimers.clearInterval,
    Promise,
    URL,
    Date: { now: () => fakeNow },
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    RegExp,
    document: doc,
    navigator: { language: 'zh-CN' },
    innerWidth: 1200,
    fetch: async () => ({ ok: true, status: 200, async text() { return '{"ok":true}'; } }),
    requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
    cancelAnimationFrame: () => {},
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    MutationObserver: TrackingMutationObserver,
    __AGY_DADDY_BOOT_OPTIONS__: {
      document: doc,
      bridgePort: 0,
      hostToken: 'test-token',
      plugins: []
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  const bundle = fs.readFileSync(RENDERER_BUNDLE_PATH, 'utf8');
  vm.runInNewContext(bundle, sandbox, { filename: 'host-renderer.js' });
  const hostApi = sandbox.__AGYDaddyHost;

  // Mount a plugin unit so #agy-daddy-host is created and active
  await hostApi.mountPlugin('test.unit-layout', {
    mount(ctx) {
      ctx.topbar.registerUnit({ id: 'u1', label: 'U1' });
    }
  });

  // Locate sharedObserver (observes childList: true, subtree: true)
  const sharedObs = observers.find((o) => o.opts && o.opts.childList === true && o.opts.subtree === true);
  assert.ok(sharedObs, 'sharedObserver must be created');

  const hostEl = doc.getElementById('agy-daddy-host');
  assert.ok(hostEl, '#agy-daddy-host must be mounted');

  // Drain any initial RAFs
  while (rafQueue.length > 0) rafQueue.shift()();

  // Spy on doc.querySelectorAll to see whether heavy structural checks run
  let structuralQueryCount = 0;
  const origQsa = doc.querySelectorAll.bind(doc);
  doc.querySelectorAll = (sel) => {
    if (String(sel).includes('data-side-panel-open') || String(sel).includes('dialog')) {
      structuralQueryCount++;
    }
    return origQsa(sel);
  };

  // Emit streaming mutation inside [data-testid="agent-response"] and #agy-daddy-host
  const agentResp = createMockElement('div', doc);
  agentResp.setAttribute('data-testid', 'agent-response');
  const streamChunk = createMockElement('p', doc);
  agentResp.appendChild(streamChunk);
  doc.body.appendChild(agentResp);

  sharedObs.trigger([{ type: 'childList', target: streamChunk }, { type: 'childList', target: hostEl }]);
  while (rafQueue.length > 0) rafQueue.shift()();
  assert.equal(structuralQueryCount, 0, 'Streaming mutations inside agent-response and #agy-daddy-host must not trigger heavy structural checks');

  // Verify structural mutation outside chat DOES trigger structural check immediately on first frame
  const outer = createMockElement('div', doc);
  doc.body.appendChild(outer);
  sharedObs.trigger([{ type: 'childList', target: outer }]);
  assert.equal(rafQueue.length, 1, 'First structural mutation must schedule immediate RAF');
  rafQueue.shift()();
  assert.ok(structuralQueryCount > 0, 'Structural mutation must run dialog/sidebar checks');

  // Verify rapid structural burst within 150ms is throttled
  const prevCount = structuralQueryCount;
  fakeNow += 30;
  sharedObs.trigger([{ type: 'childList', target: outer }]);
  assert.equal(rafQueue.length, 0, 'Structural burst within 150ms must be throttled');
  assert.equal(structuralQueryCount, prevCount);

  // Verify syncAuxSidebarLayoutMetrics batches all DOM reads before any DOM writes
  const opLog = [];
  const rightOverlay = createMockElement('div', doc);
  rightOverlay.className = 'absolute right-0 z-50';
  const toggleBtn = createMockElement('button', doc);
  toggleBtn.setAttribute('data-testid', 'toggle-aux-sidebar');
  rightOverlay.appendChild(toggleBtn);
  doc.body.appendChild(rightOverlay);
  rightOverlay.getBoundingClientRect = () => {
    opLog.push('read:overlay');
    return { left: 1120, right: 1190, top: 0, bottom: 32, width: 70, height: 32 };
  };

  const sidePanelHost = createMockElement('div', doc);
  sidePanelHost.setAttribute('data-side-panel-open', 'true');
  doc.body.appendChild(sidePanelHost);

  hostEl.getBoundingClientRect = () => {
    opLog.push('read:host');
    return { left: 1000, right: 1060, top: 0, bottom: 32, width: 60, height: 32 };
  };
  const origHostSetProp = hostEl.style.setProperty?.bind(hostEl.style);
  hostEl.style.setProperty = (k, v) => {
    opLog.push(`write:host:${k}`);
    if (origHostSetProp) origHostSetProp(k, v);
  };
  const origRootSetAttr = doc.documentElement.setAttribute.bind(doc.documentElement);
  doc.documentElement.setAttribute = (k, v) => {
    if (k === 'data-agy-aux-compact') opLog.push(`write:root:${k}`);
    return origRootSetAttr(k, v);
  };
  const origRootSetProp = doc.documentElement.style.setProperty?.bind(doc.documentElement.style);
  doc.documentElement.style.setProperty = (k, v) => {
    opLog.push(`write:root:${k}`);
    if (origRootSetProp) origRootSetProp(k, v);
  };

  fakeNow += 200;
  fakeTimers.fireAllTimeouts();
  sharedObs.trigger([{ type: 'childList', target: sidePanelHost }]);
  // First RAF runs flushSharedAnchorObservers -> syncAuxSidebarState (which schedules layout RAF)
  assert.ok(rafQueue.length >= 1);
  rafQueue.shift()();
  // Reset log and run the dedicated syncAuxSidebarLayoutMetrics RAF
  opLog.length = 0;
  assert.equal(rafQueue.length, 1, 'syncAuxSidebarState should schedule layout metrics RAF');
  rafQueue.shift()();

  assert.deepEqual(
    opLog.slice(0, 2),
    ['read:overlay', 'read:host'],
    `Expected both DOM reads before any writes, got ${JSON.stringify(opLog)}`
  );
  const firstWriteIdx = opLog.findIndex((op) => op.startsWith('write:'));
  const lastReadIdx = opLog.map((op, i) => (op.startsWith('read:') ? i : -1)).filter((i) => i >= 0).pop() ?? -1;
  assert.ok(firstWriteIdx >= 2, `Expected layout writes after reads in opLog, got ${JSON.stringify(opLog)}`);
  assert.ok(lastReadIdx < firstWriteIdx, `All DOM reads must precede all DOM writes to prevent forced reflow, got ${JSON.stringify(opLog)}`);

  // Verify subsequent structural mutation when aux sidebar is ALREADY open does NOT re-run syncAuxSidebarLayoutMetrics
  opLog.length = 0;
  fakeNow += 200;
  sharedObs.trigger([{ type: 'childList', target: outer }]);
  while (rafQueue.length > 0) rafQueue.shift()();
  assert.equal(opLog.length, 0, 'Already-open aux sidebar must not re-measure layout on unrelated mutations');

  await hostApi.dispose();
});

test('P1 shared observer: broadcasts throttled dom.mutated over xworld, creates 0 observers in isolated world, and stops after unbind/dispose', async () => {
  const doc = createControllableDom();
  const listeners = attachEventTracker(doc);
  const fakeTimers = createFakeTimerEnv();
  let fakeNow = 20000;
  const rafQueue = [];
  const observerInstances = [];
  const isoObserverInstances = [];

  class SpyMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.connected = false;
      this.observed = [];
      observerInstances.push(this);
    }
    observe(target, opts) {
      this.connected = true;
      this.observed.push({ target, opts });
    }
    disconnect() { this.connected = false; }
    trigger(records = []) { if (this.connected) this.cb(records); }
  }

  class IsoSpyMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.connected = false;
      isoObserverInstances.push(this);
    }
    observe() { this.connected = true; }
    disconnect() { this.connected = false; }
  }

  const sandbox = {
    console,
    setTimeout: fakeTimers.setTimeout,
    clearTimeout: fakeTimers.clearTimeout,
    setInterval: fakeTimers.setInterval,
    clearInterval: fakeTimers.clearInterval,
    Promise,
    URL,
    Date: { now: () => fakeNow },
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    RegExp,
    Proxy,
    document: doc,
    navigator: { language: 'zh-CN' },
    fetch: async () => ({ ok: true, status: 200, async text() { return '{"ok":true}'; } }),
    requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
    cancelAnimationFrame: () => {},
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    MutationObserver: SpyMutationObserver,
    __AGY_DADDY_BOOT_OPTIONS__: {
      document: doc,
      bridgePort: 0,
      hostToken: 'test-token',
      xworldNonce: 'p1nonce',
      anchorsRegistry: {
        anchors: {
          panelTarget: { versions: [{ selectors: ['[data-testid="p1-panel"]'] }] }
        }
      },
      plugins: []
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  const bundle = fs.readFileSync(RENDERER_BUNDLE_PATH, 'utf8');
  vm.runInNewContext(bundle, sandbox, { filename: 'host-renderer.js' });
  const hostApi = sandbox.__AGYDaddyHost;

  const mainDomEvents = [];
  let stopMainDom = null;
  await hostApi.mountPlugin('test.p1-main', {
    mount(ctx) {
      stopMainDom = ctx.events.on('host:dom-mutated@1', (ev) => mainDomEvents.push(ev));
    }
  });

  // Boot an isolated plugin with useHostSharedObserver: true in the same document
  const isoSource = `
    module.exports = {
      mount(ctx) {
        globalThis.__p1Iso = {
          anchors: [],
          domEvents: [],
          stopAnchor: ctx.anchors.observe('panelTarget', (el) => globalThis.__p1Iso.anchors.push(el)),
          stopDom: ctx.events.on('host:dom-mutated@1', (ev) => globalThis.__p1Iso.domEvents.push(ev))
        };
      }
    };
  `;
  const isoScript = buildIsolatedWorldPluginScript('test.p1-iso', isoSource, {
    xworldChannelName: '__agy_xworld_p1nonce',
    xworldNonce: 'p1nonce',
    useHostSharedObserver: true,
    anchorsRegistry: {
      anchors: {
        panelTarget: { versions: [{ selectors: ['[data-testid="p1-panel"]'] }] }
      }
    }
  });

  const isoSandbox = {
    console,
    setTimeout: fakeTimers.setTimeout,
    clearTimeout: fakeTimers.clearTimeout,
    setInterval: fakeTimers.setInterval,
    clearInterval: fakeTimers.clearInterval,
    Promise,
    Date: { now: () => fakeNow },
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    RegExp,
    Proxy,
    document: doc,
    fetch: async () => ({ ok: true, status: 200, async text() { return '{"ok":true}'; } }),
    requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
    CustomEvent: sandbox.CustomEvent,
    MutationObserver: IsoSpyMutationObserver
  };
  isoSandbox.globalThis = isoSandbox;
  isoSandbox.window = isoSandbox;
  await vm.runInNewContext(isoScript, isoSandbox, { filename: 'p1-iso.js' });

  // Isolated world must create 0 MutationObservers; host must have exactly 1 childList+subtree:true observer
  assert.equal(isoObserverInstances.length, 0, 'Isolated world with useHostSharedObserver must create 0 MutationObservers');
  const subtreeObservers = observerInstances.filter((o) =>
    o.observed.some((r) => r.opts && r.opts.subtree === true && r.opts.childList === true)
  );
  assert.equal(subtreeObservers.length, 1, 'Host + isolated plugin must have exactly 1 childList+subtree:true MutationObserver');
  const sharedObs = subtreeObservers[0];
  const isoApi = isoSandbox.__p1Iso;

  // First structural mutation flushes via RAF and dispatches throttled signal
  const panelEl = createMockElement('div', doc);
  panelEl.setAttribute('data-testid', 'p1-panel');
  doc.body.appendChild(panelEl);
  sharedObs.trigger([{ type: 'childList', target: doc.body }]);
  assert.equal(rafQueue.length, 1);
  rafQueue.shift()();

  assert.equal(mainDomEvents.length, 1);
  assert.equal(mainDomEvents[0].structural, true);
  assert.ok(Array.isArray(mainDomEvents[0].roots) && mainDomEvents[0].roots.length >= 1, 'host:dom-mutated@1 must include affected roots');
  assert.equal(typeof mainDomEvents[0].roots[0].selector, 'string');
  assert.equal(mainDomEvents[0].roots[0].kind, 'structural');
  assert.equal(JSON.parse(JSON.stringify(mainDomEvents[0].roots))[0].selector, mainDomEvents[0].roots[0].selector, 'roots must be JSON-serializable');
  assert.equal(isoApi.domEvents.length, 1);
  assert.ok(Array.isArray(isoApi.domEvents[0].roots) && isoApi.domEvents[0].roots.length >= 1, 'Isolated dom.mutated must preserve serializable roots');
  assert.equal(isoApi.anchors.length, 1);
  assert.equal(isoApi.anchors[0], panelEl);

  // Burst mutations within 150ms must NOT dispatch until throttle window elapses
  fakeNow += 30;
  sharedObs.trigger([{ type: 'childList', target: doc.body }]);
  sharedObs.trigger([{ type: 'childList', target: doc.body }]);
  assert.equal(rafQueue.length, 0, 'Burst within 150ms must wait for throttle timer');
  assert.equal(mainDomEvents.length, 1);
  assert.equal(isoApi.domEvents.length, 1);

  // Advance past 150ms and flush throttle + RAF -> delivers 1 coalesced signal
  fakeNow += 150;
  fakeTimers.fireAllTimeouts();
  assert.equal(rafQueue.length, 1);
  rafQueue.shift()();
  assert.equal(mainDomEvents.length, 2);
  assert.equal(isoApi.domEvents.length, 2);

  // Unbind listeners BEFORE calling __agyIsolatedDispose() and verify callbacks stop purely from unbind
  stopMainDom();
  isoApi.stopAnchor();
  isoApi.stopDom();
  fakeNow += 200;
  const panelEl2 = createMockElement('div', doc);
  panelEl2.setAttribute('data-testid', 'p1-panel-2');
  doc.body.appendChild(panelEl2);
  sharedObs.trigger([{ type: 'childList', target: doc.body }]);
  while (rafQueue.length > 0) rafQueue.shift()();
  assert.equal(mainDomEvents.length, 2, 'Unbound main listener must receive no callbacks before dispose');
  assert.equal(isoApi.domEvents.length, 2, 'stopDom() must stop host:dom-mutated@1 callbacks even before __agyIsolatedDispose()');
  assert.equal(isoApi.anchors.length, 1, 'stopAnchor() must stop anchor callbacks even before __agyIsolatedDispose()');

  await isoSandbox.__agyIsolatedDispose();

  fakeNow += 200;
  sharedObs.trigger([{ type: 'childList', target: doc.body }]);
  while (rafQueue.length > 0) rafQueue.shift()();
  assert.equal(mainDomEvents.length, 2);
  assert.equal(isoApi.domEvents.length, 2);
  assert.equal(isoApi.anchors.length, 1);

  assert.ok(listeners.size >= 0);
  await hostApi.dispose();
});

test('P1 anchor-only isolated plugin: receives updates via shared observer without other host subscriptions and stops after stopAnchor()', async () => {
  const doc = createControllableDom();
  attachEventTracker(doc);
  const fakeTimers = createFakeTimerEnv();
  let fakeNow = 30000;
  const rafQueue = [];
  const observerInstances = [];
  const isoObserverInstances = [];

  class SpyMO {
    constructor(cb) {
      this.cb = cb;
      this.connected = false;
      this.observed = [];
      observerInstances.push(this);
    }
    observe(target, opts) {
      this.connected = true;
      this.observed.push({ target, opts });
    }
    disconnect() { this.connected = false; }
    trigger(records = []) { if (this.connected) this.cb(records); }
  }
  class IsoMO {
    constructor() { isoObserverInstances.push(this); }
    observe() {}
    disconnect() {}
  }

  const sandbox = {
    console,
    setTimeout: fakeTimers.setTimeout,
    clearTimeout: fakeTimers.clearTimeout,
    setInterval: fakeTimers.setInterval,
    clearInterval: fakeTimers.clearInterval,
    Promise,
    Date: { now: () => fakeNow },
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    RegExp,
    Proxy,
    document: doc,
    navigator: { language: 'zh-CN' },
    fetch: async () => ({ ok: true, status: 200, async text() { return '{"ok":true}'; } }),
    requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
    cancelAnimationFrame: () => {},
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    MutationObserver: SpyMO,
    __AGY_DADDY_BOOT_OPTIONS__: {
      document: doc,
      bridgePort: 0,
      hostToken: 'test-token',
      xworldNonce: 'anchoronly',
      plugins: []
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  const bundle = fs.readFileSync(RENDERER_BUNDLE_PATH, 'utf8');
  vm.runInNewContext(bundle, sandbox, { filename: 'host-renderer.js' });
  const hostApi = sandbox.__AGYDaddyHost;

  // Boot an isolated plugin that ONLY calls ctx.anchors.observe (no events.on, no topbar, no settings)
  const isoSource = `
    module.exports = {
      mount(ctx) {
        globalThis.__anchorOnly = {
          hits: [],
          stopAnchor: ctx.anchors.observe('onlyTarget', (el) => globalThis.__anchorOnly.hits.push(el))
        };
      }
    };
  `;
  const isoScript = buildIsolatedWorldPluginScript('test.anchor-only-iso', isoSource, {
    xworldChannelName: '__agy_xworld_anchoronly',
    xworldNonce: 'anchoronly',
    useHostSharedObserver: true,
    anchorsRegistry: {
      anchors: {
        onlyTarget: { versions: [{ selectors: ['[data-testid="only-target"]'] }] }
      }
    }
  });

  const isoSandbox = {
    console,
    setTimeout: fakeTimers.setTimeout,
    clearTimeout: fakeTimers.clearTimeout,
    setInterval: fakeTimers.setInterval,
    clearInterval: fakeTimers.clearInterval,
    Promise,
    Date: { now: () => fakeNow },
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    RegExp,
    Proxy,
    document: doc,
    fetch: async () => ({ ok: true, status: 200, async text() { return '{"ok":true}'; } }),
    requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
    CustomEvent: sandbox.CustomEvent,
    MutationObserver: IsoMO
  };
  isoSandbox.globalThis = isoSandbox;
  isoSandbox.window = isoSandbox;
  await vm.runInNewContext(isoScript, isoSandbox, { filename: 'anchor-only-iso.js' });

  // Wait one microtask turn so handleCrossWorldRequest(dom.subscribe) completes if needed
  await Promise.resolve();
  assert.equal(isoObserverInstances.length, 0, 'Anchor-only isolated plugin must create 0 MutationObservers');
  const sharedObs = observerInstances.find((o) =>
    o.observed.some((r) => r.opts && r.opts.subtree === true && r.opts.childList === true)
  );
  assert.ok(sharedObs, 'Host shared observer must be running for anchor-only isolated plugin');

  const targetEl = createMockElement('div', doc);
  targetEl.setAttribute('data-testid', 'only-target');
  doc.body.appendChild(targetEl);
  sharedObs.trigger([{ type: 'childList', target: doc.body }]);
  assert.equal(rafQueue.length, 1);
  rafQueue.shift()();

  assert.equal(isoSandbox.__anchorOnly.hits.length, 1, 'Anchor-only isolated plugin must receive anchor callback on mutation');
  assert.equal(isoSandbox.__anchorOnly.hits[0], targetEl);

  // Stop anchor subscription BEFORE dispose and verify new target does not fire callback
  isoSandbox.__anchorOnly.stopAnchor();
  await Promise.resolve();
  targetEl.remove();
  const targetEl2 = createMockElement('div', doc);
  targetEl2.setAttribute('data-testid', 'only-target');
  doc.body.appendChild(targetEl2);
  fakeNow += 200;
  sharedObs.trigger([{ type: 'childList', target: doc.body }]);
  while (rafQueue.length > 0) rafQueue.shift()();
  assert.equal(isoSandbox.__anchorOnly.hits.length, 1, 'Unsubscribed anchor-only plugin must receive no further callbacks');

  await isoSandbox.__agyIsolatedDispose();
  await hostApi.dispose();
});

test('P1 production injectPluginIntoSession: anchor-only isolated plugin gets shared signal, serializable roots, and replacement callbacks', async () => {
  const doc = createControllableDom();
  attachEventTracker(doc);
  const fakeTimers = createFakeTimerEnv();
  let fakeNow = 30000;
  const rafQueue = [];
  const observerInstances = [];
  const isoObserverInstances = [];

  class SpyMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.connected = false;
      this.observed = [];
      observerInstances.push(this);
    }
    observe(target, opts) {
      this.connected = true;
      this.observed.push({ target, opts });
    }
    disconnect() { this.connected = false; }
    trigger(records = []) { if (this.connected) this.cb(records); }
  }

  class IsoSpyMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.connected = false;
      isoObserverInstances.push(this);
    }
    observe() { this.connected = true; }
    disconnect() { this.connected = false; }
  }

  const sandbox = {
    console,
    setTimeout: fakeTimers.setTimeout,
    clearTimeout: fakeTimers.clearTimeout,
    setInterval: fakeTimers.setInterval,
    clearInterval: fakeTimers.clearInterval,
    Promise,
    URL,
    Date: { now: () => fakeNow },
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    RegExp,
    Proxy,
    document: doc,
    navigator: { language: 'zh-CN' },
    fetch: async () => ({ ok: true, status: 200, async text() { return '{"ok":true}'; } }),
    requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
    cancelAnimationFrame: () => {},
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    MutationObserver: SpyMutationObserver,
    __AGY_DADDY_BOOT_OPTIONS__: {
      document: doc,
      bridgePort: 0,
      hostToken: 'test-token',
      xworldNonce: 'prod-p1',
      anchorsRegistry: {
        anchors: {
          'chat.actionButtons': { versions: [{ selectors: ['[data-testid="agent-response"] [data-testid="p1-action-btn"]'] }] }
        }
      },
      plugins: []
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  const bundle = fs.readFileSync(RENDERER_BUNDLE_PATH, 'utf8');
  vm.runInNewContext(bundle, sandbox, { filename: 'host-renderer.js' });
  const hostApi = sandbox.__AGYDaddyHost;

  assert.equal(
    doc.documentElement.getAttribute('data-agy-shared-dom-signal'),
    '1',
    'Host must advertise shared DOM signal capability on documentElement'
  );

  const mainDomEvents = [];
  await hostApi.mountPlugin('test.roots-probe', {
    mount(ctx) {
      ctx.events.on('host:dom-mutated@1', (ev) => mainDomEvents.push(ev));
    }
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-p1-prod-'));
  try {
    const rendererFile = path.join(tmpDir, 'renderer.js');
    fs.writeFileSync(rendererFile, `
      module.exports = {
        mount(ctx) {
          globalThis.__anchorHits = [];
          globalThis.__stopAnchor = ctx.anchors.observe('chat.actionButtons', (el) => {
            globalThis.__anchorHits.push(el);
          });
        }
      };
    `, 'utf8');

    const isoSandbox = {
      console,
      setTimeout: fakeTimers.setTimeout,
      clearTimeout: fakeTimers.clearTimeout,
      setInterval: fakeTimers.setInterval,
      clearInterval: fakeTimers.clearInterval,
      Promise,
      Date: { now: () => fakeNow },
      Math,
      JSON,
      Map,
      Set,
      Array,
      Object,
      String,
      Number,
      Boolean,
      Error,
      RegExp,
      Proxy,
      document: doc,
      fetch: async () => ({ ok: true, status: 200, async text() { return '{"ok":true}'; } }),
      requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
      CustomEvent: sandbox.CustomEvent,
      MutationObserver: IsoSpyMutationObserver
    };
    isoSandbox.globalThis = isoSandbox;
    isoSandbox.window = isoSandbox;

    const injector = new CdpInjector({
      bridgePort: 0,
      getPluginSettings: () => ({}),
      anchorsPath: path.join(HOST_ROOT, 'data', 'anchors.json')
    });
    const fakeSession = {
      targetId: 't-prod-p1',
      frameId: 'frame-1',
      xworldChannelName: '__agy_xworld_prod-p1',
      xworldNonce: 'prod-p1',
      anchorsRegistry: {
        anchors: {
          'chat.actionButtons': { versions: [{ selectors: ['[data-testid="agent-response"] [data-testid="p1-action-btn"]'] }] }
        }
      },
      mountedPlugins: new Map(),
      mountErrors: new Map(),
      client: {
        async createIsolatedWorld() { return 101; },
        async evaluate(code, opts = {}) {
          if (opts.contextId === 101) {
            return await vm.runInNewContext(code, isoSandbox, { filename: 'prod-anchor-only.js' });
          }
          return { ok: true };
        }
      }
    };

    const injectRes = await injector.injectPluginIntoSession(fakeSession, {
      id: 'thirdparty.anchor-only',
      manifest: { version: '1.0.0', renderer: 'renderer.js' },
      record: { installPath: tmpDir },
      trustPolicy: { world: 'isolated' },
      pluginToken: 'tok-1',
      settingsValues: {}
    });
    assert.equal(injectRes.ok, true);
    assert.equal(isoObserverInstances.length, 0, 'Production injection must disable isolated anchor MutationObserver');

    const subtreeObservers = observerInstances.filter((o) =>
      o.observed.some((r) => r.opts && r.opts.subtree === true && r.opts.childList === true)
    );
    assert.equal(subtreeObservers.length, 1);
    const sharedObs = subtreeObservers[0];

    const resp = createMockElement('div', doc);
    resp.setAttribute('data-testid', 'agent-response');
    const btn1 = createMockElement('button', doc);
    btn1.setAttribute('data-testid', 'p1-action-btn');
    resp.appendChild(btn1);
    doc.body.appendChild(resp);

    sharedObs.trigger([{ type: 'childList', target: resp, addedNodes: [btn1] }]);
    while (rafQueue.length > 0) rafQueue.shift()();

    assert.equal(isoSandbox.__anchorHits.length, 1, 'Anchor-only isolated plugin must receive initial anchor add');
    assert.ok(isoSandbox.__anchorHits[0] === btn1, 'Anchor callback must receive btn1');
    assert.equal(mainDomEvents.length, 1);
    assert.ok(
      Array.isArray(mainDomEvents[0].roots)
        && mainDomEvents[0].roots.some((r) => r && (r.testId === 'agent-response' || String(r.selector || '').includes('agent-response'))),
      `Expected serializable roots to include agent-response, got ${JSON.stringify(mainDomEvents[0].roots)}`
    );

    // Replace anchor button
    const btn2 = createMockElement('button', doc);
    btn2.setAttribute('data-testid', 'p1-action-btn');
    btn1.remove();
    resp.appendChild(btn2);
    fakeNow += 200;
    sharedObs.trigger([{ type: 'childList', target: resp, addedNodes: [btn2], removedNodes: [btn1] }]);
    fakeTimers.fireAllTimeouts();
    while (rafQueue.length > 0) rafQueue.shift()();

    assert.equal(isoSandbox.__anchorHits.length, 2, 'Anchor-only isolated plugin must receive anchor replacement');
    assert.ok(isoSandbox.__anchorHits[1] === btn2, 'Anchor callback must receive btn2');

    await isoSandbox.__agyIsolatedDispose();
    await hostApi.dispose();
    assert.equal(doc.documentElement.getAttribute('data-agy-shared-dom-signal'), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('P1 shared observer unbind-only: unbinding target stops its callbacks while control still receives anchor replacement', async () => {
  const doc = createControllableDom();
  attachEventTracker(doc);
  const fakeTimers = createFakeTimerEnv();
  let fakeNow = 40000;
  const rafQueue = [];
  const observerInstances = [];

  class SpyMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.connected = false;
      this.observed = [];
      observerInstances.push(this);
    }
    observe(target, opts) {
      this.connected = true;
      this.observed.push({ target, opts });
    }
    disconnect() { this.connected = false; }
    trigger(records = []) { if (this.connected) this.cb(records); }
  }

  class IsoSpyMutationObserver {
    observe() {}
    disconnect() {}
  }

  const sandbox = {
    console,
    setTimeout: fakeTimers.setTimeout,
    clearTimeout: fakeTimers.clearTimeout,
    setInterval: fakeTimers.setInterval,
    clearInterval: fakeTimers.clearInterval,
    Promise,
    URL,
    Date: { now: () => fakeNow },
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    RegExp,
    Proxy,
    document: doc,
    navigator: { language: 'zh-CN' },
    fetch: async () => ({ ok: true, status: 200, async text() { return '{"ok":true}'; } }),
    requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
    cancelAnimationFrame: () => {},
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    MutationObserver: SpyMutationObserver,
    __AGY_DADDY_BOOT_OPTIONS__: {
      document: doc,
      bridgePort: 0,
      hostToken: 'test-token',
      xworldNonce: 'unbind-nonce',
      anchorsRegistry: {
        anchors: {
          panelTarget: { versions: [{ selectors: ['[data-testid="unbind-panel"]'] }] }
        }
      },
      plugins: []
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  vm.runInNewContext(fs.readFileSync(RENDERER_BUNDLE_PATH, 'utf8'), sandbox, { filename: 'host-renderer.js' });
  const hostApi = sandbox.__AGYDaddyHost;

  const mainDomEvents = [];
  let stopMainDom = null;
  const controlMainAnchors = [];
  await hostApi.mountPlugin('test.unbind-main', {
    mount(ctx) {
      stopMainDom = ctx.events.on('host:dom-mutated@1', (ev) => mainDomEvents.push(ev));
      ctx.anchors.observe('panelTarget', (el) => controlMainAnchors.push(el));
    }
  });

  const isoScript = buildIsolatedWorldPluginScript('test.unbind-iso', `
    module.exports = {
      mount(ctx) {
        globalThis.__unbindProbe = {
          targetAnchors: [],
          targetDoms: [],
          controlAnchors: [],
          stopTargetAnchor: ctx.anchors.observe('panelTarget', (el) => globalThis.__unbindProbe.targetAnchors.push(el)),
          stopTargetDom: ctx.events.on('host:dom-mutated@1', (ev) => globalThis.__unbindProbe.targetDoms.push(ev)),
          stopControlAnchor: ctx.anchors.observe('panelTarget', (el) => globalThis.__unbindProbe.controlAnchors.push(el))
        };
      }
    };
  `, {
    xworldChannelName: '__agy_xworld_unbind-nonce',
    xworldNonce: 'unbind-nonce',
    useHostSharedObserver: true,
    anchorsRegistry: {
      anchors: {
        panelTarget: { versions: [{ selectors: ['[data-testid="unbind-panel"]'] }] }
      }
    }
  });

  const isoSandbox = {
    console,
    setTimeout: fakeTimers.setTimeout,
    clearTimeout: fakeTimers.clearTimeout,
    setInterval: fakeTimers.setInterval,
    clearInterval: fakeTimers.clearInterval,
    Promise,
    Date: { now: () => fakeNow },
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    RegExp,
    Proxy,
    document: doc,
    fetch: async () => ({ ok: true, status: 200, async text() { return '{"ok":true}'; } }),
    requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
    CustomEvent: sandbox.CustomEvent,
    MutationObserver: IsoSpyMutationObserver
  };
  isoSandbox.globalThis = isoSandbox;
  isoSandbox.window = isoSandbox;
  await vm.runInNewContext(isoScript, isoSandbox, { filename: 'unbind-iso.js' });

  const sharedObs = observerInstances.find((o) => o.observed.some((r) => r.opts?.subtree && r.opts?.childList));
  const panel1 = createMockElement('div', doc);
  panel1.setAttribute('data-testid', 'unbind-panel');
  doc.body.appendChild(panel1);
  sharedObs.trigger([{ type: 'childList', target: doc.body, addedNodes: [panel1] }]);
  while (rafQueue.length > 0) rafQueue.shift()();

  const probe = isoSandbox.__unbindProbe;
  assert.equal(probe.targetAnchors.length, 1);
  assert.equal(probe.targetDoms.length, 1);
  assert.equal(probe.controlAnchors.length, 1);
  assert.equal(mainDomEvents.length, 1);
  assert.equal(controlMainAnchors.length, 1);

  // Unbind ONLY target listeners (without calling __agyIsolatedDispose)
  stopMainDom();
  probe.stopTargetAnchor();
  probe.stopTargetDom();

  // Replace observed anchor element
  const panel2 = createMockElement('div', doc);
  panel2.setAttribute('data-testid', 'unbind-panel');
  panel1.remove();
  doc.body.appendChild(panel2);
  fakeNow += 200;
  sharedObs.trigger([{ type: 'childList', target: doc.body, addedNodes: [panel2], removedNodes: [panel1] }]);
  fakeTimers.fireAllTimeouts();
  while (rafQueue.length > 0) rafQueue.shift()();

  assert.equal(mainDomEvents.length, 1, 'Unbound main dom listener must receive 0 callbacks on anchor replacement');
  assert.equal(probe.targetAnchors.length, 1, 'Unbound target anchor must receive 0 callbacks on replacement');
  assert.equal(probe.targetDoms.length, 1, 'Unbound target dom listener must receive 0 callbacks on replacement');
  assert.equal(probe.controlAnchors.length, 2, 'Control anchor in same page must receive replacement');
  assert.ok(probe.controlAnchors[1] === panel2);
  assert.ok(controlMainAnchors[1] === panel2);

  await isoSandbox.__agyIsolatedDispose();
  await hostApi.dispose();
});

test('P1 shared observer dispose-only: __agyIsolatedDispose stops isolated callbacks while control plugin keeps receiving anchor replacement', async () => {
  const doc = createControllableDom();
  attachEventTracker(doc);
  const fakeTimers = createFakeTimerEnv();
  let fakeNow = 50000;
  const rafQueue = [];
  const observerInstances = [];

  class SpyMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.connected = false;
      this.observed = [];
      observerInstances.push(this);
    }
    observe(target, opts) {
      this.connected = true;
      this.observed.push({ target, opts });
    }
    disconnect() { this.connected = false; }
    trigger(records = []) { if (this.connected) this.cb(records); }
  }

  class IsoSpyMutationObserver {
    observe() {}
    disconnect() {}
  }

  const sandbox = {
    console,
    setTimeout: fakeTimers.setTimeout,
    clearTimeout: fakeTimers.clearTimeout,
    setInterval: fakeTimers.setInterval,
    clearInterval: fakeTimers.clearInterval,
    Promise,
    URL,
    Date: { now: () => fakeNow },
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    RegExp,
    Proxy,
    document: doc,
    navigator: { language: 'zh-CN' },
    fetch: async () => ({ ok: true, status: 200, async text() { return '{"ok":true}'; } }),
    requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
    cancelAnimationFrame: () => {},
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    MutationObserver: SpyMutationObserver,
    __AGY_DADDY_BOOT_OPTIONS__: {
      document: doc,
      bridgePort: 0,
      hostToken: 'test-token',
      xworldNonce: 'dispose-nonce',
      anchorsRegistry: {
        anchors: {
          panelTarget: { versions: [{ selectors: ['[data-testid="dispose-panel"]'] }] }
        }
      },
      plugins: []
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  vm.runInNewContext(fs.readFileSync(RENDERER_BUNDLE_PATH, 'utf8'), sandbox, { filename: 'host-renderer.js' });
  const hostApi = sandbox.__AGYDaddyHost;

  const makeIsoSandbox = () => {
    const sb = {
      console,
      setTimeout: fakeTimers.setTimeout,
      clearTimeout: fakeTimers.clearTimeout,
      setInterval: fakeTimers.setInterval,
      clearInterval: fakeTimers.clearInterval,
      Promise,
      Date: { now: () => fakeNow },
      Math,
      JSON,
      Map,
      Set,
      Array,
      Object,
      String,
      Number,
      Boolean,
      Error,
      RegExp,
      Proxy,
      document: doc,
      fetch: async () => ({ ok: true, status: 200, async text() { return '{"ok":true}'; } }),
      requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
      CustomEvent: sandbox.CustomEvent,
      MutationObserver: IsoSpyMutationObserver
    };
    sb.globalThis = sb;
    sb.window = sb;
    return sb;
  };

  const targetIsoScript = buildIsolatedWorldPluginScript('test.dispose-target', `
    module.exports = {
      mount(ctx) {
        globalThis.__probe = { anchors: [], doms: [] };
        ctx.anchors.observe('panelTarget', (el) => globalThis.__probe.anchors.push(el));
        ctx.events.on('host:dom-mutated@1', (ev) => globalThis.__probe.doms.push(ev));
      }
    };
  `, {
    xworldChannelName: '__agy_xworld_dispose-nonce',
    xworldNonce: 'dispose-nonce',
    useHostSharedObserver: true,
    anchorsRegistry: {
      anchors: {
        panelTarget: { versions: [{ selectors: ['[data-testid="dispose-panel"]'] }] }
      }
    }
  });

  const controlIsoScript = buildIsolatedWorldPluginScript('test.dispose-control', `
    module.exports = {
      mount(ctx) {
        globalThis.__probe = { anchors: [], doms: [] };
        ctx.anchors.observe('panelTarget', (el) => globalThis.__probe.anchors.push(el));
        ctx.events.on('host:dom-mutated@1', (ev) => globalThis.__probe.doms.push(ev));
      }
    };
  `, {
    xworldChannelName: '__agy_xworld_dispose-nonce',
    xworldNonce: 'dispose-nonce',
    useHostSharedObserver: true,
    anchorsRegistry: {
      anchors: {
        panelTarget: { versions: [{ selectors: ['[data-testid="dispose-panel"]'] }] }
      }
    }
  });

  const targetSb = makeIsoSandbox();
  const controlSb = makeIsoSandbox();
  await vm.runInNewContext(targetIsoScript, targetSb, { filename: 'dispose-target.js' });
  await vm.runInNewContext(controlIsoScript, controlSb, { filename: 'dispose-control.js' });

  const sharedObs = observerInstances.find((o) => o.observed.some((r) => r.opts?.subtree && r.opts?.childList));
  const panel1 = createMockElement('div', doc);
  panel1.setAttribute('data-testid', 'dispose-panel');
  doc.body.appendChild(panel1);
  sharedObs.trigger([{ type: 'childList', target: doc.body, addedNodes: [panel1] }]);
  while (rafQueue.length > 0) rafQueue.shift()();

  assert.equal(targetSb.__probe.anchors.length, 1);
  assert.equal(targetSb.__probe.doms.length, 1);
  assert.equal(controlSb.__probe.anchors.length, 1);
  assert.equal(controlSb.__probe.doms.length, 1);

  // Dispose ONLY target isolated plugin (without calling stopAnchor/stopDom directly)
  await targetSb.__agyIsolatedDispose();

  const panel2 = createMockElement('div', doc);
  panel2.setAttribute('data-testid', 'dispose-panel');
  panel1.remove();
  doc.body.appendChild(panel2);
  fakeNow += 200;
  sharedObs.trigger([{ type: 'childList', target: doc.body, addedNodes: [panel2], removedNodes: [panel1] }]);
  fakeTimers.fireAllTimeouts();
  while (rafQueue.length > 0) rafQueue.shift()();

  assert.equal(targetSb.__probe.anchors.length, 1, 'Disposed target must receive 0 anchor callbacks on replacement');
  assert.equal(targetSb.__probe.doms.length, 1, 'Disposed target must receive 0 dom.mutated callbacks on replacement');
  assert.equal(controlSb.__probe.anchors.length, 2, 'Control plugin must still receive anchor replacement');
  assert.ok(controlSb.__probe.anchors[1] === panel2);
  assert.equal(controlSb.__probe.doms.length, 2, 'Control plugin must still receive dom.mutated');

  await controlSb.__agyIsolatedDispose();
  await hostApi.dispose();
});

test('P1 shared observer roots: escapes CSS identifiers (e.g. composer:footer) and disambiguates/falls back duplicate root targets', async () => {
  const doc = createControllableDom();
  attachEventTracker(doc);
  const fakeTimers = createFakeTimerEnv();
  let fakeNow = 40000;
  const rafQueue = [];
  const observers = [];

  class SpyMO {
    constructor(cb) {
      this.cb = cb;
      this.observed = [];
      observers.push(this);
    }
    observe(target, opts) {
      this.observed.push({ target, opts });
    }
    disconnect() {}
    trigger(records = []) { this.cb(records); }
  }

  const sandbox = {
    console,
    setTimeout: fakeTimers.setTimeout,
    clearTimeout: fakeTimers.clearTimeout,
    setInterval: fakeTimers.setInterval,
    clearInterval: fakeTimers.clearInterval,
    Promise,
    Date: { now: () => fakeNow },
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    RegExp,
    Proxy,
    document: doc,
    navigator: { language: 'zh-CN' },
    fetch: async () => ({ ok: true, status: 200, async text() { return '{"ok":true}'; } }),
    requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
    cancelAnimationFrame: () => {},
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    MutationObserver: SpyMO,
    __AGY_DADDY_BOOT_OPTIONS__: {
      document: doc,
      bridgePort: 0,
      hostToken: 'test-token',
      xworldNonce: 'rootsescape',
      plugins: []
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  vm.runInNewContext(fs.readFileSync(RENDERER_BUNDLE_PATH, 'utf8'), sandbox, { filename: 'host-renderer.js' });
  const hostApi = sandbox.__AGYDaddyHost;

  const events = [];
  let stopMain = null;
  await hostApi.mountPlugin('test.roots-escape', {
    mount(ctx) {
      stopMain = ctx.events.on('host:dom-mutated@1', (ev) => events.push(ev));
    }
  });

  const sharedObs = observers.find((o) => o.observed.some((r) => r.opts?.subtree && r.opts?.childList));
  assert.ok(sharedObs);

  const colonEl = createMockElement('div', doc);
  colonEl.id = 'composer:footer';
  doc.body.appendChild(colonEl);

  const wrap = createMockElement('section', doc);
  wrap.id = 'dup-wrap';
  const dupA = createMockElement('div', doc);
  dupA.setAttribute('data-testid', 'dup-card');
  const dupB = createMockElement('div', doc);
  dupB.setAttribute('data-testid', 'dup-card');
  wrap.appendChild(dupA);
  wrap.appendChild(dupB);
  doc.body.appendChild(wrap);

  // 1) In mock-harness without :nth-child support, colon id escapes cleanly and duplicate testIds fall back to #dup-wrap
  sharedObs.trigger([
    { type: 'childList', target: colonEl },
    { type: 'childList', target: dupA },
    { type: 'childList', target: dupB }
  ]);
  while (rafQueue.length > 0) rafQueue.shift()();

  assert.equal(events.length, 1);
  const roots = events[0].roots;
  const colonRoot = roots.find((r) => r.id === 'composer:footer');
  assert.ok(colonRoot, 'Root for id="composer:footer" must be present');
  assert.equal(colonRoot.selector, '#composer\\:footer', 'Colon in id must be CSS-escaped');
  assert.equal(doc.querySelector(colonRoot.selector), colonEl, 'Escaped selector must resolve back to the element without SyntaxError');

  const dupFallbackRoot = roots.find((r) => r.testId === 'dup-card');
  assert.ok(dupFallbackRoot, 'Duplicate testId must emit a fallback root');
  assert.equal(dupFallbackRoot.fallback, true);
  assert.equal(doc.querySelector(dupFallbackRoot.selector), wrap, 'Fallback selector must resolve to nearest identifiable ancestor');

  // 2) With Chrome-like > and :nth-child(N) support, duplicate testIds disambiguate to 2 distinct exact locators
  const origQsa = doc.querySelectorAll.bind(doc);
  doc.querySelectorAll = (sel) => {
    const s = String(sel || '');
    if (s.includes(':nth-child(')) {
      const m = s.match(/^#dup-wrap\s*>\s*div\[data-testid="dup-card"\]:nth-child\((\d+)\)$/);
      if (m) {
        const idx = Number(m[1]) - 1;
        const ch = wrap.children[idx];
        return ch ? [ch] : [];
      }
      return [];
    }
    return origQsa(s);
  };
  doc.querySelector = (sel) => doc.querySelectorAll(sel)[0] || null;

  fakeNow += 200;
  sharedObs.trigger([
    { type: 'childList', target: colonEl },
    { type: 'childList', target: dupA },
    { type: 'childList', target: dupB }
  ]);
  while (rafQueue.length > 0) rafQueue.shift()();

  assert.equal(events.length, 2);
  const exactRoots = events[1].roots;
  assert.equal(exactRoots.length, 3, 'All 3 distinct targets must produce distinct disambiguated selectors');
  const resolvedSet = new Set(exactRoots.map((r) => doc.querySelector(r.selector)));
  assert.equal(resolvedSet.has(colonEl), true);
  assert.equal(resolvedSet.has(dupA), true);
  assert.equal(resolvedSet.has(dupB), true);

  stopMain();
  await hostApi.dispose();
});

test('P1 shared observer overflow: classifies remaining records after 16 roots and emits covering overflow roots in both orders', async () => {
  const doc = createControllableDom();
  attachEventTracker(doc);
  const fakeTimers = createFakeTimerEnv();
  let fakeNow = 50000;
  const rafQueue = [];
  const observers = [];

  class SpyMO {
    constructor(cb) {
      this.cb = cb;
      this.observed = [];
      observers.push(this);
    }
    observe(target, opts) {
      this.observed.push({ target, opts });
    }
    disconnect() {}
    trigger(records = []) { this.cb(records); }
  }

  const sandbox = {
    console,
    setTimeout: fakeTimers.setTimeout,
    clearTimeout: fakeTimers.clearTimeout,
    setInterval: fakeTimers.setInterval,
    clearInterval: fakeTimers.clearInterval,
    Promise,
    URL,
    Date: { now: () => fakeNow },
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    RegExp,
    Proxy,
    document: doc,
    navigator: { language: 'zh-CN' },
    fetch: async () => ({ ok: true, status: 200, async text() { return '{"ok":true}'; } }),
    requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
    cancelAnimationFrame: () => {},
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    MutationObserver: SpyMO,
    __AGY_DADDY_BOOT_OPTIONS__: {
      document: doc,
      bridgePort: 0,
      hostToken: 'test-token',
      xworldNonce: 'overflownonce',
      plugins: []
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  vm.runInNewContext(fs.readFileSync(RENDERER_BUNDLE_PATH, 'utf8'), sandbox, { filename: 'host-renderer.js' });
  const hostApi = sandbox.__AGYDaddyHost;

  const mainEvents = [];
  let stopMain = null;
  await hostApi.mountPlugin('test.overflow-main', {
    mount(ctx) {
      stopMain = ctx.events.on('host:dom-mutated@1', (ev) => mainEvents.push(ev));
    }
  });

  const isoSource = `
    module.exports = {
      mount(ctx) {
        globalThis.__overflowIso = {
          events: [],
          stopDom: ctx.events.on('host:dom-mutated@1', (ev) => globalThis.__overflowIso.events.push(ev))
        };
      }
    };
  `;
  const isoScript = buildIsolatedWorldPluginScript('test.overflow-iso', isoSource, {
    xworldChannelName: '__agy_xworld_overflownonce',
    xworldNonce: 'overflownonce',
    useHostSharedObserver: true,
    anchorsRegistry: { anchors: {} }
  });
  const isoSandbox = {
    console,
    setTimeout: fakeTimers.setTimeout,
    clearTimeout: fakeTimers.clearTimeout,
    setInterval: fakeTimers.setInterval,
    clearInterval: fakeTimers.clearInterval,
    Promise,
    Date: { now: () => fakeNow },
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    RegExp,
    Proxy,
    document: doc,
    fetch: async () => ({ ok: true, status: 200, async text() { return '{"ok":true}'; } }),
    requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
    CustomEvent: sandbox.CustomEvent,
    MutationObserver: SpyMO
  };
  isoSandbox.globalThis = isoSandbox;
  isoSandbox.window = isoSandbox;
  await vm.runInNewContext(isoScript, isoSandbox, { filename: 'overflow-iso.js' });
  const isoApi = isoSandbox.__overflowIso;

  const sharedObs = observers.find((o) => o.observed.some((r) => r.opts?.subtree && r.opts?.childList));
  assert.ok(sharedObs);

  const uiContainer = createMockElement('section', doc);
  uiContainer.id = 'ui-container';
  doc.body.appendChild(uiContainer);

  const uiRoots = [];
  for (let i = 0; i < 16; i++) {
    const el = createMockElement('div', doc);
    el.id = `ui-root-${i}`;
    uiContainer.appendChild(el);
    uiRoots.push(el);
  }
  const newUiA = createMockElement('div', doc);
  newUiA.id = 'new-ui';
  uiContainer.appendChild(newUiA);
  const newUiB = createMockElement('div', doc);
  newUiB.id = 'new-ui-b';
  uiContainer.appendChild(newUiB);

  const chatBox = createMockElement('div', doc);
  chatBox.setAttribute('data-testid', 'agent-response');
  doc.body.appendChild(chatBox);
  const chatRoots = [];
  for (let i = 0; i < 17; i++) {
    const p = createMockElement('p', doc);
    p.id = `chat-p-${i}`;
    chatBox.appendChild(p);
    chatRoots.push(p);
  }

  // Order 1: 16 structural UI roots + 1 chat root in the same batch
  sharedObs.trigger([
    ...uiRoots.map((el) => ({ type: 'childList', target: el })),
    { type: 'childList', target: chatRoots[0] }
  ]);
  while (rafQueue.length > 0) rafQueue.shift()();

  assert.equal(mainEvents.length, 1);
  assert.equal(isoApi.events.length, 1);
  for (const ev of [mainEvents[0], isoApi.events[0]]) {
    assert.equal(ev.structural, true);
    assert.equal(ev.chat, true, 'Chat record after 16 structural roots must not be dropped');
    assert.equal(ev.rootsTruncated, true);
    assert.equal(ev.omittedRootsCount, 1);
    assert.deepEqual(Array.from(ev.overflowKinds || []), ['chat']);
    assert.ok(ev.roots.length <= 17);
    const chatCovering = ev.roots.find((r) => r.kind === 'chat' && r.overflow === true);
    assert.ok(chatCovering, `Expected overflow covering root for chat, got ${JSON.stringify(ev.roots)}`);
    const resolvedChat = doc.querySelector(chatCovering.selector);
    assert.ok(resolvedChat && (resolvedChat === chatRoots[0] || resolvedChat.contains?.(chatRoots[0]) || resolvedChat === doc.body));
  }

  // Order 2: 16 chat roots + 1 structural #new-ui root in the same batch
  fakeNow += 200;
  sharedObs.trigger([
    ...chatRoots.slice(0, 16).map((el) => ({ type: 'childList', target: el })),
    { type: 'childList', target: newUiA }
  ]);
  while (rafQueue.length > 0) rafQueue.shift()();

  assert.equal(mainEvents.length, 2);
  assert.equal(isoApi.events.length, 2);
  for (const ev of [mainEvents[1], isoApi.events[1]]) {
    assert.equal(ev.chat, true);
    assert.equal(ev.structural, true, 'Structural record after 16 chat roots must be classified');
    assert.equal(ev.rootsTruncated, true);
    assert.equal(ev.omittedRootsCount, 1);
    assert.deepEqual(Array.from(ev.overflowKinds || []), ['structural']);
    assert.ok(ev.roots.length <= 17);
    const structCovering = ev.roots.find((r) => r.kind === 'structural' && r.overflow === true);
    assert.ok(structCovering, `Expected overflow covering root for structural, got ${JSON.stringify(ev.roots)}`);
    const resolvedStruct = doc.querySelector(structCovering.selector);
    assert.ok(resolvedStruct === newUiA || resolvedStruct === uiContainer);
  }

  // Order 3: 16 chat roots + multiple omitted structural nodes (#new-ui & #new-ui-b) -> covers via common ancestor #ui-container
  fakeNow += 200;
  sharedObs.trigger([
    ...chatRoots.slice(0, 16).map((el) => ({ type: 'childList', target: el })),
    { type: 'childList', target: newUiA },
    { type: 'childList', target: newUiB }
  ]);
  while (rafQueue.length > 0) rafQueue.shift()();

  assert.equal(mainEvents.length, 3);
  assert.equal(isoApi.events.length, 3);
  for (const ev of [mainEvents[2], isoApi.events[2]]) {
    assert.equal(ev.rootsTruncated, true);
    assert.equal(ev.omittedRootsCount, 2);
    const structCovering = ev.roots.find((r) => r.kind === 'structural' && r.overflow === true);
    assert.ok(structCovering);
    assert.equal(doc.querySelector(structCovering.selector), uiContainer, 'Multiple omitted structural roots must resolve to common ancestor #ui-container');
  }

  stopMain();
  isoApi.stopDom();
  await isoSandbox.__agyIsolatedDispose();
  await hostApi.dispose();
});
