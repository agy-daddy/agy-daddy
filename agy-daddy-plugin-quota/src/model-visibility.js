// @ts-check
'use strict';

const MODEL_VISIBILITY_CSS = `
.ag-quota-vis-header-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--ag-border-subtle, rgba(128, 128, 128, 0.2));
  font-size: 12px;
}

.ag-quota-vis-header-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.ag-quota-vis-gear-btn,
.ag-quota-vis-show-all-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 6px;
  border: 1px solid var(--ag-border-subtle, rgba(128, 128, 128, 0.25));
  background: var(--ag-bg-subtle, transparent);
  color: var(--ag-text-secondary, inherit);
  font-size: 11.5px;
  line-height: 1.3;
  cursor: pointer;
}

.ag-quota-vis-gear-btn[aria-pressed="true"] {
  background: var(--ag-bg-accent, rgba(59, 130, 246, 0.14));
  color: var(--ag-text-primary, inherit);
  border-color: var(--ag-border-accent, currentColor);
}

.ag-quota-vis-toggle {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 999px;
  border: 1px solid var(--ag-border-subtle, rgba(128, 128, 128, 0.28));
  background: var(--ag-bg-subtle, transparent);
  color: var(--ag-text-primary, inherit);
  font-size: 11px;
  cursor: pointer;
  flex-shrink: 0;
}

.ag-quota-vis-toggle[aria-checked="false"] {
  opacity: 0.65;
}

.ag-quota-vis-toggle[disabled],
.ag-quota-vis-toggle[data-agy-quota-locked="true"] {
  opacity: 0.55;
  cursor: not-allowed;
}

[data-agy-quota-hidden="true"],
[data-agy-quota-empty-group="true"],
[data-agy-quota-collapsed-sep="true"] {
  display: none !important;
}

[data-agy-visibility-editing="true"] [data-agy-quota-edit-hidden="true"] {
  opacity: 0.55;
}
`.trim();

const MODEL_NAME_HINT_RE = /\b(?:gemini|claude|sonnet|opus|haiku|gpt|argon|carbon|hydrogen|flash|pro|orchestrator|o1|o3|o4)\b/i;
const DROPDOWN_CONTAINER_SELECTOR = '[role="listbox"], [role="menu"], [data-radix-popper-content-wrapper], [data-testid*="model-menu"], [data-testid*="model-dropdown"], [data-testid*="model-list"]';
const MODEL_ITEM_SELECTOR = '[role="option"], [role="menuitem"], [role="menuitemradio"], [data-model-id], [data-testid*="model-option"], [data-testid*="model-item"]';
const SEPARATOR_SELECTOR = '[role="separator"], hr, [data-separator="true"], .ag-divider';
const GROUP_SELECTOR = '[role="group"], [data-model-group]';

function normalizeModelIdentifier(raw) {
  if (!raw) return '';
  if (typeof raw === 'object') {
    const cand = raw.id || raw.modelId || raw.model || raw.value || raw.label || '';
    return String(cand).trim().toLowerCase();
  }
  return String(raw).trim().toLowerCase();
}

