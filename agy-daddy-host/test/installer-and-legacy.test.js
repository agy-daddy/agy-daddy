'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { execFileSync } = require('node:child_process');
const { createTarGzBuffer, extractTarGzToDir, parsePaxRecords, parseTarBuffer } = require('../src/core/tar');
const {
  parsePluginSource,
  installPlugin,
  linkPlugin,
  enablePlugin,
  disablePlugin,
  rollbackPlugin,
  uninstallPlugin,
  listInstalledPlugins
} = require('../src/core/installer');
const { runDoctor, exportDiagnosticBundle } = require('../src/core/doctor');

const HOST_ROOT = path.resolve(__dirname, '..');

test('ustar tar.gz 解包与路径穿越拦截', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-tar-'));
  try {
    const tgz = createTarGzBuffer({ 'agy-plugin.json': '{"ok":true}', 'src/index.js': 'module.exports={}' });
    const outDir = path.join(tmp, 'out');
    const res = extractTarGzToDir(tgz, outDir, { strip: 1 });
    assert.equal(res.extracted, 2);
    assert.equal(fs.existsSync(path.join(outDir, 'src', 'index.js')), true);

    const evilTgz = createTarGzBuffer({ '../../evil.txt': 'pwned' }, 'pkg');
    assert.throws(() => extractTarGzToDir(evilTgz, outDir, { strip: 1 }), /Unsafe path traversal/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('安装器：local 软链、git 锁定 SHA 升级与回滚、npm sha512 校验安装', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-inst-'));
  const stateDir = path.join(tmp, 'state');
  const pluginsDir = path.join(tmp, 'plugins');
  const gitOriginDir = path.join(tmp, 'git-demo-plugin');

  const manifestObj = {
    schemaVersion: 1,
    id: 'third.gitdemo',
    publisher: 'third',
    version: '1.0.0',
    displayName: 'Git Demo',
    engines: { agyDaddy: '^1.0.0' },
    main: './index.js',
    permissions: ['bridge:route']
  };

  let npmServer = null;
  try {
    // 1. local 软链安装与启停卸载
    const localTemplate = path.join(HOST_ROOT, 'templates', 'plugin-template');
    const linked = await linkPlugin(localTemplate, {
      stateDir,
      pluginsDir,
      grantedPermissions: ['dom:write', 'bridge:route']
    });
    assert.equal(linked.plugin.sourceKind, 'local');
    assert.equal(fs.lstatSync(linked.plugin.installPath).isSymbolicLink(), true);
    disablePlugin('example.hello', { stateDir });
    assert.equal(listInstalledPlugins({ stateDir })[0].enabled, false);
    enablePlugin('example.hello', { stateDir });
    assert.equal(listInstalledPlugins({ stateDir })[0].enabled, true);
    uninstallPlugin('example.hello', { stateDir, pluginsDir });
    assert.equal(listInstalledPlugins({ stateDir }).length, 0);

    // 2. 本地临时 Git 仓库安装、升级与回滚
    fs.mkdirSync(gitOriginDir, { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: gitOriginDir });
    execFileSync('git', ['config', 'user.email', 'test@agy-daddy.local'], { cwd: gitOriginDir });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: gitOriginDir });
    fs.writeFileSync(path.join(gitOriginDir, 'agy-plugin.json'), JSON.stringify(manifestObj, null, 2));
    fs.writeFileSync(path.join(gitOriginDir, 'index.js'), 'module.exports={activate(){}};');
    execFileSync('git', ['add', '.'], { cwd: gitOriginDir });
    execFileSync('git', ['commit', '-m', 'v1.0.0'], { cwd: gitOriginDir });
    const shaV1 = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: gitOriginDir, encoding: 'utf8' }).trim();

    const r1 = await installPlugin(`git:file://${gitOriginDir}#main`, {
      stateDir,
      pluginsDir,
      trustLevel: 'T2',
      grantedPermissions: ['bridge:route']
    });
    assert.equal(r1.plugin.version, '1.0.0');
    assert.equal(r1.plugin.commitSha, shaV1);

    // 提交 v1.1.0 并升级
    fs.writeFileSync(path.join(gitOriginDir, 'agy-plugin.json'), JSON.stringify({ ...manifestObj, version: '1.1.0' }, null, 2));
    execFileSync('git', ['add', '.'], { cwd: gitOriginDir });
    execFileSync('git', ['commit', '-m', 'v1.1.0'], { cwd: gitOriginDir });
    const r2 = await installPlugin(`git:file://${gitOriginDir}#main`, {
      stateDir,
      pluginsDir,
      trustLevel: 'T2',
      grantedPermissions: ['bridge:route']
    });
    assert.equal(r2.plugin.version, '1.1.0');

    // 回滚到 v1.0.0
    const rb = rollbackPlugin('third.gitdemo', { stateDir, pluginsDir });
    assert.equal(rb.plugin.version, '1.0.0');
    assert.equal(rb.plugin.commitSha, shaV1);

    // 3. 本地 Mock npm registry tarball 安装与 sha512 完整性校验
    const npmManifest = { ...manifestObj, id: 'third.npmdemo', version: '2.0.0' };
    const tgz = createTarGzBuffer({
      'package.json': JSON.stringify({ name: '@third/npm-demo', version: '2.0.0' }),
      'agy-plugin.json': JSON.stringify(npmManifest),
      'index.js': 'module.exports={activate(){}};'
    });
    const sha512 = 'sha512-' + crypto.createHash('sha512').update(tgz).digest('base64');

    npmServer = http.createServer((req, res) => {
      if (req.url === '/@third%2Fnpm-demo' || req.url === '/%40third%2Fnpm-demo' || req.url === '/@third/npm-demo') {
        const port = npmServer.address().port;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          name: '@third/npm-demo',
          versions: {
            '2.0.0': {
              dist: {
                tarball: `http://127.0.0.1:${port}/tarball.tgz`,
                integrity: sha512
              }
            }
          }
        }));
      } else if (req.url === '/tarball.tgz') {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        res.end(tgz);
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise((resolve) => npmServer.listen(0, '127.0.0.1', resolve));
    const npmPort = npmServer.address().port;

    const npmInstalled = await installPlugin('npm:@third/npm-demo@^2.0.0', {
      stateDir,
      pluginsDir,
      npmRegistryUrl: `http://127.0.0.1:${npmPort}`,
      trustLevel: 'T2',
      grantedPermissions: ['bridge:route']
    });
    assert.equal(npmInstalled.plugin.id, 'third.npmdemo');
    assert.equal(npmInstalled.plugin.version, '2.0.0');
    assert.equal(npmInstalled.plugin.npmIntegrity, sha512);
    assert.equal(npmInstalled.integrityVerified, true);
    assert.equal(npmInstalled.plugin.integrityVerified, true);
    assert.deepEqual(npmInstalled.warnings, []);
  } finally {
    if (npmServer) await new Promise((resolve) => npmServer.close(resolve));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('安装器：Monorepo subpath 安装、升级、回滚与路径穿越拦截', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-subpath-'));
  const stateDir = path.join(tmp, 'state');
  const pluginsDir = path.join(tmp, 'plugins');
  const monoOriginDir = path.join(tmp, 'mono-origin');
  const pluginRelDir = 'agy-daddy-plugin-subdemo';

  const manifestObj = {
    schemaVersion: 1,
    id: 'third.subdemo',
    publisher: 'third',
    version: '1.0.0',
    displayName: 'Subpath Demo',
    engines: { agyDaddy: '^1.0.0' },
    main: './index.js',
    permissions: ['bridge:route']
  };

  try {
    const ghParsed = parsePluginSource('github:agy-daddy/agy-daddy#main:agy-daddy-plugin-proxy');
    assert.equal(ghParsed.kind, 'git');
    assert.equal(ghParsed.url, 'https://github.com/agy-daddy/agy-daddy.git');
    assert.equal(ghParsed.ref, 'main');
    assert.equal(ghParsed.subpath, 'agy-daddy-plugin-proxy');
    assert.equal(ghParsed.trustLevel, 'T0');

    const regParsed = parsePluginSource('proxy');
    assert.equal(regParsed.kind, 'git');
    assert.equal(regParsed.url, 'https://github.com/agy-daddy/agy-daddy.git');
    assert.equal(regParsed.subpath, 'agy-daddy-plugin-proxy');

    fs.mkdirSync(path.join(monoOriginDir, pluginRelDir), { recursive: true });
    fs.mkdirSync(path.join(monoOriginDir, 'other-plugin'), { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: monoOriginDir });
    execFileSync('git', ['config', 'user.email', 'test@agy-daddy.local'], { cwd: monoOriginDir });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: monoOriginDir });
    fs.writeFileSync(path.join(monoOriginDir, 'README.md'), '# Monorepo Root\n');
    fs.writeFileSync(path.join(monoOriginDir, 'other-plugin', 'junk.txt'), 'should not copy\n');
    fs.writeFileSync(path.join(monoOriginDir, pluginRelDir, 'agy-plugin.json'), JSON.stringify(manifestObj, null, 2));
    fs.writeFileSync(path.join(monoOriginDir, pluginRelDir, 'index.js'), 'module.exports={activate(){}};');
    execFileSync('git', ['add', '.'], { cwd: monoOriginDir });
    execFileSync('git', ['commit', '-m', 'v1.0.0'], { cwd: monoOriginDir });
    const shaV1 = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: monoOriginDir, encoding: 'utf8' }).trim();

    const spec = `git:file://${monoOriginDir}#main:${pluginRelDir}`;
    const r1 = await installPlugin(spec, {
      stateDir,
      pluginsDir,
      trustLevel: 'T2',
      grantedPermissions: ['bridge:route']
    });
    assert.equal(r1.plugin.version, '1.0.0');
    assert.equal(r1.plugin.commitSha, shaV1);
    assert.equal(r1.plugin.subpath, pluginRelDir);
    assert.equal(fs.existsSync(path.join(r1.plugin.installPath, 'agy-plugin.json')), true);
    assert.equal(fs.existsSync(path.join(r1.plugin.installPath, 'index.js')), true);
    assert.equal(fs.existsSync(path.join(r1.plugin.installPath, 'README.md')), false);
    assert.equal(fs.existsSync(path.join(r1.plugin.installPath, 'other-plugin')), false);

    fs.writeFileSync(
      path.join(monoOriginDir, pluginRelDir, 'agy-plugin.json'),
      JSON.stringify({ ...manifestObj, version: '1.1.0' }, null, 2)
    );
    execFileSync('git', ['add', '.'], { cwd: monoOriginDir });
    execFileSync('git', ['commit', '-m', 'v1.1.0'], { cwd: monoOriginDir });

    const r2 = await installPlugin(spec, {
      stateDir,
      pluginsDir,
      trustLevel: 'T2',
      grantedPermissions: ['bridge:route']
    });
    assert.equal(r2.plugin.version, '1.1.0');
    assert.equal(r2.plugin.subpath, pluginRelDir);

    const rb = rollbackPlugin('third.subdemo', { stateDir, pluginsDir });
    assert.equal(rb.plugin.version, '1.0.0');
    assert.equal(rb.plugin.commitSha, shaV1);

    await assert.rejects(
      () => installPlugin(`git:file://${monoOriginDir}#main:../escape`, { stateDir, pluginsDir }),
      /Invalid plugin subpath/
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Regression #106: 安装器所有 git 路径在 core.autocrlf=true 下保持 LF，manifestSha512 逐字节匹配', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-inst-eol-'));
  const originDir = path.join(tmp, 'origin');
  const globalGitConfig = path.join(tmp, 'global.gitconfig');
  fs.writeFileSync(globalGitConfig, '[core]\n\tautocrlf = true\n');
  const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: globalGitConfig, GIT_CONFIG_NOSYSTEM: '1' };
  const realGit = (args, cwd) => execFileSync('git', args, {
    cwd,
    env: { ...gitEnv, GIT_TERMINAL_PROMPT: '0' },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim();

  const manifestObj = {
    schemaVersion: 1,
    id: 'third.eoldemo',
    publisher: 'third',
    version: '1.0.0',
    displayName: 'EOL Demo',
    engines: { agyDaddy: '^1.0.0' },
    main: './index.js',
    permissions: ['bridge:route']
  };
  const manifestLf = Buffer.from(`${JSON.stringify(manifestObj, null, 2)}\n`, 'utf8');
  const manifestSha512 = 'sha512-' + crypto.createHash('sha512').update(manifestLf).digest('base64');

  const assertLfInstall = (res, label) => {
    const raw = fs.readFileSync(path.join(res.plugin.installPath, 'agy-plugin.json'));
    assert.equal(raw.includes('\r\n'), false, `${label}: agy-plugin.json must not contain CRLF`);
    assert.equal(
      'sha512-' + crypto.createHash('sha512').update(raw).digest('base64'),
      manifestSha512,
      `${label}: manifestSha512 must match installed bytes exactly`
    );
    const js = fs.readFileSync(path.join(res.plugin.installPath, 'index.js'), 'utf8');
    assert.equal(js.includes('\r\n'), false, `${label}: index.js must not contain CRLF`);
  };

  try {
    fs.mkdirSync(originDir, { recursive: true });
    execFileSync('git', ['-c', 'core.autocrlf=false', 'init', '-b', 'main'], { cwd: originDir });
    execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: originDir });
    execFileSync('git', ['config', 'user.email', 'test@agy-daddy.local'], { cwd: originDir });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: originDir });
    fs.writeFileSync(path.join(originDir, 'agy-plugin.json'), manifestLf);
    fs.writeFileSync(path.join(originDir, 'index.js'), 'module.exports = {\n  activate() {}\n};\n');
    execFileSync('git', ['add', '.'], { cwd: originDir });
    execFileSync('git', ['commit', '-m', 'v1.0.0'], { cwd: originDir });
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: originDir, encoding: 'utf8' }).trim();
    const originUrl = `file://${originDir}`;
    const baseOpts = (name) => ({
      stateDir: path.join(tmp, name, 'state'),
      pluginsDir: path.join(tmp, name, 'plugins'),
      trustLevel: 'T2',
      grantedPermissions: ['bridge:route'],
      gitEnv
    });

    // 1. clone --branch
    const viaClone = await installPlugin(`git:${originUrl}#main`, baseOpts('clone'));
    assertLfInstall(viaClone, 'clone');

    // 2. SHA ref: checkoutGitShaRef -> init / config core.autocrlf=false + core.eol=lf / fetch / checkout (never calls clone)
    const calls = [];
    const viaSha = await installPlugin(`git:${originUrl}#${sha}`, {
      ...baseOpts('sha'),
      gitRunner: (args, cwd) => {
        calls.push(args);
        if (args.includes('clone')) throw new Error('SHA ref must not call git clone');
        return realGit(args, cwd);
      }
    });
    assert.ok(calls.some((a) => a.includes('init')), 'SHA checkout must go through git init');
    assert.equal(viaSha.plugin.commitSha, sha);
    assertLfInstall(viaSha, 'sha-full');

    // 2b. 短 SHA ref 在 core.autocrlf=true 下触发回退全量 fetch 也保持 LF
    const shortShaCalls = [];
    const viaShortSha = await installPlugin(`git:${originUrl}#${sha.slice(0, 7)}`, {
      ...baseOpts('sha-short'),
      gitRunner: (args, cwd) => {
        shortShaCalls.push(args);
        if (args.includes('clone')) throw new Error('SHA ref must not call git clone');
        if (args.includes('fetch') && args.includes('--depth')) {
          throw new Error('simulated shallow SHA fetch rejection');
        }
        return realGit(args, cwd);
      }
    });
    assert.ok(shortShaCalls.some((a) => a.includes('--tags')), 'short SHA fallback must fetch tags/history');
    assert.equal(viaShortSha.plugin.commitSha, sha);
    assertLfInstall(viaShortSha, 'sha-short');

    // 3. registry entry with missing branch -> clone without --branch
    const viaRegistry = await installPlugin('third.eoldemo', {
      ...baseOpts('registry'),
      registry: {
        organization: 'agy-daddy',
        plugins: [{ id: 'third.eoldemo', repo: originUrl, ref: 'no-such-branch', trustLevel: 'T2' }]
      }
    });
    assertLfInstall(viaRegistry, 'registry-fallback');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Regression: git SHA ref 安装检出指定提交而非默认分支 HEAD（完整/短 SHA，不存在的 SHA 拒绝）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-inst-sha-'));
  const originDir = path.join(tmp, 'origin');
  const manifestObj = {
    schemaVersion: 1,
    id: 'third.shapin',
    publisher: 'third',
    version: '1.0.0',
    displayName: 'SHA Pin Demo',
    engines: { agyDaddy: '^1.0.0' },
    main: './index.js',
    permissions: ['bridge:route']
  };
  const commitVersion = (version) => {
    fs.writeFileSync(path.join(originDir, 'agy-plugin.json'), JSON.stringify({ ...manifestObj, version }, null, 2));
    fs.writeFileSync(path.join(originDir, 'index.js'), `module.exports={v:${JSON.stringify(version)},activate(){}};`);
    execFileSync('git', ['add', '.'], { cwd: originDir });
    execFileSync('git', ['commit', '-m', `v${version}`], { cwd: originDir });
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: originDir, encoding: 'utf8' }).trim();
  };
  const opts = (name) => ({
    stateDir: path.join(tmp, name, 'state'),
    pluginsDir: path.join(tmp, name, 'plugins'),
    trustLevel: 'T2',
    grantedPermissions: ['bridge:route']
  });

  try {
    fs.mkdirSync(originDir, { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: originDir });
    execFileSync('git', ['config', 'user.email', 'test@agy-daddy.local'], { cwd: originDir });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: originDir });
    const shaV1 = commitVersion('1.0.0');
    const shaV2 = commitVersion('2.0.0');
    const shaV3 = commitVersion('3.0.0');
    const originUrl = `file://${originDir}`;

    const full = await installPlugin(`git:${originUrl}#${shaV1}`, opts('full'));
    assert.equal(full.plugin.commitSha, shaV1);
    assert.equal(full.plugin.version, '1.0.0');
    assert.match(fs.readFileSync(path.join(full.plugin.installPath, 'index.js'), 'utf8'), /"1\.0\.0"/);

    const short = await installPlugin(`git:${originUrl}#${shaV2.slice(0, 7)}`, opts('short'));
    assert.equal(short.plugin.commitSha, shaV2);
    assert.equal(short.plugin.version, '2.0.0');

    const upper = await installPlugin(`git:${originUrl}#${shaV1.toUpperCase()}`, opts('upper'));
    assert.equal(upper.plugin.commitSha, shaV1);
    assert.equal(upper.plugin.version, '1.0.0');

    const head = await installPlugin(`git:${originUrl}#main`, opts('branch'));
    assert.equal(head.plugin.commitSha, shaV3);
    assert.equal(head.plugin.version, '3.0.0');

    await assert.rejects(() => installPlugin(`git:${originUrl}#${'deadbeef'.repeat(5)}`, opts('missing')));
    assert.equal(listInstalledPlugins({ stateDir: path.join(tmp, 'missing', 'state') }).length, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('已彻底移除 legacy-suite 注册表项，且 doctor 返回 15 锚点并导出完整脱敏诊断包', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-doctor-clean-'));
  try {
    assert.equal(fs.existsSync(path.join(HOST_ROOT, 'plugins', 'legacy-suite')), false);
    assert.throws(() => parsePluginSource('legacy-suite'), /Unknown plugin source/);

    // doctor 与脱敏导出校验
    const bundlePath = path.join(tmp, 'diag-bundle.json');
    const secretVal = 'super_secret_token_9876543210abcdef';
    const docReport = await runDoctor({ stateDir: tmp, pluginsDir: path.join(tmp, 'plugins'), skipCdp: true });
    assert.equal(docReport.ok, true);
    assert.equal(docReport.anchors.count, 15);
    assert.equal(docReport.legacySuite, undefined);
    assert.equal(docReport.migration, undefined);

    const exp = await exportDiagnosticBundle(bundlePath, {
      stateDir: tmp,
      pluginsDir: path.join(tmp, 'plugins'),
      skipCdp: true,
      extraSecrets: [secretVal]
    });
    assert.equal(exp.ok, true);
    assert.equal(exp.path, bundlePath);
    assert.ok(exp.report && exp.report.anchors.count === 15);
    const writtenText = fs.readFileSync(bundlePath, 'utf8');
    const userHome = os.homedir();
    assert.equal(writtenText.includes(userHome), false, 'Diagnostic bundle leaked homedir');
    assert.equal(writtenText.includes(secretVal), false, 'Diagnostic bundle leaked secret');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('注册表 ref 克隆优先命中指定 tag，远端尚无 tag 时自动回退默认分支', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-reg-ref-'));
  const originDir = path.join(tmp, 'origin');
  const stateDir = path.join(tmp, 'state');
  const pluginsDir = path.join(tmp, 'plugins');
  const regPath = path.join(tmp, 'registry.json');
  fs.mkdirSync(originDir, { recursive: true });

  const manifestObj = {
    schemaVersion: 1,
    id: 'third.refdemo',
    publisher: 'third',
    version: '0.1.0',
    displayName: 'Ref Demo',
    engines: { agyDaddy: '^1.0.0' },
    main: './index.js',
    permissions: ['dom:read']
  };

  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: originDir });
    execFileSync('git', ['config', 'user.email', 'test@agy-daddy.local'], { cwd: originDir });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: originDir });
    fs.writeFileSync(path.join(originDir, 'agy-plugin.json'), JSON.stringify(manifestObj, null, 2));
    fs.writeFileSync(path.join(originDir, 'index.js'), 'module.exports={activate(){}};');
    execFileSync('git', ['add', '.'], { cwd: originDir });
    execFileSync('git', ['commit', '-m', 'v0.1.0'], { cwd: originDir });

    fs.writeFileSync(regPath, JSON.stringify({
      schemaVersion: 1,
      organization: 'agy-daddy',
      plugins: [
        {
          id: 'third.refdemo',
          shortName: 'refdemo',
          trustLevel: 'T1',
          external: true,
          repo: `file://${originDir}`,
          ref: 'v0.1.0'
        }
      ]
    }, null, 2));

    const parsed = parsePluginSource('refdemo', { registryPath: regPath });
    assert.equal(parsed.ref, 'v0.1.0');

    // 1. 远端尚无 v0.1.0 tag 时应自动回退默认分支克隆
    const resFallback = await installPlugin('refdemo', {
      stateDir,
      pluginsDir,
      registryPath: regPath
    });
    assert.equal(resFallback.ok, true);
    assert.equal(resFallback.plugin.version, '0.1.0');

    // 2. 创建 v0.1.0 tag 后再提交 v0.2.0 到 main，克隆应锁定 v0.1.0 tag
    execFileSync('git', ['tag', 'v0.1.0'], { cwd: originDir });
    fs.writeFileSync(
      path.join(originDir, 'agy-plugin.json'),
      JSON.stringify({ ...manifestObj, version: '0.2.0' }, null, 2)
    );
    execFileSync('git', ['add', '.'], { cwd: originDir });
    execFileSync('git', ['commit', '-m', 'v0.2.0'], { cwd: originDir });

    const resTagged = await installPlugin('refdemo', {
      stateDir,
      pluginsDir,
      registryPath: regPath
    });
    assert.equal(resTagged.ok, true);
    assert.equal(resTagged.plugin.version, '0.1.0');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('parsePluginSource 支持解析 GitHub /tree/<ref>/<subpath> 浏览器地址', () => {
  const withSubpath = parsePluginSource('https://github.com/agy-daddy/agy-daddy/tree/main/agy-daddy-plugin-zh-cn');
  assert.equal(withSubpath.kind, 'git');
  assert.equal(withSubpath.url, 'https://github.com/agy-daddy/agy-daddy.git');
  assert.equal(withSubpath.ref, 'main');
  assert.equal(withSubpath.subpath, 'agy-daddy-plugin-zh-cn');

  const withTrailingSlash = parsePluginSource('https://github.com/agy-daddy/agy-daddy/tree/v1.2.0/plugins/nested-dir/');
  assert.equal(withTrailingSlash.kind, 'git');
  assert.equal(withTrailingSlash.url, 'https://github.com/agy-daddy/agy-daddy.git');
  assert.equal(withTrailingSlash.ref, 'v1.2.0');
  assert.equal(withTrailingSlash.subpath, 'plugins/nested-dir');

  const branchOnly = parsePluginSource('https://github.com/agy-daddy/agy-daddy/tree/develop');
  assert.equal(branchOnly.kind, 'git');
  assert.equal(branchOnly.url, 'https://github.com/agy-daddy/agy-daddy.git');
  assert.equal(branchOnly.ref, 'develop');
  assert.equal(branchOnly.subpath, null);

  const plainRepo = parsePluginSource('https://github.com/agy-daddy/agy-daddy');
  assert.equal(plainRepo.kind, 'git');
  assert.equal(plainRepo.url, 'https://github.com/agy-daddy/agy-daddy');
  assert.equal(plainRepo.ref, null);
  assert.equal(plainRepo.subpath, null);

  assert.throws(
    () => parsePluginSource('https://github.com/agy-daddy/agy-daddy/tree/main/..%2Fescape'),
    /Invalid plugin subpath/
  );
});

