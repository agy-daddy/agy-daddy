'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const SUITE_DIR = path.join(ROOT_DIR, 'scripts', 'release-qa');

async function loadSuiteModules() {
  const [cli, anchors, report, runner] = await Promise.all([
    import(pathToFileURL(path.join(SUITE_DIR, 'cli.mjs')).href),
    import(pathToFileURL(path.join(SUITE_DIR, 'anchors-probe.mjs')).href),
    import(pathToFileURL(path.join(SUITE_DIR, 'report.mjs')).href),
    import(pathToFileURL(path.join(SUITE_DIR, 'run-release-suite.mjs')).href)
  ]);
  return { cli, anchors, report, runner };
}

test('CLI 参数解析：默认值、--only 规范化与异常参数校验', async () => {
  const { cli } = await loadSuiteModules();

  const defaults = cli.parseCliArgs([], ROOT_DIR);
  assert.equal(defaults.target, 'HEAD');
  assert.equal(defaults.vm, 'auto');
  assert.equal(defaults.dryRun, false);
  assert.deepEqual(defaults.only, ['healthcheck', 'preflight', 'anchors', 'injection', 'native']);

  const parsed = cli.parseCliArgs([
    '--target', 'v1.2.1',
    '--out', './tmp-qa-out',
    '--vm', 'default',
    '--only', 'native,preflight,anchors',
    '--timeout', '45000',
    '--dry-run',
    '--json'
  ], ROOT_DIR);

  assert.equal(parsed.target, 'v1.2.1');
  assert.equal(parsed.targetProvided, true);
  assert.equal(parsed.outDir, path.resolve(ROOT_DIR, 'tmp-qa-out'));
  assert.equal(parsed.vm, 'default');
  assert.deepEqual(parsed.only, ['preflight', 'anchors', 'native']);
  assert.equal(parsed.timeoutMs, 45000);
  assert.equal(parsed.dryRun, true);
  assert.equal(parsed.json, true);

  assert.throws(() => cli.parseCliArgs(['--only', 'unknown-stage'], ROOT_DIR), /未知阶段/);
  assert.throws(() => cli.parseCliArgs(['--timeout', '0'], ROOT_DIR), /正整数/);
  assert.throws(() => cli.parseCliArgs(['--target'], ROOT_DIR), /缺少值/);
  assert.throws(() => cli.parseCliArgs(['--bogus'], ROOT_DIR), /未知参数/);
});

test('--dry-run 真实 CLI 输出结构正确且不触碰 VM', async () => {
  const res = spawnSync(
    process.execPath,
    [path.join(SUITE_DIR, 'run-release-suite.mjs'), '--dry-run', '--json', '--only', 'preflight,anchors'],
    { cwd: ROOT_DIR, encoding: 'utf8', timeout: 15_000 }
  );
  assert.equal(res.status, 0, res.stderr);
  const plan = JSON.parse(res.stdout);
  assert.equal(plan.ok, true);
  assert.equal(plan.mode, 'dry-run');
  assert.equal(plan.vmRequired, true);
  assert.deepEqual(plan.stages.map((s) => s.id), ['preflight', 'anchors']);
  assert.ok(Array.isArray(plan.safetyRules) && plan.safetyRules.length >= 3);
});

