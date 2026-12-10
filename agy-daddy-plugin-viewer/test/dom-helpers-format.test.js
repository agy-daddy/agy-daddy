'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  escapeHtml,
  formatBytes,
  formatDurationMs,
  formatDurationLabel
} = require('../src/ui/dom-helpers');
const safeMarkdown = require('../src/ui/safe-markdown');

test('plugin-viewer dom-helpers: escapeHtml handles nullish and special chars', () => {
  assert.equal(escapeHtml(''), '');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
  assert.equal(escapeHtml(`"'&<>`), '&quot;&#39;&amp;&lt;&gt;');
  assert.equal(safeMarkdown.escapeHtml(`"'&<>`), '&quot;&#39;&amp;&lt;&gt;');
});

test('plugin-viewer dom-helpers: formatBytes handles nullish, negative, 0, B, KB, MB, GB', () => {
  assert.equal(formatBytes(null), '0 B');
  assert.equal(formatBytes(undefined), '0 B');
  assert.equal(formatBytes(NaN), '0 B');
  assert.equal(formatBytes(-5), '0 B');
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1024), '1.0 KB');
  assert.equal(formatBytes(1024 * 1024), '1.00 MB');
  assert.equal(formatBytes(1024 * 1024 * 1024), '1.00 GB');
});

test('plugin-viewer dom-helpers: formatDurationMs (seconds) and formatDurationLabel (ms)', () => {
  assert.equal(formatDurationMs(null), '00:00:00.000');
  assert.equal(formatDurationMs(undefined), '00:00:00.000');
  assert.equal(formatDurationMs(-1), '00:00:00.000');
  assert.equal(formatDurationMs(0), '00:00:00.000');
  assert.equal(formatDurationMs(3661.25), '01:01:01.250');

  assert.equal(formatDurationLabel(null), '0ms');
  assert.equal(formatDurationLabel(undefined), '');
  assert.equal(formatDurationLabel(-1), '');
  assert.equal(formatDurationLabel(0), '0ms');
  assert.equal(formatDurationLabel(500), '500ms');
  assert.equal(formatDurationLabel(1500), '1.5s');
  assert.equal(formatDurationLabel(65_000), '1m 5s');
});

test('plugin-viewer safe-markdown: renderMarkdownToSafeHtml escapes special chars', () => {
  const html = safeMarkdown.renderMarkdownToSafeHtml(`Hello <script>"'&</script>`);
  assert.ok(html.includes('&lt;script&gt;&quot;&#39;&amp;&lt;/script&gt;'));
  assert.equal(safeMarkdown.renderMarkdownToSafeHtml(null), '');
});
