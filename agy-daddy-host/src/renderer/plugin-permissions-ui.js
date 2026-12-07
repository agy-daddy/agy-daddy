(function (root) {
  'use strict';

  const TRUST_BADGES = Object.freeze({
    T0: 'T0 官方',
    T1: 'T1 社区已审',
    T2: 'T2 未审核'
  });

  const PERMISSION_LABELS = Object.freeze({
    'dom:read': '读取页面内容',
    'dom:write': '修改页面界面',
    'page:main-world': '访问主页面环境',
    'rpc:read': '读取对话与状态',
    'rpc:write': '修改对话与设置',
    'bridge:route': '注册本地服务接口',
    'fs:plugin-data': '读写插件数据目录',
    'fs:brain-read': '只读会话记录目录',
    'fs:user-files': '读取工作区文件',
    'net:listen': '监听本地网络端口',
    'net:outbound:*': '访问外部网络',
    'process:spawn': '启动外部子进程',
    'host:launch-args': '配置启动参数',
    'host:control': '调用底座管理接口',
    'native:install': '同步原生扩展配置',
    'ui:desktop-overlay': '显示桌面悬浮窗口',
    'notifications:channel': '注册通知通道',
    'git:read': '读取 Git 状态',
    'git:write': '执行 Git 变更操作',
    'github:read': '读取 GitHub 信息',
    'github:write': '提交 GitHub 操作',
    'agents:adapter': '接入外部 Agent',
    'env:*': '读取环境变量'
  });

  function formatPermissionLabel(perm) {
    const p = String(perm || '');
    if (PERMISSION_LABELS[p]) return PERMISSION_LABELS[p];
    if (p.startsWith('net:outbound:')) return `访问外网（${p.slice('net:outbound:'.length)}）`;
    if (p.startsWith('env:')) return `读取环境变量（${p.slice(4)}）`;
    if (p.startsWith('fs:path:')) return `读取目录（${p.slice(8)}）`;
    return p;
  }

  function formatIsolationLabel(report, plugin) {
    const isolation = report?.nodeIsolation || plugin?.nodeIsolation || 'worker';
    const permModel = report?.permissionModel;
    if (isolation === 'in-process') return '底座内运行';
    if (permModel === 'pending' || !permModel) return '独立隔离进程（未启动）';
    if (permModel === 'unsupported') return '独立隔离进程（未启用权限隔离）';
    return '独立隔离进程（权限隔离已启用）';
  }

  function resolveCapModeLabel(cap) {
    const raw = String(cap?.enforcementLabel || '');
    if (raw && raw !== 'IPC 强制' && raw !== '主进程信任' && raw !== '仅 fetch 校验') {
      return raw;
    }
    if (cap?.enforcement === 'enforced') return '已隔离';
    if (cap?.enforcement === 'pending') return '未启动';
    if (cap?.enforcement === 'unsupported') return '未启用';
    if (cap?.enforcement === 'host-api-enforced') {
      return String(cap.permission || '').startsWith('net:outbound:') ? '仅网络请求校验' : '底座校验';
    }
    if (cap?.enforcement === 'in-process-trusted') return '官方内置信任';
    return '仅声明';
  }

  function computeReportSignature(plugin, report) {
    const id = String(plugin?.id || '');
    const trustLevel = String(report?.trustLevel || plugin?.trustLevel || 'T2');
    const nodeIsolation = String(report?.nodeIsolation || plugin?.nodeIsolation || 'worker');
    const permModel = String(report?.permissionModel || '');
    const envActive = report?.envWhitelistActive === true ? '1' : '0';
    const refusal = String(report?.refusalReason || '');
    const caps = Array.isArray(report?.grantedCapabilities)
      ? report.grantedCapabilities.map((c) => `${c.permission}:${c.enforcement}:${c.enforcementLabel || ''}:${c.enforced ? '1' : '0'}`).join(',')
      : (Array.isArray(plugin?.permissions) ? plugin.permissions.join(',') : '');
    const envList = Array.isArray(report?.grantedEnv) ? report.grantedEnv.join(',') : '';
    const t2Warn = String(report?.t2Warning || '');
    return [id, trustLevel, nodeIsolation, permModel, envActive, refusal, caps, envList, t2Warn].join('|');
  }

  function renderPluginPermissionsSection(doc, plugin = {}) {
    const report = plugin.isolationReport && typeof plugin.isolationReport === 'object'
      ? plugin.isolationReport
      : null;
    const trustLevel = report?.trustLevel || plugin.trustLevel || 'T2';
    const trustLabel = TRUST_BADGES[trustLevel] || `${trustLevel} ${plugin.badge || ''}`.trim();
    const grantedCaps = Array.isArray(report?.grantedCapabilities) && report.grantedCapabilities.length > 0
      ? report.grantedCapabilities
      : (Array.isArray(plugin.permissions) ? plugin.permissions.map((perm) => ({
          permission: perm,
          enforcement: perm === 'net:listen' || perm.startsWith('dom:') ? 'declarative' : 'host-api-enforced',
          enforced: perm !== 'net:listen' && !perm.startsWith('dom:')
        })) : []);
    const grantedEnv = Array.isArray(report?.grantedEnv) ? report.grantedEnv : [];

    const wrap = doc.createElement('div');
    wrap.className = 'settings-pref-row';
    wrap.setAttribute('data-agy-permissions-panel', '1');
    wrap.setAttribute('data-agy-has-report', report ? '1' : '0');
    wrap.setAttribute('data-agy-report-sig', computeReportSignature(plugin, report));
    if (plugin.id) wrap.setAttribute('data-plugin-id', String(plugin.id));

    const info = doc.createElement('div');
    info.className = 'ag-sv-row-info';

    const title = doc.createElement('span');
    title.className = 'ag-sv-row-title';
    title.textContent = '权限与运行隔离';
    info.appendChild(title);

    const metaRow = doc.createElement('div');
    metaRow.className = 'ag-channels-row';

    const trustChip = doc.createElement('span');
    trustChip.className = 'ag-chip';
    trustChip.setAttribute('data-tone', trustLevel === 'T2' ? 'warn' : 'accent');
    trustChip.textContent = trustLabel;
    metaRow.appendChild(trustChip);

    const isoChip = doc.createElement('span');
    isoChip.className = 'ag-chip';
    isoChip.setAttribute('data-tone', 'muted');
    isoChip.textContent = formatIsolationLabel(report, plugin);
    metaRow.appendChild(isoChip);

    if (report?.nodeIsolation === 'worker' || trustLevel !== 'T0') {
      const envChip = doc.createElement('span');
      envChip.className = 'ag-chip';
      if (report?.envWhitelistActive === true) {
        envChip.setAttribute('data-tone', 'accent');
        envChip.textContent = '环境变量白名单：已启用';
      } else if (report?.permissionModel === 'pending' || !report?.permissionModel) {
        envChip.setAttribute('data-tone', 'muted');
        envChip.textContent = '环境变量白名单：未启动';
      } else {
        envChip.setAttribute('data-tone', 'warn');
        envChip.textContent = '环境变量白名单：未启用';
      }
      metaRow.appendChild(envChip);
    }
    info.appendChild(metaRow);

    if (grantedCaps.length > 0) {
      const capTags = doc.createElement('div');
      capTags.className = 'ag-channels-row';
      for (const cap of grantedCaps) {
        const chip = doc.createElement('span');
        chip.className = 'ag-chip';
        chip.setAttribute('data-tone', cap.enforced ? 'accent' : 'muted');
        const modeText = resolveCapModeLabel(cap);
        chip.textContent = `${formatPermissionLabel(cap.permission)} · ${modeText}`;
        chip.setAttribute('title', cap.note ? `${cap.permission}：${cap.note}` : String(cap.permission || ''));
        capTags.appendChild(chip);
      }
      info.appendChild(capTags);
    }

    if (grantedEnv.length > 0) {
      const envDesc = doc.createElement('span');
      envDesc.className = 'ag-sv-row-desc';
      envDesc.textContent = `已放行环境变量：${grantedEnv.join(', ')}`;
      info.appendChild(envDesc);
    }

    if (report?.refusalReason) {
      const refusalDesc = doc.createElement('span');
      refusalDesc.className = 'ag-sv-row-desc';
      refusalDesc.setAttribute('data-agy-refusal-reason', '1');
      refusalDesc.textContent = `拒绝启动原因：${report.refusalReason}`;
      info.appendChild(refusalDesc);
    }

    if (trustLevel === 'T2') {
      const warnBox = doc.createElement('div');
      warnBox.className = 'ag-t2-warn-box';
      warnBox.setAttribute('data-agy-t2-warning', '1');
      warnBox.setAttribute('role', 'note');
      const enforcedList = Array.isArray(report?.enforcedSummary) && report.enforcedSummary.length > 0
        ? report.enforcedSummary.join('；')
        : '宿主接口权限与白名单校验';
      const nonEnforcedList = Array.isArray(report?.declarativeSummary) && report.declarativeSummary.length > 0
        ? report.declarativeSummary.join('；')
        : '后台隔离状态待确认，网络访问与页面读写权限仅作声明登记';
      const headline = report?.t2Warning || 'T2 未审核插件权限提示';
      const warnTitle = doc.createElement('div');
      warnTitle.className = 'ag-t2-warn-title';
      warnTitle.textContent = headline;
      const warnBody = doc.createElement('div');
      warnBody.className = 'ag-sv-row-desc';
      warnBody.textContent = `已强制隔离：${enforcedList}。未强制隔离（仅声明/待启动）：${nonEnforcedList}。`;
      warnBox.appendChild(warnTitle);
      warnBox.appendChild(warnBody);
      info.appendChild(warnBox);
    }

    wrap.appendChild(info);
    return wrap;
  }

  function attachPluginPermissionsEnhancer(doc, getPluginById) {
    if (!doc || typeof doc.querySelector !== 'function') return { enhanceNow: () => 0, disconnect: () => {} };

    const enhanceContainer = (rootNode) => {
      if (!rootNode || typeof rootNode.querySelectorAll !== 'function') return 0;
      let mounted = 0;
      const toggles = rootNode.querySelectorAll('[data-plugin-toggle]');
      for (const toggle of toggles) {
        const pluginId = toggle.getAttribute('data-plugin-toggle');
        if (!pluginId) continue;
        let card = toggle.parentElement;
        while (card && !String(card.className || '').includes('settings-card-box')) {
          card = card.parentElement;
        }
        if (!card) continue;
        const healthEl = card.querySelector('#agy-detail-health-summary');
        if (!healthEl) continue;
        const resolvedPlugin = typeof getPluginById === 'function' ? getPluginById(pluginId) : null;
        const plugin = resolvedPlugin || {
          id: pluginId,
          permissions: []
        };
        const nextSig = computeReportSignature(plugin, plugin.isolationReport);
        const existingPanel = card.querySelector('[data-agy-permissions-panel="1"]');
        if (existingPanel) {
          const existingSig = existingPanel.getAttribute('data-agy-report-sig');
          if (existingSig === nextSig) continue;
          if (typeof existingPanel.remove === 'function') existingPanel.remove();
        }
        const panel = renderPluginPermissionsSection(doc, plugin);
        let healthRow = healthEl.parentElement;
        while (healthRow && healthRow.parentElement !== card) {
          healthRow = healthRow.parentElement;
        }
        if (healthRow && typeof card.insertBefore === 'function') {
          card.insertBefore(panel, healthRow);
        } else {
          card.appendChild(panel);
        }
        mounted++;
      }
      return mounted;
    };

    const getScopeRoots = () => {
      const roots = [];
      const host = doc.getElementById ? doc.getElementById('agy-daddy-host') : null;
      if (host) roots.push(host.shadowRoot || host);
      const nativeMount = doc.getElementById ? doc.getElementById('agy-native-settings-mount') : null;
      if (nativeMount) roots.push(nativeMount.shadowRoot || nativeMount);
      return roots;
    };

    const observers = new Map();
    let bodyObs = null;
    const observeRoot = (scopeRoot) => {
      if (!scopeRoot || observers.has(scopeRoot)) return;
      if (typeof root.MutationObserver === 'function') {
        const obs = new root.MutationObserver(() => {
          enhanceContainer(scopeRoot);
        });
        obs.observe(scopeRoot, { childList: true, subtree: true });
        observers.set(scopeRoot, obs);
      } else {
        observers.set(scopeRoot, null);
      }
    };

    const ensureObserver = () => {
      const scopeRoots = getScopeRoots();
      for (const scopeRoot of scopeRoots) {
        enhanceContainer(scopeRoot);
        observeRoot(scopeRoot);
      }
      if (!bodyObs && doc.body && typeof root.MutationObserver === 'function' && typeof doc.getElementById === 'function') {
        bodyObs = new root.MutationObserver(() => {
          const currentRoots = getScopeRoots();
          for (const sr of currentRoots) {
            if (!observers.has(sr)) {
              enhanceContainer(sr);
              observeRoot(sr);
            }
          }
        });
        bodyObs.observe(doc.body, { childList: true, subtree: false });
      }
      return scopeRoots.length > 0;
    };

    ensureObserver();
    return {
      enhanceNow: () => {
        let total = 0;
        for (const scopeRoot of getScopeRoots()) {
          total += enhanceContainer(scopeRoot);
        }
        return total;
      },
      ensureObserver,
      disconnect: () => {
        for (const obs of observers.values()) {
          if (obs) obs.disconnect();
        }
        observers.clear();
        if (bodyObs) {
          bodyObs.disconnect();
          bodyObs = null;
        }
      }
    };
  }

  function installBrowserEnhancer() {
    if (typeof root.document === 'undefined') return;
    const pluginCache = root.__AGYPluginPermissionsCache instanceof Map
      ? root.__AGYPluginPermissionsCache
      : (root.__AGYPluginPermissionsCache = new Map());
    const enhancer = attachPluginPermissionsEnhancer(root.document, (id) => pluginCache.get(id) || null);
    root.__AGYPluginPermissionsOnUpdate = () => {
      enhancer.ensureObserver();
      enhancer.enhanceNow();
    };

    if (typeof root.fetch === 'function' && !root.__AGYPluginPermissionsFetchWrapped) {
      const origFetch = root.fetch.bind(root);
      root.__AGYPluginPermissionsFetchWrapped = true;
      root.fetch = async function wrappedPermissionsFetch(input, init) {
        const res = await origFetch(input, init);
        try {
          const url = typeof input === 'string' ? input : (input?.url || '');
          if (url.includes('/host/plugins')) {
            res.clone().json().then((data) => {
              let updated = false;
              if (Array.isArray(data?.plugins)) {
                for (const p of data.plugins) {
                  if (p?.id) {
                    pluginCache.set(p.id, p);
                    updated = true;
                  }
                }
              }
              if (updated && typeof root.__AGYPluginPermissionsOnUpdate === 'function') {
                root.__AGYPluginPermissionsOnUpdate();
              }
            }).catch(() => {});
          }
        } catch {}
        return res;
      };
    }

    if (!enhancer.ensureObserver() && typeof root.setTimeout === 'function') {
      let tries = 0;
      const retry = () => {
        if (enhancer.ensureObserver() || ++tries >= 240) return;
        root.setTimeout(retry, 250);
      };
      root.setTimeout(retry, 250);
    }
  }

  if (typeof module === 'undefined' || !module.exports) {
    installBrowserEnhancer();
  }

  const api = {
    TRUST_BADGES,
    formatPermissionLabel,
    formatIsolationLabel,
    renderPluginPermissionsSection,
    attachPluginPermissionsEnhancer
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.__AGYPluginPermissionsUI = api;
  }
})(globalThis);
