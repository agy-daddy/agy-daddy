'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const HOST_ROOT = process.env.AGY_DADDY_HOST_DIR
  ? path.resolve(process.env.AGY_DADDY_HOST_DIR)
  : path.resolve(PLUGIN_ROOT, '..', 'agy-daddy-host');

const { createMockElement } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
const { getLanguageDictionary, SUPPORTED_LANGUAGES } = require('../src/dictionary');
const {
  NATIVE_ZH_SENTINELS,
  isNativeChineseProtectedText,
  detectNativeClientI18nState,
  resolveCoexistencePlan,
  isProtectedV242Element,
  isInteractiveChatWidgetNode,
  createDomTranslator,
  mount,
  dispose
} = require('../src/renderer');

function loadOfficialZhMessagesSample() {
  const hostPath = '/tmp/v242-official-zh-CN.json';
  if (fs.existsSync(hostPath)) {
    const raw = JSON.parse(fs.readFileSync(hostPath, 'utf8'));
    const zhEntries = [];
    for (const [id, item] of Object.entries(raw)) {
      const msg = String(item?.message ?? '');
      if (/[\u4e00-\u9fff]/.test(msg)) zhEntries.push({ id, msg });
    }
    return { source: hostPath, totalKeys: Object.keys(raw).length, zhEntries };
  }
  const fallbackSamples = [
    '文件路径面包屑导航',
    '按轮次',
    '此计算机',
    '应用界面的显示语言',
    '刷新方案和配额',
    '正在检查远程控制…',
    '远程控制实例',
    '在“系统设置”中启用该应用，或将其拖入列表中。',
    '智能体：$AGENT_NAME$。请在模型菜单中更改。',
    '已暂停：需要检查更改才能重新启用。',
    '输出：$PRICE$ / 1M token',
    '此操作不可撤销 — 文件路径面包屑导航将同步更新',
    '启用 Jetski default plugins 并保留 Settings 入口'
  ].map((msg, idx) => ({ id: `sample-${idx}`, msg }));
  return { source: 'curated-fallback', totalKeys: fallbackSamples.length, zhEntries: fallbackSamples };
}

function makeTextNode(text) {
  return {
    nodeType: 3,
    nodeValue: text,
    parentElement: null,
    parentNode: null,
    isConnected: true
  };
}

function appendChild(parent, child) {
  if (!parent.childNodes) parent.childNodes = [];
  if (!parent.children) parent.children = [];
  parent.childNodes.push(child);
  if (child.nodeType !== 3) parent.children.push(child);
  child.parentNode = parent;
  child.parentElement = parent;
  return child;
}

function createEl(tag, attrs = {}) {
  const el = createMockElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, v);
  }
  return el;
}

function createMockCtx(initialSettings = {}, rootEl = null) {
  const settingsState = { ...initialSettings };
  const settingsListeners = new Set();
  const eventListeners = new Map();
  const stateMap = new Map();
  return {
    settings: {
      get: () => ({ ...settingsState }),
      onChange: (cb) => {
        settingsListeners.add(cb);
        return () => settingsListeners.delete(cb);
      }
    },
    emitSettingsChange(patch) {
      Object.assign(settingsState, patch);
      for (const cb of settingsListeners) cb({ ...settingsState });
    },
    anchors: {
      query: (name) => (name === 'sidebar.conversationRows' ? rootEl : null),
      observe: () => () => {}
    },
    events: {
      on: (topic, cb) => {
        if (!eventListeners.has(topic)) eventListeners.set(topic, new Set());
        eventListeners.get(topic).add(cb);
        return () => eventListeners.get(topic)?.delete(cb);
      },
      emit: () => {}
    },
    state: {
      set: (k, v) => stateMap.set(k, v),
      get: (k) => stateMap.get(k)
    },
    commands: {
      execute: async (cmdId) => {
        if (cmdId === 'zh-cn.cot-translate') {
          return { result: { ok: true, translatedText: '让我仔细检查分区设置的 DOM 结构。' } };
        }
        return null;
      }
    },
    bridge: {
      post: async () => null
    }
  };
}

