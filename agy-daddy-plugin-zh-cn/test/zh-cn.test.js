'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const HOST_ROOT = process.env.AGY_DADDY_HOST_DIR
  ? path.resolve(process.env.AGY_DADDY_HOST_DIR)
  : path.resolve(PLUGIN_ROOT, '..', 'agy-daddy-host');

const { createMockHostHarness, createMockElement } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
const { PluginDataStore } = require(path.join(HOST_ROOT, 'src', 'core', 'storage'));
const {
  DEFAULT_LANG,
  SUPPORTED_LANGUAGES,
  BRAND_TITLE_MODES,
  EXACT_DICTIONARY,
  REGEX_DICTIONARY,
  normalizeLang,
  getLanguageMeta,
  getLanguageDictionary,
  getDictionaryStats,
  isModelOptionLabel,
  isEnglishLabelPreserved,
  isProtectedPathOrCode,
  parseCustomRules,
  translateText
} = require('../src/dictionary');

async function waitUntil(pred, timeoutMs = 1500) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await pred()) return true;
    await new Promise((r) => setTimeout(r, 15));
  }
  return false;
}

test('10 语言元数据、别名规范化、全量词典与正则规则、品牌标题档位、路径保护及自定义规则优先级', () => {
  assert.equal(DEFAULT_LANG, 'zh');
  assert.equal(SUPPORTED_LANGUAGES.length, 10);

  // 别名规范化
  assert.equal(normalizeLang('zh-CN'), 'zh');
  assert.equal(normalizeLang('zh_cn'), 'zh');
  assert.equal(normalizeLang('zh-Hant'), 'zh-TW');
  assert.equal(normalizeLang('zh-HK'), 'zh-TW');
  assert.equal(normalizeLang('ja-JP'), 'ja');
  assert.equal(normalizeLang('ko-KR'), 'ko');
  assert.equal(normalizeLang('es-419'), 'es');
  assert.equal(normalizeLang('pt-BR'), 'pt');
  assert.equal(normalizeLang('fr-CA'), 'fr');
  assert.equal(normalizeLang('ru-RU'), 'ru');
  assert.equal(normalizeLang('it-IT'), 'it');
  assert.equal(normalizeLang('en-US'), 'en');
  assert.equal(normalizeLang('unknown-lang', 'zh'), 'zh');

  assert.ok(EXACT_DICTIONARY.size >= 3920, `expected >= 3920 exact entries, got ${EXACT_DICTIONARY.size}`);
  assert.ok(REGEX_DICTIONARY.length >= 340, `expected >= 340 regex rules, got ${REGEX_DICTIONARY.length}`);

  const allStats = getDictionaryStats('all');
  assert.equal(allStats.totalLanguages, 10);

  const nonEnCodes = SUPPORTED_LANGUAGES.map((l) => l.code).filter((c) => c !== 'en');
  for (const code of nonEnCodes) {
    const dict = getLanguageDictionary(code);
    assert.ok(dict.exactMap.size >= 3974, `${code}: expected >= 3974 exact entries, got ${dict.exactMap.size}`);
    assert.ok(dict.regexRules.length >= 340, `${code}: expected >= 340 regex rules, got ${dict.regexRules.length}`);

    for (const key of [
      'Interface Layout',
      'Screen Reader Mode',
      'Search shortcuts...',
      'Built-in Browser',
      'Manage project folders and settings.',
      'Pin / Unpin Conversation',
      'Font',
      'Side Chat',
      'Side Conversation',
      'Insert into Composer',
      'Clear Side Chat',
      'Independent Side Chat',
      'Custom Menu',
      'Plugin Management',
      'Stop Task'
    ]) {
      assert.notEqual(translateText(key, { lang: code }), key, `${code} must translate "${key}"`);
    }

    const trWeekly = translateText('You have used some of your weekly limit, it will fully refresh in 4 days, 23 hours.', { lang: code });
    assert.notEqual(trWeekly, 'You have used some of your weekly limit, it will fully refresh in 4 days, 23 hours.', `${code} weekly limit`);
    assert.equal(/\b(?:days?|hours?)\b/i.test(trWeekly), false, `${code} weekly limit must not leak English days/hours: ${trWeekly}`);

    const tr5h = translateText('You have used some of your 5-hour limit, it will fully refresh in 2 hours, 15 minutes.', { lang: code });
    assert.notEqual(tr5h, 'You have used some of your 5-hour limit, it will fully refresh in 2 hours, 15 minutes.', `${code} 5h limit`);
    assert.equal(/\bhours?\b|\bminutes?\b(?!\()/i.test(tr5h), false, `${code} 5h limit must not leak English hours/minutes: ${tr5h}`);
    assert.equal(/\(s\)\(s\)/.test(tr5h), false, `${code} 5h limit must not duplicate (s): ${tr5h}`);

    const trChat = translateText('  New Chat  ', { lang: code });
    assert.notEqual(trChat.trim(), 'New Chat', `${code} must translate New Chat`);
    assert.ok(trChat.startsWith('  ') && trChat.endsWith('  '), `${code} must preserve surrounding spaces`);

    const trThought = translateText('Thought for 12.5 seconds', { lang: code });
    assert.notEqual(trThought, 'Thought for 12.5 seconds', `${code} must translate Thought for N seconds`);
    assert.ok(trThought.includes('12.5'), `${code} must preserve 12.5 in Thought pattern`);

    const trRev = translateText('Reviewed 4 files', { lang: code });
    assert.notEqual(trRev, 'Reviewed 4 files', `${code} must translate Reviewed N files`);
    assert.ok(trRev.includes('4'), `${code} must preserve 4 in Reviewed pattern`);

    const trSee = translateText('See all (18)', { lang: code });
    assert.notEqual(trSee, 'See all (18)', `${code} must translate See all (18)`);
    assert.ok(trSee.includes('18'), `${code} must preserve 18 in See all pattern`);

    // 路径与命令保护不被误翻译
    assert.equal(translateText('/Users/dev/Settings/New Chat', { lang: code }), '/Users/dev/Settings/New Chat');
    assert.equal(translateText('https://example.com/Accept', { lang: code }), 'https://example.com/Accept');

    // 英文保留档位跨语言生效：Default 等通用词仅在模型/权限选项上下文保留英文，不误伤常规设置项
    assert.notEqual(translateText('Default', { lang: code, englishLabels: false }), 'Default');
    assert.notEqual(translateText('Default', { lang: code, englishLabels: true }), 'Default');
    assert.equal(translateText('Default', { lang: code, englishLabels: true, inOptionContext: true }), 'Default');
    assert.equal(translateText('Turbo', { lang: code, englishLabels: true }), 'Turbo');
    assert.equal(translateText('Always Proceed', { lang: code, englishLabels: true }), 'Always Proceed');
    assert.equal(translateText('Gemini 4 Neon (High)', { lang: code, englishLabels: true }), 'Gemini 4 Neon (High)');
    assert.notEqual(translateText('Gemini 4 Neon (High)', { lang: code, englishLabels: false }), 'Gemini 4 Neon (High)');
    assert.notEqual(translateText('Claude Sonnet 4.6 (Thinking)', { lang: code, englishLabels: false }), 'Claude Sonnet 4.6 (Thinking)');

    // 品牌标题三档切换
    assert.equal(translateText('Antigravity', { lang: code, brandTitle: BRAND_TITLE_MODES.ENGLISH }), 'Antigravity');
    assert.equal(
      translateText('Antigravity', { lang: code, brandTitle: BRAND_TITLE_MODES.TRANSLATED }),
      getLanguageMeta(code).brandTranslated
    );
    assert.equal(translateText('Antigravity', { lang: code, brandTitle: BRAND_TITLE_MODES.HIDDEN }), '');
  }

  // zh 具体文案基线
  assert.equal(translateText('  New Chat  ', { lang: 'zh' }), '  新建对话  ');
  assert.equal(translateText('Thought for 12.5 seconds', { lang: 'zh' }), '已思考 12.5 秒');
  assert.equal(translateText('Reviewed 4 files', { lang: 'zh' }), '已查阅 4 个文件');
  assert.equal(translateText('See all (18)', { lang: 'zh' }), '查看全部 (18)');
  assert.equal(translateText('Turbo', { lang: 'zh', englishLabels: false }), '无限');
  assert.equal(translateText('Turbo', { lang: 'zh', englishLabels: true }), 'Turbo');

  // en 原文直通
  assert.equal(translateText('New Chat', { lang: 'en' }), 'New Chat');
  assert.equal(translateText('Thought for 12.5 seconds', { lang: 'en' }), 'Thought for 12.5 seconds');

  // 自定义规则最高优先级（覆盖 englishLabels 且支持空译文保留原文）
  const rules = parseCustomRules('Turbo => 暴走模式\nAccept =>');
  assert.equal(translateText('Turbo', { lang: 'ja', englishLabels: true, customRules: rules }), '暴走模式');
  assert.equal(translateText('Accept', { lang: 'ja', customRules: rules }), 'Accept');
});

test('插件契约：isolated 世界多语言 DOM 切换、Popover 选单、命令执行、按语言远程翻译缓存与零残留 dispose', async () => {
  const forbidden = [/#10b981/i, /#34d399/i, /#059669/i, /#38bdf8/i, /#7dd3fc/i, /#0369a1/i, /#0c4a6e/i, /#fb923c/i, /#c2410c/i];
  for (const file of fs.readdirSync(path.join(PLUGIN_ROOT, 'src'))) {
    const src = fs.readFileSync(path.join(PLUGIN_ROOT, 'src', file), 'utf8');
    for (const re of forbidden) assert.equal(re.test(src), false, `${file} violated theme gate: ${re}`);
  }
  const rendererSrc = fs.readFileSync(path.join(PLUGIN_ROOT, 'src', 'renderer.js'), 'utf8');
  assert.equal(/registerSection/.test(rendererSrc), false, 'Renderer must not use deprecated registerSection');

  const fetchCalls = [];
  const nativeFetch = globalThis.fetch;
  const mockFetch = async (url, init) => {
    const urlStr = String(url);
    if (urlStr.startsWith('http://127.0.0.1:') && urlStr.includes('/plugins/')) {
      return nativeFetch(url, init);
    }
    fetchCalls.push(urlStr);
    const m = urlStr.match(/[?&]tl=([^&]+)/);
    const tl = m ? decodeURIComponent(m[1]) : 'zh-CN';
    return {
      ok: true,
      status: 200,
      json: async () => [[[`[${tl}] hello world`, 'unseen technical phrase']]]
    };
  };

  const harness = createMockHostHarness({
    seedAnchors: [{ tag: 'div', attr: 'data-testid', val: 'conversation-list-row' }],
    fetch: mockFetch
  });
  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port, hostToken: harness.bridge.hostToken });

    const btn = createMockElement('button', harness.mockDoc);
    btn.textContent = 'New Chat';
    btn.setAttribute('aria-label', 'Review Changes');
    harness.mockDoc.body.appendChild(btn);

    const uriNode = createMockElement('span', harness.mockDoc);
    uriNode.setAttribute('data-uri', 'file:///src/Settings');
    uriNode.textContent = 'Settings';
    harness.mockDoc.body.appendChild(uriNode);

    const codeNode = createMockElement('code', harness.mockDoc);
    codeNode.textContent = 'Accept';
    harness.mockDoc.body.appendChild(codeNode);

    const brandNode = createMockElement('span', harness.mockDoc);
    brandNode.setAttribute('data-testid', 'brand-title');
    brandNode.textContent = 'Antigravity';
    harness.mockDoc.body.appendChild(brandNode);

    const turboNode = createMockElement('span', harness.mockDoc);
    turboNode.setAttribute('data-testid', 'mode-option');
    turboNode.textContent = 'Turbo';
    harness.mockDoc.body.appendChild(turboNode);

    const convRow = createMockElement('div', harness.mockDoc);
    convRow.setAttribute('data-testid', 'conversation-list-row');
    convRow.setAttribute('data-cascade-id', 'conv-2');
    const convTitleNode = createMockElement('span', harness.mockDoc);
    convTitleNode.textContent = 'New Chat';
    convRow.appendChild(convTitleNode);
    harness.mockDoc.body.appendChild(convRow);

    const loaded = await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    assert.equal(loaded.manifest.world, 'isolated');
    assert.equal(loaded.trust.world, 'isolated');
    assert.equal(loaded.manifest.permissions.includes('page:main-world'), false);
    assert.equal(loaded.manifest.permissions.includes('bridge:route'), true);
    assert.equal(loaded.manifest.contributes['topbar.units'], undefined);
    assert.equal(loaded.manifest.contributes['topbar.popovers'], undefined);
    assert.equal('migrations' in (loaded.manifest.contributes || {}), false);
    assert.ok(harness.isolatedWorlds.has('agy-daddy.zh-cn'));
    assert.ok(harness.bridge.countPluginRoutes('agy-daddy.zh-cn') >= 5);

    // 挂载即按默认 zh 翻译，[data-uri] 与 <code> 原封不动
    assert.equal(btn.textContent, '新建对话');
    assert.equal(btn.getAttribute('aria-label'), '审查更改');
    assert.equal(uriNode.textContent, 'Settings');
    assert.equal(codeNode.textContent, 'Accept');
    assert.equal(brandNode.textContent, 'Antigravity');
    assert.equal(turboNode.textContent, '无限');

    // 托管设置中心实时切换 brandTitle 与 englishLabels
    await harness.updatePluginSettings('agy-daddy.zh-cn', { brandTitle: 'translated', englishLabels: true });
    assert.equal(brandNode.textContent, '反重力');
    assert.equal(turboNode.textContent, 'Turbo');

    await harness.updatePluginSettings('agy-daddy.zh-cn', { brandTitle: 'hidden' });
    assert.equal(brandNode.style.getPropertyValue('display'), 'none');

    await harness.updatePluginSettings('agy-daddy.zh-cn', { brandTitle: 'english', englishLabels: false });
    assert.equal(brandNode.style.getPropertyValue('display'), '');
    assert.equal(brandNode.textContent, 'Antigravity');
    assert.equal(turboNode.textContent, '无限');

    // 模拟 chat-nav 广播思考块展开
    const lateThinking = createMockElement('span', harness.mockDoc);
    lateThinking.textContent = 'Thought for 3s';
    harness.mockDoc.body.appendChild(lateThinking);
    let emitThinking = null;
    await harness.rendererHost.mountPlugin('test.emitter', {
      mount(ctx) { emitThinking = () => ctx.events.emit('chat:thinking-expanded@1', { count: 1 }); }
    });
    emitThinking();
    assert.equal(lateThinking.textContent, '已思考 3 秒');
    assert.equal(convTitleNode.textContent, '新建对话');
    await harness.rendererHost.disposePlugin('test.emitter');

    // 验证思考过程与会话标题翻译独立开关（关闭后实时还原原文，开启后恢复翻译）
    await harness.updatePluginSettings('agy-daddy.zh-cn', {
      translateThinking: false,
      translateConversationTitles: false
    });
    assert.equal(lateThinking.textContent, 'Thought for 3s');
    assert.equal(convTitleNode.textContent, 'New Chat');
    assert.equal(btn.textContent, '新建对话');

    await harness.updatePluginSettings('agy-daddy.zh-cn', {
      translateThinking: true,
      translateConversationTitles: true
    });
    assert.equal(lateThinking.textContent, '已思考 3 秒');
    assert.equal(convTitleNode.textContent, '新建对话');

    const shadow = harness.mockDoc.getElementById('agy-daddy-host').shadowRoot;
    assert.equal(
      shadow.querySelector('#agy-topbar-slots').children.some((c) => c.id === 'agy-unit-agy-daddy.zh-cn-lang-toggle'),
      false
    );
    assert.equal(shadow.querySelector('[data-agy-popover="agy-daddy.zh-cn:lang-picker"]'), null);
    assert.equal(shadow.querySelector('#agy-lang-picker-panel'), null);

    // 通过托管设置中心逐一切换 zh-TW -> ja -> ko -> es -> pt -> fr -> ru -> it -> en -> ja
    const sequence = ['zh-TW', 'ja', 'ko', 'es', 'pt', 'fr', 'ru', 'it', 'en', 'ja'];
    for (const targetCode of sequence) {
      await harness.updatePluginSettings('agy-daddy.zh-cn', { lang: targetCode });
      assert.equal(harness.getPluginSettings('agy-daddy.zh-cn').lang, targetCode);

      if (targetCode === 'en') {
        assert.equal(btn.textContent, 'New Chat');
        assert.equal(btn.getAttribute('aria-label'), 'Review Changes');
      } else {
        const expectedBtn = translateText('New Chat', { lang: targetCode });
        const expectedAria = translateText('Review Changes', { lang: targetCode });
        const switched = await waitUntil(() => btn.textContent === expectedBtn && btn.getAttribute('aria-label') === expectedAria);
        assert.equal(switched, true, `expected ${targetCode} translation to apply`);
        assert.equal(btn.textContent, expectedBtn);
        assert.equal(btn.getAttribute('aria-label'), expectedAria);
      }
      assert.equal(uriNode.textContent, 'Settings');
      assert.equal(codeNode.textContent, 'Accept');
    }

    // 在 ja 状态下执行 zh-cn.toggle-lang：切换至 en 并记住 ja，再次执行恢复 ja
    const cmdToEn = await harness.executeCommand('zh-cn.toggle-lang');
    assert.equal(cmdToEn.ok, true);
    assert.equal(cmdToEn.lang, 'en');
    assert.equal(harness.getPluginSettings('agy-daddy.zh-cn').lang, 'en');
    assert.equal(btn.textContent, 'New Chat');

    const cmdBackJa = await harness.executeCommand('zh-cn.toggle-lang');
    assert.equal(cmdBackJa.ok, true);
    assert.equal(cmdBackJa.lang, 'ja');
    assert.equal(harness.getPluginSettings('agy-daddy.zh-cn').lang, 'ja');
    assert.equal(btn.textContent, translateText('New Chat', { lang: 'ja' }));

    // 执行 zh-cn.set-lang 直接切回 zh
    const setZhRes = await harness.executeCommand('zh-cn.set-lang', ['zh']);
    assert.equal(setZhRes.ok, true);
    assert.equal(setZhRes.lang, 'zh');
    assert.equal(btn.textContent, '新建对话');

    // 验证 node service 扩展方法及按语言隔离远程翻译缓存
    const zhSvc = harness.bus.getServiceProxy('zh-cn');
    const supported = await zhSvc.getSupportedLanguages();
    assert.equal(supported.length, 10);
    const stats = await zhSvc.getDictionaryStats('fr');
    assert.equal(stats.lang, 'fr');
    assert.ok(stats.exactCount >= 3920);

    await zhSvc.setCustomTitle('conv-1', '我的专属架构重构');
    const customTitleRes = await zhSvc.translateConversationTitle('conv-1', 'New Chat');
    assert.equal(customTitleRes.source, 'custom');
    assert.equal(customTitleRes.title, '我的专属架构重构');

    // 关闭独立开关后：translateSnippet({ kind: 'thinking' }) 与 translateConversationTitle 返回原文（自定义标题仍保留）
    await harness.updatePluginSettings('agy-daddy.zh-cn', {
      translateThinking: false,
      translateConversationTitles: false
    });
    const thinkDisabledRes = await zhSvc.translateSnippet('Thought for 5s', { kind: 'thinking' });
    assert.equal(thinkDisabledRes.source, 'disabled');
    assert.equal(thinkDisabledRes.text, 'Thought for 5s');
    const titleDisabledRes = await zhSvc.translateConversationTitle('conv-2', 'New Chat');
    assert.equal(titleDisabledRes.source, 'disabled');
    assert.equal(titleDisabledRes.title, 'New Chat');
    const customKeptRes = await zhSvc.translateConversationTitle('conv-1', 'New Chat');
    assert.equal(customKeptRes.source, 'custom');
    assert.equal(customKeptRes.title, '我的专属架构重构');

    await harness.updatePluginSettings('agy-daddy.zh-cn', {
      translateThinking: true,
      translateConversationTitles: true
    });

    const blocked = await zhSvc.translateSnippet('unseen technical phrase');
    assert.equal(blocked.blocked, true);
    assert.equal(fetchCalls.length, 0);

    await harness.updatePluginSettings('agy-daddy.zh-cn', { enableRemoteThinkingTranslation: true });
    const remoteZh = await zhSvc.translateSnippet('unseen technical phrase');
    assert.equal(remoteZh.ok, true);
    assert.equal(remoteZh.text, '[zh-CN] hello world');
    assert.equal(fetchCalls.length, 1);
    assert.match(fetchCalls[0], /tl=zh-CN/);

    // 切换至 ja 后同一 phrase 不应误命中 zh 缓存，而应按 tl=ja 请求并独立缓存
    await zhSvc.setLang('ja');
    const remoteJa = await zhSvc.translateSnippet('unseen technical phrase');
    assert.equal(remoteJa.ok, true);
    assert.equal(remoteJa.text, '[ja] hello world');
    assert.equal(fetchCalls.length, 2);
    assert.match(fetchCalls[1], /tl=ja/);

    const cachedJa = await zhSvc.translateSnippet('unseen technical phrase');
    assert.equal(cachedJa.source, 'cache');
    assert.equal(cachedJa.text, '[ja] hello world');
    assert.equal(fetchCalls.length, 2);

    // 卸载验证 dispose 自动还原全部节点且零残留
    await harness.unloadPlugin('agy-daddy.zh-cn');
    assert.equal(btn.textContent, 'New Chat');
    assert.equal(btn.getAttribute('aria-label'), 'Review Changes');
    harness.assertCleanDispose('agy-daddy.zh-cn');
  } finally {
    await harness.cleanup();
  }
});

