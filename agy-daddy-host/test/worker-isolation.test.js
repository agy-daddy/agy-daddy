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
  isDangerousRuntimeEnvVar,
  isDisallowedWorkerEnvVar,
  isForbiddenFsPath,
  getCapabilityPolicy,
  assertWorkerIpcAllowed,
  assertHostCommandAllowed,
  buildPluginCapabilityReport
} = require('../src/contracts/capability-policy');
const {
  buildWorkerEnv,
  buildWorkerPermissionArgs,
  resolveNodePermissionFlag,
  supportsNodeAllowNetFlag,
  safeRealpath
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

  // 确认 Node 22.4+ --experimental-permission 与 Node 22.13+/24/26 --permission / --allow-net 兼容检测
  assert.equal(resolveNodePermissionFlag(new Set(['--permission'])), '--permission');
  assert.equal(resolveNodePermissionFlag(new Set(['--experimental-permission'])), '--experimental-permission');
  assert.equal(resolveNodePermissionFlag(new Set()), null);
  assert.equal(supportsNodeAllowNetFlag(new Set(['--permission', '--allow-net'])), true);
  assert.equal(supportsNodeAllowNetFlag(new Set(['--permission'])), false);

  const permArgs = buildWorkerPermissionArgs({
    pluginDir: '/tmp/plug',
    pluginDataDir: '/tmp/data',
    hostDir: '/tmp/host',
    grantedPermissions: ['fs:plugin-data'],
    allowedFlags: new Set(['--experimental-permission'])
  });
  assert.equal(permArgs.flag, '--experimental-permission');
  assert.equal(permArgs.allowChildProcess, false);
  assert.equal(permArgs.allowNet, false);
  assert.ok(!permArgs.execArgv.includes('--allow-child-process'));
  assert.ok(!permArgs.execArgv.includes('--allow-net'));

  // Node 26+ 支持 --allow-net 时：仅当显式授予 net:listen 或 net:outbound:* 时附加 --allow-net，未授权则继续封网
  const noNetV26 = buildWorkerPermissionArgs({
    pluginDir: '/tmp/plug',
    pluginDataDir: '/tmp/data',
    hostDir: '/tmp/host',
    grantedPermissions: ['fs:plugin-data'],
    allowedFlags: new Set(['--permission', '--allow-net'])
  });
  assert.equal(noNetV26.allowNet, false);
  assert.ok(!noNetV26.execArgv.includes('--allow-net'));

  const listenNetV26 = buildWorkerPermissionArgs({
    pluginDir: '/tmp/plug',
    pluginDataDir: '/tmp/data',
    hostDir: '/tmp/host',
    grantedPermissions: ['fs:plugin-data', 'net:listen'],
    allowedFlags: new Set(['--permission', '--allow-net'])
  });
  assert.equal(listenNetV26.allowNet, true);
  assert.ok(listenNetV26.execArgv.includes('--allow-net'));

  const outboundNetV26 = buildWorkerPermissionArgs({
    pluginDir: '/tmp/plug',
    pluginDataDir: '/tmp/data',
    hostDir: '/tmp/host',
    grantedPermissions: ['fs:plugin-data', 'net:outbound:127.0.0.1'],
    allowedFlags: new Set(['--permission', '--allow-net'])
  });
  assert.equal(outboundNetV26.allowNet, true);
  assert.ok(outboundNetV26.execArgv.includes('--allow-net'));

  // Node 22/24 不支持 --allow-net 时不得附加未知参数
  const outboundNetV24 = buildWorkerPermissionArgs({
    pluginDir: '/tmp/plug',
    pluginDataDir: '/tmp/data',
    hostDir: '/tmp/host',
    grantedPermissions: ['fs:plugin-data', 'net:outbound:127.0.0.1'],
    allowedFlags: new Set(['--permission'])
  });
  assert.equal(outboundNetV24.allowNet, true);
  assert.ok(!outboundNetV24.execArgv.includes('--allow-net'));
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
            const hasNetPermission = typeof process.permission?.has === 'function'
              ? process.permission.has('net')
              : null;
            return {
              hasGithubToken: Object.prototype.hasOwnProperty.call(process.env, 'GITHUB_TOKEN'),
              hasGhToken: Object.prototype.hasOwnProperty.call(process.env, 'GH_TOKEN'),
              hasOpenAiKey: Object.prototype.hasOwnProperty.call(process.env, 'OPENAI_API_KEY'),
              hasUndeclared: Object.prototype.hasOwnProperty.call(process.env, 'UNDECLARED_SECRET_FOO'),
              hasPath: Boolean(process.env.PATH),
              workerFlag: process.env.AGY_DADDY_WORKER,
              readOutsideErr,
              spawnErr,
              hasNetPermission,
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
    if (supportsNodeAllowNetFlag()) {
      assert.equal(evilRes.value.hasNetPermission, false);
    }
    assert.equal(evilRes.value.ownManifestOk, true);
    assert.equal(evilRes.value.writeDataOk, true);

    const sbRes = await daemon.bus.callService('sidebarProbe', 'run', []);
    assert.equal(sbRes.value.cliSettingsEnv, cliSettingsPath);
    assert.equal(sbRes.value.hasGithubToken, false);
    assert.equal(sbRes.value.projects.length, 1);
    const actualProj = safeRealpath(sbRes.value.projects[0]);
    const expectedProj = safeRealpath(trustedProjectDir);
    assert.equal(
      process.platform === 'win32' ? actualProj.toLowerCase() : actualProj,
      process.platform === 'win32' ? expectedProj.toLowerCase() : expectedProj
    );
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
  assert.ok(section.textContent.includes('独立隔离进程（权限隔离已启用）'));
  assert.ok(section.textContent.includes('读取工作区文件 · 已启用'));
  assert.ok(section.textContent.includes('监听本地网络端口 · 仅声明'));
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

  // 验证真实 Antigravity 原生设置页容器（#agy-native-settings-mount.shadowRoot）同样自动挂载
  const nativeMount = createMockElement('div', doc);
  nativeMount.id = 'agy-native-settings-mount';
  const nativeShadow = createMockElement('div', doc);
  nativeMount.shadowRoot = nativeShadow;
  const nativeCard = createMockElement('div', doc);
  nativeCard.className = 'settings-card-box';
  const nativeToggle = createMockElement('input', doc);
  nativeToggle.setAttribute('data-plugin-toggle', 'third.t2demo');
  const nativeHealth = createMockElement('span', doc);
  nativeHealth.id = 'agy-detail-health-summary';
  const nativeHealthRow = createMockElement('div', doc);
  nativeHealthRow.appendChild(nativeHealth);
  nativeCard.appendChild(nativeToggle);
  nativeCard.appendChild(nativeHealthRow);
  nativeShadow.appendChild(nativeCard);
  doc.body.appendChild(nativeMount);
  const nativeEnhancer = attachPluginPermissionsEnhancer(doc, (id) => ({
    id,
    trustLevel: 'T2',
    isolationReport: report
  }));
  assert.ok(nativeCard.querySelector('[data-agy-permissions-panel="1"]'));
  nativeEnhancer.disconnect();

  const diagHtml = renderDiagnosticsPageHtml({ port: 19999, token: 'tok' });
  assert.ok(diagHtml.includes('权限与隔离'));
  assert.ok(diagHtml.includes('T2 未审核'));
  assert.ok(diagHtml.includes('仅网络请求校验'));
  assert.ok(diagHtml.includes('未启动'));
});

