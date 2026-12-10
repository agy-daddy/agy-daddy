#!/usr/bin/env node
/**
 * Zero-dependency Headless Chromium CDP browser/page wrapper.
 * Reuses agy-daddy-host's CdpClient and chrome-cdp-harness so Web/Remote E2E
 * suites run across Linux/macOS/Windows without external Playwright/Puppeteer deps.
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');

const { CdpClient, fetchHttpJsonLoopback } = require(
  path.join(ROOT_DIR, 'agy-daddy-host/src/core/cdp.js'),
);
const {
  sleep,
  waitFor,
  findChromeBinary,
  launchHeadlessChrome,
  attachCdpErrorCollector,
} = require(path.join(ROOT_DIR, 'agy-daddy-host/test/e2e/helpers/chrome-cdp-harness.js'));

const KEY_DEFS = {
  Escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  Enter: { key: 'Enter', code: 'Enter', keyCode: 13 },
  Tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
};

function serializeEval(fn, arg) {
  const fnSource = typeof fn === 'function' ? fn.toString() : String(fn);
  if (arg === undefined) {
    return `(${fnSource})()`;
  }
  return `(${fnSource})(${JSON.stringify(arg)})`;
}

async function evalInPage(cdp, fn, arg) {
  const res = await cdp.send('Runtime.evaluate', {
    expression: serializeEval(fn, arg),
    returnByValue: true,
    awaitPromise: true,
  });
  if (res.exceptionDetails) {
    const desc =
      res.exceptionDetails.exception?.description ||
      res.exceptionDetails.text ||
      'Runtime.evaluate exception';
    throw new Error(desc);
  }
  return res.result ? res.result.value : undefined;
}

function createPageWrapper(browserWs, port, targetId, cdp) {
  const collector = attachCdpErrorCollector(cdp);
  let closed = false;

  const page = {
    get consoleErrors() {
      return collector.consoleErrors;
    },
    get pageErrors() {
      return collector.pageerrors;
    },
    clearErrors() {
      collector.clear();
    },
    async evaluate(fn, arg) {
      return evalInPage(cdp, fn, arg);
    },
    async waitForTimeout(ms) {
      await sleep(ms);
    },
    async goto(url, { timeout = 20000 } = {}) {
      let loadFired = false;
      const ws = cdp.ws;
      const onMsg = (ev) => {
        try {
          const m = JSON.parse(String(ev.data));
          if (m.method === 'Page.loadEventFired') {
            loadFired = true;
          }
        } catch {
          // ignore
        }
      };
      ws?.addEventListener('message', onMsg);
      try {
        await cdp.send('Page.navigate', { url });
        const ok = await waitFor(() => loadFired, timeout, 25);
        if (!ok) {
          throw new Error(`Timed out waiting for Page.loadEventFired on ${url}`);
        }
        // Allow initial microtasks/fetches/render to settle
        await sleep(250);
      } finally {
        try {
          ws?.removeEventListener('message', onMsg);
        } catch {
          // ignore
        }
      }
    },
    async waitForSelector(selector, { timeout = 15000 } = {}) {
      const found = await waitFor(async () => {
        return evalInPage(
          cdp,
          (sel) => {
            const el = document.querySelector(sel);
            if (!el) return false;
            const style = window.getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden') return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 || r.height > 0;
          },
          selector,
        ).catch(() => false);
      }, timeout, 50);
      if (!found) {
        throw new Error(`Timed out (${timeout}ms) waiting for selector: ${selector}`);
      }
    },
    async waitForFunction(fn, arg, { timeout = 15000 } = {}) {
      const ok = await waitFor(
        () => evalInPage(cdp, fn, arg).catch(() => false),
        timeout,
        50,
      );
      if (!ok) {
        throw new Error(`Timed out (${timeout}ms) waiting for predicate`);
      }
    },
    async click(selector, { timeout = 10000 } = {}) {
      await page.waitForSelector(selector, { timeout });
      const pt = await evalInPage(
        cdp,
        (sel) => {
          const el = document.querySelector(sel);
          if (!el) return null;
          el.scrollIntoView({ block: 'center', inline: 'center' });
          const r = el.getBoundingClientRect();
          return {
            x: r.left + r.width / 2,
            y: r.top + r.height / 2,
            disabled: Boolean(el.disabled),
          };
        },
        selector,
      );
      if (!pt) {
        throw new Error(`Element not found for click: ${selector}`);
      }
      if (pt.disabled) {
        throw new Error(`Element is disabled for click: ${selector}`);
      }
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: pt.x,
        y: pt.y,
      });
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: pt.x,
        y: pt.y,
        button: 'left',
        clickCount: 1,
      });
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: pt.x,
        y: pt.y,
        button: 'left',
        clickCount: 1,
      });
    },
    async fill(selector, value, { timeout = 10000 } = {}) {
      await page.waitForSelector(selector, { timeout });
      await evalInPage(
        cdp,
        ({ sel, val }) => {
          const el = document.querySelector(sel);
          if (!el) throw new Error(`Element not found for fill: ${sel}`);
          el.focus();
          const proto =
            el.tagName === 'TEXTAREA'
              ? HTMLTextAreaElement.prototype
              : HTMLInputElement.prototype;
          const desc = Object.getOwnPropertyDescriptor(proto, 'value');
          if (desc && typeof desc.set === 'function') {
            desc.set.call(el, val);
          } else {
            el.value = val;
          }
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        },
        { sel: selector, val: String(value) },
      );
    },
    async selectOption(selector, value, { timeout = 10000 } = {}) {
      await page.waitForSelector(selector, { timeout });
      await evalInPage(
        cdp,
        ({ sel, val }) => {
          const el = document.querySelector(sel);
          if (!el) throw new Error(`Select element not found: ${sel}`);
          el.value = val;
          el.dispatchEvent(new Event('change', { bubbles: true }));
        },
        { sel: selector, val: String(value) },
      );
    },
    async pressKey(keyName) {
      const def = KEY_DEFS[keyName] || {
        key: keyName,
        code: keyName,
        keyCode: keyName.length === 1 ? keyName.charCodeAt(0) : 0,
      };
      await cdp.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: def.key,
        code: def.code,
        windowsVirtualKeyCode: def.keyCode,
        nativeVirtualKeyCode: def.keyCode,
      });
      await cdp.send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: def.key,
        code: def.code,
        windowsVirtualKeyCode: def.keyCode,
        nativeVirtualKeyCode: def.keyCode,
      });
    },
    async screenshot({ path: outPath }) {
      const res = await cdp.send('Page.captureScreenshot', { format: 'png' });
      const buf = Buffer.from(res.data, 'base64');
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, buf);
    },
    async close() {
      if (closed) return;
      closed = true;
      collector.detach();
      try {
        cdp.close();
      } catch {
        // ignore
      }
      try {
        await browserWs.send('Target.closeTarget', { targetId }).catch(() => {});
      } catch {
        // ignore
      }
    },
  };

  return page;
}

export async function launchCdpBrowser(options = {}) {
  findChromeBinary();
  const chrome = await launchHeadlessChrome({ timeoutMs: options.timeoutMs || 20000 });
  const contexts = new Set();

  return {
    pid: chrome.pid,
    port: chrome.port,
    async newContext({ viewport = { width: 1280, height: 800 }, colorScheme = 'light', initScript = null } = {}) {
      const { browserContextId } = await chrome.browserWs.send('Target.createBrowserContext', {
        disposeOnDetach: true,
      });
      contexts.add(browserContextId);
      const pages = new Set();

      const ctx = {
        async newPage() {
          const { targetId } = await chrome.browserWs.send('Target.createTarget', {
            url: 'about:blank',
            browserContextId,
          });
          const targetInfo = await waitFor(async () => {
            const list = await fetchHttpJsonLoopback(chrome.port, '/json/list', 2000).catch(() => []);
            return (list || []).find((t) => t.id === targetId && t.type === 'page') || null;
          }, 8000, 30);
          if (!targetInfo || !targetInfo.webSocketDebuggerUrl) {
            throw new Error(`Failed to resolve CDP page target ${targetId}`);
          }
          const cdp = new CdpClient(targetInfo.webSocketDebuggerUrl, { timeoutMs: 10000 });
          await cdp.connect();
          await cdp.send('Page.enable');
          await cdp.send('Runtime.enable');
          await cdp.send('DOM.enable');
          await cdp.send('Emulation.setDeviceMetricsOverride', {
            width: viewport.width,
            height: viewport.height,
            deviceScaleFactor: 1,
            mobile: viewport.width < 600,
          });
          await cdp.send('Emulation.setEmulatedMedia', {
            features: [{ name: 'prefers-color-scheme', value: colorScheme }],
          });
          if (initScript) {
            await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
              source: typeof initScript === 'function' ? `(${initScript.toString()})()` : String(initScript),
            });
          }
          const page = createPageWrapper(chrome.browserWs, chrome.port, targetId, cdp);
          pages.add(page);
          return page;
        },
        async close() {
          for (const p of pages) {
            await p.close().catch(() => {});
          }
          pages.clear();
          if (contexts.has(browserContextId)) {
            contexts.delete(browserContextId);
            await chrome.browserWs
              .send('Target.disposeBrowserContext', { browserContextId })
              .catch(() => {});
          }
        },
      };

      return ctx;
    },
    async close() {
      for (const id of [...contexts]) {
        await chrome.browserWs
          .send('Target.disposeBrowserContext', { browserContextId: id })
          .catch(() => {});
      }
      contexts.clear();
      await chrome.close();
    },
  };
}
