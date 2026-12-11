// @ts-check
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
  if (typeof ctx?.state?.get === 'function') {
    let rawState = null;
    try {
      rawState = ctx.state.get('state:host.locale@1');
    } catch {}
    if (rawState && typeof rawState.then === 'function') {
      rawState.catch(() => {});
    } else {
      const fromState = extractLocaleFromState(rawState);
      if (fromState) return fromState;
    }
  }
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

function translateAlertMessage(locale, alert) {
  if (!alert) return '';
  const norm = normalizeLocale(locale) || 'zh-CN';
  if (norm === 'zh-CN' && alert.message) return alert.message;
  const code = String(alert.code || '').trim();
  if (code === 'cache_drop' || code === 'cache_warn_drop' || code === 'compressed') {
    return t(norm, `alert.code.${code}`);
  }
  if (code === 'cache_cliff') {
    const m = String(alert.message || '').match(/>=\s*([0-9.]+[A-Za-z%]*)/);
    return m ? `${t(norm, 'alert.cliff328k').split('(')[0].trim()} (>=${m[1]})` : t(norm, 'alert.cliff328k');
  }
  if (code === 'cache_warn') {
    return t(norm, 'alert.warn240k');
  }
  return alert.message || '';
}

function translateCacheDiag(locale, diag) {
  if (!diag || typeof diag !== 'object') return { label: '--', reason: '' };
  const norm = normalizeLocale(locale) || 'zh-CN';
  if (norm === 'zh-CN') {
    return { label: diag.label || '--', reason: diag.reason || '' };
  }
  switch (diag.state) {
    case 'idle':
      return { label: t(norm, 'cache.idle'), reason: t(norm, 'cache.reason.idle') };
    case 'cold_start':
      return { label: t(norm, 'cache.coldStart'), reason: t(norm, 'cache.reason.coldStart') };
    case 'critical_drop':
      return {
        label: t(norm, 'cache.criticalDrop'),
        reason: /压缩|compact/i.test(String(diag.reason || ''))
          ? t(norm, 'cache.reason.criticalDropCompressed')
          : t(norm, 'cache.reason.criticalDropDefault')
      };
    case 'warn_drop':
      return { label: t(norm, 'cache.warnDrop'), reason: t(norm, 'cache.reason.warnDrop') };
    case 'healthy':
      return { label: t(norm, 'cache.healthy'), reason: t(norm, 'cache.reason.healthy') };
    default:
      return { label: diag.label || '--', reason: diag.reason || '' };
  }
}

module.exports = {
  BUNDLES,
  normalizeLocale,
  extractLocaleFromState,
  resolveLocale,
  t,
  translateAlertMessage,
  translateCacheDiag
};
