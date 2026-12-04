'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  ANTIGRAVITY_USAGE_ARGS,
  ANTIGRAVITY_USAGE_TIMEOUT_MS,
  ANTIGRAVITY_USAGE_MAX_OUTPUT_BYTES,
  ANTIGRAVITY_PROBE_ENV,
  SESSION_WINDOW_MINUTES,
  WEEKLY_WINDOW_MINUTES,
  clearCliCaches,
  resetUnsupportedUsageRuntimes,
  buildAgyProbeEnv,
  runProcessAsync,
  resolveAgyBinary,
  parseCliVersion,
  hasReachedAppVersion,
  verifyAgyVersion,
  parseAgyUsageStdout,
  classifyAgyFailure,
  stderrShowsInteractiveSignIn,
  formatAgyErrorForDisplay,
  fetchAgyUsage
} = require('../src/cli-usage-source');
const { activate, deactivate } = require('../src/node');

function makeSuccessUsageStdout({
  gemini5h = 0.8,
  geminiWeekly = 0.6,
  claude5h = 0.5,
  disabledBucket = false
} = {}) {
  return JSON.stringify({
    type: 'result',
    status: 'SUCCESS',
    num_turns: 0,
    conversation_id: '',
    command: {
      name: 'usage',
      data: {
        description: 'Quota summary',
        groups: [
          {
            id: 'gemini_main',
            name: 'Gemini',
            buckets: [
              {
                id: 'gemini-5h',
                name: 'Gemini 5h',
                window: '5h',
                remaining_fraction: gemini5h,
                reset_time: '2026-12-03T12:00:00Z',
                disabled: false
              },
              {
                id: 'gemini-weekly',
                name: 'Gemini Weekly',
                window: 'weekly',
                remaining_fraction: geminiWeekly,
                reset_time: '2026-12-08T00:00:00Z',
                disabled: disabledBucket
              }
            ]
          },
          {
            id: '3p_pool',
            name: 'Claude / 3P',
            buckets: [
              {
                id: '3p-5h',
                name: 'Claude 5h',
                window: '5h',
                remaining_fraction: claude5h,
                reset_time: '2026-12-03T12:00:00Z',
                disabled: false
              }
            ]
          }
        ]
      }
    }
  });
}

test('guardrail: version gate skips /usage below 1.1.11 and caches by binary stat fingerprint (mtime/size/ino)', async () => {
  clearCliCaches();
  assert.equal(parseCliVersion('agy 1.5.22'), '1.5.22');
  assert.equal(hasReachedAppVersion('1.1.10', '1.1.11'), false);
  assert.equal(hasReachedAppVersion('1.1.11', '1.1.11'), true);
  assert.equal(hasReachedAppVersion('1.5.22', '1.1.11'), true);

  // < 1.1.11 must not invoke /usage
  const callsOld = [];
  const oldRes = await fetchAgyUsage({
    program: '/usr/local/bin/agy',
    statFn: async () => ({ isFile: () => true, dev: 1, ino: 100, size: 1024, mtimeMs: 1000, ctimeMs: 1000 }),
    runCommand: async ({ args }) => {
      callsOld.push(args);
      if (args[0] === '--version') {
        return { code: 0, stdout: '1.1.10\n', stderr: '', timedOut: false };
      }
      throw new Error('should not run /usage for agy < 1.1.11');
    }
  });
  assert.equal(oldRes.ok, false);
  assert.equal(oldRes.failureKind, 'version-unsupported');
  assert.deepEqual(callsOld, [['--version']]);

  // >= 1.1.11 caches version by stat fingerprint (dev/ino/size/mtime) and invalidates when mtime changes
  let statState = { isFile: () => true, dev: 1, ino: 202, size: 2048, mtimeMs: 5000, ctimeMs: 5000 };
  const callsNew = [];
  const runCommandNew = async ({ args }) => {
    callsNew.push(args);
    if (args[0] === '--version') {
      return { code: 0, stdout: '1.5.22\n', stderr: '', timedOut: false };
    }
    return { code: 0, stdout: makeSuccessUsageStdout(), stderr: '', timedOut: false };
  };

  const r1 = await fetchAgyUsage({
    program: '/usr/local/bin/agy',
    statFn: async () => statState,
    runCommand: runCommandNew
  });
  assert.equal(r1.ok, true);
  assert.equal(callsNew.filter((a) => a[0] === '--version').length, 1);

  // Second call with identical stat fingerprint skips --version
  const r2 = await fetchAgyUsage({
    program: '/usr/local/bin/agy',
    statFn: async () => statState,
    runCommand: runCommandNew
  });
  assert.equal(r2.ok, true);
  assert.equal(callsNew.filter((a) => a[0] === '--version').length, 1);

  // Mutated mtimeMs invalidates cache and re-runs --version
  statState = { ...statState, mtimeMs: 6000 };
  const r3 = await fetchAgyUsage({
    program: '/usr/local/bin/agy',
    statFn: async () => statState,
    runCommand: runCommandNew
  });
  assert.equal(r3.ok, true);
  assert.equal(callsNew.filter((a) => a[0] === '--version').length, 2);

  // Direct verifyAgyVersion cache test
  const vCache = new Map();
  let probes = 0;
  const v1 = await verifyAgyVersion('/bin/agy', {
    statFn: async () => statState,
    versionCache: vCache,
    runCommand: async () => {
      probes += 1;
      return { code: 0, stdout: '1.2.11', stderr: '', timedOut: false };
    }
  });
  const v2 = await verifyAgyVersion('/bin/agy', {
    statFn: async () => statState,
    versionCache: vCache,
    runCommand: async () => {
      probes += 1;
      return { code: 0, stdout: '1.2.11', stderr: '', timedOut: false };
    }
  });
  assert.equal(v1.cached, false);
  assert.equal(v2.cached, true);
  assert.equal(probes, 1);
});

