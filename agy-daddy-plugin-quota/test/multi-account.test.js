'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  ANTIGRAVITY_SUBCOMMAND_USAGE_ARGS,
  ANTIGRAVITY_USAGE_ARGS,
  validateProfileHomePath,
  discoverAgyProfiles,
  fetchAgyUsage,
  clearCliCaches
} = require('../src/cli-usage-source');
const {
  VAULT_STATE_KEY,
  hasSnapshotResetPassed,
  runWithConcurrency
} = require('../src/multi-account');
const { activate, deactivate } = require('../src/node');
const { mount, dispose, formatRelativeUpdatedTime } = require('../src/renderer');

function makeCliJson({ gemini5h = 0.85, geminiWeekly = 0.7, claude5h = 0.9, resetTime = '2026-12-20T00:00:00Z' } = {}) {
  return JSON.stringify({
    status: 'SUCCESS',
    num_turns: 0,
    conversation_id: '',
    command: {
      name: 'usage',
      data: {
        description: 'Quota summary',
        groups: [
          {
            id: 'gemini_main',
            name: 'Gemini',
            buckets: [
              { id: 'gemini-5h', name: 'Gemini 5h', window: '5h', remaining_fraction: gemini5h, reset_time: resetTime },
              { id: 'gemini-weekly', name: 'Gemini Weekly', window: 'weekly', remaining_fraction: geminiWeekly, reset_time: resetTime }
            ]
          },
          {
            id: '3p_pool',
            name: 'Claude / 3P',
            buckets: [
              { id: '3p-5h', name: 'Claude 5h', window: '5h', remaining_fraction: claude5h, reset_time: resetTime }
            ]
          }
        ]
      }
    }
  });
}

function createFakeHost({
  vaultState = null,
  rpcSnapshot = null,
  locale = 'zh-CN',
  settings = {}
} = {}) {
  const states = new Map();
  if (vaultState) states.set(VAULT_STATE_KEY, { value: vaultState });
  states.set('state:host.locale@1', { value: { locale } });

  const stateListeners = new Map();
  const storageMap = new Map();
  const routes = new Map();
  const services = new Map();

  return {
    states,
    storageMap,
    routes,
    services,
    host: {
      state: {
        get: (key) => states.get(key) || null,
        set: (key, value) => {
          states.set(key, { value });
          const subs = stateListeners.get(key) || [];
          for (const fn of subs) fn({ value });
        },
        subscribe: (key, fn) => {
          if (!stateListeners.has(key)) stateListeners.set(key, []);
          stateListeners.get(key).push(fn);
          return () => {
            const list = stateListeners.get(key) || [];
            const idx = list.indexOf(fn);
            if (idx >= 0) list.splice(idx, 1);
          };
        }
      },
      storage: {
        readJson: async (file, fallback) => (storageMap.has(file) ? storageMap.get(file) : fallback),
        writeJson: (file, data) => { storageMap.set(file, JSON.parse(JSON.stringify(data))); },
        writeJsonAsync: async (file, data) => { storageMap.set(file, JSON.parse(JSON.stringify(data))); }
      },
      settings: {
        get: () => settings,
        onChange: () => () => {}
      },
      rpc: {
        call: async (method) => {
          if (method === 'RetrieveUserQuotaSummary') {
            return rpcSnapshot || {
              groups: [
                {
                  groupId: 'shared_gemini_main',
                  displayName: 'Gemini',
                  buckets: [
                    { id: 'g5h', windowMinutes: 300, remainingFraction: 0.9, resetTime: '2026-12-20T00:00:00Z' }
                  ]
                }
              ]
            };
          }
          return null;
        }
      },
      services: {
        provide: (name, impl) => {
          services.set(name, impl);
          return () => services.delete(name);
        },
        call: async () => ({ ok: false })
      },
      bridge: {
        registerRoute: async (routePath, handler) => {
          routes.set(routePath, handler);
          return () => routes.delete(routePath);
        }
      }
    }
  };
}

