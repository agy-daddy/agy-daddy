'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMockDocument } = require('../../agy-daddy-host/sdk/mock-harness');
const { readNativeModelAndEffortState, normalizeEffortLevel } = require('../src/model-switcher');
const { isModelDropdownElement } = require('../src/model-visibility');

function makeModelButton(doc, ariaLabel, text = 'Gemini 4 Hydrogen') {
  const btn = doc.createElement('button');
  btn.setAttribute('aria-label', ariaLabel);
  btn.textContent = text;
  doc.body.appendChild(btn);
  return btn;
}

function makeEffortButton(doc, ariaLabel, { text = '当前档位', effort = 'medium' } = {}) {
  const btn = doc.createElement('button');
  btn.setAttribute('aria-label', ariaLabel);
  btn.textContent = text;
  if (effort != null) btn.setAttribute('data-effort', effort);
  doc.body.appendChild(btn);
  return btn;
}

function makeModelDropdown(doc, ariaLabel) {
  const dropdown = doc.createElement('div');
  dropdown.setAttribute('role', 'listbox');
  dropdown.setAttribute('aria-label', ariaLabel);
  for (const [id, label] of [['alpha', '第一方案'], ['beta', '第二方案']]) {
    const opt = doc.createElement('div');
    opt.setAttribute('role', 'option');
    opt.setAttribute('data-model-id', id);
    opt.textContent = label;
    dropdown.appendChild(opt);
  }
  doc.body.appendChild(dropdown);
  return dropdown;
}

test('v2.42.0 bilingual DOM: effort/model triggers resolve through localized aria-label selectors with non-level text', () => {
  const cases = [
    { lang: 'en', modelAria: 'Select model', effortAria: 'Thinking effort' },
    { lang: 'zh-CN', modelAria: '选择模型', effortAria: '思考力度' },
    { lang: 'zh-TW', modelAria: '選取模型', effortAria: '思考程度' },
    { lang: 'plugin-zh-cn', modelAria: '选择模型', effortAria: '推理强度' },
    { lang: 'ja', modelAria: 'モデルを選択', effortAria: '思考レベル' },
    { lang: 'ko', modelAria: '모델 선택', effortAria: '사고 수준' },
    { lang: 'es', modelAria: 'Seleccionar modelo', effortAria: 'Esfuerzo de razonamiento' },
    { lang: 'fr', modelAria: 'Sélectionner un modèle', effortAria: 'Effort de réflexion' },
    { lang: 'de', modelAria: 'Modell auswählen', effortAria: 'Denkaufwand' },
    { lang: 'it', modelAria: 'Seleziona modello', effortAria: 'Sforzo di ragionamento' },
    { lang: 'ru', modelAria: 'Выбрать модель', effortAria: 'Уровень рассуждений' }
  ];
  for (const c of cases) {
    const doc = createMockDocument([]);
    makeModelButton(doc, c.modelAria);
    // Deliberately non-level text and no data-effort: only the localized
    // aria-label selector branch can resolve the effort trigger here.
    makeEffortButton(doc, c.effortAria, { text: '当前档位', effort: null });
    const state = readNativeModelAndEffortState(doc);
    assert.equal(state.hasModelControl, true, `${c.lang}: model trigger must resolve`);
    assert.equal(state.hasEffortControl, true, `${c.lang}: effort trigger must resolve`);
    assert.equal(state.activeModelLabel, 'Gemini 4 Hydrogen');
    assert.equal(state.effortLevel, '', `${c.lang}: non-level text must not fabricate an effort level`);
  }
});

test('v2.42.0 bilingual DOM: effort level parses from semantic data-effort and official locale labels', () => {
  const doc = createMockDocument([]);
  makeEffortButton(doc, '思考力度', { text: '当前档位', effort: '最大' });
  const state = readNativeModelAndEffortState(doc);
  assert.equal(state.hasEffortControl, true);
  assert.equal(state.effortLevel, 'max');

  for (const [raw, expected] of [
    ['低', 'low'],
    ['中', 'medium'],
    ['高', 'high'],
    ['最大', 'max'],
    ['最高', 'max'],
    ['낮음', 'low'],
    ['보통', 'medium'],
    ['높음', 'high'],
    ['최대', 'max'],
    ['Máximo', 'max']
  ]) {
    assert.equal(normalizeEffortLevel(raw), expected, `"${raw}" must normalize to ${expected}`);
  }
});

test('v2.42.0 bilingual DOM: model-visibility recognizes official localized dropdown labels even without model-name hints', () => {
  const labels = [
    'Select Model',
    '选择模型',
    '選取模型',
    'モデルを選択',
    '모델 선택',
    'Seleccionar modelo',
    'Sélectionner un modèle',
    'Modell auswählen',
    'Seleziona modello',
    'Выбрать модель'
  ];
  for (const label of labels) {
    const doc = createMockDocument([]);
    const dropdown = makeModelDropdown(doc, label);
    assert.equal(isModelDropdownElement(dropdown), true, `dropdown label "${label}" must be recognized as model menu`);
  }

  const doc = createMockDocument([]);
  const slashMenu = doc.createElement('div');
  slashMenu.setAttribute('role', 'listbox');
  slashMenu.setAttribute('aria-label', 'Command Palette');
  for (const label of ['运行命令', '搜索文件']) {
    const opt = doc.createElement('div');
    opt.setAttribute('role', 'option');
    opt.textContent = label;
    slashMenu.appendChild(opt);
  }
  doc.body.appendChild(slashMenu);
  assert.equal(isModelDropdownElement(slashMenu), false);
});

test('v2.42.0 bilingual DOM negative: bare level text and quota-panel internals never match as native triggers', () => {
  const doc = createMockDocument([]);
  for (const text of ['低', '中', '高', '最大', 'Medium', 'High']) {
    const btn = doc.createElement('button');
    btn.textContent = text;
    doc.body.appendChild(btn);
  }

  const settingsBtn = doc.createElement('button');
  settingsBtn.setAttribute('aria-label', '打开设置');
  settingsBtn.textContent = '设置';
  doc.body.appendChild(settingsBtn);

  const panel = doc.createElement('div');
  panel.id = 'agy-quota-panel';
  const internalModelBtn = doc.createElement('button');
  internalModelBtn.setAttribute('aria-label', '选择模型');
  internalModelBtn.textContent = '模型';
  const internalEffortBtn = doc.createElement('button');
  internalEffortBtn.setAttribute('aria-label', '思考力度');
  internalEffortBtn.textContent = '中';
  internalEffortBtn.setAttribute('data-effort', 'medium');
  panel.appendChild(internalModelBtn);
  panel.appendChild(internalEffortBtn);
  doc.body.appendChild(panel);

  const state = readNativeModelAndEffortState(doc);
  assert.equal(state.hasModelControl, false);
  assert.equal(state.hasEffortControl, false);
});
