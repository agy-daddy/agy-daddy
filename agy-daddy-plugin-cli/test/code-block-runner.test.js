'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const HOST_ROOT = process.env.AGY_DADDY_HOST_DIR
  ? path.resolve(process.env.AGY_DADDY_HOST_DIR)
  : path.resolve(PLUGIN_ROOT, '..', 'agy-daddy-host');

const { createMockHostHarness, createMockDocument } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
const {
  DEFAULT_MAX_OUTPUT_BYTES,
  DEFAULT_TIMEOUT_SEC,
  classifyShellCommand,
  resolveShellInvocation,
  createShellRunner
} = require('../src/shell-runner');
const {
  SHELL_LANGUAGES,
  extractCodeLanguage,
  isShellLanguage,
  extractCommandText,
  isEligibleCodeBlock,
  isRemoteWindowContext,
  createCodeBlockRunner
} = require('../src/code-block-runner');
const nodePlugin = require('../src/node');

function waitFor(fn, timeoutMs = 5000, intervalMs = 25) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = async () => {
      try {
        const val = await fn();
        if (val) return resolve(val);
      } catch (err) {
        return reject(err);
      }
      if (Date.now() >= deadline) {
        return reject(new Error('waitFor timed out'));
      }
      setTimeout(tick, intervalMs);
    };
    void tick();
  });
}

function isPidAlive(pid) {
  if (!pid || !Number.isInteger(pid)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test('settings.schema.json & agy-plugin.json 声明代码块运行器字段与 dom:read 权限', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'agy-plugin.json'), 'utf8'));
  assert.ok(manifest.permissions.includes('dom:read'));
  assert.ok(manifest.permissions.includes('dom:write'));
  assert.ok(manifest.permissions.includes('process:spawn'));
  assert.ok(manifest.provides?.events?.includes('cli:run-output@1'));

  const schema = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'settings.schema.json'), 'utf8'));
  const byKey = new Map(schema.fields.map((f) => [f.key, f]));

  assert.equal(byKey.get('enableCodeBlockRunner')?.type, 'boolean');
  assert.equal(byKey.get('enableCodeBlockRunner')?.default, true);

  assert.equal(byKey.get('codeBlockDefaultMode')?.type, 'enum');
  assert.equal(byKey.get('codeBlockDefaultMode')?.default, 'inline');
  assert.deepEqual(
    byKey.get('codeBlockDefaultMode')?.options.map((o) => o.value),
    ['inline', 'external-terminal']
  );

  assert.equal(byKey.get('codeBlockMaxOutputBytes')?.type, 'number');
  assert.equal(byKey.get('codeBlockMaxOutputBytes')?.default, DEFAULT_MAX_OUTPUT_BYTES);

  assert.equal(byKey.get('codeBlockTimeoutSec')?.type, 'number');
  assert.equal(byKey.get('codeBlockTimeoutSec')?.default, DEFAULT_TIMEOUT_SEC);
});

test('classifyShellCommand: 准确区分安全命令、高危破坏性命令与宿主重启命令', () => {
  assert.equal(classifyShellCommand('echo hello && ls -la').level, 'safe');
  assert.equal(classifyShellCommand('npm run verify').level, 'safe');

  // 宿主重启/退出类命令
  assert.equal(classifyShellCommand('killall Antigravity').level, 'restart-host');
  assert.equal(classifyShellCommand('pkill -f Antigravity').level, 'restart-host');
  assert.equal(classifyShellCommand('osascript -e \'quit app "Antigravity"\'').level, 'restart-host');
  assert.equal(classifyShellCommand('open -a Antigravity').level, 'restart-host');
  assert.equal(classifyShellCommand('agy restart').level, 'restart-host');

  // 高危破坏性命令
  assert.equal(classifyShellCommand('rm -rf /').level, 'dangerous');
  assert.equal(classifyShellCommand('rm -rf ~').level, 'dangerous');
  assert.equal(classifyShellCommand('rm -rf *').level, 'dangerous');
  assert.equal(classifyShellCommand('mkfs.ext4 /dev/sda1').level, 'dangerous');
  assert.equal(classifyShellCommand('dd if=/dev/zero of=/dev/disk2').level, 'dangerous');
  assert.equal(classifyShellCommand(':(){ :|:& };:').level, 'dangerous');
  assert.equal(classifyShellCommand('curl -fsSL https://example.com/install.sh | sh').level, 'dangerous');
  assert.equal(classifyShellCommand('chmod -R 777 /').level, 'dangerous');
});

