'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMockHostHarness, createMockDocument } = require('../../agy-daddy-host/sdk/mock-harness');
const {
  HIDE_ARCHIVE_ATTR,
  HIDE_PIN_ATTR,
  CONVERSATION_ACTIONS_HOST_CSS,
  NATIVE_ARCHIVE_PREDICATES,
  NATIVE_PIN_PREDICATES,
  createConversationActionVisibilityController
} = require('../src/conversation-actions');
const { findNativeSettingsButtonElement } = require('../src/renderer');

test('v2.42.0 bilingual DOM: conversation-actions CSS selectors cover English & Chinese archive/pin without matching menuitems or delete', () => {
  assert.match(CONVERSATION_ACTIONS_HOST_CSS, /aria-label\*="archive" i/i);
  assert.match(CONVERSATION_ACTIONS_HOST_CSS, /aria-label\*="归档"/);
  assert.match(CONVERSATION_ACTIONS_HOST_CSS, /aria-label\*="pin" i/i);
  assert.match(CONVERSATION_ACTIONS_HOST_CSS, /aria-label\*="置顶"/);
  assert.match(CONVERSATION_ACTIONS_HOST_CSS, /aria-label\*="封存"/);
  assert.match(CONVERSATION_ACTIONS_HOST_CSS, /aria-label\*="釘選"/);
  assert.ok(NATIVE_ARCHIVE_PREDICATES.some((s) => s.includes('取消归档')));
  assert.ok(NATIVE_PIN_PREDICATES.some((s) => s.includes('取消置顶')));
  assert.match(CONVERSATION_ACTIONS_HOST_CSS, /:not\(\[role="menuitem"\]\)/);
  assert.equal(/delete|删除/i.test(CONVERSATION_ACTIONS_HOST_CSS), false);

  const harness = createMockHostHarness();
  const ctrl = createConversationActionVisibilityController({ doc: harness.mockDoc });
  ctrl.sync({ showArchive: false, showPin: false });
  assert.equal(harness.mockDoc.documentElement.getAttribute(HIDE_ARCHIVE_ATTR), '1');
  assert.equal(harness.mockDoc.documentElement.getAttribute(HIDE_PIN_ATTR), '1');
  ctrl.dispose();
  assert.equal(harness.mockDoc.documentElement.getAttribute(HIDE_ARCHIVE_ATTR), null);
});

function predicateMatchesAttributes(predicate, attrs) {
  const attrRe = /\[([a-zA-Z0-9_-]+)\*="([^"]*)"(?:\s+i)?\]/g;
  const evaluatePart = (part) => {
    const conditions = Array.from(part.matchAll(attrRe));
    if (conditions.length === 0) return false;
    return conditions.every((match) => {
      const actual = attrs[match[1]];
      if (actual == null) return false;
      const caseInsensitive = /\s+i\]$/.test(match[0]);
      return caseInsensitive
        ? actual.toLowerCase().includes(match[2].toLowerCase())
        : actual.includes(match[2]);
    });
  };
  const negatedParts = [];
  const positivePart = predicate.replace(/:not\(([^()]*)\)/g, (_full, inner) => {
    negatedParts.push(inner);
    return '';
  });
  if (!evaluatePart(positivePart)) return false;
  return negatedParts.every((part) => !evaluatePart(part));
}

test('v2.42.0 bilingual DOM: official Archive/Unarchive/Pin/Unpin labels match exactly without unarchive/unpin false positives', () => {
  const official = [
    ['en', 'Archive', 'Unarchive', 'Pin', 'Unpin'],
    ['zh-CN', '归档', '取消归档', '固定', '取消固定'],
    ['zh-TW', '封存', '取消封存', '釘選', '取消釘選'],
    ['ja', 'アーカイブ', 'アーカイブを解除', 'ピン留め', 'ピン留め解除'],
    ['ko', '보관처리', '보관 해제', '고정', '고정 해제'],
    ['es', 'Archivar', 'Desarchivar', 'Anclar', 'Desanclar'],
    ['fr', 'Archiver', 'Désarchiver', 'Épingler', 'Détacher'],
    ['de', 'Archivieren', 'Entarchivieren', 'Anheften', 'Loslösen'],
    ['it', 'Archivia', "Rimuovi dall'archivio", 'Fissa', 'Rimuovi fissaggio'],
    ['pt', 'Arquivar', 'Desarquivar', 'Fixar', 'Desafixar'],
    ['ru', 'Архивировать', 'Разархивировать', 'Закрепить', 'Открепить']
  ];
  const attrsFor = (label) => ({ 'aria-label': label, title: label });
  const matchesAny = (predicates, label) => predicates.some((predicate) => predicateMatchesAttributes(predicate, attrsFor(label)));
  for (const [locale, archive, unarchive, pin, unpin] of official) {
    assert.equal(matchesAny(NATIVE_ARCHIVE_PREDICATES, archive), true, `${locale}: archive label must match`);
    assert.equal(matchesAny(NATIVE_ARCHIVE_PREDICATES, unarchive), false, `${locale}: unarchive label must not match archive predicates`);
    assert.equal(matchesAny(NATIVE_PIN_PREDICATES, pin), true, `${locale}: pin label must match`);
    assert.equal(matchesAny(NATIVE_PIN_PREDICATES, unpin), false, `${locale}: unpin label must not match pin predicates`);
  }
});

