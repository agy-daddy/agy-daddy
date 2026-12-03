'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { MobileRemoteServer } = require('../src/pwa-server');
const {
  createMobileWorkspaceService,
  isSensitiveWorkspacePath,
  unquoteGitPath,
  filterSensitiveGitDiff
} = require('../src/mobile-workspace');

test('S4: blocks all sensitive secret patterns (case-insensitive, symlink-aware) on L0 read, L2 write, and tree listing', async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-s4-'));
  try {
    const sensitiveFiles = [
      '.env',
      '.env.local',
      '.ENV.PRODUCTION',
      'certs/server.pem',
      'certs/PRIVATE.KEY',
      'certs/client.p12',
      'certs/bundle.PFX',
      'keys/id_rsa',
      'keys/id_rsa.pub',
      'keys/ID_ED25519_work',
      '.npmrc',
      '.pypirc',
      '.netrc',
      '.git/config',
      '.git-credentials',
      '.aws/credentials',
      '.ssh/config',
      '.docker/config.json'
    ];
    for (const rel of sensitiveFiles) {
      const full = path.join(ws, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, `SECRET=${rel}\n`);
    }
    fs.writeFileSync(path.join(ws, 'README.md'), '# Safe readme\n');
    fs.mkdirSync(path.join(ws, 'src'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'src/app.js'), 'console.log(1);\n');

    // Symlinks pointing to sensitive files inside the same workspace
    fs.symlinkSync(path.join(ws, '.env'), path.join(ws, 'public-link.txt'));
    fs.symlinkSync(path.join(ws, '.ssh'), path.join(ws, 'safe-ssh-dir'));

    assert.equal(isSensitiveWorkspacePath('.env'), true);
    assert.equal(isSensitiveWorkspacePath('src/app.js'), false);

    let perm = 'L0';
    const token = 's4-tok-'.padEnd(48, 'b');
    const wsSvc = createMobileWorkspaceService({ allowedRoots: [ws] });
    const srv = new MobileRemoteServer({
      port: 0,
      staticDir: '',
      getToken: () => token,
      getPermissionLevel: () => perm,
      mobileWorkspace: wsSvc
    });
    await srv.start();
    try {
      const base = `http://127.0.0.1:${srv.port}`;
      const realWs = fs.realpathSync(ws);
      const sessToken = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 's4-fs-dev' } }).token;
      const auth = { Authorization: `Bearer ${sessToken}`, 'Content-Type': 'application/json' };

      // L0 read blocked for every sensitive pattern + symlink
      for (const rel of [...sensitiveFiles, 'public-link.txt', 'safe-ssh-dir/config']) {
        const q = new URLSearchParams({ root: realWs, path: rel });
        const r = await fetch(`${base}/api/v1/fs/read?${q}`, { headers: auth });
        assert.equal(r.status, 403, `Expected 403 reading ${rel}`);
        const j = await r.json();
        assert.equal(j.error, 'SENSITIVE_FILE_BLOCKED', `Unexpected error for ${rel}`);
      }

      // Normal file still readable at L0
      const okRead = await fetch(`${base}/api/v1/fs/read?${new URLSearchParams({ root: realWs, path: 'README.md' })}`, { headers: auth });
      assert.equal(okRead.status, 200);

      // Tree hides all sensitive files, .aws/.ssh, and symlinks to sensitive targets
      const treeRes = await fetch(`${base}/api/v1/fs/tree?${new URLSearchParams({ root: realWs, depth: '4' })}`, { headers: auth });
      assert.equal(treeRes.status, 200);
      const treeJson = await treeRes.json();
      const collectPaths = (entries) => {
        const out = [];
        for (const e of entries || []) {
          out.push(e.path);
          if (Array.isArray(e.children)) out.push(...collectPaths(e.children));
        }
        return out;
      };
      const listed = collectPaths(treeJson.entries);
      assert.ok(listed.includes('README.md'));
      assert.ok(listed.includes('src/app.js'));
      for (const hidden of [...sensitiveFiles, '.aws', '.ssh', 'public-link.txt', 'safe-ssh-dir']) {
        assert.equal(listed.includes(hidden), false, `Tree must hide ${hidden}`);
      }

      // L2 write also blocked for sensitive files and symlinks to sensitive files
      perm = 'L2';
      for (const rel of ['.env', '.env.prod', 'certs/new.key', '.npmrc', '.ssh/authorized_keys', '.docker/config.json', 'public-link.txt']) {
        const w = await fetch(`${base}/api/v1/fs/write`, {
          method: 'PUT',
          headers: auth,
          body: JSON.stringify({ root: realWs, path: rel, content: 'overwritten' })
        });
        assert.equal(w.status, 403, `Expected 403 writing ${rel}`);
        const wj = await w.json();
        assert.equal(wj.error, 'SENSITIVE_FILE_BLOCKED');
      }
      assert.equal(fs.readFileSync(path.join(ws, '.env'), 'utf8'), 'SECRET=.env\n');
    } finally {
      await srv.stop();
    }
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('Review-4 (S4): .env. boundary and /api/v1/git/diff blocks/strips sensitive tracked, staged, and symlinked files', async (t) => {
  const { execFileSync } = require('node:child_process');
  assert.equal(isSensitiveWorkspacePath('.env.'), true);
  assert.equal(isSensitiveWorkspacePath('.ENV.'), true);

  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-s4-git-'));
  try {
    execFileSync('git', ['init'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo, stdio: 'ignore' });
    fs.writeFileSync(path.join(repo, 'app.js'), 'const a = 1;\n');
    execFileSync('git', ['add', 'app.js'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' });

    // Modify normal file + tracked/staged sensitive files + symlink to .env
    const isWin = process.platform === 'win32';
    fs.writeFileSync(path.join(repo, 'app.js'), 'const a = 2;\n');
    fs.writeFileSync(path.join(repo, '.env'), 'SECRET_ENV_VAL=topsecret1\n');
    fs.writeFileSync(path.join(repo, 'private.key'), 'PRIVATE_KEY_DATA\n');
    const filesToStage = ['.env', 'private.key'];
    if (!isWin) {
      // Windows NTFS strips trailing dots on paths like ".env."; path policy for ".env." is still asserted below
      fs.writeFileSync(path.join(repo, '.env.'), 'SECRET_DOT_VAL=topsecret2\n');
      filesToStage.push('.env.');
    }
    let hasSymlink = false;
    try {
      fs.symlinkSync(path.join(repo, '.env'), path.join(repo, 'link-to-env.txt'), 'file');
      hasSymlink = true;
    } catch (err) {
      if (isWin && (err?.code === 'EPERM' || err?.code === 'EACCES')) {
        t.diagnostic(`Skipping Windows symlink fixture creation due to ${err.code}`);
      } else {
        throw err;
      }
    }
    execFileSync('git', ['add', ...filesToStage], { cwd: repo, stdio: 'ignore' });

    const wsSvc = createMobileWorkspaceService({ allowedRoots: [repo] });
    const srv = new MobileRemoteServer({
      port: 0,
      staticDir: '',
      getToken: () => 'tok-s4-git',
      getPermissionLevel: () => 'L0',
      mobileWorkspace: wsSvc
    });
    await srv.start();
    try {
      const base = `http://127.0.0.1:${srv.port}`;
      const realRepo = fs.realpathSync(repo);
      const sessToken = srv.issueDeviceSession({ headers: { 'x-ag-device-hint': 's4-git-dev' } }).token;
      const auth = { Authorization: `Bearer ${sessToken}` };

      // Single-file diff for .env, .env., private.key, and (when present) symlink-to-env returns 403 on all platforms
      const singleChecks = ['.env', '.env.', 'private.key', ...(hasSymlink ? ['link-to-env.txt'] : [])];
      for (const rel of singleChecks) {
        const res = await fetch(`${base}/api/v1/git/diff?${new URLSearchParams({ root: realRepo, path: rel })}`, { headers: auth });
        assert.equal(res.status, 403, `Expected 403 git diff for ${rel}`);
        assert.equal((await res.json()).error, 'SENSITIVE_FILE_BLOCKED');
      }

      // Whole-repo diff omits all sensitive files from both files[] and diffText
      const allRes = await fetch(`${base}/api/v1/git/diff?${new URLSearchParams({ root: realRepo })}`, { headers: auth });
      assert.equal(allRes.status, 200);
      const allJson = await allRes.json();
      assert.ok(allJson.files.some((f) => f.path === 'app.js'));
      assert.equal(allJson.files.some((f) => ['.env', '.env.', 'private.key', 'link-to-env.txt'].includes(f.path)), false);
      assert.match(allJson.diffText, /const a = 2;/);
      assert.equal(allJson.diffText.includes('SECRET_ENV_VAL'), false);
      assert.equal(allJson.diffText.includes('SECRET_DOT_VAL'), false);
      assert.equal(allJson.diffText.includes('PRIVATE_KEY_DATA'), false);
    } finally {
      await srv.stop();
    }
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('Review2-4 (S4): NUL-separated git diff strips non-ASCII octal-escaped sensitive paths, renames, and malformed patches', async () => {
  const { execFileSync } = require('node:child_process');

  // Direct C-escape octal decode & fail-closed chunk checks
  assert.equal(unquoteGitPath('".env.\\344\\270\\255\\346\\226\\207"'), '.env.中文');
  assert.equal(unquoteGitPath('"unterminated'), null);
  assert.equal(filterSensitiveGitDiff('', 'stray hunk without diff --git header\n+SECRET=1\n'), '');
  assert.equal(filterSensitiveGitDiff('', 'diff --git "unterminated "b/x"\n+SECRET=1\n'), '');

  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-s4-octal-'));
  try {
    execFileSync('git', ['init'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo, stdio: 'ignore' });
    // Force C-style octal quoting in git config to simulate default macOS behavior explicitly
    execFileSync('git', ['config', 'core.quotepath', 'true'], { cwd: repo, stdio: 'ignore' });

    fs.writeFileSync(path.join(repo, 'app.js'), 'export const x = 1;\n');
    fs.writeFileSync(path.join(repo, 'public-src.txt'), 'NORMAL_BEFORE_RENAME_TO_SENSITIVE=secret_r2\n');
    fs.writeFileSync(path.join(repo, '.env.secret'), 'SENSITIVE_BEFORE_RENAME=secret_r1\n');
    execFileSync('git', ['add', 'app.js', 'public-src.txt', '.env.secret'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' });

    fs.writeFileSync(path.join(repo, 'app.js'), 'export const x = 2;\n');
    fs.writeFileSync(path.join(repo, '.env.中文'), 'SECRET_NON_ASCII=octal_secret\n');
    fs.renameSync(path.join(repo, '.env.secret'), path.join(repo, 'renamed-public.txt'));
    fs.renameSync(path.join(repo, 'public-src.txt'), path.join(repo, '.env.重命名'));
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });

    const wsSvc = createMobileWorkspaceService({ allowedRoots: [repo] });
    const diffRes = await wsSvc.getGitDiff({ root: fs.realpathSync(repo) });
    assert.equal(diffRes.ok, true);
    assert.ok(diffRes.files.some((f) => f.path === 'app.js'));
    assert.equal(diffRes.files.some((f) => f.path.includes('.env') || f.path === 'renamed-public.txt'), false);
    assert.match(diffRes.diffText, /export const x = 2;/);
    assert.equal(diffRes.diffText.includes('octal_secret'), false);
    assert.equal(diffRes.diffText.includes('secret_r1'), false);
    assert.equal(diffRes.diffText.includes('secret_r2'), false);
    assert.equal(diffRes.diffText.includes('renamed-public.txt'), false);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('Review3-4 & Review3-5 (S4): ordinary a/ b/ dirs preserve Git diff patches and POSIX literal backslashes follow OS path semantics', async () => {
  const { execFileSync } = require('node:child_process');

  // Empty safe set fail-closed guard
  assert.equal(
    filterSensitiveGitDiff('', 'diff --git a/notes.txt b/notes.txt\n+++ b/notes.txt\n+hi\n', {
      knownSafePaths: new Set(),
      requireKnownSafePaths: true
    }),
    ''
  );

  // Platform-aware backslash path semantics
  assert.equal(isSensitiveWorkspacePath('certs\\server.pem', { platform: 'win32' }), true);
  assert.equal(isSensitiveWorkspacePath('.env.\\foo', { platform: 'posix' }), true);

  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-s4-ab-'));
  try {
    execFileSync('git', ['init'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo, stdio: 'ignore' });

    fs.mkdirSync(path.join(repo, 'a'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'b'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'a', 'notes.txt'), 'a initial\n');
    fs.writeFileSync(path.join(repo, 'b', 'readme.md'), 'b initial\n');
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' });

    fs.writeFileSync(path.join(repo, 'a', 'notes.txt'), 'a modified\n');
    fs.writeFileSync(path.join(repo, 'b', 'readme.md'), 'b modified\n');
    if (process.platform !== 'win32') {
      fs.writeFileSync(path.join(repo, '.env.\\foo'), 'POSIX_BACKSLASH_SECRET=1\n');
      fs.writeFileSync(path.join(repo, 'safe\\dot.env'), 'LITERAL_SAFE_NAME=ok\n');
    }
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });

    const realRepo = fs.realpathSync(repo);
    const wsSvc = createMobileWorkspaceService({ allowedRoots: [realRepo] });

    // Whole-repo diff preserves both a/notes.txt and b/readme.md patches and excludes .env.\foo
    const allDiff = await wsSvc.getGitDiff({ root: realRepo });
    assert.equal(allDiff.ok, true);
    assert.equal(allDiff.files.some((f) => f.path === 'a/notes.txt'), true);
    assert.equal(allDiff.files.some((f) => f.path === 'b/readme.md'), true);
    assert.match(allDiff.diffText, /diff --git a\/a\/notes\.txt b\/a\/notes\.txt/);
    assert.match(allDiff.diffText, /a modified/);
    assert.match(allDiff.diffText, /diff --git a\/b\/readme\.md b\/b\/readme\.md/);
    assert.match(allDiff.diffText, /b modified/);
    assert.equal(allDiff.diffText.includes('POSIX_BACKSLASH_SECRET'), false);

    // Single-file diffs for a/notes.txt and b/readme.md also return full patches
    const aDiff = await wsSvc.getGitDiff({ root: realRepo, path: 'a/notes.txt' });
    assert.equal(aDiff.ok, true);
    assert.match(aDiff.diffText, /a modified/);
    const bDiff = await wsSvc.getGitDiff({ root: realRepo, path: 'b/readme.md' });
    assert.equal(bDiff.ok, true);
    assert.match(bDiff.diffText, /b modified/);

    // Direct listTree, readFile, writeFile enforce same POSIX backslash basename policy
    if (process.platform !== 'win32') {
      const readBlocked = wsSvc.readFile({ root: realRepo, path: '.env.\\foo' });
      assert.equal(readBlocked.statusCode, 403);
      assert.equal(readBlocked.error, 'SENSITIVE_FILE_BLOCKED');

      const writeBlocked = wsSvc.writeFile({ root: realRepo, path: '.env.\\bar', content: 'x' });
      assert.equal(writeBlocked.statusCode, 403);
      assert.equal(writeBlocked.error, 'SENSITIVE_FILE_BLOCKED');

      const treeRes = wsSvc.listTree({ root: realRepo, depth: 3 });
      assert.equal(treeRes.ok, true);
      const treeNames = treeRes.entries.map((e) => e.name);
      assert.equal(treeNames.includes('.env.\\foo'), false);
      assert.equal(treeNames.includes('safe\\dot.env'), true);

      const safeRead = wsSvc.readFile({ root: realRepo, path: 'safe\\dot.env' });
      assert.equal(safeRead.ok, true);
      assert.equal(safeRead.content, 'LITERAL_SAFE_NAME=ok\n');
    }
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('Review4-4 (S4): Git diff preserves ordinary patches even with repo diff.noprefix=true or diff.mnemonicPrefix=true', async () => {
  const { execFileSync } = require('node:child_process');
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-r4-prefix-'));
  try {
    const realRepo = fs.realpathSync(repo);
    execFileSync('git', ['init'], { cwd: realRepo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: realRepo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: realRepo, stdio: 'ignore' });

    fs.mkdirSync(path.join(realRepo, 'a'), { recursive: true });
    fs.writeFileSync(path.join(realRepo, 'app.js'), 'const v = 1;\n');
    fs.writeFileSync(path.join(realRepo, 'a', 'notes.txt'), 'notes 1\n');
    execFileSync('git', ['add', '-A'], { cwd: realRepo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: realRepo, stdio: 'ignore' });

    fs.writeFileSync(path.join(realRepo, 'app.js'), 'const v = 2;\n');
    fs.writeFileSync(path.join(realRepo, 'a', 'notes.txt'), 'notes 2\n');
    fs.writeFileSync(path.join(realRepo, '.env'), 'PREFIX_SECRET=leak\n');
    execFileSync('git', ['add', '-A'], { cwd: realRepo, stdio: 'ignore' });

    const wsSvc = createMobileWorkspaceService({ allowedRoots: [realRepo] });

    for (const [cfgKey, cfgVal] of [['diff.noprefix', 'true'], ['diff.mnemonicPrefix', 'true']]) {
      execFileSync('git', ['config', cfgKey, cfgVal], { cwd: realRepo, stdio: 'ignore' });
      const allDiff = await wsSvc.getGitDiff({ root: realRepo });
      assert.equal(allDiff.ok, true);
      assert.equal(allDiff.files.some((f) => f.path === 'app.js'), true, `${cfgKey}: missing app.js in files`);
      assert.equal(allDiff.files.some((f) => f.path === 'a/notes.txt'), true, `${cfgKey}: missing a/notes.txt in files`);
      assert.match(allDiff.diffText, /const v = 2;/, `${cfgKey}: missing app.js patch`);
      assert.match(allDiff.diffText, /notes 2/, `${cfgKey}: missing a/notes.txt patch`);
      assert.equal(allDiff.diffText.includes('PREFIX_SECRET'), false, `${cfgKey}: leaked .env`);

      const singleDiff = await wsSvc.getGitDiff({ root: realRepo, path: 'a/notes.txt' });
      assert.equal(singleDiff.ok, true);
      assert.match(singleDiff.diffText, /notes 2/, `${cfgKey}: missing single-file a/notes.txt patch`);

      execFileSync('git', ['config', '--unset', cfgKey], { cwd: realRepo, stdio: 'ignore' });
    }
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('S4 regression: cross-platform Git diff keeps valid Unicode/emoji patches, blocks .env, and decodes quoted/trailing-space headers', async () => {
  assert.equal(unquoteGitPath('"a/note \\"🚀\\".md"'), 'a/note "🚀".md');
  assert.equal(unquoteGitPath('"a/note \\"\\360\\237\\232\\200\\".md"'), 'a/note "🚀".md');
  assert.equal(unquoteGitPath('a/trailing .txt '), 'a/trailing .txt ');

  const syntheticDiff = [
    'diff --git "a/note \\"🚀\\".md" "b/note \\"🚀\\".md"',
    '--- "a/note \\"🚀\\".md"',
    '+++ "b/note \\"🚀\\".md"',
    '@@ -1 +1 @@',
    '+emoji-ok',
    'diff --git a/trailing .txt  b/trailing .txt ',
    '--- a/trailing .txt \t',
    '+++ b/trailing .txt \t',
    '@@ -1 +1 @@',
    '+trailing-ok',
    'diff --git a/.env b/.env',
    '--- a/.env',
    '+++ b/.env',
    '@@ -1 +1 @@',
    '+SECRET_HIDE=1',
    ''
  ].join('\n');
  const filtered = filterSensitiveGitDiff(null, syntheticDiff, {
    knownSafePaths: new Set(['note "🚀".md', 'trailing .txt ']),
    knownSensitivePaths: new Set(['.env']),
    requireKnownSafePaths: true
  });
  assert.match(filtered, /emoji-ok/);
  assert.match(filtered, /trailing-ok/);
  assert.equal(filtered.includes('SECRET_HIDE'), false);

  const { execFileSync } = require('node:child_process');
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-s4-unicode-'));
  try {
    const realRepo = fs.realpathSync(repo);
    execFileSync('git', ['init'], { cwd: realRepo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: realRepo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: realRepo, stdio: 'ignore' });

    const unicodeName = 'note-🚀-中文.md';
    fs.writeFileSync(path.join(realRepo, unicodeName), 'base unicode\n');
    execFileSync('git', ['add', '-A'], { cwd: realRepo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: realRepo, stdio: 'ignore' });

    fs.writeFileSync(path.join(realRepo, unicodeName), 'updated unicode patch\n');
    fs.writeFileSync(path.join(realRepo, '.env'), 'SECRET_SHOULD_HIDE=1\n');
    execFileSync('git', ['add', '-A'], { cwd: realRepo, stdio: 'ignore' });

    const wsSvc = createMobileWorkspaceService({ allowedRoots: [realRepo] });
    const whole = await wsSvc.getGitDiff({ root: realRepo });
    assert.equal(whole.ok, true);
    assert.equal(whole.files.some((f) => f.path === unicodeName), true);
    assert.equal(whole.files.some((f) => f.path === '.env'), false);
    assert.match(whole.diffText, /updated unicode patch/);
    assert.equal(whole.diffText.includes('SECRET_SHOULD_HIDE'), false);

    const singleUnicode = await wsSvc.getGitDiff({ root: realRepo, path: unicodeName });
    assert.equal(singleUnicode.ok, true);
    assert.match(singleUnicode.diffText, /updated unicode patch/);

    const envRes = await wsSvc.getGitDiff({ root: realRepo, path: '.env' });
    assert.equal(envRes.ok, false);
    assert.equal(envRes.statusCode, 403);
    assert.equal(envRes.error, 'SENSITIVE_FILE_BLOCKED');
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test(
  'S4 regression (POSIX): Git diff keeps patches for physical filenames with quotes+emoji and trailing spaces while blocking .env',
  { skip: process.platform === 'win32' ? 'Windows NTFS forbids double quotes and strips trailing spaces in filenames' : false },
  async () => {
    const { execFileSync } = require('node:child_process');
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-s4-valid-names-'));
    try {
      const realRepo = fs.realpathSync(repo);
      execFileSync('git', ['init'], { cwd: realRepo, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: realRepo, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: realRepo, stdio: 'ignore' });

      const emojiQuoted = 'note "🚀".md';
      const trailingSpace = 'trailing .txt ';
      fs.writeFileSync(path.join(realRepo, emojiQuoted), 'base emoji\n');
      fs.writeFileSync(path.join(realRepo, trailingSpace), 'base trailing\n');
      execFileSync('git', ['add', '-A'], { cwd: realRepo, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'init'], { cwd: realRepo, stdio: 'ignore' });

      fs.writeFileSync(path.join(realRepo, emojiQuoted), 'updated emoji patch\n');
      fs.writeFileSync(path.join(realRepo, trailingSpace), 'updated trailing space patch\n');
      fs.writeFileSync(path.join(realRepo, '.env'), 'SECRET_SHOULD_HIDE=1\n');
      execFileSync('git', ['add', '-A'], { cwd: realRepo, stdio: 'ignore' });

      const wsSvc = createMobileWorkspaceService({ allowedRoots: [realRepo] });
      const whole = await wsSvc.getGitDiff({ root: realRepo });
      assert.equal(whole.ok, true);
      assert.equal(whole.files.some((f) => f.path === emojiQuoted), true);
      assert.equal(whole.files.some((f) => f.path === trailingSpace), true);
      assert.equal(whole.files.some((f) => f.path === '.env'), false);
      assert.match(whole.diffText, /updated emoji patch/);
      assert.match(whole.diffText, /updated trailing space patch/);
      assert.equal(whole.diffText.includes('SECRET_SHOULD_HIDE'), false);

      const singleEmoji = await wsSvc.getGitDiff({ root: realRepo, path: emojiQuoted });
      assert.equal(singleEmoji.ok, true);
      assert.match(singleEmoji.diffText, /updated emoji patch/);

      const singleTrailing = await wsSvc.getGitDiff({ root: realRepo, path: trailingSpace });
      assert.equal(singleTrailing.ok, true);
      assert.match(singleTrailing.diffText, /updated trailing space patch/);

      const envRes = await wsSvc.getGitDiff({ root: realRepo, path: '.env' });
      assert.equal(envRes.ok, false);
      assert.equal(envRes.statusCode, 403);
      assert.equal(envRes.error, 'SENSITIVE_FILE_BLOCKED');
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  }
);