test('动态弹出窗口（设置弹窗/切页）MutationObserver 自动增量翻译、受保护容器排除与防自触发死循环', async () => {
  const prevObserver = globalThis.MutationObserver;
  const observerInstances = [];
  class TestMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.observed = [];
      this.disconnected = false;
      this.takeRecordsCalls = 0;
      observerInstances.push(this);
    }
    observe(target, opts) {
      this.observed.push({ target, opts });
    }
    takeRecords() {
      this.takeRecordsCalls++;
      return [];
    }
    disconnect() {
      this.disconnected = true;
    }
    trigger(records) {
      if (!this.disconnected) this.cb(records, this);
    }
  }
  globalThis.MutationObserver = TestMutationObserver;

  const harness = createMockHostHarness({
    seedAnchors: [{ tag: 'div', attr: 'data-testid', val: 'conversation-list-row' }]
  });
  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port, hostToken: harness.bridge.hostToken });

    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0', inProcessRenderer: true });

    const hostObs = observerInstances.find((o) =>
      o.observed.some((rec) => rec.opts && rec.opts.childList === true && rec.opts.subtree === true && !rec.opts.attributes)
    );
    const domObs = observerInstances.find((o) =>
      o.observed.some((rec) => rec.opts && rec.opts.attributes === true && rec.opts.childList === false && Array.isArray(rec.opts.attributeFilter) && rec.opts.attributeFilter.includes('aria-label') && !rec.opts.characterData)
    );
    assert.ok(hostObs, 'Expected host shared MutationObserver watching childList');
    assert.ok(domObs, 'Expected zh-cn MutationObserver watching attributes without characterData');
    assert.equal(
      observerInstances.filter((o) => o !== hostObs && o.observed.some((rec) => rec.opts?.childList === true)).length,
      0,
      'With host shared DOM signal, zh-cn must create 0 childList MutationObservers'
    );
    const takeCountBefore = domObs.takeRecordsCalls;

    // 模拟点击「设置」后 React 动态插入原生设置弹窗（无需重载或切换语言）
    const settingsDialog = createMockElement('div', harness.mockDoc);
    settingsDialog.setAttribute('data-testid', 'settings-dialog');

    const settingsHeading = createMockElement('h2', harness.mockDoc);
    settingsHeading.textContent = 'Settings';
    settingsDialog.appendChild(settingsHeading);

    const dialogBtn = createMockElement('button', harness.mockDoc);
    dialogBtn.textContent = 'New Chat';
    dialogBtn.setAttribute('aria-label', 'Review Changes');
    settingsDialog.appendChild(dialogBtn);

    const protectedMount = createMockElement('div', harness.mockDoc);
    protectedMount.id = 'agy-native-settings-mount';
    const mountInner = createMockElement('span', harness.mockDoc);
    mountInner.textContent = 'Settings';
    protectedMount.appendChild(mountInner);
    settingsDialog.appendChild(protectedMount);

    const protectedCode = createMockElement('code', harness.mockDoc);
    protectedCode.textContent = 'Accept';
    settingsDialog.appendChild(protectedCode);

    const searchInput = createMockElement('input', harness.mockDoc);
    searchInput.setAttribute('placeholder', 'Search shortcuts...');
    searchInput.textContent = 'New Chat';
    settingsDialog.appendChild(searchInput);

    harness.mockDoc.body.appendChild(settingsDialog);
    hostObs.trigger([{ type: 'childList', target: harness.mockDoc.body, addedNodes: [settingsDialog] }]);

    assert.ok(await waitUntil(() => settingsHeading.textContent === '设置'));
    assert.equal(dialogBtn.textContent, '新建对话');
    assert.equal(dialogBtn.getAttribute('aria-label'), '审查更改');
    assert.equal(searchInput.getAttribute('placeholder'), '搜索快捷键...');
    assert.equal(searchInput.textContent, 'New Chat');
    assert.equal(mountInner.textContent, 'Settings');
    assert.equal(protectedCode.textContent, 'Accept');
    assert.ok(domObs.takeRecordsCalls > takeCountBefore, 'Expected runWithMutationGuard to call takeRecords()');

    // 模拟弹窗内切 Tab 后属性与文本动态更新
    dialogBtn.textContent = 'Copy';
    dialogBtn.setAttribute('title', 'Cancel');
    domObs.trigger([{ type: 'attributes', target: dialogBtn }]);
    assert.ok(await waitUntil(() => dialogBtn.textContent === '复制'));
    assert.equal(dialogBtn.getAttribute('title'), '取消');

    await harness.unloadPlugin('agy-daddy.zh-cn');
    assert.equal(domObs.disconnected, true);
    assert.equal(settingsHeading.textContent, 'Settings');
    assert.equal(dialogBtn.textContent, 'Copy');
    assert.equal(dialogBtn.getAttribute('title'), 'Cancel');
    assert.equal(searchInput.getAttribute('placeholder'), 'Search shortcuts...');
    harness.assertCleanDispose('agy-daddy.zh-cn');
  } finally {
    globalThis.MutationObserver = prevObserver;
    await harness.cleanup();
  }
});

