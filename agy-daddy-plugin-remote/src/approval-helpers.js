// @ts-check
'use strict';

const path = require('node:path');

const PROTECTED_BRANCH_NAMES = new Set(['main', 'master']);
const GREEN_CI_STATES = new Set(['success', 'green', 'passed']);

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function normalizeBranchShortName(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';
  return text.replace(/^refs\/heads\//i, '').replace(/^origin\//i, '').trim();
}

function isProtectedBranchName(raw) {
  const shortName = normalizeBranchShortName(raw).toLowerCase();
  return PROTECTED_BRANCH_NAMES.has(shortName);
}

/**
 * Determine whether an ApprovalQueue record represents a critical-risk action
 * requiring explicit danger highlighting and Cloudflare Step-up PIN verification.
 */
function isCriticalApproval(record) {
  if (!isPlainObject(record)) return false;
  const actionType = String(record.actionType || '').trim();
  const payload = isPlainObject(record.payload) ? record.payload : {};

  if (String(record.riskLevel || '').trim().toLowerCase() === 'critical') {
    return true;
  }

  if (actionType === 'git.push.rollback') {
    return true;
  }

  if (actionType === 'git.push') {
    if (payload.force === true || payload.forceWithLease === true || payload.isProtected === true) {
      return true;
    }
    const branchCandidates = [
      payload.branch,
      payload.targetBranch,
      payload.remoteBranch,
      payload.ref
    ];
    if (branchCandidates.some((b) => isProtectedBranchName(b))) {
      return true;
    }
  }

  if (actionType === 'git.removeWorktree' || actionType === 'worktree.remove') {
    if (
      payload.force === true ||
      payload.dirty === true ||
      Number(payload.uncommittedCount) > 0 ||
      Number(payload.unpushedCount) > 0
    ) {
      return true;
    }
  }

  if (actionType === 'github.mergePull') {
    const overallState = payload.ciState && typeof payload.ciState === 'object'
      ? String(payload.ciState.overallState || '').trim().toLowerCase()
      : '';
    if (overallState && !GREEN_CI_STATES.has(overallState)) {
      return true;
    }
  }

  return false;
}

function collectWorktreeSessionEntries(rawState) {
  if (!rawState) return [];
  if (Array.isArray(rawState)) return rawState;
  if (!isPlainObject(rawState)) return [];
  if (Array.isArray(rawState.sessions)) return rawState.sessions;
  if (Array.isArray(rawState.worktrees)) return rawState.worktrees;
  if (Array.isArray(rawState.items)) return rawState.items;
  if (isPlainObject(rawState.byWorktree)) return Object.values(rawState.byWorktree);
  if (isPlainObject(rawState.bySession)) return Object.values(rawState.bySession);
  return [];
}

/**
 * Enrich an ApprovalQueue record with `isCritical` and optional project/branch context
 * from `state:host.worktree-sessions@1` when available, degrading gracefully to payload/worktreePath.
 */
function enrichApprovalRecord(record, worktreeSessionsState = null) {
  if (!isPlainObject(record)) return record;
  const payload = isPlainObject(record.payload) ? record.payload : {};
  const entries = collectWorktreeSessionEntries(worktreeSessionsState);

  let matched = null;
  const targetWt = typeof record.worktreePath === 'string' ? record.worktreePath.trim() : '';
  const targetSession = typeof record.sessionId === 'string' ? record.sessionId.trim() : '';

  for (const item of entries) {
    if (!isPlainObject(item)) continue;
    const itemWt = typeof item.worktreePath === 'string' ? item.worktreePath.trim() : '';
    const itemSession = typeof item.sessionId === 'string' ? item.sessionId.trim() : (typeof item.cascadeId === 'string' ? item.cascadeId.trim() : '');
    if (targetSession && itemSession && itemSession === targetSession) {
      matched = item;
      break;
    }
    if (targetWt && itemWt && itemWt === targetWt) {
      matched = item;
      break;
    }
  }

  const fallbackProject = targetWt ? path.basename(targetWt) : '';
  const projectName = String(
    matched?.projectName ||
    payload.projectName ||
    payload.repoName ||
    fallbackProject ||
    ''
  ).trim();
  const branch = String(
    matched?.branch ||
    matched?.currentBranch ||
    payload.branch ||
    payload.sourceBranch ||
    payload.headBranch ||
    ''
  ).trim();

  return {
    ...record,
    isCritical: isCriticalApproval(record),
    ...(projectName ? { projectName } : {}),
    ...(branch ? { branch } : {})
  };
}

module.exports = {
  isCriticalApproval,
  enrichApprovalRecord,
  isProtectedBranchName
};
