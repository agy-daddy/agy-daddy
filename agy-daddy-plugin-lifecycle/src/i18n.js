'use strict';

const zhCN = require('../locales/zh-CN.json');
const en = require('../locales/en.json');

const DICTS = {
  'zh-CN': zhCN,
  zh: zhCN,
  en
};

function detectLocale(doc) {
  try {
    const lang = String(
      doc?.documentElement?.lang ||
      globalThis.navigator?.language ||
      'zh-CN'
    ).toLowerCase();
    if (lang.startsWith('zh')) return 'zh-CN';
    return 'en';
  } catch {
    return 'zh-CN';
  }
}

function createTranslator(docOrLocale) {
  const locale = typeof docOrLocale === 'string'
    ? (DICTS[docOrLocale] ? docOrLocale : 'zh-CN')
    : detectLocale(docOrLocale);
  const dict = DICTS[locale] || zhCN;

  return function t(key, vars = null) {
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
  detectLocale,
  createTranslator
};
