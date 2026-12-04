'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const HOST_ROOT = process.env.AGY_DADDY_HOST_DIR
  ? path.resolve(process.env.AGY_DADDY_HOST_DIR)
  : path.resolve(PLUGIN_ROOT, '..', 'agy-daddy-host');

const { createMockHostHarness } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
const { createRedactor } = require(path.join(HOST_ROOT, 'sdk'));
const {
  scanDraftForSecrets,
  normalizeWhitelist,
  computeLineCol
} = require('../src/secret-guard');

const FAKE_OPENAI_KEY = 'sk-proj-abcdefghijklmnopqrstuvwxyz0123456789ABCDEF';
const FAKE_GITHUB_TOKEN = 'ghp_1234567890abcdefghijklmnopqrstuvwxyzABCD';

function makeEvent(type, props = {}) {
  return {
    type,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() {},
    stopImmediatePropagation() {},
    ...props
  };
}

test('secret-guard unit: detects secrets via host redactor, never echoes raw secret, supports whitelist', () => {
  const redactor = createRedactor();

  const clean = scanDraftForSecrets('Please refactor src/renderer.js and run npm test.', redactor);
  assert.equal(clean.hasSecrets, false);
  assert.deepEqual(clean.matches, []);

  const draft = `Line 1\nUse key ${FAKE_OPENAI_KEY} and ${FAKE_GITHUB_TOKEN}`;
  const res = scanDraftForSecrets(draft, redactor);
  assert.equal(res.hasSecrets, true);
  assert.equal(res.matches.length, 2);
  assert.equal(res.matches[0].line, 2);
  assert.equal(res.matches[0].col, 9);
  assert.ok(!res.matches[0].matchPreview.includes(FAKE_OPENAI_KEY));
  assert.ok(!res.maskedText.includes(FAKE_OPENAI_KEY));
  assert.ok(!res.maskedText.includes(FAKE_GITHUB_TOKEN));

  // Whitelist by ruleId: skip openai_api_key, still catch github_token
  const partialWl = scanDraftForSecrets(draft, redactor, {
    whitelist: ['openai_api_key']
  });
  assert.equal(partialWl.hasSecrets, true);
  assert.equal(partialWl.matches.length, 1);
  assert.equal(partialWl.matches[0].ruleId, 'github_token');
  assert.equal(partialWl.whitelistedCount, 1);
  assert.ok(partialWl.maskedText.includes(FAKE_OPENAI_KEY));
  assert.ok(!partialWl.maskedText.includes(FAKE_GITHUB_TOKEN));

  // Whitelist by literal substring
  const literalWl = scanDraftForSecrets(`token=${FAKE_OPENAI_KEY}`, redactor, {
    whitelist: [FAKE_OPENAI_KEY.slice(0, 14)]
  });
  assert.equal(literalWl.hasSecrets, false);
  assert.equal(literalWl.whitelistedCount, 1);

  assert.deepEqual(normalizeWhitelist('a, b\n c ,a'), ['a', 'b', 'c']);
  assert.deepEqual(computeLineCol('abc\ndef', 5), { line: 2, col: 2 });
});

