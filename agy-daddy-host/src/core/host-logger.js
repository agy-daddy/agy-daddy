// @ts-check
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { getHostLogPath } = require('./paths');
const { withFileLockSync } = require('./storage');
const { createRedactor } = require('./redactor');
const { loadUserRedactionRules } = require('./redactor-config');

const DEFAULT_HOST_LOG_MAX_BYTES = 1024 * 1024;
const DEFAULT_HOST_LOG_MAX_FILES = 5;

function getRotatedLogPath(basePath, index) {
  if (index <= 0) return basePath;
  if (basePath.endsWith('.log')) {
    return `${basePath.slice(0, -'.log'.length)}.${index}.log`;
  }
  return `${basePath}.${index}`;
}

function rotateHostLogIfNeeded(filePath, incomingBytes, maxFileBytes, maxFiles) {
  if (!fs.existsSync(filePath)) return;
  const st = fs.statSync(filePath);
  if (st.size + incomingBytes <= maxFileBytes) return;
  for (let idx = maxFiles; idx >= 1; idx--) {
    const src = idx === 1 ? filePath : getRotatedLogPath(filePath, idx - 1);
    const dst = getRotatedLogPath(filePath, idx);
    if (fs.existsSync(src)) {
      try { fs.rmSync(dst, { force: true }); } catch {}
      fs.renameSync(src, dst);
    }
  }
}

class HostLogger {
  constructor(options = {}) {
    this.options = options;
    this.logPath = options.logPath ? path.resolve(options.logPath) : getHostLogPath(options);
    this.maxFileBytes = Number.isFinite(Number(options.maxFileBytes)) && Number(options.maxFileBytes) >= 512
      ? Math.floor(Number(options.maxFileBytes))
      : DEFAULT_HOST_LOG_MAX_BYTES;
    this.maxFiles = Number.isInteger(options.maxFiles) && options.maxFiles >= 1
      ? options.maxFiles
      : DEFAULT_HOST_LOG_MAX_FILES;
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

  formatLine(level, source, message, meta = null) {
    const extraSecrets = this._collectSecrets();
    const opts = { extraSecrets };
    const ts = new Date().toISOString();
    const lvl = String(level || 'info').toUpperCase();
    const src = String(source || 'host').trim() || 'host';
    const cleanMsg = this.redactor.redact(String(message ?? '').replace(/[\r\n]+/g, ' '), opts);
    let metaSuffix = '';
    if (meta && typeof meta === 'object' && Object.keys(meta).length > 0) {
      const cleanMeta = this.redactor.redactObject(meta, opts);
      metaSuffix = ` ${JSON.stringify(cleanMeta)}`;
    }
    return `[${ts}] [${lvl}] [${src}] ${cleanMsg}${metaSuffix}\n`;
  }

  log(level, source, message, meta = null) {
    try {
      const line = this.formatLine(level, source, message, meta);
      const lineBytes = Buffer.byteLength(line, 'utf8');
      fs.mkdirSync(path.dirname(this.logPath), { recursive: true });
      withFileLockSync(this.logPath, () => {
        rotateHostLogIfNeeded(this.logPath, lineBytes, this.maxFileBytes, this.maxFiles);
        fs.appendFileSync(this.logPath, line, { encoding: 'utf8', mode: 0o600 });
        if (process.platform !== 'win32') {
          try { fs.chmodSync(this.logPath, 0o600); } catch {}
        }
      });
      return { ok: true, line: line.trimEnd() };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  }

  info(source, message, meta) {
    return this.log('info', source, message, meta);
  }

  warn(source, message, meta) {
    return this.log('warn', source, message, meta);
  }

  error(source, message, meta) {
    return this.log('error', source, message, meta);
  }

  readRecent(options = {}) {
    const files = [this.logPath];
    for (let idx = 1; idx <= this.maxFiles; idx++) {
      files.push(getRotatedLogPath(this.logPath, idx));
    }
    const existing = files.filter((p) => fs.existsSync(p));
    const levelFilter = typeof options.level === 'string' && options.level.trim() ? options.level.trim().toUpperCase() : null;
    const sourceFilter = typeof options.source === 'string' && options.source.trim() ? options.source.trim() : null;
    const limit = Number.isInteger(options.limit) && options.limit > 0 ? Math.min(1000, options.limit) : 100;

    const lines = [];
    for (const filePath of existing) {
      try {
        const content = fs.readFileSync(filePath, 'utf8');
        const rawLines = content.split('\n').filter(Boolean);
        for (let i = rawLines.length - 1; i >= 0; i--) {
          const line = rawLines[i];
          if (levelFilter && !line.includes(` [${levelFilter}] `)) continue;
          if (sourceFilter && !line.includes(` [${sourceFilter}] `)) continue;
          lines.push(line);
          if (lines.length >= limit) break;
        }
      } catch {}
      if (lines.length >= limit) break;
    }

    return {
      ok: true,
      logPath: this.logPath,
      files: existing,
      count: lines.length,
      lines
    };
  }
}

function readHostLogs(options = {}) {
  return new HostLogger(options).readRecent(options);
}

module.exports = {
  DEFAULT_HOST_LOG_MAX_BYTES,
  DEFAULT_HOST_LOG_MAX_FILES,
  HostLogger,
  readHostLogs
};
