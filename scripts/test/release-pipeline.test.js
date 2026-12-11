'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const {
  listPublishablePackages,
  resolveEnvironmentConfig,
  parseReleaseTag,
  resolveTargets,
  validateReleaseConsistency,
  bumpRelease,
  publishRelease,
  checkNpmHealth,
  buildRollbackPlan,
  executeRollback,
  parseCliArgs
} = require('../release');

test('parseReleaseTag resolves coordinated root tags and package-scoped tags', () => {
  const allRes = parseReleaseTag('v1.0.0', ROOT_DIR);
  assert.equal(allRes.kind, 'all');
  assert.equal(allRes.expectedVersion, '1.0.0');
  assert.equal(allRes.targets.length, 25);

  const rcRes = parseReleaseTag('v1.2.3-rc.1', ROOT_DIR);
  assert.equal(rcRes.kind, 'all');
  assert.equal(rcRes.expectedVersion, '1.2.3-rc.1');

  const hostRes = parseReleaseTag('host@1.0.0', ROOT_DIR);
  assert.equal(hostRes.kind, 'single');
  assert.equal(hostRes.targets.length, 1);
  assert.equal(hostRes.targets[0].name, '@agy-daddy/host');

  const pluginRes = parseReleaseTag('plugin-quota@1.0.0', ROOT_DIR);
  assert.equal(pluginRes.kind, 'single');
  assert.equal(pluginRes.targets[0].name, '@agy-daddy/plugin-quota');

  const regRes = parseReleaseTag('registry@1.0.0', ROOT_DIR);
  assert.equal(regRes.kind, 'single');
  assert.equal(regRes.targets[0].name, '@agy-daddy/registry');

  assert.throws(() => parseReleaseTag('invalid-tag', ROOT_DIR), /Invalid release tag/);
  assert.throws(() => parseReleaseTag('plugin-nonexistent@1.0.0', ROOT_DIR), /does not match/);
});

test('resolveEnvironmentConfig isolates dev / next / latest channels and allows overrides', () => {
  const devCfg = resolveEnvironmentConfig('development');
  assert.equal(devCfg.distTag, 'dev');
  assert.equal(devCfg.provenance, false);

  const stgCfg = resolveEnvironmentConfig('staging');
  assert.equal(stgCfg.distTag, 'next');
  assert.equal(stgCfg.provenance, false);
  assert.equal(stgCfg.authMode, 'oidc');

  const prodCfg = resolveEnvironmentConfig('production');
  assert.equal(prodCfg.distTag, 'latest');
  assert.equal(prodCfg.provenance, false);
  assert.equal(prodCfg.authMode, 'oidc');

  const customCfg = resolveEnvironmentConfig('staging', {
    npmRegistryUrl: 'http://127.0.0.1:4873/',
    distTag: 'canary'
  });
  assert.equal(customCfg.npmRegistryUrl, 'http://127.0.0.1:4873');
  assert.equal(customCfg.distTag, 'canary');

  assert.throws(() => resolveEnvironmentConfig('qa'), /Unsupported release environment/);
});

test('validateReleaseConsistency passes on current monorepo packages and catches version drift', () => {
  const packages = listPublishablePackages(ROOT_DIR);
  assert.equal(packages.length, 25);

  const okRes = validateReleaseConsistency({ rootDir: ROOT_DIR, packages });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.checked.length, 25);

  const rootVersion = require(path.join(ROOT_DIR, 'package.json')).version;
  const coordinatedRes = validateReleaseConsistency({ rootDir: ROOT_DIR, packages, expectedVersion: rootVersion });
  assert.equal(coordinatedRes.ok, true, `Coordinated release version drift: ${coordinatedRes.errors.join('; ')}`);
  assert.equal(coordinatedRes.checked.length, 25);

  const exactRes = validateReleaseConsistency({ rootDir: ROOT_DIR, packages: [packages[0]], expectedVersion: packages[0].version });
  assert.equal(exactRes.ok, true);
  assert.equal(exactRes.checked.length, 1);

  const driftRes = validateReleaseConsistency({ rootDir: ROOT_DIR, packages, expectedVersion: '9.9.9' });
  assert.equal(driftRes.ok, false);
  assert.equal(driftRes.errors.length, 25);
});

