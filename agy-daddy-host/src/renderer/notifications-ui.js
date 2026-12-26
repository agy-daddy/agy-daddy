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

  const _i18n = (typeof require === 'function' ? require('./host-i18n') : null) || root.__AGY_HOST_I18N__;

  function resolveLoc(locale) {
    const raw = locale !== undefined && locale !== null ? locale : (root?.__AGYHostLocale || 'zh-CN');
    return _i18n ? _i18n.normalizeLocale(raw, 'zh-CN') : 'zh-CN';
  }

  function tNotify(key, vars, locale) {
    return _i18n ? _i18n.t(key, vars, resolveLoc(locale)) : key;
  }

  const KNOWN_NOTIFY_EVENTS = new Set(['turn_completed', 'waiting_approval', 'waiting_user_reply', 'error']);

  function formatEventLabel(ev, locale) {
    const loc = resolveLoc(locale);
    if (loc === 'zh-CN') return ev?.label || ev?.id || '';
    if (loc === 'en' && ev?.labelEn) return ev.labelEn;
    if (KNOWN_NOTIFY_EVENTS.has(ev?.id)) {
      return tNotify(`notify.event.${ev.id}`, null, loc);
    }
    return ev?.label || ev?.id || '';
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
      expandedChannelId,
      availableChannelsOpen,
      logsOpen,
      searchQuery,
      locale,
      handlers
    } = ctx;
    const loc = resolveLoc(locale);
    const T = (key, vars) => tNotify(key, vars, loc);

    const wrap = doc.createElement('div');
    wrap.id = 'agy-notifications-panel';
    wrap.className = 'ag-sv-stack';

    const stateData = isPlainObj(notificationState) ? notificationState : {
      enabled: true,
      subscribedEvents: ['turn_completed', 'waiting_approval', 'waiting_user_reply', 'error'],
      eventTypes: [
        { id: 'turn_completed', label: T('notify.event.turn_completed') },
        { id: 'waiting_approval', label: T('notify.event.waiting_approval') },
        { id: 'waiting_user_reply', label: T('notify.event.waiting_user_reply') },
        { id: 'error', label: T('notify.event.error') }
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
    globalTitle.textContent = T('notify.title');
    const globalDesc = doc.createElement('span');
    globalDesc.className = 'ag-sv-row-desc';
    globalDesc.textContent = T('notify.desc');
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
      loadTxt.textContent = T('notify.loading');
      loadChip.appendChild(loadTxt);
      headerActions.appendChild(loadChip);
    }

    const globalToggleLbl = doc.createElement('label');
    globalToggleLbl.className = 'ag-toggle-label';
    const globalToggle = doc.createElement('input');
    globalToggle.type = 'checkbox';
    globalToggle.id = 'agy-notify-global-toggle';
    globalToggle.setAttribute('aria-label', T('notify.globalToggleAria'));
    globalToggle.checked = stateData.enabled !== false;
    globalToggle.disabled = !hasBridge || loading;
    globalToggle.addEventListener('change', () => {
      handlers.onSaveGlobal({ enabled: Boolean(globalToggle.checked) });
    });
    const globalToggleTxt = doc.createElement('span');
    globalToggleTxt.textContent = stateData.enabled !== false ? T('notify.enabled') : T('notify.paused');
    globalToggleLbl.appendChild(globalToggle);
    globalToggleLbl.appendChild(globalToggleTxt);
    headerActions.appendChild(globalToggleLbl);

    if (hasBridge) {
      const refreshBtn = doc.createElement('button');
      refreshBtn.type = 'button';
      refreshBtn.id = 'agy-notify-refresh-btn';
      refreshBtn.className = 'ag-btn';
      refreshBtn.textContent = T('notify.refresh');
      refreshBtn.disabled = loading;
      refreshBtn.addEventListener('click', () => handlers.onRefresh());
      headerActions.appendChild(refreshBtn);
    }

    globalHeader.appendChild(headerActions);
    globalCard.appendChild(globalHeader);

    const isGlobalEnabled = stateData.enabled !== false;
    const q = String(searchQuery || '').trim().toLowerCase();

    if (!isGlobalEnabled && !q) {
      wrap.appendChild(globalCard);
      body.appendChild(wrap);
      return;
    }

    // 订阅事件选择
    const evRow = doc.createElement('div');
    evRow.className = 'settings-pref-row';
    const evInfo = doc.createElement('div');
    evInfo.className = 'ag-sv-row-info';
    const evTitle = doc.createElement('span');
    evTitle.className = 'ag-sv-row-title';
    evTitle.textContent = T('notify.defaultEventsTitle');
    const evDesc = doc.createElement('span');
    evDesc.className = 'ag-sv-row-desc';
    evDesc.textContent = T('notify.defaultEventsDesc');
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
      span.textContent = formatEventLabel(ev, loc);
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
      offlineCard.textContent = T('notify.offlineNotice');
      wrap.appendChild(offlineCard);
      body.appendChild(wrap);
      return;
    }

    // 2. 通道卡片列表（手风琴折叠：默认单行，点击或开启时展开表单）
    const channels = Array.isArray(stateData.channels) ? stateData.channels : [];
    const filteredChannels = q
      ? channels.filter((ch) => {
          const hay = `${ch.id} ${ch.displayName || ''} ${ch.description || ''}`.toLowerCase();
          return hay.includes(q);
        })
      : channels;
    const hasAccordionHandler = typeof handlers?.onToggleExpandChannel === 'function';

    if (filteredChannels.length === 0) {
      const emptyCard = doc.createElement('div');
      emptyCard.className = 'settings-card-box';
      emptyCard.textContent = channels.length === 0
        ? T('notify.emptyChannels')
        : T('notify.noMatchingChannels');
      wrap.appendChild(emptyCard);
    }

    const renderChannelCard = (ch) => {
      const draft = drafts?.get(ch.id) || {
        enabled: ch.enabled === true,
        subscribedEvents: Array.isArray(ch.subscribedEvents) ? [...ch.subscribedEvents] : null,
        config: { ...(ch.config || {}) },
        clearSecrets: new Set()
      };
      if (!drafts?.has(ch.id) && drafts) {
        drafts.set(ch.id, draft);
      }

      const isChannelExpanded = hasAccordionHandler
        ? (expandedChannelId === ch.id || Boolean(q))
        : true;

      const card = doc.createElement('div');
      card.id = `agy-notify-card-${ch.id}`;
      card.className = 'settings-card-box';
      card.setAttribute('data-channel-id', ch.id);

      const topRow = doc.createElement('div');
      topRow.className = 'settings-pref-row';

      const info = doc.createElement('div');
      info.className = 'ag-sv-row-info';
      if (hasAccordionHandler) {
        info.style.cursor = 'pointer';
        info.addEventListener('click', () => handlers.onToggleExpandChannel(ch.id));
      }
      const titleLine = doc.createElement('div');
      titleLine.className = 'ag-channels-row';
      const titleSpan = doc.createElement('span');
      titleSpan.className = 'ag-sv-row-title';
      titleSpan.textContent = `${hasAccordionHandler ? (isChannelExpanded ? '▾ ' : '▸ ') : ''}${ch.displayName || ch.id}`;
      titleLine.appendChild(titleSpan);

      if (!ch.builtIn) {
        const kindChip = doc.createElement('span');
        kindChip.className = 'ag-chip';
        kindChip.setAttribute('data-tone', 'muted');
        kindChip.textContent = T('notify.channel.plugin');
        titleLine.appendChild(kindChip);
      }

      if (ch.lastStatus) {
        const stChip = doc.createElement('span');
        stChip.className = 'ag-chip';
        stChip.setAttribute('data-tone', ch.lastStatus.ok ? 'accent' : 'danger');
        stChip.textContent = ch.lastStatus.ok
          ? T('notify.channel.lastOk', { code: ch.lastStatus.statusCode || 200 })
          : T('notify.channel.lastFailed', { error: ch.lastStatus.error || T('notify.channel.unknownError') });
        titleLine.appendChild(stChip);
      }

      info.appendChild(titleLine);
      topRow.appendChild(info);

      const enableLbl = doc.createElement('label');
      enableLbl.className = 'ag-toggle-label';
      const enableCb = doc.createElement('input');
      enableCb.type = 'checkbox';
      enableCb.id = `agy-notify-enable-${ch.id}`;
      enableCb.setAttribute('aria-label', T('notify.channel.enableAria', { name: ch.displayName || ch.id }));
      enableCb.checked = draft.enabled === true;
      enableCb.addEventListener('change', () => {
        draft.enabled = Boolean(enableCb.checked);
        if (draft.enabled && hasAccordionHandler && expandedChannelId !== ch.id) {
          handlers.onToggleExpandChannel(ch.id);
        }
      });
      const enableTxt = doc.createElement('span');
      enableTxt.textContent = T('notify.channel.enableLabel');
      enableLbl.appendChild(enableCb);
      enableLbl.appendChild(enableTxt);
      topRow.appendChild(enableLbl);

      card.appendChild(topRow);

      if (!isChannelExpanded) {
        return card;
      }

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
            ? T('notify.secret.willClear')
            : (hasSaved
              ? T('notify.secret.saved')
              : T('notify.secret.notConfigured'));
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
            ? T('notify.secret.textareaPlaceholder')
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
            ? T('notify.secret.inputPlaceholder')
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
            revealBtn.setAttribute('aria-label', `${T('notify.secret.show')} ${field.label || field.key}`);
            revealBtn.textContent = T('notify.secret.show');
            revealBtn.addEventListener('click', () => {
              const nextReveal = inp.type === 'password';
              inp.type = nextReveal ? 'text' : 'password';
              revealBtn.textContent = nextReveal ? T('notify.secret.hide') : T('notify.secret.show');
              revealBtn.setAttribute('aria-pressed', nextReveal ? 'true' : 'false');
              revealBtn.setAttribute('aria-label', `${nextReveal ? T('notify.secret.hide') : T('notify.secret.show')} ${field.label || field.key}`);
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
          clrBtn.textContent = T('notify.secret.clear');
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
      chEvTitle.textContent = T('notify.channelEventsTitle');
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
        span.textContent = formatEventLabel(ev, loc);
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
        txt.textContent = T('notify.testing');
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
      saveBtn.textContent = isBusy ? T('notify.saving') : T('notify.saveConfig');
      saveBtn.addEventListener('click', () => {
        handlers.onSaveChannel(ch.id, draft);
      });
      btnGroup.appendChild(saveBtn);

      const testBtn = doc.createElement('button');
      testBtn.type = 'button';
      testBtn.id = `agy-notify-test-${ch.id}`;
      testBtn.className = 'ag-btn';
      testBtn.disabled = isBusy || isTesting;
      testBtn.textContent = isTesting ? T('notify.sendingTest') : T('notify.sendTest');
      testBtn.addEventListener('click', () => {
        handlers.onTestChannel(ch.id, draft);
      });
      btnGroup.appendChild(testBtn);

      actionRow.appendChild(btnGroup);
      card.appendChild(actionRow);
      return card;
    };

    const enabledChannels = filteredChannels.filter((ch) => ch.enabled === true);
    const availableChannels = filteredChannels.filter((ch) => ch.enabled !== true);

    for (const ch of enabledChannels) {
      wrap.appendChild(renderChannelCard(ch));
    }

    if (availableChannels.length > 0) {
      const hasAvailableToggle = typeof handlers?.onToggleAvailableChannels === 'function';
      const isAvailableOpen = hasAvailableToggle ? (Boolean(availableChannelsOpen) || Boolean(q)) : true;

      if (hasAvailableToggle) {
        const availCard = doc.createElement('div');
        availCard.id = 'agy-notify-available-channels-card';
        availCard.className = 'settings-card-box ag-disclosure';

        const availTrigger = doc.createElement('button');
        availTrigger.type = 'button';
        availTrigger.id = 'agy-notify-available-channels-toggle';
        availTrigger.className = 'ag-disclosure-trigger';
        availTrigger.setAttribute('aria-expanded', isAvailableOpen ? 'true' : 'false');
        availTrigger.textContent = `${isAvailableOpen ? '▾' : '▸'} ${T('notify.availableChannelsTitle', { count: availableChannels.length })}`;
        availTrigger.addEventListener('click', () => handlers.onToggleAvailableChannels());
        availCard.appendChild(availTrigger);

        if (isAvailableOpen) {
          const availBody = doc.createElement('div');
          availBody.id = 'agy-notify-available-channels-body';
          availBody.className = 'ag-disclosure-body ag-notify-available-body';
          for (const ch of availableChannels) {
            availBody.appendChild(renderChannelCard(ch));
          }
          availCard.appendChild(availBody);
        }
        wrap.appendChild(availCard);
      } else {
        for (const ch of availableChannels) {
          wrap.appendChild(renderChannelCard(ch));
        }
      }
    }

    // 3. 最近发送记录（脱敏，默认折叠）
    const logs = Array.isArray(stateData.recentLogs) ? stateData.recentLogs : [];
    const hasLogsToggle = typeof handlers?.onToggleLogs === 'function';
    const isLogsOpen = hasLogsToggle ? Boolean(logsOpen) : true;
    const logsCard = doc.createElement('div');
    logsCard.id = 'agy-notify-logs-card';
    logsCard.className = 'settings-card-box ag-disclosure';

    if (hasLogsToggle) {
      const logsTrigger = doc.createElement('button');
      logsTrigger.type = 'button';
      logsTrigger.id = 'agy-notify-logs-toggle';
      logsTrigger.className = 'ag-disclosure-trigger';
      logsTrigger.setAttribute('aria-expanded', isLogsOpen ? 'true' : 'false');
      logsTrigger.textContent = `${isLogsOpen ? '▾' : '▸'} ${T('notify.logsTitle', { count: logs.length })}`;
      logsTrigger.addEventListener('click', () => handlers.onToggleLogs());
      logsCard.appendChild(logsTrigger);
    } else {
      const logsHeader = doc.createElement('div');
      logsHeader.className = 'settings-pref-row';
      const logsTitle = doc.createElement('span');
      logsTitle.className = 'ag-sv-row-title';
      logsTitle.textContent = T('notify.logsTitle', { count: logs.length });
      logsHeader.appendChild(logsTitle);
      logsCard.appendChild(logsHeader);
    }

    if (isLogsOpen) {
      if (logs.length === 0) {
        const emptyLog = doc.createElement('div');
        emptyLog.className = 'ag-sv-row-desc';
        emptyLog.style.padding = '8px 14px 12px';
        emptyLog.textContent = T('notify.logsEmpty');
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
            ? T('notify.logOk', { code: item.statusCode || 200 })
            : T('notify.logFailed');
          logRow.appendChild(chip);

          logsCard.appendChild(logRow);
        }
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
