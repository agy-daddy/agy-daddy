(function (root) {
  'use strict';

  function createSpinner(doc) {
    const sp = doc.createElement('span');
    sp.className = 'ag-spinner';
    return sp;
  }

  function formatStatusLabel(status) {
    switch (status) {
      case 'running': return '运行中...';
      case 'completed': return '已完成';
      case 'cancelled': return '已取消';
      case 'timed_out': return '已超时';
      case 'stopped': return '已停止';
      case 'error': return '出错';
      default: return '空闲';
    }
  }

  function formatStatusTone(status) {
    switch (status) {
      case 'running': return 'accent';
      case 'completed': return 'ok';
      case 'cancelled':
      case 'stopped': return 'muted';
      case 'timed_out':
      case 'error': return 'danger';
      default: return 'muted';
    }
  }

  function pickLabel(val, fallback = '') {
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (val && typeof val === 'object') {
      return String(val['zh-CN'] || val.en || Object.values(val)[0] || fallback);
    }
    return fallback;
  }

  function pickSteps(steps) {
    if (Array.isArray(steps)) {
      return steps.map((s) => String(s || '').trim()).filter(Boolean);
    }
    if (steps && typeof steps === 'object') {
      const candidate = steps['zh-CN'] || steps.en || Object.values(steps).find((v) => Array.isArray(v));
      if (Array.isArray(candidate)) {
        return candidate.map((s) => String(s || '').trim()).filter(Boolean);
      }
    }
    return [];
  }

  async function copyTextSafe(doc, text, customCopyFn) {
    const payload = String(text || '');
    if (!payload) return false;
    if (typeof customCopyFn === 'function') {
      try {
        const ok = await customCopyFn(payload);
        return ok !== false;
      } catch {
        return false;
      }
    }
    try {
      const nav = doc?.defaultView?.navigator || root?.navigator;
      if (nav?.clipboard && typeof nav.clipboard.writeText === 'function') {
        await nav.clipboard.writeText(payload);
        return true;
      }
    } catch {}
    try {
      if (doc && typeof doc.createElement === 'function' && doc.body && typeof doc.execCommand === 'function') {
        const ta = doc.createElement('textarea');
        ta.value = payload;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        doc.body.appendChild(ta);
        if (typeof ta.select === 'function') ta.select();
        const ok = doc.execCommand('copy');
        if (typeof ta.remove === 'function') ta.remove();
        else if (typeof doc.body.removeChild === 'function') doc.body.removeChild(ta);
        return Boolean(ok);
      }
    } catch {}
    return false;
  }

  function collectContextItemsFromDoc(doc) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return [];
    const items = [];
    const seen = new Set();
    const candidates = doc.querySelectorAll(
      '[data-testid="turn-cards-container"] [data-testid="agent-response"], ' +
      '[data-testid="turn-cards-container"] [data-testid="user-message"], ' +
      '[data-testid="turn-cards-container"] > div, ' +
      '[data-testid="autoscroll-viewport"] [data-testid="agent-response"], ' +
      '[data-testid="autoscroll-viewport"] [data-testid="user-message"]'
    );
    let idx = 0;
    for (const el of Array.from(candidates || [])) {
      const raw = String(el?.innerText || el?.textContent || '').trim();
      if (!raw || raw.length < 2) continue;
      if (el.closest?.('#agy-daddy-host, [data-agy-surface]')) continue;
      const key = raw.slice(0, 120);
      if (seen.has(key)) continue;
      seen.add(key);
      idx += 1;
      const testId = String(el.getAttribute?.('data-testid') || '');
      const role = testId.includes('user') ? 'user' : 'assistant';
      items.push({
        id: `ctx-${idx}`,
        role,
        label: role === 'user' ? `用户消息 #${idx}` : `助手回复 #${idx}`,
        text: raw.slice(0, 4000)
      });
      if (items.length >= 20) break;
    }
    return items;
  }

  function mountExternalAgentsPanel(panelBodyEl, ctx = {}) {
    const doc = ctx.doc || panelBodyEl?.ownerDocument || root?.document;
    if (!doc || !panelBodyEl) return () => {};

    const state = {
      adapters: Array.isArray(ctx.initialAdapters) ? [...ctx.initialAdapters] : [],
      selectedAdapterId: '',
      session: ctx.initialSession || null,
      contextItems: [],
      selectedContextIds: new Set(), // 默认不含全部历史（全部不勾选）
      prompt: '',
      loading: false,
      busy: false,
      error: '',
      backfillNotice: '',
      installCopyNotice: '',
      pollTimer: null,
      lastSeq: 0,
      disposed: false
    };

    if (state.adapters.length > 0) {
      state.selectedAdapterId = state.adapters[0].fullId || state.adapters[0].id;
    }

    const wrap = doc.createElement('div');
    wrap.id = 'agy-external-agents-panel';
    wrap.className = 'ag-sv-stack';
    panelBodyEl.appendChild(wrap);

    function stopPolling() {
      if (state.pollTimer) {
        clearInterval(state.pollTimer);
        state.pollTimer = null;
      }
    }

    async function pollOnce() {
      if (state.disposed || !state.session?.sessionId || typeof ctx.pollSession !== 'function') return;
      try {
        const res = await ctx.pollSession(state.session.sessionId, state.lastSeq);
        if (state.disposed || !res?.session) return;
        state.session = res.session;
        if (typeof res.session.nextSeq === 'number') {
          state.lastSeq = res.session.nextSeq;
        }
        if (state.session.status !== 'running') {
          stopPolling();
        }
        render();
      } catch {}
    }

    function ensurePolling() {
      if (state.disposed || state.pollTimer || state.session?.status !== 'running') return;
      state.pollTimer = setInterval(() => {
        void pollOnce();
      }, 250);
    }

    async function refreshState() {
      if (typeof ctx.fetchState !== 'function') return;
      state.loading = true;
      state.error = '';
      state.installCopyNotice = '';
      render();
      try {
        const res = await ctx.fetchState();
        if (state.disposed) return;
        state.adapters = Array.isArray(res?.adapters) ? res.adapters : [];
        if (!state.selectedAdapterId || !state.adapters.some((a) => (a.fullId || a.id) === state.selectedAdapterId)) {
          state.selectedAdapterId = state.adapters[0] ? (state.adapters[0].fullId || state.adapters[0].id) : '';
        }
      } catch (err) {
        if (!state.disposed) state.error = err?.message || String(err);
      } finally {
        if (!state.disposed) {
          state.loading = false;
          render();
        }
      }
    }

    async function handleSend() {
      const promptText = state.prompt.trim();
      if (!promptText || !state.selectedAdapterId || state.busy) return;
      if (typeof ctx.sendMessage !== 'function') return;
      const selectedCtx = state.contextItems.filter((item) => state.selectedContextIds.has(item.id));
      state.busy = true;
      state.error = '';
      state.backfillNotice = '';
      render();
      try {
        const sendPromise = ctx.sendMessage({
          sessionId: state.session?.sessionId || undefined,
          adapterId: state.selectedAdapterId,
          prompt: promptText,
          contextItems: selectedCtx
        });
        const res = await sendPromise;
        if (state.disposed) return;
        if (res?.session) {
          state.session = res.session;
          state.lastSeq = res.session.eventSeq || 0;
          if (state.session.status === 'running') ensurePolling();
        }
      } catch (err) {
        if (!state.disposed) state.error = err?.message || String(err);
      } finally {
        if (!state.disposed) {
          state.busy = false;
          render();
        }
      }
    }

    async function handleCancel() {
      if (!state.session?.sessionId || typeof ctx.cancelSession !== 'function') return;
      try {
        const res = await ctx.cancelSession(state.session.sessionId);
        if (state.disposed) return;
        if (res?.session) state.session = res.session;
        stopPolling();
        render();
      } catch (err) {
        if (!state.disposed) {
          state.error = err?.message || String(err);
          render();
        }
      }
    }

    async function handleStop() {
      if (!state.session?.sessionId || typeof ctx.stopSession !== 'function') return;
      try {
        const res = await ctx.stopSession(state.session.sessionId);
        if (state.disposed) return;
        if (res?.session) state.session = res.session;
        stopPolling();
        render();
      } catch (err) {
        if (!state.disposed) {
          state.error = err?.message || String(err);
          render();
        }
      }
    }

    function clearNode(node) {
      if (!node) return;
      if (typeof node.removeChild === 'function') {
        while (node.firstChild) node.removeChild(node.firstChild);
      } else {
        if (Array.isArray(node.children)) node.children.length = 0;
        node.textContent = '';
      }
    }

    function render() {
      if (state.disposed) return;
      clearNode(wrap);

      // 1. Adapter 选择区
      const adapterCard = doc.createElement('div');
      adapterCard.className = 'settings-card-box';
      const adapterHead = doc.createElement('div');
      adapterHead.className = 'ag-channels-row';
      adapterHead.style.justifyContent = 'space-between';
      const adapterLbl = doc.createElement('span');
      adapterLbl.className = 'ag-sv-row-title';
      adapterLbl.textContent = '外部 Agent 运行时';
      const refreshBtn = doc.createElement('button');
      refreshBtn.type = 'button';
      refreshBtn.id = 'agy-ext-agent-refresh-btn';
      refreshBtn.className = 'ag-btn';
      refreshBtn.textContent = state.loading ? '刷新中...' : '刷新';
      refreshBtn.disabled = state.loading;
      refreshBtn.addEventListener('click', () => { void refreshState(); });
      adapterHead.appendChild(adapterLbl);
      adapterHead.appendChild(refreshBtn);
      adapterCard.appendChild(adapterHead);

      if (state.adapters.length === 0) {
        const emptyHint = doc.createElement('div');
        emptyHint.id = 'agy-ext-agent-empty';
        emptyHint.className = 'ag-sv-row-desc';
        emptyHint.textContent = '暂无已注册的外部 Agent adapter。请在「插件管理」中启用 pi-agent 等外部 Agent 插件。';
        adapterCard.appendChild(emptyHint);
      } else {
        const select = doc.createElement('select');
        select.id = 'agy-ext-agent-adapter';
        select.className = 'ag-select';
        for (const a of state.adapters) {
          const opt = doc.createElement('option');
          const value = a.fullId || a.id;
          opt.value = value;
          opt.textContent = `${pickLabel(a.displayName, a.id)} (${value})`;
          if (value === state.selectedAdapterId) opt.selected = true;
          select.appendChild(opt);
        }
        select.addEventListener('change', () => {
          state.selectedAdapterId = select.value;
          state.session = null;
          state.lastSeq = 0;
          state.installCopyNotice = '';
          stopPolling();
          render();
        });
        adapterCard.appendChild(select);
      }

      const selectedAdapter = state.adapters.find((a) => (a.fullId || a.id) === state.selectedAdapterId) || null;
      const availability = selectedAdapter?.availability && typeof selectedAdapter.availability === 'object'
        ? selectedAdapter.availability
        : null;
      const isUnavailable = Boolean(availability?.checked && availability.available === false);

      if (availability?.checked) {
        const statusRow = doc.createElement('div');
        statusRow.className = 'ag-channels-row';
        statusRow.style.marginTop = '6px';
        statusRow.style.justifyContent = 'space-between';

        const availChip = doc.createElement('span');
        availChip.id = 'agy-ext-agent-availability-badge';
        availChip.className = 'ag-chip';
        availChip.setAttribute('data-tone', isUnavailable ? 'warn' : 'ok');
        availChip.textContent = isUnavailable
          ? `未检测到 CLI（${availability.command || 'unknown'}）`
          : `已就绪${availability.command ? `（${availability.command}）` : ''}`;
        if (availability.resolvedPath) {
          availChip.title = availability.resolvedPath;
        }
        statusRow.appendChild(availChip);
        adapterCard.appendChild(statusRow);
      }

      wrap.appendChild(adapterCard);

      if (isUnavailable) {
        const guide = selectedAdapter?.installGuide && typeof selectedAdapter.installGuide === 'object'
          ? selectedAdapter.installGuide
          : {};
        const checkedCmd = availability.command || selectedAdapter?.id || 'cli';
        const guideCard = doc.createElement('div');
        guideCard.id = 'agy-ext-agent-install-guide';
        guideCard.className = 'settings-card-box';
        guideCard.style.borderLeft = '3px solid var(--ag-ring-warn, #f59e0b)';

        const guideHead = doc.createElement('div');
        guideHead.className = 'ag-channels-row';
        guideHead.style.justifyContent = 'space-between';

        const guideTitle = doc.createElement('span');
        guideTitle.id = 'agy-ext-agent-install-title';
        guideTitle.className = 'ag-sv-row-title';
        guideTitle.textContent = pickLabel(guide.title, `未检测到 ${checkedCmd} CLI，请先安装`);
        guideHead.appendChild(guideTitle);

        const recheckBtn = doc.createElement('button');
        recheckBtn.type = 'button';
        recheckBtn.id = 'agy-ext-agent-recheck-btn';
        recheckBtn.className = 'ag-btn';
        recheckBtn.textContent = state.loading ? '检测中...' : '重新检测';
        recheckBtn.disabled = state.loading;
        recheckBtn.addEventListener('click', () => { void refreshState(); });
        guideHead.appendChild(recheckBtn);
        guideCard.appendChild(guideHead);

        const guideSummary = doc.createElement('div');
        guideSummary.id = 'agy-ext-agent-install-summary';
        guideSummary.className = 'ag-sv-row-desc';
        guideSummary.style.marginTop = '4px';
        guideSummary.textContent = pickLabel(
          guide.summary,
          `当前环境未找到可执行命令 ${checkedCmd}，请先按以下步骤在本机完成安装，然后点击「重新检测」。`
        );
        guideCard.appendChild(guideSummary);

        if (typeof guide.command === 'string' && guide.command.trim()) {
          const installCmd = guide.command.trim();
          const cmdPre = doc.createElement('pre');
          cmdPre.id = 'agy-ext-agent-install-cmd';
          cmdPre.className = 'ag-code-block';
          cmdPre.style.whiteSpace = 'pre-wrap';
          cmdPre.style.wordBreak = 'break-all';
          cmdPre.style.marginTop = '6px';
          cmdPre.textContent = installCmd;
          guideCard.appendChild(cmdPre);

          const cmdActions = doc.createElement('div');
          cmdActions.className = 'ag-channels-row';
          cmdActions.style.marginTop = '6px';
          const copyBtn = doc.createElement('button');
          copyBtn.type = 'button';
          copyBtn.id = 'agy-ext-agent-copy-cmd-btn';
          copyBtn.className = 'ag-btn ag-btn-primary';
          copyBtn.textContent = '复制安装命令';
          copyBtn.addEventListener('click', () => {
            void copyTextSafe(doc, installCmd, ctx.copyText).then((ok) => {
              if (state.disposed) return;
              state.installCopyNotice = ok
                ? '已复制安装命令，请打开终端粘贴并回车执行'
                : '自动复制失败，请手动选中上方命令复制';
              render();
            });
          });
          cmdActions.appendChild(copyBtn);
          guideCard.appendChild(cmdActions);

          if (state.installCopyNotice) {
            const copyNotice = doc.createElement('div');
            copyNotice.id = 'agy-ext-agent-copy-notice';
            copyNotice.className = 'ag-sv-row-desc';
            copyNotice.style.marginTop = '4px';
            copyNotice.textContent = state.installCopyNotice;
            guideCard.appendChild(copyNotice);
          }
        }

        const steps = pickSteps(guide.steps);
        if (steps.length > 0) {
          const ol = doc.createElement('ol');
          ol.id = 'agy-ext-agent-install-steps';
          ol.className = 'ag-sv-row-desc';
          ol.style.margin = '8px 0 0 18px';
          ol.style.padding = '0';
          ol.style.display = 'flex';
          ol.style.flexDirection = 'column';
          ol.style.gap = '4px';
          for (const stepText of steps) {
            const li = doc.createElement('li');
            li.textContent = stepText;
            ol.appendChild(li);
          }
          guideCard.appendChild(ol);
        }

        const checkedLine = doc.createElement('div');
        checkedLine.id = 'agy-ext-agent-install-checked';
        checkedLine.className = 'ag-sv-row-desc';
        checkedLine.style.marginTop = '6px';
        checkedLine.textContent = `当前检测命令：${checkedCmd}`;
        guideCard.appendChild(checkedLine);

        wrap.appendChild(guideCard);
      }

      // 2. 上下文交接区（默认不含全部历史）
      const ctxCard = doc.createElement('div');
      ctxCard.className = 'settings-card-box';
      const ctxHead = doc.createElement('div');
      ctxHead.className = 'ag-channels-row';
      ctxHead.style.justifyContent = 'space-between';
      const ctxTitle = doc.createElement('span');
      ctxTitle.className = 'ag-sv-row-title';
      ctxTitle.textContent = `上下文交接（已选 ${state.selectedContextIds.size} 条，默认不含全部历史）`;
      const ctxBtns = doc.createElement('div');
      ctxBtns.className = 'ag-channels-row';
      const readCtxBtn = doc.createElement('button');
      readCtxBtn.type = 'button';
      readCtxBtn.id = 'agy-ext-agent-read-ctx-btn';
      readCtxBtn.className = 'ag-btn';
      readCtxBtn.textContent = '读取当前会话片段';
      readCtxBtn.addEventListener('click', () => {
        const items = typeof ctx.collectContext === 'function'
          ? ctx.collectContext()
          : collectContextItemsFromDoc(doc);
        state.contextItems = Array.isArray(items) ? items : [];
        state.selectedContextIds.clear(); // 默认全部不勾选
        render();
      });
      ctxBtns.appendChild(readCtxBtn);
      if (state.selectedContextIds.size > 0) {
        const clearCtxBtn = doc.createElement('button');
        clearCtxBtn.type = 'button';
        clearCtxBtn.id = 'agy-ext-agent-clear-ctx-btn';
        clearCtxBtn.className = 'ag-btn';
        clearCtxBtn.textContent = '清空勾选';
        clearCtxBtn.addEventListener('click', () => {
          state.selectedContextIds.clear();
          render();
        });
        ctxBtns.appendChild(clearCtxBtn);
      }
      ctxHead.appendChild(ctxTitle);
      ctxHead.appendChild(ctxBtns);
      ctxCard.appendChild(ctxHead);

      if (state.contextItems.length > 0) {
        const list = doc.createElement('div');
        list.id = 'agy-ext-agent-ctx-list';
        list.className = 'ag-sv-stack';
        list.style.maxHeight = '140px';
        list.style.overflowY = 'auto';
        for (const item of state.contextItems) {
          const lbl = doc.createElement('label');
          lbl.className = 'ag-toggle-label';
          lbl.style.display = 'flex';
          lbl.style.alignItems = 'flex-start';
          lbl.style.gap = '6px';
          const cb = doc.createElement('input');
          cb.type = 'checkbox';
          cb.setAttribute('data-ctx-id', item.id);
          cb.checked = state.selectedContextIds.has(item.id);
          cb.addEventListener('change', () => {
            if (cb.checked) state.selectedContextIds.add(item.id);
            else state.selectedContextIds.delete(item.id);
            ctxTitle.textContent = `上下文交接（已选 ${state.selectedContextIds.size} 条，默认不含全部历史）`;
          });
          const txt = doc.createElement('span');
          txt.className = 'ag-sv-row-desc';
          const preview = String(item.text || '').replace(/\s+/g, ' ').slice(0, 72);
          txt.textContent = `[${item.label || item.role || 'context'}] ${preview}`;
          lbl.appendChild(cb);
          lbl.appendChild(txt);
          list.appendChild(lbl);
        }
        ctxCard.appendChild(list);
      }
      wrap.appendChild(ctxCard);

      // 3. 任务输入与控制区
      const taskCard = doc.createElement('div');
      taskCard.className = 'settings-card-box';
      const textarea = doc.createElement('textarea');
      textarea.id = 'agy-ext-agent-prompt';
      textarea.className = 'ag-input';
      textarea.rows = 3;
      textarea.placeholder = '输入要交给外部 Agent 的任务...';
      textarea.value = state.prompt;
      textarea.addEventListener('input', () => {
        state.prompt = textarea.value;
      });
      taskCard.appendChild(textarea);

      const actionRow = doc.createElement('div');
      actionRow.className = 'ag-channels-row';
      actionRow.style.marginTop = '8px';

      const isRunning = state.session?.status === 'running' || state.busy;
      const sendBtn = doc.createElement('button');
      sendBtn.type = 'button';
      sendBtn.id = 'agy-ext-agent-send-btn';
      sendBtn.className = 'ag-btn ag-btn-primary';
      sendBtn.textContent = isRunning ? '执行中...' : '发送任务';
      sendBtn.disabled = !state.selectedAdapterId || isRunning;
      sendBtn.addEventListener('click', () => { void handleSend(); });
      actionRow.appendChild(sendBtn);

      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.id = 'agy-ext-agent-cancel-btn';
      cancelBtn.className = 'ag-btn';
      cancelBtn.textContent = '取消';
      cancelBtn.disabled = !state.session?.sessionId || !isRunning;
      cancelBtn.addEventListener('click', () => { void handleCancel(); });
      actionRow.appendChild(cancelBtn);

      const stopBtn = doc.createElement('button');
      stopBtn.type = 'button';
      stopBtn.id = 'agy-ext-agent-stop-btn';
      stopBtn.className = 'ag-btn';
      stopBtn.textContent = '停止会话';
      stopBtn.disabled = !state.session?.sessionId;
      stopBtn.addEventListener('click', () => { void handleStop(); });
      actionRow.appendChild(stopBtn);

      taskCard.appendChild(actionRow);
      wrap.appendChild(taskCard);

      // 4. 流式输出与一键回填区
      const outCard = doc.createElement('div');
      outCard.className = 'settings-card-box';
      const outHead = doc.createElement('div');
      outHead.className = 'ag-channels-row';
      outHead.style.justifyContent = 'space-between';

      const statusChip = doc.createElement('span');
      statusChip.id = 'agy-ext-agent-status';
      statusChip.className = 'ag-chip';
      const status = state.session?.status || (state.busy ? 'running' : 'idle');
      statusChip.setAttribute('data-tone', formatStatusTone(status));
      if (status === 'running') statusChip.appendChild(createSpinner(doc));
      const statusTxt = doc.createElement('span');
      statusTxt.textContent = formatStatusLabel(status);
      statusChip.appendChild(statusTxt);
      outHead.appendChild(statusChip);

      const outputText = String(state.session?.outputText || '');
      const backfillBtn = doc.createElement('button');
      backfillBtn.type = 'button';
      backfillBtn.id = 'agy-ext-agent-backfill-btn';
      backfillBtn.className = 'ag-btn';
      backfillBtn.textContent = '回填到输入框';
      backfillBtn.disabled = !outputText.trim();
      backfillBtn.addEventListener('click', () => {
        if (!outputText.trim()) return;
        const ok = typeof ctx.onBackfillComposer === 'function' ? ctx.onBackfillComposer(outputText) : false;
        state.backfillNotice = ok ? '已回填到 Antigravity 输入框' : '未找到输入框（composer.editor）';
        render();
      });
      outHead.appendChild(backfillBtn);
      outCard.appendChild(outHead);

      if (state.error || state.session?.error) {
        const errBox = doc.createElement('div');
        errBox.id = 'agy-ext-agent-error';
        errBox.className = 'ag-sv-row-desc';
        errBox.textContent = state.error || state.session?.error;
        outCard.appendChild(errBox);
      }

      if (state.backfillNotice) {
        const noticeBox = doc.createElement('div');
        noticeBox.id = 'agy-ext-agent-notice';
        noticeBox.className = 'ag-sv-row-desc';
        noticeBox.textContent = state.backfillNotice;
        outCard.appendChild(noticeBox);
      }

      const pre = doc.createElement('pre');
      pre.id = 'agy-ext-agent-output';
      pre.className = 'ag-code-block';
      pre.style.whiteSpace = 'pre-wrap';
      pre.style.wordBreak = 'break-word';
      pre.style.maxHeight = '260px';
      pre.style.overflowY = 'auto';
      pre.textContent = outputText || '（暂无输出）';
      outCard.appendChild(pre);
      wrap.appendChild(outCard);
    }

    render();
    if (typeof ctx.fetchState === 'function' && state.adapters.length === 0) {
      void refreshState();
    }

    return () => {
      state.disposed = true;
      stopPolling();
    };
  }

  const exported = {
    mountExternalAgentsPanel,
    collectContextItemsFromDoc
  };

  if (root) {
    root.__AGYExternalAgentsUI = exported;
  }
  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
