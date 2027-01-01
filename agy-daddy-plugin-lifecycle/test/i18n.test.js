'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundlePluginRendererSource } = require('../../agy-daddy-host/src/core/injector');

const ROOT = path.resolve(__dirname, '..');
const RENDERER_PATH = path.join(ROOT, 'src/renderer.js');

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

function extractPlaceholders(str) {
  return Array.from(String(str).matchAll(/\{([a-zA-Z0-9_]+)\}/g)).map((m) => m[1]).sort();
}

test('lifecycle locales/en.json and zh-CN.json have 100% key parity, non-empty values, and matching placeholders', () => {
  const en = JSON.parse(fs.readFileSync(path.join(ROOT, 'locales/en.json'), 'utf8'));
  const zh = JSON.parse(fs.readFileSync(path.join(ROOT, 'locales/zh-CN.json'), 'utf8'));

  const enKeys = Object.keys(en).sort();
  const zhKeys = Object.keys(zh).sort();
  assert.deepEqual(enKeys, zhKeys);

  for (const k of enKeys) {
    assert.equal(typeof en[k], 'string');
    assert.equal(typeof zh[k], 'string');
    assert.ok(en[k].trim().length > 0, `en.json key ${k} must not be empty`);
    assert.ok(zh[k].trim().length > 0, `zh-CN.json key ${k} must not be empty`);
    assert.deepEqual(extractPlaceholders(en[k]), extractPlaceholders(zh[k]), `placeholder mismatch for ${k}`);
  }
});

test('lifecycle settings.schema.json has complete zh-CN and en translations', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'settings.schema.json'), 'utf8'));
  assert.ok(schema.title?.['zh-CN'] && schema.title?.en);
  for (const f of schema.fields || []) {
    if (f.group) assert.ok(f.group['zh-CN'] && f.group.en, `field ${f.key} group missing bilingual text`);
    assert.ok(f.label?.['zh-CN'] && f.label?.en, `field ${f.key} label missing bilingual text`);
    if (f.description !== undefined) {
      assert.ok(f.description?.['zh-CN'] && f.description?.en, `field ${f.key} description missing bilingual text`);
    }
    for (const opt of f.options || []) {
      assert.ok(opt.label?.['zh-CN'] && opt.label?.en, `field ${f.key} option ${opt.value} missing bilingual label`);
    }
  }
});

test('lifecycle naming is unified as 项目工作流 / Project Workflow across manifest, settings schema, locales, and panel registration', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'agy-plugin.json'), 'utf8'));
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'settings.schema.json'), 'utf8'));
  const zh = JSON.parse(fs.readFileSync(path.join(ROOT, 'locales/zh-CN.json'), 'utf8'));
  const en = JSON.parse(fs.readFileSync(path.join(ROOT, 'locales/en.json'), 'utf8'));
  const rendererSrc = fs.readFileSync(RENDERER_PATH, 'utf8');

  const rsEntry = manifest.contributes?.['rightSidebar.entries']?.[0];
  assert.ok(rsEntry, 'rightSidebar.entries[0] must exist');

  assert.equal(manifest.displayName['zh-CN'], '项目工作流');
  assert.equal(manifest.displayName.en, 'Project Workflow');
  assert.equal(schema.title['zh-CN'], '项目工作流');
  assert.equal(schema.title.en, 'Project Workflow');
  assert.equal(zh['plugin.name'], '项目工作流');
  assert.equal(en['plugin.name'], 'Project Workflow');
  assert.equal(rsEntry.label['zh-CN'], '项目工作流');
  assert.equal(rsEntry.label.en, 'Project Workflow');
  assert.equal(rsEntry.panelTitle['zh-CN'], '项目工作流');
  assert.equal(rsEntry.panelTitle.en, 'Project Workflow');
  assert.equal(rsEntry.title['zh-CN'], '打开项目工作流');
  assert.equal(rsEntry.title.en, 'Open Project Workflow');

  const legacyPattern = /项目全生命周期控制台|Project Lifecycle Console/i;
  assert.doesNotMatch(JSON.stringify(manifest), legacyPattern);
  assert.doesNotMatch(JSON.stringify(schema), legacyPattern);
  assert.doesNotMatch(JSON.stringify(zh), legacyPattern);
  assert.doesNotMatch(JSON.stringify(en), legacyPattern);
  assert.doesNotMatch(rendererSrc, legacyPattern);
  assert.equal('drawer.tab.ganttSoon' in zh, false, 'Deprecated drawer.tab.ganttSoon key must be removed');
  assert.equal('drawer.tab.ganttSoon' in en, false, 'Deprecated drawer.tab.ganttSoon key must be removed');
  assert.ok(
    Array.isArray(manifest.provides?.events) && manifest.provides.events.includes('lifecycle:pr-ci-changed@1'),
    'manifest provides.events must declare lifecycle:pr-ci-changed@1'
  );
});

