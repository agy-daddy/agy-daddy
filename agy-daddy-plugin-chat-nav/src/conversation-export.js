// @ts-check
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { execFile } = require('child_process');
const { pathToFileURL } = require('url');
const { expandHomePath } = require('./file-service');

const EXPORT_FORMATS = Object.freeze(['md', 'png', 'html', 'pdf']);
const LONG_IMAGE_WIDTH = 900;
const MAX_SLICE_HEIGHT_PX = 8000;
const MAX_SLICES = 12;
const FOLDED_CODE_PREVIEW_LINES = 8;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function isTestEnv() {
  return process.env.AGY_DADDY_TEST_MODE === '1' || process.env.NODE_ENV === 'test';
}

function normalizeExportFormat(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'markdown') return 'md';
  if (s === 'image' || s === 'long-image' || s === 'longimage') return 'png';
  if (EXPORT_FORMATS.includes(s)) return s;
  return 'md';
}

function normalizeExportFormats(raw) {
  const arr = Array.isArray(raw) ? raw : (typeof raw === 'string' ? [raw] : []);
  const out = [];
  const seen = new Set();
  for (const item of arr) {
    let val = '';
    if (typeof item === 'string') val = item.trim();
    else if (item && typeof item === 'object') val = String(item.id || item.value || '').trim();
    const low = val.toLowerCase();
    const norm = low === 'markdown'
      ? 'md'
      : ((low === 'image' || low === 'long-image' || low === 'longimage') ? 'png' : low);
    if (!EXPORT_FORMATS.includes(norm) || seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }
  return out.length > 0 ? out : ['md'];
}

function ensureFileExtension(filePath, format = 'md') {
  const clean = String(filePath || '').trim();
  if (!clean) return '';
  const fmt = normalizeExportFormat(format);
  const ext = `.${fmt}`;
  if (clean.toLowerCase().endsWith(ext)) return clean;
  return `${clean}${ext}`;
}

function getDefaultBrainDirs(options = {}) {
  if (options.brainDir) return [path.resolve(options.brainDir)];
  if (process.env.AGY_DADDY_BRAIN_DIR) return [path.resolve(process.env.AGY_DADDY_BRAIN_DIR)];
  const home = options.homeDir || os.homedir();
  return [
    path.join(home, '.gemini', 'antigravity', 'brain'),
    path.join(home, '.gemini', 'antigravity-ide', 'brain'),
    path.join(home, '.gemini', 'antigravity-cli', 'brain')
  ];
}

function getDefaultBrainDir(options = {}) {
  if (options.brainDir) return path.resolve(options.brainDir);
  if (process.env.AGY_DADDY_BRAIN_DIR) return path.resolve(process.env.AGY_DADDY_BRAIN_DIR);
  const candidates = getDefaultBrainDirs(options);
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return candidates[0];
}

function listBrainSessions(options = {}) {
  const dirs = getDefaultBrainDirs(options);
  const byId = new Map();
  for (const dir of dirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (!e.isDirectory() || !/^[a-z0-9-]{8,}$/i.test(e.name)) continue;
      const full = path.join(dir, e.name);
      let mtimeMs = 0;
      try { mtimeMs = fs.statSync(full).mtimeMs; } catch {}
      const prev = byId.get(e.name);
      if (!prev || mtimeMs > prev.mtimeMs) {
        byId.set(e.name, { id: e.name, path: full, mtimeMs });
      }
    }
  }
  return Array.from(byId.values()).sort((a, b) => b.mtimeMs - a.mtimeMs);
}

function pickLatestCascadeId(summariesObj = {}) {
  if (!summariesObj || typeof summariesObj !== 'object') return null;
  const entries = Object.entries(summariesObj);
  if (!entries.length) return null;
  entries.sort((a, b) => {
    const tA = Date.parse(a[1]?.lastModifiedTime || a[1]?.updatedAt || a[1]?.createdTime || 0) || 0;
    const tB = Date.parse(b[1]?.lastModifiedTime || b[1]?.updatedAt || b[1]?.createdTime || 0) || 0;
    return tB - tA;
  });
  return entries[0][0] || null;
}

function sanitizeFilenamePart(raw, maxLen = 48) {
  const clean = String(raw || '')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!clean) return '';
  return Array.from(clean).slice(0, maxLen).join('');
}

function buildExportFilename(meta = {}) {
  const d = meta.date instanceof Date ? meta.date : new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const slug = sanitizeFilenamePart(meta.title, 40)
    || sanitizeFilenamePart(String(meta.cascadeId || '').slice(0, 8), 16)
    || 'conversation';
  const fmt = normalizeExportFormat(meta.format || 'md');
  return `antigravity-${slug}-${stamp}.${fmt}`;
}

function normalizeDomMessagesToSteps(domMessages = []) {
  if (!Array.isArray(domMessages)) return [];
  const steps = [];
  for (const msg of domMessages) {
    if (!msg || typeof msg !== 'object') continue;
    const text = String(msg.text ?? msg.content ?? '').trim();
    if (!text) continue;
    if (msg.role === 'user') {
      steps.push({ userInput: { userResponse: text } });
    } else if (msg.role === 'assistant') {
      steps.push({ plannerResponse: { response: text } });
    }
  }
  return steps;
}

function closeUnclosedCodeFences(rawText) {
  const src = String(rawText ?? '').replace(/\r\n/g, '\n');
  if (!src) return '';
  let inFence = false;
  for (const line of src.split('\n')) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
    }
  }
  return inFence ? `${src}\n\`\`\`` : src;
}

function extractConversationTurns(steps = [], opts = {}) {
  const allTurns = [];
  for (const s of (Array.isArray(steps) ? steps : [])) {
    if (!s || typeof s !== 'object') continue;
    if (s.userInput) {
      const text = s.userInput.userResponse || (s.userInput.items || []).map((it) => it.text || '').join('\n');
      allTurns.push({
        turnNumber: allTurns.length + 1,
        role: 'user',
        text: String(text || '').trim(),
        thinking: '',
        step: s
      });
    } else if (s.plannerResponse) {
      const thinking = String(s.plannerResponse.thinking || '').trim();
      const resp = String(s.plannerResponse.modifiedResponse || s.plannerResponse.response || '').trim();
      allTurns.push({
        turnNumber: allTurns.length + 1,
        role: 'assistant',
        text: resp,
        thinking,
        step: s
      });
    }
  }
  const totalTurns = allTurns.length;
  if (totalTurns === 0) return { turns: [], totalTurns: 0, selectedRange: { start: 0, end: 0 } };
  const rawStart = Number(opts.startTurn);
  const rawEnd = Number(opts.endTurn);
  let start = Number.isFinite(rawStart) && rawStart >= 1 ? Math.min(totalTurns, Math.floor(rawStart)) : 1;
  let end = Number.isFinite(rawEnd) && rawEnd >= 1 ? Math.min(totalTurns, Math.floor(rawEnd)) : totalTurns;
  if (start > end) {
    const tmp = start;
    start = end;
    end = tmp;
  }
  return {
    turns: allTurns.slice(start - 1, end),
    totalTurns,
    selectedRange: { start, end }
  };
}

