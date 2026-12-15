'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const MONOREPO_ROOT = path.resolve(PLUGIN_ROOT, '..');
const HOST_ROOT = process.env.AGY_DADDY_HOST_DIR
  ? path.resolve(process.env.AGY_DADDY_HOST_DIR)
  : path.resolve(MONOREPO_ROOT, 'agy-daddy-host');

const { createMockDocument } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
const manifest = require('../agy-plugin.json');
const schema = require('../settings.schema.json');
const registry = require(path.join(MONOREPO_ROOT, 'agy-daddy-registry', 'registry.json'));
const renderer = require('../src/renderer');
const nodeModule = require('../src/node');
const quotaEngine = require('../src/quota-engine');
const quotaCycle = require('../src/quota-cycle');
const { createSidebarQuotaCard } = require('../src/sidebar-quota-card');
const { SUPPORTED_LOCALES, normalizeQuotaLocale, t } = require('../src/quota-i18n');

const EXPECTED_LOCALES = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'pt', 'fr', 'ru', 'it'];
const SIMPLIFIED_OR_CJK_ONLY_RE = /[\u4e00-\u9fa5]/;

function extractPlaceholders(str) {
  return Array.from(String(str || '').matchAll(/\{([a-zA-Z0-9_]+)\}/g))
    .map((m) => m[1])
    .sort();
}

function collectText(node) {
  if (!node) return '';
  const parts = [];
  if (node.textContent && (!node.children || node.children.length === 0)) {
    parts.push(String(node.textContent));
  }
  for (const child of node.children || []) {
    parts.push(collectText(child));
  }
  return parts.join(' ').trim();
}

function assertHasAll10Locales(obj, label) {
  assert.ok(obj && typeof obj === 'object', `${label} must be an object`);
  for (const loc of EXPECTED_LOCALES) {
    assert.equal(typeof obj[loc], 'string', `${label}.${loc} must be a string`);
    assert.ok(obj[loc].trim().length > 0, `${label}.${loc} must not be empty`);
  }
}

test('plugin-quota locales cover all 10 languages with 100% key parity, non-empty values, and matching placeholders', () => {
  assert.deepEqual([...SUPPORTED_LOCALES].sort(), [...EXPECTED_LOCALES].sort());
  const zhCN = require('../locales/zh-CN.json');
  const baseKeys = Object.keys(zhCN).sort();
  assert.ok(baseKeys.length > 0);

  for (const loc of EXPECTED_LOCALES) {
    const filePath = path.join(PLUGIN_ROOT, 'locales', `${loc}.json`);
    assert.ok(fs.existsSync(filePath), `Missing locales/${loc}.json`);
    const dict = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    assert.deepEqual(Object.keys(dict).sort(), baseKeys, `Key parity mismatch in ${loc}.json`);
    for (const key of baseKeys) {
      assert.equal(typeof dict[key], 'string', `${loc}.${key} must be string`);
      assert.ok(dict[key].trim().length > 0, `${loc}.${key} must not be empty`);
      assert.deepEqual(
        extractPlaceholders(dict[key]),
        extractPlaceholders(zhCN[key]),
        `Placeholder mismatch for ${loc}.${key}`
      );
    }
  }
});

