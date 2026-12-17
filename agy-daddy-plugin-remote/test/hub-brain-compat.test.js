'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createMobileWorkspaceService } = require('../src/mobile-workspace');

test('plugin-remote mobile-workspace reads artifacts from antigravity-cli/brain via brainDirs', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-remote-brain-'));
  try {
    const desktopBrain = path.join(tmpHome, '.gemini', 'antigravity', 'brain');
    const cliBrain = path.join(tmpHome, '.gemini', 'antigravity-cli', 'brain');
    const sessDir = path.join(cliBrain, 'hub-session-02');
    fs.mkdirSync(sessDir, { recursive: true });
    fs.writeFileSync(path.join(sessDir, 'notes.md'), 'hello hub');

    const svc = createMobileWorkspaceService({
      allowedRoots: [tmpHome],
      brainDir: desktopBrain,
      brainDirs: [desktopBrain, cliBrain]
    });

    const listRes = svc.listArtifacts('hub-session-02');
    assert.equal(listRes.ok, true);
    assert.equal(listRes.items.length, 1);
    assert.equal(listRes.items[0].name, 'notes.md');

    const readRes = svc.readArtifact('hub-session-02', 'notes.md');
    assert.equal(readRes.ok, true);
    assert.equal(readRes.content, 'hello hub');
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});