test('cli-usage-source prefers agy usage --json, falls back to legacy -p /usage, isolates HOME, and blocks invalid paths', async () => {
  clearCliCaches();

  // 1. Path validation rejects traversal and control chars (POSIX & Windows)
  assert.equal(validateProfileHomePath('../etc', { platform: 'linux' }).ok, false);
  assert.equal(validateProfileHomePath('/tmp/prof/../other', { platform: 'linux' }).ok, false);
  assert.equal(validateProfileHomePath('/tmp/bad\x00dir', { platform: 'linux' }).ok, false);
  assert.equal(validateProfileHomePath('relative/dir', { platform: 'linux' }).ok, false);
  assert.equal(validateProfileHomePath('/tmp/valid-profile', { platform: 'linux' }).ok, true);
  assert.equal(validateProfileHomePath('C:\\Users\\demo\\..\\secret', { platform: 'win32' }).ok, false);
  const winValid = validateProfileHomePath('C:\\Users\\demo\\.agy-profiles\\work', { platform: 'win32' });
  assert.equal(winValid.ok, true);
  assert.equal(winValid.path, 'C:\\Users\\demo\\.agy-profiles\\work');

  const invalidRes = await fetchAgyUsage({ profileHome: '/tmp/../escape', platform: 'linux' });
  assert.equal(invalidRes.ok, false);
  assert.equal(invalidRes.failureKind, 'invalid-profile-path');

  // 2. Prefers `agy usage --json` with isolated HOME while preserving PATH/proxy (POSIX)
  const seenInvocations = [];
  const resSub = await fetchAgyUsage({
    program: '/usr/local/bin/agy',
    profileHome: '/tmp/agy-prof-work',
    platform: 'linux',
    env: { HOME: '/Users/realuser', PATH: '/usr/bin:/bin', HTTPS_PROXY: 'http://127.0.0.1:7890' },
    statFn: async () => ({ isFile: () => true, dev: 1, ino: 1, size: 100, mtimeMs: 1 }),
    runCommand: async ({ args, env }) => {
      if (args[0] === '--version') return { code: 0, stdout: '1.5.31\n', stderr: '', timedOut: false };
      seenInvocations.push({ args, home: env.HOME, proxy: env.HTTPS_PROXY });
      return { code: 0, stdout: makeCliJson({ gemini5h: 0.72 }), stderr: '', timedOut: false };
    }
  });
  assert.equal(resSub.ok, true);
  assert.equal(seenInvocations.length, 1);
  assert.deepEqual(seenInvocations[0].args, [...ANTIGRAVITY_SUBCOMMAND_USAGE_ARGS]);
  assert.equal(seenInvocations[0].home, '/tmp/agy-prof-work');
  assert.equal(seenInvocations[0].proxy, 'http://127.0.0.1:7890');

  // 2b. Windows isolated profile injects both HOME and USERPROFILE
  const winInvocations = [];
  const resWin = await fetchAgyUsage({
    program: 'C:\\agy\\agy.exe',
    profileHome: 'C:\\Users\\demo\\.agy-profiles\\work',
    platform: 'win32',
    env: { USERPROFILE: 'C:\\Users\\realuser', Path: 'C:\\Windows\\System32' },
    statFn: async () => ({ isFile: () => true, dev: 1, ino: 10, size: 100, mtimeMs: 1 }),
    runCommand: async ({ args, env }) => {
      if (args[0] === '--version') return { code: 0, stdout: '1.5.31\n', stderr: '', timedOut: false };
      winInvocations.push({ args, home: env.HOME, userProfile: env.USERPROFILE });
      return { code: 0, stdout: makeCliJson({ gemini5h: 0.66 }), stderr: '', timedOut: false };
    }
  });
  assert.equal(resWin.ok, true);
  assert.equal(winInvocations.length, 1);
  assert.equal(winInvocations[0].home, 'C:\\Users\\demo\\.agy-profiles\\work');
  assert.equal(winInvocations[0].userProfile, 'C:\\Users\\demo\\.agy-profiles\\work');

  // 3. Falls back to legacy `-p /usage --output-format json` when `usage` subcommand is unsupported
  const fallbackArgs = [];
  const resFallback = await fetchAgyUsage({
    program: '/usr/local/bin/agy',
    profileHome: '/tmp/agy-prof-legacy',
    platform: 'linux',
    statFn: async () => ({ isFile: () => true, dev: 1, ino: 2, size: 100, mtimeMs: 1 }),
    runCommand: async ({ args }) => {
      if (args[0] === '--version') return { code: 0, stdout: '1.2.0\n', stderr: '', timedOut: false };
      fallbackArgs.push(args);
      if (args[0] === 'usage') {
        return { code: 1, stdout: '', stderr: 'Error: unknown command "usage" for "agy"', timedOut: false };
      }
      return { code: 0, stdout: makeCliJson({ gemini5h: 0.55 }), stderr: '', timedOut: false };
    }
  });
  assert.equal(resFallback.ok, true);
  assert.equal(fallbackArgs.length, 2);
  assert.deepEqual(fallbackArgs[0], [...ANTIGRAVITY_SUBCOMMAND_USAGE_ARGS]);
  assert.deepEqual(fallbackArgs[1], [...ANTIGRAVITY_USAGE_ARGS]);
});

