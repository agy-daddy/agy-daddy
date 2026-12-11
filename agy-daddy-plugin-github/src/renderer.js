'use strict';

const zhCN = require('../locales/zh-CN.json');
const enUS = require('../locales/en.json');

const SECTION_ID = 'agy-github-settings-section';
const STYLE_ID = 'agy-github-settings-style';
const PLUGIN_ID = 'agy-daddy.github';
const HOST_SELECTORS = ['#agy-native-settings-mount', '#agy-daddy-host'];

const SCOPED_CSS = `
#${SECTION_ID} {
  margin-top: 0;
}
#${SECTION_ID} .ag-gh-card {
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  box-sizing: border-box;
}
#${SECTION_ID} .ag-gh-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--ag-border-subcard, rgba(128, 128, 128, 0.22));
  background: var(--ag-bg-subcard, rgba(128, 128, 128, 0.05));
  min-width: 0;
  box-sizing: border-box;
}
#${SECTION_ID} .ag-gh-row-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  flex: 1 1 220px;
}
#${SECTION_ID} .ag-gh-row-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--ag-text-primary, inherit);
  word-break: break-word;
  overflow-wrap: anywhere;
}
#${SECTION_ID} .ag-gh-row-detail {
  font-size: 12px;
  color: var(--ag-text-muted, #8e8e98);
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  line-height: 1.45;
}
#${SECTION_ID} .ag-gh-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  border: 1px solid var(--ag-accent-border, rgba(128, 128, 128, 0.28));
  color: var(--ag-text-primary, inherit);
  background: var(--ag-bg-subtle-pill, rgba(128, 128, 128, 0.1));
  white-space: nowrap;
}
#${SECTION_ID} .ag-gh-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}
#${SECTION_ID} .ag-gh-form {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 10px 12px;
  padding: 12px;
  border-radius: 10px;
  border: 1px solid var(--ag-border-subcard, rgba(128, 128, 128, 0.22));
  background: var(--ag-bg-subcard, rgba(128, 128, 128, 0.04));
  box-sizing: border-box;
}
#${SECTION_ID} .ag-gh-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}
#${SECTION_ID} .ag-gh-field-full {
  grid-column: 1 / -1;
}
#${SECTION_ID} .ag-gh-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--ag-text-secondary, inherit);
}
#${SECTION_ID} .ag-gh-input,
#${SECTION_ID} .ag-gh-select {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  height: 32px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid var(--ag-accent-border, rgba(128, 128, 128, 0.28));
  background: var(--ag-bg-input, transparent);
  color: var(--ag-text-primary, inherit);
  font-size: 12.5px;
  font-family: inherit;
}
#${SECTION_ID} .ag-gh-input::placeholder {
  color: var(--ag-text-muted, #8e8e98);
}
#${SECTION_ID} .ag-gh-input:focus,
#${SECTION_ID} .ag-gh-select:focus {
  outline: 2px solid var(--ag-focus-ring, rgba(128, 128, 128, 0.4));
  outline-offset: 1px;
  border-color: var(--ag-effective-accent, currentColor);
}
#${SECTION_ID} .ag-gh-feedback {
  font-size: 12px;
  padding: 9px 11px;
  border-radius: 8px;
  border: 1px solid var(--ag-accent-border, rgba(128, 128, 128, 0.28));
  background: var(--ag-accent-bg, rgba(128, 128, 128, 0.08));
  color: var(--ag-text-primary, inherit);
  line-height: 1.5;
  word-break: break-word;
}
#${SECTION_ID} .ag-gh-feedback[data-tone="error"] {
  border-color: var(--ag-ring-danger, #ef4444);
  background: rgba(239, 68, 68, 0.1);
  color: var(--ag-text-danger, #f87171);
}
#${SECTION_ID} .ag-gh-inline-secret {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  width: 100%;
}
#${SECTION_ID} .ag-gh-inline-secret .ag-gh-input {
  flex: 1 1 200px;
}
`;

function extractLocaleFromState(val) {
  if (!val) return '';
  if (typeof val === 'string') return val.trim();
  const obj = val && typeof val.value === 'object' && val.value !== null ? val.value : val;
  if (!obj || typeof obj !== 'object') return '';
  return String(obj.bcp47 || obj.locale || obj.lang || '').trim();
}

