'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHostRuntime } = require('../src/renderer/host-runtime');
const { createMockDocument } = require('../sdk/mock-harness');
const { loadAnchorsRegistry, buildResolvedAnchorsMap } = require('../src/core/anchors');
const zhCnManifest = require('../../agy-daddy-plugin-zh-cn/agy-plugin.json');
const zhCnSettingsSchema = require('../../agy-daddy-plugin-zh-cn/settings.schema.json');

test('active native locale hides duplicate plugin language controls and restores them on fallback', async () => {
  const document = createMockDocument([]);
  const win = {
    location: { href: 'http://127.0.0.1/' },
    __AGY_NATIVE_I18N_BOOT__: { enabled: true, gateRead: true, shimInstalled: true, catalogState: 'loaded' },
    chrome: { i18n: { getUILanguage: () => 'en', getMessage: () => 'Settings' } }
  };
  const host = createHostRuntime({
    document,
    window: win,
    locale: 'en',
    antigravityVersion: '2.42.0',
    anchorsRegistry: buildResolvedAnchorsMap(loadAnchorsRegistry(), '2.42.0'),
    pluginMeta: {
      'agy-daddy.zh-cn': {
        id: 'agy-daddy.zh-cn',
        displayName: 'Client Localization',
        trustLevel: 'T0',
        settingsSchema: zhCnSettingsSchema,
        settingsValues: { lang: 'zh' },
        commands: zhCnManifest.contributes.commands
      }
    }
  });
  try {
    await host.openSettings({ tab: 'plugins', pluginId: 'agy-daddy.zh-cn' });
    const mount = document.querySelector('#agy-native-settings-mount');
    const shadow = mount?.shadowRoot || document.getElementById('agy-daddy-host')?.shadowRoot;
    assert.ok(shadow);
    assert.equal(shadow.querySelector('[data-setting-key="lang"]'), null);
    assert.equal(shadow.querySelector('[data-setting-key="overrideNativeI18n"]'), null);
    assert.equal(shadow.querySelector('[data-schema-action="toggle-lang"]'), null);
    assert.ok(shadow.querySelector('[data-setting-key="brandTitle"]'));
    await host.updateHostSettings({ enableNativeI18n: false });
    assert.ok(shadow.querySelector('[data-setting-key="lang"]'));
    assert.equal(shadow.querySelector('[data-setting-key="overrideNativeI18n"]'), null);
    assert.ok(shadow.querySelector('[data-schema-action="toggle-lang"]'));
  } finally {
    await host.dispose();
  }
});