function exportConversationMarkdown(steps = [], meta = {}) {
  const title = String(meta.title || meta.cascadeId || 'Antigravity Conversation').trim();
  const { turns, totalTurns, selectedRange } = extractConversationTurns(steps, meta);
  const includeThinking = meta.includeThinking !== false;
  const expandThinking = Boolean(meta.expandThinking);
  const lines = [`# ${title}`, ''];
  if (meta.cascadeId) lines.push(`- Session ID: \`${meta.cascadeId}\``);
  if (meta.model) lines.push(`- Model: \`${meta.model}\``);
  if (totalTurns > 0 && (selectedRange.start > 1 || selectedRange.end < totalTurns)) {
    lines.push(`- Turn Range: \`${selectedRange.start}-${selectedRange.end} / ${totalTurns}\``);
  }
  lines.push('');

  for (const turn of turns) {
    if (turn.role === 'user') {
      lines.push(`## Turn ${turn.turnNumber} · User`, '', closeUnclosedCodeFences(turn.text), '');
    } else if (turn.role === 'assistant') {
      lines.push(`## Turn ${turn.turnNumber} · Assistant`, '');
      if (includeThinking && turn.thinking) {
        const detailsTag = expandThinking ? '<details open>' : '<details>';
        lines.push(`${detailsTag}<summary>Thinking</summary>`, '', closeUnclosedCodeFences(turn.thinking), '', '</details>', '');
      }
      if (turn.text) lines.push(closeUnclosedCodeFences(turn.text), '');
    }
  }
  return lines.join('\n').trim() + '\n';
}

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeLinkHref(href) {
  const trimmed = String(href || '').trim();
  return /^(?:https?:\/\/[^\s"'<>]+|mailto:[^\s"'<>]+)$/i.test(trimmed);
}

function renderInlineMarkdownToHtml(rawLine) {
  const codeTokens = [];
  const withCodePlaceholders = String(rawLine ?? '').replace(/`([^`\n]+)`/g, (_, code) => {
    const idx = codeTokens.length;
    codeTokens.push(`<code>${escapeHtml(code)}</code>`);
    return `\x00CODE_${idx}\x00`;
  });

  let escaped = escapeHtml(withCodePlaceholders);
  escaped = escaped.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
    if (!isSafeLinkHref(url)) return label;
    return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });
  escaped = escaped.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  escaped = escaped.replace(/(^|[^\*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  escaped = escaped.replace(/\x00CODE_(\d+)\x00/g, (_, i) => codeTokens[Number(i)] || '');
  return escaped;
}

function renderMarkdownBlockToHtml(markdownText, opts = {}) {
  const src = String(markdownText ?? '').replace(/\r\n/g, '\n');
  if (!src.trim()) return '';
  const foldCode = opts.expandCodeBlocks === false;
  const previewLimit = Number.isFinite(Number(opts.foldedCodePreviewLines))
    ? Math.max(1, Math.floor(Number(opts.foldedCodePreviewLines)))
    : FOLDED_CODE_PREVIEW_LINES;
  const lines = src.split('\n');
  const chunks = [];
  let inCodeFence = false;
  let codeLang = '';
  let codeLines = [];
  let listType = '';
  let listItems = [];

  const flushList = () => {
    if (!listItems.length) return;
    const tag = listType === 'ol' ? 'ol' : 'ul';
    chunks.push(`<${tag}>${listItems.map((it) => `<li>${it}</li>`).join('')}</${tag}>`);
    listItems = [];
    listType = '';
  };

  const pushCodeBlock = () => {
    const langAttr = codeLang ? ` data-lang="${escapeHtml(codeLang)}"` : '';
    if (foldCode && codeLines.length > previewLimit) {
      const foldedCount = codeLines.length - previewLimit;
      const preview = codeLines.slice(0, previewLimit).join('\n');
      chunks.push(
        `<pre class="code-folded"><code${langAttr}>${escapeHtml(preview)}\n… 已折叠 ${foldedCount} 行（共 ${codeLines.length} 行）</code></pre>`
      );
      return;
    }
    chunks.push(`<pre><code${langAttr}>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
  };

  for (const line of lines) {
    const fenceMatch = line.match(/^```([a-zA-Z0-9_-]*)\s*$/);
    if (fenceMatch) {
      flushList();
      if (!inCodeFence) {
        inCodeFence = true;
        codeLang = fenceMatch[1] || '';
        codeLines = [];
      } else {
        pushCodeBlock();
        inCodeFence = false;
        codeLang = '';
        codeLines = [];
      }
      continue;
    }

    if (inCodeFence) {
      codeLines.push(line);
      continue;
    }

    const ulMatch = line.match(/^\s*[-*]\s+(.+)$/);
    if (ulMatch) {
      if (listType && listType !== 'ul') flushList();
      listType = 'ul';
      listItems.push(renderInlineMarkdownToHtml(ulMatch[1]));
      continue;
    }
    const olMatch = line.match(/^\s*\d+\.\s+(.+)$/);
    if (olMatch) {
      if (listType && listType !== 'ol') flushList();
      listType = 'ol';
      listItems.push(renderInlineMarkdownToHtml(olMatch[1]));
      continue;
    }
    flushList();

    if (!line.trim()) continue;
    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = Math.min(6, headingMatch[1].length);
      chunks.push(`<h${level}>${renderInlineMarkdownToHtml(headingMatch[2])}</h${level}>`);
      continue;
    }
    const quoteMatch = line.match(/^>\s?(.*)$/);
    if (quoteMatch) {
      chunks.push(`<blockquote>${renderInlineMarkdownToHtml(quoteMatch[1])}</blockquote>`);
      continue;
    }
    chunks.push(`<p>${renderInlineMarkdownToHtml(line)}</p>`);
  }

  if (inCodeFence) {
    pushCodeBlock();
  }
  flushList();
  return chunks.join('\n');
}

function estimateTurnHeightPx(turn, opts = {}) {
  const expandThinking = Boolean(opts.expandThinking);
  const expandCodeBlocks = opts.expandCodeBlocks !== false;
  let height = 96;
  const countTextHeight = (txt) => {
    const str = String(txt || '').replace(/\r\n/g, '\n');
    if (!str) return 0;
    const lines = str.split('\n');
    let total = 0;
    let inFence = false;
    let fenceLines = 0;
    for (const line of lines) {
      if (/^\s*```/.test(line)) {
        if (!inFence) {
          inFence = true;
          fenceLines = 0;
        } else {
          const shownLines = expandCodeBlocks ? fenceLines : Math.min(fenceLines, FOLDED_CODE_PREVIEW_LINES + 1);
          total += 28 + shownLines * 20;
          inFence = false;
        }
        continue;
      }
      if (inFence) {
        fenceLines += Math.max(1, Math.ceil(line.length / 78));
      } else {
        total += Math.max(1, Math.ceil(Math.max(1, line.length) / 56)) * 23;
      }
    }
    if (inFence) {
      const shownLines = expandCodeBlocks ? fenceLines : Math.min(fenceLines, FOLDED_CODE_PREVIEW_LINES + 1);
      total += 28 + shownLines * 20;
    }
    return total;
  };
  height += countTextHeight(turn?.text || '');
  if (turn?.thinking) {
    height += expandThinking ? (48 + countTextHeight(turn.thinking)) : 42;
  }
  return height;
}