test('publishRelease dry-run emits public access & dist-tag commands without mutating registry', () => {
  const { targets } = resolveTargets('host', ROOT_DIR);
  const envConfig = resolveEnvironmentConfig('production');
  const calls = [];
  const res = publishRelease({
    rootDir: ROOT_DIR,
    targets,
    envConfig,
    dryRun: true,
    execFn: (cmd, args) => {
      calls.push({ cmd, args });
      return { status: 0, stdout: '', stderr: '' };
    }
  });

  assert.equal(res.dryRun, true);
  assert.equal(res.results.length, 1);
  assert.equal(res.results[0].status, 'dry-run');
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].args, [
    'view',
    `@agy-daddy/host@${targets[0].version}`,
    'version',
    '--registry',
    'https://registry.npmjs.org'
  ]);
  assert.deepEqual(calls[1].args, [
    'publish',
    '--access',
    'public',
    '--tag',
    'latest',
    '--registry',
    'https://registry.npmjs.org',
    '--dry-run'
  ]);

  const skippedRes = publishRelease({
    rootDir: ROOT_DIR,
    targets,
    envConfig,
    dryRun: true,
    execFn: (cmd, args) => {
      if (args[0] === 'view') return { status: 0, stdout: `${targets[0].version}\n`, stderr: '' };
      throw new Error('should not invoke npm publish for already-published version');
    }
  });
  assert.equal(skippedRes.results[0].status, 'skipped');
  assert.equal(skippedRes.results[0].reason, 'already-published');
});

test('parseCliArgs and publishRelease support --interactive, --otp, and explicit --provenance', () => {
  const parsed = parseCliArgs(['publish', '--env', 'production', '--execute', '--interactive', '--otp', '123456', '--provenance']);
  assert.equal(parsed.cmd, 'publish');
  assert.equal(parsed.opts.dryRun, false);
  assert.equal(parsed.opts.interactive, true);
  assert.equal(parsed.opts.otp, '123456');
  assert.equal(parsed.opts.provenance, true);

  const { targets } = resolveTargets('host', ROOT_DIR);
  const envConfig = resolveEnvironmentConfig('production');
  const calls = [];
  const res = publishRelease({
    rootDir: ROOT_DIR,
    targets,
    envConfig,
    dryRun: true,
    provenance: parsed.opts.provenance,
    interactive: parsed.opts.interactive,
    otp: parsed.opts.otp,
    execFn: (cmd, args) => {
      calls.push({ cmd, args });
      return { status: 0, stdout: '', stderr: '' };
    }
  });
  assert.equal(res.results[0].status, 'dry-run');
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].args, [
    'publish',
    '--access',
    'public',
    '--tag',
    'latest',
    '--registry',
    'https://registry.npmjs.org',
    '--provenance',
    '--otp',
    '123456',
    '--dry-run'
  ]);
});

test('buildRollbackPlan and executeRollback generate dist-tag and deprecate commands', () => {
  const { targets } = resolveTargets('plugin-proxy', ROOT_DIR);
  const envConfig = resolveEnvironmentConfig('production');
  const plan = buildRollbackPlan({
    packages: targets,
    toVersion: '1.0.0',
    deprecateVersion: '1.0.1',
    envConfig
  });

  assert.equal(plan.steps.length, 2);
  assert.deepEqual(plan.steps[0].args.slice(0, 4), ['dist-tag', 'add', '@agy-daddy/plugin-proxy@1.0.0', 'latest']);
  assert.equal(plan.steps[1].action, 'deprecate');

  const dryRes = executeRollback(plan, {
    dryRun: true,
    execFn: () => {
      throw new Error('should not execute during dry-run');
    }
  });
  assert.equal(dryRes.executed[0].status, 'dry-run');

  const execCalls = [];
  const execRes = executeRollback(plan, {
    dryRun: false,
    execFn: (cmd, args) => {
      execCalls.push([cmd, ...args]);
      return { status: 0, stdout: '', stderr: '' };
    }
  });
  assert.equal(execRes.executed[0].status, 'executed');
  assert.equal(execCalls.length, 2);
});

