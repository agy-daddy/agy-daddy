'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const HOST_ROOT = process.env.AGY_DADDY_HOST_DIR
  ? path.resolve(process.env.AGY_DADDY_HOST_DIR)
  : path.resolve(PLUGIN_ROOT, '..', 'agy-daddy-host');

const { createMockHostHarness, createMockElement, createMockDocument } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
const { readFileSafe, writeFileSafe, writeBinaryFileSafe, resolveSafeEditablePath } = require('../src/file-service');
const { matchMessages, resolveStepIndexForTurn, exportConversationMarkdown, exportConversationHtml, activate: activateNode, deactivate: deactivateNode } = require('../src/node');
const { createScopedRpcClient } = require(path.join(HOST_ROOT, 'src', 'core', 'rpc'));
const {
  buildExportFilename,
  normalizeDomMessagesToSteps,
  pickLatestCascadeId,
  normalizeExportFormat,
  normalizeExportFormats,
  ensureFileExtension,
  closeUnclosedCodeFences,
  extractConversationTurns,
  sliceStepsForLongImage,
  exportConversationLongImageHtml,
  buildSliceFilePath,
  isValidPngBuffer,
  inspectPngNonBackgroundRatio,
  buildMinimalPngBuffer,
  renderHtmlToPngBuffer,
  buildMinimalPdfBuffer,
  renderHtmlToPdfBuffer,
  openSaveFileDialog,
  openDirectoryDialog
} = require('../src/conversation-export');
const {
  listSessions,
  batchArchiveSessions,
  batchDeleteSessions
} = require('../src/session-batch');
const { isSafeExternalUrl, mount: mountChatNav, dispose: disposeChatNav } = require('../src/renderer');
const {
  countCodeLines,
  extractCodeLanguage,
  isCodeBlockCompleted,
  computeCollapseScrollCompensation
} = require('../src/code-block-enhancer');
const {
  isEditableElement,
  isKeyQuestionText,
  extractOutlineItems,
  filterOutlineItems
} = require('../src/outline-rail');

async function waitUntil(predicate, timeoutMs = 2000, intervalMs = 15) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  if (predicate()) return;
  throw new Error(`waitUntil timed out after ${timeoutMs}ms`);
}