function sliceStepsForLongImage(steps = [], opts = {}) {
  const maxSliceHeightPx = Number.isFinite(Number(opts.maxSliceHeightPx)) && Number(opts.maxSliceHeightPx) >= 400
    ? Math.floor(Number(opts.maxSliceHeightPx))
    : MAX_SLICE_HEIGHT_PX;
  const maxSlices = Number.isFinite(Number(opts.maxSlices)) && Number(opts.maxSlices) >= 1
    ? Math.floor(Number(opts.maxSlices))
    : MAX_SLICES;
  const { turns, totalTurns, selectedRange } = extractConversationTurns(steps, opts);
  if (turns.length === 0) {
    return {
      slices: [{ sliceIndex: 0, turns: [], estimatedHeightPx: 320 }],
      totalTurns,
      selectedRange,
      truncated: false,
      warning: ''
    };
  }

  const baseOverheadPx = 220;
  const allSlices = [];
  let currentTurns = [];
  let currentHeight = baseOverheadPx;

  for (const turn of turns) {
    const turnHeight = estimateTurnHeightPx(turn, opts);
    if (currentTurns.length > 0 && currentHeight + turnHeight > maxSliceHeightPx) {
      allSlices.push({
        sliceIndex: allSlices.length,
        turns: currentTurns,
        estimatedHeightPx: currentHeight
      });
      currentTurns = [];
      currentHeight = baseOverheadPx;
    }
    currentTurns.push(turn);
    currentHeight += turnHeight;
  }
  if (currentTurns.length > 0) {
    allSlices.push({
      sliceIndex: allSlices.length,
      turns: currentTurns,
      estimatedHeightPx: currentHeight
    });
  }

  const truncated = allSlices.length > maxSlices;
  const slices = truncated ? allSlices.slice(0, maxSlices) : allSlices;
  const warning = truncated
    ? `对话较长（共 ${allSlices.length} 段），已按上限截取前 ${maxSlices} 张长图，可通过轮次范围分段导出其余部分。`
    : '';
  return { slices, totalTurns, selectedRange, truncated, warning };
}

function exportConversationLongImageHtml(turns = [], meta = {}) {
  const title = String(meta.title || meta.cascadeId || 'Antigravity Conversation').trim();
  const expandThinking = Boolean(meta.expandThinking);
  const expandCodeBlocks = meta.expandCodeBlocks !== false;
  const sliceIndex = Number.isFinite(Number(meta.sliceIndex)) ? Math.max(0, Math.floor(Number(meta.sliceIndex))) : 0;
  const totalSlices = Number.isFinite(Number(meta.totalSlices)) ? Math.max(1, Math.floor(Number(meta.totalSlices))) : 1;
  const widthPx = Number.isFinite(Number(meta.width)) ? Math.max(480, Math.floor(Number(meta.width))) : LONG_IMAGE_WIDTH;
  const exportedAt = (meta.date instanceof Date ? meta.date : new Date()).toISOString().slice(0, 19).replace('T', ' ');

  const metaPills = [];
  if (meta.cascadeId) {
    const shortId = String(meta.cascadeId).length > 16 ? `${String(meta.cascadeId).slice(0, 12)}…` : String(meta.cascadeId);
    metaPills.push(`<span class="meta-pill">Session <code>${escapeHtml(shortId)}</code></span>`);
  }
  if (turns.length > 0) {
    const firstTurn = turns[0].turnNumber;
    const lastTurn = turns[turns.length - 1].turnNumber;
    const totalTurns = Number(meta.totalTurns) || lastTurn;
    metaPills.push(`<span class="meta-pill">Turns ${firstTurn}-${lastTurn} / ${totalTurns}</span>`);
  }
  if (totalSlices > 1) {
    metaPills.push(`<span class="meta-pill meta-pill-accent">Part ${sliceIndex + 1}/${totalSlices}</span>`);
  }
  metaPills.push(`<span class="meta-pill">${escapeHtml(exportedAt)}</span>`);

  const turnHtml = [];
  for (const turn of (Array.isArray(turns) ? turns : [])) {
    if (!turn) continue;
    if (turn.role === 'user') {
      turnHtml.push(
        `<section class="turn turn-user">` +
        `<header class="turn-head"><span class="role-badge role-user">Turn ${turn.turnNumber} · User</span></header>` +
        `<div class="turn-body">${renderMarkdownBlockToHtml(turn.text, { expandCodeBlocks })}</div>` +
        `</section>`
      );
    } else if (turn.role === 'assistant') {
      let thinkingBlock = '';
      if (turn.thinking) {
        if (expandThinking) {
          thinkingBlock = `<div class="thinking-box thinking-expanded"><div class="thinking-label">Thinking · 已展开</div><div class="thinking-body">${renderMarkdownBlockToHtml(turn.thinking, { expandCodeBlocks })}</div></div>`;
        } else {
          thinkingBlock = `<div class="thinking-box thinking-collapsed"><span class="thinking-label">Thinking · 已折叠 (${turn.thinking.length} 字)</span></div>`;
        }
      }
      turnHtml.push(
        `<section class="turn turn-assistant">` +
        `<header class="turn-head"><span class="role-badge role-assistant">Turn ${turn.turnNumber} · Assistant</span></header>` +
        `${thinkingBlock}` +
        `<div class="turn-body">${renderMarkdownBlockToHtml(turn.text, { expandCodeBlocks })}</div>` +
        `</section>`
      );
    }
  }

  return `<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; width: ${widthPx}px; background: #f4f4f6; color: #18181b; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Microsoft YaHei", sans-serif; font-size: 14px; line-height: 1.65; }
    .card-shell { width: ${widthPx}px; padding: 28px; background: linear-gradient(180deg, #faf9ff 0%, #f4f4f6 100%); }
    .card { background: #ffffff; border: 1px solid #e4e4e7; border-radius: 16px; padding: 26px 28px; box-shadow: 0 10px 30px rgba(24, 24, 27, 0.08); }
    .doc-header { padding-bottom: 16px; margin-bottom: 20px; border-bottom: 1px solid #e4e4e7; }
    .doc-brand { font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #7c3aed; margin-bottom: 6px; }
    .doc-title { margin: 0 0 10px 0; font-size: 21px; font-weight: 700; color: #18181b; }
    .doc-meta { display: flex; flex-wrap: wrap; gap: 8px; font-size: 11.5px; color: #52525b; }
    .meta-pill { padding: 3px 10px; border-radius: 999px; background: #f4f4f5; border: 1px solid #e4e4e7; }
    .meta-pill-accent { background: rgba(167, 139, 250, 0.16); color: #6d28d9; border-color: rgba(167, 139, 250, 0.45); font-weight: 600; }
    .turn { margin-bottom: 16px; padding: 15px 18px; border-radius: 12px; border: 1px solid #e4e4e7; background: #ffffff; }
    .turn-user { background: #fafafa; border-left: 3px solid #a78bfa; }
    .turn-head { margin-bottom: 8px; }
    .role-badge { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 11px; font-weight: 600; background: #f4f4f5; color: #3f3f46; border: 1px solid #e4e4e7; }
    .role-user { background: #7c3aed; color: #ffffff; border-color: #7c3aed; }
    .turn-body p { margin: 0 0 9px 0; }
    .turn-body p:last-child { margin-bottom: 0; }
    .turn-body h1, .turn-body h2, .turn-body h3, .turn-body h4 { margin: 12px 0 6px 0; line-height: 1.35; }
    .turn-body ul, .turn-body ol { margin: 6px 0 10px 0; padding-left: 22px; }
    .turn-body blockquote { margin: 8px 0; padding: 6px 12px; border-left: 3px solid #a78bfa; color: #52525b; background: #faf9ff; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 12.5px; padding: 1px 5px; border-radius: 5px; background: #f4f4f5; }
    pre { margin: 10px 0; padding: 12px 14px; border-radius: 8px; background: #f4f4f5; border: 1px solid #e4e4e7; white-space: pre-wrap; word-break: break-word; }
    pre.code-folded { border-style: dashed; border-color: #a78bfa; }
    pre code { padding: 0; background: transparent; }
    .thinking-box { margin: 8px 0 10px 0; padding: 8px 12px; border-radius: 8px; border: 1px dashed #d4d4d8; background: #fafafa; }
    .thinking-label { font-size: 11.5px; font-weight: 600; color: #71717a; }
    .thinking-body { margin-top: 6px; font-size: 13px; color: #52525b; }
    .card-footer { margin-top: 18px; padding-top: 12px; border-top: 1px solid #e4e4e7; display: flex; justify-content: space-between; font-size: 11px; color: #71717a; }
  </style>
</head>
<body>
  <div class="card-shell">
    <main class="card">
      <header class="doc-header">
        <div class="doc-brand">Antigravity · Conversation Snapshot</div>
        <h1 class="doc-title">${escapeHtml(title)}</h1>
        <div class="doc-meta">${metaPills.join('')}</div>
      </header>
      ${turnHtml.join('\n      ') || '<p style="color:#71717a;">(Empty conversation)</p>'}
      <footer class="card-footer">
        <span>Generated by @agy-daddy/plugin-chat-nav</span>
        <span>${expandCodeBlocks ? '代码块已展开' : '长代码块已折叠'} · ${expandThinking ? '思考块已展开' : '思考块已折叠'}</span>
      </footer>
    </main>
  </div>
</body>
</html>
`;
}

