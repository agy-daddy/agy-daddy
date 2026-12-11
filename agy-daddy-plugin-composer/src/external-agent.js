// @ts-check
'use strict';

/**
 * Pure helpers for #agent external delegation, Worktree handoff cards,
 * and ApprovalQueue safety replay in agy-daddy.composer.
 */

const HEX_COLOR_RE = /^(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const PURE_DIGITS_RE = /^[0-9]+$/;

/**
 * Checks whether the caret position in `textBeforeCaret` is inside
 * a fenced code block (``` ... ```) or an unclosed inline backtick (` ... `).
 */
function isInsideCodeContext(textBeforeCaret) {
  const str = String(textBeforeCaret || '');
  // Count unescaped triple-backtick fences
  const fenceMatches = str.match(/```/g);
  if (fenceMatches && (fenceMatches.length % 2 === 1)) {
    return true;
  }
  // Check inline backticks on the current line
  const lastNewline = str.lastIndexOf('\n');
  const currentLine = lastNewline >= 0 ? str.slice(lastNewline + 1) : str;
  let inlineTicks = 0;
  for (let i = 0; i < currentLine.length; i += 1) {
    if (currentLine[i] === '`') {
      // Skip triple backtick if any
      if (currentLine.slice(i, i + 3) === '```') {
        i += 2;
        continue;
      }
      if (i === 0 || currentLine[i - 1] !== '\\') {
        inlineTicks += 1;
      }
    }
  }
  return inlineTicks % 2 === 1;
}

/**
 * Parses an external agent `#` trigger token immediately before the caret.
 * Only triggers at start-of-line or after whitespace.
 * Skips code blocks, Markdown headings (`# `), URLs (`https://...#hash`),
 * hex color values (`#fff`, `#a78bfa`), and pure issue numbers (`#123`) unless
 * an adapter explicitly matches.
 *
 * @param {string} textBeforeCaret
 * @param {Array<{ id?: string, fullId?: string, displayName?: string | Record<string, string> }>} [adapters]
 * @returns {{ query: string, startIndex: number, endIndex: number, token: string } | null}
 */
function parseExternalAgentMention(textBeforeCaret, adapters = []) {
  const str = String(textBeforeCaret || '');
  if (!str) return null;
  if (isInsideCodeContext(str)) return null;

  // Match `#` at start of string or after whitespace, followed by [a-zA-Z0-9_-]* at end of string
  const match = str.match(/(^|\s)(#([a-zA-Z0-9_-]*))$/);
  if (!match) return null;

  const leading = match[1] || '';
  const token = match[2];
  const query = (match[3] || '').toLowerCase();
  const startIndex = match.index + leading.length;
  const endIndex = str.length;

  // Empty query (`#` alone): trigger menu
  if (!query) {
    return { query, startIndex, endIndex, token };
  }

  // `agent` (or prefix of `agent`, e.g. `a`, `ag`, `age`, `agen`, `agent`) always matches
  const isAgentAliasPrefix = 'agent'.startsWith(query);
  const hasAdapterMatch = Array.isArray(adapters) && adapters.some((a) => adapterMatchesQuery(a, query));

  // Skip hex colors (#fff, #a78bfa, #123456) and pure numbers (#123) when no adapter matches
  if ((HEX_COLOR_RE.test(query) || PURE_DIGITS_RE.test(query)) && !hasAdapterMatch && !isAgentAliasPrefix) {
    return null;
  }

  // If adapters list is provided and non-empty, require at least one match or `agent` prefix
  if (Array.isArray(adapters) && adapters.length > 0 && !hasAdapterMatch && !isAgentAliasPrefix) {
    return null;
  }

  return { query, startIndex, endIndex, token };
}

function resolveAdapterLocalizedText(val, lang = 'zh-CN') {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object') {
    return String(val[lang] || val['zh-CN'] || val.en || Object.values(val)[0] || '');
  }
  return '';
}

function adapterMatchesQuery(adapter, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q || 'agent'.startsWith(q)) return true;
  const id = String(adapter?.id || '').toLowerCase();
  const fullId = String(adapter?.fullId || '').toLowerCase();
  const zh = resolveAdapterLocalizedText(adapter?.displayName, 'zh-CN').toLowerCase();
  const en = resolveAdapterLocalizedText(adapter?.displayName, 'en').toLowerCase();
  const shortAlias = id.replace(/-agent$/, '').replace(/^community\./, '');
  return (
    id.includes(q)
    || shortAlias.includes(q)
    || fullId.includes(q)
    || zh.includes(q)
    || en.includes(q)
  );
}

