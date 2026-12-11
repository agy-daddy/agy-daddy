'use strict';

const { createEl, clearNode, renderStatusCard } = require('./dom-helpers');
const { createUnifiedLineEl } = require('./git-diff-viewer');
const { createGitDeliveryBar } = require('./git-delivery-bar');

function mountGitReviewPanel({ ctx, doc, t, panelBodyEl, getRepoHint, onLocaleRefreshReady }) {
  let disposed = false;
  let diffScope = 'unstaged'; // 'unstaged' | 'staged'
  let selectedFile = '';
  let statusMessage = '';
  let statusIsError = false;
  let lastRepoRoot = '';

  const setNotice = (msg, isErr = false) => {
    statusMessage = String(msg || '');
    statusIsError = Boolean(isErr);
  };

  const getRepoBody = () => {
    const hint = typeof getRepoHint === 'function' ? getRepoHint() : '';
    const rp = lastRepoRoot || hint;
    return rp ? { repoPath: rp } : {};
  };

  clearNode(panelBodyEl);

  const shellEl = createEl(doc, 'div', {
    style: {
      display: 'flex',
      flexDirection: 'column',
      height: '100%',
      minHeight: '0',
      fontSize: '12px',
      color: 'inherit',
      boxSizing: 'border-box',
      overflow: 'hidden'
    }
  });

  const scrollWrap = createEl(doc, 'div', {
    style: {
      display: 'flex',
      flexDirection: 'column',
      gap: '10px',
      padding: '10px',
      flex: '1 1 auto',
      minHeight: '0',
      overflowY: 'auto',
      overscrollBehavior: 'contain'
    }
  });

  const deliveryBar = createGitDeliveryBar({
    ctx,
    doc,
    t,
    getRepoPath: () => lastRepoRoot || (typeof getRepoHint === 'function' ? getRepoHint() : ''),
    compact: true,
    injectLightDomStyles: true,
    onCommitted: () => {
      void render();
    },
    onPushed: () => {
      void render();
    }
  });

  shellEl.appendChild(scrollWrap);
  shellEl.appendChild(deliveryBar.element);
  panelBodyEl.appendChild(shellEl);

  async function render() {
    if (disposed || !panelBodyEl) return;
    clearNode(scrollWrap);

    const topBar = createEl(doc, 'div', {
      attrs: { role: 'tablist' },
      style: {
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '6px',
        borderBottom: '1px solid var(--ag-border-card, rgba(161,161,170,0.22))',
        paddingBottom: '8px'
      }
    }, [
      createEl(doc, 'button', {
        type: 'button',
        text: t('review.scopeUnstaged'),
        attrs: { role: 'tab', 'aria-selected': diffScope === 'unstaged' ? 'true' : 'false' },
        style: tabBtnStyle(diffScope === 'unstaged'),
        on: {
          click: () => {
            if (diffScope === 'unstaged') return;
            diffScope = 'unstaged';
            selectedFile = '';
            void render();
          }
        }
      }),
      createEl(doc, 'button', {
        type: 'button',
        text: t('review.scopeStaged'),
        attrs: { role: 'tab', 'aria-selected': diffScope === 'staged' ? 'true' : 'false' },
        style: tabBtnStyle(diffScope === 'staged'),
        on: {
          click: () => {
            if (diffScope === 'staged') return;
            diffScope = 'staged';
            selectedFile = '';
            void render();
          }
        }
      }),
      createEl(doc, 'div', { style: { flex: '1 1 auto' } }),
      createEl(doc, 'button', {
        type: 'button',
        text: t('common.refresh'),
        style: smallBtnStyle(),
        on: {
          click: () => {
            setNotice('');
            void render();
            void deliveryBar.refresh();
          }
        }
      })
    ]);
    scrollWrap.appendChild(topBar);

    if (statusMessage) {
      scrollWrap.appendChild(createEl(doc, 'div', {
        text: statusMessage,
        attrs: { role: statusIsError ? 'alert' : 'status' },
        style: {
          padding: '6px 8px',
          borderRadius: '6px',
          fontSize: '11px',
          background: statusIsError ? 'rgba(239,68,68,0.14)' : 'rgba(34,197,94,0.14)',
          border: `1px solid ${statusIsError ? 'var(--ag-ring-danger, rgba(239,68,68,0.45))' : 'var(--ag-text-success, rgba(34,197,94,0.45))'}`
        }
      }));
    }

    const content = createEl(doc, 'div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } });
    scrollWrap.appendChild(content);

    await renderDiffSection(content);
  }

  async function renderDiffSection(container) {
    const repoBase = getRepoBody();
    const [changesRes, recRes] = await Promise.all([
      ctx.bridge.post('/git/changes', { ...repoBase, scope: diffScope }).catch((e) => ({ ok: false, message: e.message })),
      ctx.bridge.post('/git/recovery/list', repoBase).catch(() => ({ ok: false, recoveryPoints: [] }))
    ]);

    if (disposed) return;

    if (!changesRes?.ok) {
      container.appendChild(renderStatusCard(doc, {
        title: changesRes?.errorCode === 'GIT_NOT_A_REPO'
          ? t('diff.notGitRepo')
          : t('error.loadFailed', { message: changesRes?.message || 'GIT_ERROR' }),
        actions: [{ label: t('common.refresh'), onClick: () => void render() }]
      }));
      return;
    }

    const files = Array.isArray(changesRes.files) ? changesRes.files : [];
    const repoRoot = changesRes.repoRoot;
    if (repoRoot) lastRepoRoot = repoRoot;

    container.appendChild(createEl(doc, 'div', {
      text: `${changesRes.repoName} (${changesRes.branch}) · ${t('diff.changedCount', { count: files.length })}`,
      style: { opacity: '0.85', fontWeight: '600' }
    }));

    if (files.length === 0) {
      container.appendChild(renderStatusCard(doc, {
        title: t('diff.noChanges'),
        desc: t('diff.noChangesDesc', { branch: changesRes.branch || 'HEAD' })
      }));
    } else {
      if (!selectedFile || !files.some((f) => f.relPath === selectedFile)) {
        selectedFile = files[0].relPath;
      }

      const fileListEl = createEl(doc, 'div', {
        style: { display: 'flex', flexDirection: 'column', gap: '4px', maxHeight: '160px', overflowY: 'auto' }
      });
      for (const f of files) {
        const isSel = f.relPath === selectedFile;
        const rowChildren = [
          createEl(doc, 'span', { text: f.status || 'M', style: { fontWeight: '700', minWidth: '14px' } }),
          createEl(doc, 'span', { text: f.relPath, style: { flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } })
        ];

        if (diffScope === 'unstaged') {
          rowChildren.push(createEl(doc, 'button', {
            type: 'button',
            text: t('diff.acceptFile'),
            style: smallBtnStyle('accent'),
            on: {
              click: async (e) => {
                e.stopPropagation();
                const r = await ctx.bridge.post('/git/accept', { repoPath: repoRoot, filePath: f.relPath });
                setNotice(r?.ok ? t('diff.acceptedMsg') : (r?.message || 'Accept failed'), !r?.ok);
                await Promise.all([render(), deliveryBar.refresh()]);
              }
            }
          }));
        }

        rowChildren.push(createEl(doc, 'button', {
          type: 'button',
          text: t('diff.rejectFile'),
          style: smallBtnStyle('danger'),
          on: {
            click: async (e) => {
              e.stopPropagation();
              const r = await ctx.bridge.post('/git/reject', { repoPath: repoRoot, filePath: f.relPath, scope: diffScope });
              setNotice(r?.ok ? t('diff.revertedMsg') : (r?.message || 'Revert failed'), !r?.ok);
              await Promise.all([render(), deliveryBar.refresh()]);
            }
          }
        }));

        fileListEl.appendChild(createEl(doc, 'div', {
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '4px 6px',
            borderRadius: '6px',
            cursor: 'pointer',
            background: isSel ? 'var(--ag-accent-bg, rgba(167,139,250,0.16))' : 'var(--ag-bg-subcard, rgba(161,161,170,0.08))',
            border: `1px solid ${isSel ? 'var(--ag-effective-accent, #a78bfa)' : 'transparent'}`
          },
          on: { click: () => { selectedFile = f.relPath; void render(); } }
        }, rowChildren));
      }
      container.appendChild(fileListEl);

      const diffRes = await ctx.bridge.post('/git/diff', {
        repoPath: repoRoot,
        filePath: selectedFile,
        scope: diffScope,
        contextLines: 3
      }).catch((e) => ({ ok: false, message: e.message }));

      if (disposed) return;

      const fileDiff = diffRes?.ok ? diffRes.files?.[0] : null;
      if (fileDiff && Array.isArray(fileDiff.hunks) && fileDiff.hunks.length > 0) {
        for (let idx = 0; idx < fileDiff.hunks.length; idx++) {
          const hunk = fileDiff.hunks[idx];
          const hunkBox = createEl(doc, 'div', {
            style: { border: '1px solid rgba(128,128,128,0.25)', borderRadius: '6px', overflow: 'hidden' }
          });
          const headerBtns = [
            createEl(doc, 'span', { text: hunk.header, style: { flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } })
          ];
          if (diffScope === 'unstaged') {
            headerBtns.push(createEl(doc, 'button', {
              type: 'button',
              text: t('diff.acceptHunk'),
              style: smallBtnStyle('accent'),
              on: {
                click: async () => {
                  const r = await ctx.bridge.post('/git/accept', {
                    repoPath: repoRoot,
                    filePath: selectedFile,
                    hunkIndex: idx,
                    hunkHeader: hunk.header
                  });
                  setNotice(r?.ok ? t('diff.acceptedMsg') : (r?.message || 'Accept failed'), !r?.ok);
                  await Promise.all([render(), deliveryBar.refresh()]);
                }
              }
            }));
          }
          headerBtns.push(createEl(doc, 'button', {
            type: 'button',
            text: t('diff.rejectHunk'),
            style: smallBtnStyle('danger'),
            on: {
              click: async () => {
                const r = await ctx.bridge.post('/git/reject', {
                  repoPath: repoRoot,
                  filePath: selectedFile,
                  hunkIndex: idx,
                  hunkHeader: hunk.header,
                  scope: diffScope
                });
                setNotice(r?.ok ? t('diff.revertedMsg') : (r?.message || 'Revert failed'), !r?.ok);
                await Promise.all([render(), deliveryBar.refresh()]);
              }
            }
          }));

          hunkBox.appendChild(createEl(doc, 'div', {
            style: {
              display: 'flex',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '6px',
              padding: '4px 6px',
              background: 'rgba(128,128,128,0.12)',
              fontFamily: 'monospace',
              fontSize: '11px'
            }
          }, headerBtns));
          const linesEl = createEl(doc, 'div', { style: { fontFamily: 'monospace', fontSize: '11px', overflowX: 'auto' } });
          for (const ln of (hunk.lines || [])) {
            linesEl.appendChild(createUnifiedLineEl(doc, ln));
          }
          hunkBox.appendChild(linesEl);
          container.appendChild(hunkBox);
        }
      }
    }

    const recPoints = Array.isArray(recRes?.recoveryPoints) ? recRes.recoveryPoints : [];
    const recWrap = createEl(doc, 'div', {
      style: { borderTop: '1px solid rgba(128,128,128,0.25)', paddingTop: '8px', display: 'flex', flexDirection: 'column', gap: '4px' }
    }, [
      createEl(doc, 'div', { text: t('diff.recoveryPoints', { count: recPoints.length }), style: { fontWeight: '600' } })
    ]);
    if (recPoints.length === 0) {
      recWrap.appendChild(createEl(doc, 'div', { text: t('diff.noRecoveryPoints'), style: { opacity: '0.65' } }));
    } else {
      for (const rp of recPoints.slice(0, 8)) {
        recWrap.appendChild(createEl(doc, 'div', {
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '4px 6px',
            borderRadius: '6px',
            background: 'rgba(128,128,128,0.08)'
          }
        }, [
          createEl(doc, 'span', {
            text: rp.summary || rp.relPath,
            style: { flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
          }),
          createEl(doc, 'button', {
            type: 'button',
            text: t('diff.restorePoint'),
            style: smallBtnStyle('accent'),
            on: {
              click: async () => {
                const r = await ctx.bridge.post('/git/recovery/restore', {
                  repoPath: repoRoot,
                  recoveryId: rp.id
                });
                setNotice(r?.ok ? t('diff.restoredMsg') : (r?.message || t('review.actionFailed')), !r?.ok);
                await Promise.all([render(), deliveryBar.refresh()]);
              }
            }
          })
        ]));
      }
    }
    container.appendChild(recWrap);
  }

  if (typeof onLocaleRefreshReady === 'function') {
    onLocaleRefreshReady(() => {
      if (disposed) return;
      deliveryBar.render();
      void render();
    });
  }

  void render();
  return () => {
    disposed = true;
    if (typeof onLocaleRefreshReady === 'function') {
      onLocaleRefreshReady(null);
    }
    deliveryBar.dispose();
    clearNode(panelBodyEl);
  };
}

