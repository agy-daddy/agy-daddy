'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMockDocument } = require('../../agy-daddy-host/sdk/mock-harness');
const { findNativeCodeHeader, createCodeBlockEnhancer } = require('../src/code-block-enhancer');

// Header text longer than 64 chars keeps `compactHeader` false, so
// findNativeCodeHeader can only succeed through NATIVE_COPY_BUTTON_SELECTOR.
const LONG_HEADER_TEXT = 'function renderExpandedArtifactHeaderForBilingualCodeBlocks(locale) { return locale; }';

function buildCodeBlockWithHeader(doc, {
  containerAttrs = {},
  headerAttrs = {},
  buttonAttrs = null,
  headerText = LONG_HEADER_TEXT,
  longCode = false
} = {}) {
  const container = doc.createElement('div');
  for (const [k, v] of Object.entries(containerAttrs)) {
    container.setAttribute(k, v);
  }
  const header = doc.createElement('div');
  for (const [k, v] of Object.entries(headerAttrs)) {
    header.setAttribute(k, v);
  }
  const titleEl = doc.createElement('span');
  titleEl.textContent = headerText;
  header.appendChild(titleEl);
  if (buttonAttrs) {
    const btn = doc.createElement('button');
    for (const [k, v] of Object.entries(buttonAttrs)) {
      btn.setAttribute(k, v);
    }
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

test('v2.42.0 bilingual DOM: findNativeCodeHeader matches official copy labels and structural copy testid without compactHeader fallback', () => {
  const doc = createMockDocument([]);

  // 1. English Artifact + Copy code
  const enArt = buildCodeBlockWithHeader(doc, {
    containerAttrs: { 'aria-label': 'Artifact' },
    buttonAttrs: { 'aria-label': 'Copy code' },
    longCode: true
  });
  assert.equal(findNativeCodeHeader(enArt.pre), enArt.header);

  // 2. Official zh-CN 产物 + 复制代码
  const zhArt = buildCodeBlockWithHeader(doc, {
    containerAttrs: { 'aria-label': '产物' },
    buttonAttrs: { 'aria-label': '复制代码' },
    longCode: true
  });
  assert.equal(findNativeCodeHeader(zhArt.pre), zhArt.header);

  // 3. Official zh-TW 成果 + 複製程式碼
  const zhTwArt = buildCodeBlockWithHeader(doc, {
    containerAttrs: { 'aria-label': '成果' },
    buttonAttrs: { 'aria-label': '複製程式碼' },
    longCode: true
  });
  assert.equal(findNativeCodeHeader(zhTwArt.pre), zhTwArt.header);

  // 4. Plugin zh-CN dictionary fallback 复制
  const zhViewer = buildCodeBlockWithHeader(doc, {
    containerAttrs: { 'aria-label': '文件查看器', 'data-side-panel-focus-scope': 'true' },
    buttonAttrs: { 'aria-label': '复制' },
    longCode: true
  });
  assert.equal(findNativeCodeHeader(zhViewer.pre), zhViewer.header);

  // 5. Structural data-testid copy button (no localized aria-label)
  const structural = buildCodeBlockWithHeader(doc, {
    containerAttrs: { 'data-testid': 'file-viewer-pane' },
    buttonAttrs: { 'data-testid': 'copy-code-button' },
    longCode: true
  });
  assert.equal(findNativeCodeHeader(structural.pre), structural.header);
});

test('v2.42.0 bilingual DOM: enhancer selects containers by structural selector and official localized labels', () => {
  const doc = createMockDocument([]);
  const structural = buildCodeBlockWithHeader(doc, {
    containerAttrs: { 'data-testid': 'file-viewer-pane' },
    buttonAttrs: { 'aria-label': 'Copy code' }
  });
  const zhViewer = buildCodeBlockWithHeader(doc, {
    containerAttrs: { 'aria-label': '文件查看器' },
    buttonAttrs: { 'aria-label': '复制代码' }
  });
  const zhArtifactViewer = buildCodeBlockWithHeader(doc, {
    containerAttrs: { 'aria-label': '产物查看器' },
    buttonAttrs: { 'aria-label': '复制' }
  });
  // Unrelated container must never be picked up even when it contains a <pre>.
  buildCodeBlockWithHeader(doc, {
    containerAttrs: { 'aria-label': '删除' },
    buttonAttrs: { 'aria-label': '删除' }
  });

  const enhancer = createCodeBlockEnhancer({
    doc,
    getSettings: () => ({ enableCodeBlockEnhancer: true, collapseLongCodeBlocks: true, codeBlockCollapseThreshold: 10 })
  });
  const tracked = enhancer.getTrackedBlocks();
  const trackedPreEls = new Set(tracked.map((rec) => rec.preEl));
  assert.equal(tracked.length, 3);
  assert.ok(trackedPreEls.has(structural.pre));
  assert.ok(trackedPreEls.has(zhViewer.pre));
  assert.ok(trackedPreEls.has(zhArtifactViewer.pre));
  enhancer.dispose();
});

test('v2.42.0 bilingual DOM negative: unrelated delete/rename buttons are not treated as native code headers', () => {
  const doc = createMockDocument([]);
  const deleteCase = buildCodeBlockWithHeader(doc, {
    containerAttrs: { 'aria-label': '产物' },
    buttonAttrs: { 'aria-label': '删除' },
    longCode: true
  });
  const renameCase = buildCodeBlockWithHeader(doc, {
    containerAttrs: { 'aria-label': '产物' },
    buttonAttrs: { 'aria-label': '重命名' },
    longCode: true
  });
  const noButtonCase = buildCodeBlockWithHeader(doc, {
    containerAttrs: { 'aria-label': '产物' },
    longCode: true
  });

  assert.equal(findNativeCodeHeader(deleteCase.pre) === null, true, 'Delete button must not count as native copy header');
  assert.equal(findNativeCodeHeader(renameCase.pre) === null, true, 'Rename button must not count as native copy header');
  assert.equal(findNativeCodeHeader(noButtonCase.pre) === null, true, 'Header without copy button must not match via compactHeader');
});
