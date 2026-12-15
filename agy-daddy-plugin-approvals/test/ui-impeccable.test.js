'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { MODAL_STYLES, MINIBAR_STYLES, DRAWER_STYLES, TOAST_STYLES } = require('../src/styles');
const { bundlePluginRendererSource } = require('../../agy-daddy-host/src/core/injector');

const RENDERER_PATH = path.resolve(__dirname, '../src/renderer.js');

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

test('approvals UI styles enforce focus-visible, reduced-motion, overscroll containment, tabular-nums, and semantic tokens', () => {
  for (const css of [MODAL_STYLES, MINIBAR_STYLES, DRAWER_STYLES, TOAST_STYLES]) {
    assert.match(css, /:focus-visible/);
    assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
    assert.match(css, /color-scheme:\s*light dark/);
    assert.match(css, /font-variant-numeric:\s*tabular-nums/);
    assert.match(css, /-webkit-app-region:\s*no-drag/);
  }
  assert.match(MODAL_STYLES, /overscroll-behavior:\s*contain/);
  assert.match(DRAWER_STYLES, /overscroll-behavior:\s*contain/);
  // Isolated drawer Shadow DOM must include shared badge & button styles to prevent badge wrapping or unstyled controls
  for (const selector of [/\.agy-a-badge\b/, /\.agy-a-close-btn\b/, /\.agy-a-btn-secondary\b/, /\.agy-a-btn-approve\b/, /\.agy-a-inline-actions\b/]) {
    assert.match(DRAWER_STYLES, selector);
  }
});