let cachedHostLocale = '';

function pickLang(ctx) {
  const docLang = typeof document !== 'undefined' ? (document.documentElement?.lang || '') : '';
  const navLang = typeof navigator !== 'undefined' ? (navigator.language || '') : '';
  const raw = String(ctx?.locale || cachedHostLocale || docLang || navLang || 'zh-CN').toLowerCase();
  return raw.startsWith('en') ? 'en' : 'zh-CN';
}

function createTranslator(ctx) {
  return (key) => {
    const lang = pickLang(ctx);
    const dict = lang === 'en' ? enUS : zhCN;
    return dict[key] || enUS[key] || key;
  };
}

async function callBridge(ctx, subPath, payload = {}) {
  if (ctx?.bridge && typeof ctx.bridge.post === 'function') {
    return await ctx.bridge.post(subPath, payload);
  }
  if (subPath === '/config' && ctx?.bridge && typeof ctx.bridge.get === 'function') {
    return await ctx.bridge.get(subPath);
  }
  throw new Error('Bridge unavailable');
}

function findAncestorSection(node) {
  if (!node) return null;
  if (typeof node.closest === 'function') {
    return node.closest('.ag-sv-section') || node;
  }
  let cur = node;
  while (cur) {
    if (String(cur.className || '').split(/\s+/).includes('ag-sv-section')) {
      return cur;
    }
    cur = cur.parentNode || null;
  }
  return node;
}

