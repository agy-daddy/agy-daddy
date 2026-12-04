'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');

const HOST_ROOT = path.resolve(__dirname, '..');
const { sanitizeSvgMarkup, buildSafeSvgElement, mountSafeSvg } = require(path.join(HOST_ROOT, 'src', 'renderer', 'svg-sanitizer'));
const { createMockDocument } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
const { createHostRuntime } = require(path.join(HOST_ROOT, 'src', 'renderer', 'host-runtime'));
const { buildIsolatedWorldPluginScript } = require(path.join(HOST_ROOT, 'src', 'core', 'injector'));

function createXworldClient(doc, nonce) {
  const channelName = `__agy_xworld_${nonce}`;
  const pending = new Map();
  let seq = 0;
  doc.addEventListener(channelName, (ev) => {
    const detail = ev?.detail;
    if (!detail || detail.direction !== 'to-isolated') return;
    if (detail.reqId && pending.has(detail.reqId)) {
      const p = pending.get(detail.reqId);
      pending.delete(detail.reqId);
      if (detail.reply?.ok) p.resolve(detail.reply.value);
      else p.reject(new Error(detail.reply?.error || 'XWORLD_ERR'));
    }
  });
  return {
    send(payload) {
      const reqId = `req-${++seq}`;
      return new Promise((resolve, reject) => {
        pending.set(reqId, { resolve, reject });
        doc.dispatchEvent({ type: channelName, detail: { direction: 'to-main', reqId, ...payload } });
      });
    }
  };
}

const BYPASS_VECTORS = [
  {
    name: '<a> with decimal-entity javascript:',
    svg: '<svg xmlns="http://www.w3.org/2000/svg"><a href="jav&#97;script:alert(1)"><rect width="10" height="10"/></a></svg>'
  },
  {
    name: '<a> with hex-entity xlink:href javascript:',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><a xlink:href="&#x6a;avascript:alert(1)"><circle cx="5" cy="5" r="4"/></a></svg>'
  },
  {
    name: '<animate> with entity-encoded javascript:',
    svg: '<svg xmlns="http://www.w3.org/2000/svg"><a id="t"><rect width="10" height="10"/></a><animate href="#t" attributeName="href" values="&#106;avascript:alert(1)" dur="1s"/></svg>'
  },
  {
    name: '<animateTransform> / <animateMotion>',
    svg: '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/><animateTransform attributeName="transform" type="rotate" from="0" to="360" dur="1s"/></svg>'
  },
  {
    name: '<set> with hex-entity javascript:',
    svg: '<svg xmlns="http://www.w3.org/2000/svg"><use id="u" href="#x"/><set href="#u" attributeName="href" to="jav&#x61;script:alert(1)"/></svg>'
  },
  {
    name: '<foreignObject> with HTML/script payload',
    svg: '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject width="20" height="20"><body xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(1)"/></body></foreignObject></svg>'
  },
  {
    name: '<script> element',
    svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><circle cx="6" cy="6" r="4"/></svg>'
  },
  {
    name: 'on* event attribute (onload / onclick / onbegin)',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><circle cx="6" cy="6" r="4" onclick="alert(2)"/></svg>'
  },
  {
    name: 'style with url()',
    svg: '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" style="fill:url(https://evil.example/a)"/></svg>'
  },
  {
    name: 'style with CSS comment & hex-escaped url()',
    svg: '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" style="fill:\\75rl/*x*/(javascript:alert(1))"/></svg>'
  },
  {
    name: '<use> with external non-# href / xlink:href',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="https://evil.example/sprite.svg#x"/></svg>'
  },
  {
    name: 'fill attribute with external url()',
    svg: '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" fill="url(https://evil.example/p)"/></svg>'
  }
];

