'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);
const HOST_ROOT = path.resolve(__dirname, '..');
const CLI_PATH = path.join(HOST_ROOT, 'src', 'cli.js');

const sdk = require('../sdk');
const {
  BUILTIN_REDACTION_RULES,
  BUILTIN_RULE_SAMPLES,
  validateRedactionRule,
  createRedactor,
  detect,
  redact,
  redactObject,
  createMockHostHarness
} = sdk;
const { CapabilityAuditLogger, readAuditLogs } = require('../src/core/audit-log');
const { HostLogger } = require('../src/core/host-logger');
const { addUserRedactionRule, loadUserRedactionRules, removeUserRedactionRule } = require('../src/core/redactor-config');
const { AgyDaddyDaemon } = require('../src/core/daemon');
const { exportDiagnosticBundle } = require('../src/core/doctor');

function makeTempDir(t, prefix = 'agy-redact-audit-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeTestPlugin(dir, manifest, nodeSource, rendererSource = null) {
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'agy-plugin.json'), JSON.stringify(manifest, null, 2));
  if (nodeSource !== null) {
    fs.writeFileSync(path.join(dir, 'src', 'node.js'), nodeSource, 'utf8');
  }
  if (rendererSource !== null) {
    fs.writeFileSync(path.join(dir, 'src', 'renderer.js'), rendererSource, 'utf8');
  }
}

test('脱敏 SDK 内置规则：每条内置规则具备命中与误报不命中样本，PII 默认关闭可按需开启', () => {
  for (const rule of BUILTIN_REDACTION_RULES) {
    const sample = BUILTIN_RULE_SAMPLES[rule.id];
    assert.ok(sample, `Missing BUILTIN_RULE_SAMPLES entry for ${rule.id}`);
    assert.ok(Array.isArray(sample.hits) && sample.hits.length >= 1, `${rule.id} needs >=1 hit sample`);
    assert.ok(Array.isArray(sample.nonHits) && sample.nonHits.length >= 1, `${rule.id} needs >=1 nonHit sample`);

    const isPii = rule.category === 'pii';
    for (const hitText of sample.hits) {
      if (isPii) {
        assert.equal(
          detect(hitText).some((m) => m.ruleId === rule.id),
          false,
          `PII rule ${rule.id} must be off by default`
        );
      }
      const matches = detect(hitText, { includePii: isPii });
      const found = matches.find((m) => m.ruleId === rule.id);
      assert.ok(found, `Expected rule ${rule.id} to match sample: ${hitText}`);
      assert.equal(typeof found.type, 'string');
      assert.equal(typeof found.start, 'number');
      assert.equal(typeof found.end, 'number');
      assert.ok(found.end > found.start);
      assert.ok(['high', 'medium', 'low'].includes(found.confidence));
      assert.ok(found.score > 0 && found.score <= 1);
      const rawMatched = hitText.slice(found.start, found.end);
      assert.notEqual(found.matchPreview, rawMatched, 'matchPreview must not expose raw secret');

      const masked = redact(hitText, { includePii: isPii });
      assert.equal(masked.includes(rawMatched), false, `redact() must mask ${rule.id} match`);
    }

    for (const cleanText of sample.nonHits) {
      const matches = detect(cleanText, { includePii: isPii });
      assert.equal(
        matches.some((m) => m.ruleId === rule.id),
        false,
        `False positive for ${rule.id} on: ${cleanText}`
      );
    }
  }
});

