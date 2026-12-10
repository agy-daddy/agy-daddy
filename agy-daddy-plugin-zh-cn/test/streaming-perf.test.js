'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const HOST_ROOT = process.env.AGY_DADDY_HOST_DIR
  ? path.resolve(process.env.AGY_DADDY_HOST_DIR)
  : path.resolve(PLUGIN_ROOT, '..', 'agy-daddy-host');

const { createMockDocument, createMockElement } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
const { mount, dispose, createDomTranslator } = require('../src/renderer');

function createMinimalCtx(doc, initialSettings = {}) {
  let settings = { lang: 'zh', ...initialSettings };
  return {
    settings: {
      get: () => ({ ...settings }),
      onChange: () => () => {}
    },
    events: {
      on: () => () => {}
    },
    anchors: {
      query: () => doc.body,
      observe: () => () => {}
    },
    state: {
      set: async () => {}
    },
    commands: {
      execute: async () => ({})
    }
  };
}

test('P0-5 zh-cn: streaming mutations inside agent-response/user-message are skipped, thinking triggers still translate, and >60 mutations never scan full document.body', async () => {
  const doc = createMockDocument([]);
  const observers = [];
  const origMO = globalThis.MutationObserver;

  class SpyMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.connected = false;
      observers.push(this);
    }
    observe() { this.connected = true; }
    disconnect() { this.connected = false; }
    takeRecords() { return []; }
    emit(records) { if (this.connected) this.cb(records); }
  }

  globalThis.MutationObserver = SpyMutationObserver;
  try {
    const ctx = createMinimalCtx(doc, { lang: 'zh', thinkingTranslationMode: 'off' });
    await mount(ctx);
    assert.ok(observers.length >= 1, 'zh-cn must attach DOM MutationObserver');
    const domObs = observers[observers.length - 1];

    // Add an unmutated canary directly on document.body WITHOUT emitting a mutation for it.
    // If flushPendingMutations ever falls back to full document.body scan, this canary will get translated!
    const canaryBtn = createMockElement('button', doc);
    canaryBtn.textContent = 'New Chat';
    canaryBtn.isConnected = true;
    doc.body.appendChild(canaryBtn);

    // 1) Simulate 80 streaming token nodes strictly inside [data-testid="agent-response"] and [data-testid="user-message"]
    const agentResp = createMockElement('div', doc);
    agentResp.setAttribute('data-testid', 'agent-response');
    agentResp.isConnected = true;
    doc.body.appendChild(agentResp);

    const userMsg = createMockElement('div', doc);
    userMsg.setAttribute('data-testid', 'user-message');
    userMsg.isConnected = true;
    doc.body.appendChild(userMsg);

    const streamRecords = [];
    const streamNodes = [];
    for (let i = 0; i < 65; i++) {
      const p = createMockElement('p', doc);
      p.textContent = 'Settings';
      p.isConnected = true;
      agentResp.appendChild(p);
      streamNodes.push(p);
      streamRecords.push({ type: 'childList', target: agentResp, addedNodes: [p] });
    }
    for (let i = 0; i < 15; i++) {
      const p = createMockElement('p', doc);
      p.textContent = 'Settings';
      p.isConnected = true;
      userMsg.appendChild(p);
      streamNodes.push(p);
      streamRecords.push({ type: 'childList', target: userMsg, addedNodes: [p] });
    }

    domObs.emit(streamRecords);
    await new Promise((r) => setTimeout(r, 50));

    assert.equal(canaryBtn.textContent, 'New Chat', 'Streaming chat mutations must never trigger a full document.body scan');
    assert.equal(streamNodes[0].textContent, 'Settings', 'Prose inside agent-response must be skipped by enqueueMutationNode');
    assert.equal(streamNodes[70].textContent, 'Settings', 'Prose inside user-message must be skipped by enqueueMutationNode');

    // 2) Thinking trigger inside agent-response MUST still be translated
    const thinkingTrigger = createMockElement('button', doc);
    thinkingTrigger.setAttribute('data-testid', 'thinking-collapsible-trigger');
    thinkingTrigger.textContent = 'Thought for 5s';
    thinkingTrigger.isConnected = true;
    agentResp.appendChild(thinkingTrigger);
    domObs.emit([{ type: 'childList', target: agentResp, addedNodes: [thinkingTrigger] }]);
    await new Promise((r) => setTimeout(r, 40));

    assert.equal(thinkingTrigger.textContent, '已思考 5 秒', 'Thinking trigger inside agent-response must still translate');
    assert.equal(canaryBtn.textContent, 'New Chat', 'Thinking trigger mutation must remain scoped and not rescan document.body');

    // 3) >60 non-chat mutation roots (e.g. 85 sibling UI items) must be processed in bounded batches without scanning document.body
    const uiNodes = [];
    const uiRecords = [];
    for (let i = 0; i < 85; i++) {
      const span = createMockElement('span', doc);
      span.textContent = 'Settings';
      span.isConnected = true;
      doc.body.appendChild(span);
      uiNodes.push(span);
      uiRecords.push({ type: 'childList', target: doc.body, addedNodes: [span] });
    }
    domObs.emit(uiRecords);

    // After first 16ms flush tick (before 32ms yield tick), at most 40 roots should be processed
    await new Promise((r) => setTimeout(r, 24));
    const translatedAfterFirstTick = uiNodes.filter((n) => n.textContent !== 'Settings').length;
    assert.ok(translatedAfterFirstTick > 0 && translatedAfterFirstTick <= 40,
      `Expected bounded first batch (1..40), got ${translatedAfterFirstTick}`);
    assert.equal(canaryBtn.textContent, 'New Chat', '>60 non-chat mutations must NOT fall back to full document.body scan');

    // After subsequent yield ticks, all 85 mutated UI nodes finish translating while canary remains untouched
    await new Promise((r) => setTimeout(r, 140));
    const translatedAfterAllTicks = uiNodes.filter((n) => n.textContent !== 'Settings').length;
    assert.equal(translatedAfterAllTicks, 85, 'All 85 yielded mutation roots must eventually be translated');
    assert.equal(canaryBtn.textContent, 'New Chat', 'document.body must never be rescanned after bounded batching finishes');
  } finally {
    dispose();
    globalThis.MutationObserver = origMO;
  }
});

