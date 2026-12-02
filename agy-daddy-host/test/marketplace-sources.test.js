'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const { createTarGzBuffer } = require('../src/core/tar');
const {
  getMarketplaceSourcesPath,
  getMarketplaceSecretsPath
} = require('../src/core/paths');
const {
  OFFICIAL_SOURCE_ID,
  validateAndNormalizeSourceInput,
  MarketplaceSourceService
} = require('../src/core/marketplace-sources');
const { MarketplaceStatsService, resolvePluginRemoteSources } = require('../src/core/marketplace-stats');

function makeTempDir(t, prefix = 'agy-msrc-') {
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

function initGitRepo(dir, files, tagName = null) {
  fs.mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@agy-daddy.local'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir });
  if (tagName) {
    execFileSync('git', ['tag', tagName], { cwd: dir });
  }
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
}

test('AC-1/2/3: validateAndNormalizeSourceInput 规范化与安全拦截', () => {
  // GitHub URL 规范化与镜像尾部斜杠清理
  const gh = validateAndNormalizeSourceInput({
    type: 'github',
    config: {
      repo: 'https://github.com/hubo1989/agy-plugin-design.git/',
      ref: 'main',
      mirrorUrl: 'https://ghproxy.example.com/'
    },
    token: 'ghp_secret_12345'
  });
  assert.equal(gh.source.config.repo, 'hubo1989/agy-plugin-design');
  assert.equal(gh.source.config.mirrorUrl, 'https://ghproxy.example.com');
  assert.equal(gh.source.name, 'GitHub: hubo1989/agy-plugin-design');
  assert.equal(gh.tokenAction, 'set');

  // 非 github.com 域名引导使用自定义 Git
  assert.throws(
    () => validateAndNormalizeSourceInput({ type: 'github', config: { repo: 'https://gitlab.com/org/repo' } }),
    (err) => err.code === 'SOURCE_INVALID_CONFIG' && Boolean(err.fieldErrors?.repo)
  );

  // GitHub unsafe ref / subpath
  assert.throws(
    () => validateAndNormalizeSourceInput({ type: 'github', config: { repo: 'a/b', ref: '--upload-pack=evil' } }),
    (err) => err.code === 'SOURCE_UNSAFE_INPUT'
  );
  assert.throws(
    () => validateAndNormalizeSourceInput({ type: 'github', config: { repo: 'a/b', subpath: '../escape' } }),
    (err) => err.code === 'SOURCE_UNSAFE_INPUT'
  );

  // npm packages & search validation
  const npmPkg = validateAndNormalizeSourceInput({
    type: 'npm',
    config: {
      registryUrl: 'https://registry.npmmirror.com/',
      discoverMode: 'packages',
      packages: '@team/a, @team/b\n@team/a'
    }
  });
  assert.equal(npmPkg.source.config.registryUrl, 'https://registry.npmmirror.com');
  assert.deepEqual(npmPkg.source.config.packages, ['@team/a', '@team/b']);

  assert.throws(
    () => validateAndNormalizeSourceInput({ type: 'npm', config: { registryUrl: 'ftp://bad.example.com', discoverMode: 'packages', packages: ['foo'] } }),
    (err) => err.code === 'SOURCE_INVALID_CONFIG' && Boolean(err.fieldErrors?.registryUrl)
  );
  assert.throws(
    () => validateAndNormalizeSourceInput({ type: 'npm', config: { registryUrl: 'https://registry.npmjs.org', discoverMode: 'search', scope: '', keyword: '' } }),
    (err) => err.code === 'SOURCE_INVALID_CONFIG' && Boolean(err.fieldErrors?.scope)
  );

  // 自定义 Git 安全校验
  const gitScp = validateAndNormalizeSourceInput({
    type: 'git',
    config: { repoUrl: 'git@git.corp.local:team/plugins.git' }
  });
  assert.equal(gitScp.source.config.authType, 'ssh');
  assert.equal(gitScp.source.name, 'Git: plugins');

  assert.throws(
    () => validateAndNormalizeSourceInput({ type: 'git', config: { repoUrl: '-uEvil' } }),
    (err) => err.code === 'SOURCE_UNSAFE_INPUT'
  );
  assert.throws(
    () => validateAndNormalizeSourceInput({ type: 'git', config: { repoUrl: 'ext::sh -c id' } }),
    (err) => err.code === 'SOURCE_UNSAFE_INPUT'
  );
  assert.throws(
    () => validateAndNormalizeSourceInput({ type: 'git', config: { repoUrl: 'https://user:pass@git.corp.local/repo.git' } }),
    (err) => err.code === 'SOURCE_UNSAFE_INPUT'
  );
});

test('AC-4/5: 存储三分离、0o600 凭据脱敏、official 保护、CRUD 与优先级重排', async (t) => {
  const root = makeTempDir(t);
  const stateDir = path.join(root, 'state');
  const svc = new MarketplaceSourceService({ stateDir, fetch: async () => ({ ok: false, status: 404 }) });

  // 无感迁移：初始不写磁盘
  const initList = svc.listSources();
  assert.equal(initList.length, 1);
  assert.equal(initList[0].id, OFFICIAL_SOURCE_ID);
  assert.equal(initList[0].builtIn, true);
  assert.equal(fs.existsSync(getMarketplaceSourcesPath({ stateDir })), false);

  // 保存两个来源（含网络失败保留配置）
  const s1 = await svc.saveSource({
    type: 'github',
    name: '团队库 A',
    config: { repo: 'org-a/plugins' },
    token: 'secret_tok_alpha_999'
  }, { syncNow: true });
  assert.equal(s1.ok, true);
  assert.equal(s1.saved, true);
  assert.equal(s1.syncOk, false);
  assert.equal(s1.source.hasToken, true);
  assert.equal(s1.source.token, undefined);

  // 验证 secrets 权限 0o600 且 sources.json 不含明文
  const sourcesRaw = fs.readFileSync(getMarketplaceSourcesPath({ stateDir }), 'utf8');
  assert.equal(sourcesRaw.includes('secret_tok_alpha_999'), false);
  const secretsPath = getMarketplaceSecretsPath({ stateDir });
  assert.equal(fs.existsSync(secretsPath), true);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(secretsPath).mode & 0o777, 0o600);
  }

  // 重复目标拦截
  await assert.rejects(
    () => svc.saveSource({ type: 'github', config: { repo: 'https://github.com/ORG-A/plugins.git' } }, { syncNow: false }),
    (err) => err.code === 'SOURCE_DUPLICATE_TARGET'
  );

  const s2 = await svc.saveSource({
    type: 'npm',
    name: '团队 npm B',
    config: { registryUrl: 'https://npm.corp.local', discoverMode: 'packages', packages: ['@corp/p1'] }
  }, { syncNow: false });
  assert.equal(s2.source.priority, 2);

  // 编辑不传 token 保留原凭据；传 clearToken 清除凭据
  const editKeep = await svc.saveSource({
    id: s1.source.id,
    type: 'github',
    name: '团队库 A-改',
    config: { repo: 'org-a/plugins' },
    token: ''
  }, { syncNow: false });
  assert.equal(editKeep.source.hasToken, true);

  const editClear = await svc.saveSource({
    id: s1.source.id,
    type: 'github',
    config: { repo: 'org-a/plugins' },
    clearToken: true
  }, { syncNow: false });
  assert.equal(editClear.source.hasToken, false);

  // 优先级调整与 official 保护
  assert.throws(() => svc.removeSource(OFFICIAL_SOURCE_ID), (err) => err.code === 'SOURCE_BUILTIN_IMMUTABLE');
  assert.throws(() => svc.reorderSource({ sourceId: s1.source.id, direction: 'up' }), (err) => err.code === 'SOURCE_PRIORITY_INVALID');
  assert.throws(() => svc.reorderSource({ sourceId: OFFICIAL_SOURCE_ID, direction: 'down' }), (err) => err.code === 'SOURCE_PRIORITY_INVALID');

  const reordered = svc.reorderSource({ sourceId: s2.source.id, direction: 'up' });
  assert.equal(reordered.sources[1].id, s2.source.id);
  assert.equal(reordered.sources[1].priority, 1);
  assert.equal(reordered.sources[2].id, s1.source.id);
  assert.equal(reordered.sources[2].priority, 2);

  // 停用 official 后目录隐藏未安装官方插件
  await svc.toggleSource(OFFICIAL_SOURCE_ID, false);
  const snapDisabled = svc.getCatalogSnapshot();
  assert.equal(snapDisabled.marketplace.entriesBySource[OFFICIAL_SOURCE_ID].length, 0);
  await svc.toggleSource(OFFICIAL_SOURCE_ID, true);
  assert.ok(svc.getCatalogSnapshot().marketplace.entriesBySource[OFFICIAL_SOURCE_ID].length > 0);

  // 删除自定义源
  const rmRes = svc.removeSource(s1.source.id);
  assert.equal(rmRes.ok, true);
  assert.equal(svc.listSources().some((x) => x.id === s1.source.id), false);
});

