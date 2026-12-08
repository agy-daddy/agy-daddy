'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { createMockDocument, createMockElement } = require('../../agy-daddy-host/sdk');
const { createRedactor } = require('../../agy-daddy-host/src/core/redactor');
const { bundlePluginRendererSource } = require('../../agy-daddy-host/src/core/injector');
const { activate, deactivate } = require('../src/node');
const { mount, dispose } = require('../src/renderer');
const { createArtifactResultsStore } = require('../src/artifact-results-store');
const { renderMarkdownToSafeHtml, renderSafeMarkdown, sanitizeSafeUrl } = require('../src/ui/safe-markdown');
const { ARTIFACT_RESULT_STYLES } = require('../src/styles');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createMemoryStorage() {
  const files = new Map();
  return {
    files,
    readJson(name, fallback) {
      if (!files.has(name)) return { ok: true, data: fallback };
      return { ok: true, data: JSON.parse(files.get(name)) };
    },
    writeJson(name, data) {
      files.set(name, JSON.stringify(data));
      return { ok: true };
    }
  };
}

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
    const cleanEnv = { ...process.env };
    delete cleanEnv.npm_config_prefix;
    delete cleanEnv.NPM_CONFIG_PREFIX;
    const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const globalRoot = execFileSync(npmBin, ['root', '-g'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: cleanEnv
    }).trim();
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

