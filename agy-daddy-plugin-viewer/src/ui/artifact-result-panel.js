'use strict';

const { createEl, clearNode, createShadowHost, formatBytes } = require('./dom-helpers');
const { renderSafeMarkdown } = require('./safe-markdown');
const { ARTIFACT_RESULT_STYLES } = require('../styles');

function formatDurationLabel(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 1000) return `${Math.round(n)}ms`;
  if (n < 60_000) return `${(n / 1000).toFixed(1)}s`;
  const mins = Math.floor(n / 60_000);
  const secs = Math.round((n % 60_000) / 1000);
  return `${mins}m ${secs}s`;
}

function formatAgentBadgeLabel(adapterId, t) {
  const raw = String(adapterId || '').trim().toLowerCase();
  if (!raw) return t('artifact.agentGeneric');
  if (raw === 'pi' || raw.includes('pi-agent')) return 'pi';
  if (raw === 'claude' || raw.includes('claude')) return 'claude';
  if (raw === 'codex' || raw.includes('codex')) return 'codex';
  return String(adapterId).trim().slice(0, 24);
}

function buildCompactBriefSummary(envelope) {
  if (!envelope || typeof envelope !== 'object') return '';
  const title = String(envelope.title || '').trim() || 'Artifact Result';
  const agent = String(envelope.adapterId || 'agent').trim();
  const status = String(envelope.status || 'completed').trim();
  const oneLineSummary = String(envelope.summary || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 280);
  const files = Array.isArray(envelope.changedFiles) ? envelope.changedFiles : [];
  const lines = [`[${agent} · ${status}] ${title}`];
  if (oneLineSummary) lines.push(oneLineSummary);
  if (files.length > 0) {
    const preview = files.slice(0, 5).map((f) => (typeof f === 'string' ? f : (f.relPath || f.path || ''))).filter(Boolean).join(', ');
    const more = files.length > 5 ? ` (+${files.length - 5})` : '';
    lines.push(`Changed (${files.length}): ${preview}${more}${envelope.diffStat ? ` [${envelope.diffStat}]` : ''}`);
  }
  if (envelope.worktreePath) {
    lines.push(`Worktree: ${envelope.worktreePath}${envelope.branch ? ` (${envelope.branch})` : ''}`);
  }
  return lines.join('\n');
}

async function copyTextToClipboard(doc, text) {
  const value = String(text || '');
  if (!value) return false;
  try {
    if (globalThis.navigator?.clipboard?.writeText) {
      await globalThis.navigator.clipboard.writeText(value);
      return true;
    }
  } catch {}
  try {
    if (doc?.createElement && doc?.body?.appendChild && typeof doc.execCommand === 'function') {
      const ta = doc.createElement('textarea');
      ta.value = value;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      doc.body.appendChild(ta);
      ta.select?.();
      const ok = Boolean(doc.execCommand('copy'));
      ta.remove?.();
      return ok;
    }
  } catch {}
  return false;
}

