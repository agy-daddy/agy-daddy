#!/usr/bin/env node
'use strict';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import {
  findChromeBinary,
  sleep,
  loadOfficialPlugins,
  buildDemoTelemetry,
  buildSimulatedAntigravityHtml,
  CdpClient,
  launchHeadlessChrome,
  capturePng,
} from './capture-screenshots.mjs';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const {
  buildHostBootstrapScript,
  bundlePluginRendererSource,
  buildMainWorldPluginScript,
  buildIsolatedWorldPluginScript,
} = require(path.join(ROOT_DIR, 'agy-daddy-host', 'src', 'core', 'injector.js'));

function printUsage() {
  console.log(`Usage: node scripts/screenshot-plugin.mjs --plugin <pkg-dir-or-plugin-id> [options]

Options:
  --plugin <id-or-dir>       Required. Plugin directory name, path, or manifest id
  --mode <settings|panel|auto>  Render mode (default: auto)
  --themes <light,dark>      Comma-separated themes (default: light,dark)
  --viewports <wxh,...>      Comma-separated viewports (default: 1280x800,1024x680)
  --out <dir>                Output directory (default: temp directory)
  --timeout <ms>             Hard timeout in ms (default: 120000)
  --json                     Print JSON summary to stdout
  -h, --help                 Show this help message`);
}