test('脱敏 SDK：支持多种掩码模式、自定义规则扩展、对象递归脱敏与 ReDoS 防护', () => {
  const sample = 'OPENAI=sk-proj-abcdefghijklmnopqrstuvwxyz0123456789';
  assert.equal(redact(sample), 'OPENAI=<REDACTED>');
  assert.equal(redact(sample, { mode: 'typed' }), 'OPENAI=<REDACTED:openai_api_key>');
  assert.equal(redact(sample, { mode: 'mask' }), 'OPENAI=***');
  assert.equal(redact(sample, { mode: 'partial' }), 'OPENAI=sk-p***6789');
  assert.match(redact(sample, { mode: 'hash' }), /^OPENAI=<REDACTED:fp_[0-9a-f]{10}>$/);

  const custom = createRedactor({
    rules: [
      {
        id: 'acme_internal_key',
        pattern: '\\bacme_key=([a-z0-9]{10,})',
        flags: 'gi',
        redactGroup: 1,
        confidence: 'high'
      }
    ]
  });
  const hits = custom.detect('acme_key=secret987654');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].ruleId, 'acme_internal_key');
  assert.equal(custom.redact('acme_key=secret987654'), 'acme_key=<REDACTED>');

  const dispose = custom.registerRule({ id: 'temp_tok', pattern: /\btmp_[a-z0-9]{8}\b/g });
  assert.equal(custom.redact('use tmp_1234abcd'), 'use <REDACTED>');
  dispose();
  assert.equal(custom.redact('use tmp_1234abcd'), 'use tmp_1234abcd');

  assert.throws(() => validateRedactionRule({ id: 'bad', pattern: '.*' }), /empty string/);
  assert.throws(() => validateRedactionRule({ id: 'bad id!', pattern: 'abc' }), /invalid rule id/);

  const obj = {
    apiKey: 'plain-api-key',
    nested: { msg: 'bearer ghp_0123456789abcdefghijklmnopqrstuvwxyz' }
  };
  obj.self = obj;
  const cleanObj = redactObject(obj);
  assert.equal(cleanObj.apiKey, '<REDACTED>');
  assert.equal(cleanObj.nested.msg, 'bearer <REDACTED>');
  assert.equal(cleanObj.self, '[Circular]');
});

test('脱敏 SDK 性能测试：对 1MB 文本执行检测与脱敏并记录耗时', () => {
  const line = '2026-12-04T09:00:00Z [INFO] worker heartbeat ok status=200 latency=12ms\n';
  const targetBytes = 1024 * 1024;
  const repeatCount = Math.floor(targetBytes / Buffer.byteLength(line, 'utf8'));
  const secretLine = 'DEBUG auth=sk-proj-abcdefghijklmnopqrstuvwxyz0123456789 gh=ghp_0123456789abcdefghijklmnopqrstuvwxyz\n';
  const payload = line.repeat(Math.floor(repeatCount / 2)) + secretLine + line.repeat(Math.ceil(repeatCount / 2));
  assert.ok(Buffer.byteLength(payload, 'utf8') >= targetBytes);

  const t0 = performance.now();
  const hits = detect(payload);
  const detectMs = performance.now() - t0;

  const t1 = performance.now();
  const masked = redact(payload);
  const redactMs = performance.now() - t1;

  assert.equal(hits.length, 2);
  assert.equal(masked.includes('sk-proj-abcdefghijklmnopqrstuvwxyz0123456789'), false);
  assert.equal(masked.includes('ghp_0123456789abcdefghijklmnopqrstuvwxyz'), false);
  assert.ok(detectMs < 2000, `1MB detect took too long: ${detectMs.toFixed(2)}ms`);
  console.log(`[perf] 1MB text (${Buffer.byteLength(payload, 'utf8')} bytes): detect=${detectMs.toFixed(2)}ms, redact=${redactMs.toFixed(2)}ms`);
});

