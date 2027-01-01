'use strict';

const PIPELINE_STEPS = ['Plan', 'Work', 'Review', 'Ship'];

function resolvePipelineTask(tasks = [], selectedTaskId = '') {
  if (!Array.isArray(tasks) || tasks.length === 0) return null;
  if (selectedTaskId) {
    const found = tasks.find((item) => String(item.id) === String(selectedTaskId));
    if (found) return found;
  }
  return tasks.find((item) => item.stage && item.stage !== 'Done') || tasks[0];
}

function formatCiSummary(checksInfo, t) {
  if (!checksInfo) return null;
  const checks = Array.isArray(checksInfo.checks) ? checksInfo.checks : (Array.isArray(checksInfo) ? checksInfo : []);
  if (checks.length === 0) return null;
  let failed = 0;
  let pending = 0;
  for (const c of checks) {
    const st = String(c.conclusion || c.state || c.status || '').toLowerCase();
    if (st === 'failure' || st === 'failed' || st === 'error' || st === 'cancelled' || st === 'timed_out') {
      failed += 1;
    } else if (st === 'pending' || st === 'queued' || st === 'in_progress') {
      pending += 1;
    }
  }
  if (failed > 0) return { tone: 'danger', text: `${failed} ${t('pipeline.checksFailed')}`, failed, pending };
  if (pending > 0) return { tone: 'warn', text: `${pending} ${t('pipeline.checksPending')}`, failed, pending };
  return { tone: 'success', text: t('pipeline.checksAllGreen'), failed: 0, pending: 0 };
}

