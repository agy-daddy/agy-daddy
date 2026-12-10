'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

const {
  parsePathInput,
  isExecutableOrInstallerPath,
  isRemoteSshRequest,
  buildOpenWithCommand,
  buildRevealCommand,
  createFileActionsService
} = require('../src/file-actions');
const {
  isRemoteWindowContext,
  parseInlinePathText,
  extractPathFromEventTarget
} = require('../src/ui/file-context-menu');
const { ERROR_CODES } = require('../src/constants');
const { activate, deactivate } = require('../src/node');
const { bundlePluginRendererSource } = require('../../agy-daddy-host/src/core/injector');

function loadPlaywright() {
  const mods = ['playwright', 'playwright-core'];
  for (const mod of mods) {
    try { return require(mod); } catch {}
  }
  const execDir = path.dirname(process.execPath);
  const candidateRoots = [
    path.resolve(execDir, '../lib/node_modules'),
    path.join(execDir, 'node_modules')
  ];
  try {
    const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const globalRoot = execFileSync(npmBin, ['root', '-g'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (globalRoot) candidateRoots.push(globalRoot);
  } catch {}
  for (const root of candidateRoots) {
    for (const mod of mods) {
      const cand = path.join(root, mod);
      if (fs.existsSync(cand)) return require(cand);
    }
  }
  return null;
}

test('parsePathInput & parseInlinePathText handle CJK, spaces, ~, relative, :line:col, #LlineCcol and Windows drive', () => {
  assert.deepEqual(parsePathInput('src/index.ts:42:5'), {
    cleanPath: 'src/index.ts',
    line: 42,
    col: 5
  });
  assert.deepEqual(parsePathInput('README.md#L10C2'), {
    cleanPath: 'README.md',
    line: 10,
    col: 2
  });
  assert.deepEqual(parsePathInput('~/docs/中文 笔记.md#L8'), {
    cleanPath: '~/docs/中文 笔记.md',
    line: 8,
    col: null
  });
  assert.deepEqual(parsePathInput('C:\\repo\\src\\main.ts:12:3'), {
    cleanPath: 'C:\\repo\\src\\main.ts',
    line: 12,
    col: 3
  });
  assert.deepEqual(parsePathInput('C:\\repo\\file.ts'), {
    cleanPath: 'C:\\repo\\file.ts',
    line: null,
    col: null
  });

  const inline = parseInlinePathText('请查看 `docs/我的 文件.md:10:2` 的说明', 8);
  assert.equal(inline?.cleanPath, 'docs/我的 文件.md');
  assert.equal(inline?.line, 10);
  assert.equal(inline?.col, 2);

  assert.equal(parseInlinePathText('https://example.com/src/index.ts:42', 10), null);
  assert.equal(parseInlinePathText('version 1.2.3 and ratio 10:20', 10), null);
});

test('extractPathFromEventTarget enforces chat area scope and excludes http links, <pre>, images, inputs, and remote SSH', () => {
  const makeEl = (opts = {}) => ({
    nodeType: 1,
    textContent: opts.textContent || '',
    children: opts.children || [],
    getAttribute: (k) => opts.attrs?.[k] ?? null,
    closest: (sel) => {
      if (opts.excluded && sel.includes('pre') && opts.inPre) return {};
      if (opts.excluded && sel.includes('input') && opts.inInput) return {};
      if (opts.excluded && sel.includes('img') && opts.inImg) return {};
      if (sel.includes('autoscroll-viewport') && opts.inChat) return {};
      if (sel === 'a[href]' && opts.href) {
        return { getAttribute: (k) => (k === 'href' ? opts.href : null) };
      }
      if (sel === 'code' && opts.inInlineCode) {
        return { textContent: opts.textContent, closest: (s) => (s === 'pre' && opts.inPre ? {} : null) };
      }
      if (sel.includes('[data-file-path]') && opts.chipPath) {
        return {
          getAttribute: (k) => (k === 'data-file-path' ? opts.chipPath : (k === 'data-line' ? opts.chipLine : null))
        };
      }
      return null;
    }
  });

  const doc = {};
  assert.equal(extractPathFromEventTarget({ target: makeEl({ inChat: true, href: 'https://github.com/a/b.ts' }) }, doc), null);
  assert.equal(extractPathFromEventTarget({ target: makeEl({ inChat: true, inPre: true, excluded: true, textContent: 'src/a.ts:1' }) }, doc), null);
  assert.equal(extractPathFromEventTarget({ target: makeEl({ inChat: true, inInput: true, excluded: true, textContent: 'src/a.ts:1' }) }, doc), null);
  assert.equal(extractPathFromEventTarget({ target: makeEl({ inChat: true, inImg: true, excluded: true }) }, doc), null);
  assert.equal(extractPathFromEventTarget({ target: makeEl({ inChat: false, inInlineCode: true, textContent: 'src/a.ts:1' }) }, doc), null);

  const linkHit = extractPathFromEventTarget({
    target: makeEl({ inChat: true, href: 'file:///tmp/demo/src/app.ts#L15C4' })
  }, doc);
  assert.equal(linkHit?.cleanPath, 'file:///tmp/demo/src/app.ts');
  assert.equal(linkHit?.line, 15);
  assert.equal(linkHit?.col, 4);

  const chipHit = extractPathFromEventTarget({
    target: makeEl({ inChat: true, chipPath: 'src/utils.js', chipLine: '22' })
  }, doc);
  assert.equal(chipHit?.cleanPath, 'src/utils.js');
  assert.equal(chipHit?.line, 22);

  const codeHit = extractPathFromEventTarget({
    target: makeEl({ inChat: true, inInlineCode: true, textContent: 'README.md#L10C2' })
  }, doc);
  assert.equal(codeHit?.cleanPath, 'README.md');
  assert.equal(codeHit?.line, 10);
  assert.equal(codeHit?.col, 2);

  assert.equal(isRemoteWindowContext({}, { location: { href: 'vscode-remote://ssh-remote+box/home/u' } }), true);
  assert.equal(isRemoteWindowContext({ title: 'app [SSH: prod]' }, { location: { href: 'http://127.0.0.1' } }), true);
  assert.equal(isRemoteWindowContext({ title: 'app' }, { location: { href: 'http://127.0.0.1' } }), false);
});

test('file-actions security gates block UNC, sensitive credentials, executables, command injection, and Remote SSH', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-file-actions-'));
  const realRoot = fs.realpathSync.native(tmpRoot);
  try {
    const subDir = path.join(realRoot, 'nested dir', '中文子目录');
    fs.mkdirSync(subDir, { recursive: true });
    const safeFile = path.join(subDir, 'hello; $(whoami) & test.ts');
    fs.writeFileSync(safeFile, 'export const x = 1;\n', 'utf8');
    const exeFile = path.join(realRoot, 'run-me.command');
    fs.writeFileSync(exeFile, '#!/bin/sh\necho hi\n', 'utf8');
    const deletedFile = path.join(subDir, 'deleted-file.ts');

    const execCalls = [];
    const svc = createFileActionsService({
      resolveAllowedRoots: async () => [realRoot],
      platform: 'darwin',
      env: { AGY_DADDY_TEST_APPS: 'code,cursor' },
      execFileFn: async (bin, args, opts) => {
        execCalls.push({ bin, args, opts });
        if (bin === 'which') {
          const target = args[0];
          if (target === 'code' || target === 'cursor') return { ok: true, stdout: `/usr/local/bin/${target}\n`, stderr: '' };
          return { ok: false, stdout: '', stderr: '' };
        }
        return { ok: true, stdout: '', stderr: '' };
      }
    });

    // 1. UNC & null bytes & remote file:// blocked
    const uncRes = await svc.inspectContextTarget({ rawPath: '\\\\evil-server\\share\\a.txt' });
    assert.equal(uncRes.ok, false);
    assert.equal(uncRes.errorCode, ERROR_CODES.UNC_PATH_BLOCKED);

    const nullRes = await svc.inspectContextTarget({ rawPath: `${safeFile}\0.txt` });
    assert.equal(nullRes.ok, false);
    assert.equal(nullRes.errorCode, ERROR_CODES.INVALID_PATH);

    // 2. Sensitive credential paths blocked
    const sshRes = await svc.inspectContextTarget({ rawPath: path.join(os.homedir(), '.ssh', 'id_rsa') });
    assert.equal(sshRes.ok, false);
    assert.equal(sshRes.errorCode, ERROR_CODES.SENSITIVE_PATH_BLOCKED);

    const awsRes = await svc.inspectContextTarget({ rawPath: path.join(os.homedir(), '.aws', 'credentials') });
    assert.equal(awsRes.ok, false);
    assert.equal(awsRes.errorCode, ERROR_CODES.SENSITIVE_PATH_BLOCKED);

    // 3. Remote SSH blocked
    assert.equal(isRemoteSshRequest({ isRemote: true }, null), true);
    const remoteRes = await svc.revealInFileManager({ rawPath: safeFile, isRemote: true });
    assert.equal(remoteRes.ok, false);
    assert.equal(remoteRes.errorCode, ERROR_CODES.REMOTE_SSH_DISABLED);

    // 4. Executable/installer blocked on openDefault
    assert.equal(isExecutableOrInstallerPath('/tmp/foo.dmg'), true);
    assert.equal(isExecutableOrInstallerPath('/tmp/foo.exe'), true);
    assert.equal(isExecutableOrInstallerPath('/tmp/foo.pkg'), true);
    assert.equal(isExecutableOrInstallerPath('/tmp/foo.ts'), false);
    const exeOpenRes = await svc.openDefault({ rawPath: exeFile });
    assert.equal(exeOpenRes.ok, false);
    assert.equal(exeOpenRes.errorCode, ERROR_CODES.EXECUTABLE_OPEN_BLOCKED);

    // 5. Deleted file falls back to nearest existing ancestor inside allowedRealRoots
    const delInspect = await svc.inspectContextTarget({ rawPath: deletedFile });
    assert.equal(delInspect.ok, true);
    assert.equal(delInspect.deleted, true);
    assert.equal(delInspect.fallbackDir, subDir);

    const delReveal = await svc.revealInFileManager({ rawPath: deletedFile });
    assert.equal(delReveal.ok, true);
    assert.equal(delReveal.deleted, true);
    assert.equal(delReveal.fallbackDir, subDir);
    const lastRevealCall = execCalls[execCalls.length - 1];
    assert.equal(lastRevealCall.bin, 'open');
    assert.deepEqual(lastRevealCall.args, [subDir]);

    // 6. Special chars / CJK / spaces passed as discrete argv with zero shell interpolation
    const openRes = await svc.openWithApp({ rawPath: `nested dir/中文子目录/hello; $(whoami) & test.ts:42:5`, appId: 'vscode' });
    assert.equal(openRes.ok, true);
    assert.equal(openRes.line, 42);
    assert.equal(openRes.col, 5);
    const lastOpenCall = execCalls[execCalls.length - 1];
    assert.equal(lastOpenCall.bin, '/usr/local/bin/code');
    assert.deepEqual(lastOpenCall.args, ['--goto', `${safeFile}:42:5`]);

    // 7. Copy file uses osascript argv on darwin
    const copyRes = await svc.copyFileToClipboard({ rawPath: safeFile });
    assert.equal(copyRes.ok, true);
    const lastCopyCall = execCalls[execCalls.length - 1];
    assert.equal(lastCopyCall.bin, 'osascript');
    assert.equal(lastCopyCall.args[lastCopyCall.args.length - 1], safeFile);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('buildOpenWithCommand & buildRevealCommand construct safe cross-platform args for IDEs and terminals', () => {
  assert.deepEqual(
    buildOpenWithCommand('cursor', '/repo/a.ts', { line: 12, col: 4, platform: 'darwin', probeResult: { bin: '/usr/local/bin/cursor' } }),
    { bin: '/usr/local/bin/cursor', args: ['--goto', '/repo/a.ts:12:4'] }
  );
  assert.deepEqual(
    buildOpenWithCommand('jetbrains', '/repo/a.ts', { line: 9, col: 2, platform: 'linux', probeResult: { bin: '/usr/bin/webstorm' } }),
    { bin: '/usr/bin/webstorm', args: ['--line', '9', '--column', '2', '/repo/a.ts'] }
  );
  assert.deepEqual(
    buildOpenWithCommand('xcode', '/repo/App.swift', { line: 20, platform: 'darwin', probeResult: { bin: '/usr/bin/xed' } }),
    { bin: '/usr/bin/xed', args: ['--line', '20', '/repo/App.swift'] }
  );
  assert.deepEqual(
    buildOpenWithCommand('zed', '/repo/a.rs', { line: 7, col: 1, platform: 'darwin', probeResult: { bin: '/usr/local/bin/zed' } }),
    { bin: '/usr/local/bin/zed', args: ['/repo/a.rs:7:1'] }
  );
  assert.deepEqual(
    buildOpenWithCommand('iterm2', '/repo/a.ts', { platform: 'darwin', probeResult: { appPath: '/Applications/iTerm.app' } }),
    { bin: 'open', args: ['-a', '/Applications/iTerm.app', '/repo'] }
  );
  assert.deepEqual(
    buildRevealCommand('C:\\repo\\a.ts', { deleted: false, platform: 'win32' }),
    { bin: 'explorer.exe', args: ['/select,C:\\repo\\a.ts'] }
  );
  assert.deepEqual(
    buildRevealCommand('/repo/missing.ts', { deleted: true, fallbackDir: '/repo', platform: 'linux' }),
    { bin: 'xdg-open', args: ['/repo'] }
  );
});

test('node.js registers /file/context-actions/* bridge routes cleanly', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-node-ctx-'));
  const realRoot = fs.realpathSync.native(tmpRoot);
  const sampleFile = path.join(realRoot, 'demo.txt');
  fs.writeFileSync(sampleFile, 'hello', 'utf8');

  const routes = new Map();
  const host = {
    settings: { get: () => ({ enabled: false, allowedRoots: [realRoot] }) },
    bridge: {
      registerRoute: async (route, handler) => {
        routes.set(route, handler);
        return () => routes.delete(route);
      }
    },
    services: { provide: async () => () => {} },
    commands: { register: async () => () => {} }
  };

  try {
    await activate(host);
    for (const r of [
      '/file/context-actions/inspect',
      '/file/context-actions/reveal',
      '/file/context-actions/open-with',
      '/file/context-actions/open-default',
      '/file/context-actions/copy-file'
    ]) {
      assert.equal(routes.has(r), true, `Missing bridge route: ${r}`);
    }

    const inspect = await routes.get('/file/context-actions/inspect')({ rawPath: 'demo.txt:3:1' });
    assert.equal(inspect.ok, true);
    assert.equal(inspect.resolvedPath, sampleFile);
    assert.equal(inspect.line, 3);
    assert.equal(inspect.col, 1);
  } finally {
    await deactivate();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Playwright: chat path context menu renders main, submenu, and deleted-fallback states within viewport across light/dark themes', async (t) => {
  const pw = loadPlaywright();
  if (!pw) {
    t.skip('Playwright not installed in this environment');
    return;
  }

  const bundledCode = bundlePluginRendererSource(path.resolve(__dirname, '../src/renderer.js'));
  const browser = await pw.chromium.launch({ headless: true });
  try {
    const viewports = [{ width: 1280, height: 800 }, { width: 1024, height: 680 }];
    const themes = ['light', 'dark'];

    for (const vp of viewports) {
      for (const theme of themes) {
        const context = await browser.newContext({ viewport: vp });
        const page = await context.newPage();
        const pageErrors = [];
        page.on('pageerror', (e) => pageErrors.push(e.message));
        try {
          await page.setContent(`<!doctype html>
<html lang="zh-CN" data-agy-theme="${theme}">
<head><meta charset="utf-8"><style>
:root {
  --ag-bg-panel: ${theme === 'light' ? '#ffffff' : '#18181b'};
  --ag-bg-card: ${theme === 'light' ? '#f8fafc' : '#27272a'};
  --ag-text-primary: ${theme === 'light' ? '#0f172a' : '#f4f4f5'};
  --ag-text-secondary: ${theme === 'light' ? '#475569' : '#a1a1aa'};
  --ag-text-muted: ${theme === 'light' ? '#64748b' : '#8e8e98'};
  --ag-border-card: ${theme === 'light' ? 'rgba(15,23,42,0.14)' : 'rgba(161,161,170,0.24)'};
  --ag-effective-accent: ${theme === 'light' ? '#7c3aed' : '#a78bfa'};
  --ag-accent-bg: ${theme === 'light' ? 'rgba(124,58,237,0.10)' : 'rgba(167,139,250,0.18)'};
  --ag-ring-warn: ${theme === 'light' ? '#d97706' : '#f59e0b'};
  --ag-ring-danger: ${theme === 'light' ? '#dc2626' : '#ef4444'};
}
body { margin: 0; font-family: -apple-system, sans-serif; background: var(--ag-bg-panel); color: var(--ag-text-primary); }
</style></head>
<body>
  <div data-testid="autoscroll-viewport">
    <div data-testid="agent-response">
      <p>查看 <code id="inline-path">src/index.ts:42:5</code> 或 <a id="http-link" href="https://example.com">外链</a></p>
      <pre id="code-block"><code>const a = "src/not-a-chat-link.ts:1";</code></pre>
    </div>
  </div>
</body>
</html>`);

          await page.evaluate((code) => {
            const module = { exports: {} };
            const fn = new Function('module', 'exports', code);
            fn(module, module.exports);
            window.__viewerPlugin = module.exports;
            return window.__viewerPlugin.mount({
              settings: { get: () => ({ enabled: true, enableChatPathContextMenu: true, preferredExternalEditor: 'cursor' }) },
              anchors: { query: () => null, observe: () => () => {} },
              bridge: {
                call: async (route) => {
                  if (route === '/file/context-actions/inspect') {
                    return {
                      ok: true,
                      platform: 'darwin',
                      resolvedPath: '/workspace/src/index.ts',
                      line: 42,
                      col: 5,
                      deleted: false,
                      executableBlocked: false,
                      supportsCopyFile: true,
                      availableApps: [
                        { id: 'vscode', name: 'VS Code', kind: 'editor', supportsLineCol: true },
                        { id: 'cursor', name: 'Cursor', kind: 'editor', supportsLineCol: true },
                        { id: 'iterm2', name: 'iTerm2', kind: 'terminal', supportsLineCol: false }
                      ]
                    };
                  }
                  return { ok: true };
                }
              }
            });
          }, bundledCode);

          // Trigger right-click near bottom-right corner to verify viewport clamping
          await page.evaluate(({ x, y }) => {
            const el = document.getElementById('inline-path');
            el.dispatchEvent(new MouseEvent('contextmenu', {
              bubbles: true,
              cancelable: true,
              clientX: x,
              clientY: y
            }));
          }, { x: vp.width - 20, y: vp.height - 20 });
          await page.waitForFunction(() => Boolean(
            document.querySelector('[data-agy-viewer-context-menu="true"]')?.shadowRoot?.querySelector('.agy-cm-menu')
          ));

          const geom = await page.evaluate(() => {
            const host = document.querySelector('[data-agy-viewer-context-menu="true"]');
            const sr = host?.shadowRoot;
            const menu = sr?.querySelector('.agy-cm-menu');
            if (!menu) return null;
            const openWithBtn = sr.querySelector('[data-action-id="open-with"]');
            openWithBtn.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
            const sub = sr.querySelector('.agy-cm-submenu');
            const mRect = menu.getBoundingClientRect();
            const sRect = sub?.getBoundingClientRect();
            return {
              vw: window.innerWidth,
              vh: window.innerHeight,
              menuRect: { top: mRect.top, left: mRect.left, right: mRect.right, bottom: mRect.bottom },
              subRect: sRect ? { top: sRect.top, left: sRect.left, right: sRect.right, bottom: sRect.bottom } : null,
              hasPreferredBadge: Boolean(sr.querySelector('.agy-cm-badge'))
            };
          });

          assert.ok(geom, `Context menu should render in ${theme} ${vp.width}x${vp.height}`);
          assert.ok(geom.menuRect.top >= 0 && geom.menuRect.bottom <= geom.vh);
          assert.ok(geom.menuRect.left >= 0 && geom.menuRect.right <= geom.vw);
          assert.ok(geom.subRect, 'Submenu should render');
          assert.ok(geom.subRect.top >= 0 && geom.subRect.bottom <= geom.vh);
          assert.ok(geom.subRect.left >= 0 && geom.subRect.right <= geom.vw);
          assert.equal(geom.hasPreferredBadge, true);
          assert.equal(pageErrors.length, 0);
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
});
