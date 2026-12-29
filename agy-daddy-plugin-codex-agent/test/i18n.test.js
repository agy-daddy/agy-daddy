'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { activate } = require('../src/node');

const PKG_DIR = path.resolve(__dirname, '..');

test('codex-agent i18n: locales en/zh-CN have 100% key parity', () => {
  const en = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'locales/en.json'), 'utf8'));
  const zh = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'locales/zh-CN.json'), 'utf8'));
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort());
  for (const k of Object.keys(en)) {
    assert.ok(en[k].trim().length > 0);
    assert.ok(zh[k].trim().length > 0);
  }
});

test('codex-agent i18n: settings.schema.json has bilingual fields and placeholders', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'settings.schema.json'), 'utf8'));
  assert.ok(schema.title['zh-CN'] && schema.title.en);
  for (const f of schema.fields) {
    assert.ok(f.label?.['zh-CN'] && f.label?.en, `field ${f.key} label must be bilingual`);
    if (f.description !== undefined) {
      assert.ok(f.description?.['zh-CN'] && f.description?.en, `field ${f.key} description must be bilingual`);
    }
    if (f.placeholder !== undefined) {
      assert.equal(typeof f.placeholder, 'object', `field ${f.key} placeholder must be bilingual object`);
      assert.ok(f.placeholder['zh-CN'] && f.placeholder.en);
    }
    if (f.probe?.buttonLabel) assert.ok(f.probe.buttonLabel['zh-CN'] && f.probe.buttonLabel.en);
    if (f.browse?.label) assert.ok(f.browse.label['zh-CN'] && f.browse.label.en);
  }
});

test('codex-agent i18n: browse prompt and sendMessage error follow state:host.locale@1', async () => {
  let localeVal = { locale: 'en' };
  const commands = new Map();
  const browsePrompts = [];
  let adapterDef = null;

  const plugin = activate({
    state: { get: (k) => (k === 'state:host.locale@1' ? localeVal : null) },
    commands: { register: (id, fn) => { commands.set(id, fn); return () => {}; } },
    agents: {
      browseExecutable: async (opts) => { browsePrompts.push(opts.prompt); return { canceled: true }; },
      registerAdapter: (def) => { adapterDef = def; return { dispose: () => {} }; }
    }
  });

  try {
    await commands.get('codex-agent.browseBinPath')();
    assert.equal(browsePrompts[0], 'Select codex executable');

    const enMissing = await adapterDef.sendMessage({ config: { binPath: '/nonexistent-codex-bin-xyz', runtimeTarget: 'native' }, emit: () => {} }, {});
    assert.equal(enMissing.ok, false);
    assert.doesNotMatch(enMissing.error, /[\u4e00-\u9fff]/);

    localeVal = { locale: 'zh-CN' };
    await commands.get('codex-agent.browseBinPath')();
    assert.equal(browsePrompts[1], '选择 codex 可执行文件');
    const zhMissing = await adapterDef.sendMessage({ config: { binPath: '/nonexistent-codex-bin-xyz', runtimeTarget: 'native' }, emit: () => {} }, {});
    assert.equal(zhMissing.ok, false);
    assert.match(zhMissing.error, /[\u4e00-\u9fff]/);
  } finally {
    plugin.dispose();
  }
});