function filterExternalAdapters(adapters = [], query = '') {
  const list = Array.isArray(adapters) ? adapters : [];
  const q = String(query || '').trim().toLowerCase();
  if (!q || 'agent'.startsWith(q)) return list;
  return list.filter((adapter) => adapterMatchesQuery(adapter, q));
}

function stripMentionTokenFromText(fullText, mention) {
  const str = String(fullText || '');
  if (!mention || typeof mention.startIndex !== 'number' || typeof mention.endIndex !== 'number') {
    return str;
  }
  const before = str.slice(0, mention.startIndex);
  const after = str.slice(mention.endIndex);
  // Collapse double spaces left at the removal site
  if (before.endsWith(' ') && after.startsWith(' ')) {
    return before + after.slice(1);
  }
  return (before + after).replace(/^\s+/, '');
}

/** @param {Record<string, any>} [raw] */
function normalizeHandoffEnvelope(raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const runId = String(raw.runId || raw.id || '').trim();
  if (!runId) return null;
  const status = ['completed', 'partial', 'blocked', 'error'].includes(raw.status)
    ? raw.status
    : 'completed';
  const changedFiles = Array.isArray(raw.changedFiles)
    ? raw.changedFiles.map((f) => String(f || '').trim()).filter(Boolean)
    : [];
  const rawDiff = raw.diffStat && typeof raw.diffStat === 'object' ? raw.diffStat : {};
  const diffStat = {
    filesChanged: Number.isFinite(Number(rawDiff.filesChanged)) ? Number(rawDiff.filesChanged) : changedFiles.length,
    additions: Number.isFinite(Number(rawDiff.additions)) ? Number(rawDiff.additions) : 0,
    deletions: Number.isFinite(Number(rawDiff.deletions)) ? Number(rawDiff.deletions) : 0,
    summary: String(rawDiff.summary || '').trim()
  };

  return {
    id: runId,
    runId,
    sessionId: String(raw.sessionId || '').trim(),
    chatSessionId: String(raw.chatSessionId || '').trim(),
    adapterId: String(raw.adapterId || 'external-agent').trim(),
    title: String(raw.title || '').trim(),
    status,
    summary: String(raw.summary || '').trim(),
    verification: Array.isArray(raw.verification) ? raw.verification.map((x) => String(x || '').trim()).filter(Boolean) : [],
    remainingRisks: Array.isArray(raw.remainingRisks) ? raw.remainingRisks.map((x) => String(x || '').trim()).filter(Boolean) : [],
    followUpSuggestions: Array.isArray(raw.followUpSuggestions) ? raw.followUpSuggestions.map((x) => String(x || '').trim()).filter(Boolean) : [],
    changedFiles,
    diffStat,
    worktreePath: String(raw.worktreePath || '').trim(),
    branch: raw.branch ? String(raw.branch).trim() : null,
    baseSha: raw.baseSha ? String(raw.baseSha).trim() : null,
    headSha: raw.headSha ? String(raw.headSha).trim() : null,
    recoveryPointId: raw.recoveryPointId ? String(raw.recoveryPointId).trim() : null,
    artifacts: Array.isArray(raw.artifacts) ? raw.artifacts.slice(0, 20) : [],
    createdAt: String(raw.createdAt || new Date().toISOString()),
    durationMs: Number.isFinite(Number(raw.durationMs)) ? Number(raw.durationMs) : undefined
  };
}

/**
 * Builds a controlled 3–8 line reference brief for inserting into composer.editor
 * (never auto-sent).
 */
