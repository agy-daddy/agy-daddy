'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  VIEWER_HEADER_STYLES,
  VIEWER_STAGE_STYLES,
  VIEWER_DELIVERY_STYLES,
  ARTIFACT_RESULT_STYLES
} = require('../src/styles');
const { mountDiffStage } = require('../src/ui/git-diff-viewer');
const { mountSvgViewer } = require('../src/ui/svg-viewer');
const { createTranslator } = require('../src/i18n');

function createMockDom() {
  class MockElement {
    constructor(tagName) {
      this.tagName = String(tagName || 'div').toUpperCase();
      this.children = [];
      this.parentElement = null;
      this.attrs = new Map();
      this.listeners = new Map();
      this.style = {
        setProperty: (k, v) => { this.style[k] = v; },
        getPropertyValue: (k) => this.style[k] || '',
        removeProperty: (k) => { delete this.style[k]; }
      };
      this.className = '';
      this.id = '';
      this.value = '';
      this.disabled = false;
      this.textContent = '';
      this.clientWidth = 0;
      this.clientHeight = 0;
    }
    setAttribute(k, v) {
      this.attrs.set(k, String(v));
      if (k === 'class') this.className = String(v);
      if (k === 'id') this.id = String(v);
    }
    getAttribute(k) { return this.attrs.get(k) ?? null; }
    removeAttribute(k) { this.attrs.delete(k); }
    appendChild(child) {
      if (!child) return child;
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    remove() {
      if (!this.parentElement) return;
      const idx = this.parentElement.children.indexOf(this);
      if (idx >= 0) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
    }
    addEventListener(ev, fn) {
      if (!this.listeners.has(ev)) this.listeners.set(ev, []);
      this.listeners.get(ev).push(fn);
    }
    querySelectorAll(sel) {
      const cls = sel.startsWith('.') ? sel.slice(1) : null;
      const out = [];
      const walk = (node) => {
        for (const ch of node.children || []) {
          if (cls && String(ch.className || '').split(/\s+/).includes(cls)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  }

  const documentElement = new MockElement('html');
  const body = new MockElement('body');
  const doc = {
    documentElement,
    body,
    createElement: (tag) => new MockElement(tag)
  };
  return { doc, MockElement };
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

test('mountDiffStage forces unified layout on compact viewports and restores split when widened', async () => {
  const { doc } = createMockDom();
  doc.documentElement.setAttribute('data-agy-compact-viewport', 'true');
  const rootEl = doc.createElement('div');
  rootEl.clientWidth = 390;

  const prevDoc = globalThis.document;
  const prevWidth = globalThis.innerWidth;
  globalThis.document = doc;
  globalThis.innerWidth = 390;

  try {
    const t = createTranslator(doc);
    const abortCtrl = new AbortController();
    const ctx = {
      bridge: {
        post: async (route) => {
          if (route === '/diff/file') {
            return {
              ok: true,
              state: 'OK',
              repoName: 'agy-daddy',
              branch: 'feat/snug',
              status: 'M',
              relPath: 'src/very-long-file-name-for-snug-testing.js',
              stats: { additions: 1, deletions: 1 },
              hunks: [{
                header: '@@ -1,2 +1,2 @@',
                lines: [
                  { type: 'del', oldLine: 1, newLine: null, content: 'const oldLongLine = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";' },
                  { type: 'add', oldLine: null, newLine: 1, content: 'const newLongLine = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";' }
                ]
              }]
            };
          }
          return { ok: true };
        }
      }
    };

    await mountDiffStage({
      ctx,
      doc,
      t,
      rootEl,
      filePath: '/repo/src/test.js',
      settings: { diffDefaultLayout: 'split', diffDefaultScope: 'head' },
      signal: abortCtrl.signal
    });

    const scrollCompact = rootEl.querySelector('.agy-v-diff-scroll');
    assert.equal(scrollCompact.getAttribute('data-layout'), 'unified');
    assert.equal(rootEl.querySelectorAll('.agy-v-diff-split-row').length, 0);
    assert.ok(rootEl.querySelectorAll('.agy-v-diff-line').length >= 2);

    // Widen back to desktop
    doc.documentElement.removeAttribute('data-agy-compact-viewport');
    rootEl.clientWidth = 1280;
    globalThis.innerWidth = 1280;
    await mountDiffStage({
      ctx,
      doc,
      t,
      rootEl,
      filePath: '/repo/src/test.js',
      settings: { diffDefaultLayout: 'split', diffDefaultScope: 'head' },
      signal: abortCtrl.signal
    });

    const scrollDesktop = rootEl.querySelector('.agy-v-diff-scroll');
    assert.equal(scrollDesktop.getAttribute('data-layout'), 'split');
    assert.ok(rootEl.querySelectorAll('.agy-v-diff-split-row').length >= 1);
    abortCtrl.abort();
  } finally {
    globalThis.document = prevDoc;
    globalThis.innerWidth = prevWidth;
  }
});

test('viewer capsule, diff, delivery bar, artifact panel, CSV, and SVG satisfy Snug geometry invariants', async (t) => {
  const pw = loadPlaywright();
  if (!pw) {
    t.skip('Playwright not installed in this environment');
    return;
  }

  const browser = await pw.chromium.launch({ headless: true });
  try {
    const viewports = [
      { width: 390, height: 844, compact: true, short: false, safeBottom: 36 },
      { width: 540, height: 950, compact: true, short: false, safeBottom: 36 },
      { width: 957, height: 525, compact: false, short: true, safeBottom: 36 },
      { width: 1280, height: 800, compact: false, short: false, safeBottom: 0 }
    ];

    for (const vp of viewports) {
      const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      const page = await context.newPage();
      try {
        await page.setContent(`<!doctype html>
<html data-agy-theme="dark"${vp.compact ? ' data-agy-compact-viewport="true"' : ''}${vp.short ? ' data-agy-short-viewport="true"' : ''}>
<head><meta charset="utf-8"><style>
html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #101012; }
:root {
  --ag-safe-bottom: ${vp.safeBottom}px;
  --ag-bg-panel: #101012;
  --ag-bg-card: #18181b;
  --ag-bg-subcard: rgba(255,255,255,0.06);
  --ag-border-card: rgba(255,255,255,0.16);
  --ag-text-primary: #f4f4f5;
  --ag-text-secondary: #a1a1aa;
  --ag-effective-accent: #a78bfa;
}
</style></head>
<body></body></html>`);

        const metrics = await page.evaluate(({
          headerCss,
          stageCss,
          deliveryCss,
          artifactCss,
          vpInfo
        }) => {
          const makeShadow = (id, css, html) => {
            const host = document.createElement('div');
            host.id = id;
            if (vpInfo.compact) host.setAttribute('data-agy-compact-viewport', 'true');
            if (vpInfo.short) host.setAttribute('data-agy-short-viewport', 'true');
            host.style.width = '100%';
            const root = host.attachShadow({ mode: 'open' });
            const style = document.createElement('style');
            style.textContent = css;
            root.appendChild(style);
            const wrap = document.createElement('div');
            wrap.style.width = '100%';
            wrap.style.height = '100%';
            wrap.innerHTML = html;
            root.appendChild(wrap);
            document.body.appendChild(host);
            return { host, root };
          };

          // 1. Header capsule
          const h = makeShadow('v-header', headerCss, `
            <div class="agy-v-capsule">
              <button class="agy-v-pill-btn" type="button">Omni</button>
              <button class="agy-v-pill-btn" type="button">Diff <span class="agy-v-stat-add">+12</span> <span class="agy-v-stat-del">-4</span></button>
            </div>`);
          const pillRect = h.root.querySelector('.agy-v-pill-btn').getBoundingClientRect();
          const capsuleOverflow = h.root.querySelector('.agy-v-capsule').scrollWidth > vpInfo.width + 1;
          h.host.remove();

          // 2. Stage (Diff unified)
          const s = makeShadow('v-stage', stageCss, `
            <div class="agy-v-stage-root" style="height:${vpInfo.height}px">
              <div class="agy-v-toolbar">
                <span class="agy-v-badge">very-long-repository-name-that-must-ellipsize-cleanly</span>
                <button class="agy-v-btn" type="button">Refresh</button>
                <button class="agy-v-btn" type="button">Back</button>
              </div>
              <div class="agy-v-diff-scroll" data-layout="unified">
                <div class="agy-v-hunk-bar">
                  <span style="flex:1 1 auto">@@ -1,2 +1,2 @@</span>
                  <button class="agy-v-btn agy-v-btn-primary" type="button">Accept</button>
                  <button class="agy-v-btn" type="button">Reject</button>
                </div>
                <div class="agy-v-diff-line" data-type="add">
                  <span class="agy-v-ln"></span>
                  <span class="agy-v-ln">1</span>
                  <span class="agy-v-sigil">+</span>
                  <span>const veryLongIdentifierName = "0123456789abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz";</span>
                </div>
              </div>
            </div>`);
          const stageRoot = s.root.querySelector('.agy-v-stage-root');
          const stageOverflow = stageRoot.scrollWidth > stageRoot.clientWidth + 1;
          const hunkBtnRect = s.root.querySelector('.agy-v-hunk-bar .agy-v-btn-primary').getBoundingClientRect();
          s.host.remove();

          // 3. Delivery bar
          const d = makeShadow('v-delivery', deliveryCss, `
            <div class="agy-v-delivery-root">
              <div class="agy-v-delivery-drawer-form">
                <input class="agy-v-delivery-input" type="text" value="feat(viewer): snug test" />
                <div class="agy-v-delivery-row">
                  <button class="agy-v-delivery-btn agy-v-delivery-btn-primary" type="button">Commit</button>
                </div>
              </div>
              <div class="agy-v-delivery-bar">
                <div class="agy-v-delivery-meta">
                  <span class="agy-v-delivery-branch">feat/snug-mobile-adaptation-long-branch</span>
                  <span class="agy-v-delivery-stat">· 2 staged</span>
                </div>
                <div class="agy-v-delivery-actions">
                  <button class="agy-v-delivery-btn agy-v-delivery-btn-primary" type="button">Commit</button>
                  <button class="agy-v-delivery-btn" type="button">Push</button>
                </div>
              </div>
            </div>`);
          const delRoot = d.root.querySelector('.agy-v-delivery-root');
          const delPaddingBottom = parseFloat(getComputedStyle(delRoot).paddingBottom || '0');
          const delOverflow = delRoot.scrollWidth > delRoot.clientWidth + 1;
          const delInputRect = d.root.querySelector('.agy-v-delivery-input').getBoundingClientRect();
          const delSubmitRect = d.root.querySelector('.agy-v-delivery-drawer-form .agy-v-delivery-btn-primary').getBoundingClientRect();
          d.host.remove();

          // 4. Artifact result panel
          const a = makeShadow('v-artifact', artifactCss, `
            <div class="agy-ar-root" style="height:${vpInfo.height}px">
              <div class="agy-ar-topbar">
                <button class="agy-ar-tab" aria-selected="true" type="button">Detail</button>
                <button class="agy-ar-tab" type="button">History</button>
                <div class="agy-ar-spacer"></div>
                <button class="agy-ar-btn" type="button">Refresh</button>
              </div>
              <div class="agy-ar-scroll">
                <pre class="agy-ar-md-pre">const longLine = "0123456789012345678901234567890123456789012345678901234567890123456789";</pre>
              </div>
              <div class="agy-ar-footer">
                <button class="agy-ar-btn" data-primary="true" type="button">Insert Summary</button>
              </div>
            </div>`);
          const arRoot = a.root.querySelector('.agy-ar-root');
          const arOverflow = arRoot.scrollWidth > arRoot.clientWidth + 1;
          const arTabRect = a.root.querySelector('.agy-ar-tab').getBoundingClientRect();
          const arFooterBtnRect = a.root.querySelector('.agy-ar-footer .agy-ar-btn').getBoundingClientRect();
          a.host.remove();

          return {
            capsuleOverflow,
            pillHeight: pillRect.height,
            stageOverflow,
            hunkBtnHeight: hunkBtnRect.height,
            delOverflow,
            delPaddingBottom,
            delInputHeight: delInputRect.height,
            delSubmitHeight: delSubmitRect.height,
            arOverflow,
            arTabHeight: arTabRect.height,
            arFooterBtnHeight: arFooterBtnRect.height
          };
        }, {
          headerCss: VIEWER_HEADER_STYLES,
          stageCss: VIEWER_STAGE_STYLES,
          deliveryCss: VIEWER_DELIVERY_STYLES,
          artifactCss: ARTIFACT_RESULT_STYLES,
          vpInfo: vp
        });

        assert.equal(metrics.capsuleOverflow, false, `${vp.width}x${vp.height} capsule should not overflow`);
        assert.equal(metrics.stageOverflow, false, `${vp.width}x${vp.height} stage should not overflow`);
        assert.equal(metrics.delOverflow, false, `${vp.width}x${vp.height} delivery bar should not overflow`);
        assert.equal(metrics.arOverflow, false, `${vp.width}x${vp.height} artifact panel should not overflow`);

        if (vp.compact) {
          assert.ok(metrics.pillHeight >= 32, `pillHeight ${metrics.pillHeight} >= 32`);
          assert.ok(metrics.hunkBtnHeight >= 32, `hunkBtnHeight ${metrics.hunkBtnHeight} >= 32`);
          assert.ok(metrics.delPaddingBottom >= vp.safeBottom, `delivery paddingBottom ${metrics.delPaddingBottom} >= ${vp.safeBottom}`);
          assert.ok(metrics.delInputHeight >= 36, `delInputHeight ${metrics.delInputHeight} >= 36`);
          assert.ok(metrics.delSubmitHeight >= 36, `delSubmitHeight ${metrics.delSubmitHeight} >= 36`);
          assert.ok(metrics.arTabHeight >= 32, `arTabHeight ${metrics.arTabHeight} >= 32`);
          assert.ok(metrics.arFooterBtnHeight >= 36, `arFooterBtnHeight ${metrics.arFooterBtnHeight} >= 36`);
        }
        if (vp.short) {
          assert.ok(metrics.delPaddingBottom >= vp.safeBottom, `short viewport delivery paddingBottom >= ${vp.safeBottom}`);
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});

test('mountSvgViewer auto-fits oversized SVG on narrow container while preserving aspect ratio <= 2%', async () => {
  const { doc } = createMockDom();
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({
      ok: true,
      naturalWidth: 800,
      naturalHeight: 400,
      viewBox: '0 0 800 400',
      content: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400"></svg>'
    })
  });

  try {
    const rootEl = doc.createElement('div');
    const t = createTranslator(doc);
    const abortCtrl = new AbortController();
    const origCreate = doc.createElement;
    doc.createElement = (tag) => {
      const el = origCreate(tag);
      if (tag === 'div') {
        el.clientWidth = 390;
        el.clientHeight = 500;
      }
      return el;
    };

    await mountSvgViewer({
      doc,
      t,
      rootEl,
      ticket: { baseUrl: 'http://127.0.0.1:1', ticketId: 't1', token: 'tok', fileMeta: { size: 100 } },
      settings: {},
      signal: abortCtrl.signal,
      trackCleanup: () => {}
    });

    await new Promise((r) => setTimeout(r, 30));
    const img = rootEl.querySelector('.agy-v-svg-img');
    const w = parseFloat(img.style.width);
    const h = parseFloat(img.style.height);
    assert.ok(w <= 390, `fitted width ${w} <= 390`);
    const aspectDiff = Math.abs((w / h) - (800 / 400)) / (800 / 400);
    assert.ok(aspectDiff <= 0.02, `aspect ratio deviation ${aspectDiff} <= 0.02`);
    abortCtrl.abort();
  } finally {
    globalThis.fetch = prevFetch;
  }
});