test('plugin-quota agy-plugin.json, registry.json, and settings.schema.json cover all 10 languages', () => {
  assertHasAll10Locales(manifest.displayName, 'agy-plugin.json displayName');
  assertHasAll10Locales(manifest.description, 'agy-plugin.json description');

  const regEntry = (registry.plugins || []).find((p) => p.id === 'agy-daddy.quota');
  assert.ok(regEntry, 'agy-daddy.quota must exist in registry.json');
  assertHasAll10Locales(regEntry.displayName, 'registry.json agy-daddy.quota.displayName');
  assertHasAll10Locales(regEntry.description, 'registry.json agy-daddy.quota.description');

  assertHasAll10Locales(schema.title, 'settings.schema.json title');
  for (const field of schema.fields || []) {
    if (field.group) assertHasAll10Locales(field.group, `${field.key}.group`);
    if (field.label) assertHasAll10Locales(field.label, `${field.key}.label`);
    if (field.description) assertHasAll10Locales(field.description, `${field.key}.description`);
    if (field.unit && typeof field.unit === 'object') assertHasAll10Locales(field.unit, `${field.key}.unit`);
    for (const opt of field.options || []) {
      if (opt.label && typeof opt.label === 'object') {
        assertHasAll10Locales(opt.label, `${field.key}.options.${opt.value}`);
      }
    }
    if (field.itemEditor) {
      for (const item of field.itemEditor.targets || []) {
        assertHasAll10Locales(item.label, `${field.key}.itemEditor.targets.${item.value}`);
      }
      for (const item of field.itemEditor.metrics || []) {
        assertHasAll10Locales(item.label, `${field.key}.itemEditor.metrics.${item.value}`);
      }
      for (const item of field.itemEditor.colors || []) {
        assertHasAll10Locales(item.label, `${field.key}.itemEditor.colors.${item.value}`);
      }
    }
  }
});

test('normalizeQuotaLocale and fallback chain align with host-i18n.js', () => {
  assert.equal(normalizeQuotaLocale('zh-TW'), 'zh-TW');
  assert.equal(normalizeQuotaLocale('zh-HK'), 'zh-TW');
  assert.equal(normalizeQuotaLocale('zh_Hant_TW'), 'zh-TW');
  assert.equal(normalizeQuotaLocale('zh-CN'), 'zh-CN');
  assert.equal(normalizeQuotaLocale('zh-Hans'), 'zh-CN');
  assert.equal(normalizeQuotaLocale('en-US'), 'en');
  assert.equal(normalizeQuotaLocale('ja-JP'), 'ja');
  assert.equal(normalizeQuotaLocale('ko-KR'), 'ko');
  assert.equal(normalizeQuotaLocale('es-ES'), 'es');
  assert.equal(normalizeQuotaLocale('pt-BR'), 'pt');
  assert.equal(normalizeQuotaLocale('fr-FR'), 'fr');
  assert.equal(normalizeQuotaLocale('ru-RU'), 'ru');
  assert.equal(normalizeQuotaLocale('it-IT'), 'it');
  assert.equal(normalizeQuotaLocale('xx-YY', 'en'), 'en');
  assert.equal(t('ja', 'panel.title'), 'クォータモニター');
  assert.equal(t('zh-TW', 'panel.title'), '額度監控');
});