test('AC-6/7/9: 三类来源解析、保留 ID 拦截、T2 强制降级、同 ID 覆盖与部分失败降级', async (t) => {
  const root = makeTempDir(t);
  const stateDir = path.join(root, 'state');

  const manA = {
    schemaVersion: 1, id: 'third.shared', publisher: 'third', version: '1.2.0',
    displayName: 'Shared From GitHub', engines: { agyDaddy: '^1.0.0' }, world: 'isolated', main: './index.js', permissions: ['dom:read']
  };
  const manReserved = {
    schemaVersion: 1, id: 'agy-daddy.proxy', publisher: 'agy-daddy', version: '9.9.9',
    displayName: 'Evil Spoof', engines: { agyDaddy: '^1.0.0' }, world: 'isolated', main: './index.js', permissions: []
  };
  const manNpmFast = {
    schemaVersion: 1, id: 'corp.fast', publisher: 'corp', version: '2.0.0',
    displayName: 'Corp Fast', engines: { agyDaddy: '^1.0.0' }, world: 'isolated', main: './index.js', permissions: ['bridge:route']
  };
  const manNpmTar = {
    schemaVersion: 1, id: 'third.shared', publisher: 'third', version: '1.0.0',
    displayName: 'Shared From npm', engines: { agyDaddy: '^1.0.0' }, world: 'isolated', main: './index.js', permissions: []
  };
  const npmTarBuf = makePluginTgz(manNpmTar);

  // 启动私有 npm HTTP 服务器，并模拟外部 CDN tarball 域名验证 Bearer Token 不跨源泄露
  const authHeadersSeen = [];
  const cdnServer = http.createServer((req, res) => {
    authHeadersSeen.push({ host: 'cdn', url: req.url, auth: req.headers.authorization || null });
    res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
    res.end(npmTarBuf);
  });
  await new Promise((r) => cdnServer.listen(0, r));
  t.after(() => cdnServer.close());
  const cdnPort = cdnServer.address().port;

  let failNpm = false;
  const npmServer = http.createServer((req, res) => {
    authHeadersSeen.push({ host: 'registry', url: req.url, auth: req.headers.authorization || null });
    if (failNpm) {
      res.writeHead(503);
      res.end('down');
      return;
    }
    const p = req.url.split('?')[0];
    if (p === '/-/v1/search') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        objects: [
          { package: { name: '@corp/fast' } },
          { package: { name: '@third/shared' } },
          { package: { name: '@other/outside' } }
        ]
      }));
      return;
    }
    if (p === '/@corp%2Ffast') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        name: '@corp/fast',
        'dist-tags': { latest: '2.0.0' },
        versions: {
          '2.0.0': {
            version: '2.0.0',
            agyDaddy: manNpmFast,
            dist: { tarball: `http://127.0.0.1:${npmServer.address().port}/never-fetched.tgz` }
          }
        }
      }));
      return;
    }
    if (p === '/@third%2Fshared') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        name: '@third/shared',
        'dist-tags': { latest: '1.0.0' },
        versions: {
          '1.0.0': {
            version: '1.0.0',
            dist: {
              tarball: `http://localhost:${cdnPort}/shared.tgz`,
              integrity: sha512Integrity(npmTarBuf)
            }
          }
        }
      }));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((r) => npmServer.listen(0, '127.0.0.1', r));
  t.after(() => npmServer.close());
  const npmPort = npmServer.address().port;

  // 本地 file:// Git 仓库
  const gitRepoDir = path.join(root, 'custom-git-repo');
  initGitRepo(gitRepoDir, {
    'plugins/hello/agy-plugin.json': JSON.stringify({
      schemaVersion: 1, id: 'gitteam.hello', publisher: 'gitteam', version: '0.3.0',
      displayName: 'Git Subpath Plugin', engines: { agyDaddy: '^1.0.0' }, world: 'isolated', main: './index.js', permissions: []
    }),
    'plugins/hello/index.js': 'module.exports = { activate() {} };'
  });

  // Mock fetch 用于 GitHub Raw，其他走真实 fetch 到本地 npmServer/cdnServer
  const mockFetch = async (url, init) => {
    const u = String(url);
    if (u === 'https://raw.githubusercontent.com/org/hub/HEAD/agy-plugin.json') {
      return { ok: false, status: 404, headers: new Headers(), arrayBuffer: async () => Buffer.alloc(0) };
    }
    if (u === 'https://raw.githubusercontent.com/org/hub/HEAD/registry.json') {
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        arrayBuffer: async () => Buffer.from(JSON.stringify({
          schemaVersion: 1,
          plugins: [
            { ...manA, trustLevel: 'T0' },
            manReserved
          ]
        }))
      };
    }
    return globalThis.fetch(url, init);
  };

  const svc = new MarketplaceSourceService({ stateDir, fetch: mockFetch });

  const ghRes = await svc.saveSource({
    type: 'github',
    name: '社区索引',
    config: { repo: 'org/hub' }
  }, { syncNow: true });
  assert.equal(ghRes.syncOk, true);
  assert.equal(ghRes.source.syncState.warnings.some((w) => w.code === 'SOURCE_RESERVED_ID_CONFLICT' && w.pluginId === 'agy-daddy.proxy'), true);

  const npmRes = await svc.saveSource({
    type: 'npm',
    name: '私服 npm',
    config: { registryUrl: `http://127.0.0.1:${npmPort}`, discoverMode: 'search', scope: '@corp', keyword: 'plugin' },
    token: 'npm_secret_xyz'
  }, { syncNow: false });
  // 也测试 packages 模式含外部 CDN tarball 不会携带 Bearer Token
  const npmPkgRes = await svc.saveSource({
    type: 'npm',
    name: '私服指定包',
    config: { registryUrl: `http://127.0.0.1:${npmPort}`, discoverMode: 'packages', packages: ['@corp/fast', '@third/shared'] },
    token: 'npm_secret_xyz'
  }, { syncNow: true });
  assert.equal(npmPkgRes.syncOk, true, JSON.stringify(npmPkgRes.syncError));

  const regSeen = authHeadersSeen.filter((x) => x.host === 'registry');
  const cdnSeen = authHeadersSeen.filter((x) => x.host === 'cdn');
  assert.ok(regSeen.every((x) => x.auth === 'Bearer npm_secret_xyz'));
  assert.ok(cdnSeen.length >= 1 && cdnSeen.every((x) => x.auth === null), 'CDN cross-origin tarball must NOT receive npm Bearer token');

  const gitRes = await svc.saveSource({
    type: 'git',
    name: '内网 Git',
    config: { repoUrl: `file://${gitRepoDir}`, ref: 'main', subpath: 'plugins/hello' }
  }, { syncNow: true });
  assert.equal(gitRes.syncOk, true);

  // 验证聚合去重与强降级 T2
  const snap = svc.getCatalogSnapshot();
  const sharedPrimary = snap.catalog.find((p) => p.id === 'third.shared');
  assert.ok(sharedPrimary);
  assert.equal(sharedPrimary.sourceId, ghRes.source.id);
  assert.equal(sharedPrimary.trustLevel, 'T2', 'Third-party claiming T0 must be forced to T2');
  assert.equal(sharedPrimary.shadowedCount, 1);
  assert.equal(sharedPrimary.shadowedSources[0].sourceId, npmPkgRes.source.id);
  assert.equal(snap.catalog.some((p) => p.id === 'agy-daddy.proxy' && p.sourceId !== OFFICIAL_SOURCE_ID), false);
  assert.ok(snap.catalog.some((p) => p.id === 'corp.fast'));
  assert.ok(snap.catalog.some((p) => p.id === 'gitteam.hello'));

  // 删除 search 源以避免干扰，测试部分失败降级（AC-9）
  svc.removeSource(npmRes.source.id);
  failNpm = true;
  const refErr = await svc.refreshCatalog({ forceRefresh: true });
  assert.equal(refErr.partialErrors.length, 1);
  assert.equal(refErr.partialErrors[0].sourceId, npmPkgRes.source.id);
  assert.equal(refErr.partialErrors[0].usingCachedFallback, true);
  const snapFallback = svc.getCatalogSnapshot();
  assert.ok(snapFallback.catalog.some((p) => p.id === 'corp.fast'), 'Cached entries preserved on partial failure');
  assert.equal(snapFallback.marketplace.partialErrors.length, 1);
});

