'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function loadPlaywright() {
  const mods = ['playwright', 'playwright-core'];
  for (const mod of mods) {
    try { return require(mod); } catch {}
  }
  const execDir = path.dirname(process.execPath);
  const candidateRoots = [
    path.resolve(execDir, '../lib/node_modules'),
    path.join(execDir, 'node_modules')
  ];
  try {
    const cleanEnv = { ...process.env };
    delete cleanEnv.npm_config_prefix;
    delete cleanEnv.NPM_CONFIG_PREFIX;
    const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const globalRoot = execFileSync(npmBin, ['root', '-g'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: cleanEnv
    }).trim();
    if (globalRoot) candidateRoots.push(globalRoot);
  } catch {}
  for (const root of candidateRoots) {
    for (const mod of mods) {
      const cand = path.join(root, mod);
      if (fs.existsSync(cand)) return require(cand);
    }
  }
  return null;
}

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const HOST_ROOT = process.env.AGY_DADDY_HOST_DIR
  ? path.resolve(process.env.AGY_DADDY_HOST_DIR)
  : path.resolve(PLUGIN_ROOT, '..', 'agy-daddy-host');

const { createMockDocument } = require(path.join(HOST_ROOT, 'sdk', 'mock-harness'));
const nodePlugin = require('../src/node');
const rendererPlugin = require('../src/renderer');
const { COMPOSER_STYLES } = require('../src/styles');
const {
  parseExternalAgentMention,
  filterExternalAdapters,
  buildDelegationReferenceText,
  verifyApprovalReplay
} = require('../src/external-agent');

const MOCK_ADAPTERS = [
  {
    id: 'pi',
    fullId: 'community.pi-agent:pi',
    displayName: { 'zh-CN': 'Pi Agent', en: 'Pi Agent' },
    description: { 'zh-CN': '轻量终端 Coding Agent', en: 'Lightweight terminal coding agent' },
    availability: { checked: true, available: true, command: 'pi' }
  },
  {
    id: 'claude',
    fullId: 'community.claude-code-agent:claude',
    displayName: { 'zh-CN': 'Claude Code', en: 'Claude Code' },
    description: { 'zh-CN': 'Anthropic CLI Agent', en: 'Anthropic CLI Agent' },
    availability: { checked: true, available: true, command: 'claude' }
  },
  {
    id: 'codex',
    fullId: 'community.codex-agent:codex',
    displayName: { 'zh-CN': 'Codex CLI', en: 'Codex CLI' },
    description: { 'zh-CN': 'OpenAI Codex CLI', en: 'OpenAI Codex CLI' },
    availability: { checked: true, available: false, command: 'codex', reason: '未在 PATH 中找到 codex' },
    installGuide: {
      title: { 'zh-CN': '安装 Codex CLI', en: 'Install Codex CLI' },
      command: 'npm install -g @openai/codex'
    }
  }
];

