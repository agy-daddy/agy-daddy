'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { HeadlessScheduler } = require('../src/headless-scheduler');

test('HeadlessScheduler enforces maxConcurrency=2, queues 3rd task in FIFO, and preserves worktree on pause', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-lc-sched-'));
  const wt1 = path.join(tmpDir, 'wt1');
  const wt2 = path.join(tmpDir, 'wt2');
  const wt3 = path.join(tmpDir, 'wt3');
  fs.mkdirSync(wt1, { recursive: true });
  fs.mkdirSync(wt2, { recursive: true });
  fs.mkdirSync(wt3, { recursive: true });
  fs.writeFileSync(path.join(wt1, 'MARKER.txt'), 'keep-me\n', 'utf8');

  const events = [];
  const scheduler = new HeadlessScheduler({
    maxConcurrency: 2,
    cliCommand: process.execPath,
    onSessionChanged: (s) => events.push(`${s.taskId}:${s.status}`)
  });

  t.after(async () => {
    await scheduler.dispose();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // Task 1: long-running so we can pause it; Task 2 & 3: short scripts
  const s1 = await scheduler.enqueue({
    taskId: 'T-1',
    worktreePath: wt1,
    cliArgs: ['-e', 'console.log("t1-started"); setInterval(() => {}, 1000);']
  });
  const s2 = await scheduler.enqueue({
    taskId: 'T-2',
    worktreePath: wt2,
    cliArgs: ['-e', 'console.log("t2-started"); setTimeout(() => process.exit(0), 120);']
  });
  const s3 = await scheduler.enqueue({
    taskId: 'T-3',
    worktreePath: wt3,
    cliArgs: ['-e', 'console.log("t3-started"); setTimeout(() => process.exit(0), 50);']
  });

  assert.equal(s1.status, 'running');
  assert.equal(s2.status, 'running');
  assert.equal(s3.status, 'queued');

  // Wait for T-2 to finish and T-3 to be promoted and finish
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const cur3 = scheduler.getSession('T-3');
    if (cur3 && cur3.status === 'completed') break;
    await new Promise((r) => setTimeout(r, 30));
  }

  assert.equal(scheduler.getSession('T-2').status, 'completed');
  assert.equal(scheduler.getSession('T-3').status, 'completed');
  assert.ok(scheduler.getSession('T-3').logTail.some((l) => l.includes('t3-started')));

  // Pause T-1 and verify process stopped + worktree preserved
  const pauseRes = await scheduler.pause('T-1');
  assert.equal(pauseRes.ok, true);
  assert.equal(pauseRes.worktreePreserved, true);
  assert.equal(scheduler.getSession('T-1').status, 'paused');
  assert.equal(fs.readFileSync(path.join(wt1, 'MARKER.txt'), 'utf8'), 'keep-me\n');
});
