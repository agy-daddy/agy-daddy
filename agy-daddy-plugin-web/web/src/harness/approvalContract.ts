import type { TranslateFn } from '../i18n';
import type { ApprovalRecord } from '../types';

export type ApprovalRiskTier = 'extreme' | 'standard';

export type ApprovalCardDetails =
  | {
      kind: 'git.push';
      remote: string;
      branch: string;
      isProtectedBranch: boolean;
      force: boolean;
      forceWithLease: boolean;
      isRollback: boolean;
      branchOid: string;
      remoteOid: string;
      commitSummary: string;
    }
  | {
      kind: 'git.merge';
      sourceBranch: string;
      targetBranch: string;
      strategy: string;
      noFf: boolean;
      squash: boolean;
      filesChanged: number | null;
      insertions: number | null;
      deletions: number | null;
      conflictCount: number | null;
    }
  | {
      kind: 'git.removeWorktree';
      worktreePath: string;
      branch: string;
      uncommittedCount: number;
      unpushedCount: number;
      force: boolean;
    }
  | {
      kind: 'github.mergePull';
      pullNumber: number | string;
      title: string;
      headBranch: string;
      baseBranch: string;
      mergeMethod: string;
      deleteBranch: boolean;
      ciOverallState: string;
      ciAllPassed: boolean;
    }
  | {
      kind: 'generic';
      summary: string;
      entries: Array<{ key: string; value: string }>;
    };

const PROTECTED_BRANCHES = new Set(['main', 'master']);

function pickStr(obj: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return '';
}

function pickNum(obj: Record<string, unknown>, ...keys: string[]): number | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string' && val.trim() !== '' && Number.isFinite(Number(val))) {
      return Number(val);
    }
  }
  return null;
}