test('guardrail: circuit breaker latches on num_turns > 0 or non-empty conversation_id', async () => {
  resetUnsupportedUsageRuntimes();
  for (const payload of [
    { status: 'SUCCESS', num_turns: 1, conversation_id: '' },
    { status: 'SUCCESS', num_turns: 0, conversation_id: 'conv-12345' }
  ]) {
    const circuitSet = new Set();
    let usageInvocations = 0;
    const runCommand = async ({ args }) => {
      if (args[0] === '--version') return { code: 0, stdout: '1.5.22', stderr: '', timedOut: false };
      usageInvocations += 1;
      return { code: 0, stdout: JSON.stringify(payload), stderr: '', timedOut: false };
    };

    const first = await fetchAgyUsage({
      program: '/bin/agy',
      runtimeKey: 'test-runtime',
      unsupportedRuntimes: circuitSet,
      statFn: async () => ({ isFile: () => true, ino: 1, size: 1, mtimeMs: 1 }),
      runCommand
    });
    assert.equal(first.ok, false);
    assert.equal(first.failureKind, 'circuit-breaker');
    assert.equal(first.circuitTripped, true);
    assert.equal(usageInvocations, 1);

    const second = await fetchAgyUsage({
      program: '/bin/agy',
      runtimeKey: 'test-runtime',
      unsupportedRuntimes: circuitSet,
      statFn: async () => ({ isFile: () => true, ino: 1, size: 1, mtimeMs: 1 }),
      runCommand
    });
    assert.equal(second.ok, false);
    assert.equal(second.failureKind, 'circuit-breaker');
    assert.equal(usageInvocations, 1, 'Circuit breaker must block subsequent /usage calls in the same process');
  }
});

test('guardrail: interactive sign-in stderr sets signInHold and stops polling', async () => {
  assert.equal(
    stderrShowsInteractiveSignIn('Authentication required. Please visit the URL https://accounts.google.com/...'),
    true
  );
  const res = await fetchAgyUsage({
    program: '/bin/agy',
    statFn: async () => ({ isFile: () => true, ino: 2, size: 2, mtimeMs: 2 }),
    runCommand: async ({ args }) => {
      if (args[0] === '--version') return { code: 0, stdout: '1.5.22', stderr: '', timedOut: false };
      return {
        code: 1,
        stdout: '',
        stderr: 'Authentication required. Please visit the URL https://example.com/auth',
        timedOut: false
      };
    }
  });
  assert.equal(res.ok, false);
  assert.equal(res.signInHold, true);
  assert.equal(res.failureKind, 'missing-credentials');
});

