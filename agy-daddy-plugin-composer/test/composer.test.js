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
const { HIGH_RISK_RULES, detectHighRiskLabels, shouldBlockAutoAccept } = require('../src/high-risk-guard');
const {
  QUICK_PROMPT_GROUPS,
  BUILTIN_QUICK_POOL,
  truncateGhostLabel,
  parseSlashCommandText,
  selectOptimizerCandidates,
  optimizePromptText
} = require('../src/quick-prompts');

async function waitUntil(pred, timeoutMs = 2000, intervalMs = 10) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pred()) return true;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return Boolean(pred());
}

test('全量 12 项快捷指令池、快模型候选筛选与高危命令 9 类规则', () => {
  assert.equal(BUILTIN_QUICK_POOL.length, 12);
  assert.deepEqual(QUICK_PROMPT_GROUPS.map((g) => g.id), ['daily', 'heavy', 'tools']);
  assert.equal(BUILTIN_QUICK_POOL.filter((i) => i.group === 'daily').length, 5);
  assert.equal(BUILTIN_QUICK_POOL.filter((i) => i.group === 'heavy').length, 6);
  assert.equal(BUILTIN_QUICK_POOL.filter((i) => i.group === 'tools').length, 1);

  assert.equal(truncateGhostLabel('继续验证关键路径', 8), '继续验证关键路径');
  assert.equal(truncateGhostLabel('定位具体失败用例并修复', 8), '定位具体失败用例…');

  // 快模型优先且跳过耗尽模型
  const cands = selectOptimizerCandidates([
    { model: 'gemini-4-hydrogen', maxTokens: 1048576 },
    { model: 'gemini-3.5-flash-lite', maxTokens: 1048576 },
    { model: 'claude-sonnet-5-5', maxTokens: 200000 }
  ], { claude: { isExhausted: true }, gemini: { isExhausted: false } });
  assert.equal(cands[0].model, 'gemini-3.5-flash-lite');
  assert.equal(cands.some((c) => c.model.includes('claude')), false);

  assert.equal(HIGH_RISK_RULES.length, 9);
  const dangerous = [
    'rm -rf ./dist',
    'git reset --hard HEAD~1',
    'git clean -fd',
    'git push origin main --force',
    'git checkout -- .',
    'sudo chmod 777 /etc/hosts',
    'pkill -9 node',
    'DROP TABLE users;',
    'op item delete my-secret'
  ];
  for (const cmd of dangerous) {
    const res = shouldBlockAutoAccept(cmd);
    assert.equal(res.blocked, true, `Expected blocked: ${cmd}`);
    assert.ok(res.labels.length >= 1);
  }
  assert.equal(detectHighRiskLabels('npm test && git status').length, 0);

  assert.match(optimizePromptText('修一下登录报错'), /请先定位相关代码/);
});

