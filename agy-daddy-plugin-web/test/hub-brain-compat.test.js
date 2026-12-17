'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createWorkspaceService } = require('../src/workspace-service');

test('plugin-web workspace-service reads artifacts from antigravity-cli/brain via brainDirs', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-web-brain-'));
  try {
    const desktopBrain = path.join(tmpHome, '.gemini', 'antigravity', 'brain');
    const cliBrain = path.join(tmpHome, '.gemini', 'antigravity-cli', 'brain');
    const sessDir = path.join(cliBrain, 'hub-session-01');
    fs.mkdirSync(sessDir, { recursive: true });
    fs.writeFileSync(path.join(sessDir, 'plan.md'), '# Hub Plan\n');

    const svc = createWorkspaceService({
      allowedRoots: [tmpHome],
      brainDir: desktopBrain,
      brainDirs: [desktopBrain, cliBrain]
    });

    const listRes = svc.listArtifacts('hub-session-01');
    assert.equal(listRes.ok, true);
    assert.equal(listRes.items.length, 1);
    assert.equal(listRes.items[0].name, 'plan.md');

    const readRes = svc.readArtifact('hub-session-01', 'plan.md');
    assert.equal(readRes.ok, true);
    assert.equal(readRes.content, '# Hub Plan\n');
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});
