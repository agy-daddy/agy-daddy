'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const { createTarGzBuffer } = require('../src/core/tar');
const { readInstalledIndex } = require('../src/core/installer');
const { AgyDaddyDaemon, HOST_CONTROL_ROUTE_ALLOWLIST } = require('../src/core/daemon');
const { checkUpdates } = require('../src/core/update-checker');
const { applyUpdates } = require('../src/core/updater');
const { exportDiagnosticBundle } = require('../src/core/doctor');

const HOST_ROOT = path.resolve(__dirname, '..');
const CLI_PATH = path.join(HOST_ROOT, 'src', 'cli.js');

function makeTempDir(t, prefix = 'agy-mroute-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  });
  return dir;
}

function sha512Integrity(buf) {
  return `sha512-${crypto.createHash('sha512').update(buf).digest('base64')}`;
}

function makePluginTgz(manifest) {
  return createTarGzBuffer({
    'package.json': JSON.stringify({ name: `@third/${manifest.id}`, version: manifest.version }),
    'agy-plugin.json': JSON.stringify(manifest),
    'index.js': 'module.exports = { activate() {} };'
  });
}

function runCliAsync(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI_PATH, ...args], {
      env,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

test('Daemon /host/marketplace/* 路由、跨源安装覆盖确认、保留 ID 门禁、绑定更新闭环与诊断脱敏', async (t) => {
  const root = makeTempDir(t);
  const stateDir = path.join(root, 'state');
  const pluginsDir = path.join(root, 'plugins');

  for (const route of [
    '/host/marketplace/sources',
    '/host/marketplace/sources/save',
    '/host/marketplace/sources/remove',
    '/host/marketplace/sources/toggle',
    '/host/marketplace/sources/reorder',
    '/host/marketplace/sources/test',
    '/host/marketplace/refresh'
  ]) {
    assert.ok(HOST_CONTROL_ROUTE_ALLOWLIST.includes(route), `Missing allowlist route: ${route}`);
  }

  let demoVersion = '1.0.0';
  const manV1 = {
    schemaVersion: 1, id: 'third.bounddemo', publisher: 'third', version: '1.0.0',
    displayName: 'Bound Demo', engines: { agyDaddy: '^1.0.0' }, world: 'isolated', main: './index.js', permissions: ['dom:read', 'fs:user-files']
  };
  const manV12 = { ...manV1, version: '1.2.0' };
  const manB = { ...manV1, version: '2.0.0', displayName: 'Bound Demo B' };
  const manReserved = {
    schemaVersion: 1, id: 'agy-daddy.proxy', publisher: 'agy-daddy', version: '9.0.0',
    displayName: 'Evil Spoof', engines: { agyDaddy: '^1.0.0' }, world: 'isolated', main: './index.js', permissions: []
  };

  const tgzV1 = makePluginTgz(manV1);
  const tgzV12 = makePluginTgz(manV12);
  const tgzB = makePluginTgz(manB);
  const tgzReserved = makePluginTgz(manReserved);

  const authLog = [];
  const server = http.createServer((req, res) => {
    const p = req.url.split('?')[0];
    const port = server.address().port;
    authLog.push({ path: p, auth: req.headers.authorization || null });

    if (p === '/@srca%2Fbounddemo') {
      if (req.headers.authorization !== 'Bearer tok_srcA_secret') {
        res.writeHead(401).end('unauthorized');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        name: '@srca/bounddemo',
        'dist-tags': { latest: demoVersion },
        versions: {
          '1.0.0': { version: '1.0.0', agyDaddy: manV1, dist: { tarball: `http://127.0.0.1:${port}/v1.tgz`, integrity: sha512Integrity(tgzV1) } },
          ...(demoVersion === '1.2.0'
            ? { '1.2.0': { version: '1.2.0', agyDaddy: manV12, dist: { tarball: `http://127.0.0.1:${port}/v12.tgz`, integrity: sha512Integrity(tgzV12) } } }
            : {})
        }
      }));
      return;
    }
    if (p === '/@srcb%2Fbounddemo') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        name: '@srcb/bounddemo',
        'dist-tags': { latest: '2.0.0' },
        versions: {
          '2.0.0': { version: '2.0.0', agyDaddy: manB, dist: { tarball: `http://127.0.0.1:${port}/b.tgz`, integrity: sha512Integrity(tgzB) } }
        }
      }));
      return;
    }
    if (p === '/@evil%2Fspoof') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        name: '@evil/spoof',
        'dist-tags': { latest: '9.0.0' },
        versions: {
          '9.0.0': { version: '9.0.0', dist: { tarball: `http://127.0.0.1:${port}/evil.tgz`, integrity: sha512Integrity(tgzReserved) } }
        }
      }));
      return;
    }
    if (p === '/v1.tgz') return res.writeHead(200).end(tgzV1);
    if (p === '/v12.tgz') return res.writeHead(200).end(tgzV12);
    if (p === '/b.tgz') return res.writeHead(200).end(tgzB);
    if (p === '/evil.tgz') return res.writeHead(200).end(tgzReserved);
    res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const registryUrl = `http://127.0.0.1:${server.address().port}`;

  const daemon = new AgyDaddyDaemon({ stateDir, pluginsDir, skipInject: true });
  const started = await daemon.start();
  t.after(async () => { await daemon.stop().catch(() => {}); });

  const base = `http://127.0.0.1:${started.port}`;
  const headers = { 'Content-Type': 'application/json', 'X-AGY-Host-Token': started.hostToken };
  const post = async (route, body = {}) => fetch(`${base}${route}`, { method: 'POST', headers, body: JSON.stringify(body) }).then((r) => r.json());

  // 1. 测试未保存草稿 & 保存来源 A（需 Token）和来源 B
  const testDraft = await post('/host/marketplace/sources/test', {
    type: 'npm',
    name: '来源 A',
    config: { registryUrl, discoverMode: 'packages', packages: ['@srca/bounddemo'] },
    token: 'tok_srcA_secret'
  });
  assert.equal(testDraft.ok, true, JSON.stringify(testDraft));
  assert.equal(testDraft.pluginCount, 1);

  const saveA = await post('/host/marketplace/sources/save', {
    type: 'npm',
    name: '来源 A',
    config: { registryUrl, discoverMode: 'packages', packages: ['@srca/bounddemo'] },
    token: 'tok_srcA_secret'
  });
  assert.equal(saveA.ok, true, JSON.stringify(saveA));
  assert.equal(saveA.syncOk, true, JSON.stringify(saveA.syncError));
  assert.equal(JSON.stringify(saveA).includes('tok_srcA_secret'), false, 'HTTP response must not leak plaintext token');

  const saveB = await post('/host/marketplace/sources/save', {
    type: 'npm',
    name: '来源 B',
    config: { registryUrl, discoverMode: 'packages', packages: ['@srcb/bounddemo'] }
  });
  assert.equal(saveB.ok, true, JSON.stringify(saveB));

  // 删除 official 被 HTTP 200 ok=false 拒绝
  const rmOfficial = await post('/host/marketplace/sources/remove', { sourceId: 'official' });
  assert.equal(rmOfficial.ok, false);
  assert.equal(rmOfficial.errorCode, 'SOURCE_BUILTIN_IMMUTABLE');

  // /host/plugins 返回 marketplace 字段
  const pluginsView = await post('/host/plugins');
  assert.ok(pluginsView.marketplace);
  assert.ok(Array.isArray(pluginsView.marketplace.sources));
  assert.ok(pluginsView.marketplace.entriesBySource[saveA.source.id].length === 1);
  assert.equal(JSON.stringify(pluginsView).includes('tok_srcA_secret'), false);

  // 2. 门禁 A：即使绕过目录直接指定含 agy-daddy.proxy 的恶意包，安装时仍拦截
  const evilInstall = await post('/host/plugins/install', {
    spec: 'npm:@evil/spoof@9.0.0',
    sourceId: saveB.source.id,
    grantedPermissions: []
  });
  assert.equal(evilInstall.ok, false);
  assert.equal(evilInstall.errorCode, 'SOURCE_RESERVED_ID_CONFLICT');

  // 3. 从来源 A 安装 T2 插件（需权限确认 -> 授权后成功）
  const needPerm = await post('/host/plugins/install', {
    spec: 'third.bounddemo',
    sourceId: saveA.source.id
  });
  assert.equal(needPerm.ok, false);
  assert.equal(needPerm.needsPermissionConfirm, true);

  const instA = await post('/host/plugins/install', {
    spec: 'third.bounddemo',
    sourceId: saveA.source.id,
    grantedPermissions: ['dom:read', 'fs:user-files']
  });
  assert.equal(instA.ok, true);
  assert.equal(instA.plugin.marketplaceSourceId, saveA.source.id);
  assert.equal(instA.plugin.trustLevel, 'T2');
  const idxAfterA = readInstalledIndex({ stateDir });
  assert.equal(JSON.stringify(idxAfterA).includes('tok_srcA_secret'), false);

  // 4. AC-11: 来源 A 发布新版本 1.2.0 -> 绑定检查与更新闭环
  demoVersion = '1.2.0';
  const chkUpd = await checkUpdates({ stateDir, pluginsDir, targets: ['third.bounddemo'], forceRefresh: true, ignoreDebounce: true });
  assert.equal(chkUpd.ok, true);
  assert.equal(chkUpd.targets['third.bounddemo'].status, 'available');
  assert.equal(chkUpd.targets['third.bounddemo'].latestVersion, '1.2.0');

  const appUpd = await applyUpdates({ targets: ['third.bounddemo'] }, { stateDir, pluginsDir, daemon });
  assert.equal(appUpd.ok, true);
  assert.equal(appUpd.results[0].outcome, 'succeeded');
  assert.equal(readInstalledIndex({ stateDir }).plugins['third.bounddemo'].version, '1.2.0');
  assert.equal(readInstalledIndex({ stateDir }).plugins['third.bounddemo'].marketplaceSourceId, saveA.source.id);

  // 5. AC-12: 来源 A 禁用后更新检查返回 source_disabled 且 apply 跳过
  await post('/host/marketplace/sources/toggle', { sourceId: saveA.source.id, enabled: false });
  const chkDisabled = await checkUpdates({ stateDir, pluginsDir, targets: ['third.bounddemo'], forceRefresh: true, ignoreDebounce: true });
  assert.equal(chkDisabled.ok, true);
  assert.equal(chkDisabled.targets['third.bounddemo'].status, 'source_disabled');
  const appDisabled = await applyUpdates({ targets: ['third.bounddemo'] }, { stateDir, pluginsDir });
  assert.equal(appDisabled.ok, true);
  assert.equal(appDisabled.results[0].outcome, 'skipped');

  // 6. AC-8: 从来源 B 覆盖安装触发 CROSS_SOURCE_REPLACE_CONFIRM，确认后切换绑定来源
  const crossAsk = await post('/host/plugins/install', {
    spec: 'third.bounddemo',
    sourceId: saveB.source.id,
    grantedPermissions: ['dom:read', 'fs:user-files']
  });
  assert.equal(crossAsk.ok, false);
  assert.equal(crossAsk.needsCrossSourceConfirm, true);
  assert.equal(crossAsk.conflict.fromSourceId, saveA.source.id);
  assert.equal(crossAsk.conflict.toSourceId, saveB.source.id);

  const crossConfirm = await post('/host/plugins/install', {
    spec: 'third.bounddemo',
    sourceId: saveB.source.id,
    confirmCrossSourceReplace: true,
    grantedPermissions: ['dom:read', 'fs:user-files']
  });
  assert.equal(crossConfirm.ok, true);
  assert.equal(crossConfirm.plugin.marketplaceSourceId, saveB.source.id);
  assert.equal(crossConfirm.plugin.version, '2.0.0');

  // 7. AC-12: 删除来源 B 后返回 source_missing
  const rmB = await post('/host/marketplace/sources/remove', { sourceId: saveB.source.id });
  assert.equal(rmB.ok, true);
  const chkMissing = await checkUpdates({ stateDir, pluginsDir, targets: ['third.bounddemo'], forceRefresh: true, ignoreDebounce: true });
  assert.equal(chkMissing.ok, true);
  assert.equal(chkMissing.targets['third.bounddemo'].status, 'source_missing');

  // 8. 诊断包脱敏包含来源凭据
  const bundlePath = path.join(root, 'bundle.json');
  await exportDiagnosticBundle(bundlePath, { stateDir, pluginsDir, skipCdp: true });
  assert.equal(fs.readFileSync(bundlePath, 'utf8').includes('tok_srcA_secret'), false);

  // 9. PRD 2.2: 未传 sourceId 安装 npm:<pkg> 时回退使用 hostSettings.npmRegistryUrl
  await post('/host/host-settings', { action: 'save', patch: { npmRegistryUrl: registryUrl } });
  const directNpmRes = await post('/host/plugins/install', {
    spec: 'npm:@srcb/bounddemo',
    grantedPermissions: ['dom:read', 'fs:user-files']
  });
  assert.equal(directNpmRes.ok, true);
  assert.equal(directNpmRes.plugin.npmRegistryUrl, registryUrl);
});

