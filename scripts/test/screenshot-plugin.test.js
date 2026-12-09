'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const SCRIPT_PATH = path.join(ROOT_DIR, 'scripts', 'screenshot-plugin.mjs');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function runCli(args, timeoutMs = 90000) {
  return spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    cwd: ROOT_DIR,
    encoding: 'utf8',
    timeout: timeoutMs,
  });
}

async function hasBrowserBinary() {
  try {
    const mod = await import('../capture-screenshots.mjs');
    mod.findChromeBinary();
    return true;
  } catch {
    return false;
  }
}

test('CLI parameter validation returns non-zero exit codes on invalid inputs', () => {
  const missingPlugin = runCli(['--mode', 'auto'], 15000);
  assert.notEqual(missingPlugin.status, 0, 'missing --plugin must exit non-zero');
  assert.match(missingPlugin.stderr, /--plugin/i);

  const unknownPlugin = runCli(['--plugin', 'non-existent-plugin-xyz'], 15000);
  assert.notEqual(unknownPlugin.status, 0, 'unknown plugin must exit non-zero');
  assert.match(unknownPlugin.stderr, /not found/i);

  const invalidMode = runCli(['--plugin', 'agy-daddy-plugin-codex-agent', '--mode', 'bogus'], 15000);
  assert.notEqual(invalidMode.status, 0, 'invalid --mode must exit non-zero');
  assert.match(invalidMode.stderr, /Invalid --mode/i);

  const invalidTheme = runCli(['--plugin', 'agy-daddy-plugin-codex-agent', '--themes', 'neon'], 15000);
  assert.notEqual(invalidTheme.status, 0, 'invalid --themes must exit non-zero');
  assert.match(invalidTheme.stderr, /Invalid --themes/i);

  const invalidViewport = runCli(['--plugin', 'agy-daddy-plugin-codex-agent', '--viewports', 'wide'], 15000);
  assert.notEqual(invalidViewport.status, 0, 'invalid --viewports must exit non-zero');
  assert.match(invalidViewport.stderr, /Invalid viewport/i);

  const missingRenderer = runCli(['--plugin', 'agy-daddy-plugin-codex-agent', '--mode', 'panel'], 15000);
  assert.notEqual(missingRenderer.status, 0, 'settings-only plugin with --mode panel must exit non-zero');
  assert.match(missingRenderer.stderr, /no renderer/i);
});

test('E2E headless screenshot & geometry assertions for settings-only plugin (agy-daddy-plugin-codex-agent)', async (t) => {
  if (!(await hasBrowserBinary())) {
    t.skip('Chrome/Chromium binary unavailable in environment');
    return;
  }

  const outDir = makeTempDir('agy-test-codex-shot-');
  try {
    const res = runCli([
      '--plugin', 'agy-daddy-plugin-codex-agent',
      '--mode', 'auto',
      '--themes', 'light,dark',
      '--viewports', '1280x800,1024x680',
      '--out', outDir,
      '--json',
    ]);
    assert.equal(res.status, 0, `CLI exited ${res.status}:\n${res.stderr}\n${res.stdout}`);

    const reportPath = path.join(outDir, 'report.json');
    assert.equal(fs.existsSync(reportPath), true, 'report.json must be generated');
    const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));

    assert.equal(report.ok, true, `report.ok must be true, failures: ${JSON.stringify(report.failures)}`);
    assert.deepEqual(report.resolvedModes, ['settings']);
    assert.deepEqual(report.pageErrors, []);
    assert.deepEqual(report.consoleErrors, []);
    assert.equal(report.cases.length, 4);

    for (const c of report.cases) {
      assert.equal(c.ok, true, `${c.mode}/${c.theme}/${c.viewport} failed: ${JSON.stringify(c.failures)}`);
      assert.equal(c.geometry.docOverflow, false);
      assert.equal(c.geometry.hasNonZeroContainer, true);
      assert.equal(c.geometry.inViewport, true);
      assert.ok(c.geometry.fieldsCount > 0, 'settings fields must be rendered');
      const pngPath = path.join(outDir, c.screenshot);
      assert.equal(fs.existsSync(pngPath), true, `missing screenshot ${c.screenshot}`);
      assert.ok(fs.statSync(pngPath).size > 1024, `screenshot ${c.screenshot} must be non-empty`);
    }
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

test('E2E headless screenshot & geometry assertions for custom renderer plugin (agy-daddy-plugin-approvals)', async (t) => {
  if (!(await hasBrowserBinary())) {
    t.skip('Chrome/Chromium binary unavailable in environment');
    return;
  }

  const outDir = makeTempDir('agy-test-approvals-shot-');
  try {
    const res = runCli([
      '--plugin', 'agy-daddy-plugin-approvals',
      '--mode', 'panel',
      '--themes', 'light,dark',
      '--viewports', '1280x800,1024x680',
      '--out', outDir,
      '--json',
    ]);
    assert.equal(res.status, 0, `CLI exited ${res.status}:\n${res.stderr}\n${res.stdout}`);

    const reportPath = path.join(outDir, 'report.json');
    assert.equal(fs.existsSync(reportPath), true, 'report.json must be generated');
    const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));

    assert.equal(report.ok, true, `report.ok must be true, failures: ${JSON.stringify(report.failures)}`);
    assert.deepEqual(report.resolvedModes, ['panel']);
    assert.deepEqual(report.pageErrors, []);
    assert.deepEqual(report.consoleErrors, []);
    assert.equal(report.cases.length, 4);

    for (const c of report.cases) {
      assert.equal(c.ok, true, `${c.mode}/${c.theme}/${c.viewport} failed: ${JSON.stringify(c.failures)}`);
      assert.equal(c.geometry.docOverflow, false);
      assert.equal(c.geometry.hasNonZeroContainer, true);
      const pngPath = path.join(outDir, c.screenshot);
      assert.equal(fs.existsSync(pngPath), true, `missing screenshot ${c.screenshot}`);
      assert.ok(fs.statSync(pngPath).size > 1024, `screenshot ${c.screenshot} must be non-empty`);
    }
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});