test('微内核契约 v2：isolated 世界、样式自注入、ctx.surfaces(composer.quickActions)、托管设置与命令、高危红框拦截、240K 自动压缩与零残留 dispose', async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'agy-plugin.json'), 'utf8'));
  assert.equal(manifest.world, 'isolated');
  assert.equal((manifest.permissions || []).includes('page:main-world'), false);
  assert.equal(manifest.contributes?.migrations, undefined);

  const forbidden = [/#10b981/i, /#34d399/i, /#059669/i, /#38bdf8/i, /#7dd3fc/i, /#0369a1/i, /#0c4a6e/i, /#fb923c/i, /#c2410c/i];
  for (const file of fs.readdirSync(path.join(PLUGIN_ROOT, 'src'))) {
    const src = fs.readFileSync(path.join(PLUGIN_ROOT, 'src', file), 'utf8');
    for (const re of forbidden) assert.equal(re.test(src), false, `${file} violated theme gate: ${re}`);
    assert.equal(src.includes('registerSection'), false, `${file} must not use registerSection`);
  }

  const rpcCalls = [];
  const harness = createMockHostHarness({
    seedAnchors: [
      { tag: 'button', attr: 'data-testid', val: 'agent-response' }
    ],
    onRpc(method, body) {
      rpcCalls.push({ method, body });
      if (method === 'GetUserStatus') {
        return {
          userStatus: {
            cascadeModelConfigData: {
              clientModelConfigs: [
                { modelId: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5 (High)', modelOrAlias: { model: 'CLAUDE_SONNET_4_5' }, quotaInfo: { remainingFraction: 1 } },
                { modelId: 'gemini-2.5-flash-low', label: 'Gemini 2.5 Flash (Low)', modelOrAlias: { model: 'GEMINI_2_5_FLASH_LOW' }, quotaInfo: { remainingFraction: 1 } }
              ]
            }
          }
        };
      }
      if (method === 'GetModelResponse') {
        return { response: '请先定位代理配置与报错位置，再执行修复并附带回归验证' };
      }
      return { ok: true };
    }
  });

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });

    const loaded = await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    assert.equal(loaded.trust.world, 'isolated');
    assert.ok(harness.isolatedWorlds.has('agy-daddy.composer'));

    // 验证样式自注入（单行快捷栏 + 发送上方优化图标 + 感知提示样式）
    const styleEl = harness.mockDoc.head.querySelector('[data-agy-style="agy-daddy.composer"]');
    assert.ok(styleEl);
    assert.match(styleEl.textContent, /#agy-quick-capsule-bar/);
    assert.match(styleEl.textContent, /flex-wrap:\s*nowrap/);
    assert.match(styleEl.textContent, /#agy-prompt-opt-wrap/);
    assert.match(styleEl.textContent, /#agy-next-step-ghost/);

    // 验证私有 /settings 路由已删除
    const legacyResp = await fetch(`http://127.0.0.1:${port}/plugins/agy-daddy.composer/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-AGY-Plugin-Token': loaded.pluginToken },
      body: '{}'
    });
    assert.equal(legacyResp.status, 404);

    // 验证已注册声明式命令
    const compactCmd = await harness.executeCommand('composer.compact');
    assert.equal(compactCmd.ok, true);
    assert.equal(compactCmd.text, '/compact');

    const quickBar = harness.mockDoc.getElementById('agy-quick-capsule-bar');
    assert.ok(quickBar);
    assert.equal(quickBar.getAttribute('data-agy-surface'), 'composer.quickActions');
    // 验证感知提示单独位于快捷栏上方一行，快捷栏紧邻输入框上方
    const composerEl = harness.mockDoc.querySelector('.surface-composer');
    const ghostRow = harness.mockDoc.getElementById('agy-next-step-ghost');
    assert.ok(ghostRow);
    assert.equal(quickBar.querySelector('#agy-next-step-ghost'), null, '感知提示不应与快捷输入处于同一区块内');
    assert.equal(ghostRow.getAttribute('data-position'), 'above-quick-bar');
    const parentChildren = Array.from(composerEl.parentElement.children);
    assert.equal(parentChildren.indexOf(quickBar), parentChildren.indexOf(composerEl) - 1);
    assert.equal(parentChildren.indexOf(ghostRow), parentChildren.indexOf(quickBar) - 1);
    assert.ok(harness.mockDoc.getElementById('agy-qcap-compact'));
    assert.equal(harness.mockDoc.getElementById('agy-qcap-copyid'), null);
    assert.equal(harness.mockDoc.getElementById('agy-qcap-export'), null);

    let composerApi = null;
    const highRiskEvents = [];
    let emitSnap = null;
    await harness.rendererHost.mountPlugin('test.consumer', {
      mount(ctx) {
        composerApi = ctx.services.get('composer');
        ctx.events.on('composer:high-risk-detected@1', (p) => highRiskEvents.push(p));
        emitSnap = (s) => ctx.state.set('state:context.snapshot@1', s);
        ctx.surfaces.mount('composer.quickActions', (slotEl) => {
          const extBtn = createMockElement('button', harness.mockDoc);
          extBtn.id = 'ext-surface-quick-btn';
          extBtn.textContent = 'ExtSurface';
          slotEl.appendChild(extBtn);
          return () => extBtn.remove();
        });
      }
    });

    // 验证外部插件通过 ctx.surfaces.mount('composer.quickActions') 挂载，且设置重渲染不覆盖
    assert.ok(quickBar.querySelector('#ext-surface-quick-btn'));

    // 1. 验证 Node 侧自定义快捷提示词 CRUD（不与托管 settings.json 冲突）
    const composerNode = harness.bus.getServiceProxy('composer-node');
    const added = await composerNode.addCustomPrompt({ id: 'my-check', label: '自检', text: '请先运行完整测试' });
    assert.equal(added.ok, true);
    assert.equal((await composerNode.listQuickPrompts()).builtins.length, 12);
    assert.equal((await composerNode.removeCustomPrompt('my-check')).removed, true);

    // 2. ✨ 优化（位于发送按键上方 + SVG 图标 + 撤回替代优化 + 撤回恢复）
    const optWrap = harness.mockDoc.getElementById('agy-prompt-opt-wrap');
    const optBtn = harness.mockDoc.getElementById('agy-prompt-opt-btn');
    const undoBtn = harness.mockDoc.getElementById('agy-prompt-undo-btn');
    assert.ok(optWrap);
    assert.equal(quickBar.querySelector('#agy-prompt-opt-btn'), null, '优化按钮不再放在快捷栏内');
    assert.equal(optWrap.parentElement, composerEl);
    const sendBtnEl = harness.mockDoc.querySelector('[data-testid="input-send-button"]');
    const compKids = Array.from(composerEl.children);
    assert.equal(compKids.indexOf(optWrap), compKids.indexOf(sendBtnEl) - 1, '优化按钮包裹容器应紧邻发送按键上方');
    assert.match(optBtn.innerHTML, /<svg\b/);

    const editor = harness.mockDoc.querySelector('[contenteditable="true"]');
    editor.textContent = '修一下代理';
    harness.mockDoc.dispatchEvent({ type: 'input', target: editor });
    optBtn.click();
    await waitUntil(() => /请先定位代理配置/.test(editor.textContent));
    assert.match(editor.textContent, /请先定位代理配置/);
    const modelCall = rpcCalls.find((c) => c.method === 'GetModelResponse');
    assert.ok(modelCall);
    assert.equal(modelCall.body.model, 'GEMINI_2_5_FLASH_LOW');
    assert.match(modelCall.body.prompt, /修一下代理/);
    // 生效后撤回按钮替代优化按钮（优化按钮隐藏、撤回按钮显示且为 SVG 图标）
    assert.equal(optBtn.hidden, true);
    assert.equal(undoBtn.hidden, false);
    assert.match(undoBtn.innerHTML, /<svg\b/);
    undoBtn.click();
    assert.equal(editor.textContent, '修一下代理');
    assert.equal(undoBtn.hidden, true);
    assert.equal(optBtn.hidden, false);

    // 3. 轻量感知提示细条（无冗余「感知提示」前缀，含 Tab 快捷键提示 + ↑/↓ 切换 + Esc 隐藏 + Tab 填入）
    editor.textContent = '';
    const ghostEl = harness.mockDoc.getElementById('agy-next-step-ghost');
    assert.equal(ghostEl.getAttribute('aria-label'), '感知提示');
    assert.equal(ghostEl.querySelector('.agy-ns-prefix'), null);
    assert.equal(ghostEl.querySelector('.agy-ns-kbd').textContent, 'Tab');
    assert.equal(ghostEl.querySelector('.agy-ns-cycle').textContent, '1/3 ▾');
    assert.equal(ghostEl.querySelector('.agy-ns-text').textContent, '先帮我梳理下当前任务并给出方案');
    assert.equal(ghostEl.getAttribute('data-full-suggestion'), '先帮我梳理下当前任务并给出方案');
    harness.mockDoc.dispatchEvent({ type: 'keydown', key: 'ArrowDown', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false });
    assert.equal(ghostEl.querySelector('.agy-ns-text').textContent, '/plan');
    assert.equal(ghostEl.getAttribute('data-full-suggestion'), '/plan');
    harness.mockDoc.dispatchEvent({ type: 'keydown', key: 'Escape', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false });
    assert.equal(ghostEl.hidden, true);
    await composerApi.cycleGhostSuggestion(0);
    assert.equal(ghostEl.hidden, false);
    harness.mockDoc.dispatchEvent({ type: 'keydown', key: 'Tab', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false });
    assert.equal(editor.textContent, '/plan');
    editor.textContent = '';

    // 4. 安全默认全关 + 托管设置热开启 autoAccept + 高危命令红框强拦截
    const s0 = await composerApi.getSettings();
    assert.equal(s0.autoAccept, false);
    assert.equal('autoCompact' in s0, false);

    await harness.updatePluginSettings('agy-daddy.composer', { autoAccept: true });
    // 设置热更新重渲染后，外部 surface 挂载按钮依然存活
    assert.ok(harness.mockDoc.getElementById('agy-quick-capsule-bar').querySelector('#ext-surface-quick-btn'));

    let safeClicked = 0;
    let dangerClicked = 0;
    const dangerBtn = createMockElement('button', harness.mockDoc);
    dangerBtn.id = 'test-danger-action-btn';
    dangerBtn.textContent = 'Run';
    dangerBtn.setAttribute('data-command', 'rm -rf /tmp/prod');
    dangerBtn.click = () => { dangerClicked++; };
    harness.mockDoc.body.appendChild(dangerBtn);

    const safeBtn = createMockElement('button', harness.mockDoc);
    safeBtn.id = 'test-safe-action-btn';
    safeBtn.textContent = 'Accept';
    safeBtn.setAttribute('data-command', 'npm test');
    safeBtn.click = () => { safeClicked++; };
    harness.mockDoc.body.appendChild(safeBtn);

    const dangerEval = await composerApi.evaluateActionApproval('#test-danger-action-btn', 'rm -rf /tmp/prod');
    assert.equal(dangerEval.blocked, true);
    assert.equal(dangerClicked, 0);
    assert.equal(dangerBtn.style.getPropertyValue('border-color'), '#ef4444');
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(highRiskEvents.length, 1);

    const safeEval = await composerApi.evaluateActionApproval('#test-safe-action-btn', 'npm test');
    assert.equal(safeEval.executed, true);
    assert.equal(safeClicked, 1);

    dangerBtn.remove();
    safeBtn.remove();

    // 5. 软订阅 state:context.snapshot@1 仅用于更新 /compact 提示文案，不再重复触发自动压缩
    emitSnap({ used: 250000 });
    await new Promise((r) => setTimeout(r, 20));
    const compactBtnTip = harness.mockDoc.getElementById('agy-qcap-compact')?.getAttribute('title') || '';
    assert.match(compactBtnTip, /250K|压缩上下文/);

    // 验证 showQuickBar 隐藏/恢复时 composer.quickActions surface 自动撤销与恢复，且感知提示独立保持于上方
    await harness.updatePluginSettings('agy-daddy.composer', { showQuickBar: false });
    assert.equal(harness.mockDoc.getElementById('agy-quick-capsule-bar'), null);
    assert.equal(harness.mockDoc.getElementById('ext-surface-quick-btn'), null);
    const ghostWhenQuickHidden = harness.mockDoc.getElementById('agy-next-step-ghost');
    assert.ok(ghostWhenQuickHidden);
    const kidsWithoutQuick = Array.from(composerEl.parentElement.children);
    assert.equal(kidsWithoutQuick.indexOf(ghostWhenQuickHidden), kidsWithoutQuick.indexOf(composerEl) - 1);
    await harness.updatePluginSettings('agy-daddy.composer', { showQuickBar: true });
    await new Promise((r) => setTimeout(r, 20));
    const restoredQuickBar = harness.mockDoc.getElementById('agy-quick-capsule-bar');
    assert.ok(restoredQuickBar.querySelector('#ext-surface-quick-btn'));
    const kidsRestored = Array.from(composerEl.parentElement.children);
    assert.equal(kidsRestored.indexOf(harness.mockDoc.getElementById('agy-next-step-ghost')), kidsRestored.indexOf(restoredQuickBar) - 1);

    await harness.rendererHost.disposePlugin('test.consumer');
    await harness.unloadPlugin('agy-daddy.composer');
    assert.equal(harness.mockDoc.getElementById('agy-quick-capsule-bar'), null);
    assert.equal(harness.mockDoc.getElementById('agy-next-step-ghost'), null);
    assert.equal(harness.mockDoc.getElementById('agy-prompt-opt-wrap'), null);
    assert.equal(harness.mockDoc.head.querySelector('[data-agy-style="agy-daddy.composer"]'), null);
    harness.assertCleanDispose('agy-daddy.composer');
  } finally {
    await harness.cleanup();
  }
});

test('回归：真实浏览器非 Array 的 HTMLCollection 形态 children 下快捷栏渲染与重渲染不崩溃', async () => {
  const { createMockDocument } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));

  function makeHtmlCollectionProxy(backingArr) {
    return new Proxy({}, {
      get(_, prop) {
        if (prop === 'length') return backingArr.length;
        if (prop === 'item') return (i) => backingArr[Number(i)] || null;
        if (prop === Symbol.iterator) return () => backingArr[Symbol.iterator]();
        if (typeof prop === 'string' && /^\d+$/.test(prop)) return backingArr[Number(prop)];
        // 明确不提供 Array.prototype.find / filter / map 等方法，复刻真实 HTMLCollection
        return undefined;
      }
    });
  }

  function wrapWithHtmlCollectionChildren(el) {
    const backing = el.children;
    const htmlCol = makeHtmlCollectionProxy(backing);
    el._backingChildren = backing;
    Object.defineProperty(el, 'children', {
      configurable: true,
      enumerable: true,
      get() { return htmlCol; }
    });
    const origAppend = el.appendChild;
    const origInsertBefore = el.insertBefore;
    el.appendChild = (child) => {
      if (child.parentElement && Array.isArray(child.parentElement._backingChildren)) {
        const idx = child.parentElement._backingChildren.indexOf(child);
        if (idx >= 0) child.parentElement._backingChildren.splice(idx, 1);
        child.parentElement = null;
      }
      return origAppend.call(el, child);
    };
    el.insertBefore = (child, ref) => {
      if (child.parentElement && Array.isArray(child.parentElement._backingChildren)) {
        const idx = child.parentElement._backingChildren.indexOf(child);
        if (idx >= 0) child.parentElement._backingChildren.splice(idx, 1);
        child.parentElement = null;
      }
      return origInsertBefore.call(el, child, ref);
    };
    el.remove = () => {
      if (el.parentElement) {
        const list = Array.isArray(el.parentElement._backingChildren)
          ? el.parentElement._backingChildren
          : el.parentElement.children;
        const idx = typeof list?.indexOf === 'function' ? list.indexOf(el) : -1;
        if (idx >= 0) list.splice(idx, 1);
        el.parentElement = null;
      }
    };
    return el;
  }

  const doc = createMockDocument();
  const origCreateElement = doc.createElement.bind(doc);
  doc.createElement = (tag) => wrapWithHtmlCollectionChildren(origCreateElement(tag));

  const harness = createMockHostHarness({ document: doc });
  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });

    const loaded = await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });
    assert.equal(loaded.trust.world, 'isolated');

    const quickBar = harness.mockDoc.getElementById('agy-quick-capsule-bar');
    assert.ok(quickBar);
    assert.equal(Array.isArray(quickBar.children), false);
    assert.equal(typeof quickBar.children.find, 'undefined');
    assert.ok(harness.mockDoc.getElementById('agy-qcap-compact'));
    assert.ok(harness.mockDoc.getElementById('agy-prompt-opt-btn'));

    // 外部插件通过 ctx.surfaces.mount 挂入按钮后，触发设置变更重渲染，验证外部按钮留在末尾且不抛 TypeError
    await harness.rendererHost.mountPlugin('test.htmlcol.consumer', {
      mount(ctx) {
        ctx.surfaces.mount('composer.quickActions', (slotEl) => {
          const extBtn = harness.mockDoc.createElement('button');
          extBtn.id = 'ext-htmlcol-btn';
          extBtn.textContent = 'Ext';
          slotEl.appendChild(extBtn);
          return () => extBtn.remove();
        });
      }
    });

    assert.ok(quickBar.querySelector('#ext-htmlcol-btn'));
    await harness.updatePluginSettings('agy-daddy.composer', { ghostSuggest: false });
    const listAfter = Array.from(quickBar.children);
    assert.ok(listAfter.some((n) => n.id === 'agy-qcap-compact'));
    assert.equal(listAfter[listAfter.length - 1].id, 'ext-htmlcol-btn');

    await harness.rendererHost.disposePlugin('test.htmlcol.consumer');
    await harness.unloadPlugin('agy-daddy.composer');
    assert.equal(harness.mockDoc.getElementById('agy-quick-capsule-bar'), null);
    harness.assertCleanDispose('agy-daddy.composer');
  } finally {
    await harness.cleanup();
  }
});

test('新建未发送对话即展示快捷栏（无 UUID / 无 .surface-composer 欢迎页）+ 脱离重挂 + 首次草稿即可优化', async () => {
  const { createMockDocument } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
  const doc = createMockDocument();
  // 模拟全新未发送对话的欢迎页：移除 .surface-composer，替换为仅含 lexical editor 的自定义容器
  const oldComposer = doc.querySelector('.surface-composer');
  oldComposer.remove();

  const welcomeWrap = createMockElement('div', doc);
  welcomeWrap.className = 'welcome-composer-shell';
  const welcomeEditor = createMockElement('div', doc);
  welcomeEditor.setAttribute('data-lexical-editor', 'true');
  welcomeEditor.setAttribute('contenteditable', 'true');
  const welcomeSend = createMockElement('button', doc);
  welcomeSend.setAttribute('aria-label', 'Send');
  welcomeWrap.appendChild(welcomeEditor);
  welcomeWrap.appendChild(welcomeSend);
  doc.body.appendChild(welcomeWrap);

  const rpcCalls = [];
  const harness = createMockHostHarness({
    document: doc,
    pageUrl: 'https://127.0.0.1:51410/',
    onRpc(method, body) {
      rpcCalls.push({ method, body });
      if (method === 'GetUserStatus') {
        return {
          userStatus: {
            cascadeModelConfigData: {
              clientModelConfigs: [
                { modelId: 'gemini-2.5-flash-low', label: 'Flash Low', modelOrAlias: { model: 'FLASH_LOW' }, quotaInfo: { remainingFraction: 1 } }
              ]
            }
          }
        };
      }
      if (method === 'GetModelResponse') {
        return { response: '优化后的新建对话首次草稿' };
      }
      return { ok: true };
    }
  });

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    const quickBar = doc.getElementById('agy-quick-capsule-bar');
    assert.ok(quickBar, '新建空白对话应立即渲染快捷栏');
    const bodyKids = Array.from(doc.body.children);
    assert.equal(bodyKids.indexOf(quickBar), bodyKids.indexOf(welcomeWrap) - 1);

    // 首次草稿未发送前按钮初始 disabled，输入首字后立即启用并可优化
    const optBtn = doc.getElementById('agy-prompt-opt-btn');
    assert.equal(optBtn.disabled, true);
    welcomeEditor.textContent = '帮我搭一个 CLI 工具';
    doc.dispatchEvent({ type: 'input', target: welcomeEditor });
    assert.equal(optBtn.disabled, false);

    optBtn.click();
    await waitUntil(() => welcomeEditor.textContent === '优化后的新建对话首次草稿');
    assert.equal(welcomeEditor.textContent, '优化后的新建对话首次草稿');
    assert.equal(rpcCalls.some((c) => c.method === 'GetModelResponse'), true);

    // 模拟 React 重渲染替换输入框容器导致原快捷栏脱离：refreshQuickBar 应重新挂载到新输入框上方
    welcomeWrap.remove();
    const nextComposer = createMockElement('div', doc);
    nextComposer.className = 'surface-composer';
    const nextEd = createMockElement('div', doc);
    nextEd.setAttribute('data-lexical-editor', 'true');
    nextEd.setAttribute('contenteditable', 'true');
    nextComposer.appendChild(nextEd);
    doc.body.appendChild(nextComposer);

    let composerApi = null;
    await harness.rendererHost.mountPlugin('test.remount', {
      mount(ctx) { composerApi = ctx.services.get('composer'); }
    });
    await composerApi.refreshQuickBar();

    const remountedBar = doc.getElementById('agy-quick-capsule-bar');
    assert.ok(remountedBar);
    const afterKids = Array.from(doc.body.children);
    assert.equal(afterKids.indexOf(remountedBar), afterKids.indexOf(nextComposer) - 1);

    await harness.rendererHost.disposePlugin('test.remount');
    await harness.unloadPlugin('agy-daddy.composer');
    harness.assertCleanDispose('agy-daddy.composer');
  } finally {
    await harness.cleanup();
  }
});

test('提示词优化：多模型回退、斜杠前缀保留、自定义提示词模板与全失败错误提示', async () => {
  let failAll = false;
  const seenPrompts = [];
  const seenModels = [];
  const harness = createMockHostHarness({
    onRpc(method, body) {
      if (method === 'GetUserStatus') {
        return {
          userStatus: {
            cascadeModelConfigData: {
              clientModelConfigs: [
                { modelId: 'gemini-2.5-flash-low', label: 'Flash Low', modelOrAlias: { model: 'FLASH_LOW' }, quotaInfo: { remainingFraction: 1 } },
                { modelId: 'claude-sonnet-4-5-low', label: 'Claude Low', modelOrAlias: { model: 'CLAUDE_LOW' }, quotaInfo: { remainingFraction: 1 } }
              ]
            }
          }
        };
      }
      if (method === 'GetModelResponse') {
        seenPrompts.push(body.prompt);
        seenModels.push(body.model);
        if (failAll || body.model === 'FLASH_LOW') {
          throw new Error('HTTP 429: rate limited');
        }
        return { response: '```markdown\n/plan 优化后任务：先定位根因再修复\n```' };
      }
      return { ok: true };
    }
  });

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    const editor = harness.mockDoc.querySelector('[contenteditable="true"]');

    // 1. 第一候选限流 -> 自动跨族回退到第二候选 + 保留 /plan 前缀且不重复，同时验证撤回替代优化
    editor.textContent = '/plan 修一下登录';
    harness.mockDoc.dispatchEvent({ type: 'input', target: editor });
    const optBtn = harness.mockDoc.getElementById('agy-prompt-opt-btn');
    const undoBtn = harness.mockDoc.getElementById('agy-prompt-undo-btn');
    optBtn.click();
    await waitUntil(() => editor.textContent === '/plan 优化后任务：先定位根因再修复');
    assert.deepEqual(seenModels.slice(0, 2), ['FLASH_LOW', 'CLAUDE_LOW']);
    assert.equal(editor.textContent, '/plan 优化后任务：先定位根因再修复');
    assert.equal(optBtn.hidden, true);
    assert.equal(undoBtn.hidden, false);

    // 2. 修改优化后的提示词内容 -> 撤回按钮自动重新切回优化按钮
    await harness.updatePluginSettings('agy-daddy.composer', {
      optimizerPrompt: 'CUSTOM_TEMPLATE_V1:\n{{draft}}'
    });
    editor.textContent = '重构列表渲染';
    harness.mockDoc.dispatchEvent({ type: 'input', target: editor });
    assert.equal(undoBtn.hidden, true);
    assert.equal(optBtn.hidden, false);
    const prevPromptsLen1 = seenPrompts.length;
    optBtn.click();
    await waitUntil(() => seenPrompts.length > prevPromptsLen1 && undoBtn.hidden === false);
    assert.match(seenPrompts[seenPrompts.length - 1], /^CUSTOM_TEMPLATE_V1:\n重构列表渲染$/);
    assert.equal(undoBtn.hidden, false);
    assert.equal(optBtn.hidden, true);

    await harness.updatePluginSettings('agy-daddy.composer', {
      optimizerPrompt: 'CUSTOM_NO_PLACEHOLDER'
    });
    editor.textContent = '补充单测';
    harness.mockDoc.dispatchEvent({ type: 'input', target: editor });
    const prevPromptsLen2 = seenPrompts.length;
    harness.mockDoc.getElementById('agy-prompt-opt-btn').click();
    await waitUntil(() => seenPrompts.length > prevPromptsLen2 && undoBtn.hidden === false);
    assert.match(seenPrompts[seenPrompts.length - 1], /CUSTOM_NO_PLACEHOLDER[\s\S]*<draft>\n补充单测\n<\/draft>/);

    // 3. 全部模型失败 -> 仅在优化按钮旁显示错误状态且不篡改原草稿（不在快捷栏重复弹出）
    failAll = true;
    editor.textContent = '保持原样草稿';
    harness.mockDoc.dispatchEvent({ type: 'input', target: editor });
    harness.mockDoc.getElementById('agy-prompt-opt-btn').click();
    const optStatus = harness.mockDoc.getElementById('agy-prompt-opt-status');
    await waitUntil(() => optStatus.hidden === false && optStatus.getAttribute('data-tone') === 'error');
    assert.equal(editor.textContent, '保持原样草稿');
    assert.equal(optStatus.hidden, false);
    assert.equal(optStatus.getAttribute('data-tone'), 'error');
    assert.match(optStatus.textContent, /429/);
    const toast = harness.mockDoc.getElementById('agy-qcap-toast');
    assert.equal(toast.hidden, true);

    await harness.unloadPlugin('agy-daddy.composer');
    harness.assertCleanDispose('agy-daddy.composer');
  } finally {
    await harness.cleanup();
  }
});

test('自定义快捷条目顺序与上下文感知动态适配', async () => {
  const { createMockDocument } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
  const doc = createMockDocument();
  const harness = createMockHostHarness({
    document: doc,
    pageUrl: 'https://127.0.0.1:51410/'
  });

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    let composerApi = null;
    let emitSnap = null;
    await harness.rendererHost.mountPlugin('test.ctx', {
      mount(ctx) {
        composerApi = ctx.services.get('composer');
        emitSnap = (s) => ctx.state.set('state:context.snapshot@1', s);
      }
    });

    const getQcapIds = () => Array.from(doc.getElementById('agy-quick-capsule-bar').children)
      .filter((el) => String(el.id || '').startsWith('agy-qcap-') && el.id !== 'agy-qcap-toast')
      .map((el) => el.id);

    // 1. 新建空白对话 + contextAwareQuickItems 默认开启：隐藏 compact/copyid/export，并推荐 grill-me
    const newChatIds = getQcapIds();
    assert.equal(newChatIds.includes('agy-qcap-compact'), false);
    assert.equal(newChatIds.includes('agy-qcap-copyid'), false);
    assert.equal(newChatIds.includes('agy-qcap-export'), false);
    assert.ok(newChatIds.includes('agy-qcap-grill-me'));
    assert.equal(doc.getElementById('agy-qcap-grill-me').getAttribute('data-context-suggested'), 'true');

    // 2. 模拟已有回复（含报错关键词）+ 脱离新建对话态 -> 推荐 boost
    const replyEl = createMockElement('div', doc);
    replyEl.setAttribute('data-testid', 'agent-response');
    replyEl.textContent = 'Tests failed with TypeError exception in auth.js';
    doc.body.appendChild(replyEl);
    await composerApi.refreshQuickBar();
    assert.ok(getQcapIds().includes('agy-qcap-boost'));

    // 3. 模拟高上下文水位（330K + cacheDropDetected）-> /compact 置顶并标红 danger
    emitSnap({ used: 330000, cacheDropDetected: true, cacheCliffRisk: 'critical' });
    await new Promise((r) => setTimeout(r, 25));
    const riskIds = getQcapIds();
    assert.equal(riskIds[0], 'agy-qcap-compact');
    assert.equal(doc.getElementById('agy-qcap-compact').getAttribute('data-risk'), 'danger');

    // 4. 模拟 AI 正在生成 -> 推荐 /btw
    replyEl.textContent = '正在分析代码结构';
    const cancelBtn = createMockElement('button', doc);
    cancelBtn.setAttribute('data-testid', 'input-cancel-button');
    doc.querySelector('.surface-composer').appendChild(cancelBtn);
    await composerApi.refreshQuickBar();
    assert.ok(getQcapIds().includes('agy-qcap-btw'));
    cancelBtn.remove();

    // 5. 关闭上下文感知并自定义 quickItems 顺序与自定义条目（同时过滤已迁移的旧 copyid/export 项）
    await harness.updatePluginSettings('agy-daddy.composer', {
      contextAwareQuickItems: false,
      quickItems: [
        'goal',
        'copyid',
        JSON.stringify({ id: 'custom_rev', label: '代码审查', text: '请逐行审查本次改动', autoSend: false }),
        'export',
        'plan'
      ]
    });
    assert.deepEqual(getQcapIds(), ['agy-qcap-goal', 'agy-qcap-custom_rev', 'agy-qcap-plan']);
    assert.equal(doc.getElementById('agy-qcap-copyid'), null);
    assert.equal(doc.getElementById('agy-qcap-export'), null);
    doc.getElementById('agy-qcap-custom_rev').click();
    assert.equal(doc.querySelector('[contenteditable="true"]').textContent, '请逐行审查本次改动');

    await harness.rendererHost.disposePlugin('test.ctx');
    await harness.unloadPlugin('agy-daddy.composer');
    harness.assertCleanDispose('agy-daddy.composer');
  } finally {
    await harness.cleanup();
  }
});

test('禁止重复点击优化（请求进行中锁死）与否定词不误判报错（0 failed / passed 不触发 boost）', async () => {
  let modelCallCount = 0;
  let resolveSlowRpc = null;
  const harness = createMockHostHarness({
    onRpc(method) {
      if (method === 'GetUserStatus') {
        return {
          userStatus: {
            cascadeModelConfigData: {
              clientModelConfigs: [
                { modelId: 'gemini-2.5-flash-low', label: 'Flash Low', modelOrAlias: { model: 'FLASH_LOW' }, quotaInfo: { remainingFraction: 1 } }
              ]
            }
          }
        };
      }
      if (method === 'GetModelResponse') {
        modelCallCount += 1;
        return new Promise((resolve) => {
          resolveSlowRpc = () => resolve({ response: '慢请求优化完成文本' });
        });
      }
      return { ok: true };
    }
  });

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    let composerApi = null;
    await harness.rendererHost.mountPlugin('test.dedup', {
      mount(ctx) { composerApi = ctx.services.get('composer'); }
    });

    const editor = harness.mockDoc.querySelector('[contenteditable="true"]');
    const optBtn = harness.mockDoc.getElementById('agy-prompt-opt-btn');
    const undoBtn = harness.mockDoc.getElementById('agy-prompt-undo-btn');

    editor.textContent = '慢请求测试草稿';
    harness.mockDoc.dispatchEvent({ type: 'input', target: editor });

    // 连续触发两次优化：第二次必须被拦截，GetModelResponse 仅发起 1 次
    const p1 = composerApi.optimizePrompt();
    assert.equal(
      await waitUntil(() => modelCallCount >= 1 && typeof resolveSlowRpc === 'function' && optBtn.disabled === true),
      true,
      'optimizePrompt should reach GetModelResponse and lock button before deduplication check'
    );
    assert.equal(optBtn.disabled, true);
    assert.equal(optBtn.getAttribute('data-loading'), 'true');
    const p2 = await composerApi.optimizePrompt();
    assert.equal(p2.busy, true);
    assert.equal(modelCallCount, 1);

    resolveSlowRpc();
    const res1 = await p1;
    assert.equal(res1.ok, true);
    assert.equal(editor.textContent, '慢请求优化完成文本');
    assert.equal(optBtn.hidden, true);
    assert.equal(undoBtn.hidden, false);

    // 否定词验证：回复中包含 "12/12 passed, 0 failed" 不应误判报错推荐 /boost
    const replyEl = createMockElement('div', harness.mockDoc);
    replyEl.setAttribute('data-testid', 'agent-response');
    replyEl.textContent = 'All 12 tests passed, 0 failed. 已修复并验证通过。';
    harness.mockDoc.body.appendChild(replyEl);
    await composerApi.refreshQuickBar();

    assert.equal(harness.mockDoc.getElementById('agy-qcap-boost'), null);
    assert.ok(harness.mockDoc.getElementById('agy-qcap-learn'));

    await harness.rendererHost.disposePlugin('test.dedup');
    await harness.unloadPlugin('agy-daddy.composer');
    harness.assertCleanDispose('agy-daddy.composer');
  } finally {
    await harness.cleanup();
  }
});

test('支持显示入口开关 showPromptOptimizer、默认及自定义快捷键触发优化与撤回', async () => {
  const harness = createMockHostHarness({
    onRpc(method) {
      if (method === 'GetUserStatus') {
        return {
          userStatus: {
            cascadeModelConfigData: {
              clientModelConfigs: [
                { modelId: 'gemini-2.5-flash-low', label: 'Flash Low', modelOrAlias: { model: 'FLASH_LOW' }, quotaInfo: { remainingFraction: 1 } }
              ]
            }
          }
        };
      }
      if (method === 'GetModelResponse') {
        return { response: '快捷键优化完成文本' };
      }
      return { ok: true };
    }
  });

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    let composerApi = null;
    await harness.rendererHost.mountPlugin('test.shortcut', {
      mount(ctx) { composerApi = ctx.services.get('composer'); }
    });

    const initialSettings = await composerApi.getSettings();
    assert.equal(initialSettings.showPromptOptimizer, true);
    assert.equal(initialSettings.optimizerShortcut, 'Alt+Shift+O');

    const editor = harness.mockDoc.querySelector('[contenteditable="true"]');
    const optBtn = harness.mockDoc.getElementById('agy-prompt-opt-btn');
    assert.ok(optBtn);
    assert.match(optBtn.getAttribute('title'), /Alt\+Shift\+O/);

    // 1. 默认快捷键 Alt+Shift+O（含 macOS Option 产生 Ø 且 code 为 KeyO）触发优化
    editor.textContent = '请帮我优化这段指令';
    harness.mockDoc.dispatchEvent({ type: 'input', target: editor });

    let prevented = false;
    harness.mockDoc.dispatchEvent({
      type: 'keydown',
      key: 'Ø',
      code: 'KeyO',
      altKey: true,
      shiftKey: true,
      target: editor,
      preventDefault() { prevented = true; },
      stopPropagation() {}
    });
    await waitUntil(() => editor.textContent === '快捷键优化完成文本');
    assert.equal(prevented, true);
    assert.equal(editor.textContent, '快捷键优化完成文本');

    // 2. 优化完尚未修改内容时，再按一次快捷键执行撤回
    harness.mockDoc.dispatchEvent({
      type: 'keydown',
      key: 'O',
      code: 'KeyO',
      altKey: true,
      shiftKey: true,
      target: editor,
      preventDefault() {},
      stopPropagation() {}
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(editor.textContent, '请帮我优化这段指令');

    // 3. 焦点在设置面板快捷键输入框时，不拦截不触发优化
    const mockShortcutInput = createMockElement('input', harness.mockDoc);
    mockShortcutInput.setAttribute('data-shortcut-input', 'optimizerShortcut');
    let interceptedInRecorder = false;
    harness.mockDoc.dispatchEvent({
      type: 'keydown',
      key: 'O',
      code: 'KeyO',
      altKey: true,
      shiftKey: true,
      target: mockShortcutInput,
      preventDefault() { interceptedInRecorder = true; },
      stopPropagation() {}
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(interceptedInRecorder, false);
    assert.equal(editor.textContent, '请帮我优化这段指令');

    // 4. 关闭入口显示开关 -> 隐藏按钮但快捷键仍可用
    await composerApi.updateSettings({
      showPromptOptimizer: false,
      optimizerShortcut: 'Ctrl+Shift+P'
    });
    assert.equal(harness.mockDoc.getElementById('agy-prompt-opt-wrap'), null);

    // 旧快捷键不再触发
    harness.mockDoc.dispatchEvent({
      type: 'keydown',
      key: 'O',
      code: 'KeyO',
      altKey: true,
      shiftKey: true,
      target: editor,
      preventDefault() {},
      stopPropagation() {}
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(editor.textContent, '请帮我优化这段指令');

    // 新自定义快捷键 Ctrl+Shift+P 即使按钮隐藏也可正常触发优化
    harness.mockDoc.dispatchEvent({
      type: 'keydown',
      key: 'P',
      code: 'KeyP',
      ctrlKey: true,
      shiftKey: true,
      target: editor,
      preventDefault() {},
      stopPropagation() {}
    });
    await waitUntil(() => editor.textContent === '快捷键优化完成文本');
    assert.equal(editor.textContent, '快捷键优化完成文本');

    // 5. 清空快捷键禁用，恢复入口显示开关后按钮重新出现
    await composerApi.updateSettings({
      showPromptOptimizer: true,
      optimizerShortcut: ''
    });
    const restoredBtn = harness.mockDoc.getElementById('agy-prompt-opt-btn');
    const restoredUndoBtn = harness.mockDoc.getElementById('agy-prompt-undo-btn');
    assert.ok(restoredBtn);
    assert.ok(restoredUndoBtn);
    assert.equal(restoredUndoBtn.hidden, false);
    assert.equal(restoredUndoBtn.getAttribute('title'), '撤回优化，恢复原始草稿');
    assert.ok(!restoredBtn.getAttribute('title').includes('Alt+Shift+O'));

    // 清空快捷键后，再按 Ctrl+Shift+P 不应触发撤回
    harness.mockDoc.dispatchEvent({
      type: 'keydown',
      key: 'P',
      code: 'KeyP',
      ctrlKey: true,
      shiftKey: true,
      target: editor,
      preventDefault() {},
      stopPropagation() {}
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(editor.textContent, '快捷键优化完成文本');

    await harness.rendererHost.disposePlugin('test.shortcut');
    await harness.unloadPlugin('agy-daddy.composer');
    harness.assertCleanDispose('agy-daddy.composer');
  } finally {
    await harness.cleanup();
  }
});

test('优化加载中动画稳定不重置、Key-Value 名称与实际命令分离、高频手动词扫描与模型提炼总结', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const {
    collectManualUserMessages,
    parseFrequentPromptsResponse
  } = require('../src/frequent-prompts');

  const tmpBrainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-freq-brain-'));
  const sess1LogDir = path.join(tmpBrainDir, 'sess-1', '.system_generated', 'logs');
  const sess2LogDir = path.join(tmpBrainDir, 'sess-2', '.system_generated', 'logs');
  fs.mkdirSync(sess1LogDir, { recursive: true });
  fs.mkdirSync(sess2LogDir, { recursive: true });

  const makeUserLine = (text) => JSON.stringify({
    type: 'USER_INPUT',
    source: 'USER_EXPLICIT',
    content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>`
  });

  fs.writeFileSync(path.join(sess1LogDir, 'transcript.jsonl'), [
    makeUserLine('You did not call any tools. You should continue calling tools until you\'ve completed your task.'),
    makeUserLine('Conversation history, background context only. <conversation_history> ...'),
    makeUserLine('/compact'),
    makeUserLine('提交pr'),
    makeUserLine('运行全量测试并修复失败用例'),
    makeUserLine('继续')
  ].join('\n'), 'utf8');

  fs.writeFileSync(path.join(sess2LogDir, 'transcript.jsonl'), [
    makeUserLine('提交pr'),
    makeUserLine('提交pr'),
    makeUserLine('运行全量测试并修复失败用例'),
    makeUserLine('检查还有没有遗漏')
  ].join('\n'), 'utf8');

  const scanned = await collectManualUserMessages({ brainDirs: [tmpBrainDir] });
  assert.equal(scanned.sessionsScanned, 2);
  assert.equal(scanned.topRepeated[0].text, '提交pr');
  assert.equal(scanned.topRepeated[0].count, 3);
  assert.ok(!scanned.topRepeated.some((it) => /You did not call any tools|compact/i.test(it.text)));

  const parsedSamples = parseFrequentPromptsResponse([
    '```json',
    JSON.stringify([
      { label: '提交 PR', text: '请检查改动并提交 PR 推送分支', tag: '高频·3次', description: '提交并推送 PR', count: 3 },
      { label: '重复内置', text: '/compact', count: 5 },
      { label: '运行全测', text: '请运行全量测试并定位修复失败用例', tag: '高频·2次', count: 2 }
    ]),
    '```'
  ].join('\n'));
  assert.equal(parsedSamples.length, 2);
  assert.equal(parsedSamples[0].label, '提交 PR');
  assert.equal(parsedSamples[0].text, '请检查改动并提交 PR 推送分支');
  assert.match(parsedSamples[0].id, /^freq_[0-9a-f]{8}$/);

  let resolveSlowOpt = null;
  const rpcPrompts = [];
  const harness = createMockHostHarness({
    onRpc(method, body) {
      if (method === 'GetUserStatus') {
        return {
          userStatus: {
            cascadeModelConfigData: {
              clientModelConfigs: [
                { modelId: 'gemini-3.5-flash-lite', label: 'Flash Lite', modelOrAlias: { model: 'FLASH_LITE' }, quotaInfo: { remainingFraction: 1 } }
              ]
            }
          }
        };
      }
      if (method === 'GetModelResponse') {
        const promptText = String(body?.prompt || '');
        rpcPrompts.push(promptText);
        if (promptText.includes('历史高频手动输入统计')) {
          return {
            response: JSON.stringify([
              { label: '提交 PR', text: '请先运行测试验证，确认无误后提交 PR 并推送', tag: '高频·3次', description: '测试后提交 PR', count: 3 },
              { label: '全测排错', text: '/review 请运行全量测试并修复失败用例', tag: '高频·2次', description: '运行测试并排查', count: 2 }
            ])
          };
        }
        return new Promise((resolve) => {
          resolveSlowOpt = () => resolve({ response: '优化完成后的提示词' });
        });
      }
      return { ok: true };
    }
  });

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    let composerApi = null;
    await harness.rendererHost.mountPlugin('test.freq', {
      mount(ctx) { composerApi = ctx.services.get('composer'); }
    });

    // 1. 验证加载中动画稳定：重复调用 refreshQuickBar 不重写 optBtn.innerHTML，SVG .agy-opt-spin 保持完整
    const editor = harness.mockDoc.querySelector('[contenteditable="true"]');
    const optBtn = harness.mockDoc.getElementById('agy-prompt-opt-btn');
    let innerHtmlWriteCount = 0;
    let backingHtml = optBtn.innerHTML;
    const htmlDesc = Object.getOwnPropertyDescriptor(optBtn, 'innerHTML') || Object.getOwnPropertyDescriptor(Object.getPrototypeOf(optBtn), 'innerHTML');
    Object.defineProperty(optBtn, 'innerHTML', {
      configurable: true,
      get() { return htmlDesc?.get ? htmlDesc.get.call(this) : backingHtml; },
      set(v) {
        innerHtmlWriteCount++;
        backingHtml = v;
        if (htmlDesc?.set) htmlDesc.set.call(this, v);
      }
    });

    editor.textContent = '需要优化的草稿';
    harness.mockDoc.dispatchEvent({ type: 'input', target: editor });
    const optPromise = composerApi.optimizePrompt();
    assert.equal(
      await waitUntil(() => typeof resolveSlowOpt === 'function' && optBtn.getAttribute('data-loading') === 'true'),
      true,
      'optimizePrompt should enter loading state and invoke GetModelResponse'
    );
    assert.equal(optBtn.getAttribute('data-loading'), 'true');
    assert.equal(optBtn.getAttribute('data-icon-state'), 'loading');
    assert.match(optBtn.innerHTML, /<svg[^>]*class="agy-opt-spin"/);
    const writesAtLoading = innerHtmlWriteCount;

    await composerApi.refreshQuickBar();
    await composerApi.refreshQuickBar();
    assert.equal(innerHtmlWriteCount, writesAtLoading, '加载中重复刷新不应重建旋转图标 DOM');

    resolveSlowOpt();
    await optPromise;
    assert.equal(editor.textContent, '优化完成后的提示词');

    // 2. 手动调用 composer.summarizeFrequentPrompts 命令总结并持久化高频词
    const composerNode = harness.bus.getServiceProxy('composer-node');
    const sumRes = await composerNode.summarizeFrequentPrompts({ brainDirs: [tmpBrainDir] });
    assert.equal(sumRes.ok, true);
    assert.equal(sumRes.presets.length, 2);
    assert.equal(sumRes.presets[0].label, '提交 PR');
    assert.equal(sumRes.presets[0].text, '请先运行测试验证，确认无误后提交 PR 并推送');
    assert.ok(rpcPrompts.some((p) => p.includes('提交pr') && p.includes('历史高频手动输入统计')));

    const listed = await harness.executeCommand('composer.listFrequentPrompts');
    assert.equal(listed.ok, true);
    assert.equal(listed.presets.length, 2);

    // 3. 将 Key-Value 条目加入 quickItems：按钮显示 UI 名称，点击填充实际命令
    await composerApi.updateSettings({
      contextAwareQuickItems: false,
      autoSummarizeFrequentPrompts: true,
      quickItems: [
        'compact',
        JSON.stringify(sumRes.presets[0]),
        JSON.stringify(sumRes.presets[1])
      ]
    });
    const kvBtn1 = harness.mockDoc.getElementById(`agy-qcap-${sumRes.presets[0].id}`);
    const kvBtn2 = harness.mockDoc.getElementById(`agy-qcap-${sumRes.presets[1].id}`);
    assert.ok(kvBtn1);
    assert.equal(kvBtn1.textContent, '提交 PR');
    assert.match(kvBtn1.getAttribute('title') || '', /实际填充: 请先运行测试验证/);
    kvBtn1.click();
    assert.equal(editor.textContent, '请先运行测试验证，确认无误后提交 PR 并推送');

    assert.ok(kvBtn2);
    assert.equal(kvBtn2.textContent, '全测排错');
    kvBtn2.click();
    assert.equal(editor.textContent, '/review 请运行全量测试并修复失败用例');
    assert.equal(editor.getAttribute('data-agy-native-slash'), 'review');

    const latestSettings = await composerApi.getSettings();
    assert.equal(latestSettings.autoSummarizeFrequentPrompts, true);

    await harness.rendererHost.disposePlugin('test.freq');
    await harness.unloadPlugin('agy-daddy.composer');
    harness.assertCleanDispose('agy-daddy.composer');
  } finally {
    fs.rmSync(tmpBrainDir, { recursive: true, force: true });
    await harness.cleanup();
  }
});

