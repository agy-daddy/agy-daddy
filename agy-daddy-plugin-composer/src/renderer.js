'use strict';

const { COMPOSER_STYLES } = require('./styles');
const { shouldBlockAutoAccept } = require('./high-risk-guard');
const {
  parseExternalAgentMention,
  resolveAdapterLocalizedText,
  filterExternalAdapters,
  stripMentionTokenFromText,
  normalizeHandoffEnvelope,
  buildDelegationReferenceText,
  computeActionFingerprint,
  verifyApprovalReplay
} = require('./external-agent');
const {
  DEFAULT_SECRET_GUARD_SETTINGS,
  normalizeWhitelist,
  normalizeSecretGuardAction,
  scanDraftForSecrets
} = require('./secret-guard');
const {
  extractLocaleFromState,
  resolveLocale,
  t
} = require('./i18n');
const {
  BUILTIN_QUICK_POOL,
  DEFAULT_QUICK_ITEMS,
  DEFAULT_OPTIMIZER_SHORTCUT,
  DEFAULT_OPTIMIZER_PROMPT,
  matchesShortcutEvent,
  truncateGhostLabel,
  parseSlashCommandText,
  formatQuickItemDisplayLabel,
  resolveConfiguredQuickItems,
  resolveContextualQuickItems,
  getGhostSuggestions,
  optimizePromptText,
  estimateQuickItemWidth,
  computeQuickBarOverflowLayout
} = require('./quick-prompts');

const PROMPT_OPT_INTELLIGENT_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/></svg>';
const PROMPT_OPT_LOADING_SVG = '<svg class="agy-opt-spin" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="5.5" stroke="currentColor" stroke-opacity="0.24" stroke-width="1.8"/><path d="M8 2.5A5.5 5.5 0 0 1 13.5 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
const PROMPT_OPT_UNDO_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11"/></svg>';
const PERCEPTION_SPARK_SVG = '<svg width="11.5" height="11.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/></svg>';
const CHEVRON_DOWN_SVG = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>';

const QUICK_ITEM_ICONS = Object.freeze({
  compact: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14h6v6"/><path d="M20 10h-6V4"/><path d="m14 10 7-7"/><path d="m3 21 7-7"/></svg>',
  plan: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6h11"/><path d="M9 12h11"/><path d="M9 18h11"/><path d="M4 6h.01"/><path d="M4 12h.01"/><path d="M4 18h.01"/></svg>',
  'grill-me': '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 0 1 5 .5c0 1.8-2.5 2.2-2.5 3.8"/><path d="M12 17h.01"/></svg>',
  btw: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
  learn: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  goal: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1"/></svg>',
  boost: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
  swarm: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="12" cy="18" r="2.5"/><path d="M8.2 7.5 15.8 7.5"/><path d="M7.3 8.2 10.7 15.8"/><path d="M16.7 8.2 13.3 15.8"/></svg>',
  teamwork: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="3"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a3 3 0 0 1 0 5.74"/></svg>',
  browser: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8"/><path d="M3.6 15h16.8"/><path d="M12 3a14 14 0 0 1 0 18"/><path d="M12 3a14 14 0 0 0 0 18"/></svg>',
  schedule: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  reload: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>',
  externalAgent: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="6" width="16" height="12" rx="3"/><path d="M9 11h.01"/><path d="M15 11h.01"/><path d="M12 2v4"/></svg>',
  slash: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>',
  default: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 10 4 15 9 20"/><path d="M20 4v7a4 4 0 0 1-4 4H4"/></svg>'
});

function resolveQuickItemIconSvg(item) {
  const id = String(item?.id || '').trim();
  if (id && Object.prototype.hasOwnProperty.call(QUICK_ITEM_ICONS, id)) {
    return QUICK_ITEM_ICONS[id];
  }
  if (item?.slash || String(item?.text || '').trim().startsWith('/')) {
    return QUICK_ITEM_ICONS.slash;
  }
  return QUICK_ITEM_ICONS.default;
}

const SCHEMA_SETTING_KEYS = Object.freeze([
  'dispatchMode',
  'showQuickBar',
  'ghostSuggest',
  'arrowUpRecallLastSent',
  'contextAwareQuickItems',
  'quickItems',
  'showPromptOptimizer',
  'optimizerShortcut',
  'optimizerPrompt',
  'autoAccept',
  'pushHighRiskToApprovalQueue',
  'pushHighRiskWithoutAutoAccept',
  'secretGuardEnabled',
  'secretGuardAction',
  'secretGuardWhitelist'
]);

const DEFAULT_SETTINGS = Object.freeze({
  dispatchMode: 'queue',
  showQuickBar: true,
  ghostSuggest: true,
  arrowUpRecallLastSent: true,
  contextAwareQuickItems: true,
  quickItems: [...DEFAULT_QUICK_ITEMS],
  showPromptOptimizer: true,
  optimizerShortcut: DEFAULT_OPTIMIZER_SHORTCUT,
  optimizerPrompt: DEFAULT_OPTIMIZER_PROMPT,
  autoAccept: false,
  pushHighRiskToApprovalQueue: true,
  pushHighRiskWithoutAutoAccept: false,
  ...DEFAULT_SECRET_GUARD_SETTINGS
});

const MAX_SENT_MESSAGE_HISTORY = 20;
const PENDING_SEND_CONFIRM_TTL_MS = 500;

