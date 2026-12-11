// @ts-check
'use strict';

const crypto = require('node:crypto');
const {
  ARTIFACT_RESULTS_STORAGE_FILE,
  ARTIFACT_RESULTS_MAX_ENTRIES,
  ARTIFACT_RESULT_STATUSES,
  ERROR_CODES,
  safeErrorPayload
} = require('./constants');

function trimStr(val, maxLen = 4096) {
  if (val === null || val === undefined) return '';
  return String(val).trim().slice(0, maxLen);
}

function normalizeStatus(rawStatus) {
  const s = trimStr(rawStatus, 32).toLowerCase();
  if (ARTIFACT_RESULT_STATUSES.includes(s)) return s;
  if (s === 'success' || s === 'succeeded' || s === 'done' || s === 'ok') return 'completed';
  if (s === 'failed' || s === 'fail') return 'error';
  if (s === 'cancelled' || s === 'canceled') return 'partial';
  return 'completed';
}

function normalizeStringList(rawList, maxItems = 100, maxItemLen = 2000) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  for (let i = 0; i < rawList.length && out.length < maxItems; i++) {
    const item = rawList[i];
    if (typeof item === 'string') {
      const text = item.trim().slice(0, maxItemLen);
      if (text) out.push(text);
    } else if (item && typeof item === 'object') {
      const text = trimStr(item.label || item.title || item.message || item.text || item.summary || '', maxItemLen);
      if (text) out.push(text);
    }
  }
  return out;
}

function normalizeVerificationList(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  for (let i = 0; i < rawList.length && out.length < 100; i++) {
    const item = rawList[i];
    if (typeof item === 'string') {
      const label = item.trim().slice(0, 1000);
      if (label) out.push({ label, status: 'info', detail: '' });
    } else if (item && typeof item === 'object') {
      const label = trimStr(item.label || item.name || item.command || item.title || item.summary || '', 1000);
      if (!label) continue;
      const rawSt = trimStr(item.status || (item.passed === true ? 'passed' : item.passed === false ? 'failed' : ''), 32).toLowerCase();
      const status = ['passed', 'pass', 'ok', 'success'].includes(rawSt)
        ? 'passed'
        : ['failed', 'fail', 'error'].includes(rawSt)
          ? 'failed'
          : ['skipped', 'skip'].includes(rawSt)
            ? 'skipped'
            : 'info';
      const detail = trimStr(item.detail || item.output || item.message || '', 2000);
      out.push({ label, status, detail });
    }
  }
  return out;
}

function normalizeChangedFiles(rawFiles) {
  if (!Array.isArray(rawFiles)) return [];
  const out = [];
  const seen = new Set();
  for (let i = 0; i < rawFiles.length && out.length < 500; i++) {
    const item = rawFiles[i];
    if (typeof item === 'string') {
      const filePath = item.trim().slice(0, 1024);
      if (!filePath || seen.has(filePath)) continue;
      seen.add(filePath);
      out.push({ path: filePath, relPath: filePath, status: 'M', additions: null, deletions: null });
    } else if (item && typeof item === 'object') {
      const filePath = trimStr(item.path || item.relPath || item.filePath || '', 1024);
      if (!filePath || seen.has(filePath)) continue;
      seen.add(filePath);
      const additions = Number.isFinite(Number(item.additions)) ? Number(item.additions) : null;
      const deletions = Number.isFinite(Number(item.deletions)) ? Number(item.deletions) : null;
      out.push({
        path: filePath,
        relPath: trimStr(item.relPath || filePath, 1024),
        status: trimStr(item.status || 'M', 16) || 'M',
        additions,
        deletions
      });
    }
  }
  return out;
}

function normalizeArtifacts(rawArtifacts) {
  if (!Array.isArray(rawArtifacts)) return [];
  const out = [];
  for (let i = 0; i < rawArtifacts.length && out.length < 100; i++) {
    const item = rawArtifacts[i];
    if (typeof item === 'string') {
      const name = item.trim().slice(0, 512);
      if (name) out.push({ name, path: name, kind: 'artifact', size: null, summary: '' });
    } else if (item && typeof item === 'object') {
      const name = trimStr(item.name || item.title || item.path || item.id || '', 512);
      if (!name) continue;
      out.push({
        name,
        path: trimStr(item.path || item.url || '', 1024),
        kind: trimStr(item.kind || item.type || 'artifact', 64) || 'artifact',
        size: Number.isFinite(Number(item.size)) ? Number(item.size) : null,
        summary: trimStr(item.summary || item.description || '', 1000)
      });
    }
  }
  return out;
}