function normalizeHiddenModels(rawList) {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set();
  const out = [];
  for (const item of rawList) {
    const id = normalizeModelIdentifier(item);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function isModelLocked(item, activeModelId = '') {
  if (!item) return false;
  if (item.isActive === true) return true;
  const activeKey = normalizeModelIdentifier(activeModelId);
  if (!activeKey) return false;
  const itemId = normalizeModelIdentifier(item.id);
  const itemLabel = normalizeModelIdentifier(item.label);
  return (itemId && itemId === activeKey) || (itemLabel && itemLabel === activeKey);
}

function isModelHidden(modelIdOrItem, hiddenModels = [], activeModelId = '') {
  const hiddenSet = hiddenModels instanceof Set ? hiddenModels : new Set(normalizeHiddenModels(hiddenModels));
  if (typeof modelIdOrItem === 'object' && modelIdOrItem !== null) {
    if (isModelLocked(modelIdOrItem, activeModelId)) return false;
    const idKey = normalizeModelIdentifier(modelIdOrItem.id);
    const labelKey = normalizeModelIdentifier(modelIdOrItem.label);
    return Boolean((idKey && hiddenSet.has(idKey)) || (labelKey && hiddenSet.has(labelKey)));
  }
  const key = normalizeModelIdentifier(modelIdOrItem);
  if (!key) return false;
  const activeKey = normalizeModelIdentifier(activeModelId);
  if (activeKey && key === activeKey) return false;
  return hiddenSet.has(key);
}

function filterVisibleModels(models = [], hiddenModels = [], activeModelId = '') {
  if (!Array.isArray(models)) return [];
  const hiddenSet = new Set(normalizeHiddenModels(hiddenModels));
  return models.filter((m) => !isModelHidden(m, Array.from(hiddenSet), activeModelId));
}

function isInsideOwnQuotaUi(el) {
  let cur = el;
  while (cur) {
    if (cur.id === 'agy-quota-panel' || cur.getAttribute?.('data-agy-quota-owned') === 'true') {
      return true;
    }
    cur = cur.parentElement || null;
  }
  return false;
}

function isDropdownItemActive(el) {
  if (!el || typeof el.getAttribute !== 'function') return false;
  if (el.getAttribute('aria-selected') === 'true') return true;
  if (el.getAttribute('aria-checked') === 'true') return true;
  if (el.getAttribute('data-state') === 'checked') return true;
  if (el.getAttribute('data-selected') === 'true') return true;
  if (el.getAttribute('data-active') === 'true') return true;
  return false;
}

function extractItemText(el) {
  if (!el) return '';
  const explicitLabel = el.getAttribute?.('data-model-label') || el.getAttribute?.('aria-label');
  if (explicitLabel && explicitLabel.trim()) return explicitLabel.trim();
  const cloneParts = [];
  if (el.childNodes && el.childNodes.length > 0) {
    for (const child of el.childNodes) {
      if (child?.getAttribute?.('data-agy-quota-vis-toggle') === 'true') continue;
      const txt = String(child.textContent || '').trim();
      if (txt) cloneParts.push(txt);
    }
    if (cloneParts.length > 0) return cloneParts.join(' ').replace(/\s+/g, ' ').trim();
  }
  return String(el.textContent || '').replace(/\s+/g, ' ').trim();
}

function extractDropdownModelItems(dropdownEl) {
  if (!dropdownEl || typeof dropdownEl.querySelectorAll !== 'function') return [];
  const rawItems = Array.from(dropdownEl.querySelectorAll(MODEL_ITEM_SELECTOR));
  const items = [];
  for (const el of rawItems) {
    if (!el || isInsideOwnQuotaUi(el)) continue;
    const rawId = el.getAttribute?.('data-model-id') || el.getAttribute?.('data-value') || '';
    const label = extractItemText(el);
    const id = normalizeModelIdentifier(rawId || label);
    if (!id) continue;
    const groupEl = typeof el.closest === 'function' ? el.closest(GROUP_SELECTOR) : null;
    items.push({
      el,
      id,
      label: label || id,
      isActive: isDropdownItemActive(el),
      groupEl: groupEl && groupEl !== dropdownEl ? groupEl : null
    });
  }
  return items;
}

function isModelDropdownElement(el) {
  if (!el || typeof el.getAttribute !== 'function' || isInsideOwnQuotaUi(el)) return false;
  const testId = String(el.getAttribute('data-testid') || '').toLowerCase();
  const ariaLabel = String(el.getAttribute('aria-label') || '').toLowerCase();
  const cls = String(el.className || '').toLowerCase();
  if (/slash|command[-_ ]?(?:menu|list|palette)/.test(`${testId} ${ariaLabel} ${cls}`)) {
    return false;
  }
  const items = extractDropdownModelItems(el);
  if (items.length < 2) return false;
  if (/model|模型|モデル|모델|modelo|modèle|modell|модель/.test(`${testId} ${ariaLabel} ${cls}`)) return true;
  const modelLikeCount = items.filter((it) => MODEL_NAME_HINT_RE.test(`${it.id} ${it.label}`)).length;
  return modelLikeCount >= 2;
}

function setNodeHiddenAttr(el, attrName, hidden) {
  if (!el) return;
  if (hidden) {
    el.setAttribute?.(attrName, 'true');
  } else {
    el.removeAttribute?.(attrName);
  }
}

function isElementEffectivelyHidden(el) {
  if (!el) return true;
  return (
    el.getAttribute?.('data-agy-quota-hidden') === 'true' ||
    el.getAttribute?.('data-agy-quota-empty-group') === 'true' ||
    el.getAttribute?.('data-agy-quota-collapsed-sep') === 'true'
  );
}

function collapseEmptyGroupsAndSeparators(dropdownEl, items, editing) {
  if (!dropdownEl || typeof dropdownEl.querySelectorAll !== 'function') return;

  // 1. Collapse empty groups in normal mode; restore all in editing mode
  const groups = Array.from(dropdownEl.querySelectorAll(GROUP_SELECTOR));
  for (const groupEl of groups) {
    if (editing) {
      setNodeHiddenAttr(groupEl, 'data-agy-quota-empty-group', false);
      continue;
    }
    const groupItems = items.filter((it) => it.groupEl === groupEl || groupEl.contains?.(it.el));
    const hasVisibleItem = groupItems.some((it) => it.el.getAttribute?.('data-agy-quota-hidden') !== 'true');
    setNodeHiddenAttr(groupEl, 'data-agy-quota-empty-group', groupItems.length > 0 && !hasVisibleItem);
  }

  // 2. Collapse leading, trailing, and consecutive duplicate separators
  const separators = Array.from(dropdownEl.querySelectorAll(SEPARATOR_SELECTOR));
  if (editing) {
    for (const sep of separators) {
      setNodeHiddenAttr(sep, 'data-agy-quota-collapsed-sep', false);
    }
    return;
  }

  // Walk direct/linear children inside each container that holds separators
  const sepParents = new Set();
  for (const sep of separators) {
    if (sep.parentElement) sepParents.add(sep.parentElement);
  }

  for (const parent of sepParents) {
    const children = Array.from(parent.children || []);
    let seenVisibleContent = false;
    let lastVisibleSep = null;
    for (const child of children) {
      const isSep = separators.includes(child);
      if (isSep) {
        if (!seenVisibleContent || lastVisibleSep) {
          setNodeHiddenAttr(child, 'data-agy-quota-collapsed-sep', true);
        } else {
          setNodeHiddenAttr(child, 'data-agy-quota-collapsed-sep', false);
          lastVisibleSep = child;
        }
        continue;
      }
      if (child.getAttribute?.('data-agy-quota-vis-header') === 'true') {
        continue;
      }
      if (!isElementEffectivelyHidden(child)) {
        seenVisibleContent = true;
        lastVisibleSep = null;
      }
    }
    if (lastVisibleSep) {
      setNodeHiddenAttr(lastVisibleSep, 'data-agy-quota-collapsed-sep', true);
    }
  }
}

function ensureVisibilityHeader(dropdownEl, state, callbacks) {
  const doc = dropdownEl.ownerDocument || globalThis.document;
  if (!doc?.createElement) return null;

  let headerBar = dropdownEl.querySelector?.('[data-agy-quota-vis-header="true"]') || null;
  if (!headerBar) {
    headerBar = doc.createElement('div');
    headerBar.className = 'ag-quota-vis-header-bar';
    headerBar.setAttribute('data-agy-quota-vis-header', 'true');
    headerBar.setAttribute('data-agy-quota-owned', 'true');

    const titleSpan = doc.createElement('span');
    titleSpan.textContent = state.headerTitle || 'Models';
    headerBar.appendChild(titleSpan);

    const actions = doc.createElement('div');
    actions.className = 'ag-quota-vis-header-actions';

    const showAllBtn = doc.createElement('button');
    showAllBtn.type = 'button';
    showAllBtn.className = 'ag-quota-vis-show-all-btn';
    showAllBtn.setAttribute('data-agy-quota-show-all', 'true');
    showAllBtn.textContent = state.showAllLabel || 'Show all';
    showAllBtn.addEventListener('click', (e) => {
      e?.stopPropagation?.();
      callbacks?.onShowAll?.();
    });
    actions.appendChild(showAllBtn);

    const gearBtn = doc.createElement('button');
    gearBtn.type = 'button';
    gearBtn.className = 'ag-quota-vis-gear-btn';
    gearBtn.setAttribute('data-agy-quota-visibility-gear', 'true');
    gearBtn.setAttribute('title', state.gearTitle || 'Show / Hide');
    gearBtn.textContent = `⚙ ${state.gearLabel || 'Show / Hide'}`;
    gearBtn.addEventListener('click', (e) => {
      e?.stopPropagation?.();
      callbacks?.onToggleEdit?.();
    });
    actions.appendChild(gearBtn);

    headerBar.appendChild(actions);

    if (typeof dropdownEl.insertBefore === 'function' && dropdownEl.firstChild) {
      dropdownEl.insertBefore(headerBar, dropdownEl.firstChild);
    } else {
      dropdownEl.appendChild?.(headerBar);
    }
  }

  const gearBtn = headerBar.querySelector?.('[data-agy-quota-visibility-gear="true"]');
  if (gearBtn) {
    gearBtn.setAttribute('aria-pressed', state.editing ? 'true' : 'false');
    gearBtn.textContent = state.editing ? `✓ ${state.doneLabel || 'Done'}` : `⚙ ${state.gearLabel || 'Show / Hide'}`;
  }

  const showAllBtn = headerBar.querySelector?.('[data-agy-quota-show-all="true"]');
  if (showAllBtn) {
    const hasHidden = Array.isArray(state.hiddenModels) && state.hiddenModels.length > 0;
    if (state.editing && hasHidden) {
      showAllBtn.removeAttribute?.('hidden');
      showAllBtn.style?.removeProperty?.('display');
    } else {
      showAllBtn.setAttribute?.('hidden', 'true');
      showAllBtn.style?.setProperty?.('display', 'none');
    }
  }

  return headerBar;
}

function applyDropdownVisibility(dropdownEl, state = {}, callbacks = {}) {
  if (!dropdownEl) return { itemsCount: 0, hiddenCount: 0 };
  const doc = dropdownEl.ownerDocument || globalThis.document;
  const hiddenSet = new Set(normalizeHiddenModels(state.hiddenModels || []));
  const editing = Boolean(state.editing);
  const activeModelId = state.activeModelId || '';
  const items = extractDropdownModelItems(dropdownEl);

  if (editing) {
    dropdownEl.setAttribute?.('data-agy-visibility-editing', 'true');
  } else {
    dropdownEl.removeAttribute?.('data-agy-visibility-editing');
  }

  ensureVisibilityHeader(dropdownEl, { ...state, editing, hiddenModels: Array.from(hiddenSet) }, callbacks);

  let hiddenCount = 0;
  for (const item of items) {
    const locked = isModelLocked(item, activeModelId);
    const hidden = !locked && isModelHidden(item, Array.from(hiddenSet), activeModelId);
    if (hidden) hiddenCount++;

    if (editing) {
      setNodeHiddenAttr(item.el, 'data-agy-quota-hidden', false);
      setNodeHiddenAttr(item.el, 'data-agy-quota-edit-hidden', hidden);
    } else {
      setNodeHiddenAttr(item.el, 'data-agy-quota-edit-hidden', false);
      setNodeHiddenAttr(item.el, 'data-agy-quota-hidden', hidden);
    }

    let toggleBtn = item.el.querySelector?.('[data-agy-quota-vis-toggle="true"]') || null;
    if (editing && doc?.createElement) {
      if (!toggleBtn) {
        toggleBtn = doc.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'ag-quota-vis-toggle';
        toggleBtn.setAttribute('data-agy-quota-vis-toggle', 'true');
        toggleBtn.setAttribute('role', 'switch');
        toggleBtn.addEventListener('click', (e) => {
          e?.stopPropagation?.();
          e?.preventDefault?.();
          if (toggleBtn.disabled || toggleBtn.getAttribute('data-agy-quota-locked') === 'true') return;
          callbacks?.onToggleModel?.(item.id, item);
        });
        item.el.appendChild?.(toggleBtn);
      }
      toggleBtn.setAttribute('aria-checked', hidden ? 'false' : 'true');
      toggleBtn.setAttribute('data-model-id', item.id);
      if (locked) {
        toggleBtn.disabled = true;
        toggleBtn.setAttribute('data-agy-quota-locked', 'true');
        toggleBtn.textContent = state.lockedLabel || 'Active';
      } else {
        toggleBtn.disabled = false;
        toggleBtn.removeAttribute?.('data-agy-quota-locked');
        toggleBtn.textContent = hidden ? 'Hidden' : 'Shown';
      }
    } else if (!editing && toggleBtn) {
      toggleBtn.remove?.();
    }
  }

  collapseEmptyGroupsAndSeparators(dropdownEl, items, editing);
  return { itemsCount: items.length, hiddenCount };
}

function cleanupDropdownInjections(docRef) {
  if (!docRef?.querySelectorAll) return;
  for (const el of Array.from(docRef.querySelectorAll('[data-agy-quota-vis-header="true"], [data-agy-quota-vis-toggle="true"]'))) {
    try { el.remove?.(); } catch {}
  }
  const attrs = [
    'data-agy-visibility-editing',
    'data-agy-quota-hidden',
    'data-agy-quota-edit-hidden',
    'data-agy-quota-empty-group',
    'data-agy-quota-collapsed-sep'
  ];
  for (const attr of attrs) {
    for (const el of Array.from(docRef.querySelectorAll(`[${attr}]`))) {
      try { el.removeAttribute?.(attr); } catch {}
    }
  }
}

function createModelVisibilityManager(ctx, options = {}) {
  const docRef = options.document || globalThis.document || null;
  let enabled = options.enabled !== false;
  let hiddenModels = normalizeHiddenModels(options.hiddenModels || []);
  let activeModelId = options.activeModelId || '';
  let editing = false;
  let disposed = false;
  let observer = null;
  let syncScheduled = false;
  let knownModels = [];

  const stopStyles = typeof ctx?.styles?.inject === 'function'
    ? ctx.styles.inject(MODEL_VISIBILITY_CSS, { scope: 'document', id: 'quota-model-visibility-styles' })
    : null;

  function persistHiddenModels(nextList) {
    hiddenModels = normalizeHiddenModels(nextList);
    if (typeof ctx?.settings?.update === 'function') {
      void Promise.resolve(ctx.settings.update({ hiddenModels })).catch(() => {});
    }
    options.onHiddenModelsChange?.(hiddenModels);
  }

  function toggleModel(modelId) {
    const key = normalizeModelIdentifier(modelId);
    if (!key) return hiddenModels;
    const activeKey = normalizeModelIdentifier(activeModelId);
    if (activeKey && key === activeKey) return hiddenModels;
    const next = new Set(hiddenModels);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    persistHiddenModels(Array.from(next));
    syncAll();
    return hiddenModels;
  }

  function showAll() {
    persistHiddenModels([]);
    syncAll();
    return hiddenModels;
  }

  function syncAll() {
    if (disposed || !docRef?.querySelectorAll) return;
    if (!enabled) {
      cleanupDropdownInjections(docRef);
      return;
    }
    const labels = typeof options.getLabels === 'function' ? options.getLabels() : {};
    const candidates = Array.from(docRef.querySelectorAll(DROPDOWN_CONTAINER_SELECTOR));
    const discovered = new Map();
    for (const el of candidates) {
      if (!isModelDropdownElement(el)) continue;
      const items = extractDropdownModelItems(el);
      for (const it of items) {
        if (it.isActive && !activeModelId) activeModelId = it.id;
        discovered.set(it.id, { id: it.id, label: it.label, isActive: it.isActive });
      }
      applyDropdownVisibility(el, {
        editing,
        hiddenModels,
        activeModelId,
        ...labels
      }, {
        onToggleEdit: () => {
          editing = !editing;
          syncAll();
        },
        onShowAll: () => {
          showAll();
        },
        onToggleModel: (id) => {
          toggleModel(id);
        }
      });
    }
    if (discovered.size > 0) {
      knownModels = Array.from(discovered.values());
    }
  }

  function scheduleSync() {
    if (disposed || syncScheduled) return;
    syncScheduled = true;
    queueMicrotask(() => {
      syncScheduled = false;
      if (!disposed) syncAll();
    });
  }

  const MutationObserverCtor = options.MutationObserver
    || globalThis.MutationObserver
    || docRef?.defaultView?.MutationObserver
    || null;

  if (MutationObserverCtor && docRef?.documentElement) {
    observer = new MutationObserverCtor((records) => {
      if (disposed || !enabled) return;
      const touched = Array.isArray(records) && records.some((r) => {
        if (r?.target && isInsideOwnQuotaUi(r.target)) return false;
        if (r?.target?.getAttribute?.('data-agy-quota-vis-header') === 'true') return false;
        return true;
      });
      if (touched) scheduleSync();
    });
    try {
      observer.observe(docRef.documentElement, { childList: true, subtree: true });
    } catch {}
  }

  syncAll();

  return {
    syncAll,
    setEnabled(nextEnabled) {
      enabled = nextEnabled !== false;
      if (!enabled) editing = false;
      syncAll();
    },
    setHiddenModels(nextList) {
      hiddenModels = normalizeHiddenModels(nextList);
      syncAll();
    },
    setActiveModelId(nextId) {
      activeModelId = normalizeModelIdentifier(nextId);
      syncAll();
    },
    setEditing(nextEditing) {
      editing = Boolean(nextEditing);
      syncAll();
    },
    getHiddenModels() {
      return [...hiddenModels];
    },
    getKnownModels() {
      return [...knownModels];
    },
    toggleModel,
    showAll,
    dispose() {
      disposed = true;
      if (observer) {
        try { observer.disconnect(); } catch {}
        observer = null;
      }
      if (typeof stopStyles === 'function') {
        try { stopStyles(); } catch {}
      }
      cleanupDropdownInjections(docRef);
    }
  };
}

module.exports = {
  MODEL_VISIBILITY_CSS,
  normalizeModelIdentifier,
  normalizeHiddenModels,
  isModelLocked,
  isModelHidden,
  filterVisibleModels,
  isModelDropdownElement,
  extractDropdownModelItems,
  applyDropdownVisibility,
  cleanupDropdownInjections,
  createModelVisibilityManager
};
