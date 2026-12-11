(function (root) {
  'use strict';

  function isEnLocale(locale) {
    const raw = locale !== undefined && locale !== null ? locale : (root?.__AGYHostLocale || '');
    const s = String(raw || '').trim().toLowerCase();
    return Boolean(s) && !s.startsWith('zh');
  }

  const SOURCE_TYPE_LABELS = Object.freeze({
    official: '官方',
    github: 'GitHub',
    npm: 'npm',
    git: 'Git'
  });

  const SOURCE_TYPE_LABELS_EN = Object.freeze({
    official: 'Official',
    github: 'GitHub',
    npm: 'npm',
    git: 'Git'
  });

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

  const SOURCE_ERROR_MESSAGES_EN = Object.freeze({
    SOURCE_INVALID_CONFIG: 'Invalid configuration format. Please check the highlighted fields.',
    SOURCE_UNSAFE_INPUT: 'Unsafe path or protocol parameter detected; save blocked.',
    SOURCE_DUPLICATE_TARGET: 'A source with the same configuration already exists.',
    SOURCE_NOT_FOUND: 'Plugin source not found.',
    SOURCE_BUILTIN_IMMUTABLE: 'Built-in official source cannot be deleted or modified; only enable/disable is supported.',
    SOURCE_PRIORITY_INVALID: 'Built-in official source always has top priority; custom sources can only be ordered at #1 or later.',
    SOURCE_AUTH_FAILED: 'Authentication failed. Check that your token is valid and has read access.',
    SOURCE_RATE_LIMITED: 'GitHub API rate limit reached. Configure a GitHub Token or mirror URL and retry.',
    SOURCE_TARGET_NOT_FOUND: 'Target repository, ref, or npm package not found. Check the URL and name.',
    SOURCE_INDEX_NOT_FOUND: 'No valid agy-plugin.json or registry.json found. Check the structure or subpath.',
    SOURCE_NPM_SEARCH_UNSUPPORTED: 'This npm registry does not support /-/v1/search. Switch to Package List mode.',
    SOURCE_GIT_EXEC_FAILED: 'Git or SSH failed. Ensure git is installed and SSH keys are available, or use HTTPS + Token.',
    SOURCE_NETWORK_TIMEOUT: 'Connection timed out. Check your network, proxy, or mirror URL and retry.',
    SOURCE_NETWORK_ERROR: 'Network error. Check your network or proxy settings and retry.',
    SOURCE_RESERVED_ID_CONFLICT: 'Source contains reserved official plugin IDs (agy-daddy.*); blocked by security policy.',
    CROSS_SOURCE_REPLACE_CONFIRM: 'Plugin is already installed from another source. Confirm overwrite and switch update source.'
  });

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
    const en = isEnLocale(locale);
    const map = en ? SOURCE_TYPE_LABELS_EN : SOURCE_TYPE_LABELS;
    return map[type] || String(type || (en ? 'Custom' : '自定义'));
  }

  function formatMarketplaceSourceError(res, fallback, locale) {
    const en = isEnLocale(locale);
    const defaultFallback = fallback || (en ? 'Operation failed' : '操作失败');
    if (!res || typeof res !== 'object') return defaultFallback;
    if (typeof res.errorCode === 'string') {
      const msgMap = en ? SOURCE_ERROR_MESSAGES_EN : SOURCE_ERROR_MESSAGES;
      if (msgMap[res.errorCode]) return msgMap[res.errorCode];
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
    const en = isEnLocale(locale);
    const val = String(raw || '').trim();
    if (!val) return { ok: true, value: '' };
    if (val.length > 128) return { ok: false, error: en ? 'Branch or tag cannot exceed 128 characters' : '分支或 Tag 长度不能超过 128 个字符' };
    if (val.startsWith('-')) return { ok: false, error: en ? 'Branch or tag cannot start with -' : '分支或 Tag 不能以 - 开头' };
    if (/[\s\x00-\x1f\x7f\\~^?*\[:]/.test(val) || val.includes('..') || val.includes('@{')) {
      return { ok: false, error: en ? 'Invalid branch or tag format (whitespace, .., :, \\, and wildcards are forbidden)' : '分支或 Tag 格式无效（禁止空白、..、:、\\ 或通配符）' };
    }
    return { ok: true, value: val };
  }

  function validateSubpathValue(raw, locale) {
    const en = isEnLocale(locale);
    const val = String(raw || '').trim();
    if (!val) return { ok: true, value: '' };
    if (val.startsWith('/') || val.startsWith('\\') || val.includes('\\') || val.includes(':') || val.includes('\0')) {
      return { ok: false, error: en ? 'Invalid subpath (.. and absolute paths are forbidden)' : '子目录路径不合法（禁止包含 .. 或绝对路径）' };
    }
    const segs = val.replace(/\/+$/, '').split('/');
    for (const seg of segs) {
      if (!seg || seg === '.' || seg === '..') {
        return { ok: false, error: en ? 'Invalid subpath (.. and empty segments are forbidden)' : '子目录路径不合法（禁止包含 .. 或空路径段）' };
      }
    }
    return { ok: true, value: segs.join('/') };
  }

  function validateHttpUrlValue(raw, { required = false, label = 'URL', locale } = {}) {
    const en = isEnLocale(locale);
    const val = String(raw || '').trim();
    if (!val) {
      return required ? { ok: false, error: en ? `Please enter ${label}` : `请填写${label}` } : { ok: true, value: '' };
    }
    if (/[\s\x00-\x1f\x7f]/.test(val)) {
      return { ok: false, error: en ? `${label} cannot contain whitespace or control characters` : `${label}不能包含空白或控制字符` };
    }
    try {
      const parsed = new URL(val);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false, error: en ? `${label} only supports http:// or https://` : `${label}仅支持 http:// 或 https:// 协议` };
      }
      if (parsed.username || parsed.password) {
        return { ok: false, error: en ? `Do not embed credentials in ${label}; use the Token field instead` : `请勿在 ${label} 中内嵌账号或密码，请使用 Token 字段` };
      }
      return { ok: true, value: val.replace(/\/+$/, '') };
    } catch {
      return { ok: false, error: en ? `Invalid ${label} format; enter a valid http:// or https:// URL` : `${label}格式无效，请输入合法的 http:// 或 https:// 地址` };
    }
  }

  function validateSourceDraftLocally(type, draft = {}, isEdit = false, hasToken = false, locale) {
    const en = isEnLocale(locale);
    const L = (zh, enText) => (en ? enText : zh);
    const fieldErrors = {};
    const srcType = String(type || draft.type || 'github').trim().toLowerCase();
    const rawConfig = draft.config && typeof draft.config === 'object' ? draft.config : draft;
    const name = String(draft.name || '').trim();
    if (name.length > 64) {
      fieldErrors.name = L('来源名称最长 64 个字符', 'Source name cannot exceed 64 characters');
    }

    const token = String(draft.token || '');
    const clearToken = Boolean(draft.clearToken);
    const normalizedConfig = {};

    if (srcType === 'github') {
      const rawRepo = String(rawConfig.repo || '').trim();
      let normalizedRepo = '';
      if (!rawRepo) {
        fieldErrors.repo = L('请填写 GitHub 仓库（owner/repo 或完整 GitHub 地址）', 'Please enter a GitHub repository (owner/repo or full GitHub URL)');
      } else if (/^https?:\/\//i.test(rawRepo)) {
        try {
          const parsed = new URL(rawRepo);
          const host = parsed.hostname.toLowerCase();
          if (host !== 'github.com' && host !== 'www.github.com') {
            fieldErrors.repo = L('GitHub 来源仅支持 github.com；自建 Git 服务请切换「自定义 Git」', 'GitHub source only supports github.com; use Custom Git for self-hosted servers');
          } else {
            const cleanedPath = parsed.pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
            const parts = cleanedPath.split('/');
            if (parts.length !== 2 || !GITHUB_SEG_RE.test(parts[0]) || !GITHUB_SEG_RE.test(parts[1]) || parts[0] === '.' || parts[0] === '..' || parts[1] === '.' || parts[1] === '..') {
              fieldErrors.repo = L('GitHub 仓库格式无效，请输入 owner/repo 或完整 https://github.com/owner/repo 地址', 'Invalid GitHub repo format; enter owner/repo or https://github.com/owner/repo');
            } else {
              normalizedRepo = `${parts[0]}/${parts[1]}`;
            }
          }
        } catch {
          fieldErrors.repo = L('GitHub 仓库格式无效，请输入 owner/repo 或完整 https://github.com/owner/repo 地址', 'Invalid GitHub repo format; enter owner/repo or https://github.com/owner/repo');
        }
      } else {
        const cleaned = rawRepo.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
        const parts = cleaned.split('/');
        if (parts.length !== 2 || !GITHUB_SEG_RE.test(parts[0]) || !GITHUB_SEG_RE.test(parts[1]) || parts[0] === '.' || parts[0] === '..' || parts[1] === '.' || parts[1] === '..') {
          fieldErrors.repo = L('GitHub 仓库格式无效，请输入 owner/repo 或完整 https://github.com/owner/repo 地址', 'Invalid GitHub repo format; enter owner/repo or https://github.com/owner/repo');
        } else {
          normalizedRepo = `${parts[0]}/${parts[1]}`;
        }
      }

      const refRes = validateRefValue(rawConfig.ref, locale);
      if (!refRes.ok) fieldErrors.ref = refRes.error;
      const subRes = validateSubpathValue(rawConfig.subpath, locale);
      if (!subRes.ok) fieldErrors.subpath = subRes.error;
      const mirrorRes = validateHttpUrlValue(rawConfig.mirrorUrl, { required: false, label: L('镜像地址', 'Mirror URL'), locale });
      if (!mirrorRes.ok) fieldErrors.mirrorUrl = mirrorRes.error;

      normalizedConfig.repo = normalizedRepo;
      normalizedConfig.ref = refRes.ok ? refRes.value : '';
      normalizedConfig.subpath = subRes.ok ? subRes.value : '';
      normalizedConfig.mirrorUrl = mirrorRes.ok ? mirrorRes.value : '';
    } else if (srcType === 'npm') {
      const regRes = validateHttpUrlValue(rawConfig.registryUrl || 'https://registry.npmjs.org', {
        required: true,
        label: L('Registry 地址', 'Registry URL'),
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
          fieldErrors.packages = L('请至少填写 1 个 npm 包名（多个包可用逗号或换行分隔）', 'Enter at least 1 npm package name (separate multiple with commas or newlines)');
        } else if (packages.length > 50) {
          fieldErrors.packages = L('单来源最多支持 50 个指定包名', 'At most 50 packages per source');
        } else {
          for (const pkg of packages) {
            if (pkg.length > 214 || pkg.includes('..') || !NPM_PACKAGE_RE.test(pkg)) {
              fieldErrors.packages = L(`包名「${pkg}」不符合 npm 命名规范`, `Package "${pkg}" is not a valid npm package name`);
              break;
            }
          }
        }
      } else {
        scope = String(rawConfig.scope || '').trim();
        keyword = String(rawConfig.keyword || '').trim();
        if (!scope && !keyword) {
          fieldErrors.scope = L('按搜索发现时，Scope 与关键词至少填写一项', 'Enter at least Scope or Keyword for search mode');
          fieldErrors.keyword = L('按搜索发现时，Scope 与关键词至少填写一项', 'Enter at least Scope or Keyword for search mode');
        } else {
          if (scope && !NPM_SCOPE_RE.test(scope)) {
            fieldErrors.scope = L('Scope 须以 @ 开头，例如 @my-team', 'Scope must start with @, e.g. @my-team');
          }
          if (keyword && (keyword.length > 64 || /[\x00-\x1f\x7f]/.test(keyword))) {
            fieldErrors.keyword = L('关键词长度不能超过 64 个字符且不能包含控制字符', 'Keyword cannot exceed 64 characters or contain control chars');
          }
        }
      }

      const distTag = String(rawConfig.distTag || 'latest').trim() || 'latest';
      if (!NPM_DIST_TAG_RE.test(distTag)) {
        fieldErrors.distTag = L('dist-tag 仅允许字母、数字及 . _ -（最长 64 字符）', 'dist-tag only allows letters, numbers, and . _ - (max 64 chars)');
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
        fieldErrors.repoUrl = L('请填写 Git 仓库地址', 'Please enter a Git repository URL');
      } else if (repoUrl.length > 512) {
        fieldErrors.repoUrl = L('仓库地址最长 512 个字符', 'Repository URL cannot exceed 512 characters');
      } else if (repoUrl.startsWith('-') || /[\s\x00-\x1f\x7f]/.test(repoUrl) || /[a-z0-9_-]+::/i.test(repoUrl)) {
        fieldErrors.repoUrl = L('仓库地址包含不安全参数或协议（禁止前导 -、空白或 ext::）', 'Repository URL contains unsafe parameters or protocol (leading -, whitespace, and ext:: are forbidden)');
      } else if (/^https?:\/\//i.test(repoUrl)) {
        try {
          const parsed = new URL(repoUrl);
          if (parsed.username || parsed.password) {
            fieldErrors.repoUrl = L('请勿在 URL 中内嵌账号密码，请改用下方 Token 认证填写', 'Do not embed credentials in URL; use Token authentication below');
          }
        } catch {
          fieldErrors.repoUrl = L('HTTP(S) Git 仓库地址格式无效', 'Invalid HTTP(S) Git repository URL');
        }
      } else if (/^ssh:\/\//i.test(repoUrl)) {
        try {
          const parsed = new URL(repoUrl);
          if (!parsed.hostname) fieldErrors.repoUrl = L('SSH 仓库地址缺少主机名', 'SSH repository URL is missing hostname');
        } catch {
          fieldErrors.repoUrl = L('SSH Git 仓库地址格式无效', 'Invalid SSH Git repository URL');
        }
      } else if (/^file:\/\//i.test(repoUrl)) {
        try {
          new URL(repoUrl);
        } catch {
          fieldErrors.repoUrl = L('file:// 仓库地址格式无效', 'Invalid file:// repository URL');
        }
      } else if (GIT_SCP_RE.test(repoUrl)) {
        const afterColon = repoUrl.split(':')[1] || '';
        const segs = afterColon.split('/');
        if (afterColon.startsWith('-') || segs.some((s) => s === '..')) {
          fieldErrors.repoUrl = L('SCP 风格 Git 仓库路径不安全（禁止前导 - 或 ..）', 'Unsafe SCP-style Git repository path (leading - or .. forbidden)');
        }
      } else {
        fieldErrors.repoUrl = L('仓库地址协议不受支持，仅允许 https://、http://、ssh://、git@host:path 或 file://', 'Unsupported repository protocol; only https://, http://, ssh://, git@host:path, or file:// are allowed');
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
        fieldErrors.authType = L('认证方式无效', 'Invalid authentication method');
      } else if (authType === 'token') {
        if (repoUrl && !/^https?:\/\//i.test(repoUrl)) {
          fieldErrors.authType = L('Token 认证仅适用于 http:// 或 https:// 仓库地址', 'Token authentication only applies to http:// or https:// URLs');
        }
        const hasKeptToken = isEdit && hasToken && !clearToken;
        if (!token.trim() && !hasKeptToken) {
          fieldErrors.token = L('选择 Token 认证时必须填写访问凭据', 'Access token is required when Token authentication is selected');
        }
      }

      const username = String(rawConfig.username || '').trim();
      if (username.length > 128 || /[:\x00-\x1f\x7f]/.test(username)) {
        fieldErrors.username = L('用户名长度不能超过 128 个字符且禁止包含冒号或控制字符', 'Username cannot exceed 128 characters or contain colons/control chars');
      }

      normalizedConfig.repoUrl = repoUrl;
      normalizedConfig.ref = refRes.ok ? refRes.value : '';
      normalizedConfig.subpath = subRes.ok ? subRes.value : '';
      normalizedConfig.authType = authType;
      normalizedConfig.username = username;
    } else {
      fieldErrors.type = L(`不支持的来源类型：${srcType}`, `Unsupported source type: ${srcType}`);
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
    const en = isEnLocale(locale);
    const L = (zh, enText) => (en ? enText : zh);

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
    backLbl.textContent = returnView === 'marketplace' ? L('返回插件市场', 'Back to Marketplace') : L('返回通用设置', 'Back to General Settings');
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
    titleEl.textContent = L('来源设置', 'Source Settings');
    const descEl = doc.createElement('div');
    descEl.className = 'ag-plugin-meta';
    descEl.textContent = L(
      '管理插件市场来源（内置官方源、GitHub、npm、自定义 Git），配置优先级排序与私有仓库凭据。',
      'Manage plugin marketplace sources (built-in official, GitHub, npm, custom Git), priority order, and private repo credentials.'
    );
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
    syncLbl.textContent = syncingAll ? L('同步中...', 'Syncing...') : L('全部同步', 'Sync All');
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
    addLbl.textContent = L('添加来源', 'Add Source');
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
      loadText.textContent = L('正在加载来源配置...', 'Loading sources...');
      loadRow.appendChild(loadText);
      card.appendChild(loadRow);
      view.appendChild(card);
      body.appendChild(view);
      return view;
    }

    if (!Array.isArray(sources) || sources.length === 0) {
      const empty = doc.createElement('div');
      empty.className = 'ag-sv-empty';
      empty.textContent = L(
        '暂无插件来源配置，点击右上角「添加来源」新增 GitHub、npm 或自定义 Git 源。',
        'No plugin sources configured. Click "Add Source" above to add GitHub, npm, or custom Git sources.'
      );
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
        tokChip.textContent = L('已配置凭据', 'Token Configured');
        titleLine.appendChild(tokChip);
      }

      const syncChip = doc.createElement('span');
      syncChip.className = 'ag-chip';
      const syncState = src.syncState || {};
      if (src.enabled === false) {
        syncChip.setAttribute('data-tone', 'muted');
        syncChip.textContent = L('已停用', 'Disabled');
      } else if (syncState.status === 'error') {
        syncChip.setAttribute('data-tone', 'danger');
        syncChip.textContent = (syncState.usingBundledFallback || syncState.usingCachedFallback)
          ? L(`离线兜底 · ${Number(syncState.pluginCount || 0)} 个插件`, `Offline fallback · ${Number(syncState.pluginCount || 0)} plugins`)
          : L('同步异常', 'Sync Error');
      } else if (syncState.status === 'ok') {
        syncChip.textContent = syncState.usingBundledFallback
          ? L(`离线兜底 · ${Number(syncState.pluginCount || 0)} 个插件`, `Offline fallback · ${Number(syncState.pluginCount || 0)} plugins`)
          : L(`已同步 · ${Number(syncState.pluginCount || 0)} 个插件`, `Synced · ${Number(syncState.pluginCount || 0)} plugins`);
      } else {
        syncChip.setAttribute('data-tone', 'muted');
        syncChip.textContent = L('待同步', 'Pending Sync');
      }
      titleLine.appendChild(syncChip);

      info.appendChild(titleLine);

      const targetDesc = doc.createElement('span');
      targetDesc.className = 'ag-sv-row-desc';
      targetDesc.textContent = src.targetSummary || (src.builtIn
        ? L('agy-daddy/agy-daddy · 官方插件索引（离线时自动使用本地缓存）', 'agy-daddy/agy-daddy · Official plugin index (uses local cache offline)')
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
      toggleLbl.setAttribute('title', src.enabled !== false ? L('点击停用来源', 'Click to disable source') : L('点击启用来源', 'Click to enable source'));
      const toggleInput = doc.createElement('input');
      toggleInput.type = 'checkbox';
      toggleInput.setAttribute('data-source-toggle', src.id);
      toggleInput.setAttribute('aria-label', `${src.enabled !== false ? L('停用', 'Disable') : L('启用', 'Enable')} ${src.name || src.id}`);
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
        upBtn.setAttribute('title', L('上移优先级', 'Move priority up'));
        upBtn.setAttribute('aria-label', L(`上移 ${src.name || src.id} 优先级`, `Move ${src.name || src.id} up`));
        upBtn.disabled = isFirstCustom || isControlDisabled;
        upBtn.appendChild(createSvgIcon(doc, SOURCE_ICONS.arrowUp));
        upBtn.addEventListener('click', () => handlers.onReorder?.(src, 'up'));
        actions.appendChild(upBtn);

        const downBtn = doc.createElement('button');
        downBtn.type = 'button';
        downBtn.className = 'ag-btn';
        downBtn.setAttribute('data-source-move-down', src.id);
        downBtn.setAttribute('title', L('下移优先级', 'Move priority down'));
        downBtn.setAttribute('aria-label', L(`下移 ${src.name || src.id} 优先级`, `Move ${src.name || src.id} down`));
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
        testLbl.textContent = rowBusy === 'test' ? L('测试中...', 'Testing...') : L('测试连接', 'Test Connection');
        testBtn.appendChild(testLbl);
        testBtn.addEventListener('click', () => handlers.onTestSaved?.(src));
        actions.appendChild(testBtn);

        const editBtn = doc.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'ag-btn';
        editBtn.setAttribute('data-source-edit', src.id);
        editBtn.disabled = isControlDisabled;
        editBtn.textContent = L('编辑', 'Edit');
        editBtn.addEventListener('click', () => handlers.onOpenEditModal?.(src));
        actions.appendChild(editBtn);

        const confirmingDelete = confirmDeleteId === src.id;
        const delBtn = doc.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'ag-btn ag-btn-danger';
        delBtn.setAttribute('data-source-delete', src.id);
        delBtn.disabled = isControlDisabled;
        delBtn.textContent = confirmingDelete ? L('确认删除?', 'Confirm Delete?') : L('删除', 'Delete');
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
    const en = isEnLocale(locale);
    const L = (zh, enText) => (en ? enText : zh);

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
    dialog.setAttribute('aria-label', isEdit ? L('编辑插件来源', 'Edit Plugin Source') : L('添加插件来源', 'Add Plugin Source'));

    const header = doc.createElement('div');
    header.className = 'ag-field-modal-header';
    const titleWrap = doc.createElement('div');
    titleWrap.className = 'ag-field-modal-title-wrap';
    const titleEl = doc.createElement('h2');
    titleEl.className = 'ag-field-modal-title';
    titleEl.textContent = isEdit ? L('编辑插件来源', 'Edit Plugin Source') : L('添加插件来源', 'Add Plugin Source');
    const descEl = doc.createElement('p');
    descEl.className = 'ag-field-modal-desc';
    descEl.textContent = L(
      '配置 GitHub、npm 或自定义 Git 插件仓库；凭据仅保存在本机，不会上传。',
      'Configure a GitHub, npm, or custom Git plugin repository; credentials are stored locally only.'
    );
    titleWrap.appendChild(titleEl);
    titleWrap.appendChild(descEl);

    const headerActions = doc.createElement('div');
    headerActions.className = 'ag-field-modal-header-actions';
    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.id = 'agy-source-modal-close';
    closeBtn.className = 'ag-icon-btn';
    closeBtn.disabled = locked;
    closeBtn.setAttribute('title', L('关闭', 'Close'));
    closeBtn.setAttribute('aria-label', L('关闭来源配置弹窗', 'Close source configuration modal'));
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
      { id: 'git', label: L('自定义 Git', 'Custom Git') }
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

    const makeTextRow = ({ id, label, value, placeholder, type = 'text', errorKey, onInput, onBlur, extraNode }) => {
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
      label: L('显示名称（可选）', 'Display Name (Optional)'),
      value: modalState.name || '',
      placeholder: L('留空将根据仓库或 Registry 自动推导', 'Leave empty to infer from repo or registry'),
      errorKey: 'name',
      onInput: (val) => { modalState.name = val; },
      onBlur: () => handlers.onValidateField?.('name')
    }));

    const tokenPlaceholder = isEdit && modalState.hasToken && !modalState.clearToken
      ? L('已配置凭据，留空保持不变', 'Token saved; leave empty to keep')
      : L('输入访问令牌（仅保存在本机）', 'Enter access token (stored locally only)');

    const buildClearTokenNode = () => {
      if (!isEdit || !modalState.hasToken) return null;
      const wrap = doc.createElement('div');
      wrap.className = 'ag-source-token-actions';
      const clrBtn = doc.createElement('button');
      clrBtn.type = 'button';
      clrBtn.id = 'agy-source-clear-token-btn';
      clrBtn.className = 'ag-btn';
      clrBtn.disabled = locked;
      clrBtn.textContent = modalState.clearToken ? L('已标记清除（点击撤销）', 'Marked to clear (click to undo)') : L('清除凭据', 'Clear Token');
      clrBtn.addEventListener('click', () => {
        handlers.onToggleClearToken?.();
      });
      wrap.appendChild(clrBtn);
      return wrap;
    };

    if (modalState.type === 'github') {
      formCard.appendChild(makeTextRow({
        id: 'agy-source-field-repo',
        label: L('GitHub 仓库 *', 'GitHub Repository *'),
        value: cfg.repo || '',
        placeholder: L('owner/repo 或 https://github.com/owner/repo', 'owner/repo or https://github.com/owner/repo'),
        errorKey: 'repo',
        onInput: (val) => { cfg.repo = val; },
        onBlur: () => handlers.onValidateField?.('repo')
      }));

      formCard.appendChild(makeTextRow({
        id: 'agy-source-field-ref',
        label: L('分支 / Tag / Commit（可选）', 'Branch / Tag / Commit (Optional)'),
        value: cfg.ref || '',
        placeholder: L('留空使用默认分支（如 main）', 'Leave empty for default branch (e.g. main)'),
        errorKey: 'ref',
        onInput: (val) => { cfg.ref = val; },
        onBlur: () => handlers.onValidateField?.('ref')
      }));

      formCard.appendChild(makeTextRow({
        id: 'agy-source-field-subpath',
        label: L('子目录路径（可选）', 'Subpath (Optional)'),
        value: cfg.subpath || '',
        placeholder: L('Monorepo 子目录，如 packages/my-plugin', 'Monorepo subpath, e.g. packages/my-plugin'),
        errorKey: 'subpath',
        onInput: (val) => { cfg.subpath = val; },
        onBlur: () => handlers.onValidateField?.('subpath')
      }));

      formCard.appendChild(makeTextRow({
        id: 'agy-source-field-mirrorUrl',
        label: L('GitHub 镜像 / 代理根地址（可选）', 'GitHub Mirror / Proxy Base URL (Optional)'),
        value: cfg.mirrorUrl || '',
        placeholder: L('留空直连官方；如 https://ghfast.top', 'Leave empty for direct GitHub; e.g. https://ghfast.top'),
        errorKey: 'mirrorUrl',
        onInput: (val) => { cfg.mirrorUrl = val; },
        onBlur: () => handlers.onValidateField?.('mirrorUrl')
      }));

      formCard.appendChild(makeTextRow({
        id: 'agy-source-field-token',
        label: L('GitHub Token（可选）', 'GitHub Token (Optional)'),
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
        { id: 'official', label: L('npm 官方源', 'npm Official'), url: 'https://registry.npmjs.org' },
        { id: 'npmmirror', label: L('npmmirror 镜像', 'npmmirror'), url: 'https://registry.npmmirror.com' }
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
        label: L('Registry 地址 *', 'Registry URL *'),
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
      modeLbl.textContent = L('插件发现方式', 'Discovery Mode');
      const modeSeg = doc.createElement('div');
      modeSeg.className = 'ag-segmented';
      const curMode = cfg.discoverMode === 'search' ? 'search' : 'packages';
      for (const dm of [
        { id: 'packages', label: L('指定包名', 'Package List') },
        { id: 'search', label: L('按 Scope / 关键词搜索', 'Search by Scope / Keyword') }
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
        pkgLbl.textContent = L('npm 包名列表 *', 'npm Package List *');
        const pkgInput = doc.createElement('textarea');
        pkgInput.id = 'agy-source-field-packages';
        pkgInput.className = 'settings-input ag-source-textarea';
        pkgInput.placeholder = L('每行或用逗号分隔一个包名，例如 @my-team/plugin-a, agy-plugin-b', 'One package per line or comma-separated, e.g. @my-team/plugin-a, agy-plugin-b');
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
          label: L('Scope（与关键词至少填一项）', 'Scope (Scope or Keyword required)'),
          value: cfg.scope || '',
          placeholder: L('以 @ 开头，例如 @my-team', 'Starts with @, e.g. @my-team'),
          errorKey: 'scope',
          onInput: (val) => { cfg.scope = val; },
          onBlur: () => handlers.onValidateField?.('scope')
        }));

        formCard.appendChild(makeTextRow({
          id: 'agy-source-field-keyword',
          label: L('关键词（与 Scope 至少填一项）', 'Keyword (Scope or Keyword required)'),
          value: cfg.keyword || '',
          placeholder: L('例如 agy-plugin', 'e.g. agy-plugin'),
          errorKey: 'keyword',
          onInput: (val) => { cfg.keyword = val; },
          onBlur: () => handlers.onValidateField?.('keyword')
        }));
      }

      formCard.appendChild(makeTextRow({
        id: 'agy-source-field-distTag',
        label: L('dist-tag（可选）', 'dist-tag (Optional)'),
        value: cfg.distTag || 'latest',
        placeholder: 'latest',
        errorKey: 'distTag',
        onInput: (val) => { cfg.distTag = val; },
        onBlur: () => handlers.onValidateField?.('distTag')
      }));

      formCard.appendChild(makeTextRow({
        id: 'agy-source-field-token',
        label: L('Bearer Token（可选）', 'Bearer Token (Optional)'),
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
        label: L('Git 仓库地址 *', 'Git Repository URL *'),
        value: cfg.repoUrl || '',
        placeholder: L('https://gitlab.com/org/repo.git、ssh://... 或 git@host:org/repo.git', 'https://gitlab.com/org/repo.git, ssh://..., or git@host:org/repo.git'),
        errorKey: 'repoUrl',
        onInput: (val) => { cfg.repoUrl = val; },
        onBlur: () => handlers.onValidateField?.('repoUrl')
      }));

      formCard.appendChild(makeTextRow({
        id: 'agy-source-field-ref',
        label: L('分支 / Tag / Commit（可选）', 'Branch / Tag / Commit (Optional)'),
        value: cfg.ref || '',
        placeholder: L('留空使用远端默认分支', 'Leave empty for remote default branch'),
        errorKey: 'ref',
        onInput: (val) => { cfg.ref = val; },
        onBlur: () => handlers.onValidateField?.('ref')
      }));

      formCard.appendChild(makeTextRow({
        id: 'agy-source-field-subpath',
        label: L('子目录路径（可选）', 'Subpath (Optional)'),
        value: cfg.subpath || '',
        placeholder: L('Monorepo 子目录，如 plugins/demo', 'Monorepo subpath, e.g. plugins/demo'),
        errorKey: 'subpath',
        onInput: (val) => { cfg.subpath = val; },
        onBlur: () => handlers.onValidateField?.('subpath')
      }));

      const authRow = doc.createElement('div');
      authRow.className = 'ag-field-row ag-source-field-row';
      const authLbl = doc.createElement('label');
      authLbl.className = 'ag-field-label';
      authLbl.setAttribute('for', 'agy-source-field-authType');
      authLbl.textContent = L('认证方式', 'Authentication');
      const authSel = doc.createElement('select');
      authSel.id = 'agy-source-field-authType';
      authSel.className = 'settings-input ag-source-input';
      authSel.disabled = locked;
      for (const opt of [
        { value: 'none', label: L('无认证（公开仓库或本地 file://）', 'None (public repo or local file://)') },
        { value: 'token', label: L('HTTPS Token 认证', 'HTTPS Token') },
        { value: 'ssh', label: L('SSH 密钥认证', 'SSH Key') }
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
          label: L('用户名（可选）', 'Username (Optional)'),
          value: cfg.username || '',
          placeholder: L('留空默认 x-access-token / oauth2', 'Leave empty for x-access-token / oauth2'),
          errorKey: 'username',
          onInput: (val) => { cfg.username = val; },
          onBlur: () => handlers.onValidateField?.('username')
        }));

        formCard.appendChild(makeTextRow({
          id: 'agy-source-field-token',
          label: L('访问 Token *', 'Access Token *'),
          type: 'password',
          value: modalState.token || '',
          placeholder: isEdit && modalState.hasToken && !modalState.clearToken
            ? L('已配置凭据，留空保持不变', 'Token saved; leave empty to keep')
            : L('输入个人访问令牌或密码', 'Enter personal access token or password'),
          errorKey: 'token',
          onInput: (val) => { modalState.token = val; },
          onBlur: () => handlers.onValidateField?.('token'),
          extraNode: buildClearTokenNode()
        }));
      } else if (curAuth === 'ssh') {
        const sshHint = doc.createElement('div');
        sshHint.className = 'ag-sv-row-desc';
        sshHint.textContent = L('将使用本机已配置的 SSH 密钥自动拉取（不弹出密码提示）。', 'Will pull automatically using local SSH keys (no password prompt).');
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
    enabledTitle.textContent = L('启用此来源', 'Enable This Source');
    const enabledDesc = doc.createElement('span');
    enabledDesc.className = 'ag-sv-row-desc';
    enabledDesc.textContent = L('启用后将参与插件市场目录聚合与更新检查', 'Participates in marketplace aggregation and update checks when enabled');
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
        txt.textContent = L('正在测试连接并探测插件清单...', 'Testing connection and probing plugin manifest...');
        testBox.appendChild(txt);
      } else if (modalState.testResult.ok) {
        testBox.setAttribute('data-tone', 'ok');
        const samples = Array.isArray(modalState.testResult.samplePlugins)
          ? modalState.testResult.samplePlugins.slice(0, 3).map((p) => p.displayName || p.id).filter(Boolean)
          : [];
        const latency = modalState.testResult.latencyMs !== undefined
          ? (en ? ` (${modalState.testResult.latencyMs}ms)` : `（${modalState.testResult.latencyMs}ms）`)
          : '';
        const count = Number(modalState.testResult.pluginCount || 0);
        const txt = doc.createElement('span');
        txt.textContent = L(
          `连接成功${latency}：共发现 ${count} 个插件${samples.length > 0 ? `（含 ${samples.join('、')}）` : ''}`,
          `Connected${latency}: found ${count} plugin(s)${samples.length > 0 ? ` (including ${samples.join(', ')})` : ''}`
        );
        testBox.appendChild(txt);
      } else {
        testBox.setAttribute('data-tone', 'error');
        const txt = doc.createElement('span');
        txt.textContent = formatMarketplaceSourceError(modalState.testResult, L('连接测试失败', 'Connection test failed'), locale);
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
    testBtnLbl.textContent = modalState.testing ? L('测试连接中...', 'Testing...') : L('测试连接', 'Test Connection');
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
    cancelBtn.textContent = L('取消', 'Cancel');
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
    saveLbl.textContent = modalState.saving ? L('保存并同步中...', 'Saving & Syncing...') : L('保存', 'Save');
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
    const en = isEnLocale(locale);
    const L = (zh, enText) => (en ? enText : zh);

    const c = pending.conflict || {};
    const box = doc.createElement('div');
    box.id = 'agy-cross-source-confirm-box';
    box.className = 'ag-perm-confirm-box';
    box.setAttribute('role', 'alertdialog');

    const title = doc.createElement('div');
    title.className = 'ag-sv-row-title';
    title.textContent = L('跨源覆盖安装确认', 'Confirm Cross-Source Overwrite');
    box.appendChild(title);

    const desc = doc.createElement('div');
    desc.className = 'ag-sv-row-desc';
    const displayName = c.displayName || c.pluginId || L('该插件', 'this plugin');
    const pluginIdText = c.pluginId ? ` (${c.pluginId})` : '';
    const fromName = c.fromSourceName || c.fromSourceId || L('原来源', 'previous source');
    const fromVer = c.fromVersion ? ` (v${c.fromVersion})` : '';
    const toName = c.toSourceName || c.toSourceId || pending.sourceId || L('新来源', 'new source');
    const toVer = c.toVersion ? ` (v${c.toVersion})` : '';
    desc.textContent = L(
      `插件「${displayName}${pluginIdText}」已从「${fromName}」${fromVer} 安装，确认从「${toName}」${toVer} 覆盖安装并切换后续更新来源吗？`,
      `Plugin "${displayName}${pluginIdText}" is already installed from "${fromName}"${fromVer}. Overwrite from "${toName}"${toVer} and switch future updates to this source?`
    );
    box.appendChild(desc);

    const actions = doc.createElement('div');
    actions.className = 'ag-panel-actions';
    const confirmBtn = doc.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.id = 'agy-cross-source-confirm-btn';
    confirmBtn.className = 'ag-btn ag-btn-primary';
    confirmBtn.disabled = Boolean(busy);
    confirmBtn.textContent = L('确认覆盖安装', 'Confirm Overwrite');
    confirmBtn.addEventListener('click', () => onConfirm?.(pending));

    const cancelBtn = doc.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.id = 'agy-cross-source-cancel-btn';
    cancelBtn.className = 'ag-btn';
    cancelBtn.disabled = Boolean(busy);
    cancelBtn.textContent = L('取消', 'Cancel');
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
