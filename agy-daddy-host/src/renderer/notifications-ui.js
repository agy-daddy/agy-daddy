(function (root) {
  'use strict';

  function createSpinner(doc) {
    const sp = doc.createElement('span');
    sp.className = 'ag-spinner';
    return sp;
  }

  function isPlainObj(v) {
    return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  }

  function isEnLocale(locale) {
    const s = String(locale || '').trim().toLowerCase();
    return Boolean(s) && !s.startsWith('zh');
  }

  function formatEventLabel(ev, en) {
    if (!en) return ev?.label || ev?.id || '';
    if (ev?.labelEn) return ev.labelEn;
    switch (ev?.id) {
      case 'turn_completed': return 'Turn Completed';
      case 'waiting_approval': return 'Waiting Approval';
      case 'waiting_user_reply': return 'Waiting User Reply';
      case 'error': return 'Execution Error';
      default: return ev?.label || ev?.id || '';
    }
  }

  function renderNotificationsTab(ctx) {
    const {
      doc,
      body,
      notificationState,
      loading,
      hasBridge,
      busyChannelId,
      testingChannelId,
      testResults,
      drafts,
      searchQuery,
      locale,
      handlers
    } = ctx;
    const en = isEnLocale(locale || root?.__AGYHostLocale || 'zh-CN');
    const L = (zh, enText) => (en ? enText : zh);

    const wrap = doc.createElement('div');
    wrap.id = 'agy-notifications-panel';
    wrap.className = 'ag-sv-stack';

    const stateData = isPlainObj(notificationState) ? notificationState : {
      enabled: true,
      subscribedEvents: ['turn_completed', 'waiting_approval', 'waiting_user_reply', 'error'],
      eventTypes: [
        { id: 'turn_completed', label: L('回合结束', 'Turn Completed') },
        { id: 'waiting_approval', label: L('等待审批', 'Waiting Approval') },
        { id: 'waiting_user_reply', label: L('等待用户回复', 'Waiting User Reply') },
        { id: 'error', label: L('执行出错', 'Execution Error') }
      ],
      channels: [],
      recentLogs: []
    };

    const eventTypes = Array.isArray(stateData.eventTypes) ? stateData.eventTypes : [];
    const globalEvents = Array.isArray(stateData.subscribedEvents) ? stateData.subscribedEvents : [];

    // 1. 全局总开关与默认订阅事件
    const globalCard = doc.createElement('div');
    globalCard.id = 'agy-notify-global-card';
    globalCard.className = 'settings-card-box';

    const globalHeader = doc.createElement('div');
    globalHeader.className = 'settings-pref-row';

    const globalInfo = doc.createElement('div');
    globalInfo.className = 'ag-sv-row-info';
    const globalTitle = doc.createElement('span');
    globalTitle.className = 'ag-sv-row-title';
    globalTitle.textContent = L('任务状态通知', 'Task Status Notifications');
    const globalDesc = doc.createElement('span');
    globalDesc.className = 'ag-sv-row-desc';
    globalDesc.textContent = L(
      '在会话回合结束、等待审批或等待用户回复时推送提醒（默认仅含会话标识与标题，不发送对话正文）。',
      'Send alerts when a turn completes, awaits approval, or awaits user reply (includes session ID and title only by default, never conversation body).'
    );
    globalInfo.appendChild(globalTitle);
    globalInfo.appendChild(globalDesc);
    globalHeader.appendChild(globalInfo);

    const headerActions = doc.createElement('div');
    headerActions.className = 'ag-channels-row';

    if (loading) {
      const loadChip = doc.createElement('span');
      loadChip.className = 'ag-chip';
      loadChip.setAttribute('data-tone', 'muted');
      loadChip.appendChild(createSpinner(doc));
      const loadTxt = doc.createElement('span');
      loadTxt.textContent = L('加载配置中...', 'Loading config...');
      loadChip.appendChild(loadTxt);
      headerActions.appendChild(loadChip);
    }

    const globalToggleLbl = doc.createElement('label');
    globalToggleLbl.className = 'ag-toggle-label';
    const globalToggle = doc.createElement('input');
    globalToggle.type = 'checkbox';
    globalToggle.id = 'agy-notify-global-toggle';
    globalToggle.setAttribute('aria-label', L('启用或暂停任务状态通知', 'Enable or pause task status notifications'));
    globalToggle.checked = stateData.enabled !== false;
    globalToggle.disabled = !hasBridge || loading;
    globalToggle.addEventListener('change', () => {
      handlers.onSaveGlobal({ enabled: Boolean(globalToggle.checked) });
    });
    const globalToggleTxt = doc.createElement('span');
    globalToggleTxt.textContent = stateData.enabled !== false ? L('已启用', 'Enabled') : L('已暂停', 'Paused');
    globalToggleLbl.appendChild(globalToggle);
    globalToggleLbl.appendChild(globalToggleTxt);
    headerActions.appendChild(globalToggleLbl);

    if (hasBridge) {
      const refreshBtn = doc.createElement('button');
      refreshBtn.type = 'button';
      refreshBtn.id = 'agy-notify-refresh-btn';
      refreshBtn.className = 'ag-btn';
      refreshBtn.textContent = L('刷新', 'Refresh');
      refreshBtn.disabled = loading;
      refreshBtn.addEventListener('click', () => handlers.onRefresh());
      headerActions.appendChild(refreshBtn);
    }

    globalHeader.appendChild(headerActions);
    globalCard.appendChild(globalHeader);

    // 订阅事件选择
    const evRow = doc.createElement('div');
    evRow.className = 'settings-pref-row';
    const evInfo = doc.createElement('div');
    evInfo.className = 'ag-sv-row-info';
    const evTitle = doc.createElement('span');
    evTitle.className = 'ag-sv-row-title';
    evTitle.textContent = L('默认订阅事件', 'Default Subscribed Events');
    const evDesc = doc.createElement('span');
    evDesc.className = 'ag-sv-row-desc';
    evDesc.textContent = L('未单独配置事件的通道将使用以下全局订阅规则。', 'Channels without custom event rules use these global subscriptions.');
    evInfo.appendChild(evTitle);
    evInfo.appendChild(evDesc);
    evRow.appendChild(evInfo);

    const evChecks = doc.createElement('div');
    evChecks.className = 'ag-channels-row';
    for (const ev of eventTypes) {
      const lbl = doc.createElement('label');
      lbl.className = 'ag-toggle-label';
      const cb = doc.createElement('input');
      cb.type = 'checkbox';
      cb.id = `agy-notify-event-${ev.id}`;
      cb.checked = globalEvents.includes(ev.id);
      cb.disabled = !hasBridge;
      cb.addEventListener('change', () => {
        const nextSet = new Set(globalEvents);
        if (cb.checked) nextSet.add(ev.id);
        else nextSet.delete(ev.id);
        handlers.onSaveGlobal({ subscribedEvents: Array.from(nextSet) });
      });
      const span = doc.createElement('span');
      span.textContent = formatEventLabel(ev, en);
      lbl.appendChild(cb);
      lbl.appendChild(span);
      evChecks.appendChild(lbl);
    }
    evRow.appendChild(evChecks);
    globalCard.appendChild(evRow);
    wrap.appendChild(globalCard);

    if (!hasBridge) {
      const offlineCard = doc.createElement('div');
      offlineCard.className = 'settings-card-box';
      offlineCard.textContent = L(
        '后台服务未连接，请先启动 Agy-Daddy 后再管理通知通道。',
        'Daemon bridge is disconnected. Start Agy-Daddy to manage notification channels.'
      );
      wrap.appendChild(offlineCard);
      body.appendChild(wrap);
      return;
    }

    // 2. 通道卡片列表
    const channels = Array.isArray(stateData.channels) ? stateData.channels : [];
    const q = String(searchQuery || '').trim().toLowerCase();
    const filteredChannels = q
      ? channels.filter((ch) => {
          const hay = `${ch.id} ${ch.displayName || ''} ${ch.description || ''}`.toLowerCase();
          return hay.includes(q);
        })
      : channels;

    if (filteredChannels.length === 0) {
      const emptyCard = doc.createElement('div');
      emptyCard.className = 'settings-card-box';
      emptyCard.textContent = channels.length === 0
        ? L('暂无可用通知通道。', 'No notification channels available.')
        : L('没有匹配筛选条件的通知通道。', 'No notification channels match your filter.');
      wrap.appendChild(emptyCard);
    }

    for (const ch of filteredChannels) {
      const draft = drafts?.get(ch.id) || {
        enabled: ch.enabled === true,
        subscribedEvents: Array.isArray(ch.subscribedEvents) ? [...ch.subscribedEvents] : null,
        config: { ...(ch.config || {}) },
        clearSecrets: new Set()
      };
      if (!drafts?.has(ch.id) && drafts) {
        drafts.set(ch.id, draft);
      }

      const card = doc.createElement('div');
      card.id = `agy-notify-card-${ch.id}`;
      card.className = 'settings-card-box';
      card.setAttribute('data-channel-id', ch.id);

      const topRow = doc.createElement('div');
      topRow.className = 'settings-pref-row';

      const info = doc.createElement('div');
      info.className = 'ag-sv-row-info';
      const titleLine = doc.createElement('div');
      titleLine.className = 'ag-channels-row';
      const titleSpan = doc.createElement('span');
      titleSpan.className = 'ag-sv-row-title';
      titleSpan.textContent = ch.displayName || ch.id;
      titleLine.appendChild(titleSpan);

      const kindChip = doc.createElement('span');
      kindChip.className = 'ag-chip';
      kindChip.setAttribute('data-tone', ch.builtIn ? 'accent' : 'muted');
      kindChip.textContent = ch.builtIn ? L('内置通道', 'Built-in') : `${L('插件', 'Plugin')} · ${ch.pluginId}`;
      titleLine.appendChild(kindChip);

      if (ch.lastStatus) {
        const stChip = doc.createElement('span');
        stChip.className = 'ag-chip';
        stChip.setAttribute('data-tone', ch.lastStatus.ok ? 'accent' : 'danger');
        stChip.textContent = ch.lastStatus.ok
          ? L(`最近成功 (${ch.lastStatus.statusCode || 200})`, `Last OK (${ch.lastStatus.statusCode || 200})`)
          : L(`最近失败: ${ch.lastStatus.error || '未知错误'}`, `Last failed: ${ch.lastStatus.error || 'Unknown error'}`);
        titleLine.appendChild(stChip);
      }

      info.appendChild(titleLine);
      if (ch.description) {
        const desc = doc.createElement('span');
        desc.className = 'ag-sv-row-desc';
        desc.textContent = ch.description;
        info.appendChild(desc);
      }
      topRow.appendChild(info);

      const enableLbl = doc.createElement('label');
      enableLbl.className = 'ag-toggle-label';
      const enableCb = doc.createElement('input');
      enableCb.type = 'checkbox';
      enableCb.id = `agy-notify-enable-${ch.id}`;
      enableCb.setAttribute('aria-label', L(`启用 ${ch.displayName || ch.id} 通道`, `Enable ${ch.displayName || ch.id} channel`));
      enableCb.checked = draft.enabled === true;
      enableCb.addEventListener('change', () => {
        draft.enabled = Boolean(enableCb.checked);
      });
      const enableTxt = doc.createElement('span');
      enableTxt.textContent = L('启用通道', 'Enable Channel');
      enableLbl.appendChild(enableCb);
      enableLbl.appendChild(enableTxt);
      topRow.appendChild(enableLbl);

      card.appendChild(topRow);

      // 配置字段表单
      const fields = Array.isArray(ch.configSchema?.fields) ? ch.configSchema.fields : [];
      for (const field of fields) {
        const inputId = `agy-notify-field-${ch.id}-${field.key}`;
        const row = doc.createElement('div');
        row.className = 'settings-pref-row';

        const fInfo = doc.createElement('div');
        fInfo.className = 'ag-sv-row-info';
        const fLabel = doc.createElement('label');
        fLabel.className = 'ag-sv-row-title';
        fLabel.setAttribute('for', inputId);
        fLabel.textContent = `${field.label || field.key}${field.required ? ' *' : ''}`;
        fInfo.appendChild(fLabel);

        if (field.secret) {
          const hasSaved = Boolean(ch.secretState?.[field.key]);
          const markedClear = draft.clearSecrets instanceof Set && draft.clearSecrets.has(field.key);
          const secHint = doc.createElement('span');
          secHint.className = 'ag-sv-row-desc';
          secHint.textContent = markedClear
            ? L('将在保存时清除已存凭证', 'Saved credential will be cleared on save')
            : (hasSaved
              ? L('已安全保存凭证（留空保持不变）', 'Credential saved securely (leave empty to keep)')
              : L('未配置凭证，保存后仅本机安全存储', 'No credential configured (stored securely locally)'));
          fInfo.appendChild(secHint);
        } else if (field.description) {
          const fDesc = doc.createElement('span');
          fDesc.className = 'ag-sv-row-desc';
          fDesc.textContent = field.description;
          fInfo.appendChild(fDesc);
        }
        row.appendChild(fInfo);

        const controlWrap = doc.createElement('div');
        controlWrap.className = 'ag-channels-row';

        if (field.type === 'boolean') {
          const bLbl = doc.createElement('label');
          bLbl.className = 'ag-toggle-label';
          const bCb = doc.createElement('input');
          bCb.type = 'checkbox';
          bCb.id = inputId;
          bCb.setAttribute('role', 'switch');
          bCb.setAttribute('aria-label', field.label || field.key);
          bCb.checked = Boolean(draft.config[field.key] ?? field.default);
          bCb.setAttribute('aria-checked', bCb.checked ? 'true' : 'false');
          bCb.addEventListener('change', () => {
            const nextVal = Boolean(bCb.checked);
            bCb.setAttribute('aria-checked', nextVal ? 'true' : 'false');
            draft.config[field.key] = nextVal;
          });
          bLbl.appendChild(bCb);
          controlWrap.appendChild(bLbl);
        } else if (field.type === 'textarea') {
          const ta = doc.createElement('textarea');
          ta.id = inputId;
          ta.className = 'settings-input';
          ta.rows = 2;
          ta.placeholder = field.secret && ch.secretState?.[field.key]
            ? L('已保存（留空保持不变，填写新值将覆盖）', 'Saved (leave empty to keep, enter new value to overwrite)')
            : (field.placeholder || '');
          ta.value = field.secret
            ? String(draft.config[field.key] || '')
            : String(draft.config[field.key] ?? field.default ?? '');
          ta.addEventListener('input', () => {
            draft.config[field.key] = String(ta.value || '');
            if (field.secret && ta.value && draft.clearSecrets instanceof Set) {
              draft.clearSecrets.delete(field.key);
            }
          });
          controlWrap.appendChild(ta);
        } else if (field.type === 'enum' && Array.isArray(field.options)) {
          const sel = doc.createElement('select');
          sel.id = inputId;
          sel.className = 'settings-input';
          for (const opt of field.options) {
            const optEl = doc.createElement('option');
            optEl.value = opt.value;
            optEl.textContent = opt.label;
            sel.appendChild(optEl);
          }
          sel.value = String(draft.config[field.key] ?? field.default ?? '');
          sel.addEventListener('change', () => {
            draft.config[field.key] = String(sel.value || '');
          });
          controlWrap.appendChild(sel);
        } else {
          const inp = doc.createElement('input');
          inp.id = inputId;
          inp.className = 'settings-input';
          inp.type = field.secret ? 'password' : (field.type === 'number' ? 'number' : 'text');
          if (field.type === 'number') {
            if (field.min !== undefined) inp.min = String(field.min);
            if (field.max !== undefined) inp.max = String(field.max);
          }
          inp.placeholder = field.secret && ch.secretState?.[field.key]
            ? L('已保存（留空保持不变）', 'Saved (leave empty to keep)')
            : (field.placeholder || '');
          inp.value = field.secret
            ? String(draft.config[field.key] || '')
            : String(draft.config[field.key] ?? field.default ?? '');
          inp.addEventListener('input', () => {
            draft.config[field.key] = field.type === 'number'
              ? (inp.value === '' ? '' : Number(inp.value))
              : String(inp.value || '');
            if (field.secret && inp.value && draft.clearSecrets instanceof Set) {
              draft.clearSecrets.delete(field.key);
            }
          });
          if (field.secret) {
            const secretWrap = doc.createElement('div');
            secretWrap.className = 'ag-secret-input-wrap';
            secretWrap.appendChild(inp);
            const revealBtn = doc.createElement('button');
            revealBtn.type = 'button';
            revealBtn.className = 'ag-btn';
            revealBtn.setAttribute('data-secret-toggle', field.key);
            revealBtn.setAttribute('aria-pressed', 'false');
            revealBtn.setAttribute('aria-label', `${L('显示', 'Show')} ${field.label || field.key}`);
            revealBtn.textContent = L('显示', 'Show');
            revealBtn.addEventListener('click', () => {
              const nextReveal = inp.type === 'password';
              inp.type = nextReveal ? 'text' : 'password';
              revealBtn.textContent = nextReveal ? L('隐藏', 'Hide') : L('显示', 'Show');
              revealBtn.setAttribute('aria-pressed', nextReveal ? 'true' : 'false');
              revealBtn.setAttribute('aria-label', `${nextReveal ? L('隐藏', 'Hide') : L('显示', 'Show')} ${field.label || field.key}`);
            });
            secretWrap.appendChild(revealBtn);
            controlWrap.appendChild(secretWrap);
          } else {
            controlWrap.appendChild(inp);
          }
        }

        if (field.secret && ch.secretState?.[field.key]) {
          const clrBtn = doc.createElement('button');
          clrBtn.type = 'button';
          clrBtn.className = 'ag-btn';
          clrBtn.textContent = L('清除', 'Clear');
          clrBtn.addEventListener('click', () => {
            draft.config[field.key] = '';
            if (!(draft.clearSecrets instanceof Set)) draft.clearSecrets = new Set();
            draft.clearSecrets.add(field.key);
            handlers.onRender();
          });
          controlWrap.appendChild(clrBtn);
        }

        row.appendChild(controlWrap);
        card.appendChild(row);
      }

      // 通道事件订阅（可选覆盖）
      const chEvRow = doc.createElement('div');
      chEvRow.className = 'settings-pref-row';
      const chEvInfo = doc.createElement('div');
      chEvInfo.className = 'ag-sv-row-info';
      const chEvTitle = doc.createElement('span');
      chEvTitle.className = 'ag-sv-row-title';
      chEvTitle.textContent = L('通道订阅事件', 'Channel Subscribed Events');
      chEvInfo.appendChild(chEvTitle);
      chEvRow.appendChild(chEvInfo);

      const chEvChecks = doc.createElement('div');
      chEvChecks.className = 'ag-channels-row';
      const activeChEvents = Array.isArray(draft.subscribedEvents) ? draft.subscribedEvents : globalEvents;
      for (const ev of eventTypes) {
        const lbl = doc.createElement('label');
        lbl.className = 'ag-toggle-label';
        const cb = doc.createElement('input');
        cb.type = 'checkbox';
        cb.checked = activeChEvents.includes(ev.id);
        cb.addEventListener('change', () => {
          const base = Array.isArray(draft.subscribedEvents) ? draft.subscribedEvents : globalEvents;
          const nextSet = new Set(base);
          if (cb.checked) nextSet.add(ev.id);
          else nextSet.delete(ev.id);
          draft.subscribedEvents = Array.from(nextSet);
        });
        const span = doc.createElement('span');
        span.textContent = formatEventLabel(ev, en);
        lbl.appendChild(cb);
        lbl.appendChild(span);
        chEvChecks.appendChild(lbl);
      }
      chEvRow.appendChild(chEvChecks);
      card.appendChild(chEvRow);

      // 保存与测试按钮行
      const actionRow = doc.createElement('div');
      actionRow.className = 'settings-pref-row';

      const feedbackEl = doc.createElement('div');
      feedbackEl.className = 'ag-channels-row';
      feedbackEl.setAttribute('aria-live', 'polite');
      const isBusy = busyChannelId === ch.id;
      const isTesting = testingChannelId === ch.id;
      const testRes = testResults?.get(ch.id);

      if (isTesting) {
        const busyChip = doc.createElement('span');
        busyChip.className = 'ag-chip';
        busyChip.setAttribute('data-tone', 'muted');
        busyChip.appendChild(createSpinner(doc));
        const txt = doc.createElement('span');
        txt.textContent = L('正在发送测试通知...', 'Sending test notification...');
        busyChip.appendChild(txt);
        feedbackEl.appendChild(busyChip);
      } else if (testRes) {
        const resChip = doc.createElement('span');
        resChip.className = 'ag-chip';
        resChip.setAttribute('data-tone', testRes.ok ? 'accent' : 'danger');
        resChip.textContent = testRes.message;
        feedbackEl.appendChild(resChip);
      }
      actionRow.appendChild(feedbackEl);

      const btnGroup = doc.createElement('div');
      btnGroup.className = 'ag-channels-row';

      const saveBtn = doc.createElement('button');
      saveBtn.type = 'button';
      saveBtn.id = `agy-notify-save-${ch.id}`;
      saveBtn.className = 'ag-btn ag-btn-primary';
      saveBtn.disabled = isBusy || isTesting;
      saveBtn.textContent = isBusy ? L('保存中...', 'Saving...') : L('保存配置', 'Save Config');
      saveBtn.addEventListener('click', () => {
        handlers.onSaveChannel(ch.id, draft);
      });
      btnGroup.appendChild(saveBtn);

      const testBtn = doc.createElement('button');
      testBtn.type = 'button';
      testBtn.id = `agy-notify-test-${ch.id}`;
      testBtn.className = 'ag-btn';
      testBtn.disabled = isBusy || isTesting;
      testBtn.textContent = isTesting ? L('发送中...', 'Sending...') : L('发送测试通知', 'Send Test');
      testBtn.addEventListener('click', () => {
        handlers.onTestChannel(ch.id, draft);
      });
      btnGroup.appendChild(testBtn);

      actionRow.appendChild(btnGroup);
      card.appendChild(actionRow);
      wrap.appendChild(card);
    }

    // 3. 最近发送记录（脱敏）
    const logs = Array.isArray(stateData.recentLogs) ? stateData.recentLogs : [];
    const logsCard = doc.createElement('div');
    logsCard.id = 'agy-notify-logs-card';
    logsCard.className = 'settings-card-box';

    const logsHeader = doc.createElement('div');
    logsHeader.className = 'settings-pref-row';
    const logsTitle = doc.createElement('span');
    logsTitle.className = 'ag-sv-row-title';
    logsTitle.textContent = L(
      `最近推送记录（已脱敏，共 ${logs.length} 条）`,
      `Recent Delivery Logs (Redacted, ${logs.length})`
    );
    logsHeader.appendChild(logsTitle);
    logsCard.appendChild(logsHeader);

    if (logs.length === 0) {
      const emptyLog = doc.createElement('div');
      emptyLog.className = 'ag-sv-row-desc';
      emptyLog.textContent = L('暂无推送记录。', 'No delivery logs yet.');
      logsCard.appendChild(emptyLog);
    } else {
      for (const item of logs.slice(0, 10)) {
        const logRow = doc.createElement('div');
        logRow.className = 'settings-pref-row';
        const lInfo = doc.createElement('div');
        lInfo.className = 'ag-sv-row-info';
        const lTitle = doc.createElement('span');
        lTitle.className = 'ag-sv-row-title';
        lTitle.textContent = `${item.displayName || item.channelId} · ${item.eventType}`;
        const lDesc = doc.createElement('span');
        lDesc.className = 'ag-sv-row-desc';
        lDesc.textContent = `${item.at || ''} ${item.summary ? `· ${item.summary}` : ''}${item.error ? ` · ${item.error}` : ''}`.trim();
        lInfo.appendChild(lTitle);
        lInfo.appendChild(lDesc);
        logRow.appendChild(lInfo);

        const chip = doc.createElement('span');
        chip.className = 'ag-chip';
        chip.setAttribute('data-tone', item.ok ? 'accent' : 'danger');
        chip.textContent = item.ok
          ? L(`成功 (${item.statusCode || 200})`, `OK (${item.statusCode || 200})`)
          : L('失败', 'Failed');
        logRow.appendChild(chip);

        logsCard.appendChild(logRow);
      }
    }
    wrap.appendChild(logsCard);

    body.appendChild(wrap);
  }

  const api = {
    renderNotificationsTab
  };

  if (root && typeof root === 'object') {
    root.__AGYNotificationsUI = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
