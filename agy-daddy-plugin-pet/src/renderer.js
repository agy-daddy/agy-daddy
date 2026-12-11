'use strict';

let disposers = [];

function readViewportState() {
  const win = typeof window !== 'undefined' ? window : globalThis;
  const doc = typeof document !== 'undefined' ? document : null;
  const width = Number(win?.innerWidth || doc?.documentElement?.clientWidth || 1280);
  const height = Number(win?.innerHeight || doc?.documentElement?.clientHeight || 800);
  const compactAttr = doc?.documentElement?.getAttribute?.('data-agy-compact-viewport');
  const shortAttr = doc?.documentElement?.getAttribute?.('data-agy-short-viewport');
  const compact = compactAttr === 'true' || (Number.isFinite(width) && width > 0 && width <= 600);
  const short = shortAttr === 'true' || (Number.isFinite(height) && height > 0 && height <= 560);
  return {
    compact,
    short,
    width: Number.isFinite(width) && width > 0 ? Math.round(width) : 1280,
    height: Number.isFinite(height) && height > 0 ? Math.round(height) : 800,
    safeBottomPx: (compact || short) ? 36 : 0
  };
}

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyRendererContext} ctx */
async function mount(ctx) {
  dispose();

  let lastSessionKey = '';

  function syncActiveSession() {
    const cascadeId = ctx.hostDom?.getSessionId?.() || null;
    const busy = Boolean(ctx.hostDom?.isAssistantBusy?.());
    const viewport = readViewportState();
    const key = `${cascadeId || ''}:${busy ? 1 : 0}:${viewport.compact ? 1 : 0}:${viewport.short ? 1 : 0}:${viewport.width}x${viewport.height}`;
    if (key === lastSessionKey) return;
    lastSessionKey = key;
    Promise.resolve(ctx.bridge?.post?.('/active-session', { cascadeId, busy, viewport })).catch(() => {});
  }

  const stopActivePoll = ctx.schedule.every(1000, () => {
    syncActiveSession();
  });

  const win = typeof window !== 'undefined' ? window : globalThis;
  const onResize = () => syncActiveSession();
  if (typeof win?.addEventListener === 'function') {
    win.addEventListener('resize', onResize);
  }

  syncActiveSession();

  disposers.push(
    () => { if (typeof stopActivePoll === 'function') stopActivePoll(); },
    () => {
      if (typeof win?.removeEventListener === 'function') {
        win.removeEventListener('resize', onResize);
      }
    }
  );
}

function dispose() {
  for (const fn of disposers.splice(0)) {
    try { if (typeof fn === 'function') fn(); } catch {}
  }
}

module.exports = {
  mount,
  dispose
};
