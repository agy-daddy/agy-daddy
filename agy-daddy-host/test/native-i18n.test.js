'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { EventEmitter } = require('node:events');

const {
  NATIVE_I18N_LOCALES,
  normalizeNativeI18nOptions,
  transformNativeI18nMain,
  createNativeI18nEarlyScript,
  resolveNativeLocale
} = require('../src/core/native-i18n');
const { NativeI18nInterceptor } = require('../src/core/native-i18n-interceptor');
const { detectNativeClientI18n } = require('../src/renderer/host-i18n');
const { createHostRuntime } = require('../src/renderer/host-runtime');
const { createMockDocument } = require('../sdk/mock-harness');

const V242_FIXTURE = `
async function ppa(client) {
  return (await client.getMendelFlags({})).experimentConfig?.experiments ?? [];
}
function Qj(a,b){return(a=a.experiments[b])?!a.disabled:!1}
function setMendelFlagOverrides() {}
async function b7e(provider) { if (window.__APP_CONFIG__?.devMode) return Qj(provider,"enable-i18n"); return Qj(provider,"enable-i18n"); }
function x7e(a={}) { const enabled = a.enabled ?? false; var c = window; c=c.chrome??(c.chrome={});c.i18n={...(c.i18n??{}),getUILanguage:()=> 'fr',getMessage:()=> 'Paramètres'}; return { enabled }; }
var U={experiments:{}},aa=()=>localStorage;
var fa=x7e({enabled:b7e(U,aa),storageService:aa(),appConfigLocale:undefined});
const setting = { id:"appearance-language", screen: "Appearance" };
`;

// Mirrors the real Antigravity 2.43.0 renderer bundle structure (extracted from the
// zip embedded in Resources/bin/language_server). Obfuscated identifiers are arbitrary
// on purpose: the transform must locate the gate semantically, not by name.
const V243_FIXTURE = `
var e = (v) => v, Ak = (v) => v, I = { createElement: () => ({}) }, O = { store() {} }, ZW = null, h = 'label';
class Experiments {
  constructor(){ this.experiments = {}; }
  getExperimentEnabled(a){return(a=
this.experiments[a])?!a.disabled:!1}getExperimentEnabledProvider(a){return null}
  setMendelFlagOverrides(overrides) { this.experiments = overrides; }
}
async function Zz(a,b,c){var d=e,f=e;try{if(c){let g=f(await d(b().catch(()=>{})));if(g){let h=Ak(g,!0)?.["enable-i18n"];if(h!==void 0)return h}f(await d(a.initPromise));return a.getExperimentEnabled("enable-i18n")}f(await d(a.initPromise));return a.getExperimentEnabled("enable-i18n")}finally{d()}}
function Yy(a,b,c,d,f){var g=a.getExperimentEnabledProvider("enable-i18n");return () => g}
function Xx(a={}) { var c = window; c=c.chrome??(c.chrome={});c.i18n={...(c.i18n??{}),getUILanguage:()=> 'ja',getMessage:()=> '設定'}; return { enabled: a.enabled }; }
const W6e="en fr de it zh-CN zh-TW vi ko ja pt-BR es ru";
var U=new Experiments(),aa=()=>localStorage,ja=!!window.__APP_CONFIG__?.devMode,fa=Zz(U,aa,ja),va=false;fa.then(bb=>{bb&&(va=!0)},()=>{});
let ua=Xx({enabled:fa,storageService:aa(),appConfigLocale:window.__APP_CONFIG__?.locale||void 0,autoSwitchMode:"post_tos"});
const setting = { id:"appearance-language", screen: "Appearance" };
I.createElement("div",{id:"appearance-language"},I.createElement(ZW,{label:h}));
O.store("agy.locale","ja");
`;

function createWindowContext(extra = {}) {
  const win = { location: { href: 'http://127.0.0.1/' }, localStorage: {}, ...extra };
  win.window = win;
  return vm.createContext(win);
}

test('native i18n leaves the retired 2.42.0 bundle untouched instead of guessing', () => {
  const result = transformNativeI18nMain(V242_FIXTURE, {
    enabled: true,
    antigravityVersion: '2.42.0'
  });
  assert.equal(result.ok, true);
  assert.equal(result.reason, 'unsupported-version');
  assert.equal(result.changed, false);
  assert.equal(result.source, V242_FIXTURE);
});