function createIntegratedComposerEnv({
  initialSessionId = 'chat-sess-1',
  agents = {},
  git = {},
  approvals = {}
} = {}) {
  const routes = new Map();
  const eventListeners = new Map();
  const services = new Map();
  const storageData = new Map();
  const stateMap = new Map();
  let settingsValues = {
    autoAccept: false,
    pushHighRiskToApprovalQueue: true,
    pushHighRiskWithoutAutoAccept: false
  };
  const settingsListeners = new Set();

  function emitEvent(name, payload) {
    const set = eventListeners.get(name);
    if (!set) return;
    for (const fn of [...set]) {
      fn(payload);
    }
  }

  function onEvent(name, fn) {
    if (!eventListeners.has(name)) eventListeners.set(name, new Set());
    eventListeners.get(name).add(fn);
    return () => eventListeners.get(name)?.delete(fn);
  }

  const mockNodeHost = {
    cwd: '/tmp/mock-repo',
    settings: {
      get: () => ({ ...settingsValues }),
      update: async (patch) => {
        settingsValues = { ...settingsValues, ...patch };
        for (const fn of settingsListeners) fn({ ...settingsValues });
        return { values: { ...settingsValues } };
      },
      onChange: (fn) => {
        settingsListeners.add(fn);
        return () => settingsListeners.delete(fn);
      }
    },
    storage: {
      readJson: (file, def = {}) => ({ data: storageData.get(file) ?? def }),
      writeJson: (file, data) => {
        storageData.set(file, JSON.parse(JSON.stringify(data)));
        return { ok: true };
      }
    },
    state: {
      set: (k, v) => stateMap.set(k, v)
    },
    events: {
      on: onEvent,
      emit: emitEvent
    },
    bridge: {
      registerRoute: async (routePath, handler) => {
        routes.set(routePath, handler);
        return () => routes.delete(routePath);
      }
    },
    services: {
      provide: async (name, methods) => {
        services.set(name, methods);
        return () => services.delete(name);
      }
    },
    commands: {
      register: async () => () => {}
    },
    redactor: {
      redact: (text) => String(text || '').replace(/sk-[a-zA-Z0-9]{16,}/g, 'sk-***REDACTED***')
    },
    agents: {
      listAdapters: async () => MOCK_ADAPTERS,
      ...agents
    },
    git: {
      getStatus: async () => ({ ok: true, repoRoot: '/tmp/mock-repo', dirty: false, counts: { total: 0 } }),
      listWorktrees: async () => ({ ok: true, repoRoot: '/tmp/mock-repo', worktrees: [] }),
      createWorktree: async (p) => ({ ok: true, created: true, worktreePath: p.worktreePath, branch: p.branch, recoveryPointId: 'rp-1' }),
      ...git
    },
    approvals: {
      requestAndWait: async () => ({ approvalId: 'apr-0', status: 'approved', resolution: { channel: 'pwa' } }),
      cancel: async () => ({ ok: true, status: 'cancelled' }),
      ...approvals
    }
  };

  const doc = createMockDocument();
  doc.documentElement.setAttribute('data-agy-theme', 'dark');
  const chatList = doc.createElement('div');
  chatList.setAttribute('data-testid', 'chat-message-list');
  const composerRoot = doc.createElement('div');
  composerRoot.setAttribute('data-testid', 'composer-root');
  const editor = doc.createElement('div');
  editor.setAttribute('contenteditable', 'true');
  const sendBtn = doc.createElement('button');
  sendBtn.setAttribute('data-testid', 'input-send-button');
  sendBtn.textContent = 'Send';
  composerRoot.appendChild(editor);
  composerRoot.appendChild(sendBtn);
  doc.body.appendChild(chatList);
  doc.body.appendChild(composerRoot);

  const anchors = new Map([
    ['chat.messageList', [chatList]],
    ['composer.root', [composerRoot]],
    ['composer.editor', [editor]],
    ['composer.sendButton', [sendBtn]],
    ['chat.actionButtons', []]
  ]);

  let currentSessionId = initialSessionId;
  const nativeSent = [];

  const mockRendererCtx = {
    settings: {
      get: () => ({ ...settingsValues }),
      update: (patch) => mockNodeHost.settings.update(patch),
      onChange: (fn) => mockNodeHost.settings.onChange(fn)
    },
    styles: {
      inject: () => () => {}
    },
    anchors: {
      query: (id) => (anchors.get(id) || [])[0] || null,
      queryAll: (id) => [...(anchors.get(id) || [])],
      observe: () => () => {}
    },
    surfaces: {
      provide: () => () => {}
    },
    state: {
      subscribe: () => () => {}
    },
    events: {
      on: onEvent,
      emit: emitEvent
    },
    bridge: {
      post: async (routePath, body) => {
        const handler = routes.get(routePath);
        if (!handler) throw new Error(`Missing route: ${routePath}`);
        return handler(body);
      }
    },
    services: {
      provide: (name, methods) => {
        services.set(name, methods);
        return () => services.delete(name);
      },
      get: (name) => services.get(name) || null,
      call: async (name, method, args = []) => {
        const svc = services.get(name);
        if (!svc || typeof svc[method] !== 'function') return null;
        return svc[method](...args);
      }
    },
    hostDom: {
      getSessionId: () => currentSessionId,
      isAssistantBusy: () => false,
      sendText: (t) => {
        nativeSent.push(t);
        return true;
      }
    },
    redactor: mockNodeHost.redactor
  };

  return {
    mockNodeHost,
    mockRendererCtx,
    doc,
    chatList,
    composerRoot,
    editor,
    sendBtn,
    anchors,
    services,
    storageData,
    emitEvent,
    onEvent,
    getNativeSent: () => nativeSent,
    setSessionId: (sid) => {
      currentSessionId = sid;
    },
    async start() {
      await nodePlugin.activate(mockNodeHost);
      await rendererPlugin.mount(mockRendererCtx, { document: doc });
    },
    async stop() {
      await rendererPlugin.dispose();
      await nodePlugin.deactivate();
    }
  };
}

