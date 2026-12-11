'use strict';

const { createEl, clearNode, copyText } = require('./dom-helpers');
const { COMMIT_TYPES, validateConventionalCommit } = require('../commit-message');
const { VIEWER_DELIVERY_STYLES } = require('../styles');

const PR_AUTH_ERROR_CODES = new Set([
  'GH_NOT_INSTALLED',
  'GH_AUTH_REQUIRED',
  'PAT_MISSING',
  'KEYCHAIN_UNAVAILABLE'
]);

function ensureLightDomDeliveryStyles(doc) {
  if (!doc || !doc.head || typeof doc.getElementById !== 'function') return;
  if (doc.getElementById('agy-v-delivery-panel-styles')) return;
  const styleEl = createEl(doc, 'style', {
    attrs: { id: 'agy-v-delivery-panel-styles' },
    text: VIEWER_DELIVERY_STYLES
  });
  doc.head.appendChild(styleEl);
}

function openExternalSafe(ctx, doc, url) {
  if (!url) return;
  if (typeof ctx?.hostDom?.openExternal === 'function') {
    void ctx.hostDom.openExternal(url);
    return;
  }
  const win = doc?.defaultView || (typeof window !== 'undefined' ? window : null);
  if (win && typeof win.open === 'function') {
    win.open(url, '_blank', 'noopener,noreferrer');
  }
}

function buildCompareUrl(githubBaseUrl, branch) {
  if (!githubBaseUrl || !branch || branch === 'HEAD') return '';
  const cleanBase = String(githubBaseUrl).replace(/\/+$/, '');
  return `${cleanBase}/compare/${encodeURIComponent(branch)}?expand=1`;
}

function applyTypePrefix(subject = '', nextType = 'feat') {
  const s = String(subject || '').trim();
  if (!s) return `${nextType}: `;
  const m = s.match(/^([a-z]+)(\([^)]*\))?(!)?:\s*(.*)$/i);
  if (m) {
    const scope = m[2] || '';
    const bang = m[3] || '';
    const rest = m[4] || '';
    return `${nextType}${scope}${bang}: ${rest}`;
  }
  return `${nextType}: ${s}`;
}

