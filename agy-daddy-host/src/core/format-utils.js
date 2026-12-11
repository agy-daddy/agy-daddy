// @ts-check
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module && module.exports) {
    module.exports = api;
  } else if (root && typeof root === 'object') {
    root.__AGY_FORMAT_UTILS__ = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Escape HTML special characters (&, <, >, ", ').
   * @param {unknown} value
   * @param {{ escapeSingleQuote?: boolean }} [options]
   * @returns {string}
   */
  function escapeHtml(value, options) {
    const escapeSingleQuote = !options || options.escapeSingleQuote !== false;
    let out = String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
    if (escapeSingleQuote) {
      out = out.replaceAll("'", '&#39;');
    }
    return out;
  }

  /**
   * Format a byte count into a compact human-readable label (B / KB / MB / GB).
   * @param {unknown} bytes
   * @returns {string}
   */
  function formatBytes(bytes) {
    if (bytes === null || bytes === undefined || bytes === '') return '0 B';
    const n = Number(bytes);
    if (!Number.isFinite(n) || n < 0) return '0 B';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
    return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  /**
   * Format a duration in milliseconds into a compact human-readable label (ms / s / m s / h m s).
   * @param {unknown} ms
   * @returns {string}
   */
  function formatDurationMs(ms) {
    if (ms === null || ms === undefined || ms === '') return '';
    const n = Number(ms);
    if (!Number.isFinite(n) || n < 0) return '';
    if (n < 1000) return `${Math.round(n)}ms`;
    if (n < 60_000) return `${(n / 1000).toFixed(1)}s`;
    const totalSec = Math.round(n / 1000);
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
    return `${mins}m ${secs}s`;
  }

  return {
    escapeHtml,
    formatBytes,
    formatDurationMs
  };
});