test('file-service 安全原子读写与系统黑名单/凭据目录/大小/外链协议守卫', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cnav-file-'));
  try {
    const fPath = path.join(tmp, 'note.md');
    const w = writeFileSafe(`file://${fPath}`, '# 标题\n正文');
    assert.equal(w.ok, true);

    const r = readFileSafe(fPath);
    assert.equal(r.ok, true);
    assert.match(r.content, /# 标题/);

    assert.equal(readFileSafe('relative/bad.txt').ok, false);
    assert.equal(writeFileSafe('/tmp/x\0y', 'a').ok, false);
    assert.equal(writeFileSafe(fPath, 'a'.repeat(100), { maxBytes: 50 }).ok, false);

    // 系统关键目录与凭据目录全拦截
    for (const blocked of [
      '/etc/hosts',
      '/System/Library/CoreServices/SystemVersion.plist',
      '/usr/bin/env',
      '/Applications/Antigravity.app/Contents/Info.plist',
      '/Users/tester/.ssh/id_ed25519',
      '/Users/tester/.gnupg/secring.gpg',
      '/Users/tester/.aws/credentials',
      '/Users/tester/Library/Application Support/1Password/vault.db'
    ]) {
      assert.equal(resolveSafeEditablePath(blocked), null, `should block ${blocked}`);
      assert.equal(readFileSafe(blocked).ok, false);
      assert.equal(writeFileSafe(blocked, 'evil').ok, false);
    }

    assert.equal(isSafeExternalUrl('https://github.com/agy-daddy'), true);
    assert.equal(isSafeExternalUrl('http://localhost:8080'), true);
    assert.equal(isSafeExternalUrl('mailto:dev@example.com'), true);
    assert.equal(isSafeExternalUrl('javascript:alert(1)'), false);
    assert.equal(isSafeExternalUrl('file:///etc/passwd'), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('微内核契约 v2：isolated 世界、主题门禁、样式自注入、ctx.surfaces 插槽、托管设置与命令、快捷键/行内编辑与零残留 dispose', async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'agy-plugin.json'), 'utf8'));
  assert.equal(manifest.world, 'isolated');
  assert.equal((manifest.permissions || []).includes('page:main-world'), false);
  assert.equal(manifest.contributes?.migrations, undefined);

  const forbidden = [/#10b981/i, /#34d399/i, /#059669/i, /#38bdf8/i, /#7dd3fc/i, /#0369a1/i, /#0c4a6e/i, /#fb923c/i, /#c2410c/i];
  for (const file of fs.readdirSync(path.join(PLUGIN_ROOT, 'src'))) {
    const src = fs.readFileSync(path.join(PLUGIN_ROOT, 'src', file), 'utf8');
    for (const re of forbidden) assert.equal(re.test(src), false, `${file} violated theme gate: ${re}`);
    assert.equal(src.includes('registerSection'), false, `${file} must not use deprecated registerSection`);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cnav-ed-'));
  const editFilePath = path.join(tmpDir, 'plan.md');
  fs.writeFileSync(editFilePath, '# 原内容', 'utf8');

  const thinkingEvents = [];
  const rowClicks = [];
  const harness = createMockHostHarness({
    seedAnchors: [
      { tag: 'div', attr: 'data-testid', val: 'autoscroll-viewport' },
      { tag: 'div', attr: 'data-testid', val: 'turn-cards-container' },
      { tag: 'button', attr: 'data-testid', val: 'thinking-collapsible-trigger' },
      { tag: 'div', attr: 'aria-label', val: '文件查看器标题栏' }
    ]
  });

  // 添加 3 个侧栏会话行测试 ⌘1~⌘9 与角标
  const rows = [0, 1, 2].map((idx) => {
    const row = createMockElement('div', harness.mockDoc);
    row.setAttribute('data-testid', 'conversation-row-sidebar');
    row.setAttribute('aria-selected', idx === 0 ? 'true' : 'false');
    row.addEventListener('click', () => rowClicks.push(idx));
    harness.mockDoc.body.appendChild(row);
    return row;
  });

  // 设置文件路径给文件查看器标题栏
  const headerEl = harness.mockDoc.querySelector('[aria-label="文件查看器标题栏"]');
  headerEl.setAttribute('data-file-path', editFilePath);

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });

    await harness.rendererHost.mountPlugin('test.zh.mock', {
      mount(ctx) { ctx.events.on('chat:thinking-expanded@1', (p) => thinkingEvents.push(p)); }
    });

    const loaded = await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    assert.equal(loaded.trust.world, 'isolated');
    assert.ok(harness.isolatedWorlds.has('agy-daddy.chat-nav'));

    // 验证样式已自注入 document head
    const injectedStyle = harness.mockDoc.head.querySelector('[data-agy-style="agy-daddy.chat-nav"]');
    assert.ok(injectedStyle);
    assert.match(injectedStyle.textContent, /#agy-chat-nav-float/);
    assert.match(injectedStyle.textContent, /#agy-inline-file-editor-panel/);

    const dock = harness.mockDoc.getElementById('agy-chat-nav-float');
    assert.ok(dock);
    for (const btnId of ['agy-nav-top', 'agy-nav-prev', 'agy-nav-next', 'agy-nav-bottom', 'agy-nav-think', 'agy-nav-copy-id', 'agy-nav-export-md', 'agy-nav-search-toggle']) {
      const btn = harness.mockDoc.getElementById(btnId);
      assert.ok(btn, `missing ${btnId}`);
      assert.match(btn.innerHTML, /<svg\b/i, `${btnId} should render SVG icon`);
      assert.equal(btn.textContent.trim(), '', `${btnId} should not render plain text`);
      assert.ok(btn.getAttribute('title'), `${btnId} should have title`);
      assert.ok(btn.getAttribute('aria-label'), `${btnId} should have aria-label`);
    }
    const editBtn = harness.mockDoc.getElementById('agy-file-editor-controls');
    assert.ok(editBtn);

    // 验证私有 /settings 路由已移除
    const legacySettingsResp = await fetch(`http://127.0.0.1:${port}/plugins/agy-daddy.chat-nav/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': loaded.pluginToken },
      body: '{}'
    });
    assert.equal(legacySettingsResp.status, 404);

    // 验证命令已注册
    const topRes = await harness.executeCommand('chat-nav.scroll-top');
    assert.equal(topRes.ok, true);
    const bottomRes = await harness.executeCommand('chat-nav.scroll-bottom');
    assert.equal(bottomRes.ok, true);
    const expandCmdRes = await harness.executeCommand('chat-nav.expand-thinking');
    assert.equal(expandCmdRes.ok, true);

    // 验证 ctx.surfaces 提供 chat.navButtons，且悬浮条内置全文检索框（零跨插件依赖）
    const surfaceMounted = [];
    let chatNavApi = null;
    await harness.rendererHost.mountPlugin('test.ext.consumer', {
      mount(ctx) {
        chatNavApi = ctx.services.get('chat-nav');
        ctx.surfaces.mount('chat.navButtons', (slotEl) => {
          const btn = createMockElement('button', harness.mockDoc);
          btn.id = 'test-navbtn-surface-child';
          slotEl.appendChild(btn);
          surfaceMounted.push('chat.navButtons');
          return () => btn.remove();
        });
      }
    });
    assert.ok(chatNavApi);
    assert.deepEqual(surfaceMounted, ['chat.navButtons']);
    assert.ok(harness.mockDoc.getElementById('agy-chat-search-slot').querySelector('#agy-chat-search-box'));
    assert.ok(harness.mockDoc.getElementById('agy-chat-nav-extra').querySelector('#test-navbtn-surface-child'));

    // 验证托管设置热更新：隐藏悬浮导航条撤销插槽，重新开启自动恢复插槽与内置检索框挂载
    await harness.updatePluginSettings('agy-daddy.chat-nav', { showFloatDock: false });
    assert.equal(harness.mockDoc.getElementById('agy-chat-nav-float'), null);
    assert.equal(harness.mockDoc.getElementById('agy-chat-search-box'), null);
    await harness.updatePluginSettings('agy-daddy.chat-nav', { showFloatDock: true });
    await waitUntil(() => Boolean(
      harness.mockDoc.getElementById('agy-chat-nav-float')
      && harness.mockDoc.getElementById('agy-chat-search-slot')?.querySelector('#agy-chat-search-box')
      && harness.mockDoc.getElementById('agy-chat-nav-extra')?.querySelector('#test-navbtn-surface-child')
    ));
    assert.ok(harness.mockDoc.getElementById('agy-chat-nav-float'));
    assert.ok(harness.mockDoc.getElementById('agy-chat-search-slot').querySelector('#agy-chat-search-box'));
    assert.ok(harness.mockDoc.getElementById('agy-chat-nav-extra').querySelector('#test-navbtn-surface-child'));

    // 验证按住 ⌘ 展示序号角标并在松开后消失
    harness.mockDoc.dispatchEvent({ type: 'keydown', key: 'Meta', metaKey: true, shiftKey: false, ctrlKey: false, altKey: false });
    assert.equal(rows[0].children.some((c) => c.getAttribute('data-agy-conv-badge') === '1'), true);
    assert.equal(rows[2].children.some((c) => c.getAttribute('data-agy-conv-badge') === '3'), true);
    harness.mockDoc.dispatchEvent({ type: 'keyup', key: 'Meta', metaKey: false });
    assert.equal(rows[0].children.some((c) => c.getAttribute('data-agy-conv-badge') === '1'), false);

    // ⌘2 切换到第二个会话；⌘⇧3 截图热键必须跳过不被劫持
    let screenshotPrevented = false;
    harness.mockDoc.dispatchEvent({
      type: 'keydown',
      key: '3',
      code: 'Digit3',
      metaKey: true,
      shiftKey: true,
      ctrlKey: false,
      altKey: false,
      preventDefault() { screenshotPrevented = true; }
    });
    assert.equal(screenshotPrevented, false);

    harness.mockDoc.dispatchEvent({ type: 'keydown', key: '2', code: 'Digit2', metaKey: true, shiftKey: false, ctrlKey: false, altKey: false });
    assert.deepEqual(rowClicks, [1]);
    assert.equal(rows[1].getAttribute('aria-selected'), 'true');

    // ⌃Tab 循环到第三个会话；⌘⇧[ 返回第二个
    harness.mockDoc.dispatchEvent({ type: 'keydown', key: 'Tab', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false });
    assert.deepEqual(rowClicks, [1, 2]);
    harness.mockDoc.dispatchEvent({ type: 'keydown', key: '[', code: 'BracketLeft', metaKey: true, shiftKey: true, ctrlKey: false, altKey: false });
    assert.deepEqual(rowClicks, [1, 2, 1]);

    // 行内文件编辑 ✏️ -> 修改 -> ⌘S 保存 -> ↩️ 完成
    editBtn.click();
    await waitUntil(() => Boolean(harness.mockDoc.getElementById('agy-inline-file-textarea')));
    const ta = harness.mockDoc.getElementById('agy-inline-file-textarea');
    assert.ok(ta);
    assert.equal(ta.value, '# 原内容');
    ta.value = '# 新修订内容';
    harness.mockDoc.dispatchEvent({ type: 'keydown', key: 's', metaKey: true, shiftKey: false, ctrlKey: false, altKey: false });
    await waitUntil(() => fs.readFileSync(editFilePath, 'utf8') === '# 新修订内容');
    assert.equal(fs.readFileSync(editFilePath, 'utf8'), '# 新修订内容');
    harness.mockDoc.getElementById('agy-inline-file-done').click();
    assert.equal(harness.mockDoc.getElementById('agy-inline-file-editor-panel'), null);

    // 验证隔离世界跨世界服务调用（expandThinking + 广播事件）
    const expanded = await chatNavApi.expandThinking();
    assert.equal(expanded, 1);
    await waitUntil(() => thinkingEvents.length === 1);
    assert.equal(thinkingEvents.length, 1);

    await harness.rendererHost.disposePlugin('test.zh.mock');
    await harness.rendererHost.disposePlugin('test.ext.consumer');
    await harness.unloadPlugin('agy-daddy.chat-nav');
    assert.equal(harness.mockDoc.getElementById('agy-chat-nav-float'), null);
    assert.equal(harness.mockDoc.getElementById('agy-file-editor-controls'), null);
    assert.equal(harness.mockDoc.head.querySelector('[data-agy-style="agy-daddy.chat-nav"]'), null);
    harness.assertCleanDispose('agy-daddy.chat-nav');
  } finally {
    await harness.cleanup();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('上轮/下轮在 turn-cards-container 为空时基于 autoscroll-viewport 内轮次坐标精准跳转', async () => {
  const doc = createMockDocument([]);
  const vp = createMockElement('div', doc);
  vp.setAttribute('data-testid', 'autoscroll-viewport');
  vp.scrollTop = 0;
  vp.scrollHeight = 2000;
  vp.clientHeight = 500;
  vp.getBoundingClientRect = () => ({ top: 0, bottom: 500, left: 0, right: 800, width: 800, height: 500 });
  doc.body.appendChild(vp);

  const emptyTcc = createMockElement('div', doc);
  emptyTcc.setAttribute('data-testid', 'turn-cards-container');
  vp.appendChild(emptyTcc);

  const turnPositions = [100, 600, 1200];
  for (const pos of turnPositions) {
    const turn = createMockElement('div', doc);
    turn.setAttribute('data-testid', 'user-message');
    turn.getBoundingClientRect = () => ({ top: pos - vp.scrollTop, bottom: pos - vp.scrollTop + 60, left: 40, right: 760, width: 720, height: 60 });
    vp.appendChild(turn);
  }

  const ctx = {
    anchors: {
      query: (n) => (n === 'chat.scrollViewport' ? vp : (n === 'chat.messageList' ? emptyTcc : null)),
      queryAll: () => [],
      observe: () => () => {}
    },
    events: { emit: () => {}, on: () => () => {} },
    services: { provide: () => () => {} },
    surfaces: { provide: () => () => {} },
    styles: { inject: () => () => {} },
    settings: { get: () => ({ showFloatDock: true }), onChange: () => () => {} },
    bridge: { post: async () => ({ ok: true }) }
  };

  try {
    await mountChatNav(ctx, { document: doc, window: { innerWidth: 1200, innerHeight: 800 } });
    const nextBtn = doc.getElementById('agy-nav-next');
    const prevBtn = doc.getElementById('agy-nav-prev');

    nextBtn.click();
    assert.equal(vp.scrollTop, 88);
    nextBtn.click();
    assert.equal(vp.scrollTop, 588);
    nextBtn.click();
    assert.equal(vp.scrollTop, 1188);

    prevBtn.click();
    assert.equal(vp.scrollTop, 588);
    prevBtn.click();
    assert.equal(vp.scrollTop, 88);
  } finally {
    disposeChatNav();
  }
});

test('思按钮支持展开与收起双向切换，兼容 worked-for-collapsible 且不伪造 aria-expanded', async () => {
  const doc = createMockDocument([]);
  const vp = createMockElement('div', doc);
  vp.setAttribute('data-testid', 'autoscroll-viewport');
  doc.body.appendChild(vp);

  const workedTrigger = createMockElement('button', doc);
  workedTrigger.setAttribute('data-testid', 'worked-for-collapsible');
  workedTrigger.setAttribute('aria-expanded', 'false');
  let workedClicks = 0;
  workedTrigger.addEventListener('click', () => {
    workedClicks++;
    const cur = workedTrigger.getAttribute('aria-expanded') === 'true';
    workedTrigger.setAttribute('aria-expanded', cur ? 'false' : 'true');
  });
  vp.appendChild(workedTrigger);

  const stateTrigger = createMockElement('button', doc);
  stateTrigger.setAttribute('data-testid', 'thinking-collapsible-trigger');
  stateTrigger.setAttribute('data-state', 'closed');
  let stateClicks = 0;
  stateTrigger.addEventListener('click', () => {
    stateClicks++;
    const cur = stateTrigger.getAttribute('data-state') === 'open';
    stateTrigger.setAttribute('data-state', cur ? 'closed' : 'open');
  });
  vp.appendChild(stateTrigger);

  const emitted = [];
  const ctx = {
    anchors: {
      query: (n) => (n === 'chat.scrollViewport' ? vp : null),
      queryAll: (n) => (n === 'chat.thinkingTrigger' ? [stateTrigger] : []),
      observe: () => () => {}
    },
    events: { emit: (topic, payload) => emitted.push({ topic, payload }), on: () => () => {} },
    services: { provide: () => () => {} },
    surfaces: { provide: () => () => {} },
    styles: { inject: () => () => {} },
    settings: { get: () => ({ showFloatDock: true }), onChange: () => () => {} },
    bridge: { post: async () => ({ ok: true }) }
  };

  try {
    await mountChatNav(ctx, { document: doc, window: { innerWidth: 1200, innerHeight: 800 } });
    const thinkBtn = doc.getElementById('agy-nav-think');

    // 第一次点击：展开全部思考块，且不向 stateTrigger 伪造写入 aria-expanded
    thinkBtn.click();
    assert.equal(workedTrigger.getAttribute('aria-expanded'), 'true');
    assert.equal(stateTrigger.getAttribute('data-state'), 'open');
    assert.equal(stateTrigger.getAttribute('aria-expanded'), null);
    assert.equal(thinkBtn.getAttribute('data-active'), 'true');
    assert.equal(emitted.at(-1).topic, 'chat:thinking-expanded@1');

    // 第二次点击：全部已展开，转为收起
    thinkBtn.click();
    assert.equal(workedTrigger.getAttribute('aria-expanded'), 'false');
    assert.equal(stateTrigger.getAttribute('data-state'), 'closed');
    assert.equal(thinkBtn.getAttribute('data-active'), 'false');
    assert.equal(emitted.at(-1).topic, 'chat:thinking-collapsed@1');

    // 第三次点击：再次展开
    thinkBtn.click();
    assert.equal(workedTrigger.getAttribute('aria-expanded'), 'true');
    assert.equal(stateTrigger.getAttribute('data-state'), 'open');
    assert.equal(workedClicks, 3);
    assert.equal(stateClicks, 3);
  } finally {
    disposeChatNav();
  }
});

test('悬浮栏位置动态紧贴对话区右边框，且响应 chat:search-close@1 关闭搜索框', async () => {
  const doc = createMockDocument([]);
  const vp = createMockElement('div', doc);
  vp.setAttribute('data-testid', 'autoscroll-viewport');
  let vpRight = 760;
  vp.getBoundingClientRect = () => ({ top: 40, bottom: 840, left: 260, right: vpRight, width: vpRight - 260, height: 800 });
  doc.body.appendChild(vp);

  const listeners = new Map();
  let providedSvc = null;
  const ctx = {
    anchors: {
      query: (n) => (n === 'chat.scrollViewport' ? vp : null),
      queryAll: () => [],
      observe: () => () => {}
    },
    events: {
      emit: () => {},
      on: (topic, fn) => {
        if (!listeners.has(topic)) listeners.set(topic, new Set());
        listeners.get(topic).add(fn);
        return () => listeners.get(topic)?.delete(fn);
      }
    },
    services: { provide: (_name, svc) => { providedSvc = svc; return () => {}; } },
    surfaces: { provide: () => () => {} },
    styles: { inject: () => () => {} },
    settings: { get: () => ({ showFloatDock: true }), onChange: () => () => {} },
    bridge: { post: async () => ({ ok: true }) }
  };

  try {
    await mountChatNav(ctx, { document: doc, window: { innerWidth: 1400, innerHeight: 900 } });
    const dock = doc.getElementById('agy-chat-nav-float');
    assert.equal(dock.style.right, '646px');
    assert.equal(dock.style.top, '440px');
    assert.equal(dock.style.getPropertyValue('--agy-chat-area-width'), '500px');

    // 右侧分栏关闭，对话区右边界扩展到 1392
    vpRight = 1392;
    providedSvc.syncDockPosition();
    assert.equal(dock.style.right, '14px');
    assert.equal(dock.style.getPropertyValue('--agy-chat-area-width'), '1132px');

    // 搜索按钮打开后，收到 chat:search-close@1 立即收起
    const toggleBtn = doc.getElementById('agy-nav-search-toggle');
    const slot = doc.getElementById('agy-chat-search-slot');
    toggleBtn.click();
    assert.equal(slot.className, 'agy-search-open');
    assert.equal(toggleBtn.getAttribute('data-active'), 'true');

    for (const fn of listeners.get('chat:search-close@1') || []) {
      fn({ reason: 'close-button' });
    }
    assert.equal(slot.className, 'agy-search-collapsed');
    assert.equal(toggleBtn.getAttribute('data-active'), 'false');
  } finally {
    disposeChatNav();
  }
});

test('matchMessages 关键字与正则全文检索逻辑及非法正则兜底', () => {
  const msgs = ['Check auth middleware', 'Fix database pool leak', 'AUTH retry token'];
  const plain = matchMessages(msgs, 'auth');
  assert.equal(plain.ok, true);
  assert.equal(plain.total, 2);

  const rx = matchMessages(msgs, 'auth.*(middleware|retry)', { regexMode: true });
  assert.equal(rx.ok, true);
  assert.equal(rx.total, 2);

  const sensitive = matchMessages(msgs, 'AUTH', { caseSensitive: true });
  assert.equal(sensitive.ok, true);
  assert.equal(sensitive.total, 1);

  const badRx = matchMessages(msgs, '[unclosed', { regexMode: true });
  assert.equal(badRx.ok, false);
});

test('内置对话全文检索：Node 命令、实时搜索跳转、托管设置热更新、关闭与卸载零残留', async () => {
  const harness = createMockHostHarness({
    seedAnchors: [
      { tag: 'div', attr: 'data-testid', val: 'autoscroll-viewport' },
      { tag: 'div', attr: 'data-testid', val: 'turn-cards-container' },
      { tag: 'button', attr: 'data-testid', val: 'thinking-collapsible-trigger' }
    ]
  });

  const vp = harness.mockDoc.querySelector('[data-testid="autoscroll-viewport"]');
  const emptyTcc = harness.mockDoc.querySelector('[data-testid="turn-cards-container"]');
  const streamWrap = createMockElement('div', harness.mockDoc);
  vp.appendChild(streamWrap);

  const u1 = createMockElement('div', harness.mockDoc);
  u1.setAttribute('data-testid', 'user-message');
  u1.textContent = 'First turn: setup database';
  const r1 = createMockElement('div', harness.mockDoc);
  r1.setAttribute('data-testid', 'agent-response');
  r1.textContent = 'Second turn: verify proxy gateway';
  const r2 = createMockElement('div', harness.mockDoc);
  r2.setAttribute('data-testid', 'agent-response');
  r2.textContent = 'Third turn: finalize DATABASE index';
  streamWrap.appendChild(u1);
  streamWrap.appendChild(r1);
  streamWrap.appendChild(r2);

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });

    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    assert.equal(emptyTcc.children.length, 0);

    // 验证 Node 侧 chat-nav.search 命令
    const cmdRes = await harness.executeCommand('chat-nav.search', ['gateway', ['alpha', 'proxy gateway']]);
    assert.equal(cmdRes.total, 1);

    const toggleBtn = harness.mockDoc.getElementById('agy-nav-search-toggle');
    const searchSlot = harness.mockDoc.getElementById('agy-chat-search-slot');
    const input = harness.mockDoc.getElementById('agy-chat-search-input');
    const countEl = harness.mockDoc.getElementById('agy-chat-search-count');
    const nextBtn = harness.mockDoc.getElementById('agy-chat-search-next');
    const clearBtn = harness.mockDoc.getElementById('agy-chat-search-clear');

    // 打开搜索框 -> 输入 "database" 命中 2 条（u1, r2）
    toggleBtn.click();
    assert.equal(searchSlot.className, 'agy-search-open');
    assert.equal(toggleBtn.getAttribute('data-active'), 'true');

    input.value = 'database';
    input.dispatchEvent({ type: 'input', target: input });
    assert.equal(countEl.textContent, '1/2');
    assert.equal(u1.getAttribute('data-agy-search-hit'), 'active');

    // 下一条按钮与 Enter / Shift+Enter 循环跳转
    nextBtn.click();
    assert.equal(countEl.textContent, '2/2');
    assert.equal(r2.getAttribute('data-agy-search-hit'), 'active');

    input.dispatchEvent({ type: 'keydown', key: 'Enter', shiftKey: true });
    assert.equal(countEl.textContent, '1/2');
    assert.equal(u1.getAttribute('data-agy-search-hit'), 'active');

    input.dispatchEvent({ type: 'keydown', key: 'Enter', shiftKey: false });
    assert.equal(countEl.textContent, '2/2');
    assert.equal(r2.getAttribute('data-agy-search-hit'), 'active');

    // 验证托管设置热更新：searchCaseSensitive / searchRegexMode
    await harness.updatePluginSettings('agy-daddy.chat-nav', { searchCaseSensitive: true });
    assert.equal(countEl.textContent, '1/1');
    assert.equal(u1.getAttribute('data-agy-search-hit'), 'active');

    await harness.updatePluginSettings('agy-daddy.chat-nav', { searchCaseSensitive: false, searchRegexMode: true });
    input.value = 'setup.*database|finalize';
    input.dispatchEvent({ type: 'change', target: input });
    assert.equal(countEl.textContent, '1/2');

    // 点击关闭按钮 × -> 清空检索并收起搜索框
    clearBtn.click();
    assert.equal(input.value, '');
    assert.equal(countEl.textContent, '0/0');
    assert.equal(u1.getAttribute('data-agy-search-hit'), null);
    assert.equal(r2.getAttribute('data-agy-search-hit'), null);
    assert.equal(searchSlot.className, 'agy-search-collapsed');
    assert.equal(toggleBtn.getAttribute('data-active'), 'false');

    // 再次打开并用 Escape 清空关闭
    toggleBtn.click();
    assert.equal(searchSlot.className, 'agy-search-open');
    input.value = 'gateway';
    input.dispatchEvent({ type: 'input', target: input });
    assert.equal(countEl.textContent, '1/1');
    assert.equal(r1.getAttribute('data-agy-search-hit'), 'active');

    input.dispatchEvent({ type: 'keydown', key: 'Escape' });
    assert.equal(countEl.textContent, '0/0');
    assert.equal(r1.getAttribute('data-agy-search-hit'), null);
    assert.equal(searchSlot.className, 'agy-search-collapsed');
    assert.equal(toggleBtn.getAttribute('data-active'), 'false');

    // 搜索命中状态下隐藏悬浮条（showFloatDock: false）也必须清理高亮
    toggleBtn.click();
    input.value = 'gateway';
    input.dispatchEvent({ type: 'input', target: input });
    assert.equal(r1.getAttribute('data-agy-search-hit'), 'active');
    await harness.updatePluginSettings('agy-daddy.chat-nav', { showFloatDock: false });
    assert.equal(r1.getAttribute('data-agy-search-hit'), null);

    // 卸载清理校验
    await harness.unloadPlugin('agy-daddy.chat-nav');
    assert.equal(r1.getAttribute('data-agy-search-hit'), null);
    harness.assertCleanDispose('agy-daddy.chat-nav');
  } finally {
    await harness.cleanup();
  }
});

test('conversation-export 纯函数：Markdown/HTML/PDF 渲染、格式归一化、二进制安全写入与文件名生成', async () => {
  const md = exportConversationMarkdown([
    { userInput: { userResponse: '你好' } },
    { plannerResponse: { thinking: '内部推理', response: '已完成' } }
  ], { cascadeId: 'cid-9', model: 'gemini-4', title: '测试归档' });
  assert.match(md, /^# 测试归档/);
  assert.match(md, /Session ID: `cid-9`/);
  assert.match(md, /Model: `gemini-4`/);
  assert.match(md, /<summary>Thinking<\/summary>/);
  assert.match(md, /已完成/);

  const html = exportConversationHtml([
    { userInput: { userResponse: '<script>alert(1)</script>\n\n```js\nconst a = 1;\n```' } },
    { plannerResponse: { thinking: '内部思考', response: '完成 [链接](https://example.com) 与 [坏链](javascript:alert(1))' } }
  ], { cascadeId: 'cid-9', model: 'gemini-4', title: 'HTML <测试>' });
  assert.match(html, /^<!DOCTYPE html>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.equal(html.includes('<script>alert(1)</script>'), false);
  assert.equal(html.includes('javascript:alert(1)'), false);
  assert.match(html, /https:\/\/example\.com/);
  assert.match(html, /<pre><code data-lang="js">/);
  assert.match(html, /<details class="thinking-box"><summary>Thinking<\/summary>/);
  assert.equal(html.includes('<details class="thinking-box" open>'), false);

  const expandedHtml = exportConversationHtml([
    { plannerResponse: { thinking: '需要展开的思考', response: '结论' } }
  ], { cascadeId: 'cid-9', expandThinking: true });
  assert.match(expandedHtml, /<details class="thinking-box" open><summary>Thinking<\/summary>/);

  const pdfBuf = await renderHtmlToPdfBuffer(html, { plainText: md, meta: { title: 'Test PDF' } });
  assert.equal(Buffer.isBuffer(pdfBuf), true);
  assert.equal(pdfBuf.subarray(0, 5).toString('ascii'), '%PDF-');
  assert.match(pdfBuf.toString('ascii'), /%%EOF/);

  const minPdf = buildMinimalPdfBuffer('Line 1\nLine 2 (test)', { title: 'Min' });
  assert.equal(minPdf.subarray(0, 8).toString('ascii'), '%PDF-1.4');

  const tmpBin = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cnav-bin-'));
  try {
    const pdfPath = path.join(tmpBin, 'out.pdf');
    const wb = writeBinaryFileSafe(pdfPath, pdfBuf);
    assert.equal(wb.ok, true);
    assert.equal(Buffer.compare(fs.readFileSync(pdfPath), pdfBuf), 0);
    assert.equal(writeBinaryFileSafe('/etc/evil.pdf', pdfBuf).ok, false);
  } finally {
    fs.rmSync(tmpBin, { recursive: true, force: true });
  }

  assert.deepEqual(normalizeExportFormats(['pdf', 'md', 'pdf', 'bad', 'html']), ['pdf', 'md', 'html']);
  assert.deepEqual(normalizeExportFormats([]), ['md']);
  assert.equal(ensureFileExtension('/tmp/chat', 'pdf'), '/tmp/chat.pdf');
  assert.equal(ensureFileExtension('/tmp/chat.html', 'html'), '/tmp/chat.html');

  const fname = buildExportFilename({
    title: 'Fix: auth/token?*',
    cascadeId: '12345678-abcd-efgh',
    format: 'pdf',
    date: new Date(2026, 10, 23, 22, 30, 5)
  });
  assert.equal(fname, 'antigravity-Fix-auth-token-20261123-223005.pdf');

  const steps = normalizeDomMessagesToSteps([
    { role: 'user', text: '用户提问' },
    { role: 'assistant', text: '助手回答' }
  ]);
  assert.equal(steps.length, 2);
  assert.equal(steps[0].userInput.userResponse, '用户提问');
  assert.equal(steps[1].plannerResponse.response, '助手回答');

  const latest = pickLatestCascadeId({
    'old-id': { lastModifiedTime: '2026-11-20T10:00:00Z' },
    'new-id': { lastModifiedTime: '2026-11-23T10:00:00Z' }
  });
  assert.equal(latest, 'new-id');

  const dlgErr = await openSaveFileDialog({
    saveDialogFn: async () => ({ ok: false, error: 'DIALOG_ERR' })
  });
  assert.equal(dlgErr.ok, false);
  assert.equal(dlgErr.cancelled, false);
  assert.equal(dlgErr.error, 'DIALOG_ERR');

  const dirErr = await openDirectoryDialog({
    dirPickerFn: async () => ({ ok: false, error: 'DIR_ERR' })
  });
  assert.equal(dirErr.ok, false);
  assert.equal(dirErr.cancelled, false);
  assert.equal(dirErr.error, 'DIR_ERR');
});

test('复制会话 ID 与多格式对话导出（保存对话框默认行为、默认路径直存、单选直出/多选先选格式、目录浏览与零残留）', async () => {
  async function waitUntil(predicate, timeoutMs = 2000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (predicate()) return;
      await new Promise((r) => setTimeout(r, 15));
    }
    throw new Error('waitUntil timed out');
  }
  const tmpExportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cnav-export-'));
  const tmpCustomDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cnav-custom-'));
  const prevExportDir = process.env.AGY_DADDY_EXPORT_DIR;
  const prevDlgRes = process.env.AGY_DADDY_TEST_SAVE_DIALOG_RESULT;
  const prevDirDlgRes = process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT;
  process.env.AGY_DADDY_EXPORT_DIR = tmpExportDir;

  const sessionUuid = '11111111-2222-3333-4444-555555555555';
  const fallbackUuid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  let useRpcTrajectory = true;

  const harness = createMockHostHarness({
    pageUrl: `https://127.0.0.1:51410/cascade/${sessionUuid}`,
    seedAnchors: [
      { tag: 'div', attr: 'data-testid', val: 'autoscroll-viewport' },
      { tag: 'div', attr: 'data-testid', val: 'turn-cards-container' },
      { tag: 'button', attr: 'data-testid', val: 'thinking-collapsible-trigger' }
    ],
    onRpc(method, body) {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            [fallbackUuid]: { lastModifiedTime: '2026-11-23T22:00:00Z', summary: 'RPC 回退会话' }
          }
        };
      }
      if (method === 'GetCascadeTrajectory') {
        if (!useRpcTrajectory) return { steps: [] };
        return {
          steps: [
            { userInput: { userResponse: `请排查 ${body.cascadeId}` } },
            { plannerResponse: { thinking: '分析日志', response: '已定位并修复' } }
          ]
        };
      }
      return { ok: true };
    }
  });

  const vp = harness.mockDoc.querySelector('[data-testid="autoscroll-viewport"]');
  const uEl = createMockElement('div', harness.mockDoc);
  uEl.setAttribute('data-testid', 'user-message');
  uEl.textContent = 'DOM 兜底问题';
  const aEl = createMockElement('div', harness.mockDoc);
  aEl.setAttribute('data-testid', 'agent-response');
  aEl.textContent = 'DOM 兜底答复';
  vp.appendChild(uEl);
  vp.appendChild(aEl);

  const copiedTexts = [];
  const mockClipboard = {
    clipboard: {
      async writeText(txt) {
        copiedTexts.push(String(txt));
      }
    }
  };

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    const loaded = await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    const worldCtx = harness.isolatedWorlds.get('agy-daddy.chat-nav');
    if (worldCtx) worldCtx.navigator = mockClipboard;

    // 1. 命令与服务验证：chat-nav.copy-id / chat-nav.export-md / chat-nav.browseExportDir / chat-nav-node
    const copyCmdRes = await harness.executeCommand('chat-nav.copy-id');
    assert.equal(copyCmdRes.ok, true);
    assert.equal(copyCmdRes.cascadeId, fallbackUuid);

    const expCmdRes = await harness.executeCommand('chat-nav.export-md', [{
      cascadeId: 'cid-cmd',
      steps: [{ userInput: { userResponse: '命令导出内容' } }]
    }]);
    assert.equal(expCmdRes.ok, true);
    assert.match(expCmdRes.markdown, /命令导出内容/);

    process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT = tmpCustomDir;
    const browseRes = await harness.executeCommand('chat-nav.browseExportDir');
    assert.equal(browseRes.ok, true);
    assert.equal(browseRes.cancelled, false);
    assert.equal(browseRes.path, tmpCustomDir);

    const chatNavNode = harness.bus.getServiceProxy('chat-nav-node');
    const sessRes = await chatNavNode.getActiveSessionId();
    assert.equal(sessRes.ok, true);
    assert.equal(sessRes.cascadeId, fallbackUuid);

    // 2. 点击右侧悬浮栏「复制会话 ID」按钮
    const copyBtn = harness.mockDoc.getElementById('agy-nav-copy-id');
    const toastEl = harness.mockDoc.getElementById('agy-chat-nav-toast');
    assert.ok(copyBtn);
    copyBtn.click();
    await waitUntil(() => copiedTexts.length >= 1 && !toastEl.hidden);
    assert.equal(copiedTexts[0], sessionUuid);
    assert.equal(copyBtn.getAttribute('data-active'), 'true');
    assert.equal(toastEl.hidden, false);
    assert.match(toastEl.textContent, /已复制会话 ID/);

    // 3. 默认设置（单选 ['md'] + exportSaveBehavior: 'dialog'）：不弹格式选择菜单，直接触发保存对话框
    const exportBtn = harness.mockDoc.getElementById('agy-nav-export-md');
    const fmtMenu = harness.mockDoc.getElementById('agy-export-format-menu');
    assert.ok(exportBtn);
    assert.ok(fmtMenu);
    assert.equal(fmtMenu.hidden, true);

    // 3a. 对话框取消：提示已取消导出且不写盘
    process.env.AGY_DADDY_TEST_SAVE_DIALOG_RESULT = '__CANCEL__';
    exportBtn.click();
    await waitUntil(() => !exportBtn.disabled && /已取消导出/.test(toastEl.textContent));
    assert.equal(fmtMenu.hidden, true);
    assert.equal(exportBtn.disabled, false);
    assert.match(toastEl.textContent, /已取消导出/);
    assert.equal(fs.readdirSync(tmpExportDir).length, 0);

    // 3b. 对话框选择路径：写入对应 .md 文件并复制到剪贴板
    const dialogMdPath = path.join(tmpExportDir, 'dialog-picked');
    process.env.AGY_DADDY_TEST_SAVE_DIALOG_RESULT = dialogMdPath;
    exportBtn.click();
    await waitUntil(() => !exportBtn.disabled && fs.existsSync(`${dialogMdPath}.md`) && copiedTexts.length >= 2);
    assert.equal(exportBtn.disabled, false);
    assert.equal(fs.existsSync(`${dialogMdPath}.md`), true);
    assert.match(fs.readFileSync(`${dialogMdPath}.md`, 'utf8'), new RegExp(`请排查 ${sessionUuid}`));
    assert.equal(copiedTexts.length, 2);
    assert.match(copiedTexts[1], /已定位并修复/);

    // 4. 修改默认行为为 direct + 自定义默认保存路径：直接写入该目录，不弹对话框
    process.env.AGY_DADDY_TEST_SAVE_DIALOG_RESULT = '__CANCEL__';
    await harness.updatePluginSettings('agy-daddy.chat-nav', {
      exportSaveBehavior: 'direct',
      exportSaveDir: tmpCustomDir
    });
    exportBtn.click();
    await waitUntil(() => !exportBtn.disabled && fs.readdirSync(tmpCustomDir).some((f) => f.endsWith('.md')));
    const directMdFiles = fs.readdirSync(tmpCustomDir).filter((f) => f.endsWith('.md'));
    assert.equal(directMdFiles.length, 1);
    assert.match(fs.readFileSync(path.join(tmpCustomDir, directMdFiles[0]), 'utf8'), /已定位并修复/);

    // 5. 多选格式 ['md', 'html', 'pdf']：点击导出先弹出格式选择浮层，再按默认保存交互执行
    await harness.updatePluginSettings('agy-daddy.chat-nav', {
      exportFormats: ['md', 'html', 'pdf'],
      exportSaveBehavior: 'direct',
      exportSaveDir: tmpCustomDir
    });
    exportBtn.click();
    assert.equal(fmtMenu.hidden, false);
    assert.ok(harness.mockDoc.getElementById('agy-export-fmt-md'));
    assert.ok(harness.mockDoc.getElementById('agy-export-fmt-html'));
    assert.ok(harness.mockDoc.getElementById('agy-export-fmt-pdf'));
    const allFmtBtn = harness.mockDoc.getElementById('agy-export-fmt-all');
    assert.ok(allFmtBtn);
    assert.match(allFmtBtn.textContent, /全部保存/);

    // 5a. 点击 HTML 格式选项 -> 收起菜单并直接保存为 .html
    harness.mockDoc.getElementById('agy-export-fmt-html').click();
    assert.equal(fmtMenu.hidden, true);
    await waitUntil(() => !exportBtn.disabled && fs.readdirSync(tmpCustomDir).some((f) => f.endsWith('.html')));
    const htmlFiles = fs.readdirSync(tmpCustomDir).filter((f) => f.endsWith('.html'));
    assert.equal(htmlFiles.length, 1);
    assert.match(fs.readFileSync(path.join(tmpCustomDir, htmlFiles[0]), 'utf8'), /<!DOCTYPE html>/);

    // 5b. 再次打开菜单并切回 dialog 模式导出 PDF -> 验证合法 %PDF- 文件落盘
    await harness.updatePluginSettings('agy-daddy.chat-nav', {
      exportSaveBehavior: 'dialog'
    });
    const dialogPdfPath = path.join(tmpExportDir, 'picked-pdf');
    process.env.AGY_DADDY_TEST_SAVE_DIALOG_RESULT = dialogPdfPath;
    exportBtn.click();
    assert.equal(fmtMenu.hidden, false);
    harness.mockDoc.getElementById('agy-export-fmt-pdf').click();
    await waitUntil(() => !exportBtn.disabled && fs.existsSync(`${dialogPdfPath}.pdf`));
    assert.equal(fs.existsSync(`${dialogPdfPath}.pdf`), true);
    assert.equal(fs.readFileSync(`${dialogPdfPath}.pdf`).subarray(0, 5).toString('ascii'), '%PDF-');

    // 5c. 点击「全部保存」（dialog 模式）：先取消文件夹选择，再选定独立目录一次性写入 .md / .html / .pdf
    const batchDialogDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cnav-batch-dlg-'));
    const batchDirectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cnav-batch-dir-'));
    try {
      process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT = '__CANCEL__';
      exportBtn.click();
      assert.equal(fmtMenu.hidden, false);
      harness.mockDoc.getElementById('agy-export-fmt-all').click();
      assert.equal(fmtMenu.hidden, true);
      await waitUntil(() => !exportBtn.disabled && /已取消导出/.test(toastEl.textContent));
      assert.match(toastEl.textContent, /已取消导出/);
      assert.equal(fs.readdirSync(batchDialogDir).length, 0);

      process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT = batchDialogDir;
      exportBtn.click();
      harness.mockDoc.getElementById('agy-export-fmt-all').click();
      await waitUntil(() => !exportBtn.disabled && fs.readdirSync(batchDialogDir).length === 3);
      assert.equal(exportBtn.disabled, false);
      assert.match(toastEl.textContent, /已全部保存 3 个文件/);
      const dlgFiles = fs.readdirSync(batchDialogDir).sort();
      assert.equal(dlgFiles.length, 3);
      const baseStems = new Set(dlgFiles.map((f) => f.replace(/\.(md|html|pdf)$/, '')));
      assert.equal(baseStems.size, 1);
      assert.equal(dlgFiles.some((f) => f.endsWith('.md')), true);
      assert.equal(dlgFiles.some((f) => f.endsWith('.html')), true);
      assert.equal(dlgFiles.some((f) => f.endsWith('.pdf')), true);
      assert.equal(fs.readFileSync(path.join(batchDialogDir, dlgFiles.find((f) => f.endsWith('.pdf')))).subarray(0, 5).toString('ascii'), '%PDF-');

      // 5d. direct 模式下点击「全部保存」：不弹对话框直接批量写入目标目录
      await harness.updatePluginSettings('agy-daddy.chat-nav', {
        exportSaveBehavior: 'direct',
        exportSaveDir: batchDirectDir
      });
      process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT = '__CANCEL__';
      exportBtn.click();
      harness.mockDoc.getElementById('agy-export-fmt-all').click();
      await waitUntil(() => !exportBtn.disabled && fs.readdirSync(batchDirectDir).length === 3);
      const dirFiles = fs.readdirSync(batchDirectDir).sort();
      assert.equal(dirFiles.length, 3);

      // 5e. 部分失败容错：chat-nav.export-all 当 PDF 渲染抛错时，MD 与 HTML 仍成功落盘且 partial === true
      const partialRes = await harness.executeCommand('chat-nav.export-all', [{
        formats: ['md', 'html', 'pdf'],
        saveBehavior: 'direct',
        outputDir: batchDirectDir,
        cascadeId: sessionUuid,
        pdfRenderer() { throw new Error('MOCK_PDF_RENDER_FAIL'); }
      }]);
      assert.equal(partialRes.ok, true);
      assert.equal(partialRes.partial, true);
      assert.equal(partialRes.succeeded.length, 2);
      assert.equal(partialRes.failed.length, 1);
      assert.equal(partialRes.failed[0].format, 'pdf');
      assert.match(partialRes.failed[0].error, /MOCK_PDF_RENDER_FAIL/);

      // 5f. PDF 强制展开全部思考块，而独立 HTML 仍保持折叠
      let singlePdfHtml = '';
      const singlePdfRes = await harness.executeCommand('chat-nav.export', [{
        format: 'pdf',
        saveBehavior: 'direct',
        outputDir: batchDirectDir,
        cascadeId: sessionUuid,
        pdfRenderer(htmlInput) {
          singlePdfHtml = String(htmlInput || '');
          return Buffer.from('%PDF-1.4\n%%EOF\n', 'ascii');
        }
      }]);
      assert.equal(singlePdfRes.ok, true);
      assert.match(singlePdfHtml, /<details class="thinking-box" open><summary>Thinking<\/summary>/);

      let batchPdfHtml = '';
      const batchPdfDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cnav-batch-open-'));
      try {
        const batchOpenRes = await harness.executeCommand('chat-nav.export-all', [{
          formats: ['html', 'pdf'],
          saveBehavior: 'direct',
          outputDir: batchPdfDir,
          cascadeId: sessionUuid,
          pdfRenderer(htmlInput) {
            batchPdfHtml = String(htmlInput || '');
            return Buffer.from('%PDF-1.4\n%%EOF\n', 'ascii');
          }
        }]);
        assert.equal(batchOpenRes.ok, true);
        assert.match(batchPdfHtml, /<details class="thinking-box" open><summary>Thinking<\/summary>/);
        const savedHtmlFile = fs.readdirSync(batchPdfDir).find((f) => f.endsWith('.html'));
        assert.ok(savedHtmlFile);
        const savedHtmlText = fs.readFileSync(path.join(batchPdfDir, savedHtmlFile), 'utf8');
        assert.match(savedHtmlText, /<details class="thinking-box"><summary>Thinking<\/summary>/);
        assert.equal(savedHtmlText.includes('<details class="thinking-box" open>'), false);
      } finally {
        fs.rmSync(batchPdfDir, { recursive: true, force: true });
      }
    } finally {
      fs.rmSync(batchDialogDir, { recursive: true, force: true });
      fs.rmSync(batchDirectDir, { recursive: true, force: true });
    }

    // 6. 改回单选 ['pdf'] + direct：点击导出直接触发保存交互，不再弹格式菜单
    await harness.updatePluginSettings('agy-daddy.chat-nav', {
      exportFormats: ['pdf'],
      exportSaveBehavior: 'direct',
      exportSaveDir: tmpCustomDir
    });
    exportBtn.click();
    assert.equal(fmtMenu.hidden, true);
    await waitUntil(() => !exportBtn.disabled && fs.readdirSync(tmpCustomDir).some((f) => f.endsWith('.pdf')));
    const directPdfFiles = fs.readdirSync(tmpCustomDir).filter((f) => f.endsWith('.pdf'));
    assert.equal(directPdfFiles.length, 1);
    assert.equal(fs.readFileSync(path.join(tmpCustomDir, directPdfFiles[0])).subarray(0, 5).toString('ascii'), '%PDF-');

    // 7. RPC 返回空步骤时自动降级 DOM 消息导出
    useRpcTrajectory = false;
    const domRes = await fetch(`http://127.0.0.1:${port}/plugins/agy-daddy.chat-nav/export-md`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': loaded.pluginToken },
      body: JSON.stringify({
        cascadeId: sessionUuid,
        domMessages: [
          { role: 'user', text: 'DOM 兜底问题' },
          { role: 'assistant', text: 'DOM 兜底答复' }
        ]
      })
    });
    const domJson = await domRes.json();
    assert.equal(domJson.ok, true);
    assert.match(domJson.markdown, /DOM 兜底问题/);
    assert.match(domJson.markdown, /DOM 兜底答复/);

    await harness.unloadPlugin('agy-daddy.chat-nav');
    harness.assertCleanDispose('agy-daddy.chat-nav');
  } finally {
    if (prevExportDir === undefined) delete process.env.AGY_DADDY_EXPORT_DIR;
    else process.env.AGY_DADDY_EXPORT_DIR = prevExportDir;
    if (prevDlgRes === undefined) delete process.env.AGY_DADDY_TEST_SAVE_DIALOG_RESULT;
    else process.env.AGY_DADDY_TEST_SAVE_DIALOG_RESULT = prevDlgRes;
    if (prevDirDlgRes === undefined) delete process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT;
    else process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT = prevDirDlgRes;
    await harness.cleanup();
    fs.rmSync(tmpExportDir, { recursive: true, force: true });
    fs.rmSync(tmpCustomDir, { recursive: true, force: true });
  }
});

