'use strict';

const STAGE_ORDER = ['Plan', 'Work', 'Review', 'Ship'];

function normalizeCapsuleMode(raw) {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'off' || val === 'compact' || val === 'standard') return val;
  return 'compact';
}

function getTaskAlertInfo(task, t) {
  if (!task) return null;
  if (Array.isArray(task.pendingApprovals) && task.pendingApprovals.length > 0) {
    return { kind: 'approval', tone: 'warn', text: t('topbar.badge.approval') };
  }
  const checks = task.pull?.checksSummary || task.checksSummary;
  if (checks && Number(checks.failed) > 0) {
    return { kind: 'ciFailed', tone: 'danger', text: t('topbar.badge.ciFailed') };
  }
  if (
    task.headlessSession?.status === 'running' ||
    task.hostSession?.status === 'running' ||
    task.externalSession?.status === 'running'
  ) {
    return { kind: 'running', tone: 'accent', text: t('topbar.badge.running') };
  }
  return null;
}

function selectActiveTask(tasks = []) {
  const active = (Array.isArray(tasks) ? tasks : []).filter((task) => task && task.stage && task.stage !== 'Done');
  if (active.length === 0) return null;

  const score = (task) => {
    let s = 0;
    if (Array.isArray(task.pendingApprovals) && task.pendingApprovals.length > 0) s += 100;
    const checks = task.pull?.checksSummary || task.checksSummary;
    if (checks && Number(checks.failed) > 0) s += 80;
    if (
      task.headlessSession?.status === 'running' ||
      task.hostSession?.status === 'running' ||
      task.externalSession?.status === 'running'
    ) s += 60;
    if (task.stage === 'Verify') s += 50;
    else if (task.stage === 'Ship') s += 40;
    else if (task.stage === 'Review') s += 30;
    else if (task.stage === 'Work') s += 20;
    else s += 10;
    return s;
  };

  return active.slice().sort((a, b) => score(b) - score(a))[0] || null;
}

function formatStageDots(stage) {
  const idx = stage === 'Verify' ? STAGE_ORDER.length - 1 : STAGE_ORDER.indexOf(stage);
  return STAGE_ORDER.map((_, i) => (i <= idx ? '●' : '○')).join(' ');
}

function buildCapsuleSvg(tone = '') {
  const stroke = tone === 'danger'
    ? 'var(--ag-text-danger, #f87171)'
    : tone === 'warn'
      ? 'var(--ag-ring-warn, #fbbf24)'
      : 'var(--ag-effective-accent, currentColor)';
  return `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">`
    + `<path d="M8 1.5L14 5v6l-6 3.5L2 11V5l6-3.5z" stroke="${stroke}" stroke-width="1.4" stroke-linejoin="round"/>`
    + `<circle cx="8" cy="8" r="2" fill="${stroke}"/>`
    + `</svg>`;
}

function isCompactHostViewport() {
  try {
    const doc = globalThis.document;
    const win = globalThis.window;
    if (doc?.documentElement?.getAttribute?.('data-agy-compact-viewport') === 'true') {
      return true;
    }
    const vw = Number(win?.innerWidth || doc?.documentElement?.clientWidth || 0);
    return vw > 0 && vw <= 600;
  } catch {
    return false;
  }
}