test('P0-5 zh-cn: createDomTranslator caches customRules and updates cleanly when customRules change', () => {
  const doc = createMockDocument([]);
  const el = createMockElement('span', doc);
  el.textContent = 'Turbo';
  doc.body.appendChild(el);

  const translator = createDomTranslator({ doc });
  let readsV1 = 0;
  const rulesV1 = new Proxy([['Turbo', '极速模式']], {
    get(target, prop, receiver) {
      if (prop === '0') readsV1++;
      return Reflect.get(target, prop, receiver);
    }
  });

  translator.applyTranslations({ lang: 'zh', customRules: rulesV1 }, el);
  assert.equal(el.textContent, '极速模式');
  assert.equal(readsV1, 1, 'First applyTranslations should parse customRules once');

  // Re-applying with same reference must hit cache without re-reading customRules entries
  translator.applyTranslations({ lang: 'zh', customRules: rulesV1 }, el);
  assert.equal(el.textContent, '极速模式');
  assert.equal(readsV1, 1, 'Repeated applyTranslations with same customRules must hit cache');

  // Updating rules reference invalidates cache and updates translation
  const rulesV2 = [['Turbo', '超频模式']];
  translator.applyTranslations({ lang: 'zh', customRules: rulesV2 }, el);
  assert.equal(el.textContent, '超频模式');
});

test('P3 zh-cn: full-DOM sync skips agent-response/user-message prose, code, and editable content while preserving thinking triggers and restoreAll()', () => {
  const doc = createMockDocument([]);
  const translator = createDomTranslator({ doc });

  const uiBtn = createMockElement('button', doc);
  uiBtn.textContent = 'Settings';
  uiBtn.setAttribute('aria-label', 'New Chat');
  doc.body.appendChild(uiBtn);

  const agentResp = createMockElement('div', doc);
  agentResp.setAttribute('data-testid', 'agent-response');
  const proseP = createMockElement('p', doc);
  proseP.textContent = 'discard';
  const thinkingBtn = createMockElement('button', doc);
  thinkingBtn.setAttribute('data-testid', 'thinking-collapsible-trigger');
  thinkingBtn.textContent = 'Thought for 3s';
  agentResp.appendChild(proseP);
  agentResp.appendChild(thinkingBtn);
  doc.body.appendChild(agentResp);

  const userMsg = createMockElement('div', doc);
  userMsg.setAttribute('data-testid', 'user-message');
  const userP = createMockElement('p', doc);
  userP.textContent = 'Settings';
  userMsg.appendChild(userP);
  doc.body.appendChild(userMsg);

  const preEl = createMockElement('pre', doc);
  const codeEl = createMockElement('code', doc);
  codeEl.textContent = 'Settings';
  preEl.appendChild(codeEl);
  doc.body.appendChild(preEl);

  const editable = createMockElement('div', doc);
  editable.setAttribute('contenteditable', 'true');
  editable.setAttribute('aria-placeholder', 'Ask anything');
  const editableChild = createMockElement('p', doc);
  editableChild.textContent = 'Settings';
  editable.appendChild(editableChild);
  doc.body.appendChild(editable);

  translator.applyTranslations({ lang: 'zh', translateThinking: true });

  assert.equal(uiBtn.textContent, '设置');
  assert.equal(uiBtn.getAttribute('aria-label'), '新建对话');
  assert.equal(thinkingBtn.textContent, '已思考 3 秒', 'Thinking trigger inside agent-response must still translate');
  assert.equal(proseP.textContent, 'discard', 'AI response prose must be skipped during full-DOM scan');
  assert.equal(userP.textContent, 'Settings', 'User message prose must be skipped during full-DOM scan');
  assert.equal(codeEl.textContent, 'Settings', 'Code blocks must be skipped');
  assert.equal(editable.getAttribute('aria-placeholder'), '尽管提问', 'Editable placeholder attr still translates');
  assert.equal(editableChild.textContent, 'Settings', 'Editable inner text must be skipped');

  translator.restoreAll();
  assert.equal(uiBtn.textContent, 'Settings');
  assert.equal(uiBtn.getAttribute('aria-label'), 'New Chat');
  assert.equal(editable.getAttribute('aria-placeholder'), 'Ask anything');
});