test('guardrail: probe env sets AGY_CLI_DISABLE_AUTO_UPDATE=true, omits --disable-slash-commands, and propagates proxy env', async () => {
  assert.equal(ANTIGRAVITY_PROBE_ENV.AGY_CLI_DISABLE_AUTO_UPDATE, 'true');
  assert.equal(ANTIGRAVITY_USAGE_ARGS.includes('--disable-slash-commands'), false);
  assert.deepEqual([...ANTIGRAVITY_USAGE_ARGS], ['-p', '/usage', '--output-format', 'json', '--print-timeout', '20s']);

  const winEnv = buildAgyProbeEnv(
    {
      agy_cli_disable_auto_update: 'false',
      PATH: 'C:\\Windows'
    },
    {
      platform: 'win32',
      fallbackEnv: {
        HTTP_PROXY: 'http://127.0.0.1:7890',
        HTTPS_PROXY: 'http://127.0.0.1:7890',
        NO_PROXY: 'localhost,127.0.0.1'
      }
    }
  );
  assert.equal(winEnv.AGY_CLI_DISABLE_AUTO_UPDATE, 'true');
  assert.equal(Object.prototype.hasOwnProperty.call(winEnv, 'agy_cli_disable_auto_update'), false);
  assert.equal(winEnv.HTTP_PROXY, 'http://127.0.0.1:7890');
  assert.equal(winEnv.HTTPS_PROXY, 'http://127.0.0.1:7890');
  assert.equal(winEnv.NO_PROXY, 'localhost,127.0.0.1');

  let capturedRunOpts = null;
  await fetchAgyUsage({
    program: '/bin/agy',
    env: { PATH: '/usr/bin', HTTP_PROXY: 'http://proxy:8080', HTTPS_PROXY: 'http://proxy:8080', NO_PROXY: '127.0.0.1' },
    statFn: async () => ({ isFile: () => true, ino: 3, size: 3, mtimeMs: 3 }),
    runCommand: async (opts) => {
      capturedRunOpts = opts;
      if (opts.args[0] === '--version') return { code: 0, stdout: '1.5.22', stderr: '', timedOut: false };
      return { code: 0, stdout: makeSuccessUsageStdout(), stderr: '', timedOut: false };
    }
  });
  assert.equal(capturedRunOpts.env.AGY_CLI_DISABLE_AUTO_UPDATE, 'true');
  assert.equal(capturedRunOpts.env.HTTP_PROXY, 'http://proxy:8080');
  assert.equal(capturedRunOpts.env.HTTPS_PROXY, 'http://proxy:8080');
  assert.equal(capturedRunOpts.env.NO_PROXY, '127.0.0.1');
  assert.equal(capturedRunOpts.args.includes('--disable-slash-commands'), false);
});

test('guardrail: --print-timeout 20s, 30s timeout kill, and 512KB output truncation failure', async () => {
  assert.equal(ANTIGRAVITY_USAGE_TIMEOUT_MS, 30_000);
  assert.equal(ANTIGRAVITY_USAGE_MAX_OUTPUT_BYTES, 512 * 1024);
  const ptIdx = ANTIGRAVITY_USAGE_ARGS.indexOf('--print-timeout');
  assert.ok(ptIdx >= 0);
  assert.equal(ANTIGRAVITY_USAGE_ARGS[ptIdx + 1], '20s');

  // Verify runProcessAsync kills child on timeout
  const timedOutRes = await runProcessAsync({
    program: process.execPath,
    args: ['-e', 'setTimeout(() => {}, 10000)'],
    timeoutMs: 60
  });
  assert.equal(timedOutRes.timedOut, true);

  // Verify fetchAgyUsage handles timeout with 30s default passed to runCommand
  let seenTimeout = null;
  const timeoutFetch = await fetchAgyUsage({
    program: '/bin/agy',
    statFn: async () => ({ isFile: () => true, ino: 4, size: 4, mtimeMs: 4 }),
    runCommand: async (opts) => {
      if (opts.args[0] === '--version') return { code: 0, stdout: '1.5.22', stderr: '', timedOut: false };
      seenTimeout = opts.timeoutMs;
      return { code: null, stdout: '', stderr: '', timedOut: true };
    }
  });
  assert.equal(seenTimeout, 30_000);
  assert.equal(timeoutFetch.ok, false);
  assert.equal(timeoutFetch.failureKind, 'timeout');

  // Verify runProcessAsync enforces 512KB maxOutputBytes truncation and kills child
  const bigRes = await runProcessAsync({
    program: process.execPath,
    args: ['-e', 'process.stdout.write("x".repeat(700 * 1024))'],
    maxOutputBytes: ANTIGRAVITY_USAGE_MAX_OUTPUT_BYTES,
    timeoutMs: 5000
  });
  assert.equal(bigRes.outputTruncated, true);
  assert.ok(Buffer.byteLength(bigRes.stdout, 'utf8') <= ANTIGRAVITY_USAGE_MAX_OUTPUT_BYTES);

  // Verify fetchAgyUsage treats truncated output as failure even if prefix looked like JSON
  const truncFetch = await fetchAgyUsage({
    program: '/bin/agy',
    statFn: async () => ({ isFile: () => true, ino: 5, size: 5, mtimeMs: 5 }),
    runCommand: async ({ args }) => {
      if (args[0] === '--version') return { code: 0, stdout: '1.5.22', stderr: '', timedOut: false };
      return { code: null, stdout: makeSuccessUsageStdout(), stderr: '', timedOut: false, outputTruncated: true };
    }
  });
  assert.equal(truncFetch.ok, false);
  assert.equal(truncFetch.failureKind, 'output-truncated');
});

