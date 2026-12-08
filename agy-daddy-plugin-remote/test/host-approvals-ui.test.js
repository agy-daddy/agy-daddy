'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { ApprovalQueue } = require('../../agy-daddy-host/src/core/approval-queue');
const { MobileRemoteServer } = require('../src/pwa-server');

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

function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pin, Buffer.from(salt, 'hex'), 32).toString('hex');
  return { salt, hash };
}

test('Mobile PWA 390x844 Host Approval flow satisfies geometry invariants across dark and light themes', async (t) => {
  const pw = loadPlaywright();
  if (!pw) {
    t.skip('Playwright not installed in environment');
    return;
  }

  const distWebDir = path.resolve(__dirname, '..', 'dist', 'web');
  if (!fs.existsSync(path.join(distWebDir, 'index.html'))) {
    t.skip('dist/web/index.html not built');
    return;
  }

  const screenshotDir = process.env.AGY_REMOTE_SCREENSHOT_DIR
    ? path.resolve(process.env.AGY_REMOTE_SCREENSHOT_DIR)
    : '';
  if (screenshotDir) {
    fs.mkdirSync(screenshotDir, { recursive: true });
  }

  const queue = new ApprovalQueue();
  const pinData = hashPin('246810');
  const pairingToken = 'pw-test-token-1234567890';
  let simulateCloudflare = true;

  const server = new MobileRemoteServer({
    host: '127.0.0.1',
    port: 0,
    staticDir: distWebDir,
    getToken: () => pairingToken,
    getConfirmSecret: () => 'pw-confirm-secret-123456',
    getPermissionLevel: () => 'L2',
    getChannels: () => ({ loopback: true, lan: true, tailscale: true, bonjour: true, cloudflare: true }),
    getPinConfig: () => ({
      enabled: true,
      pinSalt: pinData.salt,
      pinHash: pinData.hash,
      pinEpoch: 1
    }),
    getSnapshot: async () => ({
      ok: true,
      panels: {},
      sessions: [
        {
          cascadeId: 'cas_pw_1',
          title: 'Deploy & Push Review',
          status: 'IDLE',
          lastModifiedTime: new Date().toISOString()
        }
      ]
    }),
    v1Handlers: {
      getBootstrap: async () => ({
        ok: true,
        channel: simulateCloudflare ? 'cloudflare' : 'loopback',
        permissionLevel: 'L2',
        writeEnabled: true,
        models: [{ id: 'gpt-5', label: 'GPT-5', isDefault: true }],
        modelGroups: [],
        workspaces: [{ path: '/tmp/agy-daddy', name: 'agy-daddy' }],
        groups: [],
        projects: [],
        pins: { sessions: [], projects: [], groups: [] },
        sessions: [
          {
            cascadeId: 'cas_pw_1',
            title: 'Deploy & Push Review',
            status: 'IDLE',
            lastModifiedTime: new Date().toISOString()
          }
        ]
      }),
      listSessions: async () => ({
        ok: true,
        sessions: [
          {
            cascadeId: 'cas_pw_1',
            title: 'Deploy & Push Review',
            status: 'IDLE',
            lastModifiedTime: new Date().toISOString()
          }
        ]
      }),
      getSessionDetail: async () => ({
        ok: true,
        session: { cascadeId: 'cas_pw_1', title: 'Deploy & Push Review', status: 'IDLE' },
        events: []
      })
    },
    mobileWorkspace: {
      listRoots: () => ({ ok: true, roots: [{ path: '/tmp/agy-daddy', name: 'agy-daddy' }] }),
      getGitDiff: async () => ({
        ok: true,
        isGitRepo: true,
        branch: 'main',
        diffText: [
          'diff --git a/src/pwa-server.js b/src/pwa-server.js',
          'index 1111111..2222222 100644',
          '--- a/src/pwa-server.js',
          '+++ b/src/pwa-server.js',
          '@@ -1800,3 +1800,6 @@',
          '   const policy = this._buildApprovalPolicy(channel, permissionLevel);',
          '+  if (channel === "cloudflare" && !pinCfg.enabled) {',
          '+    return sendJson(res, 403, { ok: false, error: "CLOUDFLARE_PIN_REQUIRED" });',
          '+  }',
          '-  // old unguarded path'
        ].join('\n')
      })
    },
    approvalsService: {
      list: (f) => queue.list(f),
      get: (id) => queue.get(id),
      resolve: (id, input) => queue.resolve(id, input)
    },
    getWorktreeSessions: () => ({
      sessions: [{ worktreePath: '/tmp/agy-daddy', projectName: 'agy-daddy', branch: 'main' }]
    })
  });

  await server.start();
  const baseUrl = server.getLocalUrl();

  const apr1 = queue.request({
    actionType: 'git.push',
    riskLevel: 'high',
    title: 'Force push origin/main (release hotfix)',
    summary: 'git push --force origin main',
    worktreePath: '/tmp/agy-daddy',
    payload: { remote: 'origin', branch: 'main', force: true, isProtected: true }
  });
  const apr2 = queue.request({
    actionType: 'github.mergePull',
    riskLevel: 'high',
    title: 'Merge PR #133 into main',
    worktreePath: '/tmp/agy-daddy',
    payload: { pullNumber: 133, prTitle: 'Host ApprovalQueue', baseBranch: 'main', mergeMethod: 'squash', ciState: { overallState: 'pending' } }
  });

  const sess = server.issueDeviceSession({ deviceHint: 'pw-iphone', channel: 'loopback' });
  const pinVerifyRes = await fetch(`${baseUrl}/api/v1/auth/verify-pin`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${sess.token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ pin: '246810' })
  });
  const pinVerifyJson = await pinVerifyRes.json();
  const pinSession = pinVerifyJson.pinSessionToken;

  let browser;
  try {
    browser = await pw.chromium.launch({ headless: true });
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      extraHTTPHeaders: {
        ...(simulateCloudflare ? { 'cf-ray': 'pw-ray-1', 'cf-connecting-ip': '203.0.113.44' } : {}),
        'x-agy-pin-session': pinSession
      }
    });
    const page = await context.newPage();
    page.on('pageerror', (err) => console.error('PAGEERROR:', err));

    await page.addInitScript(() => {
      window.localStorage.setItem('agy_remote_appearance', 'dark');
    });

    // Intercept fetch to attach x-agy-pin-session header if needed
    await page.route('**/api/**', async (route) => {
      const req = route.request();
      const headers = {
        ...req.headers(),
        'x-agy-pin-session': pinSession,
        ...(simulateCloudflare ? { 'cf-ray': 'pw-ray-1', 'cf-connecting-ip': '203.0.113.44' } : {})
      };
      await route.continue({ headers });
    });

    await page.goto(`${baseUrl}/?t=${encodeURIComponent(sess.token)}&enter=1`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="pin-input"]', { timeout: 6000 });
    await page.fill('[data-testid="pin-input"]', '246810');
    await page.click('[data-testid="pin-submit-btn"]');
    await page.waitForSelector('[data-testid="host-approval-floating-card"]', { timeout: 10000 });

    const assertNoOverflow = async () => {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      assert.equal(overflow, false, 'Expected zero horizontal overflow at 390x844');
    };

    // State 1: Floating bar (Dark + Light)
    await assertNoOverflow();
    const reviewBox = await page.locator('[data-testid="host-approval-review-btn"]').boundingBox();
    assert.ok(reviewBox && reviewBox.width >= 44 && reviewBox.height >= 44, 'Review button must be >= 44x44px');
    const quickAllowCount = await page.locator('[data-testid="pending-quick-allow"]').count();
    assert.equal(quickAllowCount, 0, 'Compact bar must not expose quick-approve button');
    if (screenshotDir) {
      await page.screenshot({ path: path.join(screenshotDir, 'state1-floating-bar-dark.png') });
      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
      await page.screenshot({ path: path.join(screenshotDir, 'state1-floating-bar-light.png') });
      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    }

    // State 2: BottomSheet first screen (Dark + Light)
    await page.click('[data-testid="host-approval-review-btn"]');
    await page.waitForSelector('[data-testid="host-approval-sheet"]', { timeout: 5000 });
    await assertNoOverflow();
    const sheetBox = await page.locator('[data-testid="host-approval-sheet"]').boundingBox();
    assert.ok(sheetBox && sheetBox.y >= 0 && sheetBox.y + sheetBox.height <= 844, 'BottomSheet must stay within 390x844');
    const approveBox = await page.locator('[data-testid="host-approval-approve-btn"]').boundingBox();
    const rejectBox = await page.locator('[data-testid="host-approval-reject-btn"]').boundingBox();
    assert.ok(approveBox && approveBox.height >= 44 && approveBox.width >= 44);
    assert.ok(rejectBox && rejectBox.height >= 44 && rejectBox.width >= 44);
    if (screenshotDir) {
      await page.screenshot({ path: path.join(screenshotDir, 'state2-sheet-first-screen-dark.png') });
      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
      await page.screenshot({ path: path.join(screenshotDir, 'state2-sheet-first-screen-light.png') });
      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    }

    // State 3: Compact Diff expanded
    await page.click('[data-testid="host-approval-diff-toggle"]');
    await page.waitForSelector('[data-testid="host-approval-diff-section"]', { timeout: 5000 });
    await page.waitForTimeout(150);
    await assertNoOverflow();
    if (screenshotDir) {
      await page.screenshot({ path: path.join(screenshotDir, 'state3-compact-diff-dark.png') });
    }

    // State 4: Secondary confirm modal (Critical warning + Cloudflare Step-up PIN)
    await page.click('[data-testid="host-approval-approve-btn"]');
    await page.waitForSelector('[data-testid="host-approval-confirm-modal"]', { timeout: 5000 });
    await page.waitForSelector('[data-testid="host-approval-critical-warning"]', { timeout: 5000 });
    await page.waitForSelector('[data-testid="host-approval-pin-input"]', { timeout: 5000 });
    await assertNoOverflow();
    if (screenshotDir) {
      await page.screenshot({ path: path.join(screenshotDir, 'state4-confirm-modal-critical-pin-dark.png') });
      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
      await page.screenshot({ path: path.join(screenshotDir, 'state4-confirm-modal-critical-pin-light.png') });
      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    }

    // Close modal, then simulate desktop resolving apr1 before mobile clicks Approve -> State 5
    await page.click('[data-testid="host-approval-confirm-cancel"]');
    await page.waitForSelector('[data-testid="host-approval-confirm-modal"]', { state: 'detached', timeout: 5000 });
    queue.resolve(apr1.approvalId, { decision: 'approved', actor: 'desktop', channel: 'desktop' });
    await page.click('[data-testid="host-approval-approve-btn"]');
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="host-approval-confirm-modal"]'),
      { timeout: 5000 }
    );
    await page.waitForTimeout(200);
    const modalCount = await page.locator('[data-testid="host-approval-confirm-modal"]').count();
    assert.equal(modalCount, 0, 'Pre-flight must abort confirm modal when already resolved by desktop');
    if (screenshotDir) {
      await page.screenshot({ path: path.join(screenshotDir, 'state5-resolved-toast-dark.png') });
    }

    void apr2;
  } finally {
    if (browser) await browser.close();
    await server.stop();
    queue.dispose();
  }
});