export function parseArgs(argv) {
  const opts = {
    plugin: '',
    mode: 'auto',
    themes: ['light', 'dark'],
    viewports: [
      { width: 1280, height: 800, label: '1280x800' },
      { width: 1024, height: 680, label: '1024x680' },
    ],
    out: '',
    timeoutMs: 120000,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
      return opts;
    }
    if (arg === '--json') {
      opts.json = true;
      continue;
    }
    const nextVal = () => {
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for ${arg}`);
      }
      i += 1;
      return argv[i];
    };
    if (arg === '--plugin') {
      opts.plugin = nextVal().trim();
    } else if (arg === '--mode') {
      const m = nextVal().trim().toLowerCase();
      if (!['settings', 'panel', 'auto'].includes(m)) {
        throw new Error(`Invalid --mode "${m}". Expected settings, panel, or auto.`);
      }
      opts.mode = m;
    } else if (arg === '--themes') {
      const raw = nextVal()
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      if (raw.length === 0 || raw.some((t) => t !== 'light' && t !== 'dark')) {
        throw new Error(`Invalid --themes "${raw.join(',')}". Expected comma-separated light,dark.`);
      }
      opts.themes = Array.from(new Set(raw));
    } else if (arg === '--viewports') {
      const raw = nextVal()
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (raw.length === 0) {
        throw new Error('Empty --viewports value.');
      }
      opts.viewports = raw.map((vp) => {
        const m = vp.match(/^(\d+)x(\d+)$/i);
        if (!m) throw new Error(`Invalid viewport "${vp}". Expected <width>x<height>.`);
        const width = Number(m[1]);
        const height = Number(m[2]);
        if (!Number.isFinite(width) || !Number.isFinite(height) || width < 200 || height < 200) {
          throw new Error(`Invalid viewport dimensions "${vp}".`);
        }
        return { width, height, label: `${width}x${height}` };
      });
    } else if (arg === '--out') {
      opts.out = nextVal().trim();
    } else if (arg === '--timeout') {
      const ms = Number(nextVal());
      if (!Number.isFinite(ms) || ms <= 0) {
        throw new Error('Invalid --timeout value.');
      }
      opts.timeoutMs = ms;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!opts.plugin) {
    throw new Error('Missing required argument: --plugin <pkg-dir-or-plugin-id>');
  }
  return opts;
}

export function resolvePluginTarget(spec, rootDir = ROOT_DIR) {
  const candidates = [
    path.resolve(process.cwd(), spec),
    path.resolve(rootDir, spec),
    path.resolve(rootDir, `agy-daddy-plugin-${spec}`),
  ];

  let dirPath = null;
  for (const cand of candidates) {
    if (fs.existsSync(path.join(cand, 'agy-plugin.json'))) {
      dirPath = cand;
      break;
    }
  }

  if (!dirPath) {
    const dirs = fs
      .readdirSync(rootDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name.startsWith('agy-daddy-plugin-'))
      .map((d) => d.name)
      .sort();
    for (const d of dirs) {
      const mPath = path.join(rootDir, d, 'agy-plugin.json');
      if (!fs.existsSync(mPath)) continue;
      const m = JSON.parse(fs.readFileSync(mPath, 'utf8'));
      if (m.id === spec) {
        dirPath = path.join(rootDir, d);
        break;
      }
    }
  }

  if (!dirPath) {
    throw new Error(`Plugin not found for "${spec}". Provide a valid plugin directory or manifest id.`);
  }

  const dirName = path.basename(dirPath);
  const manifest = JSON.parse(fs.readFileSync(path.join(dirPath, 'agy-plugin.json'), 'utf8'));
  const schemaRel = manifest.contributes?.settings?.schema || './settings.schema.json';
  const schemaPath = path.resolve(dirPath, schemaRel);
  const schema = fs.existsSync(schemaPath) ? JSON.parse(fs.readFileSync(schemaPath, 'utf8')) : null;
  const values = {};
  if (schema && Array.isArray(schema.fields)) {
    for (const field of schema.fields) {
      if (field.key && field.default !== undefined) {
        values[field.key] = field.default;
      }
    }
  }
  const rendererRel = manifest.renderer || null;
  const rendererPath = rendererRel ? path.resolve(dirPath, rendererRel) : null;
  const hasRenderer = Boolean(rendererPath && fs.existsSync(rendererPath));
  const hasSettings = Boolean(schema && Array.isArray(schema.fields) && schema.fields.length > 0);

  return {
    dirName,
    dirPath,
    manifest,
    schema,
    values,
    rendererPath,
    hasRenderer,
    hasSettings,
  };
}

export function resolveModes(requestedMode, plugin) {
  if (requestedMode === 'settings') {
    if (!plugin.hasSettings) {
      throw new Error(`Plugin "${plugin.manifest.id}" has no settings.schema.json fields for --mode settings.`);
    }
    return ['settings'];
  }
  if (requestedMode === 'panel') {
    if (!plugin.hasRenderer) {
      throw new Error(`Plugin "${plugin.manifest.id}" has no renderer entry for --mode panel.`);
    }
    return ['panel'];
  }
  const modes = [];
  if (plugin.hasRenderer) modes.push('panel');
  if (plugin.hasSettings) modes.push('settings');
  if (modes.length === 0) {
    throw new Error(`Plugin "${plugin.manifest.id}" has neither renderer nor settings.schema.json.`);
  }
  return modes;
}

function startPluginMockServer(targetPlugin, demoData, officialPlugins) {
  const { contextSnapshot, quotaSnapshot, usageSummary, remoteStatus } = demoData;
  const currentSettings = { ...targetPlugin.values };

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const urlPath = reqUrl.pathname;

    if (urlPath === '/' || urlPath === '/index.html') {
      const theme = reqUrl.searchParams.get('theme') === 'light' ? 'light' : 'dark';
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(buildSimulatedAntigravityHtml(theme));
      return;
    }

    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let body = {};
      if (chunks.length > 0) {
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {}
      }

      const sendJson = (obj) => {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(obj));
      };

      if (urlPath === '/host/plugins') {
        const list = officialPlugins.map((p) => ({
          id: p.manifest.id,
          displayName: p.manifest.displayName,
          description: p.manifest.description,
          detailDescription: p.manifest.detailDescription,
          version: p.manifest.version,
          trustLevel: 'T0',
          world: p.manifest.world || 'isolated',
          enabled: true,
          active: true,
          permissions: p.manifest.permissions || [],
          settingsSchema: p.schema,
          settingsValues: p.manifest.id === targetPlugin.manifest.id ? { ...currentSettings } : p.values,
        }));
        if (!list.some((p) => p.id === targetPlugin.manifest.id)) {
          list.push({
            id: targetPlugin.manifest.id,
            displayName: targetPlugin.manifest.displayName,
            description: targetPlugin.manifest.description,
            detailDescription: targetPlugin.manifest.detailDescription,
            version: targetPlugin.manifest.version,
            trustLevel: 'T1',
            world: targetPlugin.manifest.world || 'isolated',
            enabled: true,
            active: true,
            permissions: targetPlugin.manifest.permissions || [],
            settingsSchema: targetPlugin.schema,
            settingsValues: { ...currentSettings },
          });
        }
        return sendJson({ ok: true, plugins: list, catalog: [] });
      }
      if (urlPath === '/host/settings') {
        Object.assign(currentSettings, body.values || {});
        return sendJson({ ok: true, values: { ...currentSettings }, changedKeys: Object.keys(body.values || {}) });
      }
      if (urlPath === '/host/commands/run') {
        return sendJson({ ok: true, result: { ok: true, found: false, reason: 'mock' } });
      }
      if (urlPath === '/approvals/sync') {
        return sendJson({ ok: true, seq: 1, records: [], events: [] });
      }
      if (urlPath === '/plugins/agy-daddy.context/snapshot' || urlPath === '/plugins/agy-daddy.context/rescan') {
        return sendJson(contextSnapshot);
      }
      if (urlPath === '/plugins/agy-daddy.quota/snapshot' || urlPath === '/plugins/agy-daddy.quota/refresh') {
        return sendJson(quotaSnapshot);
      }
      if (urlPath === '/plugins/agy-daddy.quota/refresh-accounts') {
        return sendJson({ ok: true, accounts: quotaSnapshot.accounts || [], snapshot: quotaSnapshot });
      }
      if (urlPath === '/plugins/agy-daddy.quota/profiles') {
        return sendJson({
          ok: true,
          profiles: [
            { name: 'personal@example.com', hasCredentials: true, inferredEmail: 'personal@example.com' },
          ],
        });
      }
      if (urlPath === '/plugins/agy-daddy.quota/bind-profile') {
        return sendJson({ ok: true, bindings: {}, accounts: quotaSnapshot.accounts || [] });
      }
      if (urlPath === '/plugins/agy-daddy.usage/summary') {
        return sendJson(usageSummary);
      }
      if (urlPath === '/plugins/agy-daddy.usage/heatmap-svg') {
        return sendJson({ ok: true, svg: usageSummary.heatmapSvg });
      }
      if (urlPath === '/plugins/agy-daddy.cli/workspace') {
        return sendJson({ ok: true, cwd: '/workspace/acme-web-platform' });
      }
      if (urlPath === '/plugins/agy-daddy.remote/status') {
        return sendJson(remoteStatus);
      }
      if (urlPath === '/plugins/agy-daddy.remote/pairing') {
        return sendJson({
          ok: true,
          primaryChannel: 'lan',
          pairingUrl: remoteStatus.pairingUrl,
          qrSvg: remoteStatus.qrSvg,
          pcWeb: remoteStatus.pcWeb,
        });
      }
      return sendJson({ ok: true });
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

function loadHostBundle() {
  const hostBundlePath = path.join(ROOT_DIR, 'agy-daddy-host', 'dist', 'host-renderer.js');
  if (!fs.existsSync(hostBundlePath)) {
    const { buildHostRenderer } = require(path.join(ROOT_DIR, 'agy-daddy-host', 'scripts', 'build-renderer.js'));
    buildHostRenderer();
  }
  return fs.readFileSync(hostBundlePath, 'utf8');
}

function attachErrorListeners(client, pageErrors, consoleErrors) {
  client.ws.addEventListener('message', (ev) => {
    let msg;
    try {
      msg = JSON.parse(String(ev.data));
    } catch {
      return;
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      const details = msg.params?.exceptionDetails;
      const text = details?.exception?.description || details?.text || 'Uncaught exception';
      pageErrors.push(text);
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
      const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ').trim();
      if (text) consoleErrors.push(text);
    } else if (msg.method === 'Log.entryAdded' && msg.params?.entry?.level === 'error') {
      const text = msg.params.entry.text || 'Log error';
      consoleErrors.push(text);
    }
  });
}

async function runCase({ chrome, port, hostBundle, anchorsRegistry, plugin, mode, theme, viewport, outDir }) {
  const page = await chrome.newPageClient();
  const { client } = page;
  const pageErrors = [];
  const consoleErrors = [];

  try {
    await client.send('Log.enable');
    attachErrorListeners(client, pageErrors, consoleErrors);

    await client.send('Emulation.setDeviceMetricsOverride', {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: 2,
      mobile: false,
    });

    await client.send('Page.navigate', { url: `http://127.0.0.1:${port}/?theme=${theme}` });
    await client.waitFor(() => Boolean(document.querySelector('.surface-composer')));

    const xworldNonce = `tier1-nonce-${Date.now()}`;
    const xworldChannelName = `__agy_xworld_${xworldNonce}`;
    const pluginId = plugin.manifest.id;
    const pluginToken = `tok-${pluginId}`;

    const pluginMeta = {
      [pluginId]: {
        id: pluginId,
        displayName: plugin.manifest.displayName,
        description: plugin.manifest.description,
        version: plugin.manifest.version,
        trustLevel: 'T1',
        tier: 'T1',
        world: plugin.manifest.world || 'isolated',
        enabled: true,
        active: true,
        permissions: plugin.manifest.permissions || [],
        settingsSchema: plugin.schema,
        settingsValues: { ...plugin.values },
      },
    };

    const bootScript = buildHostBootstrapScript(hostBundle, {
      bridgePort: port,
      hostToken: 'tier1-host-token',
      locale: 'zh-CN',
      antigravityVersion: '2.33.0',
      anchorsRegistry,
      xworldNonce,
      hostSettings: {
        themeMode: theme,
        maxVisibleUnits: 10,
        showTopbarEntry: true,
        injectNativeSettings: false,
      },
      pluginMeta,
      pluginTokens: {
        [pluginId]: pluginToken,
      },
    });
    await client.evalJs(bootScript, false);

    if (mode === 'settings') {
      await client.evalJs(
        `window.__AGYDaddyHost.openSettings({ tab: 'plugins', pluginId: ${JSON.stringify(pluginId)} })`,
        true,
      );
      await client.waitFor(() => {
        const sr = document.getElementById('agy-daddy-host')?.shadowRoot;
        if (!sr) return false;
        const modal = sr.querySelector('.settings-modal, .settings-panel, [role="dialog"]');
        const field = sr.querySelector('[data-setting-key]');
        return Boolean(modal && field);
      });
      await sleep(250);
    } else {
      const rendererSource = bundlePluginRendererSource(plugin.rendererPath, plugin.dirPath);
      if ((plugin.manifest.world || 'isolated') === 'main') {
        const mainScript = buildMainWorldPluginScript(pluginId, rendererSource, { pluginToken });
        await client.evalJs(mainScript, true);
      } else {
        const frameTree = await client.send('Page.getFrameTree');
        const mainFrameId = frameTree.frameTree.frame.id;
        const { executionContextId } = await client.send('Page.createIsolatedWorld', {
          frameId: mainFrameId,
          worldName: `agy-daddy:${pluginId}`,
          grantUniveralAccess: false,
        });
        const isoScript = buildIsolatedWorldPluginScript(pluginId, rendererSource, {
          xworldChannelName,
          xworldNonce,
          bridgePort: port,
          pluginToken,
          anchorsRegistry,
          initialSettings: plugin.values,
        });
        await client.evalJs(isoScript, true, executionContextId);
      }

      await sleep(300);

      // Click topbar unit if the plugin registered one so drawers/popovers open for visual capture
      await client.evalJs(
        `(() => {
          const sr = document.getElementById('agy-daddy-host')?.shadowRoot;
          if (!sr) return false;
          const unit = sr.querySelector(${JSON.stringify(`#agy-topbar-slots .ag-unit[data-plugin-id="${pluginId}"]`)})
            || sr.querySelector('#agy-topbar-slots .ag-unit');
          if (unit && typeof unit.click === 'function') {
            unit.click();
            return true;
          }
          return false;
        })()`,
        false,
      );
      await sleep(350);
    }

    const geometry = await client.evalJs(
      `(() => {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const docEl = document.documentElement;
        const docOverflow = docEl.scrollWidth > docEl.clientWidth + 1;
        const sr = document.getElementById('agy-daddy-host')?.shadowRoot;

        if (${JSON.stringify(mode)} === 'settings') {
          const modal = sr?.querySelector('.settings-modal, .settings-panel, [role="dialog"]');
          const rect = modal ? modal.getBoundingClientRect() : null;
          const sc = sr?.querySelector('.ag-sv-scroll');
          const scrollOverflow = sc ? sc.scrollWidth > sc.clientWidth + 2 : false;
          const fieldsCount = sr ? sr.querySelectorAll('[data-setting-key]').length : 0;
          const inViewport = Boolean(
            rect &&
            rect.width > 0 &&
            rect.height > 0 &&
            rect.top >= -1 &&
            rect.left >= -1 &&
            rect.bottom <= vh + 1 &&
            rect.right <= vw + 1
          );
          return {
            viewport: { width: vw, height: vh },
            docOverflow,
            scrollOverflow,
            fieldsCount,
            containerRect: rect ? { top: Math.round(rect.top), left: Math.round(rect.left), bottom: Math.round(rect.bottom), right: Math.round(rect.right), width: Math.round(rect.width), height: Math.round(rect.height) } : null,
            hasNonZeroContainer: Boolean(rect && rect.width > 0 && rect.height > 0),
            inViewport,
          };
        }

        const containers = [];
        if (sr) {
          for (const el of sr.querySelectorAll('#agy-topbar-slots .ag-unit, [role="dialog"], .ag-popover, .ag-panel, #agy-context-panel')) {
            const r = el.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) {
              containers.push({
                scope: 'shadow',
                tag: el.tagName.toLowerCase(),
                cls: String(el.className || '').slice(0, 60),
                width: Math.round(r.width),
                height: Math.round(r.height),
                top: Math.round(r.top),
                left: Math.round(r.left),
                bottom: Math.round(r.bottom),
                right: Math.round(r.right),
              });
            }
          }
        }
        for (const el of document.body.children) {
          if (el.id === 'agy-daddy-host' || el.classList?.contains('app-frame')) continue;
          const targets = el.shadowRoot ? Array.from(el.shadowRoot.children).filter((c) => c.tagName !== 'STYLE') : [el];
          for (const target of targets) {
            const r = target.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) {
              containers.push({
                scope: 'document',
                tag: target.tagName.toLowerCase(),
                cls: String(target.className || target.id || '').slice(0, 60),
                width: Math.round(r.width),
                height: Math.round(r.height),
                top: Math.round(r.top),
                left: Math.round(r.left),
                bottom: Math.round(r.bottom),
                right: Math.round(r.right),
              });
            }
          }
        }
        return {
          viewport: { width: vw, height: vh },
          docOverflow,
          containers,
          hasNonZeroContainer: containers.length > 0,
        };
      })()`,
      false,
    );

    const fileName = `${plugin.dirName}-${mode}-${theme}-${viewport.label}.png`;
    const outPath = path.join(outDir, fileName);
    const shot = await capturePng(client, outPath, {
      width: viewport.width,
      height: viewport.height,
      preferredScale: 2,
    });

    const failures = [];
    if (pageErrors.length > 0) failures.push(`pageErrors: ${pageErrors.join(' | ')}`);
    if (consoleErrors.length > 0) failures.push(`consoleErrors: ${consoleErrors.join(' | ')}`);
    if (geometry.docOverflow) failures.push('Horizontal overflow on documentElement');
    if (!geometry.hasNonZeroContainer) failures.push('No non-zero-sized plugin container rendered');
    if (mode === 'settings') {
      if (!geometry.inViewport) failures.push('Settings modal overflows viewport bounds');
      if (geometry.scrollOverflow) failures.push('Settings scroll container overflows horizontally');
      if (geometry.fieldsCount === 0) failures.push('No [data-setting-key] fields rendered');
    }

    return {
      mode,
      theme,
      viewport: viewport.label,
      screenshot: fileName,
      screenshotPath: outPath,
      bytes: shot.bytes,
      ok: failures.length === 0,
      pageErrors,
      consoleErrors,
      geometry,
      failures,
    };
  } finally {
    await page.dispose();
  }
}

export async function runScreenshotPlugin(opts) {
  const plugin = resolvePluginTarget(opts.plugin, ROOT_DIR);
  const resolvedModes = resolveModes(opts.mode, plugin);
  const outDir = opts.out
    ? path.resolve(process.cwd(), opts.out)
    : fs.mkdtempSync(path.join(os.tmpdir(), 'agy-plugin-shot-'));
  fs.mkdirSync(outDir, { recursive: true });

  // Verify Chrome availability up front
  findChromeBinary();

  const officialPlugins = loadOfficialPlugins();
  const demoData = buildDemoTelemetry();
  const hostBundle = loadHostBundle();
  const anchorsRegistry = JSON.parse(
    fs.readFileSync(path.join(ROOT_DIR, 'agy-daddy-host', 'data', 'anchors.json'), 'utf8'),
  );

  const srv = await startPluginMockServer(plugin, demoData, officialPlugins);
  const chrome = await launchHeadlessChrome();

  let timer = null;
  try {
    const workPromise = (async () => {
      const cases = [];
      for (const mode of resolvedModes) {
        for (const theme of opts.themes) {
          for (const viewport of opts.viewports) {
            const res = await runCase({
              chrome,
              port: srv.port,
              hostBundle,
              anchorsRegistry,
              plugin,
              mode,
              theme,
              viewport,
              outDir,
            });
            cases.push(res);
          }
        }
      }
      return cases;
    })();

    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`screenshot-plugin timed out after ${opts.timeoutMs}ms`));
      }, opts.timeoutMs);
    });

    const cases = await Promise.race([workPromise, timeoutPromise]);
    const allPageErrors = cases.flatMap((c) => c.pageErrors);
    const allConsoleErrors = cases.flatMap((c) => c.consoleErrors);
    const allFailures = cases.flatMap((c) => c.failures.map((f) => `${c.mode}/${c.theme}/${c.viewport}: ${f}`));

    const report = {
      ok: allFailures.length === 0,
      plugin: {
        id: plugin.manifest.id,
        dirName: plugin.dirName,
        dirPath: plugin.dirPath,
      },
      mode: opts.mode,
      resolvedModes,
      themes: opts.themes,
      viewports: opts.viewports.map((v) => v.label),
      outDir,
      pageErrors: allPageErrors,
      consoleErrors: allConsoleErrors,
      cases,
      failures: allFailures,
    };

    const reportPath = path.join(outDir, 'report.json');
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
    report.reportPath = reportPath;
    return report;
  } finally {
    if (timer) clearTimeout(timer);
    await chrome.close().catch(() => {});
    srv.server.closeAllConnections?.();
    srv.server.close();
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printUsage();
    return;
  }
  const report = await runScreenshotPlugin(opts);
  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`Report: ${report.reportPath}`);
    console.log(`Cases: ${report.cases.length}, OK: ${report.ok}`);
    if (!report.ok) {
      for (const f of report.failures) {
        console.error(`FAIL: ${f}`);
      }
    }
  }
  if (!report.ok) {
    process.exitCode = 1;
  }
}

const isCliEntry = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isCliEntry) {
  main().catch((err) => {
    console.error(err?.message || err);
    process.exit(1);
  });
}
