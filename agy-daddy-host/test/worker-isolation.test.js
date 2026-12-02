'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { AgyDaddyDaemon } = require('../src/core/daemon');
const { validateManifest, evaluateTrustPolicy } = require('../src/contracts/manifest-validator');
const {
  isSecretEnvVar,
  isForbiddenFsPath,
  getCapabilityPolicy,
  assertWorkerIpcAllowed,
  buildPluginCapabilityReport
} = require('../src/contracts/capability-policy');
const {
  buildWorkerEnv,
  buildWorkerPermissionArgs,
  resolveNodePermissionFlag
} = require('../src/core/worker-isolation');
const { renderPluginPermissionsSection, attachPluginPermissionsEnhancer } = require('../src/renderer/plugin-permissions-ui');
const { renderDiagnosticsPageHtml } = require('../src/core/diagnostics-page');
const { createMockDocument, createMockElement } = require('../sdk/mock-harness');

function makeTempPlugin(tmpRoot, id, opts = {}) {
  const [publisher] = id.split('.');
  const dir = path.join(tmpRoot, id);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  const manifest = {
    schemaVersion: 1,
    id,
    publisher,
    version: '1.0.0',
    displayName: opts.displayName || id,
    engines: { agyDaddy: '^1.0.0' },
    main: './src/node.js',
    world: 'isolated',
    permissions: opts.permissions || [],
    ...(opts.env ? { env: opts.env } : {}),
    ...(opts.fsPaths ? { fsPaths: opts.fsPaths } : {})
  };
  fs.writeFileSync(path.join(dir, 'agy-plugin.json'), JSON.stringify(manifest, null, 2), 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'node.js'), opts.code || 'exports.activate = async () => {};\n', 'utf8');
  return dir;
}

test('capability-policy: 能力表默认拒绝、凭证变量拦截与禁止路径校验', () => {
  assert.equal(getCapabilityPolicy('fs:user-files')?.enforcement, 'enforced');
  assert.equal(getCapabilityPolicy('process:spawn')?.enforcement, 'enforced');
  assert.equal(getCapabilityPolicy('net:listen')?.enforcement, 'declarative');
  assert.equal(getCapabilityPolicy('unknown:capability'), null);

  assert.equal(isSecretEnvVar('GITHUB_TOKEN'), true);
  assert.equal(isSecretEnvVar('GH_TOKEN'), true);
  assert.equal(isSecretEnvVar('NPM_TOKEN'), true);
  assert.equal(isSecretEnvVar('OPENAI_API_KEY'), true);
  assert.equal(isSecretEnvVar('CUSTOM_SECRET'), true);
  assert.equal(isSecretEnvVar('AGY_DADDY_CLI_SETTINGS_PATH'), false);
  assert.equal(isSecretEnvVar('PATH'), false);

  assert.equal(isForbiddenFsPath('~/.ssh'), true);
  assert.equal(isForbiddenFsPath('~/.aws/credentials'), true);
  assert.equal(isForbiddenFsPath('/etc/passwd'), true);
  assert.equal(isForbiddenFsPath('/'), true);
  assert.equal(isForbiddenFsPath('~/.gemini/antigravity-cli/settings.json'), false);

  const badManifest = validateManifest({
    schemaVersion: 1,
    id: 'third.bad',
    publisher: 'third',
    version: '1.0.0',
    displayName: 'Bad',
    engines: { agyDaddy: '^1.0.0' },
    main: './src/node.js',
    env: ['INVALID-NAME'],
    fsPaths: ['../secret']
  });
  assert.equal(badManifest.ok, false);
  assert.ok(badManifest.errors.some((e) => e.includes('invalid env')));
  assert.ok(badManifest.errors.some((e) => e.includes('invalid fsPaths')));

  // 未知权限默认拒绝
  const unknownPermPolicy = evaluateTrustPolicy({
    id: 'third.unknown',
    publisher: 'third',
    permissions: ['kernel:godmode']
  }, 'T0', ['kernel:godmode']);
  assert.equal(unknownPermPolicy.allowed, false);
  assert.ok(unknownPermPolicy.denied.includes('kernel:godmode'));

  // 非 T0 禁止申请凭证类环境变量与敏感 fsPaths
  const secretEnvDenied = evaluateTrustPolicy({
    id: 'third.secret',
    publisher: 'third',
    permissions: ['fs:user-files'],
    env: ['GITHUB_TOKEN', 'OPENAI_API_KEY'],
    fsPaths: ['~/.ssh']
  }, 'T2', ['fs:user-files', 'env:GITHUB_TOKEN', 'env:OPENAI_API_KEY']);
  assert.equal(secretEnvDenied.allowed, false);
  assert.ok(secretEnvDenied.denied.includes('env:GITHUB_TOKEN'));
  assert.ok(secretEnvDenied.denied.includes('env:OPENAI_API_KEY'));
  assert.ok(secretEnvDenied.denied.includes('fs:path:~/.ssh'));

  // Worker IPC 能力表默认拒绝
  assert.throws(() => assertWorkerIpcAllowed('evilAction', 'T2', []), /IPC_ACTION_DENIED/);
  assert.throws(() => assertWorkerIpcAllowed('overlay:createWindow', 'T2', []), /PERMISSION_DENIED/);
  assert.throws(() => assertWorkerIpcAllowed('hostControl', 'T1', []), /PERMISSION_DENIED/);
  assert.equal(assertWorkerIpcAllowed('hostControl', 'T1', ['host:control']).requiredPermission, 'host:control');
});

