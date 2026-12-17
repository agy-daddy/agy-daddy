#!/usr/bin/env node
'use strict';

// Verifies `agy-daddy-host/data/anchors.json` against the *real* `agy --hub`
// DOM instead of a hand-written fixture. It boots a throwaway hub on an
// isolated port, logs in with the bootstrap token, then evaluates every
// >=2.41 selector in the live page for the four UI states that matter:
// home, conversation, settings dialog and aux pane (file/review/terminal).
//
// Usage: node scripts/hub-anchor-probe.mjs [--hub-port 4470] [--json]
// The script always terminates the hub it started and never touches a hub the
// user already has running on 4400.

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { launchHeadlessChrome, sleep } from './capture-screenshots.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const { loadAnchorsRegistry, resolveAnchorSelectors } = require(
  path.join(ROOT_DIR, 'agy-daddy-host', 'src', 'core', 'anchors.js')
);

const ANCHOR_VERSION = '2.41.1';

// Anchors whose element only exists when the user is in a specific data state.
// A session without an approval request simply has nothing to match; that is
// reported as "not-applicable" instead of a missing anchor.
const DATA_DEPENDENT_ANCHORS = new Map([
  ['chat.actionButtons', 'no inline permission/approval card in the probed conversations'],
  ['fileViewer.header', 'no file opened in the aux pane during the probe']
]);

function parseArgs(argv) {
  const opts = { hubPort: 4470, json: false, keepOpen: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--hub-port') opts.hubPort = Number(argv[++i]);
    else if (arg === '--json') opts.json = true;
    else if (arg === '--keep-open') opts.keepOpen = true;
    else if (arg === '-h' || arg === '--help') opts.help = true;
  }
  return opts;
}

function startHub(hubPort) {
  const proc = spawn('agy', ['--hub', '--hub-port', String(hubPort)], {
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NO_COLOR: '1' }
  });
  let output = '';
  proc.stdout.on('data', (d) => { output += d.toString('utf8'); });
  proc.stderr.on('data', (d) => { output += d.toString('utf8'); });
  return {
    proc,
    getOutput: () => output,
    stop() {
      try { process.kill(-proc.pid, 'SIGTERM'); } catch {}
      try { proc.kill('SIGKILL'); } catch {}
    }
  };
}

async function waitForBootstrapToken(hub, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const match = hub.getOutput().match(/#t=([A-Za-z0-9_-]{8,})/);
    if (match) return match[1];
    await sleep(300);
  }
  throw new Error('agy --hub did not print a bootstrap token (#t=...)');
}

