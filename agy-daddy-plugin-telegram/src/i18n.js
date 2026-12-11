// @ts-check
'use strict';

const enDict = require('../locales/en.json');
const zhDict = require('../locales/zh-CN.json');

function extractLocale(val) {
  if (!val) return '';
  if (typeof val === 'string') return val.trim();
  const obj = val && typeof val.value === 'object' && val.value !== null ? val.value : val;
  if (!obj || typeof obj !== 'object') return '';
  return String(obj.bcp47 || obj.locale || obj.lang || '').trim();
}

function normalizeLang(localeOrHost) {
  if (localeOrHost && typeof localeOrHost === 'object' && typeof localeOrHost.state?.get === 'function') {
    const raw = extractLocale(localeOrHost.state.get('state:host.locale@1'));
    return raw.toLowerCase().startsWith('en') ? 'en' : 'zh-CN';
  }
  const raw = extractLocale(localeOrHost);
  return raw.toLowerCase().startsWith('en') ? 'en' : 'zh-CN';
}

/** @param {string} key @param {any} [paramsOrLocale] @param {any} [maybeLocale] */
function t(key, paramsOrLocale = {}, maybeLocale) {
  let params = paramsOrLocale;
  let locale = maybeLocale;
  if (
    typeof paramsOrLocale === 'string'
    || (paramsOrLocale && typeof paramsOrLocale === 'object' && typeof paramsOrLocale.state?.get === 'function')
  ) {
    locale = paramsOrLocale;
    params = {};
  }
  const lang = normalizeLang(locale);
  const dict = lang === 'en' ? enDict : zhDict;
  let tpl = dict[key] || enDict[key] || key;
  if (params && typeof params === 'object') {
    for (const [k, v] of Object.entries(params)) {
      tpl = tpl.split(`{${k}}`).join(String(v ?? ''));
    }
  }
  return tpl;
}

module.exports = {
  enDict,
  zhDict,
  extractLocale,
  normalizeLang,
  t
};
