// @ts-check
'use strict';

const LOCALE_DICTS = Object.freeze({
  'zh-CN': require('../locales/zh-CN.json'),
  'zh-TW': require('../locales/zh-TW.json'),
  en: require('../locales/en.json'),
  ja: require('../locales/ja.json'),
  ko: require('../locales/ko.json'),
  es: require('../locales/es.json'),
  pt: require('../locales/pt.json'),
  fr: require('../locales/fr.json'),
  ru: require('../locales/ru.json'),
  it: require('../locales/it.json')
});

const SUPPORTED_LOCALES = Object.freeze(Object.keys(LOCALE_DICTS));

/**
 * Aligns with agy-daddy-host/src/renderer/host-i18n.js normalizeLocale.
 * @param {string} [raw]
 * @param {string} [fallback]
 * @returns {string}
 */
function normalizeQuotaLocale(raw, fallback = '') {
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

/**
 * @param {string} [locale]
 * @returns {Record<string, string>}
 */
function getLocaleDict(locale = 'zh-CN') {
  const norm = normalizeQuotaLocale(locale, 'zh-CN');
  return LOCALE_DICTS[norm] || LOCALE_DICTS.en || LOCALE_DICTS['zh-CN'];
}

/**
 * Lookup with fallback chain: target -> en -> zh-CN -> fallbackOrVars.
 * @param {string} locale
 * @param {string} key
 * @param {string | Record<string, any>} [fallbackOrVars]
 * @param {Record<string, any> | null} [varsArg]
 * @returns {string}
 */
function t(locale, key, fallbackOrVars = '', varsArg = null) {
  const norm = normalizeQuotaLocale(locale, 'zh-CN');
  const order = [norm];
  if (norm !== 'en') order.push('en');
  if (norm !== 'zh-CN') order.push('zh-CN');

  /** @type {string | null} */
  let text = null;
  for (const loc of order) {
    const dict = LOCALE_DICTS[loc];
    if (dict && Object.prototype.hasOwnProperty.call(dict, key) && typeof dict[key] === 'string' && dict[key].length > 0) {
      text = dict[key];
      break;
    }
  }

  let vars = varsArg;
  if (fallbackOrVars && typeof fallbackOrVars === 'object') {
    vars = fallbackOrVars;
  } else if (text === null && typeof fallbackOrVars === 'string') {
    text = fallbackOrVars;
  }

  if (text === null || text === undefined) text = '';
  if (vars && typeof vars === 'object') {
    text = String(text).replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k) => (
      Object.prototype.hasOwnProperty.call(vars, k) && vars[k] != null ? String(vars[k]) : ''
    ));
  }
  return String(text);
}

/**
 * Extract and normalize locale from host sticky state `state:host.locale@1`.
 * @param {any} raw
 * @returns {string}
 */
function extractLocaleFromState(raw) {
  if (!raw) return '';
  if (typeof raw === 'string') return normalizeQuotaLocale(raw);
  if (typeof raw === 'object') {
    const target = raw.value && typeof raw.value === 'object' ? raw.value : raw;
    return normalizeQuotaLocale(target.locale || target.bcp47 || target.lang || target.language || '');
  }
  return '';
}

module.exports = {
  LOCALE_DICTS,
  SUPPORTED_LOCALES,
  normalizeQuotaLocale,
  extractLocaleFromState,
  getLocaleDict,
  t
};
