'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const renderer = require('../src/renderer');
const { buildModelQuotaSnapshot } = require('../src/quota-engine');

function createSnapshot(nowMs, overrides = {}) {
  const base = buildModelQuotaSnapshot({
    nowMs,
    quotaSummaryRes: {
      groups: [
        {
          groupId: 'shared_gemini_main',
          displayName: 'Gemini Pool',
          buckets: [
            { window: '5h', remainingFraction: 0.8, resetTime: new Date(nowMs + 3600000).toISOString() },
            { window: 'weekly', remainingFraction: 0.9, resetTime: new Date(nowMs + 86400000).toISOString() }
          ]
        },
        {
          groupId: 'shared_3p_pool',
          displayName: 'Claude Pool',
          buckets: [
            { window: '5h', remainingFraction: 0.7, resetTime: new Date(nowMs + 3600000).toISOString() },
            { window: 'weekly', remainingFraction: 0.5, resetTime: new Date(nowMs + 86400000).toISOString() }
          ]
        }
      ]
    }
  });
  return { ...base, ...overrides };
}

function createMockEventTarget(extra = {}) {
  const listeners = new Map();
  return {
    ...extra,
    listenerCount(type) {
      return listeners.get(type)?.size || 0;
    },
    totalListenerCount() {
      let total = 0;
      for (const set of listeners.values()) total += set.size;
      return total;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(ev) {
      const set = listeners.get(ev.type);
      if (set) {
        for (const fn of Array.from(set)) fn(ev);
      }
      return true;
    }
  };
}

function createFakeDomElement(tag) {
  const attrs = new Map();
  const children = [];
  const listeners = new Map();
  let _text = '';
  return {
    tagName: tag.toUpperCase(),
    className: '',
    get textContent() {
      return children.length ? children.map((c) => c.textContent).join('') : _text;
    },
    set textContent(v) {
      _text = String(v ?? '');
      children.length = 0;
    },
    children,
    style: {
      props: new Map(),
      setProperty(k, v) { this.props.set(k, v); },
      removeProperty(k) { this.props.delete(k); }
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    removeAttribute(k) { attrs.delete(k); },
    appendChild(child) { children.push(child); return child; },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    click() {
      const set = listeners.get('click');
      if (set) for (const fn of Array.from(set)) fn({ type: 'click', target: this });
    }
  };
}

function createMountEnv({
  nowMs = 1_700_000_000_000,
  settings = {},
  initialState = null,
  onBridgePost = null,
  hidden = false,
  visibilityState,
  assistantBusy = false,
  withCreateElement = true
} = {}) {
  let currentNow = nowMs;
  let currentHidden = hidden;
  let currentVisibility = visibilityState;
  let busy = assistantBusy;
  let currentSettings = { ...settings };

  const bridgeCalls = [];
  const stateSets = [];
  const unitUpdates = [];
  const scheduleEntries = [];
  const settingsListeners = new Set();
  const stateSubscribers = new Set();
  let stateValue = initialState;

  const doc = createMockEventTarget({
    get hidden() { return currentHidden; },
    set hidden(v) { currentHidden = Boolean(v); },
    get visibilityState() { return currentVisibility; },
    set visibilityState(v) { currentVisibility = v; },
    ...(withCreateElement ? { createElement: (tag) => createFakeDomElement(tag) } : {})
  });
  const win = createMockEventTarget({});

  let popoverDef = null;
  let unitDef = null;
  const panelNode = withCreateElement ? createFakeDomElement('div') : { textContent: '' };
  const unitNode = withCreateElement ? createFakeDomElement('div') : { textContent: '' };

  const ctx = {
    settings: {
      get: () => ({ ...currentSettings }),
      onChange: (fn) => {
        settingsListeners.add(fn);
        return () => settingsListeners.delete(fn);
      }
    },
    state: {
      get: async () => stateValue,
      set: async (key, val) => {
        stateSets.push({ key, val });
        stateValue = { value: val, version: stateSets.length };
        for (const fn of Array.from(stateSubscribers)) fn(val, { key, version: stateSets.length });
      },
      subscribe: (_key, fn) => {
        stateSubscribers.add(fn);
        return () => stateSubscribers.delete(fn);
      }
    },
    bridge: {
      post: async (route, payload) => {
        bridgeCalls.push({ route, payload, at: currentNow });
        if (typeof onBridgePost === 'function') {
          return onBridgePost(route, payload, currentNow);
        }
        return createSnapshot(currentNow);
      }
    },
    schedule: {
      every: (ms, fn) => {
        const entry = { ms, fn, active: true };
        scheduleEntries.push(entry);
        return () => { entry.active = false; };
      }
    },
    topbar: {
      registerPopover: (def) => {
        popoverDef = def;
        def.render?.(panelNode);
        return {
          toggle: () => {},
          dispose: () => { popoverDef = null; }
        };
      },
      registerUnit: (def) => {
        unitDef = def;
        def.render?.(unitNode);
        return () => { unitDef = null; };
      },
      updateUnit: async (_id, patch) => {
        unitUpdates.push(patch);
      }
    },
    hostDom: {
      isAssistantBusy: () => busy
    }
  };

  return {
    ctx,
    doc,
    win,
    panelNode,
    unitNode,
    bridgeCalls,
    stateSets,
    unitUpdates,
    scheduleEntries,
    getNow: () => currentNow,
    setNow: (v) => { currentNow = v; },
    advanceNow: (ms) => { currentNow += ms; return currentNow; },
    setAssistantBusy: (v) => { busy = Boolean(v); },
    getActivePolls: () => scheduleEntries.filter((e) => e.active),
    triggerLatestPollTick: () => {
      const active = scheduleEntries.filter((e) => e.active);
      assert.ok(active.length > 0, 'expected an active poll timer');
      active[active.length - 1].fn();
    },
    togglePopover: (open) => popoverDef?.onToggle?.(open),
    emitState: (val) => {
      stateValue = { value: val, version: 999 };
      for (const fn of Array.from(stateSubscribers)) fn(val, { version: 999 });
    },
    emitSettings: (next) => {
      currentSettings = { ...next };
      for (const fn of Array.from(settingsListeners)) fn({ ...next });
    },
    getUnitDef: () => unitDef,
    getPopoverDef: () => popoverDef,
    getStateSubscriberCount: () => stateSubscribers.size,
    getSettingsSubscriberCount: () => settingsListeners.size
  };
}

test('constants, normalizeQuotaSettings, and computeNextPollDelayMs enforce interval [30000, 3600000] & jitter [0, 50]', () => {
  assert.equal(renderer.MIN_POLL_INTERVAL_MS, 30000);
  assert.equal(renderer.DEFAULT_POLL_INTERVAL_MS, 60000);
  assert.equal(renderer.MAX_POLL_INTERVAL_MS, 3600000);
  assert.equal(renderer.MIN_POLL_JITTER_PERCENT, 0);
  assert.equal(renderer.DEFAULT_POLL_JITTER_PERCENT, 20);
  assert.equal(renderer.MAX_POLL_JITTER_PERCENT, 50);
  assert.equal(renderer.IDLE_TIMEOUT_MS, 180000);

  assert.equal(renderer.normalizeQuotaSettings().pollIntervalMs, 60000);
  assert.equal(renderer.normalizeQuotaSettings().pollJitterPercent, 20);
  assert.equal(renderer.normalizeQuotaSettings({ pollIntervalMs: null }).pollIntervalMs, 60000);
  assert.equal(renderer.normalizeQuotaSettings({ pollIntervalMs: '' }).pollIntervalMs, 60000);
  assert.equal(renderer.normalizeQuotaSettings({ pollIntervalMs: 'bad' }).pollIntervalMs, 60000);
  assert.equal(renderer.normalizeQuotaSettings({ pollIntervalMs: 0 }).pollIntervalMs, 60000);
  assert.equal(renderer.normalizeQuotaSettings({ pollIntervalMs: -100 }).pollIntervalMs, 60000);
  assert.equal(renderer.normalizeQuotaSettings({ pollIntervalMs: 5000 }).pollIntervalMs, 30000);
  assert.equal(renderer.normalizeQuotaSettings({ pollIntervalMs: 15000 }).pollIntervalMs, 30000);
  assert.equal(renderer.normalizeQuotaSettings({ pollIntervalMs: 45000 }).pollIntervalMs, 45000);
  assert.equal(renderer.normalizeQuotaSettings({ pollIntervalMs: 999999 }).pollIntervalMs, 999999);
  assert.equal(renderer.normalizeQuotaSettings({ pollIntervalMs: 9999999 }).pollIntervalMs, 3600000);

  assert.equal(renderer.computeNextPollDelayMs(60000, 0, () => 0), 60000);
  assert.equal(renderer.computeNextPollDelayMs(60000, 20, () => 0), 48000);
  assert.equal(renderer.computeNextPollDelayMs(60000, 20, () => 0.5), 60000);
  assert.equal(renderer.computeNextPollDelayMs(60000, 20, () => 1), 72000);
  assert.equal(renderer.computeNextPollDelayMs(30000, 20, () => 0), 30000);
  assert.equal(renderer.computeNextPollDelayMs(3600000, 20, () => 1), 3600000);
});

test('passive ctx.state hit skips initial bridge RPC and ignores stale/looped state updates', async () => {
  const baseNow = 1_700_000_000_000;
  const freshSnap = createSnapshot(baseNow - 20_000); // within 0.9 * 60000 = 54000ms
  const env = createMountEnv({
    nowMs: baseNow,
    settings: { pollJitterPercent: 0 },
    initialState: { value: freshSnap, version: 1 }
  });

  try {
    await renderer.mount(env.ctx, { now: env.getNow, document: env.doc, window: env.win });

    // Zero bridge/RPC calls on mount when passive snapshot is fresh
    assert.equal(env.bridgeCalls.length, 0);
    assert.equal(env.stateSets.length, 0);
    assert.ok(env.unitUpdates.length >= 1);
    assert.match(env.unitUpdates[env.unitUpdates.length - 1].label, /G:80%.*C:50%/);
    assert.equal(env.getActivePolls().length, 1);
    assert.equal(env.getActivePolls()[0].ms, 60000);

    // Opening popover while still fresh does not trigger bridge call
    env.togglePopover(true);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(env.bridgeCalls.length, 0);

    // Receiving a newer passive broadcast updates UI without calling ctx.state.set back
    const newerSnap = createSnapshot(baseNow - 5_000);
    env.emitState(newerSnap);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(env.stateSets.length, 0);
    assert.equal(env.bridgeCalls.length, 0);

    // Advancing past fresh window (54000ms) and opening popover triggers /snapshot
    env.advanceNow(55_000);
    env.togglePopover(true);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(env.bridgeCalls.length, 1);
    assert.equal(env.bridgeCalls[0].route, '/snapshot');
  } finally {
    renderer.dispose();
  }
});

test('hidden window pauses polling immediately and resumes on visibilitychange', async () => {
  const baseNow = 1_700_000_000_000;
  const env = createMountEnv({
    nowMs: baseNow,
    settings: { pollIntervalMs: 30000, pollJitterPercent: 0 }
  });

  try {
    await renderer.mount(env.ctx, { now: env.getNow, document: env.doc, window: env.win });
    assert.equal(env.bridgeCalls.length, 1);
    assert.equal(env.getActivePolls().length, 1);

    // Hide via visibilityState
    env.doc.visibilityState = 'hidden';
    env.doc.dispatchEvent({ type: 'visibilitychange' });
    assert.equal(env.getActivePolls().length, 0);

    // Settings change while hidden must NOT restart polling
    env.emitSettings({ pollIntervalMs: 45000, pollJitterPercent: 0 });
    assert.equal(env.getActivePolls().length, 0);

    // Advance beyond fresh window (0.9 * 45000 = 40500ms) and restore visibility
    env.advanceNow(50_000);
    env.doc.visibilityState = 'visible';
    env.doc.dispatchEvent({ type: 'visibilitychange' });
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(env.bridgeCalls.length, 2);
    assert.equal(env.getActivePolls().length, 1);
    assert.equal(env.getActivePolls()[0].ms, 45000);
  } finally {
    renderer.dispose();
  }
});

test('idle timeout pauses polling unless popover open or assistant busy, and activity resumes', async () => {
  const baseNow = 1_700_000_000_000;
  const env = createMountEnv({
    nowMs: baseNow,
    settings: { pollIntervalMs: 30000 }
  });

  try {
    await renderer.mount(env.ctx, {
      now: env.getNow,
      idleTimeoutMs: 180000,
      document: env.doc,
      window: env.win
    });
    assert.equal(env.bridgeCalls.length, 1);
    assert.equal(env.getActivePolls().length, 1);

    // Advance past 180s while assistant is busy -> stays active, polls normally
    env.advanceNow(185_000);
    env.setAssistantBusy(true);
    env.triggerLatestPollTick();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(env.bridgeCalls.length, 2);
    assert.equal(env.getActivePolls().length, 1);

    // Assistant no longer busy and still beyond idleTimeoutMs -> tick enters idle & stops loop with 0 RPC
    env.setAssistantBusy(false);
    env.triggerLatestPollTick();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(env.bridgeCalls.length, 2);
    assert.equal(env.getActivePolls().length, 0);

    // Advance 60s so snapshot is stale, then user presses key -> resumes poll & refreshes once
    env.advanceNow(60_000);
    env.doc.dispatchEvent({ type: 'keydown' });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(env.bridgeCalls.length, 3);
    assert.equal(env.getActivePolls().length, 1);

    // Popover open also exempts idle pause
    env.togglePopover(true);
    env.advanceNow(200_000);
    env.triggerLatestPollTick();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(env.bridgeCalls.length, 4);
    assert.equal(env.getActivePolls().length, 1);
  } finally {
    renderer.dispose();
  }
});

test('403/429 backoff stops polling, renders chip/title, and probes once on expiry', async () => {
  const baseNow = 1_700_000_000_000;
  let phase = 'backoff';
  const env = createMountEnv({
    nowMs: baseNow,
    onBridgePost: (_route, _payload, now) => {
      if (phase === 'backoff') {
        return createSnapshot(now, {
          backoff: {
            active: true,
            statusCode: 429,
            reason: 'RATE_LIMITED',
            consecutiveHits: 1,
            triggeredAt: now,
            backoffUntilMs: now + 40,
            retryAfterMs: 120000,
            message: 'HTTP 429: Too Many Requests'
          }
        });
      }
      return createSnapshot(now, { backoff: null });
    }
  });

  try {
    await renderer.mount(env.ctx, { now: env.getNow, document: env.doc, window: env.win });
    assert.equal(env.bridgeCalls.length, 1);
    // Polling must be stopped while in backoff
    assert.equal(env.getActivePolls().length, 0);

    // Topbar capsule text stays unchanged; title appends backoff indicator
    const lastUnit = env.unitUpdates[env.unitUpdates.length - 1];
    assert.match(lastUnit.label, /^G:80% · C:50% \(5H:.*W:.*\)$/);
    assert.match(lastUnit.title, / · 退避中 \(HTTP 429\)$/);

    // Popover chipsWrap contains warn chip with expected text
    const chipsWrap = env.panelNode.children[0].children[0];
    const backoffChip = chipsWrap.children.find((c) => /请求退避中/.test(c.textContent));
    assert.ok(backoffChip, 'expected backoff chip in Popover toolbar');
    assert.equal(backoffChip.getAttribute('data-tone'), 'warn');
    assert.match(backoffChip.textContent, /^请求退避中 \(HTTP 429 · 约 \d+ 分钟后恢复\)$/);

    // Advance fake clock past backoffUntilMs and wait for single-shot probe timer
    phase = 'recovered';
    env.advanceNow(60);
    await new Promise((r) => setTimeout(r, 80));

    assert.equal(env.bridgeCalls.length, 2);
    assert.equal(env.getActivePolls().length, 1);

    const recoveredUnit = env.unitUpdates[env.unitUpdates.length - 1];
    assert.doesNotMatch(recoveredUnit.title, /退避中/);
    const recoveredChips = env.panelNode.children[0].children[0].children;
    assert.equal(recoveredChips.some((c) => /请求退避中/.test(c.textContent)), false);
  } finally {
    renderer.dispose();
  }
});

test('dispose cleans up all timers, listeners, and subscriptions with zero leaks', async () => {
  const baseNow = 1_700_000_000_000;
  const env = createMountEnv({
    nowMs: baseNow,
    onBridgePost: (_route, _payload, now) => createSnapshot(now, {
      backoff: {
        active: true,
        statusCode: 403,
        reason: 'FORBIDDEN',
        consecutiveHits: 1,
        triggeredAt: now,
        backoffUntilMs: now + 50,
        retryAfterMs: 300000
      }
    })
  });

  await renderer.mount(env.ctx, { now: env.getNow, document: env.doc, window: env.win });
  assert.ok(env.doc.totalListenerCount() > 0);
  assert.ok(env.win.totalListenerCount() > 0);
  assert.equal(env.getStateSubscriberCount(), 1);
  assert.equal(env.getSettingsSubscriberCount(), 1);

  renderer.dispose();
  assert.equal(env.doc.totalListenerCount(), 0);
  assert.equal(env.win.totalListenerCount(), 0);
  assert.equal(env.getStateSubscriberCount(), 0);
  assert.equal(env.getSettingsSubscriberCount(), 0);
  assert.equal(env.getActivePolls().length, 0);
  assert.equal(env.getUnitDef(), null);
  assert.equal(env.getPopoverDef(), null);

  // Backoff timer must NOT fire bridge calls after dispose
  env.advanceNow(100);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(env.bridgeCalls.length, 1);
});

test('random jitter reschedules a fresh randomized delay on every poll tick and reacts to settings updates', async () => {
  const baseNow = 1_700_000_000_000;
  const seq = [0, 1, 0.5, 0.25];
  let idx = 0;
  const mockRandom = () => seq[idx++ % seq.length];

  const env = createMountEnv({
    nowMs: baseNow,
    settings: { pollIntervalMs: 60000, pollJitterPercent: 20 }
  });

  try {
    await renderer.mount(env.ctx, {
      now: env.getNow,
      random: mockRandom,
      document: env.doc,
      window: env.win
    });

    // First scheduled timer: r=0 -> 60000 * 0.8 = 48000ms
    assert.equal(env.getActivePolls().length, 1);
    assert.equal(env.getActivePolls()[0].ms, 48000);

    // Trigger tick 1 -> cancels old timer and schedules fresh delay with r=1 -> 72000ms
    env.advanceNow(48000);
    env.triggerLatestPollTick();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(env.bridgeCalls.length, 2);
    assert.equal(env.getActivePolls().length, 1);
    assert.equal(env.getActivePolls()[0].ms, 72000);

    // Trigger tick 2 -> r=0.5 -> 60000ms
    env.advanceNow(72000);
    env.triggerLatestPollTick();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(env.bridgeCalls.length, 3);
    assert.equal(env.getActivePolls().length, 1);
    assert.equal(env.getActivePolls()[0].ms, 60000);

    // Update settings: 120000ms + ±40% jitter (r=0.25 -> 120000 * (1 - 0.2) = 96000ms)
    env.emitSettings({ pollIntervalMs: 120000, pollJitterPercent: 40 });
    assert.equal(env.getActivePolls().length, 1);
    assert.equal(env.getActivePolls()[0].ms, 96000);

    // Disable jitter (0%) -> fixed 120000ms
    env.emitSettings({ pollIntervalMs: 120000, pollJitterPercent: 0 });
    assert.equal(env.getActivePolls().length, 1);
    assert.equal(env.getActivePolls()[0].ms, 120000);
  } finally {
    renderer.dispose();
  }
});

test('popover 模型设置 button invokes hostDom.openNativeSettings("models")', async () => {
  const baseNow = 1_700_000_000_000;
  const openCalls = [];
  const env = createMountEnv({ nowMs: baseNow });
  env.ctx.hostDom.openNativeSettings = async (section) => {
    openCalls.push(section);
    return { ok: true, opened: true, section, matchedNav: true };
  };

  try {
    await renderer.mount(env.ctx, { now: env.getNow, document: env.doc, window: env.win });
    const actionsWrap = env.panelNode.children[0].children[1];
    const modelsBtn = actionsWrap.children.find((c) => c.getAttribute('data-quota-open-models') === 'true');
    assert.ok(modelsBtn, 'expected 模型设置 button in popover toolbar');
    modelsBtn.click();
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(openCalls, ['models']);
  } finally {
    renderer.dispose();
  }
});

test('renderer.js passes theme gate with no forbidden hardcoded colors', () => {
  const forbidden = [/#10b981/i, /#34d399/i, /#059669/i, /#38bdf8/i, /#7dd3fc/i, /#fb923c/i, /#c2410c/i];
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer.js'), 'utf8');
  for (const re of forbidden) {
    assert.equal(re.test(src), false, `renderer.js violated theme gate: ${re}`);
  }
});

test('doc.hidden fallback, winRef focus/blur, and silent backoff expiry when hidden', async () => {
  const baseNow = 1_700_000_000_000;
  let phase = 'backoff';
  const env = createMountEnv({
    nowMs: baseNow,
    hidden: false,
    onBridgePost: (_route, _payload, now) => {
      if (phase === 'backoff') {
        return createSnapshot(now, {
          backoff: {
            active: true,
            statusCode: 429,
            reason: 'RATE_LIMITED',
            consecutiveHits: 1,
            triggeredAt: now,
            backoffUntilMs: now + 35,
            retryAfterMs: 120000
          }
        });
      }
      return createSnapshot(now, { backoff: null });
    }
  });

  try {
    await renderer.mount(env.ctx, { now: env.getNow, document: env.doc, window: env.win });
    assert.equal(env.bridgeCalls.length, 1);
    assert.equal(env.getActivePolls().length, 0);

    // Hide document via doc.hidden before backoff expires
    env.doc.hidden = true;
    env.win.dispatchEvent({ type: 'blur' });
    env.advanceNow(50);
    await new Promise((r) => setTimeout(r, 70));

    // Must remain silent while hidden even after backoff timer fires
    assert.equal(env.bridgeCalls.length, 1);
    assert.equal(env.getActivePolls().length, 0);

    // Restore visibility & window focus -> probes once and resumes polling
    phase = 'recovered';
    env.doc.hidden = false;
    env.win.dispatchEvent({ type: 'focus' });
    await new Promise((r) => setTimeout(r, 15));

    assert.equal(env.bridgeCalls.length, 2);
    assert.equal(env.getActivePolls().length, 1);
  } finally {
    renderer.dispose();
  }
});

test('opt-in confirmation dialog renders zh-CN and en required copy, accept switches to CLI, decline reverts to RPC, and sign-in hold stops auto-polling', async () => {
  const zhDict = renderer.getLocaleDict('zh-CN');
  const enDict = renderer.getLocaleDict('en');
  assert.match(zhDict['cli.consent.body'], /非官方支持/);
  assert.match(zhDict['cli.consent.body'], /本机登录的 agy 账号/);
  assert.match(enDict['cli.consent.body'], /not officially supported/i);
  assert.match(enDict['cli.consent.body'], /locally signed-in agy account/i);

  function findByAttr(root, attr, val) {
    if (!root || typeof root !== 'object') return null;
    if (typeof root.getAttribute === 'function' && root.getAttribute(attr) === val) return root;
    for (const child of root.children || []) {
      const hit = findByAttr(child, attr, val);
      if (hit) return hit;
    }
    return null;
  }

  let consented = false;
  let holdSignIn = false;
  const settingsUpdates = [];
  const baseNow = 1_700_000_000_000;

  const env = createMountEnv({
    nowMs: baseNow,
    settings: { quotaUsageEnabled: true },
    onBridgePost: (route, payload, now) => {
      if (route === '/cli-consent') {
        if (payload?.action === 'accept') {
          consented = true;
          return {
            ok: true,
            enabled: true,
            consented: true,
            pending: false,
            consentedAt: now,
            snapshot: createSnapshot(now, { source: 'cli', cliConsent: { enabled: true, consented: true, pending: false } })
          };
        }
        if (payload?.action === 'decline') {
          consented = false;
          return {
            ok: true,
            enabled: false,
            consented: false,
            pending: false,
            snapshot: createSnapshot(now, { source: 'rpc' })
          };
        }
        return { ok: true, enabled: true, consented, pending: !consented };
      }
      if (holdSignIn) {
        return createSnapshot(now, {
          source: 'cli',
          pools: [],
          cliStatus: { state: 'sign_in_required', holdPolling: true, message: 'Sign in required' }
        });
      }
      return createSnapshot(now, {
        source: consented ? 'cli' : 'rpc',
        cliConsent: { enabled: true, consented, pending: !consented }
      });
    }
  });
  env.ctx.settings.update = async (patch) => {
    settingsUpdates.push(patch);
  };

  try {
    await renderer.mount(env.ctx, { now: env.getNow, document: env.doc, window: env.win, locale: 'zh-CN' });
    await new Promise((r) => setTimeout(r, 10));

    // 1. Confirmation dialog shown before consent
    const consentCard = findByAttr(env.panelNode, 'data-quota-cli-consent', 'true');
    assert.ok(consentCard, 'Expected confirmation dialog card in popover');
    assert.match(consentCard.textContent, /非官方支持/);
    assert.match(consentCard.textContent, /本机登录的 agy 账号/);

    // 2. Accept switches to CLI source and removes dialog
    const acceptBtn = findByAttr(env.panelNode, 'data-quota-cli-accept', 'true');
    assert.ok(acceptBtn);
    acceptBtn.click();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(findByAttr(env.panelNode, 'data-quota-cli-consent', 'true'), null);
    assert.ok(findByAttr(env.panelNode, 'data-quota-source', 'cli'));

    // 3. Sign-in hold stops auto-polling until manual refresh
    holdSignIn = true;
    const snapHold = await env.ctx.bridge.post('/refresh', {});
    env.emitState(snapHold);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(env.getActivePolls().length, 0, 'Auto polling must stop during sign-in hold');
    assert.ok(findByAttr(env.panelNode, 'data-quota-cli-status', 'sign_in_required'));

    // 4. Decline reverts setting and returns to RPC
    consented = false;
    holdSignIn = false;
    env.emitSettings({ quotaUsageEnabled: false });
    await new Promise((r) => setTimeout(r, 15));
    env.emitSettings({ quotaUsageEnabled: true });
    await new Promise((r) => setTimeout(r, 15));
    const declineBtn = findByAttr(env.panelNode, 'data-quota-cli-decline', 'true');
    assert.ok(declineBtn);
    declineBtn.click();
    await new Promise((r) => setTimeout(r, 15));
    assert.deepEqual(settingsUpdates, [{ quotaUsageEnabled: false }]);
    assert.equal(findByAttr(env.panelNode, 'data-quota-source', 'cli'), null);
  } finally {
    renderer.dispose();
  }
});
