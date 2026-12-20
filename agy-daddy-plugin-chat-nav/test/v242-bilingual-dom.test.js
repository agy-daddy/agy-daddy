'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMockDocument } = require('../../agy-daddy-host/sdk/mock-harness');
const { findNativeCodeHeader, createCodeBlockEnhancer } = require('../src/code-block-enhancer');

function buildCodeBlockWithHeader(doc, { containerAttrs = {}, headerBtnAria = '', headerText = 'ts', longCode = false } = {}) {
  const container = doc.createElement('div');
  for (const [k, v] of Object.entries(containerAttrs)) {
    container.setAttribute(k, v);
  }
  const header = doc.createElement('div');
  header.textContent = headerText;
  if (headerBtnAria) {
    const btn = doc.createElement('button');
    btn.setAttribute('aria-label', headerBtnAria);
    header.appendChild(btn);
  }
  const pre = doc.createElement('pre');
  const code = doc.createElement('code');
  code.className = 'language-ts';
  code.textContent = longCode
    ? Array.from({ length: 30 }, (_, i) => `const x${i} = ${i};`).join('\n')
    : 'const x = 1;\nconst y = 2;';
  pre.appendChild(code);
  container.appendChild(header);
  container.appendChild(pre);
  doc.body.appendChild(container);
  return { container, header, pre };
}

test('v2.42.0 bilingual DOM: findNativeCodeHeader & enhancer match English and Chinese copy/container labels', () => {
  const doc = createMockDocument([]);

  // 1. English Artifact + Copy code
  const enArt = buildCodeBlockWithHeader(doc, {
    containerAttrs: { 'aria-label': 'Artifact' },
    headerBtnAria: 'Copy code',
    longCode: true
  });
  assert.equal(findNativeCodeHeader(enArt.pre), enArt.header);

  // 2. Chinese 产物 + 复制代码
  const zhArt = buildCodeBlockWithHeader(doc, {
    containerAttrs: { 'aria-label': '产物' },
    headerBtnAria: '复制代码',
    longCode: true
  });
  assert.equal(findNativeCodeHeader(zhArt.pre), zhArt.header);

  // 3. Chinese 文件查看器 + structural side-panel scope
  const zhViewer = buildCodeBlockWithHeader(doc, {
    containerAttrs: { 'aria-label': '文件查看器', 'data-side-panel-focus-scope': 'true' },
    headerBtnAria: '复制',
    longCode: true
  });
  assert.equal(findNativeCodeHeader(zhViewer.pre), zhViewer.header);

  const enhancer = createCodeBlockEnhancer({
    doc,
    getSettings: () => ({ enableCodeBlockEnhancer: true, collapseLongCodeBlocks: true, codeBlockCollapseThreshold: 10 })
  });
  const tracked = enhancer.getTrackedBlocks();
  assert.equal(tracked.length, 3);
  enhancer.dispose();
});

test('v2.42.0 bilingual DOM negative: unrelated buttons and non-header siblings are not treated as native code headers', () => {
  const doc = createMockDocument([]);
  const container = doc.createElement('div');
  container.setAttribute('aria-label', '产物');

  const unrelated1 = doc.createElement('span');
  unrelated1.textContent = 'a'.repeat(80);
  const unrelated2 = doc.createElement('span');
  unrelated2.textContent = 'b';
  const unrelated3 = doc.createElement('span');
  unrelated3.textContent = 'c';
  const prev = doc.createElement('div');
  prev.textContent = 'x'.repeat(80);
  const delBtn = doc.createElement('button');
  delBtn.setAttribute('aria-label', '删除');
  prev.appendChild(delBtn);

  const pre = doc.createElement('pre');
  const code = doc.createElement('code');
  code.textContent = 'const a = 1;';
  pre.appendChild(code);

  container.appendChild(unrelated1);
  container.appendChild(unrelated2);
  container.appendChild(unrelated3);
  container.appendChild(prev);
  container.appendChild(pre);
  doc.body.appendChild(container);

  assert.equal(findNativeCodeHeader(pre), null);
});