test('guardrail: AGY_ERROR 401/403/429/5xx classification and error text redaction/truncation to 160 chars', () => {
  assert.deepEqual(
    classifyAgyFailure('AGY_ERROR:{"status":"UNAUTHENTICATED","error_code":401}'),
    { failureKind: 'missing-credentials', signedOut: true, statusCode: 401 }
  );
  assert.deepEqual(
    classifyAgyFailure('AGY_ERROR:{"status":"PERMISSION_DENIED","error_code":403}'),
    { failureKind: 'no-subscription', signedOut: false, statusCode: 403 }
  );
  assert.deepEqual(
    classifyAgyFailure('AGY_ERROR:{"status":"RESOURCE_EXHAUSTED","error_code":429}'),
    { failureKind: 'rate-limited', signedOut: false, statusCode: 429 }
  );
  assert.deepEqual(
    classifyAgyFailure('AGY_ERROR:{"status":"INTERNAL","error_code":503}'),
    { failureKind: 'server', signedOut: false, statusCode: 503 }
  );

  const rawError = `\x1b[31mFailed\x1b[0m for user alice.smith@example.com with token ya29.a0AfH6SMBxVeryLongSecretTokenValue1234567890 ${'error detail '.repeat(15)}`;
  const display = formatAgyErrorForDisplay(rawError);
  assert.ok(display);
  assert.equal(display.includes('alice.smith@example.com'), false);
  assert.equal(display.includes('ya29.'), false);
  assert.ok(display.includes('[email]'));
  assert.ok(display.includes('[redacted]'));
  assert.ok(Array.from(display).length <= 160);
  assert.equal(display.endsWith('…'), true);
});

test('guardrail: parser drops disabled buckets, maps 5h->300m and weekly->10080m, separates parse-error from empty-quota', async () => {
  assert.equal(SESSION_WINDOW_MINUTES, 300);
  assert.equal(WEEKLY_WINDOW_MINUTES, 10_080);

  const parsed = parseAgyUsageStdout(makeSuccessUsageStdout({ disabledBucket: true }));
  assert.ok(parsed);
  assert.equal(parsed.kind, 'ok');
  assert.equal(parsed.buckets.length, 2);
  assert.equal(parsed.buckets.some((b) => b.id === 'gemini-weekly'), false);
  assert.equal(parsed.buckets[0].windowMinutes, 300);

  const withWeekly = parseAgyUsageStdout(makeSuccessUsageStdout({ disabledBucket: false }));
  const weeklyBucket = withWeekly.buckets.find((b) => b.id === 'gemini-weekly');
  assert.equal(weeklyBucket.windowMinutes, 10080);

  const emptyQuota = await fetchAgyUsage({
    program: '/bin/agy',
    statFn: async () => ({ isFile: () => true, ino: 6, size: 6, mtimeMs: 6 }),
    runCommand: async ({ args }) => {
      if (args[0] === '--version') return { code: 0, stdout: '1.5.22', stderr: '', timedOut: false };
      return {
        code: 0,
        stdout: JSON.stringify({ status: 'SUCCESS', command: { name: 'usage', data: { groups: [] } } }),
        stderr: '',
        timedOut: false
      };
    }
  });
  assert.equal(emptyQuota.ok, false);
  assert.equal(emptyQuota.failureKind, 'empty-quota');

  const parseErr = await fetchAgyUsage({
    program: '/bin/agy',
    statFn: async () => ({ isFile: () => true, ino: 7, size: 7, mtimeMs: 7 }),
    runCommand: async ({ args }) => {
      if (args[0] === '--version') return { code: 0, stdout: '1.5.22', stderr: '', timedOut: false };
      return { code: 0, stdout: 'not valid json', stderr: '', timedOut: false };
    }
  });
  assert.equal(parseErr.ok, false);
  assert.equal(parseErr.failureKind, 'parse-error');
});