function buildSliceFilePath(basePath, sliceIndex = 0, totalSlices = 1) {
  const clean = ensureFileExtension(basePath, 'png');
  if (!clean || totalSlices <= 1) return clean;
  const parsed = path.parse(clean);
  return path.join(parsed.dir, `${parsed.name}-part-${sliceIndex + 1}${parsed.ext || '.png'}`);
}

function isValidPngBuffer(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 24 && Buffer.compare(buf.subarray(0, 8), PNG_SIGNATURE) === 0;
}

function decodePreRenderedPng(raw) {
  if (!raw) return null;
  if (Buffer.isBuffer(raw)) return isValidPngBuffer(raw) ? raw : null;
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/^data:image\/png;base64,/i, '').trim();
    if (!cleaned) return null;
    try {
      const buf = Buffer.from(cleaned, 'base64');
      return isValidPngBuffer(buf) ? buf : null;
    } catch {
      return null;
    }
  }
  return null;
}

let crcTable = null;
function crc32(buf) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const payload = Buffer.isBuffer(data) ? data : Buffer.alloc(0);
  const lenBuf = Buffer.allocUnsafe(4);
  lenBuf.writeUInt32BE(payload.length, 0);
  const crcBuf = Buffer.allocUnsafe(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, payload])), 0);
  return Buffer.concat([lenBuf, typeBuf, payload, crcBuf]);
}

function buildMinimalPngBuffer(width = LONG_IMAGE_WIDTH, height = 320) {
  const w = Math.max(16, Math.min(2400, Math.floor(Number(width) || LONG_IMAGE_WIDTH)));
  const h = Math.max(16, Math.min(MAX_SLICE_HEIGHT_PX, Math.floor(Number(height) || 320)));
  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = 1 + w * 3;
  const raw = Buffer.allocUnsafe(stride * h);
  for (let y = 0; y < h; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0;
    const isHeaderBand = y < 56;
    const isBorder = y === 0 || y === h - 1;
    for (let x = 0; x < w; x++) {
      const px = rowStart + 1 + x * 3;
      if (isBorder || x === 0 || x === w - 1) {
        raw[px] = 228;
        raw[px + 1] = 228;
        raw[px + 2] = 231;
      } else if (isHeaderBand) {
        raw[px] = 167;
        raw[px + 1] = 139;
        raw[px + 2] = 250;
      } else {
        raw[px] = 250;
        raw[px + 1] = 250;
        raw[px + 2] = 252;
      }
    }
  }
  const compressed = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    PNG_SIGNATURE,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0))
  ]);
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function inspectPngNonBackgroundRatio(pngBuf, opts = {}) {
  if (!isValidPngBuffer(pngBuf)) {
    return { valid: false, reason: 'INVALID_PNG_SIGNATURE', width: 0, height: 0, sampledPixels: 0, nonBgPixels: 0, ratio: 0 };
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];
  while (offset + 8 <= pngBuf.length) {
    const len = pngBuf.readUInt32BE(offset);
    const type = pngBuf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > pngBuf.length) break;
    const data = pngBuf.subarray(dataStart, dataEnd);
    if (type === 'IHDR' && data.length >= 13) {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }
  if (!width || !height || bitDepth !== 8 || (colorType !== 2 && colorType !== 6) || idatChunks.length === 0) {
    return { valid: false, reason: 'UNSUPPORTED_PNG_FORMAT', width, height, sampledPixels: 0, nonBgPixels: 0, ratio: 0 };
  }

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  let raw;
  try {
    raw = zlib.inflateSync(Buffer.concat(idatChunks));
  } catch {
    return { valid: false, reason: 'INFLATE_FAILED', width, height, sampledPixels: 0, nonBgPixels: 0, ratio: 0 };
  }
  if (raw.length < (stride + 1) * height) {
    return { valid: false, reason: 'TRUNCATED_IMAGE_DATA', width, height, sampledPixels: 0, nonBgPixels: 0, ratio: 0 };
  }

  const headerRows = Number.isFinite(Number(opts.skipTopRows)) ? Math.max(0, Math.floor(Number(opts.skipTopRows))) : 60;
  const startY = height <= headerRows ? 0 : Math.min(height, headerRows);
  const stepX = Math.max(1, Math.floor(Number(opts.stepX) || 2));
  const stepY = Math.max(1, Math.floor(Number(opts.stepY) || 2));
  const bgColors = Array.isArray(opts.bgColors) ? opts.bgColors : [
    [255, 255, 255],
    [250, 250, 252],
    [244, 244, 246],
    [250, 249, 255],
    [228, 228, 231]
  ];
  const tolerance = Number.isFinite(Number(opts.tolerance)) ? Number(opts.tolerance) : 14;

  let prevRow = Buffer.alloc(stride);
  let curRow = Buffer.alloc(stride);
  let sampledPixels = 0;
  let nonBgPixels = 0;

  for (let y = 0; y < height; y++) {
    const rowOffset = y * (stride + 1);
    const filterType = raw[rowOffset];
    for (let i = 0; i < stride; i++) {
      const x = raw[rowOffset + 1 + i];
      const a = i >= bpp ? curRow[i - bpp] : 0;
      const b = prevRow[i];
      const c = i >= bpp ? prevRow[i - bpp] : 0;
      let val = x;
      if (filterType === 1) val = (x + a) & 0xff;
      else if (filterType === 2) val = (x + b) & 0xff;
      else if (filterType === 3) val = (x + ((a + b) >> 1)) & 0xff;
      else if (filterType === 4) val = (x + paethPredictor(a, b, c)) & 0xff;
      curRow[i] = val;
    }

    if (y >= startY && (y - startY) % stepY === 0) {
      for (let x = 0; x < width; x += stepX) {
        const px = x * bpp;
        const r = curRow[px];
        const g = curRow[px + 1];
        const b = curRow[px + 2];
        sampledPixels++;
        const isBg = bgColors.some(([br, bg, bb]) =>
          Math.abs(r - br) <= tolerance && Math.abs(g - bg) <= tolerance && Math.abs(b - bb) <= tolerance
        );
        if (!isBg) nonBgPixels++;
      }
    }
    const swap = prevRow;
    prevRow = curRow;
    curRow = swap;
  }

  return {
    valid: true,
    width,
    height,
    sampledPixels,
    nonBgPixels,
    ratio: sampledPixels > 0 ? nonBgPixels / sampledPixels : 0
  };
}