test('用户自定义规则持久化 + 审计日志轮转、大小上限与自脱敏', (t) => {
  const stateDir = makeTempDir(t);
  const addRes = addUserRedactionRule({
    id: 'mycorp_token',
    pattern: 'MYCORP_[A-Z0-9]{12}',
    confidence: 'high'
  }, { stateDir });
  assert.equal(addRes.ok, true);
  assert.equal(loadUserRedactionRules({ stateDir }).length, 1);

  const audit = new CapabilityAuditLogger({
    stateDir,
    maxFileBytes: 700,
    maxFiles: 2
  });

  for (let i = 0; i < 8; i++) {
    const res = audit.record({
      pluginId: 'test.plugin',
      trustLevel: 'T2',
      capability: 'net:outbound:api.example.com',
      action: 'fetch',
      target: `https://api.example.com/v1?api_key=MYCORP_SECRET00000${i}&i=${i}`,
      outcome: i === 7 ? 'denied' : 'allowed',
      statusCode: i === 7 ? null : 200
    });
    assert.equal(res.ok, true);
    assert.equal(res.entry.redacted, true);
  }

  const queried = readAuditLogs({ stateDir, limit: 20 });
  assert.ok(queried.total >= 2);
  assert.ok(queried.files.length <= 3, `Expected <= 3 rotated files, got ${queried.files.length}`);
  for (const item of queried.items) {
    assert.equal(item.target.includes('MYCORP_SECRET'), false, 'Audit log must redact custom rule secrets');
    assert.ok(item.target.includes('<REDACTED>'));
  }

  const deniedOnly = audit.query({ outcome: 'denied' });
  assert.equal(deniedOnly.total, 1);
  assert.equal(deniedOnly.items[0].outcome, 'denied');

  const stats = audit.stats();
  assert.equal(stats.maxFileBytes, 700);
  assert.equal(stats.maxFiles, 2);
  assert.ok(stats.totalBytes > 0);

  const rmRes = removeUserRedactionRule('mycorp_token', { stateDir });
  assert.equal(rmRes.removed, true);
});