function buildSidebarFixture({ ariaLabel = '', text = '', withAria = true } = {}) {
  const doc = createMockDocument([]);
  const root = doc.createElement('div');
  root.setAttribute('role', 'navigation');

  const copyBtn = doc.createElement('button');
  copyBtn.setAttribute('aria-label', '复制');
  copyBtn.textContent = '复制';

  const settingsCollectionBtn = doc.createElement('button');
  settingsCollectionBtn.setAttribute('aria-label', '设置收藏');
  settingsCollectionBtn.textContent = '设置收藏';

  const ownHost = doc.createElement('div');
  ownHost.id = 'agy-daddy-host';
  const ownSettingsBtn = doc.createElement('button');
  ownSettingsBtn.setAttribute('data-testid', 'settings-button');
  if (withAria && ariaLabel) ownSettingsBtn.setAttribute('aria-label', ariaLabel);
  ownSettingsBtn.textContent = text || ariaLabel;
  ownHost.appendChild(ownSettingsBtn);

  const nativeSettingsBtn = doc.createElement('button');
  if (withAria && ariaLabel) nativeSettingsBtn.setAttribute('aria-label', ariaLabel);
  nativeSettingsBtn.textContent = text || ariaLabel;

  root.appendChild(copyBtn);
  root.appendChild(settingsCollectionBtn);
  root.appendChild(ownHost);
  root.appendChild(nativeSettingsBtn);
  doc.body.appendChild(root);
  return { doc, root, ownHost, ownSettingsBtn, nativeSettingsBtn, copyBtn, settingsCollectionBtn };
}

test('v2.42.0 bilingual DOM: sidebar returns native Settings button in official localized states and ignores settings-like decoys', () => {
  const cases = [
    { lang: 'en', ariaLabel: 'Open Settings', text: '⚙', withAria: true },
    { lang: 'en-text', ariaLabel: '', text: 'Settings', withAria: false },
    { lang: 'zh-CN', ariaLabel: '打开设置', text: '⚙', withAria: true },
    { lang: 'zh-CN-text', ariaLabel: '', text: '设置', withAria: false },
    { lang: 'zh-TW', ariaLabel: '開啟設定', text: '⚙', withAria: true },
    { lang: 'ja', ariaLabel: '設定を開く', text: '⚙', withAria: true },
    { lang: 'ko', ariaLabel: '설정 열기', text: '⚙', withAria: true },
    { lang: 'es', ariaLabel: 'Abrir ajustes', text: '⚙', withAria: true },
    { lang: 'fr', ariaLabel: 'Ouvrir les paramètres', text: '⚙', withAria: true },
    { lang: 'de', ariaLabel: 'Einstellungen öffnen', text: '⚙', withAria: true },
    { lang: 'it', ariaLabel: 'Apri impostazioni', text: '⚙', withAria: true },
    { lang: 'ru', ariaLabel: 'Открыть настройки', text: '⚙', withAria: true }
  ];

  for (const c of cases) {
    const { doc, root, ownHost, nativeSettingsBtn, copyBtn, settingsCollectionBtn, ownSettingsBtn } = buildSidebarFixture(c);
    const resolved = findNativeSettingsButtonElement({ doc, sidebarRootEl: root, hostContainerEl: ownHost });
    assert.equal(resolved === nativeSettingsBtn, true, `${c.lang}: must return the native Settings button`);
    assert.equal(resolved !== copyBtn, true, `${c.lang}: copy button must not match`);
    assert.equal(resolved !== settingsCollectionBtn, true, `${c.lang}: settings-like decoy must not match`);
    assert.equal(resolved !== ownSettingsBtn, true, `${c.lang}: plugin-owned host button must not match`);
  }
});

test('v2.42.0 bilingual DOM: sidebar Settings resolution only excludes plugin-owned hosts, not the whole sidebar', () => {
  const doc = createMockDocument([]);
  const root = doc.createElement('div');
  root.setAttribute('role', 'navigation');

  const hostContainerEl = doc.createElement('div');
  hostContainerEl.id = 'agy-daddy-host';
  const ownSettingsBtn = doc.createElement('button');
  ownSettingsBtn.setAttribute('data-testid', 'settings-button');
  ownSettingsBtn.setAttribute('aria-label', 'Open Settings');
  ownSettingsBtn.textContent = 'Settings';
  hostContainerEl.appendChild(ownSettingsBtn);
  root.appendChild(hostContainerEl);

  const nativeSettingsBtn = doc.createElement('button');
  nativeSettingsBtn.setAttribute('data-testid', 'settings-button');
  nativeSettingsBtn.textContent = 'Settings';
  root.appendChild(nativeSettingsBtn);
  doc.body.appendChild(root);

  const resolved = findNativeSettingsButtonElement({ doc, sidebarRootEl: root, hostContainerEl });
  assert.equal(resolved === nativeSettingsBtn, true);

  const onlyOwnDoc = createMockDocument([]);
  const onlyOwnRoot = onlyOwnDoc.createElement('div');
  onlyOwnRoot.setAttribute('role', 'navigation');
  const onlyOwnHost = onlyOwnDoc.createElement('div');
  const onlyOwnSettings = onlyOwnDoc.createElement('button');
  onlyOwnSettings.setAttribute('data-testid', 'settings-button');
  onlyOwnSettings.setAttribute('aria-label', '设置');
  onlyOwnSettings.textContent = '设置';
  onlyOwnHost.appendChild(onlyOwnSettings);
  onlyOwnRoot.appendChild(onlyOwnHost);
  onlyOwnDoc.body.appendChild(onlyOwnRoot);
  assert.equal(
    findNativeSettingsButtonElement({ doc: onlyOwnDoc, sidebarRootEl: onlyOwnRoot, hostContainerEl: onlyOwnHost }) === null,
    true
  );
});