test('S7: sanitizeSvgMarkup rejects every bypass vector and preserves normal whitelisted icons', () => {
  for (const vec of BYPASS_VECTORS) {
    assert.equal(sanitizeSvgMarkup(vec.svg), '', `Expected vector rejected: ${vec.name}`);
    const doc = createMockDocument([]);
    assert.equal(buildSafeSvgElement(vec.svg, doc), null, `Expected DOM build rejected: ${vec.name}`);
  }

  const validComplexSvg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">',
    '<title>Status Icon</title>',
    '<defs>',
    '<linearGradient id="g1" x1="0" y1="0" x2="1" y2="1">',
    '<stop offset="0%" stop-color="#a78bfa"/>',
    '<stop offset="100%" stop-color="#7c3aed" stop-opacity="0.8"/>',
    '</linearGradient>',
    '<clipPath id="cp"><rect x="0" y="0" width="24" height="24" rx="4"/></clipPath>',
    '</defs>',
    '<g clip-path="url(#cp)" style="opacity:0.95">',
    '<path d="M4 12h16" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    '<circle cx="12" cy="12" r="5" fill="url(#g1)"/>',
    '<use href="#g1"/>',
    '</g>',
    '</svg>'
  ].join('');

  const cleaned = sanitizeSvgMarkup(validComplexSvg);
  assert.ok(cleaned.startsWith('<svg '), 'Valid SVG should pass whitelist');
  assert.ok(cleaned.includes('<linearGradient id="g1"'), 'linearGradient camelCase preserved');
  assert.ok(cleaned.includes('<clipPath id="cp">'), 'clipPath camelCase preserved');
  assert.ok(cleaned.includes('href="#g1"'), '# fragment href allowed');
  assert.ok(cleaned.includes('<title>Status Icon</title>'), 'title text preserved');

  // Unknown harmless attributes stripped while valid SVG structure kept
  const withUnknownAttr = '<svg width="14" height="14" data-evil="1"><circle cx="7" cy="7" r="5" foo="bar"/></svg>';
  const stripped = sanitizeSvgMarkup(withUnknownAttr);
  assert.ok(stripped.includes('<circle cx="7" cy="7" r="5"/>'));
  assert.equal(stripped.includes('data-evil'), false);
  assert.equal(stripped.includes('foo='), false);
});

