'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMockHostHarness, createMockDocument } = require('../../agy-daddy-host/sdk/mock-harness');
const { launchHeadlessChrome, findChromeBinary, waitFor } = require('../../agy-daddy-host/test/e2e/helpers/chrome-cdp-harness');
const { CdpClient, fetchHttpJsonLoopback } = require('../../agy-daddy-host/src/core/cdp');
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
  assert.equal(NATIVE_ARCHIVE_PREDICATES.some((s) => s.includes('désarchiver" i')), false);
  assert.equal(CONVERSATION_ACTIONS_HOST_CSS.includes('désarchiver" i'), false);
  assert.ok(NATIVE_ARCHIVE_PREDICATES.some((s) => s.includes('Désarchiver') && s.includes('désarchiver') && s.includes('DÉSARCHIVER') && s.includes('desarchiver" i')));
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

function escapeHtmlAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildChromiumActionPredicateFixtureHtml(official) {
  const rows = [];
  for (const [locale, archive, unarchive, pin, unpin] of official) {
    const entries = [
      ['archive-aria', archive, 'aria-label'],
      ['archive-title', archive, 'title'],
      ['unarchive-aria', unarchive, 'aria-label'],
      ['unarchive-title', unarchive, 'title'],
      ['pin-aria', pin, 'aria-label'],
      ['pin-title', pin, 'title'],
      ['unpin-aria', unpin, 'aria-label'],
      ['unpin-title', unpin, 'title']
    ];
    const buttons = entries.map(([kind, label, attr]) => (
      `<button type="button" data-kind="${kind}" ${attr}="${escapeHtmlAttr(label)}"></button>`
    )).join('');
    rows.push(`<div data-testid="conversation-row-sidebar" data-locale="${locale}">${buttons}</div>`);
  }
  return `<!doctype html>
<html ${HIDE_ARCHIVE_ATTR}="1" ${HIDE_PIN_ATTR}="1">
<head><meta charset="utf-8"><style>${CONVERSATION_ACTIONS_HOST_CSS}</style></head>
<body>${rows.join('')}</body>
</html>`;
}