test('discoverAgyProfiles detects credential file existence without reading token contents', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agyd-prof-test-'));
  try {
    const p1 = path.join(tmpRoot, 'work@example.com');
    const p2 = path.join(tmpRoot, 'empty-prof');
    fs.mkdirSync(path.join(p1, '.gemini', 'antigravity-cli'), { recursive: true });
    fs.writeFileSync(path.join(p1, '.gemini', 'antigravity-cli', 'antigravity-oauth-token'), 'ya29.secret-token-never-read');
    fs.mkdirSync(p2, { recursive: true });

    const profiles = await discoverAgyProfiles([tmpRoot]);
    assert.equal(profiles.length, 2);
    const work = profiles.find((p) => p.name === 'work@example.com');
    const empty = profiles.find((p) => p.name === 'empty-prof');
    assert.equal(work.hasCredentials, true);
    assert.equal(work.inferredEmail, 'work@example.com');
    assert.equal(empty.hasCredentials, false);
    assert.equal(empty.inferredEmail, null);
    assert.equal(JSON.stringify(profiles).includes('ya29.secret-token'), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('multi-account state machine: zero-error degradation, snapshot archiving, resetPassed, CLI profile fetch & isolated 429 backoff', async () => {
  await deactivate();

  // (1) Without community.accounts installed, zero errors and backward-compatible snapshot
  const noAccounts = createFakeHost({ vaultState: null });
  await activate(noAccounts.host, {
    now: () => 1_700_000_000_000,
    discoverProfilesFn: async () => []
  });
  const singleSnap = await noAccounts.services.get('quota').getSnapshot({ force: true, nowMs: 1_700_000_000_000 });
  assert.equal(singleSnap.ok, true);
  assert.equal(Array.isArray(singleSnap.pools), true);
  assert.deepEqual(singleSnap.accounts, []);
  const singleMob = await noAccounts.services.get('quota').getMobileSnapshot({ nowMs: 1_700_000_000_000 });
  assert.equal(singleMob.poolsCount > 0, true);
  await deactivate();

  // (2)-(7) With Vault accounts + isolated CLI profiles + cached/none fallback
  const nowMs = Date.parse('2026-12-15T10:00:00Z');
  const vaultState = {
    accounts: [
      { id: 'acc-1', email: 'active@example.com', label: 'Active Work', tier: 'pro', isActive: true },
      { id: 'acc-2', email: 'cli@example.com', label: 'CLI Live', tier: 'ultra', isActive: false },
      { id: 'acc-3', email: 'cached@example.com', label: 'Cached Old', tier: 'free', isActive: false },
      { id: 'acc-4', email: 'none@example.com', label: 'Never Used', tier: 'free', isActive: false }
    ],
    activeSession: { authenticated: true, email: 'active@example.com', tier: 'pro' }
  };
  const multi = createFakeHost({
    vaultState,
    settings: { quotaUsageEnabled: true, showAllVaultAccounts: true }
  });
  multi.storageMap.set('cli-consent.json', { quotaUsageConsentAt: nowMs - 1000 });
  multi.storageMap.set('account-snapshots.json', {
    snapshots: {
      'cached@example.com': {
        ok: true,
        locale: 'zh-CN',
        updatedAt: nowMs - 3600_000,
        source: 'rpc',
        pools: [
          {
            id: 'shared_gemini_main',
            title: 'Gemini',
            tightestFraction: 0.4,
            fiveHourBucket: { remainingFraction: 0.4, resetTime: '2026-12-15T09:00:00Z' }
          }
        ],
        gemini: { remainingFraction: 0.4, resetTime: '2026-12-15T09:00:00Z' }
      }
    },
    bindings: {}
  });

  let maxConcurrent = 0;
  let curConcurrent = 0;
  await activate(multi.host, {
    now: () => nowMs,
    discoverProfilesFn: async () => [
      { name: 'cli@example.com', path: '/tmp/profiles/cli@example.com', hasCredentials: true, inferredEmail: 'cli@example.com' },
      { name: 'ratelimited-extra', path: '/tmp/profiles/ratelimited-extra', hasCredentials: true, inferredEmail: null }
    ],
    cliUsageFetcher: async ({ profileHome }) => {
      curConcurrent++;
      maxConcurrent = Math.max(maxConcurrent, curConcurrent);
      await new Promise((r) => setTimeout(r, 10));
      curConcurrent--;
      if (String(profileHome || '').includes('ratelimited-extra')) {
        return { ok: false, status: 'error', statusCode: 429, failureKind: 'rate-limited', error: '429 Too Many Requests' };
      }
      return {
        ok: true,
        status: 'ok',
        version: '1.5.31',
        quotaSummaryRes: JSON.parse(makeCliJson({ gemini5h: 0.61 })).command.data
      };
    }
  });

  await multi.services.get('quota').refresh({ nowMs, forceRpc: true });
  const refreshRes = await multi.routes.get('/refresh-accounts')({ nowMs });
  assert.equal(refreshRes.ok, true);
  assert.equal(maxConcurrent <= 2, true);

  const accounts = refreshRes.accounts;
  assert.equal(accounts.length, 5); // 4 Vault + 1 unlinked CLI profile

  const accActive = accounts.find((a) => a.accountId === 'acc-1');
  const accCli = accounts.find((a) => a.accountId === 'acc-2');
  const accCached = accounts.find((a) => a.accountId === 'acc-3');
  const accNone = accounts.find((a) => a.accountId === 'acc-4');
  const accExtra = accounts.find((a) => a.profileName === 'ratelimited-extra');

  assert.equal(accActive.source, 'rpc');
  assert.equal(accActive.isActive, true);
  assert.equal(accActive.backoff, null); // active account unaffected by extra profile 429

  assert.equal(accCli.source, 'cli-profile');
  assert.equal(accCli.backoff, null);

  assert.equal(accCached.source, 'cached');
  assert.equal(accCached.resetPassed, true);
  assert.equal(accCached.stale, true);

  assert.equal(accNone.source, 'none');
  assert.equal(accNone.pools.length, 0);

  assert.equal(accExtra.backoff?.active, true);
  assert.equal(accExtra.backoff?.statusCode, 429);

  // Active snapshot was archived by email
  const savedStore = multi.storageMap.get('account-snapshots.json');
  assert.ok(savedStore.snapshots['active@example.com']);

  // Mobile snapshot includes accounts while keeping top-level fields
  const mob = await multi.services.get('quota').getMobileSnapshot({ nowMs });
  assert.equal(Array.isArray(mob.accounts), true);
  assert.equal(mob.accounts.length, 5);
  assert.ok(mob.gemini);

  // Bind & unbind profile route
  const bindRes = await multi.routes.get('/bind-profile')({ accountId: 'acc-4', profileName: 'cli@example.com', nowMs });
  assert.equal(bindRes.ok, true);
  assert.equal(bindRes.bindings['acc-4'], 'cli@example.com');

  const profList = await multi.routes.get('/profiles')({});
  assert.equal(profList.ok, true);
  assert.equal(profList.profiles.length, 2);

  await deactivate();
});

test('hasSnapshotResetPassed detects past resetTime and runWithConcurrency caps at 2', async () => {
  const now = Date.parse('2026-12-15T12:00:00Z');
  assert.equal(hasSnapshotResetPassed({ gemini: { resetTime: '2026-12-15T11:00:00Z' } }, now), true);
  assert.equal(hasSnapshotResetPassed({ gemini: { resetTime: '2026-12-15T13:00:00Z' } }, now), false);

  let active = 0;
  let peak = 0;
  await runWithConcurrency([1, 2, 3, 4, 5], 5, async (n) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 5));
    active--;
    return n * 2;
  });
  assert.equal(peak <= 2, true);
});