test('artifact-results-store: 脱敏持久化、容量滚动上限与按 sessionId/worktreePath 查询', () => {
  const storage = createMemoryStorage();
  const redactor = createRedactor();
  const store = createArtifactResultsStore(storage, { redactor, maxEntries: 3 });

  const secretToken = 'ghp_1234567890abcdefghijklmnopqrstuvwxyz';
  const r1 = store.saveResult({
    runId: 'run-1',
    sessionId: 'sess-a',
    adapterId: 'pi',
    title: 'First Task',
    status: 'completed',
    summary: `Done with token ${secretToken}`,
    worktreePath: '/tmp/wt-alpha/',
    changedFiles: ['src/a.js', { path: 'src/b.js', status: 'A', additions: 10, deletions: 0 }]
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.entry.summary.includes(secretToken), false, 'sensitive token must be redacted before storage');

  store.saveResult({ id: 'run-2', sessionId: 'sess-b', adapterId: 'claude', title: 'Second', status: 'partial', summary: 'Partial', worktreePath: '/tmp/wt-beta' });
  store.saveResult({ id: 'run-3', sessionId: 'sess-a', adapterId: 'codex', title: 'Third', status: 'blocked', summary: 'Blocked', worktreePath: '/tmp/wt-alpha' });
  store.saveResult({ id: 'run-4', sessionId: 'sess-c', title: 'Fourth', status: 'error', summary: 'Err', worktreePath: '/tmp/wt-gamma' });

  const all = store.listResults({});
  assert.equal(all.ok, true);
  assert.equal(all.items.length, 3, 'rolling capacity limit must keep at most 3 entries');
  assert.deepEqual(all.items.map((x) => x.id), ['run-4', 'run-3', 'run-2']);

  const bySession = store.listResults({ sessionId: 'sess-a' });
  assert.equal(bySession.items.length, 1);
  assert.equal(bySession.items[0].id, 'run-3');

  const byWt = store.listResults({ worktreePath: '/tmp/wt-alpha/' });
  assert.equal(byWt.items.length, 1);
  assert.equal(byWt.items[0].id, 'run-3');

  const missing = store.getResult('run-1');
  assert.equal(missing.ok, false);
  assert.equal(missing.errorCode, 'NOT_FOUND');
});

test('viewer node.js: 订阅 host:agent-handoff-completed@1 脱敏归档且零污染项目 Worktree', async () => {
  const repoDir = makeTempDir('agy-artifact-wt-');
  const storage = createMemoryStorage();
  const redactor = createRedactor();
  const routes = new Map();
  const eventHandlers = new Map();
  const emittedEvents = [];

  try {
    execFileSync('git', ['-C', repoDir, 'init'], { encoding: 'utf8' });
    fs.writeFileSync(path.join(repoDir, 'README.md'), '# Clean Repo\n', 'utf8');
    execFileSync('git', ['-C', repoDir, 'add', 'README.md'], { encoding: 'utf8' });
    execFileSync('git', ['-C', repoDir, 'commit', '-m', 'init'], {
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'T',
        GIT_AUTHOR_EMAIL: 't@example.com',
        GIT_COMMITTER_NAME: 'T',
        GIT_COMMITTER_EMAIL: 't@example.com'
      }
    });

    const fakeHost = {
      storage,
      redactor,
      settings: {
        get: () => ({ enabled: false, allowedRoots: [repoDir] }),
        onChange: () => () => {}
      },
      bridge: {
        registerRoute: async (p, fn) => {
          routes.set(p, fn);
          return () => routes.delete(p);
        }
      },
      services: { provide: async () => () => {} },
      commands: { register: async () => () => {} },
      events: {
        emit: (topic, payload) => emittedEvents.push({ topic, payload }),
        on: (topic, fn) => {
          if (!eventHandlers.has(topic)) eventHandlers.set(topic, []);
          eventHandlers.get(topic).push(fn);
          return () => {};
        }
      },
      state: { set: () => {}, get: () => null }
    };

    await activate(fakeHost);

    const handoffSecret = 'sk-proj-secret1234567890abcdef1234567890';
    for (const fn of eventHandlers.get('host:agent-handoff-completed@1') || []) {
      fn({
        runId: 'handoff-101',
        sessionId: 's-1',
        adapterId: 'claude',
        title: 'Refactor auth guard',
        status: 'completed',
        summary: `Used key ${handoffSecret} in test`,
        worktreePath: repoDir,
        changedFiles: ['README.md']
      });
    }

    const listRes = await routes.get('/artifact-results/list')({ sessionId: 's-1' });
    assert.equal(listRes.ok, true);
    assert.equal(listRes.items.length, 1);
    assert.equal(listRes.items[0].id, 'handoff-101');

    const getRes = await routes.get('/artifact-results/get')({ id: 'handoff-101' });
    assert.equal(getRes.ok, true);
    assert.equal(getRes.entry.summary.includes(handoffSecret), false);
    assert.equal(emittedEvents.some((e) => e.topic === 'viewer:artifact-result-archived@1'), true);

    const gitStatus = execFileSync('git', ['-C', repoDir, 'status', '--porcelain'], { encoding: 'utf8' }).trim();
    assert.equal(gitStatus, '', 'Worktree git status must remain completely clean');
  } finally {
    await deactivate();
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
});

test('safe-markdown: 严格防 XSS，拦截 script/事件属性/javascript: 与 data: 链接', () => {
  const xssPayload = [
    '# Title <script>alert(1)</script>',
    '',
    'Text with <img src=x onerror=alert(1)> and <svg onload="alert(2)">.',
    '',
    '[bad js](javascript:alert(1))',
    '[bad tab](java\tscript:alert(2))',
    '[bad data](data:text/html,<script>alert(3)</script>)',
    '[good link](https://example.com/docs?a=1&b=2)',
    '',
    '- item with `<script>inline</script>`'
  ].join('\n');

  const html = renderMarkdownToSafeHtml(xssPayload);
  assert.equal(html.includes('<script>'), false);
  assert.equal(html.includes('<img'), false);
  assert.equal(html.includes('<svg'), false);
  assert.equal(html.includes('href="javascript:'), false);
  assert.equal(html.includes('href="data:'), false);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /href="https:\/\/example\.com\/docs\?a=1&amp;b=2"/);

  assert.equal(sanitizeSafeUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeSafeUrl('https://github.com/agy-daddy'), 'https://github.com/agy-daddy');

  const doc = createMockDocument();
  const container = createMockElement('div', doc);
  renderSafeMarkdown(doc, xssPayload, container);
  const allNodes = [];
  const walk = (n) => {
    allNodes.push(n);
    for (const c of n.children || []) walk(c);
  };
  walk(container);
  assert.equal(allNodes.some((n) => ['script', 'img', 'svg', 'iframe'].includes(String(n.tagName || '').toLowerCase())), false);
});

