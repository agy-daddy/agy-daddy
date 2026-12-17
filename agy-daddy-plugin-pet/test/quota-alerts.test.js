'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { activate, deactivate } = require('../src/node');

test('plugin-pet: quota-alert enters attention.queue below approval, updates overlay and state:pet.state@1, and dismisses cleanly', async () => {
  const eventHandlers = new Map();
  const stateHandlers = new Map();
  const stateStore = new Map();
  const overlayStates = [];
  let petService = null;

  const host = {
    pluginId: 'agy-daddy.pet',
    settings: {
      get: () => ({
        enabled: true,
        displayMode: 'both',
        desktopVisible: true,
        webVisible: true,
        themeId: 'daddy-orb'
      }),
      onChange: () => () => {}
    },
    state: {
      get: (k) => stateStore.get(k),
      set: (k, v) => { stateStore.set(k, v); },
      subscribe: (k, fn) => {
        stateHandlers.set(k, fn);
        return () => stateHandlers.delete(k);
      }
    },
    events: {
      emit: () => {},
      on: (topic, fn) => {
        eventHandlers.set(topic, fn);
        return () => eventHandlers.delete(topic);
      }
    },
    services: {
      provide: (_name, methods) => {
        petService = methods;
        return () => {};
      },
      call: async () => ({ ok: true })
    },
    bridge: {
      registerRoute: async () => () => {}
    },
    commands: {
      register: () => () => {}
    },
    overlay: {
      isSupported: () => ({ supported: true }),
      createWindow: async () => ({
        setScene: async () => {},
        updateState: async (st) => {
          overlayStates.push(st);
          return true;
        },
        setBounds: async () => {},
        onInteraction: () => () => {},
        dispose: async () => {}
      }),
      disposeAll: async () => {}
    },
    rpc: {
      call: async () => null
    }
  };

  await activate(host, { trajectoriesIntervalMs: 60000, tailActiveIntervalMs: 60000, tailIdleIntervalMs: 60000 });
  try {
    const onAlert = eventHandlers.get('quota:alert@1');
    assert.ok(onAlert, 'quota:alert@1 listener should be registered');

    // Emit warning first, then critical -> critical must sort ahead of warning
    onAlert({
      id: 'warn-1',
      kind: 'quota_low',
      severity: 'warning',
      poolId: 'shared_3p_pool',
      poolTitle: 'Claude Pool',
      windowKey: 'weekly',
      remainingPercent: 18,
      threshold: 20,
      channels: { pet: true }
    });
    onAlert({
      id: 'crit-1',
      kind: 'quota_low',
      severity: 'critical',
      accountLabel: 'hu***@example.com',
      poolId: 'shared_gemini_main',
      poolTitle: 'Gemini Main Pool',
      windowKey: '5h',
      remainingPercent: 7,
      threshold: 10,
      channels: { pet: true }
    });

    await new Promise((r) => setTimeout(r, 30));

    const petState = stateStore.get('state:pet.state@1');
    assert.ok(petState);
    assert.equal(petState.attention.quotaAlerts.length, 2);
    assert.equal(petState.attention.quotaAlerts[0].id, 'quota-alert:crit-1');
    assert.equal(petState.attention.quotaAlerts[1].id, 'quota-alert:warn-1');

    // Dismiss warn-1 -> activeBubble switches to crit-1 (highest remaining priority)
    await petService.handleInteraction({ action: 'bubble-dismiss', bubbleId: 'quota-alert:warn-1' });
    const afterDismissWarn = stateStore.get('state:pet.state@1');
    assert.equal(afterDismissWarn.attention.quotaAlerts.length, 1);
    assert.equal(afterDismissWarn.attention.activeBubble.kind, 'quota-alert');
    assert.equal(afterDismissWarn.attention.activeBubble.severity, 'critical');

    const lastOverlay = overlayStates[overlayStates.length - 1];
    assert.ok(lastOverlay?.bubble);
    assert.equal(lastOverlay.bubble.id, 'quota-alert:crit-1');
    assert.equal(lastOverlay.bubble.important, true);
    assert.equal(lastOverlay.bubble.badge, '额度告急');

    // Dismiss crit-1 -> no activeBubble, and re-emitting crit-1 stays acked
    await petService.handleInteraction({ action: 'bubble-dismiss', bubbleId: 'quota-alert:crit-1' });
    const afterDismissCrit = stateStore.get('state:pet.state@1');
    assert.equal(afterDismissCrit.attention.quotaAlerts.length, 0);
    assert.equal(afterDismissCrit.attention.activeBubble, null);

    onAlert({
      id: 'crit-1',
      kind: 'quota_low',
      severity: 'critical',
      poolId: 'shared_gemini_main',
      poolTitle: 'Gemini Main Pool',
      windowKey: '5h',
      remainingPercent: 7,
      threshold: 10,
      channels: { pet: true }
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(stateStore.get('state:pet.state@1').attention.quotaAlerts.length, 0);
  } finally {
    await deactivate();
  }
});