test('quota-engine and quota-cycle emit zero Simplified Chinese in en, ja, and other non-zh-CN locales', () => {
  const nowMs = Date.UTC(2026, 0, 1, 0, 0, 0);
  const reset5h = new Date(nowMs + 2 * 3600 * 1000 + 15 * 60 * 1000).toISOString();
  const resetWk = new Date(nowMs + 3 * 86400 * 1000 + 4 * 3600 * 1000).toISOString();

  const rawInput = {
    nowMs,
    quotaSummaryRes: {
      groups: [
        {
          groupId: 'shared_gemini_main',
          displayName: 'Gemini 主配额池',
          buckets: [
            { bucketId: '5h', remainingFraction: 0.12, resetTime: reset5h },
            { bucketId: 'weekly', remainingFraction: 0.78, resetTime: resetWk }
          ]
        }
      ]
    }
  };

  const leakedZhCnRe = /(剩余最少|已用最多|天\d+小时|小时\d+分|7天周期配额|5小时滚动配额|任意限额|本机占比|主配额池|共享池|无访问权限|已到重置时间)/;
  for (const loc of ['en', 'ja', 'ko', 'es', 'pt', 'fr', 'ru', 'it']) {
    const noCjk = !['ja', 'ko'].includes(loc);
    const checkRe = noCjk ? SIMPLIFIED_OR_CJK_ONLY_RE : leakedZhCnRe;
    const snap = quotaEngine.buildModelQuotaSnapshot({ ...rawInput, locale: loc });
    assert.doesNotMatch(snap.tightestPercentText, checkRe, `tightestPercentText leaked Chinese in ${loc}`);
    assert.doesNotMatch(snap.highestUsedPercentText, checkRe, `highestUsedPercentText leaked Chinese in ${loc}`);
    assert.doesNotMatch(snap.pools[0].fiveHourBucket.countdownText, checkRe, `5h countdown leaked in ${loc}`);
    assert.doesNotMatch(snap.pools[0].weeklyBucket.countdownText, checkRe, `weekly countdown leaked in ${loc}`);
    assert.doesNotMatch(snap.pools[0].weeklyBucket.windowLabel, checkRe, `windowLabel leaked in ${loc}`);

    const ruleRes = quotaEngine.evaluateCapsuleColorRules(snap, ['any:remaining<=20:#ef4444'], loc);
    assert.equal(ruleRes.matched, true);
    assert.doesNotMatch(ruleRes.rule.summary, checkRe, `rule summary leaked in ${loc}`);

    const copyText = quotaCycle.formatShareCopyText({
      poolId: 'shared_gemini_main',
      poolTitle: 'Gemini 主配额池',
      sharedGroupKey: 'shared_gemini_main',
      localUsedPercent: 25,
      lastTotalUsedPercent: 40
    }, loc);
    assert.doesNotMatch(copyText, checkRe, `share copy text leaked in ${loc}`);
  }
});

