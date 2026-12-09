'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createMockDocument } = require('../../agy-daddy-host/sdk/mock-harness');

const {
  normalizeHiddenModels,
  filterVisibleModels,
  isModelDropdownElement,
  applyDropdownVisibility,
  createModelVisibilityManager
} = require('../src/model-visibility');
const {
  EFFORT_LEVELS,
  DEFAULT_SHORTCUTS,
  normalizeModelShortcuts,
  serializeModelShortcuts,
  validateRecordedShortcut,
  findShortcutConflict,
  shouldHandleKeydownInEditingState,
  stepEffortLevel,
  createModelSwitcher
} = require('../src/model-switcher');
const renderer = require('../src/renderer');

function buildMockModelDropdown(doc, { activeId = 'gemini-4-hydrogen' } = {}) {
  const dropdown = doc.createElement('div');
  dropdown.setAttribute('role', 'listbox');
  dropdown.setAttribute('aria-label', 'Select Model');

  const g1 = doc.createElement('div');
  g1.setAttribute('role', 'group');
  const m1 = doc.createElement('div');
  m1.setAttribute('role', 'option');
  m1.setAttribute('data-model-id', 'gemini-4-hydrogen');
  m1.textContent = 'Gemini 4 Hydrogen';
  if (activeId === 'gemini-4-hydrogen') m1.setAttribute('aria-selected', 'true');

  const m2 = doc.createElement('div');
  m2.setAttribute('role', 'option');
  m2.setAttribute('data-model-id', 'gemini-3.8-flash');
  m2.textContent = 'Gemini 3.8 Flash';
  if (activeId === 'gemini-3.8-flash') m2.setAttribute('aria-selected', 'true');

  g1.appendChild(m1);
  g1.appendChild(m2);

  const sep1 = doc.createElement('div');
  sep1.setAttribute('role', 'separator');

  const g2 = doc.createElement('div');
  g2.setAttribute('role', 'group');
  const m3 = doc.createElement('div');
  m3.setAttribute('role', 'option');
  m3.setAttribute('data-model-id', 'claude-sonnet-4-5');
  m3.textContent = 'Claude Sonnet 4.5';
  if (activeId === 'claude-sonnet-4-5') m3.setAttribute('aria-selected', 'true');

  const m4 = doc.createElement('div');
  m4.setAttribute('role', 'option');
  m4.setAttribute('data-model-id', 'claude-opus-4-5');
  m4.textContent = 'Claude Opus 4.5';
  if (activeId === 'claude-opus-4-5') m4.setAttribute('aria-selected', 'true');

  g2.appendChild(m3);
  g2.appendChild(m4);

  const sep2 = doc.createElement('div');
  sep2.setAttribute('role', 'separator');

  const g3 = doc.createElement('div');
  g3.setAttribute('role', 'group');
  const m5 = doc.createElement('div');
  m5.setAttribute('role', 'option');
  m5.setAttribute('data-model-id', 'gpt-oss-120b');
  m5.textContent = 'GPT OSS 120B';
  g3.appendChild(m5);

  dropdown.appendChild(g1);
  dropdown.appendChild(sep1);
  dropdown.appendChild(g2);
  dropdown.appendChild(sep2);
  dropdown.appendChild(g3);

  doc.body.appendChild(dropdown);
  return { dropdown, g1, g2, g3, sep1, sep2, m1, m2, m3, m4, m5 };
}