test('快速输入词 UI 展示可点击胶囊图标且仅显示友好名称、彻底隐藏斜杠命令文本', async () => {
  const { formatQuickItemDisplayLabel } = require('../src/quick-prompts');
  assert.equal(formatQuickItemDisplayLabel('/summarize 总结全文'), '总结全文');
  assert.equal(formatQuickItemDisplayLabel('/plan'), '规划模式');
  assert.equal(formatQuickItemDisplayLabel('/grill-me 追问对齐'), '追问对齐');

  const harness = createMockHostHarness();
  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    let composerApi = null;
    await harness.rendererHost.mountPlugin('test.qcapui', {
      mount(ctx) { composerApi = ctx.services.get('composer'); }
    });

    const styleEl = harness.mockDoc.head.querySelector('[data-agy-style="agy-daddy.composer"]');
    assert.ok(styleEl);
    assert.match(styleEl.textContent, /#agy-quick-capsule-bar button\.agy-qcap-btn/);
    assert.match(styleEl.textContent, /\.agy-qcap-btn:active/);
    assert.match(styleEl.textContent, /\.agy-qcap-icon/);
    assert.match(styleEl.textContent, /var\(--ag-accent-border/);

    await composerApi.updateSettings({
      contextAwareQuickItems: false,
      quickItems: [
        'compact',
        'plan',
        'goal',
        'reload',
        JSON.stringify({ id: 'sum_doc', label: '/summarize 总结全文', text: '/summarize ' })
      ]
    });

    const bar = harness.mockDoc.getElementById('agy-quick-capsule-bar');
    const chips = bar.querySelectorAll('.agy-qcap-btn');
    assert.equal(chips.length, 5);
    assert.deepEqual(
      chips.map((c) => c.querySelector('.agy-qcap-label')?.textContent),
      ['压缩上下文', '规划模式', '持续到底', '重载规则', '总结全文']
    );
    for (const chip of chips) {
      assert.ok(!/^\/[a-z0-9-]+/i.test(chip.textContent.trim()), `不应在 UI 胶囊暴露斜杠命令: ${chip.textContent}`);
      const iconEl = chip.querySelector('.agy-qcap-icon');
      assert.ok(iconEl, '应带可点击视觉前置图标');
      assert.match(iconEl.innerHTML, /<svg/);
    }

    // 底层真实斜杠命令仍完整保留：点击“规划模式”和“总结全文”均填充对应命令（无多余尾随空格）
    const editor = harness.mockDoc.querySelector('[contenteditable="true"]');
    harness.mockDoc.getElementById('agy-qcap-plan').click();
    assert.equal(editor.textContent, '/plan');
    assert.equal(editor.getAttribute('data-agy-native-slash'), 'plan');

    harness.mockDoc.getElementById('agy-qcap-sum_doc').click();
    assert.equal(editor.textContent, '/summarize');
    assert.equal(editor.getAttribute('data-agy-native-slash'), 'summarize');

    await harness.rendererHost.disposePlugin('test.qcapui');
    await harness.unloadPlugin('agy-daddy.composer');
    harness.assertCleanDispose('agy-daddy.composer');
  } finally {
    await harness.cleanup();
  }
});

test('全量 12 项内置指令与 settings.schema.json 零尾随空格校验 + parseSlashCommandText', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'settings.schema.json'), 'utf8'));
  const quickField = schema.fields.find((f) => f.key === 'quickItems');
  const presets = quickField?.itemEditor?.presets || [];
  assert.equal(presets.length, 12);

  for (const item of BUILTIN_QUICK_POOL) {
    const schemaPreset = presets.find((p) => p.id === item.id);
    assert.ok(schemaPreset, `settings.schema.json missing preset ${item.id}`);
    if (item.slash) {
      assert.equal(item.text, `/${item.slash}`, `BUILTIN_QUICK_POOL ${item.id} must not have trailing space`);
      assert.equal(schemaPreset.text, `/${item.slash}`, `settings.schema.json ${item.id} must not have trailing space`);
    } else {
      assert.equal(item.id, 'reload');
      assert.equal(item.text, '重新读取 AGENTS');
      assert.equal(schemaPreset.text, '重新读取 AGENTS');
    }
  }

  assert.deepEqual(parseSlashCommandText('/swarm '), { slash: 'swarm', commandText: '/swarm', restText: '' });
  assert.deepEqual(parseSlashCommandText('/review 请检查边界'), { slash: 'review', commandText: '/review', restText: '请检查边界' });
  assert.deepEqual(parseSlashCommandText('', { slash: 'plan' }), { slash: 'plan', commandText: '/plan', restText: '' });
  assert.deepEqual(parseSlashCommandText('重新读取 AGENTS'), { slash: '', commandText: '重新读取 AGENTS', restText: '' });
});

