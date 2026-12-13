// @ts-check
'use strict';

const crypto = require('node:crypto');

const CONFIRM_INTERACTION_FIELDS = Object.freeze([
  'approvalInteraction',
  'mcp',
  'openBrowserUrl',
  'executeBrowserJavaScript',
  'captureBrowserScreenshot',
  'clickBrowserPixel',
  'readUrlContent',
  'sendCommandInput'
]);

const DEFAULT_NATIVE_GUARD_SETTINGS = Object.freeze({
  nativeAutoApproveEnabled: false,
  nativeAllowInteractionTypes: ['approvalInteraction'],
  nativeAllowCommandPrefixes: [],
  nativeCircuitBreakerLimit: 3
});

// Hard security blacklist patterns (cannot be bypassed by any allowlist)
const HARD_BLACKLIST_COMMAND_PATTERNS = [
  /(?:^|\s)rm(?:\s|$)/i,
  /(?:^|\s)-rf(?:\s|$)|(?:^|\s)-fr(?:\s|$)|--recursive/i,
  /(?:^|\s)sudo(?:\s|$)/i,
  /(?:^|\s)su(?:\s|$)/i,
  /(?:^|\s)mkfs(?:\.[a-z0-9]+)?(?:\s|$)/i,
  /(?:^|\s)dd(?:\s+if=|\s+of=|\s|$)/i,
  /(?:^|\s)(?:chmod|chown)(?:\s|$)/i,
  /(?:^|\s)(?:kill|pkill|killall)(?:\s|$)/i,
  /(?:^|\s)eval(?:\s|$)/i,
  /\b(?:curl|wget)\b[^|\n]*\|\s*(?:sh|bash|zsh)\b/i,
  /\bgit\s+push\b/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bgit\s+clean\b/i
];