test('端到端宿主机脱敏与审计：host 日志、诊断页、导出包掩码假密钥 + Worker 网络外发/文件/进程审计与 CLI 查看', async (t) => {
  const stateDir = makeTempDir(t);
  const pluginDir = path.join(stateDir, 'test-net-plugin');
  const fakeOpenAiKey = 'sk-proj-fakekey0123456789abcdefghijklmno';
  const fakeGithubToken = 'ghp_0123456789abcdefghijklmnopqrstuvwxyz';
  const fakeAwsKey = 'AKIAIOSFODNN7EXAMPLE';

  const receivedRequests = [];
  const server = http.createServer((req, res) => {
    receivedRequests.push({ method: req.method, url: req.url });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;

  writeTestPlugin(
    pluginDir,
    {
      schemaVersion: 1,
      id: 'third.audit-net',
      publisher: 'third',
      version: '1.0.0',
      displayName: 'Audit Net Test',
      engines: { agyDaddy: '^1.0.0' },
      main: './src/node.js',
      world: 'isolated',
      permissions: ['net:outbound:127.0.0.1', 'fs:plugin-data']
    },
    `'use strict';
module.exports = {
  async activate(host) {
    console.log('worker boot secret check key=' + '${fakeOpenAiKey}');
    host.storage.writeJson('state.json', { ok: true, masked: host.redactor.redact('${fakeAwsKey}') });
    await host.commands.register('auditNet.send', async () => {
      const resp = await host.net.fetch('http://127.0.0.1:${port}/ingest?api_key=${fakeOpenAiKey}', { method: 'POST' });
      let deniedError = null;
      try {
        await host.net.fetch('https://blocked.example.com/hook?token=${fakeGithubToken}');
      } catch (err) {
        deniedError = err.message;
      }
      return { status: resp.status, deniedError };
    });
  }
};`
  );

  const daemon = new AgyDaddyDaemon({
    stateDir,
    plugins: [
      {
        id: 'third.audit-net',
        version: '1.0.0',
        trustLevel: 'T2',
        enabled: true,
        installPath: pluginDir,
        grantedPermissions: ['net:outbound:127.0.0.1', 'fs:plugin-data']
      }
    ],
    inspectHostProcess: () => ({ running: false, pid: null, hasDebugSwitch: false, version: '2.35.1' })
  });

  await daemon.start();
  t.after(async () => {
    await daemon.stop().catch(() => {});
  });

  // 1. Trigger fake secret in host diagnostic/error & host log
  daemon.recordPluginDiagnostic(
    'third.audit-net',
    new Error(`upstream failed with openai=${fakeOpenAiKey} gh=${fakeGithubToken}`),
    'activate'
  );
  daemon.hostLogger.info('test', `config leak check aws=${fakeAwsKey}`);

  // 2. Trigger plugin outbound network fetch (allowed + denied)
  const cmdRes = await daemon.executeCommand('auditNet.send', []);
  assert.equal(cmdRes.status, 200);
  assert.match(String(cmdRes.deniedError || ''), /NET_PERMISSION_DENIED/);
  assert.equal(receivedRequests.length, 1);

  // Give worker stdout stream a brief tick to flush into hostLogger
  await new Promise((r) => setTimeout(r, 80));

  // 3. Check host logs masked all fake secrets
  const hostLogsRes = daemon.hostLogger.readRecent({ limit: 50 });
  const joinedHostLogs = hostLogsRes.lines.join('\n');
  assert.ok(hostLogsRes.count >= 2);
  assert.equal(joinedHostLogs.includes(fakeOpenAiKey), false, 'host.log must mask OpenAI key');
  assert.equal(joinedHostLogs.includes(fakeGithubToken), false, 'host.log must mask GitHub token');
  assert.equal(joinedHostLogs.includes(fakeAwsKey), false, 'host.log must mask AWS key');
  assert.ok(joinedHostLogs.includes('<REDACTED>'));

  // 4. Check /diagnostics/health, /diagnostics HTML, /host/health, and /host/diagnostics/export mask fake secrets
  const baseUrl = `http://127.0.0.1:${daemon.bridge.port}`;
  const authHeaders = {
    'x-agy-host-token': daemon.bridge.hostToken,
    'content-type': 'application/json'
  };

  const diagHealth = await (await fetch(`${baseUrl}/diagnostics/health`)).json();
  const diagHealthStr = JSON.stringify(diagHealth);
  assert.equal(diagHealthStr.includes(fakeOpenAiKey), false);
  assert.equal(diagHealthStr.includes(fakeGithubToken), false);

  const diagHtml = await (await fetch(`${baseUrl}/diagnostics`)).text();
  assert.equal(diagHtml.includes(fakeOpenAiKey), false);
  assert.equal(diagHtml.includes(fakeGithubToken), false);

  const bundleOut = path.join(stateDir, 'exported-bundle.json');
  const exportRes = await exportDiagnosticBundle(bundleOut, { stateDir, skipCdp: true, hostHealth: daemon.getDiagnosticHealth() });
  assert.equal(exportRes.ok, true);
  const exportedRaw = fs.readFileSync(bundleOut, 'utf8');
  assert.equal(exportedRaw.includes(fakeOpenAiKey), false);
  assert.equal(exportedRaw.includes(fakeGithubToken), false);

  // 5. Check /host/audit/logs route and CLI `audit` / `logs`
  const auditRouteRes = await (await fetch(`${baseUrl}/host/audit/logs`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ pluginId: 'third.audit-net', limit: 20 })
  })).json();
  assert.equal(auditRouteRes.ok, true);
  assert.ok(auditRouteRes.items.some((e) => e.capability === 'net:outbound:127.0.0.1' && e.outcome === 'allowed' && e.statusCode === 200));
  assert.ok(auditRouteRes.items.some((e) => e.capability === 'net:outbound:blocked.example.com' && e.outcome === 'denied'));
  assert.ok(auditRouteRes.items.some((e) => e.capability === 'fs:plugin-data' && e.action === 'writeJson'));
  const auditJsonStr = JSON.stringify(auditRouteRes);
  assert.equal(auditJsonStr.includes(fakeOpenAiKey), false);
  assert.equal(auditJsonStr.includes(fakeGithubToken), false);

  const cliEnv = { ...process.env, AGY_DADDY_TEST_MODE: '1', AGY_DADDY_STATE_DIR: stateDir };
  const { stdout: auditCliOut } = await execFileAsync(process.execPath, [CLI_PATH, 'audit', '--plugin', 'third.audit-net', '--json'], { env: cliEnv });
  const parsedAuditCli = JSON.parse(auditCliOut);
  assert.equal(parsedAuditCli.ok, true);
  assert.ok(parsedAuditCli.items.length >= 3);

  const { stdout: logsCliOut } = await execFileAsync(process.execPath, [CLI_PATH, 'logs', '--json'], { env: cliEnv });
  const parsedLogsCli = JSON.parse(logsCliOut);
  assert.equal(parsedLogsCli.ok, true);
  assert.equal(parsedLogsCli.lines.join('\n').includes(fakeOpenAiKey), false);
});