test('external-agent unit: #agent syntax triggers, false-positive guards, and slash zero-interference', () => {
  assert.equal(parseExternalAgentMention('#', MOCK_ADAPTERS)?.query, '');
  assert.equal(parseExternalAgentMention('#pi', MOCK_ADAPTERS)?.query, 'pi');
  assert.equal(parseExternalAgentMention('please ask #claude', MOCK_ADAPTERS)?.query, 'claude');
  assert.equal(parseExternalAgentMention('run\n#codex', MOCK_ADAPTERS)?.query, 'codex');
  assert.equal(parseExternalAgentMention('#agent', MOCK_ADAPTERS)?.query, 'agent');

  assert.equal(filterExternalAdapters(MOCK_ADAPTERS, 'agent').length, 3);
  assert.deepEqual(filterExternalAdapters(MOCK_ADAPTERS, 'pi').map((a) => a.id), ['pi']);
  assert.deepEqual(filterExternalAdapters(MOCK_ADAPTERS, 'cla').map((a) => a.id), ['claude']);

  assert.equal(parseExternalAgentMention('```\n#pi\n```', MOCK_ADAPTERS), null);
  assert.equal(parseExternalAgentMention('```\n#pi', MOCK_ADAPTERS), null);
  assert.equal(parseExternalAgentMention('use `#claude` here #fff', MOCK_ADAPTERS), null);
  assert.equal(parseExternalAgentMention('inline `#pi', MOCK_ADAPTERS), null);
  assert.equal(parseExternalAgentMention('# Heading', MOCK_ADAPTERS), null);
  assert.equal(parseExternalAgentMention('https://example.com#pi', MOCK_ADAPTERS), null);
  assert.equal(parseExternalAgentMention('color: #fff', MOCK_ADAPTERS), null);
  assert.equal(parseExternalAgentMention('accent #a78bfa', MOCK_ADAPTERS), null);
  assert.equal(parseExternalAgentMention('issue #123', MOCK_ADAPTERS), null);
  assert.equal(parseExternalAgentMention('/teamwork', MOCK_ADAPTERS), null);
  assert.equal(parseExternalAgentMention('/swarm #fff', MOCK_ADAPTERS), null);
});