function renderTaskPipeline({
  doc,
  container,
  t,
  snapshot,
  selectedTaskId,
  pullChecks,
  busyAction,
  showWrapup,
  onSelectTask,
  onAction,
  onOpenGuiSession,
  onOpenViewerDiff,
  onOpenApprovals,
  onFixCiInSession,
  onRestoreRecoveryPoint,
  onDismissWrapup
}) {
  container.textContent = '';

  const body = doc.createElement('div');
  body.className = 'agy-lc-body';

  if (!snapshot?.repoPath) {
    const empty = doc.createElement('div');
    empty.className = 'agy-lc-empty';
    empty.textContent = t('drawer.noRepo');
    body.appendChild(empty);
    container.appendChild(body);
    return;
  }

  const tasks = Array.isArray(snapshot.tasks) ? snapshot.tasks : [];
  const task = resolvePipelineTask(tasks, selectedTaskId);

  if (!task) {
    const empty = doc.createElement('div');
    empty.className = 'agy-lc-empty';
    empty.textContent = t('pipeline.noTask');
    body.appendChild(empty);
    container.appendChild(body);
    return;
  }

  const wrap = doc.createElement('div');
  wrap.className = 'agy-lc-pipeline';

  const stageShortLabel = (stageName) => t(`stage.short.${String(stageName || 'Plan').toLowerCase()}`);

  // Task selector
  const select = doc.createElement('select');
  select.className = 'agy-lc-select';
  select.setAttribute('aria-label', t('pipeline.selectTask'));
  for (const item of tasks) {
    const opt = doc.createElement('option');
    opt.value = String(item.id);
    const prefix = item.number
      ? `#${item.number} `
      : (item.kind === 'pull' && item.pull?.number
          ? `PR #${item.pull.number} `
          : (item.kind === 'worktree'
              ? `[${t('card.kind.worktree')}] `
              : (item.kind === 'agent'
                  ? `[${item.externalSession?.adapterName || item.externalSession?.adapterId || t('card.kind.agent')}] `
                  : '')));
    opt.textContent = `${prefix}${item.title || item.id} [${stageShortLabel(item.stage || 'Plan')}]`;
    if (String(item.id) === String(task.id)) opt.selected = true;
    select.appendChild(opt);
  }
  select.addEventListener('change', () => {
    onSelectTask?.(select.value, { openPipeline: true });
  });
  wrap.appendChild(select);

  // 4-step stepper
  const stage = task.stage || 'Plan';
  const currentIdx = (stage === 'Done' || stage === 'Verify') ? PIPELINE_STEPS.length : PIPELINE_STEPS.indexOf(stage);
  const stepper = doc.createElement('div');
  stepper.className = 'agy-lc-stepper';
  stepper.setAttribute('role', 'list');
  stepper.setAttribute('aria-label', t('pipeline.stepperLabel'));

  PIPELINE_STEPS.forEach((stepName, idx) => {
    const stepEl = doc.createElement('div');
    stepEl.className = 'agy-lc-step';
    stepEl.setAttribute('role', 'listitem');
    if (idx < currentIdx) stepEl.classList.add('is-done');
    else if (idx === currentIdx) stepEl.classList.add('is-current');
    stepEl.textContent = `${idx + 1}. ${stageShortLabel(stepName)}`;
    stepper.appendChild(stepEl);
  });
  wrap.appendChild(stepper);

  // Post-merge verify / wrapup bar
  if (stage === 'Verify' || showWrapup || (stage === 'Done' && task.worktreePath)) {
    const wrapup = doc.createElement('div');
    wrapup.className = 'agy-lc-wrapup';
    wrapup.setAttribute('data-testid', stage === 'Verify' ? 'post-merge-verify' : 'post-merge-wrapup');

    const title = doc.createElement('div');
    title.style.fontWeight = '600';
    title.textContent = stage === 'Verify' ? t('pipeline.verify.title') : t('pipeline.wrapup.title');
    wrapup.appendChild(title);

    const row = doc.createElement('div');
    row.className = 'agy-lc-action-row';
    row.style.alignItems = 'center';

    if (stage === 'Verify' && snapshot.dataSource === 'github' && task.number) {
      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'agy-lc-btn agy-lc-btn-primary';
      closeBtn.setAttribute('data-action', 'close-issue');
      closeBtn.textContent = t('pipeline.action.closeIssue');
      closeBtn.disabled = Boolean(busyAction);
      closeBtn.addEventListener('click', () => onAction?.(task, 'close_issue'));
      row.appendChild(closeBtn);
    }

    if (snapshot.dataSource === 'github' && task.worktreePath) {
      const label = doc.createElement('label');
      label.style.display = 'inline-flex';
      label.style.alignItems = 'center';
      label.style.gap = '6px';
      label.style.fontSize = '11.5px';
      const cb = doc.createElement('input');
      cb.type = 'checkbox';
      cb.checked = true;
      label.appendChild(cb);
      label.appendChild(doc.createTextNode(t('pipeline.wrapup.cleanupCheck')));
      row.appendChild(label);

      const cleanBtn = doc.createElement('button');
      cleanBtn.type = 'button';
      cleanBtn.className = 'agy-lc-btn agy-lc-btn-primary';
      cleanBtn.setAttribute('data-action', 'cleanup-worktree');
      cleanBtn.textContent = t('pipeline.wrapup.cleanupBtn');
      cleanBtn.disabled = Boolean(busyAction);
      cleanBtn.addEventListener('click', () => {
        if (cb.checked) {
          onAction?.(task, 'cleanup_worktree');
        } else {
          onDismissWrapup?.();
        }
      });
      row.appendChild(cleanBtn);
    } else if (snapshot.dataSource === 'local' && !task.done) {
      const doneBtn = doc.createElement('button');
      doneBtn.type = 'button';
      doneBtn.className = 'agy-lc-btn agy-lc-btn-primary';
      doneBtn.setAttribute('data-action', 'mark-local-done');
      doneBtn.textContent = t('pipeline.wrapup.markDoneBtn');
      doneBtn.disabled = Boolean(busyAction);
      doneBtn.addEventListener('click', () => onAction?.(task, 'mark_local_done'));
      row.appendChild(doneBtn);
    }

    const dismissBtn = doc.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'agy-lc-btn';
    dismissBtn.textContent = t('pipeline.wrapup.dismiss');
    dismissBtn.addEventListener('click', () => onDismissWrapup?.());
    row.appendChild(dismissBtn);

    wrapup.appendChild(row);
    wrap.appendChild(wrapup);
  }

  // Details card
  const detailSec = doc.createElement('div');
  detailSec.className = 'agy-lc-section';

  const kv = doc.createElement('div');
  kv.className = 'agy-lc-kv';
  const addKv = (k, v) => {
    const kEl = doc.createElement('div');
    kEl.className = 'agy-lc-kv-k';
    kEl.textContent = k;
    const vEl = doc.createElement('div');
    vEl.className = 'agy-lc-kv-v';
    vEl.textContent = v;
    kv.appendChild(kEl);
    kv.appendChild(vEl);
  };

  addKv(t('pipeline.branch'), task.branch || '—');
  addKv(t('pipeline.worktree'), task.worktreePath || '—');
  if (task.worktreePath) {
    addKv(t('pipeline.status'), task.worktreeDirty ? t('pipeline.dirty') : t('pipeline.clean'));
  }
  if (task.pull?.number) {
    addKv(t('pipeline.pr'), `#${task.pull.number} (${task.pull.state || 'open'})`);
  }
  if (task.externalSession) {
    const ext = task.externalSession;
    const extName = ext.adapterName || ext.adapterId || t('card.kind.agent');
    const stKey = `agent.status.${ext.status || 'running'}`;
    const stLabel = t(stKey) !== stKey ? t(stKey) : String(ext.status || '');
    addKv(t('pipeline.agent'), stLabel ? `${extName} (${stLabel})` : extName);
    const summaryText = ext.error || ext.summary || '';
    if (summaryText) {
      addKv(t('pipeline.agentSummary'), summaryText.slice(0, 180));
    }
  }
  detailSec.appendChild(kv);

  const ciSummary = formatCiSummary(pullChecks, t);
  if (ciSummary) {
    const ciRow = doc.createElement('div');
    ciRow.className = 'agy-lc-action-row';
    ciRow.style.alignItems = 'center';

    const ciPill = doc.createElement('span');
    ciPill.className = `agy-lc-pill agy-lc-pill-${ciSummary.tone}`;
    ciPill.setAttribute('data-testid', 'ci-status-badge');
    ciPill.textContent = `${t('pipeline.checks')}: ${ciSummary.text}`;
    ciRow.appendChild(ciPill);

    if (ciSummary.failed > 0) {
      const fixBtn = doc.createElement('button');
      fixBtn.type = 'button';
      fixBtn.className = 'agy-lc-btn agy-lc-btn-danger';
      fixBtn.setAttribute('data-action', 'fix-ci');
      fixBtn.textContent = t('pipeline.action.fixCi');
      fixBtn.addEventListener('click', () => onFixCiInSession?.(task, pullChecks));
      ciRow.appendChild(fixBtn);
    }
    detailSec.appendChild(ciRow);
  }

  // Primary stage actions + cross-plugin deep links
  const actionRow = doc.createElement('div');
  actionRow.className = 'agy-lc-action-row';

  if (stage === 'Plan') {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'agy-lc-btn agy-lc-btn-primary';
    btn.setAttribute('data-action', 'start');
    btn.textContent = t('pipeline.action.start');
    btn.disabled = Boolean(busyAction);
    btn.addEventListener('click', () => onAction?.(task, 'start'));
    actionRow.appendChild(btn);
  } else if (stage === 'Work') {
    const pauseBtn = doc.createElement('button');
    pauseBtn.type = 'button';
    pauseBtn.className = 'agy-lc-btn';
    pauseBtn.setAttribute('data-action', 'pause');
    pauseBtn.textContent = t('pipeline.action.pause');
    pauseBtn.disabled = Boolean(busyAction);
    pauseBtn.addEventListener('click', () => onAction?.(task, 'pause'));
    actionRow.appendChild(pauseBtn);

    const revBtn = doc.createElement('button');
    revBtn.type = 'button';
    revBtn.className = 'agy-lc-btn agy-lc-btn-primary';
    revBtn.setAttribute('data-action', 'submit_review');
    revBtn.textContent = t('pipeline.action.review');
    revBtn.disabled = Boolean(busyAction);
    revBtn.addEventListener('click', () => onAction?.(task, 'submit_review'));
    actionRow.appendChild(revBtn);
  } else if (stage === 'Review') {
    const shipBtn = doc.createElement('button');
    shipBtn.type = 'button';
    shipBtn.className = 'agy-lc-btn agy-lc-btn-primary';
    shipBtn.setAttribute('data-action', 'create_pull');
    shipBtn.textContent = snapshot.dataSource === 'github'
      ? t('pipeline.action.ship')
      : t('pipeline.action.shipLocal');
    shipBtn.disabled = Boolean(busyAction);
    shipBtn.addEventListener('click', () => onAction?.(task, 'create_pull'));
    actionRow.appendChild(shipBtn);
  } else if (stage === 'Ship' && task.pull?.number) {
    const mergeBtn = doc.createElement('button');
    mergeBtn.type = 'button';
    mergeBtn.className = 'agy-lc-btn agy-lc-btn-primary';
    mergeBtn.setAttribute('data-action', 'merge_pull');
    mergeBtn.textContent = t('pipeline.action.mergePr');
    mergeBtn.disabled = Boolean(busyAction);
    mergeBtn.addEventListener('click', () => onAction?.(task, 'merge_pull'));
    actionRow.appendChild(mergeBtn);
  }

  if (task.worktreePath) {
    const guiBtn = doc.createElement('button');
    guiBtn.type = 'button';
    guiBtn.className = 'agy-lc-btn';
    guiBtn.setAttribute('data-action', 'open-gui-session');
    guiBtn.textContent = t('pipeline.action.openGui');
    guiBtn.addEventListener('click', () => onOpenGuiSession?.(task));
    actionRow.appendChild(guiBtn);

    const viewerBtn = doc.createElement('button');
    viewerBtn.type = 'button';
    viewerBtn.className = 'agy-lc-btn';
    viewerBtn.setAttribute('data-action', 'open-viewer-diff');
    viewerBtn.textContent = t('pipeline.action.openViewer');
    viewerBtn.addEventListener('click', () => onOpenViewerDiff?.(task));
    actionRow.appendChild(viewerBtn);
  }

  if (Array.isArray(task.pendingApprovals) && task.pendingApprovals.length > 0) {
    const apBtn = doc.createElement('button');
    apBtn.type = 'button';
    apBtn.className = 'agy-lc-btn agy-lc-btn-danger';
    apBtn.setAttribute('data-action', 'open-approvals');
    apBtn.textContent = `${t('pipeline.action.openApprovals')} (${task.pendingApprovals.length})`;
    apBtn.addEventListener('click', () => onOpenApprovals?.(task));
    actionRow.appendChild(apBtn);
  }

  detailSec.appendChild(actionRow);
  wrap.appendChild(detailSec);

  // RecoveryPoints section
  const rpSec = doc.createElement('div');
  rpSec.className = 'agy-lc-section';
  const rpTitle = doc.createElement('div');
  rpTitle.style.fontWeight = '600';
  rpTitle.textContent = t('pipeline.recoveryPoints');
  rpSec.appendChild(rpTitle);

  const rps = Array.isArray(snapshot.recoveryPoints) ? snapshot.recoveryPoints : [];
  if (rps.length === 0) {
    const none = doc.createElement('div');
    none.style.color = 'var(--ag-text-muted, #8e8e98)';
    none.style.fontSize = '11px';
    none.textContent = t('pipeline.noRecoveryPoints');
    rpSec.appendChild(none);
  } else {
    const latest = rps[0];
    const rpRow = doc.createElement('div');
    rpRow.className = 'agy-lc-action-row';
    rpRow.style.justifyContent = 'space-between';
    rpRow.style.alignItems = 'center';

    const rpLabel = doc.createElement('span');
    rpLabel.style.fontSize = '11px';
    rpLabel.style.color = 'var(--ag-text-secondary, #a1a1aa)';
    rpLabel.textContent = `${latest.label || latest.action || latest.id} (${latest.headSha ? String(latest.headSha).slice(0, 7) : ''})`;
    rpRow.appendChild(rpLabel);

    const rbBtn = doc.createElement('button');
    rbBtn.type = 'button';
    rbBtn.className = 'agy-lc-btn';
    rbBtn.setAttribute('data-action', 'restore-recovery-point');
    rbBtn.textContent = t('pipeline.action.rollback');
    rbBtn.disabled = Boolean(busyAction);
    rbBtn.addEventListener('click', () => onRestoreRecoveryPoint?.(latest.id));
    rpRow.appendChild(rbBtn);

    rpSec.appendChild(rpRow);
  }
  wrap.appendChild(rpSec);

  body.appendChild(wrap);
  container.appendChild(body);
}

module.exports = {
  PIPELINE_STEPS,
  resolvePipelineTask,
  formatCiSummary,
  renderTaskPipeline
};