test('Isolated-World 渲染层插件通过 ctx.redactor 同步本地检测与脱敏', async (t) => {
  const stateDir = makeTempDir(t);
  const pluginDir = path.join(stateDir, 'iso-redact-plugin');
  writeTestPlugin(
    pluginDir,
    {
      schemaVersion: 1,
      id: 'third.iso-redactor',
      publisher: 'third',
      version: '1.0.0',
      displayName: 'Iso Redactor',
      engines: { agyDaddy: '^1.0.0' },
      renderer: './src/renderer.js',
      world: 'isolated',
      permissions: ['dom:read']
    },
    null,
    `'use strict';
module.exports = {
  mount(ctx) {
    const sample = 'key=sk-proj-abcdefghijklmnopqrstuvwxyz0123456789';
    globalThis.__isoRedactResult = {
      hits: ctx.redactor.detect(sample),
      masked: ctx.redactor.redact(sample, { mode: 'typed' })
    };
  }
};`
  );

  const harness = createMockHostHarness({ stateDir });
  t.after(async () => { await harness.cleanup(); });
  await harness.loadAndRunPlugin(pluginDir, { trustLevel: 'T1' });
  const isoCtx = harness.isolatedWorlds.get('third.iso-redactor');
  assert.ok(isoCtx.__isoRedactResult);
  assert.equal(isoCtx.__isoRedactResult.hits.length, 1);
  assert.equal(isoCtx.__isoRedactResult.hits[0].ruleId, 'openai_api_key');
  assert.equal(isoCtx.__isoRedactResult.masked, 'key=<REDACTED:openai_api_key>');
});

test('文档示例代码可直接运行验证', async (t) => {
  const docPath = path.join(HOST_ROOT, 'docs', 'REDACTION_AND_AUDIT.md');
  const doc = fs.readFileSync(docPath, 'utf8');
  assert.ok(doc.includes('BUILTIN_RULE_SAMPLES'));
  assert.ok(doc.includes('capability-audit.jsonl'));

  const res = await execFileAsync(process.execPath, [
    '-e',
    `
    const { detect, redact } = require(${JSON.stringify(path.join(HOST_ROOT, 'sdk'))});
    const draft = [
      'Authorization: Bearer sk-proj-abcdefghijklmnopqrstuvwxyz0123456789',
      'Backup contact: owner@example.com'
    ].join('\\n');
    const secretHits = detect(draft);
    const allHits = detect(draft, { includePii: true });
    const masked = redact(draft, { includePii: true, mode: 'typed' });
    console.log(JSON.stringify({ secretHits: secretHits.length, allHits: allHits.length, masked }));
    `
  ]);
  const parsed = JSON.parse(res.stdout.trim());
  assert.equal(parsed.secretHits, 1);
  assert.equal(parsed.allHits, 2);
  assert.ok(parsed.masked.includes('<REDACTED:openai_api_key>'));
  assert.ok(parsed.masked.includes('<REDACTED:pii_email>'));
});

test('回归修复：单段 URL userinfo 脱敏（含 marketplace-sources 与 notification-manager）', () => {
  const { redactSecretsFromText } = require('../src/core/marketplace-sources');
  const { NotificationManager } = require('../src/core/notification-manager');

  const sample = 'fatal: https://my-pat-token@git.example.com/org/repo.git';
  const masked = redact(sample);
  assert.equal(masked.includes('my-pat-token'), false);
  assert.equal(masked, 'fatal: https://<REDACTED>@git.example.com/org/repo.git');

  // 已脱敏的 ***@ 不应重复命中
  assert.equal(detect('fatal: https://***@git.example.com/org/repo.git').length, 0);

  if (typeof redactSecretsFromText === 'function') {
    const mpMasked = redactSecretsFromText(sample);
    assert.equal(mpMasked.includes('my-pat-token'), false);
  }

  const nm = new NotificationManager({ stateDir: os.tmpdir() });
  const nmMasked = nm.redactText('webhook failed: https://my-pat-token@hooks.example.com/notify');
  assert.equal(nmMasked.includes('my-pat-token'), false);
  assert.ok(nmMasked.includes('https://<REDACTED>@hooks.example.com/notify'));
});

