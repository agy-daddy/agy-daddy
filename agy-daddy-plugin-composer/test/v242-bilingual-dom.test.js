'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createMockHostHarness, createMockDocument } = require('../../agy-daddy-host/sdk/mock-harness');
const { loadAnchorsRegistry } = require('../../agy-daddy-host/src/core/anchors');

const PLUGIN_ROOT = path.resolve(__dirname, '..');

// Stub composer.sendButton so the send click can only be recognized through
// the plugin's localized SEND_BUTTON_SELECTOR branch (no anchor short-circuit).
function anchorsWithoutComposerSendButton() {
  const base = loadAnchorsRegistry();
  const def = base.anchors['composer.sendButton'] || { versions: [] };
  return {
    ...base,
    anchors: {
      ...base.anchors,
      'composer.sendButton': {
        ...def,
        versions: (def.versions || []).map((v) => ({ ...v, selectors: ['[data-agy-test="never-match-send-anchor"]'] }))
      }
    }
  };
}

async function testComposerBilingualMount(localeCase) {
  const doc = createMockDocument();
  const root = doc.querySelector('[data-testid="agent-input-box"]') || doc.body;
  const editor = doc.querySelector('[contenteditable="true"]');
  editor.removeAttribute('data-lexical-editor');
  editor.setAttribute('aria-label', localeCase.editorAria);

  const sendBtn = doc.querySelector('[data-testid="input-send-button"]');
  sendBtn.removeAttribute('data-testid');
  sendBtn.removeAttribute('class');
  sendBtn.className = '';
  sendBtn.setAttribute('aria-label', localeCase.sendAria);

  const cancelBtn = doc.createElement('button');
  cancelBtn.setAttribute('aria-label', localeCase.cancelAria);
  const settingsBtn = doc.createElement('button');
  settingsBtn.setAttribute('aria-label', localeCase.settingsAria);
  root.appendChild(cancelBtn);
  root.appendChild(settingsBtn);

  const harness = createMockHostHarness({
    document: doc,
    anchorsRegistry: anchorsWithoutComposerSendButton(),
    antigravityVersion: '2.42.0'
  });
  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    await new Promise((r) => setTimeout(r, 40));

    const optWrap = doc.querySelector('#agy-prompt-opt-wrap');
    assert.ok(optWrap, `Prompt optimizer should mount in ${localeCase.lang} mode`);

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

    // Negative: clicking Cancel or Settings must NOT record a sent message
    editor.textContent = 'cancel draft';
    doc.dispatchEvent({ type: 'click', target: cancelBtn });
    editor.textContent = '';
    await new Promise((r) => setTimeout(r, 20));

    editor.textContent = 'settings draft';
    doc.dispatchEvent({ type: 'click', target: settingsBtn });
    editor.textContent = '';
    await new Promise((r) => setTimeout(r, 20));

    const negEv = makeUpEv();
    doc.dispatchEvent(negEv);
    assert.equal(editor.textContent, '', `${localeCase.lang}: Cancel/Settings buttons must not trigger send recall`);
    assert.equal(negEv.defaultPrevented, false);

    // Positive: clicking the localized Send button records the message and ArrowUp recalls it
    editor.textContent = 'sent message';
    doc.dispatchEvent({ type: 'click', target: sendBtn });
    editor.textContent = '';
    await new Promise((r) => setTimeout(r, 30));

    const posEv = makeUpEv();
    doc.dispatchEvent(posEv);
    assert.equal(editor.textContent, 'sent message', `${localeCase.lang}: localized Send aria-label must be recognized`);
    assert.equal(posEv.defaultPrevented, true);
  } finally {
    await harness.cleanup();
  }
}

test('v2.42.0 bilingual DOM: composer recognizes official localized Message input & Send aria-labels without Send anchor/testid', async () => {
  const cases = [
    { lang: 'en', editorAria: 'Message input', sendAria: 'Send message', cancelAria: 'Cancel', settingsAria: 'Open Settings' },
    { lang: 'zh-CN', editorAria: '消息输入框', sendAria: '发送消息', cancelAria: '取消', settingsAria: '打开设置' },
    { lang: 'zh-TW', editorAria: '訊息輸入框', sendAria: '傳送訊息', cancelAria: '取消', settingsAria: '開啟設定' },
    { lang: 'ja', editorAria: 'メッセージ入力欄', sendAria: 'メッセージを送信', cancelAria: 'キャンセル', settingsAria: '設定を開く' },
    { lang: 'ko', editorAria: '메시지 입력란', sendAria: '메시지 전송', cancelAria: '취소', settingsAria: '설정 열기' },
    { lang: 'es', editorAria: 'Entrada de mensaje', sendAria: 'Enviar mensaje', cancelAria: 'Cancelar', settingsAria: 'Abrir ajustes' },
    { lang: 'fr', editorAria: 'Saisie de message', sendAria: 'Envoyer le message', cancelAria: 'Annuler', settingsAria: 'Ouvrir les paramètres' },
    { lang: 'de', editorAria: 'Nachrichteneingabe', sendAria: 'Nachricht senden', cancelAria: 'Abbrechen', settingsAria: 'Einstellungen öffnen' },
    { lang: 'it', editorAria: 'Input del messaggio', sendAria: 'Invia messaggio', cancelAria: 'Annulla', settingsAria: 'Apri impostazioni' },
    { lang: 'ru', editorAria: 'Поле ввода сообщения', sendAria: 'Отправить сообщение', cancelAria: 'Отмена', settingsAria: 'Открыть настройки' }
  ];
  for (const c of cases) {
    await testComposerBilingualMount(c);
  }
});