test('v2.42.0 bilingual DOM: real Chromium hides localized Archive/Pin buttons without hiding Unarchive/Unpin in 11 locales', { timeout: 60000 }, async (t) => {
  try {
    findChromeBinary();
  } catch {
    t.skip('Chrome/Chromium binary not available in this environment');
    return;
  }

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
  const html = buildChromiumActionPredicateFixtureHtml(official);
  const dataUrl = 'data:text/html;charset=utf-8,' + encodeURIComponent(html);

  const chrome = await launchHeadlessChrome({ timeoutMs: 30000 });
  try {
    const { targetId } = await chrome.browserWs.send('Target.createTarget', { url: dataUrl });
    const pageTarget = await waitFor(async () => {
      const pages = await fetchHttpJsonLoopback(chrome.port, '/json/list', 1500).catch(() => []);
      return (pages || []).find((entry) => entry.id === targetId && entry.type === 'page' && entry.webSocketDebuggerUrl);
    }, 8000, 50);
    assert.ok(pageTarget?.webSocketDebuggerUrl, 'headless Chromium page target must be discoverable');

    const client = new CdpClient(pageTarget.webSocketDebuggerUrl, { timeoutMs: 8000 });
    await client.connect();
    try {
      const ready = await waitFor(async () => {
        return await client.evaluate(`document.readyState === 'complete' && Boolean(document.querySelector('[data-testid="conversation-row-sidebar"]'))`).catch(() => false);
      }, 8000, 30);
      assert.equal(ready, true, 'Chromium fixture page must finish loading');

      const result = await client.evaluate(`(() => {
        const failures = [];
        let total = 0;
        for (const row of document.querySelectorAll('[data-testid="conversation-row-sidebar"]')) {
          const locale = row.getAttribute('data-locale');
          for (const button of row.querySelectorAll('button')) {
            total += 1;
            const kind = button.getAttribute('data-kind');
            const shouldHide = kind.startsWith('archive-') || kind.startsWith('pin-');
            const hidden = getComputedStyle(button).display === 'none';
            if (hidden !== shouldHide) {
              failures.push({
                locale,
                kind,
                label: button.getAttribute('aria-label') || button.getAttribute('title'),
                hidden,
                shouldHide
              });
            }
          }
        }
        return { total, failures };
      })()`);
      assert.equal(result.total, official.length * 8);
      assert.deepEqual(result.failures, [], `Chromium CSS predicate mismatches: ${JSON.stringify(result.failures)}`);
    } finally {
      client.close();
    }
  } finally {
    await chrome.close();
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

test('v2.42.0 bilingual DOM: real Chromium preserves French Désarchiver / désarchiver / DÉSARCHIVER and hides Archiver / archiver', { timeout: 60000 }, async (t) => {
  try {
    findChromeBinary();
  } catch {
    t.skip('Chrome/Chromium binary not available in this environment');
    return;
  }

  const cases = [
    { kind: 'archive-cap', label: 'Archiver', shouldHide: true },
    { kind: 'archive-low', label: 'archiver', shouldHide: true },
    { kind: 'unarchive-cap', label: 'Désarchiver', shouldHide: false },
    { kind: 'unarchive-low', label: 'désarchiver', shouldHide: false },
    { kind: 'unarchive-allcaps', label: 'DÉSARCHIVER', shouldHide: false }
  ];
  const buttons = [];
  for (const item of cases) {
    for (const attr of ['aria-label', 'title']) {
      buttons.push(`<button type="button" data-kind="${item.kind}-${attr}" data-should-hide="${item.shouldHide ? '1' : '0'}" ${attr}="${escapeHtmlAttr(item.label)}"></button>`);
    }
  }
  const html = `<!doctype html>
<html ${HIDE_ARCHIVE_ATTR}="1" ${HIDE_PIN_ATTR}="1">
<head><meta charset="utf-8"><style>${CONVERSATION_ACTIONS_HOST_CSS}</style></head>
<body><div data-testid="conversation-row-sidebar" data-locale="fr">${buttons.join('')}</div></body>
</html>`;
  const dataUrl = 'data:text/html;charset=utf-8,' + encodeURIComponent(html);

  const chrome = await launchHeadlessChrome({ timeoutMs: 30000 });
  try {
    const { targetId } = await chrome.browserWs.send('Target.createTarget', { url: dataUrl });
    const pageTarget = await waitFor(async () => {
      const pages = await fetchHttpJsonLoopback(chrome.port, '/json/list', 1500).catch(() => []);
      return (pages || []).find((entry) => entry.id === targetId && entry.type === 'page' && entry.webSocketDebuggerUrl);
    }, 8000, 50);
    assert.ok(pageTarget?.webSocketDebuggerUrl, 'headless Chromium page target must be discoverable');

    const client = new CdpClient(pageTarget.webSocketDebuggerUrl, { timeoutMs: 8000 });
    await client.connect();
    try {
      const ready = await waitFor(async () => {
        return await client.evaluate(`document.readyState === 'complete' && Boolean(document.querySelector('[data-testid="conversation-row-sidebar"]'))`).catch(() => false);
      }, 8000, 30);
      assert.equal(ready, true, 'Chromium French fixture page must finish loading');

      const result = await client.evaluate(`(() => {
        const failures = [];
        let total = 0;
        for (const button of document.querySelectorAll('[data-testid="conversation-row-sidebar"] button')) {
          total += 1;
          const shouldHide = button.getAttribute('data-should-hide') === '1';
          const hidden = getComputedStyle(button).display === 'none';
          if (hidden !== shouldHide) {
            failures.push({
              kind: button.getAttribute('data-kind'),
              label: button.getAttribute('aria-label') || button.getAttribute('title'),
              hidden,
              shouldHide
            });
          }
        }
        return { total, failures };
      })()`);
      assert.equal(result.total, cases.length * 2);
      assert.deepEqual(result.failures, [], `Chromium French case-variant mismatches: ${JSON.stringify(result.failures)}`);
    } finally {
      client.close();
    }
  } finally {
    await chrome.close();
  }
});