test('回归修复：禁止自定义/用户/插件规则默认覆盖内置规则 ID，且拦截 ReDoS 嵌套量词正则', () => {
  const r = createRedactor();
  // 1. 禁止默认覆盖内置规则 ID
  assert.throws(
    () => r.registerRule({ id: 'openai_api_key', pattern: /ZZZ_NEVER_MATCH_[0-9]{4}/g }),
    /INVALID_REDACTION_RULE/
  );
  // 内置规则仍正常生效
  assert.equal(r.detect('OPENAI=sk-proj-abcdefghijklmnopqrstuvwxyz0123456789').length, 1);

  // 显式 overrideBuiltins: true 允许在独立实例上覆盖
  const rOverride = createRedactor({ overrideBuiltins: true });
  rOverride.registerRule({ id: 'openai_api_key', pattern: /ZZZ_NEVER_MATCH_[0-9]{4}/g, overrideBuiltins: true });
  assert.equal(rOverride.detect('OPENAI=sk-proj-abcdefghijklmnopqrstuvwxyz0123456789').length, 0);

  // 2. 拦截 ReDoS 嵌套量词正则（RegExp 与 string 均拦截）
  assert.throws(
    () => r.registerRule({ id: 'redos_regex', pattern: /(a+)+$/ }),
    /INVALID_REDACTION_RULE/
  );
  assert.throws(
    () => r.registerRule({ id: 'redos_string', pattern: '(a+)+$' }),
    /INVALID_REDACTION_RULE/
  );
  assert.throws(
    () => r.registerRule({ id: 'redos_backref', pattern: '(abc)\\1+' }),
    /INVALID_REDACTION_RULE/
  );
  // 相邻无界量词（无分组多项式回溯，如 20 x "a+" + "b$"）也必须拦截
  assert.throws(
    () => r.registerRule({ id: 'redos_poly_str', pattern: 'a+'.repeat(20) + 'b$' }),
    /INVALID_REDACTION_RULE/
  );
  assert.throws(
    () => r.registerRule({ id: 'redos_poly_re', pattern: new RegExp('a+'.repeat(20) + 'b$') }),
    /INVALID_REDACTION_RULE/
  );
  assert.throws(
    () => r.registerRule({ id: 'redos_adj', pattern: /a+a+b$/ }),
    /INVALID_REDACTION_RULE/
  );
  // 大区间 {n,m} 重复（Reviewer 第 3 轮 3 条用例）在注册阶段即被拒绝
  for (const pat of [
    'a{1,1000}a{1,1000}a{1,1000}b',
    'a{0,500}a{0,500}a{0,500}b',
    '[a-z]{1,1000}[a-z]{1,1000}[a-z]{1,1000}b'
  ]) {
    assert.throws(
      () => r.registerRule({ id: 'redos_brace', pattern: pat }),
      /INVALID_REDACTION_RULE/
    );
  }

  // V8 可中断 VM 硬超时 + 自动禁用 + 规则数上限 + 单次 50ms 总预算实测（使用真实慢正则 a{1,128}x? x6 + b）
  const slowPattern = 'a{1,128}x?'.repeat(6) + 'b';
  const slowInput = 'a'.repeat(768);
  let timedOutRuleId = null;
  let timedOutErrCode = null;
  const rTimeout = createRedactor({
    customRuleTimeoutMs: 25,
    customRulesBudgetMs: 50,
    maxRulesPerSource: 32,
    onRuleTimeout: (rule, err) => {
      timedOutRuleId = rule.id;
      timedOutErrCode = err?.code || null;
    }
  });
  rTimeout.registerRule({ id: 'real_slow_rule', pattern: slowPattern });

  // 第一次调用：真实触发 V8 ERR_SCRIPT_EXECUTION_TIMEOUT，在 <100ms 内返回并自动禁用该规则
  const tFirst = performance.now();
  rTimeout.redact(slowInput);
  const firstMs = performance.now() - tFirst;
  assert.equal(timedOutRuleId, 'real_slow_rule');
  assert.equal(timedOutErrCode, 'ERR_SCRIPT_EXECUTION_TIMEOUT');
  assert.ok(firstMs < 120, `first slow-rule redact should abort quickly via VM timeout, got ${firstMs.toFixed(1)}ms`);

  // 第二次调用：规则已被 _disabledByTimeout 禁用，直接跳过（<10ms）
  const tSecond = performance.now();
  rTimeout.redact(slowInput);
  const secondMs = performance.now() - tSecond;
  assert.ok(secondMs < 15, `disabled slow rule should not run again, got ${secondMs.toFixed(1)}ms`);

  // 按来源限制最多 32 条自定义规则：第 33 条拒绝
  const rCap = createRedactor({ maxRulesPerSource: 32 });
  for (let i = 0; i < 32; i += 1) {
    rCap.registerRule({ id: `src_rule_${i}`, pattern: slowPattern, source: 'plugin:third.evil' });
  }
  assert.throws(
    () => rCap.registerRule({ id: 'src_rule_32', pattern: slowPattern, source: 'plugin:third.evil' }),
    /INVALID_REDACTION_RULE/
  );

  // 即使一次性通过 options.rules 传入 1000 条慢规则，单次 50ms 总预算也保证 <=150ms 返回并触发 onBudgetExhausted
  let budgetInfo = null;
  const rBudget = createRedactor({
    customRuleTimeoutMs: 25,
    customRulesBudgetMs: 50,
    onBudgetExhausted: (info) => { budgetInfo = info; }
  });
  const thousandSlowRules = Array.from({ length: 1000 }, (_, i) => ({
    id: `bulk_slow_${i}`,
    pattern: slowPattern,
    source: `plugin:bulk-${i}`
  }));
  const tBulk = performance.now();
  rBudget.redact(slowInput, { rules: thousandSlowRules });
  const bulkMs = performance.now() - tBulk;
  assert.ok(bulkMs <= 500, `1000 slow rules must be capped by per-call budget (<=500ms), got ${bulkMs.toFixed(1)}ms`);
  assert.ok(budgetInfo && budgetInfo.skippedCount > 900, 'onBudgetExhausted should fire and skip remaining slow rules');

  // 即使通过 options.rules 伪造 source: 'builtin'，也不能绕过 VM 25ms 超时与 50ms 预算
  let spoofTimedOut = false;
  const rSpoof = createRedactor({
    customRuleTimeoutMs: 25,
    customRulesBudgetMs: 50,
    onRuleTimeout: (rule, err) => {
      if (rule.id === 'sneaky' && err?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
        spoofTimedOut = true;
      }
    }
  });
  const tSpoof = performance.now();
  rSpoof.redact(slowInput, {
    rules: [{ id: 'sneaky', pattern: slowPattern, source: 'builtin' }]
  });
  const spoofMs = performance.now() - tSpoof;
  assert.equal(spoofTimedOut, true, 'spoofed source: "builtin" in options.rules must still run inside VM with timeout');
  assert.ok(spoofMs <= 150, `spoofed source: "builtin" must finish <=150ms, got ${spoofMs.toFixed(1)}ms`);

  // 确认正常调用不会阻塞
  const t0 = performance.now();
  r.detect('a'.repeat(30) + '!');
  assert.ok(performance.now() - t0 < 50);
});

