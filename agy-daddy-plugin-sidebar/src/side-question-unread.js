'use strict';

const DEFAULT_STORAGE_KEY = 'agy-sb-side-question-unread:v1';
const SQ_HINT_ATTR = 'data-agy-sq-hint';
const MAX_PERSISTED_ITEMS = 200;
const CANCELLED_STATUS_RE = /CANCELLED|ABORTED/i;
const SQ_TAB_LABEL_RE = /side[\s_-]?question|side[\s_-]?chat|旁路/i;

function parseTimestampMs(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    const ms = Date.parse(raw.trim());
    if (Number.isFinite(ms)) return ms;
  }
  return 0;
}

function isPlainObject(v) {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function resolveSideQuestionTabElements(doc) {
  if (!doc || typeof doc.querySelectorAll !== 'function') return [];
  const containers = [
    '[data-testid="aux-pane-split"]',
    '[data-aux-pane-open]',
    '[data-side-panel-open]',
    '[data-testid="aux-pane-tabs"]'
  ];
  const seen = new Set();
  const out = [];
  for (const containerSel of containers) {
    try {
      const roots = doc.querySelectorAll(containerSel);
      for (const root of roots) {
        const tabs = root?.querySelectorAll?.('[role="tab"]') || [];
        for (const el of tabs) {
          if (el && !seen.has(el)) {
            seen.add(el);
            out.push(el);
          }
        }
      }
    } catch {}
  }
  return out;
}

function isTabActive(tabEl) {
  if (!tabEl || typeof tabEl.getAttribute !== 'function') return false;
  return tabEl.getAttribute('aria-selected') === 'true'
    || tabEl.getAttribute('data-state') === 'active'
    || tabEl.getAttribute('data-active') === 'true';
}

function isAuxPaneCollapsed(doc, toggleBtn, tabs) {
  if (doc && typeof doc.querySelector === 'function') {
    const auxHost = doc.querySelector('[data-aux-pane-open]') || doc.querySelector('[data-side-panel-open]');
    if (auxHost) {
      const auxOpen = auxHost.getAttribute?.('data-aux-pane-open');
      const sideOpen = auxHost.getAttribute?.('data-side-panel-open');
      if (auxOpen === 'false' || sideOpen === 'false') return true;
      if (auxOpen === 'true' || sideOpen === 'true') return false;
    }
  }
  if (toggleBtn && typeof toggleBtn.getAttribute === 'function') {
    const expanded = toggleBtn.getAttribute('aria-expanded');
    if (expanded === 'false') return true;
    if (expanded === 'true') return false;
  }
  return !Array.isArray(tabs) || tabs.length === 0;
}

function matchTabToSideQuestion(tabEl, items = []) {
  if (!tabEl) return null;
  const tabIds = [
    tabEl.getAttribute?.('data-cascade-id'),
    tabEl.getAttribute?.('data-conversation-id'),
    tabEl.getAttribute?.('data-session-id'),
    tabEl.getAttribute?.('data-side-question-id')
  ].map((v) => String(v || '').trim()).filter(Boolean);

  for (const id of tabIds) {
    const matched = items.find((item) => item.cascadeId === id);
    if (matched) return matched;
  }

  const label = [
    tabEl.getAttribute?.('aria-label'),
    tabEl.getAttribute?.('title'),
    tabEl.getAttribute?.('data-testid'),
    tabEl.textContent
  ].filter(Boolean).join(' ').trim();

  if (!label) return null;
  for (const item of items) {
    if (item.title && label.toLowerCase().includes(item.title.toLowerCase())) {
      return item;
    }
  }
  if (SQ_TAB_LABEL_RE.test(label)) {
    return items[0] || { cascadeId: tabIds[0] || '__side_question__', isGenericTab: true };
  }
  return null;
}

function clearDomHints(doc) {
  if (!doc || typeof doc.querySelectorAll !== 'function') return;
  try {
    const els = doc.querySelectorAll(`[${SQ_HINT_ATTR}]`);
    for (const el of els) {
      try { el.removeAttribute?.(SQ_HINT_ATTR); } catch {}
    }
  } catch {}
}

/**
 * Tracks Side Question running/completed-unread lifecycle per parent conversation,
 * persists unread entries to storage, and syncs hints to AuxPane tabs/toggle.
 */
function createSideQuestionTracker({ storage = null, storageKey = DEFAULT_STORAGE_KEY, now = () => Date.now() } = {}) {
  const records = new Map(); // cascadeId -> record
  const persistedUnread = new Map(); // cascadeId -> { parentConversationId, title, completedAt, markedAt }
  const seenAtMap = new Map(); // cascadeId -> number (ms)

  function loadFromStorage() {
    if (!storage || typeof storage.getItem !== 'function') return;
    try {
      const raw = storage.getItem(storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!isPlainObject(parsed)) return;
      if (isPlainObject(parsed.seen)) {
        for (const [id, ts] of Object.entries(parsed.seen)) {
          const cleanId = String(id || '').trim();
          const ms = Number(ts);
          if (cleanId && Number.isFinite(ms) && ms > 0) {
            seenAtMap.set(cleanId, ms);
          }
        }
      }
      if (isPlainObject(parsed.unread)) {
        for (const [id, entry] of Object.entries(parsed.unread)) {
          const cleanId = String(id || '').trim();
          const parentId = String(entry?.parentConversationId || '').trim();
          if (!cleanId || !parentId) continue;
          const completedMs = parseTimestampMs(entry.completedAt) || Number(entry.markedAt || 0);
          const seenMs = seenAtMap.get(cleanId) || 0;
          if (seenMs > 0 && seenMs >= completedMs) continue;
          const normalized = {
            cascadeId: cleanId,
            parentConversationId: parentId,
            title: String(entry?.title || '').trim(),
            completedAt: entry?.completedAt || null,
            markedAt: Number(entry?.markedAt || now())
          };
          persistedUnread.set(cleanId, normalized);
          records.set(cleanId, {
            cascadeId: cleanId,
            parentConversationId: parentId,
            title: normalized.title,
            state: 'unread',
            wasRunning: false,
            stepCount: Number(entry?.stepCount || 0),
            lastCompletedAt: normalized.completedAt,
            lastSeenAt: seenMs
          });
        }
      }
    } catch {}
  }

  function saveToStorage() {
    if (!storage || typeof storage.setItem !== 'function') return;
    try {
      const unreadObj = {};
      const unreadEntries = Array.from(persistedUnread.entries()).slice(-MAX_PERSISTED_ITEMS);
      for (const [id, entry] of unreadEntries) {
        unreadObj[id] = entry;
      }
      const seenObj = {};
      const seenEntries = Array.from(seenAtMap.entries()).slice(-MAX_PERSISTED_ITEMS);
      for (const [id, ts] of seenEntries) {
        seenObj[id] = ts;
      }
      storage.setItem(storageKey, JSON.stringify({ unread: unreadObj, seen: seenObj }));
    } catch {}
  }

  loadFromStorage();

  function reconcile(sideQuestions = [], opts = {}) {
    const enabled = opts.enabled !== false;
    const isWindowFocused = opts.isWindowFocused !== false;
    const activeParentId = String(opts.activeParentId || '').trim();
    const isViewingSideQuestionTab = typeof opts.isViewingSideQuestionTab === 'function'
      ? opts.isViewingSideQuestionTab
      : () => false;

    const list = Array.isArray(sideQuestions) ? sideQuestions : [];
    let changed = false;
    let storageDirty = false;
    const seenInBatch = new Set();

    for (const raw of list) {
      const cid = String(raw?.cascadeId || '').trim();
      const parentId = String(raw?.parentConversationId || '').trim();
      if (!cid || !parentId) continue;
      seenInBatch.add(cid);

      const prev = records.get(cid) || null;
      const isRunning = Boolean(raw.isRunning);
      const isCancelled = Boolean(
        raw.isCancelled
        || raw.cancelled
        || CANCELLED_STATUS_RE.test(String(raw.status || ''))
      );
      const stepCount = Number.isFinite(Number(raw.stepCount)) ? Number(raw.stepCount) : (prev?.stepCount || 0);
      const title = String(raw.title || raw.summary || prev?.title || '').trim();
      const completedAt = raw.lastCompletedTime || raw.lastModifiedTime || prev?.lastCompletedAt || null;
      const completedMs = parseTimestampMs(completedAt);
      const seenMs = seenAtMap.get(cid) || prev?.lastSeenAt || 0;

      let nextState = prev?.state || 'idle';
      let nextWasRunning = Boolean(prev?.wasRunning);

      if (isRunning) {
        nextState = 'running';
        nextWasRunning = true;
      } else if (isCancelled) {
        // User-cancelled Side Questions must never be marked unread
        nextState = 'idle';
        nextWasRunning = false;
        if (persistedUnread.delete(cid)) {
          storageDirty = true;
        }
      } else {
        const finishedFromRunning = Boolean(prev?.wasRunning && (stepCount > (prev?.stepCount || 0) || stepCount > 0));
        const explicitUnread = Boolean(raw.hasExplicitUnread && (!seenMs || completedMs > seenMs));
        const persisted = persistedUnread.has(cid) && (!seenMs || completedMs > seenMs);

        if (finishedFromRunning || explicitUnread) {
          const currentlyViewing = Boolean(
            enabled
            && isWindowFocused
            && activeParentId === parentId
            && isViewingSideQuestionTab(parentId, cid)
          );
          if (currentlyViewing) {
            nextState = 'idle';
            const ts = now();
            seenAtMap.set(cid, ts);
            persistedUnread.delete(cid);
            storageDirty = true;
          } else {
            nextState = 'unread';
            persistedUnread.set(cid, {
              parentConversationId: parentId,
              title,
              completedAt: completedAt || new Date(now()).toISOString(),
              markedAt: now(),
              stepCount
            });
            storageDirty = true;
          }
        } else if (persisted) {
          nextState = 'unread';
        } else if (prev?.state === 'running') {
          nextState = 'idle';
        }
        nextWasRunning = false;
      }

      if (!prev || prev.state !== nextState || prev.wasRunning !== nextWasRunning || prev.title !== title || prev.parentConversationId !== parentId) {
        changed = true;
      }

      records.set(cid, {
        cascadeId: cid,
        parentConversationId: parentId,
        title,
        state: nextState,
        wasRunning: nextWasRunning,
        stepCount,
        lastCompletedAt: completedAt,
        lastSeenAt: seenAtMap.get(cid) || prev?.lastSeenAt || 0
      });
    }

    // If a previously running Side Question disappears from active list without cancel, keep idle/persisted as-is
    for (const [cid, rec] of Array.from(records.entries())) {
      if (seenInBatch.has(cid)) continue;
      if (rec.state === 'running') {
        records.set(cid, { ...rec, state: 'idle', wasRunning: false });
        changed = true;
      }
    }

    if (storageDirty) saveToStorage();
    return { changed };
  }

  function markRead(parentConversationId, sideQuestionId = null) {
    const parentId = String(parentConversationId || '').trim();
    const targetSqId = sideQuestionId ? String(sideQuestionId).trim() : null;
    if (!parentId) return false;

    const ts = now();
    let changed = false;

    for (const [cid, rec] of records.entries()) {
      if (rec.parentConversationId !== parentId) continue;
      if (targetSqId && cid !== targetSqId) continue;
      seenAtMap.set(cid, ts);
      if (persistedUnread.delete(cid)) {
        changed = true;
      }
      if (rec.state === 'unread') {
        records.set(cid, { ...rec, state: 'idle', lastSeenAt: ts });
        changed = true;
      }
    }

    if (targetSqId && !records.has(targetSqId)) {
      seenAtMap.set(targetSqId, ts);
      if (persistedUnread.delete(targetSqId)) changed = true;
    }

    if (changed) saveToStorage();
    return changed;
  }

  function getParentSummary(parentConversationId) {
    const parentId = String(parentConversationId || '').trim();
    if (!parentId) {
      return {
        state: 'idle',
        runningCount: 0,
        unreadCount: 0,
        runningIds: [],
        unreadIds: [],
        primaryTargetId: null,
        items: []
      };
    }

    const runningIds = [];
    const unreadIds = [];
    const items = [];
    for (const rec of records.values()) {
      if (rec.parentConversationId !== parentId) continue;
      if (rec.state === 'running') runningIds.push(rec.cascadeId);
      if (rec.state === 'unread') unreadIds.push(rec.cascadeId);
      if (rec.state !== 'idle') items.push(rec);
    }

    let state = 'idle';
    if (runningIds.length > 0) state = 'running';
    else if (unreadIds.length > 0) state = 'unread';

    return {
      state,
      runningCount: runningIds.length,
      unreadCount: unreadIds.length,
      runningIds,
      unreadIds,
      primaryTargetId: unreadIds[0] || runningIds[0] || null,
      items
    };
  }

  /** @param {{ doc?: Document | null; activeParentId?: string | null; enabled?: boolean; isWindowFocused?: boolean }} [opts] */
  function syncAuxPaneHints({ doc = null, activeParentId = null, enabled = true, isWindowFocused = true } = {}) {
    if (!doc) return { changed: false };
    clearDomHints(doc);
    if (!enabled || !activeParentId) return { changed: false };

    const summary = getParentSummary(activeParentId);
    if (summary.state === 'idle') return { changed: false };

    const toggleBtn = /** @type {HTMLElement | null} */ (typeof doc.querySelector === 'function'
      ? doc.querySelector('[data-testid="toggle-aux-sidebar"]')
      : null);
    const tabs = resolveSideQuestionTabElements(doc);
    const collapsed = isAuxPaneCollapsed(doc, toggleBtn, tabs);

    let markedRead = false;
    if (!collapsed && isWindowFocused && summary.unreadCount > 0) {
      for (const tabEl of tabs) {
        if (!isTabActive(tabEl)) continue;
        const matched = matchTabToSideQuestion(tabEl, summary.items);
        if (matched) {
          const targetId = matched.isGenericTab ? null : matched.cascadeId;
          if (markRead(activeParentId, targetId)) {
            markedRead = true;
          }
        }
      }
    }

    const nextSummary = markedRead ? getParentSummary(activeParentId) : summary;
    if (nextSummary.state === 'idle') {
      return { changed: markedRead };
    }

    if (toggleBtn && collapsed) {
      try { toggleBtn.setAttribute?.(SQ_HINT_ATTR, nextSummary.state); } catch {}
    }
    if (!collapsed) {
      for (const tabEl of tabs) {
        const matched = matchTabToSideQuestion(tabEl, nextSummary.items);
        if (matched) {
          const itemState = matched.state === 'running' || matched.state === 'unread'
            ? matched.state
            : nextSummary.state;
          try { tabEl.setAttribute?.(SQ_HINT_ATTR, itemState); } catch {}
        }
      }
    }

    return { changed: markedRead };
  }

  /** @param {{ doc?: Document | null; parentSession?: any; sideQuestionId?: string | null; activateParent?: (s: any) => any; isWindowFocused?: boolean }} [opts] */
  async function jumpToSideQuestion({
    doc = null,
    parentSession = null,
    sideQuestionId = null,
    activateParent,
    isWindowFocused = true
  } = {}) {
    if (!parentSession?.cascadeId) return { ok: false, reason: 'MISSING_PARENT' };
    if (typeof activateParent === 'function') {
      await activateParent(parentSession);
    }
    if (!doc) return { ok: false, reason: 'NO_DOCUMENT' };

    const toggleBtn = /** @type {HTMLElement | null} */ (typeof doc.querySelector === 'function'
      ? doc.querySelector('[data-testid="toggle-aux-sidebar"]')
      : null);
    let tabs = resolveSideQuestionTabElements(doc);
    if (isAuxPaneCollapsed(doc, toggleBtn, tabs) && toggleBtn && typeof toggleBtn.click === 'function') {
      toggleBtn.click();
      tabs = resolveSideQuestionTabElements(doc);
    }

    const summary = getParentSummary(parentSession.cascadeId);
    const targetItems = sideQuestionId
      ? summary.items.filter((i) => i.cascadeId === sideQuestionId)
      : summary.items;

    let clickedTab = null;
    for (const tabEl of tabs) {
      if (matchTabToSideQuestion(tabEl, targetItems.length > 0 ? targetItems : summary.items)) {
        clickedTab = tabEl;
        break;
      }
    }

    if (clickedTab && typeof clickedTab.click === 'function') {
      clickedTab.click();
      if (isWindowFocused) {
        markRead(parentSession.cascadeId, sideQuestionId || null);
      }
      syncAuxPaneHints({ doc, activeParentId: parentSession.cascadeId, enabled: true, isWindowFocused });
      return { ok: true, focusedTab: true };
    }

    syncAuxPaneHints({ doc, activeParentId: parentSession.cascadeId, enabled: true, isWindowFocused });
    return { ok: true, focusedTab: false };
  }

  return {
    reconcile,
    markRead,
    getParentSummary,
    syncAuxPaneHints,
    jumpToSideQuestion,
    clearDomHints: (doc) => clearDomHints(doc)
  };
}

module.exports = {
  DEFAULT_STORAGE_KEY,
  SQ_HINT_ATTR,
  createSideQuestionTracker,
  clearDomHints
};