function assertValidNonBlankPngBuffer(buf, opts = {}) {
  if (!isValidPngBuffer(buf)) {
    throw new Error('PNG_RENDER_FAILED: 无效 PNG 数据');
  }
  const inspected = inspectPngNonBackgroundRatio(buf, opts);
  if (!inspected.valid) {
    throw new Error(`PNG_RENDER_FAILED: PNG 像素校验未通过（${inspected.reason || '不支持的 PNG 格式或数据损坏'}）`);
  }
  if (inspected.nonBgPixels <= 0) {
    throw new Error('PNG_RENDER_FAILED: PNG 渲染结果为空白图像');
  }
  return inspected;
}

async function renderHtmlToPngBuffer(html, opts = {}) {
  const width = Number.isFinite(Number(opts.width)) ? Math.max(480, Math.floor(Number(opts.width))) : LONG_IMAGE_WIDTH;
  const fallbackHeight = Number.isFinite(Number(opts.height))
    ? Math.max(320, Math.min(16000, Math.floor(Number(opts.height))))
    : 1200;

  const customRenderer = typeof opts.pngRenderer === 'function'
    ? opts.pngRenderer
    : (isTestEnv() && typeof globalThis.__AGY_TEST_PNG_RENDERER__ === 'function' ? globalThis.__AGY_TEST_PNG_RENDERER__ : null);

  if (customRenderer) {
    const customBuf = await customRenderer(html, { ...opts, width, height: fallbackHeight });
    const outBuf = Buffer.isBuffer(customBuf) ? customBuf : Buffer.from(customBuf || '');
    assertValidNonBlankPngBuffer(outBuf, opts);
    return outBuf;
  }

  const preRendered = decodePreRenderedPng(opts.preRenderedPng);
  if (preRendered) {
    assertValidNonBlankPngBuffer(preRendered, opts);
    return preRendered;
  }

  const execFn = typeof opts.execFileFn === 'function' ? opts.execFileFn : runExecFile;
  const useSystemBrowser = (!isTestEnv() || typeof opts.execFileFn === 'function') && opts.allowSystemPng !== false;

  if (useSystemBrowser) {
    const chromeBin = findHeadlessChromeBinary(opts.chromeBin);
    if (!chromeBin) {
      throw new Error('PNG_RENDERER_UNAVAILABLE: 未找到可用的 Chrome/Edge/Chromium 无头浏览器，无法导出 PNG 长图（可安装 Chrome 或设置 AGY_DADDY_PDF_CHROME）');
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cnav-png-'));
    const tmpHtml = path.join(tmpDir, 'export.html');
    const measureHtmlPath = path.join(tmpDir, 'measure.html');
    const tmpPng = path.join(tmpDir, 'export.png');
    try {
      const htmlStr = String(html || '');
      fs.writeFileSync(tmpHtml, htmlStr, 'utf8');

      const measureScript = '<script>document.documentElement.setAttribute("data-card-height", String(Math.ceil((document.querySelector(".card-shell")||document.body).getBoundingClientRect().height)));</script></body>';
      const measureHtml = htmlStr.includes('</body>') ? htmlStr.replace('</body>', measureScript) : `${htmlStr}${measureScript}`;
      fs.writeFileSync(measureHtmlPath, measureHtml, 'utf8');

      const measureMaxBuffer = Number.isFinite(Number(opts.measureMaxBuffer)) && Number(opts.measureMaxBuffer) > 0
        ? Math.floor(Number(opts.measureMaxBuffer))
        : 32 * 1024 * 1024;
      let targetHeight = 0;
      let measureDetail = '';
      for (const headlessFlag of ['--headless=new', '--headless']) {
        const domRes = await execFn(chromeBin, [
          headlessFlag,
          '--disable-gpu',
          '--no-sandbox',
          `--window-size=${width},800`,
          '--dump-dom',
          pathToFileURL(measureHtmlPath).href
        ], { timeout: 30000, maxBuffer: measureMaxBuffer });
        if (domRes && domRes.ok && domRes.stdout) {
          const match = String(domRes.stdout).match(/data-card-height="(\d+)"/);
          if (match && Number(match[1]) > 0) {
            targetHeight = Math.max(320, Math.min(16000, Number(match[1])));
            break;
          }
          measureDetail = '未从 --dump-dom 输出读取到有效 data-card-height';
        } else {
          measureDetail = String(domRes?.stderr || domRes?.error || '无头浏览器执行失败').trim();
          if (/maxBuffer/i.test(measureDetail)) break;
        }
      }
      if (!targetHeight) {
        throw new Error(`PNG_HEIGHT_MEASURE_FAILED: 无法通过无头浏览器测量长图实际高度（${(measureDetail || '未知错误').slice(0, 160)}）`);
      }

      const attempts = [
        ['--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', `--window-size=${width},${targetHeight}`, `--screenshot=${tmpPng}`, pathToFileURL(tmpHtml).href],
        ['--headless', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', `--window-size=${width},${targetHeight}`, `--screenshot=${tmpPng}`, pathToFileURL(tmpHtml).href]
      ];
      let lastDetail = '';
      for (const args of attempts) {
        const res = await execFn(chromeBin, args, { timeout: 45000, maxBuffer: 16 * 1024 * 1024 });
        if (res && res.ok && fs.existsSync(tmpPng)) {
          const buf = fs.readFileSync(tmpPng);
          try {
            assertValidNonBlankPngBuffer(buf, opts);
            return buf;
          } catch (checkErr) {
            lastDetail = checkErr.message;
          }
        } else {
          lastDetail = String(res?.stderr || res?.error || '').trim();
        }
      }
      throw new Error(`PNG_RENDER_FAILED: 无头浏览器截屏失败${lastDetail ? `（${lastDetail.slice(0, 160)}）` : ''}`);
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
  }

  if (isTestEnv() && opts.allowStubPng === true) {
    return buildMinimalPngBuffer(width, fallbackHeight);
  }
  throw new Error('PNG_RENDERER_UNAVAILABLE: 未检测到可用 PNG 渲染器，拒绝输出空白占位图');
}

function exportConversationHtml(steps = [], meta = {}) {
  const title = String(meta.title || meta.cascadeId || 'Antigravity Conversation').trim();
  const expandThinking = Boolean(meta.expandThinking);
  const metaPills = [];
  if (meta.cascadeId) metaPills.push(`<span class="meta-pill">Session ID: <code>${escapeHtml(meta.cascadeId)}</code></span>`);
  if (meta.model) metaPills.push(`<span class="meta-pill">Model: <code>${escapeHtml(meta.model)}</code></span>`);
  const exportedAt = (meta.date instanceof Date ? meta.date : new Date()).toISOString();
  metaPills.push(`<span class="meta-pill">Exported: <code>${escapeHtml(exportedAt)}</code></span>`);

  const turnHtml = [];
  for (let i = 0; i < (Array.isArray(steps) ? steps.length : 0); i++) {
    const s = steps[i] || {};
    if (s.userInput) {
      const text = s.userInput.userResponse || (s.userInput.items || []).map((it) => it.text || '').join('\n');
      turnHtml.push(
        `<section class="turn turn-user">` +
        `<header class="turn-head"><span class="role-badge role-user">Turn ${i + 1} · User</span></header>` +
        `<div class="turn-body">${renderMarkdownBlockToHtml(String(text || '').trim())}</div>` +
        `</section>`
      );
    } else if (s.plannerResponse) {
      const thinking = String(s.plannerResponse.thinking || '').trim();
      const resp = String(s.plannerResponse.modifiedResponse || s.plannerResponse.response || '').trim();
      const detailsAttrs = expandThinking ? 'class="thinking-box" open' : 'class="thinking-box"';
      const thinkingBlock = thinking
        ? `<details ${detailsAttrs}><summary>Thinking</summary><div class="thinking-body">${renderMarkdownBlockToHtml(thinking)}</div></details>`
        : '';
      turnHtml.push(
        `<section class="turn turn-assistant">` +
        `<header class="turn-head"><span class="role-badge role-assistant">Turn ${i + 1} · Assistant</span></header>` +
        `${thinkingBlock}` +
        `<div class="turn-body">${renderMarkdownBlockToHtml(resp)}</div>` +
        `</section>`
      );
    }
  }

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <style>
    :root {
      color-scheme: light;
      --bg: #ffffff;
      --surface: #f8fafc;
      --border: #e4e4e7;
      --text: #18181b;
      --muted: #71717a;
      --code-bg: #f4f4f5;
      --accent: #3f3f46;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 32px 20px;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Microsoft YaHei", sans-serif;
      font-size: 14px;
      line-height: 1.65;
    }
    main { max-width: 860px; margin: 0 auto; }
    .doc-header { padding-bottom: 18px; margin-bottom: 24px; border-bottom: 1px solid var(--border); }
    .doc-title { margin: 0 0 10px 0; font-size: 22px; font-weight: 700; color: var(--text); }
    .doc-meta { display: flex; flex-wrap: wrap; gap: 8px; font-size: 12px; color: var(--muted); }
    .meta-pill { padding: 3px 9px; border-radius: 999px; background: var(--code-bg); border: 1px solid var(--border); }
    .turn {
      margin-bottom: 18px;
      padding: 16px 18px;
      border-radius: 12px;
      border: 1px solid var(--border);
      background: var(--bg);
      break-inside: avoid;
    }
    .turn-user { background: var(--surface); }
    .turn-head { margin-bottom: 10px; }
    .role-badge {
      display: inline-block;
      padding: 2px 9px;
      border-radius: 999px;
      font-size: 11.5px;
      font-weight: 600;
      background: var(--code-bg);
      color: var(--accent);
      border: 1px solid var(--border);
    }
    .role-user { background: #18181b; color: #ffffff; border-color: #18181b; }
    .turn-body p { margin: 0 0 10px 0; }
    .turn-body p:last-child { margin-bottom: 0; }
    .turn-body h1, .turn-body h2, .turn-body h3, .turn-body h4 { margin: 14px 0 8px 0; line-height: 1.35; }
    .turn-body ul, .turn-body ol { margin: 6px 0 10px 0; padding-left: 22px; }
    .turn-body blockquote {
      margin: 8px 0;
      padding: 6px 12px;
      border-left: 3px solid var(--border);
      color: var(--muted);
      background: var(--surface);
    }
    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 12.5px;
      padding: 1px 5px;
      border-radius: 5px;
      background: var(--code-bg);
    }
    pre {
      margin: 10px 0;
      padding: 12px 14px;
      border-radius: 8px;
      background: var(--code-bg);
      border: 1px solid var(--border);
      overflow-x: auto;
      white-space: pre-wrap;
      word-break: break-word;
    }
    pre code { padding: 0; background: transparent; }
    .thinking-box {
      margin: 8px 0 12px 0;
      padding: 8px 12px;
      border-radius: 8px;
      border: 1px dashed var(--border);
      background: var(--surface);
    }
    .thinking-box summary { cursor: pointer; font-size: 12px; font-weight: 600; color: var(--muted); }
    .thinking-body { margin-top: 8px; font-size: 13px; color: var(--muted); }
    a { color: #27272a; text-decoration: underline; }
    @media print {
      body { padding: 0; }
      .turn { border-color: #d4d4d8; break-inside: auto; }
      .thinking-box { break-inside: auto; }
      pre { page-break-inside: avoid; }
    }
  </style>
</head>
<body>
  <main>
    <header class="doc-header">
      <h1 class="doc-title">${escapeHtml(title)}</h1>
      <div class="doc-meta">${metaPills.join('')}</div>
    </header>
    ${turnHtml.join('\n    ') || '<p style="color:#71717a;">(Empty conversation)</p>'}
  </main>
</body>
</html>
`;
}

function escapePdfLiteral(str) {
  return String(str ?? '')
    .replace(/[^\x20-\x7e]/g, '?')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function buildMinimalPdfBuffer(text = '', meta = {}) {
  const titleLine = String(meta.title || meta.cascadeId || 'Antigravity Conversation').trim();
  const rawText = String(text || '').replace(/\r\n/g, '\n');
  const rawLines = rawText ? rawText.split('\n') : [titleLine];
  const wrapped = [];
  for (const line of rawLines) {
    if (!line) {
      wrapped.push('');
      continue;
    }
    for (let i = 0; i < line.length; i += 88) {
      wrapped.push(line.slice(i, i + 88));
    }
  }
  const linesPerPage = 46;
  const pages = [];
  for (let i = 0; i < wrapped.length; i += linesPerPage) {
    pages.push(wrapped.slice(i, i + linesPerPage));
  }
  if (pages.length === 0) pages.push([titleLine]);

  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length;
  };

  const catalogId = addObj('');
  const pagesId = addObj('');
  const fontId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const pageIds = [];

  for (const pageLines of pages) {
    const streamCmds = ['BT', '/F1 10 Tf', '48 760 Td', '14 TL'];
    for (let i = 0; i < pageLines.length; i++) {
      const lit = escapePdfLiteral(pageLines[i]);
      if (i === 0) streamCmds.push(`(${lit}) Tj`);
      else streamCmds.push(`T* (${lit}) Tj`);
    }
    streamCmds.push('ET');
    const streamStr = streamCmds.join('\n');
    const contentId = addObj(`<< /Length ${Buffer.byteLength(streamStr, 'utf8')} >>\nstream\n${streamStr}\nendstream`);
    const pageId = addObj(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`);
    pageIds.push(pageId);
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  const chunks = ['%PDF-1.4\n'];
  const offsets = [0];
  let byteLen = Buffer.byteLength(chunks[0], 'utf8');
  for (let i = 0; i < objects.length; i++) {
    offsets.push(byteLen);
    const entry = `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
    chunks.push(entry);
    byteLen += Buffer.byteLength(entry, 'utf8');
  }
  const xrefPos = byteLen;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i < offsets.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  xrefLines.push(`trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);
  chunks.push(xrefLines.join(''));
  return Buffer.from(chunks.join(''), 'utf8');
}

function runExecFile(cmd, args = [], opts = {}) {
  const maxBuffer = Number.isFinite(Number(opts.maxBuffer)) && Number(opts.maxBuffer) > 0
    ? Math.floor(Number(opts.maxBuffer))
    : 16 * 1024 * 1024;
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: opts.timeout || 60000, maxBuffer, env: opts.env || process.env }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        code: err?.code ?? 0,
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
        error: err?.message || ''
      });
    });
  });
}

