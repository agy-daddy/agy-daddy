'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createMockHostHarness, createMockDocument } = require('../../agy-daddy-host/sdk/mock-harness');

const PLUGIN_ROOT = path.resolve(__dirname, '..');

async function testComposerBilingualMount(localeMode) {
  const doc = createMockDocument();
  const root = doc.querySelector('[data-testid="agent-input-box"]') || doc.body;
  const editor = doc.querySelector('[contenteditable="true"]');
  editor.removeAttribute('data-lexical-editor');
  editor.setAttribute('aria-label', localeMode === 'zh' ? '消息输入' : 'Message input');

  const sendBtn = doc.querySelector('[data-testid="input-send-button"]');
  sendBtn.removeAttribute('data-testid');
  sendBtn.setAttribute('aria-label', localeMode === 'zh' ? '发送消息' : 'Send message');

  const cancelBtn = doc.createElement('button');
  cancelBtn.setAttribute('aria-label', localeMode === 'zh' ? '取消' : 'Cancel');
  const otherBtn = doc.createElement('button');
  otherBtn.setAttribute('aria-label', localeMode === 'zh' ? '打开设置' : 'Open Settings');
  root.appendChild(cancelBtn);
  root.appendChild(otherBtn);

  const harness = createMockHostHarness({ document: doc });
  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    await new Promise((r) => setTimeout(r, 40));

    const optWrap = doc.querySelector('#agy-prompt-opt-wrap');
    assert.ok(optWrap, `Prompt optimizer should mount in ${localeMode} mode`);

    const makeUpEv = () => {
      let prevented = false;
      return {
        type: 'keydown',
        key: 'ArrowUp',
        target: editor,
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        isComposing: false,
        keyCode: 38,
        which: 38,
        preventDefault() { prevented = true; },
        stopPropagation() {},
        get defaultPrevented() { return prevented; }
      };
    };

    // Negative: clicking Cancel or Open Settings must NOT record sent message
    editor.textContent = 'cancel draft';
    doc.dispatchEvent({ type: 'click', target: cancelBtn });
    editor.textContent = '';
    await new Promise((r) => setTimeout(r, 20));

    editor.textContent = 'other draft';
    doc.dispatchEvent({ type: 'click', target: otherBtn });
    editor.textContent = '';
    await new Promise((r) => setTimeout(r, 20));

    const negEv = makeUpEv();
    doc.dispatchEvent(negEv);
    assert.equal(editor.textContent, '', 'Cancel/Settings buttons must not trigger send-button recall');
    assert.equal(negEv.defaultPrevented, false);

    // Positive: clicking Send button records sent message and ArrowUp recalls it
    editor.textContent = 'sent message';
    doc.dispatchEvent({ type: 'click', target: sendBtn });
    editor.textContent = '';
    await new Promise((r) => setTimeout(r, 30));

    const posEv = makeUpEv();
    doc.dispatchEvent(posEv);
    assert.equal(editor.textContent, 'sent message');
    assert.equal(posEv.defaultPrevented, true);
  } finally {
    await harness.cleanup();
  }
}

test('v2.42.0 bilingual DOM: composer detects Message input & Send message in English and Chinese without matching Cancel/Settings', async () => {
  await testComposerBilingualMount('en');
  await testComposerBilingualMount('zh');
});