test('HUB-299 回归：品牌标题多层级、模型与权限选项上下文、动态会话标题、Schedules 与内置斜杠命令全量翻译', async () => {
  const fetchCalls = [];
  const nativeFetch = globalThis.fetch;
  const mockFetch = async (url, init) => {
    const urlStr = String(url);
    if (urlStr.startsWith('http://127.0.0.1:') && urlStr.includes('/plugins/')) {
      return nativeFetch(url, init);
    }
    fetchCalls.push(urlStr);
    const m = urlStr.match(/[?&]q=([^&]+)/);
    const q = m ? decodeURIComponent(m[1]) : '';
    return {
      ok: true,
      status: 200,
      json: async () => [[[`[译] ${q}`, q]]]
    };
  };

  const harness = createMockHostHarness({
    seedAnchors: [{ tag: 'div', attr: 'data-testid', val: 'conversation-row-sidebar' }],
    fetch: mockFetch
  });

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port, hostToken: harness.bridge.hostToken });

    // 1. 品牌标题混合 DOM（textNode 与 icon 兄弟节点，以及纯文本节点）
    const brandMixed = createMockElement('div', harness.mockDoc);
    const brandIcon = createMockElement('span', harness.mockDoc);
    brandMixed.appendChild(brandIcon);
    const brandTextNode = { nodeType: 3, nodeValue: 'Antigravity', parentElement: brandMixed, parentNode: brandMixed, isConnected: true };
    brandMixed.childNodes.push(brandTextNode);
    harness.mockDoc.body.appendChild(brandMixed);

    const brandLeaf = createMockElement('span', harness.mockDoc);
    brandLeaf.setAttribute('data-testid', 'brand-title');
    brandLeaf.textContent = 'Antigravity';
    harness.mockDoc.body.appendChild(brandLeaf);

    // 2. 对话宽度与对比度的 Default vs 权限预设 Default vs 模型选择
    const widthSection = createMockElement('div', harness.mockDoc);
    const widthTitle = createMockElement('span', harness.mockDoc);
    widthTitle.textContent = 'Conversation Width';
    const widthDefault = createMockElement('span', harness.mockDoc);
    widthDefault.textContent = 'Default';
    widthSection.appendChild(widthTitle);
    widthSection.appendChild(widthDefault);
    harness.mockDoc.body.appendChild(widthSection);

    const contrastDefault = createMockElement('span', harness.mockDoc);
    contrastDefault.textContent = 'Default';
    harness.mockDoc.body.appendChild(contrastDefault);

    const permGroup = createMockElement('div', harness.mockDoc);
    permGroup.setAttribute('data-testid', 'permission-preset');
    const permDefault = createMockElement('span', harness.mockDoc);
    permDefault.textContent = 'Default';
    const permReadOnly = createMockElement('span', harness.mockDoc);
    permReadOnly.textContent = 'Read Only';
    const permExecPolicy = createMockElement('span', harness.mockDoc);
    permExecPolicy.textContent = 'Execution Policy';
    const permAgentDecides = createMockElement('span', harness.mockDoc);
    permAgentDecides.textContent = 'Agent Decides';
    permGroup.appendChild(permDefault);
    permGroup.appendChild(permReadOnly);
    permGroup.appendChild(permExecPolicy);
    permGroup.appendChild(permAgentDecides);
    harness.mockDoc.body.appendChild(permGroup);

    const modelSelector = createMockElement('button', harness.mockDoc);
    modelSelector.setAttribute('aria-label', 'Select model, current: Gemini 4 Neon (High)');
    const modelText = createMockElement('span', harness.mockDoc);
    modelText.textContent = 'Gemini 4 Neon (High)';
    modelSelector.appendChild(modelText);
    harness.mockDoc.body.appendChild(modelSelector);

    // 3. 浏览器 Change、环境 Local Storage、侧边栏 Search... 与 Side Question
    const changeBtn = createMockElement('button', harness.mockDoc);
    changeBtn.textContent = 'Change';
    const storageOpt = createMockElement('span', harness.mockDoc);
    storageOpt.textContent = 'Local Storage';
    const sidebarSearch = createMockElement('input', harness.mockDoc);
    sidebarSearch.setAttribute('placeholder', 'Search...');
    const sideQuestion = createMockElement('span', harness.mockDoc);
    sideQuestion.textContent = 'Side Question';
    harness.mockDoc.body.appendChild(changeBtn);
    harness.mockDoc.body.appendChild(storageOpt);
    harness.mockDoc.body.appendChild(sidebarSearch);
    harness.mockDoc.body.appendChild(sideQuestion);

    // 4. Schedules 自动化弹窗文案
    const schedModal = createMockElement('div', harness.mockDoc);
    const reqBadge = createMockElement('span', harness.mockDoc);
    reqBadge.textContent = 'Required';
    const reqStar = createMockElement('span', harness.mockDoc);
    reqStar.textContent = '* Required';
    const schedSub = createMockElement('p', harness.mockDoc);
    schedSub.textContent = 'Uses your local files and tools. Schedules only.';
    const trigTitle = createMockElement('span', harness.mockDoc);
    trigTitle.textContent = 'Trigger';
    const atNode = createMockElement('span', harness.mockDoc);
    atNode.textContent = 'at';
    const instrTitle = createMockElement('span', harness.mockDoc);
    instrTitle.textContent = 'Instructions';
    const instrArea = createMockElement('textarea', harness.mockDoc);
    instrArea.setAttribute('placeholder', 'What should the agent do on each run? For example: summarize new bugs assigned to me and anything that changed overnight.');
    schedModal.appendChild(reqBadge);
    schedModal.appendChild(reqStar);
    schedModal.appendChild(schedSub);
    schedModal.appendChild(trigTitle);
    schedModal.appendChild(atNode);
    schedModal.appendChild(instrTitle);
    schedModal.appendChild(instrArea);
    harness.mockDoc.body.appendChild(schedModal);

    // 5. 内置斜杠命令名称与描述（含 plan 不得误翻为套餐方案）
    const slashRowPlan = createMockElement('div', harness.mockDoc);
    const slashPlanName = createMockElement('span', harness.mockDoc);
    slashPlanName.textContent = 'plan';
    const slashPlanCap = createMockElement('span', harness.mockDoc);
    slashPlanCap.textContent = 'Plan';
    const slashPlanDesc = createMockElement('span', harness.mockDoc);
    slashPlanDesc.textContent = 'Plan carefully before executing a task.';
    slashRowPlan.appendChild(slashPlanName);
    slashRowPlan.appendChild(slashPlanCap);
    slashRowPlan.appendChild(slashPlanDesc);
    harness.mockDoc.body.appendChild(slashRowPlan);

    const slashCompact = createMockElement('span', harness.mockDoc);
    slashCompact.textContent = 'compact';
    const slashCompactDesc = createMockElement('span', harness.mockDoc);
    slashCompactDesc.textContent = 'Compact the conversation now (summarize history to free up the context window).';
    const slashGrill = createMockElement('span', harness.mockDoc);
    slashGrill.textContent = 'grill-me';
    const slashGrillDesc = createMockElement('span', harness.mockDoc);
    slashGrillDesc.textContent = 'Interview me to align on a plan.';
    const slashTeamwork = createMockElement('span', harness.mockDoc);
    slashTeamwork.textContent = 'teamwork';
    const slashTeamworkDesc = createMockElement('span', harness.mockDoc);
    slashTeamworkDesc.textContent = 'Invoke a team of agents to autonomously tackle large projects.';
    const slashLearn = createMockElement('span', harness.mockDoc);
    slashLearn.textContent = 'learn';
    const slashLearnDesc = createMockElement('span', harness.mockDoc);
    slashLearnDesc.textContent = 'Reflect on recent successes or corrections to capture reusable skills or rules.';
    const slashBoost = createMockElement('span', harness.mockDoc);
    slashBoost.textContent = 'boost';
    const slashBoostDesc = createMockElement('span', harness.mockDoc);
    slashBoostDesc.textContent = 'Deep thinking, strategic planning, multiple perspectives, and rigorous verification.';
    for (const el of [
      slashCompact, slashCompactDesc, slashGrill, slashGrillDesc,
      slashTeamwork, slashTeamworkDesc, slashLearn, slashLearnDesc,
      slashBoost, slashBoostDesc
    ]) {
      harness.mockDoc.body.appendChild(el);
    }

    // 6. 侧边栏动态会话标题
    const dynRow = createMockElement('div', harness.mockDoc);
    dynRow.setAttribute('data-testid', 'conversation-row-sidebar');
    dynRow.setAttribute('data-cascade-id', 'conv-dyn-1');
    const dynTitle = createMockElement('span', harness.mockDoc);
    dynTitle.setAttribute('data-testid', 'conversation-title');
    dynTitle.textContent = 'Fix sidebar translation sync';
    dynRow.appendChild(dynTitle);
    harness.mockDoc.body.appendChild(dynRow);

    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    // 验证初始中文翻译
    assert.equal(widthDefault.textContent, '默认');
    assert.equal(contrastDefault.textContent, '默认');
    assert.equal(permDefault.textContent, '默认');
    assert.equal(permReadOnly.textContent, '只读');
    assert.equal(permExecPolicy.textContent, '执行策略');
    assert.equal(permAgentDecides.textContent, '由智能体决定');
    assert.equal(modelText.textContent, 'Gemini 4 Neon (高)');
    assert.equal(changeBtn.textContent, '更改');
    assert.equal(storageOpt.textContent, '本地存储');
    assert.equal(sidebarSearch.getAttribute('placeholder'), '搜索...');
    assert.equal(sideQuestion.textContent, '旁路提问');

    assert.equal(reqBadge.textContent, '必填');
    assert.equal(reqStar.textContent, '* 必填');
    assert.equal(schedSub.textContent, '使用您的本地文件与工具。仅限定时任务。');
    assert.equal(trigTitle.textContent, '触发器');
    assert.equal(atNode.textContent, '于');
    assert.equal(instrTitle.textContent, '指令');
    assert.equal(
      instrArea.getAttribute('placeholder'),
      'Agent 每次运行时应执行什么操作？例如：汇总分配给我的新 Bug 以及夜间发生的所有变更。'
    );

    assert.equal(slashPlanName.textContent, '规划');
    assert.equal(slashPlanCap.textContent, '规划');
    assert.equal(slashPlanDesc.textContent, '在执行任务前仔细制定规划。');
    assert.equal(slashCompact.textContent, '压缩上下文');
    assert.equal(slashCompactDesc.textContent, '立即压缩当前会话（总结历史内容以释放上下文窗口）。');
    assert.equal(slashGrill.textContent, '深度访谈');
    assert.equal(slashGrillDesc.textContent, '通过交互式访谈与我对齐执行方案。');
    assert.equal(slashTeamwork.textContent, '团队协作');
    assert.equal(slashTeamworkDesc.textContent, '调用多个智能体协同团队，自主攻克大型项目。');
    assert.equal(slashLearn.textContent, '沉淀经验');
    assert.equal(slashLearnDesc.textContent, '复盘近期的成功经验或纠偏过程，沉淀为可复用的技能或规则。');
    assert.equal(slashBoost.textContent, '深度增强');
    assert.equal(slashBoostDesc.textContent, '深度思考、战略规划、多视角推演与严格验证。');

    // 验证 englishLabels=true：模型与权限保留英文，但对话宽度/对比度的 Default 仍保持中文「默认」
    await harness.updatePluginSettings('agy-daddy.zh-cn', { englishLabels: true });
    assert.equal(modelText.textContent, 'Gemini 4 Neon (High)');
    assert.equal(permDefault.textContent, 'Default');
    assert.equal(permReadOnly.textContent, 'Read Only');
    assert.equal(permAgentDecides.textContent, 'Agent Decides');
    assert.equal(widthDefault.textContent, '默认');
    assert.equal(contrastDefault.textContent, '默认');

    await harness.updatePluginSettings('agy-daddy.zh-cn', { englishLabels: false });
    assert.equal(modelText.textContent, 'Gemini 4 Neon (高)');
    assert.equal(permDefault.textContent, '默认');

    // 验证 brandTitle 三档在 textNode 与 leafEl 均实时生效
    await harness.updatePluginSettings('agy-daddy.zh-cn', { brandTitle: 'translated' });
    assert.equal(brandTextNode.nodeValue, '反重力');
    assert.equal(brandLeaf.textContent, '反重力');

    await harness.updatePluginSettings('agy-daddy.zh-cn', { brandTitle: 'hidden' });
    assert.equal(brandTextNode.nodeValue, '');
    assert.equal(brandLeaf.style.getPropertyValue('display'), 'none');

    await harness.updatePluginSettings('agy-daddy.zh-cn', { brandTitle: 'english' });
    assert.equal(brandTextNode.nodeValue, 'Antigravity');
    assert.equal(brandLeaf.style.getPropertyValue('display'), '');
    assert.equal(brandLeaf.textContent, 'Antigravity');

    // 验证远程会话标题翻译与开关切换即时还原/恢复
    assert.equal(fetchCalls.length, 0);
    await harness.updatePluginSettings('agy-daddy.zh-cn', { enableRemoteThinkingTranslation: true });
    assert.ok(await waitUntil(() => dynTitle.textContent === '[译] Fix sidebar translation sync'));
    assert.equal(fetchCalls.length, 1);

    await harness.updatePluginSettings('agy-daddy.zh-cn', { translateConversationTitles: false });
    assert.equal(dynTitle.textContent, 'Fix sidebar translation sync');

    await harness.updatePluginSettings('agy-daddy.zh-cn', { translateConversationTitles: true });
    assert.equal(dynTitle.textContent, '[译] Fix sidebar translation sync');
    assert.equal(fetchCalls.length, 1);

    await harness.unloadPlugin('agy-daddy.zh-cn');
    assert.equal(dynTitle.textContent, 'Fix sidebar translation sync');
    harness.assertCleanDispose('agy-daddy.zh-cn');
  } finally {
    await harness.cleanup();
  }
});

