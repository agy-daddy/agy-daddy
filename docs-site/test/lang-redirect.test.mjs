import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAutoRedirectTarget,
  isZhBrowserLanguage,
  isZhPath,
  resolveZhTargetUrl,
  stripBase
} from '../.vitepress/theme/lang-redirect.ts';

test('stripBase strips /agy-daddy/ prefix cleanly', () => {
  assert.equal(stripBase('/agy-daddy/', '/agy-daddy/'), '');
  assert.equal(stripBase('/agy-daddy', '/agy-daddy/'), '');
  assert.equal(stripBase('/agy-daddy/guide/overview', '/agy-daddy/'), 'guide/overview');
  assert.equal(stripBase('/agy-daddy/zh/guide/plugins', '/agy-daddy/'), 'zh/guide/plugins');
});

test('isZhBrowserLanguage detects Chinese primary locale only', () => {
  assert.equal(isZhBrowserLanguage(['zh-CN', 'en-US']), true);
  assert.equal(isZhBrowserLanguage(['zh-TW']), true);
  assert.equal(isZhBrowserLanguage(['zh-Hans']), true);
  assert.equal(isZhBrowserLanguage(['en-US', 'zh-CN']), false);
  assert.equal(isZhBrowserLanguage([], 'zh-CN'), true);
  assert.equal(isZhBrowserLanguage([], 'en-US'), false);
});

test('resolveZhTargetUrl preserves known subpath, query, and hash, and falls back to /zh/', () => {
  assert.equal(
    resolveZhTargetUrl('/agy-daddy/guide/plugins', '?tab=t0', '#top'),
    '/agy-daddy/zh/guide/plugins?tab=t0#top'
  );
  assert.equal(resolveZhTargetUrl('/agy-daddy/'), '/agy-daddy/zh/');
  assert.equal(resolveZhTargetUrl('/agy-daddy/unknown-page', '?a=1', '#x'), '/agy-daddy/zh/?a=1#x');
});

test('computeAutoRedirectTarget: (a) zh-CN first visit to /agy-daddy/ redirects to /agy-daddy/zh/', () => {
  const target = computeAutoRedirectTarget({
    pathname: '/agy-daddy/',
    storedPreference: null,
    languages: ['zh-CN', 'en-US']
  });
  assert.equal(target, '/agy-daddy/zh/');
});

test('computeAutoRedirectTarget: (b) manual switch back to en persists and prevents redirect', () => {
  const target = computeAutoRedirectTarget({
    pathname: '/agy-daddy/',
    storedPreference: 'en',
    languages: ['zh-CN', 'en-US']
  });
  assert.equal(target, null);
});

test('computeAutoRedirectTarget: (c) en-US first visit stays on /agy-daddy/', () => {
  const target = computeAutoRedirectTarget({
    pathname: '/agy-daddy/',
    storedPreference: null,
    languages: ['en-US', 'en']
  });
  assert.equal(target, null);
});

test('computeAutoRedirectTarget: (d) already on /zh/ never redirects (no loop)', () => {
  assert.equal(isZhPath('zh/'), true);
  const target = computeAutoRedirectTarget({
    pathname: '/agy-daddy/zh/guide/overview',
    storedPreference: null,
    languages: ['zh-CN']
  });
  assert.equal(target, null);
});
