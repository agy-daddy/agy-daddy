// @ts-check
'use strict';

const { EventEmitter } = require('node:events');
const {
  createNativeI18nEarlyScript,
  isNativeI18nMainUrl,
  normalizeNativeI18nOptions,
  transformNativeI18nMain
} = require('./native-i18n');

class NativeI18nInterceptor extends EventEmitter {
  constructor(client, options = {}) {
    super();
    this.client = client;
    this.options = normalizeNativeI18nOptions(options);
    this.installed = false;
    this.transformed = false;
    this.earlyInitialized = false;
    this.failed = false;
    this.reloads = 0;
    this.lastReason = this.options.active ? 'pending' : (this.options.enabled ? 'unsupported-version' : 'disabled');
    this.inFlight = new Map();
    this.onRequestPaused = (params) => {
      void this.handleRequestPaused(params);
    };
  }

  report(type, detail = {}) {
    this.emit('diagnostic', { type, at: new Date().toISOString(), ...detail });
  }

  fail(reason, detail = {}) {
    this.failed = true;
    this.lastReason = reason;
    this.report('fallback', { reason, ...detail });
  }

  async install() {
    if (this.installed || !this.options.enabled) return this.snapshot();
    this.installed = true;
    this.client.on('Fetch.requestPaused', this.onRequestPaused);
    if (!this.options.supported) {
      this.fail('unsupported-version', { version: this.options.antigravityVersion });
      return this.snapshot();
    }
    try {
      const registered = await this.client.send('Page.addScriptToEvaluateOnNewDocument', {
        source: createNativeI18nEarlyScript(this.options),
        worldName: '',
        runImmediately: true
      });
      this.earlyScriptId = String(registered?.identifier || '');
      await this.client.send('Network.enable');
      await this.client.send('Network.setCacheDisabled', { cacheDisabled: true });
      await this.client.send('Fetch.enable', {
        patterns: [
          { urlPattern: 'http://127.0.0.1:*/main.js*', requestStage: 'Response' },
          { urlPattern: 'http://localhost:*/main.js*', requestStage: 'Response' }
        ],
        handleAuthRequests: false
      });
      this.report('installed', { version: this.options.antigravityVersion });
    } catch (err) {
      this.fail('interceptor-install-failed', { error: err?.message || String(err) });
    }
    return this.snapshot();
  }

  async handleRequestPaused(params = {}) {
    const requestId = String(params.requestId || '');
    if (!requestId || this.inFlight.has(requestId)) return;
    if (!isNativeI18nMainUrl(params.request?.url) || this.failed) {
      try {
        await this.client.send('Fetch.continueRequest', { requestId });
      } catch (err) {
        this.report('continue-failed', { requestId, error: err?.message || String(err) });
      }
      return;
    }
    const operation = (async () => {
      try {
        const response = await this.client.send('Fetch.getResponseBody', { requestId });
        const source = Buffer.from(String(response?.body || ''), response?.base64Encoded ? 'base64' : 'utf8').toString('utf8');
        const transformed = transformNativeI18nMain(source, this.options);
        if (!transformed.ok || !transformed.changed) {
          this.fail(transformed.reason || 'transform-failed', {
            url: params.request.url,
            sourceBytes: Buffer.byteLength(source)
          });
          await this.client.send('Fetch.continueRequest', { requestId });
          return;
        }
        const responseHeaders = Array.isArray(params.responseHeaders)
          ? params.responseHeaders.filter((header) => !/^(?:content-length|content-encoding|transfer-encoding)$/i.test(String(header?.name || '')))
          : undefined;
        await this.client.send('Fetch.fulfillRequest', {
          requestId,
          responseCode: Number(params.responseStatusCode) || 200,
          ...(responseHeaders ? { responseHeaders } : {}),
          ...(params.responseStatusText ? { responsePhrase: params.responseStatusText } : {}),
          body: Buffer.from(transformed.source, 'utf8').toString('base64')
        });
        this.transformed = true;
        this.lastReason = this.earlyInitialized ? 'active' : 'response-adapted';
        this.report('response-adapted', { bytes: Buffer.byteLength(source), version: this.options.antigravityVersion });
      } catch (err) {
        this.fail('response-interception-failed', { error: err?.message || String(err) });
        try { await this.client.send('Fetch.continueRequest', { requestId }); } catch {}
      }
    })();
    this.inFlight.set(requestId, operation);
    try {
      await operation;
    } finally {
      this.inFlight.delete(requestId);
    }
  }