function findHeadlessChromeBinary(customBin = '') {
  const candidates = [
    customBin,
    process.env.AGY_DADDY_PDF_CHROME,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/Applications/Arc.app/Contents/MacOS/Arc',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  ].filter(Boolean);
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {}
  }
  return '';
}

async function renderHtmlToPdfBuffer(html, opts = {}) {
  if (typeof opts.pdfRenderer === 'function') {
    const customBuf = await opts.pdfRenderer(html, opts);
    return Buffer.isBuffer(customBuf) ? customBuf : Buffer.from(customBuf || '');
  }

  if (!isTestEnv() && opts.allowSystemPdf !== false) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cnav-pdf-'));
    const tmpHtml = path.join(tmpDir, 'export.html');
    const tmpPdf = path.join(tmpDir, 'export.pdf');
    try {
      fs.writeFileSync(tmpHtml, String(html || ''), 'utf8');
      const chromeBin = findHeadlessChromeBinary(opts.chromeBin);
      if (chromeBin) {
        const res = await runExecFile(chromeBin, [
          '--headless',
          '--disable-gpu',
          '--no-sandbox',
          '--no-pdf-header-footer',
          `--print-to-pdf=${tmpPdf}`,
          pathToFileURL(tmpHtml).href
        ], { timeout: 45000 });
        if (res.ok && fs.existsSync(tmpPdf)) {
          const buf = fs.readFileSync(tmpPdf);
          if (buf.length > 0 && buf.subarray(0, 5).toString('ascii') === '%PDF-') {
            return buf;
          }
        }
      }

      if (process.platform === 'darwin' && fs.existsSync('/usr/sbin/cupsfilter')) {
        const res = await runExecFile('/usr/sbin/cupsfilter', ['-m', 'application/pdf', tmpHtml], { timeout: 30000 });
        if (res.ok && res.stdout && res.stdout.startsWith('%PDF-')) {
          return Buffer.from(res.stdout, 'binary');
        }
      }
    } catch {} finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
  }

  return buildMinimalPdfBuffer(opts.plainText || '', opts.meta || {});
}

