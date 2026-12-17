'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { getDefaultBrainDirs, listBrainSessions } = require('../src/conversation-export');

test('plugin-chat-nav listBrainSessions discovers sessions in ~/.gemini/antigravity-cli/brain', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-chatnav-brain-'));
  const origBrainEnv = process.env.AGY_DADDY_BRAIN_DIR;
  delete process.env.AGY_DADDY_BRAIN_DIR;

  try {
    const dirs = getDefaultBrainDirs({ homeDir: tmpHome });
    assert.ok(dirs.some((d) => d.endsWith(path.join('.gemini', 'antigravity-cli', 'brain'))));

    const cliSessDir = path.join(tmpHome, '.gemini', 'antigravity-cli', 'brain', 'hub-sess-12345678');
    fs.mkdirSync(cliSessDir, { recursive: true });

    const sessions = listBrainSessions({ homeDir: tmpHome });
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].id, 'hub-sess-12345678');
  } finally {
    if (origBrainEnv !== undefined) process.env.AGY_DADDY_BRAIN_DIR = origBrainEnv;
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});