test('native i18n enables the official gate before initialization without dev mode or server writes', async () => {
  const result = transformNativeI18nMain(V243_FIXTURE, {
    enabled: true,
    antigravityVersion: '2.43.0'
  });
  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  const win = createWindowContext();
  vm.runInContext(createNativeI18nEarlyScript({ enabled: true, antigravityVersion: '2.43.0' }), win);
  vm.runInContext(result.source, win);
  assert.equal(await vm.runInContext('Zz(U,aa,false)', win), true);
  assert.equal(win.__AGY_NATIVE_I18N_BOOT__.gateRead, true);
  assert.equal(win.__AGY_NATIVE_I18N_BOOT__.devModeUsed, false);
  assert.equal(result.source.includes('setMendelFlagOverrides(overrides)'), true);
  assert.doesNotMatch(result.source, /devMode\s*=\s*true/);
});

test('native i18n opens the 2.43.0 gate through the generic experiment reader without dev mode', async () => {
  const result = transformNativeI18nMain(V243_FIXTURE, { enabled: true, antigravityVersion: '2.43.0' });
  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  const win = createWindowContext();
  vm.runInContext(createNativeI18nEarlyScript({ enabled: true, antigravityVersion: '2.43.0' }), win);
  vm.runInContext(result.source, win);
  assert.equal(await vm.runInContext('Zz(U,aa,false)', win), true);
  assert.equal(win.__AGY_NATIVE_I18N_BOOT__.gateRead, true);
  assert.equal(win.__AGY_NATIVE_I18N_BOOT__.devModeUsed, false);
  assert.equal(win.__AGY_NATIVE_I18N_BOOT__.shimInstalled, true);
  assert.equal(win.chrome.i18n.getUILanguage(), 'ja');
  assert.doesNotMatch(result.source, /devMode\s*=\s*true/);
  assert.equal(result.source.includes('setMendelFlagOverrides(overrides)'), true);
  // Unrelated flags keep the official semantics.
  vm.runInContext('U.experiments = { "other-flag": { disabled: false }, "enable-i18n": { disabled: true } };', win);
  assert.equal(await vm.runInContext('U.getExperimentEnabled("other-flag")', win), true);
  assert.equal(await vm.runInContext('U.getExperimentEnabled("enable-i18n")', win), true);
});

test('native i18n rejects 2.43.0 bundles whose gate or bootstrap structure is unexpected', () => {
  const reader = 'getExperimentEnabled(a){return(a=\nthis.experiments[a])?!a.disabled:!1}';
  assert.equal(V243_FIXTURE.includes(reader), true);
  for (const source of [
    V243_FIXTURE.replace(reader, 'getExperimentEnabled(a){return false}'),
    V243_FIXTURE.replaceAll('getExperimentEnabled("enable-i18n")', 'getExperimentEnabled("other-flag")'),
    V243_FIXTURE.replace('autoSwitchMode:"post_tos"', 'autoSwitchMode:"other"'),
    V243_FIXTURE.replace('c.i18n={...(c.i18n??{}),getUILanguage:()=>', 'c.i18n={...(c.i18n??{}),getUILanguageX:()=>'),
    V243_FIXTURE.replace('setMendelFlagOverrides', 'setOtherFlagOverrides'),
    V243_FIXTURE.replace('"agy.locale"', '"other.locale"'),
    V243_FIXTURE.replaceAll('id:"appearance-language"', 'id:"other-setting"')
  ]) {
    const result = transformNativeI18nMain(source, { enabled: true, antigravityVersion: '2.43.0' });
    assert.equal(result.ok, true);
    assert.equal(result.changed, false);
    assert.equal(result.source, source);
  }
  // 2.42.0 is no longer a supported target.
  const legacy = transformNativeI18nMain(V242_FIXTURE, { enabled: true, antigravityVersion: '2.42.0' });
  assert.equal(legacy.ok, true);
  assert.equal(legacy.reason, 'unsupported-version');
  assert.equal(legacy.changed, false);
  assert.equal(normalizeNativeI18nOptions({ enabled: true, antigravityVersion: '2.42.0' }).supported, false);
});

test('native i18n is opt-in and safely rejects unsupported versions and unexpected structures', () => {
  assert.equal(normalizeNativeI18nOptions({ antigravityVersion: '2.43.0' }).enabled, false);
  assert.equal(normalizeNativeI18nOptions({ enabled: true, antigravityVersion: '2.43.1' }).supported, true);
  assert.equal(normalizeNativeI18nOptions({ enabled: true, antigravityVersion: '2.43.9' }).supported, false);
  assert.equal(normalizeNativeI18nOptions({ enabled: true, antigravityVersion: '2.41.1' }).supported, false);
  const reader = 'getExperimentEnabled(a){return(a=\nthis.experiments[a])?!a.disabled:!1}';
  for (const source of [
    V243_FIXTURE.replace(reader, 'getExperimentEnabled(a){return false}'),
    V243_FIXTURE.replaceAll('"enable-i18n"', '"different-flag"'),
    V243_FIXTURE.replaceAll('id:"appearance-language"', 'id:"other-setting"')
  ]) {
    const result = transformNativeI18nMain(source, { enabled: true, antigravityVersion: '2.43.0' });
    assert.equal(result.ok, true);
    assert.equal(result.changed, false);
    assert.equal(result.source, source);
  }
  const disabled = transformNativeI18nMain(V243_FIXTURE, { enabled: false, antigravityVersion: '2.43.0' });
  assert.equal(disabled.ok, true);
  assert.equal(disabled.changed, false);
  assert.equal(disabled.source, V243_FIXTURE);
});