function mountGithubSettingsSection(shadowRoot, ctx) {
  if (!shadowRoot) return null;
  const detailHeader = shadowRoot.querySelector?.(`#agy-plugin-detail-header[data-detail-plugin-id="${PLUGIN_ID}"]`);
  const viewRoot = shadowRoot.querySelector?.('#agy-native-settings-root')
    || shadowRoot.querySelector?.('.ag-sv-body')
    || shadowRoot;
  if (!detailHeader) {
    const stale = shadowRoot.querySelector?.(`#${SECTION_ID}`);
    if (stale && stale.parentNode) stale.parentNode.removeChild(stale);
    return null;
  }

  let styleEl = shadowRoot.querySelector?.(`#${STYLE_ID}`);
  if (!styleEl && typeof document !== 'undefined') {
    styleEl = document.createElement('style');
    styleEl.id = STYLE_ID;
    styleEl.textContent = SCOPED_CSS;
    shadowRoot.appendChild(styleEl);
  }

  let sectionEl = shadowRoot.querySelector?.(`#${SECTION_ID}`);
  if (sectionEl) return sectionEl;

  const t = createTranslator(ctx);
  sectionEl = document.createElement('section');
  sectionEl.id = SECTION_ID;
  sectionEl.className = 'ag-sv-section';

  const makeEmptyDraft = () => ({
    id: '',
    repoPath: '',
    repo: '',
    mode: 'gh',
    patSource: 'keychain',
    envVar: 'GITHUB_TOKEN',
    pat: ''
  });

  const state = {
    loading: true,
    config: null,
    feedback: null,
    draft: makeEmptyDraft(),
    defaultPatInput: ''
  };

  const render = () => {
    if (typeof document === 'undefined' || !sectionEl.parentNode) return;
    sectionEl.innerHTML = '';

    const head = document.createElement('div');
    head.className = 'ag-sv-section-head';
    const heading = document.createElement('div');
    heading.className = 'ag-sv-section-heading';
    const titleEl = document.createElement('h2');
    titleEl.className = 'ag-sv-section-title';
    titleEl.textContent = t('section.title');
    const subEl = document.createElement('p');
    subEl.className = 'ag-sv-section-desc';
    subEl.textContent = t('section.subtitle');
    heading.appendChild(titleEl);
    heading.appendChild(subEl);
    head.appendChild(heading);
    sectionEl.appendChild(head);

    const card = document.createElement('div');
    card.className = 'settings-card-box ag-gh-card';

    // Global default Keychain PAT box
    const defCfg = state.config?.defaultConfig || { mode: 'gh', patSource: 'keychain', hasKeychainSecret: false };
    const defRow = document.createElement('div');
    defRow.className = 'ag-gh-row';
    defRow.setAttribute('data-gh-default-keychain', 'true');

    const defMeta = document.createElement('div');
    defMeta.className = 'ag-gh-row-meta';
    const defTitle = document.createElement('div');
    defTitle.className = 'ag-gh-row-title';
    defTitle.textContent = t('default.keychainTitle');
    const defDesc = document.createElement('div');
    defDesc.className = 'ag-gh-row-detail';
    const defBadge = document.createElement('span');
    defBadge.className = 'ag-gh-badge';
    defBadge.textContent = defCfg.hasKeychainSecret ? t('default.keychainConfigured') : t('default.keychainEmpty');
    const defSubText = document.createElement('span');
    defSubText.textContent = t('default.keychainDesc');
    defDesc.appendChild(defBadge);
    defDesc.appendChild(defSubText);
    defMeta.appendChild(defTitle);
    defMeta.appendChild(defDesc);
    defRow.appendChild(defMeta);

    const defControls = document.createElement('div');
    defControls.className = 'ag-gh-inline-secret';
    const defInput = document.createElement('input');
    defInput.type = 'password';
    defInput.className = 'ag-gh-input';
    defInput.setAttribute('autocomplete', 'off');
    defInput.setAttribute('data-gh-default-pat-input', 'true');
    defInput.placeholder = t('project.patInputPlaceholder');
    defInput.value = state.defaultPatInput;
    defInput.addEventListener('input', () => {
      state.defaultPatInput = defInput.value;
    });

    const defSaveBtn = document.createElement('button');
    defSaveBtn.type = 'button';
    defSaveBtn.className = 'ag-btn ag-btn-primary';
    defSaveBtn.setAttribute('data-gh-default-pat-save', 'true');
    defSaveBtn.textContent = t('project.savePatBtn');
    defSaveBtn.addEventListener('click', () => {
      void handleSaveKeychain('__default__', state.defaultPatInput, () => {
        state.defaultPatInput = '';
      });
    });

    defControls.appendChild(defInput);
    defControls.appendChild(defSaveBtn);

    if (defCfg.hasKeychainSecret) {
      const defClearBtn = document.createElement('button');
      defClearBtn.type = 'button';
      defClearBtn.className = 'ag-btn';
      defClearBtn.setAttribute('data-gh-default-pat-clear', 'true');
      defClearBtn.textContent = t('project.clearPatBtn');
      defClearBtn.addEventListener('click', () => {
        void handleClearKeychain('__default__');
      });
      defControls.appendChild(defClearBtn);
    }

    defRow.appendChild(defControls);
    card.appendChild(defRow);

    // Configured projects list
    const projects = Array.isArray(state.config?.projects) ? state.config.projects : [];
    if (projects.length === 0) {
      const emptyEl = document.createElement('div');
      emptyEl.className = 'ag-sv-empty';
      emptyEl.textContent = t('project.empty');
      card.appendChild(emptyEl);
    } else {
      for (const proj of projects) {
        const row = document.createElement('div');
        row.className = 'ag-gh-row';
        row.setAttribute('data-gh-project-row', proj.id);

        const meta = document.createElement('div');
        meta.className = 'ag-gh-row-meta';
        const rowTitle = document.createElement('div');
        rowTitle.className = 'ag-gh-row-title';
        rowTitle.textContent = proj.repoPath || proj.repo || proj.id;

        const detail = document.createElement('div');
        detail.className = 'ag-gh-row-detail';
        const modeBadge = document.createElement('span');
        modeBadge.className = 'ag-gh-badge';
        if (proj.mode === 'gh') {
          modeBadge.textContent = t('project.badgeGh');
        } else if (proj.patSource === 'env') {
          modeBadge.textContent = `${t('project.badgePatEnv')} (${proj.envVar || 'GITHUB_TOKEN'})`;
        } else {
          modeBadge.textContent = `${t('project.badgePatKeychain')} (${proj.hasKeychainSecret ? t('default.keychainConfigured') : t('default.keychainEmpty')})`;
        }
        detail.appendChild(modeBadge);
        if (proj.repo && proj.repoPath) {
          const slugSpan = document.createElement('span');
          slugSpan.textContent = proj.repo;
          detail.appendChild(slugSpan);
        }
        meta.appendChild(rowTitle);
        meta.appendChild(detail);
        row.appendChild(meta);

        const acts = document.createElement('div');
        acts.className = 'ag-gh-actions';

        const testBtn = document.createElement('button');
        testBtn.type = 'button';
        testBtn.className = 'ag-btn';
        testBtn.setAttribute('data-gh-test-project', proj.id);
        testBtn.textContent = t('project.testBtn');
        testBtn.addEventListener('click', () => {
          void handleTestAuth({ repoPath: proj.repoPath, repo: proj.repo });
        });

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'ag-btn';
        editBtn.setAttribute('data-gh-edit-project', proj.id);
        editBtn.textContent = proj.mode === 'pat' && proj.patSource === 'keychain'
          ? t('project.savePatBtn')
          : t('project.editBtn');
        editBtn.addEventListener('click', () => {
          state.draft = {
            id: proj.id,
            repoPath: proj.repoPath || '',
            repo: proj.repo || '',
            mode: proj.mode || 'gh',
            patSource: proj.patSource || 'keychain',
            envVar: proj.envVar || 'GITHUB_TOKEN',
            pat: ''
          };
          render();
        });

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'ag-btn ag-btn-danger';
        delBtn.setAttribute('data-gh-delete-project', proj.id);
        delBtn.textContent = t('project.deleteBtn');
        delBtn.addEventListener('click', () => {
          void handleDeleteProject(proj.id);
        });

        acts.appendChild(testBtn);
        acts.appendChild(editBtn);
        acts.appendChild(delBtn);
        row.appendChild(acts);
        card.appendChild(row);
      }
    }

    // Add/Edit project form
    const form = document.createElement('div');
    form.className = 'ag-gh-form';
    form.setAttribute('data-gh-project-form', 'true');

    const formTitle = document.createElement('div');
    formTitle.className = 'ag-gh-row-title ag-gh-field-full';
    formTitle.textContent = t('project.addTitle');
    form.appendChild(formTitle);

    const makeField = (labelText, inputEl, full = false) => {
      const wrap = document.createElement('div');
      wrap.className = full ? 'ag-gh-field ag-gh-field-full' : 'ag-gh-field';
      const lbl = document.createElement('label');
      lbl.className = 'ag-gh-label';
      lbl.textContent = labelText;
      wrap.appendChild(lbl);
      wrap.appendChild(inputEl);
      return wrap;
    };

    const repoPathInput = document.createElement('input');
    repoPathInput.type = 'text';
    repoPathInput.className = 'ag-gh-input';
    repoPathInput.setAttribute('data-gh-field', 'repoPath');
    repoPathInput.placeholder = t('project.repoPathPlaceholder');
    repoPathInput.value = state.draft.repoPath;
    repoPathInput.addEventListener('input', () => {
      state.draft.repoPath = repoPathInput.value;
    });
    form.appendChild(makeField(t('project.repoPathLabel'), repoPathInput));

    const repoInput = document.createElement('input');
    repoInput.type = 'text';
    repoInput.className = 'ag-gh-input';
    repoInput.setAttribute('data-gh-field', 'repo');
    repoInput.placeholder = t('project.repoSlugPlaceholder');
    repoInput.value = state.draft.repo;
    repoInput.addEventListener('input', () => {
      state.draft.repo = repoInput.value;
    });
    form.appendChild(makeField(t('project.repoSlugLabel'), repoInput));

    const modeSelect = document.createElement('select');
    modeSelect.className = 'ag-gh-select';
    modeSelect.setAttribute('data-gh-field', 'mode');
    for (const optDef of [
      { value: 'gh', label: t('project.modeGh') },
      { value: 'pat', label: t('project.modePat') }
    ]) {
      const opt = document.createElement('option');
      opt.value = optDef.value;
      opt.textContent = optDef.label;
      if (state.draft.mode === optDef.value) opt.selected = true;
      modeSelect.appendChild(opt);
    }
    modeSelect.addEventListener('change', () => {
      state.draft.mode = modeSelect.value === 'pat' ? 'pat' : 'gh';
      render();
    });
    form.appendChild(makeField(t('project.modeLabel'), modeSelect));

    if (state.draft.mode === 'pat') {
      const sourceSelect = document.createElement('select');
      sourceSelect.className = 'ag-gh-select';
      sourceSelect.setAttribute('data-gh-field', 'patSource');
      for (const optDef of [
        { value: 'keychain', label: t('project.sourceKeychain') },
        { value: 'env', label: t('project.sourceEnv') }
      ]) {
        const opt = document.createElement('option');
        opt.value = optDef.value;
        opt.textContent = optDef.label;
        if (state.draft.patSource === optDef.value) opt.selected = true;
        sourceSelect.appendChild(opt);
      }
      sourceSelect.addEventListener('change', () => {
        state.draft.patSource = sourceSelect.value === 'env' ? 'env' : 'keychain';
        render();
      });
      form.appendChild(makeField(t('project.patSourceLabel'), sourceSelect));

      if (state.draft.patSource === 'env') {
        const envInput = document.createElement('input');
        envInput.type = 'text';
        envInput.className = 'ag-gh-input';
        envInput.setAttribute('data-gh-field', 'envVar');
        envInput.placeholder = t('project.envVarPlaceholder');
        envInput.value = state.draft.envVar;
        envInput.addEventListener('input', () => {
          state.draft.envVar = envInput.value;
        });
        form.appendChild(makeField(t('project.envVarLabel'), envInput, true));
      } else {
        const patInput = document.createElement('input');
        patInput.type = 'password';
        patInput.className = 'ag-gh-input';
        patInput.setAttribute('autocomplete', 'off');
        patInput.setAttribute('data-gh-field', 'pat');
        patInput.placeholder = t('project.patInputPlaceholder');
        patInput.value = state.draft.pat;
        patInput.addEventListener('input', () => {
          state.draft.pat = patInput.value;
        });
        form.appendChild(makeField(t('project.patInputLabel'), patInput, true));
      }
    }

    const formActions = document.createElement('div');
    formActions.className = 'ag-gh-actions ag-gh-field-full';

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'ag-btn ag-btn-primary';
    saveBtn.setAttribute('data-gh-save-project', 'true');
    saveBtn.textContent = t('project.saveBtn');
    saveBtn.addEventListener('click', () => {
      void handleSaveProject();
    });

    const testDraftBtn = document.createElement('button');
    testDraftBtn.type = 'button';
    testDraftBtn.className = 'ag-btn';
    testDraftBtn.setAttribute('data-gh-test-draft', 'true');
    testDraftBtn.textContent = t('project.testBtn');
    testDraftBtn.addEventListener('click', () => {
      void handleTestAuth({ repoPath: state.draft.repoPath, repo: state.draft.repo });
    });

    formActions.appendChild(saveBtn);
    formActions.appendChild(testDraftBtn);

    if (state.draft.id) {
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ag-btn';
      cancelBtn.setAttribute('data-gh-cancel-edit', 'true');
      cancelBtn.textContent = t('project.cancelEditBtn');
      cancelBtn.addEventListener('click', () => {
        state.draft = makeEmptyDraft();
        render();
      });
      formActions.appendChild(cancelBtn);
    }

    form.appendChild(formActions);
    card.appendChild(form);

    if (state.feedback) {
      const fb = document.createElement('div');
      fb.className = 'ag-gh-feedback';
      fb.setAttribute('data-tone', state.feedback.tone || 'info');
      fb.setAttribute('data-gh-feedback', 'true');
      fb.textContent = state.feedback.text;
      card.appendChild(fb);
    }

    sectionEl.appendChild(card);
  };

  const loadConfig = async () => {
    try {
      const res = await callBridge(ctx, '/config', {});
      if (res && res.ok) {
        state.config = res;
      }
    } catch {}
    state.loading = false;
    render();
  };

  const handleSaveKeychain = async (projectId, patValue, onClearInput) => {
    const cleanPat = String(patValue || '').trim();
    if (!cleanPat) {
      state.feedback = { tone: 'error', text: t('error.patRequired') };
      render();
      return;
    }
    try {
      const res = await callBridge(ctx, '/keychain/set', { projectId, pat: cleanPat });
      if (!res || res.ok === false) {
        state.feedback = { tone: 'error', text: res?.error || res?.hint || 'KEYCHAIN_ERROR' };
      } else {
        state.config = res;
        if (typeof onClearInput === 'function') onClearInput();
        state.feedback = { tone: 'info', text: t('status.keychainSaved') };
      }
    } catch (err) {
      state.feedback = { tone: 'error', text: err?.message || String(err) };
    }
    render();
  };

  const handleClearKeychain = async (projectId) => {
    try {
      const res = await callBridge(ctx, '/keychain/clear', { projectId });
      if (!res || res.ok === false) {
        state.feedback = { tone: 'error', text: res?.error || res?.hint || 'KEYCHAIN_ERROR' };
      } else {
        state.config = res;
        state.feedback = { tone: 'info', text: t('status.keychainCleared') };
      }
    } catch (err) {
      state.feedback = { tone: 'error', text: err?.message || String(err) };
    }
    render();
  };

  const handleSaveProject = async () => {
    if (!String(state.draft.repoPath || '').trim() && !String(state.draft.repo || '').trim()) {
      state.feedback = { tone: 'error', text: t('error.repoOrPathRequired') };
      render();
      return;
    }
    try {
      const res = await callBridge(ctx, '/projects/save', {
        ...(state.draft.id ? { id: state.draft.id } : {}),
        repoPath: state.draft.repoPath.trim(),
        repo: state.draft.repo.trim(),
        mode: state.draft.mode,
        patSource: state.draft.patSource,
        envVar: state.draft.envVar.trim() || 'GITHUB_TOKEN',
        ...(state.draft.pat.trim() ? { pat: state.draft.pat.trim() } : {})
      });
      if (!res || res.ok === false) {
        state.feedback = { tone: 'error', text: res?.error || res?.hint || 'SAVE_FAILED' };
      } else {
        state.config = res;
        state.draft = makeEmptyDraft();
        state.feedback = { tone: 'info', text: t('status.saved') };
      }
    } catch (err) {
      state.feedback = { tone: 'error', text: err?.message || String(err) };
    }
    render();
  };

  const handleDeleteProject = async (id) => {
    try {
      const res = await callBridge(ctx, '/projects/delete', { id });
      if (!res || res.ok === false) {
        state.feedback = { tone: 'error', text: res?.error || res?.hint || 'DELETE_FAILED' };
      } else {
        state.config = res;
        state.feedback = { tone: 'info', text: t('status.deleted') };
      }
    } catch (err) {
      state.feedback = { tone: 'error', text: err?.message || String(err) };
    }
    render();
  };

  const handleTestAuth = async ({ repoPath = '', repo = '' } = {}) => {
    state.feedback = { tone: 'info', text: t('status.testing') };
    render();
    try {
      const res = await callBridge(ctx, '/test-auth', { repoPath, repo });
      if (res?.ready) {
        const scopeText = Array.isArray(res.scopes) && res.scopes.length > 0
          ? ` | ${t('status.scopes')}: ${res.scopes.join(', ')}`
          : '';
        state.feedback = {
          tone: 'info',
          text: `${t('status.ready')} (${res.mode}/${res.source}) · ${res.login || 'authenticated'}${scopeText}`
        };
      } else {
        const dockHint = res?.errorCode === 'PAT_MISSING' && res?.source === 'env' ? ` ${t('hint.dockEnv')}` : '';
        state.feedback = {
          tone: 'error',
          text: `${t('status.notReady')} [${res?.errorCode || 'ERROR'}]: ${res?.hint || res?.error || ''}${dockHint}`
        };
      }
    } catch (err) {
      state.feedback = { tone: 'error', text: err?.message || String(err) };
    }
    render();
  };

  const formNode = shadowRoot.querySelector?.('#agy-plugin-detail-form');
  const actionsNode = shadowRoot.querySelector?.('#agy-plugin-detail-actions');
  const actionsAnchor = findAncestorSection(actionsNode);
  const formAnchor = findAncestorSection(formNode);
  if (actionsAnchor && actionsAnchor.parentNode) {
    actionsAnchor.parentNode.insertBefore(sectionEl, actionsAnchor);
  } else if (formAnchor && formAnchor.parentNode) {
    formAnchor.parentNode.insertBefore(sectionEl, formAnchor.nextSibling || null);
  } else {
    viewRoot.appendChild(sectionEl);
  }

  sectionEl.__agyGithubRerender = render;
  render();
  void loadConfig();
  return sectionEl;
}