test('renderer displays multi-account switcher when >1 account and switches detail pools on click', async () => {
  dispose();
  const multiSnap = {
    ok: true,
    locale: 'zh-CN',
    updatedAt: Date.now(),
    source: 'rpc',
    pools: [{ id: 'p1', title: 'Gemini', tightestFraction: 0.85, fiveHourBucket: { remainingFraction: 0.85 } }],
    gemini: { remainingFraction: 0.85 },
    claude: { remainingFraction: 0.9 },
    accounts: [
      {
        accountId: 'acc-1',
        email: 'work@example.com',
        label: 'Work',
        isActive: true,
        source: 'rpc',
        tightestFraction: 0.85,
        pools: [{ id: 'p1', title: 'Gemini', tightestFraction: 0.85, fiveHourBucket: { remainingFraction: 0.85 } }]
      },
      {
        accountId: 'acc-2',
        email: 'personal@example.com',
        label: 'Personal',
        isActive: false,
        source: 'cli-profile',
        profileName: 'personal@example.com',
        tightestFraction: 0.42,
        pools: [{ id: 'p2', title: 'Claude', tightestFraction: 0.42, fiveHourBucket: { remainingFraction: 0.42 } }]
      }
    ]
  };

  // Minimal zero-dependency DOM mock for renderer mount
  function makeEl(tag) {
    const el = {
      tagName: String(tag).toUpperCase(),
      className: '',
      textContent: '',
      children: [],
      attributes: {},
      listeners: {},
      style: { setProperty: () => {}, removeProperty: () => {} },
      setAttribute(k, v) { this.attributes[k] = String(v); },
      getAttribute(k) { return this.attributes[k] ?? null; },
      appendChild(c) { this.children.push(c); return c; },
      addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
      removeEventListener() {},
      click() { for (const fn of this.listeners.click || []) fn({ target: this }); },
      querySelector(sel) {
        const m = sel.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
        if (!m) return null;
        const [, attr, val] = m;
        const walk = (node) => {
          if (node.attributes && attr in node.attributes && (val === undefined || node.attributes[attr] === val)) return node;
          for (const ch of node.children || []) { const hit = walk(ch); if (hit) return hit; }
          return null;
        };
        return walk(this);
      },
      collectText() {
        return [this.textContent, ...(this.children || []).map((c) => (typeof c.collectText === 'function' ? c.collectText() : ''))].join(' ');
      }
    };
    return el;
  }
  const doc = {
    hidden: false,
    createElement: (tag) => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
    getElementById: () => null,
    addEventListener: () => {},
    removeEventListener: () => {}
  };
  let popoverEl = null;

  await mount({
    state: {
      get: (k) => (k === 'state:quota.snapshot@1' ? { value: multiSnap } : null),
      subscribe: () => () => {}
    },
    settings: { get: () => ({ showAllVaultAccounts: true }), onChange: () => () => {} },
    bridge: {
      post: async (route) => {
        if (route === '/snapshot') return multiSnap;
        if (route === '/profiles') return { ok: true, profiles: [{ name: 'personal@example.com', hasCredentials: true }] };
        return { ok: true };
      }
    },
    topbar: {
      registerUnit: () => () => {},
      updateUnit: async () => {},
      registerPopover: (opts) => {
        popoverEl = makeEl('div');
        opts.render(popoverEl);
        return { open: () => {}, close: () => {}, dispose: () => {} };
      }
    },
    styles: { inject: () => () => {} },
    schedule: { every: () => () => {} }
  }, { document: doc, window: { addEventListener: () => {}, removeEventListener: () => {} } });

  assert.ok(popoverEl);
  assert.ok(popoverEl.querySelector('[data-quota-multi-accounts="true"]'));
  const personalPill = popoverEl.querySelector('[data-quota-account-id="acc-2"]');
  assert.ok(personalPill);
  personalPill.click();
  assert.equal(popoverEl.collectText().includes('42%'), true);
  dispose();
});