test('锚点探针：加载 anchors.json 并准确判定命中、隐藏与 0 匹配漂移', async () => {
  const { anchors } = await loadSuiteModules();
  const anchorsPath = path.join(ROOT_DIR, 'agy-daddy-host', 'data', 'anchors.json');
  const loaded = anchors.loadAnchorDefinitions(anchorsPath, '2.40.0');
  assert.ok(loaded.definitions.length >= 10);

  // 1) 构造全核心锚点命中的探针结果
  const allMatchedRaw = {};
  for (const def of loaded.definitions) {
    allMatchedRaw[def.key] = def.selectors.map((sel, idx) => ({
      selector: sel,
      matchCount: idx === 0 ? 1 : 0,
      visibleCount: idx === 0 ? 1 : 0
    }));
  }
  const okEval = anchors.evaluateAnchorProbeResults(loaded.definitions, allMatchedRaw);
  assert.equal(okEval.ok, true);
  assert.equal(okEval.missingCoreCount, 0);
  assert.equal(okEval.hitRate, 1);

  // 2) 构造核心锚点 topbar.rightCluster 0 匹配漂移
  const driftRaw = {
    ...allMatchedRaw,
    'topbar.rightCluster': loaded.definitions
      .find((d) => d.key === 'topbar.rightCluster')
      .selectors.map((sel) => ({ selector: sel, matchCount: 0, visibleCount: 0 }))
  };
  const driftEval = anchors.evaluateAnchorProbeResults(loaded.definitions, driftRaw);
  assert.equal(driftEval.ok, false);
  assert.equal(driftEval.missingCoreCount, 1);
  assert.equal(driftEval.driftErrors[0].key, 'topbar.rightCluster');

  // 3) 上下文锚点（如 settings.dialog）0 匹配不误报核心漂移
  const contextualRaw = {
    ...allMatchedRaw,
    'settings.dialog': [{ selector: '[role="dialog"]', matchCount: 0, visibleCount: 0 }]
  };
  const ctxEval = anchors.evaluateAnchorProbeResults(loaded.definitions, contextualRaw);
  assert.equal(ctxEval.ok, true);
  assert.ok(ctxEval.contextualUnmatched.some((c) => c.key === 'settings.dialog'));
});

