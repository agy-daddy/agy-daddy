'use strict';

const BOARD_LANES = [
  { stage: 'Plan', labelKey: 'stage.plan' },
  { stage: 'Work', labelKey: 'stage.work' },
  { stage: 'Review', labelKey: 'stage.review' },
  { stage: 'Ship', labelKey: 'stage.ship' }
];

const ALLOWED_TRANSITIONS = new Set([
  'Plan->Work',
  'Work->Plan',
  'Work->Review',
  'Review->Ship'
]);

function canTransitionStage(fromStage, toStage) {
  if (!fromStage || !toStage || fromStage === toStage) return false;
  return ALLOWED_TRANSITIONS.has(`${fromStage}->${toStage}`);
}

function getAdjacentStages(stage) {
  const idx = BOARD_LANES.findIndex((l) => l.stage === stage);
  if (idx < 0) return { prev: null, next: null };
  const prev = idx > 0 && canTransitionStage(stage, BOARD_LANES[idx - 1].stage)
    ? BOARD_LANES[idx - 1].stage
    : null;
  const next = idx < BOARD_LANES.length - 1 && canTransitionStage(stage, BOARD_LANES[idx + 1].stage)
    ? BOARD_LANES[idx + 1].stage
    : null;
  return { prev, next };
}

function resolveBoardLaneStage(stage) {
  return stage === 'Verify' ? 'Ship' : (stage || 'Plan');
}

function getAllowedTargetStages(stage) {
  return BOARD_LANES.filter((lane) => canTransitionStage(stage, lane.stage));
}

function formatTaskCardTag(task, t) {
  if (task?.number) return `#${task.number}`;
  if (task?.kind === 'pull' && task?.pull?.number) return `PR #${task.pull.number}`;
  if (task?.kind === 'worktree') return task.isMainWorktree ? t('card.kind.mainWorktree') : t('card.kind.worktree');
  if (task?.kind === 'agent') {
    return task.externalSession?.adapterName || task.externalSession?.adapterId || t('card.kind.agent');
  }
  return String(task?.id || '');
}

function formatExternalAgentBadge(ext, t) {
  if (!ext) return null;
  const name = ext.adapterName || ext.adapterId || t('card.kind.agent');
  const status = String(ext.status || '').toLowerCase();
  if (status === 'running') {
    return { text: `${name} · ${t('agent.status.running')}`, tone: 'accent' };
  }
  if (status === 'needs_approval') {
    return { text: `${name} · ${t('agent.status.needs_approval')}`, tone: 'warn' };
  }
  if (status === 'error' || status === 'timed_out') {
    return { text: `${name} · ${t('agent.status.error')}`, tone: 'danger' };
  }
  if (status === 'completed') {
    return { text: `${name} · ${t('agent.status.completed')}`, tone: 'success' };
  }
  return { text: name, tone: '' };
}

function countRunningSessions(snapshot) {
  const sessions = Array.isArray(snapshot?.sessions) ? snapshot.sessions : [];
  const externalSessions = Array.isArray(snapshot?.externalSessions) ? snapshot.externalSessions : [];
  const seenExternalIds = new Set();
  let count = 0;
  for (const s of sessions) {
    if (s?.status === 'running') {
      count += 1;
      if (s.externalSessionId) seenExternalIds.add(String(s.externalSessionId));
    }
  }
  for (const ext of externalSessions) {
    if (!ext || ext.status !== 'running') continue;
    const id = String(ext.sessionId || '');
    if (id && seenExternalIds.has(id)) continue;
    if (id) seenExternalIds.add(id);
    count += 1;
  }
  return count;
}

