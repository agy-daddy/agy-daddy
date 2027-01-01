'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { HOST_TOGGLE_CSS, SHADOW_CSS, MODAL_SHADOW_CSS, MENU_SHADOW_CSS } = require('../src/styles');
const {
  computeFlyoutMenuPosition,
  computeSubmenuFlyoutPosition,
  SUBMENU_SAFE_TRIANGLE_SPEC,
  computeSubmenuSafeTriangle,
  isPointInSafeTriangle
} = require('../src/renderer');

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

test('sidebar UI styles enforce WCAG danger tokens, focus-visible, viewport-safe modal, and reduced-motion', () => {
  assert.match(SHADOW_CSS, /\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/);
  assert.match(MODAL_SHADOW_CSS, /\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/);
  assert.match(MENU_SHADOW_CSS, /\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/);
  assert.doesNotMatch(SHADOW_CSS, /#fca5a5|#f87171/i);
  assert.doesNotMatch(MODAL_SHADOW_CSS, /#fca5a5|#f87171/i);
  assert.doesNotMatch(MENU_SHADOW_CSS, /#fca5a5|#f87171/i);
  assert.match(MENU_SHADOW_CSS, /\.agy-sb-menu\[data-flyout="true"\]/);
  assert.match(MENU_SHADOW_CSS, /\.agy-sb-submenu\[data-flyout="true"\]/);
  assert.match(MENU_SHADOW_CSS, /prefers-reduced-motion:\s*reduce/);
  assert.doesNotMatch(MODAL_SHADOW_CSS, /backdrop-filter\s*:/);
  assert.match(SHADOW_CSS, /--ag-text-danger/);
  assert.match(MODAL_SHADOW_CSS, /--ag-text-danger/);
  assert.match(SHADOW_CSS, /\.agy-sb-menu-item:focus-visible/);
  assert.match(MODAL_SHADOW_CSS, /\.agy-sb-search:focus-visible/);
  assert.match(MODAL_SHADOW_CSS, /\.agy-sb-modal-btn:focus-visible/);
  assert.match(MODAL_SHADOW_CSS, /\.agy-sb-modal-close:focus-visible/);
  assert.match(MODAL_SHADOW_CSS, /\.agy-sb-modal-dialog[\s\S]*?max-height:\s*min\(calc\(100vh - 32px\),\s*720px\)/);
  assert.match(MODAL_SHADOW_CSS, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(SHADOW_CSS, /\.agy-sb-ring-needs-approval/);
  assert.match(SHADOW_CSS, /\.agy-sb-ring-error/);
  assert.match(SHADOW_CSS, /\.agy-sb-state-glyph\[data-state="done"\]/);
  assert.match(SHADOW_CSS, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
});

test('sidebar new-group and new-project/worktree modals satisfy Playwright geometry invariants across 1280x800 and 1024x680', async (t) => {
  const pw = loadPlaywright();
  if (!pw) {
    if (process.env.AGY_REQUIRE_PLAYWRIGHT === '1') {
      assert.fail('Playwright is required when AGY_REQUIRE_PLAYWRIGHT=1');
    }
    t.skip('Playwright not installed in this environment');
    return;
  }

  const browser = await pw.chromium.launch({ headless: true });
  try {
    const viewports = [
      { width: 1280, height: 800 },
      { width: 1024, height: 680 }
    ];
    const themes = ['light', 'dark'];
    const modalKinds = ['new-group', 'new-worktree', 'new-project'];

    for (const vp of viewports) {
      for (const theme of themes) {
        for (const kind of modalKinds) {
          const context = await browser.newContext({ viewport: vp });
          const page = await context.newPage();
          try {
            await page.setContent(`<!doctype html>
<html data-agy-theme="${theme}">
<head><meta charset="utf-8"><style>
html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: ${theme === 'light' ? '#ffffff' : '#101010'}; }
:root {
  --background: ${theme === 'light' ? '#ffffff' : '#18181b'};
  --popover: ${theme === 'light' ? '#ffffff' : '#18181b'};
  --card: ${theme === 'light' ? '#ffffff' : '#18181b'};
  --foreground: ${theme === 'light' ? '#18181b' : '#e4e4e7'};
  --secondary-foreground: ${theme === 'light' ? '#3f3f46' : '#a1a1aa'};
  --muted-foreground: ${theme === 'light' ? '#71717a' : '#8e8e98'};
  --border: ${theme === 'light' ? 'rgba(15,23,42,0.14)' : 'rgba(161,161,170,0.24)'};
  --muted: ${theme === 'light' ? 'rgba(15,23,42,0.04)' : 'rgba(161,161,170,0.08)'};
  --sidebar-secondary: ${theme === 'light' ? 'rgba(15,23,42,0.08)' : 'rgba(161,161,170,0.16)'};
  --ag-text-danger: ${theme === 'light' ? '#dc2626' : '#f87171'};
  --ag-focus-ring: ${theme === 'light' ? 'rgba(24,24,27,0.45)' : 'rgba(228,228,231,0.45)'};
}
</style></head>
<body><div id="modal-host"></div></body>
</html>`);

            const result = await page.evaluate(({ modalCss, modalKind }) => {
              const host = document.getElementById('modal-host');
              host.style.cssText = 'position:fixed;inset:0;z-index:2147483000;';
              const shadow = host.attachShadow({ mode: 'open' });

              const style = document.createElement('style');
              style.textContent = modalCss;
              shadow.appendChild(style);

              const backdrop = document.createElement('div');
              backdrop.className = 'agy-sb-modal-backdrop';

              const dialog = document.createElement('div');
              dialog.className = 'agy-sb-modal-dialog';
              dialog.setAttribute('role', 'dialog');
              dialog.setAttribute('aria-modal', 'true');
              dialog.setAttribute('data-dialog', modalKind);

              const header = document.createElement('div');
              header.className = 'agy-sb-modal-header';
              header.innerHTML = `<div class="agy-sb-modal-title-wrap"><h3 class="agy-sb-modal-title">${modalKind === 'new-group' ? '新建分组' : '新建项目 / 工作树'}</h3><p class="agy-sb-modal-desc">用于验证多视口下弹窗头尾固定与内容区域内部滚动边界。</p></div>`;
              const closeBtn = document.createElement('button');
              closeBtn.type = 'button';
              closeBtn.className = 'agy-sb-modal-close';
              closeBtn.setAttribute('aria-label', '关闭');
              closeBtn.textContent = '×';
              header.appendChild(closeBtn);
              dialog.appendChild(header);

              if (modalKind === 'new-project') {
                const tabs = document.createElement('div');
                tabs.className = 'agy-sb-modal-tabs';
                tabs.innerHTML = '<button type="button" class="agy-sb-modal-tab" data-active="true">本地目录</button><button type="button" class="agy-sb-modal-tab">GitHub 仓库</button><button type="button" class="agy-sb-modal-tab">工作树目录</button>';
                dialog.appendChild(tabs);
              }

              const body = document.createElement('div');
              body.className = 'agy-sb-modal-body';
              for (let i = 1; i <= 24; i += 1) {
                const field = document.createElement('div');
                field.className = 'agy-sb-modal-field';
                field.innerHTML = `<label class="agy-sb-modal-label">${modalKind === 'new-group' ? `分组图标选项 #${i}` : `工作区/工作树候选目录 #${i}`}</label><input class="agy-sb-modal-input" type="text" value="/workspace/demo/worktree-${i}">`;
                body.appendChild(field);
              }
              dialog.appendChild(body);

              const footer = document.createElement('div');
              footer.className = 'agy-sb-modal-footer';
              const cancelBtn = document.createElement('button');
              cancelBtn.type = 'button';
              cancelBtn.className = 'agy-sb-modal-btn';
              cancelBtn.textContent = '取消';
              const okBtn = document.createElement('button');
              okBtn.type = 'button';
              okBtn.className = 'agy-sb-modal-btn agy-sb-modal-btn-primary';
              okBtn.textContent = '确认创建';
              footer.appendChild(cancelBtn);
              footer.appendChild(okBtn);
              dialog.appendChild(footer);

              backdrop.appendChild(dialog);
              shadow.appendChild(backdrop);

              const vw = window.innerWidth;
              const vh = window.innerHeight;
              const dRect = dialog.getBoundingClientRect();
              const bStyle = getComputedStyle(body);
              body.scrollTop = body.scrollHeight;

              const checkBtn = (btn) => {
                const r = btn.getBoundingClientRect();
                const hit = shadow.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
                return {
                  inViewport: r.width > 0 && r.height > 0 && r.top >= -0.5 && r.left >= -0.5 && r.bottom <= vh + 0.5 && r.right <= vw + 0.5,
                  inDialog: r.top >= dRect.top - 1 && r.bottom <= dRect.bottom + 1 && r.left >= dRect.left - 1 && r.right <= dRect.right + 1,
                  clickable: Boolean(hit && (hit === btn || btn.contains(hit)))
                };
              };

              return {
                docOverflowX: document.documentElement.scrollWidth > vw,
                dialogInViewport: dRect.width > 0 && dRect.height > 0 && dRect.top >= -0.5 && dRect.left >= -0.5 && dRect.bottom <= vh + 0.5 && dRect.right <= vw + 0.5,
                dialogOverflowX: dialog.scrollWidth > dialog.clientWidth + 1,
                bodyOverflowY: bStyle.overflowY,
                bodyScrollable: body.scrollHeight > body.clientHeight && body.scrollTop > 0,
                closeCheck: checkBtn(closeBtn),
                cancelCheck: checkBtn(cancelBtn),
                okCheck: checkBtn(okBtn)
              };
            }, { modalCss: MODAL_SHADOW_CSS, modalKind: kind });

            const label = `sidebar ${kind} ${vp.width}x${vp.height} ${theme}`;
            assert.equal(result.docOverflowX, false, `${label}: horizontal overflow`);
            assert.equal(result.dialogInViewport, true, `${label}: dialog clipped outside viewport`);
            assert.equal(result.dialogOverflowX, false, `${label}: dialog internal horizontal overflow`);
            assert.ok(['auto', 'scroll'].includes(result.bodyOverflowY), `${label}: body overflowY=${result.bodyOverflowY}`);
            assert.equal(result.bodyScrollable, true, `${label}: modal body must scroll internally`);
            assert.equal(result.closeCheck.inViewport && result.closeCheck.inDialog && result.closeCheck.clickable, true, `${label}: close button unreachable`);
            assert.equal(result.cancelCheck.inViewport && result.cancelCheck.inDialog && result.cancelCheck.clickable, true, `${label}: cancel button unreachable`);
            assert.equal(result.okCheck.inViewport && result.okCheck.inDialog && result.okCheck.clickable, true, `${label}: confirm button unreachable`);
          } finally {
            await context.close();
          }
        }
      }
    }
  } finally {
    await browser.close();
  }
});

test('AGYD-135: 5-state Notification Rings WCAG contrast, reduced-motion, and 1280x800 / 1024x680 geometry', async (t) => {
  const pw = loadPlaywright();
  if (!pw) {
    if (process.env.AGY_REQUIRE_PLAYWRIGHT === '1') {
      assert.fail('Playwright is required when AGY_REQUIRE_PLAYWRIGHT=1');
    }
    t.skip('Playwright not installed in this environment');
    return;
  }

  const relativeLuminance = (rgbStr) => {
    const m = String(rgbStr || '').match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (!m) return 0;
    const vals = [Number(m[1]), Number(m[2]), Number(m[3])].map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * vals[0] + 0.7152 * vals[1] + 0.0722 * vals[2];
  };
  const contrastRatio = (c1, c2) => {
    const l1 = relativeLuminance(c1);
    const l2 = relativeLuminance(c2);
    const hi = Math.max(l1, l2);
    const lo = Math.min(l1, l2);
    return (hi + 0.05) / (lo + 0.05);
  };

  const browser = await pw.chromium.launch({ headless: true });
  try {
    for (const vp of [{ width: 1280, height: 800 }, { width: 1024, height: 680 }]) {
      for (const theme of ['light', 'dark']) {
        const context = await browser.newContext({ viewport: vp, reducedMotion: 'reduce' });
        const page = await context.newPage();
        try {
          const bgHex = theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(24, 24, 27)';
          await page.setContent(`<!doctype html>
<html data-agy-theme="${theme}">
<head><meta charset="utf-8"><style>
html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: ${bgHex}; }
:root {
  --ag-text-danger: ${theme === 'light' ? '#dc2626' : '#f87171'};
  --ag-text-primary: ${theme === 'light' ? '#18181b' : '#e4e4e7'};
  --ag-text-muted: ${theme === 'light' ? '#71717a' : '#a1a1aa'};
  --ag-border-subtle: ${theme === 'light' ? 'rgba(15,23,42,0.14)' : 'rgba(161,161,170,0.24)'};
}
</style></head>
<body><div id="sb-host" style="width:260px;"></div></body>
</html>`);

          const res = await page.evaluate(({ shadowCss }) => {
            const host = document.getElementById('sb-host');
            const shadow = host.attachShadow({ mode: 'open' });
            const st = document.createElement('style');
            st.textContent = shadowCss;
            shadow.appendChild(st);

            const states = ['needs_approval', 'running', 'error', 'done', 'idle'];
            const out = {};
            for (const s of states) {
              const row = document.createElement('div');
              row.className = 'agy-sb-row';
              row.setAttribute('data-ring-state', s);
              if (s === 'running') row.setAttribute('data-running', 'true');
              const glyph = document.createElement('span');
              glyph.className = 'agy-sb-state-glyph';
              glyph.setAttribute('data-state', s);
              glyph.textContent = s === 'needs_approval' ? '◆' : (s === 'error' ? '▲' : '●');
              row.appendChild(glyph);
              const label = document.createElement('span');
              label.className = 'agy-sb-wt-branch';
              label.textContent = 'feat/very-long-branch-name-that-must-truncate-cleanly-without-pushing-badge';
              row.appendChild(label);
              if (s === 'needs_approval') {
                const ring = document.createElement('span');
                ring.className = 'agy-sb-ring-needs-approval';
                row.appendChild(ring);
                const badge = document.createElement('span');
                badge.className = 'agy-sb-approval-badge';
                badge.textContent = '2';
                row.appendChild(badge);
              } else if (s === 'running') {
                const ring = document.createElement('span');
                ring.className = 'agy-sb-running-ring';
                row.appendChild(ring);
              } else if (s === 'error') {
                const ring = document.createElement('span');
                ring.className = 'agy-sb-ring-error';
                row.appendChild(ring);
              }
              shadow.appendChild(row);
              const gStyle = getComputedStyle(glyph);
              const rRect = row.getBoundingClientRect();
              const gRect = glyph.getBoundingClientRect();
              const ringEl = row.querySelector('.agy-sb-ring-needs-approval, .agy-sb-ring-error');
              const ringAnim = ringEl ? getComputedStyle(ringEl).animationName : 'none';
              out[s] = {
                glyphColor: gStyle.color,
                ringAnim,
                rowOverflow: row.scrollWidth > row.clientWidth + 1,
                glyphInRow: gRect.right <= rRect.right + 1
              };
            }
            return out;
          }, { shadowCss: SHADOW_CSS });

          for (const stName of ['needs_approval', 'running', 'error', 'done']) {
            const ratio = contrastRatio(res[stName].glyphColor, bgHex);
            assert.ok(ratio >= 3.0, `${theme} ${stName} glyph contrast ${ratio.toFixed(2)} must be >= 3.0`);
            assert.equal(res[stName].glyphInRow, true, `${theme} ${vp.width}x${vp.height} ${stName} glyph clipped`);
          }
          assert.equal(res.needs_approval.ringAnim, 'none', 'reduced-motion must disable approval breathe animation');
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
});

test('AGYD-242: header 3-icon toolbar alignment, custom tooltip non-clipping, popover positioning, and Snug tap target', async (t) => {
  const pw = loadPlaywright();
  if (!pw) {
    if (process.env.AGY_REQUIRE_PLAYWRIGHT === '1') {
      assert.fail('Playwright is required when AGY_REQUIRE_PLAYWRIGHT=1');
    }
    t.skip('Playwright not installed in this environment');
    return;
  }

  const browser = await pw.chromium.launch({ headless: true });
  try {
    const cases = [
      { width: 1280, height: 800, theme: 'dark', compact: false },
      { width: 1024, height: 680, theme: 'light', compact: false },
      { width: 390, height: 844, theme: 'dark', compact: true }
    ];

    for (const c of cases) {
      const context = await browser.newContext({ viewport: { width: c.width, height: c.height } });
      const page = await context.newPage();
      try {
        await page.setContent(`<!doctype html>
<html data-agy-theme="${c.theme}"${c.compact ? ' data-agy-compact-viewport="true"' : ''}>
<head><meta charset="utf-8"><style>
html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: ${c.theme === 'light' ? '#fff' : '#101010'}; }
#sb-host { width: ${c.compact ? 260 : 280}px; height: 100%; display: block; }
</style></head>
<body><div id="sb-host"></div></body>
</html>`);

        await page.evaluate(({ shadowCss, compact }) => {
          const host = document.getElementById('sb-host');
          if (compact) host.setAttribute('data-agy-compact-viewport', 'true');
          const shadow = host.attachShadow({ mode: 'open' });
          const style = document.createElement('style');
          style.textContent = shadowCss;
          shadow.appendChild(style);
          const shell = document.createElement('div');
          shell.className = 'agy-sb-shell';
          shell.innerHTML = `
            <div class="agy-sb-header">
              <div class="agy-sb-top-row">
                <span class="agy-sb-title">工作区</span>
                <div class="agy-sb-toolbar">
                  <button type="button" class="agy-sb-btn agy-sb-btn-icon" data-action="new-group" data-tooltip-align="center" aria-label="新建分组">
                    <svg width="13" height="13" viewBox="0 0 16 16"></svg>
                    <span class="agy-sb-tooltip" role="tooltip">新建分组</span>
                  </button>
                  <button type="button" class="agy-sb-btn agy-sb-btn-icon" data-action="new-project" data-tooltip-align="center" aria-label="新建项目">
                    <svg width="13" height="13" viewBox="0 0 16 16"></svg>
                    <span class="agy-sb-tooltip" role="tooltip">新建项目</span>
                  </button>
                  <button type="button" class="agy-sb-btn agy-sb-btn-icon" data-action="customize-sidebar" data-tooltip-align="end" data-filter-active="true" aria-label="自定义侧边栏">
                    <svg width="13" height="13" viewBox="0 0 16 16"></svg>
                    <span class="agy-sb-tooltip" role="tooltip">自定义侧边栏</span>
                  </button>
                </div>
              </div>
              <input class="agy-sb-search" type="search" placeholder="Search...">
              <div class="agy-sb-customize-popover" data-popover="customize-sidebar">
                <div class="agy-sb-customize-header"><span>自定义侧边栏</span></div>
                <div class="agy-sb-customize-actions">
                  <button type="button" class="agy-sb-btn agy-sb-customize-action-btn" data-action="refresh-worktrees">刷新工作树</button>
                </div>
              </div>
            </div>`;
          shadow.appendChild(shell);
        }, { shadowCss: SHADOW_CSS, compact: c.compact });

        // Hover each header button and check geometry & tooltip bounds
        const actions = ['new-group', 'new-project', 'customize-sidebar'];
        const rects = [];
        for (const act of actions) {
          const box = await page.evaluate((action) => {
            const sr = document.getElementById('sb-host').shadowRoot;
            const btn = sr.querySelector(`button[data-action="${action}"]`);
            const r = btn.getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + r.height / 2, width: r.width, height: r.height, top: r.top };
          }, act);
          rects.push(box);
          if (c.compact) {
            assert.ok(box.width >= 32 && box.height >= 32, `Compact tap target for ${act} must be >= 32x32, got ${box.width}x${box.height}`);
          } else {
            assert.equal(Math.round(box.width), 26);
            assert.equal(Math.round(box.height), 26);
          }

          await page.mouse.move(box.x, box.y);
          await page.waitForTimeout(250);
          const tipCheck = await page.evaluate((action) => {
            const sr = document.getElementById('sb-host').shadowRoot;
            const shell = sr.querySelector('.agy-sb-shell').getBoundingClientRect();
            const btn = sr.querySelector(`button[data-action="${action}"]`);
            const tip = btn.querySelector('.agy-sb-tooltip');
            const tipCs = getComputedStyle(tip);
            const tipRect = tip.getBoundingClientRect();
            const headerRect = sr.querySelector('.agy-sb-header').getBoundingClientRect();
            const popRect = sr.querySelector('.agy-sb-customize-popover').getBoundingClientRect();
            return {
              opacity: Number(tipCs.opacity),
              visibility: tipCs.visibility,
              withinLeft: tipRect.left >= shell.left - 1,
              withinRight: tipRect.right <= shell.right + 1,
              withinTop: tipRect.top >= shell.top - 1,
              popBelowHeader: popRect.top >= headerRect.bottom,
              popInViewport: popRect.bottom <= window.innerHeight
            };
          }, act);
          assert.ok(tipCheck.opacity >= 0.99, `Tooltip for ${act} must be visible on hover, got opacity ${tipCheck.opacity}`);
          assert.equal(tipCheck.visibility, 'visible');
          assert.equal(tipCheck.withinLeft, true, `Tooltip for ${act} clipped on left`);
          assert.equal(tipCheck.withinRight, true, `Tooltip for ${act} clipped on right`);
          assert.equal(tipCheck.withinTop, true, `Tooltip for ${act} clipped on top`);
          assert.equal(tipCheck.popBelowHeader, true, 'Customize popover must open below header');
          assert.equal(tipCheck.popInViewport, true, 'Customize popover must fit inside viewport');
        }

        // Single-row alignment check
        assert.ok(Math.abs(rects[0].top - rects[1].top) <= 1 && Math.abs(rects[1].top - rects[2].top) <= 1, 'Toolbar buttons must align on a single row');
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});

test('AGYD-246: real host theme tokens (no --popover mock), hidden customize popover, WCAG AA contrast, and runtime theme switch', async (t) => {
  const pw = loadPlaywright();
  if (!pw) {
    if (process.env.AGY_REQUIRE_PLAYWRIGHT === '1') {
      assert.fail('Playwright is required when AGY_REQUIRE_PLAYWRIGHT=1');
    }
    t.skip('Playwright not installed in this environment');
    return;
  }

  const { applyThemeVariables } = require('../../agy-daddy-host/src/renderer/theme');

  const relativeLuminance = (rgbStr) => {
    const m = String(rgbStr || '').match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (!m) return 0;
    const vals = [Number(m[1]), Number(m[2]), Number(m[3])].map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * vals[0] + 0.7152 * vals[1] + 0.0722 * vals[2];
  };
  const contrastRatio = (c1, c2) => {
    const l1 = relativeLuminance(c1);
    const l2 = relativeLuminance(c2);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };

  const browser = await pw.chromium.launch({ headless: true });
  try {
    for (const vp of [{ width: 1280, height: 800 }, { width: 1024, height: 680 }]) {
      const context = await browser.newContext({ viewport: vp });
      const page = await context.newPage();
      try {
        await page.setContent(`<!doctype html>
<html>
<head><meta charset="utf-8"><style>
html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; }
#sb-host { width: 280px; height: 100%; display: block; }
#modal-host { position: fixed; inset: 0; pointer-events: none; }
</style></head>
<body><div id="sb-host"></div><div id="modal-host"></div></body>
</html>`);

        // Inject real host theme.js tokens WITHOUT --popover / --popover-foreground / --ag-bg-popover
        const applyHostTheme = async (mode) => {
          const tokens = {};
          const fakeDoc = {
            documentElement: {
              style: { setProperty: (k, v) => { tokens[k] = v; } },
              setAttribute: () => {}
            }
          };
          applyThemeVariables(fakeDoc, null, { themeMode: mode, prefersLight: mode === 'light' });
          await page.evaluate(({ mode: m, tokens: tk }) => {
            document.documentElement.setAttribute('data-agy-theme', m);
            document.body.style.background = m === 'light' ? '#fafafa' : '#101010';
            for (const [k, v] of Object.entries(tk)) {
              document.documentElement.style.setProperty(k, v);
            }
          }, { mode, tokens });
          await page.waitForTimeout(200);
        };

        await page.evaluate(({ shadowCss, modalCss }) => {
          const host = document.getElementById('sb-host');
          const shadow = host.attachShadow({ mode: 'open' });
          const st = document.createElement('style');
          st.textContent = shadowCss;
          shadow.appendChild(st);
          const shell = document.createElement('div');
          shell.className = 'agy-sb-shell';
          shell.innerHTML = `
            <div class="agy-sb-header">
              <div class="agy-sb-top-row">
                <span class="agy-sb-title">工作区</span>
                <div class="agy-sb-toolbar">
                  <button type="button" class="agy-sb-btn agy-sb-btn-icon" data-action="new-group" data-tooltip-align="center" aria-label="新建分组">
                    <svg width="13" height="13" viewBox="0 0 16 16"></svg>
                    <span class="agy-sb-tooltip" role="tooltip">新建分组</span>
                  </button>
                  <button type="button" class="agy-sb-btn agy-sb-btn-icon" data-action="new-project" data-tooltip-align="center" aria-label="新建项目">
                    <svg width="13" height="13" viewBox="0 0 16 16"></svg>
                    <span class="agy-sb-tooltip" role="tooltip">新建项目</span>
                  </button>
                  <button type="button" class="agy-sb-btn agy-sb-btn-icon" data-action="customize-sidebar" data-tooltip-align="end" data-filter-active="true" aria-label="自定义侧边栏">
                    <svg width="13" height="13" viewBox="0 0 16 16"></svg>
                    <span class="agy-sb-tooltip" role="tooltip">自定义侧边栏</span>
                  </button>
                </div>
              </div>
              <input class="agy-sb-search" type="search" placeholder="Search...">
              <div class="agy-sb-customize-popover" data-popover="customize-sidebar" hidden>
                <div class="agy-sb-customize-header"><span>自定义侧边栏</span></div>
                <div class="agy-sb-customize-section">
                  <span class="agy-sb-customize-label">分组方式</span>
                  <div class="agy-sb-customize-pills">
                    <button type="button" class="agy-sb-customize-pill" aria-pressed="true">工作区</button>
                  </div>
                </div>
                <div class="agy-sb-customize-actions">
                  <button type="button" class="agy-sb-btn agy-sb-customize-action-btn">刷新工作树</button>
                </div>
              </div>
            </div>
            <div class="agy-sb-nav">
              <button type="button" class="agy-sb-nav-btn" data-nav="customizations">自定义</button>
              <button type="button" class="agy-sb-nav-btn" data-nav="automations">自动化</button>
            </div>
            <div class="agy-sb-content">
              <div class="agy-sb-body">
                <div class="agy-sb-row" data-active="false">
                  <span class="agy-sb-label">demo-project</span>
                  <span class="agy-sb-badge" data-tone="warn">2</span>
                  <span class="agy-sb-badge" data-tone="danger">1</span>
                  <div class="agy-sb-row-actions"><button type="button" class="agy-sb-icon-btn">…</button></div>
                </div>
                <div class="agy-sb-menu" data-depth="1">
                  <button type="button" class="agy-sb-menu-item">重命名</button>
                  <button type="button" class="agy-sb-menu-item" data-tone="danger">删除</button>
                </div>
                <div class="agy-sb-field-error">路径无效</div>
              </div>
              <div class="agy-sb-bottom-fade"></div>
            </div>`;
          shadow.appendChild(shell);

          const mHost = document.getElementById('modal-host');
          const mShadow = mHost.attachShadow({ mode: 'open' });
          const mst = document.createElement('style');
          mst.textContent = modalCss;
          mShadow.appendChild(mst);
          const dialog = document.createElement('div');
          dialog.className = 'agy-sb-modal-dialog';
          dialog.innerHTML = `
            <div class="agy-sb-modal-header"><h3 class="agy-sb-modal-title">新建分组</h3></div>
            <div class="agy-sb-modal-footer">
              <button type="button" class="agy-sb-modal-btn">取消</button>
              <button type="button" class="agy-sb-modal-btn agy-sb-modal-btn-primary">确认创建</button>
            </div>`;
          mShadow.appendChild(dialog);
        }, { shadowCss: SHADOW_CSS, modalCss: MODAL_SHADOW_CSS });

        for (const theme of ['light', 'dark']) {
          await applyHostTheme(theme);

          // 1. Closed customize popover must have display:none, height:0, and not obscure nav button
          const closedCheck = await page.evaluate(() => {
            const sr = document.getElementById('sb-host').shadowRoot;
            const pop = sr.querySelector('.agy-sb-customize-popover');
            pop.hidden = true;
            const navBtn = sr.querySelector('.agy-sb-nav-btn[data-nav="customizations"]');
            const nr = navBtn.getBoundingClientRect();
            const hit = sr.elementFromPoint(nr.left + nr.width / 2, nr.top + nr.height / 2);
            return {
              display: getComputedStyle(pop).display,
              height: pop.getBoundingClientRect().height,
              navClickable: Boolean(hit && (hit === navBtn || navBtn.contains(hit)))
            };
          });
          assert.equal(closedCheck.display, 'none', `${theme} ${vp.width}x${vp.height}: hidden popover must be display:none`);
          assert.equal(closedCheck.height, 0, `${theme} ${vp.width}x${vp.height}: hidden popover height must be 0`);
          assert.equal(closedCheck.navClickable, true, `${theme} ${vp.width}x${vp.height}: nav button obscured`);

          // 2. Open customize popover and inspect colors & contrast
          const colors = await page.evaluate(() => {
            const sr = document.getElementById('sb-host').shadowRoot;
            const mr = document.getElementById('modal-host').shadowRoot;
            const pop = sr.querySelector('.agy-sb-customize-popover');
            pop.hidden = false;
            const tip = sr.querySelector('button[data-action="customize-sidebar"] .agy-sb-tooltip');
            const tipCs = getComputedStyle(tip);
            const popCs = getComputedStyle(pop);
            const popLabelCs = getComputedStyle(pop.querySelector('.agy-sb-customize-label'));
            const popPillCs = getComputedStyle(pop.querySelector('.agy-sb-customize-pill'));
            const menu = sr.querySelector('.agy-sb-menu');
            const menuCs = getComputedStyle(menu);
            const menuItemCs = getComputedStyle(menu.querySelector('.agy-sb-menu-item'));
            const warnCs = getComputedStyle(sr.querySelector('.agy-sb-badge[data-tone="warn"]'));
            const dangerCs = getComputedStyle(sr.querySelector('.agy-sb-badge[data-tone="danger"]'));
            const errCs = getComputedStyle(sr.querySelector('.agy-sb-field-error'));
            const rowActCs = getComputedStyle(sr.querySelector('.agy-sb-row-actions'));
            const modalCs = getComputedStyle(mr.querySelector('.agy-sb-modal-dialog'));
            const primaryCs = getComputedStyle(mr.querySelector('.agy-sb-modal-btn-primary'));
            pop.hidden = true;
            return {
              tipBg: tipCs.backgroundColor,
              tipFg: tipCs.color,
              popBg: popCs.backgroundColor,
              popFg: popCs.color,
              popLabelFg: popLabelCs.color,
              popPillFg: popPillCs.color,
              menuBg: menuCs.backgroundColor,
              menuFg: menuItemCs.color,
              warnFg: warnCs.color,
              dangerFg: dangerCs.color,
              errFg: errCs.color,
              rowActBg: rowActCs.backgroundColor,
              modalBg: modalCs.backgroundColor,
              primaryBg: primaryCs.backgroundColor,
              primaryFg: primaryCs.color
            };
          });

          const pageBg = theme === 'light' ? 'rgb(250, 250, 250)' : 'rgb(16, 16, 16)';
          if (theme === 'light') {
            assert.ok(relativeLuminance(colors.tipBg) > 0.7, `light tooltip bg must be light, got ${colors.tipBg}`);
            assert.ok(relativeLuminance(colors.popBg) > 0.7, `light popover bg must be light, got ${colors.popBg}`);
            assert.ok(relativeLuminance(colors.menuBg) > 0.7, `light menu bg must be light, got ${colors.menuBg}`);
            assert.ok(relativeLuminance(colors.rowActBg) > 0.7, `light row-actions bg must be light, got ${colors.rowActBg}`);
            assert.ok(relativeLuminance(colors.modalBg) > 0.7, `light modal bg must be light, got ${colors.modalBg}`);
          } else {
            assert.ok(relativeLuminance(colors.tipBg) < 0.1, `dark tooltip bg must be dark, got ${colors.tipBg}`);
            assert.ok(relativeLuminance(colors.popBg) < 0.1, `dark popover bg must be dark, got ${colors.popBg}`);
            assert.ok(relativeLuminance(colors.menuBg) < 0.1, `dark menu bg must be dark, got ${colors.menuBg}`);
          }

          assert.ok(contrastRatio(colors.tipFg, colors.tipBg) >= 4.5, `${theme} tooltip contrast ${contrastRatio(colors.tipFg, colors.tipBg).toFixed(2)} >= 4.5 (fg=${colors.tipFg}, bg=${colors.tipBg})`);
          assert.ok(contrastRatio(colors.popFg, colors.popBg) >= 4.5, `${theme} popover contrast ${contrastRatio(colors.popFg, colors.popBg).toFixed(2)} >= 4.5 (fg=${colors.popFg}, bg=${colors.popBg})`);
          assert.ok(contrastRatio(colors.popLabelFg, colors.popBg) >= 4.5, `${theme} popover label contrast ${contrastRatio(colors.popLabelFg, colors.popBg).toFixed(2)} >= 4.5 (fg=${colors.popLabelFg}, bg=${colors.popBg})`);
          assert.ok(contrastRatio(colors.popPillFg, colors.popBg) >= 4.5, `${theme} popover pill contrast ${contrastRatio(colors.popPillFg, colors.popBg).toFixed(2)} >= 4.5 (fg=${colors.popPillFg}, bg=${colors.popBg})`);
          assert.ok(contrastRatio(colors.menuFg, colors.menuBg) >= 4.5, `${theme} menu contrast ${contrastRatio(colors.menuFg, colors.menuBg).toFixed(2)} >= 4.5 (fg=${colors.menuFg}, bg=${colors.menuBg})`);
          assert.ok(contrastRatio(colors.warnFg, pageBg) >= 4.5, `${theme} warn badge contrast ${contrastRatio(colors.warnFg, pageBg).toFixed(2)} >= 4.5 (fg=${colors.warnFg}, bg=${pageBg})`);
          assert.ok(contrastRatio(colors.dangerFg, pageBg) >= 4.5, `${theme} danger badge contrast ${contrastRatio(colors.dangerFg, pageBg).toFixed(2)} >= 4.5 (fg=${colors.dangerFg}, bg=${pageBg})`);
          assert.ok(contrastRatio(colors.errFg, pageBg) >= 4.5, `${theme} field error contrast ${contrastRatio(colors.errFg, pageBg).toFixed(2)} >= 4.5 (fg=${colors.errFg}, bg=${pageBg})`);
          assert.ok(contrastRatio(colors.primaryFg, colors.primaryBg) >= 4.5, `${theme} primary button contrast ${contrastRatio(colors.primaryFg, colors.primaryBg).toFixed(2)} >= 4.5 (fg=${colors.primaryFg}, bg=${colors.primaryBg})`);
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});

test('sidebar 4-level left alignment: monotonic 12px container step, worktree card stays inside parent rail, and leaf sessions align with parent icon rail', async (t) => {
  const pw = loadPlaywright();
  if (!pw) {
    t.skip('Playwright is not installed');
    return;
  }

  const browser = await pw.chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      const page = await context.newPage();
      await page.setContent(`<!doctype html>
        <html data-agy-theme="dark">
          <body style="margin:0;background:#101010;">
            <aside style="width:300px;height:760px;">
              <div id="sb-host" style="width:100%;height:100%;"></div>
            </aside>
          </body>
        </html>`);

      await page.evaluate((shadowCss) => {
        const host = document.getElementById('sb-host');
        const sr = host.attachShadow({ mode: 'open' });
        const st = document.createElement('style');
        st.textContent = shadowCss;
        sr.appendChild(st);
        const shell = document.createElement('div');
        shell.className = 'agy-sb-shell';
        shell.innerHTML = `
          <div class="agy-sb-content">
            <div class="agy-sb-body">
              <div class="agy-sb-group-wrap">
                <div id="grp" class="agy-sb-row agy-sb-indent-0" data-node-type="group" data-depth="0">
                  <span class="agy-sb-caret" data-expanded="true">v</span>
                  <span class="agy-sb-node-icon">G</span>
                  <span class="agy-sb-label">Dev</span>
                </div>
                <div class="agy-sb-project-wrap">
                  <div id="grp-proj-multi" class="agy-sb-row agy-sb-indent-1" data-node-type="project" data-depth="1">
                    <span class="agy-sb-caret" data-expanded="true">v</span>
                    <span class="agy-sb-node-icon">P</span>
                    <span class="agy-sb-label">agy-daddy</span>
                  </div>
                  <div id="grp-wt-card" class="agy-sb-worktree-wrap" data-depth="2" data-has-active="true">
                    <div id="grp-wt-row" class="agy-sb-row agy-sb-indent-2" data-node-type="worktree" data-depth="2">
                      <span class="agy-sb-caret" data-expanded="true">v</span>
                      <span class="agy-sb-node-icon">W</span>
                      <div class="agy-sb-wt-stack">
                        <div class="agy-sb-wt-title-line"><span class="agy-sb-wt-branch">feat/slim-plugin</span></div>
                        <span class="agy-sb-wt-subpath">agy-daddy</span>
                      </div>
                    </div>
                    <div class="agy-sb-session-list">
                      <div id="grp-wt-ses" class="agy-sb-row agy-sb-indent-3" data-node-type="session" data-depth="3" data-active="true">
                        <span class="agy-sb-label">Sidebar New Chat Bug</span>
                      </div>
                    </div>
                  </div>
                </div>
                <div class="agy-sb-project-wrap">
                  <div id="grp-proj-flat" class="agy-sb-row agy-sb-indent-1" data-node-type="project" data-depth="1">
                    <span class="agy-sb-caret" data-expanded="true">v</span>
                    <span class="agy-sb-node-icon">P</span>
                    <span class="agy-sb-label">flat-in-group</span>
                  </div>
                  <div class="agy-sb-session-list">
                    <div id="grp-flat-ses" class="agy-sb-row agy-sb-indent-2" data-node-type="session" data-depth="2">
                      <span class="agy-sb-label">Flat Grouped Session</span>
                    </div>
                  </div>
                </div>
              </div>

              <div class="agy-sb-project-wrap">
                <div id="ung-proj-multi" class="agy-sb-row agy-sb-indent-0" data-node-type="project" data-depth="0">
                  <span class="agy-sb-caret" data-expanded="true">v</span>
                  <span class="agy-sb-node-icon">P</span>
                  <span class="agy-sb-label">ungrouped-multi</span>
                </div>
                <div id="ung-wt-card" class="agy-sb-worktree-wrap" data-depth="1" data-has-active="true">
                  <div id="ung-wt-row" class="agy-sb-row agy-sb-indent-1" data-node-type="worktree" data-depth="1">
                    <span class="agy-sb-caret" data-expanded="true">v</span>
                    <span class="agy-sb-node-icon">W</span>
                    <div class="agy-sb-wt-stack">
                      <div class="agy-sb-wt-title-line"><span class="agy-sb-wt-branch">main</span></div>
                    </div>
                  </div>
                  <div class="agy-sb-session-list">
                    <div id="ung-wt-ses" class="agy-sb-row agy-sb-indent-2" data-node-type="session" data-depth="2">
                      <span class="agy-sb-label">Ungrouped WT Session</span>
                    </div>
                  </div>
                </div>
              </div>

              <div class="agy-sb-project-wrap">
                <div id="ung-proj-flat" class="agy-sb-row agy-sb-indent-0" data-node-type="project" data-depth="0">
                  <span class="agy-sb-caret" data-expanded="true">v</span>
                  <span class="agy-sb-node-icon">P</span>
                  <span class="agy-sb-label">ungrouped-flat</span>
                </div>
                <div class="agy-sb-session-list">
                  <div id="ung-flat-ses" class="agy-sb-row agy-sb-indent-1" data-node-type="session" data-depth="1">
                    <span class="agy-sb-label">Ungrouped Flat Session</span>
                  </div>
                </div>
              </div>
            </div>
          </div>`;
        sr.appendChild(shell);
      }, SHADOW_CSS);

      const m = await page.evaluate(() => {
        const sr = document.getElementById('sb-host').shadowRoot;
        const leftOf = (sel) => Math.round(sr.querySelector(sel).getBoundingClientRect().left);
        return {
          grpCaret: leftOf('#grp .agy-sb-caret'),
          grpProjCaret: leftOf('#grp-proj-multi .agy-sb-caret'),
          grpWtCard: leftOf('#grp-wt-card'),
          grpWtCaret: leftOf('#grp-wt-row .agy-sb-caret'),
          grpWtIcon: leftOf('#grp-wt-row .agy-sb-node-icon'),
          grpWtSesLabel: leftOf('#grp-wt-ses .agy-sb-label'),
          grpFlatProjIcon: leftOf('#grp-proj-flat .agy-sb-node-icon'),
          grpFlatSesLabel: leftOf('#grp-flat-ses .agy-sb-label'),
          ungProjCaret: leftOf('#ung-proj-multi .agy-sb-caret'),
          ungWtCard: leftOf('#ung-wt-card'),
          ungWtCaret: leftOf('#ung-wt-row .agy-sb-caret'),
          ungWtIcon: leftOf('#ung-wt-row .agy-sb-node-icon'),
          ungWtSesLabel: leftOf('#ung-wt-ses .agy-sb-label'),
          ungFlatProjIcon: leftOf('#ung-proj-flat .agy-sb-node-icon'),
          ungFlatSesLabel: leftOf('#ung-flat-ses .agy-sb-label')
        };
      });

      // 1. Monotonic +12px container step: Group -> Project -> Worktree
      assert.equal(m.grpProjCaret - m.grpCaret, 12, `Grouped project caret must step +12px from group (${JSON.stringify(m)})`);
      assert.equal(m.grpWtCaret - m.grpProjCaret, 12, `Grouped worktree caret must step +12px from project (${JSON.stringify(m)})`);
      assert.equal(m.ungWtCaret - m.ungProjCaret, 12, `Ungrouped worktree caret must step +12px from project (${JSON.stringify(m)})`);

      // 2. Worktree card left border never protrudes left of its parent project's caret rail
      assert.ok(Math.abs(m.grpWtCard - (m.grpProjCaret - 1)) <= 1, `Grouped worktree card (${m.grpWtCard}) must align with parent project caret (${m.grpProjCaret})`);
      assert.ok(Math.abs(m.ungWtCard - (m.ungProjCaret - 1)) <= 1, `Ungrouped worktree card (${m.ungWtCard}) must align with parent project caret (${m.ungProjCaret})`);

      // 3. Leaf session labels align with their immediate parent's icon rail (never outdented left of parent icon)
      assert.ok(Math.abs(m.grpWtSesLabel - m.grpWtIcon) <= 1, `Grouped WT session label (${m.grpWtSesLabel}) must align with WT icon (${m.grpWtIcon})`);
      assert.ok(Math.abs(m.ungWtSesLabel - m.ungWtIcon) <= 1, `Ungrouped WT session label (${m.ungWtSesLabel}) must align with WT icon (${m.ungWtIcon})`);
      assert.ok(Math.abs(m.grpFlatSesLabel - m.grpFlatProjIcon) <= 1, `Grouped flat session label (${m.grpFlatSesLabel}) must align with project icon (${m.grpFlatProjIcon})`);
      assert.ok(Math.abs(m.ungFlatSesLabel - m.ungFlatProjIcon) <= 1, `Ungrouped flat session label (${m.ungFlatSesLabel}) must align with project icon (${m.ungFlatProjIcon})`);
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
  }
});

test('sidebar flyout more menu expands right of sidebar, cascades submenus without clipping, and stays within 1280x800 and 1024x680 viewports in light & dark themes', async (t) => {
  const pw = loadPlaywright();
  if (!pw) {
    t.skip('Playwright not available in test environment');
    return;
  }
  const browser = await pw.chromium.launch({ headless: true });
  const shotDir = process.env.AGY_SIDEBAR_FLYOUT_SHOT_DIR ? path.resolve(process.env.AGY_SIDEBAR_FLYOUT_SHOT_DIR) : '';
  if (shotDir) fs.mkdirSync(shotDir, { recursive: true });
  try {
    const viewports = [
      { width: 1280, height: 800 },
      { width: 1024, height: 680 }
    ];
    for (const vp of viewports) {
      const context = await browser.newContext({ viewport: vp, reducedMotion: 'reduce' });
      try {
        const page = await context.newPage();
        await page.setContent(`<!doctype html><html data-agy-theme="dark"><head><style>
          html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; font-family: system-ui, -apple-system, sans-serif; }
          .app-shell { display: flex; width: 100%; height: 100%; }
          aside.sidebar-panel { width: 272px; height: 100%; overflow: hidden; border-right: 1px solid rgba(128,128,128,0.2); flex-shrink: 0; }
          main.workspace-stage { flex: 1; height: 100%; padding: 28px 32px; box-sizing: border-box; }
          html[data-agy-theme="dark"] body { background: #101010; color: #e4e4e7; }
          html[data-agy-theme="dark"] aside.sidebar-panel { background: #141416; }
          html[data-agy-theme="light"] body { background: #f8fafc; color: #0a0a0c; }
          html[data-agy-theme="light"] aside.sidebar-panel { background: #ffffff; }
          ${HOST_TOGGLE_CSS}
        </style></head><body>
          <div class="app-shell">
            <aside class="sidebar-panel" data-agy-sidebar-host="1" data-agy-sidebar-mode="enhanced">
              <div id="agy-sidebar-enhanced-root"></div>
            </aside>
            <main class="workspace-stage">
              <div style="opacity:0.62;font-size:13px;">主对话工作区</div>
            </main>
          </div>
          <div id="agy-sidebar-menu-root"></div>
        </body></html>`);

        await page.evaluate(({ shadowCss, menuCss }) => {
          const sbHost = document.getElementById('agy-sidebar-enhanced-root');
          const sr = sbHost.attachShadow({ mode: 'open' });
          const st = document.createElement('style');
          st.textContent = shadowCss;
          sr.appendChild(st);
          const rowsHtml = Array.from({ length: 14 }, (_, idx) => {
            const isTarget = idx === 2;
            const isBottom = idx === 13;
            return `<div class="agy-sb-row agy-sb-indent-2" data-node-type="session" data-depth="2" data-row-idx="${idx}" data-menu-open="${isTarget ? 'true' : 'false'}">
              <span class="agy-sb-label">${isTarget ? '修复侧边栏更多菜单向右展开' : (isBottom ? '底部会话' : `历史对话任务 #${idx + 1}`)}</span>
              <span class="agy-sb-meta"><span class="agy-sb-row-actions"><button type="button" class="agy-sb-icon-btn" data-action="session-menu" aria-expanded="${isTarget ? 'true' : 'false'}">⋯</button></span></span>
            </div>`;
          }).join('');
          const shell = document.createElement('div');
          shell.className = 'agy-sb-shell';
          shell.innerHTML = `
            <div class="agy-sb-header">
              <div class="agy-sb-top-row"><span class="agy-sb-title">工作区</span></div>
              <input class="agy-sb-search" placeholder="搜索分组、项目、工作树或会话..." />
            </div>
            <div class="agy-sb-content"><div class="agy-sb-body">
              <div class="agy-sb-row agy-sb-indent-0" data-node-type="project" data-depth="0"><span class="agy-sb-label">agy-daddy</span></div>
              <div class="agy-sb-session-list">${rowsHtml}</div>
            </div></div>`;
          sr.appendChild(shell);

          const mHost = document.getElementById('agy-sidebar-menu-root');
          const msr = mHost.attachShadow({ mode: 'open' });
          const mst = document.createElement('style');
          mst.textContent = menuCss;
          msr.appendChild(mst);
          const tpl = document.createElement('template');
          tpl.innerHTML = `
            <div class="agy-sb-menu" role="menu" data-flyout="true" data-menu-type="session">
              <button type="button" class="agy-sb-menu-item" role="menuitem"><span class="agy-sb-menu-label">重命名</span></button>
              <button type="button" class="agy-sb-menu-item" role="menuitem"><span class="agy-sb-menu-label">置顶</span></button>
              <button type="button" class="agy-sb-menu-item" role="menuitem"><span class="agy-sb-menu-label">标记为未读</span></button>
              <div class="agy-sb-menu-divider"></div>
              <div class="agy-sb-submenu-wrap" data-submenu-open="false"><button type="button" class="agy-sb-menu-item" role="menuitem"><span class="agy-sb-menu-label">复制</span><span class="agy-sb-menu-chevron">▸</span></button></div>
              <div class="agy-sb-submenu-wrap" data-submenu-open="true"><button type="button" class="agy-sb-menu-item" role="menuitem" data-action="session-split-submenu" aria-expanded="true"><span class="agy-sb-menu-label">分屏</span><span class="agy-sb-menu-chevron">▸</span></button></div>
              <div class="agy-sb-submenu-wrap" data-submenu-open="false"><button type="button" class="agy-sb-menu-item" role="menuitem"><span class="agy-sb-menu-label">分叉会话</span><span class="agy-sb-menu-chevron">▸</span></button></div>
              <div class="agy-sb-menu-divider"></div>
              <button type="button" class="agy-sb-menu-item" role="menuitem"><span class="agy-sb-menu-label">归档</span></button>
              <button type="button" class="agy-sb-menu-item" role="menuitem" data-tone="danger"><span class="agy-sb-menu-label">删除</span></button>
            </div>
            <div class="agy-sb-submenu" role="menu" data-flyout="true" data-submenu-open="true">
              <button type="button" class="agy-sb-menu-item" role="menuitem"><span class="agy-sb-menu-label">在右侧分屏打开</span></button>
              <button type="button" class="agy-sb-menu-item" role="menuitem"><span class="agy-sb-menu-label">在新窗口打开</span></button>
              <button type="button" class="agy-sb-menu-item" role="menuitem"><span class="agy-sb-menu-label">在 PC-Web 打开</span></button>
            </div>`;
          msr.appendChild(tpl.content);
        }, { shadowCss: SHADOW_CSS, menuCss: MENU_SHADOW_CSS });

        for (const theme of ['dark', 'light']) {
          await page.evaluate((tName) => {
            document.documentElement.setAttribute('data-agy-theme', tName);
            document.getElementById('agy-sidebar-enhanced-root').setAttribute('data-agy-theme', tName);
            document.getElementById('agy-sidebar-menu-root').setAttribute('data-agy-theme', tName);
          }, theme);

          const stdRects = await page.evaluate(() => {
            const sbHost = document.getElementById('agy-sidebar-enhanced-root');
            const sr = sbHost.shadowRoot;
            const msr = document.getElementById('agy-sidebar-menu-root').shadowRoot;
            const row = sr.querySelector('[data-row-idx="2"]');
            const trigger = row.querySelector('button[data-action="session-menu"]');
            const menu = msr.querySelector('.agy-sb-menu');
            const sub = msr.querySelector('.agy-sb-submenu');
            const toPlain = (r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height });
            return {
              sidebarRect: toPlain(sbHost.getBoundingClientRect()),
              rowRect: toPlain(row.getBoundingClientRect()),
              triggerRect: toPlain(trigger.getBoundingClientRect()),
              menuRect: toPlain(menu.getBoundingClientRect()),
              subRect: toPlain(sub.getBoundingClientRect())
            };
          });
          const primaryPos = computeFlyoutMenuPosition({
            triggerRect: stdRects.triggerRect,
            rowRect: stdRects.rowRect,
            sidebarRect: stdRects.sidebarRect,
            menuWidth: stdRects.menuRect.width,
            menuHeight: stdRects.menuRect.height,
            viewportWidth: vp.width,
            viewportHeight: vp.height
          });
          await page.evaluate((pos) => {
            const msr = document.getElementById('agy-sidebar-menu-root').shadowRoot;
            const menu = msr.querySelector('.agy-sb-menu');
            menu.setAttribute('data-placement', pos.placement);
            menu.style.left = `${pos.left}px`;
            menu.style.top = `${pos.top}px`;
            menu.style.maxHeight = `${pos.maxHeight}px`;
          }, primaryPos);

          const subInputs = await page.evaluate(() => {
            const msr = document.getElementById('agy-sidebar-menu-root').shadowRoot;
            const menu = msr.querySelector('.agy-sb-menu');
            const splitBtn = msr.querySelector('button[data-action="session-split-submenu"]');
            const sub = msr.querySelector('.agy-sb-submenu');
            const toPlain = (r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height });
            return {
              parentMenuRect: toPlain(menu.getBoundingClientRect()),
              triggerRect: toPlain(splitBtn.getBoundingClientRect()),
              subRect: toPlain(sub.getBoundingClientRect())
            };
          });
          const subPos = computeSubmenuFlyoutPosition({
            parentMenuRect: subInputs.parentMenuRect,
            triggerRect: subInputs.triggerRect,
            submenuWidth: subInputs.subRect.width,
            submenuHeight: subInputs.subRect.height,
            viewportWidth: vp.width,
            viewportHeight: vp.height
          });
          const finalGeo = await page.evaluate((pos) => {
            const sbHost = document.getElementById('agy-sidebar-enhanced-root');
            const msr = document.getElementById('agy-sidebar-menu-root').shadowRoot;
            const menu = msr.querySelector('.agy-sb-menu');
            const sub = msr.querySelector('.agy-sb-submenu');
            sub.setAttribute('data-placement', pos.placement);
            sub.style.left = `${pos.left}px`;
            sub.style.top = `${pos.top}px`;
            sub.style.maxHeight = `${pos.maxHeight}px`;
            const mr = menu.getBoundingClientRect();
            const srRect = sbHost.getBoundingClientRect();
            const subr = sub.getBoundingClientRect();
            return {
              sidebarRight: srRect.right,
              menu: { left: mr.left, top: mr.top, right: mr.right, bottom: mr.bottom, width: mr.width, height: mr.height },
              sub: { left: subr.left, top: subr.top, right: subr.right, bottom: subr.bottom, width: subr.width, height: subr.height },
              docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
            };
          }, subPos);

          assert.equal(finalGeo.docOverflow, false);
          assert.ok(finalGeo.menu.left >= finalGeo.sidebarRight + 4);
          assert.ok(finalGeo.menu.width >= 190);
          assert.ok(finalGeo.menu.top >= 8 && finalGeo.menu.bottom <= vp.height - 8);
          assert.ok(finalGeo.sub.left >= finalGeo.menu.right + 2);
          assert.ok(finalGeo.sub.top >= 8 && finalGeo.sub.bottom <= vp.height - 8);
          assert.ok(finalGeo.sub.right <= vp.width - 8);

          if (shotDir) {
            await page.screenshot({ path: path.join(shotDir, `flyout-${theme}-${vp.width}x${vp.height}.png`) });
          }

          if (vp.height === 680) {
            const bottomPos = computeFlyoutMenuPosition({
              triggerRect: { left: 240, top: 642, right: 262, bottom: 664, width: 22, height: 22 },
              rowRect: { left: 8, top: 638, right: 264, bottom: 668, width: 256, height: 30 },
              sidebarRect: stdRects.sidebarRect,
              menuWidth: finalGeo.menu.width,
              menuHeight: finalGeo.menu.height,
              viewportWidth: vp.width,
              viewportHeight: vp.height
            });
            const bottomGeo = await page.evaluate((pos) => {
              const msr = document.getElementById('agy-sidebar-menu-root').shadowRoot;
              const menu = msr.querySelector('.agy-sb-menu');
              const sub = msr.querySelector('.agy-sb-submenu');
              sub.setAttribute('data-submenu-open', 'false');
              menu.style.left = `${pos.left}px`;
              menu.style.top = `${pos.top}px`;
              menu.style.maxHeight = `${pos.maxHeight}px`;
              const mr = menu.getBoundingClientRect();
              const delBtn = menu.querySelector('[data-tone="danger"]');
              const dr = delBtn.getBoundingClientRect();
              return { top: mr.top, bottom: mr.bottom, deleteBottom: dr.bottom };
            }, bottomPos);
            assert.ok(bottomGeo.top >= 8 && bottomGeo.bottom <= vp.height - 8);
            assert.ok(bottomGeo.deleteBottom <= vp.height - 8);
            await page.evaluate(() => {
              const msr = document.getElementById('agy-sidebar-menu-root').shadowRoot;
              msr.querySelector('.agy-sb-submenu')?.setAttribute('data-submenu-open', 'true');
            });
          }
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});

test('Worktree Swarm Worker row badge geometry, long-title truncation, and light/dark contrast across 1280x800 and 1024x680', async (t) => {
  const pw = loadPlaywright();
  if (!pw) {
    if (process.env.AGY_REQUIRE_PLAYWRIGHT === '1') {
      assert.fail('Playwright is required when AGY_REQUIRE_PLAYWRIGHT=1');
    }
    t.skip('Playwright not installed in this environment');
    return;
  }

  const relativeLuminance = (rgbStr) => {
    const m = String(rgbStr || '').match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (!m) return 0;
    const vals = [Number(m[1]), Number(m[2]), Number(m[3])].map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * vals[0] + 0.7152 * vals[1] + 0.0722 * vals[2];
  };
  const contrastRatio = (c1, c2) => {
    const l1 = relativeLuminance(c1);
    const l2 = relativeLuminance(c2);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };

  const browser = await pw.chromium.launch({ headless: true });
  try {
    for (const vp of [{ width: 1280, height: 800 }, { width: 1024, height: 680 }]) {
      for (const theme of ['light', 'dark']) {
        const context = await browser.newContext({ viewport: vp });
        const page = await context.newPage();
        try {
          const isLight = theme === 'light';
          await page.setContent(`<!doctype html>
<html data-agy-theme="${theme}">
<head><meta charset="utf-8"><style>
html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: ${isLight ? '#ffffff' : '#18181b'}; }
:root {
  --background: ${isLight ? '#ffffff' : '#18181b'};
  --foreground: ${isLight ? '#18181b' : '#f4f4f5'};
  --muted: ${isLight ? '#f4f4f5' : '#27272a'};
  --muted-foreground: ${isLight ? '#52525b' : '#a1a1aa'};
  --border: ${isLight ? '#e4e4e7' : '#3f3f46'};
}
</style></head>
<body><div id="sb-host" style="width:260px;height:100%;"></div></body>
</html>`);

          const res = await page.evaluate((css) => {
            const host = document.getElementById('sb-host');
            const sr = host.attachShadow({ mode: 'open' });
            const style = document.createElement('style');
            style.textContent = css;
            sr.appendChild(style);
            const shell = document.createElement('div');
            shell.className = 'agy-sb-shell';
            shell.innerHTML = `
              <div class="agy-sb-body">
                <div class="agy-sb-worktree-wrap" data-depth="1" data-has-active="true">
                  <div class="agy-sb-row agy-sb-indent-1" data-node-type="worktree" data-depth="1">
                    <span class="agy-sb-caret" data-expanded="true">v</span>
                    <span class="agy-sb-node-icon">W</span>
                    <div class="agy-sb-wt-stack">
                      <div class="agy-sb-wt-title-line"><span class="agy-sb-wt-branch">feat/swarm-worker-visibility</span></div>
                    </div>
                  </div>
                  <div class="agy-sb-session-list">
                    <div id="worker-row" class="agy-sb-row agy-sb-indent-2" data-node-type="session" data-swarm-worker="true" data-running="true" data-depth="2">
                      <span class="agy-sb-running-ring" data-ring-state="running"></span>
                      <span class="agy-sb-label">backend-web-eng: Refactor worktree swarm visibility pipeline and tests</span>
                      <span class="agy-sb-swarm-worker-badge" data-badge="swarm-worker">Worker</span>
                      <span class="agy-sb-meta"><span class="agy-sb-session-status"><span class="agy-sb-time">2m</span></span></span>
                    </div>
                  </div>
                </div>
              </div>`;
            sr.appendChild(shell);

            const row = sr.getElementById('worker-row');
            const label = row.querySelector('.agy-sb-label');
            const badge = row.querySelector('.agy-sb-swarm-worker-badge');
            const rRect = row.getBoundingClientRect();
            const lRect = label.getBoundingClientRect();
            const bRect = badge.getBoundingClientRect();
            const bStyle = getComputedStyle(badge);
            return {
              rowOverflowX: row.scrollWidth > row.clientWidth + 1,
              labelEllipsized: label.scrollWidth > label.clientWidth,
              badgeVisible: bRect.width >= 30 && bRect.height === 16,
              badgeInsideRow: bRect.right <= rRect.right + 1 && bRect.left >= lRect.right - 1,
              badgeColor: bStyle.color,
              badgeBg: bStyle.backgroundColor
            };
          }, SHADOW_CSS);

          assert.equal(res.rowOverflowX, false, `worker row ${vp.width}x${vp.height} ${theme}: must not overflow horizontally`);
          assert.equal(res.labelEllipsized, true, `worker row ${vp.width}x${vp.height} ${theme}: long title must truncate cleanly`);
          assert.equal(res.badgeVisible, true, `worker row ${vp.width}x${vp.height} ${theme}: Worker badge must not collapse`);
          assert.equal(res.badgeInsideRow, true, `worker row ${vp.width}x${vp.height} ${theme}: Worker badge must stay inside row`);
          const ratio = contrastRatio(res.badgeColor, res.badgeBg);
          assert.ok(ratio >= 4.5, `worker badge ${theme} contrast ${ratio.toFixed(2)} must be >= 4.5`);
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
});

test('real Chromium mouse slide: safe triangle stays identical across slide start, diagonal slide, exterior pointer exit without closing, and switch to next submenu', async (t) => {
  const pw = loadPlaywright();
  if (!pw) {
    t.skip('Playwright not available in test environment');
    return;
  }
  const pluginRoot = path.resolve(__dirname, '..');
  const modules = {
    './conversation-actions': fs.readFileSync(path.join(pluginRoot, 'src', 'conversation-actions.js'), 'utf8'),
    './side-question-unread': fs.readFileSync(path.join(pluginRoot, 'src', 'side-question-unread.js'), 'utf8'),
    './styles': fs.readFileSync(path.join(pluginRoot, 'src', 'styles.js'), 'utf8'),
    './renderer': fs.readFileSync(path.join(pluginRoot, 'src', 'renderer.js'), 'utf8')
  };
  const zhJson = fs.readFileSync(path.join(pluginRoot, 'locales', 'zh-CN.json'), 'utf8');
  const enJson = fs.readFileSync(path.join(pluginRoot, 'locales', 'en.json'), 'utf8');

  const browser = await pw.chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      const page = await context.newPage();
      await page.route('http://127.0.0.1/agy-sidebar-slide-test', (route) => {
        route.fulfill({
          status: 200,
          contentType: 'text/html; charset=utf-8',
          body: `<!doctype html><html data-agy-theme="dark"><head><style>
            html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #101010; }
            aside[data-testid="sidebar-panel"] { width: 272px; height: 100%; overflow: hidden; display: flex; flex-direction: column; }
          </style></head><body>
            <aside data-testid="sidebar-panel"></aside>
          </body></html>`
        });
      });
      await page.goto('http://127.0.0.1/agy-sidebar-slide-test');

      await page.evaluate(({ modulesSrc, zhRaw, enRaw }) => {
        const cache = {
          '../locales/zh-CN.json': JSON.parse(zhRaw),
          '../locales/en.json': JSON.parse(enRaw)
        };
        function req(id) {
          if (cache[id]) return cache[id];
          const src = modulesSrc[id];
          if (!src) throw new Error(`Unknown module: ${id}`);
          const mod = { exports: {} };
          const fn = new Function('require', 'module', 'exports', src);
          fn(req, mod, mod.exports);
          cache[id] = mod.exports;
          return mod.exports;
        }
        const renderer = req('./renderer');
        const aside = document.querySelector('aside[data-testid="sidebar-panel"]');
        const boot = {
          ok: true,
          version: 2,
          revision: 1,
          groups: [],
          projects: [{ id: 'proj-1', name: 'agy-daddy', rootPath: '/tmp/agy-daddy', archived: false, pinned: false, groupId: null, worktrees: [] }],
          sessions: [{
            cascadeId: 'ses-slide-1',
            title: '安全三角滑动测试会话',
            projectId: 'proj-1',
            workspaceUri: 'file:///tmp/agy-daddy',
            stepCount: 3,
            archived: false,
            pinned: false,
            unread: false
          }],
          collapsedNodes: { projects: {}, worktrees: {} },
          pins: { sessions: [], projects: [], groups: [] },
          groupOrder: { pinned: [], normal: [] },
          projectOrder: {},
          sessionOrder: {},
          worktreeTombstones: {},
          archivedProjects: {},
          archivedProjectCount: 0,
          pcWebUrl: 'http://127.0.0.1:4199'
        };
        window.__sbRenderer = renderer;
        return renderer.mount({
          settings: { get: () => ({ viewMode: 'enhanced' }), onChange: () => () => {} },
          styles: {
            inject: (id, css) => {
              const st = document.createElement('style');
              st.id = `injected-${id}`;
              st.textContent = css;
              document.head.appendChild(st);
              return () => st.remove();
            }
          },
          bridge: { post: (route) => Promise.resolve(route === '/bootstrap' ? boot : { ok: true }) },
          events: { on: () => () => {}, emit: () => {} },
          state: { set: () => {}, get: () => null, subscribe: () => () => {} },
          anchors: { query: (name) => (name === 'sidebar.root' ? aside : null), observe: () => () => {} },
          services: { provide: () => () => {} }
        });
      }, { modulesSrc: modules, zhRaw: zhJson, enRaw: enJson });

      await page.waitForFunction(() => {
        const sr = document.querySelector('#agy-sidebar-enhanced-root')?.shadowRoot;
        return Boolean(sr?.querySelector('[data-node-type="session"][data-session-id="ses-slide-1"]'));
      });

      const openBtnBox = await page.evaluate(() => {
        const sr = document.querySelector('#agy-sidebar-enhanced-root').shadowRoot;
        const btn = sr.querySelector('[data-node-type="session"][data-session-id="ses-slide-1"] button[data-action="session-menu"]');
        const r = btn.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      await page.mouse.click(openBtnBox.x, openBtnBox.y);
      await page.waitForFunction(() => Boolean(document.getElementById('agy-sidebar-menu-root')?.shadowRoot?.querySelector('.agy-sb-menu')));

      const readState = () => page.evaluate(() => {
        const msr = document.getElementById('agy-sidebar-menu-root')?.shadowRoot;
        const menu = msr?.querySelector('.agy-sb-menu') || null;
        if (!menu) return { menuOpen: false };
        const openSub = msr.querySelector('.agy-sb-submenu[data-submenu-open="true"]') || null;
        const rectOf = (el) => {
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return {
            left: Math.round(r.left),
            top: Math.round(r.top),
            right: Math.round(r.right),
            bottom: Math.round(r.bottom),
            width: Math.round(r.width),
            height: Math.round(r.height),
            styleLeft: parseInt(el.style.left || '0', 10),
            styleTop: parseInt(el.style.top || '0', 10),
            offsetHeight: el.offsetHeight
          };
        };
        const btnRect = (action) => rectOf(menu.querySelector(`button[data-action="${action}"]`));
        return {
          menuOpen: true,
          openSubFor: openSub?.getAttribute('data-submenu-for') || null,
          openSubRect: rectOf(openSub),
          copyBtn: btnRect('session-copy-submenu'),
          splitBtn: btnRect('session-split-submenu'),
          forkBtn: btnRect('session-fork-submenu'),
          tri: {
            key: menu.getAttribute('data-safe-triangle-key'),
            locked: menu.getAttribute('data-safe-triangle-locked'),
            placement: menu.getAttribute('data-safe-triangle-placement'),
            apex: menu.getAttribute('data-safe-triangle-apex'),
            edgeX: Number(menu.getAttribute('data-safe-triangle-edge-x')),
            topY: Number(menu.getAttribute('data-safe-triangle-top-y')),
            bottomY: Number(menu.getAttribute('data-safe-triangle-bottom-y')),
            padY: Number(menu.getAttribute('data-safe-triangle-pad-y')),
            backoff: Number(menu.getAttribute('data-safe-triangle-backoff'))
          }
        };
      });

      const s0 = await readState();
      assert.equal(s0.menuOpen, true);

      await page.mouse.move(s0.copyBtn.left + 80, s0.copyBtn.top + 15, { steps: 4 });
      await page.waitForFunction(() => Boolean(document.getElementById('agy-sidebar-menu-root')?.shadowRoot?.querySelector('.agy-sb-submenu[data-submenu-open="true"]')));

      const sCopy0 = await readState();
      await page.waitForTimeout(160);
      const sCopySettled = await readState();
      assert.equal(sCopy0.tri.edgeX, sCopySettled.openSubRect.styleLeft);
      assert.equal(sCopy0.tri.topY, sCopySettled.openSubRect.styleTop - SUBMENU_SAFE_TRIANGLE_SPEC.verticalPadPx);
      assert.equal(sCopy0.tri.bottomY, sCopySettled.openSubRect.styleTop + sCopySettled.openSubRect.offsetHeight + SUBMENU_SAFE_TRIANGLE_SPEC.verticalPadPx);
      assert.equal(sCopy0.tri.backoff, SUBMENU_SAFE_TRIANGLE_SPEC.apexBackoffPx);
      assert.equal(sCopy0.tri.padY, SUBMENU_SAFE_TRIANGLE_SPEC.verticalPadPx);

      await page.mouse.move(sCopySettled.copyBtn.left + 110, sCopySettled.copyBtn.top + 15);
      const beforeDepart = await readState();
      await page.mouse.move(sCopySettled.splitBtn.left + 160, sCopySettled.splitBtn.top + 12, { steps: 5 });
      const midSlide = await readState();
      assert.equal(midSlide.openSubFor, beforeDepart.openSubFor);
      assert.equal(midSlide.tri.locked, 'true');
      assert.equal(midSlide.tri.edgeX, beforeDepart.tri.edgeX);
      assert.equal(midSlide.tri.topY, beforeDepart.tri.topY);
      assert.equal(midSlide.tri.bottomY, beforeDepart.tri.bottomY);

      await page.mouse.move(sCopySettled.openSubRect.styleLeft - 2, sCopySettled.splitBtn.top + 18, { steps: 3 });
      await page.mouse.move(sCopySettled.openSubRect.styleLeft - 2, sCopySettled.openSubRect.styleTop + sCopySettled.openSubRect.offsetHeight + 80, { steps: 5 });
      await page.waitForTimeout(260);
      const afterExterior = await readState();
      assert.equal(afterExterior.menuOpen, true);
      assert.equal(afterExterior.openSubFor, beforeDepart.openSubFor);
      assert.deepEqual(afterExterior.tri, midSlide.tri);

      await page.mouse.move(sCopySettled.openSubRect.styleLeft + 40, sCopySettled.openSubRect.styleTop + 20, { steps: 4 });
      await page.mouse.move(860, 480, { steps: 6 });
      await page.waitForTimeout(200);
      const afterSubExterior = await readState();
      assert.equal(afterSubExterior.menuOpen, true);
      assert.equal(afterSubExterior.openSubFor, beforeDepart.openSubFor);

      await page.mouse.move(sCopySettled.splitBtn.left + 90, sCopySettled.splitBtn.top + 15, { steps: 6 });
      const sSplit0 = await readState();
      assert.notEqual(sSplit0.openSubFor, beforeDepart.openSubFor);
      await page.waitForTimeout(160);
      const sSplitSettled = await readState();
      assert.equal(sSplit0.tri.edgeX, sSplitSettled.openSubRect.styleLeft);
      assert.equal(sSplit0.tri.topY, sSplitSettled.openSubRect.styleTop - SUBMENU_SAFE_TRIANGLE_SPEC.verticalPadPx);
      assert.equal(sSplit0.tri.bottomY, sSplitSettled.openSubRect.styleTop + sSplitSettled.openSubRect.offsetHeight + SUBMENU_SAFE_TRIANGLE_SPEC.verticalPadPx);
      assert.equal(sSplit0.tri.backoff, sCopy0.tri.backoff);
      assert.equal(sSplit0.tri.padY, sCopy0.tri.padY);

      await page.mouse.move(sSplitSettled.splitBtn.left + 110, sSplitSettled.splitBtn.top + 15);
      const splitBeforeDepart = await readState();
      await page.mouse.move(sSplitSettled.forkBtn.left + 165, sSplitSettled.forkBtn.top + 12, { steps: 5 });
      const splitMidSlide = await readState();
      assert.equal(splitMidSlide.openSubFor, splitBeforeDepart.openSubFor);
      assert.equal(splitMidSlide.tri.locked, 'true');
      assert.equal(splitMidSlide.tri.edgeX, splitBeforeDepart.tri.edgeX);
      assert.equal(splitMidSlide.tri.topY, splitBeforeDepart.tri.topY);
      assert.equal(splitMidSlide.tri.bottomY, splitBeforeDepart.tri.bottomY);

      await page.mouse.move(900, 140, { steps: 5 });
      await page.waitForTimeout(260);
      const splitAfterExterior = await readState();
      assert.equal(splitAfterExterior.menuOpen, true);
      assert.equal(splitAfterExterior.openSubFor, splitBeforeDepart.openSubFor);
      assert.deepEqual(splitAfterExterior.tri, splitMidSlide.tri);

      await page.evaluate(() => window.__sbRenderer?.dispose?.());
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
  }
});
