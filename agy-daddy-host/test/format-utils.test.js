'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const host = require('../src');
const sdk = require('../sdk');
const { renderDiagnosticsPageHtml } = require('../src/core/diagnostics-page');

test('format-utils: escapeHtml handles empty, nullish, primitives, and special chars', () => {
  for (const fn of [host.formatUtils.escapeHtml, sdk.escapeHtml]) {
    assert.equal(fn(''), '');
    assert.equal(fn(null), '');
    assert.equal(fn(undefined), '');
    assert.equal(fn(0), '0');
    assert.equal(fn(false), 'false');
    assert.equal(fn(`"'&<>`), '&quot;&#39;&amp;&lt;&gt;');
    assert.equal(fn(`"'&<>`, { escapeSingleQuote: false }), `&quot;'&amp;&lt;&gt;`);
    assert.equal(fn('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  }
});

test('format-utils: formatBytes handles empty, nullish, negative, 0, B, KB, MB, GB', () => {
  for (const fn of [host.formatUtils.formatBytes, sdk.formatBytes]) {
    assert.equal(fn(''), '0 B');
    assert.equal(fn(null), '0 B');
    assert.equal(fn(undefined), '0 B');
    assert.equal(fn(NaN), '0 B');
    assert.equal(fn(-1), '0 B');
    assert.equal(fn(0), '0 B');
    assert.equal(fn(512), '512 B');
    assert.equal(fn(1024), '1.0 KB');
    assert.equal(fn(1536), '1.5 KB');
    assert.equal(fn(1024 * 1024), '1.00 MB');
    assert.equal(fn(1024 * 1024 * 1024), '1.00 GB');
    assert.equal(fn(2.5 * 1024 * 1024 * 1024), '2.50 GB');
  }
});

test('format-utils: formatDurationMs handles empty, nullish, negative, ms, s, m, h', () => {
  for (const fn of [host.formatUtils.formatDurationMs, sdk.formatDurationMs]) {
    assert.equal(fn(''), '');
    assert.equal(fn(null), '');
    assert.equal(fn(undefined), '');
    assert.equal(fn(NaN), '');
    assert.equal(fn(-10), '');
    assert.equal(fn(0), '0ms');
    assert.equal(fn(999), '999ms');
    assert.equal(fn(1000), '1.0s');
    assert.equal(fn(1500), '1.5s');
    assert.equal(fn(60_000), '1m 0s');
    assert.equal(fn(90_000), '1m 30s');
    assert.equal(fn(3_600_000), '1h 0m 0s');
    assert.equal(fn(3_665_000), '1h 1m 5s');
  }
});

test('format-utils UMD attaches __AGY_FORMAT_UTILS__ in browser-like global and is bundled in host-renderer.js', () => {
  const utilsSrc = fs.readFileSync(path.resolve(__dirname, '../src/core/format-utils.js'), 'utf8');
  const sandbox = { globalThis: {} };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(utilsSrc, sandbox, { filename: 'format-utils.js' });

  assert.ok(sandbox.__AGY_FORMAT_UTILS__, '__AGY_FORMAT_UTILS__ should be defined when module is absent');
  assert.equal(sandbox.__AGY_FORMAT_UTILS__.escapeHtml(`"'&<>`), '&quot;&#39;&amp;&lt;&gt;');
  assert.equal(sandbox.__AGY_FORMAT_UTILS__.formatBytes(1024), '1.0 KB');
  assert.equal(sandbox.__AGY_FORMAT_UTILS__.formatDurationMs(1500), '1.5s');

  const rendererPath = path.resolve(__dirname, '../dist/host-renderer.js');
  const rendererCode = fs.readFileSync(rendererPath, 'utf8');
  assert.ok(rendererCode.includes('__AGY_FORMAT_UTILS__'), 'host-renderer.js should bundle format-utils');

  const html = renderDiagnosticsPageHtml({ nonce: `"'><&`, port: 18765 });
  assert.ok(html.includes('nonce="&quot;&#39;&gt;&lt;&amp;"'));
});
