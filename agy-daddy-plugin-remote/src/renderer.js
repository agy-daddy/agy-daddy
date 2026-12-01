'use strict';

let disposers = [];

const REMOTE_PANEL_CSS = [
  '.ag-remote-top-card { display: flex; flex-direction: column; gap: 8px; }',
  '.ag-remote-top-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }',
  '.ag-remote-channel-meta { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }',
  '.ag-remote-mode-switch { display: inline-flex; align-items: center; gap: 2px; padding: 2px; border-radius: 999px; background: var(--ag-bg-segmented); flex-shrink: 0; }',
  '.ag-remote-mode-btn { height: 24px; padding: 0 10px; border-radius: 999px; border: none; background: transparent; color: var(--ag-text-secondary); font-family: inherit; font-size: 11.5px; font-weight: 500; line-height: 1; cursor: pointer; transition: background-color 150ms var(--ag-ease-out), color 150ms var(--ag-ease-out), box-shadow 150ms var(--ag-ease-out); }',
  '.ag-remote-mode-btn:hover { color: var(--ag-text-primary); }',
  '.ag-remote-mode-btn[data-active="true"] { background: var(--ag-bg-segmented-active); color: var(--ag-text-primary); font-weight: 600; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.16); }',
  '.ag-remote-pair-stack { display: flex; flex-direction: column; gap: 8px; }',
  '.ag-remote-channel-switch { display: flex; flex-wrap: wrap; align-items: center; gap: 3px; padding: 3px; border-radius: 10px; background: var(--ag-bg-segmented); }',
  '.ag-remote-channel-btn { height: 24px; padding: 0 9px; border-radius: 999px; border: none; background: transparent; color: var(--ag-text-secondary); font-family: inherit; font-size: 11px; font-weight: 500; line-height: 1; cursor: pointer; white-space: nowrap; transition: background-color 150ms var(--ag-ease-out), color 150ms var(--ag-ease-out), box-shadow 150ms var(--ag-ease-out); }',
  '.ag-remote-channel-btn:hover { color: var(--ag-text-primary); }',
  '.ag-remote-channel-btn[data-active="true"] { background: var(--ag-bg-segmented-active); color: var(--ag-text-primary); font-weight: 600; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.16); }',
  '.ag-remote-channel-btn:focus-visible { outline: 2px solid var(--ag-focus-ring); outline-offset: 1px; }',
  '.ag-qr-box { display: flex; align-items: center; justify-content: center; width: fit-content; margin: 0 auto; padding: 8px; border-radius: 10px; background: #ffffff; border: 1px solid var(--ag-border-card); }',
  '.ag-qr-box svg { display: block; width: 136px; height: 136px; border-radius: 4px; }',
  '.ag-remote-pcweb-stack { display: flex; flex-direction: column; gap: 8px; }',
  '.ag-remote-pcweb-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }',
  '.ag-remote-pcweb-title { font-size: 12px; font-weight: 600; color: var(--ag-text-primary); }',
  '.ag-remote-actions, .ag-remote-pcweb-actions { display: flex; align-items: center; gap: 6px; }',
  '.ag-remote-actions .ag-btn, .ag-remote-pcweb-actions .ag-btn { flex: 1 1 0; }',
  '.ag-remote-pcweb-hint { font-size: 11.5px; line-height: 1.45; color: var(--ag-text-muted); }'
].join('\n');

const CHANNEL_PRIORITY = ['cloudflare', 'tailscale', 'lan', 'bonjour', 'loopback'];

const CHANNEL_LABELS = Object.freeze({
  loopback: '本地',
  lan: '局域网',
  bonjour: '局域网',
  tailscale: 'Tailscale',
  cloudflare: 'Cloudflare',
  offline: '离线'
});

function resolvePrimaryChannelKey(status, pairing) {
  const explicit = pairing?.primaryChannel || status?.primaryChannel;
  if (explicit && Object.prototype.hasOwnProperty.call(CHANNEL_LABELS, explicit)) {
    return explicit;
  }
  const channels = status?.channels || {};
  for (const key of CHANNEL_PRIORITY) {
    if (channels[key]) return key;
  }
  return 'offline';
}

