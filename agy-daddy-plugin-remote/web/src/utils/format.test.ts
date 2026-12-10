import { describe, expect, it } from 'vitest';
import { escapeHtml, formatBytes, formatDurationBadge, formatDurationMs } from './format';

describe('plugin-remote utils/format', () => {
  it('escapeHtml handles empty, nullish, and special chars', () => {
    expect(escapeHtml('')).toBe('');
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
    expect(escapeHtml(0)).toBe('0');
    expect(escapeHtml(`"'&<>`)).toBe('&quot;&#39;&amp;&lt;&gt;');
    expect(escapeHtml(`"'&<>`, { escapeSingleQuote: false })).toBe(`&quot;'&amp;&lt;&gt;`);
  });

  it('formatBytes handles empty, nullish, negative, 0, B, KB, MB, GB', () => {
    expect(formatBytes(null)).toBe('0 B');
    expect(formatBytes(undefined)).toBe('0 B');
    expect(formatBytes(Number.NaN)).toBe('0 B');
    expect(formatBytes(-1)).toBe('0 B');
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(500)).toBe('500 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(1024 * 1024)).toBe('1.00 MB');
    expect(formatBytes(1024 * 1024 * 1024)).toBe('1.00 GB');
  });

  it('formatDurationMs and formatDurationBadge handle nullish, negative, ms, s, strings', () => {
    expect(formatDurationMs(null)).toBe('');
    expect(formatDurationMs(undefined)).toBe('');
    expect(formatDurationMs(-1)).toBe('');
    expect(formatDurationMs(0)).toBe('0ms');
    expect(formatDurationMs(999)).toBe('999ms');
    expect(formatDurationMs(1500)).toBe('1.5s');

    expect(formatDurationBadge('')).toBe('');
    expect(formatDurationBadge(null)).toBe('');
    expect(formatDurationBadge(undefined)).toBe('');
    expect(formatDurationBadge(420)).toBe('420ms');
    expect(formatDurationBadge(1500)).toBe('1.5s');
    expect(formatDurationBadge('2.3s')).toBe('2.3s');
  });
});