async function waitForHubReady(hubPort, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${hubPort}/`, { headers: { 'Accept-Encoding': 'identity' } });
      if (res.ok) { await res.text(); return; }
    } catch {}
    await sleep(300);
  }
  throw new Error(`agy --hub did not answer on 127.0.0.1:${hubPort}`);
}

async function waitForExpression(client, expression, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await client.evalJs(`Boolean(${expression})`)) return true;
    } catch {}
    await sleep(250);
  }
  return false;
}

function selectorsFor(registry, anchorName) {
  return resolveAnchorSelectors(anchorName, ANCHOR_VERSION, registry).selectors;
}

async function probeSelectors(client, selectors) {
  return client.evalJs(`(() => {
    const list = ${JSON.stringify(selectors)};
    const out = {};
    for (const sel of list) {
      try {
        const els = Array.from(document.querySelectorAll(sel));
        out[sel] = {
          count: els.length,
          first: els.slice(0, 3).map((el) => ({
            tag: el.tagName.toLowerCase(),
            id: el.id || '',
            testid: el.getAttribute('data-testid') || '',
            ariaLabel: el.getAttribute('aria-label') || '',
            text: String(el.textContent || '').trim().slice(0, 60)
          }))
        };
      } catch (err) {
        out[sel] = { error: String(err) };
      }
    }
    return out;
  })()`);
}

function summarise(anchorName, selectors, probeResult) {
  const hits = [];
  let firstSelector = null;
  for (const sel of selectors) {
    const info = probeResult[sel];
    if (!info || info.error || !info.count) continue;
    hits.push({ selector: sel, count: info.count, sample: info.first });
    if (!firstSelector) firstSelector = { selector: sel, count: info.count, sample: info.first };
  }
  return {
    anchor: anchorName,
    hit: Boolean(firstSelector),
    matchedBy: firstSelector?.selector || null,
    count: firstSelector?.count || 0,
    hits
  };
}

function buildSummary(anchorNames, states) {
  return Object.fromEntries(
    anchorNames.map((name) => {
      const perState = Object.entries(states).map(([state, anchors]) => [state, anchors[name]?.hit || false]);
      const hitAnyState = perState.some(([, hit]) => hit);
      const notApplicableReason = !hitAnyState && DATA_DEPENDENT_ANCHORS.has(name)
        ? DATA_DEPENDENT_ANCHORS.get(name)
        : null;
      return [name, {
        hitAnyState,
        notApplicable: Boolean(notApplicableReason),
        reason: notApplicableReason,
        states: Object.fromEntries(perState)
      }];
    })
  );
}

// False-positive controls: an anchor must not merely "find something", it has
// to find the right thing. These run against the live DOM in the states where
// the overly broad selectors used to over-match.
async function probeNegativeChecks(client, registry) {
  const selectors = {
    fileViewer: selectorsFor(registry, 'fileViewer.header'),
    actionButtons: selectorsFor(registry, 'chat.actionButtons'),
    settingsContent: selectorsFor(registry, 'settings.content')
  };
  return client.evalJs(`(() => {
    const selectors = ${JSON.stringify(selectors)};
    const dialogOpen = Boolean(document.querySelector('[role="dialog"]'));
    const describe = (el) => ({
      tag: el.tagName.toLowerCase(),
      id: el.id || '',
      testid: el.getAttribute('data-testid') || '',
      ariaLabel: el.getAttribute('aria-label') || ''
    });
    const out = {
      state: { dialogOpen, fileViewerOpen: Boolean(document.querySelector('[data-side-panel-focus-scope]')) },
      fileViewerHeader: { matches: [], rootViolations: [] },
      actionButtonsInDialog: { matches: [] },
      settingsContent: { matches: [], dialogOpenMatchCount: 0 }
    };
    for (const sel of selectors.fileViewer) {
      let els = [];
      try { els = Array.from(document.querySelectorAll(sel)); } catch { continue; }
      for (const el of els) {
        out.fileViewerHeader.matches.push({ selector: sel, ...describe(el) });
        const isRoot = el.id === 'root' || el === document.body;
        const isLayoutAncestor = el.contains(document.querySelector('[data-testid="autoscroll-viewport"]'))
          || el.contains(document.querySelector('.surface-composer'));
        if (isRoot || isLayoutAncestor) out.fileViewerHeader.rootViolations.push({ selector: sel, ...describe(el) });
      }
    }
    if (dialogOpen) {
      const dialog = document.querySelector('[role="dialog"]');
      for (const sel of selectors.actionButtons) {
        let els = [];
        try { els = Array.from(document.querySelectorAll(sel)); } catch { continue; }
        for (const el of els) {
          if (dialog.contains(el)) out.actionButtonsInDialog.matches.push({ selector: sel, ...describe(el) });
        }
      }
    }
    for (const sel of selectors.settingsContent) {
      let els = [];
      try { els = Array.from(document.querySelectorAll(sel)); } catch { continue; }
      for (const el of els) out.settingsContent.matches.push({ selector: sel, ...describe(el) });
    }
    out.settingsContent.dialogOpenMatchCount = dialogOpen ? out.settingsContent.matches.length : 0;
    return out;
  })()`);
}

async function openSettings(client) {
  return client.evalJs(`(() => {
    const btn = document.querySelector('[data-testid="settings-button"]');
    if (!btn) return false;
    btn.click();
    return true;
  })()`);
}

async function closeSettings(client) {
  return client.evalJs(`(() => {
    const dialog = document.querySelector('[role="dialog"]');
    if (!dialog) return false;
    const closeBtn = dialog.querySelector('button');
    if (closeBtn) { closeBtn.click(); return true; }
    return false;
  })()`);
}

async function openAuxPane(client) {
  return client.evalJs(`(() => {
    const toggle = document.querySelector('[data-testid="toggle-aux-sidebar"]');
    if (!toggle) return false;
    toggle.click();
    return true;
  })()`);
}

async function openAuxTab(client, testId) {
  return client.evalJs(`(() => {
    const card = document.querySelector('[data-testid="${testId}"]');
    if (!card) return false;
    card.click();
    return true;
  })()`);
}

async function expandCollapsibles(client) {
  return client.evalJs(`(() => {
    let clicked = 0;
    for (const btn of document.querySelectorAll('[data-testid="worked-for-collapsible"], [data-testid="tool-group-collapsible"], [data-testid="progress-updates-collapsible"]')) {
      if (btn.getAttribute('aria-expanded') === 'false') { btn.click(); clicked++; }
    }
    return clicked;
  })()`);
}

async function openFirstFileReference(client) {
  // Real 2.41 UI exposes file references as [data-uri] chips inside the
  // conversation; clicking one opens the File Viewer tab in the aux pane.
  return client.evalJs(`(() => {
    const chip = document.querySelector('[data-uri]');
    if (!chip) return false;
    chip.click();
    return true;
  })()`);
}

async function typeIntoComposer(client) {
  // The send button only renders once the composer has content, so every
  // state is probed with a short draft in the box.
  return client.evalJs(`(() => {
    const editor = document.querySelector('.surface-composer [data-lexical-editor="true"]');
    if (!editor) return false;
    if (String(editor.textContent || '').trim()) return true;
    editor.focus();
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
    return document.execCommand('insertText', false, 'anchor probe');
  })()`);
}

export async function runProbe(options = {}) {
  const hubPort = options.hubPort || 4470;
  const registry = loadAnchorsRegistry();
  const anchorNames = Object.keys(registry.anchors || {});
  const allSelectors = [...new Set(anchorNames.flatMap((name) => selectorsFor(registry, name)))];

  const hub = startHub(hubPort);
  let chrome = null;
  try {
    const token = await waitForBootstrapToken(hub);
    await waitForHubReady(hubPort);

    chrome = await launchHeadlessChrome();
    const page = await chrome.newPageClient();
    const { client } = page;
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false
    });
    await client.send('Page.navigate', { url: `http://127.0.0.1:${hubPort}/#t=${token}` });
    const ready = await waitForExpression(client, `document.querySelector('#root') && document.querySelector('#root').children.length > 0`);
    if (!ready) throw new Error('agy --hub SPA did not render');
    await sleep(4000);

    const states = {};
    const record = async (stateName) => {
      await typeIntoComposer(client);
      await sleep(600);
      const raw = await probeSelectors(client, allSelectors);
      states[stateName] = Object.fromEntries(
        anchorNames.map((name) => [name, summarise(name, selectorsFor(registry, name), raw)])
      );
    };

    await record('home');

    const conversationHrefs = await client.evalJs(`(() => Array.from(
      new Set(Array.from(document.querySelectorAll('[data-testid="conversation-list-sidebar"] a[href^="/c/"]'))
        .map((a) => a.getAttribute('href')))
    ).slice(0, 8))()`);
    if (conversationHrefs.length) {
      await client.send('Page.navigate', { url: `http://127.0.0.1:${hubPort}${conversationHrefs[0]}#t=${token}` });
      await waitForExpression(client, `document.querySelector('[data-testid="conversation-view"]')`);
      await sleep(5000);
      await record('conversation');

      await openAuxPane(client);
      await sleep(2000);
      await expandCollapsibles(client);
      await sleep(1500);

      // File Viewer / approval anchors are data-dependent: walk a few
      // conversations until one exposes a file reference chip.
      let openedFile = await openFirstFileReference(client);
      for (const href of conversationHrefs.slice(1)) {
        if (openedFile) break;
        await client.send('Page.navigate', { url: `http://127.0.0.1:${hubPort}${href}#t=${token}` });
        await waitForExpression(client, `document.querySelector('[data-testid="conversation-view"]')`);
        await sleep(4000);
        await expandCollapsibles(client);
        await sleep(1200);
        await openAuxPane(client);
        await sleep(1500);
        openedFile = await openFirstFileReference(client);
      }
      if (openedFile) {
        await sleep(4000);
        await record('aux:file');
        // Leave the aux pane in a clean state before switching tabs.
        await openAuxPane(client);
        await sleep(1200);
      }
      for (const tab of ['new-tab-card-review', 'new-tab-card-new-terminal']) {
        if (await openAuxTab(client, tab)) {
          await sleep(3000);
          await record(`aux:${tab}`);
        }
      }
    }

    let negativeChecks = null;
    if (await openSettings(client)) {
      await sleep(2500);
      await record('settings');
      negativeChecks = await probeNegativeChecks(client, registry);
      await closeSettings(client);
      await sleep(1000);
    }
    if (!negativeChecks) negativeChecks = await probeNegativeChecks(client, registry);

    const summary = buildSummary(anchorNames, states);
    await page.dispose();
    return { hubPort, anchorVersion: ANCHOR_VERSION, states, summary, negativeChecks };
  } finally {
    if (chrome) { try { await chrome.close(); } catch {} }
    hub.stop();
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('Usage: node scripts/hub-anchor-probe.mjs [--hub-port 4470] [--json]');
    return;
  }
  const result = await runProbe({ hubPort: opts.hubPort });
  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    for (const [name, info] of Object.entries(result.summary)) {
      const states = Object.entries(info.states).filter(([, hit]) => hit).map(([state]) => state);
      const label = info.hitAnyState ? 'HIT ' : (info.notApplicable ? 'N/A ' : 'MISS');
      console.log(`${label} ${name}${states.length ? ` (${states.join(', ')})` : ''}${info.reason ? ` — ${info.reason}` : ''}`);
    }
  }
  const missing = Object.entries(result.summary)
    .filter(([, info]) => !info.hitAnyState && !info.notApplicable)
    .map(([name]) => name);
  if (missing.length) {
    console.error(`\nAnchors without any hit: ${missing.join(', ')}`);
    process.exitCode = 1;
  }

  const neg = result.negativeChecks || {};
  const rootViolations = neg.fileViewerHeader?.rootViolations || [];
  const dialogButtons = neg.actionButtonsInDialog?.matches || [];
  const settingsClosedHits = neg.state?.dialogOpen ? 0 : (neg.settingsContent?.matches || []).length;
  console.error(
    `NEG fileViewer.header root/layout violations: ${rootViolations.length}; `
    + `chat.actionButtons inside settings dialog: ${dialogButtons.length}; `
    + `settings.content with dialog closed: ${settingsClosedHits}`
  );
  if (rootViolations.length || dialogButtons.length || settingsClosedHits) {
    console.error('\nAnchor false-positive controls failed');
    process.exitCode = 1;
  }
}

const isCliEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCliEntry) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