function normalizeDiffStat(rawStat) {
  if (rawStat === null || rawStat === undefined) return '';
  if (typeof rawStat === 'string') return rawStat.trim().slice(0, 512);
  if (typeof rawStat === 'object') {
    if (typeof rawStat.text === 'string' && rawStat.text.trim()) {
      return rawStat.text.trim().slice(0, 512);
    }
    const parts = [];
    if (Number.isFinite(Number(rawStat.files))) parts.push(`${Number(rawStat.files)} files`);
    if (Number.isFinite(Number(rawStat.additions))) parts.push(`+${Number(rawStat.additions)}`);
    if (Number.isFinite(Number(rawStat.deletions))) parts.push(`-${Number(rawStat.deletions)}`);
    return parts.join(' ');
  }
  return '';
}

function normalizeArtifactEnvelope(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const explicitId = trimStr(src.id || src.runId || '', 128);
  const id = explicitId || `art_${crypto.randomBytes(6).toString('hex')}`;
  const runId = trimStr(src.runId || explicitId || id, 128);
  const durationNum = Number(src.durationMs);

  return {
    id,
    runId,
    sessionId: trimStr(src.sessionId, 128),
    adapterId: trimStr(src.adapterId || src.agentId || src.source || '', 64),
    title: trimStr(src.title, 256),
    status: normalizeStatus(src.status),
    summary: typeof src.summary === 'string'
      ? src.summary.slice(0, 200000)
      : (typeof src.content === 'string' ? src.content.slice(0, 200000) : ''),
    verification: normalizeVerificationList(src.verification),
    remainingRisks: normalizeStringList(src.remainingRisks),
    followUpSuggestions: normalizeStringList(src.followUpSuggestions),
    changedFiles: normalizeChangedFiles(src.changedFiles),
    diffStat: normalizeDiffStat(src.diffStat),
    worktreePath: trimStr(src.worktreePath || src.repoPath || '', 1024),
    branch: trimStr(src.branch, 256),
    baseSha: trimStr(src.baseSha, 64),
    headSha: trimStr(src.headSha, 64),
    recoveryPointId: trimStr(src.recoveryPointId, 128),
    artifacts: normalizeArtifacts(src.artifacts),
    createdAt: trimStr(src.createdAt, 64) || new Date().toISOString(),
    durationMs: Number.isFinite(durationNum) && durationNum >= 0 ? Math.round(durationNum) : null,
    updatedAtMs: Date.now()
  };
}

function summarizeArtifactEnvelope(entry) {
  const summaryText = String(entry.summary || '').replace(/\s+/g, ' ').trim();
  return {
    id: entry.id,
    runId: entry.runId,
    sessionId: entry.sessionId || '',
    adapterId: entry.adapterId || '',
    title: entry.title || '',
    status: entry.status || 'completed',
    summaryPreview: summaryText.slice(0, 180),
    diffStat: entry.diffStat || '',
    changedFilesCount: Array.isArray(entry.changedFiles) ? entry.changedFiles.length : 0,
    worktreePath: entry.worktreePath || '',
    branch: entry.branch || '',
    recoveryPointId: entry.recoveryPointId || '',
    createdAt: entry.createdAt || '',
    durationMs: entry.durationMs ?? null
  };
}

function normalizeWorktreeFilter(val) {
  return String(val || '').trim().replace(/\/+$/, '');
}

function redactEnvelope(envelope, redactor) {
  if (!redactor) return envelope;
  if (typeof redactor.redactObject === 'function') {
    try {
      return redactor.redactObject(envelope);
    } catch {
      return envelope;
    }
  }
  if (typeof redactor.redact === 'function') {
    const walk = (node) => {
      if (typeof node === 'string') return redactor.redact(node);
      if (Array.isArray(node)) return node.map(walk);
      if (node && typeof node === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(node)) {
          out[k] = walk(v);
        }
        return out;
      }
      return node;
    };
    return walk(envelope);
  }
  return envelope;
}

