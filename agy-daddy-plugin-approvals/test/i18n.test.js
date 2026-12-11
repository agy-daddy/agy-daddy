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

test('approvals locales/en.json and zh-CN.json have 100% key parity, non-empty values, and matching placeholders', () => {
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

test('approvals settings.schema.json has complete zh-CN and en translations', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'settings.schema.json'), 'utf8'));
  assert.ok(schema.title?.['zh-CN'] && schema.title?.en);
  for (const f of schema.fields || []) {
    if (f.group) assert.ok(f.group['zh-CN'] && f.group.en, `field ${f.key} group missing bilingual text`);
    assert.ok(f.label?.['zh-CN'] && f.label?.en, `field ${f.key} label missing bilingual text`);
    assert.ok(f.description?.['zh-CN'] && f.description?.en, `field ${f.key} description missing bilingual text`);
    for (const opt of f.options || []) {
      assert.ok(opt.label?.['zh-CN'] && opt.label?.en, `field ${f.key} option ${opt.value} missing bilingual label`);
    }
  }
});

test('approvals UI dynamically switches between zh-CN and en via state:host.locale@1 with zero hardcoded leaks', async (t) => {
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
<body></body>
</html>`);

    await page.evaluate((code) => {
      const module = { exports: {} };
      const fn = new Function('module', 'exports', 'require', code);
      fn(module, module.exports, () => ({}));
      window.__approvalsPlugin = module.exports;
    }, bundledCode);

    const res = await page.evaluate(async () => {
      const localeListeners = new Set();
      let currentLocaleState = { locale: 'zh-CN', bcp47: 'zh-CN' };
      const topbarCalls = [];

      const now = Date.now();
      const pendingRecord = {
        approvalId: 'ap-i18n-1',
        actionType: 'git.push.rollback',
        riskLevel: 'critical',
        status: 'pending',
        title: 'Rollback origin/main',
        summary: 'Revert 1 commit on protected branch',
        requesterPluginId: 'agy-daddy.lifecycle',
        worktreePath: '/repo/wt-1',
        createdAt: new Date(now - 5000).toISOString(),
        expiresAt: new Date(now + 120000).toISOString(),
        payload: {
          remote: 'origin',
          branch: 'main',
          pushedHeadOid: 'abcdef123456',
          remoteBeforeOid: '123456abcdef'
        }
      };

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
          registerUnit(u) { topbarCalls.push(u); return () => {}; },
          updateUnit(_id, u) { topbarCalls.push(u); }
        },
        bridge: {
          async post(url) {
            if (url === '/approvals/sync') {
              return { ok: true, seq: 1, records: [pendingRecord], events: [] };
            }
            if (url === '/git/recovery-points') {
              return { ok: true, recoveryPoints: [] };
            }
            return { ok: true };
          }
        },
        events: { on: async () => () => {} },
        commands: { register: () => () => {} },
        settings: { get: () => ({ enabled: true }), onChange: () => () => {} }
      };

      const inst = await window.__approvalsPlugin.mount(ctx);
      inst.openModalFor(pendingRecord);
      const zhModalText = document.getElementById('agy-approvals-modal-host')?.shadowRoot?.textContent || '';
      const zhTopbarLabel = topbarCalls[topbarCalls.length - 1]?.label || '';

      currentLocaleState = { locale: 'en', bcp47: 'en' };
      for (const cb of localeListeners) cb(currentLocaleState);

      const enModalText = document.getElementById('agy-approvals-modal-host')?.shadowRoot?.textContent || '';
      const enTopbarLabel = topbarCalls[topbarCalls.length - 1]?.label || '';

      inst.openCenter('pending');
      const enDrawerText = document.getElementById('agy-approvals-drawer-host')?.shadowRoot?.textContent || '';

      currentLocaleState = { locale: 'zh-CN', bcp47: 'zh-CN' };
      for (const cb of localeListeners) cb(currentLocaleState);
      const zhDrawerText = document.getElementById('agy-approvals-drawer-host')?.shadowRoot?.textContent || '';

      inst.dispose();
      return { zhModalText, zhTopbarLabel, enModalText, enTopbarLabel, enDrawerText, zhDrawerText };
    });

    assert.match(res.zhTopbarLabel, /待审批/);
    assert.match(res.zhModalText, /远端回滚/);
    assert.match(res.zhModalText, /确认批准执行/);
    assert.doesNotMatch(res.zhModalText, /\b(modal|card|center|history)\.[a-z]+/);

    assert.match(res.enTopbarLabel, /Pending/);
    assert.match(res.enModalText, /REMOTE ROLLBACK/);
    assert.match(res.enModalText, /Confirm & Approve/);
    assert.doesNotMatch(res.enModalText, /[\u4e00-\u9fff]/);
    assert.match(res.enDrawerText, /High-Risk Approvals Center/);
    assert.doesNotMatch(res.enDrawerText, /[\u4e00-\u9fff]/);

    assert.match(res.zhDrawerText, /高危操作审批中心/);
    assert.doesNotMatch(res.zhDrawerText, /\b(modal|card|center|history)\.[a-z]+/);

    await context.close();
  } finally {
    await browser.close();
  }
});
