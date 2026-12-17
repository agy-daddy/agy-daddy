// @ts-check
'use strict';

const os = require('os');
const path = require('path');
const { readFileSafe, writeFileSafe, writeBinaryFileSafe, expandHomePath } = require('./file-service');
const {
  LONG_IMAGE_WIDTH,
  MAX_SLICE_HEIGHT_PX,
  normalizeExportFormat,
  normalizeExportFormats,
  getDefaultBrainDir,
  listBrainSessions,
  pickLatestCascadeId,
  buildExportFilename,
  normalizeDomMessagesToSteps,
  extractConversationTurns,
  exportConversationMarkdown,
  exportConversationHtml,
  sliceStepsForLongImage,
  exportConversationLongImageHtml,
  buildSliceFilePath,
  renderHtmlToPngBuffer,
  renderHtmlToPdfBuffer,
  openSaveFileDialog,
  openDirectoryDialog
} = require('./conversation-export');
const {
  listSessions: listSessionsBatch,
  batchArchiveSessions,
  batchDeleteSessions
} = require('./session-batch');

const DEFAULT_SETTINGS = Object.freeze({
  showFloatDock: true,
  keepThinkingExpanded: false,
  enableInlineFileEditor: true,
  enableCmdClickLinks: true,
  enableCmdHoldConvBadges: true,
  enableCmdNumberSwitch: true,
  enableConversationCycleShortcuts: true,
  enableInlineEditorSaveShortcut: true,
  enableBatchShiftRangeSelect: true,
  enableSearchShiftEnterPrev: true,
  enableCodeBlockSticky: true,
  enableCodeBlockFold: true,
  codeFoldMinLines: 48,
  showOutlineRail: true,
  enableTurnShortcuts: true,
  searchRegexMode: false,
  searchCaseSensitive: false,
  exportSaveBehavior: 'dialog',
  exportSaveDir: '',
  exportFormats: ['md']
});

let disposers = [];

function resolveStepIndexForTurn(steps = [], turnIndex) {
  if (!Number.isInteger(turnIndex) || turnIndex < 1) {
    return { ok: false, errorCode: 'INVALID_TURN_INDEX', error: `无效的轮次序号: ${turnIndex}` };
  }
  const userInputIndices = [];
  for (let i = 0; i < (Array.isArray(steps) ? steps.length : 0); i++) {
    if (steps[i]?.type === 'CORTEX_STEP_TYPE_USER_INPUT') {
      userInputIndices.push(i);
    }
  }
  if (userInputIndices.length === 0 || turnIndex > userInputIndices.length) {
    return { ok: false, errorCode: 'INVALID_TURN_INDEX', error: `轮次 #${turnIndex} 超出范围（共 ${userInputIndices.length} 轮）` };
  }
  if (turnIndex === userInputIndices.length) {
    return { ok: false, errorCode: 'NOTHING_TO_REVERT', error: '已是最后一轮，无需回滚' };
  }
  const stepIndex = userInputIndices[turnIndex] - 1;
  if (stepIndex < 0) {
    return { ok: false, errorCode: 'INVALID_TURN_INDEX', error: `无法计算轮次 #${turnIndex} 的回滚步骤索引` };
  }
  return { ok: true, stepIndex };
}