function tabBtnStyle(active) {
  return {
    padding: '4px 10px',
    borderRadius: '6px',
    border: `1px solid ${active ? 'var(--ag-effective-accent, #a78bfa)' : 'var(--ag-border-card, rgba(161,161,170,0.28))'}`,
    background: active ? 'var(--ag-accent-bg, rgba(167,139,250,0.16))' : 'transparent',
    color: 'inherit',
    cursor: 'pointer',
    fontSize: '12px',
    fontWeight: active ? '600' : '500'
  };
}

function smallBtnStyle(tone = '') {
  const bg = tone === 'accent'
    ? 'var(--ag-accent-bg, rgba(167,139,250,0.16))'
    : (tone === 'danger' ? 'rgba(239,68,68,0.16)' : 'var(--ag-bg-subcard, rgba(161,161,170,0.12))');
  const borderColor = tone === 'accent'
    ? 'var(--ag-effective-accent, #a78bfa)'
    : (tone === 'danger' ? 'var(--ag-ring-danger, #ef4444)' : 'var(--ag-border-card, rgba(161,161,170,0.28))');
  return {
    padding: '2px 8px',
    borderRadius: '5px',
    border: `1px solid ${borderColor}`,
    background: bg,
    color: 'inherit',
    cursor: 'pointer',
    fontSize: '11px',
    fontWeight: tone ? '600' : '500'
  };
}

module.exports = {
  mountGitReviewPanel
};