function buildTarEntryBlocks(name, typeFlag, dataBuf = Buffer.alloc(0), linkName = '') {
  const header = Buffer.alloc(512, 0);
  header.write(String(name || '').slice(0, 100), 0, 'utf8');
  header.write('0000644\0', 100, 'utf8');
  header.write('0000000\0', 108, 'utf8');
  header.write('0000000\0', 116, 'utf8');
  header.write(dataBuf.length.toString(8).padStart(11, '0') + '\0', 124, 'utf8');
  header.write('00000000000\0', 136, 'utf8');
  header.fill(' ', 148, 156);
  header.write(String(typeFlag || '0'), 156, 'utf8');
  if (linkName) {
    header.write(String(linkName).slice(0, 100), 157, 'utf8');
  }
  header.write('ustar\0', 257, 'utf8');
  header.write('00', 263, 'utf8');
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += header[i];
  header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'utf8');
  const rem = dataBuf.length % 512;
  const pad = rem === 0 ? Buffer.alloc(0) : Buffer.alloc(512 - rem, 0);
  return Buffer.concat([header, dataBuf, pad]);
}

function makePaxRecord(key, value) {
  const body = `${key}=${value}\n`;
  let len = Buffer.byteLength(body, 'utf8') + 2;
  while (true) {
    const candidate = `${len} ${body}`;
    const actualLen = Buffer.byteLength(candidate, 'utf8');
    if (actualLen === len) return Buffer.from(candidate, 'utf8');
    len = actualLen;
  }
}

