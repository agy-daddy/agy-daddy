'use strict';

const zhCN = require('../locales/zh-CN.json');
const enUS = require('../locales/en.json');

function extractLocaleFromState(val) {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object') {
    return String(val.locale || val.lang || val.value || '');
  }
  return '';
}

function normalizeLocaleTag(raw) {
  const s = String(raw || '').trim().toLowerCase();
  return s.startsWith('en') ? 'en' : 'zh-CN';
}

function resolveInitialLocale(doc, ctxOrLocale) {
  if (typeof ctxOrLocale === 'string') {
    return normalizeLocaleTag(ctxOrLocale);
  }
  const stateLocale = extractLocaleFromState(ctxOrLocale?.state?.get?.('state:host.locale@1'));
  const raw = stateLocale
    || doc?.documentElement?.getAttribute?.('lang')
    || globalThis.navigator?.language
    || 'zh-CN';
  return normalizeLocaleTag(raw);
}

function pickLocaleBundle(doc, ctxOrLocale) {
  return resolveInitialLocale(doc, ctxOrLocale) === 'en' ? enUS : zhCN;
}

function formatText(template, vars = {}) {
  let out = String(template || '');
  for (const [k, v] of Object.entries(vars)) {
    out = out.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v ?? ''));
  }
  return out;
}

function createTranslator(doc, ctxOrLocale) {
  let activeLocale = resolveInitialLocale(doc, ctxOrLocale);
  function t(key, vars) {
    const bundle = activeLocale === 'en' ? enUS : zhCN;
    const raw = bundle[key] !== undefined ? bundle[key] : (zhCN[key] !== undefined ? zhCN[key] : key);
    return vars ? formatText(raw, vars) : String(raw);
  }
  t.setLocale = (nextRaw) => {
    const nextLocale = normalizeLocaleTag(extractLocaleFromState(nextRaw) || nextRaw);
    if (nextLocale === activeLocale) return false;
    activeLocale = nextLocale;
    return true;
  };
  t.getLocale = () => activeLocale;
  return t;
}

module.exports = {
  zhCN,
  enUS,
  extractLocaleFromState,
  normalizeLocaleTag,
  pickLocaleBundle,
  formatText,
  createTranslator
};
