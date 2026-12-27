'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseAndValidateProxyUrl } = require('../src/proxy-config');
const { activate, deactivate } = require('../src/node');

const PKG_DIR = path.resolve(__dirname, '..');

test('proxy i18n: locales en/zh-CN have 100% key parity and non-empty values', () => {
  const en = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'locales/en.json'), 'utf8'));
  const zh = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'locales/zh-CN.json'), 'utf8'));
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort());
  for (const k of Object.keys(en)) {
    assert.ok(en[k].trim().length > 0);
    assert.ok(zh[k].trim().length > 0);
  }
});

test('proxy i18n: settings.schema.json has bilingual zh-CN and en labels/descriptions/actions', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'settings.schema.json'), 'utf8'));
  assert.ok(schema.title['zh-CN'] && schema.title.en);
  for (const f of schema.fields) {
    assert.ok(f.label?.['zh-CN'] && f.label?.en);
    if (f.description !== undefined) {
      assert.ok(f.description?.['zh-CN'] && f.description?.en);
    }
    if (f.group) assert.ok(f.group['zh-CN'] && f.group.en);
    if (Array.isArray(f.options)) {
      for (const opt of f.options) {
        assert.ok(opt.label?.['zh-CN'] && opt.label?.en);
      }
    }
  }
  for (const a of schema.actions || []) {
    assert.ok(a.label?.['zh-CN'] && a.label?.en);
  }
});

test('proxy i18n: parseAndValidateProxyUrl and commands switch between zh-CN and en', async () => {
  const enErr = parseAndValidateProxyUrl('', 'en');
  assert.equal(enErr.ok, false);
  assert.doesNotMatch(enErr.error, /[\u4e00-\u9fff]/);

  const zhErr = parseAndValidateProxyUrl('', 'zh-CN');
  assert.equal(zhErr.ok, false);
  assert.match(zhErr.error, /[\u4e00-\u9fff]/);

  let localeVal = { locale: 'en' };
  const commands = new Map();
  await activate({
    settings: { get: () => ({ gatewayEnabled: false, mode: 'direct' }), onChange: () => () => {}, update: async () => {} },
    state: { get: (k) => (k === 'state:host.locale@1' ? localeVal : null), set: () => {} },
    events: { emit: () => {} },
    hooks: { register: () => () => {} },
    services: { provide: () => () => {} },
    bridge: { registerRoute: async () => () => {} },
    commands: { register: (id, fn) => { commands.set(id, fn); return () => {}; } }
  });

  try {
    const enSw = await commands.get('proxy.switch-mode')('direct');
    assert.equal(enSw.message, 'Switched to direct mode');

    localeVal = { locale: 'zh-CN' };
    const zhSw = await commands.get('proxy.switch-mode')('direct');
    assert.equal(zhSw.message, '已切换至直连模式');
  } finally {
    await deactivate();
  }
});