test('回归：englishLabels=true 时模型/权限/Orchestrator/编辑器文本不得透传远程翻译或被自定义会话标题误伤', async () => {
  for (const label of [
    'Gemini 4 Neon High',
    'Gemini 4 Neon (High)',
    'Gemini 4 Neon',
    'Gemini 4 Hydrogen',
    'Gemini 4 Carbon',
    'GPT-OSS 120B (Medium)',
    'GPT-4o',
    'o3-mini',
    'Orchestrator',
    'Orchestrator (Carbon)',
    'Orchestrator Gemini 4 Neon High',
    'Orchestrator · Gemini 4 Neon (High)'
  ]) {
    assert.equal(isModelOptionLabel(label), true, `expected model label: ${label}`);
    assert.equal(isEnglishLabelPreserved(label, { englishLabels: true }), true, `expected preserved: ${label}`);
  }

  for (const label of ['Turbo', 'Always Deny', 'Always Require Approval', 'Always Run']) {
    assert.equal(isEnglishLabelPreserved(label, { englishLabels: true }), true, `expected preset preserved: ${label}`);
  }

  for (const nonModel of [
    'Gemini Models',
    'Gemini Live',
    'Claude and GPT models',
    'Orchestrator Settings',
    'Orchestrator Model'
  ]) {
    assert.equal(isModelOptionLabel(nonModel), false, `expected non-model phrase: ${nonModel}`);
  }

  for (const protectedRef of ['agy-daddy#100', 'agy-daddy/agy-daddy#101', '…/agy-daddy', '.../src/app.js']) {
    assert.equal(isProtectedPathOrCode(protectedRef), true, `expected protected ref/path: ${protectedRef}`);
  }

  const fetchCalls = [];
  const nativeFetch = globalThis.fetch;
  const mockFetch = async (url, init) => {
    const urlStr = String(url);
    if (urlStr.startsWith('http://127.0.0.1:') && urlStr.includes('/plugins/')) {
      return nativeFetch(url, init);
    }
    fetchCalls.push(urlStr);
    const m = urlStr.match(/[?&]q=([^&]+)/);
    const q = m ? decodeURIComponent(m[1]) : '';
    return {
      ok: true,
      status: 200,
      json: async () => [[[`[译] ${q}`, q]]]
    };
  };

  const harness = createMockHostHarness({
    seedAnchors: [{ tag: 'div', attr: 'data-testid', val: 'conversation-row-sidebar' }],
    fetch: mockFetch
  });

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port, hostToken: harness.bridge.hostToken });

    // 预置被污染的远程翻译缓存与自定义会话标题，验证重启/挂载后仍被拦截且仅作用于真实标题
    const store = new PluginDataStore('agy-daddy.zh-cn', { stateDir: harness.stateDir });
    store.writeJson('zh-translation-cache.json', {
      'zh::Turbo': '涡轮',
      'zh::Orchestrator': '协调者',
      'zh::Gemini 4 Neon High': '双子座 4 霓虹高',
      'zh::agy-daddy#100': '大脑爸爸#100',
      'zh::…/agy-daddy': '…/大脑爸爸'
    });
    store.writeJson('custom-conversation-titles.json', {
      'conv-main-1': '我的会话'
    });

    const convPane = createMockElement('div', harness.mockDoc);
    convPane.setAttribute('data-conversation-id', 'conv-main-1');

    const realTitle = createMockElement('span', harness.mockDoc);
    realTitle.setAttribute('data-testid', 'conversation-title');
    realTitle.textContent = 'Fix model translation leak';
    convPane.appendChild(realTitle);

    const composer = createMockElement('div', harness.mockDoc);
    composer.className = 'surface-composer';

    const lexicalEditor = createMockElement('div', harness.mockDoc);
    lexicalEditor.setAttribute('data-lexical-editor', 'true');
    lexicalEditor.setAttribute('contenteditable', 'true');
    lexicalEditor.setAttribute('aria-placeholder', 'Ask anything');
    const imeSpan = createMockElement('span', harness.mockDoc);
    imeSpan.textContent = 'jia';
    lexicalEditor.appendChild(imeSpan);
    composer.appendChild(lexicalEditor);

    const modelBtn = createMockElement('button', harness.mockDoc);
    modelBtn.setAttribute('aria-label', 'Select model, current: Gemini 4 Neon (High)');
    const orchSpan = createMockElement('span', harness.mockDoc);
    orchSpan.textContent = 'Orchestrator';
    const modelNameSpan = createMockElement('span', harness.mockDoc);
    modelNameSpan.textContent = 'Gemini 4 Neon High';
    const highSpan = createMockElement('span', harness.mockDoc);
    highSpan.textContent = 'High';
    modelBtn.appendChild(orchSpan);
    modelBtn.appendChild(modelNameSpan);
    modelBtn.appendChild(highSpan);
    composer.appendChild(modelBtn);

    const permBtn = createMockElement('button', harness.mockDoc);
    permBtn.setAttribute('aria-label', 'Agent permissions preset selector, current: Turbo');
    const turboSpan = createMockElement('span', harness.mockDoc);
    turboSpan.textContent = 'Turbo';
    permBtn.appendChild(turboSpan);
    composer.appendChild(permBtn);

    convPane.appendChild(composer);
    harness.mockDoc.body.appendChild(convPane);

    // 非侧边栏容器带 data-cascade-id 但内部不是会话标题
    const nonSidebarCascade = createMockElement('div', harness.mockDoc);
    nonSidebarCascade.setAttribute('data-cascade-id', 'conv-main-2');
    const hydrogenBtn = createMockElement('button', harness.mockDoc);
    const hydrogenSpan = createMockElement('span', harness.mockDoc);
    hydrogenSpan.textContent = 'Gemini 4 Hydrogen';
    hydrogenBtn.appendChild(hydrogenSpan);
    nonSidebarCascade.appendChild(hydrogenBtn);
    harness.mockDoc.body.appendChild(nonSidebarCascade);

    // 侧边栏会话列表行（真实会话标题仍应远程翻译）
    const sidebarAside = createMockElement('aside', harness.mockDoc);
    sidebarAside.setAttribute('data-testid', 'sidebar-panel');
    const sidebarRow = createMockElement('div', harness.mockDoc);
    sidebarRow.setAttribute('data-testid', 'conversation-row-sidebar');
    sidebarRow.setAttribute('data-cascade-id', 'conv-sb-1');
    const sidebarTitle = createMockElement('span', harness.mockDoc);
    sidebarTitle.textContent = 'Refactor sidebar sync';
    const sidebarProjectSlug = createMockElement('span', harness.mockDoc);
    sidebarProjectSlug.textContent = 'agy-daddy';
    const sidebarTruncatedPath = createMockElement('span', harness.mockDoc);
    sidebarTruncatedPath.textContent = '…/agy-daddy';
    const sidebarPrRef = createMockElement('span', harness.mockDoc);
    sidebarPrRef.textContent = 'agy-daddy#100';
    const sidebarFileSlug = createMockElement('span', harness.mockDoc);
    sidebarFileSlug.textContent = 'package.json';
    sidebarRow.appendChild(sidebarTitle);
    sidebarRow.appendChild(sidebarProjectSlug);
    sidebarRow.appendChild(sidebarTruncatedPath);
    sidebarRow.appendChild(sidebarPrRef);
    sidebarRow.appendChild(sidebarFileSlug);
    sidebarAside.appendChild(sidebarRow);
    harness.mockDoc.body.appendChild(sidebarAside);

    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    await harness.updatePluginSettings('agy-daddy.zh-cn', {
      englishLabels: true,
      translateConversationTitles: true,
      enableRemoteThinkingTranslation: true
    });

    assert.ok(await waitUntil(() => sidebarTitle.textContent === '[译] Refactor sidebar sync'));
    assert.ok(await waitUntil(() => realTitle.textContent === '我的会话'));

    // 触发第二轮 syncDom（此时 modelBtn/permBtn 的 aria-label 已被翻译）
    await harness.updatePluginSettings('agy-daddy.zh-cn', { brandTitle: 'translated' });
    await new Promise((r) => setTimeout(r, 40));

    assert.equal(orchSpan.textContent, 'Orchestrator');
    assert.equal(modelNameSpan.textContent, 'Gemini 4 Neon High');
    assert.equal(highSpan.textContent, 'High');
    assert.equal(turboSpan.textContent, 'Turbo');
    assert.equal(hydrogenSpan.textContent, 'Gemini 4 Hydrogen');
    assert.equal(imeSpan.textContent, 'jia');
    assert.equal(realTitle.textContent, '我的会话');
    assert.equal(lexicalEditor.getAttribute('aria-placeholder'), '尽管提问');
    assert.equal(sidebarProjectSlug.textContent, 'agy-daddy');
    assert.equal(sidebarTruncatedPath.textContent, '…/agy-daddy');
    assert.equal(sidebarPrRef.textContent, 'agy-daddy#100');
    assert.equal(sidebarFileSlug.textContent, 'package.json');

    const queriedStrings = fetchCalls.map((u) => {
      const m = u.match(/[?&]q=([^&]+)/);
      return m ? decodeURIComponent(m[1]) : u;
    });
    assert.deepEqual(queriedStrings, ['Refactor sidebar sync']);

    // Node service 在命中预置污染缓存时仍必须保留英文且不触发远程翻译
    const zhSvc = harness.bus.getServiceProxy('zh-cn');
    for (const kept of ['Turbo', 'Orchestrator', 'Gemini 4 Neon High']) {
      const snip = await zhSvc.translateSnippet(kept);
      assert.equal(snip.ok, true);
      assert.equal(snip.text, kept);
      assert.equal(snip.source, 'english-label');

      const titleRes = await zhSvc.translateConversationTitle('conv-x', kept);
      assert.equal(titleRes.ok, true);
      assert.equal(titleRes.title, kept);
      assert.equal(titleRes.source, 'english-label');
    }
    for (const protectedText of ['agy-daddy#100', '…/agy-daddy']) {
      const snip = await zhSvc.translateSnippet(protectedText);
      assert.equal(snip.ok, true);
      assert.equal(snip.text, protectedText);
      assert.equal(snip.source, 'protected');
    }
    assert.equal(fetchCalls.length, 1);

    await harness.unloadPlugin('agy-daddy.zh-cn');
    harness.assertCleanDispose('agy-daddy.zh-cn');
  } finally {
    await harness.cleanup();
  }
});

