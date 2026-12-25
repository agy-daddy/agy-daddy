(function (root) {
  'use strict';

  const _i18n = (typeof require === 'function' ? require('./host-i18n') : null) || root.__AGY_HOST_I18N__;

  function resolveLoc(locale) {
    const raw = locale !== undefined && locale !== null ? locale : (root?.__AGYHostLocale || 'zh-CN');
    return _i18n ? _i18n.normalizeLocale(raw, 'zh-CN') : 'zh-CN';
  }

  function tPerm(key, vars, locale) {
    return _i18n ? _i18n.t(key, vars, resolveLoc(locale)) : key;
  }

  const TRUST_BADGES = Object.freeze({
    T0: 'T0 官方',
    T1: 'T1 社区已审',
    T2: 'T2 未审核'
  });

  const KNOWN_PERM_KEYS = new Set([
    'dom:read', 'dom:write', 'page:main-world', 'rpc:read', 'rpc:write',
    'bridge:route', 'fs:plugin-data', 'fs:brain-read', 'fs:user-files',
    'net:listen', 'net:outbound:*', 'process:spawn', 'host:launch-args',
    'host:control', 'native:install', 'ui:desktop-overlay',
    'notifications:channel', 'git:read', 'git:write', 'github:read',
    'github:write', 'agents:adapter', 'approvals:request', 'approvals:respond',
    'env:*'
  ]);

  function formatPermissionLabel(perm, locale) {
    const p = String(perm || '');
    const loc = resolveLoc(locale);
    if (KNOWN_PERM_KEYS.has(p)) return tPerm(`perm.cap.${p}`, null, loc);
    if (p.startsWith('net:outbound:')) return tPerm('perm.cap.netOutbound', { target: p.slice('net:outbound:'.length) }, loc);
    if (p.startsWith('env:')) return tPerm('perm.cap.envVar', { name: p.slice(4) }, loc);
    if (p.startsWith('fs:path:')) return tPerm('perm.cap.fsPath', { path: p.slice(8) }, loc);
    return p;
  }

  function formatIsolationLabel(report, plugin, locale) {
    const loc = resolveLoc(locale);
    const isolation = report?.nodeIsolation || plugin?.nodeIsolation || 'worker';
    const permModel = report?.permissionModel;
    if (isolation === 'in-process') return tPerm('perm.isolation.inProcess', null, loc);
    if (permModel === 'pending' || !permModel) return tPerm('perm.isolation.pending', null, loc);
    if (permModel === 'unsupported') return tPerm('perm.isolation.unsupported', null, loc);
    return tPerm('perm.isolation.enforced', null, loc);
  }

  function resolveCapModeLabel(cap, locale) {
    const loc = resolveLoc(locale);
    const raw = String(cap?.enforcementLabel || '');
    if (loc === 'zh-CN' && raw && raw !== 'IPC 强制' && raw !== '主进程信任' && raw !== '仅 fetch 校验') {
      return raw;
    }
    if (cap?.enforcement === 'enforced') return tPerm('perm.mode.enforced', null, loc);
    if (cap?.enforcement === 'pending') return tPerm('perm.mode.pending', null, loc);
    if (cap?.enforcement === 'unsupported') return tPerm('perm.mode.unsupported', null, loc);
    if (cap?.enforcement === 'host-api-enforced') {
      return String(cap.permission || '').startsWith('net:outbound:')
        ? tPerm('perm.mode.fetchGuard', null, loc)
        : tPerm('perm.mode.hostGuard', null, loc);
    }
    if (cap?.enforcement === 'in-process-trusted') return tPerm('perm.mode.builtinTrusted', null, loc);
    return tPerm('perm.mode.declarative', null, loc);
  }

  function computeReportSignature(plugin, report, locale) {
    const locKey = resolveLoc(locale);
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
    const writeGrantList = Array.isArray(plugin?.approvedWritePaths)
      ? plugin.approvedWritePaths.join(',')
      : (Array.isArray(report?.approvedWritePaths) ? report.approvedWritePaths.join(',') : '');
    const t2Warn = String(report?.t2Warning || '');
    return [locKey, id, trustLevel, nodeIsolation, permModel, envActive, refusal, caps, envList, writeGrantList, t2Warn].join('|');
  }

  function renderPluginPermissionsSection(doc, plugin = {}, opts = {}) {
    const locale = resolveLoc(opts?.locale);
    const T = (key, vars) => tPerm(key, vars, locale);
    const report = plugin.isolationReport && typeof plugin.isolationReport === 'object'
      ? plugin.isolationReport
      : null;
    const trustLevel = report?.trustLevel || plugin.trustLevel || 'T2';
    const trustLabel = trustLevel === 'T0' || trustLevel === 'T1' || trustLevel === 'T2'
      ? T(`perm.trust.${trustLevel}`)
      : `${trustLevel} ${plugin.badge || ''}`.trim();
    const grantedCaps = Array.isArray(report?.grantedCapabilities) && report.grantedCapabilities.length > 0
      ? report.grantedCapabilities
      : (Array.isArray(plugin.permissions) ? plugin.permissions.map((perm) => ({
          permission: perm,
          enforcement: perm === 'net:listen' || perm.startsWith('dom:') ? 'declarative' : 'host-api-enforced',
          enforced: perm !== 'net:listen' && !perm.startsWith('dom:')
        })) : []);
    const grantedEnv = Array.isArray(report?.grantedEnv) ? report.grantedEnv : [];
    const approvedWritePaths = Array.isArray(plugin?.approvedWritePaths) && plugin.approvedWritePaths.length > 0
      ? plugin.approvedWritePaths
      : (Array.isArray(report?.approvedWritePaths) ? report.approvedWritePaths : []);

    const wrap = doc.createElement('div');
    wrap.className = 'settings-pref-row';
    wrap.setAttribute('data-agy-permissions-panel', '1');
    wrap.setAttribute('data-agy-has-report', report ? '1' : '0');
    wrap.setAttribute('data-agy-report-sig', computeReportSignature(plugin, report, locale));
    if (plugin.id) wrap.setAttribute('data-plugin-id', String(plugin.id));

    const info = doc.createElement('div');
    info.className = 'ag-sv-row-info';

    const title = doc.createElement('span');
    title.className = 'ag-sv-row-title';
    title.textContent = T('perm.sectionTitle');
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
    isoChip.textContent = formatIsolationLabel(report, plugin, locale);
    metaRow.appendChild(isoChip);

    if (report?.nodeIsolation === 'worker' || trustLevel !== 'T0') {
      const envChip = doc.createElement('span');
      envChip.className = 'ag-chip';
      if (report?.envWhitelistActive === true) {
        envChip.setAttribute('data-tone', 'accent');
        envChip.textContent = T('perm.envWhitelist.active');
      } else if (report?.permissionModel === 'pending' || !report?.permissionModel) {
        envChip.setAttribute('data-tone', 'muted');
        envChip.textContent = T('perm.envWhitelist.pending');
      } else {
        envChip.setAttribute('data-tone', 'warn');
        envChip.textContent = T('perm.envWhitelist.inactive');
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
        const modeText = resolveCapModeLabel(cap, locale);
        chip.textContent = `${formatPermissionLabel(cap.permission, locale)} · ${modeText}`;
        chip.setAttribute('title', cap.note ? `${cap.permission}: ${cap.note}` : String(cap.permission || ''));
        capTags.appendChild(chip);
      }
      info.appendChild(capTags);
    }

    if (grantedEnv.length > 0) {
      const envDesc = doc.createElement('span');
      envDesc.className = 'ag-sv-row-desc';
      envDesc.textContent = T('perm.allowedEnv', { list: grantedEnv.join(', ') });
      info.appendChild(envDesc);
    }

    if (approvedWritePaths.length > 0) {
      const writeDesc = doc.createElement('span');
      writeDesc.className = 'ag-sv-row-desc';
      writeDesc.setAttribute('data-agy-approved-write-paths', '1');
      writeDesc.textContent = T('perm.approvedWritePaths', { list: approvedWritePaths.join(', ') });
      info.appendChild(writeDesc);
    }

    if (report?.refusalReason) {
      const refusalDesc = doc.createElement('span');
      refusalDesc.className = 'ag-sv-row-desc';
      refusalDesc.setAttribute('data-agy-refusal-reason', '1');
      refusalDesc.textContent = T('perm.launchRefused', { reason: report.refusalReason });
      info.appendChild(refusalDesc);
    }

    if (trustLevel === 'T2') {
      const warnBox = doc.createElement('div');
      warnBox.className = 'ag-t2-warn-box';
      warnBox.setAttribute('data-agy-t2-warning', '1');
      warnBox.setAttribute('role', 'note');
      const sep = T('perm.listSep');
      const enforcedList = Array.isArray(report?.enforcedSummary) && report.enforcedSummary.length > 0
        ? report.enforcedSummary.join(sep)
        : T('perm.t2.enforcedFallback');
      const nonEnforcedList = Array.isArray(report?.declarativeSummary) && report.declarativeSummary.length > 0
        ? report.declarativeSummary.join(sep)
        : T('perm.t2.nonEnforcedFallback');
      const headline = report?.t2Warning || T('perm.t2.headline');
      const warnTitle = doc.createElement('div');
      warnTitle.className = 'ag-t2-warn-title';
      warnTitle.textContent = headline;
      const warnBody = doc.createElement('div');
      warnBody.className = 'ag-sv-row-desc';
      warnBody.textContent = T('perm.t2.body', { enforced: enforcedList, nonEnforced: nonEnforcedList });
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
          const url = typeof input === 'string' ? input : (input && 'url' in input ? input.url : '');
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