function formatPrimaryChannelLabel(status, pairing) {
  const key = resolvePrimaryChannelKey(status, pairing);
  return CHANNEL_LABELS[key] || '本地';
}

function collectAvailableChannels(urlMap) {
  if (!urlMap || typeof urlMap !== 'object') return [];
  return CHANNEL_PRIORITY.filter((key) => typeof urlMap[key] === 'string' && urlMap[key].trim().length > 0);
}

function resolveSelectedChannel(preferred, availableKeys = [], fallbackKey = 'offline') {
  if (preferred && availableKeys.includes(preferred)) return preferred;
  if (fallbackKey && availableKeys.includes(fallbackKey)) return fallbackKey;
  if (availableKeys.length > 0) return availableKeys[0];
  return fallbackKey || 'offline';
}

function formatChannelOptionLabel(channelKey, availableKeys = []) {
  if (channelKey === 'bonjour') {
    return availableKeys.includes('lan') ? 'Bonjour' : '局域网';
  }
  if (channelKey === 'lan') {
    return availableKeys.includes('bonjour') ? '局域网 IP' : '局域网';
  }
  return CHANNEL_LABELS[channelKey] || '本地';
}

function formatCleanChannelPreview(rawUrl) {
  const str = String(rawUrl || '').trim();
  if (!str) return '';
  try {
    const u = new URL(str);
    const pathname = u.pathname === '/' ? '' : u.pathname;
    return `${u.origin}${pathname}`;
  } catch {
    return str.split('?')[0];
  }
}

function channelKeysSignature(urlMap) {
  return collectAvailableChannels(urlMap).join(',');
}

function enabledChannelsSignature(channels) {
  if (!channels || typeof channels !== 'object') return '';
  return CHANNEL_PRIORITY.filter((key) => Boolean(channels[key])).join(',');
}

function buildChannelSwitchEl(docRef, opts) {
  const {
    availableKeys,
    activeKey,
    urlMap,
    switchAttr,
    extraSwitchAttr,
    optionAttr,
    extraOptionAttr,
    ariaLabel,
    onSelect
  } = opts;
  const wrap = buildEl(docRef, 'div', 'ag-remote-channel-switch');
  wrap.setAttribute('role', 'radiogroup');
  wrap.setAttribute('aria-label', ariaLabel);
  wrap.setAttribute(switchAttr, 'true');
  if (extraSwitchAttr) wrap.setAttribute(extraSwitchAttr, 'true');
  for (const chKey of availableKeys) {
    const isActive = chKey === activeKey;
    const btn = buildEl(
      docRef,
      'button',
      'ag-remote-channel-btn',
      formatChannelOptionLabel(chKey, availableKeys)
    );
    btn.type = 'button';
    btn.setAttribute('role', 'radio');
    btn.setAttribute(optionAttr, chKey);
    if (extraOptionAttr) btn.setAttribute(extraOptionAttr, chKey);
    btn.setAttribute('data-active', isActive ? 'true' : 'false');
    btn.setAttribute('aria-checked', isActive ? 'true' : 'false');
    btn.addEventListener('click', () => onSelect(chKey));
    wrap.appendChild(btn);
  }
  return wrap;
}

function formatChannelSummary(status) {
  if (!status || !status.channels) return '本地';
  const active = [];
  if (status.channels.loopback) active.push('本地');
  if (status.channels.lan || status.channels.bonjour) active.push('局域网');
  if (status.channels.tailscale) active.push('Tailscale');
  if (status.channels.cloudflare) active.push('Cloudflare');
  const writeTag = status.allowRemoteWrite ? '可写' : '只读';
  const portTag = status.port ? `:${status.port}` : '';
  return `${active.join('+') || '离线'}${portTag} (${writeTag})`;
}

function buildRemoteIconSvg() {
  return '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">'
    + '<rect x="3.5" y="1.5" width="7" height="11" rx="1.6" fill="none" stroke="var(--ag-custom-token-accent, currentColor)" stroke-width="1.4"/>'
    + '<circle cx="7" cy="10.2" r="0.8" fill="var(--ag-custom-token-accent, currentColor)"/>'
    + '</svg>';
}