test('回归：斜杠命令翻译时保留 data-agy-orig-text 原文标记，切回英文及卸载时彻底清理', async () => {
  const harness = createMockHostHarness({
    seedAnchors: [{ tag: 'div', attr: 'data-testid', val: 'conversation-row-sidebar' }]
  });
  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port, hostToken: harness.bridge.hostToken });

    const listbox = createMockElement('div', harness.mockDoc);
    listbox.setAttribute('role', 'listbox');

    const optCompact = createMockElement('div', harness.mockDoc);
    optCompact.setAttribute('role', 'option');
    const compactCmd = createMockElement('span', harness.mockDoc);
    compactCmd.textContent = 'compact';
    optCompact.appendChild(compactCmd);

    const optPlan = createMockElement('div', harness.mockDoc);
    optPlan.setAttribute('role', 'option');
    const planCmd = createMockElement('span', harness.mockDoc);
    planCmd.textContent = 'plan';
    const planDesc = createMockElement('span', harness.mockDoc);
    planDesc.textContent = 'Plan carefully before executing a task.';
    optPlan.appendChild(planCmd);
    optPlan.appendChild(planDesc);

    listbox.appendChild(optCompact);
    listbox.appendChild(optPlan);
    harness.mockDoc.body.appendChild(listbox);

    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    assert.equal(compactCmd.textContent, '压缩上下文');
    assert.equal(compactCmd.getAttribute('data-agy-orig-text'), 'compact');
    assert.equal(planCmd.textContent, '规划');
    assert.equal(planCmd.getAttribute('data-agy-orig-text'), 'plan');

    await harness.updatePluginSettings('agy-daddy.zh-cn', { lang: 'en' });
    assert.equal(compactCmd.textContent, 'compact');
    assert.equal(compactCmd.getAttribute('data-agy-orig-text'), null);
    assert.equal(planCmd.textContent, 'plan');
    assert.equal(planCmd.getAttribute('data-agy-orig-text'), null);

    await harness.updatePluginSettings('agy-daddy.zh-cn', { lang: 'zh' });
    assert.equal(compactCmd.textContent, '压缩上下文');
    assert.equal(compactCmd.getAttribute('data-agy-orig-text'), 'compact');

    await harness.unloadPlugin('agy-daddy.zh-cn');
    assert.equal(compactCmd.textContent, 'compact');
    assert.equal(compactCmd.getAttribute('data-agy-orig-text'), null);
    assert.equal(planCmd.getAttribute('data-agy-orig-text'), null);
    harness.assertCleanDispose('agy-daddy.zh-cn');
  } finally {
    await harness.cleanup();
  }
});