test('AGYD-281: zero-false-rewrite regression gate on official v2.42.0 zh-CN entries & collapsed TextNode sentinels', () => {
  const { source, totalKeys, zhEntries } = loadOfficialZhMessagesSample();
  assert.ok(zhEntries.length > 0, 'expected non-empty official zh-CN entries');

  let rewrittenCount = 0;
  for (const { msg } of zhEntries) {
    if (!isNativeChineseProtectedText(msg)) {
      rewrittenCount++;
    }
  }
  assert.equal(rewrittenCount, 0, `expected 0 unguarded official zh entries from ${source} (checked ${zhEntries.length}/${totalKeys})`);

  const root = createEl('div', { id: 'v242-coexist-root' });
  const sentinelNodes = [];
  for (const sentinel of [...NATIVE_ZH_SENTINELS, '文件路径面包屑导航 (Breadcrumb)', '按轮次 · For Turn', '此计算机 · Local']) {
    const span = createEl('span');
    const tn = makeTextNode(sentinel);
    appendChild(span, tn);
    appendChild(root, span);
    sentinelNodes.push({ tn, orig: sentinel });
  }

  const residualSamples = [
    ['Default Plugins', '默认插件'],
    ['Include Jetski default plugins', '包含 Jetski 默认插件'],
    ['Notification badge', '通知角标'],
    ['Sidecar', '侧边伴随面板'],
    ['Paired devices', '已配对设备'],
    ['Extra High', '超高'],
    ['Refresh plan and quota', '刷新方案和配额'],
    ['For Turn', '按轮次'],
    ['Display language', '显示语言'],
    ['Remote Control Instances', '远程控制实例'],
    ['Paused.', '已暂停。']
  ];
  const residualNodes = [];
  for (const [enText, expectedZh] of residualSamples) {
    const span = createEl('span');
    const tn = makeTextNode(enText);
    appendChild(span, tn);
    appendChild(root, span);
    residualNodes.push({ tn, enText, expectedZh });
  }

  const translator = createDomTranslator({ doc: { body: root, documentElement: root } });
  translator.applyTranslations({ lang: 'zh', coexistenceSupplementOnly: true }, root);

  for (const { tn, orig } of sentinelNodes) {
    assert.equal(tn.nodeValue, orig, `official/collapsed Chinese node "${orig}" must not be altered`);
  }
  for (const { tn, enText, expectedZh } of residualNodes) {
    assert.equal(tn.nodeValue, expectedZh, `residual "${enText}" should be supplemented to "${expectedZh}"`);
  }
});

