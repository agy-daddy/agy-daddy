'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMockDocument } = require('../../agy-daddy-host/sdk/mock-harness');
const { readNativeModelAndEffortState } = require('../src/model-switcher');
const { isModelDropdownElement } = require('../src/model-visibility');

test('v2.42.0 bilingual DOM: readNativeModelAndEffortState & isModelDropdownElement support English and Chinese aria-labels', () => {
  // 1. English default state
  const enDoc = createMockDocument([]);
  const enModelBtn = enDoc.createElement('button');
  enModelBtn.setAttribute('aria-label', 'Select Model');
  enModelBtn.textContent = 'Gemini 4 Hydrogen';
  const enEffortBtn = enDoc.createElement('button');
  enEffortBtn.setAttribute('aria-label', 'Thinking Effort');
  enEffortBtn.textContent = 'Medium';
  const enDropdown = enDoc.createElement('div');
  enDropdown.setAttribute('role', 'listbox');
  enDropdown.setAttribute('aria-label', 'Select Model');
  for (const [id, label] of [['gemini-4-hydrogen', 'Gemini 4 Hydrogen'], ['gemini-3.8-flash', 'Gemini 3.8 Flash']]) {
    const opt = enDoc.createElement('div');
    opt.setAttribute('role', 'option');
    opt.setAttribute('data-model-id', id);
    opt.textContent = label;
    enDropdown.appendChild(opt);
  }
  enDoc.body.appendChild(enModelBtn);
  enDoc.body.appendChild(enEffortBtn);
  enDoc.body.appendChild(enDropdown);

  const enState = readNativeModelAndEffortState(enDoc);
  assert.equal(enState.hasModelControl, true);
  assert.equal(enState.hasEffortControl, true);
  assert.equal(enState.activeModelLabel, 'Gemini 4 Hydrogen');
  assert.equal(enState.effortLevel, 'medium');
  assert.equal(isModelDropdownElement(enDropdown), true);

  // 2. Official Chinese state
  const zhDoc = createMockDocument([]);
  const zhModelBtn = zhDoc.createElement('button');
  zhModelBtn.setAttribute('aria-label', '选择模型');
  zhModelBtn.textContent = 'Gemini 4 Hydrogen';
  const zhEffortBtn = zhDoc.createElement('button');
  zhEffortBtn.setAttribute('aria-label', '思考强度');
  zhEffortBtn.textContent = '高';
  const zhDropdown = zhDoc.createElement('div');
  zhDropdown.setAttribute('role', 'listbox');
  zhDropdown.setAttribute('aria-label', '选择模型');
  for (const [id, label] of [['gemini-4-hydrogen', 'Gemini 4 Hydrogen'], ['gemini-3.8-flash', 'Gemini 3.8 Flash']]) {
    const opt = zhDoc.createElement('div');
    opt.setAttribute('role', 'option');
    opt.setAttribute('data-model-id', id);
    opt.textContent = label;
    zhDropdown.appendChild(opt);
  }
  zhDoc.body.appendChild(zhModelBtn);
  zhDoc.body.appendChild(zhEffortBtn);
  zhDoc.body.appendChild(zhDropdown);

  const zhState = readNativeModelAndEffortState(zhDoc);
  assert.equal(zhState.hasModelControl, true);
  assert.equal(zhState.hasEffortControl, true);
  assert.equal(zhState.activeModelLabel, 'Gemini 4 Hydrogen');
  assert.equal(zhState.effortLevel, 'high');
  assert.equal(isModelDropdownElement(zhDropdown), true);
});

test('v2.42.0 bilingual DOM negative: unrelated buttons and #agy-quota-panel internals are ignored', () => {
  const doc = createMockDocument([]);
  const settingsBtn = doc.createElement('button');
  settingsBtn.setAttribute('aria-label', '打开设置');
  settingsBtn.textContent = '设置';

  const panel = doc.createElement('div');
  panel.id = 'agy-quota-panel';
  const internalModelBtn = doc.createElement('button');
  internalModelBtn.setAttribute('aria-label', '切换模型');
  internalModelBtn.textContent = '模型';
  panel.appendChild(internalModelBtn);

  const slashMenu = doc.createElement('div');
  slashMenu.setAttribute('role', 'listbox');
  slashMenu.setAttribute('aria-label', 'Command Palette');

  doc.body.appendChild(settingsBtn);
  doc.body.appendChild(panel);
  doc.body.appendChild(slashMenu);

  const state = readNativeModelAndEffortState(doc);
  assert.equal(state.hasModelControl, false);
  assert.equal(state.hasEffortControl, false);
  assert.equal(isModelDropdownElement(slashMenu), false);
});