test('AGYD-58 回归：Antigravity 2.38 设置「环境」页、搜索框及新设置文案全 9 语翻译与还原', async () => {
  const harness = createMockHostHarness({
    seedAnchors: [{ tag: 'div', attr: 'data-testid', val: 'conversation-row-sidebar' }]
  });
  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port, hostToken: harness.bridge.hostToken });

    const settingsDialog = createMockElement('div', harness.mockDoc);
    settingsDialog.setAttribute('data-testid', 'settings-dialog');

    const searchInput = createMockElement('input', harness.mockDoc);
    searchInput.setAttribute('data-testid', 'settings-search-input');
    searchInput.setAttribute('placeholder', 'Search settings');
    searchInput.setAttribute('aria-label', 'Search settings');

    const pageTitle = createMockElement('h2', harness.mockDoc);
    pageTitle.textContent = 'Environment';

    const pageSubtitle = createMockElement('p', harness.mockDoc);
    pageSubtitle.textContent = 'Configure global network secrets and environment variables for your cloud environments.';

    const netHeading = createMockElement('h3', harness.mockDoc);
    netHeading.textContent = 'Network secrets';
    const addSecretBtn = createMockElement('button', harness.mockDoc);
    addSecretBtn.textContent = '+ Add secret';
    const netDesc = createMockElement('p', harness.mockDoc);
    netDesc.textContent = 'Never exposed inside your environment. Injected by the proxy only on requests to allowed hosts.';
    const netEmpty = createMockElement('div', harness.mockDoc);
    netEmpty.textContent = 'No global network secrets saved yet.';

    const envHeading = createMockElement('h3', harness.mockDoc);
    envHeading.textContent = 'Environment variables';
    const addVarBtn = createMockElement('button', harness.mockDoc);
    addVarBtn.textContent = '+ Add variable';
    const envDesc = createMockElement('p', harness.mockDoc);
    envDesc.textContent = 'Available directly inside your environment. Code running in the environment can read these values.';
    const envEmpty = createMockElement('div', harness.mockDoc);
    envEmpty.textContent = 'No global environment variables saved yet.';

    const modalTitle = createMockElement('h3', harness.mockDoc);
    modalTitle.textContent = 'Replace secret: OpenAI Key';
    const searchEmptyPrefix = createMockElement('span', harness.mockDoc);
    searchEmptyPrefix.textContent = 'No settings match “';
    const apiKeyHeading = createMockElement('h3', harness.mockDoc);
    apiKeyHeading.textContent = 'Gemini API Key';
    const approvedSitesTitle = createMockElement('h3', harness.mockDoc);
    approvedSitesTitle.textContent = 'Approved Sites';

    for (const el of [
      searchInput, pageTitle, pageSubtitle,
      netHeading, addSecretBtn, netDesc, netEmpty,
      envHeading, addVarBtn, envDesc, envEmpty,
      modalTitle, searchEmptyPrefix, apiKeyHeading, approvedSitesTitle
    ]) {
      settingsDialog.appendChild(el);
    }
    harness.mockDoc.body.appendChild(settingsDialog);

    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    // 默认简体中文全量生效
    assert.equal(searchInput.getAttribute('placeholder'), '搜索设置');
    assert.equal(searchInput.getAttribute('aria-label'), '搜索设置');
    assert.equal(pageTitle.textContent, '环境');
    assert.equal(pageSubtitle.textContent, '为您的云端环境配置全局网络密钥和环境变量。');
    assert.equal(netHeading.textContent, '网络密钥');
    assert.equal(addSecretBtn.textContent, '+ 添加密钥');
    assert.equal(netDesc.textContent, '绝不会暴露在环境内部，仅在向允许的主机发起请求时由代理注入。');
    assert.equal(netEmpty.textContent, '尚未保存任何全局网络密钥。');
    assert.equal(envHeading.textContent, '环境变量配置');
    assert.equal(addVarBtn.textContent, '+ 添加变量');
    assert.equal(envDesc.textContent, '在环境内部直接可用，环境中运行的代码可以读取这些值。');
    assert.equal(envEmpty.textContent, '尚未保存任何全局环境变量。');
    assert.equal(modalTitle.textContent, '替换密钥：OpenAI Key');
    assert.equal(searchEmptyPrefix.textContent, '没有匹配的设置：“');
    assert.equal(apiKeyHeading.textContent, 'Gemini API 密钥');
    assert.equal(approvedSitesTitle.textContent, '已批准站点');

    // 动态切到日语验证无重启多语言切换
    await harness.updatePluginSettings('agy-daddy.zh-cn', { lang: 'ja' });
    const jaSwitched = await waitUntil(() => searchInput.getAttribute('placeholder') === '設定を検索');
    assert.equal(jaSwitched, true, 'expected ja dictionary pack to apply');
    assert.equal(searchInput.getAttribute('placeholder'), '設定を検索');
    assert.equal(netHeading.textContent, 'ネットワークシークレット');
    assert.equal(addSecretBtn.textContent, '+ シークレットを追加');
    assert.equal(addVarBtn.textContent, '+ 変数を追加');
    assert.equal(modalTitle.textContent, 'シークレットを置換: OpenAI Key');

    // 切回英文彻底还原原文
    await harness.updatePluginSettings('agy-daddy.zh-cn', { lang: 'en' });
    assert.equal(searchInput.getAttribute('placeholder'), 'Search settings');
    assert.equal(pageSubtitle.textContent, 'Configure global network secrets and environment variables for your cloud environments.');
    assert.equal(netHeading.textContent, 'Network secrets');
    assert.equal(addSecretBtn.textContent, '+ Add secret');
    assert.equal(addVarBtn.textContent, '+ Add variable');
    assert.equal(netEmpty.textContent, 'No global network secrets saved yet.');
    assert.equal(envEmpty.textContent, 'No global environment variables saved yet.');
    assert.equal(modalTitle.textContent, 'Replace secret: OpenAI Key');

    // 验证全 9 非英文语言的代表性词条与正则模式均已生效
    const targetLangs = ['zh', 'zh-TW', 'ja', 'ko', 'es', 'pt', 'fr', 'ru', 'it'];
    const sampleInputs = [
      'Search settings',
      'Configure global network secrets and environment variables for your cloud environments.',
      'Network secrets',
      '+ Add secret',
      '+ Add variable',
      'Never exposed inside your environment. Injected by the proxy only on requests to allowed hosts.',
      'No global network secrets saved yet.',
      'Available directly inside your environment. Code running in the environment can read these values.',
      'No global environment variables saved yet.',
      'Approved Sites',
      'Banked Resets',
      'Terminal placement',
      'Context and quota indicator',
      'Hide name and email',
      'Console Telemetry',
      'Replace secret: API_TOKEN',
      'Add environment variable: APP_ENV',
      'No settings match “secrets”',
      'Saved Gemini API key ending in 9f3a',
      '3 banked resets',
      'Environment variable "PATH" is reserved by the system and cannot be used. Choose a different key.',
      'Change\u2026'
    ];
    for (const lang of targetLangs) {
      for (const src of sampleInputs) {
        const out = translateText(src, { lang });
        assert.notEqual(out, src, `[${lang}] expected translation for: ${src}`);
      }
    }

    // U+2026 省略号 Change…（下载位置选择目录）与 ASCII 三点 Change... 互不串扰
    assert.equal(translateText('Change\u2026', { lang: 'zh' }), '浏览\u2026');
    assert.equal(translateText('Change...', { lang: 'zh' }), '更改...');

    await harness.unloadPlugin('agy-daddy.zh-cn');
    harness.assertCleanDispose('agy-daddy.zh-cn');
  } finally {
    await harness.cleanup();
  }
});

test('Environment credential modals (Add Network Secret / Add Environment Variable) translate completely and guard short identifiers', async () => {
  const { translateText } = require('../src/dictionary');

  // 1. 全 9 语核心弹窗文案覆盖（含截图遗漏项 Key / Value / Type / e.g. Api-Token）
  const targetLangs = ['zh', 'zh-TW', 'ja', 'ko', 'es', 'pt', 'fr', 'ru', 'it'];
  const modalKeys = [
    'Add Network Secret',
    'Never exposed inside your environment. The proxy injects this secret only on requests to allowed hosts.',
    'Save Secret',
    'Add Environment Variable',
    'Code in the environment can read this value directly. Use Network Secrets for API keys instead.',
    'Key',
    'Value',
    'Save Variable',
    'e.g. Api-Token'
  ];
  for (const lang of targetLangs) {
    for (const src of modalKeys) {
      const out = translateText(src, { lang });
      assert.notEqual(out, src, `[${lang}] expected translation for modal key: ${src}`);
    }
  }
  assert.equal(translateText('Type', { lang: 'zh' }), '类型');
  assert.equal(translateText('Type', { lang: 'ja' }), '種類');

  // 2. 短词与专有名词/占位符防误伤：仅精确 Title Case 命中，不误翻 KEY/key/VALUE/value/TYPE/type、环境变量示例或 Bearer/Basic
  const preservedInputs = [
    'KEY',
    'key',
    'VALUE',
    'value',
    'TYPE',
    'type',
    'KEY=VALUE',
    'MY_API_KEY',
    'APP_ENV',
    'Bearer',
    'Basic'
  ];
  for (const lang of targetLangs) {
    for (const raw of preservedInputs) {
      assert.equal(translateText(raw, { lang }), raw, `[${lang}] should preserve ${raw}`);
    }
  }

  // 3. Mock DOM 完整复现「添加网络密钥」与「添加环境变量」两个弹窗结构（含保护容器）
  const harness = createMockHostHarness();
  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port, hostToken: harness.bridge.hostToken });
    const secretModal = createMockElement('div', harness.mockDoc);
    secretModal.setAttribute('data-testid', 'credential-modal');
    const secretTitle = createMockElement('h2', harness.mockDoc);
    secretTitle.textContent = 'Add Network Secret';
    const secretDesc = createMockElement('p', harness.mockDoc);
    secretDesc.textContent = 'Never exposed inside your environment. The proxy injects this secret only on requests to allowed hosts.';
    const secretEnvLabel = createMockElement('label', harness.mockDoc);
    secretEnvLabel.textContent = 'Placeholder env var';
    const secretEnvInput = createMockElement('input', harness.mockDoc);
    secretEnvInput.setAttribute('placeholder', 'MY_API_KEY');
    const secretAuthLabel = createMockElement('label', harness.mockDoc);
    secretAuthLabel.textContent = 'Auth format';
    const secretAuthValue = createMockElement('span', harness.mockDoc);
    secretAuthValue.textContent = 'Bearer';
    const secretPrefixInput = createMockElement('input', harness.mockDoc);
    secretPrefixInput.setAttribute('placeholder', 'e.g. Api-Token ');
    const secretCancelBtn = createMockElement('button', harness.mockDoc);
    secretCancelBtn.textContent = 'Cancel';
    const secretSaveBtn = createMockElement('button', harness.mockDoc);
    secretSaveBtn.textContent = 'Save Secret';
    for (const el of [secretTitle, secretDesc, secretEnvLabel, secretEnvInput, secretAuthLabel, secretAuthValue, secretPrefixInput, secretCancelBtn, secretSaveBtn]) {
      secretModal.appendChild(el);
    }

    const varModal = createMockElement('div', harness.mockDoc);
    varModal.setAttribute('data-testid', 'credential-modal');
    const varTitle = createMockElement('h2', harness.mockDoc);
    varTitle.textContent = 'Add Environment Variable';
    const varDesc = createMockElement('p', harness.mockDoc);
    varDesc.textContent = 'Code in the environment can read this value directly. Use Network Secrets for API keys instead.';
    const varTypeLabel = createMockElement('label', harness.mockDoc);
    varTypeLabel.textContent = 'Type';
    const varNameLabel = createMockElement('label', harness.mockDoc);
    varNameLabel.textContent = 'Name';
    const varKeyLabel = createMockElement('label', harness.mockDoc);
    varKeyLabel.textContent = 'Key';
    const varKeyInput = createMockElement('input', harness.mockDoc);
    varKeyInput.setAttribute('placeholder', 'APP_ENV');
    const varValueLabel = createMockElement('label', harness.mockDoc);
    varValueLabel.textContent = 'Value';
    const varValueTextarea = createMockElement('textarea', harness.mockDoc);
    varValueTextarea.setAttribute('placeholder', 'Enter value (hidden after saving; multiline supported)');
    const varCodeSample = createMockElement('code', harness.mockDoc);
    varCodeSample.textContent = 'Key';
    const varPreSample = createMockElement('pre', harness.mockDoc);
    varPreSample.textContent = 'Value';
    const varSaveBtn = createMockElement('button', harness.mockDoc);
    varSaveBtn.textContent = 'Save Variable';
    for (const el of [varTitle, varDesc, varTypeLabel, varNameLabel, varKeyLabel, varKeyInput, varValueLabel, varValueTextarea, varCodeSample, varPreSample, varSaveBtn]) {
      varModal.appendChild(el);
    }

    harness.mockDoc.body.appendChild(secretModal);
    harness.mockDoc.body.appendChild(varModal);

    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    // 简体中文断言
    assert.equal(secretTitle.textContent, '添加网络密钥');
    assert.equal(secretDesc.textContent, '绝不会暴露在环境内部，代理仅在向允许的主机发起请求时注入此密钥。');
    assert.equal(secretEnvLabel.textContent, '占位环境变量');
    assert.equal(secretEnvInput.getAttribute('placeholder'), 'MY_API_KEY');
    assert.equal(secretAuthLabel.textContent, '认证格式');
    assert.equal(secretAuthValue.textContent, 'Bearer');
    assert.equal(secretPrefixInput.getAttribute('placeholder'), '例如：Api-Token ');
    assert.equal(secretCancelBtn.textContent, '取消');
    assert.equal(secretSaveBtn.textContent, '保存密钥');

    assert.equal(varTitle.textContent, '添加环境变量');
    assert.equal(varDesc.textContent, '环境中的代码可直接读取此值。API 密钥请改用网络密钥。');
    assert.equal(varTypeLabel.textContent, '类型');
    assert.equal(varNameLabel.textContent, '名称');
    assert.equal(varKeyLabel.textContent, '键名');
    assert.equal(varKeyInput.getAttribute('placeholder'), 'APP_ENV');
    assert.equal(varValueLabel.textContent, '值');
    assert.equal(varValueTextarea.getAttribute('placeholder'), '输入值（保存后隐藏；支持多行）');
    assert.equal(varCodeSample.textContent, 'Key');
    assert.equal(varPreSample.textContent, 'Value');
    assert.equal(varSaveBtn.textContent, '保存变量');

    // 切回英文彻底还原
    await harness.updatePluginSettings('agy-daddy.zh-cn', { lang: 'en' });
    assert.equal(secretTitle.textContent, 'Add Network Secret');
    assert.equal(secretSaveBtn.textContent, 'Save Secret');
    assert.equal(varTitle.textContent, 'Add Environment Variable');
    assert.equal(varKeyLabel.textContent, 'Key');
    assert.equal(varValueLabel.textContent, 'Value');
    assert.equal(varSaveBtn.textContent, 'Save Variable');

    await harness.unloadPlugin('agy-daddy.zh-cn');
    harness.assertCleanDispose('agy-daddy.zh-cn');
  } finally {
    await harness.cleanup();
  }
});