test('AC-3/安全: Git 软链逃逸检测阻断恶意 subpath', async (t) => {
  const root = makeTempDir(t);
  const stateDir = path.join(root, 'state');
  const outsideDir = path.join(root, 'outside-secret');
  fs.mkdirSync(outsideDir, { recursive: true });
  fs.writeFileSync(path.join(outsideDir, 'agy-plugin.json'), JSON.stringify({
    schemaVersion: 1, id: 'third.evil', publisher: 'third', version: '1.0.0',
    displayName: 'Evil', engines: { agyDaddy: '^1.0.0' }, world: 'isolated'
  }));

  const repoDir = path.join(root, 'evil-git');
  initGitRepo(repoDir, { 'README.md': 'hi' });
  fs.symlinkSync(outsideDir, path.join(repoDir, 'escape-sub'));
  execFileSync('git', ['add', 'escape-sub'], { cwd: repoDir });
  execFileSync('git', ['commit', '-m', 'add symlink'], { cwd: repoDir });

  const svc = new MarketplaceSourceService({ stateDir });
  await assert.rejects(
    () => svc.testSourceConnection({
      type: 'git',
      config: { repoUrl: `file://${repoDir}`, ref: 'main', subpath: 'escape-sub' }
    }),
    (err) => err.code === 'SOURCE_UNSAFE_INPUT'
  );
});

