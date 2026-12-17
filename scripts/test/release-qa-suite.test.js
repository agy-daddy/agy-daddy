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
  assert.equal(defaults.cdpPort, 'auto');
  assert.equal(defaults.cdpPortProvided, false);
  assert.equal(defaults.dryRun, false);
  assert.deepEqual(defaults.only, ['healthcheck', 'preflight', 'anchors', 'injection', 'native']);

  const explicitPort = cli.parseCliArgs(['--cdp-port', '54321'], ROOT_DIR);
  assert.equal(explicitPort.cdpPort, 54321);
  assert.equal(explicitPort.cdpPortProvided, true);

  const autoPort = cli.parseCliArgs(['--cdp-port=auto'], ROOT_DIR);
  assert.equal(autoPort.cdpPort, 'auto');
  assert.equal(autoPort.cdpPortProvided, false);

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
  assert.throws(() => cli.parseCliArgs(['--cdp-port', '99999'], ROOT_DIR), /--cdp-port/);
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
  assert.equal(plan.cdpPort, 'auto');
  assert.equal(plan.cdpPortMode, 'auto-discover');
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
        if (joined.includes('DevToolsActivePort')) {
          return { ok: true, stdout: 'AGY_RUNNING=1\nAGY_DEBUG_FLAG=1\nCANDIDATE_PORTS=54321\nACTIVE_PORT=54321\nACTIVE_SOURCE=DevToolsActivePort\n' };
        }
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