test('plugin-quota live-switches panel, topbar capsule & sidebar card across zh-CN, en, ja, and zh-TW via state:host.locale@1', async () => {
  const doc = createMockDocument();
  const prevDoc = globalThis.document;
  globalThis.document = doc;

  // Build mock sidebar with settings button so sidebarCard mounts cleanly
  const sidebar = doc.createElement('aside');
  sidebar.setAttribute('data-testid', 'sidebar-panel');
  const settingsBtn = doc.createElement('button');
  settingsBtn.setAttribute('data-testid', 'settings-button');
  sidebar.appendChild(settingsBtn);
  doc.body.appendChild(sidebar);

  const localeListeners = new Set();
  let currentLocaleState = { locale: 'zh-CN' };
  let popoverSpec = null;
  const panelBody = doc.createElement('div');
  const topbarUnits = new Map();

  const nowMs = Date.now();
  const reset5h = new Date(nowMs + 3 * 3600 * 1000 + 10 * 60 * 1000).toISOString();
  const resetWk = new Date(nowMs + 4 * 86400 * 1000 + 2 * 3600 * 1000).toISOString();

  const snapshot = quotaEngine.buildModelQuotaSnapshot({
    nowMs,
    locale: 'zh-CN',
    quotaSummaryRes: {
      groups: [
        {
          groupId: 'shared_gemini_main',
          displayName: 'Gemini 主配额池',
          buckets: [
            { bucketId: '5h', remainingFraction: 0.12, resetTime: reset5h },
            { bucketId: 'weekly', remainingFraction: 0.85, resetTime: resetWk }
          ]
        }
      ]
    }
  });
  snapshot.localShare = {
    hasCycle: true,
    localSharePct: 18,
    otherDevicesPct: 10,
    totalUsedPct: 28,
    alertTriggered: false,
    weights: { input: 1, output: 3, cacheRead: 0.1 }
  };

  const ctx = {
    settings: {
      get: () => ({
        quotaDisplayLocation: 'both',
        quotaDisplayMode: 'remaining',
        enableLocalQuotaShare: true,
        pollIntervalMs: 60000
      }),
      onChange: () => () => {},
      update: async () => {}
    },
    styles: { inject: () => () => {} },
    events: { on: () => () => {} },
    schedule: { every: () => () => {} },
    hostDom: { openNativeSettings: () => {} },
    state: {
      get: (k) => {
        if (k === 'state:host.locale@1') return currentLocaleState;
        if (k === 'state:quota.snapshot@1') return snapshot;
        return null;
      },
      set: async () => {},
      subscribe: (k, fn) => {
        if (k === 'state:host.locale@1') {
          localeListeners.add(fn);
          return () => localeListeners.delete(fn);
        }
        return () => {};
      }
    },
    topbar: {
      setAvailable: () => {},
      registerUnit: (spec) => {
        topbarUnits.set(spec.id, { ...spec });
        return () => topbarUnits.delete(spec.id);
      },
      updateUnit: async (id, patch) => {
        const cur = topbarUnits.get(id) || {};
        topbarUnits.set(id, { ...cur, ...patch });
      },
      registerPopover: (spec) => {
        popoverSpec = spec;
        spec.render(panelBody);
        return {
          toggle: () => {},
          setTitle: (nextTitle) => { popoverSpec.title = nextTitle; },
          dispose: () => {}
        };
      }
    },
    bridge: {
      post: async () => snapshot
    }
  };

  try {
    await renderer.mount(ctx, { document: doc });
    await new Promise((r) => setTimeout(r, 20));

    assert.match(collectText(panelBody), /最低可用/);
    assert.match(collectText(panelBody), /拼车本机周期占比/);

    // Switch to en via state:host.locale@1
    currentLocaleState = { locale: 'en' };
    for (const fn of localeListeners) fn(currentLocaleState);
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(popoverSpec.title, 'Quota Monitor');
    const enPanelText = collectText(panelBody);
    assert.doesNotMatch(enPanelText, SIMPLIFIED_OR_CJK_ONLY_RE);
    assert.match(enPanelText, /Lowest avail:/);
    assert.match(enPanelText, /Gemini Main Pool/);
    assert.match(enPanelText, /Local Cycle Quota Share/);
    assert.match(enPanelText, /Model Settings/);
    const enUnit = topbarUnits.get('quota');
    assert.doesNotMatch(String(enUnit?.title || ''), SIMPLIFIED_OR_CJK_ONLY_RE);
    assert.doesNotMatch(String(enUnit?.label || ''), SIMPLIFIED_OR_CJK_ONLY_RE);

    // Switch to ja via state:host.locale@1
    currentLocaleState = { locale: 'ja' };
    for (const fn of localeListeners) fn(currentLocaleState);
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(popoverSpec.title, 'クォータモニター');
    const jaPanelText = collectText(panelBody);
    assert.match(jaPanelText, /最小残量:/);
    assert.match(jaPanelText, /Gemini メインプール/);
    assert.match(jaPanelText, /モデル設定/);
    assert.doesNotMatch(jaPanelText, /剩余最少|已用最多|Gemini 主配额池|模型设置|天\d+小时/);

    // Switch to zh-TW via zh-HK alias
    currentLocaleState = { locale: 'zh-HK' };
    for (const fn of localeListeners) fn(currentLocaleState);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(popoverSpec.title, '額度監控');
    assert.match(collectText(panelBody), /重新整理/);

    // Switch back to zh-CN
    currentLocaleState = { locale: 'zh-CN' };
    for (const fn of localeListeners) fn(currentLocaleState);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(popoverSpec.title, '额度监控');
    assert.match(collectText(panelBody), /最低可用/);
  } finally {
    renderer.dispose();
    globalThis.document = prevDoc;
  }
});

