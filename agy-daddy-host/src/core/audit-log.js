// @ts-check
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { getAuditLogPath } = require('./paths');
const { withFileLockSync } = require('./storage');
const { createRedactor } = require('./redactor');
const { loadUserRedactionRules } = require('./redactor-config');

const DEFAULT_AUDIT_MAX_FILE_BYTES = 1024 * 1024; // 1 MB per rotated file
const DEFAULT_AUDIT_MAX_FILES = 5; // active + up to 5 rotated archives
const MAX_STRING_FIELD_LEN = 512;

function truncateString(raw, maxLen = MAX_STRING_FIELD_LEN) {
  const s = String(raw ?? '');
  if (s.length <= maxLen) return s;
  return `${s.slice(0, maxLen)}...<truncated>`;
}

function inferCapabilityCategory(capability = '') {
  const cap = String(capability || '').trim();
  if (cap.startsWith('net:')) return 'net';
  if (cap.startsWith('fs:')) return 'fs';
  if (cap.startsWith('process:')) return 'process';
  if (cap.startsWith('rpc:')) return 'rpc';
  if (cap.startsWith('host:')) return 'host';
  if (cap.startsWith('notifications:')) return 'notifications';
  if (cap.startsWith('github:')) return 'github';
  if (cap.startsWith('git:')) return 'git';
  if (cap.startsWith('approvals:')) return 'approvals';
  if (cap.startsWith('ui:')) return 'ui';
  return 'other';
}

function getRotatedPath(basePath, index) {
  if (index <= 0) return basePath;
  if (basePath.endsWith('.jsonl')) {
    return `${basePath.slice(0, -'.jsonl'.length)}.${index}.jsonl`;
  }
  return `${basePath}.${index}`;
}

function rotateFileIfNeeded(filePath, incomingBytes, maxFileBytes, maxFiles) {
  if (!fs.existsSync(filePath)) return;
  const st = fs.statSync(filePath);
  if (st.size + incomingBytes <= maxFileBytes) return;
  for (let idx = maxFiles; idx >= 1; idx--) {
    const src = idx === 1 ? filePath : getRotatedPath(filePath, idx - 1);
    const dst = getRotatedPath(filePath, idx);
    if (fs.existsSync(src)) {
      try { fs.rmSync(dst, { force: true }); } catch {}
      fs.renameSync(src, dst);
    }
  }
}

function listAuditFilesNewestFirst(logPath, maxFiles = DEFAULT_AUDIT_MAX_FILES) {
  const files = [logPath];
  for (let idx = 1; idx <= maxFiles; idx++) {
    files.push(getRotatedPath(logPath, idx));
  }
  return files.filter((p) => fs.existsSync(p));
}

function boundDetailValue(val, depth = 0) {
  if (val === null || val === undefined) return val;
  if (typeof val === 'string') return truncateString(val, MAX_STRING_FIELD_LEN);
  if (typeof val === 'number' || typeof val === 'boolean') return val;
  if (depth >= 3) return '[Nested]';
  if (Array.isArray(val)) {
    return val.slice(0, 20).map((item) => boundDetailValue(item, depth + 1));
  }
  if (typeof val === 'object') {
    const out = {};
    let count = 0;
    for (const [k, v] of Object.entries(val)) {
      if (count >= 20) break;
      out[k] = boundDetailValue(v, depth + 1);
      count++;
    }
    return out;
  }
  return truncateString(String(val), MAX_STRING_FIELD_LEN);
}

class CapabilityAuditLogger {
  constructor(options = {}) {
    this.options = options;
    this.logPath = options.logPath ? path.resolve(options.logPath) : getAuditLogPath(options);
    this.maxFileBytes = Number.isFinite(Number(options.maxFileBytes)) && Number(options.maxFileBytes) >= 512
      ? Math.floor(Number(options.maxFileBytes))
      : DEFAULT_AUDIT_MAX_FILE_BYTES;
    this.maxFiles = Number.isInteger(options.maxFiles) && options.maxFiles >= 1
      ? options.maxFiles
      : DEFAULT_AUDIT_MAX_FILES;
    this.getExtraSecrets = typeof options.getExtraSecrets === 'function' ? options.getExtraSecrets : (() => []);
    this.redactor = options.redactor || createRedactor({
      rules: options.loadUserRules === false ? [] : loadUserRedactionRules(options)
    });
  }