test('model-visibility and model-switcher pass theme gate with zero forbidden colors', () => {
  const forbidden = [/#10b981/i, /#34d399/i, /#059669/i, /#38bdf8/i, /#7dd3fc/i, /#fb923c/i, /#c2410c/i];
  for (const rel of ['src/model-visibility.js', 'src/model-switcher.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    for (const re of forbidden) {
      assert.equal(re.test(src), false, `${rel} violated theme gate: ${re}`);
    }
  }
});

test('model-visibility: active model lock, empty group & separator collapsing, Show all, and persistence', async () => {
  const doc = createMockDocument([]);
  const { dropdown, g2, sep1, sep2, m1, m2, m3, m4 } = buildMockModelDropdown(doc, {
    activeId: 'gemini-4-hydrogen'
  });

  assert.equal(isModelDropdownElement(dropdown), true);

  const updates = [];
  const ctx = {
    styles: { inject: () => () => {} },
    settings: {
      update: async (patch) => {
        updates.push(patch);
        return { ok: true };
      }
    }
  };

  const mgr = createModelVisibilityManager(ctx, {
    document: doc,
    hiddenModels: ['claude-sonnet-4-5', 'claude-opus-4-5', 'gemini-4-hydrogen']
  });

  // Active model (gemini-4-hydrogen) must NOT be hidden even if present in hiddenModels
  assert.equal(m1.getAttribute('data-agy-quota-hidden'), null);
  // Hidden models are hidden
  assert.equal(m3.getAttribute('data-agy-quota-hidden'), 'true');
  assert.equal(m4.getAttribute('data-agy-quota-hidden'), 'true');
  // Empty group g2 is collapsed
  assert.equal(g2.getAttribute('data-agy-quota-empty-group'), 'true');
  // Consecutive separator sep2 is collapsed while sep1 remains visible
  assert.equal(sep1.getAttribute('data-agy-quota-collapsed-sep'), null);
  assert.equal(sep2.getAttribute('data-agy-quota-collapsed-sep'), 'true');

  // Click gear to enter Show / Hide edit mode
  const gearBtn = dropdown.querySelector('[data-agy-quota-visibility-gear="true"]');
  assert.ok(gearBtn, 'gear button should be injected into model dropdown header');
  gearBtn.click();
  assert.equal(dropdown.getAttribute('data-agy-visibility-editing'), 'true');

  // In edit mode, hidden items are revealed with toggles and active model is locked
  assert.equal(m3.getAttribute('data-agy-quota-hidden'), null);
  const activeToggle = m1.querySelector('[data-agy-quota-vis-toggle="true"]');
  assert.ok(activeToggle);
  assert.equal(activeToggle.disabled, true);
  assert.equal(activeToggle.getAttribute('data-agy-quota-locked'), 'true');

  // Trying to toggle active model should be a no-op
  activeToggle.click();
  assert.equal(updates.length, 0);

  // Toggle m2 (gemini-3.8-flash) to hide it
  const m2Toggle = m2.querySelector('[data-agy-quota-vis-toggle="true"]');
  assert.ok(m2Toggle);
  assert.equal(m2Toggle.disabled, false);
  m2Toggle.click();
  assert.ok(updates.length >= 1);
  assert.ok(updates[updates.length - 1].hiddenModels.includes('gemini-3.8-flash'));

  // Click Show all to restore all hidden models
  const showAllBtn = dropdown.querySelector('[data-agy-quota-show-all="true"]');
  assert.ok(showAllBtn);
  showAllBtn.click();
  assert.deepEqual(updates[updates.length - 1].hiddenModels, []);

  // Exit edit mode and verify all items/groups visible
  gearBtn.click();
  assert.equal(g2.getAttribute('data-agy-quota-empty-group'), null);
  assert.equal(m3.getAttribute('data-agy-quota-hidden'), null);

  // Dispose cleans up all injected elements and attributes
  mgr.dispose();
  assert.equal(dropdown.querySelector('[data-agy-quota-vis-header="true"]'), null);
  assert.equal(dropdown.querySelector('[data-agy-quota-vis-toggle="true"]'), null);
});

test('filterVisibleModels skips hidden models while preserving active model', () => {
  const models = [
    { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' },
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
    { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' }
  ];
  const visible = filterVisibleModels(models, ['gemini-3.8-flash', 'gemini-4-hydrogen'], 'gemini-4-hydrogen');
  assert.deepEqual(
    visible.map((m) => m.id),
    ['gemini-4-hydrogen', 'claude-sonnet-4-5']
  );
});

test('model-switcher: shortcut validation, conflict check, editing-state guard, and preset/cycle dispatch', () => {
  // Bare key rejected
  const bare = validateRecordedShortcut({ key: 'a', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false });
  assert.equal(bare.ok, false);
  assert.equal(bare.error, 'bare_key');

  // Modifier combo accepted
  const combo = validateRecordedShortcut({ key: 'm', ctrlKey: false, altKey: true, shiftKey: true, metaKey: false });
  assert.equal(combo.ok, true);
  assert.equal(combo.combo, 'Alt+Shift+M');

  // Editing target safety guard
  const inputTarget = { tagName: 'INPUT', isContentEditable: false };
  assert.equal(shouldHandleKeydownInEditingState({ key: 'a', target: inputTarget }), false);
  assert.equal(shouldHandleKeydownInEditingState({ key: 'A', shiftKey: true, target: inputTarget }), false);
  assert.equal(shouldHandleKeydownInEditingState({ key: ']', altKey: true, shiftKey: true, target: inputTarget }), true);
  assert.equal(shouldHandleKeydownInEditingState({ key: ']', altKey: true, isComposing: true, target: { tagName: 'DIV' } }), false);

  // Serialization & conflict detection
  const norm = normalizeModelShortcuts(undefined);
  assert.equal(norm.modelNext, DEFAULT_SHORTCUTS.modelNext);
  const conflict = findShortcutConflict(norm, 'modelPrev', DEFAULT_SHORTCUTS.modelNext);
  assert.ok(conflict);
  assert.equal(conflict.conflictId, 'modelNext');

  const serialized = serializeModelShortcuts({
    ...norm,
    presets: [{ modelId: 'claude-sonnet-4-5', effort: 'high', shortcut: 'Alt+Shift+1' }]
  });
  assert.ok(serialized.includes('preset:claude-sonnet-4-5@high=Alt+Shift+1'));

  // Full switcher lifecycle with mock DOM & hidden model filtering
  const doc = createMockDocument([]);
  const { m1, m3, m4 } = buildMockModelDropdown(doc, { activeId: 'gemini-4-hydrogen' });
  const clicked = [];
  for (const opt of [m1, m3, m4]) {
    opt.addEventListener('click', () => clicked.push(opt.getAttribute('data-model-id')));
  }

  const updates = [];
  const switcher = createModelSwitcher({
    settings: {
      update: async (patch) => {
        updates.push(patch);
        return { ok: true };
      }
    }
  }, {
    document: doc,
    hiddenModels: ['gemini-3.8-flash', 'claude-sonnet-4-5'],
    initialEffortLevel: 'medium',
    modelShortcuts: [
      'modelNext=Alt+Shift+]',
      'modelPrev=Alt+Shift+[',
      'effortUp=Alt+Shift+ArrowUp',
      'effortDown=Alt+Shift+ArrowDown',
      'preset:claude-sonnet-4-5@high=Alt+Shift+1'
    ]
  });

  // modelNext skips hidden gemini-3.8-flash and claude-sonnet-4-5 -> lands on claude-opus-4-5
  const nextRes = switcher.cycleModel('next');
  assert.equal(nextRes.ok, true);
  assert.equal(nextRes.modelId, 'claude-opus-4-5');

  // Direct preset for hidden claude-sonnet-4-5 STILL works!
  const handled = switcher.handleKeydown({
    key: '1',
    altKey: true,
    shiftKey: true,
    ctrlKey: false,
    metaKey: false,
    target: doc.body,
    preventDefault() {},
    stopPropagation() {}
  });
  assert.equal(handled, true);
  assert.ok(clicked.includes('claude-sonnet-4-5'));

  // Effort step bounds
  assert.equal(stepEffortLevel('medium', 1), 'high');
  assert.equal(stepEffortLevel('max', 1), 'max');
  assert.equal(stepEffortLevel('minimal', -1), 'minimal');

  // Recording flow: bare key sets recordingError, valid key binds and persists
  switcher.startRecording('modelNext');
  switcher.handleKeydown({ key: 'k', target: doc.body, preventDefault() {}, stopPropagation() {} });
  assert.equal(switcher.getState().recordingError, 'bare_key');

  switcher.handleKeydown({ key: 'k', altKey: true, shiftKey: true, target: doc.body, preventDefault() {}, stopPropagation() {} });
  assert.equal(switcher.getState().shortcuts.modelNext, 'Alt+Shift+K');
  assert.ok(updates.length >= 1);

  switcher.resetShortcuts();
  assert.equal(switcher.getState().shortcuts.modelNext, DEFAULT_SHORTCUTS.modelNext);

  switcher.dispose();
});

test('renderer panel integrates Effort quick-switch and secondary shortcut recording overlay', async () => {
  const doc = createMockDocument([]);
  const panelBody = doc.createElement('div');
  let renderFn = null;
  const effortCalls = [];

  const ctx = {
    settings: { get: () => ({}), update: async () => ({ ok: true }), onChange: () => () => {} },
    styles: { inject: () => () => {} },
    state: { get: async () => null, set: async () => {}, subscribe: () => () => {} },
    schedule: { every: () => () => {}, after: () => () => {} },
    hostDom: {},
    topbar: {
      registerUnit: () => () => {},
      updateUnit: async () => {},
      registerPopover: (def) => {
        renderFn = def.render;
        return { toggle: () => {}, dispose: () => {} };
      }
    },
    bridge: {
      post: async () => ({
        pools: [
          {
            title: 'Gemini',
            tightestFraction: 0.8,
            tightestPercentText: '80%',
            fiveHourBucket: { remainingFraction: 0.8, remainingPercentText: '80%', countdownText: '3h' }
          }
        ],
        tightestFraction: 0.8,
        tightestPercentText: '80%'
      })
    }
  };

  await renderer.mount(ctx, {
    document: doc,
    initialEffortLevel: 'medium',
    initialModelLabel: 'Gemini 4 Hydrogen',
    onStepEffort: (delta, cur) => {
      const next = stepEffortLevel(cur || 'medium', delta);
      effortCalls.push(next);
      return { ok: true, level: next };
    }
  });

  renderFn(panelBody);

  const upBtn = panelBody.querySelector('[data-quota-effort-up="true"]');
  assert.ok(upBtn, 'Effort up button should render in quota panel');
  upBtn.click();
  assert.deepEqual(effortCalls, ['high']);
  assert.equal(
    panelBody.querySelector('[data-quota-effort-level]')?.getAttribute('data-quota-effort-level'),
    'high'
  );

  // Open secondary shortcuts overlay
  const openShortcutsBtn = panelBody.querySelector('[data-quota-open-shortcuts="true"]');
  assert.ok(openShortcutsBtn, 'Shortcuts button should render in toolbar');
  openShortcutsBtn.click();

  const overlay = panelBody.querySelector('[data-quota-shortcuts-overlay="true"]');
  assert.ok(overlay, 'Secondary shortcuts recording overlay should open');
  assert.ok(overlay.querySelector('[data-quota-record-slot="modelNext"]'));
  assert.ok(overlay.querySelector('[data-quota-shortcuts-reset="true"]'));

  renderer.dispose();
});