/** @param {Record<string, any>} opts */
function createGitDeliveryBar({
  ctx,
  doc,
  t,
  getRepoPath,
  compact = false,
  injectLightDomStyles = false,
  onCommitted,
  onPushed,
  onNotice
}) {
  if (injectLightDomStyles) {
    ensureLightDomDeliveryStyles(doc);
  }

  const rootEl = createEl(doc, 'div', {
    className: 'agy-v-delivery-root',
    attrs: { 'data-testid': 'git-delivery-bar' }
  });

  let disposed = false;
  let activePanel = 'none'; // 'none' | 'commit' | 'pr'
  let overflowOpen = false;
  let useOverflow = Boolean(compact);

  // Persistent draft state across scope/file refreshes
  let commitType = 'feat';
  let commitSubject = '';
  let commitBody = '';
  let commitGenerateSource = ''; // '' | 'llm' | 'local' | 'local-fallback'
  let generatingMsg = false;
  let generateToken = 0;
  let committing = false;

  let pushing = false;

  let prTitle = '';
  let prBase = '';
  let prBody = '';
  let prDraft = false;
  let creatingPr = false;
  let prAuthError = null; // { errorCode, message }
  let createdPr = null; // { number, url }

  let inlineBanner = null; // { tone: 'success' | 'warn' | 'danger', text: string }

  let state = {
    repoRoot: '',
    branch: 'HEAD',
    counts: { total: 0, staged: 0, unstaged: 0, untracked: 0, conflicted: 0 },
    upstream: null,
    hasUpstream: false,
    ahead: 0,
    behind: 0,
    hasGithubRemote: false,
    githubBaseUrl: null,
    remoteName: 'origin',
    lastCommitSubject: '',
    branches: []
  };

  let resizeObserver = null;
  if (typeof globalThis.ResizeObserver === 'function') {
    try {
      resizeObserver = new globalThis.ResizeObserver((entries) => {
        if (disposed) return;
        const width = entries?.[0]?.contentRect?.width;
        if (typeof width === 'number' && width > 0) {
          const nextOverflow = Boolean(compact) || width < 440;
          if (nextOverflow !== useOverflow) {
            useOverflow = nextOverflow;
            if (!useOverflow) overflowOpen = false;
            render();
          }
        }
      });
      resizeObserver.observe(rootEl);
    } catch {}
  }

  function resolveRepoBody() {
    const rp = typeof getRepoPath === 'function' ? getRepoPath() : '';
    return rp ? { repoPath: rp } : {};
  }

  function setBanner(tone, text) {
    inlineBanner = text ? { tone, text } : null;
    if (text && typeof onNotice === 'function') {
      onNotice(text, tone === 'danger');
    }
  }

  async function refresh() {
    if (disposed) return;
    try {
      const res = await ctx.bridge.post('/git/delivery-state', resolveRepoBody());
      if (disposed) return;
      if (res?.ok) {
        state = {
          ...state,
          ...res,
          counts: res.counts || state.counts,
          branches: Array.isArray(res.branches) ? res.branches : state.branches
        };
        if (!prBase) {
          const defaultBase = state.branches.find((b) => b.name === 'main' || b.name === 'master')?.name || 'main';
          prBase = defaultBase;
        }
      }
    } catch {}
    if (!disposed) render();
  }

  async function handleGenerateCommitMessage(mode) {
    if (generatingMsg) return;
    const token = ++generateToken;
    generatingMsg = true;
    setBanner('', '');
    render();

    try {
      const res = await ctx.bridge.post('/git/commit-message/generate', {
        ...resolveRepoBody(),
        mode,
        type: commitType
      });
      if (disposed || token !== generateToken) return;
      generatingMsg = false;

      if (!res?.ok) {
        setBanner('warn', res?.errorCode === 'GIT_NOTHING_TO_COMMIT' ? t('delivery.noStagedHint') : (res?.message || t('review.actionFailed')));
        render();
        return;
      }

      if (res.type && COMMIT_TYPES.includes(res.type)) {
        commitType = res.type;
      }
      commitSubject = String(res.subject || res.message || '').split('\n')[0].trim();
      commitBody = String(res.body || '').trim();
      commitGenerateSource = res.source || mode;

      if (res.source === 'llm') {
        setBanner('success', t('delivery.generatedLlm'));
      } else if (res.source === 'local-fallback') {
        setBanner('warn', t('delivery.generatedFallback'));
      } else {
        setBanner('success', t('delivery.generatedLocal'));
      }
    } catch (err) {
      if (disposed || token !== generateToken) return;
      generatingMsg = false;
      setBanner('danger', err?.message || t('review.actionFailed'));
    }
    render();
  }

  async function handleCommitSubmit() {
    if (committing) return;
    const stagedCount = Number(state.counts?.staged || 0);
    if (stagedCount <= 0) {
      setBanner('warn', t('delivery.noStagedHint'));
      render();
      return;
    }
    const subject = commitSubject.trim();
    if (!subject) return;
    const fullMessage = commitBody.trim() ? `${subject}\n\n${commitBody.trim()}` : subject;

    committing = true;
    render();
    try {
      const res = await ctx.bridge.post('/git/commit', {
        ...resolveRepoBody(),
        message: fullMessage,
        stagedOnly: true
      });
      if (disposed) return;
      committing = false;
      if (!res?.ok) {
        setBanner('danger', res?.message || t('review.actionFailed'));
        render();
        return;
      }
      const shortOid = res.commitOid ? String(res.commitOid).slice(0, 7) : '';
      commitSubject = '';
      commitBody = '';
      commitGenerateSource = '';
      activePanel = 'none';
      setBanner('success', t('delivery.commitSuccess', { oid: shortOid || 'HEAD' }));
      await refresh();
      if (typeof onCommitted === 'function') await onCommitted(res);
    } catch (err) {
      if (disposed) return;
      committing = false;
      setBanner('danger', err?.message || t('review.actionFailed'));
      render();
    }
  }

  async function handlePush() {
    if (pushing) return;
    overflowOpen = false;
    pushing = true;
    setBanner('warn', t('delivery.pushPending'));
    render();

    try {
      const res = await ctx.bridge.post('/git/push', {
        ...resolveRepoBody(),
        remote: state.remoteName || 'origin',
        branch: state.branch,
        setUpstream: !state.hasUpstream
      });
      if (disposed) return;
      pushing = false;
      if (!res?.ok) {
        const code = res?.errorCode || '';
        if (code === 'APPROVAL_REJECTED') {
          setBanner('danger', t('delivery.pushRejected'));
        } else if (code === 'APPROVAL_EXPIRED') {
          setBanner('warn', t('delivery.pushExpired'));
        } else {
          setBanner('danger', res?.message || t('review.actionFailed'));
        }
        render();
        return;
      }
      setBanner('success', t('delivery.pushSuccess', {
        remote: res.remote || state.remoteName || 'origin',
        branch: res.branch || state.branch
      }));
      await refresh();
      if (typeof onPushed === 'function') await onPushed(res);
    } catch (err) {
      if (disposed) return;
      pushing = false;
      setBanner('danger', err?.message || t('review.actionFailed'));
      render();
    }
  }

  async function handleCreatePrSubmit() {
    if (creatingPr) return;
    const title = prTitle.trim();
    if (!title) return;
    creatingPr = true;
    prAuthError = null;
    createdPr = null;
    render();

    try {
      const res = await ctx.bridge.post('/github/pull/create', {
        ...resolveRepoBody(),
        title,
        body: prBody.trim(),
        base: prBase.trim() || undefined,
        head: state.branch && state.branch !== 'HEAD' ? state.branch : undefined,
        draft: prDraft
      });
      if (disposed) return;
      creatingPr = false;

      if (!res?.ok) {
        const code = res?.errorCode || '';
        if (PR_AUTH_ERROR_CODES.has(code)) {
          prAuthError = { errorCode: code, message: res?.message || code };
        } else {
          setBanner('danger', res?.message || t('review.actionFailed'));
        }
        render();
        return;
      }

      createdPr = { number: res.number || '', url: res.url || '' };
      prTitle = '';
      prBody = '';
      prDraft = false;
      setBanner('success', t('delivery.prCreated', { number: createdPr.number || '' }));
      render();
    } catch (err) {
      if (disposed) return;
      creatingPr = false;
      setBanner('danger', err?.message || t('review.actionFailed'));
      render();
    }
  }

  function openPrPanel() {
    overflowOpen = false;
    if (!state.hasGithubRemote) return;
    if (activePanel === 'pr') {
      activePanel = 'none';
    } else {
      activePanel = 'pr';
      if (!prTitle) {
        prTitle = state.lastCommitSubject || (state.branch && state.branch !== 'HEAD' ? state.branch : '');
      }
      if (!prBase) {
        prBase = state.branches.find((b) => b.name === 'main' || b.name === 'master')?.name || 'main';
      }
    }
    render();
  }

  function renderAuthGuideBanner() {
    if (!prAuthError) return null;
    const code = prAuthError.errorCode;
    const reasonText = code === 'GH_NOT_INSTALLED'
      ? t('delivery.prAuthReasonGhNotInstalled')
      : (code === 'GH_AUTH_REQUIRED'
        ? t('delivery.prAuthReasonGhAuth')
        : (code === 'PAT_MISSING'
          ? t('delivery.prAuthReasonPatMissing')
          : t('delivery.prAuthReasonKeychain')));

    const compareUrl = buildCompareUrl(state.githubBaseUrl, state.branch);
    return createEl(doc, 'div', {
      className: 'agy-v-delivery-banner agy-v-delivery-banner-warn',
      attrs: { role: 'alert', 'data-testid': 'pr-auth-fallback-guide' }
    }, [
      createEl(doc, 'div', { text: `${t('delivery.prAuthTitle')} · ${reasonText}`, style: { fontWeight: '600' } }),
      createEl(doc, 'div', { className: 'agy-v-delivery-row' }, [
        createEl(doc, 'button', {
          type: 'button',
          className: 'agy-v-delivery-btn',
          text: t('delivery.prAuthCopyCmd'),
          on: {
            click: async () => {
              const copied = await copyText('gh auth login');
              if (copied) {
                setBanner('success', t('common.copied'));
                render();
              }
            }
          }
        }),
        compareUrl ? createEl(doc, 'button', {
          type: 'button',
          className: 'agy-v-delivery-btn',
          text: t('delivery.prAuthOpenCompare'),
          on: { click: () => openExternalSafe(ctx, doc, compareUrl) }
        }) : null,
        createEl(doc, 'button', {
          type: 'button',
          className: 'agy-v-delivery-btn',
          text: t('delivery.prAuthInstallPlugin'),
          on: { click: () => ctx?.settings?.open?.({ tab: 'plugins' }) }
        })
      ])
    ]);
  }

  function renderCommitForm() {
    const stagedCount = Number(state.counts?.staged || 0);
    const check = validateConventionalCommit(commitSubject);
    const showFormatHint = commitSubject.trim().length > 0 && !check.valid;

    return createEl(doc, 'div', {
      className: 'agy-v-delivery-drawer-form',
      attrs: { 'data-testid': 'git-commit-form' }
    }, [
      createEl(doc, 'div', { className: 'agy-v-delivery-form-head' }, [
        createEl(doc, 'span', { text: t('delivery.commitTitle') }),
        createEl(doc, 'button', {
          type: 'button',
          className: 'agy-v-delivery-btn',
          text: t('common.close'),
          on: { click: () => { activePanel = 'none'; render(); } }
        })
      ]),
      createEl(doc, 'div', { className: 'agy-v-delivery-pills', attrs: { role: 'group', 'aria-label': t('delivery.commitType') } },
        COMMIT_TYPES.map((tp) => createEl(doc, 'button', {
          type: 'button',
          className: 'agy-v-delivery-pill',
          text: tp,
          attrs: { 'data-active': commitType === tp ? 'true' : 'false' },
          on: {
            click: () => {
              commitType = tp;
              commitSubject = applyTypePrefix(commitSubject, tp);
              render();
            }
          }
        }))
      ),
      createEl(doc, 'input', {
        type: 'text',
        className: 'agy-v-delivery-input',
        value: commitSubject,
        placeholder: t('delivery.commitSubjectPlaceholder'),
        attrs: { 'aria-label': t('delivery.commitSubjectPlaceholder') },
        on: {
          input: (e) => {
            commitSubject = String(e.target.value || '');
          }
        }
      }),
      showFormatHint ? createEl(doc, 'div', {
        className: 'agy-v-delivery-hint agy-v-delivery-hint-warn',
        text: t('delivery.formatHint')
      }) : null,
      createEl(doc, 'textarea', {
        className: 'agy-v-delivery-textarea',
        value: commitBody,
        placeholder: t('delivery.commitBodyPlaceholder'),
        attrs: { rows: '2', 'aria-label': t('delivery.commitBodyPlaceholder') },
        on: {
          input: (e) => {
            commitBody = String(e.target.value || '');
          }
        }
      }),
      stagedCount === 0 ? createEl(doc, 'div', {
        className: 'agy-v-delivery-hint agy-v-delivery-hint-warn',
        text: t('delivery.noStagedHint')
      }) : null,
      createEl(doc, 'div', { className: 'agy-v-delivery-row' }, [
        createEl(doc, 'button', {
          type: 'button',
          className: 'agy-v-delivery-btn',
          text: t('delivery.localDraftBtn'),
          disabled: generatingMsg || stagedCount === 0,
          on: { click: () => void handleGenerateCommitMessage('local') }
        }),
        generatingMsg
          ? createEl(doc, 'button', {
              type: 'button',
              className: 'agy-v-delivery-btn',
              text: `${t('delivery.aiGenerating')} (${t('delivery.cancelGenerate')})`,
              on: {
                click: () => {
                  generateToken += 1;
                  generatingMsg = false;
                  render();
                }
              }
            })
          : createEl(doc, 'button', {
              type: 'button',
              className: 'agy-v-delivery-btn',
              text: t('delivery.aiGenerateBtn'),
              disabled: stagedCount === 0,
              on: { click: () => void handleGenerateCommitMessage('llm') }
            }),
        createEl(doc, 'div', { style: { flex: '1 1 auto' } }),
        createEl(doc, 'button', {
          type: 'button',
          className: 'agy-v-delivery-btn agy-v-delivery-btn-primary',
          text: t('delivery.commitSubmitBtn', { count: stagedCount }),
          disabled: committing || stagedCount === 0 || !commitSubject.trim(),
          on: { click: () => void handleCommitSubmit() }
        })
      ])
    ]);
  }

  function renderPrForm() {
    const branchOptions = state.branches.filter((b) => !b.remote && b.name !== state.branch).map((b) => b.name);
    if (!branchOptions.includes('main')) branchOptions.unshift('main');

    return createEl(doc, 'div', {
      className: 'agy-v-delivery-drawer-form',
      attrs: { 'data-testid': 'git-pr-form' }
    }, [
      createEl(doc, 'div', { className: 'agy-v-delivery-form-head' }, [
        createEl(doc, 'span', { text: t('delivery.prTitle') }),
        createEl(doc, 'button', {
          type: 'button',
          className: 'agy-v-delivery-btn',
          text: t('common.close'),
          on: { click: () => { activePanel = 'none'; render(); } }
        })
      ]),
      renderAuthGuideBanner(),
      createdPr ? createEl(doc, 'div', {
        className: 'agy-v-delivery-banner agy-v-delivery-banner-success',
        attrs: { role: 'status' }
      }, [
        createEl(doc, 'div', { text: t('delivery.prCreated', { number: createdPr.number || '' }), style: { fontWeight: '600' } }),
        createdPr.url ? createEl(doc, 'div', { className: 'agy-v-delivery-row' }, [
          createEl(doc, 'button', {
            type: 'button',
            className: 'agy-v-delivery-btn',
            text: t('delivery.prOpenLink'),
            on: { click: () => openExternalSafe(ctx, doc, createdPr.url) }
          }),
          createEl(doc, 'button', {
            type: 'button',
            className: 'agy-v-delivery-btn',
            text: t('delivery.prCopyLink'),
            on: {
              click: async () => {
                const copied = await copyText(createdPr.url);
                if (copied) {
                  setBanner('success', t('common.copied'));
                  render();
                }
              }
            }
          })
        ]) : null
      ]) : null,
      createEl(doc, 'input', {
        type: 'text',
        className: 'agy-v-delivery-input',
        value: prTitle,
        placeholder: t('delivery.prSubjectPlaceholder'),
        attrs: { 'aria-label': t('delivery.prSubjectPlaceholder') },
        on: { input: (e) => { prTitle = String(e.target.value || ''); } }
      }),
      createEl(doc, 'div', { className: 'agy-v-delivery-row' }, [
        createEl(doc, 'span', { className: 'agy-v-delivery-hint', text: `${t('delivery.prBaseLabel')}:` }),
        createEl(doc, 'select', {
          className: 'agy-v-delivery-select',
          style: { flex: '1 1 120px' },
          attrs: { 'aria-label': t('delivery.prBaseLabel') },
          on: { change: (e) => { prBase = String(e.target.value || 'main'); } }
        }, branchOptions.map((name) => createEl(doc, 'option', {
          value: name,
          text: name,
          attrs: name === prBase ? { selected: 'selected' } : {}
        }))),
        createEl(doc, 'label', {
          style: { display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11px', cursor: 'pointer' }
        }, [
          createEl(doc, 'input', {
            type: 'checkbox',
            attrs: prDraft ? { checked: 'checked' } : {},
            on: { change: (e) => { prDraft = Boolean(e.target.checked); } }
          }),
          createEl(doc, 'span', { text: t('delivery.prDraftLabel') })
        ])
      ]),
      createEl(doc, 'textarea', {
        className: 'agy-v-delivery-textarea',
        value: prBody,
        placeholder: t('delivery.prBodyPlaceholder'),
        attrs: { rows: '2', 'aria-label': t('delivery.prBodyPlaceholder') },
        on: { input: (e) => { prBody = String(e.target.value || ''); } }
      }),
      createEl(doc, 'div', { className: 'agy-v-delivery-row' }, [
        createEl(doc, 'div', { style: { flex: '1 1 auto' } }),
        createEl(doc, 'button', {
          type: 'button',
          className: 'agy-v-delivery-btn agy-v-delivery-btn-primary',
          text: creatingPr ? t('delivery.prCreating') : t('delivery.prSubmitBtn'),
          disabled: creatingPr || !prTitle.trim() || !state.hasGithubRemote,
          on: { click: () => void handleCreatePrSubmit() }
        })
      ])
    ]);
  }

  function render() {
    if (disposed) return;
    clearNode(rootEl);

    if (activePanel === 'commit') {
      rootEl.appendChild(renderCommitForm());
    } else if (activePanel === 'pr') {
      rootEl.appendChild(renderPrForm());
    }

    if (inlineBanner && inlineBanner.text && activePanel === 'none') {
      const toneClass = inlineBanner.tone === 'danger'
        ? 'agy-v-delivery-banner-danger'
        : (inlineBanner.tone === 'success' ? 'agy-v-delivery-banner-success' : 'agy-v-delivery-banner-warn');
      rootEl.appendChild(createEl(doc, 'div', {
        className: `agy-v-delivery-banner ${toneClass}`,
        attrs: { role: inlineBanner.tone === 'danger' ? 'alert' : 'status' },
        style: { margin: '4px 8px 0 8px', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }
      }, [
        createEl(doc, 'span', { text: inlineBanner.text, style: { flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
        createEl(doc, 'button', {
          type: 'button',
          className: 'agy-v-delivery-btn',
          text: '×',
          attrs: { 'aria-label': t('common.close') },
          on: { click: () => { inlineBanner = null; render(); } }
        })
      ]));
    }

    const branchText = state.branch === 'HEAD' ? t('delivery.detachedHead') : (state.branch || 'HEAD');
    const stagedCount = Number(state.counts?.staged || 0);
    const aheadText = !state.hasUpstream
      ? t('delivery.noUpstream')
      : (state.ahead > 0 ? t('delivery.aheadCount', { count: state.ahead }) : '');

    const metaEl = createEl(doc, 'div', { className: 'agy-v-delivery-meta' }, [
      createEl(doc, 'span', {
        className: 'agy-v-delivery-branch',
        text: branchText,
        attrs: { title: branchText }
      }),
      createEl(doc, 'span', {
        className: 'agy-v-delivery-stat',
        text: `· ${t('delivery.stagedCount', { count: stagedCount })}`
      }),
      aheadText ? createEl(doc, 'span', {
        className: `agy-v-delivery-stat ${!state.hasUpstream ? 'agy-v-delivery-stat-warn' : ''}`,
        text: `· ${aheadText}`
      }) : null
    ]);

    const commitBtn = createEl(doc, 'button', {
      type: 'button',
      className: 'agy-v-delivery-btn agy-v-delivery-btn-primary',
      text: t('delivery.commitBtn'),
      attrs: { 'data-active': activePanel === 'commit' ? 'true' : 'false' },
      on: {
        click: () => {
          overflowOpen = false;
          activePanel = activePanel === 'commit' ? 'none' : 'commit';
          render();
        }
      }
    });

    const pushBtnText = pushing ? t('delivery.pushPending') : t('delivery.pushBtn');
    const prDisabled = !state.hasGithubRemote;
    const prBtnTitle = prDisabled ? t('delivery.noGithubRemote') : t('delivery.createPrBtn');

    const actionsEl = createEl(doc, 'div', { className: 'agy-v-delivery-actions' }, [commitBtn]);

    if (!useOverflow) {
      actionsEl.appendChild(createEl(doc, 'button', {
        type: 'button',
        className: 'agy-v-delivery-btn',
        text: pushBtnText,
        disabled: pushing || state.branch === 'HEAD',
        on: { click: () => void handlePush() }
      }));
      actionsEl.appendChild(createEl(doc, 'button', {
        type: 'button',
        className: 'agy-v-delivery-btn',
        text: t('delivery.createPrBtn'),
        disabled: prDisabled,
        attrs: { title: prBtnTitle, 'data-active': activePanel === 'pr' ? 'true' : 'false' },
        on: { click: openPrPanel }
      }));
    } else {
      actionsEl.appendChild(createEl(doc, 'button', {
        type: 'button',
        className: 'agy-v-delivery-btn',
        text: '⋯',
        attrs: {
          'aria-label': t('delivery.moreActions'),
          'aria-haspopup': 'menu',
          'aria-expanded': overflowOpen ? 'true' : 'false'
        },
        on: {
          click: () => {
            overflowOpen = !overflowOpen;
            render();
          }
        }
      }));
      if (overflowOpen) {
        actionsEl.appendChild(createEl(doc, 'div', {
          className: 'agy-v-delivery-overflow-menu',
          attrs: { role: 'menu' }
        }, [
          createEl(doc, 'button', {
            type: 'button',
            className: 'agy-v-delivery-overflow-item',
            text: pushBtnText,
            disabled: pushing || state.branch === 'HEAD',
            attrs: { role: 'menuitem' },
            on: { click: () => void handlePush() }
          }),
          createEl(doc, 'button', {
            type: 'button',
            className: 'agy-v-delivery-overflow-item',
            text: t('delivery.createPrBtn'),
            disabled: prDisabled,
            attrs: { role: 'menuitem', title: prBtnTitle },
            on: { click: openPrPanel }
          })
        ]));
      }
    }

    const barEl = createEl(doc, 'div', { className: 'agy-v-delivery-bar' }, [
      metaEl,
      actionsEl
    ]);
    rootEl.appendChild(barEl);
  }

  render();
  void refresh();

  return {
    element: rootEl,
    refresh,
    render,
    getState: () => ({ ...state, activePanel, commitSubject, commitBody, prTitle }),
    dispose() {
      disposed = true;
      generateToken += 1;
      if (resizeObserver) {
        try { resizeObserver.disconnect(); } catch {}
        resizeObserver = null;
      }
      clearNode(rootEl);
    }
  };
}

module.exports = {
  createGitDeliveryBar,
  buildCompareUrl,
  applyTypePrefix
};