test('secret-guard renderer: intercepts send with fake API key, supports redact-and-send, redact-only, send-anyway, cancel', async () => {
  const harness = createMockHostHarness();
  try {
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    const doc = harness.mockDoc;
    const editor = doc.querySelector('[contenteditable="true"]') || harness.rendererHost.anchors.query('composer.editor');
    const sendBtn = doc.querySelector('[data-testid="input-send-button"], [data-testid="send-button"]') || harness.rendererHost.anchors.query('composer.sendButton');
    assert.ok(editor, 'composer editor anchor should exist');
    assert.ok(sendBtn, 'composer sendButton anchor should exist');

    let sendCount = 0;
    let lastSentText = '';
    sendBtn.addEventListener('click', (e) => {
      if (e?.defaultPrevented) return;
      sendCount += 1;
      lastSentText = editor.textContent;
    });

    // 1. Normal text without secrets -> no dialog, immediate send
    editor.textContent = 'Hello world, no secrets here';
    const normalClick = makeEvent('click', { target: sendBtn });
    doc.dispatchEvent(normalClick);
    assert.equal(normalClick.defaultPrevented, false);
    assert.equal(doc.getElementById('agy-secret-guard-backdrop'), null);

    // 2. Fake API key -> blocked + dialog shown without raw secret
    editor.textContent = `Check this key: ${FAKE_OPENAI_KEY}`;
    const blockedClick = makeEvent('click', { target: sendBtn });
    doc.dispatchEvent(blockedClick);
    assert.equal(blockedClick.defaultPrevented, true);

    const backdrop = doc.getElementById('agy-secret-guard-backdrop');
    assert.ok(backdrop, 'secret guard modal should be rendered');
    assert.ok(backdrop.textContent.includes('openai_api_key'));
    assert.ok(!backdrop.textContent.includes(FAKE_OPENAI_KEY), 'modal must never echo raw secret');

    // 3. Cancel closes modal and keeps original text
    const cancelBtn = backdrop.querySelector('[data-secret-action="cancel"]');
    cancelBtn.click();
    assert.equal(doc.getElementById('agy-secret-guard-backdrop'), null);
    assert.equal(editor.textContent, `Check this key: ${FAKE_OPENAI_KEY}`);
    assert.equal(sendCount, 0);

    // 4. Trigger via Enter keydown -> Redact Only replaces editor text without sending
    const enterEv = makeEvent('keydown', {
      key: 'Enter',
      shiftKey: false,
      altKey: false,
      target: editor
    });
    doc.dispatchEvent(enterEv);
    assert.equal(enterEv.defaultPrevented, true);
    const backdrop2 = doc.getElementById('agy-secret-guard-backdrop');
    assert.ok(backdrop2);
    backdrop2.querySelector('[data-secret-action="redact-only"]').click();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(doc.getElementById('agy-secret-guard-backdrop'), null);
    assert.ok(!editor.textContent.includes(FAKE_OPENAI_KEY), 'editor text should be redacted');
    assert.equal(sendCount, 0);

    // 5. Redact & Send replaces text and submits
    editor.textContent = `Deploy with ${FAKE_OPENAI_KEY}`;
    const blockedClick2 = makeEvent('click', { target: sendBtn });
    doc.dispatchEvent(blockedClick2);
    assert.equal(blockedClick2.defaultPrevented, true);
    const backdrop3 = doc.getElementById('agy-secret-guard-backdrop');
    backdrop3.querySelector('[data-secret-action="redact-and-send"]').click();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(sendCount, 1);
    assert.ok(!lastSentText.includes(FAKE_OPENAI_KEY), 'sent text must be masked');

    // 6. Send Anyway bypasses once
    editor.textContent = `Raw send ${FAKE_OPENAI_KEY}`;
    const blockedClick3 = makeEvent('click', { target: sendBtn });
    doc.dispatchEvent(blockedClick3);
    assert.equal(blockedClick3.defaultPrevented, true);
    const backdrop4 = doc.getElementById('agy-secret-guard-backdrop');
    backdrop4.querySelector('[data-secret-action="send-anyway"]').click();
    assert.equal(sendCount, 2);
    assert.equal(lastSentText, `Raw send ${FAKE_OPENAI_KEY}`);
  } finally {
    await harness.cleanup();
  }
});

