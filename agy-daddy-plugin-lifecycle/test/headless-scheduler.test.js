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

test('HeadlessScheduler external runner captures outputText, lastHandoff.summary fallback, and marks error/timeout/cancel as failed', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-lc-ext-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const responses = new Map([
    ['E-OUT', { status: 'completed', outputText: 'codex output line 1\ncodex output line 2', lastHandoff: { summary: 'fallback summary' } }],
    ['E-HO', { status: 'completed', outputText: '', lastHandoff: { summary: 'summary from handoff' } }],
    ['E-ERR', { status: 'error', outputText: 'partial output', error: 'auth failed' }],
    ['E-TO', { status: 'timed_out', outputText: '' }],
    ['E-CXL', { status: 'cancelled', outputText: '', error: 'cancelled by user' }],
    ['E-STOP', { status: 'stopped', outputText: '' }]
  ]);

  let seq = 0;
  const sessionToTask = new Map();
  const host = {
    agents: {
      async startSession() {
        return { sessionId: `ext-${++seq}` };
      },
      async sendMessage({ sessionId }) {
        const taskId = sessionToTask.get(sessionId);
        return responses.get(taskId);
      },
      async stopSession() {}
    }
  };

  const scheduler = new HeadlessScheduler({
    host,
    maxConcurrency: 2,
    runner: 'external',
    externalAdapterId: 'codex'
  });
  t.after(async () => scheduler.dispose());

  // Intercept startSession to record mapping
  const origStart = host.agents.startSession;
  host.agents.startSession = async (opts) => {
    const res = await origStart(opts);
    const taskId = path.basename(opts.cwd);
    sessionToTask.set(res.sessionId, taskId);
    return res;
  };

  for (const taskId of responses.keys()) {
    const wt = path.join(tmpDir, taskId);
    fs.mkdirSync(wt, { recursive: true });
    await scheduler.enqueue({ taskId, worktreePath: wt, prompt: `run ${taskId}` });
  }

  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const allDone = Array.from(responses.keys()).every((id) => {
      const s = scheduler.getSession(id);
      return s && (s.status === 'completed' || s.status === 'failed');
    });
    if (allDone) break;
    await new Promise((r) => setTimeout(r, 20));
  }

  const sOut = scheduler.getSession('E-OUT');
  assert.equal(sOut.status, 'completed');
  assert.ok(sOut.logTail.some((l) => l.includes('[stdout] codex output line 1')));

  const sHo = scheduler.getSession('E-HO');
  assert.equal(sHo.status, 'completed');
  assert.ok(sHo.logTail.some((l) => l.includes('[stdout] summary from handoff')));

  const sErr = scheduler.getSession('E-ERR');
  assert.equal(sErr.status, 'failed');
  assert.equal(sErr.exitCode, 1);
  assert.equal(sErr.error, 'auth failed');
  assert.ok(sErr.logTail.some((l) => l.includes('[stdout] partial output')));
  assert.ok(sErr.logTail.some((l) => l.includes('[stderr] auth failed')));

  const sTo = scheduler.getSession('E-TO');
  assert.equal(sTo.status, 'failed');
  assert.equal(sTo.error, 'External agent session timed_out');

  const sCxl = scheduler.getSession('E-CXL');
  assert.equal(sCxl.status, 'failed');
  assert.equal(sCxl.error, 'cancelled by user');

  const sStop = scheduler.getSession('E-STOP');
  assert.equal(sStop.status, 'failed');
  assert.equal(sStop.error, 'External agent session stopped');
});

test('HeadlessScheduler keeps code and review sessions isolated for the same taskId', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-lc-roles-'));
  const wt = path.join(tmpDir, 'T-99');
  fs.mkdirSync(wt, { recursive: true });
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const host = {
    agents: {
      async startSession() { return { sessionId: 'ext-review-1' }; },
      async sendMessage() { return { status: 'completed', outputText: 'review ok' }; },
      async stopSession() {}
    }
  };
  const scheduler = new HeadlessScheduler({ host, maxConcurrency: 2, cliCommand: process.execPath });
  t.after(async () => scheduler.dispose());

  const codeSess = await scheduler.enqueue({
    taskId: 'T-99',
    role: 'code',
    worktreePath: wt,
    cliArgs: ['-e', 'console.log("code-run"); setInterval(() => {}, 1000);']
  });
  const revSess = await scheduler.enqueue({
    taskId: 'T-99',
    role: 'review',
    runner: 'external',
    adapterId: 'codex',
    worktreePath: wt,
    prompt: 'review diff'
  });

  assert.equal(codeSess.sessionKey, 'T-99');
  assert.equal(revSess.sessionKey, 'T-99:review');
  assert.equal(revSess.role, 'review');

  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    if (scheduler.getSession('T-99', 'review')?.status === 'completed') break;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.equal(scheduler.getSession('T-99', 'code').status, 'running');
  assert.equal(scheduler.getSession('T-99', 'review').status, 'completed');
  assert.ok(scheduler.getSession('T-99', 'review').logTail.some((l) => l.includes('review ok')));

  await scheduler.pause('T-99', 'code');
  assert.equal(scheduler.getSession('T-99', 'code').status, 'paused');
  assert.equal(scheduler.getSession('T-99', 'review').status, 'completed');

  // Pausing explicit role='review' must target T-99:review and NOT stop T-99 code
  await scheduler.enqueue({
    taskId: 'T-99',
    role: 'code',
    worktreePath: wt,
    cliArgs: ['-e', 'setInterval(() => {}, 1000);']
  });
  await scheduler.enqueue({
    taskId: 'T-99',
    role: 'review',
    worktreePath: wt,
    cliArgs: ['-e', 'setInterval(() => {}, 1000);']
  });
  await scheduler.pause('T-99', 'review');
  assert.equal(scheduler.getSession('T-99', 'review').status, 'paused');
  assert.equal(scheduler.getSession('T-99', 'code').status, 'running');
  await scheduler.pause('T-99', 'code');
});