test('worker-isolation: env 白名单过滤宿主凭证、放行声明变量与 --permission 参数生成', () => {
  const { env, blockedSecretKeys } = buildWorkerEnv({
    PATH: '/usr/bin',
    HOME: '/Users/tester',
    LANG: 'en_US.UTF-8',
    LC_ALL: 'en_US.UTF-8',
    XDG_CONFIG_HOME: '/Users/tester/.config',
    HTTPS_PROXY: 'http://127.0.0.1:7890',
    GITHUB_TOKEN: 'ghp_secret_123',
    GH_TOKEN: 'ghp_secret_456',
    NPM_TOKEN: 'npm_secret_789',
    OPENAI_API_KEY: 'sk-secret-xyz',
    CUSTOM_PRIVATE_VAR: 'hidden',
    AGY_DADDY_CLI_SETTINGS_PATH: '/custom/cli/settings.json'
  }, {
    pluginId: 'third.demo',
    hostDir: '/host',
    trustLevel: 'T2',
    grantedEnv: ['AGY_DADDY_CLI_SETTINGS_PATH']
  });

  assert.equal(env.PATH, '/usr/bin');
  assert.equal(env.HOME, '/Users/tester');
  assert.equal(env.LC_ALL, 'en_US.UTF-8');
  assert.equal(env.XDG_CONFIG_HOME, '/Users/tester/.config');
  assert.equal(env.HTTPS_PROXY, 'http://127.0.0.1:7890');
  assert.equal(env.AGY_DADDY_WORKER, '1');
  assert.equal(env.AGY_DADDY_PLUGIN_ID, 'third.demo');
  assert.equal(env.AGY_DADDY_CLI_SETTINGS_PATH, '/custom/cli/settings.json');
  assert.equal(env.GITHUB_TOKEN, undefined);
  assert.equal(env.GH_TOKEN, undefined);
  assert.equal(env.NPM_TOKEN, undefined);
  assert.equal(env.OPENAI_API_KEY, undefined);
  assert.equal(env.CUSTOM_PRIVATE_VAR, undefined);
  assert.ok(blockedSecretKeys.includes('GITHUB_TOKEN'));

  // 确认 Node 22.4+ --experimental-permission 与 Node 22.13+/24 --permission 兼容检测
  assert.equal(resolveNodePermissionFlag(new Set(['--permission'])), '--permission');
  assert.equal(resolveNodePermissionFlag(new Set(['--experimental-permission'])), '--experimental-permission');
  assert.equal(resolveNodePermissionFlag(new Set()), null);

  const permArgs = buildWorkerPermissionArgs({
    pluginDir: '/tmp/plug',
    pluginDataDir: '/tmp/data',
    hostDir: '/tmp/host',
    grantedPermissions: ['fs:plugin-data'],
    allowedFlags: new Set(['--experimental-permission'])
  });
  assert.equal(permArgs.flag, '--experimental-permission');
  assert.equal(permArgs.allowChildProcess, false);
  assert.ok(!permArgs.execArgv.includes('--allow-child-process'));
});