test('真实 Lexical/execCommand 环境下斜杠命令（/swarm 等）无尾随空格自动点选原生菜单、边界匹配与 /compact 防重复发送', async () => {
  const { createMockDocument } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
  const doc = createMockDocument();
  const editor = doc.querySelector('[contenteditable="true"]');
  const sendBtn = doc.querySelector('[data-testid="input-send-button"]');

  // 显式保持 __lexicalEditor 为 undefined（isolated 世界真实行为）
  assert.equal(editor.__lexicalEditor, undefined);

  let editorBuffer = '';
  let textContentWritesDuringExec = 0;
  let inExec = false;
  const insertedTexts = [];
  const sentActions = [];
  const menuEvents = [];
  let compactClearsEditorOnSelect = false;

  const origDesc = Object.getOwnPropertyDescriptor(editor, 'textContent');
  Object.defineProperty(editor, 'textContent', {
    configurable: true,
    get() {
      return editorBuffer || (origDesc?.get ? origDesc.get.call(this) : '');
    },
    set(v) {
      if (inExec) textContentWritesDuringExec += 1;
      editorBuffer = String(v ?? '');
      if (origDesc?.set) origDesc.set.call(this, v);
    }
  });
  Object.defineProperty(editor, 'innerText', {
    configurable: true,
    get() {
      // 模拟 Lexical <p> 结尾自带换行符的场景
      return editorBuffer ? `${editorBuffer}\n` : '\n';
    }
  });

  sendBtn.addEventListener('click', () => {
    sentActions.push(editorBuffer);
  });

  let listboxEl = null;
  function clearSlashMenu() {
    if (listboxEl) {
      listboxEl.remove();
      listboxEl = null;
    }
  }

  function showSlashMenuFor(cmdText) {
    clearSlashMenu();
    listboxEl = createMockElement('div', doc);
    listboxEl.setAttribute('role', 'listbox');

    const makeOption = (cmdName, displayText, onActivate) => {
      const opt = createMockElement('div', doc);
      opt.setAttribute('role', 'option');
      const inner = createMockElement('div', doc);
      inner.className = 'cursor-pointer';
      const titleSpan = createMockElement('span', doc);
      titleSpan.textContent = displayText;
      inner.appendChild(titleSpan);
      opt.appendChild(inner);

      inner.addEventListener('mousedown', () => {
        menuEvents.push(`mousedown:${cmdName}`);
      });
      inner.addEventListener('click', () => {
        menuEvents.push(`click:${cmdName}`);
        if (typeof onActivate === 'function') onActivate();
        else editorBuffer = `[pill:${cmdName}]`;
        clearSlashMenu();
      });
      return opt;
    };

    if (cmdText === '/swarm') {
      listboxEl.appendChild(makeOption('swarm', 'swarm 蜂群协作'));
    } else if (cmdText === '/plan') {
      // 干扰项在前：planner 不能被 /plan 误命中
      listboxEl.appendChild(makeOption('planner', 'planner 规划器'));
      listboxEl.appendChild(makeOption('plan', '/plan'));
    } else if (cmdText === '/review') {
      listboxEl.appendChild(makeOption('review', 'review 代码审查'));
    } else if (cmdText === '/compact') {
      listboxEl.appendChild(makeOption('compact', 'compact 压缩上下文', () => {
        editorBuffer = compactClearsEditorOnSelect ? '' : '[pill:compact]';
      }));
    }
    doc.body.appendChild(listboxEl);
  }

  doc.execCommand = (cmd, _ui, val) => {
    inExec = true;
    try {
      if (cmd === 'selectAll') return true;
      if (cmd === 'delete') {
        editorBuffer = '';
        clearSlashMenu();
        return true;
      }
      if (cmd === 'insertText') {
        const s = String(val ?? '');
        insertedTexts.push(s);
        editorBuffer = `${editorBuffer}${s}`;
        if (/^\/[a-z0-9-]+$/i.test(editorBuffer)) {
          const captured = editorBuffer;
          setTimeout(() => {
            if (editorBuffer === captured) showSlashMenuFor(captured);
          }, 25);
        } else {
          clearSlashMenu();
        }
        return true;
      }
      return false;
    } finally {
      inExec = false;
    }
  };

  const harness = createMockHostHarness({ document: doc });
  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    let composerApi = null;
    await harness.rendererHost.mountPlugin('test.slash.realdom', {
      mount(ctx) { composerApi = ctx.services.get('composer'); }
    });

    await composerApi.updateSettings({
      contextAwareQuickItems: false,
      quickItems: [
        'swarm',
        'plan',
        'compact',
        JSON.stringify({ id: 'legacy_swarm', label: '旧蜂群', text: '/swarm ' }),
        JSON.stringify({ id: 'freq_rev', label: '全测排错', text: '/review 请运行全量测试' })
      ]
    });

    // 1. 点击「蜂群并发」：输入必须是 '/swarm'（无尾随空格），不覆盖 editor.textContent，且等待异步菜单后 mousedown + click 触发转换
    doc.getElementById('agy-qcap-swarm').click();
    assert.equal(insertedTexts[0], '/swarm');
    assert.equal(textContentWritesDuringExec, 0);
    assert.equal(await waitUntil(() => menuEvents.length >= 2 && editorBuffer === '[pill:swarm]'), true);
    assert.deepEqual(menuEvents.slice(-2), ['mousedown:swarm', 'click:swarm']);
    assert.equal(editorBuffer, '[pill:swarm]');

    // 2. 点击「规划模式」：已有内容时先清空再插入 '/plan'，且不会误命中干扰项 planner
    doc.getElementById('agy-qcap-plan').click();
    assert.equal(await waitUntil(() => menuEvents.length >= 4 && editorBuffer === '[pill:plan]'), true);
    assert.equal(insertedTexts[1], '/plan');
    assert.deepEqual(menuEvents.slice(-2), ['mousedown:plan', 'click:plan']);
    assert.equal(editorBuffer, '[pill:plan]');

    // 3. 历史遗留带空格自定义项 '/swarm '：自动规整为 '/swarm' 并成功触发菜单
    doc.getElementById('agy-qcap-legacy_swarm').click();
    assert.equal(await waitUntil(() => menuEvents.length >= 6 && editorBuffer === '[pill:swarm]'), true);
    assert.equal(insertedTexts[2], '/swarm');
    assert.deepEqual(menuEvents.slice(-2), ['mousedown:swarm', 'click:swarm']);

    // 4. 带参数斜杠指令 '/review 请运行全量测试'：先触发 review 菜单，再追加参数文本且不破坏胶囊
    doc.getElementById('agy-qcap-freq_rev').click();
    assert.equal(await waitUntil(() => menuEvents.length >= 8 && editorBuffer === '[pill:review] 请运行全量测试'), true);
    assert.equal(insertedTexts[3], '/review');
    assert.equal(editorBuffer, '[pill:review] 请运行全量测试');

    // 5. 未出现原生菜单时回退保留纯文本 '/goal'（也不带尾随空格）
    await composerApi.updateSettings({ contextAwareQuickItems: false, quickItems: ['goal', 'compact'] });
    editorBuffer = '';
    doc.getElementById('agy-qcap-goal').click();
    await new Promise((r) => setTimeout(r, 360));
    assert.equal(editorBuffer, '/goal');

    // 6. /compact（autoSend=true）：(a) 菜单点选后仍留在输入框 -> 自动点击发送 1 次
    compactClearsEditorOnSelect = false;
    sentActions.length = 0;
    doc.getElementById('agy-qcap-compact').click();
    assert.equal(await waitUntil(() => sentActions.length >= 1), true);
    assert.deepEqual(sentActions, ['[pill:compact]']);

    // (b) 若原生菜单点选瞬间已执行并清空输入框 -> 不重复点击发送按钮
    compactClearsEditorOnSelect = true;
    sentActions.length = 0;
    const prevMenuLen = menuEvents.length;
    doc.getElementById('agy-qcap-compact').click();
    assert.equal(await waitUntil(() => menuEvents.length >= prevMenuLen + 2 && editorBuffer === ''), true);
    await new Promise((r) => setTimeout(r, 120));
    assert.deepEqual(sentActions, []);

    // 7. 快速连续切换点击两个斜杠按钮：取消前一次轮询，仅生效最后一次点击
    await composerApi.updateSettings({ contextAwareQuickItems: false, quickItems: ['swarm', 'plan'] });
    menuEvents.length = 0;
    doc.getElementById('agy-qcap-swarm').click();
    doc.getElementById('agy-qcap-plan').click();
    assert.equal(await waitUntil(() => menuEvents.length >= 2 && editorBuffer === '[pill:plan]'), true);
    await new Promise((r) => setTimeout(r, 120));
    assert.deepEqual(menuEvents, ['mousedown:plan', 'click:plan']);

    await harness.rendererHost.disposePlugin('test.slash.realdom');
    await harness.unloadPlugin('agy-daddy.composer');
    harness.assertCleanDispose('agy-daddy.composer');
  } finally {
    await harness.cleanup();
  }
});

test('回归：Lexical beforeinput 返回 false 时点击 /compact 与 /swarm 不重复写入 /compact/compact', async () => {
  const { createMockDocument } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
  class MockInputEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
      this.inputType = init.inputType || '';
      this.data = init.data ?? null;
      this.defaultPrevented = false;
    }
    preventDefault() {
      if (this.cancelable) this.defaultPrevented = true;
    }
  }
  const prevInputEvent = globalThis.InputEvent;
  globalThis.InputEvent = MockInputEvent;

  const doc = createMockDocument();
  const editor = doc.querySelector('[contenteditable="true"]');
  const sendBtn = doc.querySelector('[data-testid="input-send-button"]');
  let editorBuffer = '';
  const sentActions = [];
  const beforeInputDatas = [];
  let listboxEl = null;

  Object.defineProperty(editor, 'textContent', {
    configurable: true,
    get() { return editorBuffer; },
    set(v) { editorBuffer = String(v ?? ''); }
  });
  Object.defineProperty(editor, 'innerText', {
    configurable: true,
    get() { return editorBuffer ? `${editorBuffer}\n` : '\n'; }
  });

  function clearSlashMenu() {
    if (listboxEl) {
      listboxEl.remove();
      listboxEl = null;
    }
  }

  function showSlashMenuFor(cmdText) {
    clearSlashMenu();
    const name = cmdText.slice(1);
    if (name !== 'compact' && name !== 'swarm') return;
    listboxEl = createMockElement('div', doc);
    listboxEl.setAttribute('role', 'listbox');
    const opt = createMockElement('div', doc);
    opt.setAttribute('role', 'option');
    const inner = createMockElement('div', doc);
    inner.className = 'cursor-pointer';
    const titleSpan = createMockElement('span', doc);
    titleSpan.textContent = name === 'compact' ? 'compact 压缩上下文' : 'swarm 蜂群协作';
    inner.appendChild(titleSpan);
    opt.appendChild(inner);
    inner.addEventListener('click', () => {
      editorBuffer = `[pill:${name}]`;
      clearSlashMenu();
    });
    listboxEl.appendChild(opt);
    doc.body.appendChild(listboxEl);
  }

  editor.addEventListener('beforeinput', (ev) => {
    beforeInputDatas.push(ev.data);
    if (ev.inputType === 'insertText' && typeof ev.data === 'string') {
      ev.preventDefault();
      editorBuffer = `${editorBuffer}${ev.data}`;
    }
  });

  sendBtn.addEventListener('click', () => {
    sentActions.push(editorBuffer);
    editorBuffer = '';
  });

  doc.execCommand = (cmd, _ui, val) => {
    if (cmd === 'selectAll') return true;
    if (cmd === 'delete') {
      editorBuffer = '';
      clearSlashMenu();
      return true;
    }
    if (cmd === 'insertText') {
      const ev = new MockInputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        inputType: 'insertText',
        data: String(val ?? '')
      });
      doc.dispatchEvent(ev);
      editor.dispatchEvent(ev);
      if (/^\/[a-z0-9-]+$/i.test(editorBuffer)) {
        const captured = editorBuffer;
        setTimeout(() => {
          if (editorBuffer === captured) showSlashMenuFor(captured);
        }, 20);
      } else {
        clearSlashMenu();
      }
      return !ev.defaultPrevented;
    }
    return false;
  };

  const harness = createMockHostHarness({ document: doc });
  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    let composerApi = null;
    await harness.rendererHost.mountPlugin('test.lexical.composer', {
      mount(ctx) { composerApi = ctx.services.get('composer'); }
    });
    await composerApi.updateSettings({
      contextAwareQuickItems: false,
      quickItems: ['compact', 'swarm']
    });

    doc.getElementById('agy-qcap-compact').click();
    assert.equal(await waitUntil(() => sentActions.length >= 1), true);
    assert.deepEqual(beforeInputDatas, ['/compact']);
    assert.deepEqual(sentActions, ['[pill:compact]']);

    doc.getElementById('agy-qcap-swarm').click();
    assert.equal(await waitUntil(() => editorBuffer === '[pill:swarm]'), true);
    assert.deepEqual(beforeInputDatas, ['/compact', '/swarm']);
    assert.equal(editorBuffer, '[pill:swarm]');

    await harness.rendererHost.disposePlugin('test.lexical.composer');
    await harness.unloadPlugin('agy-daddy.composer');
    harness.assertCleanDispose('agy-daddy.composer');
  } finally {
    if (prevInputEvent === undefined) delete globalThis.InputEvent;
    else globalThis.InputEvent = prevInputEvent;
    await harness.cleanup();
  }
});

test('回归：Lexical 异步选区与多行优化结果原子粘贴写入不残留旧草稿、不丢换行不乱序且支持撤回', async () => {
  const { createMockDocument } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));

  class MockDataTransfer {
    constructor() { this._map = new Map(); }
    setData(type, val) { this._map.set(String(type), String(val ?? '')); }
    getData(type) { return this._map.get(String(type)) || ''; }
  }

  class MockClipboardEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
      this.clipboardData = init.clipboardData || null;
      this.defaultPrevented = false;
    }
    preventDefault() {
      if (this.cancelable) this.defaultPrevented = true;
    }
  }

  const prevClipboardEvent = globalThis.ClipboardEvent;
  const prevDataTransfer = globalThis.DataTransfer;
  const prevEvent = globalThis.Event;
  globalThis.ClipboardEvent = MockClipboardEvent;
  globalThis.DataTransfer = MockDataTransfer;
  if (typeof globalThis.Event !== 'function') {
    globalThis.Event = class MockEvent {
      constructor(type) { this.type = type; }
    };
  }

  const doc = createMockDocument();
  doc.defaultView = {
    ClipboardEvent: MockClipboardEvent,
    DataTransfer: MockDataTransfer,
    Event: globalThis.Event
  };
  const editor = doc.querySelector('[contenteditable="true"]');
  const originalDraft = '优化一下主控模型设置\n插件设置弹窗中需要支持模型过滤和排序';
  const optimizedMarkdown = [
    '作为系统架构师与前端/全栈工程师，请按以下需求实现模型编排与插件设置功能：',
    '',
    '### 核心需求与步骤',
    '1. **主控模型编排配置**',
    '   - 将编排主控模型限定并配置为以下 4 个：`carbon`、`argon`、`neon`、`opus5.5`。',
    '   - 为上述每个主控模型分别提供独立的“思考等级”（Thinking Level）设置项，支持按模型单独配置与保存。',
    '2. **插件设置弹窗（Plugin Settings Modal）交互**',
    '   - **模型过滤（Filter）**：在弹窗内增加模型过滤功能，支持用户按模型名称或指定维度筛选可用模型。',
    '   - **模型排序（Sort）**：提供模型列表的排序功能（如按首字母、使用频率或自定义规则等），方便快速定位。',
    '### 验收标准',
    '- 4 个主控模型定义明确，思考等级参数独立生效且可持久化。',
    '- 插件设置弹窗中过滤与排序逻辑响应流畅，状态重置与多条件交互无异常。'
  ].join('\n');

  let editorBuffer = originalDraft;
  // 模拟 Lexical 内部选区：初始仅聚焦在第一行尾部，selectAll 后需等 selectionchange / 下一 tick 才同步为全选
  let domSelectedAll = false;
  let lexicalSelectedAll = false;
  const insertTextCalls = [];

  Object.defineProperty(editor, 'textContent', {
    configurable: true,
    get() { return editorBuffer; },
    set(v) { editorBuffer = String(v ?? ''); }
  });
  Object.defineProperty(editor, 'innerText', {
    configurable: true,
    get() { return editorBuffer ? `${editorBuffer}\n` : '\n'; }
  });

  doc.addEventListener('selectionchange', () => {
    if (domSelectedAll) lexicalSelectedAll = true;
  });

  editor.addEventListener('paste', (ev) => {
    const pasted = ev?.clipboardData?.getData?.('text/plain') || '';
    if (!pasted) return;
    ev.preventDefault();
    const textToApply = pasted;
    setTimeout(() => {
      editorBuffer = lexicalSelectedAll ? textToApply : `${editorBuffer}${textToApply}`;
      lexicalSelectedAll = false;
      domSelectedAll = false;
    }, 10);
  });

  doc.execCommand = (cmd, _ui, val) => {
    if (cmd === 'selectAll') {
      domSelectedAll = true;
      // 模拟真实 Lexical 延迟同步 RangeSelection（同步立刻 delete 无法清空）
      setTimeout(() => {
        if (domSelectedAll) lexicalSelectedAll = true;
      }, 8);
      return true;
    }
    if (cmd === 'delete') {
      if (lexicalSelectedAll) {
        editorBuffer = '';
        lexicalSelectedAll = false;
        domSelectedAll = false;
        return true;
      }
      // 复现旧选区未同步导致删除失败/仅删部分尾部字符
      editorBuffer = editorBuffer.replace(/优化一下主控模型设置\n?/, '');
      return false;
    }
    if (cmd === 'insertText') {
      const str = String(val ?? '');
      insertTextCalls.push(str);
      if (str.includes('\n')) {
        // 复现原 Bug：多行 insertText 在 Lexical 中丢换行并把首行挤到末尾
        const lines = str.split('\n').filter(Boolean);
        const broken = lines.length > 1 ? `${lines.slice(1).join('')}${lines[0]}` : lines.join('');
        editorBuffer = `${editorBuffer}${broken}`;
      } else {
        editorBuffer = `${editorBuffer}${str}`;
      }
      return true;
    }
    return false;
  };

  const harness = createMockHostHarness({
    document: doc,
    onRpc(method) {
      if (method === 'GetUserStatus') {
        return {
          userStatus: {
            cascadeModelConfigData: {
              clientModelConfigs: [
                { modelId: 'gemini-2.5-flash-low', label: 'Flash Low', modelOrAlias: { model: 'FLASH_LOW' }, quotaInfo: { remainingFraction: 1 } }
              ]
            }
          }
        };
      }
      if (method === 'GetModelResponse') {
        return { response: optimizedMarkdown };
      }
      return { ok: true };
    }
  });

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    let composerApi = null;
    await harness.rendererHost.mountPlugin('test.lexical.multiline', {
      mount(ctx) { composerApi = ctx.services.get('composer'); }
    });

    const optRes = await composerApi.optimizePrompt();
    assert.equal(optRes.ok, true);
    assert.equal(editorBuffer.includes('插件设置弹窗中需要支持模型过滤和排序'), false, '不应残留旧草稿');
    assert.equal(editorBuffer, optimizedMarkdown, '优化后多行 Markdown 顺序与换行必须完整保留');
    assert.equal(editorBuffer.startsWith('作为系统架构师与前端/全栈工程师，请按以下需求实现模型编排与插件设置功能：'), true);
    assert.equal(editorBuffer.endsWith('- 插件设置弹窗中过滤与排序逻辑响应流畅，状态重置与多条件交互无异常。'), true);
    assert.equal(insertTextCalls.some((s) => s.includes('\n')), false, '绝不应向 execCommand(insertText) 传入含换行字符串');

    await composerApi.undoPromptOptimization();
    assert.equal(editorBuffer, originalDraft, '撤回后应完整恢复多行原始草稿');
    assert.equal(insertTextCalls.some((s) => s.includes('\n')), false);

    await harness.rendererHost.disposePlugin('test.lexical.multiline');
    await harness.unloadPlugin('agy-daddy.composer');
    harness.assertCleanDispose('agy-daddy.composer');
  } finally {
    if (prevClipboardEvent === undefined) delete globalThis.ClipboardEvent;
    else globalThis.ClipboardEvent = prevClipboardEvent;
    if (prevDataTransfer === undefined) delete globalThis.DataTransfer;
    else globalThis.DataTransfer = prevDataTransfer;
    if (prevEvent === undefined) delete globalThis.Event;
    else globalThis.Event = prevEvent;
    await harness.cleanup();
  }
});

