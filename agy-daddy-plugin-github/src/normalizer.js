// @ts-check
'use strict';

const DEFAULT_LOG_MAX_LINES = 200;
const DEFAULT_LOG_MAX_BYTES = 16 * 1024;

function parseUnifiedDiffText(rawText = '') {
  const text = String(rawText || '').replace(/\r\n/g, '\n');
  if (!text.trim()) return [];

  const files = [];
  let current = null;

  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      if (current) files.push(current);
      const match = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
      const filePath = match ? match[2] : line.slice('diff --git '.length).trim();
      current = { path: filePath, additions: 0, deletions: 0, hunks: [] };
      continue;
    }
    if (!current) continue;
    if (line.startsWith('@@')) {
      current.hunks.push(line);
      continue;
    }
    if (line.startsWith('+') && !line.startsWith('+++')) {
      current.additions += 1;
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      current.deletions += 1;
    }
  }
  if (current) files.push(current);
  return files;
}

function normalizeRepoInfo(raw = {}) {
  const ownerLogin = raw.owner?.login || (typeof raw.nameWithOwner === 'string' ? raw.nameWithOwner.split('/')[0] : null);
  const nameWithOwner = raw.nameWithOwner || raw.full_name || (ownerLogin && raw.name ? `${ownerLogin}/${raw.name}` : '');
  const defaultBranch = raw.defaultBranchRef?.name || raw.default_branch || 'main';
  return {
    nameWithOwner,
    url: raw.url || raw.html_url || '',
    description: raw.description || '',
    defaultBranchRef: { name: defaultBranch },
    isPrivate: Boolean(raw.isPrivate ?? raw.private)
  };
}

function normalizeIssueItem(raw = {}) {
  const labels = Array.isArray(raw.labels)
    ? raw.labels.map((l) => (typeof l === 'string' ? { name: l } : { name: l?.name || '', color: l?.color || '' }))
    : [];
  const state = String(raw.state || 'open').toLowerCase() === 'closed' ? 'CLOSED' : 'OPEN';
  const milestone = raw.milestone && typeof raw.milestone === 'object'
    ? {
        ...(raw.milestone.number !== undefined ? { number: Number(raw.milestone.number) } : {}),
        title: String(raw.milestone.title || ''),
        dueOn: raw.milestone.dueOn || raw.milestone.due_on || '',
        state: String(raw.milestone.state || '').toUpperCase()
      }
    : null;
  return {
    number: Number(raw.number),
    title: String(raw.title || ''),
    ...(raw.body !== undefined ? { body: String(raw.body || '') } : {}),
    state,
    author: { login: raw.author?.login || raw.user?.login || '' },
    labels,
    ...(milestone ? { milestone } : {}),
    createdAt: raw.createdAt || raw.created_at || '',
    updatedAt: raw.updatedAt || raw.updated_at || '',
    ...(raw.closedAt || raw.closed_at ? { closedAt: raw.closedAt || raw.closed_at } : {}),
    url: raw.url || raw.html_url || ''
  };
}

function normalizePullItem(raw = {}) {
  const rawState = String(raw.state || 'open').toLowerCase();
  const isMerged = Boolean(raw.merged || raw.merged_at || rawState === 'merged');
  const state = isMerged ? 'MERGED' : (rawState === 'closed' ? 'CLOSED' : 'OPEN');
  const closingIssueNumbers = Array.isArray(raw.closingIssuesReferences)
    ? Array.from(new Set(
        raw.closingIssuesReferences
          .map((ref) => Number(typeof ref === 'object' && ref !== null ? ref.number : ref))
          .filter((n) => Number.isInteger(n) && n > 0)
      ))
    : [];
  return {
    number: Number(raw.number),
    title: String(raw.title || ''),
    ...(raw.body !== undefined ? { body: String(raw.body || '') } : {}),
    state,
    author: { login: raw.author?.login || raw.user?.login || '' },
    headRefName: raw.headRefName || raw.head?.ref || '',
    ...(raw.headRefOid || raw.headSha || raw.head?.sha
      ? { headRefOid: String(raw.headRefOid || raw.headSha || raw.head?.sha) }
      : {}),
    baseRefName: raw.baseRefName || raw.base?.ref || '',
    isDraft: Boolean(raw.isDraft ?? raw.draft),
    reviewDecision: raw.reviewDecision || '',
    ...(closingIssueNumbers.length > 0 ? { closingIssueNumbers } : {}),
    ...(raw.additions !== undefined ? { additions: Number(raw.additions) || 0 } : {}),
    ...(raw.deletions !== undefined ? { deletions: Number(raw.deletions) || 0 } : {}),
    ...(raw.changedFiles !== undefined || raw.changed_files !== undefined
      ? { changedFiles: Number(raw.changedFiles ?? raw.changed_files) || 0 }
      : {}),
    createdAt: raw.createdAt || raw.created_at || '',
    updatedAt: raw.updatedAt || raw.updated_at || '',
    ...(raw.mergedAt || raw.merged_at ? { mergedAt: raw.mergedAt || raw.merged_at } : {}),
    ...(raw.closedAt || raw.closed_at ? { closedAt: raw.closedAt || raw.closed_at } : {}),
    url: raw.url || raw.html_url || ''
  };
}

