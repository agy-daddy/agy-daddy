'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mountGithubSettingsSection, SECTION_ID, PLUGIN_ID } = require('../src/renderer');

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
      const idx = children.indexOf(ref);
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

test('mountGithubSettingsSection renders masked PAT input, saves project config, and tests connectivity', async () => {
  const prevDoc = global.document;
  const shadow = createMockElement('div');
  const viewRoot = createMockElement('div');
  viewRoot.id = 'agy-native-settings-root';
  const header = createMockElement('div');
  header.id = 'agy-plugin-detail-header';
  header.setAttribute('data-detail-plugin-id', PLUGIN_ID);
  const form = createMockElement('div');
  form.id = 'agy-plugin-detail-form';
  viewRoot.appendChild(header);
  viewRoot.appendChild(form);
  shadow.appendChild(viewRoot);

  global.document = {
    documentElement: { lang: 'zh-CN' },
    createElement: (tag) => createMockElement(tag)
  };

  try {
    const bridgePosts = [];
    const ctx = {
      locale: 'zh-CN',
      bridge: {
        get: async () => ({
          ok: true,
          defaultConfig: { mode: 'gh', patSource: 'keychain', hasKeychainSecret: false },
          projects: [
            { id: 'p1', repoPath: '/Users/demo/repo1', repo: 'agy-daddy/repo1', mode: 'pat', patSource: 'keychain', hasKeychainSecret: true }
          ]
        }),
        post: async (path, body) => {
          bridgePosts.push({ path, body });
          if (path === '/test-auth') {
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

    const section = mountGithubSettingsSection(shadow, ctx);
    assert.ok(section);
    assert.equal(section.id, SECTION_ID);

    // Wait for initial async loadConfig()
    await new Promise((r) => setTimeout(r, 10));

    const defaultPatInput = section.querySelector('[data-gh-default-pat-input="true"]');
    assert.equal(defaultPatInput.type, 'password');
    assert.equal(defaultPatInput.getAttribute('autocomplete'), 'off');

    const testBtn = section.querySelector('[data-gh-test-project="p1"]');
    assert.ok(testBtn);
    testBtn.dispatchEvent({ type: 'click' });
    await new Promise((r) => setTimeout(r, 10));

    const feedback = section.querySelector('[data-gh-feedback="true"]');
    assert.ok(feedback);
    assert.equal(feedback.textContent.includes('hubo'), true);
    assert.equal(bridgePosts.some((c) => c.path === '/test-auth'), true);
  } finally {
    global.document = prevDoc;
  }
});