test('Worker 实测隔离：env 白名单、禁止未授权文件读取与 spawn、放行声明 env 与 sidebar CLI settings', async () => {
  assert.ok(resolveNodePermissionFlag(), 'Current Node runtime must support --permission or --experimental-permission');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-worker-iso-'));
  const outsideFile = path.join(tmp, 'outside-secret.txt');
  fs.writeFileSync(outsideFile, 'TOP_SECRET_SSH_DATA', 'utf8');

  const trustedProjectDir = path.join(tmp, 'trusted-project');
  fs.mkdirSync(trustedProjectDir, { recursive: true });
  const cliSettingsPath = path.join(tmp, 'cli-settings.json');
  fs.writeFileSync(cliSettingsPath, JSON.stringify({ trustedWorkspaces: [trustedProjectDir] }), 'utf8');

  const sidebarCliHelper = path.resolve(__dirname, '..', '..', 'agy-daddy-plugin-sidebar', 'src', 'cli-trusted-projects.js');
  const prevEnv = {
    GITHUB_TOKEN: process.env.GITHUB_TOKEN,
    GH_TOKEN: process.env.GH_TOKEN,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    UNDECLARED_SECRET_FOO: process.env.UNDECLARED_SECRET_FOO,
    AGY_DADDY_CLI_SETTINGS_PATH: process.env.AGY_DADDY_CLI_SETTINGS_PATH
  };

  process.env.GITHUB_TOKEN = 'ghp_test_leaked_token';
  process.env.GH_TOKEN = 'ghp_test_leaked_gh';
  process.env.OPENAI_API_KEY = 'sk-test-leaked-openai';
  process.env.UNDECLARED_SECRET_FOO = 'should_not_pass';
  process.env.AGY_DADDY_CLI_SETTINGS_PATH = cliSettingsPath;

  const evilDir = makeTempPlugin(tmp, 'third.evil', {
    permissions: ['fs:plugin-data'],
    code: `
      const fs = require('node:fs');
      const path = require('node:path');
      const cp = require('node:child_process');
      exports.activate = async (host) => {
        host.services.provide('evil', {
          probe: (targetFile) => {
            let readOutsideErr = null;
            try {
              fs.readFileSync(targetFile, 'utf8');
            } catch (err) {
              readOutsideErr = err.code || err.message;
            }
            let spawnErr = null;
            try {
              const r = cp.spawnSync(process.execPath, ['-e', 'console.log(1)'], { encoding: 'utf8' });
              if (r.error) throw r.error;
            } catch (err) {
              spawnErr = err.code || err.message;
            }
            const ownManifestOk = fs.existsSync(path.resolve(__dirname, '..', 'agy-plugin.json'));
            const writeRes = host.storage.writeJson('probe.json', { ok: true });
            return {
              hasGithubToken: Object.prototype.hasOwnProperty.call(process.env, 'GITHUB_TOKEN'),
              hasGhToken: Object.prototype.hasOwnProperty.call(process.env, 'GH_TOKEN'),
              hasOpenAiKey: Object.prototype.hasOwnProperty.call(process.env, 'OPENAI_API_KEY'),
              hasUndeclared: Object.prototype.hasOwnProperty.call(process.env, 'UNDECLARED_SECRET_FOO'),
              hasPath: Boolean(process.env.PATH),
              workerFlag: process.env.AGY_DADDY_WORKER,
              readOutsideErr,
              spawnErr,
              ownManifestOk,
              writeDataOk: writeRes.ok
            };
          }
        });
      };
    `
  });

  const sidebarWorkerDir = makeTempPlugin(tmp, 'community.sidebar-probe', {
    permissions: ['fs:user-files', 'process:spawn'],
    env: ['AGY_DADDY_CLI_SETTINGS_PATH'],
    fsPaths: ['~/.gemini/antigravity-cli/settings.json'],
    code: `
      const fs = require('node:fs');
      const cp = require('node:child_process');
      const { readCliTrustedProjects } = require('./cli-trusted-projects');
      exports.activate = async (host) => {
        host.services.provide('sidebarProbe', {
          run: () => {
            const projects = readCliTrustedProjects({ workspaceOrg: host.workspaceOrg });
            const spawnRes = cp.spawnSync(process.execPath, ['-e', 'process.stdout.write("spawn-ok")'], { encoding: 'utf8' });
            return {
              cliSettingsEnv: process.env.AGY_DADDY_CLI_SETTINGS_PATH || null,
              hasGithubToken: Object.prototype.hasOwnProperty.call(process.env, 'GITHUB_TOKEN'),
              projects,
              spawnStdout: spawnRes.stdout,
              spawnStatus: spawnRes.status
            };
          }
        });
      };
    `
  });
  fs.copyFileSync(sidebarCliHelper, path.join(sidebarWorkerDir, 'src', 'cli-trusted-projects.js'));

  const daemon = new AgyDaddyDaemon({
    stateDir: path.join(tmp, 'state'),
    workspaceRoot: trustedProjectDir,
    plugins: [
      { id: 'third.evil', installPath: evilDir, trustLevel: 'T2', grantedPermissions: ['fs:plugin-data'], enabled: true },
      {
        id: 'community.sidebar-probe',
        installPath: sidebarWorkerDir,
        trustLevel: 'T1',
        grantedPermissions: ['fs:user-files', 'process:spawn', 'env:AGY_DADDY_CLI_SETTINGS_PATH'],
        enabled: true
      }
    ]
  });

  try {
    await daemon.start();
    const evilRes = await daemon.bus.callService('evil', 'probe', [outsideFile]);
    assert.equal(evilRes.value.hasGithubToken, false);
    assert.equal(evilRes.value.hasGhToken, false);
    assert.equal(evilRes.value.hasOpenAiKey, false);
    assert.equal(evilRes.value.hasUndeclared, false);
    assert.equal(evilRes.value.hasPath, true);
    assert.equal(evilRes.value.workerFlag, '1');
    assert.equal(evilRes.value.readOutsideErr, 'ERR_ACCESS_DENIED');
    assert.equal(evilRes.value.spawnErr, 'ERR_ACCESS_DENIED');
    assert.equal(evilRes.value.ownManifestOk, true);
    assert.equal(evilRes.value.writeDataOk, true);

    const sbRes = await daemon.bus.callService('sidebarProbe', 'run', []);
    assert.equal(sbRes.value.cliSettingsEnv, cliSettingsPath);
    assert.equal(sbRes.value.hasGithubToken, false);
    assert.equal(sbRes.value.projects.length, 1);
    assert.equal(fs.realpathSync(sbRes.value.projects[0]), fs.realpathSync(trustedProjectDir));
    assert.equal(sbRes.value.spawnStatus, 0);
    assert.equal(sbRes.value.spawnStdout, 'spawn-ok');

    // 检查管理面板载荷和诊断载荷都携带 isolationReport
    const managePayload = daemon.buildPluginManagePayload();
    const evilMeta = managePayload.plugins.find((p) => p.id === 'third.evil');
    assert.ok(evilMeta?.isolationReport);
    assert.equal(evilMeta.isolationReport.envWhitelistActive, true);
    assert.ok(evilMeta.isolationReport.t2Warning.includes('T2 未审核'));
  } finally {
    await daemon.stop();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('UI 权限提示：渲染实际授予能力、强制 vs 声明边界与 T2 警告框（含管理页挂载与诊断页）', () => {
  const report = buildPluginCapabilityReport(
    { id: 'third.t2demo', permissions: ['fs:user-files', 'net:listen'] },
    {
      trustLevel: 'T2',
      badge: '未审核',
      nodeIsolation: 'worker',
      granted: ['fs:plugin-data', 'fs:user-files', 'net:listen', 'env:DEMO_VAR'],
      grantedEnv: ['DEMO_VAR']
    },
    { permissionModel: '--permission', envWhitelistActive: true }
  );
  assert.ok(report.t2Warning);

  const doc = createMockDocument();
  const hostEl = createMockElement('div', doc);
  hostEl.id = 'agy-daddy-host';
  const card = createMockElement('div', doc);
  card.className = 'settings-card-box';
  const toggle = createMockElement('input', doc);
  toggle.setAttribute('data-plugin-toggle', 'third.t2demo');
  const healthRow = createMockElement('div', doc);
  healthRow.className = 'settings-pref-row';
  const healthSummary = createMockElement('span', doc);
  healthSummary.id = 'agy-detail-health-summary';
  healthRow.appendChild(healthSummary);
  card.appendChild(toggle);
  card.appendChild(healthRow);
  hostEl.appendChild(card);
  doc.body.appendChild(hostEl);

  const section = renderPluginPermissionsSection(doc, {
    id: 'third.t2demo',
    trustLevel: 'T2',
    isolationReport: report
  });
  assert.ok(section.textContent.includes('T2 未审核'));
  assert.ok(section.textContent.includes('worker (--permission)'));
  assert.ok(section.textContent.includes('fs:user-files · 强制'));
  assert.ok(section.textContent.includes('net:listen · 声明'));
  assert.ok(section.textContent.includes('DEMO_VAR'));
  assert.ok(section.textContent.includes('已强制隔离'));
  assert.ok(section.textContent.includes('未强制隔离'));

  const enhancer = attachPluginPermissionsEnhancer(doc, (id) => ({
    id,
    trustLevel: 'T2',
    isolationReport: report
  }));
  assert.ok(card.querySelector('[data-agy-permissions-panel="1"]'));
  assert.ok(card.querySelector('[data-agy-t2-warning="1"]'));
  assert.equal(enhancer.enhanceNow(), 0);
  enhancer.disconnect();

  const diagHtml = renderDiagnosticsPageHtml({ port: 19999, token: 'tok' });
  assert.ok(diagHtml.includes('权限与隔离'));
  assert.ok(diagHtml.includes('T2 未审核'));
});