/** @param {Record<string, any>} [envelope] @param {string} [locale] */
function buildDelegationReferenceText(envelope = {}, locale = 'zh-CN') {
  const isEn = String(locale || '').toLowerCase().startsWith('en');
  /** @type {Record<string, any>} */
  const env = normalizeHandoffEnvelope(envelope) || {};
  const lines = [];
  const agentName = env.adapterId || 'external-agent';
  const statusLabel = env.status || 'completed';
  lines.push(`[Handoff: ${agentName} · ${statusLabel}]${env.title ? ` ${env.title}` : ''}`);

  const summaryClean = String(env.summary || '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (summaryClean) {
    lines.push(`${isEn ? 'Summary' : '摘要'}: ${summaryClean.length > 220 ? `${summaryClean.slice(0, 217)}...` : summaryClean}`);
  }

  const pointerParts = [];
  if (env.branch) pointerParts.push(`branch=${env.branch}`);
  if (env.worktreePath) pointerParts.push(`worktree=${env.worktreePath}`);
  if (pointerParts.length > 0) {
    lines.push(`${isEn ? 'Location' : '位置'}: ${pointerParts.join(' · ')}`);
  }

  const files = Array.isArray(env.changedFiles) ? env.changedFiles : [];
  if (files.length > 0) {
    const preview = files.slice(0, 3).join(', ');
    const more = files.length > 3 ? (isEn ? ` (+${files.length - 3} more, ${files.length} files)` : ` 等 ${files.length} 个文件`) : '';
    lines.push(`${isEn ? 'Changes' : '变更'}: ${preview}${more}`);
  } else if (env.diffStat?.summary) {
    lines.push(`${isEn ? 'Changes' : '变更'}: ${env.diffStat.summary}`);
  }

  if (Array.isArray(env.remainingRisks) && env.remainingRisks.length > 0) {
    lines.push(`${isEn ? 'Remaining Risks' : '遗留风险'}: ${env.remainingRisks[0]}`);
  }

  return lines.slice(0, 8).join('\n');
}

function computeActionFingerprint(sessionId, btnText, contextText) {
  const raw = `${String(sessionId || '').trim()}\0${String(btnText || '').trim()}\0${String(contextText || '').replace(/\s+/g, ' ').trim()}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < raw.length; i += 1) {
    const c = raw.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `act_${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}`;
}

function resolveHighRiskLevel(labels = []) {
  const list = Array.isArray(labels) ? labels : [];
  for (const label of list) {
    const s = String(label || '').toLowerCase();
    if (s.includes('rm -r') || s.includes('sudo') || s.includes('mkfs') || s.includes('drop')) {
      return 'critical';
    }
  }
  return 'high';
}

function verifyApprovalReplay({
  requestedSessionId = '',
  currentSessionId = '',
  buttonEl = null,
  requestedContextText = '',
  currentContextText = ''
} = {}) {
  const reqSid = String(requestedSessionId || '').trim();
  const curSid = String(currentSessionId || '').trim();
  if (reqSid !== curSid) {
    return { ok: false, reason: 'session_changed' };
  }
  if (!buttonEl || buttonEl.isConnected === false || buttonEl.disabled) {
    return { ok: false, reason: 'button_unavailable' };
  }
  if (typeof buttonEl.click !== 'function') {
    return { ok: false, reason: 'button_not_clickable' };
  }
  const reqTxt = String(requestedContextText || '').replace(/\s+/g, ' ').trim();
  const curTxt = String(currentContextText || '').replace(/\s+/g, ' ').trim();
  if (reqTxt !== curTxt) {
    return { ok: false, reason: 'context_text_drifted' };
  }
  return { ok: true };
}

module.exports = {
  isInsideCodeContext,
  parseExternalAgentMention,
  resolveAdapterLocalizedText,
  adapterMatchesQuery,
  filterExternalAdapters,
  stripMentionTokenFromText,
  normalizeHandoffEnvelope,
  buildDelegationReferenceText,
  computeActionFingerprint,
  resolveHighRiskLevel,
  verifyApprovalReplay
};