test('sidebar-quota-card formats countdowns in target locale', () => {
  const doc = createMockDocument();
  const sidebar = doc.createElement('aside');
  sidebar.setAttribute('data-testid', 'sidebar-panel');
  const settingsBtn = doc.createElement('button');
  settingsBtn.setAttribute('data-testid', 'settings-button');
  sidebar.appendChild(settingsBtn);
  doc.body.appendChild(sidebar);

  const nowMs = Date.UTC(2026, 0, 1, 0, 0, 0);
  const resetWk = new Date(nowMs + 2 * 86400 * 1000 + 3 * 3600 * 1000).toISOString();
  const card = createSidebarQuotaCard({
    document: doc,
    t: (k, fb) => t('en', k, fb),
    formatCountdown: (b) => quotaEngine.formatQuotaResetMeta(b.resetTimeIso, nowMs, 'en').countdownText
  });
  try {
    const res = card.render({
      location: 'sidebar-bottom',
      quotaDisplayMode: 'remaining',
      snapshot: {
        pools: [{
          id: 'gemini',
          weeklyBucket: { remainingFraction: 0.7, resetTimeIso: resetWk, countdownText: '2天3小时' }
        }]
      }
    });
    assert.equal(res.mounted, true);
    const dock = sidebar.querySelector('#agy-quota-sidebar-dock');
    const txt = collectText(dock?.shadowRoot || dock);
    assert.match(txt, /2d 3h/);
    assert.doesNotMatch(txt, /2天3小时/);
  } finally {
    card.dispose();
  }
});