  async ensureEarlyInitialization() {
    if (!this.options.active || this.failed) return { ready: false, reason: this.lastReason };
    let probe;
    try {
      probe = await this.client.evaluate(`(() => ({
        readyState: document.readyState,
        boot: window.__AGY_NATIVE_I18N_BOOT__ ? {
          gateRead: window.__AGY_NATIVE_I18N_BOOT__.gateRead,
          shimInstalled: window.__AGY_NATIVE_I18N_BOOT__.shimInstalled,
          catalogState: window.__AGY_NATIVE_I18N_BOOT__.catalogState,
          devModeUsed: window.__AGY_NATIVE_I18N_BOOT__.devModeUsed
        } : null
      }))()`);
    } catch (err) {
      return { ready: false, reason: 'probe-failed', error: err?.message || String(err) };
    }
    if (!probe || typeof probe.readyState !== 'string') return { ready: false, reason: 'probe-unavailable' };
    if (this.transformed && probe.boot?.gateRead === true && probe.boot?.shimInstalled === true) {
      this.earlyInitialized = true;
      this.lastReason = 'active';
      this.report('active', { catalogState: probe.boot.catalogState, devModeUsed: probe.boot.devModeUsed });
      return { ready: true, reason: 'active' };
    }
    if (this.reloads > 0) {
      this.fail('early-initialization-not-observed');
      return { ready: false, reason: this.lastReason };
    }
    this.reloads += 1;
    this.report('single-reload', { readyState: probe.readyState });
    return { ready: false, reason: 'reload-required', reload: true };
  }

  async verifyActive(timeoutMs = 8000) {
    if (this.failed || !this.options.active) return false;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline && !this.failed) {
      const boot = await this.client.evaluate(`window.__AGY_NATIVE_I18N_BOOT__ ? ({
        gateRead: window.__AGY_NATIVE_I18N_BOOT__.gateRead,
        shimInstalled: window.__AGY_NATIVE_I18N_BOOT__.shimInstalled,
        catalogState: window.__AGY_NATIVE_I18N_BOOT__.catalogState
      }) : null`).catch(() => null);
      if (this.transformed && boot?.gateRead && boot?.shimInstalled) {
        this.earlyInitialized = true;
        this.lastReason = 'active';
        this.report('active', { catalogState: boot.catalogState });
        return true;
      }
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    this.fail('early-initialization-not-observed');
    return false;
  }

  snapshot() {
    return {
      enabled: this.options.enabled,
      supported: this.options.supported,
      active: this.options.active && this.transformed && !this.failed && this.earlyInitialized,
      installed: this.installed,
      transformed: this.transformed,
      failed: this.failed,
      reloads: this.reloads,
      reason: this.lastReason
    };
  }

  async dispose() {
    this.client.off('Fetch.requestPaused', this.onRequestPaused);
    if (this.inFlight.size > 0) {
      try { await Promise.allSettled(Array.from(this.inFlight.values())); } catch {}
    }
    this.inFlight.clear();
    if (this.client.ws && this.options.active) {
      if (this.earlyScriptId) {
        try {
          await this.client.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: this.earlyScriptId });
        } catch {}
        this.earlyScriptId = '';
      }
      try { await this.client.send('Fetch.disable'); } catch {}
      try { await this.client.send('Network.setCacheDisabled', { cacheDisabled: false }); } catch {}
    }
    this.installed = false;
  }
}

module.exports = { NativeI18nInterceptor };