function summarizeChecks(checks = []) {
  const list = Array.isArray(checks) ? checks : [];
  const summary = { total: list.length, passed: 0, failed: 0, pending: 0, skipped: 0 };
  for (const item of list) {
    const bucket = String(item?.bucket || '').toLowerCase();
    const state = String(item?.state || item?.conclusion || '').toUpperCase();
    if (bucket === 'pass' || state === 'SUCCESS' || state === 'PASS') {
      summary.passed += 1;
    } else if (bucket === 'fail' || ['FAILURE', 'ERROR', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE'].includes(state)) {
      summary.failed += 1;
    } else if (bucket === 'pending' || ['PENDING', 'QUEUED', 'IN_PROGRESS', 'EXPECTED', 'REQUESTED', 'WAITING'].includes(state)) {
      summary.pending += 1;
    } else if (bucket === 'skipping' || bucket === 'cancel' || ['SKIPPED', 'NEUTRAL', 'CANCELLED', 'STALE'].includes(state)) {
      summary.skipped += 1;
    } else {
      summary.pending += 1;
    }
  }
  let overallState = 'none';
  if (summary.failed > 0) overallState = 'failing';
  else if (summary.pending > 0) overallState = 'pending';
  else if (summary.total > 0) overallState = 'passing';

  return { overallState, summary };
}

function normalizeCheckItem(raw = {}) {
  const status = String(raw.status || '').toLowerCase();
  const conclusion = String(raw.conclusion || raw.state || '').toUpperCase();
  let state = conclusion || status.toUpperCase() || 'PENDING';
  let bucket = String(raw.bucket || '').toLowerCase();
  if (!bucket) {
    if (['SUCCESS', 'PASS'].includes(state)) bucket = 'pass';
    else if (['FAILURE', 'ERROR', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE'].includes(state)) bucket = 'fail';
    else if (['SKIPPED', 'NEUTRAL', 'CANCELLED', 'STALE'].includes(state)) bucket = 'skipping';
    else bucket = 'pending';
  }
  return {
    name: String(raw.name || raw.context || ''),
    state,
    bucket,
    workflow: String(raw.workflow || raw.app?.name || ''),
    description: String(raw.description || raw.output?.title || ''),
    link: raw.link || raw.html_url || raw.details_url || raw.target_url || '',
    startedAt: raw.startedAt || raw.started_at || '',
    completedAt: raw.completedAt || raw.completed_at || ''
  };
}

function normalizeWorkflowRun(raw = {}) {
  return {
    databaseId: Number(raw.databaseId ?? raw.id),
    displayTitle: String(raw.displayTitle || raw.display_title || raw.name || ''),
    name: String(raw.name || ''),
    headBranch: String(raw.headBranch || raw.head_branch || ''),
    headSha: String(raw.headSha || raw.head_sha || ''),
    status: String(raw.status || ''),
    conclusion: raw.conclusion || '',
    event: String(raw.event || ''),
    workflowName: String(raw.workflowName || raw.name || ''),
    createdAt: raw.createdAt || raw.created_at || '',
    updatedAt: raw.updatedAt || raw.updated_at || '',
    url: raw.url || raw.html_url || ''
  };
}

function normalizeRelease(raw = {}) {
  return {
    databaseId: Number(raw.databaseId ?? raw.id),
    tagName: String(raw.tagName || raw.tag_name || ''),
    name: String(raw.name || raw.tagName || raw.tag_name || ''),
    isDraft: Boolean(raw.isDraft ?? raw.draft),
    isPrerelease: Boolean(raw.isPrerelease ?? raw.prerelease),
    isLatest: Boolean(raw.isLatest),
    createdAt: raw.createdAt || raw.created_at || '',
    publishedAt: raw.publishedAt || raw.published_at || '',
    url: raw.url || raw.html_url || ''
  };
}

function truncateAndRedactLogTail(rawText, {
  maxLines = DEFAULT_LOG_MAX_LINES,
  maxBytes = DEFAULT_LOG_MAX_BYTES,
  redactFn = (s) => String(s || '')
} = {}) {
  const safeMaxLines = Number.isInteger(Number(maxLines)) && Number(maxLines) > 0 ? Number(maxLines) : DEFAULT_LOG_MAX_LINES;
  const safeMaxBytes = Number.isInteger(Number(maxBytes)) && Number(maxBytes) > 0 ? Number(maxBytes) : DEFAULT_LOG_MAX_BYTES;
  const cleanText = String(redactFn(String(rawText || ''))).replace(/\r\n/g, '\n');
  const allLines = cleanText ? cleanText.split('\n') : [];
  const totalLines = allLines.length;

  let truncated = false;
  let tailLines = allLines;
  if (tailLines.length > safeMaxLines) {
    tailLines = tailLines.slice(-safeMaxLines);
    truncated = true;
  }

  let joined = tailLines.join('\n');
  if (Buffer.byteLength(joined, 'utf8') > safeMaxBytes) {
    truncated = true;
    const kept = [];
    let bytes = 0;
    for (let i = tailLines.length - 1; i >= 0; i -= 1) {
      const line = tailLines[i];
      const cost = Buffer.byteLength(line, 'utf8') + (kept.length > 0 ? 1 : 0);
      if (bytes + cost > safeMaxBytes) {
        if (kept.length === 0) {
          const buf = Buffer.from(line, 'utf8');
          kept.unshift(buf.subarray(Math.max(0, buf.length - safeMaxBytes)).toString('utf8'));
        }
        break;
      }
      kept.unshift(line);
      bytes += cost;
    }
    tailLines = kept;
    joined = tailLines.join('\n');
  }

  return {
    logs: joined,
    truncated,
    totalLines,
    returnedLines: tailLines.length
  };
}

module.exports = {
  DEFAULT_LOG_MAX_LINES,
  DEFAULT_LOG_MAX_BYTES,
  parseUnifiedDiffText,
  normalizeRepoInfo,
  normalizeIssueItem,
  normalizePullItem,
  summarizeChecks,
  normalizeCheckItem,
  normalizeWorkflowRun,
  normalizeRelease,
  truncateAndRedactLogTail
};