test('AGYD-281: zero-patch native i18n detection and Plan B coexistence state machine (4 scenarios + CoT)', async () => {
  const uncorroborated = detectNativeClientI18nState({
    window: { chrome: { i18n: { getUILanguage: () => 'zh-CN', getMessage: () => 'Settings' } } },
    document: { documentElement: { lang: '' } },
    performance: { getEntriesByType: () => [] },
    hostI18n: null
  });
  assert.equal(uncorroborated.active, false);

  const activeZh = detectNativeClientI18nState({
    window: { chrome: { i18n: { getUILanguage: () => 'zh-CN', getMessage: () => '设置' } } },
    document: { documentElement: { lang: 'zh-CN' } },
    performance: { getEntriesByType: () => [{ name: 'http://127.0.0.1:4400/i18n/zh-CN.json' }] },
    hostI18n: null
  });
  assert.equal(activeZh.active, true);
  assert.equal(activeZh.locale, 'zh-CN');
  assert.equal(activeZh.isZh, true);

  const planZh = resolveCoexistencePlan({ lang: 'zh', overrideNativeI18n: false }, { active: true, locale: 'zh-CN', isZh: true });
  assert.equal(planZh.mode, 'native-zh-supplement');
  assert.equal(planZh.supplementOnly, true);
  assert.equal(planZh.skipUiTranslation, false);
  assert.equal(planZh.keepCot, true);

  const planJa = resolveCoexistencePlan({ lang: 'zh', overrideNativeI18n: false }, { active: true, locale: 'ja', isZh: false });
  assert.equal(planJa.mode, 'native-other-yield');
  assert.equal(planJa.skipUiTranslation, true);
  assert.equal(planJa.keepCot, true);

  const planFallback = resolveCoexistencePlan({ lang: 'zh', overrideNativeI18n: false }, { active: false, locale: null, isZh: false });
  assert.equal(planFallback.mode, 'fallback-full');
  assert.equal(planFallback.supplementOnly, false);
  assert.equal(planFallback.skipUiTranslation, false);
  assert.equal(planFallback.keepCot, true);

  const planOverride = resolveCoexistencePlan({ lang: 'zh', overrideNativeI18n: true }, { active: true, locale: 'ja', isZh: false });
  assert.equal(planOverride.mode, 'override');
  assert.equal(planOverride.supplementOnly, false);
  assert.equal(planOverride.skipUiTranslation, false);
  assert.equal(planOverride.keepCot, true);

  const doc = {
    body: createEl('body'),
    documentElement: createEl('html', { lang: 'zh-CN' }),
    createElement: (tag) => createEl(tag),
    querySelectorAll: (sel) => {
      const results = [];
      const walk = (el) => {
        if (!el || el.nodeType === 3) return;
        const tid = String(el.getAttribute?.('data-testid') || '');
        if (sel.includes('thinking') && (tid.includes('thinking') || tid.includes('thought'))) {
          results.push(el);
        }
        for (const c of (el.children || [])) walk(c);
      };
      walk(doc.body);
      return results;
    }
  };
  doc.body.ownerDocument = doc;
  doc.documentElement.ownerDocument = doc;

  const nativeZhEl = createEl('span');
  const nativeZhTn = makeTextNode('文件路径面包屑导航');
  appendChild(nativeZhEl, nativeZhTn);
  appendChild(doc.body, nativeZhEl);

  const residualEl = createEl('span');
  const residualTn = makeTextNode('Default Plugins');
  appendChild(residualEl, residualTn);
  appendChild(doc.body, residualEl);

  const thinkingPanel = createEl('div', { 'data-testid': 'thinking-content' });
  thinkingPanel.textContent = 'Let me inspect the partitioned settings DOM structure carefully.';
  doc.body.appendChild(thinkingPanel);

  const ctx = createMockCtx({
    lang: 'zh',
    overrideNativeI18n: false,
    thinkingTranslationMode: 'free',
    thinkingTargetLang: 'follow',
    thinkingDisplayMode: 'bilingual'
  }, doc.body);

  let nativeLocaleMock = 'zh-CN';
  const nativeI18nEnv = {
    window: {
      chrome: {
        i18n: {
          getUILanguage: () => nativeLocaleMock,
          getMessage: () => (nativeLocaleMock === 'zh-CN' ? '设置' : '設定')
        }
      }
    },
    document: doc,
    performance: {
      getEntriesByType: () => [{ name: `http://127.0.0.1:4400/i18n/${nativeLocaleMock}.json` }]
    },
    hostI18n: null
  };

  try {
    const mounted = await mount(ctx, { nativeI18nEnv, cotDebounceMs: 10 });
    assert.equal(nativeZhTn.nodeValue, '文件路径面包屑导航');
    assert.equal(residualTn.nodeValue, '默认插件');
    assert.equal(ctx.state.get('state:zh-cn.lang@1')?.coexistenceMode, 'native-zh-supplement');
    assert.ok(mounted.getActiveCotPanelCount() >= 1, 'CoT overlay must stay active in official zh-CN coexistence mode');

    // Switch native locale to ja (non-zh active): UI yields & restores, CoT stays active
    nativeLocaleMock = 'ja';
    doc.documentElement.setAttribute('lang', 'ja');
    ctx.emitSettingsChange({ lang: 'zh', overrideNativeI18n: false });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(residualTn.nodeValue, 'Default Plugins', 'UI should yield to official active Japanese');
    assert.equal(ctx.state.get('state:zh-cn.lang@1')?.coexistenceMode, 'native-other-yield');
    assert.ok(mounted.getActiveCotPanelCount() >= 1, 'CoT overlay must stay active even when yielding UI to official Japanese');

    // Explicit override: forces plugin UI language even when official Japanese is active
    ctx.emitSettingsChange({ overrideNativeI18n: true });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(residualTn.nodeValue, '默认插件', 'explicit overrideNativeI18n=true should apply plugin dictionary');
    assert.equal(ctx.state.get('state:zh-cn.lang@1')?.coexistenceMode, 'override');
  } finally {
    dispose();
  }
});