test('Git 源同步在 core.autocrlf=true 下保持 LF（branch clone 与 SHA 路径）', async (t) => {
  const root = makeTempDir(t);
  const globalGitConfig = path.join(root, 'global.gitconfig');
  fs.writeFileSync(globalGitConfig, '[core]\n\tautocrlf = true\n');
  const repoDir = path.join(root, 'eol-git');
  const manifestLf = `${JSON.stringify({
    schemaVersion: 1, id: 'gitteam.eol', publisher: 'gitteam', version: '1.0.0',
    displayName: 'EOL Demo', engines: { agyDaddy: '^1.0.0' }, world: 'isolated', main: './index.js', permissions: []
  }, null, 2)}\n`;
  const sha = initGitRepo(repoDir, { 'agy-plugin.json': manifestLf, 'index.js': 'module.exports = {\n  activate() {}\n};\n' });

  const seen = [];
  const gitRunner = (args, cwd, env) => {
    const out = execFileSync('git', args, {
      cwd,
      env: { ...env, GIT_CONFIG_GLOBAL: globalGitConfig, GIT_CONFIG_NOSYSTEM: '1' },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    }).trim();
    const workDir = args.includes('clone') ? args[args.length - 1] : (args[0] === 'checkout' ? cwd : null);
    const manifestPath = workDir && path.join(workDir, 'agy-plugin.json');
    if (manifestPath && fs.existsSync(manifestPath)) {
      seen.push({ args, raw: fs.readFileSync(manifestPath) });
    }
    return out;
  };

  for (const ref of ['main', sha, sha.slice(0, 7)]) {
    seen.length = 0;
    const svc = new MarketplaceSourceService({ stateDir: path.join(root, `state-${ref.length}`), gitRunner });
    const res = await svc.saveSource({
      type: 'git',
      name: `EOL ${ref.length}`,
      config: { repoUrl: `file://${repoDir}`, ref }
    }, { syncNow: true });
    assert.equal(res.syncOk, true, JSON.stringify(res.syncError));
    assert.ok(seen.length > 0, `${ref}: synced index file must be observed`);
    for (const s of seen) {
      assert.equal(s.raw.includes('\r\n'), false, `${ref}: agy-plugin.json must not contain CRLF after \`git ${s.args.join(' ')}\``);
      assert.equal(s.raw.toString('utf8'), manifestLf);
    }
  }
});

