'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { AgyDaddyDaemon } = require('../src/core/daemon');

test('daemon accepts validated native locale updates and rejects stale or untrusted writes', async () => {
  const daemon = new AgyDaddyDaemon({ skipInject: true });
  daemon.registerDefaultHostRoutes();
  try {
    daemon.bus.setState('agy-daddy.zh-cn', 'state:host.locale@1', { locale: 'zh-CN', source: 'fallback-full' });
    const valid = await daemon.bridge.invokeHostRoute('/host/native-i18n/state', {
      locale: { locale: 'en', source: 'native-i18n', catalogAvailable: true, catalogState: 'loaded' }
    });
    assert.equal(valid.ok, true);
    assert.equal(daemon.bus.getState('state:host.locale@1').value.locale, 'en');
    const stale = await daemon.bridge.invokeHostRoute('/host/native-i18n/state', {
      locale: null,
      previousLocale: { locale: 'zh-CN', source: 'native-i18n' }
    });
    assert.equal(stale.skipped, 'locale-owned-by-plugin');
    assert.equal(daemon.bus.getState('state:host.locale@1').value.locale, 'en');
    const invalid = await daemon.bridge.invokeHostRoute('/host/native-i18n/state', {
      locale: { locale: 'zz', source: 'native-i18n' }
    });
    assert.equal(invalid.ok, false);
    await assert.rejects(
      daemon.bridge.invokeHostRoute('/host/native-i18n/state', {
        locale: { locale: 'en', source: 'native-i18n' }
      }, { via: 'host.control', pluginId: 'third-party.locale-writer', trustLevel: 'T2' }),
      /PERMISSION_DENIED/
    );
  } finally {
    await daemon.stop();
  }
});

test('native locale ownership keeps renderer writes authoritative over legacy plugin writes', async () => {
  const daemon = new AgyDaddyDaemon({ skipInject: true });
  daemon.registerDefaultHostRoutes();
  try {
    await daemon.bridge.invokeHostRoute('/host/native-i18n/state', {
      locale: { locale: 'ja', source: 'native-i18n', catalogAvailable: true, catalogState: 'loaded' }
    });
    const rejected = daemon.bus.setState('agy-daddy.zh-cn', 'state:host.locale@1', { locale: 'zh-CN', source: 'fallback-full' });
    assert.equal(rejected.value.locale, 'ja');
    assert.equal(daemon.bus.getState('state:host.locale@1').value.locale, 'ja');
    await daemon.bridge.invokeHostRoute('/host/native-i18n/state', {
      locale: null,
      previousLocale: { locale: 'ja', source: 'native-i18n' }
    });
    daemon.bus.setState('agy-daddy.zh-cn', 'state:host.locale@1', { locale: 'zh-CN', source: 'fallback-full' });
    assert.equal(daemon.bus.getState('state:host.locale@1').value.locale, 'zh-CN');
  } finally {
    await daemon.stop();
  }
});