test('external-agent node + renderer: #agent mention, GUI capsule, unavailable installGuide, Worktree creation, and single-hop delegation', async () => {
  const createdWorktrees = [];
  const startedSessions = [];
  const sentMessages = [];
  const cancelledSessions = [];

  const env = createIntegratedComposerEnv({
    initialSessionId: 'chat-sess-1',
    agents: {
      startSession: async (params) => {
        startedSessions.push(params);
        return { sessionId: 'ext-sess-1', ...params };
      },
      sendMessage: async (params) => {
        sentMessages.push(params);
        return { ok: true, sessionId: params.sessionId };
      },
      cancelSession: async (sid) => {
        cancelledSessions.push(sid);
        return { ok: true, status: 'cancelled' };
      }
    },
    git: {
      getStatus: async () => ({ ok: true, repoRoot: '/tmp/mock-repo', dirty: true, counts: { total: 1 } }),
      listWorktrees: async () => ({
        ok: true,
        repoRoot: '/tmp/mock-repo',
        worktrees: [
          { path: '/tmp/mock-repo', branch: 'main', isCurrent: true },
          { path: '/tmp/mock-repo-wt-old', branch: 'feat/old', isCurrent: false }
        ]
      }),
      createWorktree: async (params) => {
        createdWorktrees.push(params);
        return {
          ok: true,
          created: true,
          worktreePath: params.worktreePath,
          branch: params.branch,
          recoveryPointId: 'rp-wt-1'
        };
      }
    }
  });

  await env.start();
  try {
    // 1. GUI capsule button toggles candidate menu & shows unavailable installGuide
    const extBtn = env.doc.getElementById('agy-ext-agent-btn');
    assert.ok(extBtn, 'GUI 外部 Agent 胶囊按钮应挂载在 quickBar');
    extBtn.click();
    await new Promise((r) => setTimeout(r, 20));

    const menu = env.doc.getElementById('agy-ext-agent-menu');
    assert.ok(menu, '点击胶囊按钮应展开候选菜单');
    const codexOpt = menu.querySelector('[data-adapter-id="codex"]');
    assert.equal(codexOpt.getAttribute('data-available'), 'false');
    codexOpt.click();
    assert.ok(menu.querySelector('.agy-ext-menu-guide'), '不可用适配器应展开安装指引');
    assert.match(menu.querySelector('.agy-ext-menu-guide').textContent, /npm install -g @openai\/codex/);

    // 2. Typing #pi in editor filters menu and Enter selects Pi Agent -> opens Worktree bar
    extBtn.click();
    env.editor.textContent = '#pi';
    env.doc.dispatchEvent({ type: 'input', target: env.editor });
    await new Promise((r) => setTimeout(r, 15));
    const filteredMenu = env.doc.getElementById('agy-ext-agent-menu');
    assert.ok(filteredMenu, '输入 #pi 应弹出候选菜单');
    assert.equal(filteredMenu.querySelectorAll('.agy-ext-menu-item').length, 1);

    env.doc.dispatchEvent({ type: 'keydown', key: 'Enter', target: env.editor });
    await new Promise((r) => setTimeout(r, 25));

    const delBar = env.doc.getElementById('agy-delegation-bar');
    assert.ok(delBar, '选中外部 Agent 后应展开 Worktree 目标确认条');
    const wtSelect = delBar.querySelector('.agy-del-select');
    assert.equal(wtSelect.value, 'new', '默认应推荐新建隔离 Worktree');

    wtSelect.value = 'current';
    wtSelect.dispatchEvent({ type: 'change', target: wtSelect });
    assert.ok(env.doc.getElementById('agy-delegation-bar').querySelector('.agy-del-dirty-hint'), 'dirty 工作区复用当前应提示 RecoveryPoint');
    const wtSelect2 = env.doc.getElementById('agy-delegation-bar').querySelector('.agy-del-select');
    wtSelect2.value = 'new';
    wtSelect2.dispatchEvent({ type: 'change', target: wtSelect2 });

    // 3. Submit delegation via Enter -> must NOT send to native chat, creates isolated worktree, starts running bar + cancel
    env.editor.textContent = 'Refactor parser module';
    env.doc.dispatchEvent({ type: 'keydown', key: 'Enter', target: env.editor });
    await new Promise((r) => setTimeout(r, 35));

    assert.equal(env.getNativeSent().length, 0, '外部委派不得误发给原生主对话');
    assert.equal(createdWorktrees.length, 1, '默认新建隔离 Worktree 应调用 createWorktree');
    assert.equal(startedSessions.length, 1);
    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0].prompt, 'Refactor parser module');

    const runningBar = env.doc.getElementById('agy-delegation-bar');
    assert.ok(runningBar, '运行中应显示状态条');
    const cancelBtn = runningBar.querySelector('.agy-del-btn');
    assert.equal(cancelBtn.textContent, '取消委派');
    cancelBtn.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(cancelledSessions, ['ext-sess-1']);
  } finally {
    await env.stop();
  }
});

