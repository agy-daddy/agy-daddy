'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const VM_UI_PATH = path.join(ROOT_DIR, '.agents', 'skills', 'vm-ui-verification', 'scripts', 'vm-ui.js');

const {
  EXIT_CODES,
  acquireLock,
  releaseLock,
  getLockStatus,
  resolvePoolSlots,
  runPreflight,
  prepareClean,
  restoreClean,
  runWithVmGuard,
  parseDhcpLeases,
  normalizeMac,
  resolveVmIp,
  sshCheck,
  sshSync,
  sshExec,
  cdpCapture,
  pruneShare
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

test('IP 解析：支持 /var/db/dhcpd_leases 解析、MAC 匹配与环境变量覆盖', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-ui-leases-'));
  const leasesFile = path.join(tmpDir, 'dhcpd_leases');
  const { scriptPath } = createMockTerminalMac(tmpDir, { vmState: 'running' });

  try {
    const sampleLeases = [
      '{',
      '  ip_address=192.168.64.99',
      '  hw_address=1,2:a9:5f:a:38:3c',
      '  lease=0x6ad4074e',
      '}',
      '{',
      '  name=hubo-Apple-Virtualization-Generic-Platform',
      '  ip_address=192.168.64.2',
      '  hw_address=1,96:d5:57:41:c2:6',
      '  lease=0x6b193dc0',
      '}',
      '{',
      '  name=scratch-vm',
      '  ip_address=192.168.64.15',
      '  hw_address=1,aa:bb:cc:dd:ee:f',
      '  lease=0x6b193d00',
      '}'
    ].join('\n');
    fs.writeFileSync(leasesFile, sampleLeases, 'utf8');

    const parsed = parseDhcpLeases(sampleLeases);
    assert.equal(parsed.length, 3);
    assert.equal(parsed[0].ip, '192.168.64.2');
    assert.equal(parsed[0].mac, '96:d5:57:41:c2:06');
    assert.equal(normalizeMac('1,aa:bb:cc:dd:ee:f'), 'aa:bb:cc:dd:ee:0f');

    const defaultIp = resolveVmIp({ vm: 'default', leasesFile, tmBin: scriptPath });
    assert.equal(defaultIp.ok, true);
    assert.equal(defaultIp.ip, '192.168.64.2');

    const scratchIp = resolveVmIp({ vm: 'scratch', leasesFile, tmBin: scriptPath, allowStopped: true });
    assert.equal(scratchIp.ok, true);
    assert.equal(scratchIp.ip, '192.168.64.15');

    const byMac = resolveVmIp({ vm: 'custom', mac: '02:a9:5f:0a:38:3c', leasesFile, tmBin: scriptPath });
    assert.equal(byMac.ok, true);
    assert.equal(byMac.ip, '192.168.64.99');

    const envOverride = resolveVmIp({
      vm: 'scratch',
      leasesFile,
      tmBin: scriptPath,
      sshHost: '10.0.0.88'
    });
    assert.equal(envOverride.ok, true);
    assert.equal(envOverride.ip, '10.0.0.88');
    assert.equal(envOverride.source, 'flag:--ssh-host');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('SSH 工具链：ssh-check / sync / exec 的参数拼装与错误码分类', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-ui-ssh-'));
  const srcDir = path.join(tmpDir, 'repo-src');
  fs.mkdirSync(srcDir, { recursive: true });
  const callLog = path.join(tmpDir, 'ssh-calls.jsonl');
  const mockSsh = path.join(tmpDir, 'mock-ssh.js');
  const mockRsync = path.join(tmpDir, 'mock-rsync.js');

  fs.writeFileSync(mockSsh, `
    'use strict';
    const fs = require('node:fs');
    const args = process.argv.slice(2);
    fs.appendFileSync(${JSON.stringify(callLog)}, JSON.stringify({ bin: 'ssh', args }) + '\\n');
    const mode = process.env.MOCK_SSH_MODE || 'ok';
    if (mode === 'refused') {
      console.error('ssh: connect to host 192.168.64.2 port 22: Connection refused');
      process.exit(255);
    }
    if (mode === 'no_route') {
      console.error('ssh: connect to host 192.168.64.2 port 22: No route to host');
      process.exit(255);
    }
    if (mode === 'auth') {
      console.error('hubo@192.168.64.2: Permission denied (publickey).');
      process.exit(255);
    }
    if (mode === 'cmd_fail') {
      console.error('remote error');
      process.exit(7);
    }
    console.log('guest-mac.local');
    process.exit(0);
  `, 'utf8');

  fs.writeFileSync(mockRsync, `
    'use strict';
    const fs = require('node:fs');
    const args = process.argv.slice(2);
    fs.appendFileSync(${JSON.stringify(callLog)}, JSON.stringify({ bin: 'rsync', args }) + '\\n');
    if (process.env.MOCK_RSYNC_MODE === 'no_route') {
      console.error('ssh: connect to host 192.168.64.2 port 22: No route to host');
      process.exit(255);
    }
    process.exit(0);
  `, 'utf8');

  try {
    const okRes = sshCheck({
      vm: 'default',
      sshHost: '192.168.64.2',
      sshUser: 'hubo',
      sshBin: mockSsh,
      env: { ...process.env, MOCK_SSH_MODE: 'ok' }
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.code, 'OK');
    assert.equal(okRes.exitCode, EXIT_CODES.OK);

    const refusedRes = sshCheck({
      vm: 'default',
      sshHost: '192.168.64.2',
      sshUser: 'hubo',
      sshBin: mockSsh,
      env: { ...process.env, MOCK_SSH_MODE: 'refused' }
    });
    assert.equal(refusedRes.ok, false);
    assert.equal(refusedRes.code, 'SSH_NOT_ENABLED');
    assert.equal(refusedRes.exitCode, EXIT_CODES.SSH_NOT_ENABLED);

    const noRouteRes = sshCheck({
      vm: 'default',
      sshHost: '192.168.64.2',
      sshUser: 'hubo',
      sshBin: mockSsh,
      env: { ...process.env, MOCK_SSH_MODE: 'no_route' }
    });
    assert.equal(noRouteRes.ok, false);
    assert.equal(noRouteRes.code, 'SSH_NOT_ENABLED');
    assert.equal(noRouteRes.exitCode, EXIT_CODES.SSH_NOT_ENABLED);
    assert.match(noRouteRes.fallback, /本地网络/);

    const keyRes = sshCheck({
      vm: 'default',
      sshHost: '192.168.64.2',
      sshUser: 'hubo',
      sshKey: '/tmp/test_ed25519',
      sshBin: mockSsh,
      env: { ...process.env, MOCK_SSH_MODE: 'ok' }
    });
    assert.equal(keyRes.ok, true);

    const agentRes = sshCheck({
      vm: 'default',
      sshHost: '192.168.64.2',
      sshUser: 'hubo',
      sshUseAgent: true,
      sshBin: mockSsh,
      env: { ...process.env, MOCK_SSH_MODE: 'ok' }
    });
    assert.equal(agentRes.ok, true);

    const authRes = sshCheck({
      vm: 'default',
      sshHost: '192.168.64.2',
      sshUser: 'hubo',
      sshBin: mockSsh,
      env: { ...process.env, MOCK_SSH_MODE: 'auth' }
    });
    assert.equal(authRes.ok, false);
    assert.equal(authRes.code, 'SSH_AUTH_FAILED');
    assert.equal(authRes.exitCode, EXIT_CODES.SSH_AUTH_FAILED);

    const execOk = sshExec({
      vm: 'default',
      sshHost: '192.168.64.2',
      sshUser: 'hubo',
      sshBin: mockSsh,
      cmdArgv: ['hostname'],
      env: { ...process.env, MOCK_SSH_MODE: 'ok' }
    });
    assert.equal(execOk.ok, true);
    assert.match(execOk.stdout, /guest-mac\.local/);

    const execQuoted = sshExec({
      vm: 'default',
      sshHost: '192.168.64.2',
      sshUser: 'hubo',
      sshBin: mockSsh,
      cmdArgv: ['bash', '-lc', 'cd ~/work && echo "ok"'],
      env: { ...process.env, MOCK_SSH_MODE: 'ok' }
    });
    assert.equal(execQuoted.ok, true);

    const execFail = sshExec({
      vm: 'default',
      sshHost: '192.168.64.2',
      sshUser: 'hubo',
      sshBin: mockSsh,
      cmdArgv: ['false'],
      env: { ...process.env, MOCK_SSH_MODE: 'cmd_fail' }
    });
    assert.equal(execFail.ok, false);
    assert.equal(execFail.code, 'REMOTE_COMMAND_FAILED');
    assert.equal(execFail.remoteExitCode, 7);

    const syncRes = sshSync({
      vm: 'default',
      sshHost: '192.168.64.2',
      sshUser: 'hubo',
      sshBin: mockSsh,
      rsyncBin: mockRsync,
      src: srcDir,
      dest: '~/agy-daddy'
    });
    assert.equal(syncRes.ok, true);
    assert.deepEqual(syncRes.excludes, ['.git', 'node_modules', 'dist']);

    const syncNoRoute = sshSync({
      vm: 'default',
      sshHost: '192.168.64.2',
      sshUser: 'hubo',
      sshBin: mockSsh,
      rsyncBin: mockRsync,
      src: srcDir,
      dest: '~/agy-daddy',
      env: { ...process.env, MOCK_RSYNC_MODE: 'no_route' }
    });
    assert.equal(syncNoRoute.ok, false);
    assert.equal(syncNoRoute.code, 'SSH_NOT_ENABLED');
    assert.equal(syncNoRoute.exitCode, EXIT_CODES.SSH_NOT_ENABLED);
    assert.match(syncNoRoute.fallback, /本地网络/);

    const logged = fs.readFileSync(callLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const sshCalls = logged.filter((c) => c.bin === 'ssh');
    assert.ok(sshCalls[0].args.includes('IdentityAgent=none'), 'Default non-interactive SSH must disable IdentityAgent');
    const keyCall = sshCalls.find((c) => c.args.includes('/tmp/test_ed25519'));
    assert.ok(keyCall, 'Expected ssh call with explicit -i key');
    assert.ok(keyCall.args.includes('IdentitiesOnly=yes'), 'Explicit --ssh-key must set IdentitiesOnly=yes');
    const agentCall = sshCalls.find((c) => !c.args.includes('IdentityAgent=none'));
    assert.ok(agentCall, 'sshUseAgent=true should allow IdentityAgent');
    const quotedCall = sshCalls.find((c) => c.args.includes('-lc'));
    assert.ok(quotedCall, 'Expected multi-arg bash -lc ssh call');
    assert.ok(quotedCall.args.includes("'cd ~/work && echo \"ok\"'"), 'Multi-arg remote command must POSIX-quote args with spaces/metachars');
    const rsyncCall = logged.find((c) => c.bin === 'rsync');
    assert.ok(rsyncCall.args.includes('--exclude'));
    assert.ok(rsyncCall.args.includes('.git'));
    assert.ok(rsyncCall.args.includes('node_modules'));
    assert.ok(rsyncCall.args.includes('dist'));
    assert.ok(rsyncCall.args.some((a) => a.includes('IdentityAgent=none')));
    assert.ok(rsyncCall.args.some((a) => a.includes('hubo@192.168.64.2:~/agy-daddy/')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CDP 截图与隧道生命周期：成功截屏且异常/正常均必杀隧道子进程', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-ui-cdp-'));
  const outputPng = path.join(tmpDir, 'out', 'shot.png');
  const fakePng = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

  // Minimal local HTTP + RFC6455 WebSocket server to exercise real CDP path without real VM
  let wsServerMode = 'ok';
  const serverSockets = new Set();
  const server = http.createServer((req, res) => {
    if (req.url === '/json/list') {
      if (wsServerMode === 'http_fail') {
        res.writeHead(503);
        res.end('unavailable');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify([
        {
          id: 'page-1',
          type: 'page',
          title: 'Antigravity',
          url: 'https://antigravity.local/app',
          webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/1'
        }
      ]));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  server.on('connection', (sock) => {
    serverSockets.add(sock);
    sock.once('close', () => serverSockets.delete(sock));
  });

  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    const accept = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n'
      + 'Upgrade: websocket\r\n'
      + 'Connection: Upgrade\r\n'
      + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );

    const sendTextFrame = (text) => {
      const payload = Buffer.from(text, 'utf8');
      let header;
      if (payload.length < 126) {
        header = Buffer.from([0x81, payload.length]);
      } else {
        header = Buffer.alloc(4);
        header[0] = 0x81;
        header[1] = 126;
        header.writeUInt16BE(payload.length, 2);
      }
      socket.write(Buffer.concat([header, payload]));
    };

    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 2) {
        const opcode = buf[0] & 0x0f;
        const masked = (buf[1] & 0x80) !== 0;
        let len = buf[1] & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          offset = 4;
        }
        const maskLen = masked ? 4 : 0;
        if (buf.length < offset + maskLen + len) return;
        const maskKey = masked ? buf.subarray(offset, offset + 4) : null;
        const payload = Buffer.from(buf.subarray(offset + maskLen, offset + maskLen + len));
        if (masked && maskKey) {
          for (let i = 0; i < payload.length; i++) payload[i] ^= maskKey[i % 4];
        }
        buf = buf.subarray(offset + maskLen + len);
        if (opcode === 0x8) {
          socket.end();
          return;
        }
        if (opcode !== 0x1) continue;
        const msg = JSON.parse(payload.toString('utf8'));
        if (msg.method === 'Emulation.setDeviceMetricsOverride') {
          sendTextFrame(JSON.stringify({ id: msg.id, result: {} }));
        } else if (msg.method === 'Page.captureScreenshot') {
          sendTextFrame(JSON.stringify({ id: msg.id, result: { data: fakePng.toString('base64') } }));
        }
      }
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const serverPort = server.address().port;

  let tunnelClosedCount = 0;
  let spawnedPid = null;
  const mockStartTunnel = async () => {
    const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      stdio: 'ignore'
    });
    spawnedPid = child.pid;
    return {
      vm: 'default',
      host: '192.168.64.2',
      localPort: serverPort,
      guestPort: 9222,
      pid: child.pid,
      close: async () => {
        tunnelClosedCount++;
        if (child.exitCode === null && child.signalCode === null) {
          const exited = new Promise((r) => child.once('exit', r));
          child.kill('SIGKILL');
          await exited;
        }
      }
    };
  };

  try {
    const okRes = await cdpCapture({
      output: outputPng,
      width: 1280,
      height: 800,
      startTunnelFn: mockStartTunnel
    });
    assert.equal(okRes.ok, true, okRes.reason);
    assert.equal(okRes.bytes, fakePng.length);
    assert.equal(fs.existsSync(outputPng), true);
    assert.equal(tunnelClosedCount, 1);
    assert.throws(() => process.kill(spawnedPid, 0), 'Tunnel child process must be terminated');

    // Failure path must still close tunnel
    wsServerMode = 'http_fail';
    const failRes = await cdpCapture({
      output: outputPng,
      startTunnelFn: mockStartTunnel
    });
    assert.equal(failRes.ok, false);
    assert.equal(failRes.code, 'CDP_UNAVAILABLE');
    assert.equal(failRes.exitCode, EXIT_CODES.CDP_UNAVAILABLE);
    assert.equal(tunnelClosedCount, 2);
    assert.throws(() => process.kill(spawnedPid, 0), 'Tunnel child process must be terminated on failure');
  } finally {
    for (const sock of serverSockets) sock.destroy();
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('双槽位 VM 池化锁：优先分配空闲 running 槽位、独立解锁与旧单槽兼容', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-ui-pool-'));
  try {
    let now = 1_700_000_000_000;
    const slotStates = {
      default: { state: 'running' },
      scratch: { state: 'running' }
    };

    // 1. First auto-acquire gets default
    const lock1 = await acquireLock({
      vm: 'auto',
      pool: ['default', 'scratch'],
      lockDir: tmpDir,
      slotStates,
      owner: 'agent-1',
      issue: 'AGYD-157',
      ttlMs: 120_000,
      nowFn: () => now
    });
    assert.equal(lock1.ok, true);
    assert.equal(lock1.vm, 'default');
    assert.equal(path.basename(lock1.lockFile), '.vm-ui.lock.default.json');

    // 2. Second concurrent auto-acquire automatically routes to scratch
    now += 10_000;
    const lock2 = await acquireLock({
      vm: 'auto',
      pool: ['default', 'scratch'],
      lockDir: tmpDir,
      slotStates,
      owner: 'agent-2',
      issue: 'AGYD-158',
      ttlMs: 120_000,
      nowFn: () => now
    });
    assert.equal(lock2.ok, true);
    assert.equal(lock2.vm, 'scratch');
    assert.equal(path.basename(lock2.lockFile), '.vm-ui.lock.scratch.json');

    // 3. Third concurrent auto-acquire fails with full slot breakdown & remaining TTL
    now += 20_000;
    const lock3 = await acquireLock({
      vm: 'auto',
      pool: ['default', 'scratch'],
      lockDir: tmpDir,
      slotStates,
      owner: 'agent-3',
      waitMs: 0,
      nowFn: () => now
    });
    assert.equal(lock3.ok, false);
    assert.equal(lock3.code, 'LOCK_BUSY');
    assert.equal(lock3.slots.length, 2);
    assert.match(lock3.reason, /agent-1/);
    assert.match(lock3.reason, /agent-2/);
    assert.match(lock3.reason, /remaining=/);

    // Pool status check
    const poolStatus = getLockStatus({
      vm: 'auto',
      pool: ['default', 'scratch'],
      lockDir: tmpDir,
      slotStates,
      nowFn: () => now
    });
    assert.equal(poolStatus.anyFree, false);
    assert.equal(poolStatus.slots.length, 2);

    // 4. Release default independently; scratch stays locked
    const rel1 = releaseLock({ vm: 'default', lockDir: tmpDir, owner: 'agent-1', token: lock1.lock.token });
    assert.equal(rel1.ok, true);
    assert.equal(rel1.released, true);

    const scratchStatus = getLockStatus({ vm: 'scratch', lockDir: tmpDir, nowFn: () => now });
    assert.equal(scratchStatus.locked, true);
    assert.equal(scratchStatus.holder.owner, 'agent-2');

    // 5. Running slot preferred over stopped slot
    const rel2 = releaseLock({ vm: 'scratch', lockDir: tmpDir, owner: 'agent-2', token: lock2.lock.token });
    assert.equal(rel2.ok, true);
    const lockPreferRunning = await acquireLock({
      vm: 'auto',
      pool: ['default', 'scratch'],
      lockDir: tmpDir,
      slotStates: { default: { state: 'stopped' }, scratch: { state: 'running' } },
      owner: 'agent-4',
      nowFn: () => now
    });
    assert.equal(lockPreferRunning.ok, true);
    assert.equal(lockPreferRunning.vm, 'scratch');
    releaseLock({ vm: 'scratch', lockDir: tmpDir, force: true });

    // 6. Legacy .vm-ui.lock.json compatibility
    const legacyLockFile = path.join(tmpDir, '.vm-ui.lock.json');
    fs.writeFileSync(legacyLockFile, JSON.stringify({
      token: 'legacy-tok',
      owner: 'legacy-agent',
      acquiredAtMs: now,
      ttlMs: 60_000
    }));
    const blockedByLegacy = await acquireLock({
      vm: 'default',
      lockDir: tmpDir,
      owner: 'new-agent',
      waitMs: 0,
      nowFn: () => now
    });
    assert.equal(blockedByLegacy.ok, false);
    assert.equal(blockedByLegacy.holder.owner, 'legacy-agent');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('share/ 清理与 unlock 自动清理：保护隐藏文件、基准目录、活跃锁引用与未超期目录', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-ui-prune-'));
  const shareDir = path.join(tmpDir, 'share');
  const lockDir = tmpDir;
  fs.mkdirSync(shareDir, { recursive: true });

  const now = 1_700_000_000_000;
  const oldTime = new Date(now - 48 * 3600 * 1000);
  const freshTime = new Date(now - 2 * 3600 * 1000);

  const oldDir = path.join(shareDir, 'agyd-10-old');
  const freshDir = path.join(shareDir, 'agyd-20-fresh');
  const lockedDir = path.join(shareDir, 'agyd-30-active');
  const baseRepo = path.join(shareDir, 'agy-daddy');
  const hiddenScript = path.join(shareDir, '.vm-ui-restore-abc.sh');

  for (const dir of [oldDir, freshDir, lockedDir, baseRepo]) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'file.txt'), 'hello');
  }
  fs.writeFileSync(hiddenScript, '#!/bin/bash\n');

  fs.utimesSync(oldDir, oldTime, oldTime);
  fs.utimesSync(lockedDir, oldTime, oldTime);
  fs.utimesSync(baseRepo, oldTime, oldTime);
  fs.utimesSync(hiddenScript, oldTime, oldTime);
  fs.utimesSync(freshDir, freshTime, freshTime);

  try {
    // Acquire lock referencing agyd-30-active
    const lockRes = await acquireLock({
      vm: 'default',
      lockDir,
      shareSubdirs: 'agyd-30-active',
      owner: 'builder-x',
      ttlMs: 600_000,
      nowFn: () => now
    });
    assert.equal(lockRes.ok, true);

    // Dry-run must not delete anything
    const dryRes = pruneShare({
      shareDir,
      lockDir,
      olderThanHours: 24,
      dryRun: true,
      nowFn: () => now
    });
    assert.equal(dryRes.ok, true);
    assert.equal(dryRes.mode, 'dry-run');
    assert.deepEqual(dryRes.candidates.map((c) => c.name), ['agyd-10-old']);
    assert.deepEqual(dryRes.deleted, []);
    assert.equal(fs.existsSync(oldDir), true);

    // Apply deletes only agyd-10-old, keeping agy-daddy, hidden script, freshDir, and lockedDir
    const applyRes = pruneShare({
      shareDir,
      lockDir,
      olderThanHours: 24,
      apply: true,
      nowFn: () => now
    });
    assert.equal(applyRes.ok, true);
    assert.equal(applyRes.mode, 'apply');
    assert.deepEqual(applyRes.deleted.map((c) => c.name), ['agyd-10-old']);
    assert.equal(fs.existsSync(oldDir), false);
    assert.equal(fs.existsSync(freshDir), true);
    assert.equal(fs.existsSync(lockedDir), true);
    assert.equal(fs.existsSync(baseRepo), true);
    assert.equal(fs.existsSync(hiddenScript), true);

    // Unlock automatically removes registered shareSubdirs (agyd-30-active)
    const relRes = releaseLock({
      vm: 'default',
      lockDir,
      shareDir,
      owner: 'builder-x',
      token: lockRes.lock.token
    });
    assert.equal(relRes.ok, true);
    assert.equal(relRes.cleanedShareSubdirs.length, 1);
    assert.equal(fs.existsSync(lockedDir), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
