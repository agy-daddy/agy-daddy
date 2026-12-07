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
  DEFAULT_TEST_MAX_OLD_SPACE_MB,
  DEFAULT_TEST_MAX_RSS_MB,
  DEFAULT_TEST_CONCURRENCY,
  resolveTestTimeoutMs,
  resolveFileTestTimeoutMs,
  resolveTestMaxOldSpaceMb,
  resolveTestMaxRssMb,
  resolveTestConcurrency,
  buildTestEnv,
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
      timeoutMs: 600,
      killGraceMs: 100
    });
    const elapsed = Date.now() - started;

    assert.equal(res.timedOut, true);
    assert.ok(elapsed < 5000, `Expected timeout termination < 5000ms, got ${elapsed}ms`);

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
        MONOREPO_TEST_TIMEOUT_MS: '600'
      }
    });
    const elapsed = Date.now() - started;

    assert.notEqual(res.status, 0, 'Timed-out runTests must exit with non-zero code');
    assert.ok(elapsed < 5000, `Expected runTests to abort < 5000ms, got ${elapsed}ms`);
    const combined = `${res.stdout}\n${res.stderr}`;
    assert.match(combined, /fake-hanging-pkg/);
    assert.match(combined, /timed out after 600ms/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('buildTestEnv 注入 --max-old-space-size 与默认并发/内存上限解析', () => {
  assert.equal(DEFAULT_TEST_MAX_OLD_SPACE_MB, 2048);
  assert.equal(DEFAULT_TEST_MAX_RSS_MB, 3072);
  assert.equal(DEFAULT_TEST_CONCURRENCY, 4);
  assert.equal(resolveTestMaxOldSpaceMb(undefined), 2048);
  assert.equal(resolveTestMaxOldSpaceMb('1024'), 1024);
  assert.equal(resolveTestMaxRssMb(undefined), 3072);
  assert.equal(resolveTestMaxRssMb('1536'), 1536);
  assert.equal(resolveTestConcurrency(undefined), 4);
  assert.equal(resolveTestConcurrency('2'), 2);
  assert.equal(resolveFileTestTimeoutMs('1200'), 1200);

  const envDefault = buildTestEnv({ PATH: '/usr/bin' });
  assert.equal(envDefault.AGY_DADDY_TEST_MODE, '1');
  assert.match(envDefault.NODE_OPTIONS, /--max-old-space-size=2048/);

  const envPreserve = buildTestEnv({ NODE_OPTIONS: '--max-old-space-size=4096 --trace-warnings' });
  assert.equal(envPreserve.NODE_OPTIONS, '--max-old-space-size=4096 --trace-warnings');
});

test('runTests 单文件 targets 模式支持 TEST_FILE_TIMEOUT_MS 强杀挂起测试文件', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'monorepo-file-timeout-'));
  const hangFile = path.join(tmpDir, 'hang.test.js');
  try {
    fs.writeFileSync(hangFile, [
      'const test = require("node:test");',
      'test("hangs forever", async () => { await new Promise(() => { setInterval(() => {}, 1000); }); });'
    ].join('\n'));

    const runnerCode = [
      `const { runTests } = require(${JSON.stringify(MONOREPO_PATH)});`,
      `void runTests({ targets: [${JSON.stringify(hangFile)}], killGraceMs: 100 });`
    ].join(' ');

    const started = Date.now();
    const res = spawnSync(process.execPath, ['-e', runnerCode], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      env: {
        ...process.env,
        TEST_FILE_TIMEOUT_MS: '700'
      }
    });
    const elapsed = Date.now() - started;

    assert.notEqual(res.status, 0);
    assert.ok(elapsed < 5000, `Expected single-file timeout < 5000ms, got ${elapsed}ms`);
    const combined = `${res.stdout}\n${res.stderr}`;
    assert.match(combined, /hang\.test\.js/);
    assert.match(combined, /timed out after 700ms/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('runTests 在低阈值 MONOREPO_TEST_MAX_RSS_MB 与堆上限下秒级强杀内存超限子进程', { skip: process.platform === 'win32' }, () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'monorepo-rss-fuse-'));
  const fakePkgDir = path.join(tmpDir, 'fake-oom-pkg');
  try {
    fs.mkdirSync(fakePkgDir, { recursive: true });
    fs.writeFileSync(path.join(fakePkgDir, 'package.json'), JSON.stringify({
      name: 'fake-oom-pkg',
      version: '1.0.0',
      scripts: {
        // Allocate native Buffers to exercise the process-tree RSS fuse independently of V8 old-space
        test: 'node -e "const bufs=[]; for (let i=0;i<24;i++) { const b=Buffer.allocUnsafe(8*1024*1024); b.fill(1); bufs.push(b); } setInterval(() => {}, 1000);"'
      }
    }));

    const runnerCode = [
      `const { runTests } = require(${JSON.stringify(MONOREPO_PATH)});`,
      `void runTests({ testDirs: [${JSON.stringify(fakePkgDir)}], scriptsTestDir: null, killGraceMs: 100, rssPollIntervalMs: 50 });`
    ].join(' ');

    const started = Date.now();
    const res = spawnSync(process.execPath, ['-e', runnerCode], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      env: {
        ...process.env,
        MONOREPO_TEST_TIMEOUT_MS: '15000',
        MONOREPO_TEST_MAX_OLD_SPACE_MB: '256',
        MONOREPO_TEST_MAX_RSS_MB: '64'
      }
    });
    const elapsed = Date.now() - started;

    assert.notEqual(res.status, 0, 'RSS-exceeded runTests must exit with non-zero code');
    assert.ok(elapsed < 8000, `Expected RSS fuse kill < 8000ms, got ${elapsed}ms`);
    const combined = `${res.stdout}\n${res.stderr}`;
    assert.match(combined, /fake-oom-pkg/);
    assert.match(combined, /exceeded RSS memory limit/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
