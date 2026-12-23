// @ts-check
'use strict';

const SUPPORTED_ANTIGRAVITY_VERSION = '2.42.0';
const NATIVE_I18N_LOCALES = Object.freeze([
  Object.freeze({ locale: 'en', catalog: 'en', pluginLang: 'en' }),
  Object.freeze({ locale: 'zh-CN', catalog: 'zh-CN', pluginLang: 'zh' }),
  Object.freeze({ locale: 'zh-TW', catalog: 'zh-TW', pluginLang: 'zh-TW' }),
  Object.freeze({ locale: 'ja', catalog: 'ja', pluginLang: 'ja' }),
  Object.freeze({ locale: 'ko', catalog: 'ko', pluginLang: 'ko' }),
  Object.freeze({ locale: 'es', catalog: 'es', pluginLang: 'es' }),
  Object.freeze({ locale: 'pt', catalog: 'pt', pluginLang: 'pt-BR' }),
  Object.freeze({ locale: 'fr', catalog: 'fr', pluginLang: 'fr' }),
  Object.freeze({ locale: 'ru', catalog: 'ru', pluginLang: 'ru' }),
  Object.freeze({ locale: 'it', catalog: 'it', pluginLang: 'it' })
]);

function normalizeNativeI18nOptions(options = {}) {
  const antigravityVersion = String(options.antigravityVersion || '').trim();
  const enabled = options.enabled === true;
  const supported = antigravityVersion === SUPPORTED_ANTIGRAVITY_VERSION;
  return { enabled, antigravityVersion, supported, active: enabled && supported };
}

function resolveNativeLocale(raw) {
  const value = String(raw || '').trim().replace(/_/g, '-').toLowerCase();
  if (!value) return null;
  if (value === 'pt-br' || value === 'pt') return NATIVE_I18N_LOCALES.find((item) => item.locale === 'pt') || null;
  if (value === 'zh' || value === 'zh-cn' || value === 'zh-sg' || value.startsWith('zh-hans')) {
    return NATIVE_I18N_LOCALES.find((item) => item.locale === 'zh-CN') || null;
  }
  if (value === 'zh-tw' || value === 'zh-hk' || value === 'zh-mo' || value.startsWith('zh-hant')) {
    return NATIVE_I18N_LOCALES.find((item) => item.locale === 'zh-TW') || null;
  }
  const language = value.split('-')[0];
  return NATIVE_I18N_LOCALES.find((item) => item.locale === language) || null;
}

function isNativeI18nMainUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:')
      && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
      && parsed.pathname.endsWith('/main.js');
  } catch {
    return false;
  }
}