function buildCapsuleViewModel(snapshot = {}, mode = 'compact', t = (k) => k, opts = {}) {
  const rawMode = normalizeCapsuleMode(mode);
  if (rawMode === 'off') {
    return { visible: false, mode: 'off' };
  }
  const compactViewport = Boolean(opts?.compactViewport);
  const normalizedMode = compactViewport ? 'compact' : rawMode;

  const tasks = Array.isArray(snapshot?.tasks) ? snapshot.tasks : [];
  const activeTask = selectActiveTask(tasks);

  if (!activeTask) {
    return {
      visible: true,
      mode: normalizedMode,
      idle: true,
      tone: '',
      label: normalizedMode === 'standard' ? t('topbar.idle') : '',
      segments: normalizedMode === 'standard' ? [{ text: t('topbar.idle'), tone: 'muted' }] : [],
      title: t('topbar.title.idle'),
      iconSvg: buildCapsuleSvg('')
    };
  }

  const stage = activeTask.stage || 'Plan';
  const taskTag = activeTask.number
    ? `#${activeTask.number}`
    : (activeTask.kind === 'pull' && activeTask.pull?.number
        ? `PR #${activeTask.pull.number}`
        : String(activeTask.id || '').slice(0, 8));
  const alert = getTaskAlertInfo(activeTask, t);
  const tone = alert?.tone || (stage === 'Work' ? 'accent' : '');

  if (normalizedMode === 'compact') {
    const primaryLabel = compactViewport
      ? (alert ? `${taskTag} · ${alert.text}` : `${taskTag} · ${stage}`)
      : `${taskTag} · ${stage}`;
    const segments = [
      { text: primaryLabel, tone: tone || 'default' }
    ];
    if (alert && !compactViewport) {
      segments.push({ text: alert.text, tone: alert.tone });
    }
    return {
      visible: true,
      mode: 'compact',
      compactViewport,
      idle: false,
      tone,
      label: segments.map((s) => s.text).join(' · '),
      segments,
      title: `${t('topbar.title.active')} (${taskTag} ${activeTask.title || ''} · ${stage})`,
      iconSvg: buildCapsuleSvg(tone)
    };
  }

  const dots = formatStageDots(stage);
  const segments = [
    { text: dots, tone: tone || 'default' },
    { text: `${taskTag} ${stage}`, tone: 'default' }
  ];
  if (alert) {
    segments.push({ text: alert.text, tone: alert.tone });
  }
  return {
    visible: true,
    mode: 'standard',
    idle: false,
    tone,
    label: `${dots} · ${taskTag} ${stage}${alert ? ` · ${alert.text}` : ''}`,
    segments,
    title: `${t('topbar.title.active')} (${taskTag} ${activeTask.title || ''} · ${stage})`,
    iconSvg: buildCapsuleSvg(tone)
  };
}

function createTopbarCapsuleController({ ctx, t, onToggleDrawer }) {
  let stopUnit = null;
  let currentMode = 'compact';
  let lastSnapshot = {};
  let disposed = false;

  function applyUpdate() {
    if (disposed || !ctx?.topbar) return;
    const vm = buildCapsuleViewModel(lastSnapshot, currentMode, t, {
      compactViewport: isCompactHostViewport()
    });
    if (!vm.visible) {
      if (typeof stopUnit === 'function') {
        try { stopUnit(); } catch {}
        stopUnit = null;
      }
      ctx.topbar.setAvailable?.(false);
      return;
    }

    ctx.topbar.setAvailable?.(true);
    const payload = {
      label: vm.label,
      title: vm.title,
      iconSvg: vm.iconSvg,
      segments: vm.segments,
      tone: vm.tone || ''
    };

    if (!stopUnit && typeof ctx.topbar.registerUnit === 'function') {
      stopUnit = ctx.topbar.registerUnit({
        id: 'lifecycle',
        order: 28,
        ...payload,
        onClick: () => {
          if (typeof onToggleDrawer === 'function') onToggleDrawer();
        }
      });
    } else if (typeof ctx.topbar.updateUnit === 'function') {
      void ctx.topbar.updateUnit('lifecycle', payload);
    }
  }

  const onResize = () => {
    if (!disposed) applyUpdate();
  };
  globalThis.window?.addEventListener?.('resize', onResize);

  return {
    setMode(mode) {
      currentMode = normalizeCapsuleMode(mode);
      applyUpdate();
    },
    updateSnapshot(snapshot) {
      lastSnapshot = snapshot || {};
      applyUpdate();
    },
    refresh() {
      applyUpdate();
    },
    getState() {
      return {
        mode: currentMode,
        registered: Boolean(stopUnit),
        viewModel: buildCapsuleViewModel(lastSnapshot, currentMode, t, {
          compactViewport: isCompactHostViewport()
        })
      };
    },
    dispose() {
      disposed = true;
      globalThis.window?.removeEventListener?.('resize', onResize);
      if (typeof stopUnit === 'function') {
        try { stopUnit(); } catch {}
        stopUnit = null;
      }
      ctx?.topbar?.setAvailable?.(false);
    }
  };
}

module.exports = {
  STAGE_ORDER,
  normalizeCapsuleMode,
  getTaskAlertInfo,
  selectActiveTask,
  formatStageDots,
  buildCapsuleViewModel,
  createTopbarCapsuleController
};
