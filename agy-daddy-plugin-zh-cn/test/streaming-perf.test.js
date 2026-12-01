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
