'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const { activate, deactivate, _getTestHooks } = require(path.join(PLUGIN_ROOT, 'src', 'node'));

function createLightweightHost({ onRpc, initialSettings = {} } = {}) {
  const settings = {
    enabled: true,
    displayMode: 'web-only',
    desktopVisible: false,
    webVisible: true,
    followCurrentSession: true,
    excludeCurrentSession: false,
    projectWhitelist: [],
    groupWhitelist: [],
    ...initialSettings
  };
  let petService = null;
  const states = new Map();
  return {
    pluginId: 'agy-daddy.pet',
    getService: () => petService,
    states,
    settings: {
      get: () => ({ ...settings }),
      update: async (patch) => Object.assign(settings, patch),
      onChange: () => () => {}
    },
    storage: {
      readJson: () => ({ ok: true, exists: false, data: {} }),
      writeJson: () => ({ ok: true })
    },
    state: {
      set: (k, v) => { states.set(k, v); },
      subscribe: () => () => {}
    },
    events: { emit: () => {} },
    services: {
      provide: (_name, methods) => {
        petService = methods;
        return () => { petService = null; };
      }
    },
    bridge: {
      registerRoute: async () => () => {}
    },
    commands: {
      register: async () => () => {}
    },
    overlay: {
      isSupported: async () => ({ supported: false, backend: 'none' }),
      disposeAll: async () => {}
    },
    rpc: {
      call: async (method, params) => (onRpc ? await onRpc(method, params) : {})
    }
  };
}

test('P1-3: O(1) tail step cache handles stepCount=20000 without sparse array expansion', async () => {
  const stepCalls = [];
  const host = createLightweightHost({
    onRpc(method, params) {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'cid-long': {
              status: 'CASCADE_RUN_STATUS_IDLE',
              stepCount: 20000,
              workspaces: [{ workspaceFolderAbsoluteUri: 'file:///work/long' }],
              annotations: { title: 'Long Session' }
            }
          }
        };
      }
      if (method === 'GetCascadeTrajectorySteps' && params?.cascadeId === 'cid-long') {
        stepCalls.push(params.stepOffset);
        return {
          steps: [
            {
              type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
              status: 'CORTEX_STEP_STATUS_DONE',
              plannerResponse: { response: 'Long session completed.' }
            },
            {
              type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
              status: 'CORTEX_STEP_STATUS_PENDING',
              requestedInteraction: { runCommand: { commandLine: 'npm run build' } }
            }
          ]
        };
      }
      return {};
    }
  });

  try {
    await activate(host, {
      trajectoriesIntervalMs: 60000,
      tailActiveIntervalMs: 60000,
      tailIdleIntervalMs: 60000
    });
    const hooks = _getTestHooks();
    assert.ok(hooks);

    await hooks.pollTrajectories();
    await hooks.pollTailSteps();

    assert.deepEqual(stepCalls, [19998]);
    const cached = hooks.stepCacheBySession.get('cid-long');
    assert.ok(cached);
    assert.equal(cached.stepCount, 20000);
    assert.equal(cached.tailOffset, 19998);
    assert.equal(cached.steps.length, 2, 'tail cache must store only compact O(1) tail, not a 20000-element sparse array');

    const snap = host.getService().getSnapshot();
    const approval = snap.state.attention.pendingApprovals[0];
    const reply = snap.state.attention.unreadReplies[0];
    assert.equal(approval?.id, 'cid-long:19999:approval');
    assert.equal(approval?.stepIndex, 19999);
    assert.equal(reply?.id, 'cid-long:19998:reply');
    assert.equal(reply?.stepIndex, 19998);

    // Acking updates lastAckedStepBySession using the absolute step index (19998)
    await host.getService().handleInteraction({ action: 'ack-bubble', bubbleId: 'cid-long:19998:reply' });
    assert.equal(hooks.lastAckedStepBySession.get('cid-long'), 19998);
    const snapAfterAck = host.getService().getSnapshot();
    assert.equal(snapAfterAck.state.attention.unreadReplies.length, 0);
  } finally {
    await deactivate();
  }
});