function renderKanbanBoard({
  doc,
  container,
  t,
  snapshot,
  selectedTaskId,
  revertedTaskId,
  busyTaskId,
  activeLane = 'Plan',
  openMoveMenuTaskId = '',
  onChangeLane,
  onToggleMoveMenu,
  onSelectTask,
  onTransition,
  onToggleWatcher,
  onChangeMaxConcurrency
}) {
  container.textContent = '';

  const tasks = Array.isArray(snapshot?.tasks) ? snapshot.tasks : [];
  const runningCount = countRunningSessions(snapshot);
  const maxConcurrency = Number(snapshot?.maxConcurrency) || 2;
  const watcherEnabled = Boolean(snapshot?.watcher?.enabled);

  // Subbar: Auto-code toggle + concurrency indicator & stepper
  const subbar = doc.createElement('div');
  subbar.className = 'agy-lc-subbar';

  const leftGroup = doc.createElement('div');
  leftGroup.className = 'agy-lc-subbar-group';

  const autoBtn = doc.createElement('button');
  autoBtn.type = 'button';
  autoBtn.className = `agy-lc-btn ${watcherEnabled ? 'agy-lc-btn-primary' : ''}`;
  autoBtn.setAttribute('data-action', 'toggle-autocode');
  autoBtn.setAttribute('aria-pressed', watcherEnabled ? 'true' : 'false');
  autoBtn.textContent = `${t('drawer.autoCode')}: ${watcherEnabled ? t('drawer.autoCode.on') : t('drawer.autoCode.off')}`;
  autoBtn.addEventListener('click', () => onToggleWatcher?.(!watcherEnabled));
  leftGroup.appendChild(autoBtn);

  if (snapshot?.dataSource) {
    const srcPill = doc.createElement('span');
    srcPill.className = 'agy-lc-pill';
    srcPill.textContent = snapshot.dataSource === 'github'
      ? (snapshot.repo || t('drawer.source.github'))
      : t('drawer.source.local');
    leftGroup.appendChild(srcPill);
  }

  const rightGroup = doc.createElement('div');
  rightGroup.className = 'agy-lc-subbar-group';

  const concLabel = doc.createElement('span');
  concLabel.className = 'agy-lc-pill';
  concLabel.setAttribute('data-testid', 'concurrency-indicator');
  concLabel.textContent = `${t('drawer.concurrency')} ${runningCount}/${maxConcurrency}`;
  rightGroup.appendChild(concLabel);

  const decBtn = doc.createElement('button');
  decBtn.type = 'button';
  decBtn.className = 'agy-lc-btn agy-lc-btn-icon';
  decBtn.setAttribute('aria-label', t('drawer.concurrency.decrease'));
  decBtn.textContent = '−';
  decBtn.disabled = maxConcurrency <= 1;
  decBtn.addEventListener('click', () => onChangeMaxConcurrency?.(Math.max(1, maxConcurrency - 1)));
  rightGroup.appendChild(decBtn);

  const incBtn = doc.createElement('button');
  incBtn.type = 'button';
  incBtn.className = 'agy-lc-btn agy-lc-btn-icon';
  incBtn.setAttribute('aria-label', t('drawer.concurrency.increase'));
  incBtn.textContent = '+';
  incBtn.disabled = maxConcurrency >= 16;
  incBtn.addEventListener('click', () => onChangeMaxConcurrency?.(Math.min(16, maxConcurrency + 1)));
  rightGroup.appendChild(incBtn);

  subbar.appendChild(leftGroup);
  subbar.appendChild(rightGroup);
  container.appendChild(subbar);

  const liveRegion = doc.createElement('div');
  liveRegion.className = 'agy-lc-sr-only';
  liveRegion.setAttribute('aria-live', 'polite');
  container.appendChild(liveRegion);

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

  const currentLane = BOARD_LANES.some((l) => l.stage === activeLane) ? activeLane : 'Plan';

  const laneTabs = doc.createElement('div');
  laneTabs.className = 'agy-lc-lane-tabs';
  laneTabs.setAttribute('role', 'tablist');
  laneTabs.setAttribute('aria-label', t('board.laneSelect'));

  for (const laneDef of BOARD_LANES) {
    const count = tasks.filter((item) => resolveBoardLaneStage(item.stage) === laneDef.stage).length;
    const laneTabBtn = doc.createElement('button');
    laneTabBtn.type = 'button';
    laneTabBtn.className = 'agy-lc-lane-tab';
    laneTabBtn.setAttribute('role', 'tab');
    laneTabBtn.setAttribute('data-lane-tab', laneDef.stage);
    laneTabBtn.setAttribute('aria-selected', currentLane === laneDef.stage ? 'true' : 'false');

    const tabLabel = doc.createElement('span');
    tabLabel.className = 'agy-lc-lane-tab-label';
    tabLabel.textContent = t(laneDef.labelKey);
    const tabCount = doc.createElement('span');
    tabCount.className = 'agy-lc-pill';
    tabCount.textContent = String(count);

    laneTabBtn.appendChild(tabLabel);
    laneTabBtn.appendChild(tabCount);
    laneTabBtn.addEventListener('click', () => onChangeLane?.(laneDef.stage));
    laneTabs.appendChild(laneTabBtn);
  }
  body.appendChild(laneTabs);

  const board = doc.createElement('div');
  board.className = 'agy-lc-board';
  board.setAttribute('role', 'region');
  board.setAttribute('aria-label', t('drawer.tab.board'));

  let draggedTask = null;

  for (const laneDef of BOARD_LANES) {
    const laneTasks = tasks.filter((item) => resolveBoardLaneStage(item.stage) === laneDef.stage);
    const laneEl = doc.createElement('div');
    laneEl.className = 'agy-lc-lane';
    if (laneDef.stage === currentLane) laneEl.classList.add('is-active-lane');
    laneEl.setAttribute('data-lane', laneDef.stage);

    laneEl.addEventListener('dragover', (e) => {
      if (!draggedTask) return;
      if (canTransitionStage(draggedTask.stage || 'Plan', laneDef.stage)) {
        e.preventDefault();
        laneEl.classList.add('is-drop-target');
      }
    });

    laneEl.addEventListener('dragleave', () => {
      laneEl.classList.remove('is-drop-target');
    });

    laneEl.addEventListener('drop', (e) => {
      e.preventDefault();
      laneEl.classList.remove('is-drop-target');
      if (!draggedTask) return;
      const fromStage = draggedTask.stage || 'Plan';
      const toStage = laneDef.stage;
      const dropped = draggedTask;
      draggedTask = null;
      if (canTransitionStage(fromStage, toStage)) {
        liveRegion.textContent = `${dropped.title || dropped.id} → ${toStage}`;
        onTransition?.(dropped, fromStage, toStage);
      }
    });

    const head = doc.createElement('div');
    head.className = 'agy-lc-lane-head';
    const headTitle = doc.createElement('span');
    headTitle.textContent = t(laneDef.labelKey);
    const headCount = doc.createElement('span');
    headCount.className = 'agy-lc-pill';
    headCount.textContent = String(laneTasks.length);
    head.appendChild(headTitle);
    head.appendChild(headCount);
    laneEl.appendChild(head);

    if (laneTasks.length === 0) {
      const emptyLane = doc.createElement('div');
      emptyLane.className = 'agy-lc-empty';
      emptyLane.style.padding = '12px 4px';
      emptyLane.textContent = t('drawer.emptyLane');
      laneEl.appendChild(emptyLane);
    }

    for (const task of laneTasks) {
      const card = doc.createElement('div');
      card.className = 'agy-lc-card';
      if (task.id === selectedTaskId) card.classList.add('is-selected');
      if (task.id === revertedTaskId) card.classList.add('is-reverted');
      card.setAttribute('data-task-id', String(task.id));
      card.setAttribute('data-stage', laneDef.stage);
      card.setAttribute('draggable', 'true');

      card.addEventListener('dragstart', (e) => {
        draggedTask = task;
        card.classList.add('is-dragging');
        try { e.dataTransfer?.setData('text/plain', String(task.id)); } catch {}
      });
      card.addEventListener('dragend', () => {
        card.classList.remove('is-dragging');
        draggedTask = null;
        board.querySelectorAll('.is-drop-target').forEach((el) => el.classList.remove('is-drop-target'));
      });
      card.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        onSelectTask?.(task.id, { openPipeline: true });
      });

      const top = doc.createElement('div');
      top.className = 'agy-lc-card-top';
      const idSpan = doc.createElement('span');
      idSpan.className = 'agy-lc-card-id';
      idSpan.textContent = formatTaskCardTag(task, t);
      const handle = doc.createElement('span');
      handle.className = 'agy-lc-drag-handle';
      handle.textContent = '⋮⋮';
      handle.setAttribute('title', t('board.dragHint'));
      top.appendChild(idSpan);
      top.appendChild(handle);
      card.appendChild(top);

      const titleEl = doc.createElement('div');
      titleEl.className = 'agy-lc-card-title';
      titleEl.textContent = task.title || task.id;
      card.appendChild(titleEl);

      const meta = doc.createElement('div');
      meta.className = 'agy-lc-card-meta';
      const extBadge = formatExternalAgentBadge(task.externalSession, t);
      if (extBadge) {
        const p = doc.createElement('span');
        p.className = `agy-lc-pill ${extBadge.tone ? `agy-lc-pill-${extBadge.tone}` : ''}`.trim();
        p.textContent = extBadge.text;
        meta.appendChild(p);
      } else if (task.headlessSession?.status === 'running' || task.hostSession?.status === 'running') {
        const p = doc.createElement('span');
        p.className = 'agy-lc-pill agy-lc-pill-accent';
        p.textContent = t('topbar.badge.running');
        meta.appendChild(p);
      }
      if (Array.isArray(task.pendingApprovals) && task.pendingApprovals.length > 0) {
        const p = doc.createElement('span');
        p.className = 'agy-lc-pill agy-lc-pill-warn';
        p.textContent = t('topbar.badge.approval');
        meta.appendChild(p);
      }
      if (task.stage === 'Verify') {
        const p = doc.createElement('span');
        p.className = 'agy-lc-pill agy-lc-pill-warn';
        p.textContent = t('stage.verify');
        meta.appendChild(p);
      }
      if (task.pull?.number && task.kind !== 'pull') {
        const p = doc.createElement('span');
        p.className = 'agy-lc-pill';
        p.textContent = `PR #${task.pull.number}`;
        meta.appendChild(p);
      }
      if (task.isMainWorktree && task.kind !== 'worktree') {
        const p = doc.createElement('span');
        p.className = 'agy-lc-pill';
        p.textContent = t('card.kind.mainWorktree');
        meta.appendChild(p);
      }
      if (meta.childNodes.length > 0) {
        card.appendChild(meta);
      }

      const isAgentOnlyCard = task.kind === 'agent';
      const { prev, next } = isAgentOnlyCard ? { prev: null, next: null } : getAdjacentStages(laneDef.stage);
      const allowedTargets = isAgentOnlyCard ? [] : getAllowedTargetStages(laneDef.stage);
      const isMenuOpen = Boolean(openMoveMenuTaskId && String(openMoveMenuTaskId) === String(task.id));
      const actions = doc.createElement('div');
      actions.className = 'agy-lc-card-actions';

      const stepBtns = doc.createElement('div');
      stepBtns.className = 'agy-lc-card-step-btns';

      const prevBtn = doc.createElement('button');
      prevBtn.type = 'button';
      prevBtn.className = 'agy-lc-btn agy-lc-btn-icon';
      prevBtn.textContent = '←';
      prevBtn.setAttribute('aria-label', `${t('board.moveLeft')}: ${prev || ''}`);
      prevBtn.setAttribute('data-move-to', prev || '');
      prevBtn.disabled = !prev || busyTaskId === task.id;
      prevBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (prev) onTransition?.(task, laneDef.stage, prev);
      });

      const nextBtn = doc.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'agy-lc-btn agy-lc-btn-icon';
      nextBtn.textContent = '→';
      nextBtn.setAttribute('aria-label', `${t('board.moveRight')}: ${next || ''}`);
      nextBtn.setAttribute('data-move-to', next || '');
      nextBtn.disabled = !next || busyTaskId === task.id;
      nextBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (next) onTransition?.(task, laneDef.stage, next);
      });

      stepBtns.appendChild(prevBtn);
      stepBtns.appendChild(nextBtn);
      actions.appendChild(stepBtns);

      if (allowedTargets.length > 0) {
        const moveTrigger = doc.createElement('button');
        moveTrigger.type = 'button';
        moveTrigger.className = `agy-lc-btn agy-lc-move-trigger ${isMenuOpen ? 'agy-lc-btn-primary' : ''}`;
        moveTrigger.setAttribute('data-action', 'toggle-move-menu');
        moveTrigger.setAttribute('aria-expanded', isMenuOpen ? 'true' : 'false');
        moveTrigger.disabled = busyTaskId === task.id;
        moveTrigger.textContent = `${t('board.moveTo')} ▾`;
        moveTrigger.addEventListener('click', (e) => {
          e.stopPropagation();
          onToggleMoveMenu?.(isMenuOpen ? '' : String(task.id));
        });
        actions.appendChild(moveTrigger);
      }

      card.appendChild(actions);

      if (isMenuOpen && allowedTargets.length > 0) {
        const moveMenu = doc.createElement('div');
        moveMenu.className = 'agy-lc-move-menu';
        moveMenu.setAttribute('role', 'menu');
        moveMenu.setAttribute('aria-label', t('board.moveTo'));
        for (const target of allowedTargets) {
          const optBtn = doc.createElement('button');
          optBtn.type = 'button';
          optBtn.className = 'agy-lc-btn agy-lc-move-option';
          optBtn.setAttribute('role', 'menuitem');
          optBtn.setAttribute('data-move-target', target.stage);
          optBtn.disabled = busyTaskId === task.id;
          optBtn.textContent = `→ ${t('board.moveToStage', { stage: t(target.labelKey) })}`;
          optBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            onToggleMoveMenu?.('');
            onTransition?.(task, laneDef.stage, target.stage);
          });
          moveMenu.appendChild(optBtn);
        }
        card.appendChild(moveMenu);
      }

      laneEl.appendChild(card);
    }

    board.appendChild(laneEl);
  }

  body.appendChild(board);
  container.appendChild(body);
}

module.exports = {
  BOARD_LANES,
  canTransitionStage,
  getAdjacentStages,
  getAllowedTargetStages,
  renderKanbanBoard
};