test('inactiveAccountRefreshMode wires on_open (with cooldown), manual, and low_freq background timer', async () => {
  await deactivate();

  // 1. node.js low_freq timer fires periodic refresh, skips fresh profiles on non-force, and stops on settings switch
  let currentNowMs = Date.parse('2026-12-15T10:00:00Z');
  let settingsChangeCb = null;
  let cliFetchCount = 0;
  const vaultState = {
    accounts: [
      { id: 'acc-1', email: 'active@example.com', label: 'Active', tier: 'pro', isActive: true },
      { id: 'acc-2', email: 'cli@example.com', label: 'CLI Live', tier: 'ultra', isActive: false }
    ],
    activeSession: { authenticated: true, email: 'active@example.com', tier: 'pro' }
  };
  const fake = createFakeHost({
    vaultState,
    settings: { quotaUsageEnabled: true, showAllVaultAccounts: true, inactiveAccountRefreshMode: 'low_freq' }
  });
  fake.storageMap.set('cli-consent.json', { quotaUsageConsentAt: currentNowMs - 1000 });
  fake.host.settings.onChange = (cb) => {
    settingsChangeCb = cb;
    return () => { settingsChangeCb = null; };
  };

  await activate(fake.host, {
    now: () => currentNowMs,
    lowFreqRefreshIntervalMs: 25,
    discoverProfilesFn: async () => [
      { name: 'cli@example.com', path: '/tmp/profiles/cli@example.com', hasCredentials: true, inferredEmail: 'cli@example.com' }
    ],
    cliUsageFetcher: async () => {
      cliFetchCount++;
      return {
        ok: true,
        status: 'ok',
        version: '1.5.31',
        quotaSummaryRes: JSON.parse(makeCliJson({ gemini5h: 0.77 })).command.data
      };
    }
  });

  await new Promise((r) => setTimeout(r, 90));
  assert.equal(cliFetchCount, 1, 'low_freq should fetch once while profile stays fresh within INACTIVE_PROFILE_STALE_MS');

  // Advance clock beyond INACTIVE_PROFILE_STALE_MS (10m) so next low_freq tick refreshes again
  currentNowMs += 11 * 60 * 1000;
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(cliFetchCount >= 2, true, 'low_freq should re-fetch once profile snapshot becomes stale');

  // Switching mode to manual stops low_freq timer
  const countBeforeManual = cliFetchCount;
  assert.equal(typeof settingsChangeCb, 'function');
  settingsChangeCb({ quotaUsageEnabled: true, showAllVaultAccounts: true, inactiveAccountRefreshMode: 'manual' });
  currentNowMs += 20 * 60 * 1000;
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(cliFetchCount, countBeforeManual, 'switching to manual must stop low_freq background timer');

  await deactivate();

  // 2. renderer.js on_open triggers /refresh-accounts with cooldown, while manual does not
  dispose();
  let mockNow = Date.parse('2026-12-15T12:00:00Z');
  const refreshCalls = [];
  let toggleFn = null;
  let rendererSettingsCb = null;
  const baseSnap = {
    ok: true,
    locale: 'zh-CN',
    updatedAt: mockNow,
    source: 'rpc',
    pools: [{ id: 'p1', title: 'Gemini', tightestFraction: 0.8, fiveHourBucket: { remainingFraction: 0.8 } }],
    accounts: [
      { accountId: 'acc-1', email: 'work@example.com', label: 'Work', isActive: true, source: 'rpc', tightestFraction: 0.8, pools: [{ id: 'p1', title: 'Gemini', tightestFraction: 0.8, fiveHourBucket: { remainingFraction: 0.8 } }] },
      { accountId: 'acc-2', email: 'cached@example.com', label: 'Cached', isActive: false, source: 'cached', updatedAt: mockNow - 2 * 3600_000, stale: true, resetPassed: true, tightestFraction: 0.35, pools: [{ id: 'p1', title: 'Gemini', tightestFraction: 0.35, fiveHourBucket: { remainingFraction: 0.35 } }] },
      { accountId: 'acc-3', email: 'empty@example.com', label: 'Empty', isActive: false, source: 'none', updatedAt: null, stale: false, resetPassed: false, pools: [] }
    ]
  };

  function makeEl(tag) {
    return {
      tagName: String(tag).toUpperCase(),
      className: '',
      textContent: '',
      children: [],
      attributes: {},
      listeners: {},
      style: { setProperty: () => {}, removeProperty: () => {} },
      setAttribute(k, v) { this.attributes[k] = String(v); },
      getAttribute(k) { return this.attributes[k] ?? null; },
      appendChild(c) { this.children.push(c); return c; },
      addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
      removeEventListener() {},
      click() { for (const fn of this.listeners.click || []) fn({ target: this }); },
      querySelector(sel) {
        const m = sel.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
        if (!m) return null;
        const [, attr, val] = m;
        const walk = (node) => {
          if (node.attributes && attr in node.attributes && (val === undefined || node.attributes[attr] === val)) return node;
          for (const ch of node.children || []) { const hit = walk(ch); if (hit) return hit; }
          return null;
        };
        return walk(this);
      },
      collectText() {
        return [this.textContent, ...(this.children || []).map((c) => (typeof c.collectText === 'function' ? c.collectText() : ''))].join(' ');
      }
    };
  }
  const doc = {
    hidden: false,
    createElement: (tag) => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
    getElementById: () => null,
    addEventListener: () => {},
    removeEventListener: () => {}
  };
  let popoverEl = null;

  await mount({
    state: {
      get: (k) => (k === 'state:quota.snapshot@1' ? { value: baseSnap } : null),
      subscribe: () => () => {}
    },
    settings: {
      get: () => ({ showAllVaultAccounts: true, inactiveAccountRefreshMode: 'on_open' }),
      onChange: (cb) => {
        rendererSettingsCb = cb;
        return () => { rendererSettingsCb = null; };
      }
    },
    bridge: {
      post: async (route, body) => {
        if (route === '/refresh-accounts') {
          refreshCalls.push(body);
          return { ok: true, snapshot: baseSnap, accounts: baseSnap.accounts };
        }
        if (route === '/profiles') {
          return { ok: true, profiles: [] };
        }
        if (route === '/snapshot') return baseSnap;
        return { ok: true };
      }
    },
    topbar: {
      registerUnit: () => () => {},
      updateUnit: async () => {},
      registerPopover: (opts) => {
        popoverEl = makeEl('div');
        toggleFn = opts.onToggle;
        opts.render(popoverEl);
        return { open: () => {}, close: () => {}, dispose: () => {} };
      }
    },
    styles: { inject: () => () => {} },
    schedule: { every: () => () => {} }
  }, {
    now: () => mockNow,
    inactiveOnOpenCooldownMs: 60_000,
    document: doc,
    window: { addEventListener: () => {}, removeEventListener: () => {} }
  });

  // First open triggers on_open refresh
  toggleFn(true);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(refreshCalls.length, 1);
  assert.equal(refreshCalls[0].force, false);
  assert.equal(refreshCalls[0].trigger, 'on_open');

  // Reopen within cooldown does NOT spam /refresh-accounts
  toggleFn(false);
  mockNow += 10_000;
  toggleFn(true);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(refreshCalls.length, 1);

  // Reopen after cooldown DOES refresh again
  toggleFn(false);
  mockNow += 65_000;
  toggleFn(true);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(refreshCalls.length, 2);

  // Switching to manual prevents on_open refresh, while clicking Refresh All forces it
  rendererSettingsCb({ showAllVaultAccounts: true, inactiveAccountRefreshMode: 'manual' });
  toggleFn(false);
  mockNow += 120_000;
  toggleFn(true);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(refreshCalls.length, 2, 'manual mode must not refresh on popover open');

  const refreshAllBtn = popoverEl.querySelector('[data-quota-refresh-accounts="true"]');
  assert.ok(refreshAllBtn);
  refreshAllBtn.click();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(refreshCalls.length, 3);
  assert.equal(refreshCalls[2].force, true);
  assert.equal(refreshCalls[2].trigger, 'manual');

  // Cached account displays updatedAgo with data-stale="true" and noProfilesFound when /profiles is empty
  const cachedPill = popoverEl.querySelector('[data-quota-account-id="acc-2"]');
  assert.ok(cachedPill);
  cachedPill.click();
  await new Promise((r) => setTimeout(r, 15));
  const updatedAgoEl = popoverEl.querySelector('[data-quota-account-updated-ago="true"]');
  assert.ok(updatedAgoEl, 'cached account must render updatedAgo element');
  assert.equal(updatedAgoEl.getAttribute('data-stale'), 'true');
  assert.equal(updatedAgoEl.textContent.includes('更新于'), true);
  const noProfEl = popoverEl.querySelector('[data-quota-no-profiles="true"]');
  assert.ok(noProfEl, 'empty /profiles result must render accounts.noProfilesFound hint');

  // Verify formatRelativeUpdatedTime produces non-empty output across all 10 locales
  for (const loc of ['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'pt', 'fr', 'ru', 'it']) {
    const text = formatRelativeUpdatedTime(mockNow - 2 * 3600_000, loc, mockNow);
    assert.equal(typeof text === 'string' && text.length > 0, true, `relative time empty for ${loc}`);
  }

  dispose();
});

test('vault account switch archives old active snapshot under old account only and never misattributes to new account', async () => {
  await deactivate();

  let currentNowMs = Date.parse('2026-12-15T10:00:00Z');
  let activeRpcFraction = 0.91;
  const fake = createFakeHost({
    vaultState: {
      accounts: [
        { id: 'acc-a', email: 'a@example.com', label: 'Account A', tier: 'ultra', isActive: true },
        { id: 'acc-b', email: 'b@example.com', label: 'Account B', tier: 'pro', isActive: false }
      ],
      activeSession: { authenticated: true, email: 'a@example.com', tier: 'ultra' }
    }
  });
  fake.host.rpc.call = async (method) => {
    if (method === 'RetrieveUserQuotaSummary') {
      return {
        groups: [
          {
            groupId: 'shared_gemini_main',
            displayName: 'Gemini',
            buckets: [
              {
                id: 'g5h',
                windowMinutes: 300,
                remainingFraction: activeRpcFraction,
                resetTime: '2026-12-15T10:30:00Z'
              }
            ]
          }
        ]
      };
    }
    return null;
  };

  await activate(fake.host, {
    now: () => currentNowMs,
    discoverProfilesFn: async () => []
  });

  // 1. Refresh while A is active -> archives under a@example.com only
  await fake.services.get('quota').refresh({ nowMs: currentNowMs });
  let store = fake.storageMap.get('account-snapshots.json');
  assert.deepEqual(Object.keys(store.snapshots), ['a@example.com']);
  assert.equal(store.snapshots['a@example.com'].tightestFraction, 0.91);

  // 2. Switch Vault active account from A -> B without refreshing B yet
  currentNowMs = Date.parse('2026-12-15T10:05:00Z');
  fake.host.state.set(VAULT_STATE_KEY, {
    accounts: [
      { id: 'acc-a', email: 'a@example.com', label: 'Account A', tier: 'ultra', isActive: false },
      { id: 'acc-b', email: 'b@example.com', label: 'Account B', tier: 'pro', isActive: true }
    ],
    activeSession: { authenticated: true, email: 'b@example.com', tier: 'pro' }
  });

  store = fake.storageMap.get('account-snapshots.json');
  assert.deepEqual(Object.keys(store.snapshots), ['a@example.com'], 'switching to B must NOT archive A snapshot under B');

  const afterSwitchState = fake.states.get('state:quota.snapshot@1')?.value;
  assert.ok(afterSwitchState);
  assert.equal(afterSwitchState.source, 'none');
  assert.equal(afterSwitchState.pools.length, 0);
  const entryB = afterSwitchState.accounts.find((a) => a.email === 'b@example.com');
  const entryA = afterSwitchState.accounts.find((a) => a.email === 'a@example.com');
  assert.equal(entryB.isActive, true);
  assert.equal(entryB.source, 'none');
  assert.equal(entryB.tightestFraction, null);
  assert.equal(entryA.isActive, false);
  assert.equal(entryA.source, 'cached');
  assert.equal(entryA.tightestFraction, 0.91);
  assert.equal(entryA.resetPassed, false);

  // 3. Advance past A's resetTime (10:30Z) and call passive getSnapshot() for B -> must fetch fresh RPC for B
  currentNowMs = Date.parse('2026-12-15T11:00:00Z');
  activeRpcFraction = 0.44;
  const snapB = await fake.services.get('quota').getSnapshot({ nowMs: currentNowMs });
  assert.equal(snapB.source, 'rpc');
  assert.equal(snapB.tightestFraction, 0.44);
  const entryBAfter = snapB.accounts.find((a) => a.email === 'b@example.com');
  const entryAAfter = snapB.accounts.find((a) => a.email === 'a@example.com');
  assert.equal(entryBAfter.source, 'rpc');
  assert.equal(entryBAfter.tightestFraction, 0.44);
  assert.equal(entryAAfter.source, 'cached');
  assert.equal(entryAAfter.tightestFraction, 0.91);
  assert.equal(entryAAfter.resetPassed, true);

  store = fake.storageMap.get('account-snapshots.json');
  assert.equal(store.snapshots['a@example.com'].tightestFraction, 0.91);
  assert.equal(store.snapshots['b@example.com'].tightestFraction, 0.44);

  // 4. Switch back from B -> A (A already has its own cached snapshot 0.91) -> shows A's cached 0.91, NOT B's 0.44
  currentNowMs = Date.parse('2026-12-15T11:05:00Z');
  fake.host.state.set(VAULT_STATE_KEY, {
    accounts: [
      { id: 'acc-a', email: 'a@example.com', label: 'Account A', tier: 'ultra', isActive: true },
      { id: 'acc-b', email: 'b@example.com', label: 'Account B', tier: 'pro', isActive: false }
    ],
    activeSession: { authenticated: true, email: 'a@example.com', tier: 'ultra' }
  });
  const backToA = fake.states.get('state:quota.snapshot@1')?.value;
  assert.equal(backToA.source, 'cached');
  assert.equal(backToA.stale, true);
  assert.equal(backToA.tightestFraction, 0.91);
  const entryABack = backToA.accounts.find((a) => a.email === 'a@example.com');
  const entryBBack = backToA.accounts.find((a) => a.email === 'b@example.com');
  assert.equal(entryABack.isActive, true);
  assert.equal(entryABack.source, 'cached');
  assert.equal(entryABack.stale, true);
  assert.equal(entryABack.tightestFraction, 0.91);
  assert.equal(entryBBack.isActive, false);
  assert.equal(entryBBack.source, 'cached');
  assert.equal(entryBBack.tightestFraction, 0.44);

  await deactivate();
});

test('inactive profile CLI fetch is gated by quotaUsageEnabled and explicit CLI consent (zero spawns when unconsented)', async () => {
  await deactivate();

  const nowMs = Date.parse('2026-12-15T10:00:00Z');
  const vaultState = {
    accounts: [
      { id: 'acc-1', email: 'active@example.com', label: 'Active', tier: 'pro', isActive: true },
      { id: 'acc-2', email: 'cli@example.com', label: 'CLI Profile', tier: 'ultra', isActive: false }
    ],
    activeSession: { authenticated: true, email: 'active@example.com', tier: 'pro' }
  };

  // (1) Default quotaUsageEnabled=false -> zero CLI spawns on /refresh-accounts and low_freq timer
  let spawnCount = 0;
  let settingsCb = null;
  const gated = createFakeHost({
    vaultState,
    settings: { quotaUsageEnabled: false, showAllVaultAccounts: true, inactiveAccountRefreshMode: 'low_freq' }
  });
  gated.host.settings.onChange = (cb) => {
    settingsCb = cb;
    return () => { settingsCb = null; };
  };

  await activate(gated.host, {
    now: () => nowMs,
    lowFreqRefreshIntervalMs: 25,
    discoverProfilesFn: async () => [
      { name: 'cli@example.com', path: '/tmp/profiles/cli@example.com', hasCredentials: true, inferredEmail: 'cli@example.com' }
    ],
    cliUsageFetcher: async ({ profileHome }) => {
      spawnCount++;
      return {
        ok: true,
        status: 'ok',
        version: '1.5.31',
        profileHome,
        quotaSummaryRes: JSON.parse(makeCliJson({ gemini5h: 0.63 })).command.data
      };
    }
  });

  const disabledRes = await gated.routes.get('/refresh-accounts')({ nowMs, force: true });
  assert.equal(disabledRes.ok, true);
  assert.equal(disabledRes.skippedCli, true);
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(spawnCount, 0, 'must spawn 0 CLI processes when quotaUsageEnabled=false');

  // (2) quotaUsageEnabled=true WITHOUT consent -> still zero CLI spawns
  settingsCb({ quotaUsageEnabled: true, showAllVaultAccounts: true, inactiveAccountRefreshMode: 'low_freq' });
  const unconsentedRes = await gated.routes.get('/refresh-accounts')({ nowMs, force: true });
  assert.equal(unconsentedRes.ok, true);
  assert.equal(unconsentedRes.skippedCli, true);
  assert.equal(unconsentedRes.cliConsent?.pending, true);
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(spawnCount, 0, 'must spawn 0 CLI processes when user has not accepted CLI consent');

  // (3) After explicit consent accept -> inactive profile CLI fetch executes
  const acceptRes = await gated.routes.get('/cli-consent')({ action: 'accept', nowMs });
  assert.equal(acceptRes.ok, true);
  assert.equal(acceptRes.consented, true);
  const countBeforeRefresh = spawnCount;
  const consentedRes = await gated.routes.get('/refresh-accounts')({ nowMs, force: true });
  assert.equal(consentedRes.ok, true);
  assert.equal(consentedRes.skippedCli, undefined);
  assert.equal(spawnCount > countBeforeRefresh, true, 'must allow inactive profile CLI fetch once consented');
  const cliEntry = consentedRes.accounts.find((a) => a.email === 'cli@example.com');
  assert.equal(cliEntry.source, 'cli-profile');

  // (4) After consent decline -> reverts to zero spawns
  await gated.routes.get('/cli-consent')({ action: 'decline', nowMs });
  const countAfterDecline = spawnCount;
  const declinedRes = await gated.routes.get('/refresh-accounts')({ nowMs, force: true });
  assert.equal(declinedRes.ok, true);
  assert.equal(declinedRes.skippedCli, true);
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(spawnCount, countAfterDecline, 'declining consent must stop inactive profile CLI spawns');

  await deactivate();
});

test('cliProfileRoots schema declares browse command and merges picked directories cleanly', async () => {
  const schema = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'settings.schema.json'), 'utf8')
  );
  const field = schema.fields.find((f) => f.key === 'cliProfileRoots');
  assert.ok(field);
  assert.equal(field.browse?.command, 'quota.browse-cli-profile-root');

  const { browseCliProfileRoot, mergeCommaSeparatedRoot } = require('../src/node');
  assert.equal(mergeCommaSeparatedRoot('', '/tmp/profiles-a/'), '/tmp/profiles-a');
  assert.equal(mergeCommaSeparatedRoot('~/.agy-profiles', '/tmp/profiles-a/'), '~/.agy-profiles, /tmp/profiles-a');
  assert.equal(mergeCommaSeparatedRoot('~/.agy-profiles, /tmp/profiles-a', '/tmp/profiles-a/'), '~/.agy-profiles, /tmp/profiles-a');

  const picked = await browseCliProfileRoot({
    values: { cliProfileRoots: '~/.agy-profiles' },
    pickerFn: async () => ({ cancelled: false, path: '/tmp/profiles-b/' })
  });
  assert.equal(picked.ok, true);
  assert.equal(picked.cancelled, false);
  assert.equal(picked.pickedPath, '/tmp/profiles-b');
  assert.equal(picked.path, '~/.agy-profiles, /tmp/profiles-b');

  const cancelled = await browseCliProfileRoot({
    values: { cliProfileRoots: '~/.agy-profiles' },
    pickerFn: async () => ({ cancelled: true, path: '' })
  });
  assert.deepEqual(cancelled, { ok: true, cancelled: true, path: '' });
});