test('guardrail: async execution without spawnSync keeps getCliStatus unblocked during 30s hanging CLI and supports abort', async () => {
  const cliSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'cli-usage-source.js'), 'utf8');
  assert.equal(/\bspawnSync\b/.test(cliSource), false, 'cli-usage-source.js must never call spawnSync');

  let settings = { quotaUsageEnabled: true };
  let settingsHandler = null;
  let svc = null;
  const mockHost = {
    settings: {
      get: () => ({ ...settings }),
      onChange: (fn) => { settingsHandler = fn; return () => {}; }
    },
    storage: {
      readJson: async () => ({ data: { quotaUsageConsentAt: 1_700_000_000_000 } }),
      writeJsonAsync: async () => ({ ok: true })
    },
    state: { get: async () => null, set: () => {}, subscribe: () => () => {} },
    services: {
      provide: (_name, methods) => { svc = methods; return () => {}; },
      call: async () => ({ ok: false })
    },
    bridge: { registerRoute: async () => () => {} },
    rpc: { call: async () => ({ groups: [] }) }
  };

  let spawnedHangPid = null;
  await activate(mockHost, {
    cliUsageFetcher: async ({ signal }) => await runProcessAsync({
      program: process.execPath,
      args: ['-e', 'setTimeout(() => {}, 30000)'],
      timeoutMs: 30_000,
      signal,
      spawnFn: (prog, args, opts) => {
        const child = require('node:child_process').spawn(prog, args, opts);
        spawnedHangPid = child.pid;
        return child;
      }
    })
  });

  try {
    const slowRefreshPromise = svc.refresh({ force: true });
    // Yield once so child process starts
    await new Promise((r) => setTimeout(r, 40));

    const t0 = Date.now();
    const status = await svc.getCliStatus();
    const elapsed = Date.now() - t0;
    assert.equal(status.ok, true);
    assert.equal(status.inflight, true);
    assert.ok(elapsed < 200, `getCliStatus must return immediately while CLI hangs (took ${elapsed}ms)`);
    assert.ok(spawnedHangPid > 0);

    // Turning off the switch must abort the hanging 30s child promptly
    settings = { quotaUsageEnabled: false };
    settingsHandler(settings);
    const settled = await Promise.race([
      slowRefreshPromise.then(() => 'settled'),
      new Promise((r) => setTimeout(() => r('timeout'), 1500))
    ]);
    assert.equal(settled, 'settled', 'Disabling switch must abort in-flight CLI child');
  } finally {
    await deactivate();
  }
});

test('guardrail: resolveAgyBinary prioritizes login shell PATH, then ~/.local/bin, and %LOCALAPPDATA%\\agy\\bin on Windows', async () => {
  // POSIX order: login shell PATH > env.PATH > ~/.local/bin
  const posixExisting = new Set(['/login-shell/bin/agy', '/home/user/.local/bin/agy']);
  const fromLoginShell = await resolveAgyBinary({
    platform: 'linux',
    env: { HOME: '/home/user', PATH: '/usr/bin', SHELL: '/bin/zsh' },
    resolveLoginShellPath: async () => '/login-shell/bin:/usr/local/bin',
    statFn: async (p) => (posixExisting.has(p) ? { isFile: () => true } : Promise.reject(new Error('ENOENT'))),
    accessFn: async (p) => (posixExisting.has(p) ? undefined : Promise.reject(new Error('EACCES')))
  });
  assert.equal(fromLoginShell, '/login-shell/bin/agy');

  // Fallback to ~/.local/bin when not in login shell or env PATH
  const fallbackLocalBin = await resolveAgyBinary({
    platform: 'linux',
    env: { HOME: '/home/user', PATH: '/usr/bin', SHELL: '/bin/zsh' },
    resolveLoginShellPath: async () => '/usr/local/bin',
    statFn: async (p) => (p === '/home/user/.local/bin/agy' ? { isFile: () => true } : Promise.reject(new Error('ENOENT'))),
    accessFn: async () => undefined
  });
  assert.equal(fallbackLocalBin, '/home/user/.local/bin/agy');

  // Windows fallback includes %LOCALAPPDATA%\agy\bin
  const winTarget = 'C:\\Users\\Alice\\AppData\\Local\\agy\\bin\\agy.exe';
  const winResolved = await resolveAgyBinary({
    platform: 'win32',
    env: {
      USERPROFILE: 'C:\\Users\\Alice',
      LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local',
      PATH: 'C:\\Windows\\System32'
    },
    statFn: async (p) => (p === winTarget ? { isFile: () => true } : Promise.reject(new Error('ENOENT')))
  });
  assert.equal(winResolved, winTarget);
});