function isUserCancelledOsascript(res) {
  const detail = `${res?.stderr || ''} ${res?.error || ''}`;
  return /\(-128\)|\bUser canceled\b/i.test(detail);
}

async function openSaveFileDialog(opts = {}) {
  const format = normalizeExportFormat(opts.format || 'md');
  const defaultName = String(opts.defaultName || buildExportFilename({ format })).trim();
  const defaultDir = expandHomePath(opts.defaultDir || '') || path.join(os.homedir(), 'Downloads');
  const promptText = String(opts.title || '导出对话记录').trim();

  if (typeof opts.saveDialogFn === 'function') {
    const res = await opts.saveDialogFn({ defaultDir, defaultName, format, title: promptText });
    if (res && res.ok === false) {
      return { ok: false, cancelled: false, path: '', error: String(res.error || '无法打开保存对话框') };
    }
    if (!res || res.cancelled || !res.path) {
      return { ok: true, cancelled: true, path: '' };
    }
    return { ok: true, cancelled: false, path: ensureFileExtension(expandHomePath(res.path), format) };
  }

  if (isTestEnv()) {
    const testResult = String(process.env.AGY_DADDY_TEST_SAVE_DIALOG_RESULT || '').trim();
    if (!testResult || testResult === '__CANCEL__') {
      return { ok: true, cancelled: true, path: '' };
    }
    return { ok: true, cancelled: false, path: ensureFileExtension(expandHomePath(testResult), format) };
  }

  const platform = opts.platform || process.platform;
  if (platform === 'darwin') {
    const hasDir = defaultDir && fs.existsSync(defaultDir);
    const script = hasDir
      ? [
          'on run argv',
          '  set pTitle to item 1 of argv',
          '  set pName to item 2 of argv',
          '  set pDir to item 3 of argv',
          '  tell current application to activate',
          '  return POSIX path of (choose file name with prompt pTitle default name pName default location ((POSIX file pDir) as alias))',
          'end run'
        ].join('\n')
      : [
          'on run argv',
          '  set pTitle to item 1 of argv',
          '  set pName to item 2 of argv',
          '  tell current application to activate',
          '  return POSIX path of (choose file name with prompt pTitle default name pName)',
          'end run'
        ].join('\n');
    const args = ['-e', script, '--', promptText, defaultName];
    if (hasDir) args.push(defaultDir);
    const res = await runExecFile('osascript', args, { timeout: 120000 });
    if (!res.ok) {
      if (isUserCancelledOsascript(res)) {
        return { ok: true, cancelled: true, path: '' };
      }
      return { ok: false, cancelled: false, path: '', error: (res.stderr || res.error || '无法打开保存对话框').trim() };
    }
    const picked = res.stdout.trim();
    return picked
      ? { ok: true, cancelled: false, path: ensureFileExtension(picked, format) }
      : { ok: true, cancelled: true, path: '' };
  }

  if (platform === 'win32') {
    const filterMap = {
      md: 'Markdown (*.md)|*.md|All files (*.*)|*.*',
      png: 'PNG Image (*.png)|*.png|All files (*.*)|*.*',
      html: 'HTML (*.html)|*.html|All files (*.*)|*.*',
      pdf: 'PDF (*.pdf)|*.pdf|All files (*.*)|*.*'
    };
    const psScript = [
      'Add-Type -AssemblyName System.Windows.Forms',
      '$f = New-Object System.Windows.Forms.SaveFileDialog',
      '$f.Title = $env:AGY_DLG_TITLE',
      '$f.FileName = $env:AGY_DLG_NAME',
      'if ($env:AGY_DLG_DIR -and (Test-Path $env:AGY_DLG_DIR)) { $f.InitialDirectory = $env:AGY_DLG_DIR }',
      '$f.Filter = $env:AGY_DLG_FILTER',
      'if ($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $f.FileName }'
    ].join('; ');
    const res = await runExecFile('powershell.exe', ['-NoProfile', '-Command', psScript], {
      timeout: 120000,
      env: {
        ...process.env,
        AGY_DLG_TITLE: promptText,
        AGY_DLG_NAME: defaultName,
        AGY_DLG_DIR: defaultDir,
        AGY_DLG_FILTER: filterMap[format] || filterMap.md
      }
    });
    const picked = res.ok ? res.stdout.trim() : '';
    return picked
      ? { ok: true, cancelled: false, path: ensureFileExtension(picked, format) }
      : { ok: true, cancelled: true, path: '' };
  }

  const initialFile = path.join(defaultDir, defaultName);
  const zen = await runExecFile('zenity', ['--file-selection', '--save', '--confirm-overwrite', `--title=${promptText}`, `--filename=${initialFile}`], { timeout: 120000 });
  if (zen.ok && zen.stdout.trim()) {
    return { ok: true, cancelled: false, path: ensureFileExtension(zen.stdout.trim(), format) };
  }
  const kd = await runExecFile('kdialog', ['--getsavefilename', initialFile, `*.${format}`], { timeout: 120000 });
  if (kd.ok && kd.stdout.trim()) {
    return { ok: true, cancelled: false, path: ensureFileExtension(kd.stdout.trim(), format) };
  }
  return { ok: true, cancelled: true, path: '' };
}