test('approvals UI satisfies Playwright real-browser geometry, interaction, diff/minibar, recovery, and cross-device sync across 1280x800 and 1024x680', async (t) => {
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
    const viewports = [
      { width: 1280, height: 800 },
      { width: 1024, height: 680 }
    ];
    const themes = ['light', 'dark'];

    for (const vp of viewports) {
      for (const theme of themes) {
        const context = await browser.newContext({ viewport: vp });
        const page = await context.newPage();
        try {
          await page.setContent(`<!doctype html>
<html lang="zh-CN" data-agy-theme="${theme}">
<head><meta charset="utf-8"><style>
:root {
  --ag-bg-panel: ${theme === 'light' ? '#ffffff' : '#111114'};
  --ag-bg-card: ${theme === 'light' ? '#f8fafc' : '#18181b'};
  --ag-bg-subcard: ${theme === 'light' ? 'rgba(15,23,42,0.05)' : 'rgba(161,161,170,0.09)'};
  --ag-bg-input: ${theme === 'light' ? '#ffffff' : 'rgba(255,255,255,0.06)'};
  --ag-text-primary: ${theme === 'light' ? '#0f172a' : '#f4f4f5'};
  --ag-text-secondary: ${theme === 'light' ? '#475569' : '#a1a1aa'};
  --ag-text-muted: ${theme === 'light' ? '#64748b' : '#8e8e98'};
  --ag-border-card: ${theme === 'light' ? 'rgba(15,23,42,0.14)' : 'rgba(161,161,170,0.22)'};
  --ag-effective-accent: ${theme === 'light' ? '#7c3aed' : '#a78bfa'};
  --ag-text-success: ${theme === 'light' ? '#15803d' : '#4ade80'};
  --ag-text-danger: ${theme === 'light' ? '#dc2626' : '#f87171'};
  --ag-ring-warn: ${theme === 'light' ? '#b45309' : '#fbbf24'};
}
html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; }
</style></head>
<body data-active-worktree="/repo/main-wt">
  <div id="topbar-slot"></div>
</body></html>`);

          await page.evaluate(async (code) => {
            const mod = { exports: {} };
            const fn = new Function('module', 'exports', code);
            fn(mod, mod.exports);

            const now = Date.now();
            const records = new Map();
            const evHandlers = new Map();
            const commands = new Map();
            let viewerAvailable = true;
            let viewerOpenedWith = null;
            let topbarCalls = 0;
            let syncCalls = 0;

            const ctx = {
              settings: { get: () => ({ enabled: true, backgroundToastEnabled: true, autoCollapseOnResolve: true }), onChange: () => () => {} },
              topbar: {
                registerUnit: () => {
                  topbarCalls += 1;
                  return () => {};
                },
                updateUnit: () => {
                  topbarCalls += 1;
                }
              },
              commands: {
                register: (id, handler) => {
                  commands.set(id, handler);
                  return () => commands.delete(id);
                }
              },
              events: {
                on: async (topic, handler) => {
                  evHandlers.set(topic, handler);
                  return () => evHandlers.delete(topic);
                }
              },
              state: { subscribe: async () => () => {} },
              services: {
                has: async (name) => name === 'viewer' && viewerAvailable,
                call: async (name, method, args) => {
                  if (name === 'viewer' && method === 'openDiffDrawer') {
                    viewerOpenedWith = args[0];
                    return { ok: true };
                  }
                }
              },
              bridge: {
                post: async (route, body) => {
                  if (route === '/approvals/sync') {
                    syncCalls += 1;
                    return { ok: true, seq: 1, pendingCount: 0, records: Array.from(records.values()), events: [] };
                  }
                  if (route === '/approvals/resolve') {
                    const rec = records.get(body.approvalId);
                    if (!rec || rec.status !== 'pending') {
                      return { ok: false, errorCode: 'APPROVAL_ALREADY_RESOLVED', currentRecord: rec };
                    }
                    const updated = { ...rec, status: body.input.decision, resolution: { decision: body.input.decision, channel: 'desktop', actor: 'desktop' } };
                    records.set(body.approvalId, updated);
                    return { ok: true, record: updated };
                  }
                  if (route === '/git/changes') {
                    return { ok: true, files: [{ status: 'M', relPath: 'src/app.js', additions: 12, deletions: 3 }] };
                  }
                  if (route === '/git/recovery-points') {
                    return { ok: true, repoRoot: '/repo/main-wt', recoveryPoints: [{ id: 'rec_1', kind: 'push', summary: 'Push origin/feat-a' }] };
                  }
                  if (route === '/git/restore-recovery-point') {
                    return { ok: false, errorCode: 'GIT_RECOVERY_CONFLICT', message: 'Remote branch moved' };
                  }
                  return { ok: true };
                }
              }
            };

            window.__testHarness = {
              records,
              emitRequested: (rec) => {
                records.set(rec.approvalId, rec);
                evHandlers.get('host:approval-requested@1')(rec);
              },
              emitResolved: (rec) => {
                records.set(rec.approvalId, rec);
                evHandlers.get('host:approval-resolved@1')(rec);
              },
              setViewerAvailable: (v) => { viewerAvailable = v; },
              getViewerOpenedWith: () => viewerOpenedWith,
              getTopbarCalls: () => topbarCalls,
              getSyncCalls: () => syncCalls,
              runCommand: (id) => commands.get(id)?.(),
              now
            };

            await mod.exports.mount(ctx);
          }, bundledCode);

          // 1. Emit normal high-risk github.mergePull (all green CI -> normal high-risk!) + extreme git.push (force)
          await page.evaluate(() => {
            const now = window.__testHarness.now;
            window.__testHarness.emitRequested({
              approvalId: 'apr_pr_green',
              actionType: 'github.mergePull',
              riskLevel: 'critical',
              title: 'Merge PR #88 feat(ui)',
              requesterPluginId: 'agy-daddy.viewer',
              worktreePath: '/repo/main-wt',
              status: 'pending',
              createdAt: new Date(now - 10000).toISOString(),
              expiresAt: new Date(now + 240000).toISOString(),
              payload: {
                repoRoot: '/repo/main-wt',
                number: 88,
                title: 'feat(ui): polish',
                headBranch: 'feat/ui',
                baseBranch: 'main',
                mergeMethod: 'squash',
                deleteBranch: true,
                ciState: { overallState: 'success', passed: 4, failed: 0, pending: 0 }
              }
            });
            window.__testHarness.emitRequested({
              approvalId: 'apr_force_push',
              actionType: 'git.push',
              riskLevel: 'critical',
              title: 'Force push main',
              requesterPluginId: 'agy-daddy.cli',
              worktreePath: '/repo/main-wt',
              status: 'pending',
              createdAt: new Date(now - 5000).toISOString(),
              expiresAt: new Date(now + 240000).toISOString(),
              payload: {
                repoRoot: '/repo/main-wt',
                remote: 'origin',
                branch: 'main',
                force: true,
                branchOid: 'abcdef1234567',
                remoteOid: '1234567abcdef'
              }
            });
          });

          // Verify single modal, queue position 1 / 2, no topbar unit registered, and geometry invariants
          const modalMetrics = await page.evaluate(() => {
            const hosts = document.querySelectorAll('#agy-approvals-modal-host');
            const root = hosts[0].shadowRoot;
            const dialog = root.querySelector('.agy-a-dialog');
            const rect = dialog.getBoundingClientRect();
            const closeRect = root.querySelector('[data-testid="approval-close-btn"]').getBoundingClientRect();
            const approveRect = root.querySelector('[data-testid="approval-approve-btn"]').getBoundingClientRect();
            const rejectRect = root.querySelector('[data-testid="approval-reject-btn"]').getBoundingClientRect();
            const bodyEl = root.querySelector('.agy-a-modal-body');
            return {
              modalCount: hosts.length,
              queuePos: root.querySelector('[data-testid="approval-queue-pos"]').textContent,
              topbarCalls: window.__testHarness.getTopbarCalls(),
              hasTopbarBtn: Boolean(document.getElementById('topbar-approvals-btn')),
              top: rect.top,
              bottom: rect.bottom,
              vpHeight: window.innerHeight,
              closeInView: closeRect.top >= 0 && closeRect.bottom <= window.innerHeight,
              approveInView: approveRect.top >= 0 && approveRect.bottom <= window.innerHeight,
              rejectInView: rejectRect.top >= 0 && rejectRect.bottom <= window.innerHeight,
              focusedTestId: root.activeElement?.getAttribute?.('data-testid') || '',
              approveDisabled: root.querySelector('[data-testid="approval-approve-btn"]').disabled,
              outerScrollable: dialog.scrollHeight > dialog.clientHeight + 1,
              bodyExists: Boolean(bodyEl)
            };
          });

          assert.equal(modalMetrics.modalCount, 1);
          assert.equal(modalMetrics.queuePos, '2 / 2');
          assert.equal(modalMetrics.topbarCalls, 0);
          assert.equal(modalMetrics.hasTopbarBtn, false);
          assert.ok(modalMetrics.top >= 0, `modal top ${modalMetrics.top} < 0`);
          assert.ok(modalMetrics.bottom <= modalMetrics.vpHeight, `modal bottom ${modalMetrics.bottom} > ${modalMetrics.vpHeight}`);
          assert.equal(modalMetrics.closeInView, true);
          assert.equal(modalMetrics.approveInView, true);
          assert.equal(modalMetrics.rejectInView, true);
          assert.equal(modalMetrics.focusedTestId, 'approval-reject-btn');
          assert.equal(modalMetrics.approveDisabled, false);
          assert.equal(modalMetrics.outerScrollable, false);

          // 2. Navigate to 1 / 2 (extreme force push sorted first) -> verify checkbox gate
          await page.evaluate(() => {
            const root = document.querySelector('#agy-approvals-modal-host').shadowRoot;
            root.querySelector('[data-testid="approval-prev-btn"]').click();
          });
          const extremeCheck = await page.evaluate(() => {
            const root = document.querySelector('#agy-approvals-modal-host').shadowRoot;
            const approveBtn = root.querySelector('[data-testid="approval-approve-btn"]');
            const cb = root.querySelector('[data-testid="approval-extreme-checkbox"]');
            const beforeDisabled = approveBtn.disabled;
            cb.click();
            const afterBtn = root.querySelector('[data-testid="approval-approve-btn"]');
            return {
              queuePos: root.querySelector('[data-testid="approval-queue-pos"]').textContent,
              beforeDisabled,
              afterDisabled: afterBtn.disabled,
              dangerAttr: afterBtn.getAttribute('data-danger')
            };
          });
          assert.equal(extremeCheck.queuePos, '1 / 2');
          assert.equal(extremeCheck.beforeDisabled, true);
          assert.equal(extremeCheck.afterDisabled, false);
          assert.equal(extremeCheck.dangerAttr, 'true');

          // 3. Click View Full Diff -> collapses into minibar
          await page.evaluate(() => {
            const root = document.querySelector('#agy-approvals-modal-host').shadowRoot;
            root.querySelector('[data-testid="approval-diff-btn"]').click();
          });
          await page.waitForTimeout(30);
          const minibarState = await page.evaluate(() => ({
            hasModal: Boolean(document.querySelector('#agy-approvals-modal-host')),
            hasMinibar: Boolean(document.querySelector('#agy-approvals-minibar-host')),
            viewerOpenedWith: window.__testHarness.getViewerOpenedWith()
          }));
          assert.equal(minibarState.hasModal, false);
          assert.equal(minibarState.hasMinibar, true);
          assert.equal(minibarState.viewerOpenedWith.rootHint, '/repo/main-wt');

          // Expand minibar, then test fallback inline diff when viewer unavailable
          await page.evaluate(() => {
            window.__testHarness.setViewerAvailable(false);
            const root = document.querySelector('#agy-approvals-minibar-host').shadowRoot;
            root.querySelector('[data-testid="minibar-expand-btn"]').click();
          });
          await page.evaluate(() => {
            const root = document.querySelector('#agy-approvals-modal-host').shadowRoot;
            root.querySelector('[data-testid="approval-diff-btn"]').click();
          });
          await page.waitForTimeout(30);
          const inlineDiffText = await page.evaluate(() => {
            const root = document.querySelector('#agy-approvals-modal-host').shadowRoot;
            return root.querySelector('[data-testid="approval-inline-diff"]')?.textContent || '';
          });
          assert.match(inlineDiffText, /src\/app\.js/);

          // 4. Cross-device resolution banner (1.5s)
          await page.evaluate(() => {
            window.__testHarness.emitResolved({
              approvalId: 'apr_force_push',
              actionType: 'git.push',
              worktreePath: '/repo/main-wt',
              status: 'approved',
              title: 'Force push main',
              resolution: { decision: 'approved', channel: 'telegram', actor: 'hubert' }
            });
          });
          const bannerText = await page.evaluate(() => {
            const root = document.querySelector('#agy-approvals-modal-host').shadowRoot;
            return root.querySelector('[data-testid="approval-resolved-banner"]')?.textContent || '';
          });
          assert.match(bannerText, /Telegram/);

          // 5. Open Drawer via command -> verify no-drag, no DOM rebuild during idle sync, Escape/Close/Refresh buttons
          await page.evaluate(() => {
            window.__testHarness.runCommand('approvals.openCenter');
          });
          await page.waitForTimeout(50);
          const syncBefore = await page.evaluate(() => {
            const host = document.querySelector('#agy-approvals-drawer-host');
            const root = host.shadowRoot;
            const head = root.querySelector('.agy-a-drawer-head');
            const closeBtn = root.querySelector('[data-testid="drawer-close-btn"]');
            closeBtn.__stableMarker = 'kept';
            return {
              syncCalls: window.__testHarness.getSyncCalls(),
              hostAppRegion: getComputedStyle(host).webkitAppRegion,
              headAppRegion: getComputedStyle(head).webkitAppRegion,
              closeAppRegion: getComputedStyle(closeBtn).webkitAppRegion
            };
          });
          assert.equal(syncBefore.hostAppRegion, 'no-drag');
          assert.equal(syncBefore.headAppRegion, 'no-drag');
          assert.equal(syncBefore.closeAppRegion, 'no-drag');

          // Wait for background syncFromNode() poll with unchanged data (first timer after mount is 4000ms)
          if (vp.width === 1280 && theme === 'light') {
            await page.waitForFunction(
              (prev) => window.__testHarness.getSyncCalls() > prev,
              syncBefore.syncCalls,
              { timeout: 5500 }
            );
          }
          const syncAfter = await page.evaluate(() => {
            const root = document.querySelector('#agy-approvals-drawer-host').shadowRoot;
            const closeBtn = root.querySelector('[data-testid="drawer-close-btn"]');
            return {
              syncCalls: window.__testHarness.getSyncCalls(),
              marker: closeBtn.__stableMarker || null
            };
          });
          if (vp.width === 1280 && theme === 'light') {
            assert.ok(syncAfter.syncCalls > syncBefore.syncCalls, 'background sync should have polled');
          }
          assert.equal(syncAfter.marker, 'kept', 'idle sync must not destroy/rebuild drawer DOM');

          // Click Refresh button -> stays open and functional
          await page.evaluate(() => {
            const root = document.querySelector('#agy-approvals-drawer-host').shadowRoot;
            root.querySelector('[data-testid="drawer-refresh-btn"]').click();
          });
          await page.waitForTimeout(40);
          assert.equal(await page.evaluate(() => Boolean(document.querySelector('#agy-approvals-drawer-host'))), true);

          // Switch to History Tab -> RecoveryPoint restore conflict
          await page.evaluate(() => {
            const root = document.querySelector('#agy-approvals-drawer-host').shadowRoot;
            root.querySelector('[data-testid="drawer-tab-history"]').click();
          });
          await page.waitForTimeout(40);
          await page.evaluate(() => {
            const root = document.querySelector('#agy-approvals-drawer-host').shadowRoot;
            root.querySelector('[data-testid="recovery-restore-rec_1"]').click();
          });
          await page.evaluate(() => {
            const root = document.querySelector('#agy-approvals-drawer-host').shadowRoot;
            root.querySelector('[data-testid="recovery-confirm-rec_1"]').click();
          });
          await page.waitForTimeout(40);
          const conflictText = await page.evaluate(() => {
            const root = document.querySelector('#agy-approvals-drawer-host').shadowRoot;
            return root.querySelector('[data-testid="recovery-feedback"]')?.textContent || '';
          });
          assert.match(conflictText, /Remote branch moved/);

          // Click Close button -> closes drawer
          await page.evaluate(() => {
            const root = document.querySelector('#agy-approvals-drawer-host').shadowRoot;
            root.querySelector('[data-testid="drawer-close-btn"]').click();
          });
          assert.equal(await page.evaluate(() => Boolean(document.querySelector('#agy-approvals-drawer-host'))), false);

          // Re-open and press Escape -> closes drawer
          await page.evaluate(() => {
            window.__testHarness.runCommand('approvals.openCenter');
          });
          await page.waitForTimeout(30);
          assert.equal(await page.evaluate(() => Boolean(document.querySelector('#agy-approvals-drawer-host'))), true);
          await page.keyboard.press('Escape');
          assert.equal(await page.evaluate(() => Boolean(document.querySelector('#agy-approvals-drawer-host'))), false);
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
});
