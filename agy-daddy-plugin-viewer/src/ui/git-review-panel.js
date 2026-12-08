'use strict';

const { createEl, clearNode, renderStatusCard } = require('./dom-helpers');
const { createUnifiedLineEl } = require('./git-diff-viewer');

function mountGitReviewPanel({ ctx, doc, t, panelBodyEl, getRepoHint }) {
  let disposed = false;
  let activeTab = 'diff'; // 'diff' | 'github'
  let ghSubTab = 'pulls'; // 'pulls' | 'issues'
  let selectedFile = '';
  let statusMessage = '';
  let statusIsError = false;
  let selectedPrNumber = null;
  let selectedIssueNumber = null;
  let pendingConfirm = null; // { label, onConfirm }

  const setNotice = (msg, isErr = false) => {
    statusMessage = String(msg || '');
    statusIsError = Boolean(isErr);
  };

  const getRepoBody = () => {
    const hint = typeof getRepoHint === 'function' ? getRepoHint() : '';
    return hint ? { repoPath: hint } : {};
  };

  async function render() {
    if (disposed || !panelBodyEl) return;
    clearNode(panelBodyEl);

    const wrap = createEl(doc, 'div', {
      style: {
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        padding: '10px',
        fontSize: '12px',
        color: 'inherit',
        height: '100%',
        boxSizing: 'border-box',
        overflowY: 'auto'
      }
    });

    // Tab bar
    const tabBar = createEl(doc, 'div', {
      attrs: { role: 'tablist' },
      style: { display: 'flex', gap: '6px', borderBottom: '1px solid var(--ag-border-card, rgba(161,161,170,0.22))', paddingBottom: '8px' }
    }, [
      createEl(doc, 'button', {
        type: 'button',
        text: t('review.tabDiff'),
        attrs: { role: 'tab', 'aria-selected': activeTab === 'diff' ? 'true' : 'false' },
        style: tabBtnStyle(activeTab === 'diff'),
        on: { click: () => { activeTab = 'diff'; pendingConfirm = null; void render(); } }
      }),
      createEl(doc, 'button', {
        type: 'button',
        text: t('review.tabGitHub'),
        attrs: { role: 'tab', 'aria-selected': activeTab === 'github' ? 'true' : 'false' },
        style: tabBtnStyle(activeTab === 'github'),
        on: { click: () => { activeTab = 'github'; pendingConfirm = null; void render(); } }
      }),
      createEl(doc, 'div', { style: { flex: '1 1 auto' } }),
      createEl(doc, 'button', {
        type: 'button',
        text: t('common.refresh'),
        style: smallBtnStyle(),
        on: { click: () => { setNotice(''); void render(); } }
      })
    ]);
    wrap.appendChild(tabBar);

    if (statusMessage) {
      wrap.appendChild(createEl(doc, 'div', {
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

    if (pendingConfirm) {
      wrap.appendChild(createEl(doc, 'div', {
        style: {
          padding: '8px',
          borderRadius: '6px',
          background: 'rgba(245,158,11,0.14)',
          border: '1px solid rgba(245,158,11,0.45)',
          display: 'flex',
          flexDirection: 'column',
          gap: '6px'
        }
      }, [
        createEl(doc, 'div', { text: t('review.confirmAction', { action: pendingConfirm.label }), style: { fontWeight: '600' } }),
        createEl(doc, 'div', { style: { display: 'flex', gap: '6px' } }, [
          createEl(doc, 'button', {
            type: 'button',
            text: t('review.confirmBtn'),
            style: smallBtnStyle('accent'),
            on: {
              click: async () => {
                const fn = pendingConfirm.onConfirm;
                pendingConfirm = null;
                await fn();
              }
            }
          }),
          createEl(doc, 'button', {
            type: 'button',
            text: t('review.cancelBtn'),
            style: smallBtnStyle(),
            on: { click: () => { pendingConfirm = null; void render(); } }
          })
        ])
      ]));
    }

    const content = createEl(doc, 'div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } });
    wrap.appendChild(content);
    panelBodyEl.appendChild(wrap);

    if (activeTab === 'diff') {
      await renderDiffTab(content);
    } else {
      await renderGitHubTab(content);
    }
  }

  async function renderDiffTab(container) {
    const repoBase = getRepoBody();
    const [changesRes, recRes] = await Promise.all([
      ctx.bridge.post('/git/changes', { ...repoBase, scope: 'unstaged' }).catch((e) => ({ ok: false, message: e.message })),
      ctx.bridge.post('/git/recovery/list', repoBase).catch(() => ({ ok: false, recoveryPoints: [] }))
    ]);

    if (!changesRes?.ok) {
      container.appendChild(renderStatusCard(doc, {
        title: changesRes?.errorCode === 'GIT_NOT_A_REPO' ? t('diff.notGitRepo') : t('error.loadFailed', { message: changesRes?.message || 'GIT_ERROR' }),
        actions: [{ label: t('common.refresh'), onClick: () => void render() }]
      }));
      return;
    }

    const files = Array.isArray(changesRes.files) ? changesRes.files : [];
    const repoRoot = changesRes.repoRoot;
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
        }, [
          createEl(doc, 'span', { text: f.status || 'M', style: { fontWeight: '700', minWidth: '14px' } }),
          createEl(doc, 'span', { text: f.relPath, style: { flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
          createEl(doc, 'button', {
            type: 'button',
            text: t('diff.acceptFile'),
            style: smallBtnStyle('accent'),
            on: {
              click: async (e) => {
                e.stopPropagation();
                const r = await ctx.bridge.post('/git/accept', { repoPath: repoRoot, filePath: f.relPath });
                setNotice(r?.ok ? t('diff.acceptedMsg') : (r?.message || 'Accept failed'), !r?.ok);
                void render();
              }
            }
          }),
          createEl(doc, 'button', {
            type: 'button',
            text: t('diff.rejectFile'),
            style: smallBtnStyle('danger'),
            on: {
              click: async (e) => {
                e.stopPropagation();
                const r = await ctx.bridge.post('/git/reject', { repoPath: repoRoot, filePath: f.relPath, scope: 'unstaged' });
                setNotice(r?.ok ? t('diff.revertedMsg') : (r?.message || 'Revert failed'), !r?.ok);
                void render();
              }
            }
          })
        ]));
      }
      container.appendChild(fileListEl);

      // Selected file diff with hunk buttons
      const diffRes = await ctx.bridge.post('/git/diff', {
        repoPath: repoRoot,
        filePath: selectedFile,
        scope: 'unstaged',
        contextLines: 3
      }).catch((e) => ({ ok: false, message: e.message }));

      const fileDiff = diffRes?.ok ? diffRes.files?.[0] : null;
      if (fileDiff && Array.isArray(fileDiff.hunks) && fileDiff.hunks.length > 0) {
        for (let idx = 0; idx < fileDiff.hunks.length; idx++) {
          const hunk = fileDiff.hunks[idx];
          const hunkBox = createEl(doc, 'div', {
            style: { border: '1px solid rgba(128,128,128,0.25)', borderRadius: '6px', overflow: 'hidden' }
          });
          hunkBox.appendChild(createEl(doc, 'div', {
            style: {
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '4px 6px',
              background: 'rgba(128,128,128,0.12)',
              fontFamily: 'monospace',
              fontSize: '11px'
            }
          }, [
            createEl(doc, 'span', { text: hunk.header, style: { flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
            createEl(doc, 'button', {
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
                  void render();
                }
              }
            }),
            createEl(doc, 'button', {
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
                    scope: 'unstaged'
                  });
                  setNotice(r?.ok ? t('diff.revertedMsg') : (r?.message || 'Revert failed'), !r?.ok);
                  void render();
                }
              }
            })
          ]));
          const linesEl = createEl(doc, 'div', { style: { fontFamily: 'monospace', fontSize: '11px', overflowX: 'auto' } });
          for (const ln of (hunk.lines || [])) {
            linesEl.appendChild(createUnifiedLineEl(doc, ln));
          }
          hunkBox.appendChild(linesEl);
          container.appendChild(hunkBox);
        }
      }
    }

    // Recovery points section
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
                setNotice(r?.ok ? t('diff.restoredMsg') : (r?.message || 'Restore failed'), !r?.ok);
                void render();
              }
            }
          })
        ]));
      }
    }
    container.appendChild(recWrap);
  }

  async function renderGitHubTab(container) {
    const repoBase = getRepoBody();
    const repoRes = await ctx.bridge.post('/github/repo', repoBase).catch((e) => ({ ok: false, message: e.message }));
    if (!repoRes?.ok) {
      container.appendChild(renderStatusCard(doc, {
        title: repoRes?.errorCode === 'GH_AUTH_REQUIRED' ? t('review.ghAuthRequired') : t('error.loadFailed', { message: repoRes?.message || 'GITHUB_ERROR' }),
        desc: repoRes?.message || '',
        actions: [{ label: t('common.refresh'), onClick: () => void render() }]
      }));
      return;
    }

    container.appendChild(createEl(doc, 'div', {
      style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }
    }, [
      createEl(doc, 'span', { text: repoRes.repo?.nameWithOwner || '', style: { fontWeight: '600', flex: '1 1 auto' } }),
      createEl(doc, 'button', {
        type: 'button',
        text: t('review.pulls'),
        style: tabBtnStyle(ghSubTab === 'pulls'),
        on: { click: () => { ghSubTab = 'pulls'; selectedIssueNumber = null; void render(); } }
      }),
      createEl(doc, 'button', {
        type: 'button',
        text: t('review.issues'),
        style: tabBtnStyle(ghSubTab === 'issues'),
        on: { click: () => { ghSubTab = 'issues'; selectedPrNumber = null; void render(); } }
      })
    ]));

    if (ghSubTab === 'pulls') {
      const pullsRes = await ctx.bridge.post('/github/pulls', { ...repoBase, state: 'open', limit: 15 });
      const pulls = Array.isArray(pullsRes?.pulls) ? pullsRes.pulls : [];
      for (const pr of pulls) {
        container.appendChild(createEl(doc, 'div', {
          style: {
            padding: '6px',
            borderRadius: '6px',
            background: 'rgba(128,128,128,0.08)',
            display: 'flex',
            flexDirection: 'column',
            gap: '4px',
            cursor: 'pointer'
          },
          on: { click: () => { selectedPrNumber = selectedPrNumber === pr.number ? null : pr.number; void render(); } }
        }, [
          createEl(doc, 'div', { text: `#${pr.number} ${pr.title}`, style: { fontWeight: '600' } }),
          createEl(doc, 'div', { text: `${pr.headRefName || ''} → ${pr.baseRefName || ''} · ${pr.author?.login || ''}`, style: { opacity: '0.7', fontSize: '11px' } })
        ]));

        if (selectedPrNumber === pr.number) {
          const [detailRes, prDiffRes] = await Promise.all([
            ctx.bridge.post('/github/pull', { ...repoBase, number: pr.number }),
            ctx.bridge.post('/github/pull/diff', { ...repoBase, number: pr.number })
          ]);
          const detailBox = createEl(doc, 'div', {
            style: { padding: '8px', borderRadius: '6px', border: '1px solid rgba(128,128,128,0.25)', display: 'flex', flexDirection: 'column', gap: '6px' }
          });
          if (detailRes?.ok && detailRes.pull) {
            detailBox.appendChild(createEl(doc, 'div', { text: detailRes.pull.body || t('review.noDescription'), style: { whiteSpace: 'pre-wrap', maxHeight: '120px', overflowY: 'auto' } }));
          }
          if (prDiffRes?.ok && Array.isArray(prDiffRes.files)) {
            detailBox.appendChild(createEl(doc, 'div', { text: t('review.changedFilesCount', { count: prDiffRes.files.length }), style: { fontWeight: '600' } }));
          }
          const commentInput = createEl(doc, 'textarea', {
            placeholder: t('review.commentPlaceholder'),
            style: { width: '100%', minHeight: '52px', boxSizing: 'border-box', borderRadius: '4px', padding: '4px', fontSize: '11px' }
          });
          detailBox.appendChild(commentInput);
          detailBox.appendChild(createEl(doc, 'div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, [
            createEl(doc, 'button', {
              type: 'button',
              text: t('review.submitComment'),
              style: smallBtnStyle(),
              on: {
                click: () => {
                  const body = String(commentInput.value || '').trim();
                  if (!body) return;
                  pendingConfirm = {
                    label: `PR #${pr.number} Comment`,
                    onConfirm: async () => {
                      const r = await ctx.bridge.post('/github/pull/comment', { ...repoBase, number: pr.number, body });
                      setNotice(r?.ok ? t('review.commentSuccess', { number: pr.number }) : (r?.message || t('review.actionFailed')), !r?.ok);
                      void render();
                    }
                  };
                  void render();
                }
              }
            }),
            createEl(doc, 'button', {
              type: 'button',
              text: t('review.approvePr'),
              style: smallBtnStyle('accent'),
              on: {
                click: () => {
                  const body = String(commentInput.value || '').trim();
                  pendingConfirm = {
                    label: `Approve PR #${pr.number}`,
                    onConfirm: async () => {
                      const r = await ctx.bridge.post('/github/pull/review', { ...repoBase, number: pr.number, event: 'approve', body });
                      setNotice(r?.ok ? t('review.approveSuccess', { number: pr.number }) : (r?.message || t('review.actionFailed')), !r?.ok);
                      void render();
                    }
                  };
                  void render();
                }
              }
            }),
            createEl(doc, 'button', {
              type: 'button',
              text: t('review.requestChanges'),
              style: smallBtnStyle('danger'),
              on: {
                click: () => {
                  const body = String(commentInput.value || '').trim();
                  pendingConfirm = {
                    label: `Request Changes on PR #${pr.number}`,
                    onConfirm: async () => {
                      const r = await ctx.bridge.post('/github/pull/review', { ...repoBase, number: pr.number, event: 'request_changes', body: body || 'Requested changes' });
                      setNotice(r?.ok ? t('review.requestChangesSuccess', { number: pr.number }) : (r?.message || t('review.actionFailed')), !r?.ok);
                      void render();
                    }
                  };
                  void render();
                }
              }
            })
          ]));
          container.appendChild(detailBox);
        }
      }
    } else {
      const issuesRes = await ctx.bridge.post('/github/issues', { ...repoBase, state: 'open', limit: 15 });
      const issues = Array.isArray(issuesRes?.issues) ? issuesRes.issues : [];
      for (const issue of issues) {
        container.appendChild(createEl(doc, 'div', {
          style: {
            padding: '6px',
            borderRadius: '6px',
            background: 'rgba(128,128,128,0.08)',
            display: 'flex',
            flexDirection: 'column',
            gap: '4px',
            cursor: 'pointer'
          },
          on: { click: () => { selectedIssueNumber = selectedIssueNumber === issue.number ? null : issue.number; void render(); } }
        }, [
          createEl(doc, 'div', { text: `#${issue.number} ${issue.title}`, style: { fontWeight: '600' } }),
          createEl(doc, 'div', { text: `${issue.state} · ${issue.author?.login || ''}`, style: { opacity: '0.7', fontSize: '11px' } })
        ]));

        if (selectedIssueNumber === issue.number) {
          const detailRes = await ctx.bridge.post('/github/issue', { ...repoBase, number: issue.number });
          const detailBox = createEl(doc, 'div', {
            style: { padding: '8px', borderRadius: '6px', border: '1px solid rgba(128,128,128,0.25)', display: 'flex', flexDirection: 'column', gap: '6px' }
          });
          if (detailRes?.ok && detailRes.issue) {
            detailBox.appendChild(createEl(doc, 'div', { text: detailRes.issue.body || t('review.noDescription'), style: { whiteSpace: 'pre-wrap', maxHeight: '120px', overflowY: 'auto' } }));
          }
          const commentInput = createEl(doc, 'textarea', {
            placeholder: t('review.commentPlaceholder'),
            style: { width: '100%', minHeight: '52px', boxSizing: 'border-box', borderRadius: '4px', padding: '4px', fontSize: '11px' }
          });
          detailBox.appendChild(commentInput);
          detailBox.appendChild(createEl(doc, 'button', {
            type: 'button',
            text: t('review.submitComment'),
            style: smallBtnStyle('accent'),
            on: {
              click: () => {
                const body = String(commentInput.value || '').trim();
                if (!body) return;
                pendingConfirm = {
                  label: `Issue #${issue.number} Comment`,
                  onConfirm: async () => {
                    const r = await ctx.bridge.post('/github/issue/comment', { ...repoBase, number: issue.number, body });
                    setNotice(r?.ok ? t('review.commentSuccess', { number: issue.number }) : (r?.message || t('review.actionFailed')), !r?.ok);
                    void render();
                  }
                };
                void render();
              }
            }
          }));
          container.appendChild(detailBox);
        }
      }
    }
  }

  void render();
  return () => {
    disposed = true;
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