test('viewer Service 扩展、向后兼容、rightSidebar 互斥、Diff 联动、恢复点与 Composer 降级', async () => {
  const prevDoc = globalThis.document;
  const doc = createMockDocument();
  globalThis.document = doc;
  const headerAnchor = createMockElement('div', doc);
  doc.body.appendChild(headerAnchor);

  const storage = createMemoryStorage();
  const redactor = createRedactor();
  const store = createArtifactResultsStore(storage, { redactor });

  const registeredServices = new Map();
  const registeredSidebar = new Map();
  let activeSidebarId = null;
  const bridgeCalls = [];
  const composerInserted = [];

  const ctx = {
    anchors: {
      query: (name) => (name === 'fileViewer.header' ? headerAnchor : null),
      observe: () => () => {}
    },
    settings: {
      get: () => ({ enabled: true, enableGitDiff: true }),
      onChange: () => () => {}
    },
    events: {
      on: () => () => {},
      emit: () => {}
    },
    services: {
      provide: (name, methods) => {
        registeredServices.set(name, methods);
        return () => registeredServices.delete(name);
      },
      get: (name) => registeredServices.get(name) || null,
      call: async (name, method, args = []) => {
        const svc = registeredServices.get(name);
        return await svc[method](...args);
      }
    },
    rightSidebar: {
      registerEntry: (def) => {
        const bodyEl = createMockElement('div', doc);
        registeredSidebar.set(def.id, { def, bodyEl });
        return { dispose: () => registeredSidebar.delete(def.id) };
      },
      toggleEntry: async (id, force) => {
        const next = typeof force === 'boolean' ? force : activeSidebarId !== id;
        activeSidebarId = next ? id : null;
        if (next && registeredSidebar.has(id)) {
          const rec = registeredSidebar.get(id);
          await rec.def.render(rec.bodyEl);
        }
        return { ok: true, open: next };
      }
    },
    bridge: {
      post: async (route, body) => {
        bridgeCalls.push({ route, body });
        if (route === '/artifact-results/save') return store.saveResult(body.envelope);
        if (route === '/artifact-results/list') return store.listResults(body);
        if (route === '/artifact-results/get') return store.getResult(body.id);
        if (route === '/git/recovery/restore') {
          return { ok: true, restored: true, recoveryId: body.recoveryId };
        }
        if (route === '/diff/workspace') {
          return {
            ok: true,
            isGitRepo: true,
            repoName: 'agy-daddy',
            branch: 'main',
            files: [{ filePath: '/tmp/wt/src/app.js', relPath: 'src/app.js', status: 'M', additions: 3, deletions: 1 }]
          };
        }
        if (route === '/diff/file') {
          return { ok: true, isGitRepo: true, state: 'HAS_CHANGES', hunks: [] };
        }
        return { ok: true };
      }
    }
  };

  try {
    await mount(ctx);
    const viewerSvc = registeredServices.get('viewer');
    assert.ok(viewerSvc);
    assert.equal(typeof viewerSvc.toggleMode, 'function');
    assert.equal(typeof viewerSvc.openDiffDrawer, 'function');
    assert.equal(typeof viewerSvc.openArtifactResult, 'function');
    assert.equal(typeof viewerSvc.listArtifactResults, 'function');
    assert.equal(typeof viewerSvc.closeArtifactResult, 'function');
    assert.equal(registeredSidebar.has('git-review'), true);
    assert.equal(registeredSidebar.has('artifact-results'), true);

    // 先打开 git-review，再调用 openArtifactResult 验证互斥切换
    await ctx.rightSidebar.toggleEntry('git-review', true);
    assert.equal(activeSidebarId, 'git-review');

    const openRes = await viewerSvc.openArtifactResult({
      id: 'art-1',
      adapterId: 'pi',
      title: 'Implement Viewer Panel',
      status: 'completed',
      summary: '## Summary\nAll checks passed.\n<script>alert(1)</script>',
      verification: [{ label: 'npm test', status: 'passed' }],
      remainingRisks: ['None'],
      followUpSuggestions: ['Review PR'],
      changedFiles: [{ path: '/tmp/wt/src/app.js', relPath: 'src/app.js', status: 'M', additions: 3, deletions: 1 }],
      diffStat: '+3 -1',
      worktreePath: '/tmp/wt',
      branch: 'feat/artifact',
      recoveryPointId: 'rec-42',
      durationMs: 1250
    });
    assert.equal(openRes.ok, true);
    assert.equal(activeSidebarId, 'artifact-results', 'artifact-results must exclusively replace git-review');

    const listed = await viewerSvc.listArtifactResults();
    assert.equal(listed.items.length, 1);

    const panelBody = registeredSidebar.get('artifact-results').bodyEl;
    const findByTestId = (root, tid) => {
      const hits = [];
      const walk = (n) => {
        if (n?.getAttribute?.('data-testid') === tid) hits.push(n);
        for (const c of n?.children || []) walk(c);
        if (n?.shadowRoot) walk(n.shadowRoot);
      };
      walk(root);
      return hits;
    };

    const clickMockEl = async (el) => {
      if (typeof el.click === 'function') {
        el.click();
      } else {
        el.dispatchEvent?.({ type: 'click' });
      }
      await new Promise((r) => setTimeout(r, 15));
    };

    // 测试无 composer 服务时优雅降级为复制
    const insertBtnNoComposer = findByTestId(panelBody, 'artifact-insert-brief-btn')[0];
    assert.ok(insertBtnNoComposer);
    await clickMockEl(insertBtnNoComposer);

    // 注册 composer 服务后再测试插入精简摘要
    registeredServices.set('composer', {
      insertReferenceText: (txt) => {
        composerInserted.push(txt);
        return true;
      }
    });
    await viewerSvc.openArtifactResult('art-1');
    const insertBtnWithComposer = findByTestId(panelBody, 'artifact-insert-brief-btn')[0];
    await clickMockEl(insertBtnWithComposer);
    assert.equal(composerInserted.length, 1);
    assert.match(composerInserted[0], /Implement Viewer Panel/);

    // 测试点击变更文件联动 openDiffDrawer
    const fileBtn = findByTestId(panelBody, 'artifact-changed-file-btn')[0];
    assert.ok(fileBtn);
    await clickMockEl(fileBtn);
    assert.equal(viewerSvc.getState().drawerOpen, true);
    assert.equal(bridgeCalls.some((c) => c.route === '/diff/workspace' && c.body.rootHint === '/tmp/wt'), true);

    // 测试恢复点回滚二次确认
    const restoreBtn = findByTestId(panelBody, 'artifact-restore-btn')[0];
    assert.ok(restoreBtn);
    await clickMockEl(restoreBtn);
    const confirmBtn = findByTestId(panelBody, 'artifact-restore-confirm-btn')[0];
    assert.ok(confirmBtn);
    await clickMockEl(confirmBtn);
    assert.equal(bridgeCalls.some((c) => c.route === '/git/recovery/restore' && c.body.recoveryId === 'rec-42'), true);

    await viewerSvc.closeArtifactResult();
    assert.equal(activeSidebarId, null);
  } finally {
    dispose();
    globalThis.document = prevDoc;
  }
});

