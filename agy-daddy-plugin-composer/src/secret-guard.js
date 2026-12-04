'use strict';

const SECRET_GUARD_ACTIONS = Object.freeze(['prompt', 'auto-redact']);

const DEFAULT_SECRET_GUARD_SETTINGS = Object.freeze({
  secretGuardEnabled: true,
  secretGuardAction: 'prompt',
  secretGuardWhitelist: Object.freeze([])
});

function normalizeWhitelist(raw) {
  if (!raw) return [];
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[\r\n,]+/)
      : [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const val = String(item ?? '').trim();
    if (!val || seen.has(val)) continue;
    seen.add(val);
    out.push(val);
  }
  return out;
}

function normalizeSecretGuardAction(action) {
  return action === 'auto-redact' ? 'auto-redact' : 'prompt';
}

function computeLineCol(text, offset) {
  const safeOffset = Math.max(0, Math.min(Number(offset) || 0, text.length));
  let line = 1;
  let lastNewline = -1;
  for (let i = 0; i < safeOffset; i += 1) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
      lastNewline = i;
    }
  }
  return {
    line,
    col: safeOffset - lastNewline
  };
}

function isMatchWhitelisted(text, match, whitelist) {
  if (!Array.isArray(whitelist) || whitelist.length === 0) return false;
  const ruleId = String(match?.ruleId || '').trim().toLowerCase();
  const type = String(match?.type || '').trim().toLowerCase();
  const rawSpan = typeof text === 'string' && Number.isInteger(match?.start) && Number.isInteger(match?.end)
    ? text.slice(match.start, match.end)
    : '';
  for (const entry of whitelist) {
    const trimmed = String(entry || '').trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (lower === ruleId || lower === type) return true;
    if (rawSpan && (rawSpan === trimmed || (trimmed.length >= 4 && rawSpan.includes(trimmed)))) {
      return true;
    }
  }
  return false;
}

function buildMaskedText(text, keptMatches, redactor, hadWhitelisted) {
  if (!keptMatches.length) return text;
  if (!hadWhitelisted && redactor && typeof redactor.redact === 'function') {
    try {
      return redactor.redact(text, { mode: 'partial' });
    } catch {}
  }
  // Right-to-left splice so character offsets remain valid when some matches were whitelisted
  const sortedDesc = [...keptMatches].sort((a, b) => b.start - a.start);
  let out = text;
  for (const m of sortedDesc) {
    const rawSpan = out.slice(m.start, m.end);
    let replacement = m.matchPreview || '<REDACTED>';
    if (redactor && typeof redactor.redact === 'function') {
      try {
        const partial = redactor.redact(rawSpan, { mode: 'partial' });
        if (partial && partial !== rawSpan) {
          replacement = partial;
        }
      } catch {}
    }
    out = out.slice(0, m.start) + replacement + out.slice(m.end);
  }
  return out;
}

/**
 * Scan composer draft text using the host-provided redactor SDK.
 * Never returns raw secret values; only masked previews and locations.
 */
function scanDraftForSecrets(text, redactor, options = {}) {
  const source = typeof text === 'string' ? text : String(text ?? '');
  if (!source.trim() || !redactor || typeof redactor.detect !== 'function') {
    return {
      hasSecrets: false,
      matches: [],
      whitelistedCount: 0,
      maskedText: source
    };
  }

  let detected;
  try {
    detected = redactor.detect(source);
  } catch {
    return {
      hasSecrets: false,
      matches: [],
      whitelistedCount: 0,
      maskedText: source
    };
  }

  if (!Array.isArray(detected) || detected.length === 0) {
    return {
      hasSecrets: false,
      matches: [],
      whitelistedCount: 0,
      maskedText: source
    };
  }

  const whitelist = normalizeWhitelist(options.whitelist);
  const kept = [];
  let whitelistedCount = 0;

  for (const m of detected) {
    if (!m || typeof m.start !== 'number' || typeof m.end !== 'number') continue;
    if (isMatchWhitelisted(source, m, whitelist)) {
      whitelistedCount += 1;
      continue;
    }
    const { line, col } = computeLineCol(source, m.start);
    kept.push({
      ruleId: String(m.ruleId || m.type || 'secret'),
      type: String(m.type || m.ruleId || 'secret'),
      category: String(m.category || 'secret'),
      start: m.start,
      end: m.end,
      length: typeof m.length === 'number' ? m.length : (m.end - m.start),
      line,
      col,
      confidence: String(m.confidence || 'high'),
      matchPreview: String(m.matchPreview || '<REDACTED>')
    });
  }

  if (kept.length === 0) {
    return {
      hasSecrets: false,
      matches: [],
      whitelistedCount,
      maskedText: source
    };
  }

  const maskedText = buildMaskedText(source, kept, redactor, whitelistedCount > 0);
  return {
    hasSecrets: true,
    matches: kept,
    whitelistedCount,
    maskedText
  };
}

module.exports = {
  SECRET_GUARD_ACTIONS,
  DEFAULT_SECRET_GUARD_SETTINGS,
  normalizeWhitelist,
  normalizeSecretGuardAction,
  computeLineCol,
  isMatchWhitelisted,
  scanDraftForSecrets
};
