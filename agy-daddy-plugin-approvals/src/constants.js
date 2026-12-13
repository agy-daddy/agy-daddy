// @ts-check
'use strict';

const PLUGIN_ID = 'agy-daddy.approvals';
const TOPBAR_UNIT_ID = 'approvals';
const COMMAND_OPEN_CENTER = 'approvals.openCenter';

const TOPIC_APPROVAL_REQUESTED = 'host:approval-requested@1';
const TOPIC_APPROVAL_RESOLVED = 'host:approval-resolved@1';
const STATE_HOST_APPROVALS = 'state:host.approvals@1';

const EXPIRING_SOON_MS = 60_000;
const RESOLVED_BANNER_MS = 1_500;
const TOAST_DURATION_MS = 3_000;

const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  backgroundToastEnabled: true,
  autoCollapseOnResolve: true,
  nativeAutoApproveEnabled: false,
  nativeAllowInteractionTypes: 'approvalInteraction',
  nativeAllowCommandPrefixes: '',
  nativeCircuitBreakerLimit: 3
});

const PROTECTED_BRANCHES = new Set(['main', 'master']);

function normalizeActionType(actionType) {
  const raw = String(actionType || '').trim();
  if (raw === 'worktree.remove') return 'git.removeWorktree';
  return raw;
}

function isProtectedBranch(branch) {
  return PROTECTED_BRANCHES.has(String(branch || '').trim().toLowerCase());
}

function isMergePullCiAllGreen(payload = {}) {
  const ci = payload?.ciState && typeof payload.ciState === 'object' ? payload.ciState : null;
  if (!ci) return false;
  const state = String(ci.overallState || '').trim().toLowerCase();
  if (state !== 'success' && state !== 'passed' && state !== 'green') return false;
  if (Number(ci.failed) > 0 || Number(ci.pending) > 0) return false;
  return true;
}

/**
 * Determine whether an approval request requires extreme-risk confirmation gate (2A).
 * @param {Record<string, any>} record
 * @returns {boolean}
 */
function isExtremeRisk(record) {
  if (!record || typeof record !== 'object') return false;
  const action = normalizeActionType(record.actionType);
  const payload = record.payload && typeof record.payload === 'object' ? record.payload : {};

  if (action === 'git.push.rollback') {
    return true;
  }
  if (action === 'git.push') {
    if (payload.force === true || payload.forceWithLease === true) return true;
    if (isProtectedBranch(payload.branch)) return true;
    return String(record.riskLevel || '').toLowerCase() === 'critical';
  }
  if (action === 'git.removeWorktree') {
    if (
      payload.force === true ||
      payload.dirty === true ||
      Number(payload.uncommittedCount) > 0 ||
      Number(payload.unpushedCount) > 0
    ) {
      return true;
    }
    return String(record.riskLevel || '').toLowerCase() === 'critical';
  }
  if (action === 'github.mergePull') {
    // Host marks all mergePull as critical; UI lowers friction to normal high-risk when CI is explicitly all green.
    return !isMergePullCiAllGreen(payload);
  }
  return String(record.riskLevel || '').toLowerCase() === 'critical';
}

function getEffectiveRiskLevel(record) {
  if (isExtremeRisk(record)) return 'critical';
  const raw = String(record?.riskLevel || 'high').toLowerCase();
  if (raw === 'critical') return 'high';
  return ['high', 'medium', 'low'].includes(raw) ? raw : 'high';
}

function getRemainingMs(record, nowMs = Date.now()) {
  const exp = Date.parse(record?.expiresAt || '');
  if (!Number.isFinite(exp)) return Number.POSITIVE_INFINITY;
  return Math.max(0, exp - nowMs);
}

function isExpiringSoon(record, nowMs = Date.now()) {
  const rem = getRemainingMs(record, nowMs);
  return Number.isFinite(rem) && rem < EXPIRING_SOON_MS;
}