test('报告判定与渲染：SKIPPED/BLOCKED 绝不伪装为 PASS，FAIL 返回非零', async () => {
  const { report } = await loadSuiteModules();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-qa-report-test-'));

  try {
    const skippedVerdict = report.determineVerdict([
      { id: 'healthcheck', selected: true, status: report.STAGE_STATUS.PASS },
      { id: 'native', selected: true, status: report.STAGE_STATUS.SKIPPED }
    ]);
    assert.equal(skippedVerdict.verdict, report.VERDICT.NEEDS_DECISION);
    assert.equal(skippedVerdict.exitCode, 2);

    const failVerdict = report.determineVerdict([
      { id: 'healthcheck', selected: true, status: report.STAGE_STATUS.PASS },
      { id: 'anchors', selected: true, status: report.STAGE_STATUS.FAIL }
    ]);
    assert.equal(failVerdict.verdict, report.VERDICT.NO_GO);
    assert.equal(failVerdict.exitCode, 1);

    const built = report.buildReleaseReport({
      target: 'v1.2.1',
      gitCommit: 'abc1234',
      outDir: tmpDir,
      vm: 'default',
      environment: { guestOsVersion: '15.3', guestNodeVersion: 'v22.14.0', guestAntigravityVersion: '2.40.0' },
      stages: [
        { id: 'healthcheck', code: 'Stage A', title: '本地健康检查', selected: true, status: report.STAGE_STATUS.PASS, durationMs: 120, summary: 'ok' },
        { id: 'native', code: 'Stage E', title: '原生能力', selected: true, status: report.STAGE_STATUS.BLOCKED, durationMs: 50, summary: 'TCC denied' }
      ],
      evidenceFiles: [{ kind: 'CDP 页面截图', path: path.join(tmpDir, 'shot.png'), requiresManualPiiReview: true }]
    });

    const written = report.writeReleaseReport(tmpDir, built);
    assert.ok(fs.existsSync(written.jsonPath));
    assert.ok(fs.existsSync(written.mdPath));

    const md = fs.readFileSync(written.mdPath, 'utf8');
    assert.match(md, /NEEDS_DECISION/);
    assert.match(md, /需人工确认不含个人信息/);
    assert.match(md, /TCC denied/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('runReleaseSuite 端到端：VM 不可用返回非零、GO 落盘报告并确保释放锁', async () => {
  const { runner } = await loadSuiteModules();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-qa-e2e-test-'));

  try {
    // 1) VM 锁被占用/不可用 -> 非零退出码 2
    const blockedVmUi = {
      acquireLock: async () => ({ ok: false, code: 'LOCK_BUSY', reason: 'locked by another agent' }),
      restoreClean: async () => ({ ok: true }),
      releaseLock: () => ({ ok: true })
    };
    const blockedRes = await runner.runReleaseSuite(
      ['--out', path.join(tmpDir, 'blocked'), '--only', 'preflight', '--json'],
      {
        rootDir: ROOT_DIR,
        vmUi: blockedVmUi,
        registerSignals: false,
        gitCommit: 'deadbeef'
      }
    );
    assert.equal(blockedRes.exitCode, 2);
    assert.equal(blockedRes.report.verdict, 'NEEDS_DECISION');

    // 2) 全阶段模拟通过 -> GO (exitCode 0) 且 finally 自动 restore + unlock
    let restored = 0;
    let released = 0;
    const okVmUi = {
      acquireLock: async () => ({ ok: true, vm: 'default' }),
      runPreflight: () => ({ ok: true, code: 'OK' }),
      sshCheck: () => ({ ok: true, code: 'OK' }),
      sshExec: ({ cmdArgv }) => {
        const joined = (cmdArgv || []).join(' ');
        if (joined.includes('sw_vers')) {
          return { ok: true, stdout: 'OS=15.3\nNODE=v22.14.0\nANTIGRAVITY=2.40.0\n' };
        }
        if (joined.includes('swiftc')) {
          return { ok: true, stdout: 'SWIFTC=/usr/bin/swiftc\nPROCS=Antigravity,\n' };
        }
        return { ok: true, stdout: 'INJECTION_SMOKE_OK\n' };
      },
      sshSync: () => ({ ok: true }),
      prepareClean: async () => ({ ok: true }),
      restoreClean: async () => {
        restored += 1;
        return { ok: true };
      },
      releaseLock: () => {
        released += 1;
        return { ok: true };
      }
    };

    const outGo = path.join(tmpDir, 'go');
    const goRes = await runner.runReleaseSuite(
      ['--out', outGo, '--json'],
      {
        rootDir: ROOT_DIR,
        vmUi: okVmUi,
        registerSignals: false,
        gitCommit: 'deadbeef',
        runLocalCommand: () => ({ status: 0, stdout: JSON.stringify({ ok: true, checks: [{ check: 'mock', ok: true }] }), stderr: '' }),
        probeAnchorsFn: async ({ screenshotPath }) => {
          fs.mkdirSync(path.dirname(screenshotPath), { recursive: true });
          fs.writeFileSync(screenshotPath, Buffer.from('png'));
          return {
            ok: true,
            code: 'OK',
            screenshot: { path: screenshotPath, bytes: 3, requiresManualPiiReview: true },
            evaluation: {
              ok: true,
              hitRate: 1,
              coreMatchedCount: 9,
              coreAnchors: 9,
              matchedCount: 12,
              totalAnchors: 15,
              missingCoreCount: 0,
              driftErrors: [],
              driftWarnings: [],
              contextualUnmatched: [],
              items: []
            }
          };
        }
      }
    );

    assert.equal(goRes.exitCode, 0);
    assert.equal(goRes.report.verdict, 'GO');
    assert.ok(restored >= 1, 'restoreClean 应在退出前被调用');
    assert.equal(released, 1, 'releaseLock 应在退出前被调用');
    assert.ok(fs.existsSync(path.join(outGo, 'report.json')));
    assert.ok(fs.existsSync(path.join(outGo, 'REPORT.md')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('selectCdpTarget 与 probeAnchorsOverSshCdp：过滤启动页/非 HTTP target 并优先选择会话页', async () => {
  const { anchors } = await loadSuiteModules();
  const anchorsPath = path.join(ROOT_DIR, 'agy-daddy-host', 'data', 'anchors.json');

  // 1) 仅启动页（data:text/html / about:blank / chrome://）-> null / CDP_NO_TARGET
  assert.equal(
    anchors.selectCdpTarget([
      { type: 'page', url: 'data:text/html;charset=utf-8,<h1>Logo</h1>', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/1' },
      { type: 'page', url: 'about:blank', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/2' },
      { type: 'page', url: 'chrome://newtab/', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/3' },
      { type: 'page', url: 'chrome-extension://abc/bg.html', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/4' }
    ]),
    null
  );

  // 2) 无 http 页（非 page 类型或空列表）-> null
  assert.equal(anchors.selectCdpTarget([]), null);
  assert.equal(
    anchors.selectCdpTarget([
      { type: 'service_worker', url: 'https://127.0.0.1:49169/sw.js', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/sw/1' }
    ]),
    null
  );

  // 3) 启动页 + 会话页 -> 跳过 data: 启动页，选中 127.0.0.1/localhost 会话页
  const splashPlusSession = anchors.selectCdpTarget([
    { type: 'page', url: 'data:text/html;charset=utf-8,splash', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/0' },
    { type: 'page', url: 'https://127.0.0.1:49169/c/conv-123', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/1' }
  ]);
  assert.equal(splashPlusSession?.webSocketDebuggerUrl, 'ws://127.0.0.1:9222/devtools/page/1');

  // 4) 多会话页 -> 优先选择含 /c/ 或 project= 的本机 target，否则回退首个本机 http(s) page
  const multiSession = anchors.selectCdpTarget([
    { type: 'page', url: 'https://example.com/docs', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/ext' },
    { type: 'page', url: 'http://localhost:49169/home', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/home' },
    { type: 'page', url: 'https://127.0.0.1:49169/?project=demo', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/proj' }
  ]);
  assert.equal(multiSession?.webSocketDebuggerUrl, 'ws://127.0.0.1:9222/devtools/page/proj');

  const fallbackHttp = anchors.selectCdpTarget([
    { type: 'page', url: 'about:blank', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/0' },
    { type: 'page', url: 'https://example.com/fallback', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/1' }
  ]);
  assert.equal(fallbackHttp?.webSocketDebuggerUrl, 'ws://127.0.0.1:9222/devtools/page/1');

  // 5) 端到端验证 probeAnchorsOverSshCdp：仅启动页时返回 CDP_NO_TARGET
  let tunnelClosed = 0;
  const noTargetRes = await anchors.probeAnchorsOverSshCdp({
    vmUi: {
      startSshTunnel: async () => ({
        localPort: 19222,
        close: async () => { tunnelClosed += 1; }
      })
    },
    vm: 'default',
    anchorsPath,
    fetchJsonFn: async () => [
      { type: 'page', url: 'data:text/html;charset=utf-8,splash', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/0' }
    ]
  });
  assert.equal(noTargetRes.ok, false);
  assert.equal(noTargetRes.code, 'CDP_NO_TARGET');
  assert.equal(tunnelClosed, 1);

  // 6) 端到端验证 probeAnchorsOverSshCdp：启动页 + 会话页时自动改写隧道端口并探测会话页
  let probedWsUrl = null;
  const sessionRes = await anchors.probeAnchorsOverSshCdp({
    vmUi: {
      startSshTunnel: async () => ({
        localPort: 19223,
        close: async () => {}
      })
    },
    vm: 'default',
    anchorsPath,
    fetchJsonFn: async () => [
      { type: 'page', url: 'data:text/html;charset=utf-8,splash', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/0' },
      { type: 'page', title: 'Chat', url: 'https://127.0.0.1:49169/c/abc', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/1' }
    ],
    probeSessionFn: async (wsUrl) => {
      probedWsUrl = wsUrl;
      return { url: 'https://127.0.0.1:49169/c/abc', title: 'Chat', rawResults: {}, screenshotBuffer: null };
    }
  });
  assert.equal(probedWsUrl, 'ws://127.0.0.1:19223/devtools/page/1');
  assert.equal(sessionRes.targetUrl, 'https://127.0.0.1:49169/c/abc');
});