  _collectSecrets() {
    try {
      const vals = this.getExtraSecrets();
      return Array.isArray(vals) ? vals : [];
    } catch {
      return [];
    }
  }

  sanitizeEntry(rawEntry = {}) {
    const extraSecrets = this._collectSecrets();
    const redactOpts = { extraSecrets };

    const rawTarget = rawEntry.target !== undefined && rawEntry.target !== null
      ? truncateString(rawEntry.target, MAX_STRING_FIELD_LEN)
      : '';
    const rawErrorMsg = rawEntry.errorMessage ? truncateString(rawEntry.errorMessage, MAX_STRING_FIELD_LEN) : null;
    const rawDetail = rawEntry.detail !== undefined ? boundDetailValue(rawEntry.detail) : undefined;

    const cleanTarget = this.redactor.redact(rawTarget, redactOpts);
    const cleanErrorMsg = rawErrorMsg ? this.redactor.redact(rawErrorMsg, redactOpts) : null;
    const cleanDetail = rawDetail !== undefined ? this.redactor.redactObject(rawDetail, redactOpts) : undefined;

    const detailChanged = rawDetail !== undefined && JSON.stringify(rawDetail) !== JSON.stringify(cleanDetail);
    const redacted = cleanTarget !== rawTarget || cleanErrorMsg !== rawErrorMsg || detailChanged;

    const capability = String(rawEntry.capability || 'unknown').trim() || 'unknown';
    const category = rawEntry.category ? String(rawEntry.category).trim() : inferCapabilityCategory(capability);
    const outcome = ['allowed', 'denied', 'failed'].includes(rawEntry.outcome) ? rawEntry.outcome : 'allowed';

    return {
      id: typeof rawEntry.id === 'string' && rawEntry.id ? rawEntry.id : `aud_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      timestamp: typeof rawEntry.timestamp === 'string' && rawEntry.timestamp ? rawEntry.timestamp : new Date().toISOString(),
      pluginId: String(rawEntry.pluginId || 'unknown').trim() || 'unknown',
      trustLevel: String(rawEntry.trustLevel || 'T2').trim() || 'T2',
      capability,
      category,
      action: String(rawEntry.action || 'invoke').trim() || 'invoke',
      target: cleanTarget,
      outcome,
      statusCode: Number.isFinite(Number(rawEntry.statusCode)) ? Number(rawEntry.statusCode) : null,
      durationMs: Number.isFinite(Number(rawEntry.durationMs)) ? Math.max(0, Math.round(Number(rawEntry.durationMs))) : null,
      errorCode: rawEntry.errorCode ? String(rawEntry.errorCode) : null,
      errorMessage: cleanErrorMsg,
      ...(cleanDetail !== undefined ? { detail: cleanDetail } : {}),
      redacted
    };
  }

  record(rawEntry = {}) {
    try {
      const clean = this.sanitizeEntry(rawEntry);
      const line = `${JSON.stringify(clean)}\n`;
      const lineBytes = Buffer.byteLength(line, 'utf8');
      fs.mkdirSync(path.dirname(this.logPath), { recursive: true });
      withFileLockSync(this.logPath, () => {
        rotateFileIfNeeded(this.logPath, lineBytes, this.maxFileBytes, this.maxFiles);
        fs.appendFileSync(this.logPath, line, { encoding: 'utf8', mode: 0o600 });
        if (process.platform !== 'win32') {
          try { fs.chmodSync(this.logPath, 0o600); } catch {}
        }
      });
      return { ok: true, entry: clean };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  }

  _readAllParsed() {
    const files = listAuditFilesNewestFirst(this.logPath, this.maxFiles);
    const all = [];
    for (const filePath of files) {
      let text = '';
      try {
        text = fs.readFileSync(filePath, 'utf8');
      } catch {
        continue;
      }
      const lines = text.split('\n').filter(Boolean);
      for (let i = lines.length - 1; i >= 0; i--) {
        try {
          const parsed = JSON.parse(lines[i]);
          if (parsed && typeof parsed === 'object') {
            all.push(parsed);
          }
        } catch {}
      }
    }
    return { files, entries: all };
  }

  query(filters = {}) {
    const { files, entries } = this._readAllParsed();
    const pluginId = typeof filters.pluginId === 'string' && filters.pluginId.trim() ? filters.pluginId.trim() : null;
    const capability = typeof filters.capability === 'string' && filters.capability.trim() ? filters.capability.trim() : null;
    const category = typeof filters.category === 'string' && filters.category.trim() ? filters.category.trim() : null;
    const outcome = typeof filters.outcome === 'string' && filters.outcome.trim() ? filters.outcome.trim() : null;
    const action = typeof filters.action === 'string' && filters.action.trim() ? filters.action.trim() : null;
    const sinceMs = filters.since ? Date.parse(String(filters.since)) : NaN;
    const untilMs = filters.until ? Date.parse(String(filters.until)) : NaN;

    const filtered = entries.filter((item) => {
      if (pluginId && item.pluginId !== pluginId) return false;
      if (capability && item.capability !== capability && !String(item.capability || '').startsWith(capability)) return false;
      if (category && item.category !== category) return false;
      if (outcome && item.outcome !== outcome) return false;
      if (action && item.action !== action) return false;
      if (Number.isFinite(sinceMs) || Number.isFinite(untilMs)) {
        const ts = Date.parse(item.timestamp || '');
        if (!Number.isFinite(ts)) return false;
        if (Number.isFinite(sinceMs) && ts < sinceMs) return false;
        if (Number.isFinite(untilMs) && ts > untilMs) return false;
      }
      return true;
    });

    const offset = Number.isInteger(filters.offset) && filters.offset >= 0 ? filters.offset : 0;
    const rawLimit = Number.isInteger(filters.limit) && filters.limit > 0 ? filters.limit : 100;
    const limit = Math.min(1000, rawLimit);
    const items = filtered.slice(offset, offset + limit);

    return {
      ok: true,
      logPath: this.logPath,
      total: filtered.length,
      offset,
      limit,
      files,
      items
    };
  }

  stats() {
    const { files, entries } = this._readAllParsed();
    let totalBytes = 0;
    for (const filePath of files) {
      try {
        totalBytes += fs.statSync(filePath).size;
      } catch {}
    }
    const countsByOutcome = {};
    const countsByCategory = {};
    const countsByPlugin = {};
    for (const item of entries) {
      countsByOutcome[item.outcome || 'unknown'] = (countsByOutcome[item.outcome || 'unknown'] || 0) + 1;
      countsByCategory[item.category || 'other'] = (countsByCategory[item.category || 'other'] || 0) + 1;
      countsByPlugin[item.pluginId || 'unknown'] = (countsByPlugin[item.pluginId || 'unknown'] || 0) + 1;
    }
    return {
      ok: true,
      logPath: this.logPath,
      maxFileBytes: this.maxFileBytes,
      maxFiles: this.maxFiles,
      fileCount: files.length,
      totalBytes,
      totalEntries: entries.length,
      countsByOutcome,
      countsByCategory,
      countsByPlugin
    };
  }
}

function readAuditLogs(options = {}) {
  return new CapabilityAuditLogger(options).query(options);
}

function getAuditLogStats(options = {}) {
  return new CapabilityAuditLogger(options).stats();
}

module.exports = {
  DEFAULT_AUDIT_MAX_FILE_BYTES,
  DEFAULT_AUDIT_MAX_FILES,
  inferCapabilityCategory,
  CapabilityAuditLogger,
  readAuditLogs,
  getAuditLogStats
};
