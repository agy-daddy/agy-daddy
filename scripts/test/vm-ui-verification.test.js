'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const VM_UI_PATH = path.join(ROOT_DIR, '.agents', 'skills', 'vm-ui-verification', 'scripts', 'vm-ui.js');

const {
  EXIT_CODES,
  acquireLock,
  releaseLock,
  getLockStatus,
  runPreflight,
  prepareClean,
  restoreClean,
  runWithVmGuard
} = require(VM_UI_PATH);

function createMockTerminalMac(tmpDir, scenario = {}) {
  const logFile = path.join(tmpDir, 'tm-calls.jsonl');
  const scriptPath = path.join(tmpDir, 'mock-terminal-mac.js');
  const cfg = {
    vmState: scenario.vmState || 'running',
    actionStatusExit: scenario.actionStatusExit ?? 0,
    actionStatusJson: scenario.actionStatusJson || {
      accessibility: 'true',
      screenRecording: 'true',
      width: '1280',
      height: '800',
      version: '0.2.0'
    },
    screenshotExit: scenario.screenshotExit ?? 0,
    screenshotStderr: scenario.screenshotStderr || '',
    screenshotBytes: scenario.screenshotBytes ?? 128
  };

  const code = `
    'use strict';
    const fs = require('node:fs');
    const path = require('node:path');
    const args = process.argv.slice(2);
    const cfg = ${JSON.stringify(cfg)};
    fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify(args) + '\\n');

    if (args[0] === 'status') {
      console.log(JSON.stringify({ name: 'default', state: cfg.vmState, network: 'nat' }));
      process.exit(0);
    }

    if (args[0] === 'action') {
      const sub = args[1] === 'default' ? args[2] : args[1];
      if (sub === 'status') {
        if (cfg.actionStatusExit !== 0) {
          console.error('TerminalMacGuest not responding');
          process.exit(cfg.actionStatusExit);
        }
        console.log(JSON.stringify(cfg.actionStatusJson));
        process.exit(0);
      }
      if (sub === 'screenshot') {
        const outIdx = args.indexOf('--output');
        const outPath = outIdx !== -1 ? args[outIdx + 1] : null;
        if (cfg.screenshotExit !== 0) {
          if (cfg.screenshotStderr) console.error(cfg.screenshotStderr);
          process.exit(cfg.screenshotExit);
        }
        if (outPath) {
          fs.mkdirSync(path.dirname(outPath), { recursive: true });
          fs.writeFileSync(outPath, Buffer.alloc(cfg.screenshotBytes, 0x42));
        }
        process.exit(0);
      }
      if (sub === 'key' || sub === 'type') {
        process.exit(0);
      }
    }
    process.exit(0);
  `;
  fs.writeFileSync(scriptPath, code, 'utf8');
  return { scriptPath, logFile };
}

