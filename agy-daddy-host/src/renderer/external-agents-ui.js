(function (root) {
  'use strict';

  function createSpinner(doc) {
    const sp = doc.createElement('span');
    sp.className = 'ag-spinner';
    return sp;
  }

  function isEnLocale(locale) {
    const s = String(locale || '').trim().toLowerCase();
    return Boolean(s) && !s.startsWith('zh');
  }

  function formatStatusLabel(status, locale = '') {
    const en = isEnLocale(locale);
    switch (status) {
      case 'running': return en ? 'Running...' : '运行中...';
      case 'completed': return en ? 'Completed' : '已完成';
      case 'cancelled': return en ? 'Cancelled' : '已取消';
      case 'timed_out': return en ? 'Timed out' : '已超时';
      case 'stopped': return en ? 'Stopped' : '已停止';
      case 'error': return en ? 'Error' : '出错';
      default: return en ? 'Idle' : '空闲';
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

  function pickLabel(val, fallback = '', locale = '') {
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (val && typeof val === 'object') {
      if (locale && val[locale]) return String(val[locale]);
      if (isEnLocale(locale)) {
        return String(val.en || val['en-US'] || val['zh-CN'] || Object.values(val)[0] || fallback);
      }
      return String(val['zh-CN'] || val.en || Object.values(val)[0] || fallback);
    }
    return fallback;
  }

  function pickSteps(steps, locale = '') {
    if (Array.isArray(steps)) {
      return steps.map((s) => String(s || '').trim()).filter(Boolean);
    }
    if (steps && typeof steps === 'object') {
      const candidate = (locale && Array.isArray(steps[locale]) ? steps[locale] : null)
        || (isEnLocale(locale) ? (steps.en || steps['en-US'] || steps['zh-CN']) : (steps['zh-CN'] || steps.en))
        || Object.values(steps).find((v) => Array.isArray(v));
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

  function collectContextItemsFromDoc(doc, locale = '') {
    if (!doc || typeof doc.querySelectorAll !== 'function') return [];
    const en = isEnLocale(locale);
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
        label: role === 'user' ? (en ? `User message #${idx}` : `用户消息 #${idx}`) : (en ? `Assistant reply #${idx}` : `助手回复 #${idx}`),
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
      locale: String(ctx.locale || root?.__AGYHostLocale || 'zh-CN'),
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
      binPathDraft: '',
      binPathExpanded: false,
      binPathSaving: false,
      binPathBrowsing: false,
      binPathError: '',
      binPathNotice: '',
      pollTimer: null,
      lastSeq: 0,
      disposed: false
    };

    function syncBinPathDraftFromSelected() {
      const sel = state.adapters.find((a) => (a.fullId || a.id) === state.selectedAdapterId) || null;
      state.binPathDraft = String(sel?.availability?.configuredBinPath || '');
    }

    if (state.adapters.length > 0) {
      state.selectedAdapterId = state.adapters[0].fullId || state.adapters[0].id;
      syncBinPathDraftFromSelected();
    }

    const wrap = doc.createElement('div');
    wrap.id = 'agy-external-agents-panel';
    wrap.className = 'ag-sv-stack';
    panelBodyEl.appendChild(wrap);

    const L = (zh, en) => (isEnLocale(state.locale) ? en : zh);
    let unsubLocale = null;
    if (typeof ctx.subscribeLocale === 'function') {
      unsubLocale = ctx.subscribeLocale((nextVal) => {
        if (state.disposed) return;
        const nextLoc = typeof nextVal === 'string'
          ? nextVal
          : String(nextVal?.bcp47 || nextVal?.locale || nextVal?.lang || '').trim();
        if (nextLoc && nextLoc !== state.locale) {
          state.locale = nextLoc;
          render();
        }
      });
    }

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
        syncBinPathDraftFromSelected();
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
      adapterLbl.textContent = L('外部 Agent 运行时', 'External Agent Runtime');
      const refreshBtn = doc.createElement('button');
      refreshBtn.type = 'button';
      refreshBtn.id = 'agy-ext-agent-refresh-btn';
      refreshBtn.className = 'ag-btn';
      refreshBtn.textContent = state.loading ? L('刷新中...', 'Refreshing...') : L('刷新', 'Refresh');
      refreshBtn.disabled = state.loading;
      refreshBtn.addEventListener('click', () => { void refreshState(); });
      adapterHead.appendChild(adapterLbl);
      adapterHead.appendChild(refreshBtn);
      adapterCard.appendChild(adapterHead);

      if (state.adapters.length === 0) {
        const emptyHint = doc.createElement('div');
        emptyHint.id = 'agy-ext-agent-empty';
        emptyHint.className = 'ag-sv-row-desc';
        emptyHint.textContent = L(
          '暂无可用的外部 Agent。请在「通用」设置中启用 pi-agent 等外部 Agent 插件。',
          'No external agents available. Enable pi-agent or another external agent plugin in General settings.'
        );
        adapterCard.appendChild(emptyHint);
      } else {
        const select = doc.createElement('select');
        select.id = 'agy-ext-agent-adapter';
        select.className = 'ag-select';
        select.setAttribute('aria-label', L('选择外部 Agent 运行时', 'Select external agent runtime'));
        for (const a of state.adapters) {
          const opt = doc.createElement('option');
          const value = a.fullId || a.id;
          opt.value = value;
          opt.textContent = `${pickLabel(a.displayName, a.id, state.locale)} (${value})`;
          if (value === state.selectedAdapterId) opt.selected = true;
          select.appendChild(opt);
        }
        select.addEventListener('change', () => {
          state.selectedAdapterId = select.value;
          state.session = null;
          state.lastSeq = 0;
          state.installCopyNotice = '';
          state.binPathExpanded = false;
          state.binPathError = '';
          state.binPathNotice = '';
          syncBinPathDraftFromSelected();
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
      const binPathKey = String(availability?.configBinPathKey || '').trim();

      async function saveAndRecheckBinPath(nextPath) {
        if (!selectedAdapter || !binPathKey || typeof ctx.saveBinPath !== 'function' || state.binPathSaving) return;
        const normalized = String(nextPath ?? '').trim();
        state.binPathSaving = true;
        state.binPathError = '';
        state.binPathNotice = '';
        render();
        try {
          const res = await ctx.saveBinPath(selectedAdapter, normalized);
          if (state.disposed) return;
          if (res && res.ok === false) {
            state.binPathError = (Array.isArray(res.errors) && res.errors[0]) || res.error || L('保存路径失败', 'Failed to save path');
            state.binPathSaving = false;
            render();
            return;
          }
          state.binPathDraft = normalized;
          state.binPathNotice = normalized
            ? L('已保存路径并重新检测', 'Saved path and rechecked')
            : L('已恢复自动探测', 'Restored auto-detection');
          state.binPathSaving = false;
          await refreshState();
        } catch (err) {
          if (!state.disposed) {
            state.binPathError = err?.message || String(err);
            state.binPathSaving = false;
            render();
          }
        }
      }

      function renderBinPathEditor(container) {
        if (!binPathKey || typeof ctx.saveBinPath !== 'function') return;
        const editorBox = doc.createElement('div');
        editorBox.id = 'agy-ext-agent-binpath-section';
        editorBox.className = 'ag-ext-binpath-section';

        const lbl = doc.createElement('div');
        lbl.className = 'ag-sv-row-desc';
        lbl.style.marginBottom = '4px';
        lbl.textContent = L('手动指定可执行文件路径（留空则自动探测）：', 'Custom executable path (leave empty to auto-detect):');
        editorBox.appendChild(lbl);

        const inputRow = doc.createElement('div');
        inputRow.className = 'ag-channels-row';
        inputRow.style.gap = '6px';

        const pathInput = doc.createElement('input');
        pathInput.type = 'text';
        pathInput.id = 'agy-ext-agent-binpath-input';
        pathInput.className = 'ag-input';
        pathInput.style.flex = '1';
        pathInput.setAttribute('aria-label', L('外部 Agent 可执行文件路径', 'External agent executable path'));
        pathInput.placeholder = L(
          `输入 ${availability?.command || 'pi'} 绝对路径（如 /opt/homebrew/bin/pi）`,
          `Enter ${availability?.command || 'pi'} absolute path (e.g. /opt/homebrew/bin/pi)`
        );
        pathInput.value = state.binPathDraft;
        pathInput.disabled = state.binPathSaving || state.binPathBrowsing;
        pathInput.addEventListener('input', () => {
          state.binPathDraft = pathInput.value;
        });
        pathInput.addEventListener('keydown', (e) => {
          if (e?.key === 'Enter') {
            void saveAndRecheckBinPath(pathInput.value);
          }
        });
        inputRow.appendChild(pathInput);

        if (typeof ctx.browseExecutable === 'function') {
          const browseBtn = doc.createElement('button');
          browseBtn.type = 'button';
          browseBtn.id = 'agy-ext-agent-browse-btn';
          browseBtn.className = 'ag-btn';
          browseBtn.textContent = state.binPathBrowsing ? L('选择中...', 'Selecting...') : L('浏览选择', 'Browse');
          browseBtn.disabled = state.binPathSaving || state.binPathBrowsing;
          browseBtn.addEventListener('click', () => {
            void (async () => {
              state.binPathBrowsing = true;
              state.binPathError = '';
              render();
              try {
                const res = await ctx.browseExecutable({
                  prompt: L(`选择 ${availability?.command || 'CLI'} 可执行文件`, `Select ${availability?.command || 'CLI'} executable`)
                });
                if (state.disposed) return;
                if (res && res.ok === false) {
                  state.binPathError = res.error || L('选择路径失败', 'Failed to select path');
                  state.binPathBrowsing = false;
                  render();
                  return;
                }
                if (res && !res.cancelled && typeof res.path === 'string' && res.path.trim()) {
                  state.binPathDraft = res.path.trim();
                  state.binPathBrowsing = false;
                  await saveAndRecheckBinPath(state.binPathDraft);
                  return;
                }
              } catch (err) {
                if (!state.disposed) state.binPathError = err?.message || String(err);
              } finally {
                if (!state.disposed) {
                  state.binPathBrowsing = false;
                  render();
                }
              }
            })();
          });
          inputRow.appendChild(browseBtn);
        }
        editorBox.appendChild(inputRow);

        const btnRow = doc.createElement('div');
        btnRow.className = 'ag-channels-row';
        btnRow.style.gap = '6px';
        btnRow.style.marginTop = '6px';

        const saveBtn = doc.createElement('button');
        saveBtn.type = 'button';
        saveBtn.id = 'agy-ext-agent-save-binpath-btn';
        saveBtn.className = 'ag-btn ag-btn-primary';
        saveBtn.textContent = state.binPathSaving ? L('保存中...', 'Saving...') : L('保存并重新检测', 'Save & Recheck');
        saveBtn.disabled = state.binPathSaving || state.binPathBrowsing;
        saveBtn.addEventListener('click', () => {
          void saveAndRecheckBinPath(state.binPathDraft);
        });
        btnRow.appendChild(saveBtn);

        if (state.binPathDraft.trim() || availability?.configuredBinPath) {
          const clearBtn = doc.createElement('button');
          clearBtn.type = 'button';
          clearBtn.id = 'agy-ext-agent-clear-binpath-btn';
          clearBtn.className = 'ag-btn';
          clearBtn.textContent = L('清空恢复自动探测', 'Reset Auto-Detect');
          clearBtn.disabled = state.binPathSaving || state.binPathBrowsing;
          clearBtn.addEventListener('click', () => {
            void saveAndRecheckBinPath('');
          });
          btnRow.appendChild(clearBtn);
        }
        editorBox.appendChild(btnRow);

        if (state.binPathError) {
          const errEl = doc.createElement('div');
          errEl.id = 'agy-ext-agent-binpath-error';
          errEl.className = 'ag-ext-error-box';
          errEl.setAttribute('role', 'alert');
          errEl.textContent = state.binPathError;
          editorBox.appendChild(errEl);
        } else if (state.binPathNotice) {
          const okEl = doc.createElement('div');
          okEl.id = 'agy-ext-agent-binpath-notice';
          okEl.className = 'ag-ext-notice-box';
          okEl.setAttribute('aria-live', 'polite');
          okEl.textContent = state.binPathNotice;
          editorBox.appendChild(okEl);
        }

        container.appendChild(editorBox);
      }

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
          ? L(`未检测到 CLI（${availability.command || 'unknown'}）`, `CLI not found (${availability.command || 'unknown'})`)
          : L(`已就绪${availability.command ? `（${availability.command}）` : ''}`, `Ready${availability.command ? ` (${availability.command})` : ''}`);
        if (availability.resolvedPath) {
          availChip.title = availability.resolvedPath;
        }
        statusRow.appendChild(availChip);

        if (!isUnavailable && binPathKey && typeof ctx.saveBinPath === 'function') {
          const editPathBtn = doc.createElement('button');
          editPathBtn.type = 'button';
          editPathBtn.id = 'agy-ext-agent-edit-binpath-btn';
          editPathBtn.className = 'ag-btn';
          editPathBtn.textContent = state.binPathExpanded ? L('收起路径', 'Hide Path') : L('修改路径', 'Edit Path');
          editPathBtn.addEventListener('click', () => {
            state.binPathExpanded = !state.binPathExpanded;
            render();
          });
          statusRow.appendChild(editPathBtn);
        }
        adapterCard.appendChild(statusRow);

        if (!isUnavailable && availability.resolvedPath) {
          const pathLine = doc.createElement('div');
          pathLine.id = 'agy-ext-agent-resolved-path';
          pathLine.className = 'ag-sv-row-desc';
          pathLine.style.marginTop = '4px';
          pathLine.style.wordBreak = 'break-all';
          pathLine.textContent = L(`当前路径：${availability.resolvedPath}`, `Current path: ${availability.resolvedPath}`);
          adapterCard.appendChild(pathLine);
        }
        if (!isUnavailable && state.binPathExpanded) {
          renderBinPathEditor(adapterCard);
        }
      }

      wrap.appendChild(adapterCard);

      if (isUnavailable) {
        const guide = selectedAdapter?.installGuide && typeof selectedAdapter.installGuide === 'object'
          ? selectedAdapter.installGuide
          : {};
        const checkedCmd = availability.command || selectedAdapter?.id || 'cli';
        const guideCard = doc.createElement('div');
        guideCard.id = 'agy-ext-agent-install-guide';
        guideCard.className = 'settings-card-box ag-ext-install-guide';

        const guideHead = doc.createElement('div');
        guideHead.className = 'ag-channels-row';
        guideHead.style.justifyContent = 'space-between';

        const guideTitle = doc.createElement('span');
        guideTitle.id = 'agy-ext-agent-install-title';
        guideTitle.className = 'ag-sv-row-title';
        guideTitle.textContent = pickLabel(
          guide.title,
          L(`未检测到 ${checkedCmd} CLI，请先安装`, `${checkedCmd} CLI not found. Please install it first.`),
          state.locale
        );
        guideHead.appendChild(guideTitle);

        const recheckBtn = doc.createElement('button');
        recheckBtn.type = 'button';
        recheckBtn.id = 'agy-ext-agent-recheck-btn';
        recheckBtn.className = 'ag-btn';
        recheckBtn.textContent = state.loading ? L('检测中...', 'Checking...') : L('重新检测', 'Recheck');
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
          L(
            `当前环境未找到可执行命令 ${checkedCmd}，请先按以下步骤在本机完成安装，然后点击「重新检测」。`,
            `Executable command "${checkedCmd}" was not found. Follow the steps below to install it locally, then click "Recheck".`
          ),
          state.locale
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
          copyBtn.textContent = L('复制安装命令', 'Copy Install Command');
          copyBtn.addEventListener('click', () => {
            void copyTextSafe(doc, installCmd, ctx.copyText).then((ok) => {
              if (state.disposed) return;
              state.installCopyNotice = ok
                ? L('已复制安装命令，请打开终端粘贴并回车执行', 'Install command copied. Paste and run it in your terminal.')
                : L('自动复制失败，请手动选中上方命令复制', 'Copy failed. Please select and copy the command above manually.');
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

        const steps = pickSteps(guide.steps, state.locale);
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
        checkedLine.textContent = L(`当前检测命令：${checkedCmd}`, `Checked command: ${checkedCmd}`);
        guideCard.appendChild(checkedLine);

        renderBinPathEditor(guideCard);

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
      ctxTitle.textContent = L(
        `上下文交接（已选 ${state.selectedContextIds.size} 条，默认不含全部历史）`,
        `Context handoff (${state.selectedContextIds.size} selected, full history excluded by default)`
      );
      const ctxBtns = doc.createElement('div');
      ctxBtns.className = 'ag-channels-row';
      const readCtxBtn = doc.createElement('button');
      readCtxBtn.type = 'button';
      readCtxBtn.id = 'agy-ext-agent-read-ctx-btn';
      readCtxBtn.className = 'ag-btn';
      readCtxBtn.textContent = L('读取当前会话片段', 'Load Current Thread Snippets');
      readCtxBtn.addEventListener('click', () => {
        const items = typeof ctx.collectContext === 'function'
          ? ctx.collectContext()
          : collectContextItemsFromDoc(doc, state.locale);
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
        clearCtxBtn.textContent = L('清空勾选', 'Clear Selection');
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
            ctxTitle.textContent = L(
              `上下文交接（已选 ${state.selectedContextIds.size} 条，默认不含全部历史）`,
              `Context handoff (${state.selectedContextIds.size} selected, full history excluded by default)`
            );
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
      textarea.setAttribute('aria-label', L('输入要交给外部 Agent 的任务', 'Enter a task for the external agent'));
      textarea.placeholder = L('输入要交给外部 Agent 的任务...', 'Enter a task for the external agent...');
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
      sendBtn.textContent = isRunning ? L('执行中...', 'Running...') : L('发送任务', 'Send Task');
      sendBtn.disabled = !state.selectedAdapterId || isRunning;
      sendBtn.addEventListener('click', () => { void handleSend(); });
      actionRow.appendChild(sendBtn);

      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.id = 'agy-ext-agent-cancel-btn';
      cancelBtn.className = 'ag-btn';
      cancelBtn.textContent = L('取消', 'Cancel');
      cancelBtn.disabled = !state.session?.sessionId || !isRunning;
      cancelBtn.addEventListener('click', () => { void handleCancel(); });
      actionRow.appendChild(cancelBtn);

      const stopBtn = doc.createElement('button');
      stopBtn.type = 'button';
      stopBtn.id = 'agy-ext-agent-stop-btn';
      stopBtn.className = 'ag-btn';
      stopBtn.textContent = L('停止会话', 'Stop Session');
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
      statusTxt.textContent = formatStatusLabel(status, state.locale);
      statusChip.appendChild(statusTxt);
      outHead.appendChild(statusChip);

      const outputText = String(state.session?.outputText || '');
      const backfillBtn = doc.createElement('button');
      backfillBtn.type = 'button';
      backfillBtn.id = 'agy-ext-agent-backfill-btn';
      backfillBtn.className = 'ag-btn';
      backfillBtn.textContent = L('回填到输入框', 'Insert into Composer');
      backfillBtn.disabled = !outputText.trim();
      backfillBtn.addEventListener('click', () => {
        if (!outputText.trim()) return;
        const ok = typeof ctx.onBackfillComposer === 'function' ? ctx.onBackfillComposer(outputText) : false;
        state.backfillNotice = ok
          ? L('已回填到 Antigravity 输入框', 'Inserted into Antigravity composer')
          : L('未找到 Antigravity 输入框，请先打开一个对话窗口', 'Antigravity composer not found. Please open a chat window first.');
        render();
      });
      outHead.appendChild(backfillBtn);
      outCard.appendChild(outHead);

      if (state.error || state.session?.error) {
        const errBox = doc.createElement('div');
        errBox.id = 'agy-ext-agent-error';
        errBox.className = 'ag-ext-error-box';
        errBox.setAttribute('role', 'alert');
        errBox.textContent = state.error || state.session?.error;
        outCard.appendChild(errBox);
      }

      if (state.backfillNotice) {
        const noticeBox = doc.createElement('div');
        noticeBox.id = 'agy-ext-agent-notice';
        noticeBox.className = 'ag-ext-notice-box';
        noticeBox.setAttribute('aria-live', 'polite');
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
      pre.textContent = outputText || L('（暂无输出）', '(No output yet)');
      outCard.appendChild(pre);
      wrap.appendChild(outCard);
    }

    render();
    if (typeof ctx.fetchState === 'function' && state.adapters.length === 0) {
      void refreshState();
    }

    return () => {
      state.disposed = true;
      if (typeof unsubLocale === 'function') {
        try { unsubLocale(); } catch {}
      }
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