let activeCleanup = null;

function dispose() {
  if (typeof activeCleanup === 'function') {
    const fn = activeCleanup;
    activeCleanup = null;
    try { fn(); } catch {}
  }
}

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyRendererContext} ctx */
function mount(ctx) {
  dispose();
  if (typeof document === 'undefined') {
    activeCleanup = () => {};
    return activeCleanup;
  }

  const shadowObservers = new Map();

  const getCandidateShadowRoots = () => {
    const roots = [];
    for (const sel of HOST_SELECTORS) {
      const hostEl = document.querySelector?.(sel);
      if (hostEl?.shadowRoot && !roots.includes(hostEl.shadowRoot)) {
        roots.push(hostEl.shadowRoot);
      }
    }
    return roots;
  };

  const sync = () => {
    const activeRoots = getCandidateShadowRoots();
    for (const [sr, obs] of Array.from(shadowObservers.entries())) {
      if (!activeRoots.includes(sr)) {
        try { obs.disconnect(); } catch {}
        shadowObservers.delete(sr);
      }
    }
    for (const sr of activeRoots) {
      if (!shadowObservers.has(sr) && typeof MutationObserver === 'function') {
        const obs = new MutationObserver(() => {
          mountGithubSettingsSection(sr, ctx);
        });
        obs.observe(sr, { childList: true, subtree: true });
        shadowObservers.set(sr, obs);
      }
      mountGithubSettingsSection(sr, ctx);
    }
  };

  const useHostSharedDom = Boolean(
    typeof ctx?.events?.on === 'function'
    && document?.documentElement?.getAttribute?.('data-agy-shared-dom-signal') === '1'
  );
  let docObserver = null;
  let stopHostDomSub = null;
  if (useHostSharedDom) {
    stopHostDomSub = ctx.events.on('host:dom-mutated@1', (/** @type {any} */ info) => {
      if (disposedFlag) return;
      if (info?.structural !== false) sync();
    });
  } else if (typeof MutationObserver === 'function' && document.body) {
    docObserver = new MutationObserver(() => {
      sync();
    });
    docObserver.observe(document.body, { childList: true, subtree: true });
  }

  let stopLocaleSub = null;
  let disposedFlag = false;
  const applyLocaleValue = (val) => {
    if (disposedFlag) return;
    const next = extractLocaleFromState(val);
    if (!next || next === cachedHostLocale) return;
    cachedHostLocale = next;
    for (const sr of getCandidateShadowRoots()) {
      const sec = sr.querySelector?.(`#${SECTION_ID}`);
      if (sec && typeof sec.__agyGithubRerender === 'function') {
        sec.__agyGithubRerender();
      }
    }
  };
  if (ctx?.state && typeof ctx.state.get === 'function') {
    try {
      Promise.resolve(ctx.state.get('state:host.locale@1')).then(applyLocaleValue).catch(() => {});
    } catch {}
  }
  if (ctx?.state && typeof ctx.state.subscribe === 'function') {
    try {
      stopLocaleSub = ctx.state.subscribe('state:host.locale@1', applyLocaleValue);
    } catch {}
  }

  sync();

  const cleanup = () => {
    disposedFlag = true;
    cachedHostLocale = '';
    if (docObserver) {
      try { docObserver.disconnect(); } catch {}
      docObserver = null;
    }
    if (typeof stopHostDomSub === 'function') {
      try { stopHostDomSub(); } catch {}
      stopHostDomSub = null;
    }
    for (const obs of shadowObservers.values()) {
      try { obs.disconnect(); } catch {}
    }
    shadowObservers.clear();
    if (typeof stopLocaleSub === 'function') {
      try { stopLocaleSub(); } catch {}
      stopLocaleSub = null;
    }
    for (const sr of getCandidateShadowRoots()) {
      const stale = sr.querySelector?.(`#${SECTION_ID}`);
      if (stale && stale.parentNode) stale.parentNode.removeChild(stale);
      const staleStyle = sr.querySelector?.(`#${STYLE_ID}`);
      if (staleStyle && staleStyle.parentNode) staleStyle.parentNode.removeChild(staleStyle);
    }
  };

  activeCleanup = cleanup;
  return cleanup;
}

function activate(ctx) {
  return mount(ctx);
}

module.exports = {
  SECTION_ID,
  STYLE_ID,
  PLUGIN_ID,
  SCOPED_CSS,
  mountGithubSettingsSection,
  mount,
  dispose,
  activate
};