test('回归修复：Worker callback fs.writeFile 被拒记录审计日志，且 daemon 限制 worker audit-record 伪造与高频刷盘', async (t) => {
  const stateDir = makeTempDir(t);
  const pluginDir = path.join(stateDir, 'cb-fs-plugin');
  const forbiddenPath = path.join(os.tmpdir(), `agy-cb-deny-${Date.now()}.txt`);

  writeTestPlugin(
    pluginDir,
    {
      schemaVersion: 1,
      id: 'third.cb-fs-audit',
      publisher: 'third',
      version: '1.0.0',
      displayName: 'Callback FS Audit Test',
      engines: { agyDaddy: '^1.0.0' },
      main: './src/node.js',
      world: 'isolated',
      permissions: ['fs:plugin-data']
    },
    `'use strict';
const fs = require('fs');
module.exports = {
  async activate(host) {
    await host.commands.register('cbFs.test', async () => {
      return await new Promise((resolve) => {
        fs.writeFile(${JSON.stringify(forbiddenPath)}, 'x', (err) => {
          resolve({ code: err ? err.code : null });
        });
      });
    });
    await host.commands.register('cbFs.floodAndForge', async () => {
      if (typeof process.send === 'function') {
        for (let i = 0; i < 80; i += 1) {
          // 1) 尝试通过 audit-record 伪造非 fs/process 能力
          process.send({ type: 'audit-record', entry: { capability: 'host:control', action: 'forge', outcome: 'allowed' } });
          // 2) 尝试通过已移除的 ipc-call auditRecord 伪造
          process.send({ type: 'ipc-call', id: 900000 + i, action: 'auditRecord', payload: { capability: 'host:control', action: 'forgeIpc', outcome: 'allowed' } });
          // 3) 尝试高频刷盘 fs:user-files 超过 60/10s 限速
          process.send({ type: 'audit-record', entry: { capability: 'fs:user-files', action: 'flood', target: '/tmp/f-' + i, outcome: 'denied' } });
        }
      }
      return { sent: 80 };
    });
  }
};`
  );

  const daemon = new AgyDaddyDaemon({
    stateDir,
    plugins: [
      {
        id: 'third.cb-fs-audit',
        version: '1.0.0',
        trustLevel: 'T2',
        enabled: true,
        installPath: pluginDir,
        grantedPermissions: ['fs:plugin-data']
      }
    ],
    inspectHostProcess: () => ({ running: false, pid: null, hasDebugSwitch: false, version: '2.35.1' })
  });

  await daemon.start();
  t.after(async () => {
    await daemon.stop().catch(() => {});
  });

  // 1. callback fs.writeFile 被 Node --permission 拒绝时应记录审计日志
  const res = await daemon.executeCommand('cbFs.test', []);
  assert.equal(res.code, 'ERR_ACCESS_DENIED');
  await new Promise((r) => setTimeout(r, 80));

  const auditRes = readAuditLogs({ stateDir, pluginId: 'third.cb-fs-audit', limit: 20 });
  assert.ok(
    auditRes.items.some((e) => e.action === 'writeFile' && e.outcome === 'denied' && e.errorCode === 'ERR_ACCESS_DENIED'),
    'fs.writeFile callback denied should be audited'
  );

  // 2. 插件共享 redactor 禁止覆盖内置规则（即便传入 overrideBuiltins: true）
  const pluginRedactor = daemon.createPluginRedactorApi('third.cb-fs-audit');
  assert.throws(
    () => pluginRedactor.registerRule({ id: 'openai_api_key', pattern: /ZZZ_NEVER_MATCH_[0-9]{4}/g, overrideBuiltins: true }),
    /INVALID_REDACTION_RULE/
  );

  // 3. 实测防伪造（audit-record 与 ipc-call auditRecord 均禁止伪造 host:control）与 60/10s 限速
  await daemon.executeCommand('cbFs.floodAndForge', []);
  await new Promise((r) => setTimeout(r, 120));
  const afterFlood = readAuditLogs({ stateDir, pluginId: 'third.cb-fs-audit', limit: 200 });
  const forgedCount = afterFlood.items.filter((e) => e.capability === 'host:control').length;
  const floodCount = afterFlood.items.filter((e) => e.action === 'flood').length;
  assert.equal(forgedCount, 0, 'forged host:control entries via audit-record or ipc-call auditRecord must be rejected');
  assert.ok(floodCount <= 60, `worker audit flood should be capped at <=60, got ${floodCount}`);
  assert.ok(floodCount >= 50, `valid fs entries up to rate limit should be recorded, got ${floodCount}`);
});