test('回归：无 paste 处理器时多行优化结果走逐行单行插入 + 软换行回退且顺序完整', async () => {
  const { createMockDocument } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));

  class MockDataTransfer {
    constructor() { this._map = new Map(); }
    setData(type, val) { this._map.set(String(type), String(val ?? '')); }
    getData(type) { return this._map.get(String(type)) || ''; }
  }

  class MockClipboardEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
      this.clipboardData = init.clipboardData || null;
      this.defaultPrevented = false;
    }
    preventDefault() {}
  }

  const prevClipboardEvent = globalThis.ClipboardEvent;
  const prevDataTransfer = globalThis.DataTransfer;
  globalThis.ClipboardEvent = MockClipboardEvent;
  globalThis.DataTransfer = MockDataTransfer;

  const doc = createMockDocument();
  doc.defaultView = {
    ClipboardEvent: MockClipboardEvent,
    DataTransfer: MockDataTransfer,
    Event: globalThis.Event
  };
  const editor = doc.querySelector('[contenteditable="true"]');
  const originalDraft = '第一行旧草稿\n第二行旧草稿';
  const optimizedMarkdown = [
    '请按以下需求实现：',
    '',
    '1. 第一步配置模型',
    '2. 第二步过滤排序'
  ].join('\n');

  let editorBuffer = originalDraft;
  let lexicalSelectedAll = false;
  const insertTextCalls = [];
  let lineBreakCount = 0;

  Object.defineProperty(editor, 'textContent', {
    configurable: true,
    get() { return editorBuffer; },
    set(v) { editorBuffer = String(v ?? ''); }
  });
  Object.defineProperty(editor, 'innerText', {
    configurable: true,
    get() { return editorBuffer ? `${editorBuffer}\n` : '\n'; }
  });

  // 故意不调用 ev.preventDefault()，模拟 paste 未被宿主接管的场景
  editor.addEventListener('paste', () => {});

  doc.execCommand = (cmd, _ui, val) => {
    if (cmd === 'selectAll') {
      setTimeout(() => { lexicalSelectedAll = true; }, 8);
      return true;
    }
    if (cmd === 'delete') {
      if (lexicalSelectedAll) {
        editorBuffer = '';
        lexicalSelectedAll = false;
        return true;
      }
      return false;
    }
    if (cmd === 'insertText') {
      const str = String(val ?? '');
      insertTextCalls.push(str);
      assert.equal(str.includes('\n'), false, '回退路径也不得传入含换行字符串');
      editorBuffer = `${editorBuffer}${str}`;
      return true;
    }
    if (cmd === 'insertLineBreak') {
      lineBreakCount += 1;
      editorBuffer = `${editorBuffer}\n`;
      return true;
    }
    return false;
  };

  const harness = createMockHostHarness({
    document: doc,
    onRpc(method) {
      if (method === 'GetUserStatus') {
        return {
          userStatus: {
            cascadeModelConfigData: {
              clientModelConfigs: [
                { modelId: 'gemini-2.5-flash-low', label: 'Flash Low', modelOrAlias: { model: 'FLASH_LOW' }, quotaInfo: { remainingFraction: 1 } }
              ]
            }
          }
        };
      }
      if (method === 'GetModelResponse') {
        return { response: optimizedMarkdown };
      }
      return { ok: true };
    }
  });

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    let composerApi = null;
    await harness.rendererHost.mountPlugin('test.lexical.fallback', {
      mount(ctx) { composerApi = ctx.services.get('composer'); }
    });

    const optRes = await composerApi.optimizePrompt();
    assert.equal(optRes.ok, true);
    assert.equal(editorBuffer, optimizedMarkdown);
    assert.equal(lineBreakCount, 3);
    assert.deepEqual(insertTextCalls, [
      '请按以下需求实现：',
      '1. 第一步配置模型',
      '2. 第二步过滤排序'
    ]);

    await harness.rendererHost.disposePlugin('test.lexical.fallback');
    await harness.unloadPlugin('agy-daddy.composer');
    harness.assertCleanDispose('agy-daddy.composer');
  } finally {
    if (prevClipboardEvent === undefined) delete globalThis.ClipboardEvent;
    else globalThis.ClipboardEvent = prevClipboardEvent;
    if (prevDataTransfer === undefined) delete globalThis.DataTransfer;
    else globalThis.DataTransfer = prevDataTransfer;
    await harness.cleanup();
  }
});

test('回归：提示词优化失败时气泡不被感知提示遮挡、按钮旁内联报错、重渲染保留、支持关闭快捷栏与纯快捷键浮动提示', async () => {
  let failKind = 'http429';
  const harness = createMockHostHarness({
    onRpc(method) {
      if (method === 'GetUserStatus') {
        return {
          userStatus: {
            cascadeModelConfigData: {
              clientModelConfigs: [
                { modelId: 'gemini-2.5-flash-low', label: 'Flash Low', modelOrAlias: { model: 'FLASH_LOW' }, quotaInfo: { remainingFraction: 1 } }
              ]
            }
          }
        };
      }
      if (method === 'GetModelResponse') {
        if (failKind === 'timeout') {
          throw new Error('ROUTE_TIMEOUT');
        }
        throw new Error('HTTP 429 rate limited');
      }
      return { ok: true };
    }
  });

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    let composerApi = null;
    let emitContext = null;
    await harness.rendererHost.mountPlugin('test.opt.error.feedback', {
      mount(ctx) {
        composerApi = ctx.services.get('composer');
        emitContext = (snap) => ctx.state.set('state:context.snapshot@1', snap);
      }
    });

    const doc = harness.mockDoc;
    const editor = doc.querySelector('[contenteditable="true"]');

    // 1. 验证样式 z-index 层级与独立双行 DOM 顺序：#agy-next-step-ghost 独立位于 #agy-quick-capsule-bar 上方一行，#agy-qcap-toast 留在快捷栏内不受遮挡
    const styleEl = doc.head.querySelector('[data-agy-style="agy-daddy.composer"]');
    assert.ok(styleEl);
    assert.match(styleEl.textContent, /#agy-qcap-toast\s*\{[\s\S]*?z-index:\s*6;/);
    assert.match(styleEl.textContent, /#agy-prompt-opt-status\[data-tone="error"\]/);
    assert.match(styleEl.textContent, /#agy-composer-float-toast\[data-tone="error"\]/);

    const quickBar = doc.getElementById('agy-quick-capsule-bar');
    const ghostRow = doc.getElementById('agy-next-step-ghost');
    const quickChildren = Array.from(quickBar.children).map((el) => el.id);
    assert.ok(ghostRow);
    assert.equal(quickChildren.indexOf('agy-next-step-ghost'), -1, '感知提示应与快捷输入分行，不再位于快捷栏内部');
    assert.ok(quickChildren.indexOf('agy-qcap-toast') >= 0, 'toast 应保留在快捷栏内');
    const hostChildren = Array.from(quickBar.parentElement.children);
    assert.equal(hostChildren.indexOf(ghostRow), hostChildren.indexOf(quickBar) - 1, '感知提示行必须紧邻快捷栏上方');

    // 2. 优化失败：仅在按钮旁 #agy-prompt-opt-status 显示报错，#agy-qcap-toast 保持隐藏避免重复显示，按钮标记 data-error="true"
    editor.textContent = '帮我优化这段提示词';
    doc.dispatchEvent({ type: 'input', target: editor });
    doc.getElementById('agy-prompt-opt-btn').click();
    const optBtn = doc.getElementById('agy-prompt-opt-btn');
    const optStatus = doc.getElementById('agy-prompt-opt-status');
    const qcapToast = doc.getElementById('agy-qcap-toast');
    await waitUntil(() => optBtn.getAttribute('data-error') === 'true' && optStatus.hidden === false);
    assert.equal(optBtn.getAttribute('data-error'), 'true');
    assert.equal(optStatus.hidden, false);
    assert.equal(optStatus.getAttribute('data-tone'), 'error');
    assert.match(optStatus.textContent, /优化失败：HTTP 429/);
    assert.match(optStatus.getAttribute('title') || '', /Flash Low: HTTP 429/);
    assert.equal(qcapToast.hidden, true, '按钮旁已显示报错时，快捷栏不应重复显示');
    assert.equal(doc.getElementById('agy-composer-float-toast'), null);

    // 3. 快捷栏触发重渲染后，进行中的错误提示仍仅在按钮旁保留、快捷栏仍不重复显示
    emitContext({ used: 250000, max: 1000000 });
    await new Promise((r) => setTimeout(r, 20));
    const qcapToastAfterRerender = doc.getElementById('agy-qcap-toast');
    assert.equal(optStatus.hidden, false);
    assert.equal(optStatus.getAttribute('data-tone'), 'error');
    assert.match(optStatus.textContent, /429/);
    assert.equal(qcapToastAfterRerender.hidden, true);

    // 点击按钮旁状态胶囊可一键关闭报错状态
    optStatus.click();
    assert.equal(optStatus.hidden, true);
    assert.equal(qcapToastAfterRerender.hidden, true);
    assert.equal(optBtn.getAttribute('data-error'), null);

    // 4. 关闭快捷栏（showQuickBar: false）时，失败仍通过 #agy-prompt-opt-status 可见
    await composerApi.updateSettings({ showQuickBar: false });
    assert.equal(doc.getElementById('agy-quick-capsule-bar'), null);
    doc.getElementById('agy-prompt-opt-btn').click();
    await waitUntil(() => optStatus.hidden === false && optStatus.getAttribute('data-tone') === 'error');
    assert.equal(optStatus.hidden, false);
    assert.equal(optStatus.getAttribute('data-tone'), 'error');
    assert.match(optStatus.textContent, /429/);

    // 4.5 保留快捷栏但隐藏优化按钮（showQuickBar: true, showPromptOptimizer: false）时，错误仅在 #agy-qcap-toast 显示
    await composerApi.updateSettings({ showQuickBar: true, showPromptOptimizer: false });
    assert.equal(doc.getElementById('agy-prompt-opt-wrap'), null);
    doc.dispatchEvent({
      type: 'keydown',
      key: 'O',
      code: 'KeyO',
      altKey: true,
      shiftKey: true,
      target: editor,
      preventDefault() {},
      stopPropagation() {}
    });
    await waitUntil(() => {
      const t = doc.getElementById('agy-qcap-toast');
      return Boolean(t && t.hidden === false && t.getAttribute('data-tone') === 'error');
    });
    const quickOnlyToast = doc.getElementById('agy-qcap-toast');
    assert.equal(quickOnlyToast.hidden, false);
    assert.equal(quickOnlyToast.getAttribute('data-tone'), 'error');
    assert.match(quickOnlyToast.textContent, /429/);
    assert.equal(doc.getElementById('agy-composer-float-toast'), null);

    // 5. 同时关闭快捷栏与优化按钮（纯快捷键模式）且发生超时：兜底渲染 #agy-composer-float-toast 中文超时提示
    await composerApi.updateSettings({ showQuickBar: false, showPromptOptimizer: false });
    assert.equal(doc.getElementById('agy-prompt-opt-wrap'), null);
    failKind = 'timeout';
    doc.dispatchEvent({
      type: 'keydown',
      key: 'O',
      code: 'KeyO',
      altKey: true,
      shiftKey: true,
      target: editor,
      preventDefault() {},
      stopPropagation() {}
    });
    await waitUntil(() => {
      const t = doc.getElementById('agy-composer-float-toast');
      return Boolean(t && t.hidden === false && /提示词优化超时/.test(t.textContent));
    });

    const floatToast = doc.getElementById('agy-composer-float-toast');
    assert.ok(floatToast, '纯快捷键模式失败应渲染 #agy-composer-float-toast');
    assert.equal(floatToast.hidden, false);
    assert.equal(floatToast.getAttribute('data-tone'), 'error');
    assert.match(floatToast.textContent, /提示词优化超时/);

    await harness.rendererHost.disposePlugin('test.opt.error.feedback');
    await harness.unloadPlugin('agy-daddy.composer');
    assert.equal(doc.getElementById('agy-composer-float-toast'), null);
    assert.equal(doc.getElementById('agy-prompt-opt-status'), null);
    harness.assertCleanDispose('agy-daddy.composer');
  } finally {
    await harness.cleanup();
  }
});

test('回归：区分后端 RPC ECONNREFUSED、真桥接传输失败与桥接鉴权失败的错误归因', async () => {
  const { mount, dispose } = require('../src/renderer');
  const { createMockDocument } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));

  const makeMockCtx = (bridgeImpl) => {
    const doc = createMockDocument();
    const rootEl = doc.createElement('div');
    rootEl.className = 'surface-composer';
    const editor = doc.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    editor.textContent = '帮我排查接口报错';
    const sendBtn = doc.createElement('button');
    sendBtn.setAttribute('data-testid', 'input-send-button');
    rootEl.appendChild(editor);
    rootEl.appendChild(sendBtn);
    doc.body.appendChild(rootEl);

    const ctx = {
      anchors: {
        query(name) {
          if (name === 'composer.root') return rootEl;
          if (name === 'composer.editor') return editor;
          if (name === 'composer.sendButton') return sendBtn;
          return null;
        },
        queryAll() { return []; },
        observe() { return () => {}; }
      },
      styles: { inject() { return () => {}; } },
      surfaces: { provide() { return () => {}; } },
      events: { emit() {}, on() { return () => {}; } },
      state: { subscribe() { return () => {}; } },
      services: { provide() { return () => {}; } },
      settings: { get() { return {}; }, onChange() { return () => {}; } },
      hostDom: { getSessionId() { return ''; }, isAssistantBusy() { return false; } },
      bridge: bridgeImpl
    };
    return { doc, ctx };
  };

  // 1. 后端 RPC 返回 ECONNREFUSED -> 不应误报“底座桥接服务不可用”
  {
    const { doc, ctx } = makeMockCtx({
      async post(subPath) {
        if (subPath === '/optimize-prompt') {
          return { ok: false, error: 'connect ECONNREFUSED 127.0.0.1:50001' };
        }
        return {};
      }
    });
    await mount(ctx, { document: doc });
    doc.getElementById('agy-prompt-opt-btn').click();
    await new Promise((r) => setTimeout(r, 30));
    const statusText = doc.getElementById('agy-prompt-opt-status').textContent;
    assert.match(statusText, /无法连接 Antigravity 服务/);
    assert.doesNotMatch(statusText, /后台服务未连接/);
    assert.equal(doc.getElementById('agy-qcap-toast').hidden, true);
    dispose();
  }

  // 2. 桥接抛 Failed to fetch -> 仍提示“底座桥接服务不可用”
  {
    const { doc, ctx } = makeMockCtx({
      async post(subPath) {
        if (subPath === '/optimize-prompt') {
          throw new TypeError('Failed to fetch');
        }
        return {};
      }
    });
    await mount(ctx, { document: doc });
    doc.getElementById('agy-prompt-opt-btn').click();
    await new Promise((r) => setTimeout(r, 30));
    assert.match(doc.getElementById('agy-prompt-opt-status').textContent, /后台服务未连接/);
    assert.equal(doc.getElementById('agy-qcap-toast').hidden, true);
    dispose();
  }

  // 3. 桥接返回 Forbidden token -> 提示鉴权已过期
  {
    const { doc, ctx } = makeMockCtx({
      async post(subPath) {
        if (subPath === '/optimize-prompt') {
          return { ok: false, error: 'Forbidden token for plugin agy-daddy.composer' };
        }
        return {};
      }
    });
    await mount(ctx, { document: doc });
    doc.getElementById('agy-prompt-opt-btn').click();
    await new Promise((r) => setTimeout(r, 30));
    assert.match(doc.getElementById('agy-prompt-opt-status').textContent, /后台连接已过期/);
    assert.equal(doc.getElementById('agy-qcap-toast').hidden, true);
    dispose();
  }
});