test('secret-guard renderer: respects secretGuardEnabled=false, auto-redact mode, and whitelist', async () => {
  const harness = createMockHostHarness();
  try {
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    const doc = harness.mockDoc;
    const editor = doc.querySelector('[contenteditable="true"]') || harness.rendererHost.anchors.query('composer.editor');
    const sendBtn = doc.querySelector('[data-testid="input-send-button"], [data-testid="send-button"]') || harness.rendererHost.anchors.query('composer.sendButton');
    let composerSvc = null;
    await harness.rendererHost.mountPlugin('test.secret-guard', {
      mount(ctx) { composerSvc = ctx.services.get('composer'); }
    });

    let sendCount = 0;
    let lastSentText = '';
    sendBtn.addEventListener('click', (e) => {
      if (e?.defaultPrevented) return;
      sendCount += 1;
      lastSentText = editor.textContent;
    });

    // 1. Disabled -> never intercepts
    await composerSvc.updateSettings({ secretGuardEnabled: false });
    editor.textContent = `Key ${FAKE_OPENAI_KEY}`;
    const clickDisabled = makeEvent('click', { target: sendBtn });
    doc.dispatchEvent(clickDisabled);
    assert.equal(clickDisabled.defaultPrevented, false);
    assert.equal(doc.getElementById('agy-secret-guard-backdrop'), null);

    // 2. Re-enable with whitelist -> skips whitelisted rule
    await composerSvc.updateSettings({
      secretGuardEnabled: true,
      secretGuardWhitelist: ['openai_api_key']
    });
    const clickWhitelisted = makeEvent('click', { target: sendBtn });
    doc.dispatchEvent(clickWhitelisted);
    assert.equal(clickWhitelisted.defaultPrevented, false);

    // 3. Auto-redact mode -> redacts and sends without modal
    await composerSvc.updateSettings({
      secretGuardEnabled: true,
      secretGuardAction: 'auto-redact',
      secretGuardWhitelist: []
    });
    editor.textContent = `Auto ${FAKE_OPENAI_KEY}`;
    const clickAuto = makeEvent('click', { target: sendBtn });
    doc.dispatchEvent(clickAuto);
    assert.equal(clickAuto.defaultPrevented, true);
    assert.equal(doc.getElementById('agy-secret-guard-backdrop'), null);
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(sendCount, 1);
    assert.ok(!lastSentText.includes(FAKE_OPENAI_KEY));
  } finally {
    await harness.cleanup();
  }
});

test('secret-guard regression: already partially-masked KEY=/URL/Bearer values do not re-trigger on second send, while long secrets containing *** still trigger', async () => {
  const redactor = createRedactor();
  const samples = [
    `OPENAI_API_KEY=${FAKE_OPENAI_KEY}`,
    'https://admin:supersecretpass@db.example.com',
    'https://api.example.com/v1?token=supersecret123456',
    'Authorization: Bearer mySuperSecretToken12345',
    'SECRET_TOKEN=mySuperSecretValue12345'
  ];

  for (const sample of samples) {
    const first = scanDraftForSecrets(sample, redactor);
    assert.equal(first.hasSecrets, true, `expected first scan to detect secret in: ${sample}`);
    const second = scanDraftForSecrets(first.maskedText, redactor);
    assert.equal(second.hasSecrets, false, `expected masked text not to re-trigger: ${first.maskedText}`);
  }

  // A real long secret that happens to contain *** must NOT be exempted
  const longWithStars = 'SECRET_TOKEN=mySuperSecret***Value1234567890abcdef';
  const longRes = scanDraftForSecrets(longWithStars, redactor);
  assert.equal(longRes.hasSecrets, true);

  // Full renderer flow: KEY=fakeKey -> Redact Only -> edit -> Send passes cleanly
  const harness = createMockHostHarness();
  try {
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    const doc = harness.mockDoc;
    const editor = doc.querySelector('[contenteditable="true"]') || harness.rendererHost.anchors.query('composer.editor');
    const sendBtn = doc.querySelector('[data-testid="input-send-button"], [data-testid="send-button"]') || harness.rendererHost.anchors.query('composer.sendButton');

    let sentPayload = '';
    sendBtn.addEventListener('click', (e) => {
      if (e?.defaultPrevented) return;
      sentPayload = editor.textContent;
    });

    editor.textContent = `Check OPENAI_API_KEY=${FAKE_OPENAI_KEY}`;
    const firstClick = makeEvent('click', { target: sendBtn });
    doc.dispatchEvent(firstClick);
    assert.equal(firstClick.defaultPrevented, true);

    const backdrop = doc.getElementById('agy-secret-guard-backdrop');
    assert.ok(backdrop);
    backdrop.querySelector('[data-secret-action="redact-only"]').click();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(doc.getElementById('agy-secret-guard-backdrop'), null);
    assert.ok(!editor.textContent.includes(FAKE_OPENAI_KEY));

    // User edits and clicks Send -> must NOT be blocked again
    editor.textContent = `${editor.textContent} (edited)`;
    const secondClick = makeEvent('click', { target: sendBtn });
    doc.dispatchEvent(secondClick);
    assert.equal(secondClick.defaultPrevented, false);
    assert.equal(doc.getElementById('agy-secret-guard-backdrop'), null);
    sendBtn.click();
    assert.ok(sentPayload.includes('(edited)'));
    assert.ok(!sentPayload.includes(FAKE_OPENAI_KEY));
  } finally {
    await harness.cleanup();
  }
});