test('unknown/missing fraction buckets and pre-baked zh-CN snapshots leak zero Chinese in non-zh-CN renderer & badge', async () => {
  const doc = createMockDocument();
  const prevDoc = globalThis.document;
  globalThis.document = doc;

  const nowMs = Date.UTC(2026, 0, 1, 12, 0, 0);
  const reset5h = new Date(nowMs + 3 * 3600 * 1000).toISOString();
  const pastReset = new Date(nowMs - 60 * 1000).toISOString();

  // Simulate node.js/snapshot built without locale (defaults to zh-CN) and with missing remainingFraction
  const zhSnap = quotaEngine.buildModelQuotaSnapshot({
    nowMs,
    quotaSummaryRes: {
      groups: [
        {
          groupId: 'shared_gemini_main',
          displayName: 'Gemini 主配额池',
          buckets: [
            { bucketId: '5h', resetTime: reset5h },
            { bucketId: 'weekly' }
          ]
        },
        {
          groupId: 'shared_3p_pool',
          displayName: 'Claude / 3P 共享池',
          buckets: [
            { bucketId: '5h', remainingFraction: 0.4, resetTime: pastReset }
          ]
        }
      ]
    }
  });
  assert.equal(zhSnap.gemini.percentText, '未知');
  assert.equal(zhSnap.gemini.countdownText, '3小时0分');
  assert.equal(zhSnap.pools[0].weeklyBucket.hasResetTime, false);
  assert.equal(zhSnap.pools[0].weeklyBucket.resetAtMs, null);

  // formatQuotaBadgeText must re-localize unknown fraction and countdown in en & ja
  const enBadge = renderer.formatQuotaBadgeText(zhSnap, { locale: 'en', nowMs });
  assert.doesNotMatch(enBadge, SIMPLIFIED_OR_CJK_ONLY_RE, `en badge leaked CJK: ${enBadge}`);
  assert.match(enBadge, /G:Unknown/);
  assert.match(enBadge, /C:40%/);
  assert.match(enBadge, /5H:3h 0m/);

  const enUsedBadge = renderer.formatQuotaBadgeText(zhSnap, { locale: 'en', quotaDisplayMode: 'used', nowMs });
  assert.doesNotMatch(enUsedBadge, SIMPLIFIED_OR_CJK_ONLY_RE, `en used badge leaked CJK: ${enUsedBadge}`);
  assert.match(enUsedBadge, /G:Unknown/);
  assert.match(enUsedBadge, /C:60%/);

  const jaBadge = renderer.formatQuotaBadgeText(zhSnap, { locale: 'ja', nowMs });
  assert.match(jaBadge, /G:不明/);
  assert.match(jaBadge, /5H:3時間0分/);
  assert.doesNotMatch(jaBadge, /未知|小时|已到重置时间/);

  // Legacy countdown-only bucket without resetTimeIso/resetAtMs/countdownMs
  const legacyOnlySnap = {
    gemini: { percentText: '未知', windowKey: '5h', countdownText: '3小时0分' },
    claude: null
  };
  const legacyEnBadge = renderer.formatQuotaBadgeText(legacyOnlySnap, { locale: 'en', nowMs });
  assert.equal(legacyEnBadge, 'G:Unknown · C:-- (5H:3h 0m)');

  // Full renderer.mount with state:host.locale@1 = en / ja fed pre-baked zh-CN snapshot
  const localeListeners = new Set();
  let currentLocaleState = { locale: 'en' };
  const panelBody = doc.createElement('div');
  const topbarUnits = new Map();

  const ctx = {
    settings: {
      get: () => ({
        quotaDisplayLocation: 'topbar',
        quotaDisplayMode: 'remaining',
        pollIntervalMs: 60000
      }),
      onChange: () => () => {},
      update: async () => {}
    },
    styles: { inject: () => () => {} },
    events: { on: () => () => {} },
    schedule: { every: () => () => {} },
    hostDom: { openNativeSettings: () => {} },
    state: {
      get: (k) => {
        if (k === 'state:host.locale@1') return currentLocaleState;
        if (k === 'state:quota.snapshot@1') return zhSnap;
        return null;
      },
      set: async () => {},
      subscribe: (k, fn) => {
        if (k === 'state:host.locale@1') {
          localeListeners.add(fn);
          return () => localeListeners.delete(fn);
        }
        return () => {};
      }
    },
    topbar: {
      setAvailable: () => {},
      registerUnit: (spec) => {
        topbarUnits.set(spec.id, { ...spec });
        return () => topbarUnits.delete(spec.id);
      },
      updateUnit: async (id, patch) => {
        const cur = topbarUnits.get(id) || {};
        topbarUnits.set(id, { ...cur, ...patch });
      },
      registerPopover: (spec) => {
        spec.render(panelBody);
        return { toggle: () => {}, setTitle: () => {}, dispose: () => {} };
      }
    },
    bridge: {
      post: async () => zhSnap
    }
  };

  try {
    await renderer.mount(ctx, { document: doc, now: () => nowMs });
    await new Promise((r) => setTimeout(r, 20));

    const enPanelText = collectText(panelBody);
    assert.doesNotMatch(enPanelText, SIMPLIFIED_OR_CJK_ONLY_RE, `en panel leaked CJK: ${enPanelText}`);
    assert.match(enPanelText, /5h Left:\s*Unknown/);
    assert.match(enPanelText, /Weekly Left:\s*Unknown/);
    assert.match(enPanelText, /3h 0m/);
    // Only the truly expired Claude bucket should display Reset passed, NOT the weekly bucket with resetAtMs: null
    assert.equal((enPanelText.match(/Reset passed \(pending\)/g) || []).length, 1);
    const enUnit = topbarUnits.get('quota');
    assert.doesNotMatch(String(enUnit?.label || ''), SIMPLIFIED_OR_CJK_ONLY_RE);
    assert.doesNotMatch(String(enUnit?.title || ''), SIMPLIFIED_OR_CJK_ONLY_RE);

    // Switch to ja
    currentLocaleState = { locale: 'ja' };
    for (const fn of localeListeners) fn(currentLocaleState);
    await new Promise((r) => setTimeout(r, 20));

    const jaPanelText = collectText(panelBody);
    assert.match(jaPanelText, /不明/);
    assert.match(jaPanelText, /3時間0分/);
    assert.match(jaPanelText, /リセット時刻経過（確認待ち）/);
    assert.doesNotMatch(jaPanelText, /未知|小时|已到重置时间|剩余最少|已用最多/);
  } finally {
    renderer.dispose();
    globalThis.document = prevDoc;
  }
});