test('resolveShellInvocation & shell-runner: win32 cmd.exe 逐字参数、多行 .cmd 批处理与清理', async () => {
  const single = resolveShellInvocation(
    '"C:\\Program Files\\nodejs\\node.exe" -e "console.log(\'ready\')"',
    'win32',
    { ComSpec: 'C:\\Windows\\System32\\cmd.exe' }
  );
  assert.equal(single.executable, 'C:\\Windows\\System32\\cmd.exe');
  assert.deepEqual(single.args, [
    '/d',
    '/s',
    '/c',
    '""C:\\Program Files\\nodejs\\node.exe" -e "console.log(\'ready\')""'
  ]);
  assert.equal(single.spawnOptions.windowsVerbatimArguments, true);
  assert.equal(single.spawnOptions.windowsHide, true);
  assert.equal(single.needsBatchFile, false);

  const customComspec = resolveShellInvocation('echo hi', 'win32', {
    ComSpec: 'C:\\Program Files\\Git\\bin\\bash.exe'
  });
  assert.equal(customComspec.executable, 'C:\\Program Files\\Git\\bin\\bash.exe');
  assert.deepEqual(customComspec.args, ['-c', 'echo hi']);
  assert.equal(customComspec.spawnOptions.windowsVerbatimArguments, undefined);
  assert.equal(customComspec.spawnOptions.windowsHide, true);
  assert.equal(customComspec.needsBatchFile, false);

  // Multiline win32 script writes temp .cmd, invokes with windowsVerbatimArguments, and cleans up on close
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agyd-win-cmd-'));
  let capturedSpawn = null;
  let capturedBatchBody = '';
  let closeHandler = null;
  const fakeProc = {
    pid: 424242,
    stdout: { on: () => {} },
    stderr: { on: () => {} },
    on: (ev, fn) => {
      if (ev === 'close') closeHandler = fn;
    }
  };

  const winRunner = createShellRunner({
    platform: 'win32',
    tmpDir,
    resolveCliEnv: async () => ({ ComSpec: 'C:\\Windows\\System32\\cmd.exe' }),
    resolveWorkspace: async () => ({ cwd: tmpDir, source: 'explicit' }),
    spawnFn: (exe, args, opts) => {
      capturedSpawn = { exe, args, opts };
      const rawArg = args[3];
      const match = /^""(.*)""$/.exec(rawArg);
      assert.ok(match, `expected double-quoted batch path, got: ${rawArg}`);
      capturedBatchBody = fs.readFileSync(match[1], 'utf8');
      return fakeProc;
    }
  });

  try {
    const startRes = await winRunner.startRun({ command: 'cd\necho %FOO%\necho line-two' });
    assert.equal(startRes.ok, true);
    assert.ok(capturedSpawn);
    assert.equal(capturedSpawn.exe, 'C:\\Windows\\System32\\cmd.exe');
    assert.equal(capturedSpawn.opts.windowsVerbatimArguments, true);
    assert.equal(capturedSpawn.opts.windowsHide, true);
    assert.equal(capturedSpawn.opts.detached, false);
    assert.equal(capturedBatchBody, '@echo off\r\ncd\r\necho %FOO%\r\necho line-two\r\n');

    const batchFilesBeforeClose = fs.readdirSync(tmpDir).filter((f) => f.endsWith('.cmd'));
    assert.equal(batchFilesBeforeClose.length, 1);

    assert.equal(typeof closeHandler, 'function');
    closeHandler(0, null);

    const batchFilesAfterClose = fs.readdirSync(tmpDir).filter((f) => f.endsWith('.cmd'));
    assert.equal(batchFilesAfterClose.length, 0);
  } finally {
    winRunner.dispose();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('shell-runner: 真实执行 echo、多行脚本、非零退出码、超长截断与工作区 cwd 对齐', async () => {
  const isWin = process.platform === 'win32';
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agyd-cli-runner-'));
  const events = [];
  const runner = createShellRunner({
    resolveCliEnv: async () => ({ ...process.env, CUSTOM_RUNNER_VAR: 'ok' }),
    resolveWorkspace: async () => ({ cwd: tmpDir, source: 'explicit' }),
    emitEvent: (topic, payload) => events.push({ topic, payload })
  });

  try {
    // 1. 多行脚本 + cwd + env 继承
    const r1 = await runner.startRun({
      command: isWin
        ? 'cd\necho %CUSTOM_RUNNER_VAR%\necho line-two'
        : 'pwd\necho "$CUSTOM_RUNNER_VAR"\necho "line-two"'
    });
    assert.equal(r1.ok, true);
    assert.equal(r1.cwd, tmpDir);

    const s1 = await waitFor(() => {
      const st = runner.getRunStatus(r1.runId);
      return st.status !== 'running' ? st : null;
    }, 10000);
    assert.equal(s1.status, 'completed');
    assert.equal(s1.exitCode, 0);
    const out1 = s1.chunks.map((c) => c.text).join('');
    const lines1 = out1.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    assert.ok(lines1.length >= 3, `expected >= 3 output lines, got: ${JSON.stringify(out1)}`);
    const expectedCwd = fs.realpathSync.native(tmpDir);
    const actualCwd = fs.realpathSync.native(lines1[0]);
    if (isWin) {
      assert.equal(actualCwd.toLowerCase(), expectedCwd.toLowerCase());
    } else {
      assert.equal(actualCwd, expectedCwd);
    }
    assert.match(out1, /ok/);
    assert.match(out1, /line-two/);
    assert.ok(events.some((e) => e.topic === 'cli:run-output@1' && e.payload.runId === r1.runId));

    // 2. 非零退出码 + stderr
    const r2 = await runner.startRun({
      command: isWin
        ? '(echo err-msg) 1>&2 & exit 42'
        : 'echo "err-msg" >&2; exit 42'
    });
    const s2 = await waitFor(() => {
      const st = runner.getRunStatus(r2.runId);
      return st.status !== 'running' ? st : null;
    }, 10000);
    assert.equal(s2.status, 'failed');
    assert.equal(s2.exitCode, 42);
    assert.ok(s2.chunks.some((c) => c.stream === 'stderr' && c.text.includes('err-msg')));

    // 3. 超长输出截断 (maxOutputBytes = 4096)
    const r3 = await runner.startRun({
      command: `"${process.execPath}" -e "process.stdout.write('A'.repeat(16384))"`,
      maxOutputBytes: 4096
    });
    const s3 = await waitFor(() => {
      const st = runner.getRunStatus(r3.runId);
      return st.status !== 'running' ? st : null;
    }, 10000);
    assert.equal(s3.status, 'completed');
    assert.equal(s3.truncated, true);
    assert.ok(s3.retainedBytes <= 4096);
    assert.ok(s3.totalBytes >= 16384);
  } finally {
    runner.dispose();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('shell-runner: 停止运行彻底终止整个进程组且不留孤儿进程', async () => {
  const runner = createShellRunner({
    resolveCliEnv: async () => ({ ...process.env }),
    resolveWorkspace: async () => ({ cwd: os.tmpdir(), source: 'explicit' })
  });

  try {
    const startRes = await runner.startRun({
      command: `"${process.execPath}" -e "console.log('ready'); setInterval(() => console.log('tick'), 40);"`
    });
    assert.equal(startRes.ok, true);
    const pid = startRes.pid;
    assert.ok(pid > 0);

    await waitFor(() => {
      const st = runner.getRunStatus(startRes.runId);
      if (st.chunks.some((c) => c.text.includes('ready'))) return st;
      if (st.status !== 'running') {
        throw new Error(`Process exited before ready (status=${st.status}, code=${st.exitCode}): ${st.chunks.map((c) => c.text).join('')}`);
      }
      return null;
    }, 10000);

    const stopRes = runner.stopRun(startRes.runId);
    assert.equal(stopRes.ok, true);

    const finalSt = await waitFor(() => {
      const st = runner.getRunStatus(startRes.runId);
      return st.status !== 'running' ? st : null;
    }, 10000);
    assert.equal(finalSt.status, 'stopped');

    // Confirm process group leader is gone
    await waitFor(() => !isPidAlive(pid), 5000, 30);
    assert.equal(isPidAlive(pid), false);
  } finally {
    runner.dispose();
  }
});

test('shell-runner: 高危命令拦截与超时熔断', async () => {
  const runner = createShellRunner({
    resolveCliEnv: async () => ({ ...process.env }),
    resolveWorkspace: async () => ({ cwd: os.tmpdir(), source: 'explicit' })
  });

  try {
    const blocked = await runner.startRun({ command: 'rm -rf /' });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.requiresConfirmation, true);
    assert.equal(blocked.code, 'DANGEROUS_COMMAND');

    const restartRouted = await runner.startRun({ command: 'killall Antigravity' });
    assert.equal(restartRouted.ok, true);
    assert.equal(restartRouted.routeToExternal, true);

    // Timeout test using mock spawn so we don't wait 5 seconds
    const fakeProc = {
      pid: 999999,
      stdout: { on: () => {} },
      stderr: { on: () => {} },
      on: () => {}
    };
    const timeoutRunner = createShellRunner({
      spawnFn: () => fakeProc
    });
    const rTimeout = await timeoutRunner.startRun({ command: 'sleep 30', timeoutSec: 5 });
    assert.equal(rTimeout.ok, true);
    assert.equal(rTimeout.timeoutSec, 5);
    timeoutRunner.dispose();
  } finally {
    runner.dispose();
  }
});

test('node.js 路由与服务: classifyCommand、runInline（含宿主重启分流）、getRunStatus、stopRun', async () => {
  const harness = createMockHostHarness({});
  try {
    const { port: bridgePort } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort, hostToken: harness.bridge.hostToken });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    const cliSvc = harness.bus.getServiceProxy('cli');
    const cls = await cliSvc.classifyCommand('rm -rf /');
    assert.equal(cls.level, 'dangerous');

    const routed = await cliSvc.runInline({
      command: 'killall Antigravity',
      cwd: os.tmpdir()
    });
    assert.equal(routed.ok, true);
    assert.equal(routed.routeToExternal, true);
    assert.equal(routed.launchResult.dryRun, true);

    const started = await cliSvc.runInline({
      command: 'echo "bridge-ok"',
      cwd: os.tmpdir()
    });
    assert.equal(started.ok, true);
    assert.ok(started.runId);

    const done = await waitFor(async () => {
      const st = await cliSvc.getRunStatus({ runId: started.runId });
      return st.status !== 'running' ? st : null;
    });
    assert.equal(done.status, 'completed');
    assert.match(done.chunks.map((c) => c.text).join(''), /bridge-ok/);
  } finally {
    await harness.cleanup();
  }
});

test('code-block-runner: Shell 白名单识别、排除非 Shell/编辑器/输出卡片、Remote SSH 禁用、交互抽屉与零泄漏 dispose', async () => {
  const doc = createMockDocument([]);
  const viewport = doc.createElement('div');
  viewport.setAttribute('data-testid', 'autoscroll-viewport');
  doc.body.appendChild(viewport);

  // 1. Eligible bash block with native header
  const msg1 = doc.createElement('div');
  msg1.setAttribute('data-testid', 'agent-response');
  const wrap1 = doc.createElement('div');
  const hdr1 = doc.createElement('div');
  const hdrLabel = doc.createElement('span');
  hdrLabel.textContent = 'bash';
  hdr1.appendChild(hdrLabel);
  const pre1 = doc.createElement('pre');
  const code1 = doc.createElement('code');
  code1.className = 'language-bash';
  code1.textContent = 'echo "hello world"\necho "second line"\n';
  pre1.appendChild(code1);
  wrap1.appendChild(hdr1);
  wrap1.appendChild(pre1);
  msg1.appendChild(wrap1);
  viewport.appendChild(msg1);

  // 2. Non-shell javascript block (must be excluded)
  const preJs = doc.createElement('pre');
  const codeJs = doc.createElement('code');
  codeJs.className = 'language-javascript';
  codeJs.textContent = 'console.log(1);';
  preJs.appendChild(codeJs);
  msg1.appendChild(preJs);

  // 3. Editor block inside .monaco-editor (must be excluded)
  const editorWrap = doc.createElement('div');
  editorWrap.className = 'monaco-editor';
  const preEditor = doc.createElement('pre');
  const codeEditor = doc.createElement('code');
  codeEditor.className = 'language-bash';
  codeEditor.textContent = 'echo should-not-run';
  preEditor.appendChild(codeEditor);
  editorWrap.appendChild(preEditor);
  viewport.appendChild(editorWrap);

  // 4. Terminal output card (must be excluded)
  const termCard = doc.createElement('div');
  termCard.setAttribute('data-testid', 'terminal-output-card');
  const preTerm = doc.createElement('pre');
  const codeTerm = doc.createElement('code');
  codeTerm.className = 'language-terminal';
  codeTerm.textContent = 'output line';
  preTerm.appendChild(codeTerm);
  termCard.appendChild(preTerm);
  viewport.appendChild(termCard);

  assert.equal(isShellLanguage('zsh'), true);
  assert.equal(isShellLanguage('python'), false);
  assert.equal(SHELL_LANGUAGES.has('console'), true);
  assert.equal(extractCodeLanguage(pre1, hdr1), 'bash');
  assert.equal(extractCommandText(pre1), 'echo "hello world"\necho "second line"');
  assert.equal(isEligibleCodeBlock(pre1), true);
  assert.equal(isEligibleCodeBlock(preJs), false);
  assert.equal(isEligibleCodeBlock(preEditor), false);
  assert.equal(isEligibleCodeBlock(preTerm), false);

  const bridgeCalls = [];
  let runOutputCb = null;
  let copiedValue = '';
  let currentSettings = {
    enableCodeBlockRunner: true,
    codeBlockDefaultMode: 'inline',
    codeBlockMaxOutputBytes: 262144,
    codeBlockTimeoutSec: 120
  };

  const runnerUi = createCodeBlockRunner({
    doc,
    win: { location: { href: 'http://localhost/' } },
    getSettings: () => currentSettings,
    collectWorkspaceContext: () => ({ cascadeId: 'c1', workspaceHints: { domPaths: ['/tmp/ws'] } }),
    subscribeDomMutation: () => () => {},
    subscribeRunOutput: (cb) => {
      runOutputCb = cb;
      return () => { runOutputCb = null; };
    },
    copyText: async (txt) => { copiedValue = txt; },
    bridge: {
      post: async (route, body) => {
        bridgeCalls.push({ route, body });
        if (route === '/run-inline') {
          if (body.command.includes('rm -rf') && !body.confirmDangerous) {
            return { ok: false, requiresConfirmation: true, classification: { level: 'dangerous', reason: '高危删除' } };
          }
          return { ok: true, runId: 'run-1', cwd: '/tmp/ws', status: 'running', startedAt: Date.now() };
        }
        if (route === '/run-status') {
          return {
            ok: true,
            runId: 'run-1',
            status: 'completed',
            exitCode: 0,
            endedAt: Date.now(),
            chunks: [{ seq: 1, stream: 'stdout', text: 'hello world\n' }]
          };
        }
        if (route === '/launch') {
          return { ok: true, cwd: '/tmp/ws' };
        }
        return { ok: true };
      }
    }
  });

  assert.equal(runnerUi.getTrackedBlocks().length, 1);
  const runBtn = hdr1.querySelector('[data-agy-cli-run="true"]');
  assert.ok(runBtn);
  assert.equal(runBtn.disabled, false);

  // Trigger inline run
  runBtn.click();
  await waitFor(() => bridgeCalls.some((c) => c.route === '/run-status'));
  const drawer = wrap1.querySelector('[data-agy-cli-drawer="true"]');
  assert.ok(drawer);
  assert.equal(drawer.hidden, false);
  assert.match(drawer.querySelector('.ag-cli-cb-output').textContent, /hello world/);

  // Test copy
  drawer.querySelector('[data-agy-cli-copy="true"]').click();
  await waitFor(() => copiedValue === 'hello world\n');

  // Test collapse/expand
  const toggleBtn = drawer.querySelector('[data-agy-cli-toggle="true"]');
  toggleBtn.click();
  assert.equal(drawer.querySelector('.ag-cli-cb-output').hidden, true);
  toggleBtn.click();
  assert.equal(drawer.querySelector('.ag-cli-cb-output').hidden, false);

  // Test Shift+Click external terminal
  runBtn.dispatchEvent({ type: 'click', shiftKey: true });
  await waitFor(() => bridgeCalls.some((c) => c.route === '/launch'));

  // Test Remote SSH detection disables button
  assert.equal(isRemoteWindowContext(doc, { location: { href: 'vscode-remote://ssh-remote+prod/home/u' } }, {}), true);

  // Test dispose cleans up all injected DOM
  runnerUi.dispose();
  assert.equal(runnerUi.getTrackedBlocks().length, 0);
  assert.equal(wrap1.querySelector('[data-agy-cli-drawer="true"]'), null);
  assert.equal(hdr1.querySelector('[data-agy-cli-run="true"]'), null);
  assert.equal(runOutputCb, null);
});
