'use strict';

const { buildGanttModel } = require('./gantt-timeline');

const ROW_HEIGHT = 44;

function formatShortDate(isoOrMs) {
  const ms = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(String(isoOrMs || ''));
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${mm}/${dd}`;
}

function renderGanttView({
  doc,
  container,
  t,
  snapshot,
  selectedTaskId,
  scale = 'day',
  stageFilter = 'all',
  pullChecksCache = null,
  nowMs = Date.now(),
  onChangeScale,
  onChangeFilter,
  onSelectTask
}) {
  container.textContent = '';

  const subbar = doc.createElement('div');
  subbar.className = 'agy-lc-subbar';

  const leftGroup = doc.createElement('div');
  leftGroup.className = 'agy-lc-subbar-group';

  // Zoom segmented control
  const zoomSeg = doc.createElement('div');
  zoomSeg.className = 'agy-lc-gantt-zoom';
  zoomSeg.setAttribute('role', 'group');
  zoomSeg.setAttribute('aria-label', t('gantt.scaleLabel'));
  for (const s of ['hour', 'day', 'week']) {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'agy-lc-gantt-zoom-btn';
    btn.setAttribute('data-scale', s);
    btn.setAttribute('aria-pressed', scale === s ? 'true' : 'false');
    btn.textContent = t(`gantt.scale.${s}`);
    btn.addEventListener('click', () => onChangeScale?.(s));
    zoomSeg.appendChild(btn);
  }
  leftGroup.appendChild(zoomSeg);

  const stageLabel = (stage, short = false) => {
    const key = String(stage || 'Plan').toLowerCase();
    return t(short ? `stage.short.${key}` : `stage.${key}`);
  };

  // Stage filter select
  const filterSelect = doc.createElement('select');
  filterSelect.className = 'agy-lc-select agy-lc-gantt-filter';
  filterSelect.setAttribute('aria-label', t('gantt.filterLabel'));
  const filterOpts = [
    ['all', t('gantt.filter.all')],
    ['active', t('gantt.filter.active')],
    ['Plan', stageLabel('Plan')],
    ['Work', stageLabel('Work')],
    ['Review', stageLabel('Review')],
    ['Ship', stageLabel('Ship')],
    ['Verify', stageLabel('Verify')],
    ['Done', stageLabel('Done')]
  ];
  for (const [val, label] of filterOpts) {
    const opt = doc.createElement('option');
    opt.value = val;
    opt.textContent = label;
    if (val === stageFilter) opt.selected = true;
    filterSelect.appendChild(opt);
  }
  filterSelect.addEventListener('change', () => onChangeFilter?.(filterSelect.value));
  leftGroup.appendChild(filterSelect);

  const rightGroup = doc.createElement('div');
  rightGroup.className = 'agy-lc-subbar-group';

  const nowLegend = doc.createElement('span');
  nowLegend.className = 'agy-lc-pill agy-lc-pill-accent';
  nowLegend.textContent = `| ${t('gantt.now')}`;
  rightGroup.appendChild(nowLegend);

  const msLegend = doc.createElement('span');
  msLegend.className = 'agy-lc-pill agy-lc-pill-warn';
  msLegend.textContent = `⚑ ${t('gantt.milestone')}`;
  rightGroup.appendChild(msLegend);

  const sourcePill = doc.createElement('span');
  sourcePill.className = 'agy-lc-pill';
  sourcePill.textContent = snapshot?.dataSource === 'github' ? t('drawer.source.github') : t('drawer.source.local');
  rightGroup.appendChild(sourcePill);

  subbar.appendChild(leftGroup);
  subbar.appendChild(rightGroup);
  container.appendChild(subbar);

  const body = doc.createElement('div');
  body.className = 'agy-lc-body agy-lc-gantt-body';

  if (!snapshot?.repoPath) {
    const empty = doc.createElement('div');
    empty.className = 'agy-lc-empty';
    empty.textContent = t('drawer.noRepo');
    body.appendChild(empty);
    container.appendChild(body);
    return;
  }

  const allTasks = Array.isArray(snapshot.tasks) ? snapshot.tasks : [];
  if (allTasks.length === 0) {
    const empty = doc.createElement('div');
    empty.className = 'agy-lc-empty';
    empty.textContent = t('drawer.emptyTasks');
    body.appendChild(empty);
    container.appendChild(body);
    return;
  }

  const model = buildGanttModel({
    tasks: allTasks,
    nowMs,
    scale,
    stageFilter,
    pullChecksCache
  });

  if (model.rows.length === 0) {
    const empty = doc.createElement('div');
    empty.className = 'agy-lc-empty';
    empty.textContent = t('gantt.emptyFilter');
    body.appendChild(empty);
    container.appendChild(body);
    return;
  }

  const scrollWrap = doc.createElement('div');
  scrollWrap.className = 'agy-lc-gantt-scroll';
  scrollWrap.setAttribute('data-scale', scale);

  const canvas = doc.createElement('div');
  canvas.className = 'agy-lc-gantt-canvas';

  // Sticky Header Row
  const headerRow = doc.createElement('div');
  headerRow.className = 'agy-lc-gantt-header-row';

  const corner = doc.createElement('div');
  corner.className = 'agy-lc-gantt-corner';
  corner.textContent = t('gantt.taskCol');
  headerRow.appendChild(corner);

  const axis = doc.createElement('div');
  axis.className = 'agy-lc-gantt-axis';
  axis.style.width = `${model.range.totalWidthPx}px`;

  for (const tick of model.range.ticks) {
    const tickEl = doc.createElement('span');
    tickEl.className = 'agy-lc-gantt-tick-label';
    tickEl.style.left = `${tick.x}px`;
    tickEl.textContent = tick.label;
    axis.appendChild(tickEl);
  }

  const nowHead = doc.createElement('span');
  nowHead.className = 'agy-lc-gantt-now-badge';
  nowHead.style.left = `${model.range.nowX}px`;
  nowHead.textContent = t('gantt.now');
  axis.appendChild(nowHead);

  model.milestones.forEach((m, idx) => {
    const msHead = doc.createElement('span');
    msHead.className = 'agy-lc-gantt-milestone-badge';
    msHead.style.left = `${m.x}px`;
    if (idx % 2 === 1) msHead.classList.add('is-staggered');
    const dateStr = formatShortDate(m.dueMs);
    msHead.textContent = `⚑ ${m.title}${dateStr ? ` (${dateStr})` : ''}`;
    msHead.setAttribute('title', `${m.title} — ${m.dueOn}`);
    axis.appendChild(msHead);
  });

  headerRow.appendChild(axis);
  canvas.appendChild(headerRow);

  // Rows Wrapper
  const rowsWrap = doc.createElement('div');
  rowsWrap.className = 'agy-lc-gantt-rows';
  rowsWrap.style.height = `${model.rows.length * ROW_HEIGHT}px`;

  // Overlay Track Layer (vertical grid lines, now line, milestone lines, dependency SVG)
  const overlayLayer = doc.createElement('div');
  overlayLayer.className = 'agy-lc-gantt-overlay';
  overlayLayer.style.width = `${model.range.totalWidthPx}px`;
  overlayLayer.style.height = `${model.rows.length * ROW_HEIGHT}px`;

  for (const tick of model.range.ticks) {
    const line = doc.createElement('div');
    line.className = 'agy-lc-gantt-grid-line';
    line.style.left = `${tick.x}px`;
    overlayLayer.appendChild(line);
  }

  const nowLine = doc.createElement('div');
  nowLine.className = 'agy-lc-gantt-now-line';
  nowLine.style.left = `${model.range.nowX}px`;
  nowLine.setAttribute('data-role', 'now-line');
  overlayLayer.appendChild(nowLine);

  for (const m of model.milestones) {
    const msLine = doc.createElement('div');
    msLine.className = 'agy-lc-gantt-milestone-line';
    msLine.style.left = `${m.x}px`;
    msLine.setAttribute('data-role', 'milestone-line');
    msLine.setAttribute('data-milestone', m.title);
    msLine.setAttribute('title', `${t('gantt.milestone')}: ${m.title} (${formatShortDate(m.dueMs)})`);
    overlayLayer.appendChild(msLine);
  }

  if (model.edges.length > 0 && typeof doc.createElementNS === 'function') {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = doc.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', 'agy-lc-gantt-deps-svg');
    svg.setAttribute('width', String(model.range.totalWidthPx));
    svg.setAttribute('height', String(model.rows.length * ROW_HEIGHT));
    svg.setAttribute('aria-hidden', 'true');

    const defs = doc.createElementNS(svgNS, 'defs');
    const marker = doc.createElementNS(svgNS, 'marker');
    marker.setAttribute('id', 'agy-lc-gantt-arrow');
    marker.setAttribute('viewBox', '0 0 8 8');
    marker.setAttribute('refX', '6');
    marker.setAttribute('refY', '4');
    marker.setAttribute('markerWidth', '6');
    marker.setAttribute('markerHeight', '6');
    marker.setAttribute('orient', 'auto-start-reverse');
    const arrowPath = doc.createElementNS(svgNS, 'path');
    arrowPath.setAttribute('d', 'M 0 1 L 7 4 L 0 7 z');
    arrowPath.setAttribute('fill', 'currentColor');
    marker.appendChild(arrowPath);
    defs.appendChild(marker);
    svg.appendChild(defs);

    for (const edge of model.edges) {
      const y1 = edge.fromRow * ROW_HEIGHT + ROW_HEIGHT / 2;
      const y2 = edge.toRow * ROW_HEIGHT + ROW_HEIGHT / 2;
      const x1 = edge.fromX;
      const x2 = edge.toX;
      const dx = Math.max(16, Math.abs(x2 - x1) * 0.45);
      const path = doc.createElementNS(svgNS, 'path');
      path.setAttribute('class', 'agy-lc-gantt-dep-path');
      path.setAttribute('data-from', edge.fromId);
      path.setAttribute('data-to', edge.toId);
      path.setAttribute('d', `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`);
      path.setAttribute('marker-end', 'url(#agy-lc-gantt-arrow)');
      svg.appendChild(path);
    }

    overlayLayer.appendChild(svg);
  }

  rowsWrap.appendChild(overlayLayer);

  // Task Rows
  for (const row of model.rows) {
    const { task, interval, deps, badges } = row;
    const rowEl = doc.createElement('div');
    rowEl.className = 'agy-lc-gantt-row';
    if (String(task.id) === String(selectedTaskId)) {
      rowEl.classList.add('is-selected');
    }
    rowEl.setAttribute('data-task-id', String(task.id));

    const taskCell = doc.createElement('button');
    taskCell.type = 'button';
    taskCell.className = 'agy-lc-gantt-task-cell';
    taskCell.setAttribute('title', `${task.id} ${task.title || ''} — ${t('gantt.clickToPipeline')}`);
    taskCell.addEventListener('click', () => onSelectTask?.(task.id, { openPipeline: true }));

    const titleLine = doc.createElement('div');
    titleLine.className = 'agy-lc-gantt-task-title';
    const idPrefix = task.number ? `#${task.number}` : String(task.id);
    titleLine.textContent = `${idPrefix} ${task.title || ''}`.trim();
    taskCell.appendChild(titleLine);

    const metaLine = doc.createElement('div');
    metaLine.className = 'agy-lc-gantt-task-meta';
    const stageSpan = doc.createElement('span');
    stageSpan.className = `agy-lc-gantt-stage-tag stage-${String(interval.stage).toLowerCase()}`;
    stageSpan.textContent = stageLabel(interval.stage, true);
    metaLine.appendChild(stageSpan);

    if (deps.length > 0) {
      const depSpan = doc.createElement('span');
      depSpan.className = 'agy-lc-gantt-dep-chip';
      depSpan.textContent = `${t('gantt.blockedBy')} ${deps.join(', ')}`;
      metaLine.appendChild(depSpan);
    }
    taskCell.appendChild(metaLine);
    rowEl.appendChild(taskCell);

    const track = doc.createElement('div');
    track.className = 'agy-lc-gantt-track';
    track.style.width = `${model.range.totalWidthPx}px`;

    const bar = doc.createElement('button');
    bar.type = 'button';
    bar.className = `agy-lc-gantt-bar stage-${String(interval.stage).toLowerCase()}`;
    if (interval.isOngoing) bar.classList.add('is-ongoing');
    bar.setAttribute('data-task-id', String(task.id));
    bar.setAttribute('data-stage', interval.stage);
    bar.style.left = `${row.startX}px`;
    bar.style.width = `${row.barWidth}px`;
    const stageText = stageLabel(interval.stage, true);
    bar.setAttribute(
      'title',
      `${idPrefix} ${task.title || ''}\n${stageText} (${formatShortDate(interval.startMs)} → ${
        interval.isOngoing ? t('gantt.now') : formatShortDate(interval.endMs)
      })\n${t('gantt.clickToPipeline')}`
    );
    bar.setAttribute('aria-label', `${idPrefix} ${task.title || ''} ${stageText}`);
    bar.addEventListener('click', () => onSelectTask?.(task.id, { openPipeline: true }));

    if (row.workStartX !== null && row.workStartX > row.startX && row.workStartX < row.endX) {
      const lead = doc.createElement('span');
      lead.className = 'agy-lc-gantt-bar-lead';
      lead.style.width = `${Math.max(4, row.workStartX - row.startX)}px`;
      bar.appendChild(lead);
    }

    const barLabel = doc.createElement('span');
    barLabel.className = 'agy-lc-gantt-bar-label';
    barLabel.textContent = idPrefix;
    bar.appendChild(barLabel);

    if (badges.running || badges.approval || badges.ciFailed) {
      const badgeGroup = doc.createElement('span');
      badgeGroup.className = 'agy-lc-gantt-bar-badges';
      if (badges.running) {
        const b = doc.createElement('span');
        b.className = 'agy-lc-gantt-dot is-running';
        b.setAttribute('title', t('topbar.badge.running'));
        badgeGroup.appendChild(b);
      }
      if (badges.approval) {
        const b = doc.createElement('span');
        b.className = 'agy-lc-gantt-dot is-approval';
        b.setAttribute('title', t('topbar.badge.approval'));
        badgeGroup.appendChild(b);
      }
      if (badges.ciFailed) {
        const b = doc.createElement('span');
        b.className = 'agy-lc-gantt-dot is-ci-failed';
        b.setAttribute('title', t('topbar.badge.ciFailed'));
        badgeGroup.appendChild(b);
      }
      bar.appendChild(badgeGroup);
    }

    track.appendChild(bar);
    rowEl.appendChild(track);
    rowsWrap.appendChild(rowEl);
  }

  canvas.appendChild(rowsWrap);
  scrollWrap.appendChild(canvas);
  body.appendChild(scrollWrap);
  container.appendChild(body);
}

module.exports = {
  ROW_HEIGHT,
  renderGanttView
};
