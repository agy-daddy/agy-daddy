import { describe, expect, it } from 'vitest';
import { escapeHtml, formatBytes, formatDurationMs } from './format';

describe('plugin-web utils/format', () => {
  it('escapeHtml handles empty, nullish, and special chars', () => {
    expect(escapeHtml('')).toBe('');
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
    expect(escapeHtml(0)).toBe('0');
    expect(escapeHtml(`"'&<>`)).toBe('&quot;&#39;&amp;&lt;&gt;');
    expect(escapeHtml(`"'&<>`, { escapeSingleQuote: false })).toBe(`&quot;'&amp;&lt;&gt;`);
  });

  it('formatBytes handles empty, nullish, negative, 0, B, KB, MB', () => {
    expect(formatBytes(null)).toBe('0 B');
    expect(formatBytes(undefined)).toBe('0 B');
    expect(formatBytes(Number.NaN)).toBe('0 B');
    expect(formatBytes(-1)).toBe('0 B');
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(500)).toBe('500 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(1024 * 1024)).toBe('1.00 MB');
  });

  it('formatDurationMs handles nullish, negative, ms, s, m, h', () => {
    expect(formatDurationMs(null)).toBe('--:--');
    expect(formatDurationMs(undefined)).toBe('--:--');
    expect(formatDurationMs(Number.NaN)).toBe('--:--');
    expect(formatDurationMs(-100)).toBe('--:--');
    expect(formatDurationMs(0)).toBe('00:00');
    expect(formatDurationMs(500)).toBe('00:00');
    expect(formatDurationMs(5_000)).toBe('00:05');
    expect(formatDurationMs(65_000)).toBe('01:05');
    expect(formatDurationMs(3_665_000)).toBe('1:01:05');
  });
});