test('跨插件状态广播与桌面端感知提示/Toast 互斥让位：state:composer.settings@1 全生命周期同步与 data-toast-visible', async () => {
  const harness = createMockHostHarness();
  const stateUpdates = [];
  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    harness.bus.subscribeState('test', 'state:composer.settings@1', (val) => stateUpdates.push(val));

    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    // activate() 即发布 state:composer.settings@1
    assert.ok(stateUpdates.length >= 1);
    const initialState = stateUpdates[stateUpdates.length - 1];
    assert.equal(initialState.available, true);
    assert.equal(initialState.settings.ghostSuggest, true);
    assert.ok(Array.isArray(initialState.builtins));
    assert.ok(Array.isArray(initialState.custom));

    const composerSvc = harness.bus.getServiceProxy('composer-node');

    // saveSettings() 发布更新
    await composerSvc.saveSettings({ ghostSuggest: false });
    const afterSave = stateUpdates[stateUpdates.length - 1];
    assert.equal(afterSave.available, true);
    assert.equal(afterSave.settings.ghostSuggest, false);

    // host.settings.onChange 发布更新
    await harness.updatePluginSettings('agy-daddy.composer', { ghostSuggest: true });
    await new Promise((r) => setTimeout(r, 20));
    const afterOnChange = stateUpdates[stateUpdates.length - 1];
    assert.equal(afterOnChange.available, true);
    assert.equal(afterOnChange.settings.ghostSuggest, true);

    // addCustomPrompt() & removeCustomPrompt() 发布更新
    await composerSvc.addCustomPrompt({ id: 'sync_test_1', label: '同步测试', text: '同步测试内容' });
    const afterAdd = stateUpdates[stateUpdates.length - 1];
    assert.equal(afterAdd.available, true);
    assert.equal(afterAdd.custom.some((c) => c.id === 'sync_test_1'), true);

    await composerSvc.removeCustomPrompt('sync_test_1');
    const afterRemove = stateUpdates[stateUpdates.length - 1];
    assert.equal(afterRemove.available, true);
    assert.equal(afterRemove.custom.some((c) => c.id === 'sync_test_1'), false);

    // 校验独立行轻量样式、防溢出省略规则、无横向滚动条与 data-toast-visible 状态切换
    const doc = harness.mockDoc;
    const styleEl = doc.head.querySelector('[data-agy-style="agy-daddy.composer"]');
    assert.match(styleEl.textContent, /#agy-quick-capsule-bar\s*\{[^}]*?overflow:\s*visible;/);
    assert.doesNotMatch(styleEl.textContent, /#agy-quick-capsule-bar\s*\{[^}]*?overflow-x:\s*auto/);
    assert.match(styleEl.textContent, /#agy-next-step-ghost\s*\{[\s\S]*?display:\s*flex;[\s\S]*?width:\s*100%;[\s\S]*?margin:\s*0 0 3px 0;/);
    assert.match(styleEl.textContent, /\.agy-ns-accept\s*\{[\s\S]*?min-width:\s*0;[\s\S]*?overflow:\s*hidden;/);
    assert.match(styleEl.textContent, /\.agy-ns-text\s*\{[\s\S]*?min-width:\s*0;[\s\S]*?overflow:\s*hidden;[\s\S]*?text-overflow:\s*ellipsis;/);
    assert.match(styleEl.textContent, /#agy-qcap-toast\s*\{[\s\S]*?margin-left:\s*auto;/);

    const quickBar = doc.getElementById('agy-quick-capsule-bar');
    assert.equal(quickBar.getAttribute('data-toast-visible'), 'false');

    // 触发 quick 提示 Toast（如 /compact 快捷指令反馈）-> data-toast-visible 变为 true，关闭后回落 false
    const slashOpt = doc.createElement('div');
    slashOpt.setAttribute('role', 'option');
    slashOpt.setAttribute('data-command', '/compact');
    slashOpt.textContent = '/compact';
    doc.body.appendChild(slashOpt);
    const compactBtn = doc.getElementById('agy-qcap-compact');
    assert.ok(compactBtn);
    compactBtn.click();
    assert.equal(quickBar.getAttribute('data-toast-visible'), 'true');
    const qcapToast = doc.getElementById('agy-qcap-toast');
    assert.equal(qcapToast.hidden, false);
    qcapToast.click();
    assert.equal(quickBar.getAttribute('data-toast-visible'), 'false');
    assert.equal(qcapToast.hidden, true);

    // deactivate() 发布 available: false
    await harness.unloadPlugin('agy-daddy.composer');
    const finalState = stateUpdates[stateUpdates.length - 1];
    assert.equal(finalState.available, false);
    assert.equal(typeof finalState.updatedAt, 'number');
    harness.assertCleanDispose('agy-daddy.composer');
  } finally {
    await harness.cleanup();
  }
});

test('回归：输入框增强在新会话未发起消息时不读取/展示历史缓存的上下文占用，首条消息后准确同步', async () => {
  const { mount, dispose } = require('../src/renderer');
  const { createMockDocument } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));

  const doc = createMockDocument();
  const msgList = doc.createElement('div');
  msgList.setAttribute('data-testid', 'turn-cards-container');
  doc.body.appendChild(msgList);

  let currentSessionId = 'sess-old-1111';
  let stateHandler = null;
  let currentSettings = {
    showQuickBar: true,
    contextAwareQuickItems: false,
    quickItems: ['compact', 'plan']
  };

  const ctx = {
    anchors: {
      query(name) {
        if (name === 'composer.root') return doc.querySelector('.surface-composer');
        if (name === 'composer.editor') return doc.querySelector('[contenteditable="true"]');
        if (name === 'composer.sendButton') return doc.querySelector('[data-testid="input-send-button"]');
        if (name === 'chat.messageList') return msgList;
        return null;
      },
      queryAll() { return []; },
      observe() { return () => {}; }
    },
    styles: { inject() { return () => {}; } },
    surfaces: { provide() { return () => {}; } },
    events: { emit() {}, on() { return () => {}; } },
    state: {
      subscribe(key, fn) {
        if (key === 'state:context.snapshot@1') stateHandler = fn;
        return () => { stateHandler = null; };
      }
    },
    services: {
      provide(name, api) {
        if (name === 'composer') ctx._composerApi = api;
        return () => {};
      }
    },
    settings: { get() { return currentSettings; }, onChange() { return () => {}; } },
    hostDom: { getSessionId() { return currentSessionId; }, isAssistantBusy() { return false; } },
    bridge: { async post() { return {}; } }
  };

  // 旧会话先产生 330K 上下文缓存
  const oldUserEl = doc.createElement('div');
  oldUserEl.setAttribute('data-testid', 'user-message');
  oldUserEl.textContent = '旧会话消息';
  msgList.appendChild(oldUserEl);

  await mount(ctx, { document: doc });
  stateHandler({
    hasSession: true,
    cascadeId: 'sess-old-1111',
    used: 330000,
    percent: 33,
    cacheCliffRisk: 'critical',
    cacheDropDetected: true
  });

  const oldCompactBtn = doc.getElementById('agy-qcap-compact');
  assert.ok(oldCompactBtn);
  assert.match(oldCompactBtn.getAttribute('title') || '', /当前上下文: 330K/);
  assert.equal(oldCompactBtn.getAttribute('data-risk'), 'danger');

  // 1. 切换到全新会话（未发起任何消息），即使 state 仍残留旧会话快照或重新推送旧快照，也不得展示 330K
  currentSessionId = 'sess-new-2222';
  msgList.textContent = '';
  await ctx._composerApi.refreshQuickBar();

  const newCompactBtn = doc.getElementById('agy-qcap-compact');
  assert.ok(newCompactBtn);
  assert.doesNotMatch(newCompactBtn.getAttribute('title') || '', /当前上下文:/);
  assert.equal(newCompactBtn.getAttribute('data-risk'), null);

  // 即使收到来自旧会话的滞后快照推送，也不会污染新会话
  stateHandler({
    hasSession: true,
    cascadeId: 'sess-old-1111',
    used: 330000,
    cacheCliffRisk: 'critical'
  });
  assert.doesNotMatch(doc.getElementById('agy-qcap-compact').getAttribute('title') || '', /当前上下文:/);
  assert.equal(doc.getElementById('agy-qcap-compact').getAttribute('data-risk'), null);

  // 2. 开启上下文感知时，空会话（含历史残留 330K 缓存）仍正确识别为 isNewChat 并隐藏 /compact
  await ctx._composerApi.updateSettings({ contextAwareQuickItems: true });
  stateHandler({
    hasSession: true,
    cascadeId: 'sess-new-2222',
    used: 330000,
    cacheCliffRisk: 'critical'
  });
  assert.equal(doc.getElementById('agy-qcap-compact'), null);
  assert.ok(doc.getElementById('agy-qcap-grill-me'));

  // 3. 新会话发起首条消息并同步真实快照 -> 准确展示新会话真实占用 (12K)
  const newUserEl = doc.createElement('div');
  newUserEl.setAttribute('data-testid', 'user-message');
  newUserEl.textContent = '新会话首条消息';
  msgList.appendChild(newUserEl);
  await ctx._composerApi.updateSettings({ contextAwareQuickItems: false });
  stateHandler({
    hasSession: true,
    cascadeId: 'sess-new-2222',
    used: 12000,
    percent: 1.2,
    cacheCliffRisk: 'none',
    cacheDropDetected: false
  });
  const syncedCompactBtn = doc.getElementById('agy-qcap-compact');
  assert.ok(syncedCompactBtn);
  assert.match(syncedCompactBtn.getAttribute('title') || '', /当前上下文: 12K/);
  assert.equal(syncedCompactBtn.getAttribute('data-risk'), null);

  dispose();
});

test('回归：zh-cn 原文标记协同、SVG/无空格边界匹配、缺失菜单禁止误发、命名空间与命令接线', async () => {
  const { createMockDocument } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
  const {
    splitSlashDraft,
    parseQuickItemEntry,
    formatQuickItemDisplayLabel
  } = require('../src/quick-prompts');

  // 1. 命名空间斜杠命令解析与条目覆写规整
  assert.deepEqual(parseSlashCommandText('/plugin:review 请检查安全'), {
    slash: 'plugin:review',
    commandText: '/plugin:review',
    restText: '请检查安全'
  });
  assert.deepEqual(splitSlashDraft('/ns.cmd body'), {
    slashPrefix: '/ns.cmd',
    draftBody: 'body',
    isSlashOnly: false
  });
  assert.equal(formatQuickItemDisplayLabel('/plugin:review 检查'), '检查');

  const compactManual = parseQuickItemEntry({ id: 'compact', label: '手动压缩', autoSend: false });
  assert.equal(compactManual.autoSend, false);
  const planPlain = parseQuickItemEntry({ id: 'plan', label: '纯文本计划', text: '先制定计划再修改代码' });
  assert.equal(planPlain.slash, '');
  const customCleared = parseQuickItemEntry({ id: 'c1', label: '普通项', text: '普通文本', slash: 'oldcmd' });
  assert.equal(customCleared.slash, '');

  // 2. 真实 execCommand 下：zh-cn 翻译菜单、SVG 子元素、无空格拼接、隐藏/弹窗隔离、失败防误发与 composer.compact 命令接线
  const doc = createMockDocument();
  const editor = doc.querySelector('[contenteditable="true"]');
  const sendBtn = doc.querySelector('[data-testid="input-send-button"]');

  let editorBuffer = '';
  const sentActions = [];
  const menuClicks = [];
  let listboxEl = null;

  Object.defineProperty(editor, 'textContent', {
    configurable: true,
    get() { return editorBuffer; },
    set(v) { editorBuffer = String(v ?? ''); }
  });
  Object.defineProperty(editor, 'innerText', {
    configurable: true,
    get() { return editorBuffer ? `${editorBuffer}\n` : '\n'; }
  });

  sendBtn.addEventListener('click', () => {
    sentActions.push(editorBuffer);
    editorBuffer = '';
  });

  function clearMenu() {
    if (listboxEl) {
      listboxEl.remove();
      listboxEl = null;
    }
  }

  function showMenuFor(cmdText) {
    clearMenu();
    if (cmdText === '/ghostmissing') return;
    listboxEl = createMockElement('div', doc);
    listboxEl.setAttribute('role', 'listbox');

    if (cmdText === '/compact') {
      // 干扰项：隐藏项与设置挂载区项不得被命中
      const hiddenOpt = createMockElement('div', doc);
      hiddenOpt.setAttribute('role', 'option');
      hiddenOpt.style.setProperty('display', 'none');
      hiddenOpt.textContent = 'compact';
      hiddenOpt.addEventListener('click', () => { menuClicks.push('hidden-compact'); });
      listboxEl.appendChild(hiddenOpt);

      const settingsHost = createMockElement('div', doc);
      settingsHost.id = 'agy-native-settings-mount';
      const settingsOpt = createMockElement('div', doc);
      settingsOpt.setAttribute('role', 'option');
      settingsOpt.textContent = 'compact';
      settingsOpt.addEventListener('click', () => { menuClicks.push('settings-compact'); });
      settingsHost.appendChild(settingsOpt);
      listboxEl.appendChild(settingsHost);

      // zh-cn 翻译后的真实选项：文本为中文，原文留在 data-agy-orig-text
      const realOpt = createMockElement('div', doc);
      realOpt.setAttribute('role', 'option');
      const cmdSpan = createMockElement('span', doc);
      cmdSpan.textContent = '压缩上下文';
      cmdSpan.setAttribute('data-agy-orig-text', 'compact');
      realOpt.appendChild(cmdSpan);
      realOpt.addEventListener('click', () => {
        menuClicks.push('real-compact');
        editorBuffer = '[pill:compact]';
        clearMenu();
      });
      listboxEl.appendChild(realOpt);
    } else if (cmdText === '/plan') {
      // 干扰项 planner 在前，不能误命中；真实选项文本为中文 + data-agy-orig-text="plan"
      const plannerOpt = createMockElement('div', doc);
      plannerOpt.setAttribute('role', 'option');
      plannerOpt.textContent = 'planner 规划器';
      plannerOpt.addEventListener('click', () => { menuClicks.push('planner'); });
      listboxEl.appendChild(plannerOpt);

      const planOpt = createMockElement('div', doc);
      planOpt.setAttribute('role', 'option');
      const planSpan = createMockElement('span', doc);
      planSpan.textContent = '规划';
      planSpan.setAttribute('data-agy-orig-text', 'plan');
      planOpt.appendChild(planSpan);
      planOpt.addEventListener('click', () => {
        menuClicks.push('real-plan');
        editorBuffer = '[pill:plan]';
        clearMenu();
      });
      listboxEl.appendChild(planOpt);
    } else if (cmdText === '/swarm') {
      // 带 <svg> 子节点的命令元素
      const swarmOpt = createMockElement('div', doc);
      swarmOpt.setAttribute('role', 'option');
      const cmdWrap = createMockElement('span', doc);
      const svgEl = createMockElement('svg', doc);
      cmdWrap.appendChild(svgEl);
      // 模拟真实 DOM 里 SVG + 文本节点组合
      cmdWrap.childNodes = [svgEl, { nodeType: 3, nodeValue: 'swarm' }];
      swarmOpt.appendChild(cmdWrap);
      swarmOpt.addEventListener('click', () => {
        menuClicks.push('svg-swarm');
        editorBuffer = '[pill:swarm]';
        clearMenu();
      });
      listboxEl.appendChild(swarmOpt);
    } else if (cmdText === '/review') {
      // 无空格拼接（如 "reviewReview changes"）：驼峰边界应命中
      const revOpt = createMockElement('div', doc);
      revOpt.setAttribute('role', 'option');
      revOpt.textContent = 'reviewReview changes';
      revOpt.addEventListener('click', () => {
        menuClicks.push('unspaced-review');
        editorBuffer = '[pill:review]';
        clearMenu();
      });
      listboxEl.appendChild(revOpt);
    }
    doc.body.appendChild(listboxEl);
  }

  doc.execCommand = (cmd, _ui, val) => {
    if (cmd === 'selectAll') return true;
    if (cmd === 'delete') {
      editorBuffer = '';
      clearMenu();
      return true;
    }
    if (cmd === 'insertText') {
      editorBuffer = `${editorBuffer}${String(val ?? '')}`;
      if (/^\/[a-z0-9_.:-]+$/i.test(editorBuffer)) {
        const captured = editorBuffer;
        setTimeout(() => {
          if (editorBuffer === captured) showMenuFor(captured);
        }, 20);
      } else {
        clearMenu();
      }
      return true;
    }
    return false;
  };

  const harness = createMockHostHarness({
    document: doc,
    onRpc(method) {
      if (method === 'GetUserStatus') {
        return {
          userStatus: {
            cascadeModelConfigData: {
              clientModelConfigs: [
                { modelId: 'gemini-2.5-flash-low', label: 'Flash Low', modelOrAlias: { model: 'FLASH_LOW' }, quotaInfo: { remainingFraction: 1 } }
              ]
            }
          }
        };
      }
      if (method === 'GetModelResponse') {
        return { response: '/plan 优化后步骤：先检查边界再修复' };
      }
      return { ok: true };
    }
  });

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    let composerApi = null;
    let testCtx = null;
    await harness.rendererHost.mountPlugin('test.slash.fixes', {
      mount(ctx) {
        composerApi = ctx.services.get('composer');
        testCtx = ctx;
      }
    });

    await composerApi.updateSettings({
      contextAwareQuickItems: false,
      quickItems: [
        'compact',
        'plan',
        'swarm',
        JSON.stringify({ id: 'rev_unspaced', label: '无空格审查', text: '/review 检查边界' }),
        JSON.stringify({ id: 'compact_no_send', label: '只填压缩', text: '/compact', autoSend: false }),
        JSON.stringify({ id: 'missing_auto', label: '缺失命令', text: '/ghostmissing', autoSend: true })
      ]
    });

    const waitUntil = async (pred, timeoutMs = 1000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (pred()) return true;
        await new Promise((r) => setTimeout(r, 15));
      }
      return Boolean(pred());
    };

    // A. zh-cn 翻译菜单下 /compact 命中 data-agy-orig-text，不误点隐藏项/设置项，且 autoSend=true 发送 1 次
    doc.getElementById('agy-qcap-compact').click();
    await waitUntil(() => menuClicks.length >= 1 && sentActions.length >= 1);
    assert.deepEqual(menuClicks, ['real-compact']);
    assert.deepEqual(sentActions, ['[pill:compact]']);

    // B. 显式 autoSend=false 的 compact 不应自动发送
    sentActions.length = 0;
    menuClicks.length = 0;
    doc.getElementById('agy-qcap-compact_no_send').click();
    await waitUntil(() => menuClicks.length >= 1 && editorBuffer === '[pill:compact]');
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(menuClicks, ['real-compact']);
    assert.deepEqual(sentActions, []);
    assert.equal(editorBuffer, '[pill:compact]');

    // C. 带 <svg> 子节点的 /swarm 精确命中
    menuClicks.length = 0;
    doc.getElementById('agy-qcap-swarm').click();
    await waitUntil(() => menuClicks.length >= 1);
    assert.deepEqual(menuClicks, ['svg-swarm']);

    // D. 无空格拼接 "reviewReview changes" 命中且带参数回填
    menuClicks.length = 0;
    doc.getElementById('agy-qcap-rev_unspaced').click();
    await waitUntil(() => menuClicks.length >= 1 && editorBuffer === '[pill:review] 检查边界');
    assert.deepEqual(menuClicks, ['unspaced-review']);
    assert.equal(editorBuffer, '[pill:review] 检查边界');

    // E. 原生菜单缺失时 autoSend=true 绝不误发纯文本，并弹出 error toast
    sentActions.length = 0;
    doc.getElementById('agy-qcap-missing_auto').click();
    await waitUntil(() => doc.getElementById('agy-qcap-toast')?.getAttribute('data-tone') === 'error', 3000);
    assert.deepEqual(sentActions, []);
    assert.equal(editorBuffer, '/ghostmissing');
    const toast = doc.getElementById('agy-qcap-toast');
    assert.equal(toast.getAttribute('data-tone'), 'error');
    assert.match(toast.textContent, /\/ghostmissing/);

    // F. composer:command@1 渲染端事件接线：直接触发 /compact 并激活原生菜单与发送
    sentActions.length = 0;
    menuClicks.length = 0;
    const cmdRes = await harness.executeCommand('composer.compact');
    assert.equal(cmdRes.ok, true);
    testCtx.events.emit('composer:command@1', { command: 'compact', text: '/compact' });
    await waitUntil(() => menuClicks.length >= 1 && sentActions.length >= 1);
    assert.deepEqual(menuClicks, ['real-compact']);
    assert.deepEqual(sentActions, ['[pill:compact]']);

    // G. 提示词优化器回填斜杠命令时重新触发原生斜杠转换
    menuClicks.length = 0;
    editorBuffer = '/plan 修登录';
    doc.dispatchEvent({ type: 'input', target: editor });
    const optRes = await composerApi.optimizePrompt();
    assert.equal(optRes.ok, true);
    assert.deepEqual(menuClicks, ['real-plan']);
    assert.equal(editorBuffer, '[pill:plan] 优化后步骤：先检查边界再修复');

    await harness.rendererHost.disposePlugin('test.slash.fixes');
    await harness.unloadPlugin('agy-daddy.composer');
    harness.assertCleanDispose('agy-daddy.composer');
  } finally {
    await harness.cleanup();
  }
});

test('回归：幽灵提示快捷键焦点与装饰节点守卫 + 高危命令扩展规则与事件去重', async () => {
  assert.equal(shouldBlockAutoAccept('/bin/rm -rf /tmp/build').blocked, true);
  assert.equal(shouldBlockAutoAccept('git -C /tmp/repo push origin main').blocked, true);
  assert.equal(shouldBlockAutoAccept('git -c user.name=a reset --hard HEAD').blocked, true);
  assert.equal(shouldBlockAutoAccept('kill -KILL 4321').blocked, true);
  assert.equal(shouldBlockAutoAccept('kill -s SIGKILL 4321').blocked, true);

  const { createMockDocument } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
  const doc = createMockDocument();
  const editor = doc.querySelector('[contenteditable="true"]');

  // 外部输入框与设置弹窗
  const extInput = createMockElement('input', doc);
  doc.body.appendChild(extInput);

  const harness = createMockHostHarness({ document: doc });
  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    let composerApi = null;
    const highRiskEvents = [];
    await harness.rendererHost.mountPlugin('test.guard.ghost', {
      mount(ctx) {
        composerApi = ctx.services.get('composer');
        ctx.events.on('composer:high-risk-detected@1', (p) => highRiskEvents.push(p));
      }
    });

    // 构造嵌套命令卡片与确认按钮（在监听就绪后挂载，验证 <pre> 提取与重复扫描去重）
    const msgCard = createMockElement('div', doc);
    msgCard.setAttribute('data-testid', 'agent-response');
    const turnCards = createMockElement('div', doc);
    turnCards.setAttribute('data-testid', 'turn-cards-container');
    const cmdCard = createMockElement('div', doc);
    const preEl = createMockElement('pre', doc);
    preEl.textContent = '/bin/rm -rf /tmp/danger';
    const actionBar = createMockElement('div', doc);
    const runBtn = createMockElement('button', doc);
    runBtn.textContent = 'Run';
    actionBar.appendChild(runBtn);
    cmdCard.appendChild(preEl);
    cmdCard.appendChild(actionBar);
    turnCards.appendChild(cmdCard);
    msgCard.appendChild(turnCards);
    doc.body.appendChild(msgCard);

    // 1. 重复 scanActionButtons 只发出 1 次高危事件
    await composerApi.scanActionButtons();
    await composerApi.scanActionButtons();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(highRiskEvents.length, 1);
    assert.equal(runBtn.getAttribute('data-agy-high-risk'), 'rm -r / rm -rf');

    // 2. 焦点在外部 input 时按 Tab 不得劫持填入主输入框
    editor.textContent = '';
    doc.dispatchEvent({ type: 'keydown', key: 'Tab', target: extInput, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false });
    assert.equal(editor.textContent, '');

    // 3. 主输入框仅有 data-lexical-decorator 装饰节点时不得被 Tab 覆盖
    const pill = createMockElement('span', doc);
    pill.setAttribute('data-lexical-decorator', 'true');
    editor.appendChild(pill);
    doc.dispatchEvent({ type: 'keydown', key: 'Tab', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false });
    assert.ok(editor.querySelector('[data-lexical-decorator]'));
    assert.equal(editor.children.length, 1);

    await harness.rendererHost.disposePlugin('test.guard.ghost');
    await harness.unloadPlugin('agy-daddy.composer');
    harness.assertCleanDispose('agy-daddy.composer');
  } finally {
    await harness.cleanup();
  }
});