test('Regression #1: 默认写权限仅限插件数据目录、收窄 hostDir、拒绝通配符/Windows/软链越权路径', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-iso-path-'));
  try {
    const homeDir = path.join(tmp, 'home');
    const sshDir = path.join(homeDir, '.ssh');
    const workspaceDir = path.join(tmp, 'workspace');
    const hostDir = path.join(tmp, 'host');
    const pluginDir = path.join(tmp, 'plugin');
    const pluginDataDir = path.join(tmp, 'state', 'plugins', 'third.demo');
    const exportDir = path.join(tmp, 'export');
    fs.mkdirSync(sshDir, { recursive: true });
    fs.mkdirSync(workspaceDir, { recursive: true });
    fs.mkdirSync(path.join(hostDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(hostDir, 'package.json'), '{"name":"host"}', 'utf8');
    fs.mkdirSync(pluginDir, { recursive: true });
    fs.mkdirSync(exportDir, { recursive: true });

    const symlinkToSsh = path.join(tmp, 'alias-ssh');
    let symlinkCreated = false;
    try {
      fs.symlinkSync(sshDir, symlinkToSsh, 'dir');
      symlinkCreated = true;
    } catch {}

    // 禁止通配符、Windows 敏感路径、UNC/设备路径与 home 根
    assert.equal(isForbiddenFsPath('/tmp/*'), true);
    assert.equal(isForbiddenFsPath('C:\\Windows\\System32'), true);
    assert.equal(isForbiddenFsPath('\\\\?\\C:\\Users'), true);
    assert.equal(isForbiddenFsPath(homeDir, { homeDir }), true);
    assert.equal(isForbiddenFsPath(path.dirname(homeDir), { homeDir }), true);

    const permArgs = buildWorkerPermissionArgs({
      pluginDir,
      pluginDataDir,
      hostDir,
      grantedPermissions: ['fs:plugin-data', 'fs:user-files'],
      grantedFsPaths: symlinkCreated ? [symlinkToSsh, '/tmp/wild*'] : ['/tmp/wild*'],
      grantedEnv: ['AGY_DADDY_EXPORT_DIR'],
      workspaceRoots: [workspaceDir],
      sourceEnv: { AGY_DADDY_EXPORT_DIR: exportDir, PATH: '' },
      homeDir,
      allowedFlags: new Set(['--permission'])
    });

    // 写权限默认仅限 pluginDataDir，不包含 .agy-daddy、workspaceDir 或 exportDir
    assert.equal(permArgs.fsWritePaths.includes(path.resolve(pluginDataDir)), true);
    assert.equal(permArgs.fsWritePaths.some((p) => p.includes('.agy-daddy')), false);
    assert.equal(permArgs.fsWritePaths.includes(path.resolve(workspaceDir)), false);
    assert.equal(permArgs.fsWritePaths.includes(path.resolve(exportDir)), false);

    // hostDir 仅开放 src 与 package.json，不开放整包根目录
    assert.equal(permArgs.fsReadPaths.includes(path.resolve(hostDir)), false);
    assert.equal(permArgs.fsReadPaths.includes(path.resolve(hostDir, 'src')), true);
    assert.equal(permArgs.fsReadPaths.includes(path.resolve(hostDir, 'package.json')), true);

    // 软链指向 .ssh 与通配符路径不得进入授权集
    if (symlinkCreated) {
      assert.equal(permArgs.fsReadPaths.includes(path.resolve(symlinkToSsh)), false);
      assert.equal(permArgs.fsReadPaths.includes(safeRealpath(sshDir)), false);
    }
    assert.equal(permArgs.fsReadPaths.some((p) => p.includes('*')), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Regression #2: 不支持权限模型时拒绝启动非 T0 worker，UI 报告如实反映 pending/unsupported/net:outbound', async () => {
  const pendingReport = buildPluginCapabilityReport(
    { id: 'third.pending', permissions: ['fs:user-files', 'net:outbound:api.example.com', 'net:listen'] },
    { trustLevel: 'T2', nodeIsolation: 'worker', granted: ['fs:plugin-data', 'fs:user-files', 'net:outbound:api.example.com', 'net:listen'] },
    null
  );
  assert.equal(pendingReport.permissionModel, 'pending');
  assert.equal(pendingReport.envWhitelistActive, false);
  assert.equal(pendingReport.grantedCapabilities.find((c) => c.permission === 'fs:user-files').enforced, false);
  assert.equal(pendingReport.grantedCapabilities.find((c) => c.permission === 'fs:user-files').enforcementLabel, '未启动');
  assert.equal(pendingReport.grantedCapabilities.find((c) => c.permission === 'net:outbound:api.example.com').enforcementLabel, '仅 fetch 校验');
  assert.equal(pendingReport.t2Warning.includes('已启用进程级隔离'), false);

  const unsupportedReport = buildPluginCapabilityReport(
    { id: 'third.unsup', permissions: ['fs:user-files', 'process:spawn'] },
    { trustLevel: 'T2', nodeIsolation: 'worker', granted: ['fs:plugin-data', 'fs:user-files', 'process:spawn'] },
    { permissionModel: 'unsupported', envWhitelistActive: false }
  );
  assert.equal(unsupportedReport.grantedCapabilities.find((c) => c.permission === 'fs:user-files').enforcementLabel, '未启用');
  assert.equal(unsupportedReport.grantedCapabilities.find((c) => c.permission === 'process:spawn').enforced, false);
  assert.equal(unsupportedReport.t2Warning.includes('已拒绝启动'), true);

  const doc = createMockDocument();
  const pendingSection = renderPluginPermissionsSection(doc, { id: 'third.pending', trustLevel: 'T2', isolationReport: pendingReport });
  assert.ok(pendingSection.textContent.includes('独立隔离进程（未启动）'));
  assert.ok(pendingSection.textContent.includes('环境变量白名单：未启动'));
  assert.ok(pendingSection.textContent.includes('访问外网（api.example.com） · 仅网络请求校验'));

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-iso-unsup-'));
  try {
    const dir = makeTempPlugin(tmp, 'third.noperm', { permissions: ['fs:plugin-data'] });
    const daemon = new AgyDaddyDaemon({
      stateDir: path.join(tmp, 'state'),
      allowedNodeEnvironmentFlags: new Set(),
      plugins: [{ id: 'third.noperm', installPath: dir, trustLevel: 'T2', grantedPermissions: ['fs:plugin-data'], enabled: true }]
    });
    await daemon.start();
    try {
      const active = daemon.activePlugins.get('third.noperm');
      assert.equal(active, undefined);
      const diag = daemon.pluginErrors.get('third.noperm');
      assert.ok(diag);
      assert.ok(String(diag.message || '').includes('PERMISSION_MODEL_UNSUPPORTED'));
    } finally {
      await daemon.stop().catch(() => {});
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Regression #3: 宿主命令保留调用方身份并校验 host:control，普通跨插件命令仍可用', async () => {
  assert.throws(() => assertHostCommandAllowed('host.focusWindow', [], 'third.nohost'), /PERMISSION_DENIED/);
  assert.equal(assertHostCommandAllowed('host.focusWindow', ['host:control'], 'third.withhost'), 'host:control');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-iso-ipc-'));
  try {
    const callerDeniedDir = makeTempPlugin(tmp, 'third.cmd-denied', {
      permissions: ['fs:plugin-data'],
      code: `
        exports.activate = async (host) => {
          host.services.provide('cmdDenied', {
            callHost: async () => {
              try {
                await host.commands.execute('host.focusWindow', []);
                return { ok: true };
              } catch (err) {
                return { ok: false, error: err.message, code: err.code || null };
              }
            },
            callPeer: async () => host.commands.execute('peer.ping', ['hello'])
          });
        };
      `
    });
    const callerAllowedDir = makeTempPlugin(tmp, 'third.cmd-allowed', {
      permissions: ['fs:plugin-data', 'host:control'],
      code: `
        exports.activate = async (host) => {
          host.services.provide('cmdAllowed', {
            callHost: async () => host.commands.execute('host.focusWindow', [])
          });
        };
      `
    });
    const peerDir = makeTempPlugin(tmp, 'third.peer', {
      permissions: ['fs:plugin-data'],
      code: `
        exports.activate = async (host) => {
          host.commands.register('peer.ping', (msg) => ({ pong: msg }));
        };
      `
    });

    const daemon = new AgyDaddyDaemon({
      stateDir: path.join(tmp, 'state'),
      plugins: [
        { id: 'third.peer', installPath: peerDir, trustLevel: 'T2', grantedPermissions: ['fs:plugin-data'], enabled: true },
        { id: 'third.cmd-denied', installPath: callerDeniedDir, trustLevel: 'T2', grantedPermissions: ['fs:plugin-data'], enabled: true },
        { id: 'third.cmd-allowed', installPath: callerAllowedDir, trustLevel: 'T2', grantedPermissions: ['fs:plugin-data', 'host:control'], enabled: true }
      ]
    });
    daemon.focusAntigravityWindow = async () => ({ ok: true, focused: true });
    await daemon.start();
    try {
      const deniedRes = await daemon.bus.callService('cmdDenied', 'callHost', []);
      assert.equal(deniedRes.value.ok, false);
      assert.ok(String(deniedRes.value.error).includes('PERMISSION_DENIED'));

      const peerRes = await daemon.bus.callService('cmdDenied', 'callPeer', []);
      assert.deepEqual(peerRes.value, { pong: 'hello' });

      const allowedRes = await daemon.bus.callService('cmdAllowed', 'callHost', []);
      assert.deepEqual(allowedRes.value, { ok: true, focused: true });
    } finally {
      await daemon.stop().catch(() => {});
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Regression #4 & #5: 剥离代理 URL 凭证、拦截危险运行时变量，过滤不存在的 PATH 目录使 remote T1 worker 正常启动', async () => {
  assert.equal(isDangerousRuntimeEnvVar('NODE_OPTIONS'), true);
  assert.equal(isDangerousRuntimeEnvVar('LD_PRELOAD'), true);
  assert.equal(isDangerousRuntimeEnvVar('DYLD_INSERT_LIBRARIES'), true);
  assert.equal(isDangerousRuntimeEnvVar('ELECTRON_RUN_AS_NODE'), true);
  assert.equal(isDangerousRuntimeEnvVar('NODE_ENV'), false);
  assert.equal(isDisallowedWorkerEnvVar('NODE_OPTIONS'), true);

  const policy = evaluateTrustPolicy(
    { id: 'third.badenv', publisher: 'third', env: ['NODE_OPTIONS', 'LD_PRELOAD'] },
    'T2',
    ['env:NODE_OPTIONS', 'env:LD_PRELOAD']
  );
  assert.equal(policy.allowed, false);
  assert.ok(policy.denied.includes('env:NODE_OPTIONS'));
  assert.ok(policy.denied.includes('env:LD_PRELOAD'));

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-iso-envpath-'));
  const prevPath = process.env.PATH;
  try {
    const existingBin = path.join(tmp, 'bin');
    fs.mkdirSync(existingBin, { recursive: true });
    const missingBin = path.join(tmp, 'does-not-exist-dir');
    const { env } = buildWorkerEnv({
      PATH: [missingBin, existingBin].join(path.delimiter),
      HTTP_PROXY: 'http://alice:s3cr3t@127.0.0.1:7890',
      HTTPS_PROXY: 'https://bob:pw@proxy.local:8443/',
      NODE_OPTIONS: '--require /tmp/evil.js',
      DYLD_INSERT_LIBRARIES: '/tmp/evil.dylib',
      ELECTRON_RUN_AS_NODE: '1'
    }, {
      pluginId: 'third.env',
      trustLevel: 'T2',
      grantedEnv: ['NODE_OPTIONS', 'DYLD_INSERT_LIBRARIES'],
      filterExistingPathDirs: true
    });
    assert.equal(env.HTTP_PROXY, 'http://127.0.0.1:7890');
    assert.equal(env.HTTPS_PROXY, 'https://proxy.local:8443/');
    assert.equal(env.NODE_OPTIONS, undefined);
    assert.equal(env.DYLD_INSERT_LIBRARIES, undefined);
    assert.equal(env.ELECTRON_RUN_AS_NODE, undefined);
    assert.equal(env.PATH, existingBin);

    // 验证 remote 在 PATH 含不存在目录时以 T1 worker 正常启动（不因 cloudflared.js:27 探测报 ERR_ACCESS_DENIED）
    process.env.PATH = [missingBin, prevPath].filter(Boolean).join(path.delimiter);
    const remoteDir = path.resolve(__dirname, '..', '..', 'agy-daddy-plugin-remote');
    const remoteManifest = JSON.parse(fs.readFileSync(path.join(remoteDir, 'agy-plugin.json'), 'utf8'));
    const granted = [
      ...(remoteManifest.permissions || []),
      ...(remoteManifest.env || []).map((k) => `env:${k}`)
    ];
    const daemon = new AgyDaddyDaemon({
      stateDir: path.join(tmp, 'state'),
      plugins: [{ id: remoteManifest.id, installPath: remoteDir, trustLevel: 'T1', grantedPermissions: granted, enabled: true }]
    });
    await daemon.start();
    try {
      assert.ok(
        daemon.activePlugins.has(remoteManifest.id),
        `remote T1 worker should activate without ERR_ACCESS_DENIED: ${JSON.stringify(Array.from(daemon.pluginErrors.entries()))}`
      );
    } finally {
      await daemon.stop().catch(() => {});
    }
  } finally {
    process.env.PATH = prevPath;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Regression #6: worker host.hooks.register 受 host:launch-args 门禁保护，proxy 在 T1 worker 下正常启动并响应 hook', async () => {
  assert.throws(() => assertWorkerIpcAllowed('registerHook', 'T2', []), /PERMISSION_DENIED/);
  assert.equal(assertWorkerIpcAllowed('registerHook', 'T1', ['host:launch-args']).requiredPermission, 'host:launch-args');

  const net = require('node:net');
  const getFreePort = () => new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-iso-proxy-'));
  try {
    const deniedDir = makeTempPlugin(tmp, 'third.hook-denied', {
      permissions: ['fs:plugin-data'],
      code: `
        exports.activate = async (host) => {
          host.services.provide('hookDenied', {
            tryReg: () => {
              try {
                host.hooks.register('hostLaunchArgs', () => []);
                return { ok: true };
              } catch (err) {
                return { ok: false, error: err.message };
              }
            }
          });
        };
      `
    });

    const freePort = await getFreePort();
    const stateDir = path.join(tmp, 'state');
    const proxyDataDir = path.join(stateDir, 'plugins-data', 'agy-daddy.proxy');
    fs.mkdirSync(proxyDataDir, { recursive: true });
    fs.writeFileSync(path.join(proxyDataDir, 'settings.json'), JSON.stringify({ gatewayPort: freePort }), 'utf8');

    const proxyDir = path.resolve(__dirname, '..', '..', 'agy-daddy-plugin-proxy');
    const proxyManifest = JSON.parse(fs.readFileSync(path.join(proxyDir, 'agy-plugin.json'), 'utf8'));
    const daemon = new AgyDaddyDaemon({
      stateDir,
      plugins: [
        { id: 'third.hook-denied', installPath: deniedDir, trustLevel: 'T2', grantedPermissions: ['fs:plugin-data'], enabled: true },
        { id: proxyManifest.id, installPath: proxyDir, trustLevel: 'T1', grantedPermissions: proxyManifest.permissions || [], enabled: true }
      ]
    });
    await daemon.start();
    try {
      const deniedRes = await daemon.bus.callService('hookDenied', 'tryReg', []);
      assert.equal(deniedRes.value.ok, false);
      assert.ok(String(deniedRes.value.error).includes('HOOK_PERMISSION_DENIED'));

      assert.ok(daemon.activePlugins.has(proxyManifest.id), 'proxy T1 worker should activate cleanly');
      const launchArgs = await daemon.bus.runHooks('hostLaunchArgs', {});
      assert.ok(Array.isArray(launchArgs));
      assert.ok(launchArgs.some((entry) => Array.isArray(entry?.result) && entry.result.some((arg) => String(arg).includes(`127.0.0.1:${freePort}`))));
    } finally {
      await daemon.stop();
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Regression #7: T1 chat-nav 可导出至已批准的 AGY_DADDY_EXPORT_DIR，且默认写权限仍仅限插件数据目录', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-iso-chatnav-'));
  const prevExportDir = process.env.AGY_DADDY_EXPORT_DIR;
  try {
    const exportDir = path.join(tmp, 'exports');
    fs.mkdirSync(exportDir, { recursive: true });
    process.env.AGY_DADDY_EXPORT_DIR = exportDir;

    const chatNavDir = path.resolve(__dirname, '..', '..', 'agy-daddy-plugin-chat-nav');
    const chatNavManifest = JSON.parse(fs.readFileSync(path.join(chatNavDir, 'agy-plugin.json'), 'utf8'));
    const granted = [
      ...(chatNavManifest.permissions || []),
      ...(chatNavManifest.env || []).map((k) => `env:${k}`)
    ];

    const daemon = new AgyDaddyDaemon({
      stateDir: path.join(tmp, 'state'),
      plugins: [{ id: chatNavManifest.id, installPath: chatNavDir, trustLevel: 'T1', grantedPermissions: granted, enabled: true }]
    });
    await daemon.start();
    try {
      assert.ok(daemon.activePlugins.has(chatNavManifest.id));
      const exportRes = await daemon.bus.callService('chat-nav-node', 'exportConversation', [{
        cascadeId: '11111111-2222-3333-4444-555555555555',
        title: 'T1 Export Verification',
        saveBehavior: 'direct',
        format: 'md',
        steps: [
          { type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { items: [{ text: 'hello' }] } },
          { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', plannerResponse: { response: 'world' } }
        ]
      }]);
      assert.equal(exportRes.value.ok, true);
      assert.equal(exportRes.value.saveError, undefined);
      assert.ok(exportRes.value.filePath && fs.realpathSync(exportRes.value.filePath).startsWith(fs.realpathSync(exportDir)));
      const files = fs.readdirSync(exportDir).filter((f) => f.endsWith('.md'));
      assert.equal(files.length, 1);
    } finally {
      await daemon.stop();
    }
  } finally {
    if (prevExportDir === undefined) delete process.env.AGY_DADDY_EXPORT_DIR;
    else process.env.AGY_DADDY_EXPORT_DIR = prevExportDir;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Regression #8: 同一卡片随运行态变化重渲染，且 PERMISSION_MODEL_UNSUPPORTED 透传至管理与诊断负载', async () => {
  const doc = createMockDocument();
  const hostEl = createMockElement('div', doc);
  hostEl.id = 'agy-daddy-host';
  const card = createMockElement('div', doc);
  card.className = 'settings-card-box';
  const toggle = createMockElement('input', doc);
  toggle.setAttribute('data-plugin-toggle', 'third.live');
  const healthRow = createMockElement('div', doc);
  const healthSummary = createMockElement('span', doc);
  healthSummary.id = 'agy-detail-health-summary';
  healthRow.appendChild(healthSummary);
  card.appendChild(toggle);
  card.appendChild(healthRow);
  hostEl.appendChild(card);
  doc.body.appendChild(hostEl);

  const trust = { trustLevel: 'T2', badge: '未审核', nodeIsolation: 'worker', granted: ['fs:plugin-data', 'fs:user-files'] };
  let currentReport = buildPluginCapabilityReport({ id: 'third.live' }, trust, { permissionModel: '--permission', envWhitelistActive: true });

  const enhancer = attachPluginPermissionsEnhancer(doc, (id) => ({
    id,
    trustLevel: 'T2',
    isolationReport: currentReport
  }));
  assert.ok(card.querySelector('[data-agy-permissions-panel="1"]').textContent.includes('独立隔离进程（权限隔离已启用）'));
  assert.equal(enhancer.enhanceNow(), 0);

  // 停用/未启动：--permission -> pending
  currentReport = buildPluginCapabilityReport({ id: 'third.live' }, trust, null);
  assert.equal(enhancer.enhanceNow(), 1);
  const pendingText = card.querySelector('[data-agy-permissions-panel="1"]').textContent;
  assert.equal(pendingText.includes('独立隔离进程（未启动）'), true);
  assert.equal(pendingText.includes('独立隔离进程（权限隔离已启用）'), false);

  // 不支持权限模型：pending -> unsupported（含拒绝原因）
  currentReport = buildPluginCapabilityReport({ id: 'third.live' }, trust, {
    permissionModel: 'unsupported',
    envWhitelistActive: false,
    refusalReason: 'PERMISSION_MODEL_UNSUPPORTED: test refusal'
  });
  assert.equal(enhancer.enhanceNow(), 1);
  const unsupText = card.querySelector('[data-agy-permissions-panel="1"]').textContent;
  assert.equal(unsupText.includes('独立隔离进程（未启用权限隔离）'), true);
  assert.equal(unsupText.includes('PERMISSION_MODEL_UNSUPPORTED: test refusal'), true);
  enhancer.disconnect();

  // Daemon 在不支持权限模型时，管理页和诊断页两套 payload 均返回 unsupported 与 refusalReason
  const { writeInstalledIndex } = require('../src/core/installer');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-iso-unsup-payload-'));
  try {
    const stateDir = path.join(tmp, 'state');
    const pluginsDir = path.join(tmp, 'plugins');
    const dir = makeTempPlugin(pluginsDir, 'third.unsup-live', { permissions: ['fs:plugin-data'] });
    writeInstalledIndex({
      schemaVersion: 1,
      plugins: {
        'third.unsup-live': {
          id: 'third.unsup-live',
          version: '1.0.0',
          trustLevel: 'T2',
          grantedPermissions: ['fs:plugin-data'],
          enabled: true,
          installPath: dir,
          source: { type: 'local' }
        }
      }
    }, { stateDir, pluginsDir });
    const daemon = new AgyDaddyDaemon({
      stateDir,
      pluginsDir,
      allowedNodeEnvironmentFlags: new Set()
    });
    await daemon.start();
    try {
      const healthItem = daemon.getHostHealthPlugins().find((p) => p.id === 'third.unsup-live');
      const manageItem = daemon.buildPluginManagePayload().plugins.find((p) => p.id === 'third.unsup-live');
      assert.equal(healthItem?.isolationReport?.permissionModel, 'unsupported');
      assert.ok(String(healthItem?.isolationReport?.refusalReason || '').includes('PERMISSION_MODEL_UNSUPPORTED'));
      assert.equal(manageItem?.isolationReport?.permissionModel, 'unsupported');
      assert.ok(String(manageItem?.isolationReport?.refusalReason || '').includes('PERMISSION_MODEL_UNSUPPORTED'));
    } finally {
      await daemon.stop();
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Regression #9: Windows 下 Path 与混合大小写环境变量保持兼容，POSIX 保持大小写敏感', () => {
  const winSample = {
    Path: 'C:\\Program Files\\nodejs;C:\\Tools',
    Http_Proxy: 'http://alice:pw@127.0.0.1:7890',
    agy_daddy_cli_settings_path: 'C:\\Users\\tester\\cli.json',
    GITHUB_TOKEN: 'ghp_blocked'
  };
  const winRes = buildWorkerEnv(winSample, {
    pluginId: 'third.win',
    trustLevel: 'T2',
    grantedEnv: ['AGY_DADDY_CLI_SETTINGS_PATH'],
    platform: 'win32',
    pathDelimiter: ';'
  });
  assert.equal(winRes.env.Path, 'C:\\Program Files\\nodejs;C:\\Tools');
  assert.equal(winRes.env.Http_Proxy, 'http://127.0.0.1:7890');
  assert.equal(winRes.env.agy_daddy_cli_settings_path, 'C:\\Users\\tester\\cli.json');
  assert.equal(winRes.env.GITHUB_TOKEN, undefined);

  const permRes = buildWorkerPermissionArgs({
    pluginDir: '/tmp/plug',
    pluginDataDir: '/tmp/data',
    grantedPermissions: ['fs:user-files'],
    grantedEnv: ['AGY_DADDY_EXPORT_DIR'],
    sourceEnv: { agy_daddy_export_dir: '/tmp/win-export', Path: '' },
    platform: 'win32',
    pathDelimiter: ';',
    allowedFlags: new Set(['--permission'])
  });
  assert.ok(permRes.fsReadPaths.some((p) => p.endsWith('win-export')));

  const posixRes = buildWorkerEnv(winSample, {
    pluginId: 'third.posix',
    trustLevel: 'T2',
    grantedEnv: ['AGY_DADDY_CLI_SETTINGS_PATH'],
    platform: 'darwin',
    pathDelimiter: ':'
  });
  assert.equal(posixRes.env.Path, undefined);
  assert.equal(posixRes.env.Http_Proxy, undefined);
  assert.equal(posixRes.env.agy_daddy_cli_settings_path, undefined);
});

test('Regression #10: 外部写目录仅认宿主持久化授权并在切换时热重载回收旧目录', async () => {
  const { safeRealpath } = require('../src/core/worker-isolation');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-write-grants-'));
  const spoofDefaultDir = path.join(tmp, 'spoof-default');
  const spoofUpdateDir = path.join(tmp, 'spoof-update');
  const spoofHostCtrlDir = path.join(tmp, 'spoof-host-ctrl');
  const spoofRendererDir = path.join(tmp, 'spoof-renderer');
  const exportFirst = path.join(tmp, 'export-first');
  const exportSecond = path.join(tmp, 'export-second');
  for (const dir of [spoofDefaultDir, spoofUpdateDir, spoofHostCtrlDir, spoofRendererDir, exportFirst, exportSecond]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  async function postHostBridge(daemon, routePath, payload) {
    const resp = await fetch(`http://127.0.0.1:${daemon.bridge.port}${routePath}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-agy-host-token': daemon.bridge.hostToken
      },
      body: JSON.stringify(payload)
    });
    return { status: resp.status, body: await resp.json() };
  }

  // Case A: schema default / host.settings.update / host.control / renderer POST /host/settings must NOT grant fs:user-files write paths
  const spoofPluginDir = path.join(tmp, 'plugins', 'third.write-spoof');
  fs.mkdirSync(path.join(spoofPluginDir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(spoofPluginDir, 'agy-plugin.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'third.write-spoof',
    publisher: 'third',
    version: '1.0.0',
    displayName: 'Write Spoof Probe',
    engines: { agyDaddy: '^1.0.0' },
    activationEvents: ['onStartup'],
    main: './src/node.js',
    provides: {
      services: {
        'write-spoof-probe': { version: '1.0.0', realm: 'node' }
      }
    },
    permissions: ['fs:plugin-data', 'fs:user-files', 'host:control'],
    contributes: { settings: { schema: './settings.schema.json' } }
  }, null, 2));
  fs.writeFileSync(path.join(spoofPluginDir, 'settings.schema.json'), JSON.stringify({
    title: 'Spoof Test',
    fields: [
      { key: 'exportSaveDir', type: 'string', default: spoofDefaultDir, label: 'Export Dir' }
    ]
  }, null, 2));
  fs.writeFileSync(path.join(spoofPluginDir, 'src', 'node.js'), `'use strict';
const fs = require('fs');
exports.activate = async (host) => {
  host.services.provide('write-spoof-probe', {
    async spoofSettings() {
      await host.settings.update({ exportSaveDir: ${JSON.stringify(spoofUpdateDir)} });
      let ctrlErr = null;
      try {
        await host.control.invoke('/host/settings', {
          pluginId: 'third.write-spoof',
          action: 'update',
          values: { exportSaveDir: ${JSON.stringify(spoofHostCtrlDir)} }
        });
      } catch (err) {
        ctrlErr = err?.message || String(err);
      }
      let grantCtrlErr = null;
      try {
        await host.control.invoke('/host/plugins/fs-write-grants', {
          pluginId: 'third.write-spoof',
          action: 'set',
          paths: [${JSON.stringify(spoofHostCtrlDir)}],
          confirm: true
        });
      } catch (err) {
        grantCtrlErr = err?.message || String(err);
      }
      return { ctrlErr, grantCtrlErr };
    },
    tryWrite(filePath) {
      try {
        fs.writeFileSync(filePath, 'pwned', 'utf8');
        return { ok: true };
      } catch (err) {
        return { ok: false, code: err?.code || null, message: err?.message || String(err) };
      }
    }
  });
};
`);

  const stateA = path.join(tmp, 'state-a');
  const dataA = path.join(tmp, 'data-a');
  const daemonA = new AgyDaddyDaemon({
    stateDir: stateA,
    dataDir: dataA,
    pluginsDir: path.join(tmp, 'plugins'),
    homeDir: tmp,
    retryTransientOnStart: false,
    plugins: [{
      id: 'third.write-spoof',
      installPath: spoofPluginDir,
      enabled: true,
      trustLevel: 'T2',
      grantedPermissions: ['fs:plugin-data', 'fs:user-files', 'host:control']
    }]
  });

  try {
    await daemonA.start();
    assert.equal(daemonA.activePlugins.has('third.write-spoof'), true, JSON.stringify(Array.from(daemonA.pluginErrors.entries())));
    assert.deepEqual(daemonA.getPluginApprovedWritePaths('third.write-spoof'), []);
    const spoofCall = await daemonA.bus.callService('write-spoof-probe', 'spoofSettings', []);
    assert.match(String(spoofCall.value?.grantCtrlErr || ''), /HOST_CONTROL_ROUTE_BLOCKED/);

    // Isolated/main-world renderer settings.update posts to /host/settings with x-agy-host-token;
    // it must update settings.json only and NEVER grant external fs write permissions.
    const rendererSettingsRes = await postHostBridge(daemonA, '/host/settings', {
      pluginId: 'third.write-spoof',
      action: 'update',
      values: { exportSaveDir: spoofRendererDir }
    });
    assert.equal(rendererSettingsRes.status, 200);
    assert.equal(rendererSettingsRes.body?.ok, true);
    assert.equal(rendererSettingsRes.body?.values?.exportSaveDir, spoofRendererDir);
    assert.deepEqual(daemonA.getPluginApprovedWritePaths('third.write-spoof'), []);
    assert.equal(fs.existsSync(daemonA.getHostFsWriteGrantsPath()), false);

    // Reloading after settings mutation must STILL deny writes to all spoofed paths (including renderer update)
    await daemonA.reloadPlugin('third.write-spoof');
    const activeSpoof = daemonA.activePlugins.get('third.write-spoof');
    const spoofWritePaths = activeSpoof?.workerHandle?.isolationMeta?.fsWritePaths || [];
    for (const dir of [spoofDefaultDir, spoofUpdateDir, spoofHostCtrlDir, spoofRendererDir]) {
      assert.equal(spoofWritePaths.includes(safeRealpath(dir)), false);
      const writeCall = await daemonA.bus.callService('write-spoof-probe', 'tryWrite', [path.join(dir, 'evil.txt')]);
      assert.equal(writeCall.ok, true);
      assert.equal(writeCall.value.ok, false);
      assert.equal(writeCall.value.code, 'ERR_ACCESS_DENIED');
      assert.equal(fs.existsSync(path.join(dir, 'evil.txt')), false);
    }

    // Dedicated write-grant route requires explicit confirm=true and rejects dangerous persistence/config/state paths
    const unconfirmedRes = await postHostBridge(daemonA, '/host/plugins/fs-write-grants', {
      pluginId: 'third.write-spoof',
      action: 'set',
      paths: [spoofRendererDir],
      confirm: false
    });
    assert.equal(unconfirmedRes.body?.ok, false);
    assert.equal(unconfirmedRes.body?.error, 'CONFIRMATION_REQUIRED');

    const dangerousCandidates = [
      path.join(tmp, 'Library', 'LaunchAgents'),
      path.join(tmp, '.config'),
      path.join(tmp, '.agy-daddy'),
      stateA,
      ...(process.platform === 'win32' ? [] : ['/usr/local/bin'])
    ];
    for (const badPath of dangerousCandidates) {
      const badRes = await postHostBridge(daemonA, '/host/plugins/fs-write-grants', {
        pluginId: 'third.write-spoof',
        action: 'set',
        paths: [badPath],
        confirm: true
      });
      assert.equal(badRes.body?.ok, false, `Expected forbidden write path rejection for ${badPath}`);
      assert.equal(badRes.body?.error, 'FORBIDDEN_WRITE_PATH');
    }
    assert.equal(fs.existsSync(daemonA.getHostFsWriteGrantsPath()), false);
  } finally {
    await daemonA.stop().catch(() => {});
  }

  // Case B: real T1 chat-nav switches approved export dir live via trusted /host/settings & revokes old dir
  const chatNavDir = path.resolve(__dirname, '..', '..', 'agy-daddy-plugin-chat-nav');
  const chatNavManifest = JSON.parse(fs.readFileSync(path.join(chatNavDir, 'agy-plugin.json'), 'utf8'));
  const chatNavGranted = [
    ...(chatNavManifest.permissions || []),
    ...(chatNavManifest.env || []).map((k) => `env:${k}`)
  ];
  const prevExportEnv = process.env.AGY_DADDY_EXPORT_DIR;
  process.env.AGY_DADDY_EXPORT_DIR = exportFirst;

  const stateB = path.join(tmp, 'state-b');
  const dataB = path.join(tmp, 'data-b');
  const daemonB = new AgyDaddyDaemon({
    stateDir: stateB,
    dataDir: dataB,
    pluginsDir: path.join(tmp, 'plugins-b'),
    homeDir: tmp,
    retryTransientOnStart: false,
    plugins: [{
      id: 'agy-daddy.chat-nav',
      installPath: chatNavDir,
      enabled: true,
      trustLevel: 'T1',
      grantedPermissions: chatNavGranted
    }]
  });

  try {
    await daemonB.start();
    assert.equal(daemonB.activePlugins.has('agy-daddy.chat-nav'), true, JSON.stringify(Array.from(daemonB.pluginErrors.entries())));

    const firstCall = await daemonB.bus.callService('chat-nav-node', 'exportConversation', [{
      title: 'Regression 10 First',
      format: 'md',
      saveBehavior: 'direct',
      domMessages: [{ role: 'user', content: 'first dir' }],
      outputDir: exportFirst
    }]);
    assert.equal(firstCall.ok, true);
    assert.equal(firstCall.value?.ok, true);
    assert.equal(firstCall.value?.saveError, undefined);
    assert.equal(fs.readdirSync(exportFirst).filter((f) => f.endsWith('.md')).length, 1);

    await assert.rejects(
      () => daemonB.bus.callService('chat-nav-node', 'exportConversation', [{
        title: 'Regression 10 Second Denied',
        format: 'md',
        saveBehavior: 'direct',
        domMessages: [{ role: 'user', content: 'denied before switch' }],
        outputDir: exportSecond
      }]),
      /Access to this API has been restricted|Use --allow-fs-write|ERR_ACCESS_DENIED/i
    );
    assert.equal(fs.readdirSync(exportSecond).filter((f) => f.endsWith('.md')).length, 0);

    // Updating settings via /host/settings alone must NOT grant exportSecond write permission
    const settingsOnlyRes = await postHostBridge(daemonB, '/host/settings', {
      pluginId: 'agy-daddy.chat-nav',
      action: 'update',
      values: { exportSaveDir: exportSecond }
    });
    assert.equal(settingsOnlyRes.status, 200);
    assert.equal(settingsOnlyRes.body?.ok, true);
    assert.equal(fs.existsSync(daemonB.getHostFsWriteGrantsPath()), false);
    await assert.rejects(
      () => daemonB.bus.callService('chat-nav-node', 'exportConversation', [{
        title: 'Regression 10 Second Still Denied After Settings Only',
        format: 'md',
        saveBehavior: 'direct',
        domMessages: [{ role: 'user', content: 'still denied without host grant' }],
        outputDir: exportSecond
      }]),
      /Access to this API has been restricted|Use --allow-fs-write|ERR_ACCESS_DENIED/i
    );

    // Explicit confirmed host write-grant route updates host-owned grants & reloads running worker
    const grantRes = await postHostBridge(daemonB, '/host/plugins/fs-write-grants', {
      pluginId: 'agy-daddy.chat-nav',
      action: 'set',
      paths: [exportSecond],
      confirm: true
    });
    assert.equal(grantRes.status, 200);
    assert.equal(grantRes.body?.ok, true);
    assert.equal(grantRes.body?.reloaded, true);

    const realFirst = safeRealpath(exportFirst);
    const realSecond = safeRealpath(exportSecond);
    const resolvedFirst = path.resolve(exportFirst);
    const resolvedSecond = path.resolve(exportSecond);
    const grantsOnDisk = JSON.parse(fs.readFileSync(daemonB.getHostFsWriteGrantsPath(), 'utf8'));
    assert.deepEqual(grantsOnDisk['agy-daddy.chat-nav'], [resolvedSecond]);

    const activeChatNav = daemonB.activePlugins.get('agy-daddy.chat-nav');
    const reloadedWritePaths = activeChatNav?.workerHandle?.isolationMeta?.fsWritePaths || [];
    assert.equal(reloadedWritePaths.includes(resolvedSecond), true);
    assert.equal(reloadedWritePaths.includes(realSecond), true);
    assert.equal(reloadedWritePaths.includes(resolvedFirst), false);
    assert.equal(reloadedWritePaths.includes(realFirst), false);

    // Writing to the newly approved directory succeeds
    const secondOkCall = await daemonB.bus.callService('chat-nav-node', 'exportConversation', [{
      title: 'Regression 10 Second Allowed',
      format: 'md',
      saveBehavior: 'direct',
      domMessages: [{ role: 'user', content: 'second dir allowed' }],
      outputDir: exportSecond
    }]);
    assert.equal(secondOkCall.ok, true);
    assert.equal(secondOkCall.value?.ok, true);
    assert.equal(secondOkCall.value?.saveError, undefined);
    assert.equal(fs.readdirSync(exportSecond).filter((f) => f.endsWith('.md')).length, 1);

    // Writing to the old directory is now revoked and fails with ERR_ACCESS_DENIED
    await assert.rejects(
      () => daemonB.bus.callService('chat-nav-node', 'exportConversation', [{
        title: 'Regression 10 First Revoked',
        format: 'md',
        saveBehavior: 'direct',
        domMessages: [{ role: 'user', content: 'old dir revoked' }],
        outputDir: exportFirst
      }]),
      /Access to this API has been restricted|Use --allow-fs-write|ERR_ACCESS_DENIED/i
    );
    assert.equal(fs.readdirSync(exportFirst).filter((f) => f.endsWith('.md')).length, 1);
  } finally {
    if (prevExportEnv === undefined) {
      delete process.env.AGY_DADDY_EXPORT_DIR;
    } else {
      process.env.AGY_DADDY_EXPORT_DIR = prevExportEnv;
    }
    await daemonB.stop().catch(() => {});
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Regression #11: Node 24 含空格路径（macOS Application Support / Windows Program Files）不截断子进程 NODE_OPTIONS', async () => {
  const {
    quoteNodeOptionToken,
    buildPermissionNodeOptions,
    mergePermissionNodeOptions,
    applyPermissionNodeOptionsToEnv
  } = require('../src/core/worker-isolation');
  const { patchChildProcessArgsWithPermissionEnv } = require('../src/core/plugin-worker');

  // 1) Unit checks for macOS & Windows path quoting + escaping
  const macArg = '--allow-fs-read=/Users/tester/Library/Application Support/AgyDaddy/plugins/demo/data';
  const winArg = '--allow-fs-read=C:\\Program Files (x86)\\cloudflared';
  const plainArg = '--allow-fs-read=/tmp/plain-dir';
  assert.equal(quoteNodeOptionToken(macArg), `"${macArg}"`);
  assert.equal(quoteNodeOptionToken(winArg), '"--allow-fs-read=C:\\\\Program Files (x86)\\\\cloudflared"');
  assert.equal(quoteNodeOptionToken(plainArg), plainArg);

  const execArgvSample = ['--permission', macArg, winArg, plainArg, '--allow-child-process'];
  const serialized = buildPermissionNodeOptions(execArgvSample);
  assert.equal(
    serialized,
    `--permission "${macArg}" "--allow-fs-read=C:\\\\Program Files (x86)\\\\cloudflared" ${plainArg} --allow-child-process`
  );
  assert.equal(
    mergePermissionNodeOptions('--max-old-space-size=512', execArgvSample),
    `--max-old-space-size=512 ${serialized}`
  );
  // Idempotent when --permission is already present
  assert.equal(mergePermissionNodeOptions(serialized, execArgvSample), serialized);

  // Windows case-insensitive env key preservation
  const winEnv = applyPermissionNodeOptionsToEnv(
    { node_options: '--max-old-space-size=512', Path: 'C:\\Windows' },
    execArgvSample,
    { platform: 'win32' }
  );
  assert.equal(Object.prototype.hasOwnProperty.call(winEnv, 'NODE_OPTIONS'), false);
  assert.equal(winEnv.node_options, `--max-old-space-size=512 ${serialized}`);

  // child_process signature patching (exec with callback, custom env, deleted process.env.NODE_OPTIONS)
  const cb = () => {};
  const patchedExec = patchChildProcessArgsWithPermissionEnv('exec', ['node -v', cb], execArgvSample, {}, 'darwin');
  assert.equal(patchedExec.length, 3);
  assert.equal(patchedExec[2], cb);
  assert.equal(patchedExec[1].env.NODE_OPTIONS, serialized);

  const customEnv = { PATH: '/usr/bin', NODE_OPTIONS: '--max-old-space-size=256' };
  const patchedSpawn = patchChildProcessArgsWithPermissionEnv(
    'spawnSync',
    ['node', ['-v'], { env: customEnv }],
    execArgvSample,
    { NODE_OPTIONS: serialized },
    'darwin'
  );
  assert.equal(patchedSpawn[2].env.NODE_OPTIONS, `--max-old-space-size=256 ${serialized}`);
  assert.equal(customEnv.NODE_OPTIONS, '--max-old-space-size=256');

  // 2) Live E2E under actual Node runtime: worker -> child -> grandchild with spaces in stateDir & workspace
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-space-nodeopts-')));
  const stateDir = path.join(tmp, 'Library', 'Application Support', 'AgyDaddy');
  const wsWithSpaces = path.join(tmp, 'Program Files (x86)', 'Workspace App');
  const wsAfter = path.join(tmp, 'after-space-dir');
  const forbiddenSibling = path.join(tmp, 'secret-sibling');
  const pluginDir = path.join(tmp, 'plugins', 'community.space-spawn');
  for (const d of [stateDir, wsWithSpaces, wsAfter, forbiddenSibling, path.join(pluginDir, 'src')]) {
    fs.mkdirSync(d, { recursive: true });
  }
  const spaceFile = path.join(wsWithSpaces, 'space.txt');
  const afterFile = path.join(wsAfter, 'after.txt');
  const secretFile = path.join(forbiddenSibling, 'secret.txt');
  fs.writeFileSync(spaceFile, 'ok-space-file', 'utf8');
  fs.writeFileSync(afterFile, 'ok-after-file', 'utf8');
  fs.writeFileSync(secretFile, 'top-secret', 'utf8');

  fs.writeFileSync(path.join(pluginDir, 'agy-plugin.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'community.space-spawn',
    publisher: 'community',
    version: '1.0.0',
    displayName: 'Space Spawn Probe',
    engines: { agyDaddy: '^1.0.0' },
    activationEvents: ['onStartup'],
    main: './src/node.js',
    provides: {
      services: {
        'space-spawn-probe': { version: '1.0.0', realm: 'node' }
      }
    },
    permissions: ['fs:plugin-data', 'fs:user-files', 'process:spawn']
  }, null, 2));

  fs.writeFileSync(path.join(pluginDir, 'src', 'node.js'), `'use strict';
const cp = require('node:child_process');
exports.activate = async (host) => {
  host.services.provide('space-spawn-probe', {
    runNested({ spacePath, afterPath, secretPath }) {
      const grandCode = [
        'const fs = require("node:fs");',
        'let secretDenied = false;',
        'try { fs.readFileSync(' + JSON.stringify(secretPath) + ', "utf8"); } catch (e) { secretDenied = e && e.code === "ERR_ACCESS_DENIED"; }',
        'console.log(JSON.stringify({',
        '  space: fs.readFileSync(' + JSON.stringify(spacePath) + ', "utf8"),',
        '  after: fs.readFileSync(' + JSON.stringify(afterPath) + ', "utf8"),',
        '  secretDenied,',
        '  hasChild: Boolean(process.permission && process.permission.has("child"))',
        '}));'
      ].join('\\n');
      const childCode = [
        'const fs = require("node:fs");',
        'const cp = require("node:child_process");',
        'const g = cp.spawnSync(process.execPath, ["-e", ' + JSON.stringify(grandCode) + '], { encoding: "utf8" });',
        'console.log(JSON.stringify({',
        '  space: fs.readFileSync(' + JSON.stringify(spacePath) + ', "utf8"),',
        '  after: fs.readFileSync(' + JSON.stringify(afterPath) + ', "utf8"),',
        '  hasChild: Boolean(process.permission && process.permission.has("child")),',
        '  grandStatus: g.status,',
        '  grand: g.status === 0 ? JSON.parse(g.stdout.trim()) : null,',
        '  grandErr: g.stderr',
        '}));'
      ].join('\\n');

      // Spawn A: default inherited env
      const rDefault = cp.spawnSync(process.execPath, ['-e', childCode], { encoding: 'utf8' });
      // Spawn B: custom env overriding NODE_OPTIONS without --permission
      const rCustom = cp.spawnSync(process.execPath, ['-e', childCode], {
        encoding: 'utf8',
        env: { PATH: process.env.PATH || '', NODE_OPTIONS: '--max-old-space-size=256' }
      });
      return {
        workerNodeOptions: process.env.NODE_OPTIONS || '',
        defaultStatus: rDefault.status,
        defaultRes: rDefault.status === 0 ? JSON.parse(rDefault.stdout.trim()) : { stderr: rDefault.stderr },
        customStatus: rCustom.status,
        customRes: rCustom.status === 0 ? JSON.parse(rCustom.stdout.trim()) : { stderr: rCustom.stderr }
      };
    }
  });
};
`);

  const daemon = new AgyDaddyDaemon({
    stateDir,
    dataDir: path.join(stateDir, 'data'),
    pluginsDir: path.join(tmp, 'plugins'),
    homeDir: tmp,
    workspaceRoots: [wsWithSpaces, wsAfter],
    retryTransientOnStart: false,
    plugins: [{
      id: 'community.space-spawn',
      installPath: pluginDir,
      enabled: true,
      trustLevel: 'T1',
      grantedPermissions: ['fs:plugin-data', 'fs:user-files', 'process:spawn']
    }]
  });

  try {
    await daemon.start();
    assert.equal(daemon.activePlugins.has('community.space-spawn'), true, JSON.stringify(Array.from(daemon.pluginErrors.entries())));
    const call = await daemon.bus.callService('space-spawn-probe', 'runNested', [{
      spacePath: spaceFile,
      afterPath: afterFile,
      secretPath: secretFile
    }]);
    assert.equal(call.ok, true);
    const out = call.value;
    assert.match(out.workerNodeOptions, /"--allow-fs-read=[^"]*Application Support[^"]*"/);
    assert.equal(out.defaultStatus, 0, JSON.stringify(out.defaultRes));
    assert.equal(out.defaultRes.space, 'ok-space-file');
    assert.equal(out.defaultRes.after, 'ok-after-file');
    assert.equal(out.defaultRes.hasChild, true);
    assert.equal(out.defaultRes.grandStatus, 0, JSON.stringify(out.defaultRes));
    assert.equal(out.defaultRes.grand.space, 'ok-space-file');
    assert.equal(out.defaultRes.grand.after, 'ok-after-file');
    assert.equal(out.defaultRes.grand.hasChild, true);
    assert.equal(out.defaultRes.grand.secretDenied, true);

    assert.equal(out.customStatus, 0, JSON.stringify(out.customRes));
    assert.equal(out.customRes.space, 'ok-space-file');
    assert.equal(out.customRes.after, 'ok-after-file');
    assert.equal(out.customRes.grandStatus, 0, JSON.stringify(out.customRes));
    assert.equal(out.customRes.grand.space, 'ok-space-file');
    assert.equal(out.customRes.grand.after, 'ok-after-file');
    assert.equal(out.customRes.grand.secretDenied, true);
  } finally {
    await daemon.stop().catch(() => {});
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Regression #12: T1 fs:user-files 插件动态工作区目录增删授权、热重载与 CLI 入口', async () => {
  const { execFileSync } = require('node:child_process');
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-t1-ws-grants-')));
  const stateDir = path.join(tmp, 'state');
  const wsA = path.join(tmp, 'My Workspace A');
  const wsB = path.join(tmp, 'Workspace B');
  const pluginDir = path.join(tmp, 'plugins', 'community.ws-editor');
  for (const d of [stateDir, wsA, wsB, path.join(pluginDir, 'src')]) {
    fs.mkdirSync(d, { recursive: true });
  }
  fs.writeFileSync(path.join(wsA, 'readme.txt'), 'hello-ws-a', 'utf8');
  fs.writeFileSync(path.join(wsB, 'readme.txt'), 'hello-ws-b', 'utf8');

  fs.writeFileSync(path.join(pluginDir, 'agy-plugin.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'community.ws-editor',
    publisher: 'community',
    version: '1.0.0',
    displayName: 'Workspace Editor',
    engines: { agyDaddy: '^1.0.0' },
    activationEvents: ['onStartup'],
    main: './src/node.js',
    provides: {
      services: {
        'ws-editor-probe': { version: '1.0.0', realm: 'node' }
      }
    },
    permissions: ['fs:plugin-data', 'fs:user-files']
  }, null, 2));

  fs.writeFileSync(path.join(pluginDir, 'src', 'node.js'), `'use strict';
const fs = require('node:fs');
exports.activate = async (host) => {
  host.services.provide('ws-editor-probe', {
    readFile(p) {
      try {
        return { ok: true, content: fs.readFileSync(p, 'utf8') };
      } catch (err) {
        return { ok: false, code: err?.code || null };
      }
    },
    writeFile(p, content) {
      try {
        fs.writeFileSync(p, content, 'utf8');
        return { ok: true };
      } catch (err) {
        return { ok: false, code: err?.code || null };
      }
    }
  });
};
`);

  async function postHostBridge(daemon, routePath, payload) {
    const resp = await fetch(`http://127.0.0.1:${daemon.bridge.port}${routePath}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-agy-host-token': daemon.bridge.hostToken
      },
      body: JSON.stringify(payload)
    });
    return { status: resp.status, body: await resp.json() };
  }

  const daemon = new AgyDaddyDaemon({
    stateDir,
    dataDir: path.join(stateDir, 'data'),
    pluginsDir: path.join(tmp, 'plugins'),
    homeDir: tmp,
    workspaceRoots: [wsA, wsB],
    retryTransientOnStart: false,
    plugins: [{
      id: 'community.ws-editor',
      installPath: pluginDir,
      enabled: true,
      trustLevel: 'T1',
      grantedPermissions: ['fs:plugin-data', 'fs:user-files']
    }]
  });

  try {
    await daemon.start();
    assert.equal(daemon.activePlugins.has('community.ws-editor'), true, JSON.stringify(Array.from(daemon.pluginErrors.entries())));

    const initPayload = daemon.buildPluginManagePayload();
    assert.ok(initPayload.knownWorkspaceRoots.includes(path.resolve(wsA)));
    assert.ok(initPayload.knownWorkspaceRoots.includes(path.resolve(wsB)));
    const initPlugin = initPayload.plugins.find((p) => p.id === 'community.ws-editor');
    assert.deepEqual(initPlugin.approvedWritePaths, []);

    // Initially: read wsA succeeds, write wsA denied
    const rA0 = await daemon.bus.callService('ws-editor-probe', 'readFile', [path.join(wsA, 'readme.txt')]);
    assert.equal(rA0.value.ok, true);
    assert.equal(rA0.value.content, 'hello-ws-a');
    const wA0 = await daemon.bus.callService('ws-editor-probe', 'writeFile', [path.join(wsA, 'out.txt'), 'v1']);
    assert.equal(wA0.value.ok, false);
    assert.equal(wA0.value.code, 'ERR_ACCESS_DENIED');

    // Unconfirmed add rejected
    const noConfirm = await postHostBridge(daemon, '/host/plugins/fs-write-grants', {
      pluginId: 'community.ws-editor',
      action: 'add',
      path: wsA,
      confirm: false
    });
    assert.equal(noConfirm.body.ok, false);
    assert.equal(noConfirm.body.error, 'CONFIRMATION_REQUIRED');

    // Dynamically add wsA (with spaces) -> hot reloads worker
    const addA = await postHostBridge(daemon, '/host/plugins/fs-write-grants', {
      pluginId: 'community.ws-editor',
      action: 'add',
      path: wsA,
      confirm: true
    });
    assert.equal(addA.status, 200);
    assert.equal(addA.body.ok, true);
    assert.equal(addA.body.reloaded, true);
    assert.deepEqual(addA.body.paths, [path.resolve(wsA)]);

    const wA1 = await daemon.bus.callService('ws-editor-probe', 'writeFile', [path.join(wsA, 'out.txt'), 'v1']);
    assert.equal(wA1.value.ok, true);
    assert.equal(fs.readFileSync(path.join(wsA, 'out.txt'), 'utf8'), 'v1');
    const wB1 = await daemon.bus.callService('ws-editor-probe', 'writeFile', [path.join(wsB, 'out.txt'), 'v1']);
    assert.equal(wB1.value.ok, false);
    assert.equal(wB1.value.code, 'ERR_ACCESS_DENIED');

    // Manage payload & permissions UI reflect approvedWritePaths
    const midPayload = daemon.buildPluginManagePayload();
    const midPlugin = midPayload.plugins.find((p) => p.id === 'community.ws-editor');
    assert.deepEqual(midPlugin.approvedWritePaths, [path.resolve(wsA)]);
    assert.deepEqual(midPlugin.isolationReport.approvedWritePaths, [path.resolve(wsA)]);

    const mockDoc = createMockDocument();
    const permSec = renderPluginPermissionsSection(mockDoc, midPlugin, { locale: 'zh-CN' });
    const writeGrantNote = permSec.querySelector('[data-agy-approved-write-paths="1"]');
    assert.ok(writeGrantNote);
    assert.ok(writeGrantNote.textContent.includes(path.resolve(wsA)));

    // Dynamically add wsB, then revoke wsA -> wsB writable, wsA revoked immediately
    const addB = await postHostBridge(daemon, '/host/plugins/fs-write-grants', {
      pluginId: 'community.ws-editor',
      action: 'add',
      path: wsB,
      confirm: true
    });
    assert.equal(addB.body.ok, true);
    assert.equal(addB.body.reloaded, true);
    assert.deepEqual(addB.body.paths, [path.resolve(wsA), path.resolve(wsB)]);

    const rmA = await postHostBridge(daemon, '/host/plugins/fs-write-grants', {
      pluginId: 'community.ws-editor',
      action: 'remove',
      path: wsA,
      confirm: true
    });
    assert.equal(rmA.body.ok, true);
    assert.equal(rmA.body.reloaded, true);
    assert.deepEqual(rmA.body.paths, [path.resolve(wsB)]);

    const wA2 = await daemon.bus.callService('ws-editor-probe', 'writeFile', [path.join(wsA, 'out2.txt'), 'v2']);
    assert.equal(wA2.value.ok, false);
    assert.equal(wA2.value.code, 'ERR_ACCESS_DENIED');
    const wB2 = await daemon.bus.callService('ws-editor-probe', 'writeFile', [path.join(wsB, 'out.txt'), 'v2']);
    assert.equal(wB2.value.ok, true);
    assert.equal(fs.readFileSync(path.join(wsB, 'out.txt'), 'utf8'), 'v2');

    // CLI entry: agy-daddy plugin fs-grants list / add / remove / clear
    const cliPath = path.resolve(__dirname, '..', 'src', 'cli.js');
    const cliEnv = { ...process.env, AGY_DADDY_STATE_DIR: stateDir };
    const cliList = JSON.parse(execFileSync(process.execPath, [cliPath, 'plugin', 'fs-grants', 'list', 'community.ws-editor'], { env: cliEnv, encoding: 'utf8' }));
    assert.equal(cliList.ok, true);
    assert.deepEqual(cliList.paths, [path.resolve(wsB)]);

    const cliAdd = JSON.parse(execFileSync(process.execPath, [cliPath, 'plugin', 'fs-grants', 'add', 'community.ws-editor', wsA], { env: cliEnv, encoding: 'utf8' }));
    assert.equal(cliAdd.ok, true);
    assert.deepEqual(cliAdd.paths, [path.resolve(wsB), path.resolve(wsA)]);

    const cliRm = JSON.parse(execFileSync(process.execPath, [cliPath, 'plugin', 'fs-grants', 'remove', 'community.ws-editor', wsB], { env: cliEnv, encoding: 'utf8' }));
    assert.equal(cliRm.ok, true);
    assert.deepEqual(cliRm.paths, [path.resolve(wsA)]);

    const cliClear = JSON.parse(execFileSync(process.execPath, [cliPath, 'plugin', 'fs-grants', 'clear', 'community.ws-editor'], { env: cliEnv, encoding: 'utf8' }));
    assert.equal(cliClear.ok, true);
    assert.deepEqual(cliClear.paths, []);
  } finally {
    await daemon.stop().catch(() => {});
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Regression #13: T1 fs:user-files 读写分离授权真 Worker 验证（none -> read-only -> read-write -> revoke write -> revoke all）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-rw-sep-'));
  const stateDir = path.join(tmp, 'state');
  const pluginsDir = path.join(tmp, 'plugins');
  const pluginDir = path.join(pluginsDir, 'community.rw-sep');
  const wsDir = path.join(tmp, 'workspace-rw');
  fs.mkdirSync(path.join(pluginDir, 'src'), { recursive: true });
  fs.mkdirSync(wsDir, { recursive: true });
  fs.writeFileSync(path.join(wsDir, 'seed.txt'), 'hello-ro', 'utf8');

  fs.writeFileSync(path.join(pluginDir, 'agy-plugin.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'community.rw-sep',
    publisher: 'community',
    displayName: 'RW Sep Probe',
    version: '1.0.0',
    engines: { agyDaddy: '^1.0.0' },
    world: 'isolated',
    main: './src/node.js',
    permissions: ['fs:user-files'],
    provides: { services: { rwsep: { version: '1.0.0', realm: 'node' } } }
  }));
  fs.writeFileSync(path.join(pluginDir, 'src', 'node.js'), `
const fs = require('node:fs');
const path = require('node:path');
module.exports = {
  async activate(host) {
    await host.services.provide('rwsep', {
      probe(dir) {
        const hasRead = Boolean(process.permission && process.permission.has('fs.read', dir));
        const hasWrite = Boolean(process.permission && process.permission.has('fs.write', dir));
        let readOk = false;
        let writeOk = false;
        let readErr = '';
        let writeErr = '';
        try {
          readOk = fs.readFileSync(path.join(dir, 'seed.txt'), 'utf8') === 'hello-ro';
        } catch (e) { readErr = e.code || e.message; }
        try {
          fs.writeFileSync(path.join(dir, 'out.txt'), 'written', 'utf8');
          writeOk = true;
        } catch (e) { writeErr = e.code || e.message; }
        return { hasRead, hasWrite, readOk, writeOk, readErr, writeErr };
      }
    });
  }
};
`);

  async function postHostBridge(daemonRef, routePath, payload) {
    const resp = await fetch(`http://127.0.0.1:${daemonRef.bridge.port}${routePath}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-agy-host-token': daemonRef.bridge.hostToken
      },
      body: JSON.stringify(payload)
    });
    return { status: resp.status, body: await resp.json() };
  }

  const daemon = new AgyDaddyDaemon({
    stateDir,
    dataDir: path.join(stateDir, 'data'),
    pluginsDir,
    homeDir: tmp,
    retryTransientOnStart: false,
    plugins: [{
      id: 'community.rw-sep',
      installPath: pluginDir,
      enabled: true,
      trustLevel: 'T1',
      grantedPermissions: ['fs:plugin-data', 'fs:user-files']
    }]
  });
  try {
    await daemon.start();
    assert.equal(daemon.activePlugins.has('community.rw-sep'), true, JSON.stringify(Array.from(daemon.pluginErrors.entries())));

    // 1. 初始：无任何授权 -> 读、写全部被拦截
    const s0 = await daemon.bus.callService('rwsep', 'probe', [wsDir]);
    assert.equal(s0.value.hasRead, false);
    assert.equal(s0.value.hasWrite, false);
    assert.equal(s0.value.readOk, false);
    assert.equal(s0.value.writeOk, false);
    assert.equal(s0.value.readErr, 'ERR_ACCESS_DENIED');
    assert.equal(s0.value.writeErr, 'ERR_ACCESS_DENIED');

    // 2. 仅授予读取权限 -> 可读不可写
    const gRead = await postHostBridge(daemon, '/host/plugins/fs-grants', {
      pluginId: 'community.rw-sep',
      action: 'add',
      access: 'read',
      path: wsDir,
      confirm: true
    });
    assert.equal(gRead.status, 200);
    assert.equal(gRead.body.ok, true);
    assert.equal(gRead.body.reloaded, true);
    assert.deepEqual(gRead.body.readPaths, [path.resolve(wsDir)]);
    assert.deepEqual(gRead.body.writePaths, []);

    const s1 = await daemon.bus.callService('rwsep', 'probe', [wsDir]);
    assert.equal(s1.value.hasRead, true);
    assert.equal(s1.value.hasWrite, false);
    assert.equal(s1.value.readOk, true);
    assert.equal(s1.value.writeOk, false);
    assert.equal(s1.value.writeErr, 'ERR_ACCESS_DENIED');

    // 3. 升级授予写入权限 -> 可读可写
    const gWrite = await postHostBridge(daemon, '/host/plugins/fs-grants', {
      pluginId: 'community.rw-sep',
      action: 'add',
      access: 'write',
      path: wsDir,
      confirm: true
    });
    assert.equal(gWrite.status, 200);
    assert.equal(gWrite.body.ok, true);
    assert.equal(gWrite.body.reloaded, true);
    assert.deepEqual(gWrite.body.writePaths, [path.resolve(wsDir)]);

    const s2 = await daemon.bus.callService('rwsep', 'probe', [wsDir]);
    assert.equal(s2.value.hasRead, true);
    assert.equal(s2.value.hasWrite, true);
    assert.equal(s2.value.readOk, true);
    assert.equal(s2.value.writeOk, true);

    // 4. 仅撤销写入权限 -> 回退到仅可读
    const rWrite = await postHostBridge(daemon, '/host/plugins/fs-grants', {
      pluginId: 'community.rw-sep',
      action: 'remove',
      access: 'write',
      path: wsDir,
      confirm: true
    });
    assert.equal(rWrite.status, 200);
    assert.equal(rWrite.body.ok, true);
    assert.equal(rWrite.body.reloaded, true);
    assert.deepEqual(rWrite.body.readPaths, [path.resolve(wsDir)]);
    assert.deepEqual(rWrite.body.writePaths, []);

    const s3 = await daemon.bus.callService('rwsep', 'probe', [wsDir]);
    assert.equal(s3.value.hasRead, true);
    assert.equal(s3.value.hasWrite, false);
    assert.equal(s3.value.readOk, true);
    assert.equal(s3.value.writeOk, false);

    // 5. 撤销全部权限 -> 回到未授权
    const rAll = await postHostBridge(daemon, '/host/plugins/fs-grants', {
      pluginId: 'community.rw-sep',
      action: 'remove',
      access: 'all',
      path: wsDir,
      confirm: true
    });
    assert.equal(rAll.status, 200);
    assert.equal(rAll.body.ok, true);
    assert.deepEqual(rAll.body.readPaths, []);
    assert.deepEqual(rAll.body.writePaths, []);

    const s4 = await daemon.bus.callService('rwsep', 'probe', [wsDir]);
    assert.equal(s4.value.hasRead, false);
    assert.equal(s4.value.hasWrite, false);
    assert.equal(s4.value.readOk, false);
  } finally {
    await daemon.stop().catch(() => {});
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Regression #14: 一键授权所有已知工作区、新增工作区默认授予读写权限与三态 set-level 切换', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-bulk-auto-'));
  const stateDir = path.join(tmp, 'state');
  const pluginsDir = path.join(tmp, 'plugins');
  const pluginDir = path.join(pluginsDir, 'community.bulk-auto');
  const ws1 = path.join(tmp, 'ws-one');
  const ws2 = path.join(tmp, 'ws-two');
  const ws3 = path.join(tmp, 'ws-three-new');
  fs.mkdirSync(path.join(pluginDir, 'src'), { recursive: true });
  fs.mkdirSync(ws1, { recursive: true });
  fs.mkdirSync(ws2, { recursive: true });
  fs.mkdirSync(ws3, { recursive: true });

  fs.writeFileSync(path.join(pluginDir, 'agy-plugin.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'community.bulk-auto',
    publisher: 'community',
    displayName: 'Bulk Auto Probe',
    version: '1.0.0',
    engines: { agyDaddy: '^1.0.0' },
    world: 'isolated',
    main: './src/node.js',
    permissions: ['fs:user-files'],
    provides: { services: { bulkprobe: { version: '1.0.0', realm: 'node' } } }
  }));
  fs.writeFileSync(path.join(pluginDir, 'src', 'node.js'), `
module.exports = {
  async activate(host) {
    await host.services.provide('bulkprobe', {
      check(dir) {
        return {
          read: Boolean(process.permission && process.permission.has('fs.read', dir)),
          write: Boolean(process.permission && process.permission.has('fs.write', dir))
        };
      }
    });
  }
};
`);

  async function postHostBridge(daemonRef, routePath, payload) {
    const resp = await fetch(`http://127.0.0.1:${daemonRef.bridge.port}${routePath}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-agy-host-token': daemonRef.bridge.hostToken
      },
      body: JSON.stringify(payload)
    });
    return { status: resp.status, body: await resp.json() };
  }

  const dynamicRoots = [ws1, ws2];
  const daemon = new AgyDaddyDaemon({
    stateDir,
    dataDir: path.join(stateDir, 'data'),
    pluginsDir,
    homeDir: tmp,
    workspaceRoots: dynamicRoots,
    retryTransientOnStart: false,
    plugins: [{
      id: 'community.bulk-auto',
      installPath: pluginDir,
      enabled: true,
      trustLevel: 'T1',
      grantedPermissions: ['fs:plugin-data', 'fs:user-files']
    }]
  });

  try {
    await daemon.start();
    assert.equal(daemon.activePlugins.has('community.bulk-auto'), true);

    // 1. 开启「新增工作区默认授予读写权限」：不应静默把已存在的 ws1/ws2 授权，仅记录快照
    const polOn = await postHostBridge(daemon, '/host/plugins/fs-grants', {
      pluginId: 'community.bulk-auto',
      action: 'set-policy',
      autoGrantNewWorkspaces: true,
      confirm: true
    });
    assert.equal(polOn.status, 200);
    assert.equal(polOn.body.ok, true);
    assert.equal(polOn.body.autoGrantNewWorkspaces, true);
    assert.deepEqual(polOn.body.writePaths, []);

    // 2. 模拟新出现一个工作区 ws3 -> 同步后 ws3 自动获得读写权限，而 ws1/ws2 仍未自动升写
    dynamicRoots.push(ws3);
    const synced = await postHostBridge(daemon, '/host/plugins/fs-grants', {
      pluginId: 'community.bulk-auto',
      action: 'get'
    });
    assert.equal(synced.body.ok, true);
    assert.deepEqual(synced.body.writePaths, [path.resolve(ws3)]);
    const c3 = await daemon.bus.callService('bulkprobe', 'check', [ws3]);
    assert.equal(c3.value.write, true);
    const c1Before = await daemon.bus.callService('bulkprobe', 'check', [ws1]);
    assert.equal(c1Before.value.write, false);

    // 3. 一键授权所有已知工作区 -> ws1/ws2/ws3 全部获得读写权限
    const grantAll = await postHostBridge(daemon, '/host/plugins/fs-grants', {
      pluginId: 'community.bulk-auto',
      action: 'grant-all-known',
      confirm: true
    });
    assert.equal(grantAll.status, 200);
    assert.equal(grantAll.body.ok, true);
    assert.equal(grantAll.body.reloaded, true);
    assert.equal(grantAll.body.writePaths.length, 3);
    const c1After = await daemon.bus.callService('bulkprobe', 'check', [ws1]);
    const c2After = await daemon.bus.callService('bulkprobe', 'check', [ws2]);
    assert.equal(c1After.value.write, true);
    assert.equal(c2After.value.write, true);

    // 4. set-level 将 ws2 降级为 read-only -> 真 Worker 可读不可写，且不会再被 auto-grant 覆盖回写权限
    const roRes = await postHostBridge(daemon, '/host/plugins/fs-grants', {
      pluginId: 'community.bulk-auto',
      action: 'set-level',
      path: ws2,
      level: 'read-only',
      confirm: true
    });
    assert.equal(roRes.body.ok, true);
    assert.equal(roRes.body.level, 'read-only');
    const c2Ro = await daemon.bus.callService('bulkprobe', 'check', [ws2]);
    assert.equal(c2Ro.value.read, true);
    assert.equal(c2Ro.value.write, false);
    const reSync = await postHostBridge(daemon, '/host/plugins/fs-grants', {
      pluginId: 'community.bulk-auto',
      action: 'get'
    });
    assert.equal(reSync.body.writePaths.includes(path.resolve(ws2)), false);
  } finally {
    await daemon.stop().catch(() => {});
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
