'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { activate, deactivate } = require('../src/node');

const PKG_DIR = path.resolve(__dirname, '..');

function extractPlaceholders(str) {
  return Array.from(String(str).matchAll(/\{([a-zA-Z0-9_]+)\}/g)).map((m) => m[1]).sort();
}

test('github i18n: locales en/zh-CN have 100% key parity, non-empty values, and matching placeholders', () => {
  const en = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'locales/en.json'), 'utf8'));
  const zh = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'locales/zh-CN.json'), 'utf8'));
  const enKeys = Object.keys(en).sort();
  const zhKeys = Object.keys(zh).sort();
  assert.deepEqual(enKeys, zhKeys);
  for (const k of enKeys) {
    assert.equal(typeof en[k], 'string');
    assert.equal(typeof zh[k], 'string');
    assert.ok(en[k].trim().length > 0, `en.${k} must be non-empty`);
    assert.ok(zh[k].trim().length > 0, `zh-CN.${k} must be non-empty`);
    assert.deepEqual(extractPlaceholders(en[k]), extractPlaceholders(zh[k]), `placeholders mismatch for ${k}`);
  }
});

test('github i18n: settings.schema.json has bilingual zh-CN and en labels/descriptions', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'settings.schema.json'), 'utf8'));
  assert.ok(schema.title['zh-CN'] && schema.title.en);
  for (const f of schema.fields) {
    assert.ok(f.label?.['zh-CN'] && f.label?.en, `field ${f.key} label must be bilingual`);
    if (f.description !== undefined) {
      assert.ok(f.description?.['zh-CN'] && f.description?.en, `field ${f.key} description must be bilingual`);
    }
    if (f.group) assert.ok(f.group['zh-CN'] && f.group.en, `field ${f.key} group must be bilingual`);
    if (Array.isArray(f.options)) {
      for (const opt of f.options) {
        assert.ok(opt.label?.['zh-CN'] && opt.label?.en, `field ${f.key} option ${opt.value} label must be bilingual`);
      }
    }
  }
  for (const a of schema.actions || []) {
    assert.ok(a.label?.['zh-CN'] && a.label?.en, `action ${a.id} label must be bilingual`);
  }
});

test('github i18n: node commands and approval cards switch between zh-CN and en via state:host.locale@1', async () => {
  let localeVal = { locale: 'zh-CN' };
  const commands = new Map();
  const approvalCalls = [];
  const host = {
    settings: { get: () => ({ defaultMode: 'pat', defaultPatSource: 'env', defaultEnvVar: 'GH_TEST_TOKEN' }), save: async () => {}, onChange: () => () => {} },
    storage: { readJson: () => ({ ok: true, data: {} }), writeJson: () => ({ ok: true }) },
    state: { get: (k) => (k === 'state:host.locale@1' ? localeVal : null), set: async () => {} },
    events: { emit: async () => {} },
    services: { provide: () => () => {} },
    bridge: { registerRoute: async () => () => {} },
    commands: { register: async (id, fn) => { commands.set(id, fn); return () => {}; } },
    approvals: {
      requestAndWait: async (rec) => {
        approvalCalls.push(rec);
        return { status: 'rejected', approvalId: 'apr-1' };
      }
    },
    net: { fetch: async () => ({ ok: true, status: 200, headers: new Map(), json: async () => ({}) }) }
  };

  const { serviceMethods } = await activate(host, {
    env: { GH_TEST_TOKEN: 'ghp_test1234567890' },
    fetchFn: async (url) => {
      if (String(url).endsWith('/user')) {
        return { ok: true, status: 200, headers: new Map([['x-oauth-scopes', 'repo']]), text: async () => JSON.stringify({ login: 'octo' }) };
      }
      if (String(url).includes('/pulls/7/check-runs')) {
        return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ check_runs: [] }) };
      }
      if (String(url).includes('/pulls/7')) {
        return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ title: 'Demo PR', base: { ref: 'main' }, head: { ref: 'feat' } }) };
      }
      return { ok: true, status: 200, headers: new Map(), text: async () => '{}' };
    }
  });

  try {
    const testCmd = commands.get('github.test-auth');
    const zhRes = await testCmd();
    assert.match(zhRes.message, /已连接/);

    await assert.rejects(() => serviceMethods.mergePull({ repo: 'a/b', number: 7 }));
    assert.match(approvalCalls[0].title, /合并 PR #7/);

    localeVal = { locale: 'en' };
    const enRes = await testCmd();
    assert.match(enRes.message, /GitHub connected/);

    await assert.rejects(() => serviceMethods.mergePull({ repo: 'a/b', number: 7 }));
    assert.match(approvalCalls[1].title, /Merge PR #7/);
  } finally {
    await deactivate();
  }
});