test('Open Artifact card injection, DOM keep-alive, sessionId isolation, viewer.openArtifactResult + fallback, and insertReferenceText', async () => {
  const env = createIntegratedComposerEnv({ initialSessionId: 'chat-sess-A' });
  const openedEnvelopes = [];

  await env.start();
  try {
    env.services.set('viewer', {
      openArtifactResult: async (envelope) => {
        openedEnvelopes.push(envelope);
        return { ok: true };
      }
    });

    const payloadA = {
      runId: 'run-A-1',
      sessionId: 'ext-1',
      chatSessionId: 'chat-sess-A',
      adapterId: 'pi',
      title: 'Parser Refactor',
      status: 'completed',
      summary: 'Refactored parser with sk-secret12345678901234567890 redacted',
      changedFiles: ['src/parser.js', 'test/parser.test.js'],
      diffStat: { filesChanged: 2, additions: 40, deletions: 12, summary: '2 files (+40/-12)' },
      branch: 'agy-agent/pi-1',
      worktreePath: '/tmp/wt-pi-1'
    };
    env.emitEvent('host:agent-handoff-completed@1', payloadA);
    env.emitEvent('host:agent-handoff-completed@1', payloadA);
    await new Promise((r) => setTimeout(r, 25));

    // Verify zero-pollution storage redacted secret and persisted card
    const stored = env.storageData.get('handoff-cards.json');
    assert.ok(stored && stored.items.length === 1);
    assert.ok(!stored.items[0].summary.includes('sk-secret12345678901234567890'), '私有存储中的摘要应已脱敏');

    let cards = env.chatList.querySelectorAll('.agy-handoff-card');
    assert.equal(cards.length, 1, '同一 runId 应幂等去重');

    cards[0].querySelector('[data-handoff-action="open"]').click();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(openedEnvelopes.length, 1);
    assert.equal(openedEnvelopes[0].runId, 'run-A-1');

    cards[0].querySelector('[data-handoff-action="reference"]').click();
    assert.match(env.editor.textContent, /\[Handoff: pi · completed\]/);
    assert.equal(env.getNativeSent().length, 0);

    const composerSvc = env.services.get('composer');
    const refRes = composerSvc.insertReferenceText('Custom ref line');
    assert.equal(refRes.ok, true);
    assert.equal(env.editor.textContent, 'Custom ref line');
    assert.equal(env.getNativeSent().length, 0);

    // Switch sessionId -> cards from chat-sess-A must not bleed into chat-sess-B
    env.setSessionId('chat-sess-B');
    env.emitEvent('host:agent-handoff-completed@1', {
      runId: 'run-B-1',
      sessionId: 'ext-2',
      chatSessionId: 'chat-sess-B',
      adapterId: 'claude',
      title: 'Session B Task',
      status: 'completed',
      summary: 'Completed B'
    });
    await new Promise((r) => setTimeout(r, 25));

    cards = env.chatList.querySelectorAll('.agy-handoff-card');
    assert.equal(cards.length, 1);
    assert.equal(cards[0].getAttribute('data-agy-handoff-run-id'), 'run-B-1');

    // Remove viewer service -> clicking Open falls back to inline preview
    env.services.delete('viewer');
    cards[0].querySelector('[data-handoff-action="open"]').click();
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(cards[0].querySelector('.agy-handoff-fallback'), '无 viewer 时应降级为卡片内折叠展开区');
  } finally {
    await env.stop();
  }
});

