// @ts-check
'use strict';

const COMMIT_TYPES = Object.freeze([
  'feat',
  'fix',
  'docs',
  'refactor',
  'style',
  'test',
  'chore'
]);

const CONVENTIONAL_RE = /^(feat|fix|docs|refactor|style|test|chore|build|ci|perf|revert)(\([a-z0-9._/-]+\))?!?:\s+.+/i;

const SECRET_PATTERNS = [
  /\bgh[pousr]_[A-Za-z0-9_]{16,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{12,}=*/gi,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  /(\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\b\s*[:=]\s*["']?)[^\s"';,]{6,}/gi
];

function redactSensitiveDiff(diffText = '') {
  let out = String(diffText || '');
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, (match, prefix) => (prefix ? `${prefix}[REDACTED]` : '[REDACTED]'));
  }
  return out;
}

function truncateDiffForPrompt(diffText = '', maxChars = 6000) {
  const clean = redactSensitiveDiff(diffText).replace(/\r\n?/g, '\n');
  if (clean.length <= maxChars) return clean;
  const slice = clean.slice(0, maxChars);
  const lastNl = slice.lastIndexOf('\n');
  const cut = lastNl > maxChars * 0.5 ? slice.slice(0, lastNl) : slice;
  return `${cut}\n... [truncated]`;
}

function extractIssueIdFromBranch(branch = '') {
  const m = String(branch || '').match(/\b([A-Z]{2,10}-\d+)\b/i);
  return m ? m[1].toUpperCase() : '';
}

function normalizeScopeSegment(segment = '') {
  const raw = String(segment || '').trim();
  if (!raw || raw.startsWith('.')) return '';
  return raw
    .replace(/^agy-daddy-/, '')
    .replace(/[^a-z0-9._-]/gi, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
}

function inferScopeFromFiles(files = []) {
  if (!Array.isArray(files) || files.length === 0) return '';
  const counts = new Map();
  for (const f of files) {
    const rel = String(typeof f === 'string' ? f : (f?.relPath || f?.path || '')).replace(/\\/g, '/').trim();
    if (!rel) continue;
    const parts = rel.split('/').filter(Boolean);
    if (parts.length <= 1) continue;
    let candidate = normalizeScopeSegment(parts[0]);
    if ((parts[0] === 'packages' || parts[0] === 'apps' || parts[0] === 'plugins') && parts.length > 2) {
      candidate = normalizeScopeSegment(parts[1]);
    }
    if (!candidate) continue;
    counts.set(candidate, (counts.get(candidate) || 0) + 1);
  }
  if (counts.size === 0) return '';
  let best = '';
  let bestCount = 0;
  for (const [k, v] of counts.entries()) {
    if (v > bestCount) {
      best = k;
      bestCount = v;
    }
  }
  return bestCount >= Math.ceil(files.length / 2) ? best : '';
}

function inferCommitTypeFromFiles(files = [], branch = '') {
  const b = String(branch || '').toLowerCase();
  if (/^(fix|bugfix|hotfix)\//.test(b)) return 'fix';
  if (/^docs?\//.test(b)) return 'docs';
  if (/^refactor\//.test(b)) return 'refactor';
  if (!Array.isArray(files) || files.length === 0) return 'chore';

  const paths = files.map((f) => String(typeof f === 'string' ? f : (f?.relPath || f?.path || '')).toLowerCase()).filter(Boolean);
  if (paths.length === 0) return 'chore';

  if (paths.every((p) => p.endsWith('.md') || p.includes('/docs/') || p.startsWith('docs/'))) return 'docs';
  if (paths.every((p) => /(?:^|\/)test\/|\.test\.[cm]?[jt]sx?$|\.spec\.[cm]?[jt]sx?$/.test(p))) return 'test';
  if (paths.every((p) => p.endsWith('.css') || p.endsWith('/styles.js') || p === 'styles.js')) return 'style';
  if (paths.every((p) => p.endsWith('package.json') || p.endsWith('registry.json') || p.startsWith('.github/'))) return 'chore';
  return 'feat';
}

function generateLocalCommitDraft({ files = [], branch = '', type = '' } = {}) {
  const safeType = COMMIT_TYPES.includes(type) ? type : inferCommitTypeFromFiles(files, branch);
  const scope = inferScopeFromFiles(files);
  const issueId = extractIssueIdFromBranch(branch);
  const prefix = scope ? `${safeType}(${scope})` : safeType;

  const names = (Array.isArray(files) ? files : [])
    .map((f) => {
      const rel = String(typeof f === 'string' ? f : (f?.relPath || f?.path || '')).trim();
      return rel ? rel.split('/').pop() : '';
    })
    .filter(Boolean);

  let actionSummary = 'update staged changes';
  if (names.length === 1) {
    actionSummary = `update ${names[0]}`;
  } else if (names.length === 2) {
    actionSummary = `update ${names[0]} and ${names[1]}`;
  } else if (names.length > 2) {
    actionSummary = `update ${names.length} files (${names.slice(0, 2).join(', ')})`;
  }

  const issueSuffix = issueId ? ` (${issueId})` : '';
  const subject = `${prefix}: ${actionSummary}${issueSuffix}`.slice(0, 100);
  const bodyLines = [];
  if (names.length > 2) {
    for (const f of (Array.isArray(files) ? files.slice(0, 6) : [])) {
      const rel = String(typeof f === 'string' ? f : (f?.relPath || f?.path || '')).trim();
      if (rel) bodyLines.push(`- ${rel}`);
    }
    if (files.length > 6) {
      bodyLines.push(`- ...and ${files.length - 6} more files`);
    }
  }
  const body = bodyLines.join('\n');
  const message = body ? `${subject}\n\n${body}` : subject;

  return {
    type: safeType,
    scope,
    subject,
    body,
    message
  };
}

function validateConventionalCommit(message = '') {
  const firstLine = String(message || '').replace(/\r\n?/g, '\n').split('\n')[0].trim();
  if (!firstLine) {
    return { valid: false, reason: 'EMPTY' };
  }
  if (!CONVENTIONAL_RE.test(firstLine)) {
    return { valid: false, reason: 'FORMAT' };
  }
  return { valid: true, reason: '' };
}

function buildCommitMessagePrompt({ files = [], branch = '', diffText = '', preferredType = '' } = {}) {
  const fileSummary = (Array.isArray(files) ? files : [])
    .slice(0, 25)
    .map((f) => {
      const rel = typeof f === 'string' ? f : (f?.relPath || f?.path || '');
      const st = typeof f === 'object' && f?.status ? f.status : 'M';
      const adds = typeof f === 'object' && Number.isFinite(f?.additions) ? `+${f.additions}` : '';
      const dels = typeof f === 'object' && Number.isFinite(f?.deletions) ? `-${f.deletions}` : '';
      return `${st} ${rel} ${adds} ${dels}`.trim();
    })
    .filter(Boolean)
    .join('\n');

  const safeDiff = truncateDiffForPrompt(diffText, 6000);
  const typeHint = COMMIT_TYPES.includes(preferredType) ? `Preferred type: ${preferredType}\n` : '';
  const issueId = extractIssueIdFromBranch(branch);
  const issueHint = issueId ? `Branch issue reference: ${issueId}\n` : '';

  return [
    'Generate a concise Conventional Commits message for the staged Git changes below.',
    'Rules:',
    '1. Output ONLY the commit message (no markdown code fences, no explanations, no quotes).',
    '2. First line: <type>(<scope>): <subject> (<= 72 chars, imperative mood). Allowed types: feat, fix, docs, refactor, style, test, chore.',
    '3. Optionally add a blank line followed by up to 3 concise "- " bullet points if multiple distinct changes exist.',
    branch ? `Branch: ${branch}` : '',
    typeHint.trim(),
    issueHint.trim(),
    '',
    'Staged files:',
    fileSummary || '(none)',
    '',
    'Staged diff (truncated & redacted):',
    safeDiff || '(empty)'
  ].filter((line) => line !== undefined && line !== null).join('\n');
}

function cleanCommitMessageOutput(raw = '') {
  let out = String(raw || '').replace(/\r\n?/g, '\n').trim();
  if (!out) return '';

  const fenceMatch = out.match(/^```[a-z0-9_-]*\n([\s\S]*?)\n```$/i);
  if (fenceMatch) {
    out = fenceMatch[1].trim();
  }
  out = out.replace(/^["'`]+|["'`]+$/g, '').trim();

  const lines = out.split('\n').map((l) => l.replace(/\s+$/g, ''));
  const startIdx = lines.findIndex((l) => CONVENTIONAL_RE.test(l.trim()));
  if (startIdx > 0) {
    out = lines.slice(startIdx).join('\n').trim();
  }

  const finalLines = out.split('\n');
  const firstLine = (finalLines[0] || '').trim();
  if (!firstLine) return '';
  if (!CONVENTIONAL_RE.test(firstLine)) {
    return '';
  }

  const bodyLines = finalLines.slice(1).join('\n').trim();
  return bodyLines ? `${firstLine}\n\n${bodyLines}` : firstLine;
}

function scoreCommitModelCandidate(entry, isDefaultOverride = false) {
  const mid = String(entry?.modelId || '').toLowerCase();
  const label = String(entry?.label || '').toLowerCase();
  const model = String(entry?.model || '').toLowerCase();
  const text = `${mid} ${label} ${model}`;
  const remaining = entry?.remainingFraction;
  const exhaustedPenalty = (typeof remaining === 'number' && Number.isFinite(remaining) && remaining <= 0) ? 200 : 0;

  let baseScore = 50;
  if (text.includes('orchestrator')) {
    baseScore = 90;
  } else if (text.includes('flash')) {
    if (text.includes('low') || text.includes('lite')) baseScore = 10;
    else if (text.includes('medium')) baseScore = 15;
    else if (text.includes('high') || text.includes('xhigh')) baseScore = 24;
    else baseScore = 18;
  } else if (text.includes('sonnet') && text.includes('low')) {
    baseScore = 20;
  } else if (/\b(?:haiku|mini|lite)\b|gpt[-_]oss/i.test(text)) {
    baseScore = 22;
  } else if (/\blow\b|\(low\)|-low\b|_low\b/.test(text)) {
    baseScore = 26;
  } else if (/\bmedium\b|\(medium\)|-medium\b|_medium\b/.test(text)) {
    baseScore = 36;
  } else if (/\bxhigh\b|\(xhigh\)|-xhigh\b|_xhigh\b/.test(text)) {
    baseScore = 72;
  } else if (/\bhigh\b|\(high\)|-high\b|_high\b/.test(text)) {
    baseScore = 62;
  } else if (isDefaultOverride) {
    baseScore = 44;
  }

  return baseScore + exhaustedPenalty;
}

function detectCommitModelFamily(entry) {
  const text = `${entry?.modelId || ''} ${entry?.label || ''} ${entry?.model || ''}`.toLowerCase();
  if (text.includes('orchestrator')) return 'orchestrator';
  if (text.includes('claude') || text.includes('sonnet') || text.includes('opus') || text.includes('haiku')) return 'claude';
  if (text.includes('gpt') || text.includes('openai')) return 'openai';
  if (text.includes('flash')) return 'gemini-flash';
  if (text.includes('gemini')) return 'gemini';
  return 'other';
}

function pickCrossFamilyCandidates(sorted, byModel, primaryOverride) {
  if (sorted.length <= 4) {
    return sorted.map(({ model, modelId, label, family, score }) => ({ model, modelId, label, family, score }));
  }
  const picked = [];
  const pickedModels = new Set();
  const pushItem = (item) => {
    if (!item || pickedModels.has(item.model)) return;
    pickedModels.add(item.model);
    picked.push(item);
  };

  pushItem(sorted[0]);
  const crossFamily = sorted.find((it) => !pickedModels.has(it.model) && it.family !== sorted[0].family && it.score < 200);
  if (crossFamily) pushItem(crossFamily);
  for (const it of sorted) {
    if (picked.length >= 3) break;
    pushItem(it);
  }
  if (primaryOverride && !pickedModels.has(primaryOverride) && byModel.has(primaryOverride)) {
    pushItem(byModel.get(primaryOverride));
  }
  for (const it of sorted) {
    if (picked.length >= 4) break;
    pushItem(it);
  }
  return picked.map(({ model, modelId, label, family, score }) => ({ model, modelId, label, family, score }));
}

function buildCommitModelCandidates(cfgData) {
  if (!cfgData || typeof cfgData !== 'object') return [];
  const configs = Array.isArray(cfgData.clientModelConfigs) ? cfgData.clientModelConfigs : [];
  const primaryOverride = String(cfgData.defaultOverrideModelConfig?.modelOrAlias?.model || '').trim();
  const byModel = new Map();

  configs.forEach((c, idx) => {
    const model = String(c?.modelOrAlias?.model || '').trim();
    if (!model || byModel.has(model)) return;
    const item = {
      model,
      modelId: String(c?.modelId || '').trim(),
      label: String(c?.label || c?.modelId || model).trim(),
      remainingFraction: typeof c?.quotaInfo?.remainingFraction === 'number' ? c.quotaInfo.remainingFraction : null,
      isDefaultOverride: model === primaryOverride,
      idx
    };
    item.score = scoreCommitModelCandidate(item, item.isDefaultOverride);
    item.family = detectCommitModelFamily(item);
    byModel.set(model, item);
  });

  if (primaryOverride && !byModel.has(primaryOverride)) {
    const item = {
      model: primaryOverride,
      modelId: '',
      label: primaryOverride,
      remainingFraction: null,
      isDefaultOverride: true,
      idx: configs.length
    };
    item.score = scoreCommitModelCandidate(item, true);
    item.family = detectCommitModelFamily(item);
    byModel.set(primaryOverride, item);
  }

  const sorted = Array.from(byModel.values()).sort((a, b) => (a.score - b.score) || (a.idx - b.idx));
  return pickCrossFamilyCandidates(sorted, byModel, primaryOverride);
}

function selectCommitModelCandidates(availableModels = [], quotaSnap = null) {
  const models = Array.isArray(availableModels) ? availableModels : [];
  const quotaItems = Array.isArray(quotaSnap?.models) ? quotaSnap.models : [];
  const quotaMap = new Map();
  for (const q of quotaItems) {
    const key = String(q?.modelId || q?.model || '').trim();
    if (key) quotaMap.set(key, q);
  }

  const byModel = new Map();
  models.forEach((m, idx) => {
    const model = String(m?.model || m?.modelEnum || m?.id || '').trim();
    if (!model || byModel.has(model)) return;
    const q = quotaMap.get(model) || quotaMap.get(String(m?.modelId || '').trim());
    const remainingFraction = typeof q?.remainingFraction === 'number'
      ? q.remainingFraction
      : (typeof m?.remainingFraction === 'number' ? m.remainingFraction : null);
    const item = {
      model,
      modelId: String(m?.modelId || '').trim(),
      label: String(m?.displayName || m?.label || model).trim(),
      remainingFraction,
      idx
    };
    item.score = scoreCommitModelCandidate(item, false);
    item.family = detectCommitModelFamily(item);
    byModel.set(model, item);
  });

  const sorted = Array.from(byModel.values()).sort((a, b) => (a.score - b.score) || (a.idx - b.idx));
  return pickCrossFamilyCandidates(sorted, byModel, '');
}

module.exports = {
  COMMIT_TYPES,
  redactSensitiveDiff,
  truncateDiffForPrompt,
  extractIssueIdFromBranch,
  inferScopeFromFiles,
  inferCommitTypeFromFiles,
  generateLocalCommitDraft,
  validateConventionalCommit,
  buildCommitMessagePrompt,
  cleanCommitMessageOutput,
  scoreCommitModelCandidate,
  buildCommitModelCandidates,
  selectCommitModelCandidates
};
