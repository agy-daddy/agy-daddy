(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.__AGY_HOST_I18N__ = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SUPPORTED_LOCALES = Object.freeze([
    'zh-CN',
    'zh-TW',
    'en',
    'ja',
    'ko',
    'es',
    'pt',
    'fr',
    'ru',
    'it'
  ]);

  const SUPPORTED_LOCALE_SET = new Set(SUPPORTED_LOCALES);

  function normalizeLocale(raw, fallback = 'zh-CN') {
    const s = String(raw || '').trim().replace(/_/g, '-');
    if (!s) return fallback;
    const lower = s.toLowerCase();
    if (
      lower === 'zh-tw' ||
      lower === 'zh-hk' ||
      lower === 'zh-mo' ||
      lower === 'zh-hant' ||
      lower.startsWith('zh-hant-')
    ) {
      return 'zh-TW';
    }
    if (
      lower === 'zh' ||
      lower === 'zh-cn' ||
      lower === 'zh-sg' ||
      lower === 'zh-hans' ||
      lower.startsWith('zh-hans-') ||
      lower.startsWith('zh-')
    ) {
      return 'zh-CN';
    }
    if (lower === 'en' || lower.startsWith('en-')) return 'en';
    if (lower === 'ja' || lower.startsWith('ja-')) return 'ja';
    if (lower === 'ko' || lower.startsWith('ko-')) return 'ko';
    if (lower === 'es' || lower.startsWith('es-')) return 'es';
    if (lower === 'pt' || lower.startsWith('pt-')) return 'pt';
    if (lower === 'fr' || lower.startsWith('fr-')) return 'fr';
    if (lower === 'ru' || lower.startsWith('ru-')) return 'ru';
    if (lower === 'it' || lower.startsWith('it-')) return 'it';
    return fallback;
  }

  function isZhLocale(raw) {
    const norm = normalizeLocale(raw, 'zh-CN');
    return norm === 'zh-CN' || norm === 'zh-TW';
  }

  function isEnLocale(raw) {
    const s = String(raw || '').trim().toLowerCase();
    return Boolean(s) && !s.startsWith('zh');
  }

  function nativeCatalogToLocale(raw) {
    const value = String(raw || '').trim().replace(/_/g, '-').toLowerCase();
    if (value === 'pt-br') return 'pt';
    return normalizeLocale(value, '');
  }

  function extractLoadedI18nLocales(perf) {
    const locales = [];
    try {
      const entries = typeof perf?.getEntriesByType === 'function' ? perf.getEntriesByType('resource') : [];
      if (!Array.isArray(entries)) return locales;
      for (const entry of entries) {
        const name = String(entry?.name || '');
        const m = name.match(/\/i18n\/([a-zA-Z0-9_-]+)\.json(?:$|\?)/i);
        if (m && m[1]) {
          const norm = nativeCatalogToLocale(m[1]);
          if (norm && !locales.includes(norm)) locales.push(norm);
        }
      }
    } catch {}
    return locales;
  }

  const NATIVE_SAMPLE_MESSAGE_IDS = Object.freeze(['3413783541743956796', '3802460563478851898']);
  const ENGLISH_SAMPLE_MESSAGES = new Set(['settings', 'setting', 'close', 'back to home', 'back to app']);

  function sampleMessageMatchesLocale(locale, message) {
    const s = String(message || '').trim();
    if (!s) return false;
    if (locale === 'zh-CN' || locale === 'zh-TW') return /[\u4e00-\u9fff]/.test(s);
    if (locale === 'ja') return /[\u3040-\u30ff\u4e00-\u9fff]/.test(s);
    if (locale === 'ko') return /[\uac00-\ud7af]/.test(s);
    if (locale === 'ru') return /[\u0400-\u04ff]/.test(s);
    return !ENGLISH_SAMPLE_MESSAGES.has(s.toLowerCase());
  }

  function detectNativeClientI18n(env = {}) {
    const win = env.window !== undefined ? env.window : (typeof globalThis !== 'undefined' ? globalThis.window : null);
    const doc = env.document !== undefined ? env.document : (typeof globalThis !== 'undefined' ? globalThis.document : null);
    const perf = env.performance !== undefined ? env.performance : (win?.performance || (typeof globalThis !== 'undefined' ? globalThis.performance : null));

    let rawUiLanguage = '';
    try {
      rawUiLanguage = String(win?.chrome?.i18n?.getUILanguage?.() || '').trim();
    } catch {}
    let rawHtmlLang = '';
    try {
      rawHtmlLang = String(doc?.documentElement?.lang || '').trim();
    } catch {}

    const uiLocale = normalizeLocale(rawUiLanguage, '');
    const htmlLocale = normalizeLocale(rawHtmlLang, '');
    const loadedI18nLocales = extractLoadedI18nLocales(perf);
    const boot = (() => {
      try { return win?.__AGY_NATIVE_I18N_BOOT__ || null; } catch { return null; }
    })();
    const managed = Boolean(
      boot?.enabled === true
      && boot?.gateRead === true
      && boot?.shimInstalled === true
      && (boot?.catalogState === 'loaded' || boot?.catalogState === 'missing')
    );

    let sampleMessage = '';
    let hasGetMessage = false;
    try {
      if (typeof win?.chrome?.i18n?.getMessage === 'function') {
        hasGetMessage = true;
        for (const id of NATIVE_SAMPLE_MESSAGE_IDS) {
          const candidateMessage = String(win.chrome.i18n.getMessage(id) || '').trim();
          if (candidateMessage) {
            sampleMessage = candidateMessage;
            break;
          }
        }
      }
    } catch {}

    // Pick candidate only from runtime language signals (never from page text or /i18n/ file presence alone).
    // A single getUILanguage() signal is not trustworthy: it can reflect the OS locale while
    // official i18n is still disabled. Require corroboration from documentElement.lang, a loaded
    // /i18n/<locale>.json bundle, or a getMessage sample localized for that exact locale.
    const sampleConfirmsUiLocale = Boolean(
      uiLocale && SUPPORTED_LOCALE_SET.has(uiLocale) && (
        sampleMessageMatchesLocale(uiLocale, sampleMessage)
        || (managed && sampleMessage && ENGLISH_SAMPLE_MESSAGES.has(sampleMessage.toLowerCase()))
      )
    );
    let candidate = '';
    if (uiLocale && SUPPORTED_LOCALE_SET.has(uiLocale)) {
      const corroborated = Boolean(htmlLocale && htmlLocale === uiLocale)
        || loadedI18nLocales.includes(uiLocale)
        || sampleConfirmsUiLocale;
      if (corroborated) {
        candidate = uiLocale;
      }
    } else if (!rawUiLanguage && htmlLocale && SUPPORTED_LOCALE_SET.has(htmlLocale)) {
      candidate = htmlLocale;
    }

    // Default English ('en') without explicit non-English /i18n/ activation means official i18n is not active.
    let active = false;
    let reason = 'inactive';
    if (candidate && (candidate !== 'en' || managed)) {
      if (!managed && hasGetMessage && sampleMessage && !sampleMessageMatchesLocale(candidate, sampleMessage)) {
        active = false;
        reason = 'sample-not-localized';
      } else {
        active = true;
        reason = 'native-locale-active';
      }
    } else if (candidate === 'en') {
      active = false;
      reason = 'default-english';
    } else if (rawUiLanguage || rawHtmlLang) {
      active = false;
      reason = SUPPORTED_LOCALE_SET.has(uiLocale || htmlLocale) ? 'insufficient-signals' : 'unsupported-locale';
    }

    const locale = active ? candidate : null;
    const isZh = Boolean(locale && (locale === 'zh-CN' || locale === 'zh-TW'));
    return {
      active,
      enabled: active,
      managed,
      locale,
      isZh,
      reason,
      catalogAvailable: active && boot?.catalogState === 'loaded',
      catalogState: boot?.catalogState || reason,
      signals: {
        rawUiLanguage,
        uiLocale: uiLocale || null,
        rawHtmlLang,
        htmlLocale: htmlLocale || null,
        loadedI18nLocales,
        hasGetMessage,
        sampleMessage
      }
    };
  }

  function getNativeClientI18nState(env = {}) {
    return detectNativeClientI18n(env);
  }

  function resolveHostLocale(options = {}) {
    const defaultLocale = normalizeLocale(options.defaultLocale || 'zh-CN', 'zh-CN');
    const rawExplicit = String(options.explicitLocale || '').trim();
    const nativeI18n = detectNativeClientI18n(options.env || {});
    if (rawExplicit) {
      const normExplicit = normalizeLocale(rawExplicit, '');
      if (normExplicit && SUPPORTED_LOCALE_SET.has(normExplicit)) {
        return {
          locale: normExplicit,
          source: 'explicit',
          nativeI18n
        };
      }
    }
    if (nativeI18n.active && nativeI18n.locale) {
      return {
        locale: nativeI18n.locale,
        source: 'native',
        nativeI18n
      };
    }
    return {
      locale: defaultLocale,
      source: 'default',
      nativeI18n
    };
  }

  const bundles = new Map();
  const pendingLoads = new Map();

  function registerLocaleBundle(locale, messages) {
    const norm = normalizeLocale(locale, '');
    if (!norm || !SUPPORTED_LOCALE_SET.has(norm)) return false;
    if (!messages || typeof messages !== 'object' || Array.isArray(messages)) return false;
    const existing = bundles.get(norm) || {};
    const next = { ...existing };
    for (const [k, v] of Object.entries(messages)) {
      if (typeof k === 'string' && typeof v === 'string') {
        next[k] = v;
      }
    }
    bundles.set(norm, next);
    return true;
  }

  function hasLocaleBundle(locale) {
    const norm = normalizeLocale(locale, '');
    return Boolean(norm && bundles.has(norm));
  }

  function getLocaleBundle(locale) {
    const norm = normalizeLocale(locale, '');
    return norm ? (bundles.get(norm) || null) : null;
  }

  function tryLoadBuiltinFromGlobal() {
    try {
      const builtin = typeof __AGY_HOST_BUILTIN_LOCALES__ !== 'undefined'
        ? __AGY_HOST_BUILTIN_LOCALES__
        : (typeof globalThis !== 'undefined' ? globalThis.__AGY_HOST_BUILTIN_LOCALES__ : null);
      if (builtin && typeof builtin === 'object') {
        for (const [loc, dict] of Object.entries(builtin)) {
          registerLocaleBundle(loc, dict);
        }
      }
    } catch {}
  }

  function loadLocaleBundleFromFs(locale) {
    const norm = normalizeLocale(locale, '');
    if (!norm || !SUPPORTED_LOCALE_SET.has(norm)) return false;
    if (typeof require !== 'function' || typeof __dirname !== 'string') return false;
    try {
      const fs = require('node:fs');
      const path = require('node:path');
      const filePath = path.resolve(__dirname, '..', '..', 'locales', `${norm}.json`);
      if (!fs.existsSync(filePath)) return false;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      return registerLocaleBundle(norm, parsed);
    } catch {
      return false;
    }
  }

  tryLoadBuiltinFromGlobal();
  if (!bundles.has('zh-CN')) loadLocaleBundleFromFs('zh-CN');
  if (!bundles.has('en')) loadLocaleBundleFromFs('en');

  let currentLocale = 'zh-CN';

  function setLocale(locale) {
    const norm = normalizeLocale(locale, 'zh-CN');
    currentLocale = norm;
    if (!bundles.has(norm)) {
      loadLocaleBundleFromFs(norm);
    }
    return currentLocale;
  }

  function getLocale() {
    return currentLocale;
  }

  async function ensureLocaleLoaded(locale, loader) {
    const norm = normalizeLocale(locale, '');
    if (!norm || !SUPPORTED_LOCALE_SET.has(norm)) return false;
    if (bundles.has(norm)) return true;
    if (loadLocaleBundleFromFs(norm)) return true;
    if (typeof loader !== 'function') return false;
    if (pendingLoads.has(norm)) return pendingLoads.get(norm);
    const p = Promise.resolve()
      .then(() => loader(norm))
      .then((res) => {
        const dict = res && typeof res === 'object' && res.bundle && typeof res.bundle === 'object'
          ? res.bundle
          : res;
        return registerLocaleBundle(norm, dict);
      })
      .catch(() => false)
      .finally(() => {
        pendingLoads.delete(norm);
      });
    pendingLoads.set(norm, p);
    return p;
  }

  function formatTemplate(template, vars) {
    const str = String(template);
    if (!vars || typeof vars !== 'object') return str;
    return str.replace(/\{([a-zA-Z0-9_.-]+)\}/g, (match, name) => {
      if (Object.prototype.hasOwnProperty.call(vars, name) && vars[name] !== undefined && vars[name] !== null) {
        return String(vars[name]);
      }
      return match;
    });
  }

  function lookupRawMessage(key, localeOverride) {
    const k = String(key || '');
    if (!k) return '';
    const norm = normalizeLocale(localeOverride || currentLocale, 'zh-CN');
    const order = [norm];
    if (norm !== 'en') order.push('en');
    if (norm !== 'zh-CN') order.push('zh-CN');
    for (const loc of order) {
      const b = bundles.get(loc);
      if (b && Object.prototype.hasOwnProperty.call(b, k) && typeof b[k] === 'string' && b[k].length > 0) {
        return b[k];
      }
    }
    return k;
  }

  function t(key, vars, localeOverride) {
    const raw = lookupRawMessage(key, localeOverride);
    return formatTemplate(raw, vars);
  }

  function pickLocaleText(val, fallback = '', localeOverride) {
    if (typeof val === 'string') return val;
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      const rawLoc = String(localeOverride || currentLocale || '').trim();
      const norm = normalizeLocale(rawLoc, 'zh-CN');
      if (rawLoc && typeof val[rawLoc] === 'string' && val[rawLoc]) return val[rawLoc];
      if (typeof val[norm] === 'string' && val[norm]) return val[norm];
      const prefix = norm.split('-')[0];
      if (prefix && typeof val[prefix] === 'string' && val[prefix]) return val[prefix];
      if (norm !== 'en' && norm !== 'zh-CN' && norm !== 'zh-TW') {
        if (typeof val.en === 'string' && val.en) return val.en;
        if (typeof val['en-US'] === 'string' && val['en-US']) return val['en-US'];
      }
      if (norm === 'zh-TW') {
        if (typeof val['zh-CN'] === 'string' && val['zh-CN']) return val['zh-CN'];
        if (typeof val.en === 'string' && val.en) return val.en;
      } else if (norm === 'zh-CN') {
        if (typeof val['zh-CN'] === 'string' && val['zh-CN']) return val['zh-CN'];
        if (typeof val.en === 'string' && val.en) return val.en;
      } else {
        if (typeof val.en === 'string' && val.en) return val.en;
        if (typeof val['en-US'] === 'string' && val['en-US']) return val['en-US'];
        if (typeof val['zh-CN'] === 'string' && val['zh-CN']) return val['zh-CN'];
      }
      const first = Object.values(val).find((item) => typeof item === 'string' && item.trim());
      if (first) return String(first);
    }
    return fallback;
  }

  return {
    SUPPORTED_LOCALES,
    normalizeLocale,
    isZhLocale,
    isEnLocale,
    detectNativeClientI18n,
    getNativeClientI18nState,
    resolveHostLocale,
    registerLocaleBundle,
    hasLocaleBundle,
    getLocaleBundle,
    loadLocaleBundleFromFs,
    ensureLocaleLoaded,
    setLocale,
    getLocale,
    t,
    pickLocaleText,
    formatTemplate
  };
});