function createArtifactResultController({ ctx, doc, t, onOpenFileDiff }) {
  let disposed = false;
  let viewMode = 'detail'; // 'detail' | 'history'
  let currentEnvelope = null;
  let historyItems = [];
  let notice = null; // { text, tone: 'info' | 'success' | 'error' }
  let pendingRestore = false;
  let panelBodyRef = null;
  let shadowHostEl = null;
  let shadowRootRef = null;
  let renderSeq = 0;

  function hasComposerInsertService() {
    if (!ctx?.services) return false;
    const svc = typeof ctx.services.get === 'function' ? ctx.services.get('composer') : null;
    if (svc && typeof svc.insertReferenceText === 'function') return true;
    return false;
  }

  async function refreshHistory() {
    if (!ctx?.bridge?.post) return historyItems;
    try {
      const res = await ctx.bridge.post('/artifact-results/list', {});
      if (res?.ok && Array.isArray(res.items)) {
        historyItems = res.items;
      }
    } catch {}
    return historyItems;
  }

  async function handleInsertOrCopy() {
    if (!currentEnvelope) return;
    const brief = buildCompactBriefSummary(currentEnvelope);
    if (!brief) return;

    let inserted = false;
    const svc = ctx?.services?.get?.('composer');
    if (svc && typeof svc.insertReferenceText === 'function') {
      try {
        const res = await svc.insertReferenceText(brief);
        inserted = res !== false && res?.ok !== false;
      } catch {
        inserted = false;
      }
    } else if (typeof ctx?.services?.call === 'function' && hasComposerInsertService()) {
      try {
        const res = await ctx.services.call('composer', 'insertReferenceText', [brief]);
        inserted = res !== false && res?.ok !== false;
      } catch {
        inserted = false;
      }
    }

    if (inserted) {
      notice = { text: t('artifact.insertedNotice'), tone: 'success' };
    } else {
      await copyTextToClipboard(doc, brief);
      notice = {
        text: svc ? t('artifact.copiedNotice') : t('artifact.copyFallbackNotice'),
        tone: 'success'
      };
    }
    render();
  }

  async function executeRecoveryRestore() {
    if (!currentEnvelope?.recoveryPointId) return;
    pendingRestore = false;
    try {
      const res = await ctx.bridge.post('/git/recovery/restore', {
        repoPath: currentEnvelope.worktreePath || '',
        recoveryId: currentEnvelope.recoveryPointId,
        sessionId: currentEnvelope.sessionId || ''
      });
      if (res?.ok && res.restored) {
        notice = {
          text: t('artifact.restoreSuccess', { id: currentEnvelope.recoveryPointId }),
          tone: 'success'
        };
      } else {
        notice = {
          text: t('artifact.restoreUnavailable', { message: res?.message || res?.errorCode || 'RESTORE_FAILED' }),
          tone: 'error'
        };
      }
    } catch (err) {
      notice = {
        text: t('artifact.restoreUnavailable', { message: err?.message || 'RESTORE_FAILED' }),
        tone: 'error'
      };
    }
    render();
  }

  function ensureShadowContainer(panelBodyEl) {
    if (!panelBodyEl) return null;
    if (panelBodyRef !== panelBodyEl || !shadowHostEl || shadowHostEl.parentElement !== panelBodyEl) {
      panelBodyRef = panelBodyEl;
      clearNode(panelBodyEl);
      const created = createShadowHost(doc, 'agy-viewer-artifact-result-host', ARTIFACT_RESULT_STYLES);
      shadowHostEl = created.hostEl;
      created.rootEl.className = 'agy-ar-root';
      created.rootEl.setAttribute('class', 'agy-ar-root');
      shadowRootRef = created.rootEl;
      panelBodyEl.appendChild(shadowHostEl);
    }
    return shadowRootRef;
  }

  function renderDetailView(scrollEl) {
    if (!currentEnvelope) {
      scrollEl.appendChild(createEl(doc, 'div', {
        className: 'agy-ar-notice',
        text: t('artifact.noResultSelected')
      }));
      return;
    }

    const env = currentEnvelope;
    const titleText = env.title || t('artifact.untitled');
    const statusKey = ['completed', 'partial', 'blocked', 'error'].includes(env.status) ? env.status : 'completed';
    const durationText = formatDurationLabel(env.durationMs);
    const branchPart = env.branch ? `(${env.branch})` : '';
    const pathDisplay = [env.worktreePath, branchPart].filter(Boolean).join(' ');

    const metaCard = createEl(doc, 'section', {
      className: 'agy-ar-meta-card',
      attrs: { 'aria-label': titleText }
    }, [
      createEl(doc, 'div', { className: 'agy-ar-title-row' }, [
        createEl(doc, 'h2', { className: 'agy-ar-title', text: titleText }),
        env.recoveryPointId ? createEl(doc, 'button', {
          type: 'button',
          className: 'agy-ar-btn',
          attrs: { 'data-testid': 'artifact-restore-btn' },
          text: t('artifact.restoreRecovery'),
          on: {
            click: () => {
              pendingRestore = true;
              render();
            }
          }
        }) : null
      ]),
      createEl(doc, 'div', { className: 'agy-ar-badges' }, [
        createEl(doc, 'span', {
          className: 'agy-ar-badge',
          attrs: { 'data-tone': 'accent', 'data-testid': 'artifact-agent-badge' },
          text: formatAgentBadgeLabel(env.adapterId, t)
        }),
        createEl(doc, 'span', {
          className: 'agy-ar-badge',
          attrs: { 'data-status': statusKey, 'data-testid': 'artifact-status-badge' },
          text: t(`artifact.status.${statusKey}`)
        }),
        durationText ? createEl(doc, 'span', { className: 'agy-ar-badge', text: durationText }) : null,
        env.diffStat ? createEl(doc, 'span', { className: 'agy-ar-badge', text: env.diffStat }) : null
      ]),
      pathDisplay ? createEl(doc, 'div', { className: 'agy-ar-path-row' }, [
        createEl(doc, 'span', {
          className: 'agy-ar-path-text',
          text: pathDisplay,
          title: env.worktreePath || pathDisplay
        })
      ]) : null
    ]);
    scrollEl.appendChild(metaCard);

    if (pendingRestore && env.recoveryPointId) {
      scrollEl.appendChild(createEl(doc, 'div', {
        className: 'agy-ar-confirm',
        attrs: { role: 'alertdialog' }
      }, [
        createEl(doc, 'div', { text: t('artifact.confirmRestore', { id: env.recoveryPointId }) }),
        createEl(doc, 'div', { style: { display: 'flex', gap: '6px' } }, [
          createEl(doc, 'button', {
            type: 'button',
            className: 'agy-ar-btn',
            attrs: { 'data-primary': 'true', 'data-testid': 'artifact-restore-confirm-btn' },
            text: t('review.confirmBtn'),
            on: { click: () => void executeRecoveryRestore() }
          }),
          createEl(doc, 'button', {
            type: 'button',
            className: 'agy-ar-btn',
            text: t('review.cancelBtn'),
            on: {
              click: () => {
                pendingRestore = false;
                render();
              }
            }
          })
        ])
      ]));
    }

    // Summary (Safe Markdown)
    const summarySection = createEl(doc, 'section', { className: 'agy-ar-section' }, [
      createEl(doc, 'h3', { className: 'agy-ar-section-title', text: t('artifact.sectionSummary') })
    ]);
    const mdBody = createEl(doc, 'div', {
      className: 'agy-ar-md-body',
      attrs: { 'data-testid': 'artifact-markdown-body' }
    });
    if (env.summary && String(env.summary).trim()) {
      renderSafeMarkdown(doc, env.summary, mdBody);
    } else {
      mdBody.appendChild(createEl(doc, 'p', { className: 'agy-ar-md-p', text: t('artifact.emptySummary') }));
    }
    summarySection.appendChild(mdBody);
    scrollEl.appendChild(summarySection);

    // Verification
    if (Array.isArray(env.verification) && env.verification.length > 0) {
      const listCard = createEl(doc, 'div', { className: 'agy-ar-list-card' });
      for (const v of env.verification) {
        const label = typeof v === 'string' ? v : v.label;
        const vStatus = typeof v === 'object' && v.status ? `[${v.status}] ` : '';
        const detail = typeof v === 'object' && v.detail ? ` — ${v.detail}` : '';
        listCard.appendChild(createEl(doc, 'div', {
          className: 'agy-ar-list-row',
          text: `${vStatus}${label}${detail}`
        }));
      }
      scrollEl.appendChild(createEl(doc, 'section', { className: 'agy-ar-section' }, [
        createEl(doc, 'h3', { className: 'agy-ar-section-title', text: t('artifact.sectionVerification') }),
        listCard
      ]));
    }

    // Remaining Risks
    if (Array.isArray(env.remainingRisks) && env.remainingRisks.length > 0) {
      const listCard = createEl(doc, 'div', { className: 'agy-ar-list-card' });
      for (const risk of env.remainingRisks) {
        listCard.appendChild(createEl(doc, 'div', { className: 'agy-ar-list-row', text: String(risk) }));
      }
      scrollEl.appendChild(createEl(doc, 'section', { className: 'agy-ar-section' }, [
        createEl(doc, 'h3', { className: 'agy-ar-section-title', text: t('artifact.sectionRisks') }),
        listCard
      ]));
    }

    // Follow-up Suggestions
    if (Array.isArray(env.followUpSuggestions) && env.followUpSuggestions.length > 0) {
      const listCard = createEl(doc, 'div', { className: 'agy-ar-list-card' });
      for (const sug of env.followUpSuggestions) {
        listCard.appendChild(createEl(doc, 'div', { className: 'agy-ar-list-row', text: String(sug) }));
      }
      scrollEl.appendChild(createEl(doc, 'section', { className: 'agy-ar-section' }, [
        createEl(doc, 'h3', { className: 'agy-ar-section-title', text: t('artifact.sectionSuggestions') }),
        listCard
      ]));
    }

    // Artifacts
    if (Array.isArray(env.artifacts) && env.artifacts.length > 0) {
      const listCard = createEl(doc, 'div', { className: 'agy-ar-list-card' });
      for (const art of env.artifacts) {
        const name = typeof art === 'string' ? art : (art.name || art.path || 'artifact');
        const metaParts = [];
        if (typeof art === 'object') {
          if (art.kind) metaParts.push(art.kind);
          if (Number.isFinite(art.size)) metaParts.push(formatBytes(art.size));
          if (art.path && art.path !== name) metaParts.push(art.path);
        }
        listCard.appendChild(createEl(doc, 'div', {
          className: 'agy-ar-list-row',
          text: metaParts.length > 0 ? `${name} (${metaParts.join(' · ')})` : name
        }));
      }
      scrollEl.appendChild(createEl(doc, 'section', { className: 'agy-ar-section' }, [
        createEl(doc, 'h3', { className: 'agy-ar-section-title', text: t('artifact.sectionArtifacts') }),
        listCard
      ]));
    }

    // Changed Files
    if (Array.isArray(env.changedFiles) && env.changedFiles.length > 0) {
      const filesCard = createEl(doc, 'div', { className: 'agy-ar-list-card' });
      for (const f of env.changedFiles) {
        const filePath = typeof f === 'string' ? f : (f.relPath || f.path || '');
        const fullPath = typeof f === 'string' ? f : (f.path || f.relPath || '');
        const status = typeof f === 'object' && f.status ? f.status : 'M';
        const stats = typeof f === 'object' && (f.additions !== null || f.deletions !== null)
          ? `+${f.additions || 0} -${f.deletions || 0}`
          : '';
        filesCard.appendChild(createEl(doc, 'button', {
          type: 'button',
          className: 'agy-ar-file-btn',
          title: t('artifact.openDiffTooltip'),
          attrs: { 'data-testid': 'artifact-changed-file-btn', 'data-file': filePath },
          on: {
            click: () => {
              onOpenFileDiff?.({
                rootHint: env.worktreePath || '',
                filePath: fullPath,
                relPath: filePath
              });
            }
          }
        }, [
          createEl(doc, 'span', { className: 'agy-ar-badge', text: status }),
          createEl(doc, 'span', { className: 'agy-ar-file-path', text: filePath }),
          stats ? createEl(doc, 'span', { className: 'agy-ar-badge', text: stats }) : null
        ]));
      }
      scrollEl.appendChild(createEl(doc, 'section', { className: 'agy-ar-section' }, [
        createEl(doc, 'h3', { className: 'agy-ar-section-title', text: t('artifact.sectionChanges') }),
        filesCard
      ]));
    }
  }

  function renderHistoryView(scrollEl) {
    if (!Array.isArray(historyItems) || historyItems.length === 0) {
      scrollEl.appendChild(createEl(doc, 'div', {
        className: 'agy-ar-notice',
        text: t('artifact.emptyHistory')
      }));
      return;
    }
    for (const item of historyItems) {
      const selected = Boolean(currentEnvelope && currentEnvelope.id === item.id);
      const statusKey = ['completed', 'partial', 'blocked', 'error'].includes(item.status) ? item.status : 'completed';
      scrollEl.appendChild(createEl(doc, 'button', {
        type: 'button',
        className: 'agy-ar-history-item',
        attrs: { 'data-selected': selected ? 'true' : 'false', 'data-testid': 'artifact-history-item' },
        on: {
          click: () => {
            void openResult(item.id, { openSidebar: false });
          }
        }
      }, [
        createEl(doc, 'div', { style: { display: 'flex', alignItems: 'center', gap: '6px', width: '100%' } }, [
          createEl(doc, 'span', {
            className: 'agy-ar-badge',
            attrs: { 'data-tone': 'accent' },
            text: formatAgentBadgeLabel(item.adapterId, t)
          }),
          createEl(doc, 'span', {
            className: 'agy-ar-badge',
            attrs: { 'data-status': statusKey },
            text: t(`artifact.status.${statusKey}`)
          }),
          createEl(doc, 'span', {
            style: { flex: '1 1 auto', minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: '600' },
            text: item.title || t('artifact.untitled')
          })
        ]),
        item.summaryPreview ? createEl(doc, 'div', {
          style: { fontSize: '11px', opacity: '0.82', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', width: '100%' },
          text: item.summaryPreview
        }) : null
      ]));
    }
  }

  function render() {
    if (disposed || !panelBodyRef) return;
    const root = ensureShadowContainer(panelBodyRef);
    if (!root) return;
    clearNode(root);

    const topBar = createEl(doc, 'div', { className: 'agy-ar-topbar', attrs: { role: 'tablist' } }, [
      createEl(doc, 'button', {
        type: 'button',
        className: 'agy-ar-tab',
        text: t('artifact.tabDetail'),
        attrs: { role: 'tab', 'aria-selected': viewMode === 'detail' ? 'true' : 'false', 'data-testid': 'artifact-tab-detail' },
        on: {
          click: () => {
            viewMode = 'detail';
            render();
          }
        }
      }),
      createEl(doc, 'button', {
        type: 'button',
        className: 'agy-ar-tab',
        text: t('artifact.tabHistory', { count: historyItems.length }),
        attrs: { role: 'tab', 'aria-selected': viewMode === 'history' ? 'true' : 'false', 'data-testid': 'artifact-tab-history' },
        on: {
          click: () => {
            viewMode = 'history';
            void refreshHistory().then(() => render());
          }
        }
      }),
      createEl(doc, 'div', { className: 'agy-ar-spacer' }),
      createEl(doc, 'button', {
        type: 'button',
        className: 'agy-ar-btn',
        text: t('common.refresh'),
        on: {
          click: () => {
            notice = null;
            void refreshHistory().then(() => render());
          }
        }
      })
    ]);
    root.appendChild(topBar);

    const scrollEl = createEl(doc, 'div', { className: 'agy-ar-scroll' });
    if (notice) {
      scrollEl.appendChild(createEl(doc, 'div', {
        className: 'agy-ar-notice',
        text: notice.text,
        attrs: { role: notice.tone === 'error' ? 'alert' : 'status', 'data-tone': notice.tone || 'info' }
      }));
    }

    if (viewMode === 'history') {
      renderHistoryView(scrollEl);
    } else {
      renderDetailView(scrollEl);
    }
    root.appendChild(scrollEl);

    if (viewMode === 'detail' && currentEnvelope) {
      const canInsert = hasComposerInsertService();
      const footer = createEl(doc, 'div', { className: 'agy-ar-footer' }, [
        createEl(doc, 'button', {
          type: 'button',
          className: 'agy-ar-btn',
          attrs: { 'data-primary': 'true', 'data-testid': 'artifact-insert-brief-btn' },
          text: canInsert ? t('artifact.insertSummary') : t('artifact.copySummary'),
          on: { click: () => void handleInsertOrCopy() }
        })
      ]);
      root.appendChild(footer);
    }
  }

  async function mountPanel(panelBodyEl) {
    const seq = ++renderSeq;
    ensureShadowContainer(panelBodyEl);
    await refreshHistory();
    if (disposed || seq !== renderSeq) return;
    if (!currentEnvelope && historyItems.length > 0 && ctx?.bridge?.post) {
      try {
        const res = await ctx.bridge.post('/artifact-results/get', { id: historyItems[0].id });
        if (res?.ok && res.entry) currentEnvelope = res.entry;
      } catch {}
    }
    if (disposed) return;
    render();
    return () => {
      if (panelBodyRef === panelBodyEl) {
        panelBodyRef = null;
        shadowHostEl = null;
        shadowRootRef = null;
      }
    };
  }

  async function openResult(envelopeOrId, opts = {}) {
    if (disposed) return { ok: false, errorCode: 'DISPOSED' };
    notice = null;
    pendingRestore = false;

    if (typeof envelopeOrId === 'string') {
      const id = envelopeOrId.trim();
      if (!id) return { ok: false, errorCode: 'INVALID_ARGUMENT' };
      const res = await ctx.bridge.post('/artifact-results/get', { id });
      if (!res?.ok || !res.entry) {
        return { ok: false, errorCode: res?.errorCode || 'NOT_FOUND', message: res?.message || 'Not found' };
      }
      currentEnvelope = res.entry;
    } else if (envelopeOrId && typeof envelopeOrId === 'object') {
      if (opts.persist !== false && ctx?.bridge?.post) {
        const saveRes = await ctx.bridge.post('/artifact-results/save', { envelope: envelopeOrId });
        if (!saveRes?.ok || !saveRes.entry) {
          return { ok: false, errorCode: saveRes?.errorCode || 'SAVE_FAILED', message: saveRes?.message || 'Save failed' };
        }
        currentEnvelope = saveRes.entry;
      } else {
        currentEnvelope = envelopeOrId;
      }
    } else {
      return { ok: false, errorCode: 'INVALID_ARGUMENT' };
    }

    viewMode = 'detail';
    await refreshHistory();
    if (opts.openSidebar !== false && ctx?.rightSidebar?.toggleEntry) {
      await ctx.rightSidebar.toggleEntry('artifact-results', true);
    }
    render();
    return {
      ok: true,
      id: currentEnvelope.id,
      open: true
    };
  }

  async function listResults(filters = {}) {
    if (!ctx?.bridge?.post) return { ok: true, total: 0, items: [] };
    return await ctx.bridge.post('/artifact-results/list', filters || {});
  }

  async function closePanel() {
    if (ctx?.rightSidebar?.toggleEntry) {
      await ctx.rightSidebar.toggleEntry('artifact-results', false);
    }
    return { ok: true, open: false };
  }

  function onArchivedEvent() {
    if (disposed) return;
    void refreshHistory().then(() => {
      if (panelBodyRef) render();
    });
  }

  function dispose() {
    disposed = true;
    panelBodyRef = null;
    shadowHostEl = null;
    shadowRootRef = null;
  }

  return {
    mountPanel,
    openResult,
    listResults,
    closePanel,
    onArchivedEvent,
    getCurrentEnvelope: () => currentEnvelope,
    getShadowRoot: () => shadowRootRef,
    dispose
  };
}

module.exports = {
  buildCompactBriefSummary,
  createArtifactResultController
};
