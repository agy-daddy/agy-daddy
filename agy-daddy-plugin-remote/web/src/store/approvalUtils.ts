import type { HostApprovalRecord } from '../types';

const PROTECTED_BRANCHES = new Set(['main', 'master']);
const GREEN_CI_STATES = new Set(['success', 'green', 'passed']);

function isRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function normalizeBranchShort(raw: unknown): string {
  const text = String(raw || '').trim();
  if (!text) return '';
  return text.replace(/^refs\/heads\//i, '').replace(/^origin\//i, '').trim();
}

export function isCriticalHostApproval(record: HostApprovalRecord | null | undefined): boolean {
  if (!record) return false;
  if (record.isCritical === true) return true;
  if (String(record.riskLevel || '').trim().toLowerCase() === 'critical') return true;

  const actionType = String(record.actionType || '').trim();
  const payload = isRecord(record.payload) ? record.payload : {};

  if (actionType === 'git.push.rollback') return true;

  if (actionType === 'git.push') {
    if (payload.force === true || payload.forceWithLease === true || payload.isProtected === true) {
      return true;
    }
    const candidates = [payload.branch, payload.targetBranch, payload.remoteBranch, payload.ref];
    if (candidates.some((b) => PROTECTED_BRANCHES.has(normalizeBranchShort(b).toLowerCase()))) {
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
    const ciState = isRecord(payload.ciState) ? payload.ciState : null;
    const overallState = ciState ? String(ciState.overallState || '').trim().toLowerCase() : '';
    if (overallState && !GREEN_CI_STATES.has(overallState)) {
      return true;
    }
  }

  return false;
}

export function filterPendingHostApprovals(
  list: HostApprovalRecord[],
  nowMs = Date.now()
): HostApprovalRecord[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: HostApprovalRecord[] = [];
  for (const item of list) {
    if (!item || typeof item.approvalId !== 'string' || !item.approvalId) continue;
    if (seen.has(item.approvalId)) continue;
    if (item.status !== 'pending') continue;
    const expMs = item.expiresAt ? new Date(item.expiresAt).getTime() : NaN;
    if (Number.isFinite(expMs) && expMs <= nowMs) continue;
    seen.add(item.approvalId);
    out.push({
      ...item,
      isCritical: isCriticalHostApproval(item)
    });
  }
  return out;
}

/**
 * Priority order:
 * 1) Expiring soon (< 60s remaining) first (earliest expiry first)
 * 2) Critical risk before non-critical
 * 3) FIFO (createdAt ascending)
 */
export function sortHostApprovals(
  list: HostApprovalRecord[],
  nowMs = Date.now()
): HostApprovalRecord[] {
  return [...list].sort((a, b) => {
    const aExp = a.expiresAt ? new Date(a.expiresAt).getTime() : Number.MAX_SAFE_INTEGER;
    const bExp = b.expiresAt ? new Date(b.expiresAt).getTime() : Number.MAX_SAFE_INTEGER;
    const aRem = Number.isFinite(aExp) ? aExp - nowMs : Number.MAX_SAFE_INTEGER;
    const bRem = Number.isFinite(bExp) ? bExp - nowMs : Number.MAX_SAFE_INTEGER;
    const aSoon = aRem < 60_000;
    const bSoon = bRem < 60_000;
    if (aSoon !== bSoon) return aSoon ? -1 : 1;
    if (aSoon && bSoon && aExp !== bExp) return aExp - bExp;

    const aCrit = isCriticalHostApproval(a);
    const bCrit = isCriticalHostApproval(b);
    if (aCrit !== bCrit) return aCrit ? -1 : 1;

    const aCreated = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const bCreated = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return aCreated - bCreated;
  });
}

export function formatApprovalCountdown(expiresAt: string | undefined, nowMs = Date.now()): {
  remainingMs: number;
  expired: boolean;
  expiringSoon: boolean;
  label: string;
} {
  const expMs = expiresAt ? new Date(expiresAt).getTime() : NaN;
  if (!Number.isFinite(expMs)) {
    return { remainingMs: 0, expired: false, expiringSoon: false, label: '--:--' };
  }
  const remainingMs = Math.max(0, expMs - nowMs);
  if (remainingMs <= 0) {
    return { remainingMs: 0, expired: true, expiringSoon: true, label: '00:00' };
  }
  const totalSec = Math.ceil(remainingMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const label = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return {
    remainingMs,
    expired: false,
    expiringSoon: remainingMs < 60_000,
    label
  };
}

export interface CompactDiffFile {
  path: string;
  added: number;
  removed: number;
  lines: string[];
  truncated: boolean;
}

export interface CompactDiffResult {
  files: CompactDiffFile[];
  totalFiles: number;
  truncated: boolean;
}

export function truncateGitDiff(rawDiff: string, maxLinesTotal = 80, maxFiles = 12): CompactDiffResult {
  const text = String(rawDiff || '').trim();
  if (!text) return { files: [], totalFiles: 0, truncated: false };

  const chunks = text.split(/^diff --git /m).filter((c) => c.trim().length > 0);
  const totalFiles = chunks.length;
  const files: CompactDiffFile[] = [];
  let remainingLines = maxLinesTotal;
  let globalTruncated = totalFiles > maxFiles;

  for (const chunk of chunks.slice(0, maxFiles)) {
    const rawLines = chunk.split(/\r?\n/);
    const header = rawLines[0] || '';
    const pathMatch = header.match(/b\/(.+)$/);
    const filePath = pathMatch ? pathMatch[1].trim() : header.split(' ').pop() || 'unknown';

    let added = 0;
    let removed = 0;
    const hunkLines: string[] = [];
    let fileTruncated = false;

    for (const line of rawLines.slice(1)) {
      if (line.startsWith('+++ ') || line.startsWith('--- ') || line.startsWith('index ')) {
        continue;
      }
      if (line.startsWith('+') && !line.startsWith('+++')) added += 1;
      if (line.startsWith('-') && !line.startsWith('---')) removed += 1;
      if (
        line.startsWith('@@') ||
        line.startsWith('+') ||
        line.startsWith('-') ||
        line.startsWith(' ')
      ) {
        if (remainingLines > 0) {
          hunkLines.push(line.slice(0, 220));
          remainingLines -= 1;
        } else {
          fileTruncated = true;
          globalTruncated = true;
        }
      }
    }

    files.push({
      path: filePath,
      added,
      removed,
      lines: hunkLines,
      truncated: fileTruncated
    });
  }

  return { files, totalFiles, truncated: globalTruncated };
}
