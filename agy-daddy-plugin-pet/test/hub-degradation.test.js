'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const petPlugin = require('../src/node');

test('plugin-pet degrades gracefully when ui:desktop-overlay is unsupported and falls back to ListConversations', async () => {
  let createWindowCalls = 0;
  let listConversationsCalls = 0;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-pet-hub-'));

  let providedService = null;
  const ctx = {
    pluginId: 'agy-daddy.pet',
    storage: {
      dir: tmpDir,
      get: () => null,
      set: () => {},
      readJson: () => ({ ok: true, data: {} }),
      writeJson: () => ({ ok: true })
    },
    settings: {
      get: () => ({ enabled: true, desktopVisible: true, webVisible: true }),
      onChange: () => () => {}
    },
    state: {
      get: () => null,
      set: () => {},
      subscribe: () => () => {},
      onChange: () => () => {}
    },
    bridge: {
      registerRoute: async () => () => {}
    },
    overlay: {
      isSupported: async () => ({ supported: false, backend: 'none', reason: 'hub-mode' }),
      createWindow: async () => {
        createWindowCalls++;
        throw new Error('should not be called');
      },
      disposeAll: async () => {}
    },
    rpc: {
      call: async (method) => {
        if (method === 'GetAvailableModels') return { models: [] };
        if (method === 'GetAllCascadeTrajectories') return {};
        if (method === 'product.v1.ConversationService/ListConversations') {
          listConversationsCalls++;
          return {
            conversations: [
              { conversationId: 'conv-hub-1', summary: 'Hub chat', status: 'CASCADE_RUN_STATUS_IDLE' }
            ]
          };
        }
        return {};
      }
    },
    commands: { register: () => () => {} },
    services: { provide: (_name, svc) => { providedService = svc; return () => {}; } },
    logger: { info: () => {}, warn: () => {}, error: () => {} }
  };

  await petPlugin.activate(ctx);
  try {
    await petPlugin._getTestHooks().pollTrajectories();
    const snap = providedService.getSnapshot();
    assert.equal(snap.ok, true);
    assert.equal(snap.overlaySupported.supported, false);
    assert.equal(createWindowCalls, 0);
    assert.ok(listConversationsCalls >= 1);
  } finally {
    await petPlugin.deactivate?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
