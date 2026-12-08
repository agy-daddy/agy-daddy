'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isExtremeRisk,
  getEffectiveRiskLevel,
  sortPendingQueue,
  shouldAutoPopup,
  getExtremeConfirmCopyKey
} = require('../src/constants');

test('isExtremeRisk classifies git.push, git.push.rollback, git.removeWorktree, and github.mergePull accurately', () => {
  // Normal push to feature branch -> NOT extreme
  assert.equal(isExtremeRisk({
    actionType: 'git.push',
    riskLevel: 'high',
    payload: { remote: 'origin', branch: 'feat/demo', force: false, forceWithLease: false }
  }), false);

  // Force push -> extreme
  assert.equal(isExtremeRisk({
    actionType: 'git.push',
    riskLevel: 'critical',
    payload: { remote: 'origin', branch: 'feat/demo', force: true }
  }), true);

  // Force with lease -> extreme
  assert.equal(isExtremeRisk({
    actionType: 'git.push',
    riskLevel: 'high',
    payload: { remote: 'origin', branch: 'feat/demo', forceWithLease: true }
  }), true);

  // Protected branch main/master -> extreme
  assert.equal(isExtremeRisk({
    actionType: 'git.push',
    riskLevel: 'high',
    payload: { remote: 'origin', branch: 'main' }
  }), true);
  assert.equal(isExtremeRisk({
    actionType: 'git.push',
    riskLevel: 'high',
    payload: { remote: 'origin', branch: 'master' }
  }), true);

  // git.push.rollback -> always extreme
  assert.equal(isExtremeRisk({
    actionType: 'git.push.rollback',
    riskLevel: 'critical',
    payload: { remote: 'origin', branch: 'feat/demo' }
  }), true);

  // git.removeWorktree / worktree.remove
  assert.equal(isExtremeRisk({
    actionType: 'git.removeWorktree',
    riskLevel: 'high',
    payload: { force: false, dirty: false, uncommittedCount: 0, unpushedCount: 0 }
  }), false);
  assert.equal(isExtremeRisk({
    actionType: 'worktree.remove',
    riskLevel: 'high',
    payload: { force: false, dirty: true, uncommittedCount: 2, unpushedCount: 0 }
  }), true);
  assert.equal(isExtremeRisk({
    actionType: 'git.removeWorktree',
    riskLevel: 'high',
    payload: { force: false, dirty: false, uncommittedCount: 0, unpushedCount: 1 }
  }), true);

  // github.mergePull: Host marks all as critical, UI lowers friction when CI is all green
  assert.equal(isExtremeRisk({
    actionType: 'github.mergePull',
    riskLevel: 'critical',
    payload: { number: 42, ciState: { overallState: 'success', passed: 5, failed: 0, pending: 0 } }
  }), false);
  assert.equal(getEffectiveRiskLevel({
    actionType: 'github.mergePull',
    riskLevel: 'critical',
    payload: { number: 42, ciState: { overallState: 'success', passed: 5, failed: 0, pending: 0 } }
  }), 'high');

  assert.equal(isExtremeRisk({
    actionType: 'github.mergePull',
    riskLevel: 'critical',
    payload: { number: 42, ciState: { overallState: 'pending', passed: 3, failed: 0, pending: 2 } }
  }), true);
  assert.equal(isExtremeRisk({
    actionType: 'github.mergePull',
    riskLevel: 'critical',
    payload: { number: 42, ciState: { overallState: 'failed', passed: 3, failed: 1, pending: 0 } }
  }), true);
});

test('sortPendingQueue orders expiring (<60s) > extreme risk > FIFO createdAt', () => {
  const now = 1_700_000_000_000;
  const normalOld = {
    approvalId: 'apr_1',
    actionType: 'git.merge',
    riskLevel: 'high',
    status: 'pending',
    createdAt: new Date(now - 50_000).toISOString(),
    expiresAt: new Date(now + 200_000).toISOString()
  };
  const extremeNew = {
    approvalId: 'apr_2',
    actionType: 'git.push',
    riskLevel: 'critical',
    payload: { force: true, branch: 'feat/a' },
    status: 'pending',
    createdAt: new Date(now - 10_000).toISOString(),
    expiresAt: new Date(now + 200_000).toISOString()
  };
  const expiringNormal = {
    approvalId: 'apr_3',
    actionType: 'git.merge',
    riskLevel: 'high',
    status: 'pending',
    createdAt: new Date(now - 5_000).toISOString(),
    expiresAt: new Date(now + 30_000).toISOString()
  };
  const normalNewer = {
    approvalId: 'apr_4',
    actionType: 'git.merge',
    riskLevel: 'high',
    status: 'pending',
    createdAt: new Date(now - 20_000).toISOString(),
    expiresAt: new Date(now + 200_000).toISOString()
  };

  const sorted = sortPendingQueue([normalNewer, normalOld, extremeNew, expiringNormal], now);
  assert.deepEqual(sorted.map((r) => r.approvalId), ['apr_3', 'apr_2', 'apr_1', 'apr_4']);
});

test('shouldAutoPopup respects focused workspace, global, extreme/expiring, and single-modal lock', () => {
  const now = 1_700_000_000_000;
  const bgNormal = {
    approvalId: 'apr_bg',
    actionType: 'git.merge',
    riskLevel: 'high',
    status: 'pending',
    worktreePath: '/repo/wt-other',
    expiresAt: new Date(now + 180_000).toISOString()
  };
  assert.equal(shouldAutoPopup(bgNormal, { activeWorktreePath: '/repo/wt-active', hasOpenModal: false, nowMs: now }), false);
  assert.equal(shouldAutoPopup(bgNormal, { activeWorktreePath: '/repo/wt-other', hasOpenModal: false, nowMs: now }), true);
  assert.equal(shouldAutoPopup(bgNormal, { activeWorktreePath: '/repo/wt-other', hasOpenModal: true, nowMs: now }), false);

  const bgExtreme = {
    ...bgNormal,
    actionType: 'git.push',
    payload: { force: true, branch: 'main' }
  };
  assert.equal(shouldAutoPopup(bgExtreme, { activeWorktreePath: '/repo/wt-active', hasOpenModal: false, nowMs: now }), true);

  const globalReq = { ...bgNormal, worktreePath: null };
  assert.equal(shouldAutoPopup(globalReq, { activeWorktreePath: '/repo/wt-active', hasOpenModal: false, nowMs: now }), true);
});

test('getExtremeConfirmCopyKey returns tailored keys per action type', () => {
  assert.equal(getExtremeConfirmCopyKey({ actionType: 'git.push', payload: { force: true } }).key, 'modal.confirm.pushForce');
  assert.equal(getExtremeConfirmCopyKey({ actionType: 'git.push', payload: { branch: 'main' } }).key, 'modal.confirm.pushProtected');
  assert.equal(getExtremeConfirmCopyKey({ actionType: 'git.push.rollback', payload: {} }).key, 'modal.confirm.pushRollback');
  assert.equal(getExtremeConfirmCopyKey({ actionType: 'git.removeWorktree', payload: { dirty: true } }).key, 'modal.confirm.removeWorktree');
  assert.equal(getExtremeConfirmCopyKey({ actionType: 'github.mergePull', payload: {} }).key, 'modal.confirm.mergePullUnhealthy');
});
