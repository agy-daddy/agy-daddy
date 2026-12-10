'use strict';

const zhCN = require('../locales/zh-CN.json');
const en = require('../locales/en.json');

const DICTS = {
  'zh-CN': zhCN,
  zh: zhCN,
  en
};

function extractLocaleFromState(val) {
  if (!val) return '';
  if (typeof val === 'string') return val.trim();
  const obj = val && typeof val.value === 'object' && val.value !== null ? val.value : val;
  if (!obj || typeof obj !== 'object') return '';
  return String(obj.bcp47 || obj.locale || obj.lang || '').trim();
}

function normalizeLocale(raw) {
  const lang = String(raw || '').trim().toLowerCase();
  if (!lang || lang.startsWith('zh')) return 'zh-CN';
  return 'en';
}

function detectLocale(doc, hostLocale = '') {
  try {
    const rawHost = String(hostLocale || '').trim();
    if (rawHost) return normalizeLocale(rawHost);
    const lang = String(
      doc?.documentElement?.lang ||
      globalThis.navigator?.language ||
      'zh-CN'
    ).toLowerCase();
    return normalizeLocale(lang);
  } catch {
    return 'zh-CN';
  }
}

function createTranslator(docOrLocale, opts = {}) {
  const getOverride = typeof opts?.getLocale === 'function' ? opts.getLocale : null;
  const getLocale = () => {
    if (typeof docOrLocale === 'string') {
      return DICTS[docOrLocale] ? docOrLocale : normalizeLocale(docOrLocale);
    }
    const override = getOverride ? getOverride() : '';
    if (override) return normalizeLocale(override);
    return detectLocale(docOrLocale);
  };

  return function t(key, vars = null) {
    const locale = getLocale();
    const dict = DICTS[locale] || zhCN;
    let text = dict[key] || zhCN[key] || en[key] || key;
    if (vars && typeof vars === 'object') {
      for (const [k, v] of Object.entries(vars)) {
        text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v ?? ''));
      }
    }
    return text;
  };
}

module.exports = {
  extractLocaleFromState,
  normalizeLocale,
  detectLocale,
  createTranslator
};
