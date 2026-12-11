'use strict';

const zhCN = require('../locales/zh-CN.json');
const enUS = require('../locales/en.json');

const BUNDLES = {
  'zh-CN': zhCN,
  en: enUS
};

function normalizeLocale(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (s === 'en' || s.startsWith('en-') || s.startsWith('en_')) return 'en';
  if (s.startsWith('zh')) return 'zh-CN';
  return '';
}

function extractLocaleFromState(raw) {
  if (!raw) return '';
  if (typeof raw === 'string') return normalizeLocale(raw);
  if (typeof raw === 'object') {
    const target = raw.value && typeof raw.value === 'object' ? raw.value : raw;
    return normalizeLocale(target.locale || target.bcp47 || target.lang || target.language || '');
  }
  return '';
}

function resolveLocale(ctx, cachedHostLocale, doc) {
  if (cachedHostLocale) {
    const n = normalizeLocale(cachedHostLocale);
    if (n) return n;
  }
  const fromState = extractLocaleFromState(ctx?.state?.get?.('state:host.locale@1'));
  if (fromState) return fromState;
  const fromCtx = normalizeLocale(ctx?.locale || ctx?.i18n?.locale);
  if (fromCtx) return fromCtx;
  const fromDoc = normalizeLocale(doc?.documentElement?.lang);
  if (fromDoc) return fromDoc;
  return 'zh-CN';
}

function t(locale, key, vars) {
  const norm = normalizeLocale(locale) || 'zh-CN';
  const bundle = BUNDLES[norm] || BUNDLES['zh-CN'];
  let text = Object.prototype.hasOwnProperty.call(bundle, key)
    ? bundle[key]
    : (Object.prototype.hasOwnProperty.call(BUNDLES.en, key) ? BUNDLES.en[key] : key);
  if (vars && typeof vars === 'object') {
    text = String(text).replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k) => (
      Object.prototype.hasOwnProperty.call(vars, k) && vars[k] != null ? String(vars[k]) : ''
    ));
  }
  return text;
}

module.exports = {
  BUNDLES,
  normalizeLocale,
  extractLocaleFromState,
  resolveLocale,
  t
};