function normalizeBranchName(raw: string): string {
  return raw.trim().replace(/^refs\/heads\//, '');
}

function shortOid(raw: string): string {
  const s = raw.trim();
  return s.length > 7 ? s.slice(0, 7) : s;
}

export function isProtectedBranchName(branch: string): boolean {
  return PROTECTED_BRANCHES.has(normalizeBranchName(branch));
}

export function isCiOverallGreen(state: string): boolean {
  const norm = state.trim().toLowerCase();
  return norm === 'success' || norm === 'passed' || norm === 'clean';
}

export function classifyApprovalRiskTier(record: ApprovalRecord): ApprovalRiskTier {
  const action = String(record.actionType || '').trim();
  const payload = record.payload && typeof record.payload === 'object' ? record.payload : {};

  if (action === 'git.push.rollback') {
    return 'extreme';
  }

  if (action === 'git.push') {
    const branch = normalizeBranchName(pickStr(payload, 'branch', 'targetBranch', 'ref'));
    const force = Boolean(payload.force);
    const forceWithLease = Boolean(payload.forceWithLease);
    if (force || forceWithLease || isProtectedBranchName(branch)) {
      return 'extreme';
    }
    return record.riskLevel === 'critical' ? 'extreme' : 'standard';
  }

  if (action === 'git.removeWorktree' || action === 'worktree.remove') {
    const uncommitted = pickNum(payload, 'uncommittedCount', 'dirtyCount') ?? 0;
    const unpushed = pickNum(payload, 'unpushedCount') ?? 0;
    const dirty = Boolean(payload.dirty) || uncommitted > 0 || unpushed > 0;
    const force = Boolean(payload.force);
    if (dirty || force) {
      return 'extreme';
    }
    return record.riskLevel === 'critical' ? 'extreme' : 'standard';
  }

  if (action === 'github.mergePull') {
    const ciState =
      payload.ciState && typeof payload.ciState === 'object'
        ? (payload.ciState as Record<string, unknown>)
        : null;
    const overallState = ciState ? pickStr(ciState, 'overallState', 'state') : '';
    if (!isCiOverallGreen(overallState)) {
      return 'extreme';
    }
    // All-green CI mergePull is downgraded to standard high-risk
    return 'standard';
  }

  return record.riskLevel === 'critical' ? 'extreme' : 'standard';
}

export function getExtremeRiskConfirmLabel(record: ApprovalRecord, t: TranslateFn): string {
  const action = String(record.actionType || '').trim();
  if (action === 'git.push.rollback') {
    return t('approvals.extremeRollbackConfirm');
  }
  if (action === 'git.push') {
    return t('approvals.extremePushConfirm');
  }
  if (action === 'git.removeWorktree' || action === 'worktree.remove') {
    return t('approvals.extremeRemoveWorktreeConfirm');
  }
  if (action === 'github.mergePull') {
    return t('approvals.extremeMergePullConfirm');
  }
  return t('approvals.extremeGenericConfirm');
}

export function extractApprovalCardDetails(record: ApprovalRecord): ApprovalCardDetails {
  const action = String(record.actionType || '').trim();
  const payload = record.payload && typeof record.payload === 'object' ? record.payload : {};

  if (action === 'git.push' || action === 'git.push.rollback') {
    const branch = normalizeBranchName(pickStr(payload, 'branch', 'targetBranch', 'ref')) || 'HEAD';
    return {
      kind: 'git.push',
      remote: pickStr(payload, 'remote') || 'origin',
      branch,
      isProtectedBranch: isProtectedBranchName(branch),
      force: Boolean(payload.force) || action === 'git.push.rollback',
      forceWithLease: Boolean(payload.forceWithLease),
      isRollback: action === 'git.push.rollback',
      branchOid: shortOid(pickStr(payload, 'branchOid', 'localOid', 'headOid')),
      remoteOid: shortOid(pickStr(payload, 'remoteOid')),
      commitSummary: pickStr(payload, 'commitSummary', 'commitMessage'),
    };
  }

  if (action === 'git.merge') {
    const noFf = Boolean(payload.noFf);
    const squash = Boolean(payload.squash);
    const strategy = squash ? 'squash' : noFf ? 'no-ff' : pickStr(payload, 'strategy') || 'merge';
    const stats =
      payload.stats && typeof payload.stats === 'object'
        ? (payload.stats as Record<string, unknown>)
        : payload;
    return {
      kind: 'git.merge',
      sourceBranch: pickStr(payload, 'sourceBranch', 'headBranch', 'from') || '—',
      targetBranch: pickStr(payload, 'targetBranch', 'baseBranch', 'into') || '—',
      strategy,
      noFf,
      squash,
      filesChanged: pickNum(stats, 'filesChanged', 'changedFiles'),
      insertions: pickNum(stats, 'insertions', 'additions'),
      deletions: pickNum(stats, 'deletions'),
      conflictCount: pickNum(payload, 'conflictCount', 'conflicts'),
    };
  }

  if (action === 'git.removeWorktree' || action === 'worktree.remove') {
    return {
      kind: 'git.removeWorktree',
      worktreePath: pickStr(payload, 'worktreePath', 'path') || record.worktreePath || '',
      branch: normalizeBranchName(pickStr(payload, 'branch')),
      uncommittedCount: pickNum(payload, 'uncommittedCount', 'dirtyCount') ?? 0,
      unpushedCount: pickNum(payload, 'unpushedCount') ?? 0,
      force: Boolean(payload.force),
    };
  }

  if (action === 'github.mergePull') {
    const ciState =
      payload.ciState && typeof payload.ciState === 'object'
        ? (payload.ciState as Record<string, unknown>)
        : null;
    const ciOverallState = ciState ? pickStr(ciState, 'overallState', 'state') || 'unknown' : 'unknown';
    const pullNum = payload.pullNumber ?? payload.number ?? payload.prNumber ?? '';
    return {
      kind: 'github.mergePull',
      pullNumber: typeof pullNum === 'number' || typeof pullNum === 'string' ? pullNum : '',
      title: pickStr(payload, 'title') || record.title,
      headBranch: pickStr(payload, 'headBranch', 'head') || '—',
      baseBranch: pickStr(payload, 'baseBranch', 'base') || '—',
      mergeMethod: pickStr(payload, 'mergeMethod', 'method') || 'merge',
      deleteBranch: Boolean(payload.deleteBranch),
      ciOverallState,
      ciAllPassed: isCiOverallGreen(ciOverallState),
    };
  }

  const entries: Array<{ key: string; value: string }> = [];
  for (const [k, v] of Object.entries(payload)) {
    if (v === undefined || v === null) continue;
    if (entries.length >= 8) break;
    const formatted =
      typeof v === 'string'
        ? v
        : typeof v === 'number' || typeof v === 'boolean'
          ? String(v)
          : JSON.stringify(v);
    entries.push({ key: k, value: formatted.length > 120 ? `${formatted.slice(0, 117)}…` : formatted });
  }
  return {
    kind: 'generic',
    summary: record.summary || record.title || action,
    entries,
  };
}

export function formatApprovalChannel(channel: string | undefined, t: TranslateFn): string {
  const norm = String(channel || '').trim().toLowerCase();
  if (norm === 'desktop') return t('approvals.channelDesktop');
  if (norm === 'mobile') return t('approvals.channelMobile');
  if (norm === 'telegram') return t('approvals.channelTelegram');
  if (norm === 'web') return t('approvals.channelWeb');
  if (norm === 'timer') return t('approvals.channelTimer');
  return channel || t('approvals.channelUnknown');
}

export function getApprovalRemainingMs(expiresAt: string | undefined, nowMs = Date.now()): number {
  if (!expiresAt) return 0;
  const parsed = Date.parse(expiresAt);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, parsed - nowMs);
}

export function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
