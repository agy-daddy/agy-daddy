'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const renderer = require('../src/renderer');
const { mountGithubSettingsSection, mount, dispose, SECTION_ID, STYLE_ID, PLUGIN_ID, SCOPED_CSS } = renderer;

function createMockElement(tagName) {
  const attrs = new Map();
  const children = [];
  const listeners = new Map();
  const el = {
    tagName: String(tagName || 'div').toUpperCase(),
    id: '',
    className: '',
    type: '',
    value: '',
    placeholder: '',
    selected: false,
    parentNode: null,
    children,
    shadowRoot: null,
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.children.indexOf(this);
      return idx >= 0 && idx + 1 < this.parentNode.children.length
        ? this.parentNode.children[idx + 1]
        : null;
    },
    set textContent(v) {
      this._text = String(v ?? '');
    },
    get textContent() {
      return this._text || children.map((c) => c.textContent).join('');
    },
    set innerHTML(v) {
      children.length = 0;
      this._text = '';
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
      if (k === 'id') this.id = String(v);
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    appendChild(child) {
      child.parentNode = this;
      children.push(child);
      return child;
    },
    insertBefore(child, ref) {
      child.parentNode = this;
      const idx = ref ? children.indexOf(ref) : -1;
      if (idx >= 0) children.splice(idx, 0, child);
      else children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx >= 0) children.splice(idx, 1);
      child.parentNode = null;
    },
    addEventListener(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
    },
    dispatchEvent(ev) {
      for (const fn of (listeners.get(ev.type) || [])) fn(ev);
    },
    closest(selector) {
      let cur = this;
      while (cur) {
        if (matches(cur, selector)) return cur;
        cur = cur.parentNode || null;
      }
      return null;
    },
    querySelector(selector) {
      return el.querySelectorAll(selector)[0] || null;
    },
    querySelectorAll(selector) {
      const out = [];
      const walk = (node) => {
        for (const c of node.children || []) {
          if (matches(c, selector)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
  };
  return el;
}

function matches(el, selector) {
  if (selector.startsWith('.')) {
    const cls = selector.slice(1);
    return String(el.className || '').split(/\s+/).includes(cls);
  }
  if (selector.startsWith('#')) {
    const bracket = selector.indexOf('[');
    if (bracket > 0) {
      const id = selector.slice(1, bracket);
      const attrMatch = selector.slice(bracket).match(/^\[([^=\]]+)="([^"]+)"\]$/);
      if (el.id !== id) return false;
      return attrMatch ? el.getAttribute(attrMatch[1]) === attrMatch[2] : true;
    }
    return el.id === selector.slice(1);
  }
  const attrMatch = selector.match(/^\[([^=\]]+)="([^"]+)"\]$/);
  if (attrMatch) {
    return el.getAttribute(attrMatch[1]) === attrMatch[2];
  }
  return false;
}

function buildSettingsDetailShadow() {
  const shadow = createMockElement('div');
  const viewRoot = createMockElement('div');
  viewRoot.id = 'agy-native-settings-root';
  const body = createMockElement('div');
  body.className = 'ag-sv-body';

  const header = createMockElement('div');
  header.id = 'agy-plugin-detail-header';
  header.setAttribute('data-detail-plugin-id', PLUGIN_ID);

  const formSection = createMockElement('section');
  formSection.className = 'ag-sv-section';
  const form = createMockElement('div');
  form.id = 'agy-plugin-detail-form';
  formSection.appendChild(form);

  const actionsSection = createMockElement('section');
  actionsSection.className = 'ag-sv-section';
  const actionsHead = createMockElement('div');
  actionsHead.className = 'ag-sv-section-head';
  const actionsCard = createMockElement('div');
  actionsCard.id = 'agy-plugin-detail-actions';
  actionsSection.appendChild(actionsHead);
  actionsSection.appendChild(actionsCard);

  body.appendChild(header);
  body.appendChild(formSection);
  body.appendChild(actionsSection);
  viewRoot.appendChild(body);
  shadow.appendChild(viewRoot);
  return { shadow, body, formSection, actionsSection };
}

test('renderer exports mount and dispose and mounts into #agy-native-settings-mount via real mount(ctx) path using bridge.post', async () => {
  assert.equal(typeof renderer.mount, 'function');
  assert.equal(typeof renderer.dispose, 'function');
  assert.equal(SCOPED_CSS.includes('#a78bfa'), false);
  assert.equal(SCOPED_CSS.includes('167, 139, 250'), false);

  const prevDoc = global.document;
  const bodyRoot = createMockElement('body');
  const nativeHost = createMockElement('div');
  nativeHost.id = 'agy-native-settings-mount';
  const { shadow, body, formSection, actionsSection } = buildSettingsDetailShadow();
  nativeHost.shadowRoot = shadow;
  bodyRoot.appendChild(nativeHost);

  global.document = {
    documentElement: { lang: 'zh-CN' },
    body: bodyRoot,
    createElement: (tag) => createMockElement(tag),
    querySelector: (sel) => bodyRoot.querySelector(sel)
  };

  try {
    const bridgePosts = [];
    // Isolated world ctx.bridge ONLY provides post() (no get())
    const ctx = {
      bridge: {
        post: async (path, payload) => {
          bridgePosts.push({ path, payload });
          if (path === '/config') {
            return {
              ok: true,
              defaultConfig: { mode: 'gh', patSource: 'keychain', hasKeychainSecret: false },
              projects: [
                { id: 'p1', repoPath: '/Users/demo/repo1', repo: 'agy-daddy/repo1', mode: 'pat', patSource: 'keychain', hasKeychainSecret: true },
                { id: 'p2', repoPath: '/Users/demo/repo2', repo: 'agy-daddy/repo2', mode: 'pat', patSource: 'env', envVar: 'GH_PAT_WORK', hasKeychainSecret: false }
              ]
            };
          }
          if (path === '/test-auth') {
            if (payload?.repo === 'agy-daddy/repo2') {
              return { ok: false, mode: 'pat', source: 'env', ready: false, errorCode: 'PAT_MISSING', hint: 'Env var GH_PAT_WORK is not set' };
            }
            return { ok: true, mode: 'pat', source: 'keychain', ready: true, login: 'hubo', scopes: ['repo'] };
          }
          return {
            ok: true,
            defaultConfig: { mode: 'gh', patSource: 'keychain', hasKeychainSecret: true },
            projects: []
          };
        }
      }
    };

    await mount(ctx);
    await new Promise((r) => setTimeout(r, 15));

    const section = shadow.querySelector(`#${SECTION_ID}`);
    assert.ok(section, 'mount(ctx) must inject #agy-github-settings-section into #agy-native-settings-mount shadowRoot');
    assert.ok(shadow.querySelector(`#${STYLE_ID}`), 'mount(ctx) must inject scoped style');

    // Must be inserted as a sibling section between formSection and actionsSection (NOT inside actionsSection)
    assert.equal(section.parentNode, body);
    assert.equal(body.children.indexOf(section), body.children.indexOf(formSection) + 1);
    assert.equal(body.children.indexOf(actionsSection), body.children.indexOf(section) + 1);

    // Must load /config via bridge.post
    assert.equal(bridgePosts.some((c) => c.path === '/config'), true);

    // Edit button on env project must be localized in zh-CN (not hardcoded 'Edit')
    const editBtnP2 = section.querySelector('[data-gh-edit-project="p2"]');
    assert.ok(editBtnP2);
    assert.equal(editBtnP2.textContent, '编辑');

    // Default PAT input must be masked password input
    const defaultPatInput = section.querySelector('[data-gh-default-pat-input="true"]');
    assert.equal(defaultPatInput.type, 'password');
    assert.equal(defaultPatInput.getAttribute('autocomplete'), 'off');

    // Test connectivity success feedback
    const testBtn1 = section.querySelector('[data-gh-test-project="p1"]');
    testBtn1.dispatchEvent({ type: 'click' });
    await new Promise((r) => setTimeout(r, 10));
    const fb1 = section.querySelector('[data-gh-feedback="true"]');
    assert.ok(fb1);
    assert.equal(fb1.textContent.includes('hubo'), true);

    // Test connectivity PAT_MISSING Dock env hint
    const testBtn2 = section.querySelector('[data-gh-test-project="p2"]');
    testBtn2.dispatchEvent({ type: 'click' });
    await new Promise((r) => setTimeout(r, 10));
    const fb2 = section.querySelector('[data-gh-feedback="true"]');
    assert.equal(fb2.getAttribute('data-tone'), 'error');
    assert.equal(fb2.textContent.includes('PAT_MISSING'), true);
    assert.equal(fb2.textContent.includes('Dock'), true);

    // dispose() must cleanly remove section and style
    dispose();
    assert.equal(shadow.querySelector(`#${SECTION_ID}`), null);
    assert.equal(shadow.querySelector(`#${STYLE_ID}`), null);
  } finally {
    dispose();
    global.document = prevDoc;
  }
});

test('mount(ctx) also injects into modal #agy-daddy-host shadowRoot and surfaces bridge error responses', async () => {
  const prevDoc = global.document;
  const bodyRoot = createMockElement('body');
  const modalHost = createMockElement('div');
  modalHost.id = 'agy-daddy-host';
  const { shadow } = buildSettingsDetailShadow();
  modalHost.shadowRoot = shadow;
  bodyRoot.appendChild(modalHost);

  global.document = {
    documentElement: { lang: 'en' },
    body: bodyRoot,
    createElement: (tag) => createMockElement(tag),
    querySelector: (sel) => bodyRoot.querySelector(sel)
  };

  try {
    const ctx = {
      bridge: {
        post: async (path) => {
          if (path === '/config') {
            return {
              ok: true,
              defaultConfig: { mode: 'gh', patSource: 'keychain', hasKeychainSecret: false },
              projects: []
            };
          }
          if (path === '/keychain/set') {
            return { ok: false, error: 'KEYCHAIN_UNAVAILABLE: OS keychain unavailable' };
          }
          return { ok: true, defaultConfig: {}, projects: [] };
        }
      }
    };

    await mount(ctx);
    await new Promise((r) => setTimeout(r, 15));

    const section = shadow.querySelector(`#${SECTION_ID}`);
    assert.ok(section, 'mount(ctx) must also inject into modal #agy-daddy-host shadowRoot');

    const patInput = section.querySelector('[data-gh-default-pat-input="true"]');
    patInput.value = 'ghp_test1234567890';
    patInput.dispatchEvent({ type: 'input' });

    const saveBtn = section.querySelector('[data-gh-default-pat-save="true"]');
    saveBtn.dispatchEvent({ type: 'click' });
    await new Promise((r) => setTimeout(r, 10));

    const fb = section.querySelector('[data-gh-feedback="true"]');
    assert.ok(fb);
    assert.equal(fb.getAttribute('data-tone'), 'error');
    assert.equal(fb.textContent.includes('KEYCHAIN_UNAVAILABLE'), true);
  } finally {
    dispose();
    global.document = prevDoc;
  }
});

test('mount(ctx) handles async ctx.state.get without repeating RPCs on every render', async () => {
  const prevDoc = global.document;
  const bodyRoot = createMockElement('body');
  const nativeHost = createMockElement('div');
  nativeHost.id = 'agy-native-settings-mount';
  const { shadow } = buildSettingsDetailShadow();
  nativeHost.shadowRoot = shadow;
  bodyRoot.appendChild(nativeHost);

  global.document = {
    documentElement: { lang: 'zh-CN' },
    body: bodyRoot,
    createElement: (tag) => createMockElement(tag),
    querySelector: (sel) => bodyRoot.querySelector(sel)
  };

  try {
    let stateGetCalls = 0;
    let localeListener = null;
    const ctx = {
      state: {
        get: async (key) => {
          stateGetCalls += 1;
          if (key === 'state:host.locale@1') return { locale: 'en' };
          return null;
        },
        subscribe: (_key, fn) => {
          localeListener = fn;
          return () => { localeListener = null; };
        }
      },
      bridge: {
        post: async () => ({
          ok: true,
          defaultConfig: { mode: 'gh', patSource: 'keychain', hasKeychainSecret: false },
          projects: []
        })
      }
    };

    await mount(ctx);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(stateGetCalls, 1, 'ctx.state.get must only be called once at mount, never per t() call');

    const section = shadow.querySelector(`#${SECTION_ID}`);
    assert.ok(section.textContent.includes('Per-Project Auth & Credentials'));

    if (typeof localeListener === 'function') {
      localeListener({ locale: 'zh-CN' });
    }
    assert.ok(section.textContent.includes('项目级认证与安全凭证'));
  } finally {
    dispose();
    global.document = prevDoc;
  }
});

test('mountGithubSettingsSection backward-compatible direct helper still works', async () => {
  const prevDoc = global.document;
  const { shadow } = buildSettingsDetailShadow();
  global.document = {
    documentElement: { lang: 'zh-CN' },
    createElement: (tag) => createMockElement(tag)
  };

  try {
    const section = mountGithubSettingsSection(shadow, {
      locale: 'zh-CN',
      bridge: {
        post: async () => ({
          ok: true,
          defaultConfig: { mode: 'gh', patSource: 'keychain', hasKeychainSecret: false },
          projects: []
        })
      }
    });
    assert.ok(section);
    assert.equal(section.id, SECTION_ID);
    await new Promise((r) => setTimeout(r, 10));
  } finally {
    global.document = prevDoc;
  }
});

test('AGYD-153: data-agy-shared-dom-signal=1 eliminates document.body MutationObserver and unsubscribes cleanly on dispose', async () => {
  const prevDoc = global.document;
  const prevMO = global.MutationObserver;
  const observers = [];
  class SpyMO {
    constructor(cb) {
      this.cb = cb;
      this.observed = [];
      this.disconnected = false;
      observers.push(this);
    }
    observe(target, opts) {
      this.observed.push({ target, opts });
    }
    disconnect() {
      this.disconnected = true;
    }
  }
  global.MutationObserver = SpyMO;

  const bodyRoot = createMockElement('body');
  const docEl = createMockElement('html');
  docEl.lang = 'en';
  docEl.setAttribute('data-agy-shared-dom-signal', '1');
  global.document = {
    documentElement: docEl,
    body: bodyRoot,
    createElement: (tag) => createMockElement(tag),
    querySelector: (sel) => bodyRoot.querySelector(sel)
  };

  const domListeners = new Set();
  let unsubscribed = false;
  try {
    const ctx = {
      events: {
        on: (topic, fn) => {
          if (topic === 'host:dom-mutated@1') domListeners.add(fn);
          return () => {
            domListeners.delete(fn);
            unsubscribed = true;
          };
        }
      },
      bridge: {
        post: async () => ({
          ok: true,
          defaultConfig: { mode: 'gh', patSource: 'keychain', hasKeychainSecret: false },
          projects: []
        })
      }
    };

    await mount(ctx);
    assert.equal(
      observers.some((o) => o.observed.some((r) => r.target === bodyRoot)),
      false,
      'With data-agy-shared-dom-signal=1, github must create 0 document.body MutationObservers'
    );
    assert.equal(domListeners.size, 1, 'github must subscribe to host:dom-mutated@1');

    // Dynamically mount #agy-native-settings-mount and trigger host:dom-mutated@1
    const nativeHost = createMockElement('div');
    nativeHost.id = 'agy-native-settings-mount';
    const { shadow } = buildSettingsDetailShadow();
    nativeHost.shadowRoot = shadow;
    bodyRoot.appendChild(nativeHost);

    for (const fn of domListeners) fn({ structural: true, chat: false, roots: [] });
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(shadow.querySelector(`#${SECTION_ID}`), 'host:dom-mutated@1 structural event must trigger sync() and inject section');

    dispose();
    assert.equal(unsubscribed, true, 'dispose() must unsubscribe from host:dom-mutated@1');
    assert.equal(domListeners.size, 0);
    assert.equal(observers.every((o) => o.disconnected), true, 'All local shadowObservers must disconnect on dispose()');
  } finally {
    dispose();
    global.document = prevDoc;
    global.MutationObserver = prevMO;
  }
});