test('互斥锁：正常加锁、状态查询与释放', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-ui-lock-ok-'));
  const lockFile = path.join(tmpDir, 'vm.lock.json');
  try {
    const acquired = await acquireLock({
      lockFile,
      owner: 'builder-1',
      issue: 'AGYD-101',
      pid: 12345,
      ttlMs: 60_000
    });
    assert.equal(acquired.ok, true);
    assert.equal(acquired.tookOverExpired, false);
    assert.equal(acquired.lock.owner, 'builder-1');
    assert.equal(acquired.lock.issue, 'AGYD-101');
    assert.equal(fs.existsSync(lockFile), true);

    const status = getLockStatus({ lockFile });
    assert.equal(status.locked, true);
    assert.equal(status.expired, false);
    assert.equal(status.holder.owner, 'builder-1');

    const released = releaseLock({ lockFile, owner: 'builder-1', token: acquired.lock.token });
    assert.equal(released.ok, true);
    assert.equal(released.released, true);
    assert.equal(fs.existsSync(lockFile), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('互斥锁：并发加锁被拒并打印持锁者与已持锁时长', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-ui-lock-busy-'));
  const lockFile = path.join(tmpDir, 'vm.lock.json');
  try {
    let now = 1_700_000_000_000;
    const first = await acquireLock({
      lockFile,
      owner: 'builder-a',
      issue: 'AGYD-90',
      pid: 2222,
      ttlMs: 300_000,
      nowFn: () => now
    });
    assert.equal(first.ok, true);

    now += 45_000;
    const second = await acquireLock({
      lockFile,
      owner: 'builder-b',
      issue: 'AGYD-91',
      waitMs: 0,
      nowFn: () => now
    });
    assert.equal(second.ok, false);
    assert.equal(second.code, 'LOCK_BUSY');
    assert.equal(second.exitCode, EXIT_CODES.LOCK_BUSY);
    assert.equal(second.holder.owner, 'builder-a');
    assert.equal(second.holder.issue, 'AGYD-90');
    assert.equal(second.heldForMs, 45_000);
    assert.match(second.reason, /owner=builder-a/);
    assert.match(second.reason, /issue=AGYD-90/);
    assert.match(second.reason, /heldFor=45s/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('互斥锁：过期锁（超 TTL）安全接管', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-ui-lock-ttl-'));
  const lockFile = path.join(tmpDir, 'vm.lock.json');
  try {
    let now = 1_700_000_000_000;
    const stale = await acquireLock({
      lockFile,
      owner: 'stale-agent',
      issue: 'AGYD-83',
      ttlMs: 10_000,
      nowFn: () => now
    });
    assert.equal(stale.ok, true);

    now += 15_000;
    const takeover = await acquireLock({
      lockFile,
      owner: 'fresh-agent',
      issue: 'AGYD-101',
      ttlMs: 60_000,
      nowFn: () => now
    });
    assert.equal(takeover.ok, true);
    assert.equal(takeover.tookOverExpired, true);
    assert.equal(takeover.previousLock.owner, 'stale-agent');
    assert.equal(takeover.lock.owner, 'fresh-agent');
    assert.equal(takeover.lock.issue, 'AGYD-101');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('互斥锁：异常退出时自动释放', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-ui-lock-exit-'));
  const lockFile = path.join(tmpDir, 'vm.lock.json');
  const shareDir = path.join(tmpDir, 'share');
  const stateFile = path.join(tmpDir, 'clean-state.json');
  const { scriptPath } = createMockTerminalMac(tmpDir);
  try {
    const res = await runWithVmGuard({
      lockFile,
      shareDir,
      stateFile,
      tmBin: scriptPath,
      owner: 'crash-agent',
      issue: 'AGYD-101',
      settleMs: 0,
      keyDelayMs: 0,
      taskFn: async () => {
        assert.equal(fs.existsSync(lockFile), true);
        throw new Error('simulated failure during verification');
      }
    });
    assert.equal(res.ok, false);
    assert.match(res.reason, /simulated failure during verification/);
    assert.equal(fs.existsSync(lockFile), false, 'Lock file must be released after error');

    // Also verify CLI `run` releases lock when wrapped command exits non-zero
    const cliRes = spawnSync(
      process.execPath,
      [
        VM_UI_PATH,
        'run',
        '--lock-file', lockFile,
        '--skip-preflight',
        '--skip-clean',
        '--cmd', `${JSON.stringify(process.execPath)} -e "process.exit(3)"`
      ],
      { encoding: 'utf8' }
    );
    assert.notEqual(cliRes.status, 0);
    assert.equal(fs.existsSync(lockFile), false, 'CLI run must release lock on non-zero child exit');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('预检：覆盖 screenRecording=false、Guest 无响应、VM 未启动与正常通过', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-ui-preflight-'));
  try {
    // 1. screenRecording: false
    const tccDir = path.join(tmpDir, 'tcc');
    fs.mkdirSync(tccDir);
    const tccMock = createMockTerminalMac(tccDir, {
      actionStatusJson: { accessibility: 'true', screenRecording: 'false', width: '1280', height: '800' }
    });
    const tccRes = runPreflight({ tmBin: tccMock.scriptPath, probeDir: tccDir });
    assert.equal(tccRes.ok, false);
    assert.equal(tccRes.code, 'TCC_SCREEN_RECORDING_DENIED');
    assert.equal(tccRes.exitCode, EXIT_CODES.TCC_SCREEN_RECORDING_DENIED);
    assert.match(tccRes.reason, /screenRecording=false/);

    // 2. Guest 无响应
    const guestDir = path.join(tmpDir, 'guest');
    fs.mkdirSync(guestDir);
    const guestMock = createMockTerminalMac(guestDir, { actionStatusExit: 1 });
    const guestRes = runPreflight({ tmBin: guestMock.scriptPath, probeDir: guestDir });
    assert.equal(guestRes.ok, false);
    assert.equal(guestRes.code, 'GUEST_UNRESPONSIVE');
    assert.equal(guestRes.exitCode, EXIT_CODES.GUEST_UNRESPONSIVE);

    // 3. VM 未启动
    const stoppedDir = path.join(tmpDir, 'stopped');
    fs.mkdirSync(stoppedDir);
    const stoppedMock = createMockTerminalMac(stoppedDir, { vmState: 'stopped' });
    const stoppedRes = runPreflight({ tmBin: stoppedMock.scriptPath, probeDir: stoppedDir });
    assert.equal(stoppedRes.ok, false);
    assert.equal(stoppedRes.code, 'VM_NOT_RUNNING');
    assert.equal(stoppedRes.exitCode, EXIT_CODES.VM_NOT_RUNNING);

    // 4. 正常通过并清理试拍临时文件
    const okDir = path.join(tmpDir, 'ok');
    fs.mkdirSync(okDir);
    const okProbeDir = path.join(okDir, 'probes');
    fs.mkdirSync(okProbeDir);
    const okMock = createMockTerminalMac(okDir, { screenshotBytes: 256 });
    const okRes = runPreflight({ tmBin: okMock.scriptPath, probeDir: okProbeDir });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.code, 'OK');
    assert.equal(okRes.probeBytes, 256);
    assert.deepEqual(fs.readdirSync(okProbeDir), [], 'Probe screenshot must be cleaned up');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('清场与恢复：暂关 agy-daddy.pet 后无论成功或失败均恢复原状态并清理共享临时脚本', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-ui-clean-'));
  const shareDir = path.join(tmpDir, 'share');
  const lockFile = path.join(tmpDir, 'vm.lock.json');
  const stateFile = path.join(tmpDir, 'clean-state.json');
  const { scriptPath, logFile } = createMockTerminalMac(tmpDir);

  try {
    // Success path
    const okRes = await runWithVmGuard({
      lockFile,
      shareDir,
      stateFile,
      tmBin: scriptPath,
      settleMs: 0,
      keyDelayMs: 0,
      taskFn: async () => {
        const files = fs.readdirSync(shareDir);
        const cleanScript = files.find((f) => f.startsWith('.vm-ui-clean-') && f.endsWith('.sh'));
        assert.ok(cleanScript, 'Clean temp script should exist during verification');
        const content = fs.readFileSync(path.join(shareDir, cleanScript), 'utf8');
        assert.match(content, /agy-daddy\.pet/);
        assert.match(content, /plugin.*disable/);
      }
    });
    assert.equal(okRes.ok, true);
    assert.deepEqual(fs.readdirSync(shareDir), [], 'Shared temp scripts must be removed after success');
    assert.equal(fs.existsSync(stateFile), false);

    // Failure path: must still restore and clean up temp scripts
    fs.rmSync(logFile, { force: true });
    const failRes = await runWithVmGuard({
      lockFile,
      shareDir,
      stateFile,
      tmBin: scriptPath,
      settleMs: 0,
      keyDelayMs: 0,
      taskFn: async () => {
        throw new Error('screenshot failed');
      }
    });
    assert.equal(failRes.ok, false);
    assert.deepEqual(fs.readdirSync(shareDir), [], 'Shared temp scripts must be removed after failure');
    assert.equal(fs.existsSync(stateFile), false);
    assert.equal(fs.existsSync(lockFile), false);

    const calls = fs.readFileSync(logFile, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const typedCmds = calls.filter((c) => c[0] === 'action' && c[1] === 'type').map((c) => c[2]);
    assert.ok(typedCmds.some((t) => /\.vm-ui-clean-.*\.sh/.test(t)), 'Should invoke guest clean script');
    assert.ok(typedCmds.some((t) => /\.vm-ui-restore-.*\.sh/.test(t)), 'Should invoke guest restore script on failure');

    // Direct prepareClean + restoreClean check
    const prep = await prepareClean({ shareDir, stateFile, tmBin: scriptPath, dryRun: true });
    assert.equal(prep.ok, true);
    assert.equal(fs.existsSync(prep.scriptPath), true);
    const rest = await restoreClean({ shareDir, stateFile, tmBin: scriptPath, dryRun: true });
    assert.equal(rest.ok, true);
    assert.equal(fs.existsSync(prep.scriptPath), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