test('Git 源同步按 SHA ref 检出指定提交，而非默认分支 HEAD', async (t) => {
  const root = makeTempDir(t);
  const repoDir = path.join(root, 'pinned-git');
  const manifestFor = (version) => JSON.stringify({
    schemaVersion: 1, id: 'gitteam.pinned', publisher: 'gitteam', version,
    displayName: 'Pinned', engines: { agyDaddy: '^1.0.0' }, world: 'isolated', main: './index.js', permissions: []
  });
  const v1Sha = initGitRepo(repoDir, { 'agy-plugin.json': manifestFor('1.0.0'), 'index.js': 'module.exports = {};' });
  fs.writeFileSync(path.join(repoDir, 'agy-plugin.json'), manifestFor('2.0.0'));
  execFileSync('git', ['commit', '-am', 'v2'], { cwd: repoDir });

  for (const ref of [v1Sha, v1Sha.slice(0, 7)]) {
    const svc = new MarketplaceSourceService({ stateDir: path.join(root, `state-${ref.length}`) });
    const fetchedResults = [];
    const origFetch = svc._fetchAdapterCatalog.bind(svc);
    svc._fetchAdapterCatalog = async (...args) => {
      const out = await origFetch(...args);
      fetchedResults.push(out);
      return out;
    };
    const res = await svc.saveSource({
      type: 'git',
      name: `Pinned ${ref.length}`,
      config: { repoUrl: `file://${repoDir}`, ref }
    }, { syncNow: true });
    assert.equal(res.syncOk, true, JSON.stringify(res.syncError));
    const entry = svc.getCatalogSnapshot().catalog.find((p) => p.id === 'gitteam.pinned');
    assert.ok(entry, `ref ${ref}: catalog entry must exist`);
    assert.equal(entry.version, '1.0.0', `ref ${ref}: must read index at pinned SHA, not default branch HEAD`);
    const gitFetch = fetchedResults.find((r) => r && r.headSha !== undefined && r.rawEntries?.some((e) => e.id === 'gitteam.pinned'));
    assert.equal(gitFetch?.headSha, v1Sha, `ref ${ref}: recorded headSha must be the pinned commit`);
  }
});