test('selectWorkbenchCdpTarget 与 probeAnchorsOverSshCdp：跳过 data: 闪屏页并选中 Workbench，纯闪屏页返回 CDP_NO_TARGET', async () => {
  const { anchors, runner } = await loadSuiteModules();
  const anchorsPath = path.join(ROOT_DIR, 'agy-daddy-host', 'data', 'anchors.json');
  const loaded = anchors.loadAnchorDefinitions(anchorsPath, '2.39.0');

  const splashTarget = {
    id: 'splash-1',
    type: 'page',
    title: 'data:text/html;charset=utf-8,<html>splash</html>',
    url: 'data:text/html;charset=utf-8,%3Chtml%3E%3C/html%3E',
    webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/splash-1'
  };
  const blankTarget = {
    id: 'blank-1',
    type: 'page',
    title: 'about:blank',
    url: 'about:blank',
    webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/blank-1'
  };
  const chromeTarget = {
    id: 'chrome-1',
    type: 'page',
    title: 'Chrome Settings',
    url: 'chrome://settings',
    webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/chrome-1'
  };
  const externalTarget = {
    id: 'ext-1',
    type: 'page',
    title: 'Docs',
    url: 'https://example.com/docs',
    webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/ext-1'
  };
  const workbenchTarget = {
    id: 'wb-1',
    type: 'page',
    title: 'workspace - Antigravity',
    url: 'https://127.0.0.1:49169/workbench.html',
    webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/wb-1'
  };

  // 1) 含 data: 闪屏页 + about:blank + 外部页 + Workbench 页 -> 选中 Workbench
  const picked = anchors.selectWorkbenchCdpTarget([
    splashTarget,
    blankTarget,
    chromeTarget,
    externalTarget,
    workbenchTarget
  ]);
  assert.equal(picked?.id, 'wb-1');

  // 2) probeAnchorsOverSshCdp 端到端使用选中后的 Workbench wsUrl
  const allMatchedRaw = {};
  for (const def of loaded.definitions) {
    allMatchedRaw[def.key] = def.selectors.map((sel, idx) => ({
      selector: sel,
      matchCount: idx === 0 ? 1 : 0,
      visibleCount: idx === 0 ? 1 : 0
    }));
  }

  let probedWsUrl = null;
  let tunnelClosed = 0;
  const fakeVmUi = {
    startSshTunnel: async () => ({
      localPort: 19222,
      close: async () => { tunnelClosed += 1; }
    })
  };

  const okProbe = await anchors.probeAnchorsOverSshCdp({
    vmUi: fakeVmUi,
    vm: 'default',
    cdpPort: 9222,
    anchorsPath,
    antigravityVersion: '2.39.0',
    fetchJsonFn: async () => [splashTarget, blankTarget, workbenchTarget],
    probeSessionFn: async (wsUrl) => {
      probedWsUrl = wsUrl;
      return {
        url: workbenchTarget.url,
        title: workbenchTarget.title,
        rawResults: allMatchedRaw,
        screenshotBuffer: null
      };
    }
  });
  assert.equal(okProbe.ok, true);
  assert.equal(okProbe.code, 'OK');
  assert.equal(probedWsUrl, 'ws://127.0.0.1:19222/devtools/page/wb-1');
  assert.equal(okProbe.targetTitle, workbenchTarget.title);
  assert.equal(tunnelClosed, 1);

  // 3) 仅含闪屏页 / 非 Workbench 页 -> 返回 CDP_NO_TARGET，不触发 ANCHOR_DRIFT_DETECTED
  let sessionCalled = 0;
  const noTargetProbe = await anchors.probeAnchorsOverSshCdp({
    vmUi: fakeVmUi,
    vm: 'default',
    cdpPort: 9222,
    anchorsPath,
    antigravityVersion: '2.39.0',
    fetchJsonFn: async () => [splashTarget, blankTarget, chromeTarget],
    probeSessionFn: async () => {
      sessionCalled += 1;
      return { rawResults: {} };
    }
  });
  assert.equal(noTargetProbe.ok, false);
  assert.equal(noTargetProbe.code, 'CDP_NO_TARGET');
  assert.equal(sessionCalled, 0);
  assert.equal(tunnelClosed, 2);

  // 4) runReleaseSuite 在仅含闪屏页时返回 BLOCKED -> exitCode 2 (NEEDS_DECISION)，不报 ANCHOR_DRIFT_DETECTED
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-qa-splash-only-'));
  try {
    const blockedVmUi = {
      acquireLock: async () => ({ ok: true, vm: 'default' }),
      runPreflight: () => ({ ok: true, code: 'OK' }),
      sshCheck: () => ({ ok: true, code: 'OK' }),
      sshExec: () => ({ ok: true, stdout: 'OS=15.3\nNODE=v22.14.0\nANTIGRAVITY=2.39.0\n' }),
      prepareClean: async () => ({ ok: true }),
      restoreClean: async () => ({ ok: true }),
      releaseLock: () => ({ ok: true })
    };
    const res = await runner.runReleaseSuite(
      ['--out', tmpDir, '--only', 'anchors', '--json'],
      {
        rootDir: ROOT_DIR,
        vmUi: blockedVmUi,
        registerSignals: false,
        gitCommit: 'deadbeef',
        probeAnchorsFn: async () => noTargetProbe
      }
    );
    assert.equal(res.exitCode, 2);
    assert.equal(res.report.verdict, 'NEEDS_DECISION');
    const anchorStage = res.report.stages.find((s) => s.id === 'anchors');
    assert.equal(anchorStage.status, 'BLOCKED');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('selectWorkbenchCdpTarget：严格过滤非 HTTP(S) scheme，多候选时优先本机 /c/ 与 project= 会话页并支持 HTTP 回退', async () => {
  const { anchors } = await loadSuiteModules();
  const anchorsPath = path.join(ROOT_DIR, 'agy-daddy-host', 'data', 'anchors.json');

  // 1) 仅非 HTTP(S) 页面（data:/about:/chrome:/chrome-extension:/file:）或无 HTTP 页 -> null
  assert.equal(
    anchors.selectWorkbenchCdpTarget([
      { type: 'page', url: 'data:text/html;charset=utf-8,<h1>Logo</h1>', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/1' },
      { type: 'page', url: 'about:blank', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/2' },
      { type: 'page', url: 'chrome://newtab/', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/3' },
      { type: 'page', url: 'chrome-extension://abc/bg.html', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/4' },
      { type: 'page', url: 'file:///Applications/Antigravity.app/splash.html', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/5' }
    ]),
    null
  );
  assert.equal(anchors.selectWorkbenchCdpTarget([]), null);
  assert.equal(
    anchors.selectWorkbenchCdpTarget([
      { type: 'service_worker', url: 'https://127.0.0.1:49169/sw.js', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/sw/1' }
    ]),
    null
  );

  // 2) 启动页 + 本机会话页 -> 跳过 data: 启动页，选中 /c/ 会话页
  const splashPlusSession = anchors.selectWorkbenchCdpTarget([
    { type: 'page', url: 'data:text/html;charset=utf-8,splash', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/0' },
    { type: 'page', url: 'https://127.0.0.1:49169/c/conv-123', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/1' }
  ]);
  assert.equal(splashPlusSession?.webSocketDebuggerUrl, 'ws://127.0.0.1:9222/devtools/page/1');

  // 3) 多本机候选 -> /c/ 与 project= 会话页优先于普通本机页（即使普通页标题含 Antigravity），且本机始终优先于外网
  const preferProjectSession = anchors.selectWorkbenchCdpTarget([
    { type: 'page', title: 'Antigravity Docs', url: 'https://example.com/c/docs', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/ext' },
    { type: 'page', title: 'workspace - Antigravity', url: 'http://localhost:49169/home', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/home' },
    { type: 'page', title: 'Project', url: 'https://127.0.0.1:49169/?project=demo', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/proj' }
  ]);
  assert.equal(preferProjectSession?.webSocketDebuggerUrl, 'ws://127.0.0.1:9222/devtools/page/proj');

  const preferConvSession = anchors.selectWorkbenchCdpTarget([
    { type: 'page', title: 'workspace - Antigravity', url: 'https://127.0.0.1:49169/workbench.html', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/wb' },
    { type: 'page', title: 'Chat', url: 'https://127.0.0.1:49169/c/conv-999', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/conv' }
  ]);
  assert.equal(preferConvSession?.webSocketDebuggerUrl, 'ws://127.0.0.1:9222/devtools/page/conv');

  const preferLocalOverExternalSession = anchors.selectWorkbenchCdpTarget([
    { type: 'page', title: 'Antigravity', url: 'https://example.com/c/external', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/ext' },
    { type: 'page', title: 'Home', url: 'http://localhost:49169/home', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/local' }
  ]);
  assert.equal(preferLocalOverExternalSession?.webSocketDebuggerUrl, 'ws://127.0.0.1:9222/devtools/page/local');

  // 4) 无本机页时回退首个 HTTP(S) page
  const fallbackHttp = anchors.selectWorkbenchCdpTarget([
    { type: 'page', url: 'about:blank', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/0' },
    { type: 'page', url: 'https://example.com/fallback', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/1' }
  ]);
  assert.equal(fallbackHttp?.webSocketDebuggerUrl, 'ws://127.0.0.1:9222/devtools/page/1');

  // 5) 端到端验证 probeAnchorsOverSshCdp：启动页 + 会话页时改写隧道端口并上报会话 targetUrl
  let probedWsUrl = null;
  const sessionRes = await anchors.probeAnchorsOverSshCdp({
    vmUi: {
      startSshTunnel: async () => ({
        localPort: 19223,
        close: async () => {}
      })
    },
    vm: 'default',
    cdpPort: 9222,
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

test('Stage E prepareClean/restoreClean 抛 GUI/TCC/超时异常时收敛为 BLOCKED 并落盘报告 (exit 2)', async () => {
  const { runner } = await loadSuiteModules();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-qa-stage-e-blocked-'));

  try {
    const makeVmUi = (kind) => ({
      acquireLock: async () => ({ ok: true, vm: 'default' }),
      runPreflight: () => ({ ok: true, code: 'OK' }),
      sshCheck: () => ({ ok: true, code: 'OK' }),
      sshExec: () => ({ ok: true, stdout: 'SWIFTC=/usr/bin/swiftc\nPROCS=Antigravity,\n' }),
      prepareClean: async () => {
        if (kind === 'prepareClean') {
          throw new Error('打开客户机聚焦搜索失败: terminal-mac action key cmd+space timed out');
        }
        return { ok: true };
      },
      restoreClean: async () => {
        if (kind === 'restoreClean') {
          const err = new Error('TCC 辅助功能弹窗超时');
          err.code = 'ETIMEDOUT';
          throw err;
        }
        return { ok: true };
      },
      releaseLock: () => ({ ok: true })
    });

    for (const kind of ['prepareClean', 'restoreClean']) {
      const outDir = path.join(tmpDir, kind);
      const res = await runner.runReleaseSuite(
        ['--out', outDir, '--only', 'native', '--json'],
        {
          rootDir: ROOT_DIR,
          vmUi: makeVmUi(kind),
          registerSignals: false,
          gitCommit: 'deadbeef'
        }
      );

      assert.equal(res.exitCode, 2, `${kind} 抛 GUI/TCC 异常应返回 exitCode=2`);
      assert.equal(res.report.verdict, 'NEEDS_DECISION');
      const nativeStage = res.report.stages.find((s) => s.id === 'native');
      assert.equal(nativeStage.status, 'BLOCKED');
      assert.ok(nativeStage.details?.error, 'details.error 应保留错误信息');
      assert.ok(fs.existsSync(path.join(outDir, 'report.json')), '应落盘 report.json');
      assert.ok(fs.existsSync(path.join(outDir, 'REPORT.md')), '应落盘 REPORT.md');

      const diskReport = JSON.parse(fs.readFileSync(path.join(outDir, 'report.json'), 'utf8'));
      assert.equal(diskReport.verdict, 'NEEDS_DECISION');
      assert.equal(diskReport.exitCode, 2);
      assert.equal(diskReport.stages.find((s) => s.id === 'native').status, 'BLOCKED');
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('阶段抛出非通道致命异常时判定 NO-GO (exit 1) 并强制落盘报告', async () => {
  const { runner } = await loadSuiteModules();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-qa-fatal-fail-'));

  try {
    const outDir = path.join(tmpDir, 'fatal');
    const res = await runner.runReleaseSuite(
      ['--out', outDir, '--only', 'healthcheck,native', '--json'],
      {
        rootDir: ROOT_DIR,
        vmUi: {
          acquireLock: async () => ({ ok: true, vm: 'default' }),
          restoreClean: async () => ({ ok: true }),
          releaseLock: () => ({ ok: true })
        },
        registerSignals: false,
        gitCommit: 'deadbeef',
        runLocalCommand: () => ({ status: 0, stdout: JSON.stringify({ ok: true, checks: [] }), stderr: '' }),
        runNativeStage: async () => {
          throw new TypeError('unexpected internal invariant violation');
        }
      }
    );

    assert.equal(res.exitCode, 1);
    assert.equal(res.report.verdict, 'NO-GO');
    const nativeStage = res.report.stages.find((s) => s.id === 'native');
    assert.equal(nativeStage.status, 'FAIL');
    assert.match(nativeStage.details?.error || '', /unexpected internal invariant violation/);
    assert.ok(fs.existsSync(path.join(outDir, 'report.json')));
    assert.ok(fs.existsSync(path.join(outDir, 'REPORT.md')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('顶层 --timeout 硬超时：落盘含超时记录的报告、退出码与 verdict 一致并释放 VM 锁', async () => {
  const { runner } = await loadSuiteModules();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-qa-timeout-'));
  const pendingResolvers = [];

  try {
    // 1) 无 FAIL 阶段触发硬超时 -> NEEDS_DECISION (exitCode=2)
    let restored = 0;
    let released = 0;
    const outTimeout = path.join(tmpDir, 'timeout-blocked');
    const resBlocked = await runner.runReleaseSuite(
      ['--out', outTimeout, '--only', 'healthcheck,preflight,native', '--timeout', '40', '--json'],
      {
        rootDir: ROOT_DIR,
        vmUi: {
          acquireLock: async () => ({ ok: true, vm: 'default' }),
          runPreflight: () => ({ ok: true, code: 'OK' }),
          sshCheck: () => ({ ok: true, code: 'OK' }),
          sshExec: () => ({ ok: true, stdout: 'OS=15.3\nNODE=v22.14.0\nANTIGRAVITY=2.40.0\n' }),
          restoreClean: async () => { restored += 1; return { ok: true }; },
          releaseLock: () => { released += 1; return { ok: true }; }
        },
        registerSignals: false,
        gitCommit: 'deadbeef',
        runLocalCommand: () => ({ status: 0, stdout: JSON.stringify({ ok: true, checks: [] }), stderr: '' }),
        runNativeStage: () => new Promise((resolve) => { pendingResolvers.push(resolve); })
      }
    );

    assert.equal(resBlocked.exitCode, 2);
    assert.equal(resBlocked.report.verdict, 'NEEDS_DECISION');
    assert.equal(resBlocked.report.timedOut, true);
    assert.equal(restored, 1, '硬超时后 finally 应调用 restoreClean');
    assert.equal(released, 1, '硬超时后 finally 应调用 releaseLock');
    assert.ok(fs.existsSync(path.join(outTimeout, 'report.json')));
    assert.ok(fs.existsSync(path.join(outTimeout, 'REPORT.md')));
    const diskMd = fs.readFileSync(path.join(outTimeout, 'REPORT.md'), 'utf8');
    assert.match(diskMd, /硬超时/);

    // 2) 已有 FAIL 阶段再触发硬超时 -> 保持 NO-GO (exitCode=1)
    const outTimeoutFail = path.join(tmpDir, 'timeout-after-fail');
    const resFail = await runner.runReleaseSuite(
      ['--out', outTimeoutFail, '--only', 'healthcheck,native', '--timeout', '40', '--json'],
      {
        rootDir: ROOT_DIR,
        vmUi: {
          acquireLock: async () => ({ ok: true, vm: 'default' }),
          restoreClean: async () => ({ ok: true }),
          releaseLock: () => ({ ok: true })
        },
        registerSignals: false,
        gitCommit: 'deadbeef',
        runLocalCommand: () => ({ status: 1, stdout: '', stderr: 'healthcheck boom' }),
        runNativeStage: () => new Promise((resolve) => { pendingResolvers.push(resolve); })
      }
    );
    assert.equal(resFail.exitCode, 1);
    assert.equal(resFail.report.verdict, 'NO-GO');
    assert.ok(fs.existsSync(path.join(outTimeoutFail, 'report.json')));
    assert.ok(fs.existsSync(path.join(outTimeoutFail, 'REPORT.md')));

    // 3) 独立子进程验证：无活跃 handle 的挂起阶段仍由硬超时定时器保活事件循环并落盘报告（避免 Node 22 事件循环提前排空）
    const outSubproc = path.join(tmpDir, 'timeout-subprocess');
    const runnerUrl = pathToFileURL(path.join(SUITE_DIR, 'run-release-suite.mjs')).href;
    const subScript = [
      'import(process.env.QA_RUNNER_URL).then(async ({ runReleaseSuite }) => {',
      '  const res = await runReleaseSuite(',
      "    ['--out', process.env.QA_OUT_DIR, '--only', 'native', '--timeout', '50', '--json'],",
      '    {',
      '      rootDir: process.env.QA_ROOT_DIR,',
      '      vmUi: {',
      "        acquireLock: async () => ({ ok: true, vm: 'default' }),",
      '        restoreClean: async () => ({ ok: true }),',
      '        releaseLock: () => ({ ok: true })',
      '      },',
      '      registerSignals: false,',
      "      gitCommit: 'deadbeef',",
      '      runNativeStage: () => new Promise(() => {})',
      '    }',
      '  );',
      '  process.exitCode = res.exitCode;',
      '});'
    ].join('\n');
    const subRes = spawnSync(process.execPath, ['-e', subScript], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      timeout: 15_000,
      env: {
        ...process.env,
        QA_RUNNER_URL: runnerUrl,
        QA_OUT_DIR: outSubproc,
        QA_ROOT_DIR: ROOT_DIR
      }
    });
    assert.equal(subRes.status, 2, `独立子进程硬超时应以 exitCode=2 退出，stderr=${subRes.stderr}`);
    assert.ok(fs.existsSync(path.join(outSubproc, 'report.json')), '子进程硬超时应落盘 report.json');
    assert.ok(fs.existsSync(path.join(outSubproc, 'REPORT.md')), '子进程硬超时应落盘 REPORT.md');
    const subReport = JSON.parse(fs.readFileSync(path.join(outSubproc, 'report.json'), 'utf8'));
    assert.equal(subReport.verdict, 'NEEDS_DECISION');
    assert.equal(subReport.exitCode, 2);
    assert.equal(subReport.timedOut, true);
  } finally {
    for (const resolve of pendingResolvers) resolve();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ensureVmReady：GUI 阻塞但 SSH 正常时 Stage C/D 继续采集，VM 未启动/SSH 不可用时复用 BLOCKED 缓存', async () => {
  const { runner } = await loadSuiteModules();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-qa-vm-cache-'));

  try {
    // 1) 仅 GUI helper / TCC 阻塞，但 SSH 正常 -> Stage B/E BLOCKED，Stage C/D 正常执行并 PASS
    let probeCalls = 0;
    let syncCalls = 0;
    const guiBlockedVmUi = {
      acquireLock: async () => ({ ok: true, vm: 'default' }),
      runPreflight: () => ({
        ok: false,
        code: 'TCC_SCREEN_RECORDING_DENIED',
        reason: 'TCC 屏幕录制未放行'
      }),
      sshCheck: () => ({ ok: true, code: 'OK' }),
      sshSync: () => { syncCalls += 1; return { ok: true }; },
      sshExec: ({ cmdArgv }) => {
        const joined = (cmdArgv || []).join(' ');
        if (joined.includes('DevToolsActivePort')) {
          return { ok: true, stdout: 'AGY_RUNNING=1\nAGY_DEBUG_FLAG=1\nCANDIDATE_PORTS=54321\nACTIVE_PORT=54321\nACTIVE_SOURCE=DevToolsActivePort\n' };
        }
        return { ok: true, stdout: 'INJECTION_SMOKE_OK\n' };
      },
      prepareClean: async () => { throw new Error('should not run prepareClean when GUI preflight blocked'); },
      restoreClean: async () => ({ ok: true }),
      releaseLock: () => ({ ok: true })
    };

    const outGuiBlocked = path.join(tmpDir, 'gui-blocked-ssh-ok');
    const guiRes = await runner.runReleaseSuite(
      ['--out', outGuiBlocked, '--only', 'preflight,anchors,injection,native', '--json'],
      {
        rootDir: ROOT_DIR,
        vmUi: guiBlockedVmUi,
        registerSignals: false,
        gitCommit: 'deadbeef',
        probeAnchorsFn: async () => {
          probeCalls += 1;
          return {
            ok: true,
            code: 'OK',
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

    assert.equal(guiRes.exitCode, 2);
    assert.equal(guiRes.report.verdict, 'NEEDS_DECISION');
    assert.equal(guiRes.report.stages.find((s) => s.id === 'preflight').status, 'BLOCKED');
    assert.equal(guiRes.report.stages.find((s) => s.id === 'anchors').status, 'PASS');
    assert.equal(guiRes.report.stages.find((s) => s.id === 'injection').status, 'PASS');
    assert.equal(guiRes.report.stages.find((s) => s.id === 'native').status, 'BLOCKED');
    assert.equal(probeCalls, 1);
    assert.equal(syncCalls, 1);

    // 2) VM 未启动 -> 后续所有 VM 阶段复用缓存 BLOCKED，不重复调 runPreflight / sshCheck / probeAnchorsFn
    let preflightCalls = 0;
    let sshCheckCalls = 0;
    let vmDownProbeCalls = 0;
    const vmDownUi = {
      acquireLock: async () => ({ ok: true, vm: 'default' }),
      runPreflight: () => {
        preflightCalls += 1;
        return { ok: false, code: 'VM_NOT_RUNNING', reason: 'VM 未启动' };
      },
      sshCheck: () => {
        sshCheckCalls += 1;
        return { ok: true, code: 'OK' };
      },
      restoreClean: async () => ({ ok: true }),
      releaseLock: () => ({ ok: true })
    };

    const outVmDown = path.join(tmpDir, 'vm-not-running');
    const vmDownRes = await runner.runReleaseSuite(
      ['--out', outVmDown, '--only', 'preflight,anchors,injection,native', '--json'],
      {
        rootDir: ROOT_DIR,
        vmUi: vmDownUi,
        registerSignals: false,
        gitCommit: 'deadbeef',
        probeAnchorsFn: async () => {
          vmDownProbeCalls += 1;
          return { ok: true };
        }
      }
    );

    assert.equal(vmDownRes.exitCode, 2);
    assert.equal(preflightCalls, 1, 'VM_NOT_RUNNING 应缓存，后续阶段不重复调 runPreflight');
    assert.equal(sshCheckCalls, 0, 'VM_NOT_RUNNING 时不应继续调用 sshCheck');
    assert.equal(vmDownProbeCalls, 0, 'VM_NOT_RUNNING 时不应调用 probeAnchorsFn');
    for (const id of ['preflight', 'anchors', 'injection', 'native']) {
      assert.equal(vmDownRes.report.stages.find((s) => s.id === id).status, 'BLOCKED');
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Stage C 空白首页态识别与防假阴性：区分 New Conversation 首页与真实 DOM 漂移', async () => {
  const { anchors, runner } = await loadSuiteModules();
  const anchorsPath = path.join(ROOT_DIR, 'agy-daddy-host', 'data', 'anchors.json');
  const loaded = anchors.loadAnchorDefinitions(anchorsPath, '2.41.1');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-qa-blank-home-'));

  const makeProbeRaw = (missingKeys = []) => {
    const raw = {};
    for (const def of loaded.definitions) {
      const isMissing = missingKeys.includes(def.key);
      raw[def.key] = def.selectors.map((sel, idx) => ({
        selector: sel,
        matchCount: !isMissing && idx === 0 ? 1 : 0,
        visibleCount: !isMissing && idx === 0 ? 1 : 0
      }));
    }
    return raw;
  };

  const homeTarget = {
    id: 'wb-home',
    type: 'page',
    title: 'workspace - Antigravity',
    url: 'https://127.0.0.1:49169/workbench.html',
    webSocketDebuggerUrl: 'ws://127.0.0.1:54321/devtools/page/wb-home'
  };
  const sessionTarget = {
    id: 'wb-session',
    type: 'page',
    title: 'Chat - Antigravity',
    url: 'https://127.0.0.1:49169/c/conv-42',
    webSocketDebuggerUrl: 'ws://127.0.0.1:54321/devtools/page/wb-session'
  };
  const fakeVmUi = {
    startSshTunnel: async ({ cdpPort }) => ({
      localPort: cdpPort + 10000,
      close: async () => {}
    })
  };

  try {
    // 1) 空白首页且无法打开已有会话 -> CDP_NO_SESSION_VIEW，保留截图且 runAnchorsStage 归类为 BLOCKED
    const shotPath1 = path.join(tmpDir, 'blank-blocked', 'evidence', 'cdp-anchors.png');
    const blankProbeRes = await anchors.probeAnchorsOverSshCdp({
      vmUi: fakeVmUi,
      vm: 'default',
      cdpPort: 54321,
      anchorsPath,
      antigravityVersion: '2.41.1',
      screenshotPath: shotPath1,
      fetchJsonFn: async () => [homeTarget],
      openConversationFn: async () => ({ opened: false }),
      probeSessionFn: async () => ({
        url: homeTarget.url,
        title: homeTarget.title,
        rawResults: makeProbeRaw(['chat.scrollViewport', 'chat.messageList']),
        screenshotBuffer: Buffer.from('fake-png-blank')
      })
    });
    assert.equal(blankProbeRes.ok, false);
    assert.equal(blankProbeRes.code, 'CDP_NO_SESSION_VIEW');
    assert.equal(blankProbeRes.screenshot?.path, shotPath1);
    assert.equal(blankProbeRes.screenshot?.requiresManualPiiReview, true);
    assert.ok(fs.existsSync(shotPath1), '空白首页受阻时应保留 cdp-anchors.png 截图');

    const blockedSuiteRes = await runner.runReleaseSuite(
      ['--out', path.join(tmpDir, 'suite-blank'), '--only', 'anchors', '--cdp-port', '54321', '--json'],
      {
        rootDir: ROOT_DIR,
        vmUi: {
          acquireLock: async () => ({ ok: true, vm: 'default' }),
          runPreflight: () => ({ ok: true, code: 'OK' }),
          sshCheck: () => ({ ok: true, code: 'OK' }),
          restoreClean: async () => ({ ok: true }),
          releaseLock: () => ({ ok: true })
        },
        registerSignals: false,
        gitCommit: 'deadbeef',
        probeAnchorsFn: async () => blankProbeRes
      }
    );
    assert.equal(blockedSuiteRes.exitCode, 2);
    assert.equal(blockedSuiteRes.report.verdict, 'NEEDS_DECISION');
    assert.equal(blockedSuiteRes.report.stages.find((s) => s.id === 'anchors').status, 'BLOCKED');

    // 2) 空白首页尝试打开已有会话并重试成功 -> OK (PASS)
    let sessionCallCount = 0;
    const retryOkRes = await anchors.probeAnchorsOverSshCdp({
      vmUi: fakeVmUi,
      vm: 'default',
      cdpPort: 54321,
      anchorsPath,
      antigravityVersion: '2.41.1',
      fetchJsonFn: async () => [homeTarget],
      openConversationFn: async () => ({ opened: true, selector: '[data-testid="conversation-row-sidebar"]' }),
      probeSessionFn: async () => {
        sessionCallCount += 1;
        if (sessionCallCount === 1) {
          return {
            url: homeTarget.url,
            title: homeTarget.title,
            rawResults: makeProbeRaw(['chat.scrollViewport', 'chat.messageList']),
            screenshotBuffer: null
          };
        }
        return {
          url: sessionTarget.url,
          title: sessionTarget.title,
          rawResults: makeProbeRaw([]),
          screenshotBuffer: null
        };
      }
    });
    assert.equal(sessionCallCount, 2);
    assert.equal(retryOkRes.ok, true);
    assert.equal(retryOkRes.code, 'OK');
    assert.equal(retryOkRes.autoOpenedSession, true);

    // 3) 真实会话页缺失 chat.scrollViewport -> ANCHOR_DRIFT_DETECTED (NO-GO)
    const realSessionDrift = await anchors.probeAnchorsOverSshCdp({
      vmUi: fakeVmUi,
      vm: 'default',
      cdpPort: 54321,
      anchorsPath,
      antigravityVersion: '2.41.1',
      fetchJsonFn: async () => [sessionTarget],
      probeSessionFn: async () => ({
        url: sessionTarget.url,
        title: sessionTarget.title,
        rawResults: makeProbeRaw(['chat.scrollViewport']),
        screenshotBuffer: null
      })
    });
    assert.equal(realSessionDrift.ok, false);
    assert.equal(realSessionDrift.code, 'ANCHOR_DRIFT_DETECTED');

    // 4) 非会话页但工作台核心锚点 (topbar.rightCluster, composer.root) 缺失 -> ANCHOR_DRIFT_DETECTED (NO-GO)
    const workbenchDrift = await anchors.probeAnchorsOverSshCdp({
      vmUi: fakeVmUi,
      vm: 'default',
      cdpPort: 54321,
      anchorsPath,
      antigravityVersion: '2.41.1',
      fetchJsonFn: async () => [homeTarget],
      probeSessionFn: async () => ({
        url: homeTarget.url,
        title: homeTarget.title,
        rawResults: makeProbeRaw(['topbar.rightCluster', 'composer.root', 'chat.scrollViewport', 'chat.messageList']),
        screenshotBuffer: null
      })
    });
    assert.equal(workbenchDrift.ok, false);
    assert.equal(workbenchDrift.code, 'ANCHOR_DRIFT_DETECTED');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CDP 动态端口发现与显式覆盖：auto 发现随机端口并由 Stage C/D 共享，无端口时返回 BLOCKED', async () => {
  const { runner } = await loadSuiteModules();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-qa-cdp-discovery-'));

  const okEval = {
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
  };

  try {
    // 1) 未显式传 --cdp-port (auto)：发现随机端口 54321，仅探测一次并共享给 Stage C 与 Stage D
    let discoveryExecCount = 0;
    let stageCReceivedPort = null;
    let stageDUsedUrl = null;
    const autoVmUi = {
      acquireLock: async () => ({ ok: true, vm: 'default' }),
      runPreflight: () => ({ ok: true, code: 'OK' }),
      sshCheck: () => ({ ok: true, code: 'OK' }),
      sshSync: () => ({ ok: true }),
      sshExec: ({ cmdArgv }) => {
        const joined = (cmdArgv || []).join(' ');
        if (joined.includes('DevToolsActivePort')) {
          discoveryExecCount += 1;
          return {
            ok: true,
            stdout: [
              'AGY_RUNNING=1',
              'AGY_DEBUG_FLAG=1',
              'CANDIDATE_PORTS=54321',
              'ACTIVE_PORT=54321',
              'ACTIVE_SOURCE=DevToolsActivePort'
            ].join('\n')
          };
        }
        if (joined.includes('INJECTION_SMOKE_OK')) {
          const match = joined.match(/http:\/\/127\.0\.0\.1:(\d+)\/json\/list/);
          stageDUsedUrl = match ? Number(match[1]) : null;
          return { ok: true, stdout: 'INJECTION_SMOKE_OK\n' };
        }
        return { ok: true, stdout: '' };
      },
      restoreClean: async () => ({ ok: true }),
      releaseLock: () => ({ ok: true })
    };

    const autoRes = await runner.runReleaseSuite(
      ['--out', path.join(tmpDir, 'auto-port'), '--only', 'anchors,injection', '--json'],
      {
        rootDir: ROOT_DIR,
        vmUi: autoVmUi,
        registerSignals: false,
        gitCommit: 'deadbeef',
        probeAnchorsFn: async ({ cdpPort, cdpPortSource }) => {
          stageCReceivedPort = cdpPort;
          return { ok: true, code: 'OK', cdpPort, cdpPortSource, evaluation: okEval };
        }
      }
    );
    assert.equal(autoRes.exitCode, 0);
    assert.equal(autoRes.report.verdict, 'GO');
    assert.equal(discoveryExecCount, 1, 'Stage C 与 Stage D 应共享 ctx 缓存的发现结果');
    assert.equal(stageCReceivedPort, 54321);
    assert.equal(stageDUsedUrl, 54321);
    const autoC = autoRes.report.stages.find((s) => s.id === 'anchors');
    const autoD = autoRes.report.stages.find((s) => s.id === 'injection');
    assert.equal(autoC.details.cdpPort, 54321);
    assert.equal(autoC.details.cdpPortSource, 'auto');
    assert.equal(autoD.details.cdpPort, 54321);
    assert.equal(autoD.details.cdpPortSource, 'auto');

    // 2) 显式传入 --cdp-port 61234：跳过自动发现并严格使用 61234
    let explicitDiscoveryCalled = 0;
    let explicitStageCPort = null;
    let explicitStageDPort = null;
    const explicitVmUi = {
      ...autoVmUi,
      sshExec: ({ cmdArgv }) => {
        const joined = (cmdArgv || []).join(' ');
        if (joined.includes('DevToolsActivePort')) {
          explicitDiscoveryCalled += 1;
        }
        if (joined.includes('INJECTION_SMOKE_OK')) {
          const match = joined.match(/http:\/\/127\.0\.0\.1:(\d+)\/json\/list/);
          explicitStageDPort = match ? Number(match[1]) : null;
          return { ok: true, stdout: 'INJECTION_SMOKE_OK\n' };
        }
        return { ok: true, stdout: '' };
      }
    };

    const explicitRes = await runner.runReleaseSuite(
      ['--out', path.join(tmpDir, 'explicit-port'), '--only', 'anchors,injection', '--cdp-port', '61234', '--json'],
      {
        rootDir: ROOT_DIR,
        vmUi: explicitVmUi,
        registerSignals: false,
        gitCommit: 'deadbeef',
        probeAnchorsFn: async ({ cdpPort, cdpPortSource }) => {
          explicitStageCPort = cdpPort;
          return { ok: true, code: 'OK', cdpPort, cdpPortSource, evaluation: okEval };
        }
      }
    );
    assert.equal(explicitRes.exitCode, 0);
    assert.equal(explicitDiscoveryCalled, 0, '显式指定 --cdp-port 时应跳过自动发现');
    assert.equal(explicitStageCPort, 61234);
    assert.equal(explicitStageDPort, 61234);
    assert.equal(explicitRes.report.stages.find((s) => s.id === 'anchors').details.cdpPortSource, 'explicit');

    // 3) 客户机无可用 CDP 端口（运行中但未带 --remote-debugging-port）-> BLOCKED (CDP_UNAVAILABLE)
    const noPortVmUi = {
      ...autoVmUi,
      sshExec: ({ cmdArgv }) => {
        const joined = (cmdArgv || []).join(' ');
        if (joined.includes('DevToolsActivePort')) {
          return {
            ok: true,
            stdout: [
              'AGY_RUNNING=1',
              'AGY_DEBUG_FLAG=0',
              'CANDIDATE_PORTS=',
              'ACTIVE_PORT=',
              'ACTIVE_SOURCE='
            ].join('\n')
          };
        }
        return { ok: true, stdout: '' };
      }
    };

    const noPortRes = await runner.runReleaseSuite(
      ['--out', path.join(tmpDir, 'no-cdp-port'), '--only', 'anchors,injection', '--json'],
      {
        rootDir: ROOT_DIR,
        vmUi: noPortVmUi,
        registerSignals: false,
        gitCommit: 'deadbeef'
      }
    );
    assert.equal(noPortRes.exitCode, 2);
    assert.equal(noPortRes.report.verdict, 'NEEDS_DECISION');
    const noPortC = noPortRes.report.stages.find((s) => s.id === 'anchors');
    const noPortD = noPortRes.report.stages.find((s) => s.id === 'injection');
    assert.equal(noPortC.status, 'BLOCKED');
    assert.equal(noPortD.status, 'BLOCKED');
    assert.match(noPortC.summary, /--remote-debugging-port=0/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