function buildEl(docRef, tag, cls, text) {
  const el = docRef.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

function resolvePermissionLevel(status) {
  const raw = String(status?.permissionLevel || '').trim().toUpperCase();
  if (raw === 'L0' || raw === 'L1' || raw === 'L2') return raw;
  return status?.allowRemoteWrite ? 'L1' : 'L0';
}

const PERMISSION_BADGE_LABELS = Object.freeze({
  L0: 'L0 只读',
  L1: 'L1 对话',
  L2: 'L2 工作区'
});

function mergeSettingsIntoStatus(values = {}, prev = null) {
  const base = prev && typeof prev === 'object' ? prev : {
    running: false,
    port: null,
    url: '',
    permissionLevel: 'L0',
    allowRemoteWrite: false,
    channels: { loopback: true, lan: false, tailscale: false, bonjour: false, cloudflare: false },
    tunnelMode: 'quick',
    tunnelHostname: ''
  };
  const nextChannels = { ...(base.channels || {}) };
  for (const chKey of ['loopback', 'lan', 'tailscale', 'bonjour', 'cloudflare']) {
    if (typeof values[chKey] === 'boolean') nextChannels[chKey] = values[chKey];
  }
  const hasPerm = typeof values.permissionLevel === 'string' && ['L0', 'L1', 'L2'].includes(values.permissionLevel.trim().toUpperCase());
  const nextPerm = hasPerm
    ? values.permissionLevel.trim().toUpperCase()
    : (typeof values.allowRemoteWrite === 'boolean'
      ? (values.allowRemoteWrite ? (base.permissionLevel === 'L2' ? 'L2' : 'L1') : 'L0')
      : resolvePermissionLevel(base));
  const nextWrite = nextPerm !== 'L0';
  return {
    ...base,
    primaryChannel: undefined,
    permissionLevel: nextPerm,
    allowRemoteWrite: nextWrite,
    channels: nextChannels,
    tunnelMode: values.tunnelMode === 'named' || values.tunnelMode === 'quick' ? values.tunnelMode : (base.tunnelMode || 'quick'),
    tunnelHostname: typeof values.tunnelHostname === 'string' ? values.tunnelHostname : (base.tunnelHostname || '')
  };
}

async function mount(ctx) {
  let latestStatus = mergeSettingsIntoStatus(ctx.settings.get() || {}, null);
  let latestPairing = null;
  let panelNode = null;
  let popover = null;
  let copyHintTimer = null;
  let entryOpenHintTimer = null;
  let selectedChannel = '';
  let refreshSeq = 0;
  let syncingPcWeb = false;

  const stopStyles = ctx.styles.inject(REMOTE_PANEL_CSS, {
    scope: 'shadow',
    id: 'remote-panel-styles'
  });

  async function refreshStatus(withPairing = false) {
    const seq = ++refreshSeq;
    try {
      const [st, pair] = await Promise.all([
        ctx.bridge.post('/status', {}),
        withPairing ? ctx.bridge.post('/pairing', {}).catch(() => null) : Promise.resolve(latestPairing)
      ]);
      if (seq !== refreshSeq) return st || latestStatus;
      if (st) latestStatus = st;
      if (pair) latestPairing = pair;
      renderUnit();
      renderPanel();
      return st;
    } catch {
      return null;
    }
  }

  function setRemoteWrite(nextWrite) {
    const wantWrite = Boolean(nextWrite);
    const curPerm = resolvePermissionLevel(latestStatus);
    if (Boolean(latestStatus?.allowRemoteWrite) === wantWrite) return;
    const nextPerm = wantWrite ? (curPerm === 'L2' ? 'L2' : 'L1') : 'L0';
    void ctx.settings.update({ allowRemoteWrite: wantWrite, permissionLevel: nextPerm })
      .then(() => refreshStatus(true))
      .catch(() => {});
  }

  function renderPanel() {
    if (!panelNode) return;
    const docRef = panelNode.ownerDocument || globalThis.document;
    const primaryKey = resolvePrimaryChannelKey(latestStatus, latestPairing);
    const primaryLabel = formatPrimaryChannelLabel(latestStatus, latestPairing);
    const permLevel = resolvePermissionLevel(latestStatus);
    const isWritable = permLevel !== 'L0' || Boolean(latestStatus?.allowRemoteWrite);
    const statusPcWeb = latestStatus?.pcWeb || null;
    const pairingPcWeb = latestPairing?.pcWeb || null;
    const hasStatusPcWebUrls = Boolean(statusPcWeb?.urls && typeof statusPcWeb.urls === 'object' && Object.keys(statusPcWeb.urls).length > 0);
    const isPairingPcWebFresh = Boolean(
      pairingPcWeb &&
      (!statusPcWeb || (
        Boolean(pairingPcWeb.running) === Boolean(statusPcWeb.running) &&
        String(pairingPcWeb.primaryChannel || '') === String(statusPcWeb.primaryChannel || '') &&
        String(pairingPcWeb.url || '') === String(statusPcWeb.url || '') &&
        (!hasStatusPcWebUrls || channelKeysSignature(pairingPcWeb.urls) === channelKeysSignature(statusPcWeb.urls))
      ))
    );
    const pcWeb = isPairingPcWebFresh ? pairingPcWeb : (statusPcWeb || pairingPcWeb);
    const pcWebRunning = Boolean(pcWeb?.running);
    const pcWebFallbackUrl = pcWebRunning ? String(pcWeb.pairingUrl || pcWeb.url || '') : '';
    const pcWebPrimaryChannel = pcWeb?.primaryChannel && Object.prototype.hasOwnProperty.call(CHANNEL_LABELS, pcWeb.primaryChannel)
      ? pcWeb.primaryChannel
      : (pcWebRunning && pcWebFallbackUrl ? 'loopback' : 'offline');

    // 统一入口可用通道与当前选中通道（桌面端自动跳转 PC Web，手机端自动展示移动 PWA）
    const fallbackEntryUrl = (latestStatus?.primaryUrl && latestPairing?.primaryUrl && latestStatus.primaryUrl !== latestPairing.primaryUrl)
      ? latestStatus.primaryUrl
      : (latestPairing?.primaryUrl || latestStatus?.primaryUrl || latestStatus?.url || '');
    const entryUrlMap = {};
    if (latestPairing?.urls && typeof latestPairing.urls === 'object') {
      for (const chKey of CHANNEL_PRIORITY) {
        if (typeof latestPairing.urls[chKey] === 'string' && latestPairing.urls[chKey].trim()) {
          entryUrlMap[chKey] = latestPairing.urls[chKey].trim();
        }
      }
    }
    if (primaryKey !== 'offline' && fallbackEntryUrl && (!entryUrlMap[primaryKey] || latestStatus?.primaryUrl !== latestPairing?.primaryUrl)) {
      entryUrlMap[primaryKey] = fallbackEntryUrl;
    }
    const availableChannels = collectAvailableChannels(entryUrlMap);
    if (selectedChannel && !availableChannels.includes(selectedChannel)) {
      selectedChannel = '';
    }
    const activeChannel = resolveSelectedChannel(selectedChannel, availableChannels, primaryKey);
    const activeEntryUrl = entryUrlMap[activeChannel] || fallbackEntryUrl;
    const activeQrSvg = latestPairing?.qrSvgs?.[activeChannel]
      || (activeChannel === primaryKey ? (latestPairing?.qrSvg || '') : '');

    const activeChannelDisplayLabel = activeChannel && activeChannel !== 'offline'
      ? formatChannelOptionLabel(activeChannel, availableChannels)
      : primaryLabel;
    const hasExplicitPcWebChannels = Boolean(
      pcWeb?.channels && typeof pcWeb.channels === 'object' && Object.keys(pcWeb.channels).length > 0
    );
    const activeNonLoopbackChannel = activeChannel && activeChannel !== 'loopback' && activeChannel !== 'offline'
      ? activeChannel
      : '';
    const pcWebSupportsActiveChannel = !activeNonLoopbackChannel
      ? pcWebRunning
      : (hasExplicitPcWebChannels
        ? pcWeb.channels[activeNonLoopbackChannel] === true
        : Boolean(pcWeb?.urls?.[activeNonLoopbackChannel] || pcWeb?.authUrls?.[activeNonLoopbackChannel]));
    const needsChannelSync = Boolean(
      pcWebRunning &&
      activeNonLoopbackChannel &&
      !pcWebSupportsActiveChannel
    );

    function formatPcWebCloudflareHint(cfState) {
      if (!cfState || typeof cfState !== 'object') return '';
      if (cfState.mode === 'web_disabled') {
        return '远程 Cloudflare 隧道已在线；如需桌面端公网访问 PC Web，请同步远程通道或开启 PC Web 的 Cloudflare 开关。';
      }
      if (cfState.mode === 'remote_pending') {
        return 'Cloudflare 隧道连接中...';
      }
      if (cfState.mode === 'remote_error') {
        return `请检查远程访问中的 cloudflared 安装状态或隧道配置${cfState.reasonCode && cfState.reasonCode !== 'CLOUDFLARED_NOT_INSTALLED' ? `（${cfState.reasonCode}）` : ''}`;
      }
      if (cfState.mode === 'remote_tunnel_off') {
        return '远程访问尚未开启 Cloudflare 隧道，请前往「远程访问」开启 Cloudflare Tunnel 后即可自动共用。';
      }
      return '';
    }

    if (!docRef?.createElement) {
      if (!latestStatus) {
        panelNode.textContent = '正在等待远程访问状态...';
        return;
      }
      panelNode.textContent = [
        `通道: ${primaryLabel}`,
        `权限: ${PERMISSION_BADGE_LABELS[permLevel] || permLevel}`,
        `PC Web: ${pcWebRunning ? '就绪' : '未启动'}`
      ].join('\n');
      return;
    }

    panelNode.textContent = '';

    // 顶部优先通道展示、L0/L1/L2 权限徽章、只读/可写开关与统一通道切换
    const topCard = buildEl(docRef, 'div', 'settings-card-box ag-remote-top-card');
    const topRow = buildEl(docRef, 'div', 'ag-remote-top-row');

    const channelMeta = buildEl(docRef, 'div', 'ag-remote-channel-meta');
    channelMeta.appendChild(buildEl(docRef, 'span', 'ag-muted', '当前通道'));
    const channelChip = buildEl(docRef, 'span', 'ag-chip', activeChannelDisplayLabel);
    channelChip.setAttribute('data-remote-primary-channel', activeChannel || primaryKey);
    if ((activeChannel || primaryKey) === 'offline') channelChip.setAttribute('data-tone', 'muted');
    channelMeta.appendChild(channelChip);
    const permChip = buildEl(docRef, 'span', 'ag-chip', PERMISSION_BADGE_LABELS[permLevel] || permLevel);
    permChip.setAttribute('data-remote-permission-badge', permLevel);
    if (permLevel === 'L0') permChip.setAttribute('data-tone', 'muted');
    channelMeta.appendChild(permChip);
    topRow.appendChild(channelMeta);

    const modeSwitch = buildEl(docRef, 'div', 'ag-segmented ag-remote-mode-switch');
    modeSwitch.setAttribute('role', 'radiogroup');
    modeSwitch.setAttribute('aria-label', '访问权限');
    modeSwitch.setAttribute('data-remote-write-switch', 'true');

    const readBtn = buildEl(docRef, 'button', 'ag-remote-mode-btn', '只读');
    readBtn.type = 'button';
    readBtn.setAttribute('role', 'radio');
    readBtn.setAttribute('data-remote-mode', 'readonly');
    readBtn.setAttribute('data-active', !isWritable ? 'true' : 'false');
    readBtn.setAttribute('aria-checked', !isWritable ? 'true' : 'false');
    readBtn.addEventListener('click', () => setRemoteWrite(false));

    const writeBtn = buildEl(docRef, 'button', 'ag-remote-mode-btn', '可写');
    writeBtn.type = 'button';
    writeBtn.setAttribute('role', 'radio');
    writeBtn.setAttribute('data-remote-mode', 'writable');
    writeBtn.setAttribute('data-active', isWritable ? 'true' : 'false');
    writeBtn.setAttribute('aria-checked', isWritable ? 'true' : 'false');
    writeBtn.addEventListener('click', () => setRemoteWrite(true));

    modeSwitch.appendChild(readBtn);
    modeSwitch.appendChild(writeBtn);
    topRow.appendChild(modeSwitch);
    topCard.appendChild(topRow);
    if (availableChannels.length > 1) {
      topCard.appendChild(buildChannelSwitchEl(docRef, {
        availableKeys: availableChannels,
        activeKey: activeChannel,
        urlMap: entryUrlMap,
        switchAttr: 'data-remote-channel-switch',
        extraSwitchAttr: 'data-remote-mobile-channel-switch',
        optionAttr: 'data-remote-channel-option',
        extraOptionAttr: 'data-remote-mobile-channel-option',
        ariaLabel: '统一入口通道切换',
        onSelect(chKey) {
          selectedChannel = chKey;
          renderPanel();
        }
      }));
    }
    panelNode.appendChild(topCard);

    if (!latestStatus) {
      const empty = buildEl(docRef, 'div', 'settings-card-box');
      empty.appendChild(buildEl(docRef, 'div', 'ag-muted', '正在等待远程访问状态...'));
      panelNode.appendChild(empty);
      return;
    }

    // 统一访问入口卡片（隐藏链接明文，根据访问设备 UA 自动区分 PC Web 与手机端）
    const entryCard = buildEl(docRef, 'div', 'settings-card-box ag-remote-pair-stack');
    entryCard.setAttribute('data-remote-entry-card', 'true');
    entryCard.setAttribute('data-remote-mobile-card', 'true');

    const entryHead = buildEl(docRef, 'div', 'ag-remote-pcweb-head');
    const entryTitleWrap = buildEl(docRef, 'div', 'ag-remote-channel-meta');
    entryTitleWrap.appendChild(buildEl(docRef, 'span', 'ag-remote-pcweb-title', '统一访问入口'));
    if (activeChannel && activeChannel !== 'offline') {
      const entryChChip = buildEl(
        docRef,
        'span',
        'ag-chip',
        formatChannelOptionLabel(activeChannel, availableChannels)
      );
      entryChChip.setAttribute('data-remote-entry-channel', activeChannel);
      entryChChip.setAttribute('data-remote-mobile-channel', activeChannel);
      entryTitleWrap.appendChild(entryChChip);
    }
    entryHead.appendChild(entryTitleWrap);

    const pcWebStatusChip = buildEl(docRef, 'span', 'ag-chip', pcWebRunning ? 'PC + 手机' : '仅手机端');
    pcWebStatusChip.setAttribute('data-remote-pcweb-status', pcWebRunning ? 'running' : 'offline');
    if (!pcWebRunning) {
      pcWebStatusChip.setAttribute('data-tone', 'muted');
    }
    entryHead.appendChild(pcWebStatusChip);
    entryCard.appendChild(entryHead);

    if (activeQrSvg) {
      const qrBox = buildEl(docRef, 'div', 'ag-qr-box');
      qrBox.setAttribute('data-remote-entry-qr', 'true');
      qrBox.setAttribute('data-remote-mobile-qr', 'true');
      qrBox.innerHTML = activeQrSvg;
      entryCard.appendChild(qrBox);
    }

    const entryHintText = pcWebRunning
      ? '扫码或打开同一入口，桌面端自动展示 PC Web，手机端自动展示移动端。'
      : 'PC Web 工作台未启动，当前入口仅展示手机端；启动后将自动按设备区分展示。';
    const entryHintEl = buildEl(docRef, 'div', 'ag-remote-pcweb-hint', entryHintText);
    entryHintEl.setAttribute('data-remote-entry-hint', 'true');
    if (!pcWebRunning) {
      entryHintEl.setAttribute('data-remote-pcweb-hint', 'true');
    }
    entryCard.appendChild(entryHintEl);

    const entryActions = buildEl(docRef, 'div', 'ag-remote-actions');

    const openEntryBtn = buildEl(docRef, 'button', 'ag-btn ag-btn-primary', '浏览器打开');
    openEntryBtn.type = 'button';
    openEntryBtn.setAttribute('data-remote-entry-open', 'true');
    openEntryBtn.setAttribute('data-remote-mobile-open', 'true');
    if (!activeEntryUrl) openEntryBtn.disabled = true;
    openEntryBtn.addEventListener('click', () => {
      const targetUrl = activeEntryUrl;
      if (!targetUrl) return;
      const payload = activeChannel && activeChannel !== 'offline'
        ? { channel: activeChannel }
        : {};
      void ctx.bridge.post('/open-remote', payload)
        .then((res) => {
          if (!res?.ok) {
            globalThis.open?.(targetUrl, '_blank', 'noopener,noreferrer');
          }
          openEntryBtn.textContent = '已打开';
          clearTimeout(entryOpenHintTimer);
          entryOpenHintTimer = setTimeout(() => { openEntryBtn.textContent = '浏览器打开'; }, 1500);
        })
        .catch(() => {
          try { globalThis.open?.(targetUrl, '_blank', 'noopener,noreferrer'); } catch {}
          openEntryBtn.textContent = '已打开';
          clearTimeout(entryOpenHintTimer);
          entryOpenHintTimer = setTimeout(() => { openEntryBtn.textContent = '浏览器打开'; }, 1500);
        });
    });

    const copyBtn = buildEl(docRef, 'button', 'ag-btn', '复制链接');
    copyBtn.type = 'button';
    copyBtn.setAttribute('data-remote-copy-url', 'true');
    copyBtn.setAttribute('data-remote-entry-copy', 'true');
    if (!activeEntryUrl) copyBtn.disabled = true;
    copyBtn.addEventListener('click', () => {
      const nav = globalThis.navigator || docRef?.defaultView?.navigator;
      try { nav?.clipboard?.writeText?.(activeEntryUrl); } catch {}
      copyBtn.textContent = '已复制';
      clearTimeout(copyHintTimer);
      copyHintTimer = setTimeout(() => { copyBtn.textContent = '复制链接'; }, 1500);
    });

    entryActions.appendChild(openEntryBtn);
    entryActions.appendChild(copyBtn);

    if (needsChannelSync) {
      const syncChannelsBtn = buildEl(
        docRef,
        'button',
        'ag-btn',
        syncingPcWeb ? '同步中...' : '同步远程通道'
      );
      syncChannelsBtn.type = 'button';
      syncChannelsBtn.disabled = syncingPcWeb;
      syncChannelsBtn.setAttribute('data-remote-pcweb-sync', 'true');
      syncChannelsBtn.addEventListener('click', () => {
        if (syncingPcWeb) return;
        syncingPcWeb = true;
        syncChannelsBtn.disabled = true;
        syncChannelsBtn.textContent = '同步中...';
        void ctx.bridge.post('/sync-pc-web-channels', {})
          .then((res) => {
            syncingPcWeb = false;
            if (res?.ok) {
              selectedChannel = '';
              if (res.status) latestStatus = res.status;
              if (res.pairing) latestPairing = res.pairing;
              renderUnit();
              renderPanel();
              if (!res.pairing) {
                return refreshStatus(true);
              }
              return null;
            }
            syncChannelsBtn.disabled = false;
            syncChannelsBtn.textContent = '同步远程通道';
            return refreshStatus(true);
          })
          .catch(() => {
            syncingPcWeb = false;
            syncChannelsBtn.disabled = false;
            syncChannelsBtn.textContent = '同步远程通道';
          });
      });
      entryActions.appendChild(syncChannelsBtn);
    }

    entryCard.appendChild(entryActions);

    if (needsChannelSync) {
      const syncHintEl = buildEl(
        docRef,
        'div',
        'ag-remote-pcweb-hint',
        `当前通道「${activeChannelDisplayLabel}」尚未同步到 PC Web，点击「同步远程通道」后桌面端即可通过统一入口访问 PC Web。`
      );
      syncHintEl.setAttribute('data-remote-pcweb-sync-hint', 'true');
      entryCard.appendChild(syncHintEl);
    }

    const cfHintText = pcWebRunning ? formatPcWebCloudflareHint(pcWeb?.cloudflareState) : '';
    if (cfHintText && !needsChannelSync) {
      const cfHintEl = buildEl(docRef, 'div', 'ag-remote-pcweb-hint', cfHintText);
      cfHintEl.setAttribute('data-remote-pcweb-hint', 'true');
      entryCard.appendChild(cfHintEl);
    }

    panelNode.appendChild(entryCard);
  }

  function formatUnitText() {
    return formatPrimaryChannelLabel(latestStatus, latestPairing);
  }

  function renderUnit() {
    void ctx.topbar.updateUnit('remote', {
      label: formatUnitText(),
      iconSvg: buildRemoteIconSvg()
    }).catch(() => {});
  }

  popover = ctx.topbar.registerPopover({
    id: 'remote-panel',
    anchorId: 'remote',
    title: '远程访问',
    render(bodyNode) {
      bodyNode.setAttribute('data-remote-body', 'true');
      panelNode = bodyNode;
      renderPanel();
    },
    onToggle(open) {
      if (open) void refreshStatus(true);
    }
  });

  const stopUnit = ctx.topbar.registerUnit({
    id: 'remote',
    order: 60,
    iconSvg: buildRemoteIconSvg(),
    label: formatUnitText(),
    onClick() {
      popover?.toggle();
    }
  });

  const stopSettingsSub = ctx.settings.onChange((nextValues) => {
    latestStatus = mergeSettingsIntoStatus(nextValues, latestStatus);
    renderUnit();
    renderPanel();
    void refreshStatus(true);
  });

  const stopStateSub = ctx.state.subscribe('state:remote.status@1', (st) => {
    if (!st) return;
    const prevPrimaryUrl = latestStatus?.primaryUrl || latestPairing?.primaryUrl || '';
    const nextPrimaryUrl = st.primaryUrl || '';
    const prevPcWeb = latestStatus?.pcWeb || latestPairing?.pcWeb || null;
    const nextPcWeb = st.pcWeb || null;
    const pcWebChanged = Boolean(prevPcWeb?.running) !== Boolean(nextPcWeb?.running)
      || String(prevPcWeb?.primaryChannel || '') !== String(nextPcWeb?.primaryChannel || '')
      || String(prevPcWeb?.url || '') !== String(nextPcWeb?.url || '')
      || channelKeysSignature(prevPcWeb?.urls) !== channelKeysSignature(nextPcWeb?.urls);
    const primaryChanged = nextPrimaryUrl !== prevPrimaryUrl
      || String(latestStatus?.primaryChannel || '') !== String(st.primaryChannel || '')
      || enabledChannelsSignature(latestStatus?.channels) !== enabledChannelsSignature(st.channels);
    latestStatus = st;
    if (primaryChanged && latestPairing && latestPairing.primaryUrl !== nextPrimaryUrl) {
      latestPairing = {
        ...latestPairing,
        primaryChannel: st.primaryChannel,
        primaryUrl: nextPrimaryUrl
      };
    }
    if (pcWebChanged && latestPairing?.pcWeb) {
      latestPairing = {
        ...latestPairing,
        pcWeb: null
      };
    }
    renderUnit();
    renderPanel();
    if (primaryChanged || pcWebChanged) {
      void refreshStatus(true);
    }
  });

  const stopWebStateSub = ctx.state.subscribe('state:web.status@1', () => {
    void refreshStatus(true);
  });

  await refreshStatus(true);

  disposers.push(
    stopStyles,
    stopUnit,
    stopSettingsSub,
    stopStateSub,
    stopWebStateSub,
    () => { clearTimeout(copyHintTimer); copyHintTimer = null; },
    () => { clearTimeout(entryOpenHintTimer); entryOpenHintTimer = null; },
    () => { panelNode = null; },
    () => popover?.dispose?.()
  );
}

async function dispose() {
  for (const fn of disposers) {
    try { if (typeof fn === 'function') fn(); } catch {}
  }
  disposers = [];
}

module.exports = {
  REMOTE_PANEL_CSS,
  formatPrimaryChannelLabel,
  formatChannelSummary,
  mount,
  dispose
};
