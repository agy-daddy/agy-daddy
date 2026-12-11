'use strict';

const {
  normalizeActionType,
  isProtectedBranch,
  isMergePullCiAllGreen,
  getEffectiveRiskLevel,
  shortOid
} = require('../constants');
const { createEl, clearNode } = require('./dom-helpers');

function addKvRow(doc, grid, label, valueNodeOrText) {
  grid.appendChild(createEl(doc, 'div', { className: 'agy-a-kv-label', text: label }));
  const valEl = createEl(doc, 'div', { className: 'agy-a-kv-value' });
  if (typeof valueNodeOrText === 'string') {
    valEl.textContent = valueNodeOrText;
  } else if (Array.isArray(valueNodeOrText)) {
    for (const child of valueNodeOrText) {
      if (child) valEl.appendChild(child);
    }
  } else if (valueNodeOrText) {
    valEl.appendChild(valueNodeOrText);
  }
  grid.appendChild(valEl);
}

function renderBadge(doc, text, tone = 'neutral') {
  return createEl(doc, 'span', {
    className: 'agy-a-badge',
    text,
    attrs: { 'data-tone': tone }
  });
}

function renderPushCard(doc, t, record) {
  const p = record.payload || {};
  const action = normalizeActionType(record.actionType);
  const grid = createEl(doc, 'div', {
    className: 'agy-a-kv-card',
    attrs: { 'data-card-type': action }
  });

  const targetNodes = [
    createEl(doc, 'span', { className: 'agy-a-mono', text: `${p.remote || 'origin'} / ${p.branch || '—'}` })
  ];
  if (isProtectedBranch(p.branch)) {
    targetNodes.push(renderBadge(doc, t('card.push.protected'), 'critical'));
  }
  addKvRow(doc, grid, t('card.push.remoteBranch'), targetNodes);

  if (action === 'git.push.rollback') {
    addKvRow(doc, grid, t('card.push.force'), renderBadge(doc, t('card.push.rollbackBadge'), 'critical'));
    const pushed = shortOid(p.pushedHeadOid || p.branchOid);
    const before = shortOid(p.remoteBeforeOid || p.remoteOid);
    addKvRow(doc, grid, t('card.push.commits'), createEl(doc, 'span', { className: 'agy-a-mono', text: `${pushed} → ${before}` }));
  } else {
    if (p.force) {
      addKvRow(doc, grid, t('card.push.force'), renderBadge(doc, '--force', 'critical'));
    } else if (p.forceWithLease) {
      addKvRow(doc, grid, t('card.push.forceWithLease'), renderBadge(doc, '--force-with-lease', 'high'));
    }
    const localSha = shortOid(p.branchOid || p.headOid);
    const remoteSha = shortOid(p.remoteOid);
    const commitSuffix = Number.isFinite(Number(p.commitCount))
      ? t('card.push.commitCount', { count: Number(p.commitCount) })
      : '';
    addKvRow(doc, grid, t('card.push.commits'), createEl(doc, 'span', {
      className: 'agy-a-mono',
      text: `${remoteSha} → ${localSha}${commitSuffix}`
    }));
  }

  return grid;
}

function renderMergeCard(doc, t, record) {
  const p = record.payload || {};
  const grid = createEl(doc, 'div', {
    className: 'agy-a-kv-card',
    attrs: { 'data-card-type': 'git.merge' }
  });

  addKvRow(doc, grid, t('card.merge.branches'), createEl(doc, 'span', {
    className: 'agy-a-mono',
    text: `${p.sourceBranch || '—'} → ${p.targetBranch || '—'}`
  }));

  const strategy = p.squash
    ? t('card.merge.strategy.squash')
    : (p.noFf ? t('card.merge.strategy.noFf') : t('card.merge.strategy.default'));
  addKvRow(doc, grid, t('card.merge.strategy'), renderBadge(doc, strategy, 'neutral'));

  addKvRow(doc, grid, t('card.merge.oids'), createEl(doc, 'span', {
    className: 'agy-a-mono',
    text: `${shortOid(p.sourceOid)} → ${shortOid(p.targetOid)}`
  }));

  if (p.hasConflicts === true || (Array.isArray(p.conflicts) && p.conflicts.length > 0)) {
    const count = Array.isArray(p.conflicts) ? ` (${p.conflicts.length})` : '';
    addKvRow(doc, grid, t('card.merge.conflict'), renderBadge(doc, `${t('card.merge.conflict')}${count}`, 'critical'));
  } else if (p.filesChanged !== undefined) {
    addKvRow(doc, grid, t('modal.diff.fallback'), t('card.merge.filesChanged', { count: p.filesChanged }));
  }

  return grid;
}

function renderRemoveWorktreeCard(doc, t, record) {
  const p = record.payload || {};
  const grid = createEl(doc, 'div', {
    className: 'agy-a-kv-card',
    attrs: { 'data-card-type': 'git.removeWorktree' }
  });

  addKvRow(doc, grid, t('card.worktree.path'), createEl(doc, 'span', {
    className: 'agy-a-mono',
    text: p.worktreePath || record.worktreePath || '—'
  }));
  addKvRow(doc, grid, t('card.worktree.branch'), createEl(doc, 'span', {
    className: 'agy-a-mono',
    text: p.branch || 'HEAD'
  }));

  const uncommitted = Number(p.uncommittedCount) || 0;
  const unpushed = Number(p.unpushedCount) || 0;
  const dirtyNodes = [];
  if (uncommitted > 0) dirtyNodes.push(renderBadge(doc, t('card.worktree.uncommitted', { count: uncommitted }), 'critical'));
  if (unpushed > 0) dirtyNodes.push(renderBadge(doc, t('card.worktree.unpushed', { count: unpushed }), 'critical'));
  if (p.force) dirtyNodes.push(renderBadge(doc, '--force', 'critical'));
  if (dirtyNodes.length === 0) {
    dirtyNodes.push(renderBadge(doc, p.dirty ? t('card.worktree.dirtyBadge') : t('card.worktree.clean'), p.dirty ? 'high' : 'neutral'));
  }
  addKvRow(doc, grid, t('card.worktree.dirty'), dirtyNodes);

  return grid;
}