test('artifact-result-panel: Playwright 真实浏览器在 1280x800 与 1024x680 亮/暗双主题下零水平溢出与零裁切', async (t) => {
  const pw = loadPlaywright();
  if (!pw) {
    if (process.env.AGY_REQUIRE_PLAYWRIGHT === '1') {
      assert.fail('Playwright is required when AGY_REQUIRE_PLAYWRIGHT=1');
    }
    t.skip('Playwright not installed in this environment');
    return;
  }

  assert.match(ARTIFACT_RESULT_STYLES, /focus-visible/);
  assert.match(ARTIFACT_RESULT_STYLES, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(ARTIFACT_RESULT_STYLES, /color-scheme:\s*light dark/);

  const bundledCode = bundlePluginRendererSource(path.resolve(__dirname, '../src/renderer.js'));
  const browser = await pw.chromium.launch({ headless: true });
  try {
    for (const theme of ['light', 'dark']) {
      for (const vp of [{ width: 1280, height: 800 }, { width: 1024, height: 680 }]) {
        const context = await browser.newContext({ viewport: vp, colorScheme: theme });
        const page = await context.newPage();
        const pageErrors = [];
        page.on('pageerror', (err) => pageErrors.push(err.message));

        await page.setContent(`<!doctype html><html><body style="margin:0;height:100vh;display:flex;justify-content:flex-end;">
          <div id="file-header"></div>
          <div id="right-sidebar-panel" style="width:440px;height:100vh;display:flex;flex-direction:column;overflow:hidden;"></div>
        </body></html>`);

        await page.addScriptTag({
          content: `
            window.__testErrors = [];
            window.module = { exports: {} };
            window.exports = window.module.exports;
            window.require = function(id) { throw new Error('Unexpected require: ' + id); };
            ${bundledCode}
            window.__ViewerPlugin = window.module.exports;
          `
        });

        const metrics = await page.evaluate(async () => {
          const panelBody = document.getElementById('right-sidebar-panel');
          const header = document.getElementById('file-header');
          const services = new Map();
          const entries = new Map();
          const store = [];
          const ctx = {
            anchors: { query: (k) => (k === 'fileViewer.header' ? header : null), observe: () => () => {} },
            settings: { get: () => ({ enabled: true }), onChange: () => () => {} },
            events: { on: () => () => {}, emit: () => {} },
            services: {
              provide: (n, m) => { services.set(n, m); return () => {}; },
              get: (n) => services.get(n) || null,
              call: async (n, m, a) => services.get(n)[m](...(a || []))
            },
            rightSidebar: {
              registerEntry: (def) => { entries.set(def.id, def); return { dispose: () => {} }; },
              toggleEntry: async (id, force) => {
                if (force !== false && entries.has(id)) {
                  await entries.get(id).render(panelBody);
                }
                return { ok: true, open: force !== false };
              }
            },
            bridge: {
              post: async (route, body) => {
                if (route === '/artifact-results/save') {
                  store.unshift(body.envelope);
                  return { ok: true, entry: body.envelope };
                }
                if (route === '/artifact-results/list') {
                  return {
                    ok: true,
                    items: store.map((e) => ({
                      id: e.id,
                      adapterId: e.adapterId,
                      title: e.title,
                      status: e.status,
                      summaryPreview: e.summary.slice(0, 80)
                    }))
                  };
                }
                if (route === '/artifact-results/get') {
                  return { ok: true, entry: store.find((e) => e.id === body.id) };
                }
                return { ok: true };
              }
            }
          };

          await window.__ViewerPlugin.mount(ctx);
          const viewer = services.get('viewer');
          await viewer.openArtifactResult({
            id: 'pw-1',
            adapterId: 'codex',
            title: 'Long Worktree & Markdown Rendering Check',
            status: 'completed',
            summary: '## Verification\n- All unit tests passed\n- Safe markdown rendering without horizontal overflow\n\n`very_long_identifier_without_spaces_to_verify_wrapping_behavior_inside_440px_sidebar`',
            verification: [{ label: 'rtk bypass npm run verify', status: 'passed' }],
            remainingRisks: ['None observed'],
            followUpSuggestions: ['Merge after review'],
            changedFiles: [{ path: '/Users/demo/project/very/deep/nested/directory/component-name.js', relPath: 'very/deep/nested/directory/component-name.js', status: 'M', additions: 24, deletions: 6 }],
            diffStat: '+24 -6',
            worktreePath: '/Users/demo/worktrees/very-long-worktree-path-for-truncation-test',
            branch: 'feat/agyd-136',
            recoveryPointId: 'rec-pw-1',
            durationMs: 2400
          });

          const host = document.getElementById('agy-viewer-artifact-result-host');
          const sr = host.shadowRoot;
          const scrollEl = sr.querySelector('.agy-ar-scroll');
          const footerBtn = sr.querySelector('[data-testid="artifact-insert-brief-btn"]');
          const rect = footerBtn.getBoundingClientRect();
          return {
            scrollOverflowX: scrollEl.scrollWidth > scrollEl.clientWidth + 1,
            docOverflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
            footerTop: rect.top,
            footerBottom: rect.bottom,
            vh: window.innerHeight
          };
        });

        assert.deepEqual(pageErrors, []);
        assert.equal(metrics.scrollOverflowX, false, `${theme} ${vp.width}x${vp.height} scroll area must not overflow horizontally`);
        assert.equal(metrics.docOverflowX, false, `${theme} ${vp.width}x${vp.height} document must not overflow horizontally`);
        assert.equal(metrics.footerTop >= 0 && metrics.footerBottom <= metrics.vh, true, 'footer CTA must be fully inside viewport');

        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});
