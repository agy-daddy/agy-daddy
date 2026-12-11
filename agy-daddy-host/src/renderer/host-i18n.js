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