function renderMergePullCard(doc, t, record) {
  const p = record.payload || {};
  const grid = createEl(doc, 'div', {
    className: 'agy-a-kv-card',
    attrs: { 'data-card-type': 'github.mergePull' }
  });

  const prTitle = `#${p.number ?? '?'} ${p.title || ''}`.trim();
  addKvRow(doc, grid, t('card.pr.title'), prTitle);
  addKvRow(doc, grid, t('card.pr.branches'), createEl(doc, 'span', {
    className: 'agy-a-mono',
    text: `${p.headBranch || '—'} → ${p.baseBranch || '—'}`
  }));

  const methodNodes = [renderBadge(doc, p.mergeMethod || 'merge', 'neutral')];
  if (p.deleteBranch) {
    methodNodes.push(renderBadge(doc, t('card.pr.deleteBranch'), 'high'));
  }
  addKvRow(doc, grid, t('card.pr.method'), methodNodes);

  const ci = p.ciState || {};
  const allGreen = isMergePullCiAllGreen(p);
  const ciTone = allGreen ? 'success' : (String(ci.overallState || '').toLowerCase() === 'failed' ? 'critical' : 'high');
  const ciNodes = [renderBadge(doc, String(ci.overallState || 'unknown').toUpperCase(), ciTone)];
  if (ci.passed !== undefined) ciNodes.push(renderBadge(doc, t('card.pr.ciPass', { count: ci.passed }), 'success'));
  if (Number(ci.failed) > 0) ciNodes.push(renderBadge(doc, t('card.pr.ciFail', { count: ci.failed }), 'critical'));
  if (Number(ci.pending) > 0) ciNodes.push(renderBadge(doc, t('card.pr.ciPending', { count: ci.pending }), 'high'));
  addKvRow(doc, grid, t('card.pr.ci'), ciNodes);

  return grid;
}

function renderUnknownCard(doc, t, record) {
  const p = record.payload || {};
  const grid = createEl(doc, 'div', {
    className: 'agy-a-kv-card',
    attrs: { 'data-card-type': 'unknown' }
  });
  addKvRow(doc, grid, t('card.unknown.action'), createEl(doc, 'span', {
    className: 'agy-a-mono',
    text: record.actionType || 'unknown'
  }));
  const entries = Object.entries(p).slice(0, 4);
  for (const [k, v] of entries) {
    const valStr = typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? '—');
    addKvRow(doc, grid, k, valStr.slice(0, 120));
  }
  return grid;
}

function renderSpecializedCard(doc, t, record) {
  const action = normalizeActionType(record?.actionType);
  if (action === 'git.push' || action === 'git.push.rollback') {
    return renderPushCard(doc, t, record);
  }
  if (action === 'git.merge') {
    return renderMergeCard(doc, t, record);
  }
  if (action === 'git.removeWorktree') {
    return renderRemoveWorktreeCard(doc, t, record);
  }
  if (action === 'github.mergePull') {
    return renderMergePullCard(doc, t, record);
  }
  return renderUnknownCard(doc, t, record);
}

function renderPayloadDetails(doc, t, record) {
  const details = createEl(doc, 'details', { className: 'agy-a-details' });
  details.appendChild(createEl(doc, 'summary', { text: t('modal.payload.toggle') }));
  let jsonStr = '{}';
  try {
    jsonStr = JSON.stringify(record?.payload || {}, null, 2);
  } catch {
    jsonStr = '{}';
  }
  details.appendChild(createEl(doc, 'pre', { className: 'agy-a-payload-pre', text: jsonStr }));
  return details;
}

function getRiskLabel(t, level) {
  if (level === 'critical') return t('modal.risk.critical');
  if (level === 'high') return t('modal.risk.high');
  if (level === 'medium') return t('modal.risk.medium');
  return t('modal.risk.low');
}

function renderInlineDiffSummary(doc, t, container, data) {
  clearNode(container);
  if (!data || data.ok === false) {
    container.textContent = t('modal.diff.unavailable');
    return;
  }
  const files = Array.isArray(data.files) ? data.files : [];
  if (files.length === 0) {
    container.textContent = t('modal.diff.clean');
    return;
  }
  const lines = files.slice(0, 12).map((f) => `${f.status || 'M'} ${f.relPath} (+${f.additions || 0}/-${f.deletions || 0})`);
  if (files.length > 12) {
    lines.push(t('modal.diff.moreFiles', { count: files.length - 12 }));
  }
  container.appendChild(createEl(doc, 'pre', {
    className: 'agy-a-payload-pre',
    text: lines.join('\n')
  }));
}

module.exports = {
  renderSpecializedCard,
  renderPayloadDetails,
  getRiskLabel,
  renderInlineDiffSummary
};