test('F1: tar 解包支持 PAX x 长名（真实 tar --format=pax）、GNU L/K、全局 g 隔离、.. 拦截与链接跳过', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-tar-pax-'));
  try {
    // 1. 真实 tar --format=pax 生成包含 135 字符路径的归档作为 fixture，且验证不会污染后续条目
    const paxStage = path.join(tmp, 'pax-stage');
    const longRel = `src/${'n'.repeat(120)}.js`;
    const archiveRel = `package/${longRel}`; // 135 字符
    assert.equal(archiveRel.length, 135);
    fs.mkdirSync(path.join(paxStage, 'package', 'src'), { recursive: true });
    fs.writeFileSync(path.join(paxStage, archiveRel), 'module.exports = { long: true };\n');
    fs.writeFileSync(path.join(paxStage, 'package', 'next.js'), 'module.exports = { next: true };\n');

    const paxTgzPath = path.join(tmp, 'pax.tgz');
    execFileSync('tar', ['--format=pax', '-czf', paxTgzPath, '-C', paxStage, archiveRel, 'package/next.js'], {
      env: { ...process.env, COPYFILE_DISABLE: '1' }
    });
    const paxOut = path.join(tmp, 'pax-out');
    const paxRes = extractTarGzToDir(fs.readFileSync(paxTgzPath), paxOut, { strip: 1 });
    assert.equal(paxRes.extracted, 2);
    assert.equal(fs.readFileSync(path.join(paxOut, longRel), 'utf8'), 'module.exports = { long: true };\n');
    assert.equal(fs.readFileSync(path.join(paxOut, 'next.js'), 'utf8'), 'module.exports = { next: true };\n');

    // 2. GNU L 长文件名与 GNU K 长链接名（链接条目仍不落盘）
    const gnuLongRel = `gnu/${'g'.repeat(120)}.js`;
    const gnuLongTarget = `targets/${'k'.repeat(120)}.js`;
    const gnuTar = Buffer.concat([
      buildTarEntryBlocks('././@LongLink', 'L', Buffer.from(`package/${gnuLongRel}\0`, 'utf8')),
      buildTarEntryBlocks('package/truncated', '0', Buffer.from('gnu-ok', 'utf8')),
      buildTarEntryBlocks('././@LongLink', 'K', Buffer.from(gnuLongTarget + '\0', 'utf8')),
      buildTarEntryBlocks('package/sym.js', '2', Buffer.alloc(0), 'truncated-link'),
      Buffer.alloc(1024, 0)
    ]);
    const parsedGnu = parseTarBuffer(gnuTar);
    assert.equal(parsedGnu[0].name, `package/${gnuLongRel}`);
    assert.equal(parsedGnu[1].linkname, gnuLongTarget);
    const gnuOut = path.join(tmp, 'gnu-out');
    const gnuRes = extractTarGzToDir(zlib.gzipSync(gnuTar), gnuOut, { strip: 1 });
    assert.equal(gnuRes.extracted, 1);
    assert.equal(fs.readFileSync(path.join(gnuOut, gnuLongRel), 'utf8'), 'gnu-ok');
    assert.equal(fs.existsSync(path.join(gnuOut, 'sym.js')), false);

    // 3. PAX x 声明的 path 含 .. 时必须被拒绝（即使 ustar 头是无害短名），且 PAX linkpath 的链接不落盘
    const evilPaxTar = Buffer.concat([
      buildTarEntryBlocks('package/PaxHeader', 'x', makePaxRecord('path', 'package/../../evil.js')),
      buildTarEntryBlocks('package/safe.js', '0', Buffer.from('evil', 'utf8')),
      Buffer.alloc(1024, 0)
    ]);
    assert.throws(
      () => extractTarGzToDir(zlib.gzipSync(evilPaxTar), path.join(tmp, 'evil-out'), { strip: 1 }),
      /Unsafe path traversal/
    );

    const paxSymTar = Buffer.concat([
      buildTarEntryBlocks('package/PaxHeader', 'x', makePaxRecord('linkpath', '/etc/passwd')),
      buildTarEntryBlocks('package/hardlink.js', '1', Buffer.alloc(0), 'placeholder'),
      Buffer.alloc(1024, 0)
    ]);
    const parsedSym = parseTarBuffer(paxSymTar);
    assert.equal(parsedSym[0].linkname, '/etc/passwd');
    const symOut = path.join(tmp, 'sym-out');
    const symRes = extractTarGzToDir(zlib.gzipSync(paxSymTar), symOut, { strip: 1 });
    assert.equal(symRes.extracted, 0);
    assert.equal(fs.existsSync(path.join(symOut, 'hardlink.js')), false);

    // 4. PAX g 全局头里的 path 不影响后续条目
    const globalPaxTar = Buffer.concat([
      buildTarEntryBlocks('pax_global_header', 'g', makePaxRecord('path', 'package/hijacked.js')),
      buildTarEntryBlocks('package/ok.js', '0', Buffer.from('ok', 'utf8')),
      Buffer.alloc(1024, 0)
    ]);
    const gOut = path.join(tmp, 'g-out');
    const gRes = extractTarGzToDir(zlib.gzipSync(globalPaxTar), gOut, { strip: 1 });
    assert.equal(gRes.extracted, 1);
    assert.equal(fs.readFileSync(path.join(gOut, 'ok.js'), 'utf8'), 'ok');
    assert.equal(fs.existsSync(path.join(gOut, 'hijacked.js')), false);

    // 5. 畸形 PAX 记录（缺少 =、缺少末尾换行、长度越界/非法）安全退出且不影响后续正常条目
    const emptyRecords = Object.create(null);
    assert.deepEqual(parsePaxRecords(Buffer.from('10 badrecord\n', 'utf8')), emptyRecords);
    assert.deepEqual(
      parsePaxRecords(Buffer.from('8 noeq1\n14 path=ok.js\n', 'utf8')),
      Object.assign(Object.create(null), { path: 'ok.js' })
    );
    assert.deepEqual(parsePaxRecords(Buffer.from('14 path=bad.js', 'utf8')), emptyRecords);
    assert.deepEqual(parsePaxRecords(Buffer.from('999 path=bad.js\n', 'utf8')), emptyRecords);
    assert.deepEqual(parsePaxRecords(Buffer.from('abc path=bad.js\n', 'utf8')), emptyRecords);

    const malformedPayloads = [
      Buffer.from('8 noeq1\n13 noeq2_long\n', 'utf8'),
      Buffer.from('14 path=bad.js', 'utf8'),
      Buffer.from('999 path=bad.js\n', 'utf8')
    ];
    for (let i = 0; i < malformedPayloads.length; i++) {
      const malformedTar = Buffer.concat([
        buildTarEntryBlocks('package/PaxHeader', 'x', malformedPayloads[i]),
        buildTarEntryBlocks('package/ok.js', '0', Buffer.from(`ok-${i}`, 'utf8')),
        Buffer.alloc(1024, 0)
      ]);
      const mOut = path.join(tmp, `malformed-out-${i}`);
      const mRes = extractTarGzToDir(zlib.gzipSync(malformedTar), mOut, { strip: 1 });
      assert.equal(mRes.extracted, 1);
      assert.equal(fs.readFileSync(path.join(mOut, 'ok.js'), 'utf8'), `ok-${i}`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('F2: 解压上限、tarball 下载上限与 npm integrity 缺失/非 sha512 警告和可配置拦截', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-f2-'));
  const stateDir = path.join(tmp, 'state');
  const pluginsDir = path.join(tmp, 'plugins');

  // 1. gunzip 解压大小上限拦截
  const bigTgz = createTarGzBuffer({
    'agy-plugin.json': JSON.stringify({ ok: true }),
    'big.txt': 'A'.repeat(4096)
  });
  assert.throws(
    () => extractTarGzToDir(bigTgz, path.join(tmp, 'bomb-out'), { strip: 1, maxOutputLength: 1024 }),
    (err) => err?.code === 'TARBALL_UNCOMPRESSED_TOO_LARGE' && /exceeds limit/.test(err.message)
  );

  // 2. npm tarball 下载大小上限与 integrity 缺失/sha1 警告
  const manifestObj = {
    schemaVersion: 1,
    id: 'third.f2demo',
    publisher: 'third',
    version: '1.0.0',
    displayName: 'F2 Demo',
    engines: { agyDaddy: '^1.0.0' },
    main: './index.js',
    permissions: ['bridge:route']
  };
  const validTgz = createTarGzBuffer({
    'package.json': JSON.stringify({ name: '@third/f2-demo', version: '1.0.0' }),
    'agy-plugin.json': JSON.stringify(manifestObj),
    'index.js': 'module.exports={activate(){}};'
  });
  const sha1Hex = crypto.createHash('sha1').update(validTgz).digest('hex');

  let integrityMode = 'missing';
  let streamWithoutContentLength = false;
  let server = null;
  try {
    server = http.createServer((req, res) => {
      const port = server.address().port;
      if (req.url.includes('f2-demo') && !req.url.endsWith('.tgz')) {
        const dist = { tarball: `http://127.0.0.1:${port}/pkg.tgz` };
        if (integrityMode === 'sha1') {
          dist.integrity = `sha1-${Buffer.from(sha1Hex, 'hex').toString('base64')}`;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          name: '@third/f2-demo',
          versions: { '1.0.0': { dist } }
        }));
      } else if (req.url === '/pkg.tgz') {
        if (streamWithoutContentLength) {
          res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
          res.write(validTgz.subarray(0, 200));
          res.end(validTgz.subarray(200));
        } else {
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(validTgz.length)
          });
          res.end(validTgz);
        }
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const regUrl = `http://127.0.0.1:${port}`;

    // 2a. integrity 缺失：默认警告并允许安装，返回 integrityVerified: false
    const warnedMissing = [];
    const resMissing = await installPlugin('npm:@third/f2-demo@1.0.0', {
      stateDir,
      pluginsDir,
      npmRegistryUrl: regUrl,
      trustLevel: 'T2',
      grantedPermissions: ['bridge:route'],
      onWarning: (msg) => warnedMissing.push(msg)
    });
    assert.equal(resMissing.ok, true);
    assert.equal(resMissing.integrityVerified, false);
    assert.equal(resMissing.plugin.integrityVerified, false);
    assert.equal(resMissing.warnings.length, 1);
    assert.match(resMissing.warnings[0], /missing dist\.integrity/);
    assert.deepEqual(warnedMissing, resMissing.warnings);

    // 2b. 仅 sha1：同样警告并标记 integrityVerified: false
    integrityMode = 'sha1';
    const warnedSha1 = [];
    const resSha1 = await installPlugin('npm:@third/f2-demo@1.0.0', {
      stateDir,
      pluginsDir,
      npmRegistryUrl: regUrl,
      trustLevel: 'T2',
      grantedPermissions: ['bridge:route'],
      onWarning: (msg) => warnedSha1.push(msg)
    });
    assert.equal(resSha1.integrityVerified, false);
    assert.equal(resSha1.warnings.length, 1);
    assert.match(resSha1.warnings[0], /unsupported integrity algorithm/);
    assert.deepEqual(warnedSha1, resSha1.warnings);

    // 2c. requireIntegrity: true 时拒绝安装
    await assert.rejects(
      () => installPlugin('npm:@third/f2-demo@1.0.0', {
        stateDir,
        pluginsDir,
        npmRegistryUrl: regUrl,
        trustLevel: 'T2',
        grantedPermissions: ['bridge:route'],
        requireIntegrity: true
      }),
      (err) => err?.code === 'NPM_INTEGRITY_REQUIRED'
    );

    // 2d. tarball 下载大小上限（Content-Length 与无 Content-Length 流式读取）
    integrityMode = 'missing';
    await assert.rejects(
      () => installPlugin('npm:@third/f2-demo@1.0.0', {
        stateDir,
        pluginsDir,
        npmRegistryUrl: regUrl,
        trustLevel: 'T2',
        grantedPermissions: ['bridge:route'],
        maxTarballBytes: 128,
        onWarning: () => {}
      }),
      (err) => err?.code === 'TARBALL_TOO_LARGE'
    );

    streamWithoutContentLength = true;
    await assert.rejects(
      () => installPlugin('npm:@third/f2-demo@1.0.0', {
        stateDir,
        pluginsDir,
        npmRegistryUrl: regUrl,
        trustLevel: 'T2',
        grantedPermissions: ['bridge:route'],
        maxTarballBytes: 128,
        onWarning: () => {}
      }),
      (err) => err?.code === 'TARBALL_TOO_LARGE'
    );

    // 2e. Content-Length 超限与流式超限均需取消响应体
    for (const withContentLength of [true, false]) {
      let bodyCancelled = false;
      const mockFetch = async (url) => {
        if (url.endsWith('/pkg.tgz')) {
          const headers = withContentLength ? { 'content-length': String(validTgz.length) } : {};
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(validTgz);
              },
              cancel() {
                bodyCancelled = true;
              }
            }),
            { status: 200, headers }
          );
        }
        return new Response(
          JSON.stringify({
            name: '@third/f2-demo',
            versions: { '1.0.0': { dist: { tarball: 'http://127.0.0.1/pkg.tgz' } } }
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      };
      await assert.rejects(
        () => installPlugin('npm:@third/f2-demo@1.0.0', {
          stateDir,
          pluginsDir,
          npmRegistryUrl: 'http://127.0.0.1',
          trustLevel: 'T2',
          grantedPermissions: ['bridge:route'],
          maxTarballBytes: 128,
          fetch: mockFetch,
          onWarning: () => {}
        }),
        (err) => err?.code === 'TARBALL_TOO_LARGE'
      );
      assert.equal(
        bodyCancelled,
        true,
        `expected response body to be cancelled (withContentLength=${withContentLength})`
      );
    }
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