let disposers = [];

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyRendererContext} ctx */
async function mount(ctx, options = {}) {
  /** @type {Record<string, any>} */
  let settings = {
    ...DEFAULT_SETTINGS,
    quickPoolState: Object.fromEntries(BUILTIN_QUICK_POOL.map((q) => [q.id, Boolean(q.defaultEnabled)])),
    customQuickPrompts: [],
    ...(ctx.settings?.get?.() || {})
  };
  // 安全不变式：默认关闭自动批准
  settings.dispatchMode = settings.dispatchMode === 'steer' ? 'steer' : 'queue';
  settings.autoAccept = settings.autoAccept === true;
  settings.pushHighRiskToApprovalQueue = settings.pushHighRiskToApprovalQueue !== false;
  settings.pushHighRiskWithoutAutoAccept = settings.pushHighRiskWithoutAutoAccept === true;
  settings.secretGuardEnabled = settings.secretGuardEnabled !== false;
  settings.secretGuardAction = normalizeSecretGuardAction(settings.secretGuardAction);
  settings.secretGuardWhitelist = normalizeWhitelist(settings.secretGuardWhitelist);
  settings.arrowUpRecallLastSent = settings.arrowUpRecallLastSent !== false;
  settings.contextAwareQuickItems = settings.contextAwareQuickItems !== false;
  settings.showPromptOptimizer = settings.showPromptOptimizer !== false;
  settings.optimizerShortcut = typeof settings.optimizerShortcut === 'string'
    ? settings.optimizerShortcut.trim()
    : DEFAULT_OPTIMIZER_SHORTCUT;
  if (!Array.isArray(settings.quickItems)) {
    settings.quickItems = [...DEFAULT_QUICK_ITEMS];
  }

  const stopStyles = ctx.styles?.inject?.(COMPOSER_STYLES, {
    scope: 'document',
    id: 'composer-styles'
  });

  const doc = options.document
    || ctx.anchors.query('composer.root')?.ownerDocument
    || ctx.anchors.query('composer.editor')?.ownerDocument
    || globalThis.document;

  const extraActions = new Map();
  let ownBarNodes = [];
  let renderedQuickEntries = [];
  let quickBarEl = null;
  let quickBarHostParent = null;
  let moreBtnEl = null;
  let moreMenuEl = null;
  let moreMenuOpen = false;
  let quickBarResizeObserver = null;
  let resizeReflowTimer = null;
  let revokeQuickActionsSurface = null;
  let ghostEl = null;
  let ghostAcceptBtn = null;
  let ghostTextSpan = null;
  let ghostCycleBtn = null;
  let optWrapEl = null;
  let optStatusEl = null;
  let optBtnEl = null;
  let undoBtnEl = null;
  let toastEl = null;
  let floatToastEl = null;
  let toastTimer = null;
  let activeToastState = null;
  let latestContextSnap = null;
  let lastSessionId = ctx.hostDom?.getSessionId?.() || '';
  let ghostCandidates = getGhostSuggestions('');
  let ghostIndex = 0;
  let ghostDismissed = false;
  let lastGhostSig = '';
  let promptOptUndoState = null;
  let promptOptLoading = false;
  let isProgrammaticFill = false;
  let lastRenderSig = '';
  let secretGuardModalEl = null;
  let bypassSecretGuardOnce = false;
  let secretGuardRedacting = false;
  let cachedHostLocale = '';

  const getLocale = () => resolveLocale(ctx, cachedHostLocale, doc);
  const tr = (key, vars) => t(getLocale(), key, vars);

  function tSecret(key, vars = {}) {
    let raw = '';
    try {
      const fromHost = /** @type {any} */ (ctx).i18n?.t?.(key, vars);
      if (typeof fromHost === 'string' && fromHost && fromHost !== key) {
        raw = fromHost;
      }
    } catch {}
    if (!raw) {
      return tr(key, vars);
    }
    return raw.replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? String(vars[k]) : ''));
  }
  let lastRenderedSignalKey = '';
  let lastObservedBusy = Boolean(ctx.hostDom?.isAssistantBusy?.());
  let mountedRootEl = null;
  let mutDebounceTimer = null;
  const DOM_HEAL_DEBOUNCE_MS = 120;
  let slashConversionSeq = 0;
  let isDisposed = false;
  const slashConversionTimers = new Set();
  const sentMessageHistory = [];
  let pendingSentSubmission = null;
  const pendingSendTimers = new Set();
  const SEND_BUTTON_SELECTOR = [
    '[data-testid="input-send-button"]',
    '[data-testid="send-button"]',
    '.agy-send-button',
    'button[aria-label*="Send"]',
    'button[aria-label*="send"]',
    'button[aria-label*="发送"]',
    'button[aria-label*="傳送"]',
    'button[aria-label*="送信"]',
    'button[aria-label*="전송"]',
    'button[aria-label*="보내기"]',
    'button[aria-label*="Envoyer"]',
    'button[aria-label*="Enviar"]',
    'button[aria-label*="Senden"]',
    'button[aria-label*="Invia"]',
    'button[aria-label*="Отправить"]'
  ].join(', ');
  const SEND_OR_CANCEL_BUTTON_SELECTOR = `${SEND_BUTTON_SELECTOR}, [data-testid="input-cancel-button"]`;
  let isImeComposing = false;
  let recallInFlight = false;

  function waitTracked(ms) {
    return /** @type {Promise<void>} */ (new Promise((resolve) => {
      const tid = setTimeout(() => {
        slashConversionTimers.delete(tid);
        resolve();
      }, ms);
      slashConversionTimers.add(tid);
    }));
  }

  function normalizeSentMessageText(rawText) {
    const cleaned = String(rawText ?? '')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\r\n?/g, '\n')
      .replace(/\n+$/, '');
    return cleaned.trim().length > 0 ? cleaned : '';
  }

  function recordSentMessage(rawText) {
    const normalized = normalizeSentMessageText(rawText);
    if (!normalized) return false;
    if (sentMessageHistory[sentMessageHistory.length - 1] !== normalized) {
      sentMessageHistory.push(normalized);
      if (sentMessageHistory.length > MAX_SENT_MESSAGE_HISTORY) {
        sentMessageHistory.splice(0, sentMessageHistory.length - MAX_SENT_MESSAGE_HISTORY);
      }
    }
    return true;
  }

  function extractUserMessageElementText(msgEl) {
    if (!msgEl) return '';
    const contentEl = typeof msgEl.querySelector === 'function'
      ? msgEl.querySelector('[data-testid="user-message-content"]')
      : null;
    const target = contentEl || msgEl;
    const raw = (typeof target.innerText === 'string' && target.innerText.length > 0)
      ? target.innerText
      : (target.textContent || '');
    return normalizeSentMessageText(raw);
  }

  function getLastUserMessageFromDom() {
    if (typeof doc?.querySelectorAll !== 'function') return '';
    try {
      const nodes = Array.from(doc.querySelectorAll('[data-testid="user-message"]') || []);
      for (let i = nodes.length - 1; i >= 0; i -= 1) {
        const text = extractUserMessageElementText(nodes[i]);
        if (text) return text;
      }
    } catch {}
    return '';
  }

  function getLastSentMessage() {
    if (sentMessageHistory.length > 0) {
      return sentMessageHistory[sentMessageHistory.length - 1];
    }
    return getLastUserMessageFromDom();
  }

  function clearPendingSendTimers() {
    for (const tid of pendingSendTimers) {
      clearTimeout(tid);
    }
    pendingSendTimers.clear();
  }

  function countUserMessagesInDom() {
    if (typeof doc?.querySelectorAll !== 'function') return 0;
    try {
      return doc.querySelectorAll('[data-testid="user-message"]').length || 0;
    } catch {
      return 0;
    }
  }

  function flushPendingSentSubmission(editorOverride = null) {
    if (!pendingSentSubmission) return false;
    const pending = pendingSentSubmission;
    if ((Date.now() - pending.createdAt) >= PENDING_SEND_CONFIRM_TTL_MS) {
      pendingSentSubmission = null;
      clearPendingSendTimers();
      return false;
    }
    const ed = editorOverride || getComposerEditor();
    const editorCleared = Boolean(ed) && !hasPendingComposerContent(ed);
    const userMsgAdded = countUserMessagesInDom() > pending.prevUserMsgCount;
    if (editorCleared || userMsgAdded) {
      pendingSentSubmission = null;
      clearPendingSendTimers();
      return recordSentMessage(pending.text);
    }
    return false;
  }

  function beginPendingSentSubmission(rawText) {
    const normalized = normalizeSentMessageText(rawText);
    if (!normalized) return;
    clearPendingSendTimers();
    pendingSentSubmission = {
      text: normalized,
      prevUserMsgCount: countUserMessagesInDom(),
      createdAt: Date.now()
    };
    Promise.resolve().then(() => {
      if (!isDisposed) flushPendingSentSubmission();
    });
    for (const delayMs of [60, 200, PENDING_SEND_CONFIRM_TTL_MS + 10]) {
      const tid = setTimeout(() => {
        pendingSendTimers.delete(tid);
        if (!isDisposed) flushPendingSentSubmission();
      }, delayMs);
      pendingSendTimers.add(tid);
    }
  }

  function isImeComposingEvent(e) {
    return Boolean(
      isImeComposing
      || e?.isComposing === true
      || e?.keyCode === 229
      || e?.which === 229
      || e?.key === 'Process'
    );
  }

  function isEventAllowedForComposer(e, editor) {
    if (!e?.target) return true;
    const target = e.target;
    const tag = String(target.tagName || target.nodeName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return false;
    if (target.closest?.('#agy-daddy-host, #agy-native-settings-mount, .ag-modal-dialog, .ag-field-modal-dialog, [role="dialog"], [role="listbox"], [role="menu"]')) {
      return false;
    }
    if (editor && !isNodeInsideEditor(target, editor)) {
      const ceRoot = target.closest?.('[contenteditable="true"], [data-lexical-editor="true"]');
      if (ceRoot && ceRoot !== editor) return false;
      if (tag !== 'BODY' && tag !== 'HTML') return false;
    }
    return true;
  }

  function isSendButtonTarget(target) {
    if (!target) return false;
    const directSendBtn = ctx.anchors.query('composer.sendButton');
    let btn = null;
    if (directSendBtn && isNodeInsideEditor(target, directSendBtn)) {
      btn = directSendBtn;
    } else if (typeof target.closest === 'function') {
      btn = target.closest(SEND_BUTTON_SELECTOR);
    }
    if (!btn) return false;
    if (btn.disabled || btn.getAttribute?.('aria-disabled') === 'true') return false;
    const testId = String(btn.getAttribute?.('data-testid') || '').toLowerCase();
    if (testId === 'input-cancel-button') return false;
    const aria = String(btn.getAttribute?.('aria-label') || '');
    if (/(?:cancel|stop|取消|停止|中止|취소|중지|annuler|abbrechen|stopp|annulla|arresto|cancelar|detenci|отмен|останов)/i.test(aria)) return false;
    return true;
  }

  function recallLastSentMessage(editor) {
    if (!editor || recallInFlight) return false;
    const lastMsg = getLastSentMessage();
    if (!lastMsg) return false;
    promptOptUndoState = null;
    if (typeof doc?.execCommand === 'function' && lastMsg.includes('\n')) {
      recallInFlight = true;
      void replaceComposerTextAsync(editor, lastMsg, { preferPaste: true }).finally(() => {
        recallInFlight = false;
        if (isDisposed) return;
        editor.focus?.();
        collapseCaretToEnd(editor);
        syncPromptOptimizerUI();
      });
      return true;
    }
    const ok = fillComposerText(editor, lastMsg);
    if (ok) {
      editor.focus?.();
      collapseCaretToEnd(editor);
      syncPromptOptimizerUI();
    }
    return ok;
  }

  function clearOwnBarNodes() {
    while (ownBarNodes.length > 0) {
      const node = ownBarNodes.pop();
      if (node?.remove) node.remove();
    }
    toastEl = null;
  }

  function teardownGhostBar() {
    if (ghostEl?.remove) ghostEl.remove();
    ghostEl = null;
    ghostAcceptBtn = null;
    ghostTextSpan = null;
    ghostCycleBtn = null;
  }

  function teardownPromptOptimizer() {
    if (optWrapEl?.remove) optWrapEl.remove();
    optWrapEl = null;
    optStatusEl = null;
    optBtnEl = null;
    undoBtnEl = null;
  }

  function removeFloatToast() {
    if (floatToastEl?.remove) floatToastEl.remove();
    floatToastEl = null;
  }

  function closeMoreMenu() {
    moreMenuOpen = false;
    if (moreBtnEl) {
      moreBtnEl.setAttribute?.('aria-expanded', 'false');
    }
    if (moreMenuEl) {
      moreMenuEl.hidden = true;
      moreMenuEl.setAttribute?.('hidden', 'true');
      if (moreMenuEl.style) moreMenuEl.style.display = 'none';
    }
  }

  function removeMoreMenu() {
    closeMoreMenu();
    if (moreMenuEl?.remove) moreMenuEl.remove();
    moreMenuEl = null;
  }

  function disconnectQuickBarResizeObserver() {
    if (resizeReflowTimer) {
      clearTimeout(resizeReflowTimer);
      resizeReflowTimer = null;
    }
    if (quickBarResizeObserver) {
      try { quickBarResizeObserver.disconnect(); } catch {}
      quickBarResizeObserver = null;
    }
  }

  function teardownQuickBar() {
    if (isDisposed && toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
      activeToastState = null;
    }
    disconnectQuickBarResizeObserver();
    removeMoreMenu();
    renderedQuickEntries = [];
    moreBtnEl = null;
    clearOwnBarNodes();
    if (typeof revokeQuickActionsSurface === 'function') {
      try { revokeQuickActionsSurface(); } catch {}
      revokeQuickActionsSurface = null;
    }
    if (quickBarEl?.remove) quickBarEl.remove();
    quickBarEl = null;
    quickBarHostParent = null;
    lastRenderSig = '';
  }

  function getComposerEditor() {
    const direct = ctx.anchors.query('composer.editor');
    if (direct) return direct;
    if (typeof doc?.querySelector === 'function') {
      return (
        doc.querySelector('[data-lexical-editor="true"]')
        || doc.querySelector('[aria-label="Message input"][contenteditable="true"]')
        || doc.querySelector('[aria-label="message input"][contenteditable="true"]')
        || doc.querySelector('[aria-label="消息输入框"][contenteditable="true"]')
        || doc.querySelector('[aria-label="訊息輸入框"][contenteditable="true"]')
        || doc.querySelector('[aria-label="メッセージ入力欄"][contenteditable="true"]')
        || doc.querySelector('[role="textbox"][contenteditable="true"]')
        || doc.querySelector('[contenteditable="true"]')
      );
    }
    return null;
  }

  function getComposerText(editor) {
    if (!editor) return '';
    const raw = typeof editor.__lexicalTextContent === 'string'
      ? editor.__lexicalTextContent
      : (typeof editor.innerText === 'string' && editor.innerText.length > 0
          ? editor.innerText
          : (editor.textContent || ''));
    return String(raw).replace(/[\u200B-\u200D\uFEFF]/g, '');
  }

  function resolveComposerRoot() {
    let root = ctx.anchors.query('composer.root');
    if (root) {
      const isFooter = String(root.className || '').split(/\s+/).includes('agy-composer-footer');
      if (isFooter && typeof root.closest === 'function') {
        root = root.closest('.surface-composer, [data-testid="agent-input-box"]') || root.parentElement || root;
      }
      return root;
    }
    const ed = getComposerEditor();
    if (!ed) return null;
    if (typeof ed.closest === 'function') {
      const container = ed.closest('.surface-composer, [data-testid="agent-input-box"], form');
      if (container) return container;
    }
    let cur = ed.parentElement;
    for (let depth = 0; depth < 3 && cur && cur !== doc?.body && cur !== doc?.documentElement; depth++) {
      if (typeof cur.querySelector === 'function' && cur.querySelector('button')) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return ed.parentElement || null;
  }

  function normalizeTextForCompare(str = '') {
    return String(str ?? '')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\r\n?/g, '\n')
      .replace(/\n+$/, '');
  }

  function normalizeCollapsedLines(str = '') {
    return normalizeTextForCompare(str)
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
  }

  function doesEditorMatchTarget(editor, targetStr = '') {
    const expected = normalizeTextForCompare(targetStr);
    if (!expected) return !hasPendingComposerContent(editor);
    const actual = normalizeTextForCompare(getComposerText(editor));
    if (actual === expected) return true;
    const expectedLines = normalizeCollapsedLines(expected);
    const actualLines = normalizeCollapsedLines(actual);
    if (expectedLines.length === 0 || actualLines.length !== expectedLines.length) return false;
    return expectedLines.every((line, idx) => actualLines[idx] === line);
  }

  function doesEditorAppendMatch(editor, beforeNormalized = '', appendedStr = '') {
    const expected = normalizeTextForCompare(appendedStr);
    if (!expected) return true;
    const actual = normalizeTextForCompare(getComposerText(editor));
    if (actual === beforeNormalized) return false;
    if (actual.endsWith(expected)) return true;
    const expectedLines = normalizeCollapsedLines(expected);
    const actualLines = normalizeCollapsedLines(actual);
    if (expectedLines.length === 0 || actualLines.length < expectedLines.length) return false;
    const tailOffset = actualLines.length - expectedLines.length;
    return expectedLines.every((line, idx) => actualLines[tailOffset + idx] === line);
  }

  function getSelectionSafe() {
    if (typeof globalThis.getSelection === 'function') return globalThis.getSelection();
    if (typeof doc?.defaultView?.getSelection === 'function') return doc.defaultView.getSelection();
    return null;
  }

  function getDomCtor(name) {
    if (typeof globalThis[name] === 'function') return globalThis[name];
    if (typeof doc?.defaultView?.[name] === 'function') return doc.defaultView[name];
    return null;
  }

  function dispatchSelectionChange() {
    const EventCtor = getDomCtor('Event');
    if (!EventCtor) return;
    try {
      doc?.dispatchEvent?.(new EventCtor('selectionchange'));
    } catch {}
  }

  function isNodeInsideEditor(node, editor) {
    if (!node || !editor) return false;
    if (node === editor) return true;
    if (typeof editor.contains === 'function') {
      try { return Boolean(editor.contains(node)); } catch {}
    }
    let cur = node.parentNode || node.parentElement || null;
    while (cur) {
      if (cur === editor) return true;
      cur = cur.parentNode || cur.parentElement || null;
    }
    return false;
  }

  function collapseCaretToEnd(editor) {
    if (!editor || !doc) return;
    try {
      const sel = getSelectionSafe();
      if (sel && typeof doc.createRange === 'function') {
        const range = doc.createRange();
        const lastEl = editor.lastElementChild || null;
        const canTargetLastChild = Boolean(
          lastEl
          && String(lastEl.tagName || '').toUpperCase() !== 'BR'
          && !lastEl.getAttribute?.('data-lexical-decorator')
          && !lastEl.getAttribute?.('data-uri')
          && !lastEl.querySelector?.('[data-lexical-decorator], [data-uri]')
        );
        range.selectNodeContents(canTargetLastChild ? lastEl : editor);
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      dispatchSelectionChange();
    } catch {}
  }

  function hasPendingComposerContent(editor) {
    if (!editor) return false;
    if (getComposerText(editor).trim().length > 0) return true;
    return Boolean(editor.querySelector?.('[data-lexical-decorator], [data-uri]'));
  }

  function selectAllInComposer(editor, { triggerKeydown = false } = {}) {
    if (!editor || !doc) return;
    try {
      editor.focus?.();
      const sel = getSelectionSafe();
      if (sel && typeof doc.createRange === 'function') {
        const range = doc.createRange();
        range.selectNodeContents(editor);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      doc.execCommand?.('selectAll', false, null);
      if (sel && typeof doc.createRange === 'function' && !isNodeInsideEditor(sel.anchorNode, editor)) {
        const range = doc.createRange();
        range.selectNodeContents(editor);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      const KeyboardEventCtor = triggerKeydown ? getDomCtor('KeyboardEvent') : null;
      if (KeyboardEventCtor) {
        const isMac = typeof globalThis.navigator !== 'undefined'
          && /Mac|iPhone|iPad|iPod/i.test(String(globalThis.navigator.platform || globalThis.navigator.userAgent || ''));
        editor.dispatchEvent?.(new KeyboardEventCtor('keydown', {
          key: 'a',
          code: 'KeyA',
          keyCode: 65,
          which: 65,
          metaKey: isMac,
          ctrlKey: !isMac,
          bubbles: true,
          cancelable: true
        }));
      }
      dispatchSelectionChange();
    } catch {}
  }

  function deleteSelectionInComposer(editor) {
    if (!editor || !doc) return false;
    let ok = false;
    let capturedBeforeInput = null;
    const onBeforeInput = (ev) => {
      if (!ev) return;
      if (!ev.inputType || ev.inputType.startsWith('delete')) {
        capturedBeforeInput = ev;
      }
    };
    const canListenDoc = typeof doc.addEventListener === 'function' && typeof doc.removeEventListener === 'function';
    const canListenEd = typeof editor.addEventListener === 'function' && typeof editor.removeEventListener === 'function';
    if (canListenDoc) doc.addEventListener('beforeinput', onBeforeInput, true);
    if (canListenEd) editor.addEventListener('beforeinput', onBeforeInput, true);
    try {
      if (typeof doc.execCommand === 'function') {
        ok = Boolean(doc.execCommand('delete', false, null));
      }
    } finally {
      if (canListenDoc) doc.removeEventListener('beforeinput', onBeforeInput, true);
      if (canListenEd) editor.removeEventListener('beforeinput', onBeforeInput, true);
    }
    const prevented = Boolean(capturedBeforeInput && capturedBeforeInput.defaultPrevented);
    const InputEventCtor = getDomCtor('InputEvent');
    if (!ok && !prevented && hasPendingComposerContent(editor) && InputEventCtor) {
      try {
        editor.dispatchEvent?.(new InputEventCtor('beforeinput', {
          bubbles: true,
          cancelable: true,
          inputType: 'deleteContentBackward'
        }));
      } catch {}
    }
    return Boolean(ok || prevented || !hasPendingComposerContent(editor));
  }

  async function clearComposerEditorAsync(editor) {
    if (!editor) return false;
    if (!hasPendingComposerContent(editor)) return true;
    if (typeof doc?.execCommand !== 'function') {
      isProgrammaticFill = true;
      try {
        editor.textContent = '';
      } finally {
        isProgrammaticFill = false;
      }
      return true;
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      selectAllInComposer(editor, { triggerKeydown: attempt >= 1 });
      await waitTracked(18);
      if (isDisposed) return false;
      deleteSelectionInComposer(editor);
      await waitTracked(18);
      if (isDisposed) return false;
      if (!hasPendingComposerContent(editor)) return true;
    }
    return !hasPendingComposerContent(editor);
  }

  function tryPasteComposerText(editor, str) {
    if (!editor) return { supported: false, handled: false };
    const ClipboardEventCtor = getDomCtor('ClipboardEvent');
    const DataTransferCtor = getDomCtor('DataTransfer');
    if (!ClipboardEventCtor || !DataTransferCtor) {
      return { supported: false, handled: false };
    }
    try {
      const dt = new DataTransferCtor();
      dt.setData('text/plain', str);
      const pasteEv = new ClipboardEventCtor('paste', {
        clipboardData: dt,
        bubbles: true,
        cancelable: true
      });
      if (!pasteEv.clipboardData) {
        try {
          Object.defineProperty(pasteEv, 'clipboardData', { value: dt, configurable: true });
        } catch {}
      }
      editor.dispatchEvent?.(pasteEv);
      return { supported: true, handled: Boolean(pasteEv.defaultPrevented) };
    } catch {
      return { supported: false, handled: false };
    }
  }

  function insertSoftLineBreak(editor) {
    if (!editor || !doc) return false;
    let ok = false;
    let capturedBeforeInput = null;
    const onBeforeInput = (ev) => {
      if (!ev) return;
      if (!ev.inputType || ev.inputType === 'insertLineBreak' || ev.inputType === 'insertParagraph') {
        capturedBeforeInput = ev;
      }
    };
    const canListenDoc = typeof doc.addEventListener === 'function' && typeof doc.removeEventListener === 'function';
    const canListenEd = typeof editor.addEventListener === 'function' && typeof editor.removeEventListener === 'function';
    if (canListenDoc) doc.addEventListener('beforeinput', onBeforeInput, true);
    if (canListenEd) editor.addEventListener('beforeinput', onBeforeInput, true);
    try {
      if (typeof doc.execCommand === 'function') {
        ok = Boolean(doc.execCommand('insertLineBreak', false, null));
      }
    } finally {
      if (canListenDoc) doc.removeEventListener('beforeinput', onBeforeInput, true);
      if (canListenEd) editor.removeEventListener('beforeinput', onBeforeInput, true);
    }
    const prevented = Boolean(capturedBeforeInput && capturedBeforeInput.defaultPrevented);
    if (ok || prevented) return true;
    const InputEventCtor = getDomCtor('InputEvent');
    if (InputEventCtor) {
      try {
        const inp = new InputEventCtor('beforeinput', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertLineBreak'
        });
        editor.dispatchEvent?.(inp);
        if (inp.defaultPrevented) return true;
      } catch {}
    }
    const KeyboardEventCtor = getDomCtor('KeyboardEvent');
    if (KeyboardEventCtor) {
      try {
        const shiftEnter = new KeyboardEventCtor('keydown', {
          key: 'Enter',
          code: 'Enter',
          keyCode: 13,
          which: 13,
          shiftKey: true,
          bubbles: true,
          cancelable: true
        });
        editor.dispatchEvent?.(shiftEnter);
        return Boolean(shiftEnter.defaultPrevented);
      } catch {}
    }
    return false;
  }

  function insertRawComposerText(editor, str) {
    if (!editor || !doc) return false;
    const targetStr = String(str ?? '');
    const beforeText = getComposerText(editor).replace(/\r?\n$/, '');
    let ok = false;
    let capturedBeforeInput = null;
    if (typeof doc.execCommand === 'function') {
      const onBeforeInput = (ev) => {
        if (!ev) return;
        if (!ev.inputType || ev.inputType === 'insertText') {
          capturedBeforeInput = ev;
        }
      };
      const canListenDoc = typeof doc.addEventListener === 'function' && typeof doc.removeEventListener === 'function';
      const canListenEd = typeof editor.addEventListener === 'function' && typeof editor.removeEventListener === 'function';
      if (canListenDoc) doc.addEventListener('beforeinput', onBeforeInput, true);
      if (canListenEd) editor.addEventListener('beforeinput', onBeforeInput, true);
      try {
        ok = Boolean(doc.execCommand('insertText', false, targetStr));
      } finally {
        if (canListenDoc) doc.removeEventListener('beforeinput', onBeforeInput, true);
        if (canListenEd) editor.removeEventListener('beforeinput', onBeforeInput, true);
      }
    }
    const prevented = Boolean(capturedBeforeInput && capturedBeforeInput.defaultPrevented);
    const afterText = getComposerText(editor).replace(/\r?\n$/, '');
    const textApplied = Boolean(targetStr) && afterText !== beforeText && (afterText === targetStr || afterText.endsWith(targetStr));
    const InputEventCtor = getDomCtor('InputEvent');
    if (!ok && !prevented && !textApplied && InputEventCtor) {
      try {
        editor.dispatchEvent?.(new InputEventCtor('beforeinput', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertText',
          data: targetStr
        }));
      } catch {}
    }
    return Boolean(ok || prevented || textApplied);
  }

  function fillComposerText(editor, text, fillOpts = {}) {
    if (!editor) return false;
    const str = String(text ?? '');
    const append = fillOpts?.append === true;
    isProgrammaticFill = true;
    try {
      if (typeof doc?.execCommand === 'function') {
        try {
          editor.focus?.();
          if (!append) {
            selectAllInComposer(editor);
            deleteSelectionInComposer(editor);
          }
          collapseCaretToEnd(editor);
          const ok = insertRawComposerText(editor, str);
          const normalizedCurrent = getComposerText(editor).replace(/\r?\n$/, '');
          const normalizedTarget = str.replace(/\r?\n$/, '');
          if (ok || !str || normalizedCurrent === normalizedTarget) {
            return true;
          }
        } catch {}
      }
      editor.textContent = append ? (getComposerText(editor) + str) : str;
      return true;
    } finally {
      isProgrammaticFill = false;
    }
  }

  async function replaceComposerTextAsync(editor, text, fillOpts = {}) {
    if (!editor) return false;
    const str = String(text ?? '').replace(/\r\n?/g, '\n');
    const append = fillOpts?.append === true;

    if (typeof doc?.execCommand !== 'function') {
      isProgrammaticFill = true;
      try {
        editor.textContent = append ? (getComposerText(editor) + str) : str;
        return true;
      } finally {
        isProgrammaticFill = false;
      }
    }

    isProgrammaticFill = true;
    try {
      if (!append) {
        await clearComposerEditorAsync(editor);
        if (isDisposed) return false;
      }
      if (!str) {
        return !hasPendingComposerContent(editor);
      }

      editor.focus?.();
      const sel = getSelectionSafe();
      if (append || !sel || !isNodeInsideEditor(sel.anchorNode, editor)) {
        collapseCaretToEnd(editor);
        await waitTracked(16);
        if (isDisposed) return false;
      } else {
        dispatchSelectionChange();
      }

      const beforeText = normalizeTextForCompare(getComposerText(editor));
      const checkApplied = () => (append
        ? doesEditorAppendMatch(editor, beforeText, str)
        : doesEditorMatchTarget(editor, str));

      // 策略 1：多行或显式要求时优先使用原子纯文本粘贴，避免 Blink 拆分换行引发 Lexical 乱序
      if (fillOpts?.preferPaste || str.includes('\n')) {
        const pasteRes = tryPasteComposerText(editor, str);
        if (pasteRes.supported) {
          if (pasteRes.handled) {
            for (const delayMs of [24, 30, 40]) {
              await waitTracked(delayMs);
              if (isDisposed) return false;
              if (checkApplied()) return true;
            }
          } else {
            await waitTracked(20);
            if (isDisposed) return false;
            if (checkApplied()) return true;
          }
          if (!append && hasPendingComposerContent(editor)) {
            await clearComposerEditorAsync(editor);
            if (isDisposed) return false;
            collapseCaretToEnd(editor);
            await waitTracked(16);
            if (isDisposed) return false;
          }
        }
      }

      // 策略 2：逐行单行插入 + 软换行，绝不向 execCommand('insertText') 传入含 \n 的字符串
      if (!str.includes('\n')) {
        insertRawComposerText(editor, str);
        await waitTracked(18);
        if (isDisposed) return false;
        if (checkApplied()) return true;
      } else {
        const lines = str.split('\n');
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          if (line.length > 0) {
            insertRawComposerText(editor, line);
            await waitTracked(16);
            if (isDisposed) return false;
          }
          if (i < lines.length - 1) {
            insertSoftLineBreak(editor);
            await waitTracked(16);
            if (isDisposed) return false;
          }
        }
        if (checkApplied()) return true;
      }

      // 策略 3：仅在普通非事件驱动编辑器仍为空时回退 textContent
      if (!hasPendingComposerContent(editor)) {
        editor.textContent = append ? (getComposerText(editor) + str) : str;
        return true;
      }
      return checkApplied();
    } finally {
      isProgrammaticFill = false;
    }
  }

  function formatPromptOptError(rawErr, res = null, meta = {}) {
    const raw = String(rawErr || '').trim();
    const fromBridgeTransport = Boolean(meta?.fromBridgeTransport);
    let message = '';
    if (!raw) {
      message = tr('opt.failedDefault');
    } else if (/Forbidden token|Forbidden origin/i.test(raw)) {
      message = tr('opt.bridgeExpired');
    } else if (/Route not found/i.test(raw)) {
      message = tr('opt.svcNotReady');
    } else if (fromBridgeTransport && /Bridge unavailable|Failed to fetch|ECONNREFUSED|NetworkError/i.test(raw)) {
      message = tr('opt.bridgeDisconnected');
    } else if (!fromBridgeTransport && /Unable to resolve LanguageServer RPC credentials|ECONNREFUSED|ECONNRESET|socket hang up/i.test(raw)) {
      message = tr('opt.agyDisconnected');
    } else if (/HTTP 401|HTTP 403/i.test(raw)) {
      message = tr('opt.authExpired');
    } else if (/ROUTE_TIMEOUT|\bETIMEDOUT\b|timeout|HTTP 502|HTTP 504/i.test(raw)) {
      const attemptSuffix = (raw.match(/（已尝试\s*\d+\s*个模型）/) || [])[0] || '';
      message = tr('opt.timeout', { suffix: attemptSuffix });
    } else if (/(?:失败|超时|先输入|无需|未能|不可用|错误)/.test(raw)) {
      message = raw;
    } else {
      message = tr('opt.failedDetail', { error: raw });
    }
    const detail = String(res?.detail || '').trim();
    const title = detail && detail !== message ? `${message}\n${detail}` : message;
    return { message, title };
  }

  function syncQuickBarToastVisible(toastVisible) {
    if (!quickBarEl) return;
    const val = toastVisible ? 'true' : 'false';
    quickBarEl.setAttribute?.('data-toast-visible', val);
    if (quickBarEl.dataset) {
      quickBarEl.dataset.toastVisible = val;
    }
  }

  function applyToastElementState(el, stateObj) {
    if (!el) return;
    const msg = stateObj && typeof stateObj.message === 'string' ? stateObj.message.trim() : '';
    if (el === toastEl) {
      syncQuickBarToastVisible(Boolean(msg));
    }
    if (!msg) {
      el.textContent = '';
      el.hidden = true;
      el.setAttribute?.('hidden', 'true');
      el.removeAttribute?.('data-tone');
      el.removeAttribute?.('title');
      return;
    }
    el.textContent = msg;
    el.hidden = false;
    el.removeAttribute?.('hidden');
    if (el.style) el.style.display = '';
    if (stateObj.tone) el.setAttribute?.('data-tone', stateObj.tone);
    else el.removeAttribute?.('data-tone');
    el.setAttribute?.('title', String(stateObj.title || msg));
  }

  function ensureFloatToastEl() {
    if (!doc?.createElement) return null;
    const rootEl = resolveComposerRoot();
    const mountParent = rootEl?.parentElement || doc.body || null;
    if (!mountParent) return null;
    if (!floatToastEl) {
      floatToastEl = doc.createElement('div');
      floatToastEl.id = 'agy-composer-float-toast';
      floatToastEl.setAttribute?.('role', 'status');
      floatToastEl.setAttribute?.('aria-live', 'polite');
      floatToastEl.hidden = true;
      floatToastEl.setAttribute?.('hidden', 'true');
      floatToastEl.addEventListener('mousedown', (e) => {
        e?.preventDefault?.();
        e?.stopPropagation?.();
      });
      floatToastEl.addEventListener('click', () => {
        showQuickToast('');
      });
    }
    const kids = Array.from(mountParent.children || []);
    const fIdx = kids.indexOf(floatToastEl);
    const rIdx = rootEl ? kids.indexOf(rootEl) : -1;
    const needMove = floatToastEl.parentElement !== mountParent || (rootEl && rIdx >= 0 && fIdx !== rIdx - 1);
    if (needMove) {
      if (rootEl && rootEl.parentElement === mountParent && typeof mountParent.insertBefore === 'function') {
        mountParent.insertBefore(floatToastEl, rootEl);
      } else {
        mountParent.appendChild?.(floatToastEl);
      }
    }
    return floatToastEl;
  }

  function showQuickToast(message, opts = {}) {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    const msg = String(message || '').trim();
    if (!msg) {
      activeToastState = null;
      applyToastElementState(toastEl, null);
      syncQuickBarToastVisible(false);
      applyToastElementState(optStatusEl, null);
      removeFloatToast();
      optBtnEl?.removeAttribute?.('data-error');
      return;
    }
    const durationMs = Number(opts.durationMs) > 0
      ? Number(opts.durationMs)
      : (opts.tone === 'error' ? 5000 : 2800);
    const stateObj = {
      message: msg,
      tone: opts.tone || '',
      title: String(opts.title || msg),
      target: opts.target || 'quick',
      expiresAt: opts.persistent ? Infinity : (Date.now() + durationMs)
    };
    activeToastState = stateObj;

    const isOptimizerToast = stateObj.target === 'optimizer';
    let shownInQuick = false;
    let shownInOpt = false;
    if (isOptimizerToast) {
      if (optStatusEl) {
        applyToastElementState(optStatusEl, stateObj);
        shownInOpt = true;
        applyToastElementState(toastEl, null);
      } else if (toastEl) {
        applyToastElementState(toastEl, stateObj);
        shownInQuick = true;
      }
      if (optBtnEl) {
        if (stateObj.tone === 'error') optBtnEl.setAttribute?.('data-error', 'true');
        else optBtnEl.removeAttribute?.('data-error');
      }
    } else {
      applyToastElementState(optStatusEl, null);
      optBtnEl?.removeAttribute?.('data-error');
      if (toastEl) {
        applyToastElementState(toastEl, stateObj);
        shownInQuick = true;
      }
    }

    if (!shownInQuick && !shownInOpt) {
      syncQuickBarToastVisible(false);
      const fEl = ensureFloatToastEl();
      applyToastElementState(fEl, stateObj);
    } else {
      syncQuickBarToastVisible(shownInQuick);
      removeFloatToast();
    }

    if (!opts.persistent) {
      toastTimer = setTimeout(() => {
        toastTimer = null;
        showQuickToast('');
      }, durationMs);
    }
  }

  function setButtonVisible(btn, visible) {
    if (!btn) return;
    btn.hidden = !visible;
    if (visible) {
      btn.removeAttribute?.('hidden');
      btn.setAttribute?.('data-visible', '1');
      if (btn.style) btn.style.display = '';
    } else {
      btn.setAttribute?.('hidden', 'true');
      btn.setAttribute?.('data-visible', '0');
      if (btn.style) btn.style.display = 'none';
    }
  }

  function syncPromptOptimizerUI() {
    const ed = getComposerEditor();
    const curText = getComposerText(ed);
    const hasText = curText.trim().length > 0;
    if (!hasText && !promptOptLoading && promptOptUndoState) {
      promptOptUndoState = null;
    }
    const isUndoVisible = Boolean(promptOptUndoState && !promptOptLoading && hasText);
    const shortcutLabel = typeof settings.optimizerShortcut === 'string' ? settings.optimizerShortcut.trim() : '';
    const shortcutHint = shortcutLabel ? `（${shortcutLabel}）` : '';

    if (optBtnEl) {
      if (isUndoVisible) {
        setButtonVisible(optBtnEl, false);
        optBtnEl.disabled = true;
        optBtnEl.removeAttribute?.('data-loading');
        optBtnEl.removeAttribute?.('aria-busy');
        optBtnEl.setAttribute?.('title', tr('opt.title', { shortcut: shortcutHint }));
        optBtnEl.setAttribute?.('aria-label', tr('opt.aria'));
      } else {
        setButtonVisible(optBtnEl, true);
        if (promptOptLoading) {
          optBtnEl.disabled = true;
          optBtnEl.setAttribute?.('data-loading', 'true');
          optBtnEl.setAttribute?.('aria-busy', 'true');
          if (optBtnEl.getAttribute?.('data-icon-state') !== 'loading') {
            optBtnEl.innerHTML = PROMPT_OPT_LOADING_SVG;
            optBtnEl.setAttribute?.('data-icon-state', 'loading');
          }
          optBtnEl.setAttribute?.('title', tr('opt.loadingTitle'));
          optBtnEl.setAttribute?.('aria-label', tr('opt.loadingAria'));
        } else {
          optBtnEl.removeAttribute?.('data-loading');
          optBtnEl.removeAttribute?.('aria-busy');
          optBtnEl.disabled = !hasText;
          if (optBtnEl.getAttribute?.('data-icon-state') !== 'idle') {
            optBtnEl.innerHTML = PROMPT_OPT_INTELLIGENT_SVG;
            optBtnEl.setAttribute?.('data-icon-state', 'idle');
          }
          optBtnEl.setAttribute?.('title', hasText
            ? tr('opt.title', { shortcut: shortcutHint })
            : tr('opt.emptyTitle', { shortcut: shortcutHint }));
          optBtnEl.setAttribute?.('aria-label', tr('opt.aria'));
        }
      }
    }

    if (undoBtnEl) {
      if (isUndoVisible) {
        setButtonVisible(undoBtnEl, true);
        undoBtnEl.disabled = false;
        if (undoBtnEl.getAttribute?.('data-icon-state') !== 'undo') {
          undoBtnEl.innerHTML = PROMPT_OPT_UNDO_SVG;
          undoBtnEl.setAttribute?.('data-icon-state', 'undo');
        }
        undoBtnEl.setAttribute?.('title', tr('opt.undoTitle', { shortcut: shortcutHint }));
        undoBtnEl.setAttribute?.('aria-label', tr('opt.undoAria'));
      } else {
        setButtonVisible(undoBtnEl, false);
        undoBtnEl.disabled = true;
      }
    }
  }

  function clearPromptOptUndoState() {
    promptOptUndoState = null;
    syncPromptOptimizerUI();
  }

  function isOptionVisible(opt) {
    let cur = opt;
    while (cur && cur !== doc?.body && cur !== doc?.documentElement) {
      if (cur.hidden === true) return false;
      if (cur.getAttribute?.('aria-hidden') === 'true') return false;
      if (cur.getAttribute?.('hidden') !== null && cur.getAttribute?.('hidden') !== undefined) return false;
      if (cur.style?.display === 'none' || cur.style?.visibility === 'hidden') return false;
      cur = cur.parentElement || cur.parentNode || null;
    }
    if (opt.closest?.('#agy-daddy-host, #agy-native-settings-mount, #agy-quick-capsule-bar, #agy-qcap-more-menu, #agy-next-step-ghost, [data-agy-surface], [hidden], [aria-hidden="true"]')) {
      return false;
    }
    return true;
  }

  function extractNonSvgText(el) {
    if (!el) return '';
    const chNodes = Array.from(el.childNodes || []);
    const elKids = Array.from(el.children || []);
    const hasSvgChild = elKids.some((ch) => String(ch?.tagName || ch?.nodeName || '').toUpperCase() === 'SVG');
    if (!hasSvgChild && elKids.length === 0) {
      return String(el.textContent || '');
    }
    if (chNodes.length > 0) {
      let out = '';
      for (const ch of chNodes) {
        if (!ch) continue;
        if (ch.nodeType === 3) {
          out += String(ch.nodeValue || '');
        } else {
          const tag = String(ch.tagName || ch.nodeName || '').toUpperCase();
          if (tag === 'SVG') continue;
          out += extractNonSvgText(ch);
        }
      }
      if (out) return out;
    }
    return String(el.textContent || '');
  }

  function findMatchingSlashOption(cmdName) {
    const lower = String(cmdName || '').trim().replace(/^\/+/, '').toLowerCase();
    if (!lower || typeof doc?.querySelectorAll !== 'function') return null;
    const withSlash = `/${lower}`;
    const escaped = lower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const prefixRe = new RegExp(`^(\\/?${escaped})`, 'i');
    const matchesExactCommand = (rawVal) => {
      const norm = String(rawVal || '').trim().toLowerCase();
      return norm === lower || norm === withSlash;
    };
    const matchesBoundaryPrefix = (rawText) => {
      const full = String(rawText || '').replace(/\s+/g, ' ').trim();
      if (!full) return false;
      const m = full.match(prefixRe);
      if (!m) return false;
      const matchedSlice = m[1].replace(/^\//, '');
      const nextCh = full.slice(m[0].length, m[0].length + 1);
      if (!nextCh) return true;
      if (/[\s:\-—·(（/\u4e00-\u9fff]/.test(nextCh)) return true;
      if (/[A-Z]/.test(nextCh) && /[a-z]/.test(matchedSlice)) return true;
      return false;
    };

    const rawOpts = Array.from(doc.querySelectorAll('[role="listbox"] [role="option"], [role="menu"] [role="menuitem"], [role="option"]') || []);
    const opts = rawOpts.filter((opt) => opt && isOptionVisible(opt));

    // 第一轮：精确属性与 zh-cn 原文标记
    for (const opt of opts) {
      const nodes = [opt, ...Array.from(opt.querySelectorAll?.('*') || [])];
      for (const node of nodes) {
        if (typeof node?.getAttribute !== 'function') continue;
        for (const attr of ['data-command', 'data-slash-command', 'data-value', 'data-agy-orig-text']) {
          if (matchesExactCommand(node.getAttribute(attr))) return opt;
        }
      }
    }

    // 第二轮：精确命令文本节点（兼容含 SVG 图标子节点与 '/' 拆分）
    for (const opt of opts) {
      const candidates = [opt, ...Array.from(opt.querySelectorAll?.('span, div, code, strong, p, button, li, a') || [])];
      for (const el of candidates) {
        const elKids = Array.from(el.children || []);
        const nonSvgKids = elKids.filter((ch) => String(ch?.tagName || ch?.nodeName || '').toUpperCase() !== 'SVG');
        if (nonSvgKids.length === 0) {
          if (matchesExactCommand(extractNonSvgText(el))) return opt;
        } else if (nonSvgKids.length <= 2 && nonSvgKids.every((ch) => !ch.children || ch.children.length === 0)) {
          if (extractNonSvgText(el).trim().toLowerCase() === withSlash) return opt;
        }
      }
    }

    // 第三轮：安全边界前缀匹配（兼容无空格驼峰拼接如 compactCompact...，拒绝 planner 误命中 plan）
    for (const opt of opts) {
      if (matchesBoundaryPrefix(opt.textContent)) return opt;
      const origNodes = Array.from(opt.querySelectorAll?.('[data-agy-orig-text]') || []);
      for (const node of origNodes) {
        if (matchesBoundaryPrefix(node.getAttribute?.('data-agy-orig-text'))) return opt;
      }
      if (matchesBoundaryPrefix(opt.getAttribute?.('data-agy-orig-text'))) return opt;
    }
    return null;
  }

  function triggerSlashOptionClick(opt) {
    if (!opt) return false;
    const clickTarget = opt.querySelector?.('div.cursor-pointer') || opt;
    try {
      const MouseEventCtor = getDomCtor('MouseEvent');
      const ev = MouseEventCtor
        ? new MouseEventCtor('mousedown', { bubbles: true, cancelable: true })
        : { type: 'mousedown', bubbles: true, cancelable: true };
      clickTarget.dispatchEvent?.(ev);
    } catch {}
    clickTarget.click?.();
    return true;
  }

  function submitComposerIfPending(editor) {
    if (!editor || !hasPendingComposerContent(editor)) return false;
    const sendBtn = ctx.anchors.query('composer.sendButton')
      || doc?.querySelector?.(SEND_BUTTON_SELECTOR);
    if (sendBtn && !sendBtn.disabled && typeof sendBtn.click === 'function') {
      sendBtn.click();
      return true;
    }
    if (typeof editor.dispatchEvent === 'function') {
      try {
        const KeyboardEventCtor = getDomCtor('KeyboardEvent');
        const enterEv = KeyboardEventCtor
          ? new KeyboardEventCtor('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true })
          : { type: 'keydown', key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
        editor.dispatchEvent(enterEv);
        return true;
      } catch {}
    }
    return false;
  }

  async function finishNativeSlashConversion(seq, editor, parsed, autoSend, hadExistingContent, itemMeta = null) {
    if (hadExistingContent) {
      await waitTracked(20);
      if (isDisposed || seq !== slashConversionSeq) return false;
      if (hasPendingComposerContent(editor)) {
        await clearComposerEditorAsync(editor);
        if (isDisposed || seq !== slashConversionSeq) return false;
      }
      isProgrammaticFill = true;
      try {
        editor.focus?.();
        collapseCaretToEnd(editor);
        insertRawComposerText(editor, parsed.commandText);
      } finally {
        isProgrammaticFill = false;
      }
      syncPromptOptimizerUI();
    }

    let matchedOpt = findMatchingSlashOption(parsed.slash);
    for (let i = 0; !matchedOpt && i < 20; i++) {
      if (i === 2) {
        const curTxt = getComposerText(editor).trim();
        if (!curTxt && !hasPendingComposerContent(editor)) {
          isProgrammaticFill = true;
          try {
            editor.focus?.();
            collapseCaretToEnd(editor);
            insertRawComposerText(editor, parsed.commandText);
          } finally {
            isProgrammaticFill = false;
          }
        } else if (curTxt === parsed.commandText) {
          editor.focus?.();
          collapseCaretToEnd(editor);
        }
      }
      await waitTracked(35);
      if (isDisposed || seq !== slashConversionSeq) return false;
      matchedOpt = findMatchingSlashOption(parsed.slash);
    }

    if (matchedOpt) {
      triggerSlashOptionClick(matchedOpt);
      await waitTracked(40);
      if (isDisposed || seq !== slashConversionSeq) return false;
      collapseCaretToEnd(editor);
      if (parsed.restText) {
        const curText = getComposerText(editor).replace(/\r?\n$/, '');
        const prefix = (curText && !/[ \t]$/.test(curText)) ? ' ' : '';
        const restPayload = `${prefix}${parsed.restText}`;
        if (restPayload.includes('\n') && typeof doc?.execCommand === 'function') {
          await replaceComposerTextAsync(editor, restPayload, { append: true, preferPaste: true });
          if (isDisposed || seq !== slashConversionSeq) return false;
        } else {
          fillComposerText(editor, restPayload, { append: true });
        }
      }
      if (autoSend) {
        clearPromptOptUndoState();
        submitComposerIfPending(editor);
        if (!itemMeta?.silentToast) {
          showQuickToast(tr('slash.triggered', { slash: parsed.slash }));
        }
      } else if (!itemMeta?.silentToast) {
        showQuickToast(tr('slash.activated', { slash: parsed.slash }));
      }
      syncPromptOptimizerUI();
      return true;
    }

    if (parsed.restText) {
      const fullFallback = `${parsed.commandText} ${parsed.restText}`;
      if (fullFallback.includes('\n') && typeof doc?.execCommand === 'function') {
        await replaceComposerTextAsync(editor, fullFallback, { preferPaste: true });
        if (isDisposed || seq !== slashConversionSeq) return false;
      } else {
        fillComposerText(editor, fullFallback);
      }
    }
    if (autoSend) {
      clearPromptOptUndoState();
      showQuickToast(tr('slash.unmatched', { slash: parsed.slash }), {
        tone: 'error',
        durationMs: 4500
      });
      syncPromptOptimizerUI();
      return false;
    }
    if (!itemMeta?.silentToast) {
      showQuickToast(tr('slash.filled', { slash: parsed.slash }));
    }
    syncPromptOptimizerUI();
    return true;
  }

  function convertSlashToNativeCapsule(item, editorEl) {
    if (!item?.slash || !editorEl) return false;
    editorEl.setAttribute?.('data-agy-native-slash', item.slash);
    if (typeof options.onNativeSlashCommand === 'function') {
      return Boolean(options.onNativeSlashCommand(item.slash, item));
    }
    return true;
  }

  function startNativeSlashConversion(editor, parsed, autoSend = false, itemMeta = null) {
    convertSlashToNativeCapsule({ ...(itemMeta || {}), slash: parsed.slash }, editor);
    if (!itemMeta?.keepUndoState) {
      promptOptUndoState = null;
    }
    const seq = ++slashConversionSeq;
    const canPollNativeMenu = typeof doc?.execCommand === 'function';

    if (!canPollNativeMenu) {
      const immediateOpt = findMatchingSlashOption(parsed.slash);
      if (immediateOpt) {
        fillComposerText(editor, parsed.commandText);
        triggerSlashOptionClick(immediateOpt);
        if (parsed.restText) {
          const curText = getComposerText(editor).replace(/\r?\n$/, '');
          const prefix = (curText && !/[ \t]$/.test(curText)) ? ' ' : '';
          fillComposerText(editor, `${prefix}${parsed.restText}`, { append: true });
        }
        if (autoSend) {
          clearPromptOptUndoState();
          submitComposerIfPending(editor);
          if (!itemMeta?.silentToast) showQuickToast(tr('slash.triggered', { slash: parsed.slash }));
        } else if (!itemMeta?.silentToast) {
          showQuickToast(tr('slash.activated', { slash: parsed.slash }));
        }
        syncPromptOptimizerUI();
        return Promise.resolve(true);
      }
      const fallbackText = parsed.restText ? `${parsed.commandText} ${parsed.restText}` : parsed.commandText;
      if (autoSend && typeof ctx.hostDom?.sendText === 'function') {
        clearPromptOptUndoState();
        const sent = Boolean(ctx.hostDom.sendText(fallbackText));
        if (sent) recordSentMessage(fallbackText);
        return Promise.resolve(sent);
      }
      const ok = fillComposerText(editor, fallbackText);
      syncPromptOptimizerUI();
      return Promise.resolve(ok);
    }

    const hadExistingContent = hasPendingComposerContent(editor);
    if (!hadExistingContent) {
      fillComposerText(editor, parsed.commandText);
    } else {
      isProgrammaticFill = true;
      try {
        selectAllInComposer(editor);
        deleteSelectionInComposer(editor);
      } catch {} finally {
        isProgrammaticFill = false;
      }
    }
    syncPromptOptimizerUI();
    return finishNativeSlashConversion(seq, editor, parsed, autoSend, hadExistingContent, itemMeta);
  }

  function insertTextIntoComposer(text, autoSend = false, itemMeta = null) {
    if (itemMeta?.builtinAction) {
      if (typeof options.onBuiltinAction === 'function') {
        options.onBuiltinAction(itemMeta.builtinAction, itemMeta);
      }
      return true;
    }
    const editor = getComposerEditor();
    const parsed = parseSlashCommandText(text, itemMeta);
    if (!parsed.slash) {
      if (autoSend && typeof ctx.hostDom?.sendText === 'function') {
        clearPromptOptUndoState();
        const sent = ctx.hostDom.sendText(text);
        if (sent) recordSentMessage(text);
        return sent;
      }
      if (!editor) return false;
      if (!itemMeta?.keepUndoState) {
        promptOptUndoState = null;
      }
      const str = String(text || '');
      if (typeof doc?.execCommand === 'function' && (str.includes('\n') || hasPendingComposerContent(editor))) {
        void replaceComposerTextAsync(editor, str, { preferPaste: str.includes('\n') }).finally(() => {
          if (!isDisposed) syncPromptOptimizerUI();
        });
        return true;
      }
      const ok = fillComposerText(editor, str);
      syncPromptOptimizerUI();
      return ok;
    }

    if (!editor) {
      if (autoSend && typeof ctx.hostDom?.sendText === 'function') {
        clearPromptOptUndoState();
        const sendPayload = parsed.restText ? `${parsed.commandText} ${parsed.restText}` : parsed.commandText;
        const sent = ctx.hostDom.sendText(sendPayload);
        if (sent) recordSentMessage(sendPayload);
        return sent;
      }
      return false;
    }

    void startNativeSlashConversion(editor, parsed, autoSend, itemMeta);
    return true;
  }

  function buildDualLineTooltip(item, contextSnap = null) {
    const roleKey = item.builtin && item.id ? `pool.${item.id}.role` : '';
    const sceneKey = item.builtin && item.id ? `pool.${item.id}.scene` : '';
    const roleVal = roleKey && tr(roleKey) !== roleKey ? tr(roleKey) : (item.role || item.title || item.label);
    const sceneVal = sceneKey && tr(sceneKey) !== sceneKey ? tr(sceneKey) : (item.scene || tr('quickBar.tipDefaultScene'));
    let tip = `${roleVal}\n${tr('quickBar.tipScene', { scene: sceneVal })}`;
    if (!item.builtin && item.text && item.text !== item.label) {
      tip += `\n${tr('quickBar.tipFill', { text: item.text })}`;
    }
    if (item.contextReason) {
      tip += `\n${tr('quickBar.tipContext', { reason: item.contextReason })}`;
    }
    if (item.id === 'compact' && contextSnap?.used) {
      const k = Math.round(contextSnap.used / 1000);
      tip += `\n${tr('quickBar.tipContextTokens', { k })}`;
    }
    return tip;
  }

  function renderGhostPill() {
    if (!ghostEl || !doc) return;
    if (!settings.ghostSuggest || ghostDismissed || !ghostCandidates.length) {
      if (ghostTextSpan) ghostTextSpan.textContent = '';
      ghostEl.hidden = true;
      ghostEl.setAttribute?.('hidden', 'true');
      if (ghostEl.style) ghostEl.style.display = 'none';
      return;
    }
    const fullText = ghostCandidates[ghostIndex % ghostCandidates.length] || '';
    const shortText = truncateGhostLabel(fullText, 20);
    ghostEl.hidden = false;
    if (typeof ghostEl.removeAttribute === 'function') ghostEl.removeAttribute('hidden');
    if (ghostEl.style) ghostEl.style.display = '';
    if (ghostTextSpan) ghostTextSpan.textContent = shortText;
    if (ghostCycleBtn) {
      if (ghostCandidates.length > 1) {
        ghostCycleBtn.hidden = false;
        ghostCycleBtn.removeAttribute?.('hidden');
        if (ghostCycleBtn.style) ghostCycleBtn.style.display = '';
        ghostCycleBtn.textContent = `${(ghostIndex % ghostCandidates.length) + 1}/${ghostCandidates.length} ▾`;
      } else {
        ghostCycleBtn.hidden = true;
        ghostCycleBtn.setAttribute?.('hidden', 'true');
        if (ghostCycleBtn.style) ghostCycleBtn.style.display = 'none';
      }
    }
    const titleTip = tr('ghost.tipHint', { text: fullText });
    ghostEl.setAttribute?.('title', titleTip);
    ghostEl.setAttribute?.('data-full-suggestion', fullText);
    ghostAcceptBtn?.setAttribute?.('title', titleTip);
    ghostAcceptBtn?.setAttribute?.('data-full-suggestion', fullText);
  }

  function acceptGhostSuggestion() {
    if (ghostDismissed || !ghostCandidates.length) return false;
    const full = ghostCandidates[ghostIndex % ghostCandidates.length];
    if (!full) return false;
    const ok = insertTextIntoComposer(full, false);
    if (ok) {
      ghostDismissed = true;
      renderGhostPill();
    }
    return ok;
  }

  function cycleGhostSuggestion(delta) {
    if (!ghostCandidates.length) return false;
    ghostDismissed = false;
    ghostIndex = (ghostIndex + delta + ghostCandidates.length) % ghostCandidates.length;
    renderGhostPill();
    return true;
  }

  async function runPromptOptimization() {
    // 严格禁止加载期间重复点击或重复触发
    if (promptOptLoading) {
      return { ok: false, busy: true };
    }

    const editor = getComposerEditor();
    const raw = getComposerText(editor).trim();
    if (!raw) {
      showQuickToast(tr('opt.emptyToast'), {
        tone: 'error',
        durationMs: 3200,
        target: 'optimizer'
      });
      syncPromptOptimizerUI();
      return { ok: false, error: 'EMPTY_PROMPT' };
    }

    promptOptLoading = true;
    optBtnEl?.removeAttribute?.('data-error');
    showQuickToast('');
    syncPromptOptimizerUI();

    try {
      let res = null;
      if (typeof ctx.bridge?.post === 'function') {
        res = await ctx.bridge.post('/optimize-prompt', {
          text: raw,
          customPrompt: typeof settings.optimizerPrompt === 'string' ? settings.optimizerPrompt : undefined,
          allowLocalFallback: options.allowLocalFallback === true
        });
      }

      let optimized = '';
      if (res?.ok && res.optimized) {
        optimized = String(res.optimized).trim();
      } else if (options.allowLocalFallback === true) {
        optimized = optimizePromptText(raw);
      }

      if (!optimized || !editor) {
        const hasBridgePost = typeof ctx.bridge?.post === 'function';
        const missingBridge = !res && !hasBridgePost && options.allowLocalFallback !== true;
        const rawErr = res?.message
          || res?.error
          || (missingBridge
            ? 'Bridge unavailable'
            : (!editor ? tr('opt.noEditor') : tr('opt.failedDefault')));
        const formatted = formatPromptOptError(rawErr, res, { fromBridgeTransport: missingBridge });
        promptOptLoading = false;
        syncPromptOptimizerUI();
        showQuickToast(formatted.message, {
          tone: 'error',
          durationMs: 5000,
          title: formatted.title,
          target: 'optimizer'
        });
        return { ok: false, error: formatted.message, detail: res?.detail || '' };
      }

      const hadSlashBeforeOptimize = Boolean(
        parseSlashCommandText(raw).slash
        || editor.querySelector?.('[data-lexical-decorator], [data-uri]')
      );
      const parsedOptimizedSlash = parseSlashCommandText(optimized);
      let applied = false;
      if (typeof doc?.execCommand === 'function' && parsedOptimizedSlash.slash && hadSlashBeforeOptimize) {
        applied = await startNativeSlashConversion(editor, parsedOptimizedSlash, false, {
          keepUndoState: true,
          silentToast: true
        });
        if (isDisposed) return { ok: false, error: 'DISPOSED' };
      } else {
        applied = await replaceComposerTextAsync(editor, optimized, { preferPaste: true });
        if (isDisposed) return { ok: false, error: 'DISPOSED' };
      }

      promptOptLoading = false;
      const actualFilled = getComposerText(editor);
      if (!applied && !doesEditorMatchTarget(editor, optimized)) {
        syncPromptOptimizerUI();
        const errMsg = tr('opt.writeFailed');
        showQuickToast(errMsg, { tone: 'error', durationMs: 5000, target: 'optimizer' });
        return { ok: false, error: 'EDITOR_WRITE_FAILED', message: errMsg };
      }
      promptOptUndoState = { original: raw, optimized: actualFilled || optimized };
      syncPromptOptimizerUI();
      showQuickToast(tr('opt.successToast'), { target: 'optimizer' });
      return { ok: true, original: raw, optimized: actualFilled || optimized, model: res?.model || res?.candidate || '' };
    } catch (err) {
      if (isDisposed) return { ok: false, error: 'DISPOSED' };
      promptOptLoading = false;
      syncPromptOptimizerUI();
      const formatted = formatPromptOptError(err?.message || tr('opt.failedDefault'), null, { fromBridgeTransport: true });
      showQuickToast(formatted.message, {
        tone: 'error',
        durationMs: 5000,
        title: formatted.title,
        target: 'optimizer'
      });
      return { ok: false, error: formatted.message };
    }
  }

  function undoPromptOptimization() {
    if (!promptOptUndoState || promptOptLoading) return false;
    const orig = promptOptUndoState.original;
    promptOptUndoState = null;
    const editor = getComposerEditor();
    if (!editor) {
      syncPromptOptimizerUI();
      showQuickToast(tr('opt.restoredToast'), { target: 'optimizer' });
      return true;
    }
    if (typeof doc?.execCommand !== 'function') {
      fillComposerText(editor, orig);
      syncPromptOptimizerUI();
      showQuickToast(tr('opt.restoredToast'), { target: 'optimizer' });
      return true;
    }
    promptOptLoading = true;
    syncPromptOptimizerUI();
    return replaceComposerTextAsync(editor, orig, { preferPaste: true }).catch(() => false).finally(() => {
      if (isDisposed) return;
      promptOptLoading = false;
      syncPromptOptimizerUI();
      showQuickToast(tr('opt.restoredToast'), { target: 'optimizer' });
    });
  }

  function appendOwnNode(node) {
    if (!quickBarEl || !node) return;
    const firstExternal = Array.from(quickBarEl.children || []).find((ch) => !ownBarNodes.includes(ch)) || null;
    if (firstExternal && typeof quickBarEl.insertBefore === 'function') {
      quickBarEl.insertBefore(node, firstExternal);
    } else {
      quickBarEl.appendChild(node);
    }
    ownBarNodes.push(node);
  }

  function readContextSignals() {
    const sessionId = ctx.hostDom?.getSessionId?.() || '';
    if (sessionId !== lastSessionId) {
      lastSessionId = sessionId;
      latestContextSnap = null;
    }
    const turnEls = typeof doc?.querySelectorAll === 'function'
      ? doc.querySelectorAll('[data-testid="user-message"], [data-testid="agent-response"]')
      : [];
    const msgList = ctx.anchors.query('chat.messageList');
    const hasEmptyChatContainer = Boolean(msgList) && (!turnEls || turnEls.length === 0);
    const isAssistantBusy = Boolean(ctx.hostDom?.isAssistantBusy?.());
    const isNewChat = !isAssistantBusy
      && (!turnEls || turnEls.length === 0)
      && (!sessionId || hasEmptyChatContainer);
    const assistantEls = typeof doc?.querySelectorAll === 'function'
      ? doc.querySelectorAll('[data-testid="agent-response"]')
      : [];
    const lastAssistantEl = assistantEls && assistantEls.length > 0 ? assistantEls[assistantEls.length - 1] : null;
    const lastAssistantText = String(lastAssistantEl?.innerText || lastAssistantEl?.textContent || '').trim();
    return { sessionId, isNewChat, isAssistantBusy, lastAssistantText };
  }

  function resolveEffectiveContextSnap(signals) {
    if (!latestContextSnap || latestContextSnap.hasSession === false) return null;
    if (signals?.isNewChat) return null;
    if (signals?.sessionId && latestContextSnap.cascadeId && latestContextSnap.cascadeId !== signals.sessionId) {
      return null;
    }
    return latestContextSnap;
  }

  function ensurePromptOptimizerMounted(rootEl) {
    if (!doc?.createElement || !rootEl) return false;

    if (optWrapEl && (!optWrapEl.parentElement || optWrapEl.isConnected === false)) {
      teardownPromptOptimizer();
    }

    const footer = typeof rootEl.querySelector === 'function'
      ? rootEl.querySelector('.agy-composer-footer')
      : null;
    const sendBtn = ctx.anchors.query('composer.sendButton')
      || (typeof rootEl.querySelector === 'function'
        ? rootEl.querySelector(SEND_OR_CANCEL_BUTTON_SELECTOR)
        : null);

    let mountParent = rootEl;
    let mountRef = null;
    if (footer) {
      mountParent = footer.parentElement || rootEl;
      mountRef = footer;
    } else if (sendBtn && sendBtn.parentElement && sendBtn.parentElement !== rootEl) {
      mountParent = sendBtn.parentElement.parentElement || rootEl;
      mountRef = sendBtn.parentElement;
    } else if (sendBtn && sendBtn.parentElement === rootEl) {
      mountParent = rootEl;
      mountRef = sendBtn;
    }

    if (!optWrapEl) {
      if (typeof doc.querySelectorAll === 'function') {
        for (const stale of Array.from(doc.querySelectorAll('#agy-prompt-opt-wrap') || [])) {
          stale?.remove?.();
        }
      }
      optWrapEl = doc.createElement('div');
      optWrapEl.id = 'agy-prompt-opt-wrap';
      optWrapEl.setAttribute?.('data-position', 'above-send');

      optStatusEl = doc.createElement('span');
      optStatusEl.id = 'agy-prompt-opt-status';
      optStatusEl.setAttribute?.('role', 'status');
      optStatusEl.setAttribute?.('aria-live', 'polite');
      optStatusEl.hidden = true;
      optStatusEl.setAttribute?.('hidden', 'true');
      optStatusEl.addEventListener('mousedown', (e) => {
        e?.preventDefault?.();
        e?.stopPropagation?.();
      });
      optStatusEl.addEventListener('click', (e) => {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        showQuickToast('');
      });

      optBtnEl = doc.createElement('button');
      optBtnEl.type = 'button';
      optBtnEl.id = 'agy-prompt-opt-btn';
      optBtnEl.innerHTML = PROMPT_OPT_INTELLIGENT_SVG;
      optBtnEl.setAttribute?.('data-icon-state', 'idle');
      optBtnEl.addEventListener('mousedown', (e) => {
        e?.preventDefault?.();
        e?.stopPropagation?.();
      });
      optBtnEl.addEventListener('click', (e) => {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        void runPromptOptimization();
      });

      undoBtnEl = doc.createElement('button');
      undoBtnEl.type = 'button';
      undoBtnEl.id = 'agy-prompt-undo-btn';
      undoBtnEl.innerHTML = PROMPT_OPT_UNDO_SVG;
      undoBtnEl.setAttribute?.('data-icon-state', 'undo');
      setButtonVisible(undoBtnEl, false);
      undoBtnEl.addEventListener('mousedown', (e) => {
        e?.preventDefault?.();
        e?.stopPropagation?.();
      });
      undoBtnEl.addEventListener('click', (e) => {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        undoPromptOptimization();
      });

      optWrapEl.appendChild(optStatusEl);
      optWrapEl.appendChild(optBtnEl);
      optWrapEl.appendChild(undoBtnEl);
    }

    const parentKids = Array.from(mountParent.children || []);
    const wIdx = parentKids.indexOf(optWrapEl);
    const rIdx = mountRef ? parentKids.indexOf(mountRef) : -1;
    const needMove = optWrapEl.parentElement !== mountParent
      || (mountRef && rIdx >= 0 && wIdx !== rIdx - 1);

    if (needMove) {
      if (mountRef && typeof mountParent.insertBefore === 'function') {
        mountParent.insertBefore(optWrapEl, mountRef);
      } else {
        mountParent.appendChild(optWrapEl);
      }
    }

    try {
      if (
        sendBtn
        && typeof mountParent.getBoundingClientRect === 'function'
        && typeof sendBtn.getBoundingClientRect === 'function'
      ) {
        const pRect = mountParent.getBoundingClientRect();
        const sRect = sendBtn.getBoundingClientRect();
        if (pRect && sRect && pRect.width > 0 && sRect.width > 0 && pRect.right >= sRect.right) {
          const rightOffset = Math.max(8, Math.min(48, Math.round(pRect.right - sRect.right)));
          if (optWrapEl.style) optWrapEl.style.paddingRight = `${rightOffset}px`;
        }
      }
    } catch {}

    if (activeToastState && Date.now() < activeToastState.expiresAt && activeToastState.target === 'optimizer') {
      applyToastElementState(optStatusEl, activeToastState);
      applyToastElementState(toastEl, null);
      removeFloatToast();
      if (activeToastState.tone === 'error') optBtnEl?.setAttribute?.('data-error', 'true');
    }

    syncPromptOptimizerUI();
    return true;
  }

  function ensureQuickBarMounted(rootEl) {
    if (!doc?.createElement || !rootEl) return false;
    const mountParent = rootEl.parentElement || rootEl;
    const mountRef = rootEl.parentElement ? rootEl : (rootEl.firstChild || null);

    // 若宿主重渲染导致 quickBarEl 从 DOM 脱离，清理旧实例并重挂
    if (quickBarEl && (!quickBarEl.parentElement || quickBarEl.isConnected === false)) {
      if (typeof revokeQuickActionsSurface === 'function') {
        try { revokeQuickActionsSurface(); } catch {}
        revokeQuickActionsSurface = null;
      }
      quickBarEl = null;
      quickBarHostParent = null;
      lastRenderSig = '';
    }

    if (!quickBarEl) {
      if (typeof doc.querySelectorAll === 'function') {
        for (const stale of Array.from(doc.querySelectorAll('#agy-quick-capsule-bar') || [])) {
          stale?.remove?.();
        }
      }
      quickBarEl = doc.createElement('div');
      quickBarEl.id = 'agy-quick-capsule-bar';
      quickBarEl.className = 'agy-quick-capsule-bar';
      quickBarEl.setAttribute?.('data-position', 'above-composer');
      quickBarEl.setAttribute?.('data-fade', 'none');
      syncQuickBarToastVisible(false);
      quickBarEl.addEventListener?.('mousedown', (e) => {
        e?.preventDefault?.();
      });
      quickBarEl.addEventListener?.('scroll', () => {
        updateQuickBarFade();
      }, { passive: true });
      quickBarEl.addEventListener?.('wheel', (e) => {
        if (!quickBarEl || e?.ctrlKey || !isCompactQuickBarViewport()) return;
        const maxScroll = Math.max(0, Number(quickBarEl.scrollWidth || 0) - Number(quickBarEl.clientWidth || 0));
        if (maxScroll <= 2) return;
        const dx = Number(e.deltaX || 0);
        const dy = Number(e.deltaY || 0);
        if (Math.abs(dy) > Math.abs(dx) && dy !== 0) {
          e.preventDefault?.();
          quickBarEl.scrollLeft = Number(quickBarEl.scrollLeft || 0) + dy;
          updateQuickBarFade();
        }
      }, { passive: false });
    }

    if (!quickBarResizeObserver && typeof globalThis.ResizeObserver === 'function' && quickBarEl) {
      try {
        quickBarResizeObserver = new globalThis.ResizeObserver(() => {
          if (isDisposed || !quickBarEl) return;
          if (resizeReflowTimer) clearTimeout(resizeReflowTimer);
          resizeReflowTimer = setTimeout(() => {
            resizeReflowTimer = null;
            if (!isDisposed) updateQuickBarOverflowLayout();
          }, 32);
        });
        quickBarResizeObserver.observe(quickBarEl);
      } catch {
        quickBarResizeObserver = null;
      }
    }

    const children = Array.from(mountParent.children || []);
    const qIdx = children.indexOf(quickBarEl);
    const rIdx = mountRef ? children.indexOf(mountRef) : -1;
    const needMove = quickBarEl.parentElement !== mountParent
      || (mountRef && rIdx >= 0 && qIdx !== rIdx - 1);

    if (needMove) {
      if (mountRef && typeof mountParent.insertBefore === 'function') {
        mountParent.insertBefore(quickBarEl, mountRef);
      } else {
        mountParent.appendChild(quickBarEl);
      }
    }
    quickBarHostParent = mountParent;

    // 必须先将 quickBarEl 挂载入 DOM 树，再向底座注册 composer.quickActions 插槽
    if (!revokeQuickActionsSurface && ctx.surfaces && typeof ctx.surfaces.provide === 'function') {
      revokeQuickActionsSurface = ctx.surfaces.provide('composer.quickActions', quickBarEl);
    }
    return true;
  }

  function ensureGhostBarMounted(rootEl) {
    if (!doc?.createElement || !rootEl) return false;
    const mountParent = rootEl.parentElement || rootEl;
    const anchorRef = (quickBarEl && quickBarEl.parentElement === mountParent)
      ? quickBarEl
      : (rootEl.parentElement ? rootEl : (rootEl.firstChild || null));

    if (ghostEl && (!ghostEl.parentElement || ghostEl.isConnected === false)) {
      ghostEl = null;
      ghostAcceptBtn = null;
      ghostTextSpan = null;
      ghostCycleBtn = null;
    }

    if (!ghostEl) {
      if (typeof doc.querySelectorAll === 'function') {
        for (const stale of Array.from(doc.querySelectorAll('#agy-next-step-ghost') || [])) {
          stale?.remove?.();
        }
      }
      ghostEl = doc.createElement('div');
      ghostEl.id = 'agy-next-step-ghost';
      ghostEl.className = 'agy-next-step-ghost';
      ghostEl.setAttribute?.('data-position', 'above-quick-bar');
      ghostEl.setAttribute?.('role', 'region');
      ghostEl.setAttribute?.('aria-label', tr('ghost.aria'));
      ghostEl.addEventListener?.('mousedown', (e) => {
        e?.preventDefault?.();
      });

      ghostAcceptBtn = doc.createElement('button');
      ghostAcceptBtn.type = 'button';
      ghostAcceptBtn.className = 'agy-ns-accept';
      const iconSpan = doc.createElement('span');
      iconSpan.className = 'agy-ns-icon';
      iconSpan.innerHTML = PERCEPTION_SPARK_SVG;
      ghostTextSpan = doc.createElement('span');
      ghostTextSpan.className = 'agy-ns-text';
      const kbdSpan = doc.createElement('span');
      kbdSpan.className = 'agy-ns-kbd';
      kbdSpan.textContent = 'Tab';
      ghostAcceptBtn.appendChild(iconSpan);
      ghostAcceptBtn.appendChild(ghostTextSpan);
      ghostAcceptBtn.appendChild(kbdSpan);
      ghostAcceptBtn.addEventListener('mousedown', (e) => {
        e?.preventDefault?.();
        e?.stopPropagation?.();
      });
      ghostAcceptBtn.addEventListener('click', (e) => {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        acceptGhostSuggestion();
      });

      ghostCycleBtn = doc.createElement('button');
      ghostCycleBtn.type = 'button';
      ghostCycleBtn.className = 'agy-ns-cycle';
      ghostCycleBtn.setAttribute?.('title', tr('ghost.cycleTitle'));
      ghostCycleBtn.addEventListener('mousedown', (e) => {
        e?.preventDefault?.();
        e?.stopPropagation?.();
      });
      ghostCycleBtn.addEventListener('click', (e) => {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        cycleGhostSuggestion(1);
      });

      ghostEl.appendChild(ghostAcceptBtn);
      ghostEl.appendChild(ghostCycleBtn);
    }

    const children = Array.from(mountParent.children || []);
    const gIdx = children.indexOf(ghostEl);
    const aIdx = anchorRef ? children.indexOf(anchorRef) : -1;
    const needMove = ghostEl.parentElement !== mountParent
      || (anchorRef && aIdx >= 0 && gIdx !== aIdx - 1);

    if (needMove) {
      if (anchorRef && typeof mountParent.insertBefore === 'function') {
        mountParent.insertBefore(ghostEl, anchorRef);
      } else {
        mountParent.appendChild(ghostEl);
      }
    }
    return true;
  }

  function renderQuickBar(rootEl, force = false) {
    if (!doc?.createElement) return null;
    const targetRoot = rootEl || resolveComposerRoot();
    if (!targetRoot) {
      mountedRootEl = null;
      teardownQuickBar();
      teardownGhostBar();
      teardownPromptOptimizer();
      return null;
    }
    mountedRootEl = targetRoot;

    // 提示词优化按钮独立挂载在发送按钮上方，受 showPromptOptimizer 开关控制
    if (settings.showPromptOptimizer !== false) {
      ensurePromptOptimizerMounted(targetRoot);
    } else {
      teardownPromptOptimizer();
    }

    if (!settings.showQuickBar && !settings.ghostSuggest) {
      teardownQuickBar();
      teardownGhostBar();
      return null;
    }

    const signals = readContextSignals();
    lastRenderedSignalKey = buildComposerSignalKey(signals);
    const effectiveContextSnap = resolveEffectiveContextSnap(signals);

    const nextCandidates = getGhostSuggestions(signals.lastAssistantText, {
      contextSnap: effectiveContextSnap,
      isNewChat: signals.isNewChat,
      locale: getLocale()
    });
    const ghostSig = `${signals.isNewChat ? '1' : '0'}|${nextCandidates.join('|')}`;
    if (ghostSig !== lastGhostSig) {
      lastGhostSig = ghostSig;
      ghostCandidates = nextCandidates;
      ghostIndex = 0;
      ghostDismissed = false;
    } else {
      ghostCandidates = nextCandidates;
    }

    if (settings.showQuickBar) {
      ensureQuickBarMounted(targetRoot);
    } else {
      teardownQuickBar();
    }

    // 感知提示单独占据快捷输入上方一行（感知提示 + 建议 + Tab / → 快捷键提示 + ↑/↓ 切换）
    if (settings.ghostSuggest) {
      ensureGhostBarMounted(targetRoot);
      renderGhostPill();
    } else {
      teardownGhostBar();
    }

    if (!settings.showQuickBar) {
      syncPromptOptimizerUI();
      return null;
    }

    const baseItems = resolveConfiguredQuickItems({
      quickItems: settings.quickItems,
      quickPoolState: settings.quickPoolState,
      customQuickPrompts: settings.customQuickPrompts
    });
    const finalItems = resolveContextualQuickItems({
      baseItems,
      contextSnap: effectiveContextSnap,
      isNewChat: signals.isNewChat,
      isAssistantBusy: signals.isAssistantBusy,
      lastAssistantText: signals.lastAssistantText,
      enabled: settings.contextAwareQuickItems !== false
    });

    const sig = JSON.stringify({
      locale: getLocale(),
      items: finalItems.map((i) => `${i.id}:${formatQuickItemDisplayLabel(i.label, i)}:${i.risk || ''}:${i.contextSuggested ? 1 : 0}`),
      extra: Array.from(extraActions.keys()),
      ctxUsedK: effectiveContextSnap?.used ? Math.round(effectiveContextSnap.used / 1000) : 0
    });

    if (!force && sig === lastRenderSig && ownBarNodes.length > 0 && quickBarEl?.parentElement === quickBarHostParent) {
      syncPromptOptimizerUI();
      return quickBarEl;
    }
    lastRenderSig = sig;

    // 仅清理本插件自建节点，保留外部插件通过 ctx.surfaces.mount('composer.quickActions') 挂入的节点
    closeMoreMenu();
    renderedQuickEntries = [];
    moreBtnEl = null;
    clearOwnBarNodes();

    for (const item of finalItems) {
      const poolLabelKey = item.builtin && item.id ? `pool.${item.id}.label` : '';
      const builtinDef = item.builtin && item.id ? BUILTIN_QUICK_POOL.find((q) => q.id === item.id) : null;
      const isDefaultLabel = Boolean(builtinDef && item.label === builtinDef.label);
      const localizedItemLabel = (getLocale() !== 'zh-CN' && isDefaultLabel && poolLabelKey && tr(poolLabelKey) !== poolLabelKey)
        ? tr(poolLabelKey)
        : item.label;
      const displayLabel = formatQuickItemDisplayLabel(localizedItemLabel, item) || String(localizedItemLabel || item.id || '');
      const iconSvg = resolveQuickItemIconSvg(item);
      const tooltip = buildDualLineTooltip({ ...item, label: displayLabel }, effectiveContextSnap);
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.id = `agy-qcap-${item.id}`;
      btn.className = 'agy-qcap-btn';
      btn.setAttribute?.('data-group', item.group || 'tools');
      btn.setAttribute?.('data-kind', item.slash || String(item.text || '').trim().startsWith('/') ? 'slash' : (item.source === 'frequent' ? 'frequent' : 'prompt'));
      btn.setAttribute?.('aria-label', displayLabel);
      if (item.contextSuggested) btn.setAttribute?.('data-context-suggested', 'true');
      if (item.risk) btn.setAttribute?.('data-risk', item.risk);
      btn.setAttribute?.('title', tooltip);

      const iconSpan = doc.createElement('span');
      iconSpan.className = 'agy-qcap-icon';
      iconSpan.setAttribute?.('aria-hidden', 'true');
      iconSpan.innerHTML = iconSvg;
      const labelSpan = doc.createElement('span');
      labelSpan.className = 'agy-qcap-label';
      labelSpan.textContent = displayLabel;
      btn.appendChild(iconSpan);
      btn.appendChild(labelSpan);

      const onActivate = () => {
        insertTextIntoComposer(item.text, item.autoSend === true, item);
      };
      btn.addEventListener('mousedown', (e) => {
        e?.preventDefault?.();
        e?.stopPropagation?.();
      });
      btn.addEventListener('click', onActivate);
      appendOwnNode(btn);
      renderedQuickEntries.push({
        id: item.id,
        btn,
        label: displayLabel,
        iconSvg,
        tooltip,
        contextSuggested: Boolean(item.contextSuggested),
        preferOverflow: Boolean(item.preferOverflow),
        risk: item.risk || '',
        measuredWidth: 0,
        onActivate
      });
    }

    for (const [id, act] of extraActions.entries()) {
      const displayLabel = formatQuickItemDisplayLabel(act.label || id, { id }) || String(act.label || id);
      const iconSvg = QUICK_ITEM_ICONS.default;
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.id = `agy-qcap-ext-${id}`;
      btn.className = 'agy-qcap-btn';
      btn.setAttribute?.('data-kind', 'extension');
      btn.setAttribute?.('aria-label', displayLabel);

      const iconSpan = doc.createElement('span');
      iconSpan.className = 'agy-qcap-icon';
      iconSpan.setAttribute?.('aria-hidden', 'true');
      iconSpan.innerHTML = iconSvg;
      const labelSpan = doc.createElement('span');
      labelSpan.className = 'agy-qcap-label';
      labelSpan.textContent = displayLabel;
      btn.appendChild(iconSpan);
      btn.appendChild(labelSpan);

      const onActivate = () => {
        try { act.onClick?.({ insertText: insertTextIntoComposer }); } catch {}
      };
      btn.addEventListener('mousedown', (e) => {
        e?.preventDefault?.();
        e?.stopPropagation?.();
      });
      btn.addEventListener('click', onActivate);
      appendOwnNode(btn);
      renderedQuickEntries.push({
        id: `ext-${id}`,
        btn,
        label: displayLabel,
        iconSvg,
        tooltip: displayLabel,
        contextSuggested: false,
        preferOverflow: false,
        risk: '',
        measuredWidth: 0,
        onActivate
      });
    }

    {
      const extBtnLabel = tr('extAgent.btnLabel');
      const extBtn = doc.createElement('button');
      extBtn.type = 'button';
      extBtn.id = 'agy-ext-agent-btn';
      extBtn.className = 'agy-ext-agent-trigger';
      extBtn.setAttribute?.('data-quick-id', 'external-agent');
      extBtn.setAttribute?.('data-kind', 'external-agent');
      extBtn.setAttribute?.('aria-label', extBtnLabel);
      extBtn.setAttribute?.('aria-haspopup', 'listbox');
      extBtn.setAttribute?.('aria-expanded', extAgentMenuOpen ? 'true' : 'false');
      extBtn.setAttribute?.('title', tr('extAgent.btnTitle'));
      const iconSpan = doc.createElement('span');
      iconSpan.className = 'agy-qcap-icon';
      iconSpan.setAttribute?.('aria-hidden', 'true');
      iconSpan.innerHTML = QUICK_ITEM_ICONS.externalAgent;
      const labelSpan = doc.createElement('span');
      labelSpan.className = 'agy-qcap-label';
      labelSpan.textContent = extBtnLabel;
      extBtn.appendChild(iconSpan);
      extBtn.appendChild(labelSpan);
      const onExtActivate = () => {
        void toggleExternalAgentMenu();
      };
      extBtn.addEventListener('mousedown', (e) => {
        e?.preventDefault?.();
        e?.stopPropagation?.();
      });
      extBtn.addEventListener('click', (e) => {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        onExtActivate();
      });
      extAgentBtnEl = extBtn;
      appendOwnNode(extBtn);
    }

    moreBtnEl = doc.createElement('button');
    moreBtnEl.type = 'button';
    moreBtnEl.id = 'agy-quick-more-btn';
    moreBtnEl.className = 'agy-qcap-btn agy-qcap-more-btn';
    moreBtnEl.setAttribute?.('data-overflow-trigger', 'true');
    moreBtnEl.setAttribute?.('aria-haspopup', 'menu');
    moreBtnEl.setAttribute?.('aria-expanded', 'false');
    moreBtnEl.hidden = true;
    moreBtnEl.setAttribute?.('hidden', 'true');
    if (moreBtnEl.style) moreBtnEl.style.display = 'none';
    moreBtnEl.addEventListener('mousedown', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
    });
    moreBtnEl.addEventListener('click', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      toggleMoreMenu();
    });

    toastEl = doc.createElement('span');
    toastEl.id = 'agy-qcap-toast';
    toastEl.setAttribute?.('role', 'status');
    toastEl.setAttribute?.('aria-live', 'polite');
    toastEl.hidden = true;
    toastEl.setAttribute?.('hidden', 'true');
    toastEl.addEventListener('mousedown', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
    });
    toastEl.addEventListener('click', () => {
      showQuickToast('');
    });
    appendOwnNode(toastEl);
    if (activeToastState && Date.now() < activeToastState.expiresAt && !(activeToastState.target === 'optimizer' && optStatusEl)) {
      applyToastElementState(toastEl, activeToastState);
    } else {
      syncQuickBarToastVisible(false);
    }

    updateQuickBarOverflowLayout();
    syncPromptOptimizerUI();
    return quickBarEl;
  }

  function measureElementWidth(el) {
    if (!el) return 0;
    const ow = Number(el.offsetWidth || 0);
    if (Number.isFinite(ow) && ow > 0) return Math.ceil(ow);
    if (typeof el.getBoundingClientRect === 'function') {
      try {
        const rect = el.getBoundingClientRect();
        const rw = Number(rect?.width || 0);
        if (Number.isFinite(rw) && rw > 0) return Math.ceil(rw);
      } catch {}
    }
    return 0;
  }

  function measureQuickBarContainerWidth() {
    if (!quickBarEl) return 0;
    const cw = Number(quickBarEl.clientWidth || 0);
    if (Number.isFinite(cw) && cw > 0) return Math.floor(cw);
    if (typeof quickBarEl.getBoundingClientRect === 'function') {
      try {
        const rect = quickBarEl.getBoundingClientRect();
        const rw = Number(rect?.width || 0);
        if (Number.isFinite(rw) && rw > 0) return Math.floor(rw);
      } catch {}
    }
    return 0;
  }

  function setEntryOverflowHidden(entry, isHidden) {
    const btn = entry?.btn;
    if (!btn) return;
    if (isHidden) {
      btn.setAttribute?.('data-overflow-hidden', 'true');
      btn.hidden = true;
      btn.setAttribute?.('hidden', 'true');
      if (btn.style) btn.style.display = 'none';
    } else {
      btn.removeAttribute?.('data-overflow-hidden');
      btn.hidden = false;
      btn.removeAttribute?.('hidden');
      if (btn.style) btn.style.display = '';
    }
  }

  function ensureMoreMenuEl() {
    if (!doc?.createElement) return null;
    if (moreMenuEl && (!moreMenuEl.parentElement || moreMenuEl.isConnected === false)) {
      moreMenuEl = null;
    }
    if (!moreMenuEl) {
      if (typeof doc.querySelectorAll === 'function') {
        for (const stale of Array.from(doc.querySelectorAll('#agy-qcap-more-menu') || [])) {
          stale?.remove?.();
        }
      }
      moreMenuEl = doc.createElement('div');
      moreMenuEl.id = 'agy-qcap-more-menu';
      moreMenuEl.setAttribute?.('role', 'menu');
      moreMenuEl.setAttribute?.('aria-label', tr('quickBar.moreMenuAria'));
      moreMenuEl.hidden = true;
      moreMenuEl.setAttribute?.('hidden', 'true');
      if (moreMenuEl.style) moreMenuEl.style.display = 'none';
      moreMenuEl.addEventListener?.('mousedown', (e) => {
        e?.preventDefault?.();
        e?.stopPropagation?.();
      });
      const hostTarget = doc.body || quickBarHostParent || quickBarEl?.parentElement;
      hostTarget?.appendChild?.(moreMenuEl);
    }
    return moreMenuEl;
  }

  function populateMoreMenu(overflowEntries) {
    const menu = ensureMoreMenuEl();
    if (!menu) return null;
    menu.textContent = '';
    for (const entry of overflowEntries) {
      const mi = doc.createElement('button');
      mi.type = 'button';
      mi.className = 'agy-qcap-menu-item';
      mi.setAttribute?.('role', 'menuitem');
      mi.setAttribute?.('data-item-id', entry.id);
      if (entry.contextSuggested) mi.setAttribute?.('data-context-suggested', 'true');
      if (entry.risk) mi.setAttribute?.('data-risk', entry.risk);
      if (entry.tooltip) mi.setAttribute?.('title', entry.tooltip);

      const iconSpan = doc.createElement('span');
      iconSpan.className = 'agy-qcap-icon';
      iconSpan.setAttribute?.('aria-hidden', 'true');
      iconSpan.innerHTML = entry.iconSvg;
      const labelSpan = doc.createElement('span');
      labelSpan.className = 'agy-qcap-label';
      labelSpan.textContent = entry.label;
      mi.appendChild(iconSpan);
      mi.appendChild(labelSpan);

      if (entry.contextSuggested) {
        const badge = doc.createElement('span');
        badge.className = 'agy-qcap-menu-badge';
        badge.textContent = tr('quickBar.recommended');
        mi.appendChild(badge);
      }

      mi.addEventListener('mousedown', (e) => {
        e?.preventDefault?.();
        e?.stopPropagation?.();
      });
      mi.addEventListener('click', (e) => {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        closeMoreMenu();
        entry.onActivate?.();
      });
      menu.appendChild(mi);
    }
    return menu;
  }

  function positionMoreMenu() {
    if (!moreMenuEl || !moreBtnEl || !moreMenuEl.style) return;
    if (typeof moreBtnEl.getBoundingClientRect !== 'function') return;
    try {
      const rect = moreBtnEl.getBoundingClientRect();
      if (!rect || (!rect.width && !rect.height)) return;
      const winW = Number(globalThis.window?.innerWidth || 1280);
      const winH = Number(globalThis.window?.innerHeight || 800);
      const isCompact = winW <= 600 || winH <= 560 || doc?.documentElement?.getAttribute?.('data-agy-compact-viewport') === 'true' || doc?.documentElement?.getAttribute?.('data-agy-short-viewport') === 'true';
      const safeBottom = isCompact ? 36 : 8;
      const menuW = Math.min(Math.max(172, Math.min(260, measureElementWidth(moreMenuEl) || 196)), Math.max(120, winW - 16));
      const left = Math.max(8, Math.min(winW - menuW - 8, Math.round(rect.right - menuW)));
      const bottomGap = Math.max(safeBottom + 8, Math.round(winH - rect.top + 6));
      moreMenuEl.style.left = `${left}px`;
      if (rect.top >= 180) {
        moreMenuEl.style.top = '';
        moreMenuEl.style.bottom = `${bottomGap}px`;
      } else {
        moreMenuEl.style.bottom = '';
        moreMenuEl.style.top = `${Math.max(8, Math.round(rect.bottom + 6))}px`;
        moreMenuEl.style.maxHeight = `${Math.max(120, winH - Math.round(rect.bottom + 6) - safeBottom - 8)}px`;
      }
    } catch {}
  }

  let currentOverflowEntries = [];

  function toggleMoreMenu(forceOpen) {
    if (!moreBtnEl || currentOverflowEntries.length === 0) {
      closeMoreMenu();
      return false;
    }
    const nextOpen = typeof forceOpen === 'boolean' ? forceOpen : !moreMenuOpen;
    if (!nextOpen) {
      closeMoreMenu();
      return false;
    }
    const menu = populateMoreMenu(currentOverflowEntries);
    if (!menu) return false;
    moreMenuOpen = true;
    moreBtnEl.setAttribute?.('aria-expanded', 'true');
    menu.hidden = false;
    menu.removeAttribute?.('hidden');
    if (menu.style) menu.style.display = '';
    positionMoreMenu();
    return true;
  }

  function isCompactQuickBarViewport() {
    const winW = Number(globalThis.window?.innerWidth || doc?.documentElement?.clientWidth || 1280);
    return (winW > 0 && winW <= 600) || doc?.documentElement?.getAttribute?.('data-agy-compact-viewport') === 'true';
  }

  function updateQuickBarFade() {
    if (!quickBarEl) return;
    if (!isCompactQuickBarViewport()) {
      quickBarEl.setAttribute?.('data-fade', 'none');
      return;
    }
    const maxScroll = Math.max(0, Number(quickBarEl.scrollWidth || 0) - Number(quickBarEl.clientWidth || 0));
    if (maxScroll <= 4) {
      quickBarEl.setAttribute?.('data-fade', 'none');
      return;
    }
    const sl = Number(quickBarEl.scrollLeft || 0);
    const leftClip = sl > 4;
    const rightClip = sl < maxScroll - 4;
    const fade = (leftClip && rightClip) ? 'both' : (leftClip ? 'left' : (rightClip ? 'right' : 'none'));
    quickBarEl.setAttribute?.('data-fade', fade);
  }

  function updateQuickBarOverflowLayout() {
    if (!quickBarEl || !renderedQuickEntries.length) {
      currentOverflowEntries = [];
      closeMoreMenu();
      if (moreBtnEl) {
        moreBtnEl.hidden = true;
        moreBtnEl.setAttribute?.('hidden', 'true');
        if (moreBtnEl.style) moreBtnEl.style.display = 'none';
      }
      updateQuickBarFade();
      return { visibleCount: 0, overflowCount: 0 };
    }

    if (isCompactQuickBarViewport()) {
      for (const entry of renderedQuickEntries) {
        setEntryOverflowHidden(entry, false);
      }
      currentOverflowEntries = [];
      closeMoreMenu();
      if (moreBtnEl) {
        if (moreBtnEl.parentElement) moreBtnEl.remove?.();
        moreBtnEl.hidden = true;
        moreBtnEl.setAttribute?.('hidden', 'true');
        if (moreBtnEl.style) moreBtnEl.style.display = 'none';
      }
      updateQuickBarFade();
      return {
        visibleCount: renderedQuickEntries.length,
        overflowCount: 0
      };
    }

    const containerWidth = measureQuickBarContainerWidth();
    for (const entry of renderedQuickEntries) {
      const liveW = measureElementWidth(entry.btn);
      if (liveW > 0) entry.measuredWidth = liveW;
    }

    let reservedWidth = 4;
    for (const ch of Array.from(quickBarEl.children || [])) {
      if (!ownBarNodes.includes(ch)) {
        const ew = measureElementWidth(ch);
        if (ew > 0) reservedWidth += ew + 4;
      }
    }
    if (toastEl && !toastEl.hidden) {
      const tw = measureElementWidth(toastEl);
      if (tw > 0) reservedWidth += tw + 4;
    }

    const layout = computeQuickBarOverflowLayout({
      containerWidth,
      items: renderedQuickEntries.map((entry) => ({
        width: entry.measuredWidth || estimateQuickItemWidth(entry.label),
        label: entry.label,
        preferOverflow: entry.preferOverflow
      })),
      reservedWidth,
      gap: 4,
      moreButtonWidth: 50
    });

    const visibleSet = new Set(layout.visibleIndices);
    renderedQuickEntries.forEach((entry, idx) => {
      setEntryOverflowHidden(entry, !visibleSet.has(idx));
    });

    currentOverflowEntries = layout.overflowIndices.map((idx) => renderedQuickEntries[idx]).filter(Boolean);

    if (moreBtnEl) {
      if (layout.showMore && currentOverflowEntries.length > 0) {
        const count = currentOverflowEntries.length;
        if (moreBtnEl.parentElement !== quickBarEl) {
          if (toastEl && toastEl.parentElement === quickBarEl && typeof quickBarEl.insertBefore === 'function') {
            quickBarEl.insertBefore(moreBtnEl, toastEl);
          } else {
            appendOwnNode(moreBtnEl);
          }
          if (!ownBarNodes.includes(moreBtnEl)) ownBarNodes.push(moreBtnEl);
        }
        moreBtnEl.hidden = false;
        moreBtnEl.removeAttribute?.('hidden');
        if (moreBtnEl.style) moreBtnEl.style.display = '';
        moreBtnEl.setAttribute?.('aria-label', tr('quickBar.moreAria', { count }));
        moreBtnEl.setAttribute?.('title', tr('quickBar.moreTitle', { count }));
        moreBtnEl.innerHTML = `<span class="agy-qcap-label">+${count}</span><span class="agy-qcap-icon" aria-hidden="true">${CHEVRON_DOWN_SVG}</span>`;
        if (moreMenuOpen) {
          populateMoreMenu(currentOverflowEntries);
          positionMoreMenu();
        }
      } else {
        if (moreBtnEl.parentElement) moreBtnEl.remove?.();
        moreBtnEl.hidden = true;
        moreBtnEl.setAttribute?.('hidden', 'true');
        if (moreBtnEl.style) moreBtnEl.style.display = 'none';
        closeMoreMenu();
      }
    }

    updateQuickBarFade();
    return {
      visibleCount: layout.visibleIndices.length,
      overflowCount: currentOverflowEntries.length
    };
  }

  let extAgentAdapters = Array.isArray(options.externalAdapters) ? [...options.externalAdapters] : [];
  let extAgentAdaptersLoaded = Array.isArray(options.externalAdapters);
  let extAgentMenuEl = null;
  let extAgentBtnEl = null;
  let extAgentMenuOpen = false;
  let extAgentMenuMode = 'gui'; // 'gui' | 'mention'
  let extAgentActiveIndex = 0;
  let extAgentActiveMention = null;
  let extAgentGuideId = '';
  let selectedExternalAgent = null;
  let activeDelegationRun = null;
  let delegationBarEl = null;
  let worktreeMode = 'new'; // 'new' | 'current' | 'existing'
  let selectedWorktreePath = '';
  let cachedWorktrees = [];
  let worktreeDirty = false;
  let handoffCards = [];
  let handoffContainerEl = null;
  let handoffLoadedForSession = '';
  const pendingApprovalEntries = new Map();
  const hookedNativeButtons = typeof WeakSet === 'function' ? new WeakSet() : null;

  function resolveCurrentChatSessionId() {
    return String(ctx.hostDom?.getSessionId?.() || '').trim();
  }

  async function refreshExternalAdapters(force = false) {
    if (Array.isArray(options.externalAdapters) && !force) {
      extAgentAdapters = [...options.externalAdapters];
      extAgentAdaptersLoaded = true;
      return extAgentAdapters;
    }
    if (extAgentAdaptersLoaded && !force && extAgentAdapters.length > 0) {
      return extAgentAdapters;
    }
    if (typeof ctx.bridge?.post === 'function') {
      try {
        /** @type {any} */
        const res = await ctx.bridge.post('/external-agents', { action: 'listAdapters' });
        if (res?.ok && Array.isArray(res.adapters)) {
          extAgentAdapters = res.adapters;
          extAgentAdaptersLoaded = true;
        }
      } catch {}
    }
    return extAgentAdapters;
  }

  async function refreshWorktreeSnapshot() {
    if (typeof ctx.bridge?.post !== 'function') return;
    try {
      /** @type {any} */
      const res = await ctx.bridge.post('/worktrees', { action: 'list' });
      if (res?.ok) {
        cachedWorktrees = Array.isArray(res.worktrees) ? res.worktrees : [];
        worktreeDirty = Boolean(res.dirty);
        renderDelegationBar();
      }
    } catch {}
  }

  function closeExternalAgentMenu() {
    extAgentMenuOpen = false;
    extAgentActiveMention = null;
    extAgentGuideId = '';
    extAgentBtnEl?.setAttribute?.('aria-expanded', 'false');
    if (extAgentMenuEl) {
      try { extAgentMenuEl.remove?.(); } catch {}
      extAgentMenuEl = null;
    }
  }

  function renderDelegationBar() {
    const rootEl = resolveComposerRoot();
    if (!selectedExternalAgent && !activeDelegationRun) {
      if (delegationBarEl) {
        try { delegationBarEl.remove?.(); } catch {}
        delegationBarEl = null;
      }
      return;
    }
    if (!doc?.createElement || !rootEl) return;
    const mountParent = rootEl.parentElement || rootEl;
    const mountRef = (quickBarEl && quickBarEl.parentElement === mountParent)
      ? quickBarEl
      : (rootEl.parentElement ? rootEl : (rootEl.firstChild || null));

    if (!delegationBarEl || delegationBarEl.isConnected === false) {
      delegationBarEl = doc.createElement('div');
      delegationBarEl.id = 'agy-delegation-bar';
      delegationBarEl.setAttribute?.('role', 'region');
      delegationBarEl.setAttribute?.('aria-label', tr('extAgent.barAria'));
    }
    delegationBarEl.innerHTML = '';

    if (activeDelegationRun) {
      const left = doc.createElement('div');
      left.className = 'agy-del-left';
      const pill = doc.createElement('span');
      pill.className = 'agy-del-agent-pill';
      pill.textContent = `@${activeDelegationRun.adapterId}`;
      const statusText = doc.createElement('span');
      statusText.textContent = tr('extAgent.runningStatus', {
        target: activeDelegationRun.branch || activeDelegationRun.worktreePath || tr('extAgent.isolatedWt')
      });
      left.appendChild(pill);
      left.appendChild(statusText);
      delegationBarEl.appendChild(left);

      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'agy-del-btn';
      cancelBtn.textContent = tr('extAgent.cancelDelegation');
      cancelBtn.addEventListener('click', () => {
        const sid = activeDelegationRun?.sessionId;
        if (sid && typeof ctx.bridge?.post === 'function') {
          void ctx.bridge.post('/external-agents', { action: 'cancelDelegation', sessionId: sid }).catch(() => {});
        }
        activeDelegationRun = null;
        renderDelegationBar();
      });
      delegationBarEl.appendChild(cancelBtn);
    } else if (selectedExternalAgent) {
      const left = doc.createElement('div');
      left.className = 'agy-del-left';

      const pill = doc.createElement('span');
      pill.className = 'agy-del-agent-pill';
      const agentLabel = resolveAdapterLocalizedText(selectedExternalAgent.displayName, getLocale()) || selectedExternalAgent.id;
      pill.textContent = `#${selectedExternalAgent.id} · ${agentLabel}`;
      left.appendChild(pill);

      const wtSelect = doc.createElement('select');
      wtSelect.className = 'agy-del-select';
      wtSelect.setAttribute?.('aria-label', tr('extAgent.selectWtAria'));

      const optNew = doc.createElement('option');
      optNew.value = 'new';
      optNew.textContent = tr('extAgent.wtNew');
      wtSelect.appendChild(optNew);

      const optCur = doc.createElement('option');
      optCur.value = 'current';
      optCur.textContent = tr('extAgent.wtCurrent');
      wtSelect.appendChild(optCur);

      for (const wt of cachedWorktrees) {
        if (!wt?.path) continue;
        const opt = doc.createElement('option');
        opt.value = `existing:${wt.path}`;
        opt.textContent = tr('extAgent.wtExisting', { label: wt.branch || wt.displayLabel || wt.path });
        wtSelect.appendChild(opt);
      }

      wtSelect.value = worktreeMode === 'existing' && selectedWorktreePath
        ? `existing:${selectedWorktreePath}`
        : worktreeMode;

      wtSelect.addEventListener('change', () => {
        const val = String(wtSelect.value || 'new');
        if (val.startsWith('existing:')) {
          worktreeMode = 'existing';
          selectedWorktreePath = val.slice('existing:'.length);
        } else {
          worktreeMode = val === 'current' ? 'current' : 'new';
          selectedWorktreePath = '';
        }
        renderDelegationBar();
      });
      left.appendChild(wtSelect);

      if (worktreeMode !== 'new' && worktreeDirty) {
        const dirtyHint = doc.createElement('span');
        dirtyHint.className = 'agy-del-dirty-hint';
        dirtyHint.textContent = tr('extAgent.dirtyHint');
        left.appendChild(dirtyHint);
      }

      delegationBarEl.appendChild(left);

      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'agy-del-btn';
      cancelBtn.textContent = tr('extAgent.backToMain');
      cancelBtn.addEventListener('click', () => {
        selectedExternalAgent = null;
        renderDelegationBar();
      });
      delegationBarEl.appendChild(cancelBtn);
    }

    if (delegationBarEl.parentElement !== mountParent) {
      if (mountRef && typeof mountParent.insertBefore === 'function') {
        mountParent.insertBefore(delegationBarEl, mountRef);
      } else {
        mountParent.appendChild(delegationBarEl);
      }
    }
  }

  function selectExternalAgent(adapter, mention = null) {
    if (!adapter || adapter.availability?.available === false) {
      extAgentGuideId = extAgentGuideId === adapter?.id ? '' : String(adapter?.id || '');
      renderExternalAgentMenu();
      return false;
    }
    const ed = getComposerEditor();
    if (ed && mention) {
      const curText = getComposerText(ed);
      const nextText = stripMentionTokenFromText(curText, mention);
      void replaceComposerTextAsync(ed, nextText, { preferPaste: false });
    }
    selectedExternalAgent = adapter;
    worktreeMode = 'new';
    selectedWorktreePath = '';
    closeExternalAgentMenu();
    renderDelegationBar();
    void refreshWorktreeSnapshot();
    try { ed?.focus?.(); } catch {}
    return true;
  }

  function getFilteredExternalAdapters() {
    const query = extAgentActiveMention ? extAgentActiveMention.query : '';
    return filterExternalAdapters(extAgentAdapters, query);
  }

  function renderExternalAgentMenu() {
    const mountHost = quickBarEl || resolveComposerRoot();
    if (!extAgentMenuOpen || !doc?.createElement || !mountHost) {
      if (extAgentMenuEl) {
        try { extAgentMenuEl.remove?.(); } catch {}
        extAgentMenuEl = null;
      }
      return;
    }
    const items = getFilteredExternalAdapters();
    if (extAgentMenuMode === 'mention' && items.length === 0) {
      closeExternalAgentMenu();
      return;
    }

    if (!extAgentMenuEl || extAgentMenuEl.isConnected === false) {
      extAgentMenuEl = doc.createElement('div');
      extAgentMenuEl.id = 'agy-ext-agent-menu';
      extAgentMenuEl.setAttribute?.('role', 'listbox');
      extAgentMenuEl.setAttribute?.('aria-label', tr('extAgent.menuAria'));
      extAgentMenuEl.addEventListener?.('mousedown', (e) => {
        e?.preventDefault?.();
        e?.stopPropagation?.();
      });
    }
    extAgentMenuEl.innerHTML = '';

    const header = doc.createElement('div');
    header.className = 'agy-ext-menu-header';
    const titleSpan = doc.createElement('span');
    titleSpan.textContent = tr('extAgent.menuTitle');
    const hintSpan = doc.createElement('span');
    hintSpan.textContent = tr('extAgent.menuHint');
    header.appendChild(titleSpan);
    header.appendChild(hintSpan);
    extAgentMenuEl.appendChild(header);

    if (items.length === 0) {
      const empty = doc.createElement('div');
      empty.className = 'agy-ext-menu-desc';
      empty.style.padding = '8px';
      empty.textContent = tr('extAgent.menuEmpty');
      extAgentMenuEl.appendChild(empty);
    } else {
      if (extAgentActiveIndex >= items.length) extAgentActiveIndex = 0;
      if (extAgentActiveIndex < 0) extAgentActiveIndex = items.length - 1;

      items.forEach((adapter, idx) => {
        const available = adapter?.availability?.available !== false;
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'agy-ext-menu-item';
        btn.setAttribute?.('role', 'option');
        btn.setAttribute?.('data-adapter-id', String(adapter.id || ''));
        btn.setAttribute?.('data-available', available ? 'true' : 'false');
        btn.setAttribute?.('data-active', idx === extAgentActiveIndex ? 'true' : 'false');

        const main = doc.createElement('div');
        main.className = 'agy-ext-menu-item-main';
        const titleRow = doc.createElement('div');
        titleRow.className = 'agy-ext-menu-title';
        const nameEl = doc.createElement('span');
        nameEl.textContent = resolveAdapterLocalizedText(adapter.displayName, getLocale()) || adapter.id;
        const idEl = doc.createElement('span');
        idEl.className = 'agy-ext-menu-id';
        idEl.textContent = `#${adapter.id}`;
        titleRow.appendChild(nameEl);
        titleRow.appendChild(idEl);

        const descEl = doc.createElement('div');
        descEl.className = 'agy-ext-menu-desc';
        descEl.textContent = available
          ? (resolveAdapterLocalizedText(adapter.description, getLocale()) || tr('extAgent.descFallback'))
          : (adapter.availability?.reason || tr('extAgent.unavailableFallback'));

        main.appendChild(titleRow);
        main.appendChild(descEl);
        btn.appendChild(main);

        const badge = doc.createElement('span');
        badge.className = 'agy-ext-menu-badge';
        badge.textContent = available ? tr('extAgent.badgeAvailable') : tr('extAgent.badgeUnavailable');
        btn.appendChild(badge);

        btn.addEventListener('click', (e) => {
          e?.preventDefault?.();
          e?.stopPropagation?.();
          extAgentActiveIndex = idx;
          selectExternalAgent(adapter, extAgentActiveMention);
        });
        extAgentMenuEl.appendChild(btn);

        if (!available && extAgentGuideId === adapter.id && adapter.installGuide) {
          const guide = doc.createElement('div');
          guide.className = 'agy-ext-menu-guide';
          const gTitle = doc.createElement('div');
          gTitle.textContent = resolveAdapterLocalizedText(adapter.installGuide.title, getLocale()) || tr('extAgent.installGuide');
          guide.appendChild(gTitle);
          if (adapter.installGuide.command) {
            const codeEl = doc.createElement('code');
            codeEl.textContent = adapter.installGuide.command;
            guide.appendChild(codeEl);
          }
          const probeBtn = doc.createElement('button');
          probeBtn.type = 'button';
          probeBtn.className = 'agy-del-btn';
          probeBtn.style.marginTop = '6px';
          probeBtn.textContent = tr('extAgent.reprobe');
          probeBtn.addEventListener('click', () => {
            void refreshExternalAdapters(true).then(() => renderExternalAgentMenu());
          });
          guide.appendChild(probeBtn);
          extAgentMenuEl.appendChild(guide);
        }
      });
    }

    if (extAgentMenuEl.parentElement !== mountHost) {
      mountHost.appendChild(extAgentMenuEl);
    }
  }

  async function toggleExternalAgentMenu(forceOpen) {
    const nextOpen = typeof forceOpen === 'boolean' ? forceOpen : !extAgentMenuOpen;
    if (!nextOpen) {
      closeExternalAgentMenu();
      return false;
    }
    extAgentMenuMode = 'gui';
    extAgentActiveMention = null;
    extAgentActiveIndex = 0;
    extAgentMenuOpen = true;
    extAgentBtnEl?.setAttribute?.('aria-expanded', 'true');
    await refreshExternalAdapters(false);
    renderExternalAgentMenu();
    return true;
  }

  async function dispatchExternalDelegation(promptText) {
    const adapter = selectedExternalAgent;
    const text = String(promptText || '').trim();
    if (!adapter || !text || typeof ctx.bridge?.post !== 'function') return false;
    const chatSessionId = resolveCurrentChatSessionId();
    /** @type {any} */
    const res = await ctx.bridge.post('/external-agents', {
      action: 'startDelegation',
      adapterId: adapter.fullId || adapter.id,
      prompt: text,
      worktreeMode,
      worktreePath: worktreeMode === 'existing' ? selectedWorktreePath : undefined,
      chatSessionId,
      title: `${adapter.id}: ${text.slice(0, 48)}`
    });
    if (!res?.ok) {
      showQuickToast(res?.error || tr('extAgent.launchFailed'), { tone: 'error', ms: 3200 });
      return false;
    }
    activeDelegationRun = {
      sessionId: res.sessionId,
      adapterId: adapter.id,
      worktreePath: res.worktreePath,
      branch: res.branch
    };
    selectedExternalAgent = null;
    const ed = getComposerEditor();
    if (ed) {
      void replaceComposerTextAsync(ed, '', { preferPaste: false });
    }
    renderDelegationBar();
    return true;
  }

  function syncExternalAgentMentionFromEditor(editor) {
    if (!editor || isProgrammaticFill) return;
    const text = getComposerText(editor);
    const mention = parseExternalAgentMention(text, extAgentAdapters);
    if (mention) {
      extAgentMenuMode = 'mention';
      extAgentActiveMention = mention;
      extAgentMenuOpen = true;
      extAgentActiveIndex = 0;
      if (!extAgentAdaptersLoaded) {
        void refreshExternalAdapters(false).then(() => renderExternalAgentMenu());
      }
      renderExternalAgentMenu();
    } else if (extAgentMenuOpen && extAgentMenuMode === 'mention') {
      closeExternalAgentMenu();
    }
  }

  function renderSingleHandoffCard(card) {
    const el = doc.createElement('div');
    el.className = 'agy-handoff-card';
    el.setAttribute?.('data-agy-handoff-run-id', card.runId);
    el.setAttribute?.('data-status', card.status || 'completed');

    const head = doc.createElement('div');
    head.className = 'agy-handoff-card-head';
    const titleWrap = doc.createElement('div');
    titleWrap.className = 'agy-handoff-card-title';
    const titleText = doc.createElement('span');
    titleText.textContent = card.title || tr('handoff.defaultTitle');
    const agentBadge = doc.createElement('span');
    agentBadge.className = 'agy-handoff-badge';
    agentBadge.textContent = card.adapterId || 'agent';
    const statusBadge = doc.createElement('span');
    statusBadge.className = 'agy-handoff-badge';
    statusBadge.textContent = card.status || 'completed';
    titleWrap.appendChild(titleText);
    titleWrap.appendChild(agentBadge);
    titleWrap.appendChild(statusBadge);
    head.appendChild(titleWrap);
    el.appendChild(head);

    if (card.summary) {
      const sum = doc.createElement('div');
      sum.className = 'agy-handoff-summary';
      sum.textContent = card.summary;
      el.appendChild(sum);
    }

    const meta = doc.createElement('div');
    meta.className = 'agy-handoff-meta';
    const statsSpan = doc.createElement('span');
    const fileCount = card.diffStat?.filesChanged ?? card.changedFiles?.length ?? 0;
    const diffText = card.diffStat?.summary || tr('handoff.filesChanged', { count: fileCount });
    statsSpan.textContent = `${diffText}${card.branch ? ` · ${card.branch}` : ''}`;
    meta.appendChild(statsSpan);

    const actions = doc.createElement('div');
    actions.className = 'agy-handoff-actions';

    const openBtn = doc.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'agy-handoff-btn';
    openBtn.setAttribute?.('data-variant', 'primary');
    openBtn.setAttribute?.('data-handoff-action', 'open');
    openBtn.textContent = 'Open';
    openBtn.addEventListener('click', async () => {
      let opened = false;
      try {
        const viewerSvc = ctx.services?.get?.('viewer');
        if (viewerSvc && typeof viewerSvc.openArtifactResult === 'function') {
          await viewerSvc.openArtifactResult(card);
          opened = true;
        } else if (typeof ctx.services?.call === 'function') {
          /** @type {any} */
          const res = await /** @type {any} */ (ctx.services).call('viewer', 'openArtifactResult', [card], { optional: true });
          if (res?.ok !== false && res !== null && res !== undefined) opened = true;
        }
      } catch {}
      if (!opened) {
        let fallback = el.querySelector?.('.agy-handoff-fallback');
        if (fallback) {
          fallback.remove?.();
        } else {
          fallback = doc.createElement('div');
          fallback.className = 'agy-handoff-fallback';
          const parts = [];
          if (card.summary) parts.push(tr('handoff.fallbackSummary', { summary: card.summary }));
          if (card.changedFiles?.length) parts.push(tr('handoff.fallbackFiles', { files: card.changedFiles.join(', ') }));
          if (card.remainingRisks?.length) parts.push(tr('handoff.fallbackRisks', { risks: card.remainingRisks.join('; ') }));
          parts.push(tr('handoff.fallbackHint'));
          fallback.textContent = parts.join('\n');
          el.appendChild(fallback);
        }
      }
    });

    const refBtn = doc.createElement('button');
    refBtn.type = 'button';
    refBtn.className = 'agy-handoff-btn';
    refBtn.setAttribute?.('data-handoff-action', 'reference');
    refBtn.textContent = tr('handoff.reference');
    refBtn.addEventListener('click', () => {
      const brief = buildDelegationReferenceText(card, getLocale());
      insertTextIntoComposer(brief, false);
    });

    actions.appendChild(openBtn);
    actions.appendChild(refBtn);
    meta.appendChild(actions);
    el.appendChild(meta);
    return el;
  }

  function syncHandoffCardsInDom() {
    if (isDisposed || !doc?.createElement) return;
    const msgList = ctx.anchors.query('chat.messageList');
    if (!msgList) return;
    const currentSid = resolveCurrentChatSessionId();

    const visibleCards = [];
    const seenRunIds = new Set();
    for (const card of handoffCards) {
      if (!card?.runId || seenRunIds.has(card.runId)) continue;
      if (currentSid && card.chatSessionId && card.chatSessionId !== currentSid) continue;
      if (currentSid && !card.chatSessionId && card.sessionId && card.sessionId !== currentSid) continue;
      seenRunIds.add(card.runId);
      visibleCards.push(card);
    }

    if (visibleCards.length === 0) {
      if (handoffContainerEl) {
        try { handoffContainerEl.remove?.(); } catch {}
        handoffContainerEl = null;
      }
      return;
    }

    if (!handoffContainerEl || handoffContainerEl.parentElement !== msgList || handoffContainerEl.isConnected === false) {
      if (handoffContainerEl) {
        try { handoffContainerEl.remove?.(); } catch {}
      }
      handoffContainerEl = doc.createElement('div');
      handoffContainerEl.className = 'agy-handoff-cards-container';
      msgList.appendChild(handoffContainerEl);
    }
    handoffContainerEl.setAttribute?.('data-agy-session-id', currentSid);
    handoffContainerEl.innerHTML = '';
    for (const card of visibleCards) {
      handoffContainerEl.appendChild(renderSingleHandoffCard(card));
    }
  }

  function upsertLocalHandoffCard(raw) {
    const card = normalizeHandoffEnvelope(raw);
    if (!card) return;
    if (!card.chatSessionId && activeDelegationRun?.sessionId === card.sessionId) {
      card.chatSessionId = resolveCurrentChatSessionId();
    }
    if (activeDelegationRun?.sessionId === card.sessionId) {
      activeDelegationRun = null;
      renderDelegationBar();
    }
    handoffCards = [card, ...handoffCards.filter((c) => c.runId !== card.runId)].slice(0, 50);
    syncHandoffCardsInDom();
  }

  async function loadHandoffCardsForCurrentSession() {
    const sid = resolveCurrentChatSessionId();
    if (sid === handoffLoadedForSession) return;
    handoffLoadedForSession = sid;
    if (typeof ctx.bridge?.post === 'function') {
      try {
        /** @type {any} */
        const res = await ctx.bridge.post('/handoff-cards', { action: 'list', chatSessionId: sid });
        if (res?.ok && Array.isArray(res.items)) {
          handoffCards = res.items;
        }
      } catch {}
    }
    syncHandoffCardsInDom();
  }

  function checkPendingApprovalButtonsConnected() {
    for (const [dedupeKey, entry] of pendingApprovalEntries.entries()) {
      if (!entry.buttonEl || entry.buttonEl.isConnected === false) {
        pendingApprovalEntries.delete(dedupeKey);
        if (!entry.replaying && !entry.cancelled && typeof ctx.bridge?.post === 'function') {
          entry.cancelled = true;
          void ctx.bridge.post('/high-risk-approval', {
            action: 'cancel',
            approvalId: entry.approvalId,
            sessionId: entry.sessionId,
            fingerprint: entry.fingerprint
          }).catch(() => {});
        }
      }
    }
  }

  function evaluateActionApproval(buttonOrSelector, contextText) {
    const buttonEl = typeof buttonOrSelector === 'string'
      ? doc?.querySelector?.(buttonOrSelector)
      : buttonOrSelector;
    const check = shouldBlockAutoAccept(contextText);
    if (check.blocked) {
      const joinedLabels = check.labels.join(',');
      const prevRisk = buttonEl?.getAttribute?.('data-agy-high-risk') || '';
      buttonEl?.setAttribute?.('data-agy-high-risk', joinedLabels);
      if (buttonEl?.style?.setProperty) {
        buttonEl.style.setProperty('border-color', '#ef4444');
        buttonEl.style.setProperty('color', '#ef4444');
      }
      if (!buttonEl || prevRisk !== joinedLabels) {
        ctx.events.emit('composer:high-risk-detected@1', { labels: check.labels });
      }

      const shouldPush = (settings.autoAccept && settings.pushHighRiskToApprovalQueue !== false)
        || (!settings.autoAccept && settings.pushHighRiskWithoutAutoAccept === true);

      if (shouldPush && buttonEl && typeof ctx.bridge?.post === 'function') {
        const reqSessionId = resolveCurrentChatSessionId();
        const btnText = String(buttonEl.textContent || '').trim();
        const fingerprint = computeActionFingerprint(reqSessionId, btnText, contextText);
        const dedupeKey = `${reqSessionId}::${fingerprint}`;

        if (!pendingApprovalEntries.has(dedupeKey)) {
          const entry = {
            sessionId: reqSessionId,
            fingerprint,
            buttonEl,
            contextText: String(contextText || ''),
            approvalId: null,
            replaying: false,
            cancelled: false
          };
          pendingApprovalEntries.set(dedupeKey, entry);

          if (!hookedNativeButtons || !hookedNativeButtons.has(buttonEl)) {
            hookedNativeButtons?.add?.(buttonEl);
            buttonEl.addEventListener?.('click', () => {
              if (entry.replaying || entry.cancelled) return;
              entry.cancelled = true;
              pendingApprovalEntries.delete(dedupeKey);
              void ctx.bridge.post('/high-risk-approval', {
                action: 'cancel',
                approvalId: entry.approvalId,
                sessionId: entry.sessionId,
                fingerprint: entry.fingerprint
              }).catch(() => {});
            });
          }

          void ctx.bridge.post('/high-risk-approval', {
            action: 'request',
            sessionId: reqSessionId,
            fingerprint,
            labels: check.labels,
            commandSummary: contextText,
            title: `高危命令审批 (${joinedLabels})`
          }).then((/** @type {any} */ res) => {
            pendingApprovalEntries.delete(dedupeKey);
            const record = res?.record;
            if (!res?.ok || !record) return;
            entry.approvalId = record.approvalId || entry.approvalId;
            if (entry.cancelled) return;
            if (record.status === 'approved') {
              const verify = verifyApprovalReplay({
                requestedSessionId: reqSessionId,
                currentSessionId: resolveCurrentChatSessionId(),
                buttonEl,
                requestedContextText: entry.contextText,
                currentContextText: extractActionContextText(buttonEl)
              });
              if (verify.ok) {
                entry.replaying = true;
                try { buttonEl.click(); } finally { entry.replaying = false; }
                const ch = record.resolution?.channel || '远程';
                showQuickToast(`已由 ${ch} 端批准执行`, { ms: 2800 });
              } else {
                showQuickToast(`审批安全校验未通过 (${verify.reason})，已中止执行`, { tone: 'error', ms: 3500 });
              }
            } else if (record.status === 'rejected' || record.status === 'expired') {
              showQuickToast(
                record.status === 'rejected' ? '高危操作审批已拒绝，保持拦截' : '高危操作审批已超时，保持拦截',
                { ms: 3200 }
              );
            }
          }).catch(() => {
            pendingApprovalEntries.delete(dedupeKey);
          });
        }
      }

      return { executed: false, blocked: true, labels: check.labels };
    }
    if (!settings.autoAccept) {
      return { executed: false, blocked: false, reason: 'autoAccept_disabled' };
    }
    if (typeof buttonEl?.click === 'function') {
      buttonEl.click();
      return { executed: true, blocked: false };
    }
    return { executed: false, blocked: false, reason: 'no_clickable_button' };
  }

  function extractActionContextText(btn) {
    if (!btn) return '';
    const directCmd = btn.getAttribute?.('data-command');
    if (directCmd) return directCmd;
    let cur = btn.parentElement || null;
    let fallbackTxt = '';
    for (let depth = 0; depth < 2 && cur && cur !== doc?.body && cur !== doc?.documentElement; depth++) {
      const tid = String(cur.getAttribute?.('data-testid') || '').toLowerCase();
      if (depth > 0 && (tid === 'agent-response' || tid === 'turn-cards-container')) break;
      if (typeof cur.querySelectorAll === 'function') {
        const codeEls = Array.from(cur.querySelectorAll('pre, code') || []);
        const codeParts = [];
        for (const ce of codeEls) {
          const t = String(ce?.textContent || '').trim();
          if (t) codeParts.push(t);
        }
        if (codeParts.length > 0) return codeParts.join('\n');
      }
      const txt = String(cur.textContent || '').trim();
      if (txt && txt.length <= 2000) fallbackTxt = txt;
      const role = String(cur.getAttribute?.('role') || '').toLowerCase();
      if (tid === 'agent-response' || tid === 'turn-cards-container' || role === 'dialog') break;
      cur = cur.parentElement || null;
    }
    return fallbackTxt || btn.parentElement?.textContent || btn.textContent || '';
  }

  function scanActionButtons() {
    checkPendingApprovalButtonsConnected();
    const btns = ctx.anchors.queryAll('chat.actionButtons');
    const results = [];
    for (const btn of btns) {
      const txt = extractActionContextText(btn);
      if (/^(?:Accept|Run|Allow|继续|运行|允许)/i.test(String(btn.textContent || '').trim()) || shouldBlockAutoAccept(txt).blocked) {
        results.push(evaluateActionApproval(btn, txt));
      }
    }
    return results;
  }

  function dismissSecretGuardDialog() {
    if (secretGuardModalEl) {
      try { secretGuardModalEl.remove?.(); } catch {}
      secretGuardModalEl = null;
    }
  }

  async function applyRedactedDraftAndMaybeSend(editor, maskedText, matchCount, autoSend) {
    if (!editor || isDisposed || secretGuardRedacting) return false;
    secretGuardRedacting = true;
    try {
      const applied = await replaceComposerTextAsync(editor, maskedText, { preferPaste: true });
      if (!applied || isDisposed) {
        showQuickToast(tSecret('secret.redactFailed'), { ms: 3200 });
        return false;
      }
      if (autoSend) {
        const afterText = getComposerText(editor);
        const recheck = scanDraftForSecrets(afterText, ctx.redactor, {
          whitelist: settings.secretGuardWhitelist
        });
        if (recheck.hasSecrets) {
          showQuickToast(tSecret('secret.redactFailed'), { ms: 3200 });
          return false;
        }
        bypassSecretGuardOnce = true;
        let sent = false;
        try {
          sent = submitComposerIfPending(editor);
        } finally {
          bypassSecretGuardOnce = false;
        }
        showQuickToast(tSecret('secret.autoRedactedToast', { count: matchCount }), { ms: 2600 });
        return sent;
      }
      try { editor.focus?.(); } catch {}
      showQuickToast(tSecret('secret.redactedOnlyToast', { count: matchCount }), { ms: 3000 });
      return true;
    } finally {
      secretGuardRedacting = false;
    }
  }

  function showSecretGuardDialog(editor, scanResult) {
    dismissSecretGuardDialog();
    if (!doc || typeof doc.createElement !== 'function') return null;
    const hostParent = doc.body || doc.documentElement;
    if (!hostParent || typeof hostParent.appendChild !== 'function') return null;

    const backdrop = doc.createElement('div');
    backdrop.id = 'agy-secret-guard-backdrop';
    backdrop.setAttribute('data-agy-secret-guard', '1');
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-label', tSecret('secret.title'));

    const dialog = doc.createElement('div');
    dialog.className = 'agy-secret-guard-dialog';

    const header = doc.createElement('div');
    header.className = 'agy-secret-guard-header';
    header.textContent = `⚠ ${tSecret('secret.title')} (${scanResult.matches.length})`;
    dialog.appendChild(header);

    const subtitle = doc.createElement('p');
    subtitle.className = 'agy-secret-guard-subtitle';
    subtitle.textContent = tSecret('secret.subtitle');
    dialog.appendChild(subtitle);

    const list = doc.createElement('ul');
    list.className = 'agy-secret-guard-list';
    for (const m of scanResult.matches) {
      const li = doc.createElement('li');
      li.className = 'agy-secret-guard-item';
      li.setAttribute('data-secret-rule', m.ruleId);

      const meta = doc.createElement('div');
      meta.className = 'agy-secret-guard-item-meta';

      const ruleSpan = doc.createElement('span');
      ruleSpan.className = 'agy-secret-guard-rule';
      ruleSpan.textContent = m.ruleId;

      const posSpan = doc.createElement('span');
      posSpan.className = 'agy-secret-guard-pos';
      posSpan.textContent = `第 ${m.line} 行第 ${m.col} 列 (${m.start}..${m.end})`;

      meta.appendChild(ruleSpan);
      meta.appendChild(posSpan);

      const preview = doc.createElement('code');
      preview.className = 'agy-secret-guard-preview';
      preview.textContent = m.matchPreview;

      li.appendChild(meta);
      li.appendChild(preview);
      list.appendChild(li);
    }
    dialog.appendChild(list);

    const actions = doc.createElement('div');
    actions.className = 'agy-secret-guard-actions';

    const cancelBtn = doc.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'agy-secret-guard-btn';
    cancelBtn.setAttribute('data-secret-action', 'cancel');
    cancelBtn.textContent = tSecret('secret.cancel');
    cancelBtn.addEventListener('click', () => {
      dismissSecretGuardDialog();
      try { editor?.focus?.(); } catch {}
    });

    const sendAnywayBtn = doc.createElement('button');
    sendAnywayBtn.type = 'button';
    sendAnywayBtn.className = 'agy-secret-guard-btn';
    sendAnywayBtn.setAttribute('data-variant', 'danger');
    sendAnywayBtn.setAttribute('data-secret-action', 'send-anyway');
    sendAnywayBtn.textContent = tSecret('secret.sendAnyway');
    sendAnywayBtn.addEventListener('click', () => {
      dismissSecretGuardDialog();
      bypassSecretGuardOnce = true;
      try {
        submitComposerIfPending(editor);
      } finally {
        bypassSecretGuardOnce = false;
      }
    });

    const redactOnlyBtn = doc.createElement('button');
    redactOnlyBtn.type = 'button';
    redactOnlyBtn.className = 'agy-secret-guard-btn';
    redactOnlyBtn.setAttribute('data-secret-action', 'redact-only');
    redactOnlyBtn.textContent = tSecret('secret.redactOnly');
    redactOnlyBtn.addEventListener('click', () => {
      dismissSecretGuardDialog();
      void applyRedactedDraftAndMaybeSend(editor, scanResult.maskedText, scanResult.matches.length, false);
    });

    const redactAndSendBtn = doc.createElement('button');
    redactAndSendBtn.type = 'button';
    redactAndSendBtn.className = 'agy-secret-guard-btn';
    redactAndSendBtn.setAttribute('data-variant', 'primary');
    redactAndSendBtn.setAttribute('data-secret-action', 'redact-and-send');
    redactAndSendBtn.textContent = tSecret('secret.redactAndSend');
    redactAndSendBtn.addEventListener('click', () => {
      dismissSecretGuardDialog();
      void applyRedactedDraftAndMaybeSend(editor, scanResult.maskedText, scanResult.matches.length, true);
    });

    actions.appendChild(cancelBtn);
    actions.appendChild(sendAnywayBtn);
    actions.appendChild(redactOnlyBtn);
    actions.appendChild(redactAndSendBtn);
    dialog.appendChild(actions);

    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) {
        dismissSecretGuardDialog();
      }
    });

    backdrop.appendChild(dialog);
    hostParent.appendChild(backdrop);
    secretGuardModalEl = backdrop;
    try { redactAndSendBtn?.focus?.(); } catch {}
    return backdrop;
  }

  function checkSecretGuardBeforeSend(e, editor, textToSend) {
    if (!settings.secretGuardEnabled) return false;
    if (bypassSecretGuardOnce) {
      bypassSecretGuardOnce = false;
      return false;
    }
    if (!textToSend || !textToSend.trim()) return false;
    const scanResult = scanDraftForSecrets(textToSend, ctx.redactor, {
      whitelist: settings.secretGuardWhitelist
    });
    if (!scanResult.hasSecrets) return false;

    e?.preventDefault?.();
    e?.stopPropagation?.();
    e?.stopImmediatePropagation?.();

    if (settings.secretGuardAction === 'auto-redact') {
      void applyRedactedDraftAndMaybeSend(editor, scanResult.maskedText, scanResult.matches.length, true);
    } else {
      showSecretGuardDialog(editor, scanResult);
    }
    return true;
  }

  const onDocKeyDown = (e) => {
    if (!e) return;
    if (e.key === 'Escape' && secretGuardModalEl) {
      dismissSecretGuardDialog();
      try { getComposerEditor()?.focus?.(); } catch {}
      e.preventDefault?.();
      e.stopPropagation?.();
      return;
    }
    if (extAgentMenuOpen) {
      const items = getFilteredExternalAdapters();
      if (e.key === 'Escape') {
        closeExternalAgentMenu();
        e.preventDefault?.();
        e.stopPropagation?.();
        return;
      }
      if (e.key === 'ArrowDown' && items.length > 0) {
        extAgentActiveIndex = (extAgentActiveIndex + 1) % items.length;
        renderExternalAgentMenu();
        e.preventDefault?.();
        e.stopPropagation?.();
        return;
      }
      if (e.key === 'ArrowUp' && items.length > 0) {
        extAgentActiveIndex = (extAgentActiveIndex - 1 + items.length) % items.length;
        renderExternalAgentMenu();
        e.preventDefault?.();
        e.stopPropagation?.();
        return;
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && items.length > 0 && !e.shiftKey) {
        e.preventDefault?.();
        e.stopPropagation?.();
        e.stopImmediatePropagation?.();
        selectExternalAgent(items[extAgentActiveIndex], extAgentActiveMention);
        return;
      }
    }
    if (e.key === 'Escape' && moreMenuOpen) {
      closeMoreMenu();
      e.preventDefault?.();
      e.stopPropagation?.();
      return;
    }
    const shortcutSpec = typeof settings.optimizerShortcut === 'string' ? settings.optimizerShortcut.trim() : '';
    if (shortcutSpec && matchesShortcutEvent(e, shortcutSpec)) {
      const target = e.target;
      const inSettingsUi = Boolean(
        target?.getAttribute?.('data-shortcut-input')
        || target?.getAttribute?.('data-field-modal-textarea')
        || target?.closest?.('#agy-daddy-host, #agy-native-settings-mount, .ag-modal-dialog, .ag-field-modal-dialog')
      );
      if (!inSettingsUi) {
        e.preventDefault?.();
        e.stopPropagation?.();
        if (promptOptLoading) return;
        const ed = getComposerEditor();
        const curText = getComposerText(ed);
        if (promptOptUndoState && curText === promptOptUndoState.optimized && curText.trim().length > 0) {
          undoPromptOptimization();
        } else {
          void runPromptOptimization();
        }
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
      if (!isImeComposingEvent(e)) {
        const ed = getComposerEditor();
        if (ed && isEventAllowedForComposer(e, ed)) {
          const textToSend = getComposerText(ed);
          if (textToSend.trim().length > 0) {
            if (checkSecretGuardBeforeSend(e, ed, textToSend)) {
              return;
            }
            if (selectedExternalAgent) {
              e.preventDefault?.();
              e.stopPropagation?.();
              e.stopImmediatePropagation?.();
              void dispatchExternalDelegation(textToSend);
              return;
            }
            beginPendingSentSubmission(textToSend);
          }
        }
      }
      clearPromptOptUndoState();
      return;
    }
    if (isImeComposingEvent(e)) return;
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    const ed = getComposerEditor();
    if (!isEventAllowedForComposer(e, ed)) return;
    if (pendingSentSubmission) {
      flushPendingSentSubmission(ed);
    }
    const isEditorEmpty = !hasPendingComposerContent(ed);
    if (!isEditorEmpty) return;

    if (e.key === 'ArrowUp' && settings.arrowUpRecallLastSent !== false) {
      if (!ed || e.defaultPrevented) return;
      if (recallInFlight) {
        e.preventDefault?.();
        e.stopPropagation?.();
        return;
      }
      const lastMsg = getLastSentMessage();
      if (!lastMsg) return;
      if (recallLastSentMessage(ed)) {
        e.preventDefault?.();
        e.stopPropagation?.();
      }
      return;
    }

    if (!settings.ghostSuggest || ghostDismissed) return;

    if (e.key === 'Tab' || e.key === 'ArrowRight') {
      if (acceptGhostSuggestion()) {
        e.preventDefault?.();
        e.stopPropagation?.();
      }
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (cycleGhostSuggestion(e.key === 'ArrowDown' ? 1 : -1)) {
        e.preventDefault?.();
        e.stopPropagation?.();
      }
    } else if (e.key === 'Escape') {
      ghostDismissed = true;
      renderGhostPill();
      e.preventDefault?.();
      e.stopPropagation?.();
    }
  };

  const onDocClick = (e) => {
    if (!e) return;
    if (moreMenuOpen) {
      const tgt = e.target;
      const insideMenu = Boolean(moreMenuEl?.contains?.(tgt) || moreBtnEl?.contains?.(tgt));
      if (!insideMenu) closeMoreMenu();
    }
    if (extAgentMenuOpen) {
      const tgt = e.target;
      const insideExt = Boolean(extAgentMenuEl?.contains?.(tgt) || extAgentBtnEl?.contains?.(tgt));
      if (!insideExt) closeExternalAgentMenu();
    }
    if (!isSendButtonTarget(e.target)) return;
    const ed = getComposerEditor();
    if (!ed) return;
    const textToSend = getComposerText(ed);
    if (textToSend.trim().length > 0) {
      if (checkSecretGuardBeforeSend(e, ed, textToSend)) {
        return;
      }
      if (selectedExternalAgent) {
        e.preventDefault?.();
        e.stopPropagation?.();
        e.stopImmediatePropagation?.();
        void dispatchExternalDelegation(textToSend);
        return;
      }
      beginPendingSentSubmission(textToSend);
    }
  };

  const onWindowResize = () => {
    if (isDisposed || !quickBarEl) return;
    if (moreMenuOpen) closeMoreMenu();
    updateQuickBarOverflowLayout();
  };

  const onDocCompositionStart = () => {
    isImeComposing = true;
  };

  const onDocCompositionEnd = () => {
    isImeComposing = false;
    onDocEditorSync();
  };

  const onDocInput = () => {
    if (isProgrammaticFill) return;
    const ed = getComposerEditor();
    if (pendingSentSubmission) {
      flushPendingSentSubmission(ed);
    }
    const cur = getComposerText(ed);
    if (promptOptUndoState && cur !== promptOptUndoState.optimized) {
      promptOptUndoState = null;
    }
    optBtnEl?.removeAttribute?.('data-error');
    syncPromptOptimizerUI();
    syncExternalAgentMentionFromEditor(ed);
  };

  const onDocEditorSync = () => {
    if (isProgrammaticFill) return;
    const ed = getComposerEditor();
    if (pendingSentSubmission) {
      flushPendingSentSubmission(ed);
    }
    const cur = getComposerText(ed);
    if (promptOptUndoState && cur !== promptOptUndoState.optimized) {
      promptOptUndoState = null;
    }
    syncPromptOptimizerUI();
  };

  doc?.addEventListener?.('keydown', onDocKeyDown, true);
  doc?.addEventListener?.('click', onDocClick, true);
  doc?.addEventListener?.('input', onDocInput, true);
  doc?.addEventListener?.('keyup', onDocEditorSync, true);
  doc?.addEventListener?.('paste', onDocEditorSync, true);
  doc?.addEventListener?.('compositionstart', onDocCompositionStart, true);
  doc?.addEventListener?.('compositionend', onDocCompositionEnd, true);
  doc?.addEventListener?.('focus', onDocEditorSync, true);
  globalThis.window?.addEventListener?.('resize', onWindowResize);

  const stopComposerObs = ctx.anchors.observe('composer.root', (el) => {
    if (el) renderQuickBar(resolveComposerRoot() || el);
  });

  const stopEditorObs = ctx.anchors.observe('composer.editor', () => {
    const root = resolveComposerRoot();
    if (root) renderQuickBar(root);
  });

  const stopActionObs = ctx.anchors.observe('chat.actionButtons', () => {
    scanActionButtons();
  });

  const stopMsgListObs = ctx.anchors.observe('chat.messageList', () => {
    void loadHandoffCardsForCurrentSession();
    syncHandoffCardsInDom();
  });

  function isMountedBeforeRef(parent, node, ref) {
    if (!parent || !node || node.isConnected === false || node.parentElement !== parent) return false;
    if (ref && ref !== node) {
      const kids = Array.from(parent.children || []);
      const nIdx = kids.indexOf(node);
      const rIdx = kids.indexOf(ref);
      if (rIdx >= 0 && nIdx !== rIdx - 1) return false;
    }
    return true;
  }

  function resolvePromptOptimizerExpectedMount(rootEl) {
    const footer = typeof rootEl?.querySelector === 'function'
      ? rootEl.querySelector('.agy-composer-footer')
      : null;
    const sendBtn = ctx.anchors.query('composer.sendButton')
      || (typeof rootEl?.querySelector === 'function'
        ? rootEl.querySelector(SEND_OR_CANCEL_BUTTON_SELECTOR)
        : null);
    let mountParent = rootEl;
    let mountRef = null;
    if (footer) {
      mountParent = footer.parentElement || rootEl;
      mountRef = footer;
    } else if (sendBtn && sendBtn.parentElement && sendBtn.parentElement !== rootEl) {
      mountParent = sendBtn.parentElement.parentElement || rootEl;
      mountRef = sendBtn.parentElement;
    } else if (sendBtn && sendBtn.parentElement === rootEl) {
      mountParent = rootEl;
      mountRef = sendBtn;
    }
    return { mountParent, mountRef };
  }

  function areComposerWidgetsConnected(currentRoot) {
    if (!currentRoot || currentRoot.isConnected === false || currentRoot !== mountedRootEl) return false;
    const expectedParent = currentRoot.parentElement || currentRoot;
    const expectedQuickRef = currentRoot.parentElement ? currentRoot : (currentRoot.firstChild || null);
    if (settings.showPromptOptimizer !== false) {
      const { mountParent: expectedOptParent, mountRef: expectedOptRef } = resolvePromptOptimizerExpectedMount(currentRoot);
      if (!isMountedBeforeRef(expectedOptParent, optWrapEl, expectedOptRef)) return false;
    }
    if (settings.showQuickBar && !isMountedBeforeRef(expectedParent, quickBarEl, expectedQuickRef)) {
      return false;
    }
    if (settings.ghostSuggest) {
      const expectedGhostRef = (quickBarEl && quickBarEl.parentElement === expectedParent)
        ? quickBarEl
        : expectedQuickRef;
      if (!isMountedBeforeRef(expectedParent, ghostEl, expectedGhostRef)) return false;
    }
    return true;
  }

  function buildComposerSignalKey(signals) {
    if (!signals) return '';
    const text = String(signals.lastAssistantText || '');
    return `${signals.sessionId || ''}\0${signals.isNewChat ? 1 : 0}\0${signals.isAssistantBusy ? 1 : 0}\0${text.length}\0${text.slice(-800)}`;
  }

  function isChatTurnNodeOrContains(node) {
    if (!node || typeof node !== 'object') return false;
    if (typeof node.getAttribute === 'function') {
      const tid = node.getAttribute('data-testid');
      if (tid === 'agent-response' || tid === 'user-message') return true;
    }
    if (typeof node.querySelector === 'function') {
      try {
        if (node.querySelector('[data-testid="agent-response"], [data-testid="user-message"]')) return true;
      } catch {}
    }
    return false;
  }

  function doesRecordTouchChatTurn(rec) {
    if (!rec) return false;
    let cur = rec.target?.nodeType === 3 ? (rec.target.parentElement || rec.target.parentNode || null) : rec.target;
    while (cur) {
      if (typeof cur.getAttribute === 'function') {
        const tid = cur.getAttribute('data-testid');
        if (tid === 'agent-response' || tid === 'user-message') return true;
      }
      cur = cur.parentElement || cur.parentNode || null;
    }
    for (const n of rec.addedNodes || []) {
      if (isChatTurnNodeOrContains(n)) return true;
    }
    for (const n of rec.removedNodes || []) {
      if (isChatTurnNodeOrContains(n)) return true;
    }
    return false;
  }

  function shouldRefreshConnectedComposer(records, info) {
    const busyNow = Boolean(ctx.hostDom?.isAssistantBusy?.());
    const busyFinished = lastObservedBusy && !busyNow;
    lastObservedBusy = busyNow;
    if (busyNow) return false;
    const curSessionId = ctx.hostDom?.getSessionId?.() || '';
    if (curSessionId !== lastSessionId) return true;
    if (busyFinished) return true;
    if (info && typeof info === 'object') {
      return Boolean(info.chat || info.structural);
    }
    if (Array.isArray(records) && records.length > 0) {
      return records.some((rec) => doesRecordTouchChatTurn(rec));
    }
    return false;
  }

  function handleDomMutationHeal(records, info = null) {
    if (isDisposed) return;
    if (pendingSentSubmission) {
      flushPendingSentSubmission();
    }
    if (Array.isArray(records) && records.length > 0) {
      const allSelfMutations = records.every((rec) => {
        const t = rec?.target;
        if (!t) return false;
        return Boolean(optWrapEl?.contains?.(t) || quickBarEl?.contains?.(t) || ghostEl?.contains?.(t) || moreMenuEl?.contains?.(t) || secretGuardModalEl?.contains?.(t) || extAgentMenuEl?.contains?.(t) || delegationBarEl?.contains?.(t) || handoffContainerEl?.contains?.(t));
      });
      if (allSelfMutations) return;
    }
    checkPendingApprovalButtonsConnected();
    syncHandoffCardsInDom();
    const currentRoot = resolveComposerRoot();
    if (areComposerWidgetsConnected(currentRoot) && !shouldRefreshConnectedComposer(records, info)) {
      return;
    }
    if (mutDebounceTimer) {
      clearTimeout(mutDebounceTimer);
    }
    mutDebounceTimer = setTimeout(() => {
      mutDebounceTimer = null;
      if (isDisposed) return;
      const rootNow = resolveComposerRoot();
      if (areComposerWidgetsConnected(rootNow)) {
        if (Boolean(ctx.hostDom?.isAssistantBusy?.())) return;
        const nextSignals = readContextSignals();
        if (buildComposerSignalKey(nextSignals) === lastRenderedSignalKey) {
          return;
        }
      }
      renderQuickBar(rootNow);
    }, DOM_HEAL_DEBOUNCE_MS);
  }

  let domHealObserver = null;
  let stopDomMutatedSub = null;
  if (typeof ctx?.events?.on === 'function' && doc?.documentElement?.getAttribute?.('data-agy-shared-dom-signal') === '1') {
    stopDomMutatedSub = ctx.events.on('host:dom-mutated@1', (info) => {
      handleDomMutationHeal(null, info);
    });
  } else if (typeof globalThis.MutationObserver === 'function' && doc?.body) {
    try {
      domHealObserver = new globalThis.MutationObserver((records) => {
        handleDomMutationHeal(records);
      });
      domHealObserver.observe(doc.body, { childList: true, subtree: true });
    } catch {}
  }

  const stopContextSub = ctx.state.subscribe('state:context.snapshot@1', (/** @type {any} */ snap) => {
    const curSessionId = ctx.hostDom?.getSessionId?.() || '';
    if (snap && curSessionId && snap.cascadeId && snap.cascadeId !== curSessionId) {
      return;
    }
    latestContextSnap = snap || null;
    renderQuickBar(resolveComposerRoot());
  });

  const applyLocaleValue = (val) => {
    if (isDisposed) return;
    const next = extractLocaleFromState(val);
    if (!next || next === cachedHostLocale) return;
    cachedHostLocale = next;
    lastGhostSig = '';
    renderQuickBar(resolveComposerRoot(), true);
    renderDelegationBar();
    renderExternalAgentMenu();
    syncHandoffCardsInDom();
  };
  if (typeof ctx?.state?.get === 'function') {
    try {
      Promise.resolve(ctx.state.get('state:host.locale@1')).then(applyLocaleValue).catch(() => {});
    } catch {}
  }
  const stopLocaleSub = typeof ctx?.state?.subscribe === 'function'
    ? ctx.state.subscribe('state:host.locale@1', applyLocaleValue)
    : () => {};

  const stopComposerCmdSub = ctx.events?.on?.('composer:command@1', (/** @type {any} */ payload) => {
    const cmdText = String(payload?.text || (payload?.command ? `/${payload.command}` : '')).trim();
    if (!cmdText) return;
    insertTextIntoComposer(cmdText, payload?.autoSend !== false, {
      slash: payload?.command ? String(payload.command).trim().replace(/^\/+/, '') : undefined
    });
  });

  const stopHandoffEventSub = ctx.events?.on?.('host:agent-handoff-completed@1', (payload) => {
    upsertLocalHandoffCard(payload);
  });
  const stopHandoffUpdatedSub = ctx.events?.on?.('composer:handoff-card-updated@1', (/** @type {any} */ payload) => {
    if (payload?.card) upsertLocalHandoffCard(payload.card);
  });

  const stopSettings = ctx.settings?.onChange?.((nextValues) => {
    const incoming = nextValues && typeof nextValues === 'object' ? nextValues : {};
    settings = {
      ...settings,
      ...incoming,
      autoAccept: incoming.autoAccept !== undefined ? incoming.autoAccept === true : settings.autoAccept === true,
      pushHighRiskToApprovalQueue: incoming.pushHighRiskToApprovalQueue !== undefined
        ? incoming.pushHighRiskToApprovalQueue !== false
        : settings.pushHighRiskToApprovalQueue !== false,
      pushHighRiskWithoutAutoAccept: incoming.pushHighRiskWithoutAutoAccept !== undefined
        ? incoming.pushHighRiskWithoutAutoAccept === true
        : settings.pushHighRiskWithoutAutoAccept === true,
      secretGuardEnabled: incoming.secretGuardEnabled !== undefined
        ? incoming.secretGuardEnabled !== false
        : settings.secretGuardEnabled !== false,
      secretGuardAction: incoming.secretGuardAction !== undefined
        ? normalizeSecretGuardAction(incoming.secretGuardAction)
        : settings.secretGuardAction,
      secretGuardWhitelist: incoming.secretGuardWhitelist !== undefined
        ? normalizeWhitelist(incoming.secretGuardWhitelist)
        : settings.secretGuardWhitelist,
      arrowUpRecallLastSent: incoming.arrowUpRecallLastSent !== undefined
        ? incoming.arrowUpRecallLastSent !== false
        : settings.arrowUpRecallLastSent !== false,
      contextAwareQuickItems: incoming.contextAwareQuickItems !== undefined
        ? incoming.contextAwareQuickItems !== false
        : settings.contextAwareQuickItems !== false,
      showPromptOptimizer: incoming.showPromptOptimizer !== undefined
        ? incoming.showPromptOptimizer !== false
        : settings.showPromptOptimizer !== false,
      optimizerShortcut: incoming.optimizerShortcut !== undefined
        ? String(incoming.optimizerShortcut || '').trim()
        : settings.optimizerShortcut,
      quickItems: Array.isArray(incoming.quickItems) ? [...incoming.quickItems] : settings.quickItems
    };
    renderQuickBar(resolveComposerRoot(), true);
  });

  const stopSvc = ctx.services.provide('composer', {
    registerQuickAction(/** @type {any} */ def) {
      if (!def?.id) throw new Error('registerQuickAction requires id');
      extraActions.set(def.id, def);
      renderQuickBar(resolveComposerRoot(), true);
      return () => {
        extraActions.delete(def.id);
        renderQuickBar(resolveComposerRoot(), true);
      };
    },
    optimizePrompt: runPromptOptimization,
    undoPromptOptimization,
    acceptGhostSuggestion,
    cycleGhostSuggestion,
    evaluateActionApproval,
    scanActionButtons,
    scanDraftForSecrets: (text) => scanDraftForSecrets(text, ctx.redactor, {
      whitelist: settings.secretGuardWhitelist
    }),
    dismissSecretGuardDialog,
    refreshQuickBar: () => Boolean(renderQuickBar(resolveComposerRoot(), true)),
    reflowQuickBar: () => updateQuickBarOverflowLayout(),
    toggleMoreMenu: (forceOpen) => toggleMoreMenu(forceOpen),
    toggleExternalAgentMenu: (forceOpen) => toggleExternalAgentMenu(forceOpen),
    insertReferenceText(text) {
      const ok = insertTextIntoComposer(String(text || ''), false);
      return { ok: Boolean(ok) };
    },
    /** @param {Record<string, any>} [patch] */
    async updateSettings(patch = {}) {
      settings = {
        ...settings,
        ...(patch && typeof patch === 'object' ? patch : {})
      };
      settings.autoAccept = settings.autoAccept === true;
      settings.pushHighRiskToApprovalQueue = settings.pushHighRiskToApprovalQueue !== false;
      settings.pushHighRiskWithoutAutoAccept = settings.pushHighRiskWithoutAutoAccept === true;
      settings.secretGuardEnabled = settings.secretGuardEnabled !== false;
      settings.secretGuardAction = normalizeSecretGuardAction(settings.secretGuardAction);
      settings.secretGuardWhitelist = normalizeWhitelist(settings.secretGuardWhitelist);
      settings.arrowUpRecallLastSent = settings.arrowUpRecallLastSent !== false;
      settings.contextAwareQuickItems = settings.contextAwareQuickItems !== false;
      settings.showPromptOptimizer = settings.showPromptOptimizer !== false;
      settings.optimizerShortcut = typeof settings.optimizerShortcut === 'string'
        ? settings.optimizerShortcut.trim()
        : DEFAULT_OPTIMIZER_SHORTCUT;
      const schemaPatch = {};
      for (const k of SCHEMA_SETTING_KEYS) {
        if (patch && k in patch) schemaPatch[k] = patch[k];
      }
      if (Object.keys(schemaPatch).length > 0 && typeof ctx.settings?.update === 'function') {
        try { await ctx.settings.update(schemaPatch); } catch {}
      }
      renderQuickBar(resolveComposerRoot(), true);
      return { ...settings };
    },
    getSettings: () => ({ ...settings })
  });

  const initialRoot = resolveComposerRoot();
  if (initialRoot) renderQuickBar(initialRoot, true);

  // 后台异步加载自定义快捷指令（兼容旧 quick-prompts.json 存储）
  if (typeof ctx.bridge?.post === 'function') {
    void ctx.bridge.post('/quick-prompts', {}).then((/** @type {any} */ res) => {
      if (!res || typeof res !== 'object') return;
      let changed = false;
      if (res.quickPoolState && typeof res.quickPoolState === 'object') {
        settings.quickPoolState = { ...settings.quickPoolState, ...res.quickPoolState };
        changed = true;
      }
      if (Array.isArray(res.custom) && res.custom.length > 0) {
        settings.customQuickPrompts = res.custom;
        changed = true;
      }
      if (changed) {
        renderQuickBar(resolveComposerRoot(), true);
      }
    }).catch(() => {});
  }

  disposers.push(
    stopSvc,
    stopSettings,
    stopStyles,
    stopComposerObs,
    stopEditorObs,
    stopActionObs,
    stopMsgListObs,
    stopHandoffEventSub,
    stopHandoffUpdatedSub,
    stopDomMutatedSub,
    stopContextSub,
    stopLocaleSub,
    stopComposerCmdSub,
    () => {
      isDisposed = true;
      isImeComposing = false;
      recallInFlight = false;
      pendingSentSubmission = null;
      clearPendingSendTimers();
      sentMessageHistory.length = 0;
      slashConversionSeq += 1;
      for (const tid of slashConversionTimers) {
        clearTimeout(tid);
      }
      slashConversionTimers.clear();
      if (mutDebounceTimer) {
        clearTimeout(mutDebounceTimer);
        mutDebounceTimer = null;
      }
      mountedRootEl = null;
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
      activeToastState = null;
      removeFloatToast();
      dismissSecretGuardDialog();
      closeExternalAgentMenu();
      selectedExternalAgent = null;
      activeDelegationRun = null;
      if (delegationBarEl) {
        try { delegationBarEl.remove?.(); } catch {}
        delegationBarEl = null;
      }
      if (handoffContainerEl) {
        try { handoffContainerEl.remove?.(); } catch {}
        handoffContainerEl = null;
      }
      pendingApprovalEntries.clear();
      bypassSecretGuardOnce = false;
      secretGuardRedacting = false;
      if (domHealObserver) {
        try { domHealObserver.disconnect(); } catch {}
        domHealObserver = null;
      }
    },
    () => doc?.removeEventListener?.('keydown', onDocKeyDown, true),
    () => doc?.removeEventListener?.('click', onDocClick, true),
    () => doc?.removeEventListener?.('input', onDocInput, true),
    () => doc?.removeEventListener?.('keyup', onDocEditorSync, true),
    () => doc?.removeEventListener?.('paste', onDocEditorSync, true),
    () => doc?.removeEventListener?.('compositionstart', onDocCompositionStart, true),
    () => doc?.removeEventListener?.('compositionend', onDocCompositionEnd, true),
    () => doc?.removeEventListener?.('focus', onDocEditorSync, true),
    () => globalThis.window?.removeEventListener?.('resize', onWindowResize),
    teardownQuickBar,
    teardownGhostBar,
    teardownPromptOptimizer,
    () => extraActions.clear()
  );
}

function dispose() {
  for (const fn of disposers) {
    try { if (typeof fn === 'function') fn(); } catch {}
  }
  disposers = [];
}

module.exports = {
  mount,
  dispose
};