test('P1-3: pollTrajectories & pollTailSteps enforce inFlight re-entrancy guards, idle backoff, and skip unchanged syncOutputs', async () => {
  let trajCallCount = 0;
  let stepCallCount = 0;
  let releaseTraj = null;
  let releaseStep = null;
  let sessionStatus = 'CASCADE_RUN_STATUS_IDLE';

  const host = createLightweightHost({
    onRpc(method) {
      if (method === 'GetAllCascadeTrajectories') {
        trajCallCount += 1;
        return new Promise((resolve) => {
          releaseTraj = () => resolve({
            trajectorySummaries: {
              'cid-1': {
                status: sessionStatus,
                stepCount: 5,
                workspaces: [{ workspaceFolderAbsoluteUri: 'file:///work/a' }],
                annotations: { title: 'Session 1' }
              }
            }
          });
        });
      }
      if (method === 'GetCascadeTrajectorySteps') {
        stepCallCount += 1;
        return new Promise((resolve) => {
          releaseStep = () => resolve({
            steps: [
              { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_DONE', plannerResponse: { response: 'ok' } }
            ]
          });
        });
      }
      return {};
    }
  });

  try {
    await activate(host, {
      trajectoriesIntervalMs: 60000,
      tailActiveIntervalMs: 500,
      tailIdleIntervalMs: 2000
    });
    const hooks = _getTestHooks();

    // Overlapping pollTrajectories calls should collapse to a single RPC
    const p1 = hooks.pollTrajectories();
    const p2 = hooks.pollTrajectories();
    assert.equal(hooks.isPollTrajectoriesInFlight(), true);
    assert.equal(trajCallCount, 1);
    releaseTraj();
    await Promise.all([p1, p2]);
    assert.equal(hooks.isPollTrajectoriesInFlight(), false);

    // Overlapping pollTailSteps calls should collapse to a single RPC
    const syncBeforeRefresh = hooks.getSyncOutputsCount();
    const t1 = hooks.pollTailSteps();
    const t2 = hooks.pollTailSteps();
    assert.equal(hooks.isPollTailStepsInFlight(), true);
    assert.equal(stepCallCount, 1);
    releaseStep();
    const [delay1] = await Promise.all([t1, t2]);
    assert.equal(hooks.isPollTailStepsInFlight(), false);
    assert.equal(delay1, 2000, 'idle session must back off tail polling to 2000ms');
    assert.equal(hooks.getSyncOutputsCount(), syncBeforeRefresh + 1, 'refreshed tail poll should sync outputs once');

    // Subsequent pollTailSteps with no changes must skip syncOutputs(false)
    const syncBeforeNoop = hooks.getSyncOutputsCount();
    const delayNoop = await hooks.pollTailSteps();
    assert.equal(delayNoop, 2000);
    assert.equal(stepCallCount, 1, 'unchanged idle session should not re-fetch tail steps');
    assert.equal(hooks.getSyncOutputsCount(), syncBeforeNoop, 'pollTailSteps must skip syncOutputs when nothing refreshed');

    // Transition to RUNNING -> pollTailSteps immediately returns active 500ms interval
    sessionStatus = 'CASCADE_RUN_STATUS_RUNNING';
    const pRun = hooks.pollTrajectories();
    releaseTraj();
    await pRun;
    const tRun = hooks.pollTailSteps();
    releaseStep();
    const delayRunning = await tRun;
    assert.equal(delayRunning, 500, 'running watched session must poll at 500ms');
  } finally {
    await deactivate();
  }
});

test('P1-3: stepCacheBySession enforces LRU cap (64) and prunes stale sessions across caches', async () => {
  let summaries = {};
  for (let i = 0; i < 70; i++) {
    summaries[`cid-${i}`] = {
      status: 'CASCADE_RUN_STATUS_IDLE',
      stepCount: 3,
      workspaces: [{ workspaceFolderAbsoluteUri: 'file:///work/lru' }],
      annotations: { title: `S${i}` }
    };
  }

  const host = createLightweightHost({
    onRpc(method) {
      if (method === 'GetAllCascadeTrajectories') {
        return { trajectorySummaries: summaries };
      }
      if (method === 'GetCascadeTrajectorySteps') {
        return {
          steps: [
            { type: 'CORTEX_STEP_TYPE_ERROR_MESSAGE', status: 'CORTEX_STEP_STATUS_ERROR', errorMessage: { message: 'boom' } }
          ]
        };
      }
      return {};
    }
  });

  try {
    await activate(host, {
      trajectoriesIntervalMs: 60000,
      tailActiveIntervalMs: 60000,
      tailIdleIntervalMs: 60000
    });
    const hooks = _getTestHooks();

    await hooks.pollTrajectories();
    await hooks.pollTailSteps();

    assert.equal(hooks.stepCacheBySession.size, 64, 'stepCacheBySession must be capped at 64 sessions');
    assert.equal(hooks.stepCacheBySession.has('cid-0'), false, 'oldest session should be evicted');
    assert.equal(hooks.stepCacheBySession.has('cid-69'), true, 'newest session should be retained');

    // Seed lastAckedStepBySession and lastErrorBySession for cid-68 & cid-69
    hooks.lastAckedStepBySession.set('cid-68', 2);
    hooks.lastAckedStepBySession.set('cid-69', 2);
    hooks.lastErrorBySession.set('cid-68', { id: 'cid-68:2:error', kind: 'error', summary: 'boom' });
    hooks.lastErrorBySession.set('cid-69', { id: 'cid-69:2:error', kind: 'error', summary: 'boom' });

    // Shrink active summaries to only cid-69 -> stale sessions must be pruned
    summaries = {
      'cid-69': summaries['cid-69']
    };
    await hooks.pollTrajectories();

    assert.equal(hooks.stepCacheBySession.size, 1);
    assert.equal(hooks.stepCacheBySession.has('cid-69'), true);
    assert.equal(hooks.lastAckedStepBySession.has('cid-68'), false);
    assert.equal(hooks.lastAckedStepBySession.has('cid-69'), true);
    assert.equal(hooks.lastErrorBySession.has('cid-68'), false);
    assert.equal(hooks.lastErrorBySession.has('cid-69'), true);
  } finally {
    await deactivate();
  }
});