async function openDirectoryDialog(opts = {}) {
  const defaultDir = expandHomePath(opts.defaultDir || '') || path.join(os.homedir(), 'Downloads');
  const promptText = String(opts.title || '选择默认导出保存文件夹').trim();

  if (typeof opts.dirPickerFn === 'function') {
    const res = await opts.dirPickerFn({ defaultDir, title: promptText });
    if (res && res.ok === false) {
      return { ok: false, cancelled: false, path: '', error: String(res.error || '无法打开文件夹选择对话框') };
    }
    if (!res || res.cancelled || !res.path) {
      return { ok: true, cancelled: true, path: '' };
    }
    return { ok: true, cancelled: false, path: expandHomePath(res.path) };
  }

  if (isTestEnv()) {
    const testResult = String(process.env.AGY_DADDY_TEST_DIR_DIALOG_RESULT || '').trim();
    if (!testResult || testResult === '__CANCEL__') {
      return { ok: true, cancelled: true, path: '' };
    }
    return { ok: true, cancelled: false, path: expandHomePath(testResult) };
  }

  const platform = opts.platform || process.platform;
  if (platform === 'darwin') {
    const hasDir = defaultDir && fs.existsSync(defaultDir);
    const script = hasDir
      ? [
          'on run argv',
          '  set pTitle to item 1 of argv',
          '  set pDir to item 2 of argv',
          '  tell current application to activate',
          '  return POSIX path of (choose folder with prompt pTitle default location ((POSIX file pDir) as alias))',
          'end run'
        ].join('\n')
      : [
          'on run argv',
          '  set pTitle to item 1 of argv',
          '  tell current application to activate',
          '  return POSIX path of (choose folder with prompt pTitle)',
          'end run'
        ].join('\n');
    const args = ['-e', script, '--', promptText];
    if (hasDir) args.push(defaultDir);
    const res = await runExecFile('osascript', args, { timeout: 120000 });
    if (!res.ok) {
      if (isUserCancelledOsascript(res)) {
        return { ok: true, cancelled: true, path: '' };
      }
      return { ok: false, cancelled: false, path: '', error: (res.stderr || res.error || '无法打开文件夹选择对话框').trim() };
    }
    const picked = res.stdout.trim().replace(/\/+$/, '');
    return picked
      ? { ok: true, cancelled: false, path: picked }
      : { ok: true, cancelled: true, path: '' };
  }

  if (platform === 'win32') {
    const psScript = [
      'Add-Type -AssemblyName System.Windows.Forms',
      '$d = New-Object System.Windows.Forms.FolderBrowserDialog',
      '$d.Description = $env:AGY_DLG_TITLE',
      'if ($env:AGY_DLG_DIR -and (Test-Path $env:AGY_DLG_DIR)) { $d.SelectedPath = $env:AGY_DLG_DIR }',
      'if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }'
    ].join('; ');
    const res = await runExecFile('powershell.exe', ['-NoProfile', '-Command', psScript], {
      timeout: 120000,
      env: { ...process.env, AGY_DLG_TITLE: promptText, AGY_DLG_DIR: defaultDir }
    });
    const picked = res.ok ? res.stdout.trim() : '';
    return picked ? { ok: true, cancelled: false, path: picked } : { ok: true, cancelled: true, path: '' };
  }

  const zen = await runExecFile('zenity', ['--file-selection', '--directory', `--title=${promptText}`, `--filename=${defaultDir}/`], { timeout: 120000 });
  if (zen.ok && zen.stdout.trim()) {
    return { ok: true, cancelled: false, path: zen.stdout.trim().replace(/\/+$/, '') };
  }
  const kd = await runExecFile('kdialog', ['--getexistingdirectory', defaultDir], { timeout: 120000 });
  if (kd.ok && kd.stdout.trim()) {
    return { ok: true, cancelled: false, path: kd.stdout.trim().replace(/\/+$/, '') };
  }
  return { ok: true, cancelled: true, path: '' };
}

module.exports = {
  EXPORT_FORMATS,
  LONG_IMAGE_WIDTH,
  MAX_SLICE_HEIGHT_PX,
  MAX_SLICES,
  FOLDED_CODE_PREVIEW_LINES,
  normalizeExportFormat,
  normalizeExportFormats,
  ensureFileExtension,
  getDefaultBrainDir,
  getDefaultBrainDirs,
  listBrainSessions,
  pickLatestCascadeId,
  sanitizeFilenamePart,
  buildExportFilename,
  normalizeDomMessagesToSteps,
  closeUnclosedCodeFences,
  extractConversationTurns,
  exportConversationMarkdown,
  exportConversationHtml,
  estimateTurnHeightPx,
  sliceStepsForLongImage,
  exportConversationLongImageHtml,
  buildSliceFilePath,
  isValidPngBuffer,
  decodePreRenderedPng,
  inspectPngNonBackgroundRatio,
  buildMinimalPngBuffer,
  renderHtmlToPngBuffer,
  buildMinimalPdfBuffer,
  renderHtmlToPdfBuffer,
  openSaveFileDialog,
  openDirectoryDialog
};