test('空输入框按 ↑ 回填上一次发送的消息：设置开关、光标置末尾、多条历史、IME 与边界守卫', async () => {
  const schema = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'settings.schema.json'), 'utf8'));
  const recallField = schema.fields.find((f) => f.key === 'arrowUpRecallLastSent');
  assert.ok(recallField, 'settings.schema.json 应声明 arrowUpRecallLastSent 开关');
  assert.equal(recallField.type, 'boolean');
  assert.equal(recallField.default, true);

  const { createMockDocument } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
  const doc = createMockDocument();
  const editor = doc.querySelector('[contenteditable="true"]');
  const sendBtn = doc.querySelector('[data-testid="input-send-button"]');

  // 追踪 focus 与 selection 折叠到末尾调用
  let focusCalls = 0;
  let lastRangeState = null;
  editor.focus = () => { focusCalls += 1; };
  const activeRanges = [];
  const mockSelection = {
    anchorNode: null,
    removeAllRanges() { activeRanges.length = 0; },
    addRange(r) {
      activeRanges.push(r);
      this.anchorNode = r.target;
      lastRangeState = { ...r };
    }
  };
  doc.defaultView = {
    getSelection: () => mockSelection
  };
  doc.createRange = () => {
    const r = {
      target: null,
      collapsedToStart: null,
      selectNodeContents(node) { this.target = node; },
      collapse(toStart) { this.collapsedToStart = toStart; }
    };
    return r;
  };

  function makeKeyEvent(key, extra = {}) {
    let prevented = false;
    let stopped = false;
    return {
      type: 'keydown',
      key,
      target: editor,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      isComposing: false,
      keyCode: key === 'Enter' ? 13 : (key === 'ArrowUp' ? 38 : 0),
      which: key === 'Enter' ? 13 : (key === 'ArrowUp' ? 38 : 0),
      preventDefault() { prevented = true; },
      stopPropagation() { stopped = true; },
      get defaultPrevented() { return prevented; },
      get propagationStopped() { return stopped; },
      ...extra
    };
  }

  const harness = createMockHostHarness({ document: doc });
  const stateUpdates = [];
  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    harness.bus.subscribeState('test-recall', 'state:composer.settings@1', (val) => stateUpdates.push(val));
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    let composerApi = null;
    await harness.rendererHost.mountPlugin('test.arrow.recall', {
      mount(ctx) {
        composerApi = ctx.services.get('composer');
      }
    });

    // 0. 默认设置开启且通过 state:composer.settings@1 同步
    assert.equal((await composerApi.getSettings()).arrowUpRecallLastSent, true);
    assert.equal(stateUpdates[stateUpdates.length - 1].settings.arrowUpRecallLastSent, true);

    // 1. 场景：尚无历史消息时，空输入框按 ↑ 不做任何操作（且不误切换感知提示）
    const ghostEl = doc.getElementById('agy-next-step-ghost');
    const ghostTextBefore = ghostEl.querySelector('.agy-ns-text').textContent;
    const noHistEv = makeKeyEvent('ArrowUp');
    doc.dispatchEvent(noHistEv);
    assert.equal(editor.textContent, '');
    assert.equal(noHistEv.defaultPrevented, false);
    assert.equal(ghostEl.querySelector('.agy-ns-text').textContent, ghostTextBefore);

    // 2. 场景：按 Enter 但输入框未清空（如仅选菜单或发送被拦截）时，不误记录历史
    editor.textContent = '未成功发送的草稿';
    doc.dispatchEvent(makeKeyEvent('Enter'));
    await new Promise((r) => setTimeout(r, 520));
    editor.textContent = '';
    const afterFailedSendEv = makeKeyEvent('ArrowUp');
    doc.dispatchEvent(afterFailedSendEv);
    assert.equal(editor.textContent, '', '未成功发送的消息不得写入历史');
    assert.equal(afterFailedSendEv.defaultPrevented, false);

    // 3. 场景：IME 组合输入期间按 Enter 不误记发送
    editor.textContent = '中文拼音候选';
    doc.dispatchEvent({ type: 'compositionstart', target: editor });
    doc.dispatchEvent(makeKeyEvent('Enter', { isComposing: true, keyCode: 229, which: 229 }));
    editor.textContent = '';
    doc.dispatchEvent({ type: 'compositionend', target: editor });
    const afterImeEnterEv = makeKeyEvent('ArrowUp');
    doc.dispatchEvent(afterImeEnterEv);
    assert.equal(editor.textContent, '', 'IME 确认候选按 Enter 不得计为已发送消息');

    // 4. 场景：通过 Enter 成功发送第一条消息后，空输入框按 ↑ 回填并将光标置于末尾
    editor.textContent = '第一条已发送消息';
    doc.dispatchEvent(makeKeyEvent('Enter'));
    // 模拟宿主发送成功后清空输入框
    editor.textContent = '';
    focusCalls = 0;
    lastRangeState = null;

    const recallFirstEv = makeKeyEvent('ArrowUp');
    doc.dispatchEvent(recallFirstEv);
    assert.equal(editor.textContent, '第一条已发送消息');
    assert.equal(recallFirstEv.defaultPrevented, true);
    assert.equal(recallFirstEv.propagationStopped, true);
    assert.ok(focusCalls >= 1, '回填后应聚焦输入框');
    assert.ok(lastRangeState, '回填后应设置选区');
    assert.equal(lastRangeState.target, editor);
    assert.equal(lastRangeState.collapsedToStart, false, '光标应折叠至文本末尾 (collapse(false))');

    // 5. 场景：有历史但输入框非空时，按 ↑ 保持原有行为，不覆盖、不阻止默认事件
    editor.textContent = '正在编辑的新内容';
    const nonEmptyEv = makeKeyEvent('ArrowUp');
    doc.dispatchEvent(nonEmptyEv);
    assert.equal(editor.textContent, '正在编辑的新内容');
    assert.equal(nonEmptyEv.defaultPrevented, false);

    // 6. 场景：连续发送多条消息（含点击发送按钮发送），空输入框按 ↑ 回填的是最近一条
    editor.textContent = '第二条 Enter 发送';
    doc.dispatchEvent(makeKeyEvent('Enter'));
    editor.textContent = '';
    await new Promise((r) => setTimeout(r, 10));

    editor.textContent = '第三条点击按钮发送';
    doc.dispatchEvent({ type: 'click', target: sendBtn });
    editor.textContent = '';
    await new Promise((r) => setTimeout(r, 10));

    const recallLatestEv = makeKeyEvent('ArrowUp');
    doc.dispatchEvent(recallLatestEv);
    assert.equal(editor.textContent, '第三条点击按钮发送', '连续发送多条后应回填最近一条');
    assert.equal(recallLatestEv.defaultPrevented, true);

    // 7. 场景：IME composing 期间按 ↑ 不触发回填（覆盖 isComposing、keyCode 229 及 compositionstart 状态）
    editor.textContent = '';
    const imePropEv = makeKeyEvent('ArrowUp', { isComposing: true });
    doc.dispatchEvent(imePropEv);
    assert.equal(editor.textContent, '');
    assert.equal(imePropEv.defaultPrevented, false);

    const ime229Ev = makeKeyEvent('ArrowUp', { keyCode: 229, which: 229 });
    doc.dispatchEvent(ime229Ev);
    assert.equal(editor.textContent, '');
    assert.equal(ime229Ev.defaultPrevented, false);

    doc.dispatchEvent({ type: 'compositionstart', target: editor });
    const imeSessionEv = makeKeyEvent('ArrowUp');
    doc.dispatchEvent(imeSessionEv);
    assert.equal(editor.textContent, '');
    assert.equal(imeSessionEv.defaultPrevented, false);
    doc.dispatchEvent({ type: 'compositionend', target: editor });

    // 8. 场景：修饰键（Shift+↑ / Ctrl+↑）不误触发回填
    const shiftUpEv = makeKeyEvent('ArrowUp', { shiftKey: true });
    doc.dispatchEvent(shiftUpEv);
    assert.equal(editor.textContent, '');
    assert.equal(shiftUpEv.defaultPrevented, false);

    // 9. 场景：在设置页面关闭开关 arrowUpRecallLastSent 后，按 ↑ 不再回填
    await harness.updatePluginSettings('agy-daddy.composer', { arrowUpRecallLastSent: false });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal((await composerApi.getSettings()).arrowUpRecallLastSent, false);
    assert.equal(stateUpdates[stateUpdates.length - 1].settings.arrowUpRecallLastSent, false);

    // 同时关闭 ghostSuggest 确认完全不拦截 ↑
    await harness.updatePluginSettings('agy-daddy.composer', { ghostSuggest: false });
    await new Promise((r) => setTimeout(r, 20));
    const disabledEv = makeKeyEvent('ArrowUp');
    doc.dispatchEvent(disabledEv);
    assert.equal(editor.textContent, '', '关闭开关后空输入框按 ↑ 不应回填');
    assert.equal(disabledEv.defaultPrevented, false);

    // 10. 场景：重新开启开关后恢复回填功能
    await harness.updatePluginSettings('agy-daddy.composer', { arrowUpRecallLastSent: true });
    await new Promise((r) => setTimeout(r, 20));
    const reEnabledEv = makeKeyEvent('ArrowUp');
    doc.dispatchEvent(reEnabledEv);
    assert.equal(editor.textContent, '第三条点击按钮发送');
    assert.equal(reEnabledEv.defaultPrevented, true);

    // 11. 回归场景：插件重载（重新 mount）后内存历史为空，但当前对话 DOM 已有历史用户消息时，
    //     空输入框按 ↑ 应兜底提取 [data-testid="user-message-content"] 正文（忽略 sr-only 与操作栏时间戳）
    editor.textContent = '';
    const userMsgEl = createMockElement('div', doc);
    userMsgEl.setAttribute('data-testid', 'user-message');
    const srOnly = createMockElement('h5', doc);
    srOnly.className = 'sr-only';
    srOnly.textContent = 'You said';
    const contentEl = createMockElement('div', doc);
    contentEl.setAttribute('data-testid', 'user-message-content');
    contentEl.textContent = '重载前已发送的历史消息';
    const actionsEl = createMockElement('div', doc);
    actionsEl.setAttribute('data-testid', 'user-message-actions');
    actionsEl.textContent = '2m ago';
    userMsgEl.appendChild(srOnly);
    userMsgEl.appendChild(contentEl);
    userMsgEl.appendChild(actionsEl);
    doc.body.appendChild(userMsgEl);

    await harness.unloadPlugin('agy-daddy.composer');
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    const afterReloadEv = makeKeyEvent('ArrowUp');
    doc.dispatchEvent(afterReloadEv);
    assert.equal(editor.textContent, '重载前已发送的历史消息', '重载后应能兜底回填当前对话最后一条用户消息正文');
    assert.equal(afterReloadEv.defaultPrevented, true);

    await harness.rendererHost.disposePlugin('test.arrow.recall');
    await harness.unloadPlugin('agy-daddy.composer');
    harness.assertCleanDispose('agy-daddy.composer');
  } finally {
    await harness.cleanup();
  }
});

test('P2 composer: continuous DOM mutations debounce to 1 redraw, connected widgets skip redraws, and disconnected bar heals once', async () => {
  const { createMockDocument } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
  const { mount: mountComposer, dispose: disposeComposer } = require('../src/renderer');

  const doc = createMockDocument();
  const root = doc.querySelector('.surface-composer');
  const origQuerySelectorAll = doc.querySelectorAll.bind(doc);
  let scanCount = 0;
  doc.querySelectorAll = (sel) => {
    if (sel === '[data-testid="agent-response"]') {
      scanCount += 1;
    }
    return origQuerySelectorAll(sel);
  };

  const observers = [];
  const origMO = globalThis.MutationObserver;
  class SpyMO {
    constructor(cb) {
      this.cb = cb;
      this.connected = false;
      observers.push(this);
    }
    observe() { this.connected = true; }
    disconnect() { this.connected = false; }
    trigger(records = []) { if (this.connected) this.cb(records); }
  }
  globalThis.MutationObserver = SpyMO;

  const ctx = {
    pluginId: 'agy-daddy.composer',
    hostDom: {
      getSessionId: () => 'sess-p2',
      isAssistantBusy: () => false,
      sendText: () => true
    },
    anchors: {
      query: (name) => {
        if (name === 'composer.root') return root;
        if (name === 'composer.editor') return doc.querySelector('[contenteditable="true"]');
        if (name === 'composer.sendButton') return doc.querySelector('[data-testid="input-send-button"]');
        return null;
      },
      queryAll: () => [],
      observe: () => () => {}
    },
    styles: { inject: () => () => {} },
    services: { provide: () => () => {} },
    state: { subscribe: () => () => {} },
    events: { on: () => () => {} },
    settings: {
      get: () => ({ showQuickBar: true, ghostSuggest: true, showPromptOptimizer: true }),
      onChange: () => () => {}
    },
    bridge: { post: async () => ({}) }
  };

  try {
    await mountComposer(ctx);
    assert.equal(observers.length, 1, 'Standalone composer mount attaches 1 DOM heal observer');
    const obs = observers[0];
    const quickBar = doc.getElementById('agy-quick-capsule-bar');
    assert.ok(quickBar, 'Quick bar must be mounted');

    // 1) Connected widgets under the same composer root: streaming mutations trigger 0 redraws
    const baselineScans = scanCount;
    const chatNode = createMockElement('div', doc);
    doc.body.appendChild(chatNode);
    for (let i = 0; i < 5; i++) {
      obs.trigger([{ type: 'childList', target: doc.body, addedNodes: [chatNode] }]);
      await new Promise((r) => setTimeout(r, 40));
    }
    await new Promise((r) => setTimeout(r, 160));
    assert.equal(scanCount, baselineScans, 'Connected composer widgets must skip DOM heal redraws during streaming');

    // 2) Disconnect quickBar and emit continuous mutations spaced 50ms apart (<120ms debounce):
    //    true debounce must keep resetting the 120ms timer and redraw only ONCE after quiet!
    quickBar.remove();
    assert.equal(doc.getElementById('agy-quick-capsule-bar'), null);

    obs.trigger([{ type: 'childList', target: doc.body }]);
    await new Promise((r) => setTimeout(r, 70));
    assert.equal(scanCount, baselineScans, 'First 70ms < 120ms must not fire yet');

    obs.trigger([{ type: 'childList', target: doc.body }]);
    await new Promise((r) => setTimeout(r, 70));
    assert.equal(scanCount, baselineScans, 'True debounce must reset timer at 70ms and not fire at 140ms');

    await new Promise((r) => setTimeout(r, 100));
    assert.equal(scanCount, baselineScans + 1, 'After 120ms quiet, quick bar must heal with exactly 1 redraw');
    assert.ok(doc.getElementById('agy-quick-capsule-bar'), 'Quick bar must be re-mounted after healing');
  } finally {
    disposeComposer();
    globalThis.MutationObserver = origMO;
  }
});

