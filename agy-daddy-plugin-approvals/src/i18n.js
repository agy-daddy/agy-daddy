'use strict';

const LOCALE_ZH_CN = require('../locales/zh-CN.json');
const LOCALE_EN = require('../locales/en.json');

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
  const rawHost = String(hostLocale || '').trim();
  if (rawHost) return normalizeLocale(rawHost);
  const lang = String(
    doc?.documentElement?.lang ||
    globalThis.navigator?.language ||
    'zh-CN'
  ).trim().toLowerCase();
  return normalizeLocale(lang);
}

function createTranslator(docOrLocale, opts = {}) {
  const getOverride = typeof opts?.getLocale === 'function' ? opts.getLocale : null;
  const getLocale = () => {
    if (typeof docOrLocale === 'string') return normalizeLocale(docOrLocale);
    const override = getOverride ? getOverride() : '';
    if (override) return normalizeLocale(override);
    return detectLocale(docOrLocale);
  };

  return function t(key, vars = {}) {
    const locale = getLocale();
    const dict = locale === 'en' ? LOCALE_EN : LOCALE_ZH_CN;
    let template = Object.prototype.hasOwnProperty.call(dict, key)
      ? dict[key]
      : (Object.prototype.hasOwnProperty.call(LOCALE_ZH_CN, key) ? LOCALE_ZH_CN[key] : key);
    if (vars && typeof vars === 'object') {
      for (const [k, v] of Object.entries(vars)) {
        template = template.replaceAll(`{${k}}`, String(v ?? ''));
      }
    }
    return template;
  };
}

function formatChannelLabel(t, channel) {
  const c = String(channel || '').trim().toLowerCase();
  if (c === 'desktop') return t('channel.desktop');
  if (c === 'telegram') return t('channel.telegram');
  if (c === 'web') return t('channel.web');
  if (c === 'remote' || c === 'mobile') return t('channel.remote');
  if (c === 'timer') return t('channel.timer');
  if (c === 'host') return t('channel.host');
  return channel || t('channel.host');
}

module.exports = {
  extractLocaleFromState,
  normalizeLocale,
  detectLocale,
  createTranslator,
  formatChannelLabel
};