test('checkNpmHealth verifies dist-tag and integrity against local mock registry server', async () => {
  const { targets } = resolveTargets('host', ROOT_DIR);
  const hostVersion = targets[0].version;
  let activeTagVersion = hostVersion;
  const server = http.createServer((req, res) => {
    if (req.url === '/%40agy-daddy%2Fhost' || req.url === '/@agy-daddy%2Fhost') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        name: '@agy-daddy/host',
        'dist-tags': { latest: activeTagVersion },
        versions: {
          [hostVersion]: { dist: { integrity: 'sha512-mockintegrity==' } }
        }
      }));
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const envConfig = resolveEnvironmentConfig('production', { npmRegistryUrl: baseUrl });

    const okHealth = await checkNpmHealth({
      packages: targets,
      envConfig,
      retries: 1,
      retryDelayMs: 0
    });
    assert.equal(okHealth.ok, true);
    assert.equal(okHealth.checked, 1);

    activeTagVersion = '0.9.9';
    const failHealth = await checkNpmHealth({
      packages: targets,
      envConfig,
      retries: 1,
      retryDelayMs: 0
    });
    assert.equal(failHealth.ok, false);
    assert.equal(failHealth.failures.length, 1);
    assert.match(failHealth.rollbackHints[0], /scripts\/release\.js rollback/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

function parseWorkflowJobs(yamlText) {
  const jobsSectionIdx = yamlText.search(/^jobs:\s*$/m);
  assert.notEqual(jobsSectionIdx, -1, 'Expected top-level jobs: section in workflow');
  const jobsBody = yamlText.slice(jobsSectionIdx);
  const jobMatches = [...jobsBody.matchAll(/^  ([a-zA-Z0-9_-]+):\s*$/gm)];
  return jobMatches.map((match, idx) => {
    const start = match.index;
    const end = idx + 1 < jobMatches.length ? jobMatches[idx + 1].index : jobsBody.length;
    return {
      name: match[1],
      body: jobsBody.slice(start, end)
    };
  });
}

test('release.yml installs rpm and checksum-verified appimagetool in every Linux job running verify or Linux wrappers', () => {
  const releaseYaml = fs.readFileSync(path.join(ROOT_DIR, '.github', 'workflows', 'release.yml'), 'utf8').replace(/\r\n/g, '\n');
  const ciYaml = fs.readFileSync(path.join(ROOT_DIR, '.github', 'workflows', 'ci.yml'), 'utf8').replace(/\r\n/g, '\n');

  const ciAppImageMatch = ciYaml.match(/https:\/\/github\.com\/AppImage\/appimagetool\/releases\/download\/[^\s"]+/);
  const ciShaMatch = ciYaml.match(/echo "([0-9a-f]{64})  \/tmp\/appimagetool" \| sha256sum -c -/);
  assert.ok(ciAppImageMatch, 'Expected pinned appimagetool URL in ci.yml');
  assert.ok(ciShaMatch, 'Expected appimagetool SHA-256 verification in ci.yml');

  const jobs = parseWorkflowJobs(releaseYaml);
  const linuxJobsRequiringTools = jobs.filter((job) => {
    const runsOnLinux = /^\s+runs-on:\s*ubuntu-/m.test(job.body);
    const needsLinuxPackaging = /\bnpm run verify\b|--platform\s+linux\b/.test(job.body);
    return runsOnLinux && needsLinuxPackaging;
  });

  const matchedNames = linuxJobsRequiringTools.map((j) => j.name);
  assert.ok(matchedNames.includes('preflight-verify'), 'Expected preflight-verify to be checked');
  assert.ok(matchedNames.includes('pack-linux-wrappers'), 'Expected pack-linux-wrappers to be checked');

  for (const job of linuxJobsRequiringTools) {
    const rpmInstallIdx = job.body.search(/apt-get install[^\n]*\brpm\b/);
    const appImageUrlIdx = job.body.indexOf(ciAppImageMatch[0]);
    const appImageShaIdx = job.body.indexOf(`${ciShaMatch[1]}  /tmp/appimagetool`);
    const appImageMoveIdx = job.body.indexOf('/usr/local/bin/appimagetool');
    const triggerIdx = job.body.search(/\bnpm run verify\b|--platform\s+linux\b/);

    assert.notEqual(rpmInstallIdx, -1, `release.yml job "${job.name}" must install rpm`);
    assert.notEqual(appImageUrlIdx, -1, `release.yml job "${job.name}" must fetch pinned appimagetool matching ci.yml`);
    assert.notEqual(appImageShaIdx, -1, `release.yml job "${job.name}" must verify appimagetool SHA-256 matching ci.yml`);
    assert.notEqual(appImageMoveIdx, -1, `release.yml job "${job.name}" must install /usr/local/bin/appimagetool`);
    assert.ok(
      rpmInstallIdx < triggerIdx && appImageMoveIdx < triggerIdx,
      `release.yml job "${job.name}" must install rpm and appimagetool before running verify/linux wrapper build`
    );
  }
});

function createIsolatedMonorepoFixture() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-release-bump-'));
  fs.copyFileSync(path.join(ROOT_DIR, 'package.json'), path.join(tmpDir, 'package.json'));

  const packages = listPublishablePackages(ROOT_DIR);
  for (const item of packages) {
    const dstDir = path.join(tmpDir, item.dirName);
    fs.mkdirSync(dstDir, { recursive: true });
    fs.copyFileSync(path.join(item.dir, 'package.json'), path.join(dstDir, 'package.json'));
    const manifestSrc = path.join(item.dir, 'agy-plugin.json');
    if (fs.existsSync(manifestSrc)) {
      fs.copyFileSync(manifestSrc, path.join(dstDir, 'agy-plugin.json'));
    }
  }

  fs.copyFileSync(
    path.join(ROOT_DIR, 'agy-daddy-registry', 'registry.json'),
    path.join(tmpDir, 'agy-daddy-registry', 'registry.json')
  );
  return tmpDir;
}

test('bumpRelease updates all publishable packages, manifests, and registry SHA-512 without touching external plugins', () => {
  const tmpDir = createIsolatedMonorepoFixture();
  try {
    const regBefore = JSON.parse(fs.readFileSync(path.join(tmpDir, 'agy-daddy-registry', 'registry.json'), 'utf8'));
    const externalBefore = regBefore.plugins.find((p) => p.external === true);
    assert.ok(externalBefore, 'Expected external plugin fixture in registry.json');

    const dryRes = bumpRelease({ rootDir: tmpDir, target: 'v9.9.9-rc.1', dryRun: true });
    assert.equal(dryRes.ok, true);
    assert.equal(dryRes.dryRun, true);
    assert.equal(dryRes.targetKind, 'all');
    assert.equal(dryRes.version, '9.9.9-rc.1');

    const rootAfterDry = JSON.parse(fs.readFileSync(path.join(tmpDir, 'package.json'), 'utf8'));
    assert.notEqual(rootAfterDry.version, '9.9.9-rc.1', '--dry-run must not mutate package.json');

    const res = bumpRelease({ rootDir: tmpDir, target: 'v9.9.9', dryRun: false });
    assert.equal(res.ok, true);
    assert.equal(res.dryRun, false);
    assert.equal(res.consistency.ok, true);

    const rootAfter = JSON.parse(fs.readFileSync(path.join(tmpDir, 'package.json'), 'utf8'));
    assert.equal(rootAfter.version, '9.9.9');

    const allPackages = listPublishablePackages(tmpDir);
    const fullConsistency = validateReleaseConsistency({
      rootDir: tmpDir,
      packages: allPackages,
      expectedVersion: '9.9.9'
    });
    assert.equal(fullConsistency.ok, true, fullConsistency.errors.join('; '));

    const regAfter = JSON.parse(fs.readFileSync(path.join(tmpDir, 'agy-daddy-registry', 'registry.json'), 'utf8'));
    const externalAfter = regAfter.plugins.find((p) => p.id === externalBefore.id);
    assert.deepEqual(externalAfter, externalBefore, 'external: true plugin entry must remain untouched');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('bumpRelease supports single-package host@, plugin-@, and registry@ tags without mutating root or unrelated packages', () => {
  const tmpDir = createIsolatedMonorepoFixture();
  try {
    const rootBefore = fs.readFileSync(path.join(tmpDir, 'package.json'), 'utf8');
    const quotaPkgBefore = fs.readFileSync(path.join(tmpDir, 'agy-daddy-plugin-quota', 'package.json'), 'utf8');

    const pluginRes = bumpRelease({ rootDir: tmpDir, target: 'plugin-remote@9.9.9', dryRun: false });
    assert.equal(pluginRes.ok, true);
    assert.equal(pluginRes.targetKind, 'single');
    assert.equal(pluginRes.consistency.ok, true);

    assert.equal(fs.readFileSync(path.join(tmpDir, 'package.json'), 'utf8'), rootBefore);
    assert.equal(fs.readFileSync(path.join(tmpDir, 'agy-daddy-plugin-quota', 'package.json'), 'utf8'), quotaPkgBefore);

    const remotePkg = JSON.parse(fs.readFileSync(path.join(tmpDir, 'agy-daddy-plugin-remote', 'package.json'), 'utf8'));
    const remoteManifest = JSON.parse(fs.readFileSync(path.join(tmpDir, 'agy-daddy-plugin-remote', 'agy-plugin.json'), 'utf8'));
    assert.equal(remotePkg.version, '9.9.9');
    assert.equal(remoteManifest.version, '9.9.9');

    const hostRes = bumpRelease({ rootDir: tmpDir, target: 'host@9.9.9', dryRun: false });
    assert.equal(hostRes.ok, true);
    assert.equal(hostRes.consistency.ok, true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(tmpDir, 'agy-daddy-host', 'package.json'), 'utf8')).version, '9.9.9');

    const regRes = bumpRelease({ rootDir: tmpDir, target: 'registry@9.9.9', dryRun: false });
    assert.equal(regRes.ok, true);
    assert.equal(regRes.consistency.ok, true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(tmpDir, 'agy-daddy-registry', 'package.json'), 'utf8')).version, '9.9.9');
    assert.equal(fs.readFileSync(path.join(tmpDir, 'package.json'), 'utf8'), rootBefore);

    assert.throws(() => bumpRelease({ rootDir: tmpDir, target: 'invalid-tag' }), /Invalid release tag/);
    assert.throws(() => bumpRelease({ rootDir: tmpDir, target: 'plugin-nonexistent@1.0.0' }), /does not match/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('release.yml supports Release PR 5-guard auto-tagging, single-package wrapper skipping, and Gotify notification', () => {
  const releaseYaml = fs.readFileSync(path.join(ROOT_DIR, '.github', 'workflows', 'release.yml'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(releaseYaml, /pull_request:\s*\n\s*types:\s*\[closed\]\s*\n\s*branches:\s*\[main\]/);

  const jobs = parseWorkflowJobs(releaseYaml);
  const prepareJob = jobs.find((j) => j.name === 'prepare-release');
  assert.ok(prepareJob, 'Expected prepare-release job in release.yml');
  assert.match(prepareJob.body, /github\.event\.pull_request\.merged == true/);
  assert.match(prepareJob.body, /github\.event\.pull_request\.base\.ref == 'main'/);
  assert.match(prepareJob.body, /contains\(github\.event\.pull_request\.labels\.\*\.name, 'release'\)/);
  assert.match(prepareJob.body, /Release-Tag:/);
  assert.match(prepareJob.body, /git.*ls-remote.*--tags/);

  const winJob = jobs.find((j) => j.name === 'pack-windows-wrapper');
  const linuxJob = jobs.find((j) => j.name === 'pack-linux-wrappers');
  assert.match(winJob.body, /build_wrappers == 'true'/);
  assert.match(linuxJob.body, /build_wrappers == 'true'/);

  const notifyJob = jobs.find((j) => j.name === 'notify-release');
  assert.ok(notifyJob, 'Expected notify-release job in release.yml');
  assert.match(notifyJob.body, /secrets\.GOTIFY_URL/);
  assert.match(notifyJob.body, /secrets\.GOTIFY_TOKEN/);
  assert.match(notifyJob.body, /secrets\.RELEASE_ALERT_WEBHOOK_URL/);

  const packSnapshotJob = jobs.find((j) => j.name === 'pack-snapshot');
  assert.ok(packSnapshotJob, 'Expected pack-snapshot job in release.yml');
  assert.match(packSnapshotJob.body, /secrets\.MACOS_CERTIFICATE_BASE64/);
  assert.match(packSnapshotJob.body, /secrets\.MACOS_CERTIFICATE_PASSWORD/);
  assert.match(packSnapshotJob.body, /secrets\.MACOS_SIGN_IDENTITY/);
  assert.match(packSnapshotJob.body, /security create-keychain/);
  assert.match(packSnapshotJob.body, /security set-key-partition-list -S apple-tool:,apple:,codesign:/);
  assert.match(packSnapshotJob.body, /secrets\.APPLE_API_KEY_P8/);
  assert.match(packSnapshotJob.body, /secrets\.APPLE_APP_PASSWORD/);
  assert.match(packSnapshotJob.body, /if:\s*always\(\)/);
  assert.match(packSnapshotJob.body, /security delete-keychain/);
});

test('package.json registers screenshot:plugin script and target file exists', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['screenshot:plugin'], 'node scripts/screenshot-plugin.mjs');
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'scripts', 'screenshot-plugin.mjs')), true);
});

test('ci.yml configures root typecheck job and dual tsconfig infrastructure exists', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  assert.equal(pkg.dependencies, undefined);
  assert.ok(pkg.devDependencies?.typescript, 'Expected typescript in root devDependencies');
  assert.ok(pkg.devDependencies?.['@types/node'], 'Expected @types/node in root devDependencies');
  assert.equal(pkg.scripts['typecheck:node'], 'tsc -p tsconfig.node.json');
  assert.equal(pkg.scripts['typecheck:renderer'], 'tsc -p tsconfig.renderer.json');
  assert.equal(pkg.scripts.typecheck, 'npm run typecheck:node && npm run typecheck:renderer');

  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'package-lock.json')), true);
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'tsconfig.node.json')), true);
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'tsconfig.renderer.json')), true);
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'types', 'renderer-env.d.ts')), true);

  const nodeTsconfig = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'tsconfig.node.json'), 'utf8'));
  const rendererTsconfig = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'tsconfig.renderer.json'), 'utf8'));
  assert.equal(nodeTsconfig.compilerOptions?.checkJs, true, 'Expected tsconfig.node.json compilerOptions.checkJs === true');
  assert.equal(rendererTsconfig.compilerOptions?.checkJs, true, 'Expected tsconfig.renderer.json compilerOptions.checkJs === true');

  const ciYaml = fs.readFileSync(path.join(ROOT_DIR, '.github', 'workflows', 'ci.yml'), 'utf8').replace(/\r\n/g, '\n');
  const jobs = parseWorkflowJobs(ciYaml);
  const typecheckJob = jobs.find((j) => j.name === 'typecheck');
  assert.ok(typecheckJob, 'Expected typecheck job in ci.yml');
  assert.match(typecheckJob.body, /cache-dependency-path:\s*package-lock\.json/);
  assert.match(typecheckJob.body, /\bnpm ci\b/);
  assert.match(typecheckJob.body, /\bnpm run typecheck\b/);
});

