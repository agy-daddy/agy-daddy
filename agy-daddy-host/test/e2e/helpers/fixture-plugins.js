'use strict';

const fs = require('node:fs');
const path = require('node:path');

function createBridgePanelFixturePlugin(rootDir, id = 'agy-e2e.bridge') {
  const dir = path.join(rootDir, id);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });

  const manifest = {
    schemaVersion: 1,
    id,
    name: id,
    displayName: 'E2E Bridge Panel',
    publisher: 'agy-e2e',
    version: '1.0.0',
    engines: { agyDaddy: '>=0.1.0' },
    world: 'isolated',
    main: './src/node.js',
    renderer: './src/renderer.js',
    permissions: ['dom:read', 'dom:write', 'bridge:route']
  };
  fs.writeFileSync(path.join(dir, 'agy-plugin.json'), JSON.stringify(manifest, null, 2), 'utf8');

  const nodeCode = `'use strict';
let stopRoute = null;
async function activate(host) {
  stopRoute = await host.bridge.registerRoute('/e2e-echo', async (body) => ({
    ok: true,
    echo: String(body?.msg || ''),
    pid: process.pid
  }));
}
async function deactivate() {
  if (typeof stopRoute === 'function') {
    try { stopRoute(); } catch {}
    stopRoute = null;
  }
}
module.exports = { activate, deactivate };
`;
  fs.writeFileSync(path.join(dir, 'src', 'node.js'), nodeCode, 'utf8');

  const rendererCode = `'use strict';
let disposers = [];

function mount(ctx) {
  let clickCount = 0;
  let lastEcho = '';
  let panelBody = null;

  function renderPanel(bodyNode) {
    if (!bodyNode) return;
    panelBody = bodyNode;
    const doc = bodyNode.ownerDocument || globalThis.document;
    bodyNode.innerHTML = '';

    const box = doc.createElement('div');
    box.id = 'e2e-bridge-panel-box';
    box.setAttribute('data-clicks', String(clickCount));
    box.setAttribute('data-echo', lastEcho);
    box.textContent = 'clicks=' + clickCount + ';echo=' + lastEcho;
    bodyNode.appendChild(box);
  }

  const popover = ctx.topbar.registerPopover({
    id: 'e2e-bridge-popover',
    anchorId: 'e2e-bridge-unit',
    title: 'E2E Bridge Panel',
    render(bodyNode) {
      renderPanel(bodyNode);
    }
  });

  const stopUnit = ctx.topbar.registerUnit({
    id: 'e2e-bridge-unit',
    order: 91,
    label: 'E2E-Bridge',
    tone: 'accent',
    async onClick() {
      clickCount += 1;
      const res = await ctx.bridge.post('/e2e-echo', { msg: 'hello-cdp-' + clickCount });
      lastEcho = String(res?.echo || '');
      await popover.toggle(true);
      if (panelBody) renderPanel(panelBody);
    }
  });

  const anchorUnsub = ctx.anchors.observe('composer.root', (el) => {
    const doc = el?.ownerDocument || globalThis.document;
    if (!doc) return;
    const existing = doc.getElementById('e2e-bridge-anchor-marker');
    if (existing) return;
    const marker = doc.createElement('span');
    marker.id = 'e2e-bridge-anchor-marker';
    marker.setAttribute('data-agy-e2e-plugin', 'agy-e2e.bridge');
    marker.style.display = 'none';
    el.appendChild(marker);
  });

  disposers.push(
    () => { try { stopUnit(); } catch {} },
    () => { try { popover?.dispose?.(); } catch {} },
    () => { try { anchorUnsub?.(); } catch {} },
    () => {
      try {
        const el = globalThis.document?.getElementById?.('e2e-bridge-anchor-marker');
        if (el) el.remove();
      } catch {}
    }
  );
}

function dispose() {
  for (const fn of disposers.splice(0)) {
    try { if (typeof fn === 'function') fn(); } catch {}
  }
}

module.exports = { mount, dispose };
`;
  fs.writeFileSync(path.join(dir, 'src', 'renderer.js'), rendererCode, 'utf8');

  return {
    id,
    trustLevel: 'T0',
    grantedPermissions: manifest.permissions,
    installPath: dir,
    enabled: true
  };
}

function createMainWorldFixturePlugin(rootDir, id = 'agy-e2e.main') {
  const dir = path.join(rootDir, id);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });

  const manifest = {
    schemaVersion: 1,
    id,
    name: id,
    displayName: 'E2E Main World',
    publisher: 'agy-e2e',
    version: '1.0.0',
    engines: { agyDaddy: '>=0.1.0' },
    world: 'main',
    main: './src/node.js',
    renderer: './src/renderer.js',
    permissions: ['dom:read', 'dom:write', 'page:main-world']
  };
  fs.writeFileSync(path.join(dir, 'agy-plugin.json'), JSON.stringify(manifest, null, 2), 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'node.js'), 'module.exports = { activate() {}, deactivate() {} };\n', 'utf8');

  const rendererCode = `'use strict';
let disposers = [];

function mount(ctx) {
  let clicks = 0;
  const stopUnit = ctx.topbar.registerUnit({
    id: 'e2e-main-unit',
    order: 92,
    label: 'E2E-Main',
    tone: 'neutral',
    onClick() {
      clicks += 1;
      globalThis.__AGY_E2E_MAIN_CLICKS__ = clicks;
    }
  });

  const doc = globalThis.document;
  if (doc?.body) {
    const old = doc.getElementById('e2e-main-world-marker');
    if (old) old.remove();
    const marker = doc.createElement('div');
    marker.id = 'e2e-main-world-marker';
    marker.setAttribute('data-agy-e2e-plugin', 'agy-e2e.main');
    marker.style.display = 'none';
    doc.body.appendChild(marker);
    globalThis.__AGY_E2E_MAIN_MOUNTED__ = true;
  }

  disposers.push(
    () => { try { stopUnit(); } catch {} },
    () => {
      try {
        const el = globalThis.document?.getElementById?.('e2e-main-world-marker');
        if (el) el.remove();
        delete globalThis.__AGY_E2E_MAIN_MOUNTED__;
        delete globalThis.__AGY_E2E_MAIN_CLICKS__;
      } catch {}
    }
  );
}

function dispose() {
  for (const fn of disposers.splice(0)) {
    try { if (typeof fn === 'function') fn(); } catch {}
  }
}

module.exports = { mount, dispose };
`;
  fs.writeFileSync(path.join(dir, 'src', 'renderer.js'), rendererCode, 'utf8');

  return {
    id,
    trustLevel: 'T0',
    grantedPermissions: manifest.permissions,
    installPath: dir,
    enabled: true
  };
}

module.exports = {
  createBridgePanelFixturePlugin,
  createMainWorldFixturePlugin
};
