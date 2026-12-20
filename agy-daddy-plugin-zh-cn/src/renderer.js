'use strict';

const {
  DEFAULT_LANG,
  BRAND_TITLE_MODES,
  normalizeLang,
  getLanguageMeta,
  hasLanguageDictionary,
  registerLanguagePack,
  normalizeBrandTitleMode,
  isProtectedPathOrCode,
  parseCustomRules,
  translateText,
  isEnglishLabelPreserved,
  isModelOptionLabel
} = require('./dictionary');
const {
  THINKING_TRANSLATION_MODES,
  THINKING_TARGET_LANG_FOLLOW,
  DEFAULT_THINKING_API_MODEL,
  normalizeThinkingTranslationMode,
  normalizeThinkingDisplayMode,
  normalizeThinkingTargetLang
} = require('./cot-utils');
const {
  createCotOverlayController
} = require('./cot-overlay');

const DEFAULT_FRAME_NODE_BUDGET = 450;
const CHAT_PROSE_SKIP_TAGS = new Set([
  'P', 'PRE', 'CODE', 'UL', 'OL', 'LI', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH',
  'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'A', 'STRONG', 'EM', 'IMG', 'SVG', 'PATH', 'HR', 'BR'
]);

const NATIVE_ZH_SENTINELS = Object.freeze([
  '文件路径面包屑导航',
  '按轮次',
  '此计算机'
]);
const NATIVE_SAMPLE_MESSAGE_IDS = Object.freeze(['3413783541743956796', '3802460563478851898']);
const ENGLISH_SAMPLE_MESSAGES = new Set(['settings', 'setting', 'close', 'back to home', 'back to app']);
const SUPPORTED_NATIVE_LOCALES = new Set(['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'pt', 'fr', 'ru', 'it']);

let disposers = [];

function containsCjk(text) {
  return /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/.test(String(text || ''));
}

function isNativeChineseProtectedText(text) {
  const s = String(text || '');
  if (!s) return false;
  if (containsCjk(s)) return true;
  for (const sentinel of NATIVE_ZH_SENTINELS) {
    if (s.includes(sentinel)) return true;
  }
  return false;
}

function normalizeNativeLocaleTag(raw, fallback = '') {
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
  for (const code of ['en', 'ja', 'ko', 'es', 'pt', 'fr', 'ru', 'it']) {
    if (lower === code || lower.startsWith(`${code}-`)) return code;
  }
  return fallback;
}

function extractLoadedNativeI18nLocales(perf) {
  const locales = [];
  try {
    const entries = typeof perf?.getEntriesByType === 'function' ? perf.getEntriesByType('resource') : [];
    if (!Array.isArray(entries)) return locales;
    for (const entry of entries) {
      const m = String(entry?.name || '').match(/\/i18n\/([a-zA-Z0-9_-]+)\.json(?:$|\?)/i);
      if (m && m[1]) {
        const norm = normalizeNativeLocaleTag(m[1], '');
        if (norm && !locales.includes(norm)) locales.push(norm);
      }
    }
  } catch {}
  return locales;
}

function nativeSampleMatchesLocale(locale, message) {
  const s = String(message || '').trim();
  if (!s) return false;
  if (locale === 'zh-CN' || locale === 'zh-TW') return containsCjk(s);
  if (locale === 'ja') return /[\u3040-\u30ff\u4e00-\u9fff]/.test(s);
  if (locale === 'ko') return /[\uac00-\ud7af]/.test(s);
  if (locale === 'ru') return /[\u0400-\u04ff]/.test(s);
  return !ENGLISH_SAMPLE_MESSAGES.has(s.toLowerCase());
}

/**
 * Zero-patch runtime detection of official Antigravity native i18n state.
 * Prefers host-exposed `window.__AGY_HOST_I18N__.detectNativeClientI18n` and
 * falls back to plugin-side multi-signal corroboration.
 */
function detectNativeClientI18nState(env = {}) {
  const win = env.window !== undefined ? env.window : (typeof globalThis !== 'undefined' ? globalThis.window : null);
  const doc = env.document !== undefined ? env.document : (typeof globalThis !== 'undefined' ? globalThis.document : null);
  const perf = env.performance !== undefined ? env.performance : (win?.performance || (typeof globalThis !== 'undefined' ? globalThis.performance : null));
  const hostI18n = env.hostI18n !== undefined ? env.hostI18n : (win?.__AGY_HOST_I18N__ || globalThis.__AGY_HOST_I18N__);

  if (hostI18n && typeof hostI18n.detectNativeClientI18n === 'function') {
    try {
      const hostRes = hostI18n.detectNativeClientI18n({ window: win, document: doc, performance: perf });
      if (hostRes && typeof hostRes === 'object') {
        const locale = hostRes.locale || null;
        const active = Boolean(hostRes.active && locale && locale !== 'en');
        const isZh = Boolean(active && (hostRes.isZh || locale === 'zh-CN' || locale === 'zh-TW'));
        return {
          active,
          locale: active ? locale : null,
          isZh,
          reason: String(hostRes.reason || (active ? 'native-locale-active' : 'inactive')),
          source: 'host',
          signals: hostRes.signals || {}
        };
      }
    } catch {}
  }

  let rawUiLanguage = '';
  try { rawUiLanguage = String(win?.chrome?.i18n?.getUILanguage?.() || '').trim(); } catch {}
  let rawHtmlLang = '';
  try { rawHtmlLang = String(doc?.documentElement?.lang || '').trim(); } catch {}

  const uiLocale = normalizeNativeLocaleTag(rawUiLanguage, '');
  const htmlLocale = normalizeNativeLocaleTag(rawHtmlLang, '');
  const loadedI18nLocales = extractLoadedNativeI18nLocales(perf);

  let sampleMessage = '';
  let hasGetMessage = false;
  try {
    if (typeof win?.chrome?.i18n?.getMessage === 'function') {
      hasGetMessage = true;
      for (const id of NATIVE_SAMPLE_MESSAGE_IDS) {
        const candidateMsg = String(win.chrome.i18n.getMessage(id) || '').trim();
        if (candidateMsg) {
          sampleMessage = candidateMsg;
          break;
        }
      }
    }
  } catch {}

  const sampleConfirmsUiLocale = Boolean(
    uiLocale && SUPPORTED_NATIVE_LOCALES.has(uiLocale) && nativeSampleMatchesLocale(uiLocale, sampleMessage)
  );
  let candidate = '';
  if (uiLocale && SUPPORTED_NATIVE_LOCALES.has(uiLocale)) {
    const corroborated = Boolean(htmlLocale && htmlLocale === uiLocale)
      || loadedI18nLocales.includes(uiLocale)
      || sampleConfirmsUiLocale;
    if (corroborated) candidate = uiLocale;
  } else if (!rawUiLanguage && htmlLocale && SUPPORTED_NATIVE_LOCALES.has(htmlLocale)) {
    candidate = htmlLocale;
  }

  let active = false;
  let reason = 'inactive';
  if (candidate && candidate !== 'en') {
    if (hasGetMessage && sampleMessage && !nativeSampleMatchesLocale(candidate, sampleMessage)) {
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
    reason = SUPPORTED_NATIVE_LOCALES.has(uiLocale || htmlLocale) ? 'insufficient-signals' : 'unsupported-locale';
  }

  const locale = active ? candidate : null;
  const isZh = Boolean(locale && (locale === 'zh-CN' || locale === 'zh-TW'));
  return {
    active,
    locale,
    isZh,
    reason,
    source: 'plugin-fallback',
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

/**
 * Resolves Plan B coexistence mode from plugin config + detected official native i18n state.
 */
function resolveCoexistencePlan(cfg = {}, nativeState = null) {
  const configuredLang = normalizeLang(cfg.lang, DEFAULT_LANG);
  const overrideNativeI18n = Boolean(cfg.overrideNativeI18n);
  const active = Boolean(nativeState && nativeState.active && nativeState.locale && nativeState.locale !== 'en');

  if (overrideNativeI18n) {
    return {
      mode: 'override',
      effectiveLang: configuredLang,
      supplementOnly: false,
      skipUiTranslation: configuredLang === 'en',
      keepCot: true,
      nativeLocale: active ? nativeState.locale : null
    };
  }
  if (active && nativeState.isZh) {
    const nativePluginLang = nativeState.locale === 'zh-TW' ? 'zh-TW' : (configuredLang === 'zh-TW' ? 'zh-TW' : 'zh');
    return {
      mode: 'native-zh-supplement',
      effectiveLang: nativePluginLang,
      supplementOnly: true,
      skipUiTranslation: false,
      keepCot: true,
      nativeLocale: nativeState.locale
    };
  }
  if (active) {
    return {
      mode: 'native-other-yield',
      effectiveLang: configuredLang,
      supplementOnly: false,
      skipUiTranslation: true,
      keepCot: true,
      nativeLocale: nativeState.locale
    };
  }
  return {
    mode: 'fallback-full',
    effectiveLang: configuredLang,
    supplementOnly: false,
    skipUiTranslation: configuredLang === 'en',
    keepCot: true,
    nativeLocale: null
  };
}

function isChatMessageContainer(el) {
  if (!el || typeof el.getAttribute !== 'function') return false;
  const testId = String(el.getAttribute('data-testid') || '').toLowerCase();
  return testId === 'agent-response' || testId === 'user-message';
}

function hasEditableAncestor(node) {
  let cur = node?.parentElement || node?.parentNode || null;
  while (cur) {
    if (isEditableElement(cur)) return true;
    cur = cur.parentElement || cur.parentNode || null;
  }
  return false;
}

function isProtectedV242Element(el) {
  if (!el || typeof el.getAttribute !== 'function') return false;
  const testId = String(el.getAttribute('data-testid') || '').toLowerCase();
  if (
    testId.startsWith('rc-pairing-code') ||
    testId.startsWith('rc-qr-code') ||
    testId === 'webview-picked-element-preview' ||
    testId === 'webview-picked-element-selector' ||
    testId === 'webview-picked-element-url'
  ) {
    return true;
  }
  const cls = String(el.className || '');
  if (/\b(?:rc-pairing-code|rc-qr-code|webview-picked-element-(?:preview|selector|url))\b/i.test(cls)) {
    return true;
  }
  return false;
}

function isInteractiveChatWidgetNode(el) {
  if (!el || (el.nodeType !== undefined && el.nodeType !== 1) || typeof el.getAttribute !== 'function') {
    return false;
  }
  const testId = String(el.getAttribute('data-testid') || '').toLowerCase();
  if (testId.startsWith('chat-automation-card') || testId.startsWith('webview-picked-element')) {
    return true;
  }
  const cls = String(el.className || '');
  if (/\b(?:chat-automation-card|webview-picked-element)(?:-[a-z0-9_-]+)?\b/i.test(cls)) {
    return true;
  }
  return false;
}

function isProtectedContainer(el) {
  let cur = el;
  while (cur) {
    if (cur.id === 'agy-daddy-host' || cur.id === 'agy-native-settings-mount') return true;
    const tag = String(cur.tagName || cur.nodeName || '').toUpperCase();
    if (tag === 'CODE' || tag === 'PRE' || tag === 'SCRIPT' || tag === 'STYLE') {
      return true;
    }
    if (typeof cur.getAttribute === 'function' && (cur.getAttribute('data-uri') || cur.getAttribute('data-agy-no-translate') === '1' || isProtectedV242Element(cur))) {
      return true;
    }
    cur = cur.parentElement || cur.parentNode || null;
  }
  return false;
}

function isEditableElement(el) {
  if (!el || typeof el.getAttribute !== 'function') return false;
  const ce = el.getAttribute('contenteditable');
  if (ce !== null && ce !== undefined) {
    const norm = String(ce).trim().toLowerCase();
    if (norm === '' || norm === 'true' || norm === 'plaintext-only') return true;
  }
  if (el.getAttribute('data-lexical-editor') === 'true') return true;
  return false;
}

function isProtectedDomNode(el) {
  let cur = el;
  while (cur) {
    if (cur.id === 'agy-daddy-host' || cur.id === 'agy-native-settings-mount') return true;
    const tag = String(cur.tagName || cur.nodeName || '').toUpperCase();
    if (tag === 'CODE' || tag === 'PRE' || tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SCRIPT' || tag === 'STYLE' || isEditableElement(cur)) {
      return true;
    }
    if (typeof cur.getAttribute === 'function' && (cur.getAttribute('data-uri') || cur.getAttribute('data-agy-no-translate') === '1' || isProtectedV242Element(cur))) {
      return true;
    }
    cur = cur.parentElement || cur.parentNode || null;
  }
  return false;
}

function getCascadeIdFromRow(el) {
  let cur = el;
  while (cur) {
    if (typeof cur.getAttribute === 'function') {
      const cid = cur.getAttribute('data-cascade-id') || cur.getAttribute('data-conversation-id');
      if (cid) return cid;
    }
    cur = cur.parentElement || cur.parentNode || null;
  }
  return '';
}

function isThinkingTriggerAttrNode(el) {
  if (!el || (el.nodeType !== undefined && el.nodeType !== 1) || typeof el.getAttribute !== 'function') {
    return false;
  }
  const testId = String(el.getAttribute('data-testid') || '').toLowerCase();
  return testId.includes('thinking') || testId.includes('thought');
}

function isThinkingNode(el, sourceText = '') {
  if (/^(?:Thought\s+for\b|Thinking\b)/i.test(String(sourceText || '').trim())) {
    return true;
  }
  let cur = el;
  while (cur) {
    if (typeof cur.getAttribute === 'function') {
      const testId = String(cur.getAttribute('data-testid') || '').toLowerCase();
      if (testId.includes('thinking') || testId.includes('thought')) return true;
    }
    const cls = String(cur.className || '').toLowerCase();
    if (cls.includes('thinking') || cls.includes('thought')) return true;
    cur = cur.parentElement || cur.parentNode || null;
  }
  return false;
}

const NON_TITLE_AREA_TESTIDS = new Set([
  'agent-input-box',
  'autoscroll-viewport',
  'turn-cards-container',
  'agent-response',
  'user-message',
  'settings-dialog'
]);

const NON_TITLE_AREA_ROLES = new Set(['dialog', 'menu', 'listbox', 'textbox']);

function isNonTitleConversationArea(el) {
  if (!el) return false;
  if (isEditableElement(el)) return true;
  if (typeof el.getAttribute === 'function') {
    const testId = String(el.getAttribute('data-testid') || '').toLowerCase();
    if (NON_TITLE_AREA_TESTIDS.has(testId)) return true;
    const role = String(el.getAttribute('role') || '').toLowerCase();
    if (NON_TITLE_AREA_ROLES.has(role)) return true;
  }
  const cls = String(el.className || '');
  if (/\b(?:surface-composer|agy-composer-footer)\b/.test(cls)) return true;
  return false;
}

function isInsideSidebarList(el) {
  let cur = el;
  while (cur) {
    const tag = String(cur.tagName || cur.nodeName || '').toUpperCase();
    if (tag === 'ASIDE' || tag === 'NAV') return true;
    if (typeof cur.getAttribute === 'function') {
      const testId = String(cur.getAttribute('data-testid') || '').toLowerCase();
      if (
        testId === 'sidebar-panel' ||
        testId === 'conversation-list' ||
        testId === 'conversation-row-sidebar' ||
        testId === 'conversation-list-row'
      ) {
        return true;
      }
      const role = String(cur.getAttribute('role') || '').toLowerCase();
      if (role === 'navigation' || role === 'list' || role === 'listitem') return true;
    }
    cur = cur.parentElement || cur.parentNode || null;
  }
  return false;
}

function isConversationTitleNode(el) {
  let cur = el;
  while (cur) {
    if (isNonTitleConversationArea(cur)) return false;
    if (typeof cur.getAttribute === 'function') {
      const testId = cur.getAttribute('data-testid');
      if (
        testId === 'conversation-list-row' ||
        testId === 'conversation-row-sidebar' ||
        testId === 'conversation-title'
      ) {
        return true;
      }
      if ((cur.getAttribute('data-cascade-id') || cur.getAttribute('data-conversation-id')) && isInsideSidebarList(cur)) {
        return true;
      }
    }
    cur = cur.parentElement || cur.parentNode || null;
  }
  return false;
}

function isBrandTitleText(text) {
  return /^antigravity$/i.test(String(text || '').trim());
}

function isSingleBrandTextNode(tn, ownerEl) {
  if (!ownerEl) return false;
  if (typeof ownerEl.getAttribute === 'function' && ownerEl.getAttribute('data-testid') === 'brand-title') {
    return true;
  }
  const elChildren = Array.from(ownerEl.children || []);
  if (elChildren.length > 0) return false;
  const childNodes = Array.from(ownerEl.childNodes || []);
  for (const child of childNodes) {
    if (child && child.nodeType === 3 && child !== tn && String(child.nodeValue || '').trim()) {
      return false;
    }
  }
  return true;
}

function isModelOrPermissionContext(el, origAttrs = null) {
  let cur = el;
  let depth = 0;
  while (cur && depth < 8) {
    if (typeof cur.getAttribute === 'function') {
      const testId = String(cur.getAttribute('data-testid') || '').toLowerCase();
      const id = String(cur.id || '').toLowerCase();
      const attrMap = origAttrs ? origAttrs.get(cur) : null;
      const rawAria = attrMap?.get('aria-label')?.orig || cur.getAttribute('aria-label') || '';
      const rawTitle = attrMap?.get('title')?.orig || cur.getAttribute('title') || '';
      const ariaLabel = String(rawAria).toLowerCase();
      const titleAttr = String(rawTitle).toLowerCase();
      const combined = `${testId} ${id} ${ariaLabel} ${titleAttr} ${String(cur.className || '').toLowerCase()}`;
      if (
        /(?:select[-_ ]?model|choose[-_ ]?model|orchestrator|model[-_ ]?(?:selector|option|picker|list|dropdown|menu|button|trigger)|permission|execution[-_ ]?policy|review[-_ ]?policy|preset[-_ ]?selector|mode[-_ ]?(?:option|selector|picker))/.test(combined)
      ) {
        return true;
      }
      const role = String(cur.getAttribute('role') || '').toLowerCase();
      if ((role === 'option' || role === 'listbox' || role === 'menu' || role === 'menuitem' || role === 'menuitemradio') &&
          /(?:model|permission|policy|preset|mode)/.test(combined)) {
        return true;
      }
      if (testId === 'settings-dialog') break;
    }
    cur = cur.parentElement || cur.parentNode || null;
    depth++;
  }
  return false;
}

function isSlashCommandContext(el) {
  let cur = el;
  let depth = 0;
  while (cur && depth < 4) {
    if (typeof cur.getAttribute === 'function') {
      const testId = String(cur.getAttribute('data-testid') || '').toLowerCase();
      const ariaLabel = String(cur.getAttribute('aria-label') || '').toLowerCase();
      const cls = String(cur.className || '').toLowerCase();
      if (/slash|command[-_ ]?(?:menu|list|item|palette|popover)/.test(`${testId} ${ariaLabel} ${cls}`)) {
        return true;
      }
    }
    if (depth >= 1 && depth <= 2 && typeof cur.textContent === 'string') {
      const txt = cur.textContent;
      if (txt.length <= 240 && (
        txt.includes('Plan carefully before executing a task.') ||
        txt.includes('在执行任务前仔细制定规划')
      )) {
        return true;
      }
    }
    cur = cur.parentElement || cur.parentNode || null;
    depth++;
  }
  return false;
}

function isTranslatableConversationTitleText(text) {
  const t = String(text || '').trim();
  if (t.length < 2 || t.length > 200) return false;
  if (!/[A-Za-z]/.test(t)) return false;
  if (isBrandTitleText(t) || isProtectedPathOrCode(t)) return false;
  if (/(?:file|https?|wss?):\/\//i.test(t)) return false;
  if (!/\s/.test(t)) {
    if (/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+$/.test(t)) return false;
    if (/^[a-z0-9]+(?:[-_.][a-z0-9]+)+$/i.test(t)) return false;
  }
  if (/^(?:~?\d+(?:\.\d+)?\s*(?:[smhdw]|ms|sec|min|hr|hrs|days?|hours?|minutes?|seconds?|files?|\/s)\s*)+(?:\s*ago)?$/i.test(t)) {
    return false;
  }
  if (/^(?:just\s+now|today|yesterday|\d{1,2}:\d{2}(?:\s*[ap]m)?)$/i.test(t)) {
    return false;
  }
  return true;
}

function isPrimaryConversationTitleTarget(tn, ownerEl) {
  if (!ownerEl) return false;
  if (typeof ownerEl.getAttribute === 'function' && ownerEl.getAttribute('data-testid') === 'conversation-title') {
    return true;
  }
  const elChildren = Array.from(ownerEl.children || []);
  if (elChildren.length > 0) return false;
  const childNodes = Array.from(ownerEl.childNodes || []);
  for (const child of childNodes) {
    if (child && child.nodeType === 3 && child !== tn && String(child.nodeValue || '').trim()) {
      return false;
    }
  }
  return true;
}

function setElementDisplay(el, displayVal) {
  if (!el || !el.style) return;
  if (displayVal) {
    if (typeof el.style.setProperty === 'function') el.style.setProperty('display', displayVal);
    try { el.style.display = displayVal; } catch {}
  } else {
    if (typeof el.style.removeProperty === 'function') el.style.removeProperty('display');
    try { el.style.display = ''; } catch {}
  }
}

function getElementDisplay(el) {
  if (!el || !el.style) return '';
  if (typeof el.style.getPropertyValue === 'function') {
    const pv = el.style.getPropertyValue('display');
    if (pv) return pv;
  }
  return typeof el.style.display === 'string' ? el.style.display : '';
}

function createDomTranslator(options = {}) {
  const doc = options.doc || globalThis.document;
  const origTextNodes = new WeakMap();
  const rewrittenTextNodes = new Set();
  const origLeafEls = new WeakMap();
  const origAttrs = new WeakMap();
  const hiddenBrandEls = new WeakMap();
  const rewrittenEls = new Set();
  const deferredChatScanNodes = new WeakSet();
  let deferredScanCursors = new WeakMap();
  const remoteTitleCache = new Map(); // `${lang}::${cid}::${orig}` -> { translated, blocked }
  const pendingTitleKeys = new Set();
  const emptyCustomRules = new Map();
  let cachedCustomRulesRaw = undefined;
  let cachedCustomRulesLen = -1;
  let cachedCustomRulesMap = emptyCustomRules;

  function resolveCustomRules(raw) {
    if (raw instanceof Map) return raw;
    if (!raw || (Array.isArray(raw) && raw.length === 0)) {
      cachedCustomRulesRaw = raw;
      cachedCustomRulesLen = 0;
      cachedCustomRulesMap = emptyCustomRules;
      return emptyCustomRules;
    }
    if (raw === cachedCustomRulesRaw && (!Array.isArray(raw) || raw.length === cachedCustomRulesLen)) {
      return cachedCustomRulesMap;
    }
    const parsed = parseCustomRules(raw);
    cachedCustomRulesRaw = raw;
    cachedCustomRulesLen = Array.isArray(raw) ? raw.length : -1;
    cachedCustomRulesMap = parsed;
    return parsed;
  }

  function markOrigText(el, origText) {
    if (!el || typeof el.setAttribute !== 'function') return;
    const trimmed = String(origText || '').trim();
    if (!trimmed) return;
    if (el.getAttribute?.('data-agy-orig-text') !== trimmed) {
      el.setAttribute('data-agy-orig-text', trimmed);
    }
    rewrittenEls.add(el);
  }

  function clearOrigText(el) {
    if (!el || typeof el.removeAttribute !== 'function') return;
    if (el.getAttribute?.('data-agy-orig-text') != null) {
      el.removeAttribute('data-agy-orig-text');
    }
  }

  function clearRemoteTitleCache(onlyBlocked = false) {
    if (!onlyBlocked) {
      remoteTitleCache.clear();
      return;
    }
    for (const [k, v] of Array.from(remoteTitleCache.entries())) {
      if (v && v.blocked) remoteTitleCache.delete(k);
    }
  }

  function applyResolvedTitleEntries(opts = {}, entries = []) {
    const lang = normalizeLang(opts.lang, DEFAULT_LANG);
    const allowTitles = opts.translateConversationTitles !== false;
    let count = 0;
    for (const entry of entries) {
      if (!entry || !entry.node) continue;
      if (entry.node.isConnected === false) continue;
      const key = `${lang}::${entry.cascadeId || ''}::${entry.sourceText}`;
      const cached = remoteTitleCache.get(key);
      if (!allowTitles || lang === 'en' || !cached || cached.blocked || !cached.translated || cached.translated === entry.sourceText) {
        continue;
      }
      if (entry.isTextNode) {
        const cur = entry.node.nodeValue || '';
        const rec = origTextNodes.get(entry.node);
        const curOrig = rec && rec.translated === cur ? rec.orig : cur;
        if (curOrig !== entry.sourceText) continue;
        origTextNodes.set(entry.node, { orig: entry.sourceText, translated: cached.translated });
        rewrittenTextNodes.add(entry.node);
        if (entry.node.nodeValue !== cached.translated) entry.node.nodeValue = cached.translated;
        count++;
      } else {
        const cur = entry.node.textContent || '';
        const rec = origLeafEls.get(entry.node);
        const curOrig = rec && rec.translated === cur ? rec.orig : cur;
        if (curOrig !== entry.sourceText) continue;
        origLeafEls.set(entry.node, { orig: entry.sourceText, translated: cached.translated });
        rewrittenEls.add(entry.node);
        if (entry.node.textContent !== cached.translated) entry.node.textContent = cached.translated;
        count++;
      }
    }
    return count;
  }

  function isSkippedChatStreamRoot(node) {
    let cur = node?.parentElement || node?.parentNode || null;
    while (cur) {
      if (isChatMessageContainer(cur)) return true;
      cur = cur.parentElement || cur.parentNode || null;
    }
    return false;
  }

  function supportsLinkedChildren(node) {
    return Boolean(node && 'firstChild' in node && 'nextSibling' in node);
  }

  function supportsLinkedElementChildren(node) {
    return Boolean(node && 'firstElementChild' in node && 'nextElementSibling' in node);
  }

  function hasChildNodesFast(node) {
    if (!node) return false;
    if (supportsLinkedChildren(node)) return Boolean(node.firstChild);
    const raw = node.childNodes || node.children;
    return Boolean(raw && raw.length > 0);
  }

  function createChildCursorFrame(parent, chatOnly) {
    if (chatOnly) {
      if (supportsLinkedElementChildren(parent)) {
        return { kind: 'children', parent, nextNode: parent.firstElementChild || null, linked: true, chatOnly: true };
      }
      return { kind: 'children', parent, list: parent.children || [], index: 0, linked: false, chatOnly: true };
    }
    if (supportsLinkedChildren(parent)) {
      return { kind: 'children', parent, nextNode: parent.firstChild || null, linked: true, chatOnly: false };
    }
    return { kind: 'children', parent, list: parent.childNodes || parent.children || [], index: 0, linked: false, chatOnly: false };
  }

  function collectLeafAndTextTargets(root, maxNodes = Infinity, onThinkingTrigger = null) {
    const textNodes = [];
    const leafEls = [];
    const allEls = [];
    const deferredNodes = [];
    let visitedNodes = 0;
    if (!root) return { textNodes, leafEls, allEls, visitedNodes, deferredNodes };
    if (hasEditableAncestor(root)) {
      deferredScanCursors.delete(root);
      return { textNodes, leafEls, allEls, visitedNodes, deferredNodes };
    }
    const startChatOnly = deferredChatScanNodes.has(root);
    if (startChatOnly) deferredChatScanNodes.delete(root);
    if (!startChatOnly && !isThinkingNode(root) && isSkippedChatStreamRoot(root)) {
      deferredScanCursors.delete(root);
      return { textNodes, leafEls, allEls, visitedNodes, deferredNodes };
    }
    const isBounded = Number.isFinite(maxNodes);
    const savedFrames = isBounded ? deferredScanCursors.get(root) : null;
    if (deferredScanCursors.has(root)) deferredScanCursors.delete(root);
    const frames = (savedFrames && savedFrames.length > 0)
      ? savedFrames
      : [{ kind: 'node', node: root, chatOnly: startChatOnly }];
    while (frames.length > 0) {
      if (visitedNodes >= maxNodes) {
        if (startChatOnly) deferredChatScanNodes.add(root);
        if (isBounded) deferredScanCursors.set(root, frames);
        deferredNodes.push(root);
        break;
      }
      const top = frames[frames.length - 1];
      if (!top) {
        frames.pop();
        continue;
      }
      if (top.kind === 'children') {
        let child = null;
        if (top.linked) {
          child = top.nextNode;
          if (!child || (child.parentNode && child.parentNode !== top.parent)) {
            frames.pop();
            continue;
          }
          top.nextNode = top.chatOnly ? (child.nextElementSibling || null) : (child.nextSibling || null);
        } else {
          if (top.index >= top.list.length) {
            frames.pop();
            continue;
          }
          child = top.list[top.index++];
        }
        if (child) {
          frames.push({ kind: 'node', node: child, chatOnly: top.chatOnly });
        }
        continue;
      }
      frames.pop();
      const node = top.node;
      if (!node) continue;
      visitedNodes++;
      if (isProtectedContainer(node)) continue;
      if (onThinkingTrigger && isThinkingTriggerAttrNode(node)) {
        try { onThinkingTrigger(node); } catch {}
      }
      if (top.chatOnly) {
        if (!isThinkingNode(node) && !isInteractiveChatWidgetNode(node)) {
          if (node.nodeType === 3) continue;
          const chatTag = String(node.tagName || node.nodeName || '').toUpperCase();
          if (CHAT_PROSE_SKIP_TAGS.has(chatTag) || chatTag === 'INPUT' || chatTag === 'TEXTAREA' || isEditableElement(node)) {
            continue;
          }
          frames.push(createChildCursorFrame(node, true));
          continue;
        }
      }
      if (isChatMessageContainer(node) && !isThinkingNode(node) && !isInteractiveChatWidgetNode(node)) {
        frames.push(createChildCursorFrame(node, true));
        continue;
      }
      if (node.nodeType === 3) {
        textNodes.push(node);
        continue;
      }
      const tag = String(node.tagName || node.nodeName || '').toUpperCase();
      allEls.push(node);
      if (tag === 'INPUT' || tag === 'TEXTAREA' || isEditableElement(node)) {
        continue;
      }
      if (!hasChildNodesFast(node)) {
        if (typeof node.textContent === 'string' && node.textContent.trim()) {
          leafEls.push(node);
        }
      } else {
        frames.push(createChildCursorFrame(node, false));
      }
    }
    return { textNodes, leafEls, allEls, visitedNodes, deferredNodes };
  }

  function applyBrandMode(el, brandMode) {
    if (brandMode === BRAND_TITLE_MODES.HIDDEN) {
      if (!hiddenBrandEls.has(el)) {
        hiddenBrandEls.set(el, getElementDisplay(el));
      }
      setElementDisplay(el, 'none');
      rewrittenEls.add(el);
      return true;
    }
    if (hiddenBrandEls.has(el)) {
      const prevDisplay = hiddenBrandEls.get(el);
      setElementDisplay(el, prevDisplay || '');
      hiddenBrandEls.delete(el);
    }
    return false;
  }

  function applyTranslations(opts = {}, rootOverride = null) {
    const root = rootOverride || (doc ? (doc.body || doc.documentElement) : null);
    if (!root || isProtectedContainer(root)) return 0;
    const lang = normalizeLang(opts.lang, DEFAULT_LANG);
    const supplementOnly = Boolean(opts.coexistenceSupplementOnly);
    const allowThinking = opts.translateThinking !== false;
    const allowTitles = opts.translateConversationTitles !== false;
    const customRules = resolveCustomRules(opts.customRules);
    const customTitles = (opts.titles && typeof opts.titles === 'object') ? opts.titles : {};
    const brandMode = normalizeBrandTitleMode(opts.brandTitle || BRAND_TITLE_MODES.ENGLISH);
    const isEnBrandHideOnly = lang === 'en' && brandMode === BRAND_TITLE_MODES.HIDDEN;
    const nodeBudget = Number.isFinite(opts.nodeBudget) && opts.nodeBudget > 0 ? opts.nodeBudget : Infinity;
    const onThinkingTrigger = typeof opts.onThinkingTrigger === 'function' ? opts.onThinkingTrigger : null;
    const { textNodes, leafEls, allEls, visitedNodes, deferredNodes } = collectLeafAndTextTargets(root, nodeBudget, onThinkingTrigger);
    const untranslatedTitleTargets = [];
    let count = 0;

    for (const tn of textNodes) {
      const cur = tn.nodeValue || '';
      const rec = origTextNodes.get(tn);
      const sourceText = rec && rec.translated === cur ? rec.orig : cur;
      const ownerEl = tn.parentElement || tn.parentNode || null;

      if (isBrandTitleText(sourceText)) {
        const singleBrand = isSingleBrandTextNode(tn, ownerEl);
        if (singleBrand && ownerEl && applyBrandMode(ownerEl, brandMode)) {
          count++;
          continue;
        }
        if (ownerEl) applyBrandMode(ownerEl, brandMode);
      }

      if (isEnBrandHideOnly) {
        if (!isBrandTitleText(sourceText)) continue;
      }

      if (isConversationTitleNode(ownerEl)) {
        const cid = getCascadeIdFromRow(ownerEl);
        if (cid && customTitles[cid] && isPrimaryConversationTitleTarget(tn, ownerEl)) {
          if (cur !== customTitles[cid]) {
            origTextNodes.set(tn, { orig: sourceText, translated: customTitles[cid] });
            rewrittenTextNodes.add(tn);
            if (tn.nodeValue !== customTitles[cid]) tn.nodeValue = customTitles[cid];
            count++;
          }
          continue;
        }
      }

      if ((!allowThinking && isThinkingNode(ownerEl, sourceText)) || (!allowTitles && isConversationTitleNode(ownerEl))) {
        if (rec && cur !== rec.orig) {
          tn.nodeValue = rec.orig;
          origTextNodes.delete(tn);
          rewrittenTextNodes.delete(tn);
          clearOrigText(ownerEl);
        }
        continue;
      }
      if (supplementOnly && isNativeChineseProtectedText(sourceText)) {
        if (rec && cur !== rec.orig) {
          tn.nodeValue = rec.orig;
          origTextNodes.delete(tn);
          rewrittenTextNodes.delete(tn);
          clearOrigText(ownerEl);
        }
        continue;
      }
      const inOptionContext = isModelOrPermissionContext(ownerEl, origAttrs);
      const trimmedLower = sourceText.trim().toLowerCase();
      const keepEnglish = isEnglishLabelPreserved(sourceText, {
        englishLabels: opts.englishLabels,
        inOptionContext
      }) || (customRules.has(trimmedLower) && !customRules.get(trimmedLower));
      const nextText = translateText(sourceText, {
        lang,
        englishLabels: opts.englishLabels,
        brandTitle: brandMode,
        inOptionContext,
        slashCommandContext: isSlashCommandContext(ownerEl),
        customRules
      });
      if (nextText !== sourceText) {
        origTextNodes.set(tn, { orig: sourceText, translated: nextText });
        rewrittenTextNodes.add(tn);
        if (tn.nodeValue !== nextText) tn.nodeValue = nextText;
        if (ownerEl) {
          const nonEmptyTextKids = Array.from(ownerEl.childNodes || []).filter(
            (n) => n?.nodeType === 3 && String(n.nodeValue || '').trim()
          );
          if (nonEmptyTextKids.length <= 1) {
            markOrigText(ownerEl, sourceText);
          }
        }
        count++;
      } else if (
        allowTitles &&
        lang !== 'en' &&
        !inOptionContext &&
        !keepEnglish &&
        isConversationTitleNode(ownerEl) &&
        isTranslatableConversationTitleText(sourceText)
      ) {
        const cid = getCascadeIdFromRow(ownerEl);
        const trimmedSrc = sourceText.trim();
        const cacheKey = `${lang}::${cid}::${trimmedSrc}`;
        const cached = remoteTitleCache.get(cacheKey);
        if (cached && !cached.blocked && cached.translated && cached.translated !== trimmedSrc) {
          const lead = sourceText.slice(0, sourceText.indexOf(trimmedSrc));
          const tail = sourceText.slice(sourceText.indexOf(trimmedSrc) + trimmedSrc.length);
          const fullNext = `${lead}${cached.translated}${tail}`;
          origTextNodes.set(tn, { orig: sourceText, translated: fullNext });
          rewrittenTextNodes.add(tn);
          if (tn.nodeValue !== fullNext) tn.nodeValue = fullNext;
          count++;
        } else {
          if (rec && cur !== rec.orig) {
            tn.nodeValue = rec.orig;
            origTextNodes.delete(tn);
            rewrittenTextNodes.delete(tn);
            clearOrigText(ownerEl);
          }
          if (!cached && !pendingTitleKeys.has(cacheKey)) {
            untranslatedTitleTargets.push({ node: tn, isTextNode: true, cascadeId: cid, sourceText: trimmedSrc, rawText: sourceText });
          }
        }
      } else if (rec && cur !== rec.orig) {
        tn.nodeValue = rec.orig;
        origTextNodes.delete(tn);
        rewrittenTextNodes.delete(tn);
        clearOrigText(ownerEl);
      }
    }

    for (const el of leafEls) {
      const cur = el.textContent || '';
      const rec = origLeafEls.get(el);
      const sourceText = rec && rec.translated === cur ? rec.orig : cur;

      if (isBrandTitleText(sourceText)) {
        if (applyBrandMode(el, brandMode)) {
          count++;
          continue;
        }
      }

      if (isEnBrandHideOnly) continue;

      // 用户手动重命名过的会话标题强制保留
      const isTitleEl = isConversationTitleNode(el);
      const cid = getCascadeIdFromRow(el);
      if (isTitleEl && cid && customTitles[cid]) {
        if (cur !== customTitles[cid]) {
          origLeafEls.set(el, { orig: sourceText, translated: customTitles[cid] });
          rewrittenEls.add(el);
          el.textContent = customTitles[cid];
          count++;
        }
        continue;
      }

      if ((!allowThinking && isThinkingNode(el, sourceText)) || (!allowTitles && isTitleEl)) {
        if (rec && cur !== rec.orig) {
          el.textContent = rec.orig;
          origLeafEls.delete(el);
          clearOrigText(el);
        }
        continue;
      }
      if (supplementOnly && isNativeChineseProtectedText(sourceText)) {
        if (rec && cur !== rec.orig) {
          el.textContent = rec.orig;
          origLeafEls.delete(el);
          clearOrigText(el);
        }
        continue;
      }

      const inOptionContext = isModelOrPermissionContext(el, origAttrs);
      const trimmedLower = sourceText.trim().toLowerCase();
      const keepEnglish = isEnglishLabelPreserved(sourceText, {
        englishLabels: opts.englishLabels,
        inOptionContext
      }) || (customRules.has(trimmedLower) && !customRules.get(trimmedLower));
      const nextText = translateText(sourceText, {
        lang,
        englishLabels: opts.englishLabels,
        brandTitle: brandMode,
        inOptionContext,
        slashCommandContext: isSlashCommandContext(el),
        customRules
      });
      if (nextText !== sourceText) {
        origLeafEls.set(el, { orig: sourceText, translated: nextText });
        rewrittenEls.add(el);
        if (el.textContent !== nextText) el.textContent = nextText;
        markOrigText(el, sourceText);
        count++;
      } else if (
        allowTitles &&
        lang !== 'en' &&
        !inOptionContext &&
        !keepEnglish &&
        isTitleEl &&
        isTranslatableConversationTitleText(sourceText)
      ) {
        const trimmedSrc = sourceText.trim();
        const cacheKey = `${lang}::${cid}::${trimmedSrc}`;
        const cached = remoteTitleCache.get(cacheKey);
        if (cached && !cached.blocked && cached.translated && cached.translated !== trimmedSrc) {
          const lead = sourceText.slice(0, sourceText.indexOf(trimmedSrc));
          const tail = sourceText.slice(sourceText.indexOf(trimmedSrc) + trimmedSrc.length);
          const fullNext = `${lead}${cached.translated}${tail}`;
          origLeafEls.set(el, { orig: sourceText, translated: fullNext });
          rewrittenEls.add(el);
          if (el.textContent !== fullNext) el.textContent = fullNext;
          count++;
        } else {
          if (rec && cur !== rec.orig) {
            el.textContent = rec.orig;
            origLeafEls.delete(el);
            clearOrigText(el);
          }
          if (!cached && !pendingTitleKeys.has(cacheKey)) {
            untranslatedTitleTargets.push({ node: el, isTextNode: false, cascadeId: cid, sourceText: trimmedSrc, rawText: sourceText });
          }
        }
      } else if (rec && cur !== rec.orig) {
        el.textContent = rec.orig;
        origLeafEls.delete(el);
        clearOrigText(el);
      }
    }

    if (!isEnBrandHideOnly) {
      for (const el of allEls) {
        if (typeof el.getAttribute !== 'function' || typeof el.setAttribute !== 'function') continue;
        for (const attr of ['aria-label', 'title', 'placeholder', 'aria-placeholder', 'data-placeholder']) {
          const curAttr = el.getAttribute(attr);
          if (!curAttr) continue;
          let attrMap = origAttrs.get(el);
          const rec = attrMap?.get(attr);
          const origVal = rec && rec.translated === curAttr ? rec.orig : curAttr;
          if ((!allowThinking && isThinkingNode(el, origVal)) || (!allowTitles && isConversationTitleNode(el))) {
            if (rec && curAttr !== rec.orig) {
              el.setAttribute(attr, rec.orig);
              attrMap.delete(attr);
            }
            continue;
          }
          if (supplementOnly && isNativeChineseProtectedText(origVal)) {
            if (rec && curAttr !== rec.orig) {
              el.setAttribute(attr, rec.orig);
              attrMap.delete(attr);
            }
            continue;
          }
          const nextAttr = translateText(origVal, {
            lang,
            englishLabels: opts.englishLabels,
            brandTitle: brandMode === BRAND_TITLE_MODES.HIDDEN ? BRAND_TITLE_MODES.ENGLISH : brandMode,
            inOptionContext: isModelOrPermissionContext(el, origAttrs),
            slashCommandContext: isSlashCommandContext(el),
            customRules
          });
          if (nextAttr !== origVal) {
            if (!attrMap) { attrMap = new Map(); origAttrs.set(el, attrMap); }
            attrMap.set(attr, { orig: origVal, translated: nextAttr });
            rewrittenEls.add(el);
            if (el.getAttribute(attr) !== nextAttr) el.setAttribute(attr, nextAttr);
            count++;
          } else if (rec && curAttr !== rec.orig) {
            el.setAttribute(attr, rec.orig);
            attrMap.delete(attr);
          }
        }
      }
    }

    if (untranslatedTitleTargets.length > 0 && typeof opts.onUntranslatedTitles === 'function') {
      opts.onUntranslatedTitles(untranslatedTitleTargets);
    }
      if (opts && typeof opts === 'object' && /** @type {any} */ (opts)._budgetResult) {
        const br = /** @type {any} */ (opts)._budgetResult;
        br.visitedNodes = visitedNodes;
        br.deferredNodes = deferredNodes;
        br.count = count;
      }
    return count;
  }

  function restoreAll() {
    for (const tn of Array.from(rewrittenTextNodes)) {
      const rec = origTextNodes.get(tn);
      if (rec && tn.nodeValue === rec.translated) tn.nodeValue = rec.orig;
      if (rec) clearOrigText(tn.parentElement || tn.parentNode || null);
      origTextNodes.delete(tn);
    }
    rewrittenTextNodes.clear();
    for (const el of Array.from(rewrittenEls)) {
      clearOrigText(el);
      const rec = origLeafEls.get(el);
      if (rec && el.textContent === rec.translated) el.textContent = rec.orig;
      origLeafEls.delete(el);
      if (hiddenBrandEls.has(el)) {
        const prevDisplay = hiddenBrandEls.get(el);
        setElementDisplay(el, prevDisplay || '');
        hiddenBrandEls.delete(el);
      }
      const attrMap = origAttrs.get(el);
      if (attrMap) {
        for (const [attr, aRec] of attrMap.entries()) {
          if (el.getAttribute(attr) === aRec.translated) el.setAttribute(attr, aRec.orig);
        }
        origAttrs.delete(el);
      }
    }
    rewrittenEls.clear();
    deferredScanCursors = new WeakMap();
  }

  return {
    applyTranslations,
    restoreAll,
    markChatScanNode(node) {
      if (node && typeof node === 'object') deferredChatScanNodes.add(node);
    },
    remoteTitleCache,
    pendingTitleKeys,
    clearRemoteTitleCache,
    applyResolvedTitleEntries
  };
}

function mergeManagedSettings(raw = {}, base = {}) {
  return {
    ...base,
    lang: normalizeLang(raw.lang, base.lang || DEFAULT_LANG),
    overrideNativeI18n: raw.overrideNativeI18n !== undefined
      ? Boolean(raw.overrideNativeI18n)
      : Boolean(base.overrideNativeI18n),
    brandTitle: normalizeBrandTitleMode(raw.brandTitle || base.brandTitle || BRAND_TITLE_MODES.ENGLISH),
    englishLabels: raw.englishLabels !== undefined ? Boolean(raw.englishLabels) : Boolean(base.englishLabels),
    translateThinking: raw.translateThinking !== undefined
      ? Boolean(raw.translateThinking)
      : (base.translateThinking !== undefined ? Boolean(base.translateThinking) : true),
    translateConversationTitles: raw.translateConversationTitles !== undefined
      ? Boolean(raw.translateConversationTitles)
      : (base.translateConversationTitles !== undefined ? Boolean(base.translateConversationTitles) : true),
    enableRemoteThinkingTranslation: raw.enableRemoteThinkingTranslation !== undefined
      ? Boolean(raw.enableRemoteThinkingTranslation)
      : Boolean(base.enableRemoteThinkingTranslation),
    thinkingTranslationMode: raw.thinkingTranslationMode !== undefined
      ? normalizeThinkingTranslationMode(raw.thinkingTranslationMode, false)
      : normalizeThinkingTranslationMode(base.thinkingTranslationMode, false),
    thinkingTargetLang: raw.thinkingTargetLang !== undefined
      ? normalizeThinkingTargetLang(raw.thinkingTargetLang, normalizeLang)
      : normalizeThinkingTargetLang(base.thinkingTargetLang || THINKING_TARGET_LANG_FOLLOW, normalizeLang),
    thinkingDisplayMode: raw.thinkingDisplayMode !== undefined
      ? normalizeThinkingDisplayMode(raw.thinkingDisplayMode)
      : normalizeThinkingDisplayMode(base.thinkingDisplayMode),
    thinkingAntigravityModel: raw.thinkingAntigravityModel !== undefined
      ? String(raw.thinkingAntigravityModel || '').trim()
      : String(base.thinkingAntigravityModel || '').trim(),
    thinkingApiModel: typeof raw.thinkingApiModel === 'string' && raw.thinkingApiModel.trim()
      ? raw.thinkingApiModel.trim()
      : (base.thinkingApiModel || DEFAULT_THINKING_API_MODEL)
  };
}

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyRendererContext} ctx */
async function mount(ctx, options = {}) {
  dispose();

  /** @type {Record<string, any>} */
  let cfg = mergeManagedSettings(ctx.settings.get(), {
    lang: DEFAULT_LANG,
    overrideNativeI18n: false,
    brandTitle: BRAND_TITLE_MODES.ENGLISH,
    englishLabels: false,
    translateThinking: true,
    translateConversationTitles: true,
    enableRemoteThinkingTranslation: false,
    thinkingTranslationMode: THINKING_TRANSLATION_MODES.OFF,
    thinkingTargetLang: THINKING_TARGET_LANG_FOLLOW,
    thinkingDisplayMode: 'bilingual',
    thinkingAntigravityModel: '',
    thinkingApiModel: DEFAULT_THINKING_API_MODEL,
    customRules: [],
    titles: {}
  });

  const docRef = ctx.anchors.query('sidebar.conversationRows')?.ownerDocument
    || ctx.anchors.query('topbar.rightCluster')?.ownerDocument
    || globalThis.document;
  const translator = createDomTranslator({ doc: docRef });
  const cotOverlay = createCotOverlayController({
    ctx,
    doc: docRef,
    getConfig: () => cfg,
    onOpenFile: options.onOpenFile,
    trailingDebounceMs: options.cotDebounceMs
  });
  let thinkingEventsHandled = 0;
  let disposed = false;
  let isApplying = false;
  let flushTimer = null;
  let flushKind = null;
  const frameNodeBudget = Number.isInteger(options.frameNodeBudget) && options.frameNodeBudget > 0
    ? options.frameNodeBudget
    : DEFAULT_FRAME_NODE_BUDGET;
  const pendingNodes = new Set();
  let domObserver = null;
  let stopHostDomSub = null;
  let langEpoch = 0;
  const pendingPackPromises = new Map();

  async function invokeNodeCommand(commandId, args = []) {
    try {
      if (ctx.commands && typeof ctx.commands.execute === 'function') {
        const res = await ctx.commands.execute(commandId, args);
        return (res && typeof res === 'object' && 'result' in res) ? res.result : res;
      }
    } catch {}
    try {
      if (ctx.bridge && typeof ctx.bridge.post === 'function') {
        /** @type {any} */
        const res = await ctx.bridge.post('/__command', { commandId, args });
        if (res && res.ok && 'result' in res) return res.result;
      }
    } catch {}
    return null;
  }

  async function fetchDictionaryPack(targetLang) {
    let bridgeErr = null;
    if (ctx.bridge && typeof ctx.bridge.post === 'function') {
      try {
        /** @type {any} */
        const res = await ctx.bridge.post('/dict/pack', { lang: targetLang });
        if (res && res.ok !== false && res.pack && typeof res.pack === 'object') {
          return res;
        }
        bridgeErr = res?.error || null;
      } catch (err) {
        bridgeErr = err && err.message ? err.message : String(err);
      }
    }
    if (ctx.commands && typeof ctx.commands.execute === 'function') {
      try {
        /** @type {any} */
        const cmdRes = await invokeNodeCommand('zh-cn.get-dictionary-pack', [targetLang]);
        if (cmdRes && cmdRes.ok !== false && cmdRes.pack && typeof cmdRes.pack === 'object') {
          return cmdRes;
        }
        return cmdRes || { ok: false, lang: targetLang, error: bridgeErr || 'Invalid command response' };
      } catch (err) {
        return { ok: false, lang: targetLang, error: err?.message || bridgeErr || String(err) };
      }
    }
    return { ok: false, lang: targetLang, error: bridgeErr || 'Bridge and commands unavailable' };
  }

  async function ensureLanguageDictionary(lang) {
    const targetLang = normalizeLang(lang, DEFAULT_LANG);
    if (targetLang === 'en' || hasLanguageDictionary(targetLang)) {
      return { ok: true, lang: targetLang, cached: true };
    }
    if (pendingPackPromises.has(targetLang)) {
      return await pendingPackPromises.get(targetLang);
    }
    const loadPromise = (async () => {
      try {
        /** @type {any} */
        const res = await fetchDictionaryPack(targetLang);
        if (disposed) return { ok: false, lang: targetLang, disposed: true };
        if (res && res.ok !== false && res.pack && typeof res.pack === 'object') {
          registerLanguagePack(targetLang, res.pack);
          return { ok: true, lang: targetLang, cached: false };
        }
        const errMsg = res?.error || `Invalid dictionary pack response for ${targetLang}`;
        try { console.warn(`[agy-daddy.zh-cn] ${errMsg}`); } catch {}
        return { ok: false, lang: targetLang, error: errMsg };
      } catch (err) {
        const errMsg = err && err.message ? err.message : String(err);
        try { console.warn(`[agy-daddy.zh-cn] Failed to load dictionary pack for ${targetLang}: ${errMsg}`); } catch {}
        return { ok: false, lang: targetLang, error: errMsg };
      } finally {
        pendingPackPromises.delete(targetLang);
      }
    })();
    pendingPackPromises.set(targetLang, loadPromise);
    return await loadPromise;
  }

  async function resolveUntranslatedTitles(targets) {
    const { plan } = getCoexistenceState();
    if (disposed || plan.skipUiTranslation || cfg.translateConversationTitles === false) return;
    const reqLang = plan.effectiveLang;
    const unique = new Map();
    const validTargets = [];
    for (const item of targets) {
      if (!item || !item.sourceText) continue;
      const cacheKey = `${reqLang}::${item.cascadeId || ''}::${item.sourceText}`;
      if (translator.remoteTitleCache.has(cacheKey) || translator.pendingTitleKeys.has(cacheKey)) continue;
      translator.pendingTitleKeys.add(cacheKey);
      validTargets.push({ ...item, cacheKey });
      if (!unique.has(cacheKey)) {
        unique.set(cacheKey, { cascadeId: item.cascadeId || '', text: item.sourceText, cacheKey });
      }
    }
    if (unique.size === 0) return;

    const batch = Array.from(unique.values()).slice(0, 50);
    try {
      const res = await invokeNodeCommand('zh-cn.translate-titles', [
        batch.map(({ cascadeId, text }) => ({ cascadeId, text })),
        { lang: reqLang }
      ]);
      if (disposed) return;
      const list = Array.isArray(res?.results) ? res.results : [];
      for (const r of list) {
        const key = `${reqLang}::${r.cascadeId || ''}::${r.text}`;
        translator.remoteTitleCache.set(key, {
          translated: r.translated || r.text,
          blocked: Boolean(r.blocked)
        });
      }
      if (getCoexistenceState().plan.effectiveLang === reqLang && cfg.translateConversationTitles !== false) {
        runWithMutationGuard(() => {
          translator.applyResolvedTitleEntries(cfg, validTargets);
        });
      }
    } finally {
      for (const item of validTargets) {
        translator.pendingTitleKeys.delete(item.cacheKey);
      }
    }
  }

  function getNativeI18nEnv() {
    if (options.nativeI18nEnv && typeof options.nativeI18nEnv === 'object') {
      return options.nativeI18nEnv;
    }
    const win = docRef?.defaultView || (typeof globalThis !== 'undefined' ? globalThis.window : null);
    return {
      window: win,
      document: docRef,
      performance: win?.performance || (typeof globalThis !== 'undefined' ? globalThis.performance : null)
    };
  }

  function getCoexistenceState() {
    const nativeState = detectNativeClientI18nState(getNativeI18nEnv());
    const plan = resolveCoexistencePlan(cfg, nativeState);
    return { nativeState, plan };
  }

  function isUiTranslationActive(plan) {
    if (!plan.skipUiTranslation) return true;
    return plan.mode === 'fallback-full' && cfg.brandTitle === BRAND_TITLE_MODES.HIDDEN;
  }

  function buildApplyOptions(planOverride = null) {
    const plan = planOverride || getCoexistenceState().plan;
    return {
      ...cfg,
      lang: plan.effectiveLang,
      coexistenceSupplementOnly: plan.supplementOnly,
      onThinkingTrigger: attachThinkingTriggerObserver,
      onUntranslatedTitles: (targets) => {
        void resolveUntranslatedTitles(targets);
      }
    };
  }

  const thinkingTriggerObservers = new Map();

  function runWithMutationGuard(fn) {
    isApplying = true;
    try {
      return fn();
    } finally {
      try { domObserver?.takeRecords?.(); } catch {}
      for (const obs of thinkingTriggerObservers.values()) {
        try { obs?.takeRecords?.(); } catch {}
      }
      isApplying = false;
    }
  }

  function hasAncestorInSet(node, set) {
    let cur = node?.parentElement || node?.parentNode || null;
    while (cur) {
      if (set.has(cur)) return true;
      cur = cur.parentElement || cur.parentNode || null;
    }
    return false;
  }

  const MAX_MUTATION_ROOTS_PER_TICK = 40;
  const MUTATION_YIELD_DELAY_MS = 32;

  function isInsideChatMessage(node) {
    let cur = node?.parentElement || node?.parentNode || null;
    while (cur) {
      if (typeof cur.getAttribute === 'function') {
        const testId = String(cur.getAttribute('data-testid') || '').toLowerCase();
        if (testId === 'user-message' || testId === 'agent-response') {
          return true;
        }
      }
      cur = cur.parentElement || cur.parentNode || null;
    }
    return false;
  }

  function isSkippedChatStreamNode(node) {
    if (!isInsideChatMessage(node)) return false;
    const ownerEl = node?.nodeType === 3 ? (node.parentElement || node.parentNode || null) : node;
    const textHint = node?.nodeType === 3
      ? String(node.nodeValue || '')
      : (typeof node?.textContent === 'string' && node.textContent.length <= 120 ? node.textContent : '');
    if (isThinkingNode(ownerEl, textHint)) return false;
    return true;
  }

  function enqueueMutationNode(node) {
    if (!node || (node.nodeType !== undefined && node.nodeType !== 1 && node.nodeType !== 3)) return;
    if (isProtectedContainer(node)) return;
    if (hasEditableAncestor(node)) return;
    const inChat = isInsideChatMessage(node);
    if (inChat) {
      if (isThinkingNode(node) || isInteractiveChatWidgetNode(node)) {
        pendingNodes.add(node);
        return;
      }
      if (node.nodeType !== 3 && node.children && node.children.length > 0) {
        const tag = String(node.tagName || node.nodeName || '').toUpperCase();
        if (!CHAT_PROSE_SKIP_TAGS.has(tag)) {
          translator.markChatScanNode(node);
          pendingNodes.add(node);
        }
        return;
      }
      if (isSkippedChatStreamNode(node)) return;
    }
    pendingNodes.add(node);
  }

  function scheduleMutationFlush(isContinuation = false) {
    if (disposed || pendingNodes.size === 0 || flushTimer !== null) return;
    const rafFn = docRef?.defaultView?.requestAnimationFrame || globalThis.requestAnimationFrame;
    if (typeof rafFn === 'function') {
      flushKind = 'raf';
      flushTimer = rafFn(flushPendingMutations);
    } else {
      flushKind = 'timeout';
      flushTimer = setTimeout(flushPendingMutations, isContinuation ? MUTATION_YIELD_DELAY_MS : 16);
    }
  }

  function flushPendingMutations() {
    flushTimer = null;
    flushKind = null;
    const cotEnabled = cfg.thinkingTranslationMode !== THINKING_TRANSLATION_MODES.OFF;
    const { plan } = getCoexistenceState();
    const uiActive = isUiTranslationActive(plan);
    if (disposed || (!uiActive && !cotEnabled) || pendingNodes.size === 0) {
      pendingNodes.clear();
      return;
    }
    const batch = [];
    const batchSet = new Set();
    for (const node of pendingNodes) {
      pendingNodes.delete(node);
      if (!node || node.isConnected === false) continue;
      if (hasAncestorInSet(node, pendingNodes) || hasAncestorInSet(node, batchSet)) continue;
      batch.push(node);
      batchSet.add(node);
      if (batch.length >= MAX_MUTATION_ROOTS_PER_TICK) break;
    }

    let budgetRemaining = frameNodeBudget;
    let touchedThinking = false;
    if (uiActive) {
      runWithMutationGuard(() => {
        const baseOpts = buildApplyOptions(plan);
        for (let i = 0; i < batch.length; i++) {
          const node = batch[i];
          if (!node || node.isConnected === false) continue;
          if (budgetRemaining <= 0) {
            for (let j = i; j < batch.length; j++) pendingNodes.add(batch[j]);
            break;
          }
          if (!touchedThinking && isThinkingNode(node.parentElement || node)) {
            touchedThinking = true;
          }
          const budgetResult = { visitedNodes: 0, deferredNodes: [], count: 0 };
          translator.applyTranslations({
            ...baseOpts,
            nodeBudget: budgetRemaining,
            _budgetResult: budgetResult
          }, node);
          budgetRemaining -= Math.max(1, Number(budgetResult.visitedNodes || 0));
          if (Array.isArray(budgetResult.deferredNodes) && budgetResult.deferredNodes.length > 0) {
            for (const defNode of budgetResult.deferredNodes) {
              pendingNodes.add(defNode);
            }
          }
        }
      });
    } else {
      for (const node of batch) {
        if (node && isThinkingNode(node.parentElement || node)) {
          touchedThinking = true;
          break;
        }
      }
    }
    if (touchedThinking && cotEnabled) {
      cotOverlay.scheduleScan(30);
    }
    if (!disposed && pendingNodes.size > 0 && flushTimer === null) {
      scheduleMutationFlush(true);
    }
  }

  function syncDom() {
    const { nativeState, plan } = getCoexistenceState();
    runWithMutationGuard(() => {
      if (plan.skipUiTranslation) {
        translator.restoreAll();
        if (plan.mode === 'fallback-full' && cfg.brandTitle === BRAND_TITLE_MODES.HIDDEN) {
          translator.applyTranslations(buildApplyOptions(plan));
        }
      } else {
        translator.applyTranslations(buildApplyOptions(plan));
      }
    });
    if (cfg.thinkingTranslationMode === THINKING_TRANSLATION_MODES.OFF) {
      cotOverlay.clearAll();
    } else {
      cotOverlay.scanNow();
    }
    const meta = getLanguageMeta(plan.effectiveLang);
    try {
      const langPayload = {
        lang: plan.effectiveLang,
        configuredLang: cfg.lang,
        overrideNativeI18n: cfg.overrideNativeI18n,
        coexistenceMode: plan.mode,
        nativeLocale: nativeState.locale,
        bcp47: meta.bcp47,
        shortLabel: meta.shortLabel
      };
      void Promise.resolve(ctx.state.set('state:zh-cn.lang@1', langPayload)).catch(() => {});
      void Promise.resolve(ctx.state.set('state:host.locale@1', { ...langPayload, locale: meta.bcp47 })).catch(() => {});
    } catch {}
  }

  const stopSettingsSub = ctx.settings.onChange((nextValues) => {
    const prevRemote = cfg.enableRemoteThinkingTranslation;
    cfg = mergeManagedSettings(nextValues, cfg);
    if (!prevRemote && cfg.enableRemoteThinkingTranslation) {
      translator.clearRemoteTitleCache(true);
    }
    const myEpoch = ++langEpoch;
    const { plan } = getCoexistenceState();
    const targetLang = normalizeLang(plan.effectiveLang, DEFAULT_LANG);
    if (plan.skipUiTranslation || targetLang === 'en' || hasLanguageDictionary(targetLang)) {
      syncDom();
      return;
    }
    void ensureLanguageDictionary(targetLang).then(() => {
      if (disposed || myEpoch !== langEpoch) return;
      syncDom();
    });
  });

  // 订阅 chat-nav 广播的思考展开事件，消除模块间循环依赖
  const stopThinkingSub = ctx.events.on('chat:thinking-expanded@1', () => {
    thinkingEventsHandled++;
    const { plan } = getCoexistenceState();
    if (!plan.skipUiTranslation && cfg.translateThinking !== false) {
      runWithMutationGuard(() => translator.applyTranslations(buildApplyOptions(plan)));
    }
    if (cfg.thinkingTranslationMode !== THINKING_TRANSLATION_MODES.OFF) {
      cotOverlay.scheduleScan(20);
    }
  });

  const MutationObserverCtor = typeof MutationObserver === 'function'
    ? MutationObserver
    : (docRef?.defaultView && typeof docRef.defaultView.MutationObserver === 'function'
      ? docRef.defaultView.MutationObserver
      : null);

  function pruneDisconnectedThinkingObservers() {
    for (const [el, obs] of Array.from(thinkingTriggerObservers.entries())) {
      if (!el || el.isConnected === false) {
        try { obs.disconnect(); } catch {}
        thinkingTriggerObservers.delete(el);
      }
    }
  }

  function attachThinkingTriggerObserver(triggerEl) {
    if (disposed || !MutationObserverCtor || !triggerEl || triggerEl.isConnected === false) return;
    if (!isThinkingTriggerAttrNode(triggerEl)) return;
    let cur = triggerEl.parentElement || triggerEl.parentNode || null;
    while (cur) {
      if (isThinkingTriggerAttrNode(cur)) return;
      cur = cur.parentElement || cur.parentNode || null;
    }
    if (thinkingTriggerObservers.has(triggerEl)) return;
    try {
      const obs = new MutationObserverCtor(() => {
        const cotEnabled = cfg.thinkingTranslationMode !== THINKING_TRANSLATION_MODES.OFF;
        if (disposed || isApplying || (!isUiTranslationActive(getCoexistenceState().plan) && !cotEnabled)) return;
        enqueueMutationNode(triggerEl);
        if (pendingNodes.size > 0 && flushTimer === null) {
          scheduleMutationFlush(false);
        }
      });
      obs.observe(triggerEl, {
        characterData: true,
        childList: true,
        subtree: true
      });
      thinkingTriggerObservers.set(triggerEl, obs);
    } catch {}
  }

  function syncThinkingTriggerObservers() {
    if (disposed || !MutationObserverCtor || typeof docRef?.querySelectorAll !== 'function') return;
    let found = [];
    try {
      found = Array.from(docRef.querySelectorAll('[data-testid*="thinking"], [data-testid*="thought"]') || []);
    } catch {
      found = [];
    }
    const foundSet = new Set(found);
    const outermost = found.filter((el) => {
      if (!el || el.isConnected === false) return false;
      let cur = el.parentElement || el.parentNode || null;
      while (cur) {
        if (foundSet.has(cur)) return false;
        cur = cur.parentElement || cur.parentNode || null;
      }
      return true;
    });
    const activeSet = new Set(outermost);
    for (const [el, obs] of Array.from(thinkingTriggerObservers.entries())) {
      if (!activeSet.has(el) || el.isConnected === false) {
        try { obs.disconnect(); } catch {}
        thinkingTriggerObservers.delete(el);
      }
    }
    for (const triggerEl of outermost) {
      attachThinkingTriggerObserver(triggerEl);
    }
  }

  const stopThinkingAnchor = ctx.anchors.observe('chat.thinkingTrigger', (el) => {
    pruneDisconnectedThinkingObservers();
    if (el) attachThinkingTriggerObserver(el);
    if (cfg.thinkingTranslationMode !== THINKING_TRANSLATION_MODES.OFF) {
      cotOverlay.scheduleScan(30);
    }
  });

  const stopAnchor = ctx.anchors.observe('sidebar.conversationRows', () => {
    const { plan } = getCoexistenceState();
    if (!plan.skipUiTranslation) {
      runWithMutationGuard(() => translator.applyTranslations(buildApplyOptions(plan)));
    }
  });

  const useHostSharedDom = Boolean(
    typeof ctx?.events?.on === 'function'
    && docRef?.documentElement?.getAttribute?.('data-agy-shared-dom-signal') === '1'
  );
  const observeRoot = docRef?.documentElement || docRef?.body || null;
  const ZH_CN_ATTR_FILTER = ['aria-label', 'title', 'placeholder', 'aria-placeholder', 'data-placeholder', 'aria-expanded', 'data-state', 'hidden'];

  const isDocumentRootSelector = (sel) => {
    const normalized = String(sel || '').trim().toLowerCase();
    return !normalized || normalized === 'documentelement' || normalized === 'html' || normalized === 'body' || normalized === ':root';
  };

  const enqueueStructuralFallback = () => {
    const fallbackRoot = docRef?.body || docRef?.documentElement || null;
    if (fallbackRoot) enqueueMutationNode(fallbackRoot);
  };

  const enqueueChatFallback = () => {
    if (typeof docRef?.querySelectorAll !== 'function') return;
    try {
      const thinkingNodes = Array.from(docRef.querySelectorAll('[data-testid*="thinking"], [data-testid*="thought"]') || []);
      for (const el of thinkingNodes) {
        enqueueMutationNode(el);
      }
    } catch {}
    try {
      const chatContainers = Array.from(docRef.querySelectorAll('[data-testid="agent-response"], [data-testid="user-message"]') || []);
      for (const el of chatContainers) {
        enqueueMutationNode(el);
      }
    } catch {}
  };

  if (useHostSharedDom) {
    stopHostDomSub = ctx.events.on('host:dom-mutated@1', (/** @type {any} */ info) => {
      const cotEnabled = cfg.thinkingTranslationMode !== THINKING_TRANSLATION_MODES.OFF;
      if (disposed || isApplying || (!isUiTranslationActive(getCoexistenceState().plan) && !cotEnabled)) return;
      if (info?.structural !== false && thinkingTriggerObservers.size > 0) {
        pruneDisconnectedThinkingObservers();
      }
      syncThinkingTriggerObservers();
      const roots = Array.isArray(info?.roots) ? info.roots : [];
      const hasStructural = info?.structural !== false;
      const hasChat = info?.chat === true;
      const overflowKinds = Array.isArray(info?.overflowKinds) ? info.overflowKinds : [];
      let needsStructuralFallback = false;
      let needsChatFallback = false;
      let coveredStructuralOverflow = false;
      let coveredChatOverflow = false;

      // Always process carried roots, including when rootsTruncated === true
      for (const rootInfo of roots) {
        if (!rootInfo || typeof rootInfo !== 'object') continue;
        const isChatRoot = rootInfo.kind === 'chat';
        const sel = rootInfo.selector || rootInfo.targetSelector;
        if (isDocumentRootSelector(sel)) {
          if (isChatRoot) needsChatFallback = true;
          else needsStructuralFallback = true;
          continue;
        }
        let matched = [];
        if (typeof docRef?.querySelectorAll === 'function') {
          try {
            matched = Array.from(docRef.querySelectorAll(sel) || []);
          } catch {}
        }
        if (matched.length > 0) {
          for (const el of matched) {
            enqueueMutationNode(el);
          }
          if (rootInfo.overflow) {
            if (isChatRoot) coveredChatOverflow = true;
            else coveredStructuralOverflow = true;
          }
        } else if (rootInfo.fallback || rootInfo.overflow) {
          if (isChatRoot) needsChatFallback = true;
          else needsStructuralFallback = true;
        }
      }

      if (roots.length === 0) {
        if (hasStructural) needsStructuralFallback = true;
        if (hasChat) needsChatFallback = true;
      } else if (info?.rootsTruncated) {
        const hasExplicitOverflowKinds = overflowKinds.length > 0;
        const structuralOverflow = hasExplicitOverflowKinds
          ? overflowKinds.includes('structural')
          : hasStructural;
        const chatOverflow = hasExplicitOverflowKinds
          ? overflowKinds.includes('chat')
          : hasChat;
        if (structuralOverflow && !coveredStructuralOverflow) {
          needsStructuralFallback = true;
        }
        if (chatOverflow && !coveredChatOverflow) {
          needsChatFallback = true;
        }
      }

      if (needsStructuralFallback) {
        enqueueStructuralFallback();
      } else if (needsChatFallback) {
        enqueueChatFallback();
      }
      if (pendingNodes.size > 0 && flushTimer === null) {
        scheduleMutationFlush(false);
      }
    });
    if (MutationObserverCtor && observeRoot) {
      domObserver = new MutationObserverCtor((records) => {
        const cotEnabled = cfg.thinkingTranslationMode !== THINKING_TRANSLATION_MODES.OFF;
        if (disposed || isApplying || (!isUiTranslationActive(getCoexistenceState().plan) && !cotEnabled) || !Array.isArray(records)) return;
        let queued = false;
        for (const rec of records) {
          if (rec && rec.type === 'attributes' && rec.target) {
            enqueueMutationNode(rec.target);
            queued = true;
          }
        }
        if (queued && pendingNodes.size > 0 && flushTimer === null) {
          scheduleMutationFlush(false);
        }
      });
      try {
        domObserver.observe(observeRoot, {
          childList: false,
          subtree: true,
          attributes: true,
          attributeFilter: ZH_CN_ATTR_FILTER
        });
      } catch {
        domObserver = null;
      }
    }
  } else if (MutationObserverCtor && observeRoot) {
    domObserver = new MutationObserverCtor((records) => {
      const cotEnabled = cfg.thinkingTranslationMode !== THINKING_TRANSLATION_MODES.OFF;
      if (disposed || isApplying || (!isUiTranslationActive(getCoexistenceState().plan) && !cotEnabled) || !Array.isArray(records)) return;
      let queued = false;
      let sawRemoved = false;
      for (const rec of records) {
        if (!rec) continue;
        if (rec.type === 'childList') {
          if (rec.removedNodes && rec.removedNodes.length > 0) {
            sawRemoved = true;
          }
          if (rec.addedNodes) {
            for (const node of Array.from(rec.addedNodes)) {
              if (isThinkingTriggerAttrNode(node)) {
                attachThinkingTriggerObserver(node);
              }
              enqueueMutationNode(node);
              queued = true;
            }
          }
        } else if (rec.type === 'attributes' && rec.target) {
          enqueueMutationNode(rec.target);
          queued = true;
        }
      }
      if (sawRemoved && thinkingTriggerObservers.size > 0) {
        pruneDisconnectedThinkingObservers();
      }
      if (queued && pendingNodes.size > 0 && flushTimer === null) {
        scheduleMutationFlush(false);
      }
    });
    try {
      domObserver.observe(observeRoot, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ZH_CN_ATTR_FILTER
      });
    } catch {
      domObserver = null;
    }
  }

  const initEpoch = langEpoch;
  const initPlan = getCoexistenceState().plan;
  if (!initPlan.skipUiTranslation) {
    await ensureLanguageDictionary(initPlan.effectiveLang);
  }
  if (disposed) {
    dispose();
    return {
      getThinkingEventsHandled: () => thinkingEventsHandled,
      getActiveCotPanelCount: () => cotOverlay.getActivePanelCount(),
      scanCotNow: () => cotOverlay.scanNow()
    };
  }

  if (initEpoch === langEpoch) {
    syncDom();
  }
  syncThinkingTriggerObservers();

  void invokeNodeCommand('zh-cn.get-renderer-state').then((/** @type {any} */ nodeState) => {
    if (disposed || !nodeState || typeof nodeState !== 'object') return;
    let dirty = false;
    if (Array.isArray(nodeState.customRules) && nodeState.customRules.length > 0) {
      cfg.customRules = nodeState.customRules;
      dirty = true;
    }
    if (nodeState.titles && typeof nodeState.titles === 'object' && Object.keys(nodeState.titles).length > 0) {
      cfg.titles = nodeState.titles;
      dirty = true;
    }
    if (dirty && !getCoexistenceState().plan.skipUiTranslation) {
      syncDom();
    }
  }).catch(() => {});

  disposers.push(
    () => {
      disposed = true;
      if (flushTimer !== null) {
        if (flushKind === 'raf') {
          const cancelRaf = docRef?.defaultView?.cancelAnimationFrame || globalThis.cancelAnimationFrame;
          if (typeof cancelRaf === 'function') {
            try { cancelRaf(flushTimer); } catch {}
          }
        } else {
          clearTimeout(flushTimer);
        }
        flushTimer = null;
        flushKind = null;
      }
      pendingNodes.clear();
      if (domObserver) {
        try { domObserver.disconnect(); } catch {}
        domObserver = null;
      }
      if (typeof stopHostDomSub === 'function') {
        try { stopHostDomSub(); } catch {}
        stopHostDomSub = null;
      }
      for (const obs of thinkingTriggerObservers.values()) {
        try { obs.disconnect(); } catch {}
      }
      thinkingTriggerObservers.clear();
    },
    () => cotOverlay.dispose(),
    stopSettingsSub,
    stopThinkingSub,
    stopThinkingAnchor,
    stopAnchor,
    () => translator.restoreAll()
  );

  return {
    getThinkingEventsHandled: () => thinkingEventsHandled,
    getActiveCotPanelCount: () => cotOverlay.getActivePanelCount(),
    scanCotNow: () => cotOverlay.scanNow()
  };
}

function dispose() {
  for (const fn of disposers) {
    try { if (typeof fn === 'function') fn(); } catch {}
  }
  disposers = [];
}

module.exports = {
  NATIVE_ZH_SENTINELS,
  isNativeChineseProtectedText,
  detectNativeClientI18nState,
  resolveCoexistencePlan,
  isProtectedV242Element,
  isInteractiveChatWidgetNode,
  isProtectedDomNode,
  createDomTranslator,
  mount,
  dispose
};