test('native i18n maps the ten supported locales to official catalogs and plugin dictionaries', () => {
  assert.deepEqual(NATIVE_I18N_LOCALES, [
    { locale: 'en', catalog: 'en', pluginLang: 'en' },
    { locale: 'zh-CN', catalog: 'zh-CN', pluginLang: 'zh' },
    { locale: 'zh-TW', catalog: 'zh-TW', pluginLang: 'zh-TW' },
    { locale: 'ja', catalog: 'ja', pluginLang: 'ja' },
    { locale: 'ko', catalog: 'ko', pluginLang: 'ko' },
    { locale: 'es', catalog: 'es', pluginLang: 'es' },
    { locale: 'pt', catalog: 'pt', pluginLang: 'pt-BR' },
    { locale: 'fr', catalog: 'fr', pluginLang: 'fr' },
    { locale: 'ru', catalog: 'ru', pluginLang: 'ru' },
    { locale: 'it', catalog: 'it', pluginLang: 'it' }
  ]);
  assert.deepEqual(resolveNativeLocale('pt-BR'), { locale: 'pt', catalog: 'pt', pluginLang: 'pt-BR' });
  assert.deepEqual(resolveNativeLocale('zh-Hant-TW'), { locale: 'zh-TW', catalog: 'zh-TW', pluginLang: 'zh-TW' });
  assert.equal(resolveNativeLocale('de'), null);
});

test('early bridge observes the official shim and catalog without replacing translations', async () => {
  const win = createWindowContext({ URL, fetch: async () => ({ ok: false, status: 404 }) });
  vm.runInContext(createNativeI18nEarlyScript({ enabled: true, antigravityVersion: '2.43.0' }), win);
  win.chrome = {};
  let c = win;
  c = c.chrome ?? (c.chrome = {});
  c.i18n = { ...(c.i18n ?? {}), getUILanguage: () => 'fr', getMessage: () => 'Paramètres' };
  assert.equal(win.chrome.i18n.getUILanguage(), 'fr');
  assert.equal(win.__AGY_NATIVE_I18N_BOOT__.shimInstalled, true);
  await win.fetch('/i18n/fr.json');
  assert.equal(win.__AGY_NATIVE_I18N_BOOT__.catalogState, 'missing');

  const fallbackWin = createWindowContext();
  vm.runInContext(createNativeI18nEarlyScript({ enabled: false, antigravityVersion: '2.43.0' }), fallbackWin);
  const transformed = transformNativeI18nMain(V243_FIXTURE, { enabled: true, antigravityVersion: '2.43.0' });
  vm.runInContext(transformed.source, fallbackWin);
  assert.equal(await vm.runInContext('Zz(U,aa,false)', fallbackWin), false);
});

test('structural failure returns the original response and never schedules repeated reloads', async () => {
  const calls = [];
  const client = new EventEmitter();
  client.ws = {};
  client.send = async (method, params = {}) => {
    calls.push({ method, params });
    if (method === 'Fetch.getResponseBody') return { body: Buffer.from('unexpected bundle').toString('base64'), base64Encoded: true };
    return {};
  };
  const interceptor = new NativeI18nInterceptor(client, { enabled: true, antigravityVersion: '2.43.0' });
  await interceptor.install();
  await interceptor.handleRequestPaused({ requestId: 'main', request: { url: 'http://127.0.0.1/main.js' } });
  const state = await interceptor.ensureEarlyInitialization();
  assert.equal(state.ready, false);
  assert.equal(interceptor.snapshot().failed, true);
  assert.equal(interceptor.snapshot().reloads, 0);
  assert.equal(calls.some((call) => call.method === 'Page.reload'), false);
  assert.equal(calls.some((call) => call.method === 'Fetch.fulfillRequest'), false);
  assert.equal(calls.filter((call) => call.method === 'Fetch.continueRequest').length, 1);
  await interceptor.dispose();
  assert.equal(calls.some((call) => call.method === 'Fetch.disable'), true);
});