test('AGYD-150: bundlePluginRendererSource 不内联静态词典且产物体积 < 500 KB raw，支持按需加载与缓存命中', async () => {
  const { bundlePluginRendererSource } = require(path.join(HOST_ROOT, 'src', 'core', 'injector'));
  const bundled = bundlePluginRendererSource(path.join(PLUGIN_ROOT, 'src', 'renderer.js'), PLUGIN_ROOT);
  assert.ok(bundled.length < 500 * 1024, `expected bundle < 500 KB raw, got ${(bundled.length / 1024).toFixed(1)} KB`);
  assert.equal(bundled.includes('./data/zh-CN.json'), false);
  assert.equal(bundled.includes('./data/ja.json'), false);

  const dictPackRequests = [];
  const nativeFetch = globalThis.fetch;
  const mockFetch = async (url, init = {}) => {
    const urlStr = String(url);
    if (urlStr.startsWith('http://127.0.0.1:') && urlStr.includes('/plugins/agy-daddy.zh-cn/dict/pack')) {
      const parsedBody = init && init.body ? JSON.parse(String(init.body)) : {};
      dictPackRequests.push(parsedBody.lang);
      return nativeFetch(url, init);
    }
    if (urlStr.startsWith('http://127.0.0.1:') && urlStr.includes('/plugins/')) {
      return nativeFetch(url, init);
    }
    throw new Error(`Unexpected external fetch: ${urlStr}`);
  };

  const harness = createMockHostHarness({
    seedAnchors: [{ tag: 'div', attr: 'data-testid', val: 'conversation-row-sidebar' }],
    fetch: mockFetch
  });
  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port, hostToken: harness.bridge.hostToken });

    const btn = createMockElement('button', harness.mockDoc);
    btn.textContent = 'New Chat';
    harness.mockDoc.body.appendChild(btn);

    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    // 启动时仅按需拉取当前激活语言（zh）1 份词典
    assert.deepEqual(dictPackRequests, ['zh']);
    assert.equal(btn.textContent, '新建对话');

    // 首次切到 ja：触发 1 次 /dict/pack 请求
    await harness.updatePluginSettings('agy-daddy.zh-cn', { lang: 'ja' });
    const jaExpected = translateText('New Chat', { lang: 'ja' });
    assert.equal(await waitUntil(() => btn.textContent === jaExpected), true);
    assert.deepEqual(dictPackRequests, ['zh', 'ja']);

    // 切回 en 再切回 ja：命中缓存，不再发 /dict/pack 请求
    await harness.updatePluginSettings('agy-daddy.zh-cn', { lang: 'en' });
    assert.equal(btn.textContent, 'New Chat');
    await harness.updatePluginSettings('agy-daddy.zh-cn', { lang: 'ja' });
    assert.equal(btn.textContent, jaExpected);
    assert.deepEqual(dictPackRequests, ['zh', 'ja']);

    // 验证 node service getDictionaryPack 支持全 10 种语言
    const zhSvc = harness.bus.getServiceProxy('zh-cn');
    for (const meta of SUPPORTED_LANGUAGES) {
      const packRes = await zhSvc.getDictionaryPack(meta.code);
      assert.equal(packRes.ok, true, `getDictionaryPack(${meta.code}) should succeed`);
      assert.equal(packRes.lang, meta.code);
      if (meta.code === 'en') {
        assert.deepEqual(packRes.pack, { exact: {}, patterns: [] });
      } else {
        assert.ok(Object.keys(packRes.pack.exact).length >= 3900, `${meta.code} exact pack should be populated`);
      }
    }

    await harness.unloadPlugin('agy-daddy.zh-cn');
    harness.assertCleanDispose('agy-daddy.zh-cn');
  } finally {
    await harness.cleanup();
  }
});

test('AGYD-150: 快速连续切换语言竞态以最后一次选择为准，拉取异常时优雅降级不抛未捕获异常', async () => {
  const nativeFetch = globalThis.fetch;
  let simulateFailureForFr = true;
  const mockFetch = async (url, init = {}) => {
    const urlStr = String(url);
    if (urlStr.startsWith('http://127.0.0.1:') && urlStr.includes('/plugins/agy-daddy.zh-cn/dict/pack')) {
      const parsedBody = init && init.body ? JSON.parse(String(init.body)) : {};
      if (parsedBody.lang === 'ja') {
        await new Promise((r) => setTimeout(r, 90));
      } else if (parsedBody.lang === 'ko') {
        await new Promise((r) => setTimeout(r, 10));
      } else if (parsedBody.lang === 'fr' && simulateFailureForFr) {
        return {
          ok: false,
          status: 500,
          text: async () => JSON.stringify({ ok: false, error: 'simulated pack failure' })
        };
      }
      return nativeFetch(url, init);
    }
    if (urlStr.startsWith('http://127.0.0.1:') && urlStr.includes('/plugins/')) {
      return nativeFetch(url, init);
    }
    throw new Error(`Unexpected external fetch: ${urlStr}`);
  };

  const harness = createMockHostHarness({
    seedAnchors: [{ tag: 'div', attr: 'data-testid', val: 'conversation-row-sidebar' }],
    fetch: mockFetch
  });
  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port, hostToken: harness.bridge.hostToken });

    const btn = createMockElement('button', harness.mockDoc);
    btn.textContent = 'New Chat';
    harness.mockDoc.body.appendChild(btn);

    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    assert.equal(btn.textContent, '新建对话');

    // 快速连续切换 ja（慢 90ms）-> ko（快 10ms）：最终必须停留在 ko，不得被晚到的 ja 覆盖
    const jaPromise = harness.updatePluginSettings('agy-daddy.zh-cn', { lang: 'ja' });
    const koPromise = harness.updatePluginSettings('agy-daddy.zh-cn', { lang: 'ko' });
    await Promise.all([jaPromise, koPromise]);

    const koExpected = translateText('New Chat', { lang: 'ko' });
    assert.equal(await waitUntil(() => btn.textContent === koExpected), true);
    // 等待慢速 ja 请求彻底落定后再次断言不被覆盖
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(btn.textContent, koExpected);

    // 模拟 fr 拉取异常（fallback 回退路径也能降级且不抛未捕获异常）
    const origWarn = console.warn;
    const warnings = [];
    console.warn = (...args) => warnings.push(args.join(' '));
    try {
      await harness.updatePluginSettings('agy-daddy.zh-cn', { lang: 'fr' });
      // 在命令通道也正常时（node.js 仍在线），fallback 会通过 zh-cn.get-dictionary-pack 成功拉取 fr；
      // 同时验证若连 fallback 也失败时不会抛未捕获异常
      const frExpected = translateText('New Chat', { lang: 'fr' });
      assert.equal(await waitUntil(() => btn.textContent === frExpected), true);
    } finally {
      console.warn = origWarn;
    }

    await harness.unloadPlugin('agy-daddy.zh-cn');
    harness.assertCleanDispose('agy-daddy.zh-cn');
  } finally {
    await harness.cleanup();
  }
});

test('AGYD-182 回归：Antigravity 2.39 Customize Sidebar / Side Question / Fork-Worktree / Native Plugins 全 9 语翻译、正则捕获组与保护容器守卫', async () => {
  const v239Keys = [
    'Organize by',
    'Projects & Groups',
    'Manual order',
    'Latest reply',
    'Status filter',
    'Worktree scope',
    'Active only',
    'Show CLI sessions',
    'Show CLI trusted projects',
    'No conversations match the current filter',
    'Move to Project',
    'Side Question running',
    'Side Question completed',
    'Side Question completed (unread)',
    'Mark Side Question read',
    'Jump to unread Side Question',
    'View running Side Question',
    'Focused Side Question',
    'Fork in Current Folder',
    'Fork in New Git Worktree',
    'Fork in New Worktree',
    'Forked conversation created',
    'No completed step available to fork yet',
    'This conversation has no non-user steps to fork from yet',
    'Cannot fork: conversation has no assistant steps yet',
    'Opened a new native conversation in this worktree',
    'Open Plugin'
  ];

  const nonEnLangs = ['zh', 'zh-TW', 'ja', 'ko', 'es', 'pt', 'fr', 'ru', 'it'];
  for (const lang of nonEnLangs) {
    for (const key of v239Keys) {
      const tr = translateText(key, { lang });
      assert.notEqual(tr, key, `${lang} must translate v2.39 key "${key}"`);
    }
    const selItem = translateText('Select Sidebar Item 3', { lang });
    assert.ok(selItem.includes('3'), `${lang} Select Sidebar Item 3 must preserve capture group: ${selItem}`);
    const showMore = translateText('Show 5 More', { lang });
    assert.ok(showMore.includes('5'), `${lang} Show 5 More must preserve capture group: ${showMore}`);
  }
  assert.equal(translateText('Select Sidebar Item 3', { lang: 'zh' }), '选择侧栏第 3 项');
  assert.equal(translateText('Show 5 More', { lang: 'zh' }), '再显示 5 项');

  const harness = createMockHostHarness({
    seedAnchors: [{ tag: 'div', attr: 'data-testid', val: 'conversation-row-sidebar' }]
  });
  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port, hostToken: harness.bridge.hostToken });

    const customizePopover = createMockElement('div', harness.mockDoc);
    customizePopover.setAttribute('role', 'dialog');
    const orgLabel = createMockElement('span', harness.mockDoc);
    orgLabel.textContent = 'Organize by';
    const projGroupOpt = createMockElement('button', harness.mockDoc);
    projGroupOpt.textContent = 'Projects & Groups';
    const sqBadge = createMockElement('span', harness.mockDoc);
    sqBadge.textContent = 'Side Question running';
    const forkBtn = createMockElement('button', harness.mockDoc);
    forkBtn.textContent = 'Fork in New Git Worktree';
    const openPluginBtn = createMockElement('button', harness.mockDoc);
    openPluginBtn.textContent = 'Open Plugin';
    for (const el of [orgLabel, projGroupOpt, sqBadge, forkBtn, openPluginBtn]) {
      customizePopover.appendChild(el);
    }
    harness.mockDoc.body.appendChild(customizePopover);

    // 受保护容器（#agy-daddy-host、pre/code）及模型/权限标签/短标识符不得被误翻
    const hostRoot = createMockElement('div', harness.mockDoc);
    hostRoot.setAttribute('id', 'agy-daddy-host');
    const hostText = createMockElement('span', harness.mockDoc);
    hostText.textContent = 'Organize by';
    hostRoot.appendChild(hostText);
    harness.mockDoc.body.appendChild(hostRoot);

    const codeBlock = createMockElement('pre', harness.mockDoc);
    const codeText = createMockElement('code', harness.mockDoc);
    codeText.textContent = 'Fork in New Git Worktree';
    codeBlock.appendChild(codeText);
    harness.mockDoc.body.appendChild(codeBlock);

    const modelOption = createMockElement('div', harness.mockDoc);
    modelOption.setAttribute('role', 'option');
    modelOption.textContent = 'Gemini 4 Neon (High)';
    const permOption = createMockElement('div', harness.mockDoc);
    permOption.setAttribute('role', 'option');
    permOption.textContent = 'Always Proceed';
    const shortKeyCode = createMockElement('span', harness.mockDoc);
    shortKeyCode.textContent = 'key';
    harness.mockDoc.body.appendChild(modelOption);
    harness.mockDoc.body.appendChild(permOption);
    harness.mockDoc.body.appendChild(shortKeyCode);

    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    await harness.updatePluginSettings('agy-daddy.zh-cn', { lang: 'zh', englishLabels: true });
    assert.equal(await waitUntil(() => orgLabel.textContent === '组织方式'), true);
    assert.equal(projGroupOpt.textContent, '项目与分组');
    assert.equal(sqBadge.textContent, '旁路提问运行中');
    assert.equal(forkBtn.textContent, '在新 Git 工作树分叉');
    assert.equal(openPluginBtn.textContent, '打开插件');

    // 受保护节点保持原文
    assert.equal(hostText.textContent, 'Organize by');
    assert.equal(codeText.textContent, 'Fork in New Git Worktree');
    assert.equal(modelOption.textContent, 'Gemini 4 Neon (High)');
    assert.equal(permOption.textContent, 'Always Proceed');
    assert.equal(shortKeyCode.textContent, 'key');

    // 切换 zh-TW 与 ja 验证多语种 DOM 切换
    await harness.updatePluginSettings('agy-daddy.zh-cn', { lang: 'zh-TW' });
    assert.equal(await waitUntil(() => projGroupOpt.textContent === '專案與群組'), true);
    assert.equal(sqBadge.textContent, '旁路提問執行中');
    assert.equal(forkBtn.textContent, '在新 Git 工作樹分叉');

    await harness.updatePluginSettings('agy-daddy.zh-cn', { lang: 'ja' });
    assert.equal(await waitUntil(() => orgLabel.textContent === '整理方法'), true);
    assert.equal(projGroupOpt.textContent, 'プロジェクトとグループ');
    assert.equal(sqBadge.textContent, 'サイドクエスチョン実行中');
    assert.equal(forkBtn.textContent, '新しい Git ワークツリーでフォーク');

    // 切回 en 完全还原
    await harness.updatePluginSettings('agy-daddy.zh-cn', { lang: 'en' });
    assert.equal(await waitUntil(() => orgLabel.textContent === 'Organize by'), true);
    assert.equal(projGroupOpt.textContent, 'Projects & Groups');
    assert.equal(sqBadge.textContent, 'Side Question running');
    assert.equal(forkBtn.textContent, 'Fork in New Git Worktree');
    assert.equal(openPluginBtn.textContent, 'Open Plugin');

    await harness.unloadPlugin('agy-daddy.zh-cn');
    harness.assertCleanDispose('agy-daddy.zh-cn');
  } finally {
    await harness.cleanup();
  }
});