/**
 * Priority sort: expiring (< 60s) > extreme risk > FIFO (createdAt ascending).
 */
function compareApprovals(a, b, nowMs = Date.now()) {
  const aExp = isExpiringSoon(a, nowMs) ? 1 : 0;
  const bExp = isExpiringSoon(b, nowMs) ? 1 : 0;
  if (aExp !== bExp) return bExp - aExp;

  const aExt = isExtremeRisk(a) ? 1 : 0;
  const bExt = isExtremeRisk(b) ? 1 : 0;
  if (aExt !== bExt) return bExt - aExt;

  const aCreated = Date.parse(a?.createdAt || '') || 0;
  const bCreated = Date.parse(b?.createdAt || '') || 0;
  if (aCreated !== bCreated) return aCreated - bCreated;

  return String(a?.approvalId || '').localeCompare(String(b?.approvalId || ''));
}

function sortPendingQueue(records = [], nowMs = Date.now()) {
  return [...(Array.isArray(records) ? records : [])]
    .filter((r) => r && r.status === 'pending')
    .sort((a, b) => compareApprovals(a, b, nowMs));
}

function normalizePathForMatch(p) {
  return String(p || '').trim().replace(/[\\/]+$/, '').toLowerCase();
}

/**
 * Decide whether a newly arrived pending approval should open/pop the single modal
 * or stay as a background badge + non-blocking toast (3A).
 */
function shouldAutoPopup(record, { activeWorktreePath = '', hasOpenModal = false, nowMs = Date.now() } = {}) {
  if (!record || record.status !== 'pending') return false;
  if (hasOpenModal) return false;
  if (!record.worktreePath) return true;
  if (isExtremeRisk(record) || isExpiringSoon(record, nowMs)) return true;

  const focused = normalizePathForMatch(activeWorktreePath);
  const target = normalizePathForMatch(record.worktreePath);
  if (!focused) return true;
  return focused === target || focused.startsWith(`${target}/`) || target.startsWith(`${focused}/`);
}

function shortOid(oid) {
  const s = String(oid || '').trim();
  return s ? s.slice(0, 7) : '—';
}

function formatCountdown(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getExtremeConfirmCopyKey(record) {
  const action = normalizeActionType(record?.actionType);
  const payload = record?.payload || {};
  if (action === 'git.push.rollback') {
    return { key: 'modal.confirm.pushRollback', vars: {} };
  }
  if (action === 'git.push') {
    if (payload.force || payload.forceWithLease) {
      return { key: 'modal.confirm.pushForce', vars: {} };
    }
    if (isProtectedBranch(payload.branch)) {
      return { key: 'modal.confirm.pushProtected', vars: { branch: payload.branch } };
    }
  }
  if (action === 'git.removeWorktree') {
    return { key: 'modal.confirm.removeWorktree', vars: {} };
  }
  if (action === 'github.mergePull') {
    return { key: 'modal.confirm.mergePullUnhealthy', vars: {} };
  }
  return { key: 'modal.confirm.criticalGeneric', vars: {} };
}

module.exports = {
  PLUGIN_ID,
  TOPBAR_UNIT_ID,
  COMMAND_OPEN_CENTER,
  TOPIC_APPROVAL_REQUESTED,
  TOPIC_APPROVAL_RESOLVED,
  STATE_HOST_APPROVALS,
  EXPIRING_SOON_MS,
  RESOLVED_BANNER_MS,
  TOAST_DURATION_MS,
  DEFAULT_SETTINGS,
  normalizeActionType,
  isProtectedBranch,
  isMergePullCiAllGreen,
  isExtremeRisk,
  getEffectiveRiskLevel,
  getRemainingMs,
  isExpiringSoon,
  compareApprovals,
  sortPendingQueue,
  shouldAutoPopup,
  shortOid,
  formatCountdown,
  getExtremeConfirmCopyKey
};
