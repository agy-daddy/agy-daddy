'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const MONOREPO_PATH = path.join(ROOT_DIR, 'scripts', 'monorepo.js');

const {
  DEFAULT_TEST_TIMEOUT_MS,
  resolveTestTimeoutMs,
  runCommandWithTimeout
} = require(MONOREPO_PATH);

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code !== 'ESRCH';
  }
}

test('resolveTestTimeoutMs 默认 180_000ms 并校验 MONOREPO_TEST_TIMEOUT_MS', () => {
  assert.equal(DEFAULT_TEST_TIMEOUT_MS, 180_000);
  assert.equal(resolveTestTimeoutMs(undefined), 180_000);
  assert.equal(resolveTestTimeoutMs(''), 180_000);
  assert.equal(resolveTestTimeoutMs('2500'), 2500);
  assert.throws(() => resolveTestTimeoutMs('0'), /Invalid MONOREPO_TEST_TIMEOUT_MS/);
  assert.throws(() => resolveTestTimeoutMs('-1'), /Invalid MONOREPO_TEST_TIMEOUT_MS/);
  assert.throws(() => resolveTestTimeoutMs('abc'), /Invalid MONOREPO_TEST_TIMEOUT_MS/);
});

test('runCommandWithTimeout 超时强杀子进程及衍生孙进程并快速返回', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'monorepo-timeout-proc-'));
  const pidFile = path.join(tmpDir, 'grandchild.pid');
  try {
    const script = [
      'const fs = require("node:fs");',
      'const { spawn } = require("node:child_process");',
      'const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });',
      `fs.writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));`,
      'setInterval(() => {}, 1000);'
    ].join(' ');

    const started = Date.now();
    const res = await runCommandWithTimeout(process.execPath, ['-e', script], {
      cwd: tmpDir,
      stdio: 'ignore',
      timeoutMs: 250,
      killGraceMs: 100
    });
    const elapsed = Date.now() - started;

    assert.equal(res.timedOut, true);
    assert.ok(elapsed < 3000, `Expected timeout termination < 3000ms, got ${elapsed}ms`);

    const grandchildPid = Number(fs.readFileSync(pidFile, 'utf8').trim());
    assert.ok(grandchildPid > 0);
    // 短暂让内核回收进程组
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(isPidAlive(grandchildPid), false, `Grandchild PID ${grandchildPid} should not remain alive`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('runTests 在单包测试超时时打印包名与超时时长并以非零退出码结束', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'monorepo-timeout-pkg-'));
  const fakePkgDir = path.join(tmpDir, 'fake-hanging-pkg');
  try {
    fs.mkdirSync(fakePkgDir, { recursive: true });
    fs.writeFileSync(path.join(fakePkgDir, 'package.json'), JSON.stringify({
      name: 'fake-hanging-pkg',
      version: '1.0.0',
      scripts: {
        test: 'node -e "setInterval(() => {}, 1000)"'
      }
    }));

    const runnerCode = [
      `const { runTests } = require(${JSON.stringify(MONOREPO_PATH)});`,
      `void runTests({ testDirs: [${JSON.stringify(fakePkgDir)}], scriptsTestDir: null, killGraceMs: 100 });`
    ].join(' ');

    const started = Date.now();
    const res = spawnSync(process.execPath, ['-e', runnerCode], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      env: {
        ...process.env,
        MONOREPO_TEST_TIMEOUT_MS: '250'
      }
    });
    const elapsed = Date.now() - started;

    assert.notEqual(res.status, 0, 'Timed-out runTests must exit with non-zero code');
    assert.ok(elapsed < 4000, `Expected runTests to abort < 4000ms, got ${elapsed}ms`);
    const combined = `${res.stdout}\n${res.stderr}`;
    assert.match(combined, /fake-hanging-pkg/);
    assert.match(combined, /timed out after 250ms/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