test('package.json registers E2E & release:qa scripts and ci.yml wires e2e jobs without Tier 2 VM suite', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  for (const key of ['test:e2e:cdp', 'test:e2e:blackbox', 'test:e2e:web', 'test:e2e', 'release:qa']) {
    assert.equal(typeof pkg.scripts[key], 'string', `Expected root script ${key}`);
  }
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'agy-daddy-host', 'test', 'e2e', 'cdp-host-injection.e2e.test.js')), true);
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'scripts', 'test', 'e2e-blackbox', 'cli-daemon-tarball.test.js')), true);
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'agy-daddy-plugin-web', 'web', 'scripts', 'verify-ui-geometry.mjs')), true);
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'agy-daddy-plugin-remote', 'web', 'scripts', 'verify-remote-e2e.mjs')), true);
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'scripts', 'release-qa', 'run-release-suite.mjs')), true);

  const ciYaml = fs.readFileSync(path.join(ROOT_DIR, '.github', 'workflows', 'ci.yml'), 'utf8').replace(/\r\n/g, '\n');
  const ciJobs = parseWorkflowJobs(ciYaml);
  const e2eFunc = ciJobs.find((j) => j.name === 'e2e-functional');
  const e2eBlackbox = ciJobs.find((j) => j.name === 'e2e-blackbox');
  assert.ok(e2eFunc, 'Expected e2e-functional job in ci.yml');
  assert.ok(e2eBlackbox, 'Expected e2e-blackbox job in ci.yml');
  assert.match(e2eFunc.body, /npm run test:e2e:cdp/);
  assert.match(e2eFunc.body, /npm run test:e2e:web/);
  assert.match(e2eBlackbox.body, /npm run test:e2e:blackbox/);
  assert.doesNotMatch(ciYaml, /release:qa|run-release-suite\.mjs/, 'Tier 2 VM suite must not run in PR CI');
});

test('ci.yml and release.yml preflight-verify both run npm run verify (including zero-dep Gate 13 i18n check)', () => {
  const ciYaml = fs.readFileSync(path.join(ROOT_DIR, '.github', 'workflows', 'ci.yml'), 'utf8');
  const releaseYaml = fs.readFileSync(path.join(ROOT_DIR, '.github', 'workflows', 'release.yml'), 'utf8');

  const ciJobs = parseWorkflowJobs(ciYaml);
  const ciVerify = ciJobs.find((j) => j.name === 'verify');
  assert.ok(ciVerify, 'Expected verify job in ci.yml');
  assert.match(ciVerify.body, /npm run verify/);

  const releaseJobs = parseWorkflowJobs(releaseYaml);
  const preflight = releaseJobs.find((j) => j.name === 'preflight-verify');
  assert.ok(preflight, 'Expected preflight-verify job in release.yml');
  assert.match(preflight.body, /npm run verify/);
  assert.match(preflight.body, /node scripts\/release\.js plan/);
  const { validateHostLocales } = require('../monorepo');
  assert.equal(typeof validateHostLocales, 'function');
  assert.equal(validateHostLocales(path.join(ROOT_DIR, 'agy-daddy-host', 'locales')), 10);
});
