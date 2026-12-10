/**
 * Escape HTML special characters (&, <, >, ", and optionally ').
 */
export function escapeHtml(raw: unknown, options?: { escapeSingleQuote?: boolean }): string {
  const escapeSingleQuote = !options || options.escapeSingleQuote !== false;
  let out = String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  if (escapeSingleQuote) {
    out = out.replace(/'/g, '&#39;');
  }
  return out;
}

/**
 * Format a byte count into a compact human-readable label (B / KB / MB / GB).
 */
export function formatBytes(bytes?: number | null): string {
  if (bytes === undefined || bytes === null || !Number.isFinite(bytes) || bytes < 0) {
    return '0 B';
  }
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Format a duration in milliseconds into a compact badge string (ms / s).
 */
export function formatDurationMs(ms?: number | null): string {
  if (ms === undefined || ms === null || !Number.isFinite(ms) || ms < 0) return '';
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

/**
 * Format an unknown duration value into a badge string (passes through pre-formatted strings).
 */
export function formatDurationBadge(raw: unknown): string {
  if (raw === null || raw === undefined || raw === '') return '';
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw >= 1000 ? `${(raw / 1000).toFixed(1)}s` : `${Math.round(raw)}ms`;
  }
  return String(raw);
}