test('AGYD-235 回归：Antigravity 2.40.0 浏览器静音/回到顶部/侧栏Plugins/Banked Resets/Thinking effort/企业策略/插件权限/远程控制全 9 语翻译、正则替换、打包内联与防误翻守卫', async () => {
  const v240Keys = [
    'Mute Tab',
    'Unmute Tab',
    'Mute tab',
    'Unmute tab',
    'Scroll to Top',
    'Show Plugins',
    'Collapse Plugins',
    'Expand Plugins',
    'Working Section',
    'Inbox Mode',
    'Auto-Resolve',
    'Banked resets vault',
    'Your banked reset was applied. You can continue your conversation immediately.',
    'About thinking effort',
    'Guided model selection',
    'Disabled by your organization',
    'Plugins are disabled by your organization. Built-in plugins remain active.',
    'The plugin marketplace is disabled by your organization.',
    'Browser is disabled by administrator',
    'No models are enabled by your organization policy. Contact your administrator to allow models.',
    'Review plugin before installing',
    'Review skill before installing',
    'Review bundle before adding',
    'Allowed by you',
    'Included with plugin',
    'Revoke all',
    'Manage hooks',
    'Untrusted sidecar',
    'Open Remote Control',
    'Connect to SSH Host…',
    'Stop SSH Server…',
    'Seasonal touches'
  ];

  const nonEnLangs = ['zh', 'zh-TW', 'ja', 'ko', 'es', 'pt', 'fr', 'ru', 'it'];
  for (const lang of nonEnLangs) {
    for (const key of v240Keys) {
      const tr = translateText(key, { lang });
      assert.notEqual(tr, key, `${lang} must translate v2.40.0 key "${key}"`);
    }
    const scrollUnread = translateText('Scroll to Bottom (3 unread)', { lang });
    assert.ok(scrollUnread.includes('3'), `${lang} Scroll to Bottom (3 unread) must preserve capture group: ${scrollUnread}`);
    const leftCount = translateText('2 left', { lang });
    assert.ok(leftCount.includes('2'), `${lang} 2 left must preserve capture group: ${leftCount}`);
    const redeemedPlural = translateText('Redeemed 1 reset! Gemini limits are back to 100%.', { lang });
    assert.ok(redeemedPlural.includes('1 reset') && redeemedPlural.includes('Gemini limits'), `${lang} Redeemed plural must preserve capture groups: ${redeemedPlural}`);
    const redeemedSingular = translateText('Redeemed 1 reset! Gemini Pro is back to 100%.', { lang });
    assert.ok(redeemedSingular.includes('1 reset') && redeemedSingular.includes('Gemini Pro'), `${lang} Redeemed singular must preserve capture groups: ${redeemedSingular}`);
    const expiresLine = translateText('Gemini Pro · Expires Dec 31 (5 days left)', { lang });
    assert.ok(expiresLine.includes('Gemini Pro') && expiresLine.includes('Dec 31') && expiresLine.includes('5'), `${lang} Expires line must preserve capture groups: ${expiresLine}`);
    const effortFor = translateText('Thinking effort for Gemini 4 Neon (High)', { lang });
    assert.ok(effortFor.includes('Gemini 4 Neon (High)'), `${lang} Thinking effort for must preserve capture group: ${effortFor}`);
    const muteMic = translateText('Mute mic (⌘⇧M)', { lang });
    assert.ok(muteMic.includes('⌘⇧M'), `${lang} Mute mic must preserve shortcut: ${muteMic}`);
    const unmuteAgy = translateText('Unmute Antigravity (⌘⇧A)', { lang });
    assert.ok(unmuteAgy.includes('⌘⇧A'), `${lang} Unmute Antigravity must preserve shortcut: ${unmuteAgy}`);
  }

  assert.equal(translateText('Scroll to Bottom (3 unread)', { lang: 'zh' }), '滚动到底部（3 条未读）');
  assert.equal(translateText('Thinking effort for Gemini 4 Neon (High)', { lang: 'zh' }), 'Gemini 4 Neon (High) 的推理强度');

  // 验证 agy-daddy-host/src/core/injector.js 打包内联 ./src/renderer.js 正常产出并支持按需词典包
  const { bundlePluginRendererSource } = require(path.join(HOST_ROOT, 'src', 'core', 'injector'));
  const bundled = bundlePluginRendererSource(path.join(PLUGIN_ROOT, 'src', 'renderer.js'), PLUGIN_ROOT);
  assert.ok(bundled.includes('zh-cn.get-dictionary-pack'), 'Bundled renderer must include on-demand dictionary loader');

  const harness = createMockHostHarness({
    seedAnchors: [{ tag: 'div', attr: 'data-testid', val: 'conversation-row-sidebar' }]
  });
  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port, hostToken: harness.bridge.hostToken });

    const container = createMockElement('div', harness.mockDoc);
    const muteBtn = createMockElement('button', harness.mockDoc);
    muteBtn.textContent = 'Mute Tab';
    const scrollTopBtn = createMockElement('button', harness.mockDoc);
    scrollTopBtn.textContent = 'Scroll to Top';
    const collapseBtn = createMockElement('button', harness.mockDoc);
    collapseBtn.textContent = 'Collapse Plugins';
    const effortBtn = createMockElement('button', harness.mockDoc);
    effortBtn.textContent = 'About thinking effort';
    const reviewTitle = createMockElement('span', harness.mockDoc);
    reviewTitle.textContent = 'Review plugin before installing';
    for (const el of [muteBtn, scrollTopBtn, collapseBtn, effortBtn, reviewTitle]) {
      container.appendChild(el);
    }
    harness.mockDoc.body.appendChild(container);

    // 受保护节点（#agy-daddy-host、pre/code、模型选项、权限预设、短标识符）不得被误翻
    const hostRoot = createMockElement('div', harness.mockDoc);
    hostRoot.setAttribute('id', 'agy-daddy-host');
    const hostText = createMockElement('span', harness.mockDoc);
    hostText.textContent = 'Mute Tab';
    hostRoot.appendChild(hostText);
    harness.mockDoc.body.appendChild(hostRoot);

    const codeBlock = createMockElement('pre', harness.mockDoc);
    const codeText = createMockElement('code', harness.mockDoc);
    codeText.textContent = 'Scroll to Top';
    codeBlock.appendChild(codeText);
    harness.mockDoc.body.appendChild(codeBlock);

    const modelOption = createMockElement('div', harness.mockDoc);
    modelOption.setAttribute('role', 'option');
    modelOption.textContent = 'Gemini 4 Neon (High)';
    const permOption = createMockElement('div', harness.mockDoc);
    permOption.setAttribute('role', 'option');
    permOption.textContent = 'Always Proceed';
    const shortKeyCode = createMockElement('span', harness.mockDoc);
    shortKeyCode.textContent = 'key';
    harness.mockDoc.body.appendChild(modelOption);
    harness.mockDoc.body.appendChild(permOption);
    harness.mockDoc.body.appendChild(shortKeyCode);

    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    await harness.updatePluginSettings('agy-daddy.zh-cn', { lang: 'zh', englishLabels: true });
    assert.equal(await waitUntil(() => muteBtn.textContent === '静音标签页'), true);
    assert.equal(scrollTopBtn.textContent, '滚动到顶部');
    assert.equal(collapseBtn.textContent, '折叠插件');
    assert.equal(effortBtn.textContent, '关于推理强度');
    assert.equal(reviewTitle.textContent, '安装前审查插件');

    assert.equal(hostText.textContent, 'Mute Tab');
    assert.equal(codeText.textContent, 'Scroll to Top');
    assert.equal(modelOption.textContent, 'Gemini 4 Neon (High)');
    assert.equal(permOption.textContent, 'Always Proceed');
    assert.equal(shortKeyCode.textContent, 'key');

    await harness.updatePluginSettings('agy-daddy.zh-cn', { lang: 'zh-TW' });
    assert.equal(await waitUntil(() => muteBtn.textContent === '靜音分頁'), true);
    assert.equal(scrollTopBtn.textContent, '捲動到頂部');
    assert.equal(collapseBtn.textContent, '折疊外掛');

    await harness.updatePluginSettings('agy-daddy.zh-cn', { lang: 'ja' });
    assert.equal(await waitUntil(() => muteBtn.textContent === 'タブをミュート'), true);
    assert.equal(scrollTopBtn.textContent, '一番上までスクロール');
    assert.equal(collapseBtn.textContent, 'プラグインを折りたたむ');

    await harness.updatePluginSettings('agy-daddy.zh-cn', { lang: 'en' });
    assert.equal(await waitUntil(() => muteBtn.textContent === 'Mute Tab'), true);
    assert.equal(scrollTopBtn.textContent, 'Scroll to Top');
    assert.equal(collapseBtn.textContent, 'Collapse Plugins');
    assert.equal(effortBtn.textContent, 'About thinking effort');
    assert.equal(reviewTitle.textContent, 'Review plugin before installing');

    await harness.unloadPlugin('agy-daddy.zh-cn');
    harness.assertCleanDispose('agy-daddy.zh-cn');
  } finally {
    await harness.cleanup();
  }
});