test('lifecycle UI dynamically switches between zh-CN and en across board, pipeline, and gantt via state:host.locale@1 without registering a topbar capsule', async (t) => {
  const pw = loadPlaywright();
  if (!pw) {
    if (process.env.AGY_REQUIRE_PLAYWRIGHT === '1') {
      assert.fail('Playwright is required when AGY_REQUIRE_PLAYWRIGHT=1');
    }
    t.skip('Playwright not installed in this environment');
    return;
  }

  const bundledCode = bundlePluginRendererSource(RENDERER_PATH);
  const browser = await pw.chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await page.setContent(`<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><style>html, body { margin: 0; padding: 0; width: 100%; height: 100%; }</style></head>
<body><div id="panel-host"></div></body>
</html>`);

    await page.evaluate((code) => {
      const module = { exports: {} };
      const fn = new Function('module', 'exports', 'require', code);
      fn(module, module.exports, () => ({}));
      window.__lifecyclePlugin = module.exports;
    }, bundledCode);

    const res = await page.evaluate(async () => {
      const localeListeners = new Set();
      let currentLocaleState = { locale: 'zh-CN', bcp47: 'zh-CN' };
      const topbarPayloads = [];
      let renderFn = null;
      let registeredEntry = null;

      const snapshot = {
        ok: true,
        repoPath: '/repo/demo',
        dataSource: 'github',
        repo: 'demo/app',
        maxConcurrency: 2,
        watcher: { enabled: true },
        sessions: [{ id: 's-1', status: 'running' }],
        recoveryPoints: [{ id: 'rp-1', label: 'Pre-merge', headSha: 'abc1234' }],
        tasks: [
          {
            id: 't-1',
            number: 42,
            title: 'Implement bilingual console',
            stage: 'Work',
            branch: 'feat/i18n',
            worktreePath: '/repo/wt-42',
            worktreeDirty: true,
            createdAt: new Date(Date.now() - 3600_000).toISOString(),
            headlessSession: { status: 'running' },
            pull: { number: 99, state: 'open' }
          }
        ]
      };

      let currentSnapshot = snapshot;
      const ctx = {
        state: {
          get(k) {
            if (k === 'state:host.locale@1') return currentLocaleState;
            return null;
          },
          subscribe(k, cb) {
            if (k === 'state:host.locale@1') {
              localeListeners.add(cb);
              return () => localeListeners.delete(cb);
            }
            return () => {};
          }
        },
        topbar: {
          setAvailable() {},
          registerUnit(u) { topbarPayloads.push(u); return () => {}; },
          updateUnit(_id, u) { topbarPayloads.push(u); }
        },
        rightSidebar: {
          registerEntry(entry) {
            registeredEntry = {
              id: entry.id,
              label: entry.label,
              title: entry.title,
              panelTitle: entry.panelTitle
            };
            renderFn = entry.render;
            return { update() {}, close() {}, dispose() {} };
          }
        },
        bridge: {
          async post(url) {
            if (url === '/snapshot') return currentSnapshot;
            if (url === '/pull-checks') return { ok: true, checks: [{ status: 'completed', conclusion: 'success' }] };
            return { ok: true };
          }
        },
        events: { on: () => () => {} },
        settings: {
          get: () => ({ drawerDefaultExpanded: true }),
          onChange: () => () => {}
        }
      };

      const inst = await window.__lifecyclePlugin.mount(ctx);
      const hostEl = document.getElementById('panel-host');
      renderFn(hostEl, { update() {}, close() {} });
      await new Promise((r) => setTimeout(r, 30));

      const zhBoardText = hostEl.textContent || '';

      hostEl.querySelector('[data-tab="pipeline"]').click();
      const zhPipelineText = hostEl.textContent || '';

      hostEl.querySelector('[data-tab="gantt"]').click();
      const zhGanttInitialText = hostEl.textContent || '';

      hostEl.querySelector('[data-tab="board"]').click();

      currentLocaleState = { locale: 'en', bcp47: 'en' };
      for (const cb of localeListeners) cb(currentLocaleState);
      await new Promise((r) => setTimeout(r, 10));

      const enBoardText = hostEl.textContent || '';

      hostEl.querySelector('[data-tab="pipeline"]').click();
      const enPipelineText = hostEl.textContent || '';

      hostEl.querySelector('[data-tab="gantt"]').click();
      const enGanttText = hostEl.textContent || '';

      currentLocaleState = { locale: 'zh-CN', bcp47: 'zh-CN' };
      for (const cb of localeListeners) cb(currentLocaleState);
      const zhGanttText = hostEl.textContent || '';

      currentSnapshot = {
        ...snapshot,
        tasks: [],
        tasksError: { code: 'GITHUB_SERVICE_UNAVAILABLE', message: 'raw error' }
      };
      hostEl.querySelector('[data-action="refresh"]').click();
      await new Promise((r) => setTimeout(r, 30));
      const zhErrorBanner = hostEl.querySelector('.agy-lc-banner-error')?.textContent || '';

      currentLocaleState = { locale: 'en', bcp47: 'en' };
      for (const cb of localeListeners) cb(currentLocaleState);
      await new Promise((r) => setTimeout(r, 10));
      const enErrorBanner = hostEl.querySelector('.agy-lc-banner-error')?.textContent || '';

      currentSnapshot = snapshot;
      hostEl.querySelector('[data-action="refresh"]').click();
      await new Promise((r) => setTimeout(r, 30));
      const bannerAfterRecovery = hostEl.querySelector('.agy-lc-banner-error')?.textContent || '';

      inst.dispose();
      return {
        zhBoardText,
        zhPipelineText,
        zhGanttInitialText,
        enBoardText,
        enPipelineText,
        enGanttText,
        zhGanttText,
        zhErrorBanner,
        enErrorBanner,
        bannerAfterRecovery,
        topbarCount: topbarPayloads.length,
        registeredEntry
      };
    });

    assert.equal(res.topbarCount, 0, 'Lifecycle plugin must not register a topbar capsule unit');
    assert.equal(res.registeredEntry?.label?.['zh-CN'], '项目工作流');
    assert.equal(res.registeredEntry?.label?.en, 'Project Workflow');
    assert.equal(res.registeredEntry?.panelTitle?.['zh-CN'], '项目工作流');
    assert.equal(res.registeredEntry?.panelTitle?.en, 'Project Workflow');
    assert.equal(res.registeredEntry?.title?.['zh-CN'], '打开项目工作流');
    assert.equal(res.registeredEntry?.title?.en, 'Open Project Workflow');
    assert.match(res.zhBoardText, /泳道看板/);
    assert.match(res.zhBoardText, /自动编码: 开启/);
    assert.doesNotMatch(res.zhBoardText, /\b(drawer|board|pipeline|gantt)\.[a-z]+/);
    assert.match(res.zhPipelineText, /1\. 规划/);
    assert.match(res.zhPipelineText, /2\. 开发/);
    assert.match(res.zhGanttInitialText, /开发/);

    assert.match(res.enBoardText, /Auto-Code: ON/);
    assert.doesNotMatch(res.enBoardText, /[\u4e00-\u9fff]/);
    assert.match(res.enPipelineText, /Status/);
    assert.match(res.enPipelineText, /Uncommitted changes/);
    assert.match(res.enPipelineText, /1\. Plan/);
    assert.doesNotMatch(res.enPipelineText, /[\u4e00-\u9fff]/);
    assert.match(res.enGanttText, /All Stages/);
    assert.doesNotMatch(res.enGanttText, /[\u4e00-\u9fff]/);

    assert.match(res.zhGanttText, /全部阶段/);
    assert.doesNotMatch(res.zhGanttText, /\b(drawer|board|pipeline|gantt)\.[a-z]+/);
    assert.match(res.zhErrorBanner, /agy-daddy\.github 服务不可用/);
    assert.match(res.enErrorBanner, /agy-daddy\.github service is unavailable/);
    assert.equal(res.bannerAfterRecovery, '');

    await context.close();
  } finally {
    await browser.close();
  }
});