test('renderer recognizes all ten active official catalogs including explicit English', () => {
  for (const locale of ['en', 'zh-CN', 'zh-TW', 'ja', 'ko', 'es', 'pt', 'fr', 'ru', 'it']) {
    const catalog = locale === 'pt' ? 'pt-BR' : locale;
    const detected = detectNativeClientI18n({
      window: {
        __AGY_NATIVE_I18N_BOOT__: { enabled: true, gateRead: true, shimInstalled: true, catalogState: 'loaded' },
        chrome: { i18n: { getUILanguage: () => locale, getMessage: () => 'Settings' } }
      },
      document: { documentElement: { lang: locale } },
      performance: { getEntriesByType: () => [{ name: `http://127.0.0.1/i18n/${catalog}.json` }] }
    });
    assert.equal(detected.active, true, locale);
    assert.equal(detected.locale, locale, locale);
    assert.equal(detected.catalogAvailable, true, locale);
    assert.equal(detected.managed, true, locale);
  }
});

test('renderer broadcasts native locale with stale-write protection and restores legacy ownership when disabled', async () => {
  const routeCalls = [];
  const win = {
    location: { href: 'http://127.0.0.1/' },
    __AGY_NATIVE_I18N_BOOT__: { enabled: true, gateRead: true, shimInstalled: true, catalogState: 'loaded' },
    chrome: { i18n: { getUILanguage: () => 'en', getMessage: () => 'Settings' } }
  };
  const host = createHostRuntime({
    document: createMockDocument([]),
    window: win,
    locale: 'zh-CN',
    antigravityVersion: '2.42.0',
    bridgePort: 55123,
    hostToken: 'test-token',
    fetch: async (url, init) => {
      routeCalls.push({ url, body: JSON.parse(init.body) });
      return { ok: true, json: async () => ({ ok: true, values: {} }) };
    }
  });
  try {
    for (const locale of ['en', 'zh-CN', 'zh-TW', 'ja', 'ko', 'es', 'pt', 'fr', 'ru', 'it']) {
      win.chrome.i18n.getUILanguage = () => locale;
      win.__AGY_NATIVE_I18N_BOOT__.catalogState = 'loaded';
      host.syncNativeI18n();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal(host.getStickyState('state:host.locale@1').value.locale, locale);
    }
    const active = host.getStickyState('state:host.locale@1').value;
    assert.equal(active.catalogAvailable, true);
    assert.deepEqual(routeCalls.filter((call) => call.url.endsWith('/host/native-i18n/state')).at(-1).body.locale.catalogAvailable, true);
    host.setStickyState('state:host.locale@1', { locale: 'zh-CN', source: 'agy-daddy.zh-cn' });
    assert.equal(host.getStickyState('state:host.locale@1').value.locale, 'it');
    await host.updateHostSettings({ enableNativeI18n: false });
    assert.equal(host.getStickyState('state:host.locale@1').value.source, 'native-i18n-inactive');
    host.setStickyState('state:host.locale@1', { locale: 'zh-CN', source: 'agy-daddy.zh-cn' });
    assert.equal(host.getStickyState('state:host.locale@1').value.locale, 'zh-CN');
    assert.deepEqual(routeCalls.filter((call) => call.url.endsWith('/host/native-i18n/state')).at(-1).body.previousLocale, active);
  } finally {
    await host.dispose();
  }
});

test('native locale polling does not keep an undisposed mock host process alive', () => {
  const harnessPath = path.join(__dirname, '..', 'sdk', 'mock-harness.js');
  const script = `
    const assert = require('node:assert/strict');
    const { createMockHostHarness } = require(${JSON.stringify(harnessPath)});
    const harness = createMockHostHarness();
    Object.assign(harness.mockMainWin, {
      __AGY_NATIVE_I18N_BOOT__: { enabled: true, gateRead: true, shimInstalled: true, catalogState: 'loaded' },
      chrome: { i18n: { getUILanguage: () => 'fr', getMessage: () => 'Paramètres' } }
    });
    void (async () => {
      await harness.rendererHost.openSettings({ tab: 'plugins' });
      const deadline = setTimeout(() => {
        console.error('native locale was not synchronized');
        process.exit(1);
      }, 3000);
      setTimeout(() => {
        clearTimeout(deadline);
        assert.equal(harness.rendererHost.getStickyState('state:host.locale@1').value.locale, 'fr');
        console.log('native locale synchronized');
      }, 650);
    })().catch((error) => {
      console.error(error);
      process.exit(1);
    });
  `;
  const result = spawnSync(process.execPath, ['-e', script], {
    encoding: 'utf8',
    timeout: 5000
  });
  assert.equal(result.status, 0, `child did not exit cleanly: ${result.error || ''}\n${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /native locale synchronized/);
});