function createNativeI18nEarlyScript(options = {}) {
  const config = normalizeNativeI18nOptions(options);
  return `(function(){
'use strict';
if (window.__AGY_NATIVE_I18N_BOOT__) return;
var state = {
  version: 1,
  enabled: ${JSON.stringify(config.active)},
  antigravityVersion: ${JSON.stringify(config.antigravityVersion)},
  devModeUsed: false,
  gateRead: false,
  shimInstalled: false,
  catalogState: 'pending',
  catalogLocale: null,
  events: []
};
window.__AGY_NATIVE_I18N_BOOT__ = state;
function record(type, detail) {
  if (state.events.length >= 64) return;
  state.events.push({ type: type, at: Date.now(), detail: detail || null });
}
window.__AGY_NATIVE_I18N_RECORD__ = record;
window.__AGY_NATIVE_I18N_READ_GATE__ = function(original, provider) {
  var boot = window.__AGY_NATIVE_I18N_BOOT__;
  if (!boot || boot.enabled !== true) return original(provider);
  if (typeof window.__AGY_NATIVE_I18N_OBSERVE__ === 'function') window.__AGY_NATIVE_I18N_OBSERVE__();
  boot.gateRead = true;
  record('gate-read', { flag: 'enable-i18n', enabled: true, source: 'renderer-local' });
  return true;
};
if (state.enabled !== true) return;
var nativeFetch = typeof window.fetch === 'function' ? window.fetch : null;
if (nativeFetch) {
  try {
    window.fetch = function(input, init) {
      var rawUrl = typeof input === 'string' ? input : (input && input.url || '');
      return Promise.resolve(nativeFetch.call(this, input, init)).then(function(response) {
        try {
          var url = new URL(rawUrl, window.location.href);
          var match = /^\\/i18n\\/([A-Za-z0-9-]+)\\.json$/.exec(url.pathname);
          if (match && (url.hostname === '127.0.0.1' || url.hostname === 'localhost')) {
            state.catalogLocale = match[1];
            state.catalogState = response.ok ? 'loaded' : 'missing';
            record(response.ok ? 'catalog-loaded' : 'catalog-missing', { locale: match[1], status: response.status });
          }
        } catch {}
        return response;
      });
    };
  } catch (err) {
    record('catalog-observer-unavailable', { message: String(err && err.message || err) });
  }
}
var chromeObject;
var chromeDescriptor = Object.getOwnPropertyDescriptor(window, 'chrome');
function installI18nObserver(chromeValue) {
  if (!chromeValue || (typeof chromeValue !== 'object' && typeof chromeValue !== 'function')) return chromeValue;
  if (chromeValue.__agyNativeI18nObserved === true) return chromeValue;
  try { Object.defineProperty(chromeValue, '__agyNativeI18nObserved', { value: true, configurable: true }); } catch { return chromeValue; }
  var i18nValue = chromeValue.i18n;
  try {
    Object.defineProperty(chromeValue, 'i18n', {
      configurable: true,
      enumerable: true,
      get: function() { return i18nValue; },
      set: function(value) {
        i18nValue = value;
        if (value && typeof value.getUILanguage === 'function' && typeof value.getMessage === 'function') {
          state.shimInstalled = true;
          record('shim-installed');
        }
      }
    });
  } catch {}
  return chromeValue;
}
function observeChrome() {
try {
  Object.defineProperty(window, 'chrome', {
    configurable: true,
    enumerable: chromeDescriptor ? chromeDescriptor.enumerable : true,
    get: function() { return chromeObject; },
    set: function(value) { chromeObject = installI18nObserver(value); }
  });
  if (chromeDescriptor && 'value' in chromeDescriptor) chromeObject = installI18nObserver(chromeDescriptor.value);
  else if (chromeDescriptor && typeof chromeDescriptor.get === 'function') chromeObject = installI18nObserver(chromeDescriptor.get.call(window));
  else chromeObject = installI18nObserver(chromeObject || window.chrome);
} catch (err) {
  record('observer-unavailable', { message: String(err && err.message || err) });
}
}
window.__AGY_NATIVE_I18N_OBSERVE__ = observeChrome;
observeChrome();
})();`;
}

function transformNativeI18nMain(source, options = {}) {
  const original = String(source || '');
  const config = normalizeNativeI18nOptions(options);
  const unchanged = (reason) => ({ ok: !config.active, changed: false, reason, source: original });
  if (!config.enabled) return { ok: true, changed: false, reason: 'disabled', source: original };
  if (!config.supported) return unchanged('unsupported-version');
  const requiredFragments = [
    '"enable-i18n"',
    'function Qj(a,b){return(a=a.experiments[b])?!a.disabled:!1}',
    'id:"appearance-language"',
    'function x7e(a={})',
    'c=c.chrome??(c.chrome={});c.i18n={...(c.i18n??{}),getUILanguage:()=>'
  ];
  for (const fragment of requiredFragments) {
    if (!original.includes(fragment)) return unchanged('unexpected-startup-structure');
  }
  if (!/fa=x7e\(\{enabled:b7e\(([A-Za-z_$][\w$]*),([A-Za-z_$][\w$]*)\),storageService:\2\(\),appConfigLocale:/.test(original)) {
    return unchanged('unexpected-i18n-bootstrap');
  }
  const gateMatches = original.match(/Qj\([A-Za-z_$][\w$]*,"enable-i18n"\)/g) || [];
  if (gateMatches.length !== 2) return unchanged('unexpected-flag-read-count');
  if (!/setMendelFlagOverrides\s*\(/.test(original)) return unchanged('unexpected-experiment-provider');
  const transformed = original.replace(
    'function Qj(a,b){return(a=a.experiments[b])?!a.disabled:!1}',
    'function Qj(a,b){if(b==="enable-i18n"&&typeof globalThis.__AGY_NATIVE_I18N_READ_GATE__==="function")return globalThis.__AGY_NATIVE_I18N_READ_GATE__(function(p){return(p=p.experiments[b])?!p.disabled:!1},a);return(a=a.experiments[b])?!a.disabled:!1}'
  );
  if (transformed === original || !transformed.includes('__AGY_NATIVE_I18N_READ_GATE__(function(p)')) {
    return unchanged('transform-failed');
  }
  return { ok: true, changed: true, reason: 'patched', source: transformed };
}

module.exports = {
  SUPPORTED_ANTIGRAVITY_VERSION,
  NATIVE_I18N_LOCALES,
  normalizeNativeI18nOptions,
  resolveNativeLocale,
  isNativeI18nMainUrl,
  createNativeI18nEarlyScript,
  transformNativeI18nMain
};