test('P3 zh-cn: RAF frame node budget caps nodes per frame and does not observe characterData', async () => {
  const doc = createMockDocument([]);
  const observers = [];
  const origMO = globalThis.MutationObserver;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;

  class SpyMO {
    constructor(cb) {
      this.cb = cb;
      this.connected = false;
      this.observed = [];
      observers.push(this);
    }
    observe(target, opts) {
      this.connected = true;
      this.observed.push({ target, opts });
    }
    disconnect() { this.connected = false; }
    takeRecords() { return []; }
    emit(records) { if (this.connected) this.cb(records); }
  }

  const rafQueue = [];
  globalThis.MutationObserver = SpyMO;
  globalThis.requestAnimationFrame = (fn) => {
    rafQueue.push(fn);
    return rafQueue.length;
  };
  globalThis.cancelAnimationFrame = () => {};

  try {
    const ctx = createMinimalCtx(doc, { lang: 'zh', thinkingTranslationMode: 'off' });
    await mount(ctx, { frameNodeBudget: 5 });

    const domObs = observers.find((o) => o.observed.some((r) => r.opts?.childList));
    assert.ok(domObs);
    assert.equal(domObs.observed[0].opts.characterData, undefined, 'Must not observe characterData');

    const spans = [];
    const records = [];
    for (let i = 0; i < 12; i++) {
      const s = createMockElement('span', doc);
      s.textContent = 'Settings';
      s.isConnected = true;
      doc.body.appendChild(s);
      spans.push(s);
      records.push({ type: 'childList', target: doc.body, addedNodes: [s] });
    }

    domObs.emit(records);
    assert.equal(rafQueue.length, 1, 'Should schedule first RAF tick');

    // Frame 1 with budget=5 should translate exactly 5 nodes and schedule Frame 2
    rafQueue.shift()();
    const afterFrame1 = spans.filter((s) => s.textContent === '设置').length;
    assert.equal(afterFrame1, 5, `Expected 5 nodes translated in Frame 1, got ${afterFrame1}`);
    assert.equal(rafQueue.length, 1, 'Should schedule next RAF tick for remaining nodes');

    // Frame 2 translates next 5 nodes (total 10)
    rafQueue.shift()();
    const afterFrame2 = spans.filter((s) => s.textContent === '设置').length;
    assert.equal(afterFrame2, 10, `Expected 10 nodes translated after Frame 2, got ${afterFrame2}`);
    assert.equal(rafQueue.length, 1);

    // Frame 3 finishes remaining 2 nodes
    rafQueue.shift()();
    const afterFrame3 = spans.filter((s) => s.textContent === '设置').length;
    assert.equal(afterFrame3, 12, 'All 12 nodes must finish after Frame 3');
    assert.equal(rafQueue.length, 0, 'No extra RAF once queue is drained');
  } finally {
    dispose();
    globalThis.MutationObserver = origMO;
    if (origRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = origRaf;
    if (origCancelRaf === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = origCancelRaf;
  }
});

test('P3 zh-cn: localized thinking-trigger observer translates in-place Text node updates without whole-page characterData', async () => {
  const doc = createMockDocument([]);
  const observers = [];
  const origMO = globalThis.MutationObserver;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;

  class SpyMO {
    constructor(cb) {
      this.cb = cb;
      this.connected = false;
      this.observed = [];
      observers.push(this);
    }
    observe(target, opts) {
      this.connected = true;
      this.observed.push({ target, opts });
    }
    disconnect() { this.connected = false; }
    takeRecords() { return []; }
    emit(records) { if (this.connected) this.cb(records); }
  }

  const rafQueue = [];
  globalThis.MutationObserver = SpyMO;
  globalThis.requestAnimationFrame = (fn) => {
    rafQueue.push(fn);
    return rafQueue.length;
  };
  globalThis.cancelAnimationFrame = () => {};

  try {
    const agentResp = createMockElement('div', doc);
    agentResp.setAttribute('data-testid', 'agent-response');
    agentResp.isConnected = true;
    const thinkingBtn = createMockElement('button', doc);
    thinkingBtn.setAttribute('data-testid', 'thinking-collapsible-trigger');
    thinkingBtn.isConnected = true;
    const textNode = {
      nodeType: 3,
      nodeValue: 'Thought for 3s',
      parentElement: thinkingBtn,
      parentNode: thinkingBtn,
      isConnected: true
    };
    thinkingBtn.children = [];
    thinkingBtn.childNodes = [textNode];
    agentResp.appendChild(thinkingBtn);
    doc.body.appendChild(agentResp);

    const ctx = createMinimalCtx(doc, { lang: 'zh', thinkingTranslationMode: 'off' });
    await mount(ctx);
    assert.equal(textNode.nodeValue, '已思考 3 秒', 'Initial thinking trigger text must translate on mount');

    const rootObs = observers.find((o) => o.observed.some((r) => r.target === doc.documentElement || r.target === doc.body));
    const triggerObs = observers.find((o) => o.observed.some((r) => r.target === thinkingBtn));
    assert.ok(rootObs, 'Root observer must exist');
    assert.equal(rootObs.observed[0].opts.characterData, undefined, 'Root observer must keep characterData disabled');
    assert.ok(triggerObs, 'Thinking trigger must get a localized characterData observer');
    assert.equal(triggerObs.observed[0].opts.characterData, true);

    // Mutate the existing Text node in place (no childList change)
    textNode.nodeValue = 'Thought for 4s';
    triggerObs.emit([{ type: 'characterData', target: textNode }]);
    assert.equal(rafQueue.length, 1, 'In-place Text update on thinking trigger must schedule flush');
    rafQueue.shift()();
    assert.equal(textNode.nodeValue, '已思考 4 秒', 'Existing thinking trigger Text node updated in place must translate to 已思考 4 秒');
  } finally {
    dispose();
    globalThis.MutationObserver = origMO;
    if (origRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = origRaf;
    if (origCancelRaf === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = origCancelRaf;
  }
});

test('P3 zh-cn: single nested subtree with 20 <pre> protected nodes respects frameNodeBudget=5 before reaching trailing UI spans', async () => {
  const doc = createMockDocument([]);
  const observers = [];
  const origMO = globalThis.MutationObserver;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;

  class SpyMO {
    constructor(cb) {
      this.cb = cb;
      this.connected = false;
      this.observed = [];
      observers.push(this);
    }
    observe(target, opts) {
      this.connected = true;
      this.observed.push({ target, opts });
    }
    disconnect() { this.connected = false; }
    takeRecords() { return []; }
    emit(records) { if (this.connected) this.cb(records); }
  }

  const rafQueue = [];
  globalThis.MutationObserver = SpyMO;
  globalThis.requestAnimationFrame = (fn) => {
    rafQueue.push(fn);
    return rafQueue.length;
  };
  globalThis.cancelAnimationFrame = () => {};

  try {
    const ctx = createMinimalCtx(doc, { lang: 'zh', thinkingTranslationMode: 'off' });
    await mount(ctx, { frameNodeBudget: 5 });

    const rootObs = observers.find((o) => o.observed.some((r) => r.target === doc.documentElement || r.target === doc.body));
    assert.ok(rootObs);

    // Single nested container with 20 <pre> protected nodes followed by 6 translatable <span> UI nodes
    const container = createMockElement('div', doc);
    container.isConnected = true;
    for (let i = 0; i < 20; i++) {
      const pre = createMockElement('pre', doc);
      pre.isConnected = true;
      pre.textContent = `Settings ${i}`;
      container.appendChild(pre);
    }
    const uiSpans = [];
    for (let i = 0; i < 6; i++) {
      const sp = createMockElement('span', doc);
      sp.isConnected = true;
      sp.textContent = 'Settings';
      container.appendChild(sp);
      uiSpans.push(sp);
    }
    doc.body.appendChild(container);

    rootObs.emit([{ type: 'childList', target: doc.body, addedNodes: [container] }]);
    assert.equal(rafQueue.length, 1);

    // Frame 1: budget=5 is consumed by container + first 4 <pre> nodes; NONE of the 6 trailing <span> nodes may translate in Frame 1!
    rafQueue.shift()();
    assert.equal(
      uiSpans.filter((s) => s.textContent === '设置').length,
      0,
      'Frame 1 must stop once 5 nodes (including skipped <pre> nodes) are inspected'
    );
    assert.equal(rafQueue.length, 1, 'Remaining deferred children must schedule follow-up RAF frames');

    // Drain remaining frames (20 <pre> + 6 <span> across budget=5 should take <= 8 frames)
    let ticks = 0;
    while (rafQueue.length > 0 && ticks < 20) {
      rafQueue.shift()();
      ticks++;
    }
    assert.equal(
      uiSpans.filter((s) => s.textContent === '设置').length,
      6,
      'All 6 trailing UI spans must finish translating in subsequent RAF frames'
    );
  } finally {
    dispose();
    globalThis.MutationObserver = origMO;
    if (origRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = origRaf;
    if (origCancelRaf === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = origCancelRaf;
  }
});

test('P3 zh-cn: restoreAll() restores translated Text node moved into agent-response while preserving host-overwritten values', () => {
  const doc = createMockDocument([]);
  const translator = createDomTranslator({ doc });

  const uiSpan = createMockElement('span', doc);
  const movedText = {
    nodeType: 3,
    nodeValue: 'Settings',
    parentElement: uiSpan,
    parentNode: uiSpan,
    isConnected: true,
    getAttribute: () => null
  };
  uiSpan.childNodes.push(movedText);
  doc.body.appendChild(uiSpan);

  const overwrittenSpan = createMockElement('span', doc);
  const hostChangedText = {
    nodeType: 3,
    nodeValue: 'New Chat',
    parentElement: overwrittenSpan,
    parentNode: overwrittenSpan,
    isConnected: true,
    getAttribute: () => null
  };
  overwrittenSpan.childNodes.push(hostChangedText);
  doc.body.appendChild(overwrittenSpan);

  translator.applyTranslations({ lang: 'zh' });
  assert.equal(movedText.nodeValue, '设置');
  assert.equal(hostChangedText.nodeValue, '新建对话');

  // Move translated Text node inside agent-response
  const agentResp = createMockElement('div', doc);
  agentResp.setAttribute('data-testid', 'agent-response');
  doc.body.appendChild(agentResp);
  uiSpan.childNodes.length = 0;
  movedText.parentElement = agentResp;
  movedText.parentNode = agentResp;
  agentResp.childNodes.push(movedText);

  // Host overwrites the second Text node
  hostChangedText.nodeValue = 'Host Custom Label';

  translator.restoreAll();
  assert.equal(movedText.nodeValue, 'Settings', 'Text node moved into agent-response must still be restored from rewrite record');
  assert.equal(hostChangedText.nodeValue, 'Host Custom Label', 'Host-overwritten Text node must NOT be clobbered on restoreAll()');
});

test('P3 zh-cn: 8-frame normal prose streaming triggers 0 document.querySelectorAll calls and nested thinking trigger attaches incrementally', async () => {
  const doc = createMockDocument([]);
  const observers = [];
  const origMO = globalThis.MutationObserver;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;

  class SpyMO {
    constructor(cb) {
      this.cb = cb;
      this.connected = false;
      this.observed = [];
      observers.push(this);
    }
    observe(target, opts) {
      this.connected = true;
      this.observed.push({ target, opts });
    }
    disconnect() { this.connected = false; }
    takeRecords() { return []; }
    emit(records) { if (this.connected) this.cb(records); }
  }

  const rafQueue = [];
  globalThis.MutationObserver = SpyMO;
  globalThis.requestAnimationFrame = (fn) => {
    rafQueue.push(fn);
    return rafQueue.length;
  };
  globalThis.cancelAnimationFrame = () => {};

  try {
    const ctx = createMinimalCtx(doc, { lang: 'zh', thinkingTranslationMode: 'off' });
    await mount(ctx);

    const rootObs = observers.find((o) => o.observed.some((r) => r.target === doc.documentElement || r.target === doc.body));
    assert.ok(rootObs);

    let qsaCallsAfterMount = 0;
    const origQsa = doc.querySelectorAll.bind(doc);
    doc.querySelectorAll = (sel) => {
      qsaCallsAfterMount++;
      return origQsa(sel);
    };

    const agentResp = createMockElement('div', doc);
    agentResp.setAttribute('data-testid', 'agent-response');
    agentResp.isConnected = true;
    doc.body.appendChild(agentResp);

    // 8 frames of normal prose <p> streaming mutations
    for (let f = 0; f < 8; f++) {
      const p = createMockElement('p', doc);
      p.isConnected = true;
      p.textContent = `Streaming token chunk ${f}`;
      agentResp.appendChild(p);
      rootObs.emit([{ type: 'childList', target: agentResp, addedNodes: [p], removedNodes: [] }]);
      while (rafQueue.length > 0) rafQueue.shift()();
    }
    assert.equal(qsaCallsAfterMount, 0, '8-frame normal prose streaming must make 0 full-DOM querySelectorAll calls');

    // Append a wrapper <div> containing a thinking trigger inside agent-response: must attach observer & translate without querySelectorAll
    const wrapper = createMockElement('div', doc);
    wrapper.isConnected = true;
    const thinkingBtn = createMockElement('button', doc);
    thinkingBtn.setAttribute('data-testid', 'thinking-collapsible-trigger');
    thinkingBtn.isConnected = true;
    const textNode = {
      nodeType: 3,
      nodeValue: 'Thought for 3s',
      parentElement: thinkingBtn,
      parentNode: thinkingBtn,
      isConnected: true
    };
    thinkingBtn.children = [];
    thinkingBtn.childNodes = [textNode];
    wrapper.appendChild(thinkingBtn);
    agentResp.appendChild(wrapper);

    rootObs.emit([{ type: 'childList', target: agentResp, addedNodes: [wrapper], removedNodes: [] }]);
    while (rafQueue.length > 0) rafQueue.shift()();

    assert.equal(qsaCallsAfterMount, 0, 'Nested thinking trigger discovery must stay incremental with 0 querySelectorAll calls');
    assert.equal(textNode.nodeValue, '已思考 3 秒');

    const triggerObs = observers.find((o) => o.observed.some((r) => r.target === thinkingBtn));
    assert.ok(triggerObs, 'Incrementally discovered nested thinking trigger must get a localized characterData observer');
    textNode.nodeValue = 'Thought for 4s';
    triggerObs.emit([{ type: 'characterData', target: textNode }]);
    while (rafQueue.length > 0) rafQueue.shift()();
    assert.equal(textNode.nodeValue, '已思考 4 秒');
  } finally {
    dispose();
    globalThis.MutationObserver = origMO;
    if (origRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = origRaf;
    if (origCancelRaf === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = origCancelRaf;
  }
});

test('P3 zh-cn: wide subtree uses resumable cursor so lowering nodeBudget bounds first-frame enumeration and completes across frames', async () => {
  function buildLinkedWideContainer(childCount) {
    const doc = createMockDocument([]);
    let enumeratedChildren = 0;
    const rawChildren = [];
    const container = {
      nodeType: 1,
      tagName: 'DIV',
      nodeName: 'DIV',
      isConnected: true,
      parentNode: doc.body,
      parentElement: doc.body,
      nextSibling: null,
      nextElementSibling: null,
      getAttribute: () => null,
      get firstChild() {
        const first = rawChildren[0] || null;
        if (first) enumeratedChildren++;
        return first;
      },
      get firstElementChild() {
        const first = rawChildren[0] || null;
        if (first) enumeratedChildren++;
        return first;
      },
      get childNodes() {
        throw new Error('collectLeafAndTextTargets must not eagerly read childNodes when firstChild cursor exists');
      },
      get children() {
        throw new Error('collectLeafAndTextTargets must not eagerly read children when firstElementChild cursor exists');
      }
    };
    for (let i = 0; i < childCount; i++) {
      const idx = i;
      const item = {
        nodeType: 1,
        tagName: 'SPAN',
        nodeName: 'SPAN',
        isConnected: true,
        parentNode: container,
        parentElement: container,
        firstChild: null,
        firstElementChild: null,
        nextSibling: null,
        nextElementSibling: null,
        textContent: 'Settings',
        getAttribute: () => null,
        setAttribute: () => {},
        removeAttribute: () => {}
      };
      Object.defineProperty(item, 'nextSibling', {
        enumerable: true,
        get() {
          const next = rawChildren[idx + 1] || null;
          if (next) enumeratedChildren++;
          return next;
        }
      });
      Object.defineProperty(item, 'nextElementSibling', {
        enumerable: true,
        get() {
          const next = rawChildren[idx + 1] || null;
          if (next) enumeratedChildren++;
          return next;
        }
      });
      rawChildren.push(item);
    }
    return {
      doc,
      container,
      rawChildren,
      getEnumeratedCount: () => enumeratedChildren,
      resetEnumeratedCount: () => { enumeratedChildren = 0; }
    };
  }

  // 1) Compare nodeBudget=20 vs nodeBudget=5 on a 10,000-child container
  const wide20 = buildLinkedWideContainer(10000);
  const tr20 = createDomTranslator({ doc: wide20.doc });
  const res20 = { visitedNodes: 0, deferredNodes: [], count: 0 };
  tr20.applyTranslations({ lang: 'zh', nodeBudget: 20, _budgetResult: res20 }, wide20.container);
  const enum20 = wide20.getEnumeratedCount();
  assert.equal(res20.visitedNodes, 20);
  assert.equal(res20.deferredNodes.length, 1, 'Suspended wide subtree must queue only the container cursor, not 9980 siblings');
  assert.ok(enum20 <= 25, `Expected <= 25 child cursor steps for budget=20, got ${enum20}`);

  const wide5 = buildLinkedWideContainer(10000);
  const tr5 = createDomTranslator({ doc: wide5.doc });
  const res5 = { visitedNodes: 0, deferredNodes: [], count: 0 };
  tr5.applyTranslations({ lang: 'zh', nodeBudget: 5, _budgetResult: res5 }, wide5.container);
  const enum5 = wide5.getEnumeratedCount();
  assert.equal(res5.visitedNodes, 5);
  assert.equal(res5.deferredNodes.length, 1, 'Suspended wide subtree must queue 1 cursor entry for budget=5');
  assert.ok(enum5 <= 8, `Expected <= 8 child cursor steps for budget=5, got ${enum5}`);
  assert.ok(enum5 < enum20, `Lowering budget (20 -> 5) must reduce enumerated nodes (${enum5} < ${enum20})`);

  // 2) Resume across subsequent frames and verify every child translates exactly once
  const wideResume = buildLinkedWideContainer(45);
  const trResume = createDomTranslator({ doc: wideResume.doc });
  let target = wideResume.container;
  let frames = 0;
  while (target && frames < 20) {
    frames++;
    const stepRes = { visitedNodes: 0, deferredNodes: [], count: 0 };
    trResume.applyTranslations({ lang: 'zh', nodeBudget: 5, _budgetResult: stepRes }, target);
    target = stepRes.deferredNodes[0] || null;
  }
  assert.equal(target, null, 'All 45 wide children must finish within 20 budget=5 frames');
  assert.equal(
    wideResume.rawChildren.filter((c) => c.textContent === '设置').length,
    45,
    'Resumed cursor traversal must translate all 45 wide children without missing or re-starting from index 0'
  );

  // 3) End-to-end mount + flushPendingMutations with frameNodeBudget=5 on a linked wide container
  const wideMount = buildLinkedWideContainer(30);
  const observers = [];
  const origMO = globalThis.MutationObserver;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;
  class SpyMO {
    constructor(cb) { this.cb = cb; this.connected = false; this.observed = []; observers.push(this); }
    observe(target, opts) { this.connected = true; this.observed.push({ target, opts }); }
    disconnect() { this.connected = false; }
    takeRecords() { return []; }
    emit(records) { if (this.connected) this.cb(records); }
  }
  const rafQueue = [];
  globalThis.MutationObserver = SpyMO;
  globalThis.requestAnimationFrame = (fn) => { rafQueue.push(fn); return rafQueue.length; };
  globalThis.cancelAnimationFrame = () => {};
  try {
    const ctx = createMinimalCtx(wideMount.doc, { lang: 'zh', thinkingTranslationMode: 'off' });
    await mount(ctx, { frameNodeBudget: 5 });
    const rootObs = observers.find((o) => o.observed.some((r) => r.target === wideMount.doc.documentElement || r.target === wideMount.doc.body));
    assert.ok(rootObs);
    wideMount.doc.body.appendChild(wideMount.container);
    wideMount.resetEnumeratedCount();
    rootObs.emit([{ type: 'childList', target: wideMount.doc.body, addedNodes: [wideMount.container] }]);
    assert.equal(rafQueue.length, 1);
    rafQueue.shift()();
    assert.ok(wideMount.getEnumeratedCount() <= 8, `Frame 1 flushPendingMutations must enumerate <= 8 linked children, got ${wideMount.getEnumeratedCount()}`);
    assert.equal(wideMount.rawChildren.filter((c) => c.textContent === '设置').length, 4, 'Frame 1 (budget=5) translates container + first 4 children');
    let ticks = 0;
    while (rafQueue.length > 0 && ticks < 15) {
      rafQueue.shift()();
      ticks++;
    }
    assert.equal(wideMount.rawChildren.filter((c) => c.textContent === '设置').length, 30, 'All 30 children finish across continuation RAF ticks');
  } finally {
    dispose();
    globalThis.MutationObserver = origMO;
    if (origRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = origRaf;
    if (origCancelRaf === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = origCancelRaf;
  }
});

test('AGYD-153 zh-cn: data-agy-shared-dom-signal=1 eliminates childList MutationObserver, handles host:dom-mutated@1 roots, and cleans up on dispose', async () => {
  const doc = createMockDocument([]);
  doc.documentElement.setAttribute('data-agy-shared-dom-signal', '1');
  const observers = [];
  const origMO = globalThis.MutationObserver;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;
  const rafQueue = [];

  class SpyMO {
    constructor(cb) {
      this.cb = cb;
      this.observed = [];
      this.disconnected = false;
      this.callbackCount = 0;
      observers.push(this);
    }
    observe(target, opts) {
      this.observed.push({ target, opts });
    }
    disconnect() {
      this.disconnected = true;
    }
    takeRecords() { return []; }
    emit(records) {
      if (!this.disconnected) {
        this.callbackCount++;
        this.cb(records);
      }
    }
  }

  globalThis.MutationObserver = SpyMO;
  globalThis.requestAnimationFrame = (fn) => { rafQueue.push(fn); return rafQueue.length; };
  globalThis.cancelAnimationFrame = () => {};

  const domListeners = new Set();
  let unsubscribed = false;
  try {
    const baseCtx = createMinimalCtx(doc, { lang: 'zh', thinkingTranslationMode: 'off' });
    const ctx = {
      ...baseCtx,
      events: {
        on: (topic, fn) => {
          if (topic === 'host:dom-mutated@1') domListeners.add(fn);
          return () => {
            domListeners.delete(fn);
            if (topic === 'host:dom-mutated@1') unsubscribed = true;
          };
        }
      }
    };

    await mount(ctx);

    const childListObservers = observers.filter((o) => o.observed.some((r) => r.opts?.childList === true));
    assert.equal(childListObservers.length, 0, 'With data-agy-shared-dom-signal=1, zh-cn must create 0 childList MutationObservers');
    const attrObs = observers.find((o) => o.observed.some((r) => r.opts?.attributes === true && r.opts?.childList === false));
    assert.ok(attrObs, 'zh-cn retains attributes-only observer with childList: false');
    assert.equal(domListeners.size, 1, 'zh-cn must subscribe to host:dom-mutated@1');

    // Simulate incremental dialog added via host:dom-mutated@1
    const panel = createMockElement('div', doc);
    panel.id = 'test-shared-panel';
    panel.isConnected = true;
    const btn = createMockElement('button', doc);
    btn.textContent = 'New Chat';
    btn.isConnected = true;
    panel.appendChild(btn);
    doc.body.appendChild(panel);

    for (const fn of domListeners) {
      fn({ structural: true, chat: false, roots: [{ kind: 'structural', selector: '#test-shared-panel' }] });
    }
    while (rafQueue.length > 0) rafQueue.shift()();

    assert.equal(btn.textContent, '新建对话', 'host:dom-mutated@1 root selector must trigger incremental translation');
    assert.equal(attrObs.callbackCount, 0, 'Streaming/structural childList events must cause 0 callbacks on attributes-only observer');

    dispose();
    assert.equal(unsubscribed, true, 'dispose() must unsubscribe host:dom-mutated@1');
    assert.equal(domListeners.size, 0);
    assert.equal(observers.every((o) => o.disconnected), true, 'All zh-cn observers must disconnect on dispose()');
  } finally {
    dispose();
    globalThis.MutationObserver = origMO;
    if (origRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = origRaf;
    if (origCancelRaf === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = origCancelRaf;
  }
});

test('AGYD-153 zh-cn: host:dom-mutated@1 always processes carried roots and handles chat-only/structural overflow without full-body scan on chat-only events', async () => {
  const doc = createMockDocument([]);
  doc.documentElement.setAttribute('data-agy-shared-dom-signal', '1');
  const origMO = globalThis.MutationObserver;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;
  const rafQueue = [];

  class SpyMO {
    constructor(cb) { this.cb = cb; this.disconnected = false; }
    observe() {}
    disconnect() { this.disconnected = true; }
    takeRecords() { return []; }
  }

  globalThis.MutationObserver = SpyMO;
  globalThis.requestAnimationFrame = (fn) => { rafQueue.push(fn); return rafQueue.length; };
  globalThis.cancelAnimationFrame = () => {};

  const domListeners = new Set();
  const emitDomMutated = (payload) => {
    for (const fn of domListeners) fn(payload);
    while (rafQueue.length > 0) rafQueue.shift()();
  };

  try {
    const baseCtx = createMinimalCtx(doc, { lang: 'zh', thinkingTranslationMode: 'off' });
    const ctx = {
      ...baseCtx,
      events: {
        on: (topic, fn) => {
          if (topic === 'host:dom-mutated@1') domListeners.add(fn);
          return () => { domListeners.delete(fn); };
        }
      }
    };

    await mount(ctx);
    assert.equal(domListeners.size, 1);

    // Unmutated canary outside chat: chat-only events must NEVER scan full document.body
    const canaryBtn = createMockElement('button', doc);
    canaryBtn.textContent = 'New Chat';
    canaryBtn.isConnected = true;
    doc.body.appendChild(canaryBtn);

    const agentResp = createMockElement('div', doc);
    agentResp.setAttribute('data-testid', 'agent-response');
    agentResp.isConnected = true;
    doc.body.appendChild(agentResp);

    const proseNodes = [];
    for (let i = 0; i < 16; i++) {
      const p = createMockElement('p', doc);
      p.id = `chat-prose-${i}`;
      p.textContent = 'Settings';
      p.isConnected = true;
      agentResp.appendChild(p);
      proseNodes.push(p);
    }

    // 1) Chat-only overflow where thinking trigger is carried in roots alongside rootsTruncated: true
    const thinkingBtn1 = createMockElement('button', doc);
    thinkingBtn1.id = 'thinking-trigger-1';
    thinkingBtn1.setAttribute('data-testid', 'thinking-collapsible-trigger');
    thinkingBtn1.textContent = 'Thought for 5s';
    thinkingBtn1.isConnected = true;
    agentResp.appendChild(thinkingBtn1);

    emitDomMutated({
      structural: false,
      chat: true,
      roots: [
        ...proseNodes.slice(0, 15).map((p) => ({ kind: 'chat', selector: `#${p.id}` })),
        { kind: 'chat', selector: '#thinking-trigger-1' }
      ],
      rootsTruncated: true
    });

    assert.equal(thinkingBtn1.textContent, '已思考 5 秒', 'Carried chat thinking root must translate even when rootsTruncated=true');
    assert.equal(canaryBtn.textContent, 'New Chat', 'Chat-only overflow must not trigger full document.body scan');
    assert.equal(proseNodes[0].textContent, 'Settings', 'Chat prose inside agent-response must remain untranslated');

    // 2) Chat-only overflow where new thinking trigger was omitted beyond 16 roots (no covering root provided)
    const thinkingBtn2 = createMockElement('button', doc);
    thinkingBtn2.id = 'thinking-trigger-2';
    thinkingBtn2.setAttribute('data-testid', 'thinking-collapsible-trigger');
    thinkingBtn2.textContent = 'Thought for 8s';
    thinkingBtn2.isConnected = true;
    agentResp.appendChild(thinkingBtn2);

    emitDomMutated({
      structural: false,
      chat: true,
      roots: proseNodes.map((p) => ({ kind: 'chat', selector: `#${p.id}` })),
      rootsTruncated: true,
      omittedRootsCount: 1,
      overflowKinds: ['chat']
    });

    assert.equal(thinkingBtn2.textContent, '已思考 8 秒', 'Omitted thinking trigger must be translated via chat overflow fallback');
    assert.equal(canaryBtn.textContent, 'New Chat', 'Chat overflow fallback must stay scoped to chat/thinking nodes');
    assert.equal(proseNodes[15].textContent, 'Settings', 'Chat overflow fallback must not translate chat prose');

    // 3) Chat-only overflow whose covering root collapsed to document root ('body' / 'html')
    const agentResp2 = createMockElement('div', doc);
    agentResp2.setAttribute('data-testid', 'agent-response');
    agentResp2.isConnected = true;
    doc.body.appendChild(agentResp2);
    const thinkingBtn3 = createMockElement('button', doc);
    thinkingBtn3.setAttribute('data-testid', 'thinking-collapsible-trigger');
    thinkingBtn3.textContent = 'Thought for 12s';
    thinkingBtn3.isConnected = true;
    agentResp2.appendChild(thinkingBtn3);

    emitDomMutated({
      structural: false,
      chat: true,
      roots: [{ kind: 'chat', selector: 'body', overflow: true, fallback: true }],
      rootsTruncated: true,
      omittedRootsCount: 2,
      overflowKinds: ['chat']
    });

    assert.equal(thinkingBtn3.textContent, '已思考 12 秒', 'Chat covering root collapsed to body must still translate thinking trigger');
    assert.equal(canaryBtn.textContent, 'New Chat', 'Chat covering root collapsed to body must NOT trigger full document.body scan');

    // 4) Mixed structural + chat overflow where only chat overflowed: carried structural root + omitted chat thinking both translate without scanning unrelated body canary
    const scopedUiPanel = createMockElement('div', doc);
    scopedUiPanel.id = 'scoped-ui-panel';
    scopedUiPanel.isConnected = true;
    const scopedUiBtn = createMockElement('button', doc);
    scopedUiBtn.textContent = 'Settings';
    scopedUiBtn.isConnected = true;
    scopedUiPanel.appendChild(scopedUiBtn);
    doc.body.appendChild(scopedUiPanel);

    const thinkingBtn4 = createMockElement('button', doc);
    thinkingBtn4.setAttribute('data-testid', 'thinking-collapsible-trigger');
    thinkingBtn4.textContent = 'Thought for 9s';
    thinkingBtn4.isConnected = true;
    agentResp2.appendChild(thinkingBtn4);

    emitDomMutated({
      structural: true,
      chat: true,
      roots: [
        { kind: 'structural', selector: '#scoped-ui-panel' },
        { kind: 'chat', selector: '[data-testid="agent-response"]', overflow: true, fallback: true }
      ],
      rootsTruncated: true,
      omittedRootsCount: 1,
      overflowKinds: ['chat']
    });

    assert.equal(scopedUiBtn.textContent, '设置', 'Carried structural root must translate when chat overflowed');
    assert.equal(thinkingBtn4.textContent, '已思考 9 秒', 'Chat overflow covering root must translate thinking trigger in mixed event');
    assert.equal(canaryBtn.textContent, 'New Chat', 'Mixed event with chat-only overflowKinds must not force full-body scan');

    // 5) Structural overflow without covering root falls back to structural document scan
    emitDomMutated({
      structural: true,
      chat: false,
      roots: [{ kind: 'structural', selector: '#scoped-ui-panel' }],
      rootsTruncated: true,
      omittedRootsCount: 3,
      overflowKinds: ['structural']
    });

    assert.equal(canaryBtn.textContent, '新建对话', 'Structural overflow without covering root must fall back to body scan');
    assert.equal(proseNodes[0].textContent, 'Settings', 'Structural fallback must still skip chat prose');
  } finally {
    dispose();
    globalThis.MutationObserver = origMO;
    if (origRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = origRaf;
    if (origCancelRaf === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = origCancelRaf;
  }
});