function createArtifactResultsStore(storage, { redactor = null, maxEntries = ARTIFACT_RESULTS_MAX_ENTRIES } = {}) {
  let memoryFallback = { version: 1, entries: [] };
  const cap = Number.isFinite(Number(maxEntries)) && Number(maxEntries) > 0
    ? Math.floor(Number(maxEntries))
    : ARTIFACT_RESULTS_MAX_ENTRIES;

  function readAll() {
    if (storage && typeof storage.readJson === 'function') {
      const res = storage.readJson(ARTIFACT_RESULTS_STORAGE_FILE, { version: 1, entries: [] });
      const data = res?.data;
      if (data && typeof data === 'object' && Array.isArray(data.entries)) {
        return data;
      }
      return { version: 1, entries: [] };
    }
    return memoryFallback;
  }

  function writeAll(doc) {
    if (storage && typeof storage.writeJson === 'function') {
      return storage.writeJson(ARTIFACT_RESULTS_STORAGE_FILE, doc);
    }
    memoryFallback = doc;
    return { ok: true };
  }

  function saveResult(rawEnvelope) {
    if (!rawEnvelope || typeof rawEnvelope !== 'object') {
      return safeErrorPayload(ERROR_CODES.INVALID_ARGUMENT, 'Artifact 结果信封必须为对象');
    }
    const normalized = normalizeArtifactEnvelope(rawEnvelope);
    const sanitized = normalizeArtifactEnvelope(redactEnvelope(normalized, redactor));
    sanitized.updatedAtMs = Date.now();

    const doc = readAll();
    const existing = Array.isArray(doc.entries) ? doc.entries : [];
    const filtered = existing.filter((item) => item && item.id !== sanitized.id);
    const nextEntries = [sanitized, ...filtered].slice(0, cap);

    const writeRes = writeAll({ version: 1, entries: nextEntries });
    if (writeRes && writeRes.ok === false) {
      return { ok: false, errorCode: 'STORAGE_WRITE_FAILED', message: 'Artifact 结果持久化失败' };
    }

    return {
      ok: true,
      entry: sanitized,
      summary: summarizeArtifactEnvelope(sanitized)
    };
  }

  function listResults(filters = {}) {
    const doc = readAll();
    const entries = Array.isArray(doc.entries) ? doc.entries : [];
    const sessionId = trimStr(filters?.sessionId, 128);
    const worktreePath = normalizeWorktreeFilter(filters?.worktreePath);
    const adapterId = trimStr(filters?.adapterId, 64);
    const status = trimStr(filters?.status, 32).toLowerCase();
    const limitRaw = Number(filters?.limit);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.floor(limitRaw), cap) : cap;

    const matched = [];
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue;
      if (sessionId && entry.sessionId !== sessionId) continue;
      if (worktreePath && normalizeWorktreeFilter(entry.worktreePath) !== worktreePath) continue;
      if (adapterId && entry.adapterId !== adapterId) continue;
      if (status && entry.status !== status) continue;
      matched.push(summarizeArtifactEnvelope(entry));
      if (matched.length >= limit) break;
    }

    return {
      ok: true,
      total: matched.length,
      items: matched
    };
  }

  function getResult(idOrRunId) {
    const target = trimStr(idOrRunId, 128);
    if (!target) {
      return safeErrorPayload(ERROR_CODES.INVALID_ARGUMENT, '缺少 Artifact 结果 ID');
    }
    const doc = readAll();
    const entries = Array.isArray(doc.entries) ? doc.entries : [];
    const found = entries.find((item) => item && (item.id === target || item.runId === target));
    if (!found) {
      return { ok: false, errorCode: ERROR_CODES.NOT_FOUND, message: '未找到对应的 Artifact 结果记录' };
    }
    return {
      ok: true,
      entry: found
    };
  }

  function deleteResult(idOrRunId) {
    const target = trimStr(idOrRunId, 128);
    if (!target) {
      return safeErrorPayload(ERROR_CODES.INVALID_ARGUMENT, '缺少 Artifact 结果 ID');
    }
    const doc = readAll();
    const entries = Array.isArray(doc.entries) ? doc.entries : [];
    const next = entries.filter((item) => item && item.id !== target && item.runId !== target);
    const deleted = next.length !== entries.length;
    if (deleted) {
      const writeRes = writeAll({ version: 1, entries: next });
      if (writeRes && writeRes.ok === false) {
        return { ok: false, errorCode: 'STORAGE_WRITE_FAILED', message: 'Artifact 结果删除失败' };
      }
    }
    return { ok: true, deleted };
  }

  return {
    saveResult,
    listResults,
    getResult,
    deleteResult
  };
}

module.exports = {
  normalizeArtifactEnvelope,
  summarizeArtifactEnvelope,
  createArtifactResultsStore
};
