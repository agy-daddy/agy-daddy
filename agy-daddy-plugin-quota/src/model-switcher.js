// @ts-check
'use strict';

const {
  normalizeModelIdentifier,
  filterVisibleModels,
  extractDropdownModelItems,
  isModelDropdownElement
} = require('./model-visibility');

const EFFORT_LEVELS = Object.freeze(['minimal', 'low', 'medium', 'high', 'max']);

const DEFAULT_SHORTCUTS = Object.freeze({
  modelNext: 'Alt+Shift+]',
  modelPrev: 'Alt+Shift+[',
  effortUp: 'Alt+Shift+ArrowUp',
  effortDown: 'Alt+Shift+ArrowDown',
  presets: []
});

const MODIFIER_KEYS = new Set(['Control', 'Ctrl', 'Shift', 'Alt', 'Option', 'Meta', 'Command', 'Cmd', 'OS']);
const FUNCTION_KEY_RE = /^F(?:[1-9]|1[0-2])$/i;
const DROPDOWN_SELECTOR = '[role="listbox"], [role="menu"], [data-radix-popper-content-wrapper], [data-testid*="model-menu"], [data-testid*="model-dropdown"], [data-testid*="model-list"]';

function canonicalizeKeyName(rawKey) {
  const k = String(rawKey || '').trim();
  if (!k) return '';
  if (k === ' ') return 'Space';
  const lower = k.toLowerCase();
  if (lower === 'spacebar' || lower === 'space') return 'Space';
  if (lower === 'arrowup' || lower === 'up') return 'ArrowUp';
  if (lower === 'arrowdown' || lower === 'down') return 'ArrowDown';
  if (lower === 'arrowleft' || lower === 'left') return 'ArrowLeft';
  if (lower === 'arrowright' || lower === 'right') return 'ArrowRight';
  if (lower === 'esc' || lower === 'escape') return 'Escape';
  if (lower === 'return' || lower === 'enter') return 'Enter';
  if (FUNCTION_KEY_RE.test(k)) return k.toUpperCase();
  if (k.length === 1) return k.toUpperCase();
  return k.charAt(0).toUpperCase() + k.slice(1);
}

function normalizeShortcutString(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const parts = s.split('+').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return '';

  let ctrl = false;
  let alt = false;
  let shift = false;
  let meta = false;
  let key = '';

  for (const part of parts) {
    const low = part.toLowerCase();
    if (low === 'ctrl' || low === 'control') ctrl = true;
    else if (low === 'alt' || low === 'option' || low === 'opt') alt = true;
    else if (low === 'shift') shift = true;
    else if (low === 'meta' || low === 'cmd' || low === 'command' || low === 'super' || low === 'win') meta = true;
    else key = canonicalizeKeyName(part);
  }

  if (!key || MODIFIER_KEYS.has(key)) return '';
  const out = [];
  if (ctrl) out.push('Ctrl');
  if (alt) out.push('Alt');
  if (shift) out.push('Shift');
  if (meta) out.push('Meta');
  out.push(key);
  return out.join('+');
}

function formatKeyboardEventShortcut(e) {
  if (!e || typeof e !== 'object') return '';
  const key = canonicalizeKeyName(e.key || '');
  if (!key || MODIFIER_KEYS.has(key)) return '';
  const out = [];
  if (e.ctrlKey) out.push('Ctrl');
  if (e.altKey) out.push('Alt');
  if (e.shiftKey) out.push('Shift');
  if (e.metaKey) out.push('Meta');
  out.push(key);
  return out.join('+');
}

function validateRecordedShortcut(e) {
  if (!e || typeof e !== 'object') return { ok: false, action: 'ignore' };
  const rawKey = String(e.key || '');
  if (MODIFIER_KEYS.has(rawKey)) {
    return { ok: false, action: 'ignore' };
  }
  const hasPrimaryMod = Boolean(e.ctrlKey || e.altKey || e.metaKey);
  if (rawKey === 'Escape' && !hasPrimaryMod && !e.shiftKey) {
    return { ok: false, action: 'cancel' };
  }
  if ((rawKey === 'Backspace' || rawKey === 'Delete') && !hasPrimaryMod && !e.shiftKey) {
    return { ok: false, action: 'clear' };
  }
  const combo = formatKeyboardEventShortcut(e);
  if (!combo) {
    return { ok: false, action: 'ignore' };
  }
  if (!hasPrimaryMod && !FUNCTION_KEY_RE.test(rawKey)) {
    return { ok: false, action: 'error', error: 'bare_key', combo };
  }
  return { ok: true, action: 'bind', combo };
}