test('S7: mountSafeSvg mounts via createElementNS + appendChild without innerHTML (using DOMParser when present)', () => {
  const doc = createMockDocument([]);
  const createdNs = [];
  const origCreate = doc.createElement.bind(doc);
  doc.createElementNS = (ns, tag) => {
    createdNs.push({ ns, tag });
    return origCreate(tag);
  };

  // Provide a fake DOMParser that returns a minimal DOM tree to test the DOMParser branch
  const makeFakeDomNode = (localName, attrs, childNodes = []) => ({
    nodeType: 1,
    localName,
    tagName: localName,
    namespaceURI: 'http://www.w3.org/2000/svg',
    attributes: Object.entries(attrs).map(([name, value]) => ({
      name,
      localName: name.includes(':') ? name.split(':')[1] : name,
      value
    })),
    childNodes
  });
  class FakeDOMParser {
    parseFromString(str) {
      if (str.includes('&#97;') || str.includes('alert(1)')) {
        const aNode = makeFakeDomNode('a', { href: 'javascript:alert(1)' }, [
          makeFakeDomNode('rect', { width: '10', height: '10' })
        ]);
        return {
          documentElement: makeFakeDomNode('svg', { width: '16', height: '16' }, [aNode]),
          getElementsByTagName: () => []
        };
      }
      const circleNode = makeFakeDomNode('circle', { cx: '8', cy: '8', r: '6', fill: 'currentColor' });
      return {
        documentElement: makeFakeDomNode('svg', { width: '16', height: '16', viewBox: '0 0 16 16' }, [circleNode]),
        getElementsByTagName: () => []
      };
    }
  }
  doc.defaultView = { DOMParser: FakeDOMParser };

  const container = doc.createElement('span');
  let innerHtmlSetterCalled = false;
  Object.defineProperty(container, 'innerHTML', {
    configurable: true,
    get() { return container.children.map((c) => c.outerHTML).join(''); },
    set() { innerHtmlSetterCalled = true; throw new Error('innerHTML must not be used'); }
  });

  const ok = mountSafeSvg(container, '<svg width="16" height="16"><circle cx="8" cy="8" r="6" fill="currentColor"/></svg>', doc);
  assert.equal(ok, true);
  assert.equal(innerHtmlSetterCalled, false);
  assert.equal(createdNs.length, 2);
  assert.deepEqual(createdNs[0], { ns: 'http://www.w3.org/2000/svg', tag: 'svg' });
  assert.deepEqual(createdNs[1], { ns: 'http://www.w3.org/2000/svg', tag: 'circle' });
  assert.match(container.innerHTML, /^<svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" fill="currentColor"><\/circle><\/svg>$/);

  // DOMParser decoded entity bypass must be rejected and container cleared
  const badOk = mountSafeSvg(container, '<svg><a href="jav&#97;script:alert(1)"><rect width="10" height="10"/></a></svg>', doc);
  assert.equal(badOk, false);
  assert.equal(container.children.length, 0);
});

test('S7: host-runtime topbar / rightSidebar / settingsPage & injector isolated-world reject all SVG bypasses', async () => {
  const doc = createMockDocument();
  const nonce = 's7-xworld-nonce';
  const host = createHostRuntime({
    document: doc,
    window: { location: { href: 'https://127.0.0.1:51410/' } },
    xworldNonce: nonce,
    anchorsRegistry: {
      schemaVersion: 1,
      anchors: {
        'topbar.rightCluster': { versions: [{ range: '>=2.0.0', selectors: ['[data-testid="toggle-aux-sidebar"]'] }] }
      }
    },
    pluginMeta: {
      'iso.s7': { id: 'iso.s7', displayName: 'Iso S7', settingsSchema: { fields: [] }, settingsValues: {} }
    }
  });
  const xclient = createXworldClient(doc, nonce);

  try {
    const unitRes = await xclient.send({
      action: 'topbar.registerUnit',
      pluginId: 'iso.s7',
      unit: {
        id: 'test-unit',
        label: 'S7',
        segments: [
          { iconSvg: '<svg width="12" height="12"><a href="jav&#97;script:alert(1)"><rect width="10" height="10"/></a></svg>', text: 'Bad' },
          { iconSvg: '<svg width="12" height="12"><circle cx="6" cy="6" r="4"/></svg>', text: 'Good' }
        ]
      }
    });
    assert.equal(unitRes.ok, true);
    const shadow = doc.getElementById('agy-daddy-host').shadowRoot;
    const unitBtn = shadow.querySelector('[data-agy-slot="unit:iso.s7:test-unit"]');
    assert.ok(unitBtn);
    const icons = unitBtn.querySelectorAll('.ag-unit-icon');
    assert.equal(icons.length, 1);
    assert.ok(icons[0].innerHTML.includes('<circle'));
    assert.equal(icons[0].innerHTML.includes('<a'), false);

    // Verify isolated-world script registration rejects entity-encoded bypasses synchronously
    const script = buildIsolatedWorldPluginScript('iso.s7', `
      module.exports = {
        mount(ctx) {
          globalThis.__s7Errors = [];
          const badPayloads = [
            '<svg><a href="jav&#97;script:alert(1)"><rect width="10" height="10"/></a></svg>',
            '<svg><animate values="&#106;avascript:alert(1)"/></svg>',
            '<svg><foreignObject><script>alert(1)</script></foreignObject></svg>',
            '<svg><rect style="fill:url(https://evil.example/x)"/></svg>'
          ];
          badPayloads.forEach((svg, idx) => {
            try {
              ctx.rightSidebar.registerEntry({ id: 'bad-' + idx, label: 'Bad', iconSvg: svg, onClick() {} });
            } catch (e) {
              globalThis.__s7Errors.push('rs:' + e.message);
            }
            try {
              ctx.settingsPage.register({ id: 'bad-sp-' + idx, title: 'Bad', iconSvg: svg });
            } catch (e) {
              globalThis.__s7Errors.push('sp:' + e.message);
            }
          });
        }
      };
    `, { xworldChannelName: '__agy_xworld_' + nonce, xworldNonce: nonce, bridgePort: 0, pluginToken: 'tok' });

    const sandbox = {
      document: doc,
      fetch: async () => ({ ok: true, json: async () => ({}) }),
      CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      console
    };
    sandbox.globalThis = sandbox;
    await vm.runInNewContext(script, sandbox);
    assert.equal(sandbox.__s7Errors.length, 8);
    assert.ok(sandbox.__s7Errors.every((m) => m.includes('INVALID_ICON')));
  } finally {
    host.dispose();
  }
});