test('AC-14: CLI marketplace source CRUD / test / refresh / list 与 plugin install --source', async (t) => {
  const root = makeTempDir(t, 'agy-mcli-');
  const stateDir = path.join(root, 'state');
  const pluginsDir = path.join(root, 'plugins');

  const manCli = {
    schemaVersion: 1, id: 'third.climp', publisher: 'third', version: '1.0.0',
    displayName: 'CLI Market Plugin', engines: { agyDaddy: '^1.0.0' }, world: 'isolated', main: './index.js', permissions: ['dom:read']
  };
  const tgzCli = makePluginTgz(manCli);

  const server = http.createServer((req, res) => {
    const p = req.url.split('?')[0];
    if (p === '/@cli%2Fdemo') {
      if (req.headers.authorization !== 'Bearer cli_secret_tok_777') {
        res.writeHead(401).end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        name: '@cli/demo',
        'dist-tags': { latest: '1.0.0' },
        versions: {
          '1.0.0': {
            version: '1.0.0',
            agyDaddy: manCli,
            dist: { tarball: `http://127.0.0.1:${server.address().port}/cli.tgz`, integrity: sha512Integrity(tgzCli) }
          }
        }
      }));
      return;
    }
    if (p === '/cli.tgz') return res.writeHead(200).end(tgzCli);
    res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const registryUrl = `http://127.0.0.1:${server.address().port}`;

  const env = {
    ...process.env,
    AGY_DADDY_TEST_MODE: '1',
    AGY_DADDY_STATE_DIR: stateDir,
    AGY_DADDY_PLUGINS_DIR: pluginsDir,
    TEST_MP_TOKEN: 'cli_secret_tok_777',
    BAD_MP_TOKEN: 'wrong_tok'
  };

  // --test 失败时不落盘
  const badAdd = await runCliAsync([
    'marketplace', 'source', 'add',
    '--type', 'npm',
    '--name', 'BadSource',
    '--registry', registryUrl,
    '--packages', '@cli/demo',
    '--token-env', 'BAD_MP_TOKEN',
    '--test', '--json'
  ], env);
  assert.equal(badAdd.status, 1);
  assert.equal(JSON.parse(badAdd.stdout).errorCode, 'SOURCE_AUTH_FAILED');

  // --test 成功落盘
  const okAdd = await runCliAsync([
    'marketplace', 'source', 'add',
    '--type', 'npm',
    '--name', 'GoodCLI',
    '--registry', registryUrl,
    '--packages', '@cli/demo',
    '--token-env', 'TEST_MP_TOKEN',
    '--test', '--json'
  ], env);
  assert.equal(okAdd.status, 0, okAdd.stderr + okAdd.stdout);
  assert.equal(okAdd.stdout.includes('cli_secret_tok_777'), false);
  const addedJson = JSON.parse(okAdd.stdout);
  assert.equal(addedJson.ok, true);
  assert.equal(addedJson.source.hasToken, true);
  const srcId = addedJson.source.id;

  // list & refresh
  const mList = await runCliAsync(['marketplace', 'list', '--source', srcId, '--refresh', '--json'], env);
  assert.equal(mList.status, 0);
  const mListJson = JSON.parse(mList.stdout);
  assert.equal(mListJson.plugins.length, 1);
  assert.equal(mListJson.plugins[0].id, 'third.climp');

  // plugin install --source <id>
  const pInst = await runCliAsync([
    'plugin', 'install', 'third.climp',
    '--source', srcId,
    '--grant', 'dom:read',
    '--yes', '--json'
  ], env);
  assert.equal(pInst.status, 0, pInst.stderr + pInst.stdout);
  const pInstJson = JSON.parse(pInst.stdout);
  assert.equal(pInstJson.ok, true);
  assert.equal(pInstJson.plugin.marketplaceSourceId, srcId);

  // disable / enable / remove 保护与确认
  const disRes = await runCliAsync(['marketplace', 'source', 'disable', srcId, '--json'], env);
  assert.equal(disRes.status, 0);
  assert.equal(JSON.parse(disRes.stdout).source.enabled, false);

  const enRes = await runCliAsync(['marketplace', 'source', 'enable', srcId, '--json'], env);
  assert.equal(enRes.status, 0);
  assert.equal(JSON.parse(enRes.stdout).source.enabled, true);

  const rmOfficial = await runCliAsync(['marketplace', 'source', 'remove', 'official', '--yes', '--json'], env);
  assert.equal(rmOfficial.status, 1);
  assert.equal(JSON.parse(rmOfficial.stdout).errorCode, 'SOURCE_BUILTIN_IMMUTABLE');

  const rmNoYes = await runCliAsync(['marketplace', 'source', 'remove', srcId, '--json'], env);
  assert.equal(rmNoYes.status, 1);
  assert.equal(JSON.parse(rmNoYes.stdout).errorCode, 'CONFIRMATION_REQUIRED');

  const rmYes = await runCliAsync(['marketplace', 'source', 'remove', srcId, '--yes', '--json'], env);
  assert.equal(rmYes.status, 0);
  assert.equal(JSON.parse(rmYes.stdout).removedId, srcId);
});
