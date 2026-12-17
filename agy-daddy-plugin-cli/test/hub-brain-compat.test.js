'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const cliPlugin = require('../src/node');

test('plugin-cli resolves workspace from ~/.gemini/antigravity-cli/brain when desktop brain is absent', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cli-brain-'));
  const origBrainEnv = process.env.AGY_DADDY_BRAIN_DIR;
  delete process.env.AGY_DADDY_BRAIN_DIR;

  try {
    const cliBrainSess = path.join(tmpHome, '.gemini', 'antigravity-cli', 'brain', 'sess-cli-1234');
    const repoDir = path.join(tmpHome, 'projects', 'demo-app');
    fs.mkdirSync(cliBrainSess, { recursive: true });
    fs.mkdirSync(repoDir, { recursive: true });
    fs.writeFileSync(
      path.join(cliBrainSess, 'metadata.json'),
      JSON.stringify({ workspacePath: repoDir })
    );

    let providedService = null;
    const ctx = {
      settings: { get: () => ({}), onChange: () => () => {} },
      storage: { get: () => null, set: () => {}, readJson: () => ({ ok: true, data: {} }) },
      state: { get: () => null, set: () => {}, onChange: () => () => {} },
      bridge: { registerRoute: async () => () => {} },
      rpc: {
        call: async (method) => {
          if (method === 'GetAllCascadeTrajectories') return {};
          if (method === 'product.v1.ConversationService/ListConversations') return { conversations: [] };
          return {};
        }
      },
      commands: { register: () => () => {} },
      services: { provide: (_name, svc) => { providedService = svc; return () => {}; } },
      logger: { info: () => {}, warn: () => {}, error: () => {} }
    };

    await cliPlugin.activate(ctx);
    const resolved = providedService.resolveWorkspaceFromBrain(null, 'sess-cli-1234', { homeDir: tmpHome });
    assert.equal(resolved, repoDir);
    await cliPlugin.deactivate?.();
  } finally {
    if (origBrainEnv !== undefined) process.env.AGY_DADDY_BRAIN_DIR = origBrainEnv;
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});