// Compound shell operators / redirections / command substitution
const COMPOUND_SHELL_OPERATOR_RE = /(?:;|&&|\|\||\||>>|>|\$\(|`)/;

// Sensitive path fragments
const SENSITIVE_PATH_PATTERNS = [
  /(?:^|[\\/])\.ssh(?:[\\/]|$)/i,
  /(?:^|[\\/])\.aws(?:[\\/]|$)/i,
  /(?:^|[\\/])\.gnupg(?:[\\/]|$)/i,
  /(?:^|[\\/])\.env(?:\.[a-z0-9_-]+)?$/i,
  /(?:^|[\s"'=])~\/(?:\.ssh|\.aws|\.gnupg|\.env)/i,
  /(?:^|[\s"'=])\/etc(?:\/|$)/i,
  /(?:^|[\s"'=])\/System(?:\/|$)/i,
  /(?:^|[\s"'=])\/usr(?:\/|$)/i,
  /(?:^|[\s"'=])\/bin(?:\/|$)/i,
  /(?:^|[\s"'=])\/sbin(?:\/|$)/i
];

function parseStringList(value, fallback = []) {
  if (Array.isArray(value)) {
    return value.map((v) => String(v || '').trim()).filter(Boolean);
  }
  if (typeof value === 'string') {
    return value
      .split(/[\n,]+/)
      .map((v) => v.trim())
      .filter(Boolean);
  }
  return [...fallback];
}

function normalizeGuardSettings(raw = {}) {
  const limitRaw = Number(raw.nativeCircuitBreakerLimit);
  const limit = Number.isFinite(limitRaw) && limitRaw >= 1
    ? Math.min(20, Math.trunc(limitRaw))
    : DEFAULT_NATIVE_GUARD_SETTINGS.nativeCircuitBreakerLimit;

  return {
    nativeAutoApproveEnabled: raw.nativeAutoApproveEnabled === true,
    nativeAllowInteractionTypes: parseStringList(
      raw.nativeAllowInteractionTypes,
      DEFAULT_NATIVE_GUARD_SETTINGS.nativeAllowInteractionTypes
    ),
    nativeAllowCommandPrefixes: parseStringList(
      raw.nativeAllowCommandPrefixes,
      DEFAULT_NATIVE_GUARD_SETTINGS.nativeAllowCommandPrefixes
    ),
    nativeCircuitBreakerLimit: limit
  };
}

function normalizeCommandLine(cmd) {
  return String(cmd || '').replace(/\s+/g, ' ').trim();
}

function hasSensitivePath(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  return SENSITIVE_PATH_PATTERNS.some((re) => re.test(s));
}

function isHardBlacklistedCommand(cmd) {
  const normalized = normalizeCommandLine(cmd);
  if (!normalized) return null;
  if (COMPOUND_SHELL_OPERATOR_RE.test(normalized)) {
    return 'BLACKLIST_COMPOUND_COMMAND';
  }
  if (hasSensitivePath(normalized)) {
    return 'BLACKLIST_SENSITIVE_PATH';
  }
  for (const re of HARD_BLACKLIST_COMMAND_PATTERNS) {
    if (re.test(normalized)) {
      return 'BLACKLIST_DANGEROUS_COMMAND';
    }
  }
  return null;
}

function matchesCommandPrefix(commandLine, allowPrefixes = []) {
  const normalized = normalizeCommandLine(commandLine);
  if (!normalized) return false;
  for (const rawPrefix of allowPrefixes) {
    const prefix = normalizeCommandLine(rawPrefix);
    if (!prefix) continue;
    if (normalized === prefix || normalized.startsWith(`${prefix} `)) {
      return true;
    }
  }
  return false;
}

function buildNativeFingerprint(interaction = {}) {
  const type = String(interaction.interactionType || '').trim();
  const target = normalizeCommandLine(
    interaction.commandLine ||
    interaction.absolutePathUri ||
    interaction.url ||
    interaction.summary ||
    type
  );
  return crypto.createHash('sha256').update(`${type}|${target}`).digest('hex').slice(0, 16);
}

/**
 * Evaluate whether a native Antigravity pending interaction can be safely auto-approved.
 * Hard blacklist always takes precedence over any allowlist.
 * Never handles host ApprovalQueue high-risk records.
 *
 * @param {Record<string, any>} interaction
 * @param {Record<string, any>} [rawSettings]
 */
function evaluateNativeApprovalSafety(interaction, rawSettings = {}) {
  const settings = normalizeGuardSettings(rawSettings);
  if (!settings.nativeAutoApproveEnabled) {
    return { allowed: false, reason: 'DISABLED' };
  }
  if (!interaction || typeof interaction !== 'object') {
    return { allowed: false, reason: 'INVALID_INTERACTION' };
  }
  // Explicit guard: never auto-approve host ApprovalQueue records
  if (interaction.approvalId || interaction.source === 'approval-queue' || interaction.actionType) {
    return { allowed: false, reason: 'HOST_APPROVAL_QUEUE_FORBIDDEN' };
  }

  const interactionType = String(interaction.interactionType || '').trim();
  if (!interactionType) {
    return { allowed: false, reason: 'MISSING_INTERACTION_TYPE' };
  }

  const commandLine = normalizeCommandLine(interaction.commandLine || '');
  const absolutePathUri = String(interaction.absolutePathUri || '').trim();
  const summary = String(interaction.summary || '').trim();

  // Hard blacklist checks first (unbypassable)
  if (commandLine) {
    const cmdReason = isHardBlacklistedCommand(commandLine);
    if (cmdReason) {
      return { allowed: false, reason: cmdReason };
    }
  }
  if (summary && (COMPOUND_SHELL_OPERATOR_RE.test(summary) || HARD_BLACKLIST_COMMAND_PATTERNS.some((re) => re.test(summary)))) {
    return { allowed: false, reason: 'BLACKLIST_DANGEROUS_SUMMARY' };
  }
  if (hasSensitivePath(absolutePathUri) || hasSensitivePath(summary)) {
    return { allowed: false, reason: 'BLACKLIST_SENSITIVE_PATH' };
  }
  if (interactionType === 'filePermission' && interaction.outsideWorkspace === true) {
    return { allowed: false, reason: 'BLACKLIST_OUTSIDE_WORKSPACE' };
  }

  // Allowlist checks
  if (interactionType === 'runCommand') {
    if (!commandLine) {
      return { allowed: false, reason: 'EMPTY_COMMAND' };
    }
    if (!matchesCommandPrefix(commandLine, settings.nativeAllowCommandPrefixes)) {
      return { allowed: false, reason: 'NOT_IN_COMMAND_ALLOWLIST' };
    }
    return { allowed: true, reason: 'ALLOWLIST_COMMAND_PREFIX' };
  }

  if (!settings.nativeAllowInteractionTypes.includes(interactionType)) {
    return { allowed: false, reason: 'NOT_IN_INTERACTION_ALLOWLIST' };
  }

  return { allowed: true, reason: 'ALLOWLIST_INTERACTION_TYPE' };
}

function createNativeGuardState({
  maxConsecutiveRepeats = 3,
  windowMs = 60_000,
  nowFn = () => Date.now()
} = {}) {
  let limit = Number.isFinite(Number(maxConsecutiveRepeats)) && Number(maxConsecutiveRepeats) >= 1
    ? Math.trunc(Number(maxConsecutiveRepeats))
    : 3;
  let circuitOpen = false;
  let trippedAt = null;
  let trippedSessionId = null;
  let trippedFingerprint = null;
  let trippedReason = null;
  let totalAutoApproved = 0;
  let totalBlocked = 0;
  let totalTripped = 0;
  const recentEvents = [];
  // `${sessionId}:${fingerprint}` -> number[]
  const consecutiveHits = new Map();

  function pushAuditEntry(entry) {
    recentEvents.unshift(entry);
    if (recentEvents.length > 20) {
      recentEvents.length = 20;
    }
  }

  function setLimit(nextLimit) {
    const n = Number(nextLimit);
    if (Number.isFinite(n) && n >= 1) {
      limit = Math.min(20, Math.trunc(n));
    }
  }

  function canAutoApprove() {
    if (circuitOpen) {
      return { ok: false, reason: 'CIRCUIT_OPEN' };
    }
    return { ok: true, reason: 'OK' };
  }

  function recordAutoApprove(sessionId, fingerprint, detail = {}) {
    const nowMs = Number(nowFn()) || Date.now();
    const key = `${String(sessionId || '')}:${String(fingerprint || '')}`;
    const prev = (consecutiveHits.get(key) || []).filter((ts) => (nowMs - ts) < windowMs);
    prev.push(nowMs);
    consecutiveHits.set(key, prev);
    totalAutoApproved += 1;

    pushAuditEntry({
      at: new Date(nowMs).toISOString(),
      outcome: 'auto_approved',
      sessionId: String(sessionId || ''),
      fingerprint: String(fingerprint || ''),
      countInWindow: prev.length,
      ...detail
    });

    let tripped = false;
    if (prev.length >= limit) {
      circuitOpen = true;
      tripped = true;
      trippedAt = new Date(nowMs).toISOString();
      trippedSessionId = String(sessionId || '');
      trippedFingerprint = String(fingerprint || '');
      trippedReason = `CONSECUTIVE_REPEAT_LIMIT (${prev.length}/${limit})`;
      totalTripped += 1;
      pushAuditEntry({
        at: trippedAt,
        outcome: 'circuit_tripped',
        sessionId: trippedSessionId,
        fingerprint: trippedFingerprint,
        reason: trippedReason
      });
    }

    return { tripped, countInWindow: prev.length, limit };
  }

  function recordBlocked(sessionId, fingerprint, reason, detail = {}) {
    const nowMs = Number(nowFn()) || Date.now();
    totalBlocked += 1;
    pushAuditEntry({
      at: new Date(nowMs).toISOString(),
      outcome: 'blocked',
      sessionId: String(sessionId || ''),
      fingerprint: String(fingerprint || ''),
      reason: String(reason || 'BLOCKED'),
      ...detail
    });
  }

  function resetCircuit() {
    circuitOpen = false;
    trippedAt = null;
    trippedSessionId = null;
    trippedFingerprint = null;
    trippedReason = null;
    consecutiveHits.clear();
    return getStatus();
  }

  function getStatus() {
    return {
      circuitOpen,
      trippedAt,
      trippedSessionId,
      trippedFingerprint,
      trippedReason,
      maxConsecutiveRepeats: limit,
      totalAutoApproved,
      totalBlocked,
      totalTripped,
      recentEvents: [...recentEvents]
    };
  }

  return {
    setLimit,
    canAutoApprove,
    recordAutoApprove,
    recordBlocked,
    resetCircuit,
    getStatus
  };
}

/**
 * Submit native Antigravity approval via HandleCascadeUserInteraction.
 * Mirrors agy-daddy-plugin-telegram/src/rpc-bridge.js submitApproval contract.
 *
 * @param {any} rpc
 * @param {{ cascadeId: string, stepIndex: number, decision?: string | boolean, payload?: Record<string, any> }} opts
 */
async function submitNativeApproval(rpc, { cascadeId, stepIndex, decision = 'allow', payload = {} }) {
  if (!rpc || typeof rpc.call !== 'function') {
    throw new Error('RPC client is unavailable');
  }
  const allow = decision === true || decision === 'allow' || decision === 'approve';
  /** @type {Record<string, any>} */
  const safePayload = payload && typeof payload === 'object' ? payload : {};
  const stepsRes = await rpc.call('GetCascadeTrajectorySteps', { cascadeId });
  const steps = Array.isArray(stepsRes?.steps) ? stepsRes.steps : [];
  const step = steps.find((s, idx) => {
    const idxVal = Number.isInteger(s?.sourceTrajectoryStepInfo?.stepIndex)
      ? s.sourceTrajectoryStepInfo.stepIndex
      : (Number.isInteger(s?.stepIndex) ? s.stepIndex : idx);
    return idxVal === stepIndex;
  }) || null;

  if (step) {
    const rawSt = String(step.status || '').toUpperCase();
    const nonPending = rawSt && !rawSt.includes('PENDING') && !rawSt.includes('WAITING');
    const alreadyAnswered = Array.isArray(step.completedInteractions) && step.completedInteractions.length > 0;
    const reqIntCheck = step.requestedInteraction?.interaction || step.requestedInteraction;
    if (nonPending || alreadyAnswered || !reqIntCheck) {
      return { ok: true, alreadyResolved: true, cascadeId, stepIndex };
    }
  } else if (!safePayload?.requestedInteraction) {
    return { ok: true, alreadyResolved: true, cascadeId, stepIndex };
  }

  const reqInt = step?.requestedInteraction?.interaction
    || step?.requestedInteraction
    || safePayload?.requestedInteraction
    || {};
  const trajectoryId = step?.sourceTrajectoryStepInfo?.trajectoryId
    || safePayload?.trajectoryId
    || cascadeId;

  let interactionType = 'permission';
  /** @type {Record<string, any>} */
  let interactionBody = { allow, scope: safePayload?.scope || 'PERMISSION_SCOPE_ONCE' };
  const matchedConfirm = CONFIRM_INTERACTION_FIELDS.find((f) => reqInt[f] !== undefined);
  if (matchedConfirm) {
    interactionType = matchedConfirm;
    interactionBody = { confirm: allow };
  } else if (reqInt.filePermission !== undefined) {
    interactionType = 'filePermission';
    interactionBody = {
      allow,
      scope: safePayload?.scope || 'PERMISSION_SCOPE_ONCE',
      absolutePathUri: reqInt.filePermission?.absolutePathUri || safePayload?.absolutePathUri || ''
    };
  } else if (reqInt.runCommand !== undefined || (reqInt.permission === undefined && step?.type === 'CORTEX_STEP_TYPE_RUN_COMMAND')) {
    interactionType = 'runCommand';
    const cmd = safePayload?.submittedCommandLine || reqInt.runCommand?.proposedCommandLine || step?.runCommand?.commandLine || '';
    interactionBody = { confirm: allow, ...(cmd ? { proposedCommandLine: cmd, submittedCommandLine: cmd } : {}) };
  }

  try {
    await rpc.call('HandleCascadeUserInteraction', {
      cascadeId,
      interaction: {
        trajectoryId,
        stepIndex,
        [interactionType]: interactionBody
      }
    });
  } catch (rpcErr) {
    const msg = String(rpcErr?.message || '');
    if (/no pending|already|not waiting|failed_precondition|invalid.*step|not awaiting/i.test(msg)) {
      return { ok: true, alreadyResolved: true, cascadeId, stepIndex, interactionType };
    }
    throw rpcErr;
  }

  return { ok: true, alreadyResolved: false, cascadeId, stepIndex, interactionType };
}

module.exports = {
  CONFIRM_INTERACTION_FIELDS,
  DEFAULT_NATIVE_GUARD_SETTINGS,
  normalizeGuardSettings,
  matchesCommandPrefix,
  isHardBlacklistedCommand,
  hasSensitivePath,
  buildNativeFingerprint,
  evaluateNativeApprovalSafety,
  createNativeGuardState,
  submitNativeApproval
};