test('AGYD-281: v2.42.0 chat widgets (automation card & Add to Chat) and rc-pairing-code user content shields', () => {
  const agentResp = createEl('div', { 'data-testid': 'agent-response' });

  const proseP = createEl('p');
  const proseTn = makeTextNode('Default Plugins');
  appendChild(proseP, proseTn);
  appendChild(agentResp, proseP);

  const autoCard = createEl('div', { 'data-testid': 'chat-automation-card-1' });
  const autoLabel = createEl('span');
  const autoTn = makeTextNode('Only Automations');
  appendChild(autoLabel, autoTn);
  appendChild(autoCard, autoLabel);
  appendChild(agentResp, autoCard);

  const pickedEl = createEl('div', { 'data-testid': 'webview-picked-element-1' });
  const addBtn = createEl('button');
  const addTn = makeTextNode('Add to Chat');
  appendChild(addBtn, addTn);
  appendChild(pickedEl, addBtn);

  const selPreview = createEl('span', { 'data-testid': 'webview-picked-element-selector' });
  const selTn = makeTextNode('Settings');
  appendChild(selPreview, selTn);
  appendChild(pickedEl, selPreview);
  appendChild(agentResp, pickedEl);

  const root = createEl('div');
  appendChild(root, agentResp);
  const rcBox = createEl('div', { 'data-testid': 'rc-pairing-code' });
  const rcTn = makeTextNode('Settings');
  appendChild(rcBox, rcTn);
  appendChild(root, rcBox);

  assert.equal(isInteractiveChatWidgetNode(autoCard), true);
  assert.equal(isInteractiveChatWidgetNode(pickedEl), true);
  assert.equal(isProtectedV242Element(rcBox), true);
  assert.equal(isProtectedV242Element(selPreview), true);

  const translator = createDomTranslator({ doc: { body: root, documentElement: root } });
  translator.applyTranslations({ lang: 'zh' }, root);

  assert.equal(proseTn.nodeValue, 'Default Plugins', 'chat prose must stay untouched');
  assert.equal(autoTn.nodeValue, '仅自动化任务', 'chat-automation-card UI label should translate');
  assert.equal(addTn.nodeValue, '添加到对话', 'webview-picked-element action button should translate');
  assert.equal(selTn.nodeValue, 'Settings', 'webview-picked-element-selector must be shielded');
  assert.equal(rcTn.nodeValue, 'Settings', 'rc-pairing-code must be shielded');
});

test('AGYD-281: all 9 dictionaries include new v2.42.0 UI & residual keys', () => {
  const requiredKeys = [
    'Display language',
    'Refresh plan and quota',
    'For Turn',
    'Default Plugins',
    'Notification badge',
    'Sidecar',
    'Paired devices',
    'Remote Control Instances',
    'Paused.'
  ];
  for (const meta of SUPPORTED_LANGUAGES) {
    if (meta.code === 'en') continue;
    const dict = getLanguageDictionary(meta.code);
    for (const k of requiredKeys) {
      assert.ok(dict.exactMap.has(k), `${meta.code} dictionary missing "${k}"`);
      assert.notEqual(dict.exactMap.get(k), k, `${meta.code} dictionary "${k}" should be translated`);
    }
  }
});