test('悬浮栏 z-index 低于弹窗/浮层与自定义项增强中心，并在弹窗或自定义项打开时自动让位及收起导出菜单', async () => {
  const { CHAT_NAV_STYLES } = require('../src/styles');
  const { HOST_TOGGLE_CSS, SHADOW_CSS } = require('../../agy-daddy-plugin-customizations/src/styles');
  assert.equal(/z-index:\s*214748/.test(CHAT_NAV_STYLES), false, 'CHAT_NAV_STYLES must not use 214748xxxx z-index');
  assert.match(CHAT_NAV_STYLES, /#agy-chat-nav-float\s*\{[\s\S]*?z-index:\s*15;/);
  assert.match(CHAT_NAV_STYLES, /#agy-chat-nav-float\[data-under-dialog="true"\]\s*\{\s*z-index:\s*1;\s*\}/);
  assert.match(CHAT_NAV_STYLES, /#agy-chat-outline-rail\s*\{[\s\S]*?z-index:\s*14;/);
  assert.match(CHAT_NAV_STYLES, /#agy-chat-outline-popover\s*\{[\s\S]*?z-index:\s*15;/);

  const chatNavZValues = Array.from(CHAT_NAV_STYLES.matchAll(/z-index:\s*(\d+)/g), (m) => Number(m[1]));
  const maxChatNavZ = Math.max(...chatNavZValues);
  const customPageZ = Number(SHADOW_CSS.match(/\.cc-page-shell\s*\{[\s\S]*?z-index:\s*(\d+)/)?.[1]);
  const customToggleZ = Number(HOST_TOGGLE_CSS.match(/#agy-customizations-native-toggle-root\s*\{[\s\S]*?z-index:\s*(\d+)/)?.[1]);
  const customOverlayZ = Number(HOST_TOGGLE_CSS.match(/#agy-customizations-page-overlay\s*\{[\s\S]*?z-index:\s*(\d+)/)?.[1]);
  assert.ok(maxChatNavZ < customPageZ, `chat-nav max z-index (${maxChatNavZ}) must be < customizations page (${customPageZ})`);
  assert.ok(maxChatNavZ < customToggleZ, `chat-nav max z-index (${maxChatNavZ}) must be < customizations toggle (${customToggleZ})`);
  assert.ok(maxChatNavZ < customOverlayZ, `chat-nav max z-index (${maxChatNavZ}) must be < customizations overlay (${customOverlayZ})`);

  const doc = createMockDocument([]);
  const vp = createMockElement('div', doc);
  vp.setAttribute('data-testid', 'autoscroll-viewport');
  vp.getBoundingClientRect = () => ({ top: 40, bottom: 840, left: 260, right: 1000, width: 740, height: 800 });
  doc.body.appendChild(vp);

  const dialogObservers = new Set();
  let providedSvc = null;
  const ctx = {
    anchors: {
      query: (n) => (n === 'chat.scrollViewport' ? vp : null),
      queryAll: () => [],
      observe: (anchorName, fn) => {
        if (anchorName === 'settings.dialog') {
          dialogObservers.add(fn);
          return () => dialogObservers.delete(fn);
        }
        return () => {};
      }
    },
    events: { emit: () => {}, on: () => () => {} },
    services: { provide: (_name, svc) => { providedSvc = svc; return () => {}; } },
    surfaces: { provide: () => () => {} },
    styles: { inject: () => () => {} },
    settings: {
      get: () => ({ showFloatDock: true, exportFormats: ['md', 'html'] }),
      onChange: () => () => {}
    },
    bridge: { post: async () => ({ ok: true }) }
  };

  try {
    await mountChatNav(ctx, { document: doc, window: { innerWidth: 1400, innerHeight: 900 } });
    const dock = doc.getElementById('agy-chat-nav-float');
    assert.ok(dock);
    assert.equal(dock.getAttribute('data-under-dialog'), 'false');

    // 先打开导出格式菜单，随后出现可见 [role="dialog"] 时应自动让位并关闭导出菜单
    const exportBtn = doc.getElementById('agy-nav-export-md');
    const fmtMenu = doc.getElementById('agy-export-format-menu');
    exportBtn.click();
    assert.equal(fmtMenu.hidden, false);

    const dialogEl = createMockElement('div', doc);
    dialogEl.setAttribute('role', 'dialog');
    doc.body.appendChild(dialogEl);
    for (const fn of dialogObservers) fn(dialogEl);
    assert.equal(dock.getAttribute('data-under-dialog'), 'true');
    assert.equal(fmtMenu.hidden, true);

    // 隐藏的弹窗不应触发让位
    dialogEl.hidden = true;
    assert.equal(providedSvc.syncDockDialogLayering(), false);
    assert.equal(dock.getAttribute('data-under-dialog'), 'false');

    dialogEl.hidden = false;
    dialogEl.setAttribute('aria-hidden', 'true');
    assert.equal(providedSvc.syncDockDialogLayering(), false);
    assert.equal(dock.getAttribute('data-under-dialog'), 'false');

    // 移除原弹窗，校验 alertdialog 与 dialog[open] 同样触发让位
    dialogEl.remove();
    assert.equal(providedSvc.syncDockDialogLayering(), false);
    assert.equal(dock.getAttribute('data-under-dialog'), 'false');

    const alertDialog = createMockElement('div', doc);
    alertDialog.setAttribute('role', 'alertdialog');
    doc.body.appendChild(alertDialog);
    assert.equal(providedSvc.syncDockDialogLayering(), true);
    assert.equal(dock.getAttribute('data-under-dialog'), 'true');
    alertDialog.remove();

    const nativeDialog = createMockElement('dialog', doc);
    nativeDialog.setAttribute('open', '');
    doc.body.appendChild(nativeDialog);
    assert.equal(providedSvc.syncDockDialogLayering(), true);
    assert.equal(dock.getAttribute('data-under-dialog'), 'true');
    nativeDialog.remove();

    for (const fn of dialogObservers) fn(null);
    assert.equal(dock.getAttribute('data-under-dialog'), 'false');

    // 自定义项独立全屏浮层（Shadow DOM 弹窗）可见时，同样自动让位并收起导出菜单
    exportBtn.click();
    assert.equal(fmtMenu.hidden, false);
    const customOverlay = createMockElement('div', doc);
    customOverlay.id = 'agy-customizations-page-overlay';
    doc.body.appendChild(customOverlay);
    assert.equal(providedSvc.syncDockDialogLayering(), true);
    assert.equal(dock.getAttribute('data-under-dialog'), 'true');
    assert.equal(fmtMenu.hidden, true);
    customOverlay.hidden = true;
    assert.equal(providedSvc.syncDockDialogLayering(), false);
    assert.equal(dock.getAttribute('data-under-dialog'), 'false');
    customOverlay.remove();

    // 自定义项原地增强视图可见时自动让位，隐藏/切回原生后恢复
    const customEnhanced = createMockElement('div', doc);
    customEnhanced.id = 'agy-customizations-enhanced-root';
    doc.body.appendChild(customEnhanced);
    assert.equal(providedSvc.syncDockDialogLayering(), true);
    assert.equal(dock.getAttribute('data-under-dialog'), 'true');
    customEnhanced.hidden = true;
    assert.equal(providedSvc.syncDockDialogLayering(), false);
    assert.equal(dock.getAttribute('data-under-dialog'), 'false');
    customEnhanced.remove();
  } finally {
    disposeChatNav();
    assert.equal(dialogObservers.size, 0);
  }
});

test('自定义项增强中心先于对话栏增强加载并打开时，对话栏增强挂载后立即保持低层级让位且支持动态监听与清理', async () => {
  const doc = createMockDocument([]);
  const vp = createMockElement('div', doc);
  vp.setAttribute('data-testid', 'autoscroll-viewport');
  vp.getBoundingClientRect = () => ({ top: 40, bottom: 840, left: 260, right: 1000, width: 740, height: 800 });
  const msg = createMockElement('div', doc);
  msg.setAttribute('data-testid', 'user-message');
  msg.textContent = '第一轮问题';
  vp.appendChild(msg);
  doc.body.appendChild(vp);

  const customEnhanced = createMockElement('div', doc);
  customEnhanced.id = 'agy-customizations-enhanced-root';
  doc.body.appendChild(customEnhanced);

  const moCallbacks = [];
  let moDisconnected = 0;
  class FakeMutationObserver {
    constructor(cb) { this.cb = cb; }
    observe() { moCallbacks.push(this.cb); }
    disconnect() { moDisconnected += 1; }
  }

  const listeners = new Map();
  const ctx = {
    anchors: {
      query: (n) => (n === 'chat.scrollViewport' ? vp : null),
      queryAll: () => [],
      observe: () => () => {}
    },
    events: {
      emit: () => {},
      on: (ev, fn) => {
        if (!listeners.has(ev)) listeners.set(ev, new Set());
        listeners.get(ev).add(fn);
        return () => listeners.get(ev)?.delete(fn);
      }
    },
    services: { provide: () => () => {} },
    surfaces: { provide: () => () => {} },
    styles: { inject: () => () => {} },
    settings: {
      get: () => ({ showFloatDock: true, showOutlineRail: true }),
      onChange: () => () => {}
    },
    bridge: { post: async () => ({ ok: true }) }
  };

  try {
    await mountChatNav(ctx, {
      document: doc,
      window: { innerWidth: 1400, innerHeight: 900, MutationObserver: FakeMutationObserver }
    });
    const dock = doc.getElementById('agy-chat-nav-float');
    const rail = doc.getElementById('agy-chat-outline-rail');
    assert.ok(dock);
    assert.ok(rail);
    assert.equal(dock.getAttribute('data-under-dialog'), 'true');
    assert.equal(rail.getAttribute('data-under-dialog'), 'true');

    customEnhanced.hidden = true;
    for (const fn of listeners.get('customizations:display-mode-changed@1') || []) {
      fn({ displayMode: 'replace-native', viewMode: 'native' });
    }
    assert.equal(dock.getAttribute('data-under-dialog'), 'false');
    assert.equal(rail.getAttribute('data-under-dialog'), 'false');

    // 通过 MutationObserver 自动感知独立浮层的动态挂载与 hidden 属性变化
    const customOverlay = createMockElement('div', doc);
    customOverlay.id = 'agy-customizations-page-overlay';
    doc.body.appendChild(customOverlay);
    for (const cb of moCallbacks) {
      cb([{ type: 'childList', target: doc.body, addedNodes: [customOverlay], removedNodes: [] }]);
    }
    assert.equal(dock.getAttribute('data-under-dialog'), 'true');
    assert.equal(rail.getAttribute('data-under-dialog'), 'true');

    customOverlay.hidden = true;
    for (const cb of moCallbacks) {
      cb([{ type: 'attributes', target: customOverlay }]);
    }
    assert.equal(dock.getAttribute('data-under-dialog'), 'false');
    assert.equal(rail.getAttribute('data-under-dialog'), 'false');
  } finally {
    disposeChatNav();
    assert.ok(moCallbacks.length >= 1);
    assert.equal(moDisconnected, moCallbacks.length);
  }
});

test('code-block-enhancer 与 outline-rail 纯函数：行数统计、语言提取、完成态判定、滚动补偿与关键提问识别', () => {
  assert.equal(countCodeLines(''), 0);
  assert.equal(countCodeLines('a\nb\n'), 2);
  assert.equal(countCodeLines('line1\nline2\nline3'), 3);

  const doc = createMockDocument([]);
  const pre = createMockElement('pre', doc);
  const code = createMockElement('code', doc);
  code.className = 'language-TypeScript';
  pre.appendChild(code);
  assert.equal(extractCodeLanguage(pre), 'typescript');

  const nativeWrap = createMockElement('div', doc);
  const nativeHdr = createMockElement('div', doc);
  nativeHdr.textContent = 'python 复制代码';
  const barePre = createMockElement('pre', doc);
  nativeWrap.appendChild(nativeHdr);
  nativeWrap.appendChild(barePre);
  assert.equal(extractCodeLanguage(barePre, nativeHdr), 'python');

  // 滚动补偿：块顶在视口上方 300px，高度从 1000 折叠到 40（差 960），scrollTop=800 -> 500（零跳动）
  assert.equal(computeCollapseScrollCompensation({
    blockTop: -260,
    blockHeightBefore: 1000,
    blockHeightAfter: 40,
    viewportTop: 40,
    scrollTop: 800
  }), 500);

  // 块顶已在视口下方时不改变 scrollTop
  assert.equal(computeCollapseScrollCompensation({
    blockTop: 120,
    blockHeightBefore: 1000,
    blockHeightAfter: 40,
    viewportTop: 40,
    scrollTop: 200
  }), 200);

  // 流式输出中最后一个 agent-response 的尾代码块未完成，前序块已完成
  const vp = createMockElement('div', doc);
  vp.setAttribute('data-testid', 'autoscroll-viewport');
  doc.body.appendChild(vp);
  const r1 = createMockElement('div', doc);
  r1.setAttribute('data-testid', 'agent-response');
  const p1 = createMockElement('pre', doc);
  r1.appendChild(p1);
  const r2 = createMockElement('div', doc);
  r2.setAttribute('data-testid', 'agent-response');
  const p2 = createMockElement('pre', doc);
  const p3 = createMockElement('pre', doc);
  r2.appendChild(p2);
  r2.appendChild(p3);
  vp.appendChild(r1);
  vp.appendChild(r2);

  assert.equal(isCodeBlockCompleted(p1, { isAssistantBusy: true, doc, viewport: vp }), true);
  assert.equal(isCodeBlockCompleted(p2, { isAssistantBusy: true, doc, viewport: vp }), true);
  assert.equal(isCodeBlockCompleted(p3, { isAssistantBusy: true, doc, viewport: vp }), false);
  assert.equal(isCodeBlockCompleted(p3, { isAssistantBusy: false, doc, viewport: vp }), true);

  // 关键提问与可编辑节点判断
  assert.equal(isKeyQuestionText('为什么这里会出现内存泄漏？'), true);
  assert.equal(isKeyQuestionText('How should we migrate this service?'), true);
  assert.equal(isKeyQuestionText('请继续执行构建'), false);

  const ta = createMockElement('textarea', doc);
  const lex = createMockElement('div', doc);
  lex.setAttribute('data-lexical-editor', 'true');
  const plainDiv = createMockElement('div', doc);
  assert.equal(isEditableElement(ta, doc), true);
  assert.equal(isEditableElement(lex, doc), true);
  assert.equal(isEditableElement(plainDiv, doc), false);

  const u1 = createMockElement('div', doc);
  u1.setAttribute('data-testid', 'user-message');
  u1.textContent = '为什么 SSE 断连没有重连？';
  const u2 = createMockElement('div', doc);
  u2.setAttribute('data-testid', 'user-message');
  u2.textContent = '继续补全单元测试';
  vp.appendChild(u1);
  vp.appendChild(u2);
  const items = extractOutlineItems(vp);
  assert.equal(items.length, 4);
  assert.equal(filterOutlineItems(items, 'questions').length, 1);
  assert.equal(filterOutlineItems(items, 'code').length, 2);
});

test('代码块 Sticky 吸顶与长代码块折叠（含 Markdown/Artifacts、流式门禁、滚动补偿及零残留）', async () => {
  const doc = createMockDocument([]);
  const vp = createMockElement('div', doc);
  vp.setAttribute('data-testid', 'autoscroll-viewport');
  vp.scrollTop = 500;
  vp.scrollHeight = 3000;
  vp.clientHeight = 600;
  vp.getBoundingClientRect = () => ({ top: 100, bottom: 700, left: 40, right: 840, width: 800, height: 600 });
  doc.body.appendChild(vp);

  // 短代码块（10 行，不显示折叠按钮）
  const resp1 = createMockElement('div', doc);
  resp1.setAttribute('data-testid', 'agent-response');
  const shortPre = createMockElement('pre', doc);
  const shortCode = createMockElement('code', doc);
  shortCode.className = 'language-json';
  shortCode.textContent = Array.from({ length: 10 }, (_, i) => `  "k${i}": ${i}`).join('\n');
  shortPre.appendChild(shortCode);
  resp1.appendChild(shortPre);
  vp.appendChild(resp1);

  // 长代码块（60 行，带原生外壳与复制按钮）
  const resp2 = createMockElement('div', doc);
  resp2.setAttribute('data-testid', 'agent-response');
  const nativeCard = createMockElement('div', doc);
  let collapsedState = false;
  nativeCard.getBoundingClientRect = () => ({
    top: -150,
    bottom: collapsedState ? -110 : 850,
    left: 60,
    right: 800,
    width: 740,
    height: collapsedState ? 40 : 1000
  });
  const nativeHdr = createMockElement('div', doc);
  const langTxt = createMockElement('span', doc);
  langTxt.textContent = 'ts';
  const nativeCopy = createMockElement('button', doc);
  nativeCopy.setAttribute('aria-label', 'Copy code');
  nativeHdr.appendChild(langTxt);
  nativeHdr.appendChild(nativeCopy);
  const longPre = createMockElement('pre', doc);
  const longCode = createMockElement('code', doc);
  longCode.className = 'language-ts';
  longCode.textContent = Array.from({ length: 60 }, (_, i) => `const line${i} = ${i};`).join('\n');
  longPre.appendChild(longCode);
  nativeCard.appendChild(nativeHdr);
  nativeCard.appendChild(longPre);
  resp2.appendChild(nativeCard);
  vp.appendChild(resp2);

  // Artifact 中的长代码块（52 行，无原生顶栏，需注入吸顶顶栏）
  const artifactBox = createMockElement('div', doc);
  artifactBox.setAttribute('data-testid', 'artifact-panel');
  const artPre = createMockElement('pre', doc);
  const artCode = createMockElement('code', doc);
  artCode.className = 'language-python';
  artCode.textContent = Array.from({ length: 52 }, (_, i) => `def fn_${i}(): return ${i}`).join('\n');
  artPre.appendChild(artCode);
  artifactBox.appendChild(artPre);
  doc.body.appendChild(artifactBox);

  let busy = true;
  let svc = null;
  let settingsHandler = null;
  let currentSettings = {
    showFloatDock: false,
    showOutlineRail: false,
    enableCodeBlockSticky: true,
    enableCodeBlockFold: true,
    codeFoldMinLines: 48
  };

  const ctx = {
    hostDom: { isAssistantBusy: () => busy },
    anchors: {
      query: (n) => (n === 'chat.scrollViewport' ? vp : null),
      queryAll: () => [],
      observe: () => () => {}
    },
    events: { emit: () => {}, on: () => () => {} },
    services: { provide: (_name, api) => { svc = api; return () => {}; } },
    surfaces: { provide: () => () => {} },
    styles: { inject: () => () => {} },
    settings: {
      get: () => currentSettings,
      onChange: (fn) => { settingsHandler = fn; return () => {}; }
    },
    bridge: { post: async () => ({ ok: true }) }
  };

  try {
    await mountChatNav(ctx, { document: doc, window: { innerWidth: 1200, innerHeight: 800 } });

    // 短代码块注入了吸顶顶栏，但不显示折叠开关
    const shortHeader = resp1.querySelector('[data-agy-code-header="injected"]');
    assert.ok(shortHeader);
    assert.equal(shortHeader.querySelector('.agy-code-lang').textContent, 'json');
    assert.equal(shortHeader.querySelector('.agy-code-fold-btn').hidden, true);

    // 处于流式生成中（busy=true），resp2 最后一个代码块尚不可折叠；Artifact 块已完成可折叠
    assert.equal(nativeHdr.getAttribute('data-agy-code-header'), 'native');
    assert.equal(nativeCard.getAttribute('data-agy-code-wrap'), '1');
    const nativeFoldBtn = nativeHdr.querySelector('[data-agy-code-fold="1"]');
    assert.ok(nativeFoldBtn);
    assert.equal(nativeFoldBtn.hidden, true);

    const artFoldBtn = artifactBox.querySelector('[data-agy-code-fold="1"]');
    assert.ok(artFoldBtn);
    assert.equal(artFoldBtn.hidden, false);

    // 生成结束后刷新，长代码块出现折叠开关
    busy = false;
    svc.refreshCodeBlocks();
    assert.equal(nativeFoldBtn.hidden, false);

    // 点击折叠：标记 collapsed，同时视口 scrollTop 从 500 精确补偿到 250（100 - (-150) = 250）
    const origSetAttr = longPre.setAttribute.bind(longPre);
    longPre.setAttribute = (k, v) => {
      origSetAttr(k, v);
      if (k === 'data-agy-code-collapsed') collapsedState = v === 'true';
    };
    const origRemoveAttr = longPre.removeAttribute.bind(longPre);
    longPre.removeAttribute = (k) => {
      origRemoveAttr(k);
      if (k === 'data-agy-code-collapsed') collapsedState = false;
    };

    nativeFoldBtn.click();
    assert.equal(longPre.getAttribute('data-agy-code-collapsed'), 'true');
    assert.equal(nativeCard.getAttribute('data-agy-code-collapsed'), 'true');
    assert.equal(vp.scrollTop, 250);

    const collapsedBar = nativeCard.querySelector('[data-agy-code-collapsed-bar="1"]');
    assert.ok(collapsedBar);
    assert.equal(collapsedBar.hidden, false);

    // 点击折叠条展开
    collapsedBar.click();
    assert.equal(longPre.getAttribute('data-agy-code-collapsed'), null);
    assert.equal(collapsedBar.hidden, true);

    // 动态调高阈值到 80 行后，60 行代码块隐藏折叠按钮
    currentSettings = { ...currentSettings, codeFoldMinLines: 80 };
    settingsHandler(currentSettings);
    assert.equal(nativeFoldBtn.hidden, true);

    disposeChatNav();
    assert.equal(resp1.querySelector('[data-agy-code-injected="1"]'), null);
    assert.equal(nativeHdr.querySelector('[data-agy-code-fold="1"]'), null);
    assert.equal(nativeHdr.getAttribute('data-agy-code-header'), null);
    assert.equal(nativeCard.getAttribute('data-agy-code-wrap'), null);
  } finally {
    disposeChatNav();
  }
});

test('左侧会话导轨章节刻度、悬停大纲、关键提问筛选与 Alt+↑/↓ 非编辑态快捷键跳转', async () => {
  const harness = createMockHostHarness({
    seedAnchors: [
      { tag: 'div', attr: 'data-testid', val: 'autoscroll-viewport' },
      { tag: 'div', attr: 'data-testid', val: 'turn-cards-container' },
      { tag: 'button', attr: 'data-testid', val: 'thinking-collapsible-trigger' }
    ]
  });

  const vp = harness.mockDoc.querySelector('[data-testid="autoscroll-viewport"]');
  vp.scrollTop = 0;
  vp.scrollHeight = 2400;
  vp.clientHeight = 600;
  vp.getBoundingClientRect = () => ({ top: 40, bottom: 640, left: 240, right: 1040, width: 800, height: 600 });

  const u1 = createMockElement('div', harness.mockDoc);
  u1.setAttribute('data-testid', 'user-message');
  u1.textContent = '如何优化长会话渲染性能？';
  u1.getBoundingClientRect = () => ({ top: 100 - vp.scrollTop, bottom: 150 - vp.scrollTop, left: 260, right: 1000, width: 740, height: 50 });

  const a1 = createMockElement('div', harness.mockDoc);
  a1.setAttribute('data-testid', 'agent-response');
  const h2 = createMockElement('h2', harness.mockDoc);
  h2.textContent = '虚拟列表与吸顶优化';
  h2.getBoundingClientRect = () => ({ top: 260 - vp.scrollTop, bottom: 290 - vp.scrollTop, left: 260, right: 1000, width: 740, height: 30 });
  const codeBlock = createMockElement('pre', harness.mockDoc);
  codeBlock.textContent = 'const x = 1;';
  a1.appendChild(h2);
  a1.appendChild(codeBlock);

  const u2 = createMockElement('div', harness.mockDoc);
  u2.setAttribute('data-testid', 'user-message');
  u2.textContent = '帮我更新配置文件';
  u2.getBoundingClientRect = () => ({ top: 900 - vp.scrollTop, bottom: 950 - vp.scrollTop, left: 260, right: 1000, width: 740, height: 50 });

  const a2 = createMockElement('div', harness.mockDoc);
  a2.setAttribute('data-testid', 'agent-response');
  a2.textContent = '已更新完毕';

  vp.appendChild(u1);
  vp.appendChild(a1);
  vp.appendChild(u2);
  vp.appendChild(a2);

  // 加入一个输入框测试编辑焦点隔离
  const composerInput = createMockElement('div', harness.mockDoc);
  composerInput.setAttribute('contenteditable', 'true');
  composerInput.setAttribute('data-lexical-editor', 'true');
  harness.mockDoc.body.appendChild(composerInput);

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    const rail = harness.mockDoc.getElementById('agy-chat-outline-rail');
    const popover = harness.mockDoc.getElementById('agy-chat-outline-popover');
    assert.ok(rail);
    assert.ok(popover);
    assert.equal(rail.hidden, false);
    assert.equal(rail.style.left, '246px');
    assert.equal(popover.hidden, true);

    const ticks = rail.querySelectorAll('.agy-rail-tick');
    assert.equal(ticks.length, 2);
    assert.equal(ticks[0].getAttribute('data-key-question'), 'true');
    assert.equal(ticks[1].getAttribute('data-key-question'), 'false');

    // 悬停导轨展开大纲索引，支持「全部 / 关键提问 / 含代码」筛选与章节跳转
    rail.dispatchEvent({ type: 'mouseenter' });
    assert.equal(popover.hidden, false);
    assert.equal(popover.querySelectorAll('.agy-outline-item').length, 2);
    assert.equal(popover.querySelectorAll('.agy-outline-subheading').length, 1);

    const qFilterBtn = harness.mockDoc.getElementById('agy-outline-filter-questions');
    qFilterBtn.click();
    assert.equal(popover.querySelectorAll('.agy-outline-item').length, 1);

    const allFilterBtn = harness.mockDoc.getElementById('agy-outline-filter-all');
    allFilterBtn.click();
    const outlineItems = popover.querySelectorAll('.agy-outline-item');
    assert.equal(outlineItems.length, 2);
    outlineItems[1].click();
    assert.equal(vp.scrollTop, 848);

    // 键盘 Alt+↑ / Alt+↓ 在非编辑焦点下跳转，不阻断事件冒泡；编辑焦点下不拦截
    let preventedNonEdit = false;
    let stoppedNonEdit = false;
    harness.mockDoc.dispatchEvent({
      type: 'keydown',
      key: 'ArrowUp',
      code: 'ArrowUp',
      altKey: true,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      target: vp,
      preventDefault() { preventedNonEdit = true; },
      stopPropagation() { stoppedNonEdit = true; }
    });
    assert.equal(preventedNonEdit, true);
    assert.equal(stoppedNonEdit, false);
    assert.equal(vp.scrollTop, 48);

    let preventedInEditor = false;
    harness.mockDoc.dispatchEvent({
      type: 'keydown',
      key: 'ArrowDown',
      code: 'ArrowDown',
      altKey: true,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      target: composerInput,
      preventDefault() { preventedInEditor = true; }
    });
    assert.equal(preventedInEditor, false);
    assert.equal(vp.scrollTop, 48);

    // Escape 关闭大纲浮层
    harness.mockDoc.dispatchEvent({
      type: 'keydown',
      key: 'Escape',
      target: vp,
      preventDefault() {}
    });
    assert.equal(popover.hidden, true);

    // 验证新增命令 chat-nav.toggle-outline / chat-nav.turn-next / chat-nav.collapse-long-code
    const toggleOutlineRes = await harness.executeCommand('chat-nav.toggle-outline');
    assert.equal(toggleOutlineRes.ok, true);
    const turnNextRes = await harness.executeCommand('chat-nav.turn-next');
    assert.equal(turnNextRes.ok, true);
    const collapseCodeRes = await harness.executeCommand('chat-nav.collapse-long-code');
    assert.equal(collapseCodeRes.ok, true);

    // 卸载清理零残留
    await harness.unloadPlugin('agy-daddy.chat-nav');
    assert.equal(harness.mockDoc.getElementById('agy-chat-outline-rail'), null);
    assert.equal(harness.mockDoc.getElementById('agy-chat-outline-popover'), null);
    harness.assertCleanDispose('agy-daddy.chat-nav');
  } finally {
    await harness.cleanup();
  }
});

test('P1 chat-nav: 宿主共享观察模式下对已有 alertdialog 保持局部属性观察，仅移除 aria-hidden 时立即让位', async () => {
  const doc = createMockDocument([]);
  doc.documentElement.setAttribute('data-agy-shared-dom-signal', '1');
  const vp = createMockElement('div', doc);
  vp.setAttribute('data-testid', 'autoscroll-viewport');
  vp.getBoundingClientRect = () => ({ top: 40, bottom: 840, left: 260, right: 1000, width: 740, height: 800 });
  const msg = createMockElement('div', doc);
  msg.setAttribute('data-testid', 'user-message');
  msg.textContent = '第一轮问题';
  vp.appendChild(msg);
  doc.body.appendChild(vp);

  const alertDialog = createMockElement('div', doc);
  alertDialog.setAttribute('role', 'alertdialog');
  alertDialog.setAttribute('aria-hidden', 'true');
  alertDialog.isConnected = true;
  doc.body.appendChild(alertDialog);

  const moRecords = [];
  class SpyMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.target = null;
      this.opts = null;
      this.disconnected = false;
      moRecords.push(this);
    }
    observe(target, opts) {
      this.target = target;
      this.opts = opts;
    }
    disconnect() {
      this.disconnected = true;
    }
    trigger(records = []) {
      if (!this.disconnected) this.cb(records);
    }
  }

  const listeners = new Map();
  const ctx = {
    hostVersion: '2.0.0',
    anchors: {
      query: (n) => (n === 'chat.scrollViewport' ? vp : null),
      queryAll: () => [],
      observe: () => () => {}
    },
    events: {
      emit: () => {},
      on: (ev, fn) => {
        if (!listeners.has(ev)) listeners.set(ev, new Set());
        listeners.get(ev).add(fn);
        return () => listeners.get(ev)?.delete(fn);
      }
    },
    services: { provide: () => () => {} },
    surfaces: { provide: () => () => {} },
    styles: { inject: () => () => {} },
    settings: {
      get: () => ({ showFloatDock: true, showOutlineRail: false }),
      onChange: () => () => {}
    },
    bridge: { post: async () => ({ ok: true }) }
  };

  try {
    await mountChatNav(ctx, {
      document: doc,
      window: { innerWidth: 1400, innerHeight: 900, MutationObserver: SpyMutationObserver }
    });
    const dock = doc.getElementById('agy-chat-nav-float');
    assert.ok(dock);
    assert.equal(dock.getAttribute('data-under-dialog'), 'false');

    const dialogObs = moRecords.find((o) => o.target === alertDialog);
    assert.ok(dialogObs, 'Host-shared mode must attach a localized attribute observer on existing alertdialog');
    assert.equal(dialogObs.opts.subtree, false, 'Dialog attribute observer must stay non-subtree');
    assert.equal(dialogObs.opts.attributes, true);

    // 无 childList 变更，仅移除 aria-hidden 属性
    alertDialog.removeAttribute('aria-hidden');
    dialogObs.trigger([{ type: 'attributes', target: alertDialog, attributeName: 'aria-hidden' }]);
    assert.equal(dock.getAttribute('data-under-dialog'), 'true', 'Removing aria-hidden without childList mutation must set data-under-dialog=true');

    // 重新加回 aria-hidden 应恢复 false
    alertDialog.setAttribute('aria-hidden', 'true');
    dialogObs.trigger([{ type: 'attributes', target: alertDialog, attributeName: 'aria-hidden' }]);
    assert.equal(dock.getAttribute('data-under-dialog'), 'false');

    // 通过 host:dom-mutated@1 新增的弹窗也应自动挂上局部属性观察器
    const laterDialog = createMockElement('div', doc);
    laterDialog.setAttribute('role', 'dialog');
    laterDialog.hidden = true;
    laterDialog.isConnected = true;
    doc.body.appendChild(laterDialog);
    for (const fn of listeners.get('host:dom-mutated@1') || []) {
      fn({ structural: true, chat: false, roots: [{ kind: 'structural', selector: 'body', tag: 'body' }] });
    }
    const laterObs = moRecords.find((o) => o.target === laterDialog);
    assert.ok(laterObs, 'Structural host:dom-mutated@1 must attach attribute observer to newly added dialogs');
    laterDialog.hidden = false;
    laterObs.trigger([{ type: 'attributes', target: laterDialog, attributeName: 'hidden' }]);
    assert.equal(dock.getAttribute('data-under-dialog'), 'true');
  } finally {
    disposeChatNav();
    assert.ok(moRecords.length >= 2);
    assert.equal(moRecords.every((o) => o.disconnected), true, 'All localized dialog observers must disconnect on dispose');
  }
});

test('P1 chat-nav: code-block-enhancer idle stability, mounted alertdialog hidden toggle, and baseline capability fallback', async () => {
  const { createCodeBlockEnhancer } = require('../src/code-block-enhancer');
  const doc = createMockDocument();
  doc.documentElement.setAttribute('data-agy-shared-dom-signal', '1');

  const wrap = createMockElement('div', doc);
  const nativeHeader = createMockElement('div', doc);
  nativeHeader.className = 'code-header';
  const langSpan = createMockElement('span', doc);
  langSpan.textContent = 'javascript';
  nativeHeader.appendChild(langSpan);

  const pre = createMockElement('pre', doc);
  const code = createMockElement('code', doc);
  code.textContent = Array.from({ length: 60 }, (_, i) => `const x${i} = ${i};`).join('\n');
  pre.appendChild(code);
  wrap.appendChild(nativeHeader);
  wrap.appendChild(pre);
  doc.body.appendChild(wrap);

  let foldInnerHtmlWrites = 0;
  const origCreateEl = doc.createElement.bind(doc);
  doc.createElement = (tag) => {
    const el = origCreateEl(tag);
    if (String(tag).toLowerCase() === 'button') {
      let currentHtml = '';
      Object.defineProperty(el, 'innerHTML', {
        configurable: true,
        get() { return currentHtml; },
        set(v) {
          if (el.getAttribute('data-agy-code-fold') === '1') {
            foldInnerHtmlWrites += 1;
          }
          currentHtml = String(v ?? '');
        }
      });
    }
    return el;
  };

  let broadcastFn = null;
  const enhancer = createCodeBlockEnhancer({
    doc,
    win: globalThis,
    anchors: { query: () => doc.body, observe: () => () => {} },
    hostDom: { isAssistantBusy: () => false },
    copyText: () => {},
    showToast: () => {},
    getSettings: () => ({ enableCodeBlockSticky: true, enableCodeBlockFold: true, codeFoldMinLines: 20 }),
    subscribeDomMutation: (cb) => { broadcastFn = cb; return () => { broadcastFn = null; }; }
  });
  enhancer.refresh();
  const initialWrites = foldInnerHtmlWrites;
  assert.equal(initialWrites, 1, 'Initial render writes foldBtn innerHTML once');

  // Repeated broadcasts with unchanged DOM must not rewrite foldBtn.innerHTML
  for (let i = 0; i < 6; i++) {
    broadcastFn({ structural: true, chat: true, roots: [], seq: i + 1, ts: Date.now() });
    await new Promise((r) => setTimeout(r, 80));
  }
  assert.equal(foldInnerHtmlWrites, initialWrites, 'Idle code block must perform 0 redundant innerHTML writes');
  enhancer.dispose();

  // 2) Mounted alertdialog hidden attribute toggle + baseline capability fallback
  const observers = [];
  const origMO = globalThis.MutationObserver;
  class SpyMO {
    constructor(cb) {
      this.cb = cb;
      this.connected = false;
      this.observed = [];
      observers.push(this);
    }
    observe(target, opts) {
      this.connected = true;
      this.observed.push({ target, opts });
    }
    disconnect() { this.connected = false; }
    trigger(records = []) { if (this.connected) this.cb(records); }
  }
  globalThis.MutationObserver = SpyMO;

  try {
    const docShared = createMockDocument();
    docShared.documentElement.setAttribute('data-agy-shared-dom-signal', '1');
    const alertDialog = createMockElement('div', docShared);
    alertDialog.setAttribute('role', 'alertdialog');
    alertDialog.hidden = true;
    alertDialog.setAttribute('hidden', 'true');
    docShared.body.appendChild(alertDialog);

    const makeChatNavCtx = (targetDoc) => ({
      pluginId: 'agy-daddy.chat-nav',
      hostVersion: '1.2.0',
      hostDom: { getSessionId: () => 's1', isAssistantBusy: () => false },
      anchors: {
        query: (name) => (name === 'chat.scrollViewport' ? targetDoc.body : null),
        queryAll: () => [],
        observe: () => () => {}
      },
      styles: { inject: () => () => {} },
      services: { provide: () => () => {} },
      state: { subscribe: () => () => {}, get: () => null },
      events: { on: () => () => {}, emit: () => {} },
      settings: { get: () => ({ enableCodeBlockSticky: true, enableCodeBlockFold: true, codeFoldMinLines: 20 }), onChange: () => () => {} },
      commands: { register: () => () => {} }
    });

    await mountChatNav(makeChatNavCtx(docShared));
    const dockEl = docShared.getElementById('agy-chat-nav-float');
    assert.ok(dockEl);
    assert.equal(dockEl.getAttribute('data-under-dialog'), 'false');

    const dialogObs = observers.find((o) => o.observed.some((r) => r.target === alertDialog));
    assert.ok(dialogObs, 'Must attach attribute observer to mounted alertdialog under shared signal');
    alertDialog.hidden = false;
    alertDialog.removeAttribute('hidden');
    dialogObs.trigger([{ type: 'attributes', target: alertDialog }]);
    assert.equal(dockEl.getAttribute('data-under-dialog'), 'true', 'Dock must update data-under-dialog when mounted alertdialog unhides');

    alertDialog.hidden = true;
    alertDialog.setAttribute('hidden', 'true');
    dialogObs.trigger([{ type: 'attributes', target: alertDialog }]);
    assert.equal(dockEl.getAttribute('data-under-dialog'), 'false');
    disposeChatNav();

    // Baseline host (hostVersion: 1.2.0 + events.on, NO data-agy-shared-dom-signal) falls back to local MutationObserver
    observers.length = 0;
    const docBase = createMockDocument();
    await mountChatNav(makeChatNavCtx(docBase));
    const subtreeObs = observers.filter((o) => o.observed.some((r) => r.opts?.subtree === true && r.opts?.childList === true));
    assert.ok(subtreeObs.length >= 2, 'Baseline host without capability attr must keep local subtree observers for overlay and codeBlockEnhancer');

    const lateWrap = createMockElement('div', docBase);
    const latePre = createMockElement('pre', docBase);
    const lateCode = createMockElement('code', docBase);
    lateCode.textContent = Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n');
    latePre.appendChild(lateCode);
    lateWrap.appendChild(latePre);
    docBase.body.appendChild(lateWrap);

    for (const o of subtreeObs) {
      o.trigger([{ type: 'childList', target: docBase.body, addedNodes: [lateWrap], removedNodes: [] }]);
    }
    await waitUntil(() => latePre.getAttribute('data-agy-code-enhanced') === '1');
    assert.equal(latePre.getAttribute('data-agy-code-enhanced'), '1', 'Baseline host fallback must enhance newly inserted code block');
    disposeChatNav();
  } finally {
    globalThis.MutationObserver = origMO;
  }
});

test('P1 chat-nav: 宿主共享观察模式下对已挂载但初始关闭的原生 <dialog> 挂载局部观察，调用 show() 仅改变 open 时浮栏让位', async () => {
  const doc = createMockDocument([]);
  doc.documentElement.setAttribute('data-agy-shared-dom-signal', '1');
  const vp = createMockElement('div', doc);
  vp.setAttribute('data-testid', 'autoscroll-viewport');
  vp.getBoundingClientRect = () => ({ top: 40, bottom: 840, left: 260, right: 1000, width: 740, height: 800 });
  doc.body.appendChild(vp);

  // 已挂载但尚未调用 show() 的原生 <dialog>（无 open 属性）
  const closedDialog = createMockElement('dialog', doc);
  closedDialog.isConnected = true;
  doc.body.appendChild(closedDialog);

  const observers = [];
  class SpyMO {
    constructor(cb) {
      this.cb = cb;
      this.target = null;
      this.opts = null;
      this.disconnected = false;
      observers.push(this);
    }
    observe(target, opts) {
      this.target = target;
      this.opts = opts;
    }
    disconnect() {
      this.disconnected = true;
    }
    trigger(records = []) {
      if (!this.disconnected) this.cb(records);
    }
  }

  const listeners = new Map();
  const ctx = {
    pluginId: 'agy-daddy.chat-nav',
    hostVersion: '1.2.0',
    anchors: {
      query: (n) => (n === 'chat.scrollViewport' ? vp : null),
      queryAll: () => [],
      observe: () => () => {}
    },
    events: {
      emit: () => {},
      on: (ev, fn) => {
        if (!listeners.has(ev)) listeners.set(ev, new Set());
        listeners.get(ev).add(fn);
        return () => listeners.get(ev)?.delete(fn);
      }
    },
    services: { provide: () => () => {} },
    surfaces: { provide: () => () => {} },
    styles: { inject: () => () => {} },
    settings: {
      get: () => ({ showFloatDock: true, showOutlineRail: false }),
      onChange: () => () => {}
    },
    bridge: { post: async () => ({ ok: true }) }
  };

  try {
    await mountChatNav(ctx, {
      document: doc,
      window: { innerWidth: 1400, innerHeight: 900, MutationObserver: SpyMO }
    });
    const dock = doc.getElementById('agy-chat-nav-float');
    assert.ok(dock);
    assert.equal(dock.getAttribute('data-under-dialog'), 'false', 'Closed native <dialog> must not trigger yielding initially');

    const nativeObs = observers.find((o) => o.target === closedDialog);
    assert.ok(nativeObs, 'Host-shared mode must attach localized attribute observer to already-mounted closed <dialog>');
    assert.equal(nativeObs.opts.subtree, false);
    assert.ok(Array.isArray(nativeObs.opts.attributeFilter) && nativeObs.opts.attributeFilter.includes('open'));

    // 模拟 dialog.show()：无 childList 变更，仅设置 open 属性
    closedDialog.setAttribute('open', '');
    nativeObs.trigger([{ type: 'attributes', target: closedDialog, attributeName: 'open' }]);
    assert.equal(dock.getAttribute('data-under-dialog'), 'true', 'Setting open attribute on closed <dialog> must yield dock');

    // 模拟 dialog.close()：仅移除 open 属性
    closedDialog.removeAttribute('open');
    nativeObs.trigger([{ type: 'attributes', target: closedDialog, attributeName: 'open' }]);
    assert.equal(dock.getAttribute('data-under-dialog'), 'false', 'Removing open attribute must restore dock layering');
  } finally {
    disposeChatNav();
    assert.equal(observers.every((o) => o.disconnected), true);
  }
});

test('P1 chat-nav: full renderer with default outline rail stops idle refreshes after initial stabilize', async () => {
  const doc = createMockDocument();
  doc.documentElement.setAttribute('data-agy-shared-dom-signal', '1');

  const msgList = createMockElement('div', doc);
  const turnUser = createMockElement('div', doc);
  turnUser.setAttribute('data-testid', 'user-message');
  turnUser.textContent = 'Explain observer batching';
  const turnAgent = createMockElement('div', doc);
  turnAgent.setAttribute('data-testid', 'agent-response');
  const wrap = createMockElement('div', doc);
  const nativeHeader = createMockElement('div', doc);
  nativeHeader.className = 'code-header';
  const langSpan = createMockElement('span', doc);
  langSpan.textContent = 'javascript';
  nativeHeader.appendChild(langSpan);
  const pre = createMockElement('pre', doc);
  const code = createMockElement('code', doc);
  code.textContent = Array.from({ length: 40 }, (_, i) => `const line${i} = ${i};`).join('\n');
  pre.appendChild(code);
  wrap.appendChild(nativeHeader);
  wrap.appendChild(pre);
  turnAgent.appendChild(wrap);
  msgList.appendChild(turnUser);
  msgList.appendChild(turnAgent);
  doc.body.appendChild(msgList);

  let trackChildListWrites = 0;
  let tracksNode = null;
  const domSubscribers = new Set();
  let emitFeedbackScheduled = false;
  function recordTracksMutation() {
    trackChildListWrites += 1;
    if (!emitFeedbackScheduled) {
      emitFeedbackScheduled = true;
      setTimeout(() => {
        emitFeedbackScheduled = false;
        const payload = {
          structural: true,
          chat: false,
          roots: [{ kind: 'structural', selector: '#agy-chat-outline-tracks', tag: 'div', id: 'agy-chat-outline-tracks' }],
          seq: Date.now(),
          ts: Date.now()
        };
        for (const cb of Array.from(domSubscribers)) cb(payload);
      }, 15);
    }
  }

  const origCreateEl = doc.createElement.bind(doc);
  doc.createElement = (tag) => {
    const el = origCreateEl(tag);
    const origAppend = typeof el.appendChild === 'function' ? el.appendChild.bind(el) : null;
    if (origAppend) {
      el.appendChild = (child) => {
        const out = origAppend(child);
        if (el.id === 'agy-chat-outline-tracks') {
          tracksNode = el;
          recordTracksMutation();
        }
        return out;
      };
    }
    const origRemove = typeof el.removeChild === 'function' ? el.removeChild.bind(el) : null;
    if (origRemove) {
      el.removeChild = (child) => {
        const out = origRemove(child);
        if (el.id === 'agy-chat-outline-tracks') {
          tracksNode = el;
          recordTracksMutation();
        }
        return out;
      };
    }
    if (String(tag).toLowerCase() === 'div') {
      let currentHtml = '';
      Object.defineProperty(el, 'innerHTML', {
        configurable: true,
        get() { return currentHtml; },
        set(v) {
          currentHtml = String(v ?? '');
          if (el.id === 'agy-chat-outline-tracks') {
            tracksNode = el;
            if (currentHtml === '') el.childNodes.length = 0;
            recordTracksMutation();
          }
        }
      });
    }
    return el;
  };

  try {
    await mountChatNav({
      pluginId: 'agy-daddy.chat-nav',
      hostVersion: '1.2.0',
      hostDom: { getSessionId: () => 's-idle', isAssistantBusy: () => false },
      anchors: {
        query: (name) => (name === 'chat.scrollViewport' || name === 'chat.messageList' ? doc.body : null),
        queryAll: () => [],
        observe: () => () => {}
      },
      styles: { inject: () => () => {} },
      services: { provide: () => () => {} },
      state: { subscribe: () => () => {}, get: () => null },
      events: {
        on: (ev, cb) => {
          if (ev === 'host:dom-mutated@1') domSubscribers.add(cb);
          return () => domSubscribers.delete(cb);
        },
        emit: () => {}
      },
      settings: { get: () => ({ showOutlineRail: true, enableCodeBlockSticky: true, enableCodeBlockFold: true, codeFoldMinLines: 20 }), onChange: () => () => {} },
      commands: { register: () => () => {} }
    });

    await waitUntil(() => Boolean(tracksNode) && trackChildListWrites > 0);
    assert.ok(tracksNode, 'Outline tracks element must be created');
    assert.ok(trackChildListWrites > 0, 'Initial mount renders outline tracks');

    trackChildListWrites = 0;
    for (const cb of Array.from(domSubscribers)) {
      cb({ structural: true, chat: true, roots: [{ kind: 'structural', selector: 'div', tag: 'div' }], seq: 99, ts: Date.now() });
    }
    await new Promise((r) => setTimeout(r, 350));
    assert.equal(trackChildListWrites, 0, 'Full chat-nav renderer must produce 0 idle childList mutations on outline tracks');
  } finally {
    disposeChatNav();
  }
});

test('conversation-export 长图 PNG 分段、代码/思考块折叠及 Markdown 围栏/区间修复', async () => {
  assert.equal(normalizeExportFormat('long-image'), 'png');
  assert.deepEqual(normalizeExportFormats(['image', 'md', 'png']), ['png', 'md']);
  assert.equal(closeUnclosedCodeFences('```js\nconst x = 1;'), '```js\nconst x = 1;\n```');

  const stepsWithTool = [
    { userInput: { userResponse: '第一问' } },
    { toolCall: { name: 'read_file' } },
    { plannerResponse: { thinking: '思考片段', response: '```ts\nconst a = 1;' } },
    { userInput: { userResponse: '第二问' } },
    { plannerResponse: { thinking: '', response: '第二答\n```js\n' + Array.from({ length: 16 }, (_, i) => `console.log(${i});`).join('\n') + '\n```' } }
  ];

  const extracted = extractConversationTurns(stepsWithTool, { startTurn: 2, endTurn: 4 });
  assert.equal(extracted.totalTurns, 4);
  assert.deepEqual(extracted.selectedRange, { start: 2, end: 4 });
  assert.deepEqual(extracted.turns.map((t) => t.turnNumber), [2, 3, 4]);

  const mdRange = exportConversationMarkdown(stepsWithTool, {
    cascadeId: 'cid-md',
    title: '区间测试',
    startTurn: 1,
    endTurn: 2,
    expandThinking: true
  });
  assert.match(mdRange, /Turn Range: `1-2 \/ 4`/);
  assert.match(mdRange, /<details open><summary>Thinking<\/summary>/);
  assert.match(mdRange, /```ts\nconst a = 1;\n```/);
  assert.equal(mdRange.includes('第二问'), false);

  const plan = sliceStepsForLongImage(stepsWithTool, {
    maxSliceHeightPx: 450,
    maxSlices: 2,
    expandCodeBlocks: false,
    expandThinking: false
  });
  assert.equal(plan.slices.length, 2);
  assert.equal(plan.truncated, true);
  assert.match(plan.warning, /上限截取前 2 张长图/);

  const foldedHtml = exportConversationLongImageHtml(extracted.turns, {
    title: '长图折叠测试',
    cascadeId: 'cid-png-1',
    sliceIndex: 0,
    totalSlices: 2,
    totalTurns: 4,
    expandThinking: false,
    expandCodeBlocks: false
  });
  assert.match(foldedHtml, /xmlns="http:\/\/www\.w3\.org\/1999\/xhtml"/);
  assert.match(foldedHtml, /Part 1\/2/);
  assert.match(foldedHtml, /Thinking · 已折叠/);
  assert.match(foldedHtml, /已折叠 8 行（共 16 行）/);

  const expandedHtml = exportConversationLongImageHtml(extracted.turns, {
    title: '长图展开测试',
    expandThinking: true,
    expandCodeBlocks: true
  });
  assert.match(expandedHtml, /Thinking · 已展开/);
  assert.equal(expandedHtml.includes('已折叠 8 行'), false);

  const samplePngBase = path.join(os.tmpdir(), 'chat.png');
  assert.equal(buildSliceFilePath(samplePngBase, 0, 1), samplePngBase);
  assert.equal(buildSliceFilePath(samplePngBase, 1, 3), path.join(os.tmpdir(), 'chat-part-2.png'));

  const blankStub = buildMinimalPngBuffer(900, 320);
  assert.equal(isValidPngBuffer(blankStub), true);
  assert.equal(inspectPngNonBackgroundRatio(blankStub).nonBgPixels, 0);

  await assert.rejects(
    () => renderHtmlToPngBuffer(foldedHtml, { width: 900, height: 600 }),
    /PNG_RENDERER_UNAVAILABLE/
  );

  const zlib = require('node:zlib');
  const buildContentPng = (w, h) => {
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    const stride = 1 + w * 3;
    const raw = Buffer.alloc(stride * h, 255);
    for (let y = 0; y < h; y++) {
      raw[y * stride] = 0;
      if (y >= 90 && y <= 260) {
        for (let x = 80; x < w - 80; x++) {
          const p = y * stride + 1 + x * 3;
          raw[p] = 32;
          raw[p + 1] = 32;
          raw[p + 2] = 44;
        }
      }
    }
    const idat = zlib.deflateSync(raw);
    const crc32 = (buf) => {
      let c = 0xffffffff;
      for (const b of buf) {
        c ^= b;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      return (c ^ 0xffffffff) >>> 0;
    };
    const chunk = (t, d) => {
      const tb = Buffer.from(t, 'ascii');
      const lb = Buffer.alloc(4);
      lb.writeUInt32BE(d.length, 0);
      const cb = Buffer.alloc(4);
      cb.writeUInt32BE(crc32(Buffer.concat([tb, d])), 0);
      return Buffer.concat([lb, tb, d, cb]);
    };
    return Buffer.concat([pngSig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
  };

  const pngBuf = await renderHtmlToPngBuffer(foldedHtml, {
    width: 900,
    height: 600,
    pngRenderer: () => buildContentPng(900, 600)
  });
  assert.equal(isValidPngBuffer(pngBuf), true);
  assert.equal(pngBuf.readUInt32BE(16), 900);
  assert.equal(pngBuf.readUInt32BE(20), 600);
  const ratioInfo = inspectPngNonBackgroundRatio(pngBuf);
  assert.equal(ratioInfo.valid, true);
  assert.ok(ratioInfo.nonBgPixels > 0 && ratioInfo.ratio > 0.05, 'PNG body must contain non-background content pixels');

  // 不支持的 PNG 色彩类型（例如 8-bit 灰度 colorType=0）必须返回 valid:false 并在渲染校验时拒签
  const buildUnsupportedGrayscalePng = (w, h) => {
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8;
    ihdr[9] = 0; // grayscale
    const raw = Buffer.alloc((1 + w) * h, 128);
    for (let y = 0; y < h; y++) raw[y * (1 + w)] = 0;
    const idat = zlib.deflateSync(raw);
    const crc32 = (buf) => {
      let c = 0xffffffff;
      for (const b of buf) {
        c ^= b;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      return (c ^ 0xffffffff) >>> 0;
    };
    const chunk = (t, d) => {
      const tb = Buffer.from(t, 'ascii');
      const lb = Buffer.alloc(4);
      lb.writeUInt32BE(d.length, 0);
      const cb = Buffer.alloc(4);
      cb.writeUInt32BE(crc32(Buffer.concat([tb, d])), 0);
      return Buffer.concat([lb, tb, d, cb]);
    };
    return Buffer.concat([pngSig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
  };

  const grayPng = buildUnsupportedGrayscalePng(900, 320);
  const grayInspected = inspectPngNonBackgroundRatio(grayPng);
  assert.equal(grayInspected.valid, false);
  await assert.rejects(
    () => renderHtmlToPngBuffer(foldedHtml, { width: 900, pngRenderer: () => grayPng }),
    /PNG_RENDER_FAILED/
  );

  // 无头浏览器路径：校验 --dump-dom maxBuffer >= 32MB、测量失败显式报错，以及 valid:false 图像拒签
  const dumpCalls = [];
  const screenshotCalls = [];
  const measuredPng = await renderHtmlToPngBuffer(foldedHtml, {
    width: 900,
    chromeBin: process.execPath,
    execFileFn: async (_bin, args, execOpts) => {
      if (args.includes('--dump-dom')) {
        dumpCalls.push({ args, execOpts });
        return { ok: true, stdout: '<html data-card-height="2450"><body>ok</body></html>', stderr: '' };
      }
      const shotArg = args.find((a) => a.startsWith('--screenshot='));
      screenshotCalls.push({ args, execOpts });
      fs.writeFileSync(shotArg.slice('--screenshot='.length), buildContentPng(900, 2450));
      return { ok: true, stdout: '', stderr: '' };
    }
  });
  assert.equal(isValidPngBuffer(measuredPng), true);
  assert.ok(dumpCalls.length === 1 && dumpCalls[0].execOpts.maxBuffer >= 32 * 1024 * 1024);
  assert.ok(screenshotCalls.some((c) => c.args.includes('--window-size=900,2450')));

  await assert.rejects(
    () => renderHtmlToPngBuffer(foldedHtml, {
      width: 900,
      chromeBin: process.execPath,
      execFileFn: async (_bin, args) => {
        if (args.includes('--dump-dom')) {
          return { ok: false, error: 'stdout maxBuffer length exceeded', stderr: '' };
        }
        return { ok: true, stdout: '', stderr: '' };
      }
    }),
    /PNG_HEIGHT_MEASURE_FAILED/
  );

  await assert.rejects(
    () => renderHtmlToPngBuffer(foldedHtml, {
      width: 900,
      chromeBin: process.execPath,
      execFileFn: async (_bin, args) => {
        if (args.includes('--dump-dom')) {
          return { ok: true, stdout: '<html data-card-height="420"><body>ok</body></html>', stderr: '' };
        }
        const shotArg = args.find((a) => a.startsWith('--screenshot='));
        fs.writeFileSync(shotArg.slice('--screenshot='.length), grayPng);
        return { ok: true, stdout: '', stderr: '' };
      }
    }),
    /PNG_RENDER_FAILED/
  );
});

test('session-batch 原生 RPC 列表、批量归档/取消归档与强制二次确认删除（不删磁盘文件）', async () => {
  const calls = [];
  const primaryRpc = {
    async call(method, body) {
      calls.push({ method, body });
      if (method === 'product.v1.ConversationService/ListConversations') {
        assert.equal(body?.includeArchived, true, 'ListConversations must request includeArchived: true');
        return {
          conversations: [
            { conversationId: 's-1', annotations: { title: '会话一', archived: false }, lastModifiedTime: '2026-12-03T01:00:00Z' },
            { conversationId: 's-2', annotations: { title: '会话二', archived: true }, lastModifiedTime: '2026-12-03T02:00:00Z' },
            { conversationId: 's-3', annotations: { title: '会话三', archived: false }, lastModifiedTime: '2026-12-03T03:00:00Z', status: 'RUNNING' }
          ]
        };
      }
      if (method === 'product.v1.ConversationService/UpdateConversation' && body.conversationId === 's-fail') {
        throw new Error('UNKNOWN_ERROR');
      }
      return { ok: true };
    }
  };

  const listed = await listSessions(primaryRpc, { filter: 'all' });
  assert.equal(listed.ok, true);
  assert.equal(listed.source, 'ConversationService');
  assert.deepEqual(listed.sessions.map((s) => s.cascadeId), ['s-3', 's-2', 's-1']);

  const archRes = await batchArchiveSessions(primaryRpc, ['s-1', 's-3', 's-fail'], { archived: true });
  assert.equal(archRes.ok, true);
  assert.equal(archRes.partial, true);
  assert.equal(archRes.succeeded.length, 2);
  assert.equal(archRes.failed.length, 1);

  const unconfirmedDel = await batchDeleteSessions(primaryRpc, ['s-1'], { confirmed: false });
  assert.equal(unconfirmedDel.ok, false);
  assert.equal(unconfirmedDel.error, 'CONFIRMATION_REQUIRED');

  const delRes = await batchDeleteSessions(primaryRpc, ['s-1', 's-3'], { confirmed: true, runningIds: ['s-3'] });
  assert.equal(delRes.ok, true);
  assert.equal(delRes.succeeded.length, 2);
  assert.equal(calls.some((c) => c.method === 'CancelCascadeInvocation' && c.body.cascadeId === 's-3'), true);
  assert.equal(calls.some((c) => c.method === 'product.v1.ConversationService/DeleteConversation' && c.body.conversationId === 's-1'), true);

  const fallbackCalls = [];
  const fallbackRpc = {
    async call(method, body) {
      fallbackCalls.push({ method, body });
      if (method.startsWith('product.v1.ConversationService/')) {
        throw new Error('404 product.v1.ConversationService unknown method');
      }
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'fb-1': { summary: '回退会话', lastModifiedTime: '2026-12-03T04:00:00Z' }
          }
        };
      }
      return { ok: true };
    }
  };
  const fbList = await listSessions(fallbackRpc);
  assert.equal(fbList.ok, true);
  assert.equal(fbList.source, 'GetAllCascadeTrajectories');
  assert.equal(fbList.sessions[0].cascadeId, 'fb-1');

  const fbArch = await batchArchiveSessions(fallbackRpc, ['fb-1'], { archived: true });
  assert.equal(fbArch.ok, true);
  assert.equal(fbArch.succeeded[0].method, 'UpdateConversationAnnotations');

  const fbDel = await batchDeleteSessions(fallbackRpc, ['fb-1'], { confirmed: true });
  assert.equal(fbDel.ok, true);
  assert.equal(fbDel.succeeded[0].method, 'DeleteCascadeTrajectory');

  // ConversationService/ListConversations 返回空数组时也应回退 GetAllCascadeTrajectories
  const emptyListRpc = {
    async call(method) {
      if (method === 'product.v1.ConversationService/ListConversations') {
        assert.equal(body?.includeArchived, true, 'ListConversations must request includeArchived: true');
        return { conversations: [] };
      }
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'traj-only-1': { summary: '仅 Trajectory 会话', lastModifiedTime: '2026-12-03T06:00:00Z' }
          }
        };
      }
      return { ok: true };
    }
  };
  const emptyFallbackRes = await listSessions(emptyListRpc);
  assert.equal(emptyFallbackRes.ok, true);
  assert.equal(emptyFallbackRes.source, 'GetAllCascadeTrajectories');
  assert.equal(emptyFallbackRes.sessions[0].cascadeId, 'traj-only-1');
});

test('浮栏长图 PNG/MD 弹层与批量归档/取消归档/二次确认删除全链路及零残留', async () => {
  async function waitUntil(predicate, timeoutMs = 2500) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (predicate()) return;
      await new Promise((r) => setTimeout(r, 15));
    }
    throw new Error('waitUntil timed out');
  }

  const tmpExportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cnav-png-e2e-'));
  const prevExportDir = process.env.AGY_DADDY_EXPORT_DIR;
  const prevBrainDir = process.env.AGY_DADDY_BRAIN_DIR;
  const prevDlgRes = process.env.AGY_DADDY_TEST_SAVE_DIALOG_RESULT;
  const prevTestPngRenderer = globalThis.__AGY_TEST_PNG_RENDERER__;
  process.env.AGY_DADDY_EXPORT_DIR = tmpExportDir;
  process.env.AGY_DADDY_BRAIN_DIR = path.join(tmpExportDir, '__no_brain__');

  const zlib = require('node:zlib');
  let lastRenderedPngHtml = '';
  globalThis.__AGY_TEST_PNG_RENDERER__ = (htmlInput, opts = {}) => {
    lastRenderedPngHtml = String(htmlInput || '');
    const w = opts.width || 900;
    const h = 420;
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    const stride = 1 + w * 3;
    const raw = Buffer.alloc(stride * h, 255);
    for (let y = 0; y < h; y++) {
      raw[y * stride] = 0;
      if (y >= 80 && y <= 240) {
        for (let x = 60; x < w - 60; x++) {
          const p = y * stride + 1 + x * 3;
          raw[p] = 24;
          raw[p + 1] = 24;
          raw[p + 2] = 36;
        }
      }
    }
    const idat = zlib.deflateSync(raw);
    const crc32 = (buf) => {
      let c = 0xffffffff;
      for (const b of buf) {
        c ^= b;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      return (c ^ 0xffffffff) >>> 0;
    };
    const chunk = (t, d) => {
      const tb = Buffer.from(t, 'ascii');
      const lb = Buffer.alloc(4);
      lb.writeUInt32BE(d.length, 0);
      const cb = Buffer.alloc(4);
      cb.writeUInt32BE(crc32(Buffer.concat([tb, d])), 0);
      return Buffer.concat([lb, tb, d, cb]);
    };
    return Buffer.concat([pngSig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
  };

  const sessionMap = new Map([
    ['sess-1', { conversationId: 'sess-1', annotations: { title: '测试会话 A', archived: false }, lastModifiedTime: '2026-12-03T05:00:00Z' }],
    ['sess-2', { conversationId: 'sess-2', annotations: { title: '测试会话 B', archived: false }, lastModifiedTime: '2026-12-03T04:00:00Z' }],
    ['sess-3', { conversationId: 'sess-3', annotations: { title: '测试会话 C', archived: false }, lastModifiedTime: '2026-12-03T03:00:00Z' }],
    ['sess-4', { conversationId: 'sess-4', annotations: { title: '保留会话 D', archived: false }, lastModifiedTime: '2026-12-03T02:00:00Z' }]
  ]);
  const deleteRpcCalls = [];

  const harness = createMockHostHarness({
    pageUrl: 'https://127.0.0.1:51410/cascade/sess-1',
    seedAnchors: [
      { tag: 'div', attr: 'data-testid', val: 'autoscroll-viewport' },
      { tag: 'div', attr: 'data-testid', val: 'turn-cards-container' },
      { tag: 'button', attr: 'data-testid', val: 'thinking-collapsible-trigger' }
    ],
    onRpc(method, body) {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'sess-1': { lastModifiedTime: '2026-12-03T05:00:00Z', summary: '测试会话 A' }
          }
        };
      }
      if (method === 'product.v1.ConversationService/ListConversations') {
        assert.equal(body?.includeArchived, true, 'ListConversations must request includeArchived: true');
        return { conversations: Array.from(sessionMap.values()) };
      }
      if (method === 'product.v1.ConversationService/UpdateConversation') {
        const cur = sessionMap.get(body.conversationId);
        if (cur) cur.annotations.archived = Boolean(body.annotations?.archived);
        return { ok: true };
      }
      if (method === 'product.v1.ConversationService/DeleteConversation') {
        deleteRpcCalls.push(body.conversationId);
        sessionMap.delete(body.conversationId);
        return { ok: true };
      }
      if (method === 'GetCascadeTrajectory') {
        return {
          steps: [
            { userInput: { userResponse: '如何导出长图？' } },
            { plannerResponse: { thinking: '整理代码段', response: '```js\nconsole.log("ok");\n```' } },
            { userInput: { userResponse: '第三轮' } },
            { plannerResponse: { thinking: '', response: '第四轮答复' } }
          ]
        };
      }
      return { ok: true };
    }
  });

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    await harness.updatePluginSettings('agy-daddy.chat-nav', {
      exportSaveBehavior: 'direct',
      exportSaveDir: tmpExportDir
    });

    // 1. 长图弹层导出 PNG（不依赖本机 brain 目录，校验内容像素与轮次）
    const pngToggleBtn = harness.mockDoc.getElementById('agy-nav-export-png');
    const pngPopover = harness.mockDoc.getElementById('agy-export-png-popover');
    assert.ok(pngToggleBtn);
    assert.ok(pngPopover);
    assert.equal(pngPopover.hidden, true);
    pngToggleBtn.click();
    assert.equal(pngPopover.hidden, false);

    harness.mockDoc.getElementById('agy-png-range-start').value = '1';
    harness.mockDoc.getElementById('agy-png-range-end').value = '2';
    harness.mockDoc.getElementById('agy-png-confirm-btn').click();
    await waitUntil(() => !pngToggleBtn.disabled && fs.readdirSync(tmpExportDir).some((f) => f.endsWith('.png')));
    const pngFiles = fs.readdirSync(tmpExportDir).filter((f) => f.endsWith('.png'));
    assert.equal(pngFiles.length, 1);
    const pngBytes = fs.readFileSync(path.join(tmpExportDir, pngFiles[0]));
    assert.equal(isValidPngBuffer(pngBytes), true);
    const pngRatio = inspectPngNonBackgroundRatio(pngBytes);
    assert.equal(pngRatio.valid, true);
    assert.ok(pngRatio.nonBgPixels > 0 && pngRatio.ratio > 0.05);
    assert.match(lastRenderedPngHtml, /如何导出长图/);
    assert.match(lastRenderedPngHtml, /Turns 1-2 \/ 4/);

    // 1b. 零轮次与无可用 PNG 渲染器时必须明确失败，不得写空白文件
    const chatNavNode = harness.bus.getServiceProxy('chat-nav-node');
    const emptyErrRes = await chatNavNode.exportConversation({
      format: 'md',
      steps: [],
      saveBehavior: 'direct',
      outputDir: tmpExportDir
    });
    assert.equal(emptyErrRes.ok, false);
    assert.equal(emptyErrRes.error, 'NO_SESSION_DATA');

    delete globalThis.__AGY_TEST_PNG_RENDERER__;
    const noRendererRes = await chatNavNode.exportConversation({
      format: 'png',
      cascadeId: 'sess-1',
      saveBehavior: 'direct',
      outputDir: tmpExportDir
    });
    assert.equal(noRendererRes.ok, false);
    assert.match(String(noRendererRes.error || ''), /PNG_RENDERER_UNAVAILABLE/);
    assert.equal(fs.readdirSync(tmpExportDir).filter((f) => f.endsWith('.png')).length, 1);

    // 2. 长图弹层旁路快捷导出 Markdown
    pngToggleBtn.click();
    harness.mockDoc.getElementById('agy-png-range-start').value = '1';
    harness.mockDoc.getElementById('agy-png-range-end').value = '2';
    harness.mockDoc.getElementById('agy-png-export-md-btn').click();
    await waitUntil(() => !pngToggleBtn.disabled && fs.readdirSync(tmpExportDir).some((f) => f.endsWith('.md')));
    const mdFiles = fs.readdirSync(tmpExportDir).filter((f) => f.endsWith('.md'));
    assert.equal(mdFiles.length, 1);
    const mdText = fs.readFileSync(path.join(tmpExportDir, mdFiles[0]), 'utf8');
    assert.match(mdText, /如何导出长图/);
    assert.equal(mdText.includes('第三轮'), false);

    // 3. 批量管理面板：多选 3 个会话 -> 批量归档 -> 切到已归档 -> 取消归档
    const batchBtn = harness.mockDoc.getElementById('agy-nav-batch-manage');
    assert.ok(batchBtn);
    batchBtn.click();
    const batchPanel = harness.mockDoc.getElementById('agy-batch-sessions-panel');
    assert.ok(batchPanel);
    assert.equal(batchPanel.hidden, false);

    await waitUntil(() => harness.mockDoc.querySelectorAll('.agy-batch-row').length === 4);
    for (const cid of ['sess-1', 'sess-2', 'sess-3']) {
      const row = harness.mockDoc.querySelector(`.agy-batch-row[data-cascade-id="${cid}"]`);
      assert.ok(row);
      row.click();
    }
    assert.match(harness.mockDoc.getElementById('agy-batch-selected-count').textContent, /已选 3 项/);
    harness.mockDoc.getElementById('agy-batch-archive-btn').click();
    await waitUntil(() => sessionMap.get('sess-1').annotations.archived === true
      && sessionMap.get('sess-3').annotations.archived === true
      && harness.mockDoc.getElementById('agy-batch-selected-count').textContent === '已选 0 项');
    assert.equal(sessionMap.get('sess-4').annotations.archived, false);

    harness.mockDoc.getElementById('agy-batch-tab-archived').click();
    await waitUntil(() => harness.mockDoc.querySelectorAll('.agy-batch-row').length === 3);
    harness.mockDoc.getElementById('agy-batch-select-all').click();
    await waitUntil(() => harness.mockDoc.getElementById('agy-batch-selected-count').textContent === '已选 3 项');
    harness.mockDoc.getElementById('agy-batch-unarchive-btn').click();
    await waitUntil(() => sessionMap.get('sess-1').annotations.archived === false
      && sessionMap.get('sess-3').annotations.archived === false
      && harness.mockDoc.getElementById('agy-batch-selected-count').textContent === '已选 0 项');

    // 4. 批量删除：弹出二次确认框 -> 点击取消不删除 -> 再次点击确认删除
    harness.mockDoc.getElementById('agy-batch-tab-active').click();
    await waitUntil(() => harness.mockDoc.querySelectorAll('.agy-batch-row').length === 4);
    harness.mockDoc.querySelector('.agy-batch-row[data-cascade-id="sess-3"]').click();
    harness.mockDoc.getElementById('agy-batch-delete-btn').click();

    const confirmDlg = harness.mockDoc.getElementById('agy-batch-delete-confirm-dialog');
    assert.ok(confirmDlg);
    assert.match(confirmDlg.textContent, /永久删除/);
    harness.mockDoc.getElementById('agy-batch-delete-cancel').click();
    assert.equal(harness.mockDoc.getElementById('agy-batch-delete-confirm-dialog'), null);
    assert.equal(deleteRpcCalls.length, 0);
    assert.equal(sessionMap.has('sess-3'), true);

    harness.mockDoc.getElementById('agy-batch-delete-btn').click();
    harness.mockDoc.getElementById('agy-batch-delete-confirm').click();
    await waitUntil(() => !sessionMap.has('sess-3'));
    assert.deepEqual(deleteRpcCalls, ['sess-3']);
    assert.equal(sessionMap.has('sess-4'), true);

    // 5. 卸载零残留
    await harness.unloadPlugin('agy-daddy.chat-nav');
    harness.assertCleanDispose('agy-daddy.chat-nav');
    assert.equal(harness.mockDoc.getElementById('agy-chat-nav-float'), null);
    assert.equal(harness.mockDoc.getElementById('agy-batch-sessions-panel'), null);
    assert.equal(harness.mockDoc.getElementById('agy-batch-delete-confirm-dialog'), null);
  } finally {
    await harness.cleanup().catch(() => {});
    if (prevTestPngRenderer === undefined) delete globalThis.__AGY_TEST_PNG_RENDERER__;
    else globalThis.__AGY_TEST_PNG_RENDERER__ = prevTestPngRenderer;
    if (prevBrainDir === undefined) delete process.env.AGY_DADDY_BRAIN_DIR;
    else process.env.AGY_DADDY_BRAIN_DIR = prevBrainDir;
    if (prevExportDir === undefined) delete process.env.AGY_DADDY_EXPORT_DIR;
    else process.env.AGY_DADDY_EXPORT_DIR = prevExportDir;
    if (prevDlgRes === undefined) delete process.env.AGY_DADDY_TEST_SAVE_DIALOG_RESULT;
    else process.env.AGY_DADDY_TEST_SAVE_DIALOG_RESULT = prevDlgRes;
    fs.rmSync(tmpExportDir, { recursive: true, force: true });
  }
});

test('AGYD-44: 回滚到此轮次参数传递、取消确认不调用、host 拒绝错误展示与 rpc:write 权限守卫', async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'agy-plugin.json'), 'utf8'));
  assert.ok((manifest.permissions || []).includes('rpc:write'), 'manifest must declare rpc:write');

  // 1. resolveStepIndexForTurn 计算逻辑
  const sampleSteps = [
    { type: 'CORTEX_STEP_TYPE_USER_INPUT' },
    { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' },
    { type: 'CORTEX_STEP_TYPE_CODE_ACTION' },
    { type: 'CORTEX_STEP_TYPE_USER_INPUT' },
    { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' }
  ];
  assert.deepEqual(resolveStepIndexForTurn(sampleSteps, 1), { ok: true, stepIndex: 2 });
  assert.equal(resolveStepIndexForTurn(sampleSteps, 2).errorCode, 'NOTHING_TO_REVERT');

  // 2. 权限测试：未授予 rpc:write 时被 host 以 RPC_PERMISSION_DENIED 拒绝
  const auditEvents = [];
  const deniedClient = createScopedRpcClient(
    'agy-daddy.chat-nav',
    ['rpc:read'],
    { getOrigin: () => 'https://127.0.0.1:0', call: async () => ({}) },
    { onAudit: (ev) => auditEvents.push(ev) }
  );
  await assert.rejects(
    () => deniedClient.call('RevertToCascadeStep', { cascadeId: 'c-1', stepIndex: 2, conversationOnly: false }),
    /RPC_PERMISSION_DENIED/
  );
  assert.ok(auditEvents.some((e) => e.errorCode === 'RPC_PERMISSION_DENIED' && e.target === 'RevertToCascadeStep'));

  // 3. Renderer + Node 联调：确认弹窗、取消不调用、确认传参正确、拒绝时展示可读错误
  const rpcCalls = [];
  let rpcShouldFail = false;
  const routes = new Map();
  let bridgePostCalls = [];

  await activateNode({
    settings: { get: () => ({}), onChange: () => () => {} },
    state: { set: () => {}, get: () => null },
    events: { emit: () => {}, on: () => () => {} },
    commands: { register: async () => () => {} },
    services: { provide: async () => () => {} },
    bridge: {
      registerRoute: async (routePath, handler) => {
        routes.set(routePath, handler);
        return () => routes.delete(routePath);
      }
    },
    rpc: {
      call: async (method, body) => {
        rpcCalls.push({ method, body });
        if (method === 'GetAllCascadeTrajectories') {
          return { trajectorySummaries: { 'cid-test-1': { lastModifiedTime: '2026-12-04T00:00:00Z' } } };
        }
        if (method === 'GetCascadeTrajectory') {
          return { trajectory: { steps: sampleSteps } };
        }
        if (method === 'RevertToCascadeStep') {
          if (rpcShouldFail) {
            throw new Error('RPC_PERMISSION_DENIED: agy-daddy.chat-nav cannot call write method RevertToCascadeStep');
          }
          return { metadata: { revertedUris: ['file:///tmp/demo/a.txt'] } };
        }
        return {};
      }
    }
  });

  const doc = createMockDocument();
  const vp = createMockElement('div', doc);
  vp.setAttribute('data-testid', 'autoscroll-viewport');
  const turn1 = createMockElement('div', doc);
  turn1.setAttribute('data-testid', 'user-message');
  turn1.textContent = 'First turn prompt';
  const turn2 = createMockElement('div', doc);
  turn2.setAttribute('data-testid', 'user-message');
  turn2.textContent = 'Second turn prompt';
  vp.appendChild(turn1);
  vp.appendChild(turn2);
  doc.body.appendChild(vp);

  try {
    await mountChatNav({
      pluginId: 'agy-daddy.chat-nav',
      hostVersion: '1.2.0',
      doc,
      hostDom: { getSessionId: () => 'cid-test-1', isAssistantBusy: () => false },
      anchors: {
        query: (name) => (name === 'chat.scrollViewport' || name === 'chat.messageList' ? vp : null),
        queryAll: () => [],
        observe: () => () => {}
      },
      styles: { inject: () => () => {} },
      services: { provide: () => () => {} },
      state: { subscribe: () => () => {}, get: () => null },
      events: { on: () => () => {}, emit: () => {} },
      settings: { get: () => ({ showOutlineRail: true }), onChange: () => () => {} },
      commands: { register: () => () => {} },
      bridge: {
        post: async (routePath, body) => {
          bridgePostCalls.push({ routePath, body });
          const handler = routes.get(routePath);
          return handler ? handler(body) : { ok: false, error: 'NO_ROUTE' };
        }
      }
    });

    // 打开大纲并点击第 1 轮的回滚按钮
    const rail = doc.getElementById('agy-chat-outline-rail');
    assert.ok(rail);
    rail.dispatchEvent({ type: 'mouseenter' });
    const revertBtns = doc.querySelectorAll('.agy-outline-revert-btn');
    assert.equal(revertBtns.length, 1, 'only turn 1 (< total turns) should show revert button');
    revertBtns[0].dispatchEvent({ type: 'click', stopPropagation: () => {} });

    // 校验二次确认弹窗内容
    const modal = doc.getElementById('agy-revert-confirm-modal');
    assert.ok(modal, 'confirmation modal should open');
    assert.match(doc.getElementById('agy-revert-scope-text').textContent, /文件/);

    // 3a. 点取消时不调用 RPC
    doc.getElementById('agy-revert-cancel-btn').dispatchEvent({ type: 'click', stopPropagation: () => {} });
    assert.equal(doc.getElementById('agy-revert-confirm-modal'), null);
    assert.equal(bridgePostCalls.filter((c) => c.routePath === '/revert-turn').length, 0);
    assert.equal(rpcCalls.filter((c) => c.method === 'RevertToCascadeStep').length, 0);

    // 3b. 再次打开并勾选 conversationOnly，确认后验证参数
    rail.dispatchEvent({ type: 'mouseenter' });
    doc.querySelectorAll('.agy-outline-revert-btn')[0].dispatchEvent({ type: 'click', stopPropagation: () => {} });
    const cb = doc.getElementById('agy-revert-conversation-only');
    cb.checked = true;
    cb.dispatchEvent({ type: 'change' });
    assert.match(doc.getElementById('agy-revert-scope-text').textContent, /仅回退对话/);

    doc.getElementById('agy-revert-confirm-btn').dispatchEvent({ type: 'click', stopPropagation: () => {} });
    await waitUntil(() => Boolean(rpcCalls.find((c) => c.method === 'RevertToCascadeStep')) && doc.getElementById('agy-revert-confirm-modal') === null);

    const revCall = rpcCalls.find((c) => c.method === 'RevertToCascadeStep');
    assert.ok(revCall, 'RevertToCascadeStep must be called on confirm');
    assert.deepEqual(revCall.body, {
      cascadeId: 'cid-test-1',
      stepIndex: 2,
      conversationOnly: true
    });
    assert.equal(doc.getElementById('agy-revert-confirm-modal'), null, 'modal closes on success');

    // 3c. host 拒绝时的错误展示
    rpcShouldFail = true;
    rail.dispatchEvent({ type: 'mouseenter' });
    doc.querySelectorAll('.agy-outline-revert-btn')[0].dispatchEvent({ type: 'click', stopPropagation: () => {} });
    doc.getElementById('agy-revert-confirm-btn').dispatchEvent({ type: 'click', stopPropagation: () => {} });
    await waitUntil(() => {
      const el = doc.getElementById('agy-revert-error');
      return Boolean(el && !el.hidden);
    });

    const errEl = doc.getElementById('agy-revert-error');
    assert.ok(errEl && !errEl.hidden, 'error banner must be visible when host rejects');
    assert.match(errEl.textContent, /RPC_PERMISSION_DENIED/);
  } finally {
    disposeChatNav();
    await deactivateNode();
  }
});

test('AGYD-248: 全部 8 项修饰键开关、零拦截透传、热更新同步与右键/修饰键防回归守卫', async () => {
  const schema = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'settings.schema.json'), 'utf8'));
  const readme = fs.readFileSync(path.join(PLUGIN_ROOT, 'README.md'), 'utf8');
  const modifierKeys = [
    'enableTurnShortcuts',
    'enableCmdClickLinks',
    'enableCmdHoldConvBadges',
    'enableCmdNumberSwitch',
    'enableConversationCycleShortcuts',
    'enableInlineEditorSaveShortcut',
    'enableBatchShiftRangeSelect',
    'enableSearchShiftEnterPrev'
  ];
  for (const key of modifierKeys) {
    const field = schema.fields.find((f) => f.key === key);
    assert.ok(field, `settings.schema.json missing ${key}`);
    assert.equal(field.type, 'boolean');
    assert.equal(field.default, true);
    assert.deepEqual(field.group, { 'zh-CN': '快捷键与修饰键', en: 'Shortcuts & Modifier Keys' });
    assert.ok(field.label?.['zh-CN'] && field.label?.en, `${key} must have bilingual label`);
    assert.ok(field.description?.['zh-CN'] && field.description?.en, `${key} must have bilingual description`);
    assert.ok(readme.includes(`\`${key}\``), `README.md must document ${key}`);
  }

  // 防回归守卫：src/ 下不得存在未受开关控制的右键监听或新增未受控修饰键监听
  for (const file of fs.readdirSync(path.join(PLUGIN_ROOT, 'src'))) {
    if (!file.endsWith('.js')) continue;
    const src = fs.readFileSync(path.join(PLUGIN_ROOT, 'src', file), 'utf8');
    assert.equal(/\bcontextmenu\b|\bauxclick\b|button\s*===\s*2/.test(src), false, `${file} must not add unguarded right-click listener`);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cnav-mod-'));
  const editFilePath = path.join(tmpDir, 'notes.md');
  fs.writeFileSync(editFilePath, '# initial', 'utf8');

  const rowClicks = [];
  const openedUrls = [];
  const harness = createMockHostHarness({
    seedAnchors: [
      { tag: 'div', attr: 'data-testid', val: 'autoscroll-viewport' },
      { tag: 'div', attr: 'data-testid', val: 'turn-cards-container' },
      { tag: 'div', attr: 'aria-label', val: '文件查看器标题栏' }
    ]
  });

  const viewport = harness.mockDoc.querySelector('[data-testid="autoscroll-viewport"]');
  viewport.scrollTop = 0;
  viewport.scrollHeight = 2000;
  viewport.clientHeight = 500;
  viewport.getBoundingClientRect = () => ({ top: 0, left: 0, bottom: 500, right: 800, width: 800, height: 500 });
  const turnList = harness.mockDoc.querySelector('[data-testid="turn-cards-container"]');
  viewport.appendChild(turnList);
  ['Turn 1 alpha', 'Turn 2 alpha', 'Turn 3 alpha'].forEach((label, idx) => {
    const card = createMockElement('div', harness.mockDoc);
    card.setAttribute('data-testid', 'turn-card');
    card.textContent = label;
    card.getBoundingClientRect = () => ({ top: idx * 600 - viewport.scrollTop, left: 0, bottom: idx * 600 + 200 - viewport.scrollTop, right: 800, width: 800, height: 200 });
    turnList.appendChild(card);
  });

  const rows = [0, 1, 2].map((idx) => {
    const row = createMockElement('div', harness.mockDoc);
    row.setAttribute('data-testid', 'conversation-row-sidebar');
    row.setAttribute('aria-selected', idx === 0 ? 'true' : 'false');
    row.addEventListener('click', () => rowClicks.push(idx));
    harness.mockDoc.body.appendChild(row);
    return row;
  });

  const headerEl = harness.mockDoc.querySelector('[aria-label="文件查看器标题栏"]');
  headerEl.setAttribute('data-file-path', editFilePath);

  const linkEl = createMockElement('a', harness.mockDoc);
  linkEl.setAttribute('href', 'https://example.com/docs');
  harness.mockDoc.body.appendChild(linkEl);

  const prevOpen = globalThis.open;
  globalThis.open = (url) => { openedUrls.push(url); };

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });

    // Mock RPC for batch sessions panel
    const origRpc = harness.bridge;
    assert.ok(origRpc);

    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    const trackKeyEvent = (ev) => {
      const calls = { prevented: 0, stopped: 0, immStopped: 0 };
      harness.mockDoc.dispatchEvent({
        ...ev,
        preventDefault() { calls.prevented += 1; },
        stopPropagation() { calls.stopped += 1; },
        stopImmediatePropagation() { calls.immStopped += 1; }
      });
      return calls;
    };

    // 1. enableTurnShortcuts
    const turnOn = trackKeyEvent({ type: 'keydown', key: 'ArrowDown', code: 'ArrowDown', altKey: true, metaKey: false, ctrlKey: false, shiftKey: false });
    assert.equal(turnOn.prevented, 1);
    await harness.updatePluginSettings('agy-daddy.chat-nav', { enableTurnShortcuts: false });
    const turnOff = trackKeyEvent({ type: 'keydown', key: 'ArrowUp', code: 'ArrowUp', altKey: true, metaKey: false, ctrlKey: false, shiftKey: false });
    assert.deepEqual(turnOff, { prevented: 0, stopped: 0, immStopped: 0 });
    await harness.updatePluginSettings('agy-daddy.chat-nav', { enableTurnShortcuts: true });
    const turnBackOn = trackKeyEvent({ type: 'keydown', key: 'ArrowUp', code: 'ArrowUp', altKey: true, metaKey: false, ctrlKey: false, shiftKey: false });
    assert.equal(turnBackOn.prevented, 1);

    // 2. enableCmdClickLinks
    let linkPrevented = 0;
    harness.mockDoc.dispatchEvent({ type: 'click', target: linkEl, metaKey: true, ctrlKey: false, preventDefault() { linkPrevented += 1; } });
    assert.equal(linkPrevented, 1);
    await harness.updatePluginSettings('agy-daddy.chat-nav', { enableCmdClickLinks: false });
    linkPrevented = 0;
    harness.mockDoc.dispatchEvent({ type: 'click', target: linkEl, metaKey: true, ctrlKey: false, preventDefault() { linkPrevented += 1; } });
    assert.equal(linkPrevented, 0);
    await harness.updatePluginSettings('agy-daddy.chat-nav', { enableCmdClickLinks: true });
    linkPrevented = 0;
    harness.mockDoc.dispatchEvent({ type: 'click', target: linkEl, metaKey: true, ctrlKey: false, preventDefault() { linkPrevented += 1; } });
    assert.equal(linkPrevented, 1);

    // 3. enableCmdHoldConvBadges（含按住时关闭开关立刻清除）
    harness.mockDoc.dispatchEvent({ type: 'keydown', key: 'Meta', metaKey: true, shiftKey: false, ctrlKey: false, altKey: false });
    assert.equal(rows[0].children.some((c) => c.getAttribute('data-agy-conv-badge') === '1'), true);
    await harness.updatePluginSettings('agy-daddy.chat-nav', { enableCmdHoldConvBadges: false });
    assert.equal(rows[0].children.some((c) => c.getAttribute('data-agy-conv-badge') === '1'), false);
    const metaOff = trackKeyEvent({ type: 'keydown', key: 'Meta', metaKey: true, shiftKey: false, ctrlKey: false, altKey: false });
    assert.equal(rows[0].children.some((c) => c.getAttribute('data-agy-conv-badge') === '1'), false);
    assert.deepEqual(metaOff, { prevented: 0, stopped: 0, immStopped: 0 });
    await harness.updatePluginSettings('agy-daddy.chat-nav', { enableCmdHoldConvBadges: true });
    harness.mockDoc.dispatchEvent({ type: 'keydown', key: 'Meta', metaKey: true, shiftKey: false, ctrlKey: false, altKey: false });
    assert.equal(rows[0].children.some((c) => c.getAttribute('data-agy-conv-badge') === '1'), true);
    harness.mockDoc.dispatchEvent({ type: 'keyup', key: 'Meta', metaKey: false });

    // 4. enableCmdNumberSwitch
    const numOn = trackKeyEvent({ type: 'keydown', key: '2', code: 'Digit2', metaKey: true, shiftKey: false, ctrlKey: false, altKey: false });
    assert.equal(numOn.prevented, 1);
    assert.deepEqual(rowClicks, [1]);
    await harness.updatePluginSettings('agy-daddy.chat-nav', { enableCmdNumberSwitch: false });
    const numOff = trackKeyEvent({ type: 'keydown', key: '3', code: 'Digit3', metaKey: true, shiftKey: false, ctrlKey: false, altKey: false });
    assert.deepEqual(numOff, { prevented: 0, stopped: 0, immStopped: 0 });
    assert.deepEqual(rowClicks, [1]);
    await harness.updatePluginSettings('agy-daddy.chat-nav', { enableCmdNumberSwitch: true });

    // 5. enableConversationCycleShortcuts
    const cycOn = trackKeyEvent({ type: 'keydown', key: 'Tab', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false });
    assert.equal(cycOn.prevented, 1);
    assert.deepEqual(rowClicks, [1, 2]);
    await harness.updatePluginSettings('agy-daddy.chat-nav', { enableConversationCycleShortcuts: false });
    const cycOff1 = trackKeyEvent({ type: 'keydown', key: '[', code: 'BracketLeft', metaKey: true, shiftKey: true, ctrlKey: false, altKey: false });
    const cycOff2 = trackKeyEvent({ type: 'keydown', key: 'Tab', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false });
    assert.deepEqual(cycOff1, { prevented: 0, stopped: 0, immStopped: 0 });
    assert.deepEqual(cycOff2, { prevented: 0, stopped: 0, immStopped: 0 });
    assert.deepEqual(rowClicks, [1, 2]);
    await harness.updatePluginSettings('agy-daddy.chat-nav', { enableConversationCycleShortcuts: true });
    const cycBackOn = trackKeyEvent({ type: 'keydown', key: '[', code: 'BracketLeft', metaKey: true, shiftKey: true, ctrlKey: false, altKey: false });
    assert.equal(cycBackOn.prevented, 1);
    assert.deepEqual(rowClicks, [1, 2, 1]);

    // 6. enableInlineEditorSaveShortcut（含保存按钮文案实时同步）
    const editBtn = harness.mockDoc.getElementById('agy-file-editor-controls');
    editBtn.click();
    await waitUntil(() => Boolean(harness.mockDoc.getElementById('agy-inline-file-save') && harness.mockDoc.getElementById('agy-inline-file-textarea')));
    const saveBtn = harness.mockDoc.getElementById('agy-inline-file-save');
    const ta = harness.mockDoc.getElementById('agy-inline-file-textarea');
    assert.equal(saveBtn.textContent, '保存 (⌘S)');
    ta.value = '# v1';
    const saveOn = trackKeyEvent({ type: 'keydown', key: 's', metaKey: true, shiftKey: false, ctrlKey: false, altKey: false });
    assert.equal(saveOn.prevented, 1);
    await waitUntil(() => fs.readFileSync(editFilePath, 'utf8') === '# v1');
    assert.equal(fs.readFileSync(editFilePath, 'utf8'), '# v1');

    await harness.updatePluginSettings('agy-daddy.chat-nav', { enableInlineEditorSaveShortcut: false });
    assert.equal(saveBtn.textContent, '保存');
    ta.value = '# v2-ignored';
    const saveOff = trackKeyEvent({ type: 'keydown', key: 's', metaKey: true, shiftKey: false, ctrlKey: false, altKey: false });
    assert.deepEqual(saveOff, { prevented: 0, stopped: 0, immStopped: 0 });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(fs.readFileSync(editFilePath, 'utf8'), '# v1');

    await harness.updatePluginSettings('agy-daddy.chat-nav', { enableInlineEditorSaveShortcut: true });
    assert.equal(saveBtn.textContent, '保存 (⌘S)');
    ta.value = '# v3';
    const saveBackOn = trackKeyEvent({ type: 'keydown', key: 's', metaKey: true, shiftKey: false, ctrlKey: false, altKey: false });
    assert.equal(saveBackOn.prevented, 1);
    await waitUntil(() => fs.readFileSync(editFilePath, 'utf8') === '# v3');
    assert.equal(fs.readFileSync(editFilePath, 'utf8'), '# v3');
    harness.mockDoc.getElementById('agy-inline-file-done').click();

    // 7. enableSearchShiftEnterPrev（桌面搜索框 + 窄屏抽屉搜索框 + prevBtn title 同步）
    const searchToggle = harness.mockDoc.getElementById('agy-nav-search-toggle');
    searchToggle.click();
    const searchInp = harness.mockDoc.getElementById('agy-chat-search-input');
    const prevBtn = harness.mockDoc.getElementById('agy-chat-search-prev');
    const countEl = harness.mockDoc.getElementById('agy-chat-search-count');
    assert.equal(prevBtn.getAttribute('title'), '上一条匹配 (Shift+Enter)');
    searchInp.value = 'alpha';
    searchInp.dispatchEvent({ type: 'input' });
    assert.equal(countEl.textContent, '1/3');

    let shiftEnterPrevented = 0;
    searchInp.dispatchEvent({ type: 'keydown', key: 'Enter', shiftKey: true, preventDefault() { shiftEnterPrevented += 1; } });
    assert.equal(shiftEnterPrevented, 1);
    assert.equal(countEl.textContent, '3/3');

    await harness.updatePluginSettings('agy-daddy.chat-nav', { enableSearchShiftEnterPrev: false });
    assert.equal(prevBtn.getAttribute('title'), '上一条匹配');
    assert.equal(countEl.textContent, '1/3');
    shiftEnterPrevented = 0;
    searchInp.dispatchEvent({ type: 'keydown', key: 'Enter', shiftKey: true, preventDefault() { shiftEnterPrevented += 1; } });
    assert.equal(shiftEnterPrevented, 0);
    assert.equal(countEl.textContent, '1/3');
    // 普通 Enter 仍跳转下一条
    let enterPrevented = 0;
    searchInp.dispatchEvent({ type: 'keydown', key: 'Enter', shiftKey: false, preventDefault() { enterPrevented += 1; } });
    assert.equal(enterPrevented, 1);
    assert.equal(countEl.textContent, '2/3');

    await harness.updatePluginSettings('agy-daddy.chat-nav', { enableSearchShiftEnterPrev: true });
    assert.equal(prevBtn.getAttribute('title'), '上一条匹配 (Shift+Enter)');

    // 窄屏抽屉搜索框 Shift+Enter
    const sheetBtn = harness.mockDoc.getElementById('agy-nav-compact-trigger');
    if (sheetBtn) {
      sheetBtn.click();
      const sheetInp = harness.mockDoc.getElementById('agy-sheet-search-input');
      if (sheetInp) {
        await harness.updatePluginSettings('agy-daddy.chat-nav', { enableSearchShiftEnterPrev: false });
        let sheetShiftPrevented = 0;
        sheetInp.dispatchEvent({ type: 'keydown', key: 'Enter', shiftKey: true, preventDefault() { sheetShiftPrevented += 1; } });
        assert.equal(sheetShiftPrevented, 0);
        await harness.updatePluginSettings('agy-daddy.chat-nav', { enableSearchShiftEnterPrev: true });
        sheetInp.dispatchEvent({ type: 'keydown', key: 'Enter', shiftKey: true, preventDefault() { sheetShiftPrevented += 1; } });
        assert.equal(sheetShiftPrevented, 1);
      }
    }
  } finally {
    globalThis.open = prevOpen;
    await harness.cleanup();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AGYD-248: 批量会话面板 enableBatchShiftRangeSelect 正反与热更新测试', async () => {
  const waitUntil = async (fn, timeoutMs = 1500) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (fn()) return;
      await new Promise((r) => setTimeout(r, 15));
    }
    throw new Error('waitUntil timeout');
  };
  const sessionMap = new Map([
    ['sess-1', { conversationId: 'sess-1', annotations: { title: '测试会话 A', archived: false }, lastModifiedTime: '2026-12-03T05:00:00Z' }],
    ['sess-2', { conversationId: 'sess-2', annotations: { title: '测试会话 B', archived: false }, lastModifiedTime: '2026-12-03T04:00:00Z' }],
    ['sess-3', { conversationId: 'sess-3', annotations: { title: '测试会话 C', archived: false }, lastModifiedTime: '2026-12-03T03:00:00Z' }],
    ['sess-4', { conversationId: 'sess-4', annotations: { title: '保留会话 D', archived: false }, lastModifiedTime: '2026-12-03T02:00:00Z' }]
  ]);
  const harness = createMockHostHarness({
    pageUrl: 'https://127.0.0.1:51410/cascade/sess-1',
    seedAnchors: [
      { tag: 'div', attr: 'data-testid', val: 'autoscroll-viewport' },
      { tag: 'div', attr: 'data-testid', val: 'turn-cards-container' },
      { tag: 'button', attr: 'data-testid', val: 'thinking-collapsible-trigger' }
    ],
    onRpc(method) {
      if (method === 'GetAllCascadeTrajectories') {
        const trajectorySummaries = {};
        for (const [id, rec] of sessionMap.entries()) {
          trajectorySummaries[id] = {
            summary: rec.annotations.title,
            archived: rec.annotations.archived,
            lastModifiedTime: rec.lastModifiedTime
          };
        }
        return { trajectorySummaries };
      }
      return { ok: true };
    }
  });
  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    const batchBtn = harness.mockDoc.getElementById('agy-nav-batch-manage');
    assert.ok(batchBtn);
    batchBtn.click();
    await waitUntil(() => harness.mockDoc.querySelectorAll('.agy-batch-row').length === 4);

    // 默认开启：点击 row 0 后 Shift+点击 row 2 -> 0,1,2 全选
    let updatedRows = harness.mockDoc.querySelectorAll('.agy-batch-row');
    updatedRows[0].click();
    updatedRows = harness.mockDoc.querySelectorAll('.agy-batch-row');
    updatedRows[2].dispatchEvent({ type: 'click', shiftKey: true });
    updatedRows = harness.mockDoc.querySelectorAll('.agy-batch-row');
    assert.deepEqual(updatedRows.map((r) => r.getAttribute('data-selected')), ['true', 'true', 'true', 'false']);

    // 清空选择并关闭 enableBatchShiftRangeSelect
    for (let i = 0; i < 3; i++) {
      harness.mockDoc.querySelectorAll('.agy-batch-row')[i].click();
    }
    await harness.updatePluginSettings('agy-daddy.chat-nav', { enableBatchShiftRangeSelect: false });
    updatedRows = harness.mockDoc.querySelectorAll('.agy-batch-row');
    updatedRows[0].click();
    updatedRows = harness.mockDoc.querySelectorAll('.agy-batch-row');
    updatedRows[2].dispatchEvent({ type: 'click', shiftKey: true });
    updatedRows = harness.mockDoc.querySelectorAll('.agy-batch-row');
    assert.deepEqual(updatedRows.map((r) => r.getAttribute('data-selected')), ['true', 'false', 'true', 'false']);

    // 重新开启：Shift+点击 row 3 -> 2,3 区间选中
    await harness.updatePluginSettings('agy-daddy.chat-nav', { enableBatchShiftRangeSelect: true });
    updatedRows = harness.mockDoc.querySelectorAll('.agy-batch-row');
    updatedRows[3].dispatchEvent({ type: 'click', shiftKey: true });
    updatedRows = harness.mockDoc.querySelectorAll('.agy-batch-row');
    assert.deepEqual(updatedRows.map((r) => r.getAttribute('data-selected')), ['true', 'false', 'true', 'true']);
  } finally {
    await harness.cleanup();
  }
});