function cloneDefaultShortcuts() {
  return {
    modelNext: DEFAULT_SHORTCUTS.modelNext,
    modelPrev: DEFAULT_SHORTCUTS.modelPrev,
    effortUp: DEFAULT_SHORTCUTS.effortUp,
    effortDown: DEFAULT_SHORTCUTS.effortDown,
    presets: []
  };
}

function normalizeModelShortcuts(raw) {
  if (raw === undefined || raw === null) {
    return cloneDefaultShortcuts();
  }

  const out = {
    modelNext: '',
    modelPrev: '',
    effortUp: '',
    effortDown: '',
    presets: []
  };

  if (Array.isArray(raw)) {
    if (raw.length === 0) {
      return cloneDefaultShortcuts();
    }
    let hasExplicitResetMarker = false;
    for (const entry of raw) {
      if (typeof entry === 'string') {
        const trimmed = entry.trim();
        if (!trimmed) continue;
        if (trimmed === '__cleared__') {
          hasExplicitResetMarker = true;
          continue;
        }
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx <= 0) continue;
        const lhs = trimmed.slice(0, eqIdx).trim();
        const rhs = normalizeShortcutString(trimmed.slice(eqIdx + 1));
        if (lhs === 'modelNext' || lhs === 'modelPrev' || lhs === 'effortUp' || lhs === 'effortDown') {
          out[lhs] = rhs;
        } else if (lhs.startsWith('preset:')) {
          const spec = lhs.slice('preset:'.length);
          const atIdx = spec.lastIndexOf('@');
          const modelId = (atIdx > 0 ? spec.slice(0, atIdx) : spec).trim();
          const effortRaw = atIdx > 0 ? spec.slice(atIdx + 1).trim().toLowerCase() : '';
          const effort = EFFORT_LEVELS.includes(effortRaw) ? effortRaw : '';
          if (modelId) {
            out.presets.push({
              id: `preset:${modelId}${effort ? `@${effort}` : ''}`,
              modelId,
              effort,
              shortcut: rhs
            });
          }
        }
      } else if (entry && typeof entry === 'object') {
        const action = String(entry.action || entry.id || '').trim();
        const shortcut = normalizeShortcutString(entry.shortcut || '');
        if (action === 'modelNext' || action === 'modelPrev' || action === 'effortUp' || action === 'effortDown') {
          out[action] = shortcut;
        } else if (entry.modelId) {
          const modelId = String(entry.modelId).trim();
          const effortRaw = String(entry.effort || '').trim().toLowerCase();
          const effort = EFFORT_LEVELS.includes(effortRaw) ? effortRaw : '';
          out.presets.push({
            id: `preset:${modelId}${effort ? `@${effort}` : ''}`,
            modelId,
            effort,
            shortcut
          });
        }
      }
    }
    if (!hasExplicitResetMarker && !out.modelNext && !out.modelPrev && !out.effortUp && !out.effortDown && out.presets.length === 0) {
      return cloneDefaultShortcuts();
    }
    return out;
  }

  if (typeof raw === 'object') {
    out.modelNext = 'modelNext' in raw ? normalizeShortcutString(raw.modelNext) : DEFAULT_SHORTCUTS.modelNext;
    out.modelPrev = 'modelPrev' in raw ? normalizeShortcutString(raw.modelPrev) : DEFAULT_SHORTCUTS.modelPrev;
    out.effortUp = 'effortUp' in raw ? normalizeShortcutString(raw.effortUp) : DEFAULT_SHORTCUTS.effortUp;
    out.effortDown = 'effortDown' in raw ? normalizeShortcutString(raw.effortDown) : DEFAULT_SHORTCUTS.effortDown;
    if (Array.isArray(raw.presets)) {
      for (const p of raw.presets) {
        if (!p || typeof p !== 'object' || !p.modelId) continue;
        const modelId = String(p.modelId).trim();
        const effortRaw = String(p.effort || '').trim().toLowerCase();
        const effort = EFFORT_LEVELS.includes(effortRaw) ? effortRaw : '';
        out.presets.push({
          id: p.id || `preset:${modelId}${effort ? `@${effort}` : ''}`,
          modelId,
          effort,
          shortcut: normalizeShortcutString(p.shortcut || '')
        });
      }
    }
    return out;
  }

  return cloneDefaultShortcuts();
}

