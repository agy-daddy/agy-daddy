import '@testing-library/jest-dom/vitest';
import { act, cleanup } from '@testing-library/preact';
import { afterAll, afterEach } from 'vitest';

const origSetTimeout = globalThis.setTimeout;
const origClearTimeout = globalThis.clearTimeout;
const origSetInterval = globalThis.setInterval;
const origClearInterval = globalThis.clearInterval;
const origRequestAnimationFrame = globalThis.requestAnimationFrame;
const origCancelAnimationFrame = globalThis.cancelAnimationFrame;

const pendingTimeouts = new Set<ReturnType<typeof setTimeout>>();
const pendingIntervals = new Set<ReturnType<typeof setInterval>>();
const pendingRafs = new Set<number>();

globalThis.setTimeout = ((fn: TimerHandler, delay?: number, ...args: unknown[]) => {
  const id = origSetTimeout((...cbArgs: unknown[]) => {
    pendingTimeouts.delete(id);
    if (typeof fn === 'function') {
      fn(...cbArgs);
    }
  }, delay, ...args);
  pendingTimeouts.add(id);
  return id;
}) as typeof setTimeout;

globalThis.clearTimeout = ((id?: ReturnType<typeof setTimeout>) => {
  if (id !== undefined) {
    pendingTimeouts.delete(id);
  }
  return origClearTimeout(id);
}) as typeof clearTimeout;

globalThis.setInterval = ((fn: TimerHandler, delay?: number, ...args: unknown[]) => {
  const id = origSetInterval(fn, delay, ...args);
  pendingIntervals.add(id);
  return id;
}) as typeof setInterval;

globalThis.clearInterval = ((id?: ReturnType<typeof setInterval>) => {
  if (id !== undefined) {
    pendingIntervals.delete(id);
  }
  return origClearInterval(id);
}) as typeof clearInterval;

if (typeof origRequestAnimationFrame === 'function' && typeof origCancelAnimationFrame === 'function') {
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    const id = origRequestAnimationFrame((time: number) => {
      pendingRafs.delete(id);
      cb(time);
    });
    pendingRafs.add(id);
    return id;
  }) as typeof requestAnimationFrame;

  globalThis.cancelAnimationFrame = ((id: number) => {
    pendingRafs.delete(id);
    return origCancelAnimationFrame(id);
  }) as typeof cancelAnimationFrame;
}

function drainPendingTimers() {
  for (const id of pendingRafs) {
    origCancelAnimationFrame(id);
  }
  pendingRafs.clear();

  for (const id of pendingTimeouts) {
    origClearTimeout(id);
  }
  pendingTimeouts.clear();

  for (const id of pendingIntervals) {
    origClearInterval(id);
  }
  pendingIntervals.clear();
}

afterEach(() => {
  act(() => {
    cleanup();
  });
  drainPendingTimers();
});

afterAll(() => {
  drainPendingTimers();
});