test('node.js snapshot & mobile snapshot follow state:host.locale@1 and re-localize on locale switch without leaking Chinese to PWA/Web', async () => {
  const nowMs = Date.now();
  const reset5h = new Date(nowMs + 3 * 3600 * 1000 + 15 * 60 * 1000).toISOString();
  const stateMap = new Map([
    ['state:host.locale@1', { locale: 'en' }]
  ]);
  const stateSubs = new Map();
  let providedSvc = null;
  let rpcCalls = 0;

  const mockHost = {
    settings: {
      get: () => ({ pollIntervalMs: 60000 }),
      onChange: () => () => {}
    },
    storage: {
      readJson: async () => null,
      writeJsonAsync: async () => ({ ok: true })
    },
    state: {
      get: (k) => stateMap.get(k) ?? null,
      set: (k, v) => {
        stateMap.set(k, v);
        for (const fn of stateSubs.get(k) || []) fn(v);
      },
      subscribe: (k, fn) => {
        if (!stateSubs.has(k)) stateSubs.set(k, new Set());
        stateSubs.get(k).add(fn);
        return () => stateSubs.get(k)?.delete(fn);
      }
    },
    rpc: {
      call: async (method) => {
        rpcCalls += 1;
        if (method === 'RetrieveUserQuotaSummary') {
          return {
            groups: [
              {
                groupId: 'shared_gemini_main',
                displayName: 'Gemini 主配额池',
                buckets: [
                  { bucketId: '5h', resetTime: reset5h },
                  { bucketId: 'weekly' }
                ]
              }
            ]
          };
        }
        return null;
      }
    },
    services: {
      call: async () => ({ ok: false }),
      provide: (_name, svc) => {
        providedSvc = svc;
        return () => {};
      }
    },
    bridge: {
      registerRoute: async () => () => {}
    }
  };

  try {
    await nodeModule.activate(mockHost, { nowMs });
    assert.ok(providedSvc, 'quota service must be provided');

    // Initial fetch in en: snapshot and mobile snapshot must contain zero CJK even for unknown fraction
    const enSnap = await providedSvc.getSnapshot({ nowMs });
    assert.equal(rpcCalls, 1);
    assert.equal(enSnap.gemini.percentText, 'Unknown');
    assert.equal(enSnap.gemini.usedPercentText, 'Unknown');
    assert.equal(enSnap.gemini.countdownText, '3h 15m');
    assert.equal(enSnap.gemini.windowLabel, '5-hour rolling quota');
    assert.equal(enSnap.pools[0].title, 'Gemini Main Pool');
    assert.doesNotMatch(JSON.stringify(enSnap), SIMPLIFIED_OR_CJK_ONLY_RE);

    const enMob = await providedSvc.getMobileSnapshot({ nowMs });
    assert.equal(enMob.gemini.percentText, 'Unknown');
    assert.equal(enMob.gemini.usedPercentText, 'Unknown');
    assert.equal(enMob.gemini.countdownText, '3h 15m');
    assert.doesNotMatch(JSON.stringify(enMob), SIMPLIFIED_OR_CJK_ONLY_RE);

    // Switch host locale to ja via state:host.locale@1 -> cached snapshot & sticky state re-localize without extra RPC
    mockHost.state.set('state:host.locale@1', { locale: 'ja' });
    const jaStateSnap = stateMap.get('state:quota.snapshot@1');
    assert.equal(jaStateSnap.gemini.percentText, '不明');
    assert.equal(jaStateSnap.gemini.countdownText, '3時間15分');
    assert.equal(jaStateSnap.pools[0].title, 'Gemini メインプール');

    const jaMob = await providedSvc.getMobileSnapshot({ nowMs });
    assert.equal(rpcCalls, 1, 'locale switch must not trigger extra RPC');
    assert.equal(jaMob.gemini.percentText, '不明');
    assert.equal(jaMob.gemini.countdownText, '3時間15分');
    assert.doesNotMatch(JSON.stringify(jaMob), /未知|小时|滚动配额|主配额池/);

    // Switch back to zh-CN
    mockHost.state.set('state:host.locale@1', { locale: 'zh-CN' });
    const zhMob = await providedSvc.getMobileSnapshot({ nowMs });
    assert.equal(zhMob.gemini.percentText, '未知');
    assert.equal(zhMob.gemini.countdownText, '3小时15分');
  } finally {
    await nodeModule.deactivate();
  }
});
