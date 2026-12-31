'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  buildTelegramChannelSchema,
  formatTelegramMessage,
  validateTelegramConfig
} = require('../src/node');
const {
  buildCriticalConfirmWarning,
  renderApprovalCard,
  formatResolvedResultLine
} = require('../src/approval-handler');
const { formatRpcError } = require('../src/rpc-bridge');
const { resolveSafeOutboxFile } = require('../src/security');

const PKG_DIR = path.resolve(__dirname, '..');

function extractPlaceholders(str) {
  return Array.from(String(str).matchAll(/\{([a-zA-Z0-9_]+)\}/g)).map((m) => m[1]).sort();
}

test('telegram i18n: locales en/zh-CN have 100% key parity, non-empty values, and matching placeholders', () => {
  const en = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'locales/en.json'), 'utf8'));
  const zh = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'locales/zh-CN.json'), 'utf8'));
  const enKeys = Object.keys(en).sort();
  const zhKeys = Object.keys(zh).sort();
  assert.deepEqual(enKeys, zhKeys);
  for (const k of enKeys) {
    assert.ok(en[k].trim().length > 0, `en.${k} must be non-empty`);
    assert.ok(zh[k].trim().length > 0, `zh-CN.${k} must be non-empty`);
    assert.deepEqual(extractPlaceholders(en[k]), extractPlaceholders(zh[k]), `placeholders mismatch for ${k}`);
  }
});

test('telegram i18n: schema, notifications, approval cards, and errors render cleanly in en without Chinese', () => {
  const enSchema = buildTelegramChannelSchema('en');
  for (const f of enSchema.fields) {
    assert.doesNotMatch(f.label, /[\u4e00-\u9fff]/, `en schema label ${f.key} has Chinese`);
    if (f.placeholder) assert.doesNotMatch(f.placeholder, /[\u4e00-\u9fff]/, `en schema placeholder ${f.key} has Chinese`);
    if (f.description) assert.doesNotMatch(f.description, /[\u4e00-\u9fff]/, `en schema description ${f.key} has Chinese`);
  }

  const pluginSchema = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'settings.schema.json'), 'utf8'));
  for (const f of pluginSchema.fields) {
    assert.doesNotMatch(f.label.en, /[\u4e00-\u9fff]/, `plugin schema en label ${f.key} has Chinese`);
    if (f.group?.en) assert.doesNotMatch(f.group.en, /[\u4e00-\u9fff]/, `plugin schema en group ${f.key} has Chinese`);
    if (f.placeholder?.en) assert.doesNotMatch(f.placeholder.en, /[\u4e00-\u9fff]/, `plugin schema en placeholder ${f.key} has Chinese`);
    if (f.description?.en) assert.doesNotMatch(f.description.en, /[\u4e00-\u9fff]/, `plugin schema en description ${f.key} has Chinese`);
  }

  const msg = formatTelegramMessage({ type: 'waiting_approval', sessionId: 'abcdef123456' }, { locale: 'en' });
  assert.match(msg, /Waiting for approval/);
  assert.doesNotMatch(msg, /[\u4e00-\u9fff]/);

  const cfgErr = validateTelegramConfig({}, { locale: 'en' });
  assert.equal(cfgErr.ok, false);
  assert.doesNotMatch(cfgErr.error, /[\u4e00-\u9fff]/);

  const card = renderApprovalCard({
    kind: 'host',
    title: 'Force push',
    actionType: 'git.push',
    critical: true,
    worktreePath: '/tmp/wt/demo',
    expiresAt: new Date(Date.now() + 90_000).toISOString(),
    locale: 'en'
  });
  assert.match(card, /Critical Operation Approval/);
  assert.doesNotMatch(card, /[\u4e00-\u9fff]/);

  const warn = buildCriticalConfirmWarning({ actionType: 'git.push', payload: { force: true } }, 'en');
  assert.doesNotMatch(warn, /[\u4e00-\u9fff]/);

  const resolved = formatResolvedResultLine({ status: 'approved', resolution: { channel: 'telegram' } }, 'en');
  assert.match(resolved, /Approved \(via telegram\)/);
  assert.doesNotMatch(resolved, /[\u4e00-\u9fff]/);

  const rpcErr = formatRpcError(new Error('RPC_PERMISSION_DENIED'), 'en');
  assert.doesNotMatch(rpcErr, /[\u4e00-\u9fff]/);

  const secErr = resolveSafeOutboxFile('', { locale: 'en' });
  assert.equal(secErr.ok, false);
  assert.doesNotMatch(secErr.error, /[\u4e00-\u9fff]/);
});
