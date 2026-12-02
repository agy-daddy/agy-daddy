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
  DEFAULT_OFFICIAL_REGISTRY_URL,
  validateAndNormalizeSourceInput,
  MarketplaceSourceService
} = require('../src/core/marketplace-sources');
const { loadRegistry, parsePluginSource, installPlugin } = require('../src/core/installer');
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

  // Mock fetch 用于 GitHub Raw（含官方远端清单），其他走真实 fetch 到本地 npmServer/cdnServer
  const bundledRegistryRaw = fs.readFileSync(path.resolve(__dirname, '..', 'data', 'registry.json'));
  const mockFetch = async (url, init) => {
    const u = String(url);
    if (u === DEFAULT_OFFICIAL_REGISTRY_URL) {
      return {
        ok: true,
        status: 200,
        headers: new Headers({ etag: '"official-v1"' }),
        arrayBuffer: async () => bundledRegistryRaw
      };
    }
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

test('Official 源：按 TTL 在线拉取远端 agy-daddy-registry/registry.json（支持 ETag/304、离线兜底与远端新增 T1 插件安装）', async (t) => {
  const root = makeTempDir(t, 'agy-official-remote-');
  const stateDir = path.join(root, 'state');
  const pluginsDir = path.join(root, 'plugins');
  const emptyWorkspace = path.join(root, 'empty-workspace');
  fs.mkdirSync(emptyWorkspace, { recursive: true });

  // 构造一个仅存在于远端 registry.json 中的外部 T1 插件 Git 仓库
  const remoteExtRepoDir = path.join(root, 'remote-canvas-repo');
  const remoteManifest = {
    schemaVersion: 1,
    id: 'community.remote-canvas',
    publisher: 'community',
    version: '0.4.0',
    displayName: { 'zh-CN': '远端画布工坊', en: 'Remote Canvas Studio' },
    description: { 'zh-CN': '无需修改 host 内置清单即可发现并安装为 T1', en: 'Remote-only T1 plugin' },
    engines: { agyDaddy: '^1.0.0' },
    world: 'isolated',
    main: './index.js',
    permissions: ['dom:read']
  };
  const remoteManifestRaw = JSON.stringify(remoteManifest, null, 2);
  initGitRepo(remoteExtRepoDir, {
    'agy-plugin.json': remoteManifestRaw,
    'index.js': 'module.exports = { activate() {} };'
  }, 'v0.4.0');

  const remoteRegistryPayload = {
    schemaVersion: 1,
    organization: 'agy-daddy',
    updatedAt: '2026-12-02T00:00:00Z',
    plugins: [
      {
        id: 'agy-daddy.proxy',
        shortName: 'proxy',
        layer: 1,
        trustLevel: 'T0',
        version: '1.2.1',
        npmPackage: '@agy-daddy/plugin-proxy',
        repo: 'https://github.com/agy-daddy/agy-daddy.git',
        subpath: 'agy-daddy-plugin-proxy'
      },
      {
        id: 'hubo1989.design',
        shortName: 'design',
        publisher: 'hubo1989',
        name: 'Agy Design Studio',
        version: '0.3.0',
        layer: 4,
        category: 'design',
        trustLevel: 'T1',
        external: true,
        repo: 'https://github.com/hubo1989/agy-plugin-design.git',
        ref: 'v0.3.0',
        description: '远端更新到 0.3.0 的设计工作台'
      },
      {
        id: 'community.remote-canvas',
        shortName: 'remote-canvas',
        publisher: 'community',
        name: '远端画布工坊',
        version: '0.4.0',
        layer: 4,
        category: 'design',
        trustLevel: 'T1',
        external: true,
        repo: `file://${remoteExtRepoDir}`,
        ref: 'v0.4.0',
        manifestSha512: sha512Integrity(Buffer.from(remoteManifestRaw, 'utf8')),
        description: '仅登记在远端 agy-daddy-registry/registry.json 的外部 T1 插件'
      }
    ]
  };

  let mode = 'offline';
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push({
      url: req.url,
      ifNoneMatch: req.headers['if-none-match'] || null
    });
    if (mode === 'offline') {
      res.writeHead(503, { 'Content-Type': 'text/plain' });
      res.end('service unavailable');
      return;
    }
    if (mode === 'etag304' && req.headers['if-none-match'] === '"reg-etag-v1"') {
      res.writeHead(304, { ETag: '"reg-etag-v1"' });
      res.end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'application/json',
      ETag: '"reg-etag-v1"'
    });
    res.end(JSON.stringify(remoteRegistryPayload));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const officialRegistryUrl = `http://127.0.0.1:${server.address().port}/agy-daddy-registry/registry.json`;

  const svc = new MarketplaceSourceService({
    stateDir,
    workspaceRoot: emptyWorkspace,
    officialRegistryUrl,
    ttlMs: 60_000
  });

  // 1. 冷启动未同步：立即可见内置 data/registry.json 兜底，且标记 cacheStale=true
  assert.equal(svc.isAnyEnabledSourceStale(), true);
  const coldSnap = svc.getCatalogSnapshot();
  assert.equal(coldSnap.marketplace.cacheStale, true);
  assert.ok(coldSnap.catalog.some((p) => p.id === 'agy-daddy.proxy'));
  assert.equal(coldSnap.catalog.some((p) => p.id === 'community.remote-canvas'), false);
  const coldOfficial = coldSnap.marketplace.sources.find((s) => s.id === OFFICIAL_SOURCE_ID);
  assert.equal(coldOfficial.syncState.usingBundledFallback, true);

  // 2. 首次拉取失败（离线）：降级使用内置 data/registry.json，目录不为空且透出 partialErrors
  const offlineRef = await svc.refreshCatalog({ sourceId: OFFICIAL_SOURCE_ID, forceRefresh: false });
  assert.equal(offlineRef.partialErrors.length, 1);
  assert.equal(offlineRef.partialErrors[0].sourceId, OFFICIAL_SOURCE_ID);
  assert.equal(offlineRef.partialErrors[0].usingBundledFallback, true);
  assert.equal(offlineRef.partialErrors[0].fallbackMode, 'bundled');
  const offlineSnap = svc.getCatalogSnapshot();
  assert.ok(offlineSnap.catalog.some((p) => p.id === 'agy-daddy.proxy'), 'Offline fallback must preserve bundled plugins');
  assert.equal(offlineSnap.marketplace.cacheStale, true, 'Offline fallback keeps stale so next open can retry');

  // 3. 恢复在线：拉取远端 registry.json 成功，远端新增的 T1 插件立即可见，且 T0 缺失的 name/description 从内置清单自动补齐
  mode = 'online';
  const onlineRef = await svc.refreshCatalog({ sourceId: OFFICIAL_SOURCE_ID, forceRefresh: false });
  assert.equal(onlineRef.partialErrors.length, 0);
  assert.equal(svc.isAnyEnabledSourceStale(), false);
  const onlineSnap = svc.getCatalogSnapshot();
  assert.equal(onlineSnap.marketplace.cacheStale, false);

  const remoteCanvas = onlineSnap.catalog.find((p) => p.id === 'community.remote-canvas');
  assert.ok(remoteCanvas, 'Remote-only external plugin must appear without editing host data/registry.json');
  assert.equal(remoteCanvas.trustLevel, 'T1');
  assert.equal(remoteCanvas.version, '0.4.0');
  assert.equal(remoteCanvas.installSpec, 'remote-canvas');

  const designEntry = onlineSnap.catalog.find((p) => p.id === 'hubo1989.design');
  assert.equal(designEntry.version, '0.3.0');

  const proxyEntry = onlineSnap.catalog.find((p) => p.id === 'agy-daddy.proxy');
  assert.equal(proxyEntry.version, '1.2.1');
  assert.equal(proxyEntry.displayName, '免重启网络代理网关', 'Missing name in remote entry should inherit from bundled fallback');

  // 4. TTL 命中：再次非强制刷新不发网络请求
  const reqCountAfterOnline = requests.length;
  await svc.refreshCatalog({ sourceId: OFFICIAL_SOURCE_ID, forceRefresh: false });
  assert.equal(requests.length, reqCountAfterOnline, 'Within TTL, non-forced refresh must not re-fetch');

  // 5. ETag / 304 Not Modified：强制刷新发送 If-None-Match 并保留缓存
  mode = 'etag304';
  const ref304 = await svc.refreshCatalog({ sourceId: OFFICIAL_SOURCE_ID, forceRefresh: true });
  assert.equal(ref304.partialErrors.length, 0);
  assert.equal(requests[requests.length - 1].ifNoneMatch, '"reg-etag-v1"');
  assert.ok(svc.getCatalogSnapshot().catalog.some((p) => p.id === 'community.remote-canvas'));

  // 6. 已成功缓存后再断网：优先降级保留上次远端缓存（fallbackMode='cache'），不丢失远端插件
  mode = 'offline';
  const cacheFallbackRef = await svc.refreshCatalog({ sourceId: OFFICIAL_SOURCE_ID, forceRefresh: true });
  assert.equal(cacheFallbackRef.partialErrors.length, 1);
  assert.equal(cacheFallbackRef.partialErrors[0].fallbackMode, 'cache');
  assert.equal(cacheFallbackRef.partialErrors[0].usingBundledFallback, false);
  assert.ok(svc.getCatalogSnapshot().catalog.some((p) => p.id === 'community.remote-canvas'));

  // 7. loadRegistry / parsePluginSource / installPlugin 全链路识别远端缓存中的新 T1 插件
  const mergedReg = loadRegistry({ stateDir });
  assert.ok(mergedReg.plugins.some((p) => p.id === 'community.remote-canvas'));
  const parsed = parsePluginSource('remote-canvas', { stateDir });
  assert.equal(parsed.trustLevel, 'T1');
  assert.equal(parsed.ref, 'v0.4.0');
  assert.equal(parsed.registryEntry?.id, 'community.remote-canvas');

  const installCtx = svc.resolveInstallContext(OFFICIAL_SOURCE_ID, 'remote-canvas');
  assert.equal(installCtx.spec, 'remote-canvas');
  assert.equal(installCtx.marketplaceSourceId, OFFICIAL_SOURCE_ID);

  const installed = await installPlugin(installCtx.spec, {
    stateDir,
    pluginsDir,
    marketplaceSourceId: installCtx.marketplaceSourceId,
    marketplaceSourceType: installCtx.marketplaceSourceType
  });
  assert.equal(installed.plugin.id, 'community.remote-canvas');
  assert.equal(installed.plugin.trustLevel, 'T1');
  assert.equal(installed.plugin.version, '0.4.0');
});