function matchMessages(messages = [], query = '', options = {}) {
  const q = String(query || '').trim();
  if (!q) return { ok: true, matches: [], total: 0 };
  let matcher = null;
  if (options.regexMode) {
    try {
      matcher = new RegExp(q, options.caseSensitive ? '' : 'i');
    } catch (err) {
      return { ok: false, error: `INVALID_REGEX: ${err.message}`, matches: [], total: 0 };
    }
  }
  const needle = options.caseSensitive ? q : q.toLowerCase();
  const matches = [];
  for (let i = 0; i < (Array.isArray(messages) ? messages.length : 0); i++) {
    const text = String(messages[i] ?? '');
    const hit = matcher ? matcher.test(text) : (options.caseSensitive ? text.includes(needle) : text.toLowerCase().includes(needle));
    if (hit) matches.push({ index: i, preview: text.slice(0, 120) });
  }
  return { ok: true, matches, total: matches.length };
}

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyHostApi} host */
async function activate(host) {
  /** @param {Record<string, any>} [raw] */
  function normalizeNodeSettings(raw = {}) {
    /** @type {Record<string, any>} */
    const merged = {
      ...DEFAULT_SETTINGS,
      ...(raw && typeof raw === 'object' ? raw : {})
    };
    merged.enableTurnShortcuts = merged.enableTurnShortcuts !== false;
    merged.enableCmdClickLinks = merged.enableCmdClickLinks !== false;
    merged.enableCmdHoldConvBadges = merged.enableCmdHoldConvBadges !== false;
    merged.enableCmdNumberSwitch = merged.enableCmdNumberSwitch !== false;
    merged.enableConversationCycleShortcuts = merged.enableConversationCycleShortcuts !== false;
    merged.enableInlineEditorSaveShortcut = merged.enableInlineEditorSaveShortcut !== false;
    merged.enableBatchShiftRangeSelect = merged.enableBatchShiftRangeSelect !== false;
    merged.enableSearchShiftEnterPrev = merged.enableSearchShiftEnterPrev !== false;
    merged.exportSaveBehavior = merged.exportSaveBehavior === 'direct' ? 'direct' : 'dialog';
    merged.exportSaveDir = typeof merged.exportSaveDir === 'string' ? merged.exportSaveDir.trim() : '';
    merged.exportFormats = normalizeExportFormats(merged.exportFormats);
    return merged;
  }

  function readSettings() {
    return normalizeNodeSettings(host.settings?.get?.() || {});
  }

  function resolveDefaultExportDir(overrideDir, currentSettings) {
    const raw = String(overrideDir || currentSettings?.exportSaveDir || process.env.AGY_DADDY_EXPORT_DIR || '').trim();
    const expanded = raw ? expandHomePath(raw) : '';
    return expanded ? path.resolve(expanded) : path.join(os.homedir(), 'Downloads');
  }

  let settings = readSettings();

  const stopSettings = host.settings?.onChange?.((/** @type {Record<string, any>} */ nextValues) => {
    settings = normalizeNodeSettings(nextValues || {});
  });

  const stopReadRoute = await host.bridge.registerRoute('/file/read', async (/** @type {any} */ body) => {
    return readFileSafe(body?.path || body?.uri);
  });
  const stopWriteRoute = await host.bridge.registerRoute('/file/write', async (/** @type {any} */ body) => {
    return writeFileSafe(body?.path || body?.uri, body?.content);
  });

  async function resolveConversationData(opts = {}) {
    let cascadeId = typeof opts.cascadeId === 'string' ? opts.cascadeId.trim() : '';
    let steps = Array.isArray(opts.steps) ? opts.steps : null;
    if (!cascadeId && !steps) {
      const resolved = await serviceMethods.getActiveSessionId(opts);
      if (resolved?.ok && resolved.cascadeId) {
        cascadeId = resolved.cascadeId;
      }
    }
    if (!steps && cascadeId) {
      try {
        /** @type {any} */
        const resp = await host.rpc.call('GetCascadeTrajectory', { cascadeId });
        steps = resp?.steps || resp?.trajectory?.steps || [];
      } catch {
        steps = [];
      }
    }
    if ((!Array.isArray(steps) || steps.length === 0) && Array.isArray(opts.domMessages) && opts.domMessages.length > 0) {
      steps = normalizeDomMessagesToSteps(opts.domMessages);
    }
    return { cascadeId, steps: steps || [] };
  }

  function resolveSaveBehavior(opts = {}) {
    if (opts.saveBehavior === 'dialog' || opts.saveBehavior === 'direct' || opts.saveBehavior === 'none') {
      return opts.saveBehavior;
    }
    if (opts.saveToDisk === true || Boolean(opts.outputDir)) {
      return 'direct';
    }
    return 'none';
  }

  /** @param {{ steps: any; targetPath: any; meta: any; opts?: Record<string, any> }} params */
  async function exportLongImageSlices({ steps, targetPath, meta, opts = {} }) {
    const plan = sliceStepsForLongImage(steps, {
      startTurn: opts.startTurn,
      endTurn: opts.endTurn,
      expandThinking: meta.expandThinking,
      expandCodeBlocks: meta.expandCodeBlocks,
      maxSliceHeightPx: opts.maxSliceHeightPx,
      maxSlices: opts.maxSlices
    });
    if (plan.totalTurns === 0 || plan.slices.every((sl) => !Array.isArray(sl.turns) || sl.turns.length === 0)) {
      return {
        ok: false,
        error: 'NO_SESSION_DATA',
        filePath: null,
        filePaths: [],
        bytesWritten: 0,
        partCount: 0,
        totalTurns: plan.totalTurns,
        selectedRange: plan.selectedRange,
        truncated: false,
        warning: ''
      };
    }
    const totalSlices = plan.slices.length;
    const preRenderedList = Array.isArray(opts.preRenderedPngs) ? opts.preRenderedPngs : [];
    const filePaths = [];
    const sliceResults = [];
    let totalBytes = 0;

    for (let i = 0; i < totalSlices; i++) {
      const slice = plan.slices[i];
      const sliceHtml = exportConversationLongImageHtml(slice.turns, {
        ...meta,
        sliceIndex: i,
        totalSlices,
        totalTurns: plan.totalTurns,
        width: opts.width || LONG_IMAGE_WIDTH
      });
      let pngBuf;
      try {
        pngBuf = await renderHtmlToPngBuffer(sliceHtml, {
          width: opts.width || LONG_IMAGE_WIDTH,
          height: Math.min(MAX_SLICE_HEIGHT_PX, slice.estimatedHeightPx + 80),
          preRenderedPng: preRenderedList[i],
          pngRenderer: opts.pngRenderer,
          chromeBin: opts.chromeBin,
          allowSystemPng: opts.allowSystemPng,
          allowStubPng: opts.allowStubPng
        });
      } catch (err) {
        return {
          ok: false,
          error: err?.message || 'PNG_RENDER_FAILED',
          filePath: filePaths[0] || null,
          filePaths,
          bytesWritten: totalBytes,
          partCount: totalSlices,
          totalTurns: plan.totalTurns,
          selectedRange: plan.selectedRange,
          truncated: plan.truncated,
          warning: plan.warning
        };
      }
      if (targetPath) {
        const slicePath = buildSliceFilePath(targetPath, i, totalSlices);
        const writeRes = writeBinaryFileSafe(slicePath, pngBuf, { maxBytes: 16 * 1024 * 1024 });
        if (!writeRes.ok) {
          return {
            ok: false,
            error: writeRes.error || 'PNG 写入失败',
            filePath: filePaths[0] || null,
            filePaths,
            bytesWritten: totalBytes,
            partCount: totalSlices,
            totalTurns: plan.totalTurns,
            selectedRange: plan.selectedRange,
            truncated: plan.truncated,
            warning: plan.warning
          };
        }
        filePaths.push(writeRes.path);
        totalBytes += writeRes.bytesWritten || 0;
        sliceResults.push({ sliceIndex: i, path: writeRes.path, bytesWritten: writeRes.bytesWritten });
      } else {
        sliceResults.push({ sliceIndex: i, bytesWritten: pngBuf.length });
        totalBytes += pngBuf.length;
      }
    }

    return {
      ok: true,
      filePath: filePaths[0] || null,
      filePaths,
      bytesWritten: totalBytes,
      partCount: totalSlices,
      totalTurns: plan.totalTurns,
      selectedRange: plan.selectedRange,
      truncated: plan.truncated,
      warning: plan.warning,
      slices: sliceResults
    };
  }

  /** @param {{ format: string; targetPath: any; markdown: string; html: string; steps: any; meta: any; opts?: Record<string, any> }} params */
  async function writeFormattedExport({ format, targetPath, markdown, html, steps, meta, opts = {} }) {
    if (format === 'png') {
      return exportLongImageSlices({ steps, targetPath, meta, opts });
    }
    if (format === 'pdf') {
      const pdfBuf = await renderHtmlToPdfBuffer(html, {
        plainText: markdown,
        meta,
        pdfRenderer: opts.pdfRenderer,
        chromeBin: opts.chromeBin
      });
      return writeBinaryFileSafe(targetPath, pdfBuf, { maxBytes: 16 * 1024 * 1024 });
    }
    const payload = format === 'html' ? html : markdown;
    return writeFileSafe(targetPath, payload, { maxBytes: 16 * 1024 * 1024 });
  }

  const serviceMethods = {
    async getActiveSessionId(opts = {}) {
      const explicit = typeof opts.cascadeId === 'string' ? opts.cascadeId.trim() : '';
      if (explicit) {
        return { ok: true, cascadeId: explicit, source: 'explicit' };
      }
      let summary = null;
      try {
        /** @type {any} */
        const allResp = await host.rpc.call('GetAllCascadeTrajectories', {
          metadata: { ideName: 'antigravity', extensionName: 'antigravity' }
        });
        let summaries = allResp?.trajectorySummaries || {};
        if (Object.keys(summaries).length === 0) {
          try {
            /** @type {any} */
            const listResp = await host.rpc.call('product.v1.ConversationService/ListConversations', {
              pageSize: 100,
              includeArchived: true
            });
            const convs = Array.isArray(listResp?.conversations) ? listResp.conversations : [];
            if (convs.length > 0) {
              summaries = Object.fromEntries(
                convs
                  .map((c) => [String(c?.conversationId || c?.cascadeId || c?.id || '').trim(), c])
                  .filter(([id]) => Boolean(id))
              );
            }
          } catch {}
        }
        const picked = pickLatestCascadeId(summaries);
        if (picked) {
          summary = summaries[picked] || null;
          return { ok: true, cascadeId: picked, source: 'rpc', summary };
        }
      } catch {}

      try {
        const sessions = listBrainSessions(opts);
        if (sessions.length > 0 && sessions[0].id) {
          return { ok: true, cascadeId: sessions[0].id, source: 'brain' };
        }
      } catch {}

      return { ok: false, cascadeId: null, error: 'NO_SESSION_ID' };
    },
    listBrainSessions(opts = {}) {
      return listBrainSessions(opts);
    },
    async exportConversation(opts = {}) {
      const current = readSettings();
      const format = normalizeExportFormat(opts.format || 'md');
      const { cascadeId, steps } = await resolveConversationData(opts);
      const saveBehavior = resolveSaveBehavior(opts);
      const extracted = extractConversationTurns(steps, opts);
      if (extracted.turns.length === 0) {
        return {
          ok: false,
          cancelled: false,
          format,
          saveBehavior,
          cascadeId: cascadeId || null,
          filePath: null,
          totalTurns: extracted.totalTurns,
          error: 'NO_SESSION_DATA'
        };
      }

      const defaultDir = resolveDefaultExportDir(opts.outputDir, current);
      const defaultName = buildExportFilename({ title: opts.title, cascadeId, format });
      let targetPath = '';

      if (saveBehavior === 'dialog') {
        const dlg = await openSaveFileDialog({
          defaultDir,
          defaultName,
          format,
          title: opts.dialogTitle,
          saveDialogFn: opts.saveDialogFn
        });
        if (dlg && dlg.ok === false) {
          return {
            ok: false,
            cancelled: false,
            format,
            saveBehavior,
            cascadeId: cascadeId || null,
            filePath: null,
            error: dlg.error || '无法打开保存对话框'
          };
        }
        if (!dlg || dlg.cancelled || !dlg.path) {
          return {
            ok: true,
            cancelled: true,
            format,
            saveBehavior,
            cascadeId: cascadeId || null,
            filePath: null
          };
        }
        targetPath = dlg.path;
      } else if (saveBehavior === 'direct') {
        targetPath = path.join(defaultDir, defaultName);
      }

      const meta = {
        ...opts,
        cascadeId,
        expandThinking: Boolean(opts.expandThinking),
        expandCodeBlocks: opts.expandCodeBlocks !== false
      };
      const markdown = exportConversationMarkdown(steps, meta);
      const result = {
        ok: true,
        cancelled: false,
        format,
        saveBehavior,
        cascadeId: cascadeId || null,
        markdown
      };

      if (format === 'html' || format === 'pdf') {
        result.html = exportConversationHtml(steps, format === 'pdf' ? { ...meta, expandThinking: true } : meta);
      }

      if (targetPath || format === 'png') {
        const writeRes = await writeFormattedExport({
          format,
          targetPath,
          markdown,
          html: result.html,
          steps,
          meta,
          opts
        });
        result.filePath = writeRes.ok ? (writeRes.filePath ?? writeRes.path ?? null) : null;
        result.bytesWritten = writeRes.ok ? (writeRes.bytesWritten || 0) : 0;
        if (format === 'png') {
          result.filePaths = writeRes.filePaths || [];
          result.partCount = writeRes.partCount || 0;
          result.totalTurns = writeRes.totalTurns || 0;
          result.selectedRange = writeRes.selectedRange || { start: 0, end: 0 };
          result.truncated = Boolean(writeRes.truncated);
          if (writeRes.warning) result.warning = writeRes.warning;
        }
        if (!writeRes.ok) {
          result.saveError = writeRes.error;
          if (format === 'pdf' || format === 'png') {
            result.ok = false;
            result.error = writeRes.error;
          }
        }
      }

      return result;
    },
    async exportConversationBatch(opts = {}) {
      const current = readSettings();
      const formats = normalizeExportFormats(opts.formats || current.exportFormats);
      const { cascadeId, steps } = await resolveConversationData(opts);
      const saveBehavior = resolveSaveBehavior(opts);
      const extracted = extractConversationTurns(steps, opts);
      if (extracted.turns.length === 0) {
        return {
          ok: false,
          cancelled: false,
          formats,
          saveBehavior,
          cascadeId: cascadeId || null,
          targetDir: null,
          results: [],
          succeeded: [],
          failed: [],
          totalTurns: extracted.totalTurns,
          error: 'NO_SESSION_DATA'
        };
      }
      const defaultDir = resolveDefaultExportDir(opts.outputDir, current);
      const exportDate = opts.date instanceof Date ? opts.date : new Date();

      let targetDir = '';
      if (saveBehavior === 'dialog') {
        const dlg = await openDirectoryDialog({
          defaultDir,
          title: opts.dialogTitle || '选择全部导出的保存文件夹',
          dirPickerFn: opts.dirPickerFn
        });
        if (dlg && dlg.ok === false) {
          return {
            ok: false,
            cancelled: false,
            formats,
            saveBehavior,
            cascadeId: cascadeId || null,
            targetDir: null,
            results: [],
            succeeded: [],
            failed: [],
            error: dlg.error || '无法打开文件夹选择对话框'
          };
        }
        if (!dlg || dlg.cancelled || !dlg.path) {
          return {
            ok: true,
            cancelled: true,
            formats,
            saveBehavior,
            cascadeId: cascadeId || null,
            targetDir: null,
            results: [],
            succeeded: [],
            failed: []
          };
        }
        targetDir = dlg.path;
      } else if (saveBehavior === 'direct') {
        targetDir = defaultDir;
      }

      const meta = {
        ...opts,
        cascadeId,
        date: exportDate,
        expandThinking: Boolean(opts.expandThinking),
        expandCodeBlocks: opts.expandCodeBlocks !== false
      };
      const markdown = exportConversationMarkdown(steps, meta);
      const html = formats.includes('html') ? exportConversationHtml(steps, meta) : undefined;
      const pdfHtml = formats.includes('pdf') ? exportConversationHtml(steps, { ...meta, expandThinking: true }) : undefined;

      const results = [];
      const succeeded = [];
      const failed = [];

      if (targetDir) {
        for (const fmt of formats) {
          const fileName = buildExportFilename({ title: opts.title, cascadeId, format: fmt, date: exportDate });
          const targetPath = path.join(targetDir, fileName);
          try {
            const writeRes = await writeFormattedExport({
              format: fmt,
              targetPath,
              markdown,
              html: fmt === 'pdf' ? pdfHtml : html,
              steps,
              meta,
              opts
            });
            if (writeRes.ok) {
              const item = {
                format: fmt,
                ok: true,
                filePath: writeRes.filePath ?? writeRes.path,
                bytesWritten: writeRes.bytesWritten,
                ...(writeRes.filePaths ? { filePaths: writeRes.filePaths } : {}),
                ...(writeRes.partCount ? { partCount: writeRes.partCount } : {}),
                ...(writeRes.truncated ? { truncated: true, warning: writeRes.warning } : {})
              };
              results.push(item);
              succeeded.push(item);
            } else {
              const item = { format: fmt, ok: false, filePath: null, bytesWritten: 0, error: writeRes.error || '写入失败' };
              results.push(item);
              failed.push(item);
            }
          } catch (err) {
            const item = { format: fmt, ok: false, filePath: null, bytesWritten: 0, error: err?.message || '导出失败' };
            results.push(item);
            failed.push(item);
          }
        }
      }

      const partial = succeeded.length > 0 && failed.length > 0;
      const ok = saveBehavior === 'none' ? true : succeeded.length > 0;
      const error = failed.length > 0
        ? failed.map((f) => `${f.format.toUpperCase()}: ${f.error}`).join('；')
        : undefined;

      return {
        ok,
        partial,
        cancelled: false,
        formats,
        saveBehavior,
        cascadeId: cascadeId || null,
        targetDir: targetDir || null,
        results,
        succeeded,
        failed,
        markdown,
        ...(html !== undefined ? { html } : {}),
        ...(error ? { error } : {})
      };
    },
    async exportMarkdown(opts = {}) {
      return serviceMethods.exportConversation({ ...opts, format: opts.format || 'md' });
    },
    async exportLongImage(opts = {}) {
      return serviceMethods.exportConversation({ ...opts, format: 'png' });
    },
    async getLongImagePlan(opts = {}) {
      const { cascadeId, steps } = await resolveConversationData(opts);
      const plan = sliceStepsForLongImage(steps, {
        startTurn: opts.startTurn,
        endTurn: opts.endTurn,
        expandThinking: Boolean(opts.expandThinking),
        expandCodeBlocks: opts.expandCodeBlocks !== false,
        maxSliceHeightPx: opts.maxSliceHeightPx,
        maxSlices: opts.maxSlices
      });
      const width = Number.isFinite(Number(opts.width)) ? Math.max(480, Math.floor(Number(opts.width))) : LONG_IMAGE_WIDTH;
      const slices = plan.slices.map((slice, i) => ({
        sliceIndex: i,
        turnCount: slice.turns.length,
        estimatedHeightPx: slice.estimatedHeightPx,
        width,
        html: exportConversationLongImageHtml(slice.turns, {
          ...opts,
          cascadeId,
          sliceIndex: i,
          totalSlices: plan.slices.length,
          totalTurns: plan.totalTurns,
          width,
          expandThinking: Boolean(opts.expandThinking),
          expandCodeBlocks: opts.expandCodeBlocks !== false
        })
      }));
      return {
        ok: true,
        cascadeId: cascadeId || null,
        totalTurns: plan.totalTurns,
        selectedRange: plan.selectedRange,
        truncated: plan.truncated,
        warning: plan.warning,
        slices
      };
    },
    async listSessions(opts = {}) {
      return listSessionsBatch(host.rpc, opts);
    },
    async batchArchiveSessions(opts = {}) {
      return batchArchiveSessions(host.rpc, opts?.cascadeIds, { archived: opts?.archived });
    },
    async batchDeleteSessions(opts = {}) {
      return batchDeleteSessions(host.rpc, opts?.cascadeIds, opts);
    },
    async browseExportDir(opts = {}) {
      const current = readSettings();
      const valDir = typeof opts?.values?.exportSaveDir === 'string' ? opts.values.exportSaveDir.trim() : '';
      const defaultDir = resolveDefaultExportDir(opts.defaultDir || valDir, current);
      return openDirectoryDialog({
        defaultDir,
        title: opts.title || '选择默认导出保存文件夹',
        dirPickerFn: opts.dirPickerFn
      });
    },
    async revertToTurn(opts = {}) {
      let cascadeId = typeof opts.cascadeId === 'string' ? opts.cascadeId.trim() : '';
      if (!cascadeId) {
        const resolved = await serviceMethods.getActiveSessionId(opts);
        if (resolved?.ok && resolved.cascadeId) {
          cascadeId = resolved.cascadeId;
        }
      }
      if (!cascadeId) {
        return { ok: false, errorCode: 'NO_SESSION_ID', error: '未检测到当前会话 ID' };
      }

      let stepIndex = Number.isInteger(opts.stepIndex) && opts.stepIndex >= 0 ? opts.stepIndex : -1;
      if (stepIndex < 0) {
        const turnIndex = Number(opts.turnIndex);
        let steps = Array.isArray(opts.steps) ? opts.steps : null;
        if (!steps) {
          try {
            /** @type {any} */
            const traj = await host.rpc.call('GetCascadeTrajectory', { cascadeId });
            steps = traj?.steps || traj?.trajectory?.steps || [];
          } catch (err) {
            const msg = err?.message || String(err);
            return {
              ok: false,
              errorCode: msg.includes('RPC_PERMISSION_DENIED') ? 'RPC_PERMISSION_DENIED' : 'TRAJECTORY_FETCH_FAILED',
              error: msg
            };
          }
        }
        const resolvedStep = resolveStepIndexForTurn(steps, turnIndex);
        if (!resolvedStep.ok) return resolvedStep;
        stepIndex = resolvedStep.stepIndex;
      }

      const conversationOnly = Boolean(opts.conversationOnly);
      try {
        /** @type {any} */
        const resp = await host.rpc.call('RevertToCascadeStep', {
          cascadeId,
          stepIndex,
          conversationOnly
        });
        const revertedUris = Array.isArray(resp?.metadata?.revertedUris)
          ? resp.metadata.revertedUris
          : [];
        return {
          ok: true,
          cascadeId,
          stepIndex,
          conversationOnly,
          revertedUris
        };
      } catch (err) {
        const msg = err?.message || String(err);
        return {
          ok: false,
          cascadeId,
          stepIndex,
          conversationOnly,
          errorCode: msg.includes('RPC_PERMISSION_DENIED') ? 'RPC_PERMISSION_DENIED' : 'REVERT_FAILED',
          error: msg
        };
      }
    }
  };

  const stopSvc = await host.services.provide('chat-nav-node', serviceMethods, { realm: 'node', version: '1.0.0' });
  const bridgeAny = /** @type {any} */ (host.bridge);
  const stopSessionRoute = await bridgeAny.registerRoute('/session-id', async (/** @type {any} */ body) => serviceMethods.getActiveSessionId(body || {}));
  const stopBrainRoute = await bridgeAny.registerRoute('/brain-sessions', async (/** @type {any} */ body) => serviceMethods.listBrainSessions(body || {}));
  const stopExportMdRoute = await bridgeAny.registerRoute('/export-md', async (/** @type {any} */ body) => serviceMethods.exportConversation(body || {}), { timeoutMs: 120000 });
  const stopExportRoute = await bridgeAny.registerRoute('/export', async (/** @type {any} */ body) => serviceMethods.exportConversation(body || {}), { timeoutMs: 120000 });
  const stopExportAllRoute = await bridgeAny.registerRoute('/export-all', async (/** @type {any} */ body) => serviceMethods.exportConversationBatch(body || {}), { timeoutMs: 120000 });
  const stopRevertRoute = await bridgeAny.registerRoute('/revert-turn', async (/** @type {any} */ body) => serviceMethods.revertToTurn(body || {}));
  const stopExportPngRoute = await bridgeAny.registerRoute('/export-png', async (/** @type {any} */ body) => serviceMethods.exportLongImage(body || {}), { timeoutMs: 120000 });
  const stopExportPngPlanRoute = await bridgeAny.registerRoute('/export-png-plan', async (/** @type {any} */ body) => serviceMethods.getLongImagePlan(body || {}), { timeoutMs: 60000 });
  const stopSessionsListRoute = await bridgeAny.registerRoute('/sessions/list', async (/** @type {any} */ body) => serviceMethods.listSessions(body || {}));
  const stopSessionsArchiveRoute = await bridgeAny.registerRoute('/sessions/batch-archive', async (/** @type {any} */ body) => serviceMethods.batchArchiveSessions(body || {}));
  const stopSessionsDeleteRoute = await bridgeAny.registerRoute('/sessions/batch-delete', async (/** @type {any} */ body) => serviceMethods.batchDeleteSessions(body || {}));

  const stopCmdTop = await host.commands.register('chat-nav.scroll-top', () => {
    host.events.emit('chat-nav:command@1', { command: 'scroll-top' });
    return { ok: true, command: 'chat-nav.scroll-top', action: 'scrollTop', settings: { ...settings } };
  });
  const stopCmdBottom = await host.commands.register('chat-nav.scroll-bottom', () => {
    host.events.emit('chat-nav:command@1', { command: 'scroll-bottom' });
    return { ok: true, command: 'chat-nav.scroll-bottom', action: 'scrollBottom', settings: { ...settings } };
  });
  const stopCmdExpand = await host.commands.register('chat-nav.expand-thinking', () => {
    host.events.emit('chat-nav:command@1', { command: 'expand-thinking' });
    return { ok: true, command: 'chat-nav.expand-thinking', action: 'expandThinking', settings: { ...settings } };
  });
  const stopCmdSearch = await host.commands.register('chat-nav.search', (/** @type {any} */ query = '', /** @type {any} */ messages = [], /** @type {Record<string, any>} */ opts = {}) => {
    const current = readSettings();
    const merged = {
      regexMode: current.searchRegexMode,
      caseSensitive: current.searchCaseSensitive,
      ...opts
    };
    const res = matchMessages(messages, query, merged);
    host.state?.set?.('state:chat-nav.search@1', {
      query: String(query || ''),
      total: res.total,
      regexMode: Boolean(merged.regexMode)
    });
    return res;
  });
  const stopCmdCopyId = await host.commands.register('chat-nav.copy-id', async (opts = {}) => {
    const res = await serviceMethods.getActiveSessionId(opts || {});
    const cascadeId = res?.cascadeId || null;
    host.events.emit('chat-nav:command@1', { command: 'copy-id', cascadeId });
    return { ok: Boolean(cascadeId), command: 'chat-nav.copy-id', cascadeId };
  });
  const stopCmdExportMd = await host.commands.register('chat-nav.export-md', async (opts = {}) => {
    return serviceMethods.exportMarkdown(opts || {});
  });
  const stopCmdExport = await host.commands.register('chat-nav.export', async (opts = {}) => {
    return serviceMethods.exportConversation(opts || {});
  });
  const stopCmdExportAll = await host.commands.register('chat-nav.export-all', async (opts = {}) => {
    return serviceMethods.exportConversationBatch(opts || {});
  });
  const stopCmdBrowseDir = await host.commands.register('chat-nav.browseExportDir', async (opts = {}) => {
    return serviceMethods.browseExportDir(opts || {});
  });
  const stopCmdToggleOutline = await host.commands.register('chat-nav.toggle-outline', () => {
    host.events.emit('chat-nav:command@1', { command: 'toggle-outline' });
    return { ok: true, command: 'chat-nav.toggle-outline', action: 'toggleOutline' };
  });
  const stopCmdCollapseLongCode = await host.commands.register('chat-nav.collapse-long-code', () => {
    host.events.emit('chat-nav:command@1', { command: 'collapse-long-code' });
    return { ok: true, command: 'chat-nav.collapse-long-code', action: 'collapseLongCode' };
  });
  const stopCmdTurnPrev = await host.commands.register('chat-nav.turn-prev', () => {
    host.events.emit('chat-nav:command@1', { command: 'turn-prev' });
    return { ok: true, command: 'chat-nav.turn-prev', action: 'turnPrev' };
  });
  const stopCmdTurnNext = await host.commands.register('chat-nav.turn-next', () => {
    host.events.emit('chat-nav:command@1', { command: 'turn-next' });
    return { ok: true, command: 'chat-nav.turn-next', action: 'turnNext' };
  });
  const stopCmdExportPng = await host.commands.register('chat-nav.export-png', async (/** @type {Record<string, any>} */ opts = {}) => {
    if (opts && opts.openUi === true) {
      host.events.emit('chat-nav:command@1', { command: 'export-png' });
      return { ok: true, command: 'chat-nav.export-png', action: 'openExportPngPopover' };
    }
    return serviceMethods.exportLongImage(opts || {});
  });
  const stopCmdBatchManage = await host.commands.register('chat-nav.batch-manage', () => {
    host.events.emit('chat-nav:command@1', { command: 'batch-manage' });
    return { ok: true, command: 'chat-nav.batch-manage', action: 'batchManage' };
  });
  const stopCmdBatchArchive = await host.commands.register('chat-nav.batch-archive', async (/** @type {Record<string, any>} */ opts = {}) => {
    return serviceMethods.batchArchiveSessions({ ...(opts || {}), archived: true });
  });
  const stopCmdBatchUnarchive = await host.commands.register('chat-nav.batch-unarchive', async (/** @type {Record<string, any>} */ opts = {}) => {
    return serviceMethods.batchArchiveSessions({ ...(opts || {}), archived: false });
  });
  const stopCmdBatchDelete = await host.commands.register('chat-nav.batch-delete', async (opts = {}) => {
    return serviceMethods.batchDeleteSessions(opts || {});
  });

  disposers.push(
    stopSettings,
    stopReadRoute,
    stopWriteRoute,
    stopSvc,
    stopSessionRoute,
    stopBrainRoute,
    stopExportMdRoute,
    stopExportRoute,
    stopExportAllRoute,
    stopRevertRoute,
    stopExportPngRoute,
    stopExportPngPlanRoute,
    stopSessionsListRoute,
    stopSessionsArchiveRoute,
    stopSessionsDeleteRoute,
    stopCmdTop,
    stopCmdBottom,
    stopCmdExpand,
    stopCmdSearch,
    stopCmdCopyId,
    stopCmdExportMd,
    stopCmdExport,
    stopCmdExportAll,
    stopCmdBrowseDir,
    stopCmdToggleOutline,
    stopCmdCollapseLongCode,
    stopCmdTurnPrev,
    stopCmdTurnNext,
    stopCmdExportPng,
    stopCmdBatchManage,
    stopCmdBatchArchive,
    stopCmdBatchUnarchive,
    stopCmdBatchDelete
  );
}

async function deactivate() {
  for (const fn of disposers) {
    try { if (typeof fn === 'function') fn(); } catch {}
  }
  disposers = [];
}

module.exports = {
  matchMessages,
  resolveStepIndexForTurn,
  getDefaultBrainDir,
  listBrainSessions,
  exportConversationMarkdown,
  exportConversationHtml,
  sliceStepsForLongImage,
  exportConversationLongImageHtml,
  listSessionsBatch,
  batchArchiveSessions,
  batchDeleteSessions,
  activate,
  deactivate
};
