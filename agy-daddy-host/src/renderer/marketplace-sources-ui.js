(function (root) {
  'use strict';

  const _i18n = (typeof require === 'function' ? require('./host-i18n') : null) || root.__AGY_HOST_I18N__;

  function resolveLoc(locale) {
    const raw = locale !== undefined && locale !== null ? locale : (root?.__AGYHostLocale || 'zh-CN');
    return _i18n ? _i18n.normalizeLocale(raw, 'zh-CN') : 'zh-CN';
  }

  function tSrc(key, vars, locale) {
    return _i18n ? _i18n.t(key, vars, resolveLoc(locale)) : key;
  }

  const SOURCE_TYPE_LABELS = Object.freeze({
    official: '官方',
    github: 'GitHub',
    npm: 'npm',
    git: 'Git'
  });

  const KNOWN_SOURCE_TYPES = new Set(['official', 'github', 'npm', 'git']);

  const SOURCE_ERROR_MESSAGES = Object.freeze({
    SOURCE_INVALID_CONFIG: '配置参数格式无效，请检查标红字段',
    SOURCE_UNSAFE_INPUT: '检测到不安全的路径或协议参数，已拦截保存',
    SOURCE_DUPLICATE_TARGET: '已存在相同配置的来源',
    SOURCE_NOT_FOUND: '未找到指定的插件来源',
    SOURCE_BUILTIN_IMMUTABLE: '系统内置官方源不可删除或修改核心配置，仅支持启用或停用',
    SOURCE_PRIORITY_INVALID: '内置官方源固定保持最高优先级，自定义来源仅可在第 1 位及之后排序',
    SOURCE_AUTH_FAILED: '连接鉴权失败，请检查 Token 是否有效且具备仓库/包读取权限',
    SOURCE_RATE_LIMITED: 'GitHub API 请求达到限流上限，建议配置 GitHub Token 或镜像地址后重试',
    SOURCE_TARGET_NOT_FOUND: '未找到目标仓库、分支（ref）或 npm 包，请核对地址与名称拼写',
    SOURCE_INDEX_NOT_FOUND: '目标中未发现有效的 agy-plugin.json 或 registry.json，请确认结构或子目录（subpath）',
    SOURCE_NPM_SEARCH_UNSUPPORTED: '当前 npm 源不支持搜索接口（/-/v1/search），请切换为「指定包名」模式',
    SOURCE_GIT_EXEC_FAILED: 'Git 或 SSH 执行失败，请确认本机已安装 git 且 SSH 密钥可用，或改用 HTTPS + Token',
    SOURCE_NETWORK_TIMEOUT: '连接超时，请检查网络连接、代理设置或镜像地址后重试',
    SOURCE_NETWORK_ERROR: '网络连接异常，请检查网络或代理设置后重试',
    SOURCE_RESERVED_ID_CONFLICT: '来源包含官方保留插件 ID（agy-daddy.*），已按安全策略拦截',
    CROSS_SOURCE_REPLACE_CONFIRM: '插件已从其他来源安装，请确认是否覆盖安装并切换更新来源'
  });

  const KNOWN_SOURCE_ERROR_CODES = new Set(Object.keys(SOURCE_ERROR_MESSAGES));

  const SOURCE_ICONS = Object.freeze({
    chevronLeft: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>',
    plus: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="M5 12h14"/></svg>',
    refresh: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>',
    arrowUp: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg>',
    arrowDown: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
    close: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>'
  });

  const NPM_PACKAGE_RE = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;
  const NPM_SCOPE_RE = /^@[a-z0-9][a-z0-9._-]*$/;
  const NPM_DIST_TAG_RE = /^[a-zA-Z0-9._-]{1,64}$/;
  const GITHUB_SEG_RE = /^[a-zA-Z0-9._-]+$/;
  const GIT_SCP_RE = /^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+:[a-zA-Z0-9._/-]+$/;

  function createSvgIcon(doc, markup) {
    const span = doc.createElement('span');
    span.className = 'ag-svg-icon';
    span.setAttribute('aria-hidden', 'true');
    span.innerHTML = markup;
    return span;
  }

  function createSpinner(doc) {
    const sp = doc.createElement('span');
    sp.className = 'ag-spinner';
    return sp;
  }

  function getSourceTypeLabel(type, locale) {
    const loc = resolveLoc(locale);
    if (KNOWN_SOURCE_TYPES.has(type)) return tSrc(`sources.type.${type}`, null, loc);
    return String(type || tSrc('sources.type.custom', null, loc));
  }

  function formatMarketplaceSourceError(res, fallback, locale) {
    const loc = resolveLoc(locale);
    const defaultFallback = fallback || tSrc('sources.opFailed', null, loc);
    if (!res || typeof res !== 'object') return defaultFallback;
    if (typeof res.errorCode === 'string' && KNOWN_SOURCE_ERROR_CODES.has(res.errorCode)) {
      return tSrc(`sources.err.${res.errorCode}`, null, loc);
    }
    if (typeof res.error === 'string' && res.error.trim()) return res.error.trim();
    if (typeof res.errorMessage === 'string' && res.errorMessage.trim()) return res.errorMessage.trim();
    if (typeof res.message === 'string' && res.message.trim()) return res.message.trim();
    return defaultFallback;
  }

  function normalizePackagesInput(raw) {
    const list = Array.isArray(raw)
      ? raw.map((x) => String(x || '').trim())
      : String(raw || '').split(/[\n,\s]+/).map((x) => x.trim());
    const seen = new Set();
    const out = [];
    for (const item of list) {
      if (!item || seen.has(item)) continue;
      seen.add(item);
      out.push(item);
    }
    return out;
  }

  function validateRefValue(raw, locale) {
    const loc = resolveLoc(locale);
    const val = String(raw || '').trim();
    if (!val) return { ok: true, value: '' };
    if (val.length > 128) return { ok: false, error: tSrc('sources.val.refTooLong', null, loc) };
    if (val.startsWith('-')) return { ok: false, error: tSrc('sources.val.refLeadingDash', null, loc) };
    if (/[\s\x00-\x1f\x7f\\~^?*\[:]/.test(val) || val.includes('..') || val.includes('@{')) {
      return { ok: false, error: tSrc('sources.val.refInvalid', null, loc) };
    }
    return { ok: true, value: val };
  }

  function validateSubpathValue(raw, locale) {
    const loc = resolveLoc(locale);
    const val = String(raw || '').trim();
    if (!val) return { ok: true, value: '' };
    if (val.startsWith('/') || val.startsWith('\\') || val.includes('\\') || val.includes(':') || val.includes('\0')) {
      return { ok: false, error: tSrc('sources.val.subpathAbs', null, loc) };
    }
    const segs = val.replace(/\/+$/, '').split('/');
    for (const seg of segs) {
      if (!seg || seg === '.' || seg === '..') {
        return { ok: false, error: tSrc('sources.val.subpathSeg', null, loc) };
      }
    }
    return { ok: true, value: segs.join('/') };
  }

  function validateHttpUrlValue(raw, { required = false, label = 'URL', locale = undefined } = {}) {
    const loc = resolveLoc(locale);
    const val = String(raw || '').trim();
    if (!val) {
      return required ? { ok: false, error: tSrc('sources.val.urlRequired', { label }, loc) } : { ok: true, value: '' };
    }
    if (/[\s\x00-\x1f\x7f]/.test(val)) {
      return { ok: false, error: tSrc('sources.val.urlWhitespace', { label }, loc) };
    }
    try {
      const parsed = new URL(val);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false, error: tSrc('sources.val.urlProtocol', { label }, loc) };
      }
      if (parsed.username || parsed.password) {
        return { ok: false, error: tSrc('sources.val.urlCredentials', { label }, loc) };
      }
      return { ok: true, value: val.replace(/\/+$/, '') };
    } catch {
      return { ok: false, error: tSrc('sources.val.urlInvalid', { label }, loc) };
    }
  }

  function validateSourceDraftLocally(type, draft = {}, isEdit = false, hasToken = false, locale) {
    const loc = resolveLoc(locale);
    const T = (key, vars) => tSrc(key, vars, loc);
    const fieldErrors = {};
    const srcType = String(type || draft.type || 'github').trim().toLowerCase();
    const rawConfig = draft.config && typeof draft.config === 'object' ? draft.config : draft;
    const name = String(draft.name || '').trim();
    if (name.length > 64) {
      fieldErrors.name = T('sources.val.nameTooLong');
    }

    const token = String(draft.token || '');
    const clearToken = Boolean(draft.clearToken);
    const normalizedConfig = {};

    if (srcType === 'github') {
      const rawRepo = String(rawConfig.repo || '').trim();
      let normalizedRepo = '';
      if (!rawRepo) {
        fieldErrors.repo = T('sources.val.githubRepoRequired');
      } else if (/^https?:\/\//i.test(rawRepo)) {
        try {
          const parsed = new URL(rawRepo);
          const host = parsed.hostname.toLowerCase();
          if (host !== 'github.com' && host !== 'www.github.com') {
            fieldErrors.repo = T('sources.val.githubHostOnly');
          } else {
            const cleanedPath = parsed.pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
            const parts = cleanedPath.split('/');
            if (parts.length !== 2 || !GITHUB_SEG_RE.test(parts[0]) || !GITHUB_SEG_RE.test(parts[1]) || parts[0] === '.' || parts[0] === '..' || parts[1] === '.' || parts[1] === '..') {
              fieldErrors.repo = T('sources.val.githubRepoInvalid');
            } else {
              normalizedRepo = `${parts[0]}/${parts[1]}`;
            }
          }
        } catch {
          fieldErrors.repo = T('sources.val.githubRepoInvalid');
        }
      } else {
        const cleaned = rawRepo.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
        const parts = cleaned.split('/');
        if (parts.length !== 2 || !GITHUB_SEG_RE.test(parts[0]) || !GITHUB_SEG_RE.test(parts[1]) || parts[0] === '.' || parts[0] === '..' || parts[1] === '.' || parts[1] === '..') {
          fieldErrors.repo = T('sources.val.githubRepoInvalid');
        } else {
          normalizedRepo = `${parts[0]}/${parts[1]}`;
        }
      }

      const refRes = validateRefValue(rawConfig.ref, locale);
      if (!refRes.ok) fieldErrors.ref = refRes.error;
      const subRes = validateSubpathValue(rawConfig.subpath, locale);
      if (!subRes.ok) fieldErrors.subpath = subRes.error;
      const mirrorRes = validateHttpUrlValue(rawConfig.mirrorUrl, { required: false, label: T('sources.val.mirrorLabel'), locale });
      if (!mirrorRes.ok) fieldErrors.mirrorUrl = mirrorRes.error;

      normalizedConfig.repo = normalizedRepo;
      normalizedConfig.ref = refRes.ok ? refRes.value : '';
      normalizedConfig.subpath = subRes.ok ? subRes.value : '';
      normalizedConfig.mirrorUrl = mirrorRes.ok ? mirrorRes.value : '';
    } else if (srcType === 'npm') {
      const regRes = validateHttpUrlValue(rawConfig.registryUrl || 'https://registry.npmjs.org', {
        required: true,
        label: T('sources.val.registryLabel'),
        locale
      });
      if (!regRes.ok) fieldErrors.registryUrl = regRes.error;

      const discoverMode = rawConfig.discoverMode === 'search' ? 'search' : 'packages';
      let packages = [];
      let scope = '';
      let keyword = '';

      if (discoverMode === 'packages') {
        packages = normalizePackagesInput(rawConfig.packages);
        if (packages.length === 0) {
          fieldErrors.packages = T('sources.val.npmPackagesRequired');
        } else if (packages.length > 50) {
          fieldErrors.packages = T('sources.val.npmPackagesTooMany');
        } else {
          for (const pkg of packages) {
            if (pkg.length > 214 || pkg.includes('..') || !NPM_PACKAGE_RE.test(pkg)) {
              fieldErrors.packages = T('sources.val.npmPackageInvalid', { pkg });
              break;
            }
          }
        }
      } else {
        scope = String(rawConfig.scope || '').trim();
        keyword = String(rawConfig.keyword || '').trim();
        if (!scope && !keyword) {
          fieldErrors.scope = T('sources.val.npmSearchRequired');
          fieldErrors.keyword = T('sources.val.npmSearchRequired');
        } else {
          if (scope && !NPM_SCOPE_RE.test(scope)) {
            fieldErrors.scope = T('sources.val.npmScopeInvalid');
          }
          if (keyword && (keyword.length > 64 || /[\x00-\x1f\x7f]/.test(keyword))) {
            fieldErrors.keyword = T('sources.val.npmKeywordInvalid');
          }
        }
      }

      const distTag = String(rawConfig.distTag || 'latest').trim() || 'latest';
      if (!NPM_DIST_TAG_RE.test(distTag)) {
        fieldErrors.distTag = T('sources.val.npmDistTagInvalid');
      }

      normalizedConfig.registryUrl = regRes.ok ? regRes.value : '';
      normalizedConfig.discoverMode = discoverMode;
      normalizedConfig.packages = packages;
      normalizedConfig.scope = scope;
      normalizedConfig.keyword = keyword;
      normalizedConfig.distTag = distTag;
    } else if (srcType === 'git') {
      const repoUrl = String(rawConfig.repoUrl || '').trim();
      if (!repoUrl) {
        fieldErrors.repoUrl = T('sources.val.gitUrlRequired');
      } else if (repoUrl.length > 512) {
        fieldErrors.repoUrl = T('sources.val.gitUrlTooLong');
      } else if (repoUrl.startsWith('-') || /[\s\x00-\x1f\x7f]/.test(repoUrl) || /[a-z0-9_-]+::/i.test(repoUrl)) {
        fieldErrors.repoUrl = T('sources.val.gitUrlUnsafe');
      } else if (/^https?:\/\//i.test(repoUrl)) {
        try {
          const parsed = new URL(repoUrl);
          if (parsed.username || parsed.password) {
            fieldErrors.repoUrl = T('sources.val.gitUrlCredentials');
          }
        } catch {
          fieldErrors.repoUrl = T('sources.val.gitUrlHttpInvalid');
        }
      } else if (/^ssh:\/\//i.test(repoUrl)) {
        try {
          const parsed = new URL(repoUrl);
          if (!parsed.hostname) fieldErrors.repoUrl = T('sources.val.gitUrlSshNoHost');
        } catch {
          fieldErrors.repoUrl = T('sources.val.gitUrlSshInvalid');
        }
      } else if (/^file:\/\//i.test(repoUrl)) {
        try {
          new URL(repoUrl);
        } catch {
          fieldErrors.repoUrl = T('sources.val.gitUrlFileInvalid');
        }
      } else if (GIT_SCP_RE.test(repoUrl)) {
        const afterColon = repoUrl.split(':')[1] || '';
        const segs = afterColon.split('/');
        if (afterColon.startsWith('-') || segs.some((s) => s === '..')) {
          fieldErrors.repoUrl = T('sources.val.gitUrlScpUnsafe');
        }
      } else {
        fieldErrors.repoUrl = T('sources.val.gitUrlProtocol');
      }

      const refRes = validateRefValue(rawConfig.ref, locale);
      if (!refRes.ok) fieldErrors.ref = refRes.error;
      const subRes = validateSubpathValue(rawConfig.subpath, locale);
      if (!subRes.ok) fieldErrors.subpath = subRes.error;

      let authType = String(rawConfig.authType || '').trim();
      if (!authType) {
        if (/^(?:ssh:\/\/|[^/]+@[^:]+:)/i.test(repoUrl)) authType = 'ssh';
        else if (token.trim()) authType = 'token';
        else authType = 'none';
      }
      if (authType !== 'none' && authType !== 'token' && authType !== 'ssh') {
        fieldErrors.authType = T('sources.val.authTypeInvalid');
      } else if (authType === 'token') {
        if (repoUrl && !/^https?:\/\//i.test(repoUrl)) {
          fieldErrors.authType = T('sources.val.authTokenHttpOnly');
        }
        const hasKeptToken = isEdit && hasToken && !clearToken;
        if (!token.trim() && !hasKeptToken) {
          fieldErrors.token = T('sources.val.authTokenRequired');
        }
      }

      const username = String(rawConfig.username || '').trim();
      if (username.length > 128 || /[:\x00-\x1f\x7f]/.test(username)) {
        fieldErrors.username = T('sources.val.usernameInvalid');
      }

      normalizedConfig.repoUrl = repoUrl;
      normalizedConfig.ref = refRes.ok ? refRes.value : '';
      normalizedConfig.subpath = subRes.ok ? subRes.value : '';
      normalizedConfig.authType = authType;
      normalizedConfig.username = username;
    } else {
      fieldErrors.type = T('sources.val.unsupportedType', { type: srcType });
    }

    return {
      ok: Object.keys(fieldErrors).length === 0,
      fieldErrors,
      normalizedConfig,
      name
    };
  }

  function renderMarketplaceSourcesView(ctx) {
    const {
      doc,
      body,
      breadcrumbContainer = null,
      sources = [],
      loading = false,
      syncingAll = false,
      rowBusyMap = new Map(),
      confirmDeleteId = null,
      returnView = 'plugins',
      hasBridge = false,
      locale,
      handlers = {}
    } = ctx;
    const loc = resolveLoc(locale);
    const T = (key, vars) => tSrc(key, vars, loc);

    const view = doc.createElement('div');
    view.id = 'agy-marketplace-sources-view';
    view.className = 'ag-sources-view';

    const crumb = doc.createElement('div');
    crumb.className = 'ag-sv-breadcrumb';
    const backBtn = doc.createElement('button');
    backBtn.type = 'button';
    backBtn.id = 'agy-marketplace-sources-back-btn';
    backBtn.className = 'ag-btn ag-btn-ghost';
    backBtn.appendChild(createSvgIcon(doc, SOURCE_ICONS.chevronLeft));
    const backLbl = doc.createElement('span');
    backLbl.textContent = returnView === 'marketplace' ? T('sources.view.backMarketplace') : T('sources.view.backGeneral');
    backBtn.appendChild(backLbl);
    backBtn.addEventListener('click', () => handlers.onBack?.());
    crumb.appendChild(backBtn);
    if (breadcrumbContainer && typeof breadcrumbContainer.appendChild === 'function') {
      breadcrumbContainer.appendChild(crumb);
    } else {
      view.appendChild(crumb);
    }

    const heroWrap = doc.createElement('div');
    heroWrap.className = 'ag-sv-detail-hero';
    const headRow = doc.createElement('div');
    headRow.className = 'ag-sv-detail-head-row';

    const identity = doc.createElement('div');
    identity.className = 'ag-sv-detail-identity';
    const titleEl = doc.createElement('h1');
    titleEl.className = 'ag-sv-detail-title';
    titleEl.textContent = T('sources.view.title');
    const descEl = doc.createElement('div');
    descEl.className = 'ag-plugin-meta';
    descEl.textContent = T('sources.view.subtitle');
    identity.appendChild(titleEl);
    identity.appendChild(descEl);
    headRow.appendChild(identity);

    const toolbar = doc.createElement('div');
    toolbar.className = 'ag-plugin-actions';

    const syncAllBtn = doc.createElement('button');
    syncAllBtn.type = 'button';
    syncAllBtn.id = 'agy-source-sync-all-btn';
    syncAllBtn.className = 'ag-btn';
    syncAllBtn.disabled = Boolean(syncingAll || loading || !hasBridge);
    if (syncingAll) {
      syncAllBtn.appendChild(createSpinner(doc));
    } else {
      syncAllBtn.appendChild(createSvgIcon(doc, SOURCE_ICONS.refresh));
    }
    const syncLbl = doc.createElement('span');
    syncLbl.textContent = syncingAll ? T('sources.view.syncingAll') : T('sources.view.syncAll');
    syncAllBtn.appendChild(syncLbl);
    syncAllBtn.addEventListener('click', () => handlers.onSyncAll?.());
    toolbar.appendChild(syncAllBtn);

    const addBtn = doc.createElement('button');
    addBtn.type = 'button';
    addBtn.id = 'agy-source-add-btn';
    addBtn.className = 'ag-btn ag-btn-primary';
    addBtn.disabled = Boolean(syncingAll || !hasBridge);
    addBtn.appendChild(createSvgIcon(doc, SOURCE_ICONS.plus));
    const addLbl = doc.createElement('span');
    addLbl.textContent = T('sources.view.addSource');
    addBtn.appendChild(addLbl);
    addBtn.addEventListener('click', () => handlers.onOpenAddModal?.());
    toolbar.appendChild(addBtn);

    headRow.appendChild(toolbar);
    heroWrap.appendChild(headRow);
    view.appendChild(heroWrap);

    const card = doc.createElement('div');
    card.className = 'settings-card-box';
    card.id = 'agy-marketplace-sources-card';

    if (loading) {
      const loadRow = doc.createElement('div');
      loadRow.id = 'agy-marketplace-sources-loading';
      loadRow.className = 'ag-sources-loading-row';
      loadRow.appendChild(createSpinner(doc));
      const loadText = doc.createElement('span');
      loadText.textContent = T('sources.view.loading');
      loadRow.appendChild(loadText);
      card.appendChild(loadRow);
      view.appendChild(card);
      body.appendChild(view);
      return view;
    }

    if (!Array.isArray(sources) || sources.length === 0) {
      const empty = doc.createElement('div');
      empty.className = 'ag-sv-empty';
      empty.textContent = T('sources.view.empty');
      card.appendChild(empty);
      view.appendChild(card);
      body.appendChild(view);
      return view;
    }

    const customSources = sources.filter((s) => !s.builtIn);

    for (const src of sources) {
      const rowBusy = rowBusyMap instanceof Map ? rowBusyMap.get(src.id) : null;
      const isRowBusy = Boolean(rowBusy);
      const isControlDisabled = isRowBusy || syncingAll || !hasBridge;

      const row = doc.createElement('div');
      row.className = 'settings-pref-row ag-source-row';
      row.setAttribute('data-source-row', src.id);
      row.setAttribute('data-source-type', src.type || '');
      row.setAttribute('data-enabled', src.enabled !== false ? 'true' : 'false');

      const info = doc.createElement('div');
      info.className = 'ag-sv-row-info';

      const titleLine = doc.createElement('div');
      titleLine.className = 'ag-plugin-info';

      const typeChip = doc.createElement('span');
      typeChip.className = 'ag-chip ag-market-source-chip';
      typeChip.setAttribute('data-source-type', src.type || 'official');
      if (src.builtIn) typeChip.setAttribute('data-tone', 'accent');
      typeChip.textContent = getSourceTypeLabel(src.type, locale);
      titleLine.appendChild(typeChip);

      const nameEl = doc.createElement('span');
      nameEl.className = 'ag-sv-row-title';
      nameEl.textContent = src.name || src.id;
      titleLine.appendChild(nameEl);

      const prioChip = doc.createElement('span');
      prioChip.className = 'ag-chip';
      prioChip.setAttribute('data-tone', 'muted');
      prioChip.textContent = `#${Number(src.priority ?? 0)}`;
      titleLine.appendChild(prioChip);

      if (src.hasToken) {
        const tokChip = doc.createElement('span');
        tokChip.className = 'ag-chip';
        tokChip.setAttribute('data-tone', 'accent');
        tokChip.textContent = T('sources.row.tokenConfigured');
        titleLine.appendChild(tokChip);
      }

      const syncChip = doc.createElement('span');
      syncChip.className = 'ag-chip';
      const syncState = src.syncState || {};
      if (src.enabled === false) {
        syncChip.setAttribute('data-tone', 'muted');
        syncChip.textContent = T('sources.row.disabled');
      } else if (syncState.status === 'error') {
        syncChip.setAttribute('data-tone', 'danger');
        syncChip.textContent = (syncState.usingBundledFallback || syncState.usingCachedFallback)
          ? T('sources.row.offlineFallback', { count: Number(syncState.pluginCount || 0) })
          : T('sources.row.syncError');
      } else if (syncState.status === 'ok') {
        syncChip.textContent = syncState.usingBundledFallback
          ? T('sources.row.offlineFallback', { count: Number(syncState.pluginCount || 0) })
          : T('sources.row.synced', { count: Number(syncState.pluginCount || 0) });
      } else {
        syncChip.setAttribute('data-tone', 'muted');
        syncChip.textContent = T('sources.row.pendingSync');
      }
      titleLine.appendChild(syncChip);

      info.appendChild(titleLine);

      const targetDesc = doc.createElement('span');
      targetDesc.className = 'ag-sv-row-desc';
      targetDesc.textContent = src.targetSummary || (src.builtIn
        ? T('sources.row.officialSummary')
        : src.id);
      info.appendChild(targetDesc);

      if (src.enabled !== false && syncState.status === 'error' && syncState.errorMessage) {
        const errLine = doc.createElement('span');
        errLine.className = 'ag-field-error';
        errLine.textContent = syncState.errorMessage;
        info.appendChild(errLine);
      }

      row.appendChild(info);

      const actions = doc.createElement('div');
      actions.className = 'ag-plugin-actions ag-source-row-actions';

      if (isRowBusy) {
        const busyWrap = doc.createElement('span');
        busyWrap.className = 'ag-source-row-busy';
        busyWrap.setAttribute('data-source-busy', src.id);
        busyWrap.appendChild(createSpinner(doc));
        actions.appendChild(busyWrap);
      }

      const toggleLbl = doc.createElement('label');
      toggleLbl.className = 'ag-toggle-label';
      toggleLbl.setAttribute('title', src.enabled !== false ? T('sources.row.disableTitle') : T('sources.row.enableTitle'));
      const toggleInput = doc.createElement('input');
      toggleInput.type = 'checkbox';
      toggleInput.setAttribute('data-source-toggle', src.id);
      toggleInput.setAttribute('aria-label', src.enabled !== false ? T('sources.row.disableAria', { name: src.name || src.id }) : T('sources.row.enableAria', { name: src.name || src.id }));
      toggleInput.checked = src.enabled !== false;
      toggleInput.disabled = isControlDisabled;
      toggleInput.addEventListener('change', () => {
        handlers.onToggle?.(src, Boolean(toggleInput.checked));
      });
      toggleLbl.appendChild(toggleInput);
      actions.appendChild(toggleLbl);

      if (!src.builtIn) {
        const customIdx = customSources.findIndex((c) => c.id === src.id);
        const isFirstCustom = customIdx <= 0 || Number(src.priority) <= 1;
        const isLastCustom = customIdx < 0 || customIdx >= customSources.length - 1;

        const upBtn = doc.createElement('button');
        upBtn.type = 'button';
        upBtn.className = 'ag-btn';
        upBtn.setAttribute('data-source-move-up', src.id);
        upBtn.setAttribute('title', T('sources.row.moveUpTitle'));
        upBtn.setAttribute('aria-label', T('sources.row.moveUpAria', { name: src.name || src.id }));
        upBtn.disabled = isFirstCustom || isControlDisabled;
        upBtn.appendChild(createSvgIcon(doc, SOURCE_ICONS.arrowUp));
        upBtn.addEventListener('click', () => handlers.onReorder?.(src, 'up'));
        actions.appendChild(upBtn);

        const downBtn = doc.createElement('button');
        downBtn.type = 'button';
        downBtn.className = 'ag-btn';
        downBtn.setAttribute('data-source-move-down', src.id);
        downBtn.setAttribute('title', T('sources.row.moveDownTitle'));
        downBtn.setAttribute('aria-label', T('sources.row.moveDownAria', { name: src.name || src.id }));
        downBtn.disabled = isLastCustom || isControlDisabled;
        downBtn.appendChild(createSvgIcon(doc, SOURCE_ICONS.arrowDown));
        downBtn.addEventListener('click', () => handlers.onReorder?.(src, 'down'));
        actions.appendChild(downBtn);

        const testBtn = doc.createElement('button');
        testBtn.type = 'button';
        testBtn.className = 'ag-btn';
        testBtn.setAttribute('data-source-test', src.id);
        testBtn.disabled = isControlDisabled;
        if (rowBusy === 'test') {
          testBtn.appendChild(createSpinner(doc));
        }
        const testLbl = doc.createElement('span');
        testLbl.textContent = rowBusy === 'test' ? T('sources.row.testing') : T('sources.row.testConnection');
        testBtn.appendChild(testLbl);
        testBtn.addEventListener('click', () => handlers.onTestSaved?.(src));
        actions.appendChild(testBtn);

        const editBtn = doc.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'ag-btn';
        editBtn.setAttribute('data-source-edit', src.id);
        editBtn.disabled = isControlDisabled;
        editBtn.textContent = T('sources.row.edit');
        editBtn.addEventListener('click', () => handlers.onOpenEditModal?.(src));
        actions.appendChild(editBtn);

        const confirmingDelete = confirmDeleteId === src.id;
        const delBtn = doc.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'ag-btn ag-btn-danger';
        delBtn.setAttribute('data-source-delete', src.id);
        delBtn.disabled = isControlDisabled;
        delBtn.textContent = confirmingDelete ? T('sources.row.confirmDelete') : T('sources.row.delete');
        delBtn.addEventListener('click', () => handlers.onDelete?.(src));
        actions.appendChild(delBtn);
      }

      row.appendChild(actions);
      card.appendChild(row);
    }

    view.appendChild(card);
    body.appendChild(view);
    return view;
  }

  function appendFieldError(doc, parent, fieldErrors, key, errorId) {
    const msg = fieldErrors && fieldErrors[key];
    if (!msg) return null;
    const err = doc.createElement('div');
    if (errorId) err.id = errorId;
    err.className = 'ag-field-error';
    err.setAttribute('data-field-error', key);
    err.setAttribute('role', 'alert');
    err.textContent = msg;
    parent.appendChild(err);
    return err;
  }

  function renderMarketplaceSourceModal(ctx) {
    const {
      doc,
      container,
      modalState,
      hasBridge = false,
      locale,
      handlers = {}
    } = ctx;
    const loc = resolveLoc(locale);
    const T = (key, vars) => tSrc(key, vars, loc);

    if (!container) return null;
    const stale = container.querySelector?.('#agy-marketplace-source-modal-backdrop');
    if (stale?.remove) stale.remove();

    if (!modalState) return null;

    const isEdit = modalState.mode === 'edit';
    const locked = Boolean(modalState.saving || modalState.testing);
    const fieldErrors = modalState.fieldErrors || {};
    const cfg = modalState.config || {};

    const backdrop = doc.createElement('div');
    backdrop.id = 'agy-marketplace-source-modal-backdrop';
    backdrop.className = 'ag-field-modal-backdrop';
    backdrop.addEventListener('click', (ev) => {
      if (!locked && (!ev || ev.target === backdrop)) {
        handlers.onClose?.();
      }
    });

    const dialog = doc.createElement('div');
    dialog.id = 'agy-marketplace-source-modal';
    dialog.className = 'ag-field-modal-dialog ag-source-modal-dialog';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', isEdit ? T('sources.modal.editTitle') : T('sources.modal.addTitle'));

    const header = doc.createElement('div');
    header.className = 'ag-field-modal-header';
    const titleWrap = doc.createElement('div');
    titleWrap.className = 'ag-field-modal-title-wrap';
    const titleEl = doc.createElement('h2');
    titleEl.className = 'ag-field-modal-title';
    titleEl.textContent = isEdit ? T('sources.modal.editTitle') : T('sources.modal.addTitle');
    const descEl = doc.createElement('p');
    descEl.className = 'ag-field-modal-desc';
    descEl.textContent = T('sources.modal.subtitle');
    titleWrap.appendChild(titleEl);
    titleWrap.appendChild(descEl);

    const headerActions = doc.createElement('div');
    headerActions.className = 'ag-field-modal-header-actions';
    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.id = 'agy-source-modal-close';
    closeBtn.className = 'ag-icon-btn';
    closeBtn.disabled = locked;
    closeBtn.setAttribute('title', T('sources.modal.closeTitle'));
    closeBtn.setAttribute('aria-label', T('sources.modal.closeAria'));
    closeBtn.appendChild(createSvgIcon(doc, SOURCE_ICONS.close));
    closeBtn.addEventListener('click', () => {
      if (!locked) handlers.onClose?.();
    });
    headerActions.appendChild(closeBtn);
    header.appendChild(titleWrap);
    header.appendChild(headerActions);
    dialog.appendChild(header);

    const body = doc.createElement('div');
    body.className = 'ag-field-modal-body ag-source-modal-body';

    // 类型选择器
    const typeWrap = doc.createElement('div');
    typeWrap.className = 'ag-source-type-bar';
    const typeSeg = doc.createElement('div');
    typeSeg.className = 'ag-segmented';
    typeSeg.setAttribute('data-source-type-selector', 'true');
    for (const tab of [
      { id: 'github', label: 'GitHub' },
      { id: 'npm', label: 'npm' },
      { id: 'git', label: T('sources.modal.typeCustomGit') }
    ]) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      const active = modalState.type === tab.id;
      btn.className = active ? 'switch-pill-btn active' : 'switch-pill-btn';
      btn.setAttribute('data-source-type-tab', tab.id);
      btn.setAttribute('data-active', active ? 'true' : 'false');
      btn.disabled = isEdit || locked;
      btn.textContent = tab.label;
      btn.addEventListener('click', () => {
        if (!isEdit && !locked && modalState.type !== tab.id) {
          handlers.onSwitchType?.(tab.id);
        }
      });
      typeSeg.appendChild(btn);
    }
    typeWrap.appendChild(typeSeg);
    body.appendChild(typeWrap);

    const formCard = doc.createElement('div');
    formCard.className = 'settings-card-box ag-source-form-card';

    const makeTextRow = ({ id, label, value, placeholder, type = 'text', errorKey, onInput, onBlur = undefined, extraNode = undefined }) => {
      const row = doc.createElement('div');
      row.className = 'ag-field-row ag-source-field-row';
      const lbl = doc.createElement('label');
      lbl.className = 'ag-field-label';
      lbl.setAttribute('for', id);
      lbl.textContent = label;
      const input = doc.createElement('input');
      input.type = type;
      input.id = id;
      input.className = 'settings-input ag-source-input';
      input.value = value ?? '';
      input.placeholder = placeholder || '';
      input.disabled = locked;
      if (errorKey && fieldErrors[errorKey]) {
        input.setAttribute('aria-invalid', 'true');
        input.setAttribute('aria-describedby', `${id}-error`);
      }
      input.addEventListener('input', () => onInput?.(input.value));
      input.addEventListener('change', () => onInput?.(input.value));
      if (onBlur) {
        input.addEventListener('blur', () => onBlur(input.value));
      }
      row.appendChild(lbl);
      row.appendChild(input);
      if (extraNode) row.appendChild(extraNode);
      if (errorKey) appendFieldError(doc, row, fieldErrors, errorKey, `${id}-error`);
      return row;
    };

    // 来源名称（通用）
    formCard.appendChild(makeTextRow({
      id: 'agy-source-field-name',
      label: T('sources.modal.displayNameLabel'),
      value: modalState.name || '',
      placeholder: T('sources.modal.displayNamePlaceholder'),
      errorKey: 'name',
      onInput: (val) => { modalState.name = val; },
      onBlur: () => handlers.onValidateField?.('name')
    }));

    const tokenPlaceholder = isEdit && modalState.hasToken && !modalState.clearToken
      ? T('sources.modal.tokenSavedPlaceholder')
      : T('sources.modal.tokenInputPlaceholder');

    const buildClearTokenNode = () => {
      if (!isEdit || !modalState.hasToken) return null;
      const wrap = doc.createElement('div');
      wrap.className = 'ag-source-token-actions';
      const clrBtn = doc.createElement('button');
      clrBtn.type = 'button';
      clrBtn.id = 'agy-source-clear-token-btn';
      clrBtn.className = 'ag-btn';
      clrBtn.disabled = locked;
      clrBtn.textContent = modalState.clearToken ? T('sources.modal.clearTokenMarked') : T('sources.modal.clearToken');
      clrBtn.addEventListener('click', () => {
        handlers.onToggleClearToken?.();
      });
      wrap.appendChild(clrBtn);
      return wrap;
    };

    if (modalState.type === 'github') {
      formCard.appendChild(makeTextRow({
        id: 'agy-source-field-repo',
        label: T('sources.modal.githubRepoLabel'),
        value: cfg.repo || '',
        placeholder: T('sources.modal.githubRepoPlaceholder'),
        errorKey: 'repo',
        onInput: (val) => { cfg.repo = val; },
        onBlur: () => handlers.onValidateField?.('repo')
      }));

      formCard.appendChild(makeTextRow({
        id: 'agy-source-field-ref',
        label: T('sources.modal.refLabel'),
        value: cfg.ref || '',
        placeholder: T('sources.modal.githubRefPlaceholder'),
        errorKey: 'ref',
        onInput: (val) => { cfg.ref = val; },
        onBlur: () => handlers.onValidateField?.('ref')
      }));

      formCard.appendChild(makeTextRow({
        id: 'agy-source-field-subpath',
        label: T('sources.modal.subpathLabel'),
        value: cfg.subpath || '',
        placeholder: T('sources.modal.githubSubpathPlaceholder'),
        errorKey: 'subpath',
        onInput: (val) => { cfg.subpath = val; },
        onBlur: () => handlers.onValidateField?.('subpath')
      }));

      formCard.appendChild(makeTextRow({
        id: 'agy-source-field-mirrorUrl',
        label: T('sources.modal.mirrorLabel'),
        value: cfg.mirrorUrl || '',
        placeholder: T('sources.modal.mirrorPlaceholder'),
        errorKey: 'mirrorUrl',
        onInput: (val) => { cfg.mirrorUrl = val; },
        onBlur: () => handlers.onValidateField?.('mirrorUrl')
      }));

      formCard.appendChild(makeTextRow({
        id: 'agy-source-field-token',
        label: T('sources.modal.githubTokenLabel'),
        type: 'password',
        value: modalState.token || '',
        placeholder: tokenPlaceholder,
        errorKey: 'token',
        onInput: (val) => { modalState.token = val; },
        extraNode: buildClearTokenNode()
      }));
    } else if (modalState.type === 'npm') {
      const presetBar = doc.createElement('div');
      presetBar.className = 'ag-source-preset-row';
      for (const preset of [
        { id: 'official', label: T('sources.modal.npmOfficial'), url: 'https://registry.npmjs.org' },
        { id: 'npmmirror', label: T('sources.modal.npmmirror'), url: 'https://registry.npmmirror.com' }
      ]) {
        const pBtn = doc.createElement('button');
        pBtn.type = 'button';
        pBtn.className = 'ag-btn ag-source-preset-btn';
        pBtn.setAttribute('data-npm-preset', preset.id);
        pBtn.disabled = locked;
        pBtn.textContent = preset.label;
        pBtn.addEventListener('click', () => {
          handlers.onApplyNpmPreset?.(preset.url);
        });
        presetBar.appendChild(pBtn);
      }

      formCard.appendChild(makeTextRow({
        id: 'agy-source-field-registryUrl',
        label: T('sources.modal.registryLabel'),
        value: cfg.registryUrl ?? 'https://registry.npmjs.org',
        placeholder: 'https://registry.npmjs.org',
        errorKey: 'registryUrl',
        onInput: (val) => { cfg.registryUrl = val; },
        onBlur: () => handlers.onValidateField?.('registryUrl'),
        extraNode: presetBar
      }));

      const modeRow = doc.createElement('div');
      modeRow.className = 'ag-field-row ag-source-field-row';
      const modeLbl = doc.createElement('span');
      modeLbl.className = 'ag-field-label';
      modeLbl.textContent = T('sources.modal.discoveryMode');
      const modeSeg = doc.createElement('div');
      modeSeg.className = 'ag-segmented';
      const curMode = cfg.discoverMode === 'search' ? 'search' : 'packages';
      for (const dm of [
        { id: 'packages', label: T('sources.modal.modePackages') },
        { id: 'search', label: T('sources.modal.modeSearch') }
      ]) {
        const dmBtn = doc.createElement('button');
        dmBtn.type = 'button';
        const active = curMode === dm.id;
        dmBtn.className = active ? 'switch-pill-btn active' : 'switch-pill-btn';
        dmBtn.setAttribute('data-npm-discover-mode', dm.id);
        dmBtn.setAttribute('data-active', active ? 'true' : 'false');
        dmBtn.disabled = locked;
        dmBtn.textContent = dm.label;
        dmBtn.addEventListener('click', () => {
          if (!locked && curMode !== dm.id) {
            handlers.onUpdateConfig?.({ discoverMode: dm.id }, true);
          }
        });
        modeSeg.appendChild(dmBtn);
      }
      modeRow.appendChild(modeLbl);
      modeRow.appendChild(modeSeg);
      formCard.appendChild(modeRow);

      if (curMode === 'packages') {
        const pkgRow = doc.createElement('div');
        pkgRow.className = 'ag-field-row ag-source-field-row';
        const pkgLbl = doc.createElement('label');
        pkgLbl.className = 'ag-field-label';
        pkgLbl.setAttribute('for', 'agy-source-field-packages');
        pkgLbl.textContent = T('sources.modal.npmPackagesLabel');
        const pkgInput = doc.createElement('textarea');
        pkgInput.id = 'agy-source-field-packages';
        pkgInput.className = 'settings-input ag-source-textarea';
        pkgInput.placeholder = T('sources.modal.npmPackagesPlaceholder');
        pkgInput.value = Array.isArray(cfg.packages) ? cfg.packages.join('\n') : String(cfg.packages || '');
        pkgInput.disabled = locked;
        if (fieldErrors.packages) {
          pkgInput.setAttribute('aria-invalid', 'true');
          pkgInput.setAttribute('aria-describedby', 'agy-source-field-packages-error');
        }
        const syncPackages = () => {
          cfg.packages = pkgInput.value;
        };
        pkgInput.addEventListener('input', syncPackages);
        pkgInput.addEventListener('change', syncPackages);
        pkgInput.addEventListener('blur', () => handlers.onValidateField?.('packages'));
        pkgRow.appendChild(pkgLbl);
        pkgRow.appendChild(pkgInput);
        appendFieldError(doc, pkgRow, fieldErrors, 'packages', 'agy-source-field-packages-error');
        formCard.appendChild(pkgRow);
      } else {
        formCard.appendChild(makeTextRow({
          id: 'agy-source-field-scope',
          label: T('sources.modal.npmScopeLabel'),
          value: cfg.scope || '',
          placeholder: T('sources.modal.npmScopePlaceholder'),
          errorKey: 'scope',
          onInput: (val) => { cfg.scope = val; },
          onBlur: () => handlers.onValidateField?.('scope')
        }));

        formCard.appendChild(makeTextRow({
          id: 'agy-source-field-keyword',
          label: T('sources.modal.npmKeywordLabel'),
          value: cfg.keyword || '',
          placeholder: T('sources.modal.npmKeywordPlaceholder'),
          errorKey: 'keyword',
          onInput: (val) => { cfg.keyword = val; },
          onBlur: () => handlers.onValidateField?.('keyword')
        }));
      }

      formCard.appendChild(makeTextRow({
        id: 'agy-source-field-distTag',
        label: T('sources.modal.distTagLabel'),
        value: cfg.distTag || 'latest',
        placeholder: 'latest',
        errorKey: 'distTag',
        onInput: (val) => { cfg.distTag = val; },
        onBlur: () => handlers.onValidateField?.('distTag')
      }));

      formCard.appendChild(makeTextRow({
        id: 'agy-source-field-token',
        label: T('sources.modal.bearerTokenLabel'),
        type: 'password',
        value: modalState.token || '',
        placeholder: tokenPlaceholder,
        errorKey: 'token',
        onInput: (val) => { modalState.token = val; },
        extraNode: buildClearTokenNode()
      }));
    } else {
      formCard.appendChild(makeTextRow({
        id: 'agy-source-field-repoUrl',
        label: T('sources.modal.gitUrlLabel'),
        value: cfg.repoUrl || '',
        placeholder: T('sources.modal.gitUrlPlaceholder'),
        errorKey: 'repoUrl',
        onInput: (val) => { cfg.repoUrl = val; },
        onBlur: () => handlers.onValidateField?.('repoUrl')
      }));

      formCard.appendChild(makeTextRow({
        id: 'agy-source-field-ref',
        label: T('sources.modal.refLabel'),
        value: cfg.ref || '',
        placeholder: T('sources.modal.gitRefPlaceholder'),
        errorKey: 'ref',
        onInput: (val) => { cfg.ref = val; },
        onBlur: () => handlers.onValidateField?.('ref')
      }));

      formCard.appendChild(makeTextRow({
        id: 'agy-source-field-subpath',
        label: T('sources.modal.subpathLabel'),
        value: cfg.subpath || '',
        placeholder: T('sources.modal.gitSubpathPlaceholder'),
        errorKey: 'subpath',
        onInput: (val) => { cfg.subpath = val; },
        onBlur: () => handlers.onValidateField?.('subpath')
      }));

      const authRow = doc.createElement('div');
      authRow.className = 'ag-field-row ag-source-field-row';
      const authLbl = doc.createElement('label');
      authLbl.className = 'ag-field-label';
      authLbl.setAttribute('for', 'agy-source-field-authType');
      authLbl.textContent = T('sources.modal.authLabel');
      const authSel = doc.createElement('select');
      authSel.id = 'agy-source-field-authType';
      authSel.className = 'settings-input ag-source-input';
      authSel.disabled = locked;
      for (const opt of [
        { value: 'none', label: T('sources.modal.authNone') },
        { value: 'token', label: T('sources.modal.authToken') },
        { value: 'ssh', label: T('sources.modal.authSsh') }
      ]) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        authSel.appendChild(o);
      }
      const curAuth = cfg.authType || 'none';
      authSel.value = curAuth;
      authSel.addEventListener('change', () => {
        handlers.onUpdateConfig?.({ authType: String(authSel.value || 'none') }, true);
      });
      authRow.appendChild(authLbl);
      authRow.appendChild(authSel);
      appendFieldError(doc, authRow, fieldErrors, 'authType');
      formCard.appendChild(authRow);

      if (curAuth === 'token') {
        formCard.appendChild(makeTextRow({
          id: 'agy-source-field-username',
          label: T('sources.modal.usernameLabel'),
          value: cfg.username || '',
          placeholder: T('sources.modal.usernamePlaceholder'),
          errorKey: 'username',
          onInput: (val) => { cfg.username = val; },
          onBlur: () => handlers.onValidateField?.('username')
        }));

        formCard.appendChild(makeTextRow({
          id: 'agy-source-field-token',
          label: T('sources.modal.accessTokenLabel'),
          type: 'password',
          value: modalState.token || '',
          placeholder: isEdit && modalState.hasToken && !modalState.clearToken
            ? T('sources.modal.tokenSavedPlaceholder')
            : T('sources.modal.accessTokenPlaceholder'),
          errorKey: 'token',
          onInput: (val) => { modalState.token = val; },
          onBlur: () => handlers.onValidateField?.('token'),
          extraNode: buildClearTokenNode()
        }));
      } else if (curAuth === 'ssh') {
        const sshHint = doc.createElement('div');
        sshHint.className = 'ag-sv-row-desc';
        sshHint.textContent = T('sources.modal.sshHint');
        formCard.appendChild(sshHint);
      }
    }

    // 启用开关
    const enabledRow = doc.createElement('div');
    enabledRow.className = 'settings-pref-row ag-source-enabled-row';
    const enabledInfo = doc.createElement('div');
    enabledInfo.className = 'ag-sv-row-info';
    const enabledTitle = doc.createElement('span');
    enabledTitle.className = 'ag-sv-row-title';
    enabledTitle.textContent = T('sources.modal.enableTitle');
    const enabledDesc = doc.createElement('span');
    enabledDesc.className = 'ag-sv-row-desc';
    enabledDesc.textContent = T('sources.modal.enableDesc');
    enabledInfo.appendChild(enabledTitle);
    enabledInfo.appendChild(enabledDesc);
    const enabledLbl = doc.createElement('label');
    enabledLbl.className = 'ag-toggle-label';
    const enabledChk = doc.createElement('input');
    enabledChk.type = 'checkbox';
    enabledChk.id = 'agy-source-field-enabled';
    enabledChk.checked = modalState.enabled !== false;
    enabledChk.disabled = locked;
    enabledChk.addEventListener('change', () => {
      modalState.enabled = Boolean(enabledChk.checked);
    });
    enabledLbl.appendChild(enabledChk);
    enabledRow.appendChild(enabledInfo);
    enabledRow.appendChild(enabledLbl);
    formCard.appendChild(enabledRow);

    body.appendChild(formCard);

    if (modalState.testing || modalState.testResult) {
      const testBox = doc.createElement('div');
      testBox.id = 'agy-source-modal-test-result';
      testBox.className = 'ag-source-test-result';
      testBox.setAttribute('aria-live', 'polite');
      if (modalState.testing) {
        testBox.setAttribute('data-tone', 'info');
        testBox.appendChild(createSpinner(doc));
        const txt = doc.createElement('span');
        txt.textContent = T('sources.modal.testingText');
        testBox.appendChild(txt);
      } else if (modalState.testResult.ok) {
        testBox.setAttribute('data-tone', 'ok');
        const samples = Array.isArray(modalState.testResult.samplePlugins)
          ? modalState.testResult.samplePlugins.slice(0, 3).map((p) => p.displayName || p.id).filter(Boolean)
          : [];
        const latency = modalState.testResult.latencyMs !== undefined
          ? (loc === 'zh-CN' || loc === 'zh-TW' ? `（${modalState.testResult.latencyMs}ms）` : ` (${modalState.testResult.latencyMs}ms)`)
          : '';
        const count = Number(modalState.testResult.pluginCount || 0);
        const samplesText = samples.length > 0
          ? T('sources.modal.testOkSamples', { list: samples.join(T('sources.modal.testOkSep')) })
          : '';
        const txt = doc.createElement('span');
        txt.textContent = T('sources.modal.testOk', { latency, count, samples: samplesText });
        testBox.appendChild(txt);
      } else {
        testBox.setAttribute('data-tone', 'error');
        const txt = doc.createElement('span');
        txt.textContent = formatMarketplaceSourceError(modalState.testResult, T('sources.modal.testFailed'), locale);
        testBox.appendChild(txt);
      }
      body.appendChild(testBox);
    }

    if (modalState.formError) {
      const formErr = doc.createElement('div');
      formErr.id = 'agy-source-modal-form-error';
      formErr.className = 'ag-source-test-result';
      formErr.setAttribute('data-tone', 'error');
      formErr.setAttribute('role', 'alert');
      formErr.textContent = modalState.formError;
      body.appendChild(formErr);
    }

    dialog.appendChild(body);

    const footer = doc.createElement('div');
    footer.className = 'ag-field-modal-footer';

    const leftFooter = doc.createElement('div');
    leftFooter.className = 'ag-field-modal-footer-left';
    const testBtn = doc.createElement('button');
    testBtn.type = 'button';
    testBtn.id = 'agy-source-modal-test-btn';
    testBtn.className = 'ag-btn';
    testBtn.disabled = locked || !hasBridge;
    if (modalState.testing) {
      testBtn.appendChild(createSpinner(doc));
    }
    const testBtnLbl = doc.createElement('span');
    testBtnLbl.textContent = modalState.testing ? T('sources.modal.testingBtn') : T('sources.row.testConnection');
    testBtn.appendChild(testBtnLbl);
    testBtn.addEventListener('click', () => handlers.onTestDraft?.());
    leftFooter.appendChild(testBtn);

    const rightFooter = doc.createElement('div');
    rightFooter.className = 'ag-field-modal-footer-right';
    const cancelBtn = doc.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.id = 'agy-source-modal-cancel-btn';
    cancelBtn.className = 'ag-btn';
    cancelBtn.disabled = locked;
    cancelBtn.textContent = T('sources.modal.cancel');
    cancelBtn.addEventListener('click', () => {
      if (!locked) handlers.onClose?.();
    });

    const saveBtn = doc.createElement('button');
    saveBtn.type = 'button';
    saveBtn.id = 'agy-source-modal-save-btn';
    saveBtn.className = 'ag-btn ag-btn-primary';
    saveBtn.disabled = locked || !hasBridge;
    if (modalState.saving) {
      saveBtn.appendChild(createSpinner(doc));
    }
    const saveLbl = doc.createElement('span');
    saveLbl.textContent = modalState.saving ? T('sources.modal.savingBtn') : T('sources.modal.save');
    saveBtn.appendChild(saveLbl);
    saveBtn.addEventListener('click', () => handlers.onSave?.());

    rightFooter.appendChild(cancelBtn);
    rightFooter.appendChild(saveBtn);

    footer.appendChild(leftFooter);
    footer.appendChild(rightFooter);
    dialog.appendChild(footer);

    backdrop.appendChild(dialog);
    container.appendChild(backdrop);
    return backdrop;
  }

  function renderCrossSourceConfirmBox(ctx) {
    const {
      doc,
      containerEl,
      pending,
      busy = false,
      locale,
      onConfirm,
      onCancel
    } = ctx;
    if (!pending || !containerEl) return null;
    const loc = resolveLoc(locale);
    const T = (key, vars) => tSrc(key, vars, loc);

    const c = pending.conflict || {};
    const box = doc.createElement('div');
    box.id = 'agy-cross-source-confirm-box';
    box.className = 'ag-perm-confirm-box';
    box.setAttribute('role', 'alertdialog');

    const title = doc.createElement('div');
    title.className = 'ag-sv-row-title';
    title.textContent = T('sources.cross.title');
    box.appendChild(title);

    const desc = doc.createElement('div');
    desc.className = 'ag-sv-row-desc';
    const displayName = c.displayName || c.pluginId || T('sources.cross.thisPlugin');
    const pluginIdText = c.pluginId ? ` (${c.pluginId})` : '';
    const fromName = c.fromSourceName || c.fromSourceId || T('sources.cross.prevSource');
    const fromVer = c.fromVersion ? ` (v${c.fromVersion})` : '';
    const toName = c.toSourceName || c.toSourceId || pending.sourceId || T('sources.cross.newSource');
    const toVer = c.toVersion ? ` (v${c.toVersion})` : '';
    desc.textContent = T('sources.cross.body', {
      displayName,
      pluginIdText,
      fromName,
      fromVer,
      toName,
      toVer
    });
    box.appendChild(desc);

    const actions = doc.createElement('div');
    actions.className = 'ag-panel-actions';
    const confirmBtn = doc.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.id = 'agy-cross-source-confirm-btn';
    confirmBtn.className = 'ag-btn ag-btn-primary';
    confirmBtn.disabled = Boolean(busy);
    confirmBtn.textContent = T('sources.cross.confirm');
    confirmBtn.addEventListener('click', () => onConfirm?.(pending));

    const cancelBtn = doc.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.id = 'agy-cross-source-cancel-btn';
    cancelBtn.className = 'ag-btn';
    cancelBtn.disabled = Boolean(busy);
    cancelBtn.textContent = T('sources.modal.cancel');
    cancelBtn.addEventListener('click', () => onCancel?.());

    actions.appendChild(confirmBtn);
    actions.appendChild(cancelBtn);
    box.appendChild(actions);
    containerEl.appendChild(box);
    return box;
  }

  const api = {
    SOURCE_TYPE_LABELS,
    SOURCE_ERROR_MESSAGES,
    getSourceTypeLabel,
    formatMarketplaceSourceError,
    normalizePackagesInput,
    validateSourceDraftLocally,
    renderMarketplaceSourcesView,
    renderMarketplaceSourceModal,
    renderCrossSourceConfirmBox
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.__AGYMarketplaceSourcesUI = api;
  }
})(globalThis);