test('ApprovalQueue integration: autoAccept toggle policy, fingerprint dedupe, safe replay verification, fail-closed, and native click cancel', async () => {
  const approvalRequests = [];
  const approvalCancels = [];
  const highRiskEvents = [];
  let nextDecision = 'approved';

  const env = createIntegratedComposerEnv({
    initialSessionId: 'sess-app-1',
    approvals: {
      request: async (input) => {
        const id = `apr-${approvalRequests.length + 1}`;
        approvalRequests.push({ id, input });
        return { approvalId: id, status: 'pending' };
      },
      waitForDecision: async (id) => {
        if (nextDecision === 'pending_manual') {
          await new Promise((r) => setTimeout(r, 80));
          return { approvalId: id, status: 'cancelled' };
        }
        return {
          approvalId: id,
          status: nextDecision,
          resolution: { decision: nextDecision, actor: 'hubert', channel: 'pwa' }
        };
      },
      cancel: async (approvalId, input) => {
        approvalCancels.push({ approvalId, input });
        return { approvalId, status: 'cancelled' };
      }
    }
  });

  await env.start();
  try {
    env.onEvent('composer:high-risk-detected@1', (e) => highRiskEvents.push(e));
    const composerSvc = env.services.get('composer');

    function makeActionBtn(cmdText) {
      const wrap = env.doc.createElement('div');
      const code = env.doc.createElement('code');
      code.textContent = cmdText;
      const btn = env.doc.createElement('button');
      btn.textContent = 'Run';
      let clickedCount = 0;
      btn.addEventListener('click', () => { clickedCount += 1; });
      wrap.appendChild(code);
      wrap.appendChild(btn);
      env.chatList.appendChild(wrap);
      return { wrap, code, btn, getClicked: () => clickedCount };
    }

    // 1. Default autoAccept=false & pushHighRiskWithoutAutoAccept=false -> emits event, does NOT push
    const b1 = makeActionBtn('rm -rf /tmp/foo');
    composerSvc.evaluateActionApproval(b1.btn, 'rm -rf /tmp/foo');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(highRiskEvents.length, 1);
    assert.equal(approvalRequests.length, 0);
    assert.equal(b1.getClicked(), 0);

    // 2. autoAccept=true -> pushes to ApprovalQueue; approved + matching context -> triggers .click()
    await composerSvc.updateSettings({ autoAccept: true, pushHighRiskToApprovalQueue: true });
    nextDecision = 'approved';
    const b2 = makeActionBtn('rm -rf /tmp/bar');
    composerSvc.evaluateActionApproval(b2.btn, 'rm -rf /tmp/bar');
    composerSvc.evaluateActionApproval(b2.btn, 'rm -rf /tmp/bar');
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(approvalRequests.length, 1, '同一按钮指纹应去重');
    assert.equal(approvalRequests[0].input.actionType, 'composer.auto_accept_high_risk');
    assert.equal(approvalRequests[0].input.riskLevel, 'critical');
    assert.equal(b2.getClicked(), 1, '跨端批准且校验一致时应触发原生按钮点击');

    // 3. autoAccept=false + pushHighRiskWithoutAutoAccept=true -> pushes; rejected -> fail-closed
    await composerSvc.updateSettings({ autoAccept: false, pushHighRiskWithoutAutoAccept: true });
    nextDecision = 'rejected';
    const b3 = makeActionBtn('git reset --hard HEAD~1');
    composerSvc.evaluateActionApproval(b3.btn, 'git reset --hard HEAD~1');
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(approvalRequests.length, 2);
    assert.equal(b3.getClicked(), 0, '拒绝审批必须 fail-closed 不触发点击');

    // 4. Safe replay check rejects text drift & session change
    assert.equal(
      verifyApprovalReplay({
        requestedSessionId: 'sess-1',
        currentSessionId: 'sess-2',
        buttonEl: b3.btn,
        requestedContextText: 'git reset --hard',
        currentContextText: 'git reset --hard'
      }).ok,
      false
    );
    assert.equal(
      verifyApprovalReplay({
        requestedSessionId: 'sess-1',
        currentSessionId: 'sess-1',
        buttonEl: b3.btn,
        requestedContextText: 'git reset --hard',
        currentContextText: 'rm -rf /'
      }).ok,
      false
    );

    // 5. Desktop native manual click -> auto-cancels ApprovalQueue
    nextDecision = 'pending_manual';
    const b4 = makeActionBtn('sudo rm -rf /var/tmp/x');
    composerSvc.evaluateActionApproval(b4.btn, 'sudo rm -rf /var/tmp/x');
    await new Promise((r) => setTimeout(r, 15));
    b4.btn.click();
    await new Promise((r) => setTimeout(r, 25));
    assert.ok(approvalCancels.length >= 1, '桌面原生手动点击后应自动 cancel 消警');
  } finally {
    await env.stop();
  }
});