function serializeModelShortcuts(shortcutsObj) {
  const norm = normalizeModelShortcuts(shortcutsObj);
  const list = [];
  for (const key of ['modelNext', 'modelPrev', 'effortUp', 'effortDown']) {
    if (norm[key]) list.push(`${key}=${norm[key]}`);
  }
  for (const p of norm.presets) {
    if (!p?.modelId) continue;
    const id = `preset:${p.modelId}${p.effort ? `@${p.effort}` : ''}`;
    list.push(`${id}=${p.shortcut || ''}`);
  }
  if (list.length === 0) {
    list.push('__cleared__');
  }
  return list;
}

function findShortcutConflict(shortcutsObj, targetId, candidateCombo) {
  const combo = normalizeShortcutString(candidateCombo);
  if (!combo) return null;
  const norm = normalizeModelShortcuts(shortcutsObj);
  for (const key of ['modelNext', 'modelPrev', 'effortUp', 'effortDown']) {
    if (key !== targetId && norm[key] === combo) {
      return { conflictId: key, combo };
    }
  }
  for (const p of norm.presets) {
    if (p.id !== targetId && p.shortcut === combo) {
      return { conflictId: p.id, combo };
    }
  }
  return null;
}

function isEditingTarget(target) {
  if (!target || typeof target !== 'object') return false;
  const tag = String(target.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  if (typeof target.getAttribute === 'function') {
    if (target.getAttribute('contenteditable') === 'true') return true;
    if (target.getAttribute('data-lexical-editor') === 'true') return true;
    if (target.getAttribute('role') === 'textbox') return true;
  }
  let cur = target.parentElement || null;
  let depth = 0;
  while (cur && depth < 4) {
    if (cur.isContentEditable) return true;
    if (typeof cur.getAttribute === 'function') {
      if (cur.getAttribute('contenteditable') === 'true') return true;
      if (cur.getAttribute('data-lexical-editor') === 'true') return true;
    }
    cur = cur.parentElement || null;
    depth++;
  }
  return false;
}

function shouldHandleKeydownInEditingState(e) {
  if (!e || typeof e !== 'object') return false;
  if (e.isComposing || e.keyCode === 229) return false;
  if (!isEditingTarget(e.target)) return true;
  // In editing focus, only allow shortcuts with Ctrl, Alt, or Meta so normal typing is never blocked
  return Boolean(e.ctrlKey || e.altKey || e.metaKey);
}

function normalizeEffortLevel(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (s === 'minimal' || s.includes('minimal')) return 'minimal';
  if (s === 'low' || s.includes('low') || s === '低' || s === '낮음' || s === 'bajo' || s === 'faible' || s === 'niedrig' || s === 'basso' || s === 'низкий') return 'low';
  if (s === 'medium' || s.includes('medium') || s === 'med' || s === '中' || s === '보통' || s === 'medio' || s === 'moyen' || s === 'mittel' || s === 'средний') return 'medium';
  if (s === 'high' || s.includes('high') || s === '高' || s === '높음' || s === 'alto' || s === 'élevé' || s === 'hoch' || s === 'высокий') return 'high';
  if (s === 'max' || s.includes('max') || s === '最大' || s === '最高' || s === '최대' || s === 'máximo' || s === 'maximal' || s === 'макс.' || s === 'макс') return 'max';
  return '';
}

function stepEffortLevel(currentLevel, delta) {
  const idx = EFFORT_LEVELS.indexOf(normalizeEffortLevel(currentLevel));
  if (idx < 0) return delta >= 0 ? 'medium' : 'low';
  const nextIdx = Math.max(0, Math.min(EFFORT_LEVELS.length - 1, idx + (delta >= 0 ? 1 : -1)));
  return EFFORT_LEVELS[nextIdx];
}

function findEffortTriggerElement(docRef) {
  if (!docRef?.querySelectorAll) return null;
  const selectors = [
    '[data-testid*="effort"]',
    '[data-testid*="Effort"]',
    '[data-testid*="thinking-effort"]',
    'button[aria-label*="Effort"]',
    'button[aria-label*="effort"]',
    'button[aria-label*="思考力度"]',
    'button[aria-label*="推理强度"]',
    'button[aria-label*="思考程度"]',
    'button[aria-label*="思考レベル"]',
    'button[aria-label*="사고 수준"]',
    'button[aria-label*="Esfuerzo de razonamiento"]',
    'button[aria-label*="Effort de réflexion"]',
    'button[aria-label*="Denkaufwand"]',
    'button[aria-label*="Sforzo di ragionamento"]',
    'button[aria-label*="Уровень рассуждений"]'
  ];
  for (const sel of selectors) {
    const el = docRef.querySelector?.(sel);
    if (el && !el.closest?.('#agy-quota-panel')) return el;
  }
  const buttons = Array.from(docRef.querySelectorAll('button, [role="button"]'));
  for (const btn of buttons) {
    const hasEffortData = btn.getAttribute?.('data-effort') != null;
    if (hasEffortData) {
      if (!btn.closest?.('#agy-quota-panel')) return btn;
    }
  }
  return null;
}

function findModelTriggerElement(docRef) {
  if (!docRef?.querySelectorAll) return null;
  const selectors = [
    '[data-testid*="model-selector"]',
    '[data-testid*="select-model"]',
    '[data-testid*="model-picker"]',
    '[data-testid*="model-dropdown"]',
    'button[aria-label*="Model"]',
    'button[aria-label*="model"]',
    'button[aria-label*="模型"]',
    'button[aria-label*="モデル"]',
    'button[aria-label*="모델"]',
    'button[aria-label*="Modelo"]',
    'button[aria-label*="modelo"]',
    'button[aria-label*="Modèle"]',
    'button[aria-label*="modèle"]',
    'button[aria-label*="Modell"]',
    'button[aria-label*="modell"]',
    'button[aria-label*="Modello"]',
    'button[aria-label*="modello"]',
    'button[aria-label*="Модель"]',
    'button[aria-label*="модель"]'
  ];
  for (const sel of selectors) {
    const el = docRef.querySelector?.(sel);
    if (el && !el.closest?.('#agy-quota-panel')) return el;
  }
  return null;
}

function readNativeModelAndEffortState(docRef) {
  const modelTrigger = findModelTriggerElement(docRef);
  const effortTrigger = findEffortTriggerElement(docRef);
  const activeModelLabel = modelTrigger ? String(modelTrigger.textContent || '').replace(/\s+/g, ' ').trim() : '';
  const activeModelId = normalizeModelIdentifier(
    modelTrigger?.getAttribute?.('data-model-id') || activeModelLabel
  );
  const effortRaw = effortTrigger
    ? (effortTrigger.getAttribute?.('data-effort') || effortTrigger.textContent || '')
    : '';
  const effortLevel = normalizeEffortLevel(effortRaw);
  return {
    activeModelId,
    activeModelLabel,
    effortLevel,
    hasModelControl: Boolean(modelTrigger),
    hasEffortControl: Boolean(effortTrigger)
  };
}

function stepEffortInDom(docRef, targetOrDelta) {
  const current = readNativeModelAndEffortState(docRef);
  const nextLevel = typeof targetOrDelta === 'number'
    ? stepEffortLevel(current.effortLevel || 'medium', targetOrDelta)
    : normalizeEffortLevel(targetOrDelta);
  if (!nextLevel) return { ok: false, reason: 'invalid_effort' };

  const trigger = findEffortTriggerElement(docRef);
  if (!trigger) {
    return { ok: false, reason: 'unavailable', level: nextLevel };
  }

  // Try clicking matching option in an already-open or newly-opened effort menu
  const findAndClickOption = () => {
    const opts = Array.from(docRef.querySelectorAll?.('[role="option"], [role="menuitem"], [role="menuitemradio"], [data-effort]') || []);
    for (const opt of opts) {
      if (opt === trigger || opt.closest?.('#agy-quota-panel')) continue;
      const lvl = normalizeEffortLevel(opt.getAttribute?.('data-effort') || opt.textContent || '');
      if (lvl === nextLevel) {
        opt.click?.();
        return true;
      }
    }
    return false;
  };

  if (findAndClickOption()) {
    return { ok: true, level: nextLevel, via: 'dom_option' };
  }
  trigger.click?.();
  if (findAndClickOption()) {
    return { ok: true, level: nextLevel, via: 'dom_trigger_option' };
  }
  return { ok: true, level: nextLevel, via: 'dom_trigger_cycle' };
}

function findOpenModelDropdown(docRef) {
  if (!docRef?.querySelectorAll) return null;
  const candidates = Array.from(docRef.querySelectorAll(DROPDOWN_SELECTOR));
  return candidates.find((el) => isModelDropdownElement(el)) || null;
}

function switchModelInDom(docRef, targetOrDirection, options = {}) {
  if (!docRef) return { ok: false, reason: 'no_document' };
  const hiddenModels = options.hiddenModels || [];
  let dropdown = findOpenModelDropdown(docRef);
  if (!dropdown) {
    const trigger = findModelTriggerElement(docRef);
    trigger?.click?.();
    dropdown = findOpenModelDropdown(docRef);
  }
  if (!dropdown) {
    return { ok: false, reason: 'dropdown_unavailable' };
  }

  const items = extractDropdownModelItems(dropdown);
  if (items.length === 0) {
    return { ok: false, reason: 'no_models' };
  }

  const activeItem = items.find((it) => it.isActive) || null;
  const activeId = activeItem?.id || options.activeModelId || '';

  let chosen = null;
  if (targetOrDirection === 'next' || targetOrDirection === 'prev') {
    const visible = filterVisibleModels(items, hiddenModels, activeId);
    if (visible.length === 0) return { ok: false, reason: 'no_visible_models' };
    const curIdx = visible.findIndex((it) => it.id === activeId || it.isActive);
    const delta = targetOrDirection === 'next' ? 1 : -1;
    const nextIdx = curIdx >= 0
      ? (curIdx + delta + visible.length) % visible.length
      : 0;
    chosen = visible[nextIdx];
  } else {
    // Direct preset: intentionally allows hidden models!
    const targetKey = normalizeModelIdentifier(targetOrDirection);
    chosen = items.find((it) => it.id === targetKey || normalizeModelIdentifier(it.label) === targetKey)
      || items.find((it) => it.id.includes(targetKey) || normalizeModelIdentifier(it.label).includes(targetKey))
      || null;
  }

  if (!chosen) {
    return { ok: false, reason: 'model_not_found' };
  }

  chosen.el?.click?.();
  return { ok: true, modelId: chosen.id, label: chosen.label };
}

function createModelSwitcher(ctx, options = {}) {
  const docRef = options.document || globalThis.document || null;
  let shortcuts = normalizeModelShortcuts(options.modelShortcuts);
  let hiddenModels = Array.isArray(options.hiddenModels) ? [...options.hiddenModels] : [];
  let effortEnabled = options.enableEffortQuickSwitch !== false;
  let recordingTarget = null;
  let recordingError = '';
  let lastNotice = '';
  let currentEffortLevel = options.initialEffortLevel || '';
  let currentModelLabel = options.initialModelLabel || '';
  let disposed = false;

  function persistShortcuts(nextShortcuts) {
    shortcuts = normalizeModelShortcuts(nextShortcuts);
    const serialized = serializeModelShortcuts(shortcuts);
    if (typeof ctx?.settings?.update === 'function') {
      void Promise.resolve(ctx.settings.update({ modelShortcuts: serialized })).catch(() => {});
    }
    options.onChange?.();
  }

  function syncNativeState() {
    const native = readNativeModelAndEffortState(docRef);
    if (native.activeModelLabel) currentModelLabel = native.activeModelLabel;
    if (native.effortLevel) currentEffortLevel = native.effortLevel;
    return native;
  }

  function stepEffort(deltaOrTarget) {
    if (disposed) return { ok: false, reason: 'disposed' };
    if (typeof options.onStepEffort === 'function') {
      const res = options.onStepEffort(deltaOrTarget, currentEffortLevel);
      if (res?.level) currentEffortLevel = res.level;
      options.onChange?.();
      return res;
    }
    const res = stepEffortInDom(docRef, deltaOrTarget);
    if (res.ok && res.level) {
      currentEffortLevel = res.level;
    } else if (!res.ok) {
      lastNotice = res.reason || 'unavailable';
    }
    options.onChange?.();
    return res;
  }

  function cycleModel(direction) {
    if (disposed) return { ok: false, reason: 'disposed' };
    if (typeof options.onSwitchModel === 'function') {
      const res = options.onSwitchModel(direction, { hiddenModels });
      if (res?.label) currentModelLabel = res.label;
      options.onChange?.();
      return res;
    }
    const res = switchModelInDom(docRef, direction, { hiddenModels });
    if (res.ok && res.label) {
      currentModelLabel = res.label;
    }
    options.onChange?.();
    return res;
  }

  function applyPreset(preset) {
    if (disposed || !preset?.modelId) return { ok: false, reason: 'invalid_preset' };
    let modelRes;
    if (typeof options.onSwitchModel === 'function') {
      modelRes = options.onSwitchModel(preset.modelId, { hiddenModels, directPreset: true });
    } else {
      modelRes = switchModelInDom(docRef, preset.modelId, { hiddenModels, directPreset: true });
    }
    if (modelRes?.label) currentModelLabel = modelRes.label;
    if (preset.effort) {
      stepEffort(preset.effort);
    } else {
      options.onChange?.();
    }
    return { ok: Boolean(modelRes?.ok), modelRes, effort: preset.effort || '' };
  }

  function bindShortcut(targetId, combo) {
    const normCombo = normalizeShortcutString(combo);
    if (!normCombo) return { ok: false, error: 'invalid_combo' };
    const conflict = findShortcutConflict(shortcuts, targetId, normCombo);
    if (conflict) {
      recordingError = 'conflict';
      options.onChange?.();
      return { ok: false, error: 'conflict', conflict };
    }
    const next = normalizeModelShortcuts(shortcuts);
    if (targetId === 'modelNext' || targetId === 'modelPrev' || targetId === 'effortUp' || targetId === 'effortDown') {
      next[targetId] = normCombo;
    } else {
      const preset = next.presets.find((p) => p.id === targetId);
      if (preset) preset.shortcut = normCombo;
    }
    recordingTarget = null;
    recordingError = '';
    persistShortcuts(next);
    return { ok: true, combo: normCombo };
  }

  function clearShortcut(targetId) {
    const next = normalizeModelShortcuts(shortcuts);
    if (targetId === 'modelNext' || targetId === 'modelPrev' || targetId === 'effortUp' || targetId === 'effortDown') {
      next[targetId] = '';
    } else {
      const preset = next.presets.find((p) => p.id === targetId);
      if (preset) preset.shortcut = '';
    }
    recordingTarget = null;
    recordingError = '';
    persistShortcuts(next);
  }

  function addPreset(modelId, effort = '', shortcut = '') {
    const cleanModel = String(modelId || '').trim();
    if (!cleanModel) return { ok: false, error: 'empty_model' };
    const cleanEffort = EFFORT_LEVELS.includes(String(effort || '').toLowerCase()) ? String(effort).toLowerCase() : '';
    const id = `preset:${cleanModel}${cleanEffort ? `@${cleanEffort}` : ''}`;
    const normCombo = normalizeShortcutString(shortcut);
    if (normCombo) {
      const conflict = findShortcutConflict(shortcuts, id, normCombo);
      if (conflict) {
        recordingError = 'conflict';
        options.onChange?.();
        return { ok: false, error: 'conflict', conflict };
      }
    }
    const next = normalizeModelShortcuts(shortcuts);
    const existing = next.presets.find((p) => p.id === id);
    if (existing) {
      existing.shortcut = normCombo;
    } else {
      next.presets.push({ id, modelId: cleanModel, effort: cleanEffort, shortcut: normCombo });
    }
    recordingError = '';
    persistShortcuts(next);
    return { ok: true, id };
  }

  function removePreset(presetId) {
    const next = normalizeModelShortcuts(shortcuts);
    next.presets = next.presets.filter((p) => p.id !== presetId);
    if (recordingTarget === presetId) recordingTarget = null;
    persistShortcuts(next);
  }

  function resetShortcuts() {
    recordingTarget = null;
    recordingError = '';
    persistShortcuts(cloneDefaultShortcuts());
  }

  function handleKeydown(e) {
    if (disposed || !e) return false;

    if (recordingTarget) {
      const res = validateRecordedShortcut(e);
      if (res.action === 'ignore') return false;
      e.preventDefault?.();
      e.stopPropagation?.();
      if (res.action === 'cancel') {
        recordingTarget = null;
        recordingError = '';
        options.onChange?.();
        return true;
      }
      if (res.action === 'clear') {
        clearShortcut(recordingTarget);
        return true;
      }
      if (res.action === 'error') {
        recordingError = res.error || 'bare_key';
        options.onChange?.();
        return true;
      }
      bindShortcut(recordingTarget, res.combo);
      return true;
    }

    if (!shouldHandleKeydownInEditingState(e)) return false;
    const combo = formatKeyboardEventShortcut(e);
    if (!combo) return false;

    if (shortcuts.modelNext === combo) {
      e.preventDefault?.();
      e.stopPropagation?.();
      cycleModel('next');
      return true;
    }
    if (shortcuts.modelPrev === combo) {
      e.preventDefault?.();
      e.stopPropagation?.();
      cycleModel('prev');
      return true;
    }
    if (shortcuts.effortUp === combo) {
      e.preventDefault?.();
      e.stopPropagation?.();
      stepEffort(1);
      return true;
    }
    if (shortcuts.effortDown === combo) {
      e.preventDefault?.();
      e.stopPropagation?.();
      stepEffort(-1);
      return true;
    }
    for (const preset of shortcuts.presets) {
      if (preset.shortcut && preset.shortcut === combo) {
        e.preventDefault?.();
        e.stopPropagation?.();
        applyPreset(preset);
        return true;
      }
    }
    return false;
  }

  if (docRef && typeof docRef.addEventListener === 'function') {
    docRef.addEventListener('keydown', handleKeydown, true);
  }

  return {
    syncNativeState,
    stepEffort,
    cycleModel,
    applyPreset,
    bindShortcut,
    clearShortcut,
    addPreset,
    removePreset,
    resetShortcuts,
    handleKeydown,
    startRecording(targetId) {
      recordingTarget = targetId || null;
      recordingError = '';
      options.onChange?.();
    },
    cancelRecording() {
      recordingTarget = null;
      recordingError = '';
      options.onChange?.();
    },
    setShortcuts(raw) {
      shortcuts = normalizeModelShortcuts(raw);
    },
    setHiddenModels(list) {
      hiddenModels = Array.isArray(list) ? [...list] : [];
    },
    setEffortEnabled(flag) {
      effortEnabled = flag !== false;
    },
    getState() {
      return {
        effortEnabled,
        currentEffortLevel,
        currentModelLabel,
        shortcuts: normalizeModelShortcuts(shortcuts),
        recordingTarget,
        recordingError,
        lastNotice
      };
    },
    dispose() {
      disposed = true;
      recordingTarget = null;
      if (docRef && typeof docRef.removeEventListener === 'function') {
        docRef.removeEventListener('keydown', handleKeydown, true);
      }
    }
  };
}

module.exports = {
  EFFORT_LEVELS,
  DEFAULT_SHORTCUTS,
  canonicalizeKeyName,
  normalizeShortcutString,
  formatKeyboardEventShortcut,
  validateRecordedShortcut,
  normalizeModelShortcuts,
  serializeModelShortcuts,
  findShortcutConflict,
  isEditingTarget,
  shouldHandleKeydownInEditingState,
  normalizeEffortLevel,
  stepEffortLevel,
  readNativeModelAndEffortState,
  stepEffortInDom,
  switchModelInDom,
  createModelSwitcher
};