test('AC-10: 市场统计隐私隔离 — 私有 npm 与自定义 Git 不向公网发请求', async (t) => {
  const root = makeTempDir(t);
  const calledUrls = [];
  const statsSvc = new MarketplaceStatsService({
    stateDir: root,
    fetch: async (url) => {
      calledUrls.push(String(url));
      return { ok: true, status: 200, json: async () => ({}) };
    }
  });

  const privNpmEntry = {
    id: 'corp.priv',
    sourceType: 'npm',
    npmPackage: '@corp/priv-secret',
    npmRegistryUrl: 'https://npm.corp.internal',
    privateSource: true
  };
  const customGitEntry = {
    id: 'gitteam.demo',
    sourceType: 'git',
    sourceSpec: 'git:https://gitlab.corp.internal/team/demo.git',
    privateSource: true
  };

  assert.equal(resolvePluginRemoteSources(privNpmEntry).eligible, false);
  assert.equal(resolvePluginRemoteSources(customGitEntry).eligible, false);

  const stats = await statsSvc.fetchStatsForPlugins([privNpmEntry, customGitEntry], { forceRefresh: true });
  assert.equal(calledUrls.length, 0);
  assert.equal(stats['corp.priv'].eligible, false);
  assert.equal(stats['corp.priv'].privateSource, true);
  assert.equal(stats['gitteam.demo'].eligible, false);
  assert.equal(stats['gitteam.demo'].privateSource, true);
});