test('external-agent & handoff UI satisfies Playwright viewport geometry invariants across 1280x800 and 1024x680', async (t) => {
  const pw = loadPlaywright();
  if (!pw) {
    t.skip('playwright not installed');
    return;
  }
  const browser = await pw.chromium.launch({ headless: true });
  try {
    for (const vp of [{ width: 1280, height: 800 }, { width: 1024, height: 680 }]) {
      const page = await browser.newPage({ viewport: vp });
      await page.setContent(`
        <!doctype html>
        <html data-agy-theme="dark">
          <head><style>${COMPOSER_STYLES}</style></head>
          <body style="margin:0;padding:16px;background:#09090b;">
            <div style="max-width:760px;margin:0 auto;position:relative;">
              <div class="agy-handoff-cards-container">
                <div class="agy-handoff-card">
                  <div class="agy-handoff-card-head">
                    <div class="agy-handoff-card-title"><span>Parser Refactor</span><span class="agy-handoff-badge">pi</span><span class="agy-handoff-badge">completed</span></div>
                  </div>
                  <div class="agy-handoff-summary">Completed refactor cleanly across 2 files.</div>
                  <div class="agy-handoff-meta">
                    <span>2 files (+40/-12) · agy-agent/pi-1</span>
                    <div class="agy-handoff-actions">
                      <button class="agy-handoff-btn" data-variant="primary">Open</button>
                      <button class="agy-handoff-btn">引用精简摘要</button>
                    </div>
                  </div>
                </div>
              </div>
              <div id="agy-delegation-bar">
                <div class="agy-del-left">
                  <span class="agy-del-agent-pill">#pi · Pi Agent</span>
                  <select class="agy-del-select"><option>新建隔离 Worktree（推荐）</option></select>
                </div>
                <button class="agy-del-btn">切回主对话</button>
              </div>
              <div id="agy-quick-capsule-bar">
                <button class="agy-ext-agent-trigger">外部 Agent</button>
                <div id="agy-ext-agent-menu">
                  <div class="agy-ext-menu-header"><span>外部 CLI Agent</span><span>↑↓ · Enter</span></div>
                  <button class="agy-ext-menu-item" data-active="true"><div class="agy-ext-menu-item-main"><div class="agy-ext-menu-title">Pi Agent</div></div><span class="agy-ext-menu-badge">可用</span></button>
                </div>
              </div>
            </div>
          </body>
        </html>
      `);
      const metrics = await page.evaluate(() => {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const overflowX = document.documentElement.scrollWidth > vw;
        const card = document.querySelector('.agy-handoff-card').getBoundingClientRect();
        const bar = document.getElementById('agy-delegation-bar').getBoundingClientRect();
        return { vw, vh, overflowX, cardRight: card.right, barRight: bar.right };
      });
      assert.equal(metrics.overflowX, false, `${vp.width}x${vp.height} 不得出现水平滚动条`);
      assert.ok(metrics.cardRight <= metrics.vw, `${vp.width}x${vp.height} 卡片不得超出视口`);
      assert.ok(metrics.barRight <= metrics.vw, `${vp.width}x${vp.height} 确认条不得超出视口`);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