test('P2 composer: host shared mode refreshes ghost suggestion on new assistant reply without context plugin, while skipping active streaming', async () => {
  const { createMockDocument, createMockElement } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
  const { mount: mountComposer, dispose: disposeComposer } = require('../src/renderer');

  const doc = createMockDocument();
  doc.documentElement.setAttribute('data-agy-shared-dom-signal', '1');
  const root = doc.querySelector('.surface-composer');
  const domListeners = new Set();
  let assistantBusy = false;

  const origQuerySelectorAll = doc.querySelectorAll.bind(doc);
  let scanCount = 0;
  doc.querySelectorAll = (sel) => {
    if (sel === '[data-testid="agent-response"]') {
      scanCount += 1;
    }
    return origQuerySelectorAll(sel);
  };

  const ctx = {
    pluginId: 'agy-daddy.composer',
    hostVersion: '2.0.0',
    hostDom: {
      getSessionId: () => 'sess-ghost',
      isAssistantBusy: () => assistantBusy,
      sendText: () => true
    },
    anchors: {
      query: (name) => {
        if (name === 'composer.root') return root;
        if (name === 'composer.editor') return doc.querySelector('[contenteditable="true"]');
        if (name === 'composer.sendButton') return doc.querySelector('[data-testid="input-send-button"]');
        return null;
      },
      queryAll: () => [],
      observe: () => () => {}
    },
    styles: { inject: () => () => {} },
    services: { provide: () => () => {} },
    state: { subscribe: () => () => {} },
    events: {
      on: (topic, fn) => {
        if (topic === 'host:dom-mutated@1') domListeners.add(fn);
        return () => domListeners.delete(fn);
      }
    },
    settings: {
      get: () => ({ showQuickBar: true, ghostSuggest: true, showPromptOptimizer: true }),
      onChange: () => () => {}
    },
    bridge: { post: async () => ({}) }
  };

  try {
    await mountComposer(ctx);
    const ghostTextEl = doc.querySelector('#agy-next-step-ghost .agy-ns-text');
    assert.ok(ghostTextEl, 'Ghost pill text element must exist');
    const initialText = ghostTextEl.textContent;

    // 1) Active streaming while composer widgets remain connected: 0 redraws and 0 extra scans
    assistantBusy = true;
    const agentResp = createMockElement('div', doc);
    agentResp.setAttribute('data-testid', 'agent-response');
    agentResp.textContent = '请确认是否按推荐方案执行';
    doc.body.appendChild(agentResp);

    const baselineScans = scanCount;
    for (const fn of domListeners) {
      fn({ structural: false, chat: true, roots: [{ kind: 'chat', selector: 'div[data-testid="agent-response"]', tag: 'div' }] });
    }
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(scanCount, baselineScans, 'Active streaming must skip composer redraws and scans');
    assert.equal(ghostTextEl.textContent, initialText, 'Ghost text must not churn mid-stream');

    // 2) Streaming completes and host:dom-mutated@1 fires: ghost suggestion updates to confirmation prompt
    assistantBusy = false;
    for (const fn of domListeners) {
      fn({ structural: false, chat: true, roots: [{ kind: 'chat', selector: 'div[data-testid="agent-response"]', tag: 'div' }] });
    }
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(ghostTextEl.textContent, '确认，按推荐方案执行', 'Ghost suggestion must refresh once new assistant reply completes without context plugin');
  } finally {
    disposeComposer();
  }
});

test('P2 composer: reused rootEl relocation moves quickBar/ghostBar and capability negotiation falls back on baseline host', async () => {
  const { createMockDocument } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
  const { mount: mountComposer, dispose: disposeComposer } = require('../src/renderer');

  const doc = createMockDocument();
  doc.documentElement.setAttribute('data-agy-shared-dom-signal', '1');
  const containerA = createMockElement('div', doc);
  const containerB = createMockElement('div', doc);
  const existingRoot = doc.querySelector('.surface-composer');
  existingRoot.remove();
  containerA.appendChild(existingRoot);
  doc.body.appendChild(containerA);
  doc.body.appendChild(containerB);

  let domMutatedCb = null;
  const observers = [];
  const origMO = globalThis.MutationObserver;
  class SpyMO {
    constructor(cb) {
      this.cb = cb;
      this.connected = false;
      observers.push(this);
    }
    observe() { this.connected = true; }
    disconnect() { this.connected = false; }
  }
  globalThis.MutationObserver = SpyMO;

  const ctx = {
    pluginId: 'agy-daddy.composer',
    hostVersion: '1.2.0',
    hostDom: {
      getSessionId: () => 'sess-p2-reloc',
      isAssistantBusy: () => false,
      sendText: () => true
    },
    anchors: {
      query: (name) => {
        if (name === 'composer.root') return existingRoot;
        if (name === 'composer.editor') return existingRoot.querySelector('[contenteditable="true"]');
        if (name === 'composer.sendButton') return existingRoot.querySelector('[data-testid="input-send-button"]');
        return null;
      },
      queryAll: () => [],
      observe: () => () => {}
    },
    styles: { inject: () => () => {} },
    services: { provide: () => () => {} },
    state: { subscribe: () => () => {} },
    events: {
      on: (topic, fn) => {
        if (topic === 'host:dom-mutated@1') domMutatedCb = fn;
        return () => {};
      }
    },
    settings: {
      get: () => ({ showQuickBar: true, ghostSuggest: true, showPromptOptimizer: true }),
      onChange: () => () => {}
    },
    bridge: { post: async () => ({}) }
  };

  try {
    await mountComposer(ctx);
    assert.equal(observers.length, 0, 'With data-agy-shared-dom-signal=1, composer must create 0 local MutationObservers');
    assert.equal(typeof domMutatedCb, 'function');

    const quickBar = doc.getElementById('agy-quick-capsule-bar');
    const ghostBar = doc.getElementById('agy-next-step-ghost');
    assert.equal(quickBar.parentElement, containerA);
    assert.equal(ghostBar.parentElement, containerA);

    // Reuse the SAME rootEl and move it to containerB
    containerB.appendChild(existingRoot);
    domMutatedCb({ structural: true, chat: false, roots: [{ kind: 'structural', selector: 'body', tag: 'body' }], seq: 1, ts: Date.now() });
    await new Promise((r) => setTimeout(r, 160));

    assert.equal(quickBar.parentElement, containerB, 'quickBar must follow reused rootEl to new parent container');
    assert.equal(ghostBar.parentElement, containerB, 'ghostBar must follow reused rootEl to new parent container');
    assert.ok(
      containerB.children.indexOf(quickBar) < containerB.children.indexOf(existingRoot),
      'quickBar must precede reused rootEl inside containerB'
    );
    disposeComposer();

    // Baseline host (hostVersion 1.2.0 + events.on, NO capability attribute) must fall back to local MutationObserver
    doc.documentElement.removeAttribute('data-agy-shared-dom-signal');
    observers.length = 0;
    await mountComposer(ctx);
    assert.equal(observers.length, 1, 'Baseline host without data-agy-shared-dom-signal must attach local MutationObserver');
  } finally {
    disposeComposer();
    globalThis.MutationObserver = origMO;
  }
});

test('P2 composer: refreshes ghost suggestion when confirmation text is prepended >160 chars before an unchanged 170-char reply tail', async () => {
  const { createMockDocument, createMockElement } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
  const { mount: mountComposer, dispose: disposeComposer } = require('../src/renderer');

  const doc = createMockDocument();
  doc.documentElement.setAttribute('data-agy-shared-dom-signal', '1');
  const root = doc.querySelector('.surface-composer');
  let domMutatedCb = null;

  const sameTail = '这是一段用于占位验证的末尾总结文本，用于验证最后超过一百七十个字符完全不变时前序内容变更仍触发刷新。'.repeat(4);
  assert.ok(sameTail.length > 170);

  const agentResp = createMockElement('div', doc);
  agentResp.setAttribute('data-testid', 'agent-response');
  agentResp.textContent = `初步分析完成。\n${sameTail}`;
  doc.body.appendChild(agentResp);

  const ctx = {
    pluginId: 'agy-daddy.composer',
    hostVersion: '1.2.0',
    hostDom: {
      getSessionId: () => 'sess-p2-700',
      isAssistantBusy: () => false,
      sendText: () => true
    },
    anchors: {
      query: (name) => {
        if (name === 'composer.root') return root;
        if (name === 'composer.editor') return doc.querySelector('[contenteditable="true"]');
        if (name === 'composer.sendButton') return doc.querySelector('[data-testid="input-send-button"]');
        return null;
      },
      queryAll: () => [],
      observe: () => () => {}
    },
    styles: { inject: () => () => {} },
    services: { provide: () => () => {} },
    state: { subscribe: () => () => {} },
    events: {
      on: (topic, fn) => {
        if (topic === 'host:dom-mutated@1') domMutatedCb = fn;
        return () => {};
      }
    },
    settings: {
      get: () => ({ showQuickBar: true, ghostSuggest: true, showPromptOptimizer: true }),
      onChange: () => () => {}
    },
    bridge: { post: async () => ({}) }
  };

  try {
    await mountComposer(ctx);
    const ghostTextEl = doc.querySelector('#agy-next-step-ghost .agy-ns-text');
    assert.ok(ghostTextEl);
    assert.equal(ghostTextEl.textContent, '继续下一步');

    // Keep the exact same 170+ char tail, prepend confirmation prompt inside the 700-char window
    agentResp.textContent = `请确认是否按推荐方案执行。\n${sameTail}`;
    domMutatedCb({ structural: false, chat: true, roots: [{ kind: 'chat', selector: 'div[data-testid="agent-response"]', tag: 'div' }], seq: 2, ts: Date.now() });
    await new Promise((r) => setTimeout(r, 160));
    assert.equal(ghostTextEl.textContent, '确认，按推荐方案执行', 'Ghost suggestion must refresh when confirmation arrives >160 chars before tail');
  } finally {
    disposeComposer();
  }
});

test('AGYD-59 A1+B1：自适应单行快捷栏溢出折叠进右侧「更多」浮层、无横向滚动条、动态建议优先进浮层与宽度变化重排', async () => {
  const { computeQuickBarOverflowLayout, resolveContextualQuickItems } = require('../src/quick-prompts');

  // 1. 纯算法校验：放得下不折叠、放不下保留完整项并生成 +N、preferOverflow 项置顶于溢出菜单且不挤占主行
  const fitAll = computeQuickBarOverflowLayout({
    containerWidth: 500,
    items: [{ width: 80 }, { width: 80 }, { width: 80 }],
    gap: 4,
    moreButtonWidth: 50
  });
  assert.deepEqual(fitAll, { visibleIndices: [0, 1, 2], overflowIndices: [], showMore: false });

  const overflowed = computeQuickBarOverflowLayout({
    containerWidth: 300,
    items: [{ width: 80 }, { width: 80 }, { width: 80 }, { width: 80 }, { width: 80 }],
    gap: 4,
    moreButtonWidth: 50
  });
  assert.equal(overflowed.showMore, true);
  assert.deepEqual(overflowed.visibleIndices, [0, 1]);
  assert.deepEqual(overflowed.overflowIndices, [2, 3, 4]);

  const withPreferOverflow = computeQuickBarOverflowLayout({
    containerWidth: 360,
    items: [
      { width: 70 },
      { width: 70 },
      { width: 70 },
      { width: 70 },
      { width: 70, preferOverflow: true }
    ],
    gap: 4,
    moreButtonWidth: 50
  });
  assert.equal(withPreferOverflow.showMore, true);
  assert.deepEqual(withPreferOverflow.visibleIndices, [0, 1, 2, 3]);
  assert.deepEqual(withPreferOverflow.overflowIndices, [4]);

  // 2. 用户自定义 >=6 项时，resolveContextualQuickItems 追加的非危急建议标记 preferOverflow
  const denseBase = ['plan', 'goal', 'boost', 'swarm', 'learn', 'browser'].map((id) => ({
    id,
    label: id,
    text: `/${id}`,
    slash: id
  }));
  const ctxRes = resolveContextualQuickItems({
    baseItems: denseBase,
    isNewChat: true,
    enabled: true
  });
  const suggested = ctxRes.find((i) => i.contextSuggested);
  assert.ok(suggested);
  assert.equal(suggested.preferOverflow, true);

  // 3. 完整 isolated 渲染层集成：11 个快捷项在 420px 宽容器下自动折叠，+N 浮层打开/点击填入/Esc/外部点击关闭/扩宽重排
  const { createMockDocument } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
  const doc = createMockDocument();
  const harness = createMockHostHarness({
    document: doc,
    pageUrl: 'https://127.0.0.1:51410/'
  });

  try {
    const { port } = await harness.bridge.start(0);
    harness.rendererHost.configure({ bridgePort: port });
    await harness.loadAndRunPlugin(PLUGIN_ROOT, { trustLevel: 'T0' });

    let composerApi = null;
    await harness.rendererHost.mountPlugin('test.overflow', {
      mount(ctx) {
        composerApi = ctx.services.get('composer');
      }
    });

    await harness.updatePluginSettings('agy-daddy.composer', {
      contextAwareQuickItems: true,
      quickItems: [
        JSON.stringify({ id: 'c_cont', label: '继续', text: '继续' }),
        'plan',
        'grill-me',
        'goal',
        'boost',
        'swarm',
        'learn',
        'browser',
        JSON.stringify({ id: 'c_pr', label: '提交并合并 PR', text: '请提交并合并 PR' }),
        JSON.stringify({ id: 'c_deploy', label: '部署到 Vercel', text: '请部署到 Vercel' })
      ]
    });

    const quickBar = doc.getElementById('agy-quick-capsule-bar');
    assert.ok(quickBar);
    let simulatedBarWidth = 420;
    quickBar.getBoundingClientRect = () => ({ width: simulatedBarWidth, height: 24, top: 400, bottom: 424, left: 20, right: 20 + simulatedBarWidth });
    for (const ch of Array.from(quickBar.children)) {
      if (String(ch.id || '').startsWith('agy-qcap-') && ch.id !== 'agy-qcap-toast') {
        ch.offsetWidth = 86;
      }
    }

    const layout1 = await composerApi.reflowQuickBar();
    assert.equal(layout1.visibleCount, 4);
    assert.ok(layout1.overflowCount >= 6);

    const moreBtn = doc.getElementById('agy-quick-more-btn');
    assert.ok(moreBtn, 'Expected overflow trigger #agy-quick-more-btn');
    assert.equal(moreBtn.hidden, false);
    assert.match(moreBtn.textContent, new RegExp(`\\+${layout1.overflowCount}`));
    assert.equal(doc.getElementById('agy-qcap-c_deploy').getAttribute('data-overflow-hidden'), 'true');
    assert.equal(doc.getElementById('agy-qcap-c_cont').getAttribute('data-overflow-hidden'), null);

    // 点击 +N 展开浮层菜单，点击其中的「部署到 Vercel」填入输入框并自动关闭菜单
    moreBtn.getBoundingClientRect = () => ({ width: 48, height: 22, top: 400, bottom: 422, left: 380, right: 428 });
    moreBtn.click();
    const menu = doc.getElementById('agy-qcap-more-menu');
    assert.ok(menu);
    assert.equal(menu.hidden, false);
    assert.equal(moreBtn.getAttribute('aria-expanded'), 'true');
    const menuItems = Array.from(menu.children);
    assert.equal(menuItems.length, layout1.overflowCount);
    const deployMenuItem = menuItems.find((el) => el.getAttribute('data-item-id') === 'c_deploy');
    assert.ok(deployMenuItem);
    deployMenuItem.click();
    assert.equal(doc.querySelector('[contenteditable="true"]').textContent, '请部署到 Vercel');
    assert.equal(menu.hidden, true);
    assert.equal(moreBtn.getAttribute('aria-expanded'), 'false');

    // 重新打开浮层后按 Escape 优先关闭浮层而不隐藏感知提示
    doc.querySelector('[contenteditable="true"]').textContent = '';
    moreBtn.click();
    assert.equal(menu.hidden, false);
    doc.dispatchEvent({ type: 'keydown', key: 'Escape', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false });
    assert.equal(menu.hidden, true);
    assert.equal(doc.getElementById('agy-next-step-ghost').hidden, false);

    // 扩宽容器到 1600px 后重排：所有普通项恢复展示，+N 按钮自动隐藏移除
    simulatedBarWidth = 1600;
    await harness.updatePluginSettings('agy-daddy.composer', { contextAwareQuickItems: false });
    const layout2 = await composerApi.reflowQuickBar();
    assert.equal(layout2.overflowCount, 0);
    assert.equal(doc.getElementById('agy-quick-more-btn'), null);
    assert.equal(doc.getElementById('agy-qcap-c_deploy').getAttribute('data-overflow-hidden'), null);

    await harness.rendererHost.disposePlugin('test.overflow');
    await harness.unloadPlugin('agy-daddy.composer');
    assert.equal(doc.getElementById('agy-qcap-more-menu'), null);
    harness.assertCleanDispose('agy-daddy.composer');
  } finally {
    await harness.cleanup();
  }
});
