'use strict';

const { HOST_TOGGLE_CSS, SHADOW_CSS } = require('./styles');
const zhCN = require('../locales/zh-CN.json');
const enUS = require('../locales/en.json');

const DEFAULT_ANCHOR_TIMEOUT_MS = 3000;
const HOVER_EXPAND_MS = 600;
const HEALTH_STATE_KEY = 'state:sidebar.health@1';

const ICON_CHEVRON_SVG = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 4l4 4-4 4"/></svg>';
const ICON_GRIP_SVG = '<svg width="10" height="12" viewBox="0 0 10 12" fill="currentColor" aria-hidden="true"><circle cx="3" cy="2.5" r="1"/><circle cx="7" cy="2.5" r="1"/><circle cx="3" cy="6" r="1"/><circle cx="7" cy="6" r="1"/><circle cx="3" cy="9.5" r="1"/><circle cx="7" cy="9.5" r="1"/></svg>';
const ICON_GROUP_SVG = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 5.5L8 2.5l6 3-6 3-6-3z"/><path d="M2 8.5l6 3 6-3"/><path d="M2 11.5l6 3 6-3"/></svg>';
const ICON_FOLDER_SVG = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 4.25A1.25 1.25 0 0 1 3.25 3h3l1.3 1.5h5.2A1.25 1.25 0 0 1 14 5.75v6A1.25 1.25 0 0 1 12.75 13h-9.5A1.25 1.25 0 0 1 2 11.75v-7.5z"/></svg>';
const ICON_WORKTREE_SVG = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="4" r="1.5"/><circle cx="5" cy="12" r="1.5"/><circle cx="11.5" cy="6.5" r="1.5"/><path d="M5 5.5v5"/><path d="M5 6.5c0-1 2-1.5 5-1.5"/></svg>';
const ICON_BRANCH_SVG = '<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="3.5" r="1.5"/><circle cx="5" cy="12.5" r="1.5"/><circle cx="11.5" cy="6.5" r="1.5"/><path d="M5 5v6M5 9c0-1.8 5-1 6.5-1"/></svg>';
const ICON_PLUS_SVG = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg>';
const ICON_MORE_SVG = '<svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3.5" cy="8" r="1.25"/><circle cx="8" cy="8" r="1.25"/><circle cx="12.5" cy="8" r="1.25"/></svg>';
const ICON_REFRESH_SVG = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 8a5.5 5.5 0 1 1-1.4-3.67"/><path d="M13.5 2.5v2.75h-2.75"/></svg>';
const ICON_CLOSE_SVG = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
const ICON_SETTINGS_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="2.2"/><path d="M8 1.75v1.3M8 12.95v1.3M3.58 3.58l.92.92M11.5 11.5l.92.92M1.75 8h1.3M12.95 8h1.3M3.58 12.42l.92-.92M11.5 4.5l.92-.92"/></svg>';
const ICON_SLIDERS_SVG = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"/><circle cx="5.5" cy="4.5" r="1.25" fill="currentColor"/><circle cx="10.5" cy="8" r="1.25" fill="currentColor"/><circle cx="6.5" cy="11.5" r="1.25" fill="currentColor"/></svg>';
const ICON_PIN_SVG = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.75 2.75l3.5 3.5-1.4 1.4-.75-.25-2.6 2.6.35 1.85-1.15 1.15-2.3-2.3L2.75 13.35 5.4 10.7l-2.3-2.3 1.15-1.15 1.85.35 2.6-2.6-.25-.75 1.3-1.5z"/></svg>';
const ICON_COPY_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.4"/><path d="M10.5 5.5V3.9A1.4 1.4 0 0 0 9.1 2.5H3.9A1.4 1.4 0 0 0 2.5 3.9v5.2a1.4 1.4 0 0 0 1.4 1.4h1.6"/></svg>';
const ICON_CONFIG_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="2.2"/><path d="M8 1.75v1.3M8 12.95v1.3M3.58 3.58l.92.92M11.5 11.5l.92.92M1.75 8h1.3M12.95 8h1.3M3.58 12.42l.92-.92M11.5 4.5l.92-.92"/></svg>';
const ICON_FINDER_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="1.5" y="1.5" width="13" height="13" rx="3" fill="#60a5fa"/><path d="M8 1.5h3.5A3 3 0 0 1 14.5 4.5v7a3 3 0 0 1-3 3H8c-1.1-2-1.4-4.2-1.1-6.5l1.5-.2-.8-2.2c.2-1.5.5-2.9.4-4.1z" fill="#3b82f6"/><circle cx="5.4" cy="6.3" r="0.8" fill="#18181b"/><circle cx="10.6" cy="6.3" r="0.8" fill="#18181b"/><path d="M5 10.1c.9 1 2 1.4 3 1.4s2.1-.4 3-1.4" stroke="#18181b" stroke-width="1.15" stroke-linecap="round"/></svg>';
const ICON_TRASH_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.75 4.25h10.5M6 4.25V2.75h4v1.5M4.5 4.25l.6 8.5a1.2 1.2 0 0 0 1.2 1.1h3.4a1.2 1.2 0 0 0 1.2-1.1l.6-8.5M6.75 6.75v4.5M9.25 6.75v4.5"/></svg>';
const ICON_PALETTE_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.5a5.5 5.5 0 1 0 0 11c.8 0 1.3-.5 1.3-1.2 0-.4-.2-.7-.2-1.1 0-.6.5-1.1 1.1-1.1h1.2a2.1 2.1 0 0 0 2.1-2.1A5.5 5.5 0 0 0 8 2.5z"/><circle cx="5.4" cy="7.1" r=".7" fill="currentColor" stroke="none"/><circle cx="7.4" cy="5.2" r=".7" fill="currentColor" stroke="none"/><circle cx="10.2" cy="5.6" r=".7" fill="currentColor" stroke="none"/></svg>';
const ICON_EDIT_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11.5 2.5l2 2-7.5 7.5-2.5.5.5-2.5 7.5-7.5z"/></svg>';
const ICON_WINDOW_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.25" y="3" width="11.5" height="10" rx="1.5"/><path d="M2.25 6h11.5"/></svg>';
const ICON_ARCHIVE_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2.5" width="12" height="3" rx="0.8"/><path d="M3 5.5v7a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-7"/><path d="M6.25 8.5h3.5"/></svg>';
const ICON_DRAFT_SVG = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3.5A1.5 1.5 0 0 1 4.5 2h7A1.5 1.5 0 0 1 13 3.5v6A1.5 1.5 0 0 1 11.5 11H6l-3 3V3.5z"/><path d="M8 5v3M6.5 6.5h3"/></svg>';

const PRESET_ENTITY_ICONS = Object.freeze([
  { id: 'folder', value: 'preset:folder', paths: '<path d="M2 4.5C2 3.67 2.67 3 3.5 3H6.7c.4 0 .78.18 1.03.5l.77 1c.15.19.38.3.62.3H12.5c.83 0 1.5.67 1.5 1.5v5.2c0 .83-.67 1.5-1.5 1.5h-9C2.67 13 2 12.33 2 11.5v-7z"/>' },
  { id: 'code', value: 'preset:code', paths: '<polyline points="5.5 4.5 2 8 5.5 11.5"/><polyline points="10.5 4.5 14 8 10.5 11.5"/><line x1="9" y1="3.5" x2="7" y2="12.5"/>' },
  { id: 'terminal', value: 'preset:terminal', paths: '<rect x="2" y="3" width="12" height="10" rx="1.8"/><polyline points="4.8 6.3 7 8 4.8 9.7"/><line x1="8.2" y1="9.8" x2="11.2" y2="9.8"/>' },
  { id: 'globe', value: 'preset:globe', paths: '<circle cx="8" cy="8" r="5.5"/><ellipse cx="8" cy="8" rx="2.4" ry="5.5"/><line x1="2.6" y1="8" x2="13.4" y2="8"/>' },
  { id: 'rocket', value: 'preset:rocket', paths: '<path d="M9.6 2.5c2.2-.2 3.9 1.5 3.7 3.7-.3 2.5-2.1 4.6-4.5 5.4L6.2 9c.8-2.4 2.9-4.2 3.4-6.5z"/><path d="M6.2 9L4 12l3-2.2"/><circle cx="9.8" cy="6.2" r="1"/>' },
  { id: 'layers', value: 'preset:layers', paths: '<polygon points="8 2.5 13.5 5.5 8 8.5 2.5 5.5 8 2.5"/><polyline points="2.5 8.2 8 11.2 13.5 8.2"/><polyline points="2.5 10.8 8 13.8 13.5 10.8"/>' },
  { id: 'cpu', value: 'preset:cpu', paths: '<rect x="4.5" y="4.5" width="7" height="7" rx="1"/><path d="M6.5 2.5v2M9.5 2.5v2M6.5 11.5v2M9.5 11.5v2M2.5 6.5h2M2.5 9.5h2M11.5 6.5h2M11.5 9.5h2"/>' },
  { id: 'database', value: 'preset:database', paths: '<ellipse cx="8" cy="4.2" rx="4.8" ry="1.8"/><path d="M3.2 4.2v7.6c0 1 2.15 1.8 4.8 1.8s4.8-.8 4.8-1.8V4.2"/><path d="M3.2 8c0 1 2.15 1.8 4.8 1.8s4.8-.8 4.8-1.8"/>' },
  { id: 'shield', value: 'preset:shield', paths: '<path d="M8 2.4L13 4.3v3.5c0 3.1-2.1 5.3-5 6.1-2.9-.8-5-3-5-6.1V4.3L8 2.4z"/>' },
  { id: 'flask', value: 'preset:flask', paths: '<path d="M6.2 2.6h3.6"/><path d="M6.8 2.6v3.3L3.6 12a1.2 1.2 0 001.05 1.8h6.7a1.2 1.2 0 001.05-1.8L9.2 5.9V2.6"/>' },
  { id: 'book', value: 'preset:book', paths: '<path d="M2.5 3.5h4.2c.7 0 1.3.6 1.3 1.3v8.4c0-.6-.5-1.1-1.1-1.1H2.5V3.5z"/><path d="M13.5 3.5H9.3c-.7 0-1.3.6-1.3 1.3v8.4c0-.6.5-1.1 1.1-1.1h4.4V3.5z"/>' },
  { id: 'sparkles', value: 'preset:sparkles', paths: '<path d="M8 2.2l1.1 3.2L12.3 6.5 9.1 7.6 8 10.8 6.9 7.6 3.7 6.5l3.2-1.1L8 2.2z"/><path d="M12.3 10.4l.5 1.3 1.3.5-1.3.5-.5 1.3-.5-1.3-1.3-.5 1.3-.5.5-1.3z"/>' },
  { id: 'package', value: 'preset:package', paths: '<polygon points="8 2.3 13.2 5.2 13.2 10.8 8 13.7 2.8 10.8 2.8 5.2 8 2.3"/><polyline points="2.8 5.2 8 8.1 13.2 5.2"/><line x1="8" y1="8.1" x2="8" y2="13.7"/>' },
  { id: 'briefcase', value: 'preset:briefcase', paths: '<rect x="2.4" y="4.8" width="11.2" height="8" rx="1.4"/><path d="M5.8 4.8V3.6c0-.6.5-1.1 1.1-1.1h2.2c.6 0 1.1.5 1.1 1.1v1.2"/><line x1="2.4" y1="8.3" x2="13.6" y2="8.3"/>' },
  { id: 'palette', value: 'preset:palette', paths: '<path d="M8 2.5a5.5 5.5 0 100 11c.8 0 1.3-.5 1.3-1.2 0-.4-.2-.7-.2-1.1 0-.6.5-1.1 1.1-1.1h1.2a2.1 2.1 0 002.1-2.1A5.5 5.5 0 008 2.5z"/><circle cx="5.4" cy="7.1" r=".7" fill="currentColor" stroke="none"/><circle cx="7.4" cy="5.2" r=".7" fill="currentColor" stroke="none"/><circle cx="10.2" cy="5.6" r=".7" fill="currentColor" stroke="none"/>' },
  { id: 'git', value: 'preset:git', paths: '<circle cx="5" cy="4.2" r="1.4"/><circle cx="5" cy="11.8" r="1.4"/><circle cx="11.2" cy="6.2" r="1.4"/><line x1="5" y1="5.6" x2="5" y2="10.4"/><path d="M5 8.5c0-1.4 1.3-2.3 4.8-2.3"/>' }
]);

const PRESET_ENTITY_ICON_MAP = new Map(PRESET_ENTITY_ICONS.map((item) => [item.value, item]));
const PRESET_ENTITY_EMOJIS = Object.freeze([
  '📁', '🚀', '⚡', '🔥', '🧩', '🛠️', '🎨', '📦',
  '🔬', '🌐', '🤖', '💼', '🧪', '🔒', '📝', '✨'
]);

const ERROR_CODE_KEYS = Object.freeze({
  INVALID_GROUP_NAME: 'error.invalidGroupName',
  CREATE_GROUP_FAILED: 'error.createGroupFailed',
  RENAME_GROUP_FAILED: 'error.renameGroupFailed',
  DELETE_GROUP_FAILED: 'error.deleteGroupFailed',
  INVALID_ICON: 'error.invalidIcon',
  INVALID_PROJECT_NAME: 'error.updateProjectFailed',
  PROJECT_NOT_FOUND: 'error.updateProjectFailed',
  PROJECT_ALREADY_EXISTS: 'error.projectAlreadyExists',
  ROOT_NOT_FOUND: 'error.rootNotFound',
  ROOT_NOT_DIRECTORY: 'error.rootNotDirectory',
  INVALID_PATH: 'error.invalidPath',
  CREATE_DIR_FAILED: 'error.createDirFailed',
  CREATE_SESSION_FAILED: 'error.createSessionFailed',
  EMPTY_INITIAL_MESSAGE: 'error.emptyInitialMessage',
  SEND_INITIAL_MESSAGE_FAILED: 'error.sendInitialMessageFailed',
  DELETE_SESSION_FAILED: 'error.deleteSessionFailed',
  HOST_DELETE_UNAVAILABLE: 'error.hostDeleteUnavailable',
  REORDER_FAILED: 'error.reorderFailed',
  CROSS_CONTAINER_SESSION_MOVE_FORBIDDEN: 'error.crossContainer',
  ZONE_PIN_MISMATCH: 'error.zoneMismatch',
  WORKTREE_PATH_MISSING: 'error.worktreeMissing',
  WORKTREE_IS_BARE: 'error.worktreeBare',
  WORKTREE_LOCKED: 'error.worktreeLocked',
  WORKTREE_HAS_RUNNING_SESSION: 'error.worktreeHasRunning',
  INVALID_GIT_BRANCH: 'error.invalidGitBranch',
  INVALID_WORKTREE_PATH: 'error.invalidWorktreePath',
  INVALID_WORKTREE_BASE_PATH: 'error.invalidWorktreeBasePath',
  WORKTREE_BASE_NOT_DIRECTORY: 'error.worktreeBaseNotDirectory',
  WORKTREE_TARGET_NOT_EMPTY: 'error.worktreeTargetNotEmpty',
  MISSING_BRANCH_NAME: 'error.missingBranchOrPath',
  PATH_OUTSIDE_WORKSPACE: 'error.pathOutsideWorkspace',
  FORBIDDEN_SYSTEM_ROOT: 'error.forbiddenSystemRoot',
  NOT_A_GIT_REPOSITORY: 'error.notAGitRepo',
  CANNOT_REMOVE_MAIN_WORKTREE: 'error.cannotRemoveMainWorktree',
  WORKTREE_ADD_FAILED: 'error.worktreeAddFailed',
  WORKTREE_REMOVE_FAILED: 'error.worktreeRemoveFailed',
  WORKTREE_PRUNE_FAILED: 'error.worktreePruneFailed',
  INVALID_ARCHIVE_FLAG: 'error.archiveProjectFailed',
  OPEN_WINDOW_FAILED: 'error.openWindowFailed',
  REVEAL_IN_FINDER_FAILED: 'error.revealInFinderFailed'
});

let activeInstance = null;

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function formatText(template, vars = {}) {
  let out = String(template || '');
  for (const [k, v] of Object.entries(vars)) {
    out = out.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v ?? ''));
  }
  return out;
}

function normalizeLocaleTag(raw) {
  const lang = String(raw || '').trim().toLowerCase();
  if (lang.startsWith('en')) return 'en';
  return 'zh-CN';
}

function extractLocaleFromState(val) {
  if (!val) return '';
  if (typeof val === 'string') return val.trim();
  const obj = isPlainObject(val.value) ? val.value : val;
  if (!isPlainObject(obj)) return '';
  return String(obj.bcp47 || obj.locale || obj.lang || '').trim();
}

function parseIsoMs(iso) {
  if (typeof iso === 'number' && Number.isFinite(iso)) return iso;
  if (typeof iso !== 'string' || !iso.trim()) return 0;
  const ms = Date.parse(iso.trim());
  return Number.isFinite(ms) ? ms : 0;
}

function getLatestReplyMs(session) {
  return Math.max(
    parseIsoMs(session?.lastCompletedTime),
    parseIsoMs(session?.lastModifiedTime),
    parseIsoMs(session?.createdTime)
  );
}

function formatRelativeTime(iso, locale = 'zh-CN', nowMs = Date.now()) {
  const ms = parseIsoMs(iso);
  if (!ms) return '';
  const lang = normalizeLocaleTag(locale);
  const dict = lang === 'en' ? enUS : zhCN;
  const diffSec = Math.max(0, Math.floor((nowMs - ms) / 1000));
  if (diffSec < 60) {
    return dict['time.justNow'] || zhCN['time.justNow'];
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return formatText(dict['time.minutesAgo'] || zhCN['time.minutesAgo'], { count: diffMin });
  }
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) {
    return formatText(dict['time.hoursAgo'] || zhCN['time.hoursAgo'], { count: diffHr });
  }
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) {
    return formatText(dict['time.daysAgo'] || zhCN['time.daysAgo'], { count: diffDay });
  }
  const d = new Date(ms);
  const nowDate = new Date(nowMs);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  if (d.getFullYear() === nowDate.getFullYear()) {
    return `${mm}/${dd}`;
  }
  return `${d.getFullYear()}/${mm}/${dd}`;
}

/**
 * Normalizes file:// URIs and filesystem paths into a canonical slash-delimited string
 * for accurate cross-workspace comparisons across platforms.
 */
function normalizePathForCompare(raw) {
  let v = String(raw || '').trim();
  if (!v) return '';
  if (/^file:\/\//i.test(v)) {
    v = v.replace(/^file:\/\//i, '');
    try {
      v = decodeURIComponent(v);
    } catch {}
    if (/^\/[a-zA-Z]:/.test(v)) {
      v = v.slice(1);
    }
  }
  v = v.replace(/\\/g, '/');
  if (v.length > 1) {
    v = v.replace(/\/+$/, '');
  }
  return v;
}

function isSameWorkspacePath(a, b) {
  const na = normalizePathForCompare(a);
  const nb = normalizePathForCompare(b);
  if (!na || !nb) return false;
  return na.toLowerCase() === nb.toLowerCase();
}

function clampDepth(depth) {
  const n = Number(depth);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (n >= 3) return 3;
  return Math.floor(n);
}

function indentClassForDepth(depth) {
  return `agy-sb-indent-${clampDepth(depth)}`;
}

function sortByOrderIds(items, orderIds = [], getId = (x) => x.id) {
  const idxMap = new Map((Array.isArray(orderIds) ? orderIds : []).map((id, i) => [id, i]));
  return [...items].sort((a, b) => {
    const ia = idxMap.has(getId(a)) ? idxMap.get(getId(a)) : Number.MAX_SAFE_INTEGER;
    const ib = idxMap.has(getId(b)) ? idxMap.get(getId(b)) : Number.MAX_SAFE_INTEGER;
    if (ia !== ib) return ia - ib;
    return 0;
  });
}

function getWorktreeGroupRank(wt) {
  if (wt.isMain && !wt.bare) return 0;
  if (wt.status === 'missing' || wt.prunable) return 3;
  if (wt.bare) return 4;
  return 2;
}

function sortWorktreesForView(worktrees = [], sessions = []) {
  const activeWtIds = new Set();
  for (const s of sessions) {
    if (s?.worktreeId && (s.isRunning || s.needsAttention)) {
      activeWtIds.add(s.worktreeId);
    }
  }
  return [...worktrees].sort((a, b) => {
    const ra = (!a.isMain && a.status !== 'missing' && !a.bare && activeWtIds.has(a.worktreeId)) ? 1 : getWorktreeGroupRank(a);
    const rb = (!b.isMain && b.status !== 'missing' && !b.bare && activeWtIds.has(b.worktreeId)) ? 1 : getWorktreeGroupRank(b);
    if (ra !== rb) return ra - rb;
    return String(a.displayLabel || a.path || '').localeCompare(String(b.displayLabel || b.path || ''));
  });
}

function reorderArray(arr, fromId, targetId, position = 'before') {
  const list = Array.isArray(arr) ? arr.filter((x) => x !== fromId) : [];
  if (!targetId) {
    list.push(fromId);
    return list;
  }
  const idx = list.indexOf(targetId);
  if (idx < 0) {
    list.push(fromId);
    return list;
  }
  const insertAt = position === 'after' ? idx + 1 : idx;
  list.splice(insertAt, 0, fromId);
  return list;
}

function slugifyBranchForWorktree(branch) {
  const cleaned = String(branch || '')
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'worktree';
}

function joinPathPreserveStyle(base, suffix) {
  const b = String(base || '').trim();
  const s = String(suffix || '').replace(/^[\\/]+/, '');
  if (!b) return s;
  const sep = b.includes('\\') && !b.includes('/') ? '\\' : '/';
  const trimmedBase = b.length > 1 ? b.replace(/[\\/]+$/, '') : b;
  if (!s) return trimmedBase;
  return `${trimmedBase}${trimmedBase.endsWith('/') || trimmedBase.endsWith('\\') ? '' : sep}${s}`;
}

function resolveRelativePathSegments(baseDir, relPath) {
  const b = String(baseDir || '').trim().replace(/\\/g, '/');
  const r = String(relPath || '').trim().replace(/\\/g, '/');
  const isAbs = b.startsWith('/') || /^[a-zA-Z]:\//.test(b);
  const parts = b.split('/').filter((seg) => seg.length > 0 && seg !== '.');
  const prefix = b.startsWith('/') ? '/' : (/^[a-zA-Z]:/.test(b) ? `${parts.shift()}/` : '');
  for (const seg of r.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (parts.length > 0 && parts[parts.length - 1] !== '..') {
        parts.pop();
      } else if (!isAbs) {
        parts.push('..');
      }
      continue;
    }
    parts.push(seg);
  }
  return `${prefix}${parts.join('/')}`;
}

function computeSuggestedWorktreePath(repoRoot, branch, customBasePath = '', useDefaultPath = false) {
  const cleanRoot = String(repoRoot || '').trim();
  const branchSlug = slugifyBranchForWorktree(branch);
  if (!cleanRoot) return '';
  const normRoot = cleanRoot.length > 1 ? cleanRoot.replace(/[\\/]+$/, '') : cleanRoot;
  const sep = normRoot.includes('\\') && !normRoot.includes('/') ? '\\' : '/';
  const slashIdx = Math.max(normRoot.lastIndexOf('/'), normRoot.lastIndexOf('\\'));
  const repoParent = slashIdx > 0 ? normRoot.slice(0, slashIdx) : normRoot;
  const repoName = (slashIdx >= 0 ? normRoot.slice(slashIdx + 1) : normRoot) || 'repo';
  const leafDir = `${repoName}-${branchSlug}`;

  const rawBase = useDefaultPath ? '' : String(customBasePath || '').trim();
  if (!rawBase) {
    return joinPathPreserveStyle(repoParent, leafDir);
  }
  if (/^(?:[a-zA-Z]:[\\/]|\/|~\/)/.test(rawBase)) {
    return joinPathPreserveStyle(rawBase, leafDir);
  }
  const resolvedBase = resolveRelativePathSegments(normRoot, rawBase);
  return joinPathPreserveStyle(resolvedBase, leafDir);
}

function validateClientWorktreePath(rawPath, { allowEmpty = false } = {}) {
  const raw = String(rawPath ?? '');
  const trimmed = raw.trim();
  if (!trimmed) {
    return allowEmpty ? { ok: true, value: '' } : { ok: false, error: 'MISSING_BRANCH_NAME' };
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    return { ok: false, error: 'INVALID_WORKTREE_PATH' };
  }
  const normalized = trimmed.replace(/\\/g, '/').replace(/\/+$/, '') || '/';
  const lower = normalized.toLowerCase();
  const forbidden = new Set([
    '/', '/bin', '/sbin', '/usr', '/usr/bin', '/usr/sbin', '/etc', '/var', '/tmp',
    '/dev', '/proc', '/sys', '/system', '/library', '/applications', '/volumes',
    'c:', 'c:/', 'c:/windows', 'c:/program files', 'c:/program files (x86)'
  ]);
  if (forbidden.has(lower) || normalized === '.' || normalized === '..') {
    return { ok: false, error: 'FORBIDDEN_SYSTEM_ROOT' };
  }
  return { ok: true, value: trimmed };
}

async function mount(ctx) {
  dispose();

  const doc = globalThis.document;
  const win = globalThis.window || null;
  const initialLocaleRaw = extractLocaleFromState(ctx?.state?.get?.('state:host.locale@1'))
    || extractLocaleFromState(ctx?.state?.get?.('state:zh-cn.lang@1'))
    || doc?.documentElement?.getAttribute?.('lang')
    || globalThis.navigator?.language
    || 'zh-CN';
  let activeLocale = normalizeLocaleTag(initialLocaleRaw);

  const t = (key, vars) => {
    const dict = activeLocale === 'en' ? enUS : zhCN;
    const tpl = dict[key] ?? enUS[key] ?? zhCN[key] ?? key;
    return formatText(tpl, vars);
  };

  const translateError = (code, fallbackKey) => {
    const raw = String(code || '').trim();
    if (raw && ERROR_CODE_KEYS[raw]) {
      return t(ERROR_CODE_KEYS[raw]);
    }
    if (raw && !/^[A-Z0-9_]+$/.test(raw)) {
      return raw;
    }
    return t(fallbackKey);
  };

  const anchorTimeoutMs = Number.isFinite(Number(ctx?._anchorTimeoutMs))
    ? Math.max(10, Number(ctx._anchorTimeoutMs))
    : DEFAULT_ANCHOR_TIMEOUT_MS;

  let disposed = false;
  let sidebarRootEl = null;
  let hostContainerEl = null;
  let shadowRoot = null;
  let shellEl = null;
  let headerEl = null;
  let headerTitleEl = null;
  let newGrpBtnEl = null;
  let newProjBtnEl = null;
  let refBtnEl = null;
  let searchInputEl = null;
  let contentEl = null;
  let bodyElRef = null;
  let footerEl = null;
  let settingsBtnEl = null;
  let settingsBtnLabelEl = null;
  let sidebarSettingsBtnEl = null;
  let keptNativeHeaderEl = null;
  let rootChildObserver = null;

  let settings = {
    viewMode: ctx?.settings?.get?.()?.viewMode === 'native' ? 'native' : 'enhanced',
    autoExpandActiveWorktree: ctx?.settings?.get?.()?.autoExpandActiveWorktree !== false,
    showWorktreePathHint: ctx?.settings?.get?.()?.showWorktreePathHint !== false,
    autoSortByLatestReply: Boolean(ctx?.settings?.get?.()?.autoSortByLatestReply),
    worktreeBasePath: String(ctx?.settings?.get?.()?.worktreeBasePath || '').trim()
  };

  let healthStatus = 'probing'; // 'probing' | 'ok' | 'degraded'
  let healthReason = null;
  let orgState = {
    version: 2,
    revision: 0,
    groups: [],
    projects: [],
    sessions: [],
    collapsedNodes: { projects: {}, worktrees: {} },
    pins: { sessions: [], projects: [], groups: [] },
    groupOrder: { pinned: [], normal: [] },
    projectOrder: {},
    sessionOrder: {},
    worktreeTombstones: {},
    archivedProjects: {},
    archivedProjectCount: 0,
    pcWebUrl: null,
    hostWindowWorkspace: null
  };

  let searchQuery = '';
  let showArchived = false;
  let archivedProjectsExpanded = false;
  let openMenuKey = null;
  let inlineDialog = null; // { kind, ... }
  let guidanceBanner = null; // { cascadeId, worktreePath, windowPath, pcWebUrl }
  let toastBanner = null; // { tone, text, localHideCascadeId? }
  let lastCopiedProjectName = null;
  let showShortcutBadges = false;
  let activeSessionId = ctx?.hostDom?.getSessionId?.() || null;
  let lastDomSessionId = activeSessionId;

  // Draft session state machine: never calls StartCascade until first message is submitted
  let draftSeq = 0;
  let draftSession = null; // null | { draftId, status: 'draft'|'committing', projectId, projectName, worktreeId, worktreePath, workspaceUri, branch, createdAt }
  let draftComposerCleanup = null;
  const handledDraftEvents = new WeakSet();

  let isDragging = false;
  let dragState = null; // { targetType, id, containerId, zone, groupId, archived, rootPath, projectName }
  let dragSourceRowEl = null;
  let activeDropRowEl = null;
  let pendingOrgSnapshot = null;
  let hoverExpandTimer = null;
  let hoverExpandTarget = null;
  let anchorTimer = null;
  let bootstrapTimer = null;
  let hasMountedOnce = false;
  let hasRenderedOnce = false;
  let lastBootstrapAt = 0;
  let lastBootstrapFingerprint = '';
  let lastReportedHealthKey = '';
  let lastAutoExpandedSessionKey = '';

  // Map<nodeKey, { collapsed: boolean, baseRevision: number }>
  const optimisticCollapse = new Map();
  // Temporary expansion during search, active-worktree focus, or 600ms drag hover (never written to disk)
  const transientExpandedIds = new Set();
  // Temporary expansion for active session's parent worktree/project/group (never written to disk)
  const activeAutoExpandedIds = new Set();
  // User manual collapse overrides for the currently active session
  const manualCollapseOverrides = new Set();

  const disposers = [];

  function setHealth(status, reason = null) {
    healthStatus = status;
    healthReason = reason;
    const healthKey = `${status}:${reason || ''}:${settings.viewMode}`;
    if (healthKey === lastReportedHealthKey) {
      return;
    }
    lastReportedHealthKey = healthKey;
    const payload = {
      status,
      reason,
      fallback: status === 'degraded' ? 'native' : null,
      viewMode: settings.viewMode,
      updatedAt: new Date().toISOString()
    };
    try {
      void Promise.resolve(ctx?.state?.set?.(HEALTH_STATE_KEY, payload)).catch(() => {});
    } catch {}
    if (reason !== 'BRIDGE_UNAVAILABLE') {
      try {
        void Promise.resolve(ctx?.bridge?.post?.('/health', payload)).catch(() => {});
      } catch {}
    }
  }

  function isNativeHeaderSpacer(el, index) {
    if (!el || el.id === 'agy-sidebar-enhanced-root') return false;
    if (el.getAttribute?.('data-testid') === 'native-list') return false;
    if (el.querySelector?.('[data-testid="sidebar-navigation-items"], [data-testid="conversation-row-sidebar"], [data-testid="settings-button"], [data-testid="native-list"]')) {
      return false;
    }
    const styleAttr = String(el.getAttribute?.('style') || '');
    const hasDragAttr = /(?:^|;)\s*(?:-webkit-)?app-region\s*:\s*drag\b/i.test(styleAttr);
    let computedAppRegion = '';
    if (!hasDragAttr && typeof win?.getComputedStyle === 'function') {
      try {
        const cs = win.getComputedStyle(el);
        computedAppRegion = String(cs?.webkitAppRegion || cs?.appRegion || '').trim();
      } catch {}
    }
    if (hasDragAttr || computedAppRegion === 'drag' || el.style?.appRegion === 'drag' || el.style?.webkitAppRegion === 'drag') {
      return true;
    }
    if (index === 0) {
      const text = String(el.textContent || '').trim();
      const hasInteractive = Boolean(el.querySelector?.('button, input, a'));
      if (!text && !hasInteractive) {
        const inlineHeightMatch = styleAttr.match(/(?:^|;)\s*height\s*:\s*(\d+(?:\.\d+)?)px/i);
        const rawHeight = inlineHeightMatch ? Number(inlineHeightMatch[1]) : Number.parseFloat(el.style?.height || '');
        if (Number.isFinite(rawHeight) && rawHeight >= 24 && rawHeight <= 80) {
          return true;
        }
        const rect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
        if (rect && rect.height >= 24 && rect.height <= 80 && rect.top <= 8) {
          return true;
        }
      }
    }
    return false;
  }

  function clearNativeHeaderMarker({ keepInset = false } = {}) {
    if (keptNativeHeaderEl) {
      try { keptNativeHeaderEl.removeAttribute?.('data-agy-keep-native-header'); } catch {}
      keptNativeHeaderEl = null;
    }
    if (!keepInset && hostContainerEl?.style?.removeProperty) {
      hostContainerEl.style.removeProperty('--agy-sb-top-inset');
    }
  }

  function measureExternalTopOverlayInset(rootEl) {
    if (!rootEl || typeof rootEl.getBoundingClientRect !== 'function' || !doc?.querySelectorAll) return 0;
    const rootRect = rootEl.getBoundingClientRect();
    if (!rootRect || rootRect.width <= 0 || rootRect.top >= 36) return 0;

    const candidates = [];
    const toggleBtn = doc.querySelector?.('[data-testid="sidebar-toggle"]');
    if (toggleBtn && typeof toggleBtn.closest === 'function') {
      const container = toggleBtn.closest('div.absolute, header, nav') || toggleBtn.parentElement;
      if (container) candidates.push(container);
    }
    for (const el of doc.querySelectorAll('div.absolute.left-0.top-0')) {
      candidates.push(el);
    }

    let maxInset = 0;
    for (const cand of candidates) {
      if (!cand || cand === rootEl || rootEl.contains?.(cand) || cand.contains?.(rootEl)) continue;
      if (typeof cand.getBoundingClientRect !== 'function') continue;
      const r = cand.getBoundingClientRect();
      if (!r || r.width <= 0 || r.height < 24 || r.height > 80) continue;
      const overlapsX = r.right > rootRect.left && r.left < rootRect.right;
      if (overlapsX && r.bottom > rootRect.top) {
        maxInset = Math.max(maxInset, Math.ceil(r.bottom - rootRect.top));
      }
    }
    return maxInset;
  }

  function syncNativeHeaderSpacer(rootEl, showEnhanced) {
    if (!rootEl || !showEnhanced) {
      clearNativeHeaderMarker();
      return;
    }
    const children = Array.from(rootEl.children || []);
    let found = null;
    for (let i = 0; i < children.length; i += 1) {
      if (isNativeHeaderSpacer(children[i], i)) {
        found = children[i];
        break;
      }
    }
    if (found) {
      if (keptNativeHeaderEl && keptNativeHeaderEl !== found) {
        try { keptNativeHeaderEl.removeAttribute?.('data-agy-keep-native-header'); } catch {}
      }
      try { found.setAttribute?.('data-agy-keep-native-header', '1'); } catch {}
      keptNativeHeaderEl = found;
      if (hostContainerEl?.style?.removeProperty) {
        hostContainerEl.style.removeProperty('--agy-sb-top-inset');
      }
    } else {
      clearNativeHeaderMarker({ keepInset: true });
      const inset = measureExternalTopOverlayInset(rootEl);
      if (inset > 0 && hostContainerEl?.style?.setProperty) {
        hostContainerEl.style.setProperty('--agy-sb-top-inset', `${inset}px`);
      } else {
        syncTopInset();
      }
    }
  }

  function syncHeaderLocale() {
    if (shellEl) {
      shellEl.setAttribute('aria-label', t('aria.sidebar'));
    }
    if (headerTitleEl) {
      headerTitleEl.textContent = t('header.title');
    }
    if (newGrpBtnEl) {
      newGrpBtnEl.textContent = t('action.newGroup');
    }
    if (newProjBtnEl) {
      newProjBtnEl.textContent = t('action.newProject');
    }
    if (refBtnEl) {
      refBtnEl.setAttribute('title', t('action.refreshWorktrees'));
      refBtnEl.setAttribute('aria-label', t('action.refreshWorktrees'));
    }
    if (searchInputEl) {
      searchInputEl.placeholder = t('search.placeholder');
      searchInputEl.setAttribute('aria-label', t('aria.search'));
    }
    if (settingsBtnLabelEl) {
      settingsBtnLabelEl.textContent = t('action.settings');
    }
    if (settingsBtnEl) {
      settingsBtnEl.setAttribute('aria-label', t('action.settings'));
      settingsBtnEl.setAttribute('title', t('action.settings'));
    }
    if (sidebarSettingsBtnEl) {
      sidebarSettingsBtnEl.setAttribute('title', t('action.sidebarSettings'));
      sidebarSettingsBtnEl.setAttribute('aria-label', t('action.sidebarSettings'));
    }
  }

  function applyVisibilityMode() {
    const degraded = healthStatus === 'degraded';
    const showEnhanced = Boolean(sidebarRootEl && settings.viewMode === 'enhanced' && !degraded);
    syncNativeHeaderSpacer(sidebarRootEl, showEnhanced);
    if (sidebarRootEl) {
      if (showEnhanced) {
        sidebarRootEl.setAttribute?.('data-agy-sidebar-mode', 'enhanced');
      } else {
        sidebarRootEl.removeAttribute?.('data-agy-sidebar-mode');
      }
    }
    if (hostContainerEl) {
      hostContainerEl.hidden = !showEnhanced;
      if (hostContainerEl.style?.setProperty) {
        hostContainerEl.style.setProperty('display', showEnhanced ? 'flex' : 'none');
      }
    }
  }

  async function setViewMode(nextMode) {
    const cleanMode = nextMode === 'native' ? 'native' : 'enhanced';
    settings.viewMode = cleanMode;
    applyVisibilityMode();
    if (healthStatus !== 'probing') {
      setHealth(healthStatus, healthReason);
    }
    try {
      await ctx?.settings?.update?.({ viewMode: cleanMode });
    } catch {}
    try {
      await ctx?.events?.emit?.('sidebar:view-mode-changed@1', { viewMode: cleanMode });
    } catch {}
    render();
    return cleanMode;
  }

  function toggleViewMode() {
    return setViewMode(settings.viewMode === 'enhanced' ? 'native' : 'enhanced');
  }

  function syncAutoExpandActiveWorktree({ force = false } = {}) {
    activeAutoExpandedIds.clear();
    if (!settings.autoExpandActiveWorktree || !activeSessionId) return;
    if (force) {
      manualCollapseOverrides.clear();
    }
    const activeSession = orgState.sessions.find((s) => s.cascadeId === activeSessionId);
    if (!activeSession) return;
    if (activeSession.worktreeId) {
      const wtKey = `worktree:${activeSession.worktreeId}`;
      if (!manualCollapseOverrides.has(wtKey)) {
        activeAutoExpandedIds.add(wtKey);
      }
    }
    if (activeSession.projectId) {
      const projKey = `project:${activeSession.projectId}`;
      if (!manualCollapseOverrides.has(projKey)) {
        activeAutoExpandedIds.add(projKey);
      }
      const proj = orgState.projects.find((p) => p.id === activeSession.projectId);
      if (proj?.groupId) {
        const grpKey = `group:${proj.groupId}`;
        if (!manualCollapseOverrides.has(grpKey)) {
          activeAutoExpandedIds.add(grpKey);
        }
      }
    }
  }

  function getPersistedCollapsed(nodeType, id) {
    const optKey = `${nodeType}:${id}`;
    if (optimisticCollapse.has(optKey)) {
      const entry = optimisticCollapse.get(optKey);
      if (orgState.revision <= entry.baseRevision) {
        return entry.collapsed;
      }
      optimisticCollapse.delete(optKey);
    }
    if (nodeType === 'group') {
      const g = orgState.groups.find((x) => x.id === id);
      return Boolean(g?.collapsed);
    }
    if (nodeType === 'project') {
      return Boolean(orgState.collapsedNodes?.projects?.[id]);
    }
    if (nodeType === 'worktree') {
      return Boolean(orgState.collapsedNodes?.worktrees?.[id]);
    }
    return false;
  }

  function isNodeExpanded(nodeType, id) {
    const key = `${nodeType}:${id}`;
    if (transientExpandedIds.has(key)) return true;
    if (settings.autoExpandActiveWorktree && activeAutoExpandedIds.has(key)) return true;
    return !getPersistedCollapsed(nodeType, id);
  }

  function computeBootstrapFingerprint(data) {
    const rev = Number(data?.revision || 0);
    const sessions = Array.isArray(data?.sessions) ? data.sessions : [];
    const groups = Array.isArray(data?.groups) ? data.groups : [];
    const projects = Array.isArray(data?.projects) ? data.projects : [];
    const sessionSig = sessions
      .map((s) => `${s.cascadeId || ''}:${s.status || ''}:${s.title || s.summary || ''}:${s.lastModifiedTime || ''}:${s.lastCompletedTime || ''}:${s.unread ? 1 : 0}:${s.needsAttention ? 1 : 0}:${s.pinned ? 1 : 0}:${s.archived ? 1 : 0}`)
      .join('|');
    const groupSig = groups.map((g) => `${g.id || ''}:${g.name || ''}:${g.icon || ''}:${g.pinned ? 1 : 0}:${g.collapsed ? 1 : 0}`).join(',');
    const projectSig = projects.map((p) => `${p.id || ''}:${p.name || ''}:${p.icon || ''}:${p.pinned ? 1 : 0}`).join(',');
    return `${rev}#${groupSig}#${projectSig}#${Number(data?.archivedCount || 0)}#${data?.pcWebUrl || ''}#${data?.hostWindowWorkspace || ''}#${sessionSig}`;
  }

  function applyBootstrapPayload(data) {
    if (!data || data.ok === false) return;
    if (isDragging) {
      pendingOrgSnapshot = data;
      return;
    }
    const nextFingerprint = computeBootstrapFingerprint(data);
    const nextRev = Number(data.revision || 0);
    for (const [k, entry] of Array.from(optimisticCollapse.entries())) {
      if (nextRev > entry.baseRevision) {
        optimisticCollapse.delete(k);
      }
    }
    orgState = {
      ...orgState,
      ...data,
      groups: Array.isArray(data.groups) ? data.groups : [],
      projects: Array.isArray(data.projects) ? data.projects : [],
      sessions: Array.isArray(data.sessions) ? data.sessions : [],
      collapsedNodes: data.collapsedNodes || { projects: {}, worktrees: {} },
      pins: data.pins || { sessions: [], projects: [], groups: [] },
      groupOrder: data.groupOrder || { pinned: [], normal: [] },
      projectOrder: data.projectOrder || {},
      sessionOrder: data.sessionOrder || {},
      worktreeTombstones: data.worktreeTombstones || {},
      archivedProjects: data.archivedProjects || {},
      archivedProjectCount: Number(data.archivedProjectCount || 0)
    };
    const recoveredFromBridge = healthStatus === 'degraded' && healthReason === 'BRIDGE_UNAVAILABLE' && sidebarRootEl;
    if (recoveredFromBridge) {
      setHealth('ok', null);
      applyVisibilityMode();
    }
    const domSid = ctx?.hostDom?.getSessionId?.();
    let activeChanged = false;
    if (domSid && domSid !== lastDomSessionId) {
      lastDomSessionId = domSid;
      activeSessionId = domSid;
      activeChanged = true;
    }
    syncAutoExpandActiveWorktree();
    if (hasRenderedOnce && !recoveredFromBridge && !activeChanged && nextFingerprint === lastBootstrapFingerprint) {
      return;
    }
    lastBootstrapFingerprint = nextFingerprint;
    render();
  }

  async function refreshBootstrap(opts = {}) {
    if (disposed) return null;
    try {
      const res = await ctx.bridge.post('/bootstrap', {
        includeArchived: showArchived,
        refreshWorktrees: Boolean(opts.refreshWorktrees),
        ...(opts.hostWindowWorkspace ? { hostWindowWorkspace: opts.hostWindowWorkspace } : {})
      });
      lastBootstrapAt = Date.now();
      if (!res || res.ok === false) {
        setHealth('degraded', 'BRIDGE_UNAVAILABLE');
        applyVisibilityMode();
        return res;
      }
      if (sidebarRootEl && healthStatus !== 'ok') {
        setHealth('ok', null);
        applyVisibilityMode();
      }
      applyBootstrapPayload(res);
      return res;
    } catch {
      setHealth('degraded', 'BRIDGE_UNAVAILABLE');
      applyVisibilityMode();
      return null;
    }
  }

  async function toggleCollapse(nodeType, id) {
    const key = `${nodeType}:${id}`;
    const curExpanded = isNodeExpanded(nodeType, id);
    const nextCollapsed = curExpanded;
    if (nextCollapsed) {
      transientExpandedIds.delete(key);
      activeAutoExpandedIds.delete(key);
      manualCollapseOverrides.add(key);
    } else {
      manualCollapseOverrides.delete(key);
    }
    optimisticCollapse.set(key, {
      collapsed: nextCollapsed,
      baseRevision: orgState.revision
    });
    render();
    try {
      const res = await ctx.bridge.post('/org/collapse', {
        nodeType,
        id,
        collapsed: nextCollapsed
      });
      if (res?.ok) {
        await refreshBootstrap();
      } else {
        optimisticCollapse.delete(key);
        render();
      }
    } catch {
      optimisticCollapse.delete(key);
      render();
    }
  }

  async function createGroup(name, icon) {
    const clean = String(name || '').trim();
    if (!clean || clean.length > 64) {
      toastBanner = { tone: 'error', text: t('error.invalidGroupName') };
      render();
      return { ok: false, error: 'INVALID_GROUP_NAME' };
    }
    const payload = { action: 'upsert', name: clean };
    if (icon !== undefined) payload.icon = icon;
    const res = await ctx.bridge.post('/org/group', payload);
    if (res?.ok) {
      inlineDialog = null;
      await refreshBootstrap();
    } else {
      toastBanner = { tone: 'error', text: translateError(res?.error, 'error.createGroupFailed') };
      render();
    }
    return res;
  }

  async function renameGroup(groupId, name) {
    const clean = String(name || '').trim();
    if (!clean || clean.length > 64) {
      toastBanner = { tone: 'error', text: t('error.invalidGroupName') };
      render();
      return { ok: false, error: 'INVALID_GROUP_NAME' };
    }
    const res = await ctx.bridge.post('/org/group', { action: 'upsert', id: groupId, name: clean });
    if (res?.ok) {
      inlineDialog = null;
      await refreshBootstrap();
    } else {
      toastBanner = { tone: 'error', text: translateError(res?.error, 'error.renameGroupFailed') };
      render();
    }
    return res;
  }

  async function updateGroupIcon(groupId, icon) {
    const res = await ctx.bridge.post('/org/group', { action: 'upsert', id: groupId, icon: icon || null });
    if (res?.ok) {
      inlineDialog = null;
      await refreshBootstrap();
    } else {
      toastBanner = { tone: 'error', text: translateError(res?.error, 'error.invalidIcon') };
      render();
    }
    return res;
  }

  async function updateProjectConfig(project, patch = {}) {
    const res = await ctx.bridge.post('/org/project', {
      action: 'update',
      id: project.id,
      ...(project.rootPath ? { rootPath: project.rootPath } : {}),
      ...(project.uri ? { workspaceUri: project.uri } : {}),
      ...patch
    });
    if (res?.ok) {
      inlineDialog = null;
      await refreshBootstrap();
    } else {
      toastBanner = { tone: 'error', text: translateError(res?.error, 'error.updateProjectFailed') };
      render();
    }
    return res;
  }

  async function confirmDeleteProject(project) {
    const res = await ctx.bridge.post('/org/project', {
      action: 'delete',
      id: project.id,
      ...(project.rootPath ? { rootPath: project.rootPath } : {}),
      ...(project.uri ? { workspaceUri: project.uri } : {})
    });
    inlineDialog = null;
    if (res?.ok) {
      if (draftSession?.projectId === project.id) {
        cancelDraftSession({ silent: true });
      }
      await refreshBootstrap();
    } else {
      toastBanner = { tone: 'error', text: translateError(res?.error, 'error.deleteProjectFailed') };
      render();
    }
    return res;
  }

  async function copyProjectName(project) {
    const name = String(project?.name || project?.rootPath || project?.id || '').trim();
    if (!name) return { ok: false };
    lastCopiedProjectName = name;
    try {
      if (globalThis.navigator?.clipboard?.writeText) {
        await globalThis.navigator.clipboard.writeText(name);
      } else if (doc?.createElement && doc?.body && typeof doc.execCommand === 'function') {
        const ta = doc.createElement('textarea');
        ta.value = name;
        ta.style?.setProperty?.('position', 'fixed');
        ta.style?.setProperty?.('opacity', '0');
        doc.body.appendChild(ta);
        ta.select?.();
        doc.execCommand('copy');
        ta.remove?.();
      }
    } catch {
      // Clipboard API may be unavailable in headless tests; keep lastCopiedProjectName + toast feedback
    }
    toastBanner = { tone: 'info', text: t('toast.copiedProjectName', { name }) };
    render();
    return { ok: true, name };
  }

  async function revealInFinder(targetPath) {
    const res = await ctx.bridge.post('/workspace/reveal', { path: targetPath });
    if (!res || res.ok === false) {
      toastBanner = { tone: 'error', text: translateError(res?.error, 'error.revealInFinderFailed') };
      render();
    }
    return res;
  }

  async function requestDeleteGroup(group, memberProjects = []) {
    openMenuKey = null;
    if (memberProjects.length === 0) {
      const res = await ctx.bridge.post('/org/group', { action: 'delete', id: group.id });
      if (res?.ok) await refreshBootstrap();
      else {
        toastBanner = { tone: 'error', text: translateError(res?.error, 'error.deleteGroupFailed') };
        render();
      }
      return res;
    }
    inlineDialog = {
      kind: 'delete-group',
      groupId: group.id,
      groupName: group.name,
      projectCount: memberProjects.length
    };
    render();
    return { pendingConfirmation: true };
  }

  async function confirmDeleteGroup(groupId) {
    const res = await ctx.bridge.post('/org/group', { action: 'delete', id: groupId });
    inlineDialog = null;
    if (res?.ok) {
      await refreshBootstrap();
    } else {
      toastBanner = { tone: 'error', text: translateError(res?.error, 'error.deleteGroupFailed') };
      render();
    }
    return res;
  }

  async function moveProjectToGroup(project, toGroupId) {
    openMenuKey = null;
    const targetGid = toGroupId && toGroupId !== '__ungrouped__' ? toGroupId : null;
    const res = await ctx.bridge.post('/org/group', {
      action: 'assign',
      projectId: project.id,
      groupId: targetGid,
      rootPath: project.rootPath || undefined,
      workspaceUri: project.uri || undefined
    });
    if (res?.ok) {
      await refreshBootstrap();
    }
    return res;
  }

  async function openWorkspaceWindow(targetPath) {
    const res = await ctx.bridge.post('/workspace/open-window', { path: targetPath });
    if (!res || res.ok === false) {
      toastBanner = { tone: 'error', text: translateError(res?.error, 'error.openWindowFailed') };
      render();
    }
    return res;
  }

  function getComposerEditorEl() {
    return ctx?.anchors?.query?.('composer.editor')
      || doc?.querySelector?.('.surface-composer [data-lexical-editor="true"], .surface-composer [contenteditable="true"], [data-testid="agent-input-box"] [contenteditable="true"]')
      || null;
  }

  function getComposerSendButtonEl() {
    return ctx?.anchors?.query?.('composer.sendButton')
      || doc?.querySelector?.('.surface-composer [data-testid="input-send-button"], .surface-composer [data-testid="send-button"], [data-testid="input-send-button"]')
      || null;
  }

  function readComposerSelectedModelLabel() {
    const scope = ctx?.anchors?.query?.('composer.root')
      || doc?.querySelector?.('.surface-composer, [data-testid="agent-input-box"]')
      || doc;
    if (!scope || typeof scope.querySelectorAll !== 'function') return '';
    const selectors = [
      '[data-testid*="model"]',
      '[data-testid*="Model"]',
      'button[aria-label*="Model"]',
      'button[aria-label*="model"]',
      'button[aria-label*="模型"]',
      '[role="button"][aria-label*="Model"]',
      '[role="button"][aria-label*="model"]',
      '[role="button"][aria-label*="模型"]',
      '[aria-haspopup="menu"][aria-label*="Model"]',
      '[aria-haspopup="menu"][aria-label*="model"]',
      '[aria-haspopup="listbox"][aria-label*="Model"]',
      '[aria-haspopup="listbox"][aria-label*="model"]'
    ];
    const genericLabels = new Set(['model', 'select model', '模型', '选择模型']);
    for (const sel of selectors) {
      let candidates = [];
      try {
        candidates = Array.from(scope.querySelectorAll(sel) || []);
      } catch {
        candidates = [];
      }
      for (const el of candidates) {
        const rawText = typeof el?.innerText === 'string' && el.innerText.trim()
          ? el.innerText
          : (el?.textContent || '');
        let candidate = String(rawText).replace(/\s+/g, ' ').trim();
        if (!candidate) {
          const aria = String(el?.getAttribute?.('aria-label') || '').trim();
          candidate = aria
            .replace(/^(?:select\s+model|model|选择模型|模型)\s*[:：\-]?\s*/i, '')
            .replace(/\s+/g, ' ')
            .trim();
        }
        if (!candidate || candidate.length > 120) continue;
        if (genericLabels.has(candidate.toLowerCase())) continue;
        return candidate;
      }
    }
    return '';
  }

  function readNormalizedComposerText(editor) {
    if (!editor) return '';
    const raw = (typeof editor.innerText === 'string' && editor.innerText.length > 0
      ? editor.innerText
      : (editor.textContent || editor.value || ''));
    return String(raw).replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  }

  function unbindDraftComposerListeners() {
    if (typeof draftComposerCleanup === 'function') {
      try { draftComposerCleanup(); } catch {}
      draftComposerCleanup = null;
    }
  }

  function cancelDraftSession({ silent = false } = {}) {
    if (!draftSession) return { ok: true, hadDraft: false };
    draftSession = null;
    unbindDraftComposerListeners();
    if (!silent) {
      render();
    }
    return { ok: true, hadDraft: true };
  }

  async function commitDraftSession(rawMessage, { clearEditor = false, editorEl = null } = {}) {
    if (!draftSession) {
      return { ok: false, error: 'NO_ACTIVE_DRAFT' };
    }
    if (draftSession.status === 'committing') {
      return { ok: false, error: 'DRAFT_COMMIT_IN_PROGRESS' };
    }
    const message = String(rawMessage || '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    if (!message) {
      return { ok: false, error: 'EMPTY_INITIAL_MESSAGE' };
    }

    const currentDraft = draftSession;
    const committingDraftId = currentDraft.draftId;
    currentDraft.status = 'committing';
    render();

    const selectedModelLabel = readComposerSelectedModelLabel();

    const res = await ctx.bridge.post('/session/create', {
      ...(currentDraft.projectId ? { projectId: currentDraft.projectId } : {}),
      ...(currentDraft.worktreePath ? { worktreePath: currentDraft.worktreePath } : {}),
      ...(currentDraft.workspaceUri ? { workspaceUri: currentDraft.workspaceUri } : {}),
      ...(selectedModelLabel ? { modelLabel: selectedModelLabel } : {}),
      initialMessage: message,
      requireInitialMessage: true
    });

    if (!res || res.ok === false || !res.cascadeId) {
      if (draftSession && draftSession.draftId === committingDraftId) {
        draftSession.status = 'draft';
      }
      toastBanner = {
        tone: 'error',
        text: translateError(res?.error, res?.error === 'SEND_INITIAL_MESSAGE_FAILED' ? 'error.sendInitialMessageFailed' : 'error.createSessionFailed')
      };
      render();
      return res || { ok: false, error: 'CREATE_SESSION_FAILED' };
    }

    if (draftSession && draftSession.draftId === committingDraftId) {
      draftSession = null;
    }
    unbindDraftComposerListeners();

    if (clearEditor && editorEl) {
      try {
        if ('value' in editorEl && typeof editorEl.value === 'string') editorEl.value = '';
        editorEl.textContent = '';
      } catch {}
    }

    manualCollapseOverrides.clear();
    activeSessionId = res.cascadeId;
    syncAutoExpandActiveWorktree();
    await refreshBootstrap();

    const sessionWs = res.worktreePath || res.workspaceUri || currentDraft.worktreePath || currentDraft.workspaceUri || '';
    const windowWs = orgState.hostWindowWorkspace || '';
    const isCrossWorkspace = Boolean(
      normalizePathForCompare(sessionWs)
      && normalizePathForCompare(windowWs)
      && !isSameWorkspacePath(sessionWs, windowWs)
    );
    if (!isCrossWorkspace) {
      const matchedRow = findNativeSessionRow({ cascadeId: res.cascadeId });
      if (matchedRow) {
        clickNativeSessionRow(matchedRow);
      } else {
        await navigateSessionViaSpa(res.cascadeId);
      }
    }
    return res;
  }

  function normalizeWsComparePath(raw) {
    let s = String(raw || '').trim();
    if (!s) return '';
    if (s.toLowerCase().startsWith('file://')) {
      s = s.slice(7);
      try { s = decodeURIComponent(s); } catch {}
      if (/^\/[a-zA-Z]:\//.test(s)) s = s.slice(1);
    }
    return s.replace(/\/+$/, '').toLowerCase();
  }

  function getNativeSidebarRows() {
    const fromHostDom = ctx?.hostDom?.getSidebarRows?.();
    if (Array.isArray(fromHostDom) && fromHostDom.length > 0) return fromHostDom;
    const fromAnchors = ctx?.anchors?.queryAll?.('sidebar.conversationRows');
    if (Array.isArray(fromAnchors) && fromAnchors.length > 0) return fromAnchors;
    if (typeof doc?.querySelectorAll === 'function') {
      try {
        const queried = doc.querySelectorAll('[data-testid="conversation-row-sidebar"]');
        if (queried && queried.length > 0) return Array.from(queried);
      } catch {}
    }
    return Array.isArray(fromHostDom) ? fromHostDom : [];
  }

  function findMatchingNativeRow(rows, session) {
    const cid = String(session?.cascadeId || '').trim();
    const candidates = Array.from(new Set(
      [session?.title, session?.summary]
        .map((v) => String(v || '').trim())
        .filter(Boolean)
    ));
    const normCandidates = candidates.map((c) => c.replace(/\s+/g, ' ').trim()).filter(Boolean);

    if (cid) {
      const byId = rows.find((row) => {
        const cidAttr = row.getAttribute?.('data-cascade-id') || row.getAttribute?.('data-session-id') || '';
        if (cidAttr && cidAttr === cid) return true;
        const href = row.getAttribute?.('href') || '';
        if (href && href.includes(cid)) return true;
        if (typeof row.querySelector === 'function') {
          const idNode = row.querySelector(`[data-cascade-id="${cid}"], [data-session-id="${cid}"]`);
          if (idNode) return true;
          const linkNode = row.querySelector('a[href]');
          if (linkNode && String(linkNode.getAttribute?.('href') || '').includes(cid)) return true;
        }
        return false;
      });
      if (byId) return byId;
    }

    if (candidates.length === 0) return null;

    const byExactTitle = rows.find((row) => {
      const rowTitleAttr = String(row.getAttribute?.('title') || row.getAttribute?.('aria-label') || '').trim();
      if (rowTitleAttr && candidates.includes(rowTitleAttr)) return true;

      const rawTxt = String(row.textContent || '').trim();
      if (rawTxt && candidates.includes(rawTxt)) return true;

      const normTxt = rawTxt.replace(/\s+/g, ' ').trim();
      if (normTxt && normCandidates.includes(normTxt)) return true;

      const firstLine = rawTxt.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
      if (firstLine && candidates.includes(firstLine)) return true;

      if (typeof row.querySelectorAll === 'function') {
        const children = row.querySelectorAll('span, p, div, a, button');
        for (const el of Array.from(children || [])) {
          const elAttr = String(el.getAttribute?.('title') || el.getAttribute?.('aria-label') || '').trim();
          if (elAttr && candidates.includes(elAttr)) return true;
          const elTxt = String(el.textContent || '').trim();
          if (elTxt && candidates.includes(elTxt)) return true;
        }
      }
      return false;
    });
    if (byExactTitle) return byExactTitle;

    return rows.find((row) => {
      const normTxt = String(row.textContent || '').replace(/\s+/g, ' ').trim();
      if (!normTxt) return false;
      return normCandidates.some((c) => c.length >= 2 && normTxt.startsWith(c));
    }) || null;
  }

  function clickNativeRow(matchedRow) {
    if (!matchedRow) return false;
    const tag = String(matchedRow.tagName || '').toUpperCase();
    const role = String(matchedRow.getAttribute?.('role') || '').toLowerCase();
    let target = matchedRow;
    if (tag !== 'A' && tag !== 'BUTTON' && role !== 'button' && role !== 'link' && typeof matchedRow.querySelector === 'function') {
      const linkChild = matchedRow.querySelector('a[href], [role="link"]');
      if (linkChild) target = linkChild;
    }
    if (typeof target.click === 'function') {
      target.click();
      return true;
    }
    if (typeof target.dispatchEvent === 'function' && typeof MouseEvent === 'function') {
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      return true;
    }
    return false;
  }

  function bindDraftComposerListeners() {
    unbindDraftComposerListeners();
    if (!draftSession || disposed) return;

    const localDisposers = [];
    let boundEditor = null;
    let boundSendBtn = null;

    const handleSendTrigger = (ev) => {
      if (disposed || !draftSession) return;
      if (ev && handledDraftEvents.has(ev)) return;
      const editor = getComposerEditorEl();
      const text = readNormalizedComposerText(editor);
      if (!text) return;
      if (ev) handledDraftEvents.add(ev);
      ev?.preventDefault?.();
      ev?.stopPropagation?.();
      void commitDraftSession(text, { clearEditor: true, editorEl: editor });
    };

    const handleEditorKeyDown = (ev) => {
      if (disposed || !draftSession || !ev) return;
      if (handledDraftEvents.has(ev)) return;
      if (ev.key !== 'Enter' || ev.shiftKey || ev.ctrlKey || ev.metaKey || ev.altKey || ev.isComposing) return;
      const editor = getComposerEditorEl();
      if (!editor) return;
      if (ev.target && ev.target !== editor && typeof editor.contains === 'function' && !editor.contains(ev.target)) {
        return;
      }
      const text = readNormalizedComposerText(editor);
      if (!text) return;
      handledDraftEvents.add(ev);
      ev.preventDefault?.();
      ev.stopPropagation?.();
      void commitDraftSession(text, { clearEditor: true, editorEl: editor });
    };

    const handleDocClickCapture = (ev) => {
      if (disposed || !draftSession || !ev) return;
      const sendBtn = getComposerSendButtonEl();
      if (!sendBtn) return;
      if (ev.target === sendBtn || (typeof sendBtn.contains === 'function' && sendBtn.contains(ev.target))) {
        handleSendTrigger(ev);
      }
    };

    const syncDirectBindings = () => {
      const nextEditor = getComposerEditorEl();
      if (nextEditor !== boundEditor) {
        if (boundEditor?.removeEventListener) {
          boundEditor.removeEventListener('keydown', handleEditorKeyDown, true);
        }
        boundEditor = nextEditor;
        if (boundEditor?.addEventListener) {
          boundEditor.addEventListener('keydown', handleEditorKeyDown, true);
        }
      }
      const nextSendBtn = getComposerSendButtonEl();
      if (nextSendBtn !== boundSendBtn) {
        if (boundSendBtn?.removeEventListener) {
          boundSendBtn.removeEventListener('click', handleSendTrigger, true);
        }
        boundSendBtn = nextSendBtn;
        if (boundSendBtn?.addEventListener) {
          boundSendBtn.addEventListener('click', handleSendTrigger, true);
        }
      }
    };

    syncDirectBindings();

    if (doc?.addEventListener) {
      doc.addEventListener('keydown', handleEditorKeyDown, true);
      doc.addEventListener('click', handleDocClickCapture, true);
      localDisposers.push(() => {
        doc.removeEventListener?.('keydown', handleEditorKeyDown, true);
        doc.removeEventListener?.('click', handleDocClickCapture, true);
      });
    }
    if (ctx?.anchors?.observe) {
      localDisposers.push(ctx.anchors.observe('composer.editor', () => syncDirectBindings()));
      localDisposers.push(ctx.anchors.observe('composer.sendButton', () => syncDirectBindings()));
    }

    draftComposerCleanup = () => {
      if (boundEditor?.removeEventListener) {
        boundEditor.removeEventListener('keydown', handleEditorKeyDown, true);
      }
      if (boundSendBtn?.removeEventListener) {
        boundSendBtn.removeEventListener('click', handleSendTrigger, true);
      }
      for (const fn of localDisposers.splice(0).reverse()) {
        try { if (typeof fn === 'function') fn(); } catch {}
      }
    };
  }

  function startDraftSession({
    projectId = null,
    projectName = '',
    worktreeId = null,
    worktreePath = '',
    workspaceUri = '',
    branch = '',
    isMissing = false,
    isBare = false
  } = {}) {
    if (isMissing) {
      toastBanner = { tone: 'error', text: t('error.worktreeMissing') };
      render();
      return { ok: false, error: 'WORKTREE_PATH_MISSING' };
    }
    if (isBare) {
      toastBanner = { tone: 'error', text: t('error.worktreeBare') };
      render();
      return { ok: false, error: 'WORKTREE_IS_BARE' };
    }

    const cleanWsPath = String(worktreePath || '').trim()
      || (workspaceUri ? normalizePathForCompare(workspaceUri) : '');
    const cleanWsUri = String(workspaceUri || '').trim()
      || (cleanWsPath ? `file://${encodeURI(cleanWsPath).replace(/%2F/g, '/')}` : '');

    draftSession = {
      draftId: `draft_${++draftSeq}`,
      status: 'draft',
      projectId: projectId || null,
      projectName: projectName || '',
      worktreeId: worktreeId || null,
      worktreePath: cleanWsPath,
      workspaceUri: cleanWsUri,
      branch: branch || '',
      createdAt: Date.now()
    };

    activeSessionId = null;
    openMenuKey = null;
    inlineDialog = null;
    guidanceBanner = null;

    if (projectId) {
      transientExpandedIds.add(`project:${projectId}`);
      const proj = orgState.projects.find((p) => p.id === projectId);
      if (proj?.groupId) transientExpandedIds.add(`group:${proj.groupId}`);
    }
    if (worktreeId) {
      transientExpandedIds.add(`worktree:${worktreeId}`);
    }

    // Align with official new conversation UI state when targeting current native workspace
    const windowWs = orgState.hostWindowWorkspace || '';
    const isSameOrUnset = !normalizePathForCompare(windowWs)
      || !normalizePathForCompare(cleanWsPath)
      || isSameWorkspacePath(cleanWsPath, windowWs);
    if (isSameOrUnset) {
      const nativeNewBtn = doc?.querySelector?.(
        '[data-testid="new-conversation-button"], [data-testid="new-chat-button"], button[aria-label="New Conversation"], button[aria-label="新建会话"]'
      );
      try { nativeNewBtn?.click?.(); } catch {}
    }

    const editor = getComposerEditorEl();
    try { editor?.focus?.(); } catch {}

    bindDraftComposerListeners();
    render();
    return { ok: true, draft: { ...draftSession } };
  }

  function findNativeSessionRow(session) {
    return findMatchingNativeRow(getNativeSidebarRows(), session);
  }

  function clickNativeSessionRow(row) {
    return clickNativeRow(row);
  }

  async function navigateSessionViaSpa(cascadeId) {
    const cleanId = String(cascadeId || '').trim();
    if (!cleanId) return false;
    const targetPath = `/c/${encodeURIComponent(cleanId)}`;
    if (typeof ctx?.hostDom?.navigatePath === 'function') {
      try {
        const res = await ctx.hostDom.navigatePath(targetPath);
        if (res && res.ok === false) return false;
        return true;
      } catch {
        return false;
      }
    }
    if (typeof win?.history?.pushState === 'function') {
      try {
        win.history.pushState(null, '', targetPath);
        if (typeof win?.dispatchEvent === 'function') {
          const ev = typeof win.PopStateEvent === 'function'
            ? new win.PopStateEvent('popstate')
            : (typeof globalThis.PopStateEvent === 'function'
              ? new globalThis.PopStateEvent('popstate')
              : (typeof globalThis.Event === 'function' ? new globalThis.Event('popstate') : { type: 'popstate' }));
          win.dispatchEvent(ev);
        }
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  async function activateSessionRow(session) {
    if (draftSession) {
      cancelDraftSession({ silent: true });
    }
    if (activeSessionId !== session.cascadeId) {
      manualCollapseOverrides.clear();
    }
    activeSessionId = session.cascadeId;
    if (session.unread) {
      session.unread = false;
      try {
        void Promise.resolve(ctx?.bridge?.post?.('/session/mark-read', {
          cascadeId: session.cascadeId,
          stepCount: session.stepCount || 0
        })).catch(() => {});
      } catch {}
    }
    syncAutoExpandActiveWorktree();

    const sessionWs = session.worktreePath || session.workspaceUri || '';
    const windowWs = orgState.hostWindowWorkspace || '';
    const normSessionWs = normalizeWsComparePath(sessionWs);
    const normWindowWs = normalizeWsComparePath(windowWs);
    const isCrossWorkspace = Boolean(
      normSessionWs && normWindowWs && normSessionWs !== normWindowWs
    );

    if (isCrossWorkspace) {
      guidanceBanner = {
        cascadeId: session.cascadeId,
        worktreePath: normalizePathForCompare(session.worktreePath || sessionWs) || sessionWs,
        windowPath: normalizePathForCompare(windowWs) || t('guidance.unknownWindow'),
        pcWebUrl: orgState.pcWebUrl || null
      };
      render();
      return { ok: true, mode: 'guidance', crossWorkspace: true };
    }

    guidanceBanner = null;
    const matchedRow = findNativeSessionRow(session);
    if (matchedRow && clickNativeSessionRow(matchedRow)) {
      render();
      return { ok: true, mode: 'native-click' };
    }

    const navigated = await navigateSessionViaSpa(session.cascadeId);
    render();
    return { ok: true, mode: navigated ? 'spa-navigate' : 'active-only', crossWorkspace: false };
  }

  function clearHoverExpand() {
    if (hoverExpandTimer) {
      clearTimeout(hoverExpandTimer);
      hoverExpandTimer = null;
    }
    hoverExpandTarget = null;
  }

  function scheduleHoverExpand(nodeType, id) {
    const key = `${nodeType}:${id}`;
    if (isNodeExpanded(nodeType, id)) {
      clearHoverExpand();
      return;
    }
    if (hoverExpandTarget === key) return;
    clearHoverExpand();
    hoverExpandTarget = key;
    hoverExpandTimer = setTimeout(() => {
      hoverExpandTimer = null;
      hoverExpandTarget = null;
      if (disposed || !isDragging) return;
      transientExpandedIds.add(key);
      render();
    }, HOVER_EXPAND_MS);
  }

  function clearActiveDropTarget() {
    if (activeDropRowEl) {
      try { activeDropRowEl.removeAttribute('data-drop-position'); } catch {}
      activeDropRowEl = null;
    }
  }

  function setActiveDropTarget(el, position) {
    if (activeDropRowEl && activeDropRowEl !== el) {
      try { activeDropRowEl.removeAttribute('data-drop-position'); } catch {}
    }
    activeDropRowEl = el || null;
    if (activeDropRowEl && position) {
      try { activeDropRowEl.setAttribute('data-drop-position', position); } catch {}
    }
  }

  function computeDropPosition(e, el) {
    if (typeof e?.clientY === 'number' && Number.isFinite(e.clientY) && typeof el?.getBoundingClientRect === 'function') {
      const rect = el.getBoundingClientRect();
      if (rect && Number.isFinite(rect.height) && rect.height > 0) {
        return e.clientY >= (rect.top + rect.height / 2) ? 'after' : 'before';
      }
    }
    return 'before';
  }

  function syncBodyDragAttributes(descriptor) {
    if (!bodyElRef) return;
    if (!descriptor) {
      try {
        bodyElRef.removeAttribute('data-dragging-type');
        bodyElRef.removeAttribute('data-dragging-grouped-project');
        bodyElRef.removeAttribute('data-dragging-archived-project');
      } catch {}
      return;
    }
    try {
      bodyElRef.setAttribute('data-dragging-type', String(descriptor.targetType || ''));
      if (descriptor.targetType === 'project') {
        bodyElRef.setAttribute('data-dragging-grouped-project', descriptor.groupId ? 'true' : 'false');
        bodyElRef.setAttribute('data-dragging-archived-project', descriptor.archived ? 'true' : 'false');
      } else {
        bodyElRef.removeAttribute('data-dragging-grouped-project');
        bodyElRef.removeAttribute('data-dragging-archived-project');
      }
    } catch {}
  }

  function startDrag(descriptor, rowEl = null, ev = null) {
    isDragging = true;
    dragState = { ...descriptor };
    if (dragSourceRowEl && dragSourceRowEl !== rowEl) {
      try { dragSourceRowEl.removeAttribute('data-dragging'); } catch {}
    }
    dragSourceRowEl = rowEl || null;
    if (dragSourceRowEl) {
      try { dragSourceRowEl.setAttribute('data-dragging', 'true'); } catch {}
    }
    if (ev?.dataTransfer) {
      try {
        ev.dataTransfer.effectAllowed = 'move';
        if (typeof ev.dataTransfer.setData === 'function') {
          ev.dataTransfer.setData('text/plain', `${descriptor.targetType}:${descriptor.id}`);
        }
      } catch {}
    }
    syncBodyDragAttributes(dragState);
  }

  function endDrag() {
    isDragging = false;
    dragState = null;
    clearHoverExpand();
    clearActiveDropTarget();
    if (dragSourceRowEl) {
      try { dragSourceRowEl.removeAttribute('data-dragging'); } catch {}
      dragSourceRowEl = null;
    }
    syncBodyDragAttributes(null);
    if (pendingOrgSnapshot) {
      const snap = pendingOrgSnapshot;
      pendingOrgSnapshot = null;
      applyBootstrapPayload(snap);
    }
  }

  function isCrossSessionContainer(src, target) {
    if (!src || src.targetType !== 'session' || !target) return false;
    if (target.forbiddenCrossContainer) return true;
    if (src.containerId !== target.containerId) return true;
    if (src.containerId !== '__pinned__') {
      if (src.projectId && target.projectId && src.projectId !== target.projectId) return true;
      if (src.worktreeId && target.worktreeId && src.worktreeId !== target.worktreeId) return true;
    }
    return false;
  }

  async function handleDropTarget(dropTarget) {
    const src = dragState;
    isDragging = false;
    dragState = null;
    clearHoverExpand();
    clearActiveDropTarget();
    if (dragSourceRowEl) {
      try { dragSourceRowEl.removeAttribute('data-dragging'); } catch {}
      dragSourceRowEl = null;
    }
    syncBodyDragAttributes(null);

    if (!src || !dropTarget) {
      if (pendingOrgSnapshot) {
        const snap = pendingOrgSnapshot;
        pendingOrgSnapshot = null;
        applyBootstrapPayload(snap);
      }
      return { ok: false, error: 'NO_DRAG_STATE' };
    }

    if (dropTarget.targetId && dropTarget.targetId === src.id && (!dropTarget.containerId || dropTarget.containerId === src.containerId) && dropTarget.targetType === src.targetType) {
      return { ok: true, noop: true };
    }

    // 1. Session drop validation: forbid cross-project / cross-worktree moves and cross-zone moves
    if (src.targetType === 'session') {
      if (isCrossSessionContainer(src, dropTarget)) {
        toastBanner = { tone: 'error', text: t('error.crossContainer') };
        render();
        return { ok: false, statusCode: 409, error: 'CROSS_CONTAINER_SESSION_MOVE_FORBIDDEN' };
      }
      if (src.zone !== dropTarget.zone) {
        toastBanner = { tone: 'warn', text: t('error.zoneMismatch') };
        render();
        return { ok: false, statusCode: 409, error: 'ZONE_PIN_MISMATCH' };
      }
      const curOrder = getSessionIdsInContainer(src.containerId, src.zone);
      const nextOrder = reorderArray(curOrder, src.id, dropTarget.targetId, dropTarget.position || 'before');
      const res = await ctx.bridge.post('/org/reorder', {
        targetType: 'session',
        containerId: src.containerId,
        zone: src.zone,
        orderedIds: nextOrder,
        expectedRevision: orgState.revision
      });
      if (!res?.ok) {
        toastBanner = { tone: 'error', text: translateError(res?.error, 'error.reorderFailed') };
        render();
      } else {
        if (settings.autoSortByLatestReply) {
          toastBanner = { tone: 'warn', text: t('error.autoSortActiveHint') };
        }
        await refreshBootstrap();
      }
      return res;
    }

    // 2. Group drop validation: strict zone-only reordering
    if (src.targetType === 'group') {
      if (dropTarget.targetType !== 'group') {
        render();
        return { ok: false, error: 'INVALID_DROP_TARGET' };
      }
      if (src.zone !== dropTarget.zone) {
        toastBanner = { tone: 'warn', text: t('error.zoneMismatch') };
        render();
        return { ok: false, statusCode: 409, error: 'ZONE_PIN_MISMATCH' };
      }
      const curOrder = getGroupIdsInZone(src.zone);
      const nextOrder = reorderArray(curOrder, src.id, dropTarget.targetId, dropTarget.position || 'before');
      const res = await ctx.bridge.post('/org/reorder', {
        targetType: 'group',
        containerId: '__groups__',
        zone: src.zone,
        orderedIds: nextOrder,
        expectedRevision: orgState.revision
      });
      if (res?.ok) {
        if (settings.autoSortByLatestReply) {
          toastBanner = { tone: 'warn', text: t('error.autoSortActiveHint') };
        }
        await refreshBootstrap();
      } else {
        toastBanner = { tone: 'error', text: translateError(res?.error, 'error.reorderFailed') };
        render();
      }
      return res;
    }

    // 3. Project drop: archive / unarchive / same-zone reorder / cross-group move
    if (src.targetType === 'project') {
      if (dropTarget.archiveProject) {
        if (src.archived) return { ok: true, noop: true };
        const archRes = await ctx.bridge.post('/org/project', {
          action: 'archive',
          id: src.id,
          archived: true,
          rootPath: src.rootPath || '',
          projectName: src.projectName || ''
        });
        if (archRes?.ok) {
          await refreshBootstrap();
        } else {
          toastBanner = { tone: 'error', text: translateError(archRes?.error, 'error.archiveProjectFailed') };
          render();
        }
        return archRes;
      }

      if (src.containerId === '__pinned_projects__' && dropTarget.containerId === '__pinned_projects__') {
        const curPinned = getProjectIdsInContainer('__pinned_projects__', 'pinned');
        const nextPinned = reorderArray(curPinned, src.id, dropTarget.targetId, dropTarget.position || 'before');
        const pinRes = await ctx.bridge.post('/org/reorder', {
          targetType: 'project',
          containerId: '__pinned_projects__',
          zone: 'pinned',
          orderedIds: nextPinned,
          expectedRevision: orgState.revision
        });
        if (pinRes?.ok) {
          if (settings.autoSortByLatestReply) {
            toastBanner = { tone: 'warn', text: t('error.autoSortActiveHint') };
          }
          await refreshBootstrap();
        } else {
          toastBanner = { tone: 'error', text: translateError(pinRes?.error, 'error.reorderFailed') };
          render();
        }
        return pinRes;
      }

      if (!src.archived && dropTarget.zone && dropTarget.zone !== src.zone && dropTarget.targetType === 'project') {
        toastBanner = { tone: 'warn', text: t('error.zoneMismatch') };
        render();
        return { ok: false, statusCode: 409, error: 'ZONE_PIN_MISMATCH' };
      }

      const toGroupId = dropTarget.toGroupId !== undefined ? dropTarget.toGroupId : dropTarget.containerId;
      const destContainer = toGroupId && toGroupId !== '__pinned_projects__' ? toGroupId : '__ungrouped__';
      let expectedRevision = orgState.revision;
      let effectiveFromGroupId = src.groupId || null;

      if (src.archived) {
        const unarchRes = await ctx.bridge.post('/org/project', {
          action: 'unarchive',
          id: src.id,
          archived: false,
          rootPath: src.rootPath || '',
          projectName: src.projectName || ''
        });
        if (!unarchRes?.ok) {
          toastBanner = { tone: 'error', text: translateError(unarchRes?.error, 'error.archiveProjectFailed') };
          render();
          return unarchRes;
        }
        if (Number.isFinite(Number(unarchRes.revision))) {
          expectedRevision = Number(unarchRes.revision);
        }
        effectiveFromGroupId = unarchRes.project?.groupId || null;
      }

      const curIds = getProjectIdsInContainer(destContainer, src.archived ? 'normal' : src.zone);
      const nextOrder = reorderArray(curIds, src.id, dropTarget.targetId, dropTarget.position || 'before');
      const moved = src.archived
        ? ((effectiveFromGroupId || '__ungrouped__') !== destContainer || !curIds.includes(src.id))
        : ((src.groupId || '__ungrouped__') !== destContainer);
      const res = await ctx.bridge.post('/org/reorder', {
        targetType: 'project',
        containerId: destContainer,
        zone: src.archived ? 'normal' : src.zone,
        orderedIds: nextOrder,
        expectedRevision,
        ...(moved
          ? {
              movedProject: {
                projectId: src.id,
                fromGroupId: effectiveFromGroupId,
                toGroupId: destContainer === '__ungrouped__' ? null : destContainer
              }
            }
          : {})
      });
      if (res?.ok) {
        if (!moved && settings.autoSortByLatestReply) {
          toastBanner = { tone: 'warn', text: t('error.autoSortActiveHint') };
        }
        await refreshBootstrap();
      } else {
        toastBanner = { tone: 'error', text: translateError(res?.error, 'error.reorderFailed') };
        render();
      }
      return res;
    }

    render();
    return { ok: false, error: 'UNSUPPORTED_DRAG_TYPE' };
  }

  function getGroupIdsInZone(zone) {
    const pinnedSet = new Set(orgState.pins?.groups || []);
    const matched = orgState.groups.filter((g) => pinnedSet.has(g.id) === (zone === 'pinned'));
    const ord = orgState.groupOrder?.[zone] || [];
    return sortByOrderIds(matched, ord, (g) => g.id).map((g) => g.id);
  }

  function getProjectIdsInContainer(containerId, zone) {
    const pinnedSet = new Set(orgState.pins?.projects || []);
    if (containerId === '__pinned_projects__') {
      const matchedPinned = orgState.projects.filter((p) => !p.archived && pinnedSet.has(p.id));
      const ordPinned = orgState.projectOrder?.__pinned_projects__?.pinned || orgState.pins?.projects || [];
      return sortByOrderIds(matchedPinned, ordPinned, (p) => p.id).map((p) => p.id);
    }
    const gid = containerId === '__ungrouped__' ? null : containerId;
    const matched = orgState.projects.filter(
      (p) => !p.archived && (p.groupId || null) === gid && (pinnedSet.has(p.id) === (zone === 'pinned'))
    );
    const ord = orgState.projectOrder?.[containerId]?.[zone] || [];
    return sortByOrderIds(matched, ord, (p) => p.id).map((p) => p.id);
  }

  function getSessionIdsInContainer(containerId, zone) {
    const pinnedSet = new Set(orgState.pins?.sessions || []);
    if (containerId === '__pinned__') {
      const pinned = orgState.sessions.filter((s) => pinnedSet.has(s.cascadeId) && !s.archived);
      return sortByOrderIds(pinned, orgState.sessionOrder?.__pinned__ || [], (s) => s.cascadeId).map((s) => s.cascadeId);
    }
    const matched = orgState.sessions.filter((s) => {
      if (s.archived) return false;
      const inPinZone = pinnedSet.has(s.cascadeId) === (zone === 'pinned');
      if (!inPinZone) return false;
      if (containerId === '__standalone__') return !s.projectId;
      if (containerId.startsWith('wt_')) return s.worktreeId === containerId;
      return s.projectId === containerId;
    });
    const ord = orgState.sessionOrder?.[containerId]?.[zone] || [];
    return sortByOrderIds(matched, ord, (s) => s.cascadeId).map((s) => s.cascadeId);
  }

  function buildEl(tag, className, textContent) {
    const el = doc.createElement(tag);
    if (className) el.className = className;
    if (textContent !== undefined && textContent !== null) el.textContent = String(textContent);
    return el;
  }

  function buildIconEl(tag, className, svgMarkup) {
    const el = buildEl(tag, className);
    el.innerHTML = svgMarkup;
    return el;
  }

  function buildPresetSvgMarkup(preset, size = 13) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${preset.paths}</svg>`;
  }

  function buildEntityIconEl(icon, kind, size = 13) {
    const clean = typeof icon === 'string' ? icon.trim() : '';
    if (clean) {
      const preset = PRESET_ENTITY_ICON_MAP.get(clean);
      if (preset) {
        const el = buildIconEl('span', 'agy-sb-node-icon', buildPresetSvgMarkup(preset, size));
        el.setAttribute('data-entity-icon', clean);
        return el;
      }
      const emojiEl = buildEl('span', 'agy-sb-node-icon agy-sb-entity-emoji', clean);
      emojiEl.setAttribute('data-entity-icon', clean);
      emojiEl.setAttribute('aria-hidden', 'true');
      return emojiEl;
    }
    const fallbackSvg = kind === 'group' ? ICON_GROUP_SVG : ICON_FOLDER_SVG;
    const defEl = buildIconEl('span', 'agy-sb-node-icon', fallbackSvg);
    defEl.setAttribute('data-entity-icon', 'default');
    return defEl;
  }

  function buildMenuItemEl({ label, iconSvg = '', action = '', tone = '', disabled = false, onClick } = {}) {
    const btn = buildEl('button', 'agy-sb-menu-item');
    btn.type = 'button';
    if (action) btn.setAttribute('data-action', action);
    if (tone) btn.setAttribute('data-tone', tone);
    if (disabled) btn.disabled = true;
    if (iconSvg) {
      btn.appendChild(buildIconEl('span', 'agy-sb-menu-icon', iconSvg));
    }
    btn.appendChild(buildEl('span', '', label));
    if (typeof onClick === 'function') {
      btn.addEventListener('click', onClick);
    }
    return btn;
  }

  function renderIconPickerSection({ currentIcon = null, onSelect, onClear, testPrefix = 'icon' } = {}) {
    const cleanCur = typeof currentIcon === 'string' ? currentIcon.trim() : '';
    const panel = buildEl('div', 'agy-sb-icon-picker');
    panel.setAttribute('data-role', 'icon-picker');

    const headerRow = buildEl('div', 'agy-sb-icon-picker-header');
    headerRow.appendChild(buildEl('span', 'agy-sb-icon-picker-label', t('dialog.iconPresetSection')));
    if (cleanCur && typeof onClear === 'function') {
      const clearBtn = buildEl('button', 'agy-sb-btn', t('action.clearIcon'));
      clearBtn.type = 'button';
      clearBtn.setAttribute('data-action', `${testPrefix}-clear`);
      clearBtn.addEventListener('click', () => onClear());
      headerRow.appendChild(clearBtn);
    }
    panel.appendChild(headerRow);

    const presetGrid = buildEl('div', 'agy-sb-icon-picker-grid');
    for (const preset of PRESET_ENTITY_ICONS) {
      const selected = cleanCur === preset.value;
      const cell = buildIconEl('button', 'agy-sb-icon-cell', buildPresetSvgMarkup(preset, 14));
      cell.type = 'button';
      cell.setAttribute('title', preset.id);
      cell.setAttribute('aria-label', preset.id);
      cell.setAttribute('data-action', `${testPrefix}-preset-${preset.id}`);
      cell.setAttribute('data-selected', selected ? 'true' : 'false');
      cell.addEventListener('click', () => onSelect(selected ? null : preset.value));
      presetGrid.appendChild(cell);
    }
    panel.appendChild(presetGrid);

    panel.appendChild(buildEl('div', 'agy-sb-icon-picker-label', t('dialog.iconEmojiSection')));
    const emojiGrid = buildEl('div', 'agy-sb-icon-picker-grid');
    for (const emoji of PRESET_ENTITY_EMOJIS) {
      const selected = cleanCur === emoji;
      const cell = buildEl('button', 'agy-sb-icon-cell', emoji);
      cell.type = 'button';
      cell.setAttribute('aria-label', emoji);
      cell.setAttribute('data-action', `${testPrefix}-emoji`);
      cell.setAttribute('data-emoji', emoji);
      cell.setAttribute('data-selected', selected ? 'true' : 'false');
      cell.addEventListener('click', () => onSelect(selected ? null : emoji));
      emojiGrid.appendChild(cell);
    }
    panel.appendChild(emojiGrid);

    const customRow = buildEl('div', 'agy-sb-icon-custom-row');
    const customInput = buildEl('input', 'agy-sb-search');
    customInput.type = 'text';
    customInput.placeholder = t('dialog.iconCustomPlaceholder');
    const isCustom = cleanCur && !PRESET_ENTITY_ICON_MAP.has(cleanCur) && !PRESET_ENTITY_EMOJIS.includes(cleanCur);
    customInput.value = isCustom ? cleanCur : '';
    const applyCustom = () => {
      const val = customInput.value.trim();
      onSelect(val || null);
    };
    customInput.addEventListener('keydown', (e) => {
      if (e?.key === 'Enter') {
        e?.preventDefault?.();
        applyCustom();
      }
    });
    const applyBtn = buildEl('button', 'agy-sb-btn', t('action.applyIcon'));
    applyBtn.type = 'button';
    applyBtn.setAttribute('data-action', `${testPrefix}-custom-apply`);
    applyBtn.addEventListener('click', applyCustom);
    customRow.appendChild(customInput);
    customRow.appendChild(applyBtn);
    panel.appendChild(customRow);

    return panel;
  }

  function buildCaretEl(isExpanded) {
    const caret = buildIconEl('span', 'agy-sb-caret', ICON_CHEVRON_SVG);
    caret.setAttribute('data-expanded', isExpanded ? 'true' : 'false');
    return caret;
  }

  function buildHeader() {
    const header = buildEl('div', 'agy-sb-header');
    const topRow = buildEl('div', 'agy-sb-top-row');

    headerTitleEl = buildEl('span', 'agy-sb-title', t('header.title'));
    headerTitleEl.setAttribute('data-role', 'header-title');
    topRow.appendChild(headerTitleEl);

    const toolbar = buildEl('div', 'agy-sb-toolbar');
    newGrpBtnEl = buildEl('button', 'agy-sb-btn', t('action.newGroup'));
    newGrpBtnEl.type = 'button';
    newGrpBtnEl.setAttribute('data-action', 'new-group');
    newGrpBtnEl.addEventListener('click', () => {
      openMenuKey = null;
      inlineDialog = { kind: 'new-group', currentName: '' };
      render();
    });

    refBtnEl = buildIconEl('button', 'agy-sb-btn agy-sb-btn-icon', ICON_REFRESH_SVG);
    refBtnEl.type = 'button';
    refBtnEl.setAttribute('title', t('action.refreshWorktrees'));
    refBtnEl.setAttribute('aria-label', t('action.refreshWorktrees'));
    refBtnEl.setAttribute('data-action', 'refresh-worktrees');
    refBtnEl.addEventListener('click', () => void refreshBootstrap({ refreshWorktrees: true }));

    toolbar.appendChild(newGrpBtnEl);

    newProjBtnEl = buildEl('button', 'agy-sb-btn', t('action.newProject'));
    newProjBtnEl.type = 'button';
    newProjBtnEl.setAttribute('data-action', 'new-project');
    newProjBtnEl.addEventListener('click', () => {
      openMenuKey = null;
      inlineDialog = { kind: 'new-project', name: '', rootPath: '', groupId: '', createDir: false, errorText: '' };
      render();
    });
    toolbar.appendChild(newProjBtnEl);

    toolbar.appendChild(refBtnEl);
    topRow.appendChild(toolbar);
    header.appendChild(topRow);

    searchInputEl = buildEl('input', 'agy-sb-search');
    searchInputEl.type = 'search';
    searchInputEl.value = searchQuery;
    searchInputEl.placeholder = t('search.placeholder');
    searchInputEl.setAttribute('aria-label', t('aria.search'));
    searchInputEl.addEventListener('input', (e) => {
      searchQuery = String(e?.target?.value ?? searchInputEl.value ?? '');
      render();
    });
    header.appendChild(searchInputEl);
    return header;
  }

  function buildFooter() {
    const footer = buildEl('div', 'agy-sb-footer');
    settingsBtnEl = buildEl('button', 'agy-sb-footer-btn');
    settingsBtnEl.type = 'button';
    settingsBtnEl.setAttribute('data-action', 'open-settings');
    settingsBtnEl.setAttribute('aria-label', t('action.settings'));
    settingsBtnEl.setAttribute('title', t('action.settings'));
    settingsBtnEl.appendChild(buildIconEl('span', 'agy-sb-node-icon', ICON_SETTINGS_SVG));
    settingsBtnLabelEl = buildEl('span', 'agy-sb-label', t('action.settings'));
    settingsBtnEl.appendChild(settingsBtnLabelEl);
    settingsBtnEl.addEventListener('click', () => {
      const trigger = ctx?.anchors?.query?.('settings.openTrigger')
        || doc?.querySelector?.('[data-testid="settings-button"], [data-testid="open-settings-button"]');
      if (trigger && typeof trigger.click === 'function') {
        trigger.click();
      } else {
        void ctx?.settings?.open?.({ tab: 'plugins', pluginId: 'agy-daddy.sidebar' });
      }
    });

    sidebarSettingsBtnEl = buildIconEl('button', 'agy-sb-icon-btn', ICON_SLIDERS_SVG);
    sidebarSettingsBtnEl.type = 'button';
    sidebarSettingsBtnEl.setAttribute('data-action', 'open-sidebar-settings');
    sidebarSettingsBtnEl.setAttribute('title', t('action.sidebarSettings'));
    sidebarSettingsBtnEl.setAttribute('aria-label', t('action.sidebarSettings'));
    sidebarSettingsBtnEl.addEventListener('click', () => {
      void ctx?.settings?.open?.({ tab: 'plugins', pluginId: 'agy-daddy.sidebar' });
    });

    footer.appendChild(settingsBtnEl);
    footer.appendChild(sidebarSettingsBtnEl);
    return footer;
  }

  function renderSessionRow(session, containerId, depth, shortcutCounter) {
    const d = clampDepth(depth);
    const menuKey = `session:${containerId}:${session.cascadeId}`;
    const isMenuOpen = openMenuKey === menuKey;
    const row = buildEl('div', `agy-sb-row ${indentClassForDepth(d)}`);
    row.setAttribute('data-node-type', 'session');
    row.setAttribute('data-session-id', session.cascadeId);
    row.setAttribute('data-container-id', containerId);
    row.setAttribute('data-depth', String(d));
    row.setAttribute('data-active', session.cascadeId === activeSessionId ? 'true' : 'false');
    row.setAttribute('data-pinned', session.pinned ? 'true' : 'false');
    row.setAttribute('data-menu-open', isMenuOpen ? 'true' : 'false');
    row.setAttribute('draggable', 'true');

    const zone = session.pinned ? 'pinned' : 'normal';
    const handle = buildIconEl('span', 'agy-sb-handle', ICON_GRIP_SVG);
    handle.setAttribute('role', 'button');
    handle.setAttribute('tabindex', '0');
    handle.setAttribute('aria-label', t('aria.reorderSession'));
    handle.addEventListener('click', (e) => { e?.stopPropagation?.(); });

    row.addEventListener('dragstart', (e) => {
      e?.stopPropagation?.();
      startDrag({
        targetType: 'session',
        id: session.cascadeId,
        containerId,
        zone,
        projectId: session.projectId || null,
        worktreeId: session.worktreeId || null
      }, row, e);
    });
    row.addEventListener('dragend', () => endDrag());
    row.addEventListener('dragover', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      if (dragState?.targetType === 'session' && dragState.id !== session.cascadeId) {
        const cross = isCrossSessionContainer(dragState, {
          containerId,
          projectId: session.projectId || null,
          worktreeId: session.worktreeId || null
        });
        if (e?.dataTransfer) {
          try { e.dataTransfer.dropEffect = cross ? 'none' : 'move'; } catch {}
        }
        setActiveDropTarget(row, cross ? 'forbidden' : computeDropPosition(e, row));
      } else if (e?.dataTransfer) {
        try { e.dataTransfer.dropEffect = 'move'; } catch {}
      }
    });
    row.addEventListener('dragleave', (e) => {
      if (e?.relatedTarget && row.contains?.(e.relatedTarget)) return;
      if (activeDropRowEl === row) clearActiveDropTarget();
      else row.removeAttribute('data-drop-position');
    });
    row.addEventListener('drop', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      const pos = computeDropPosition(e, row);
      clearActiveDropTarget();
      void handleDropTarget({
        targetType: 'session',
        targetId: session.cascadeId,
        containerId,
        projectId: session.projectId || null,
        worktreeId: session.worktreeId || null,
        zone,
        position: pos
      });
    });

    if (showShortcutBadges && shortcutCounter.count < 9) {
      shortcutCounter.count += 1;
      const badge = buildEl('span', 'agy-sidebar-shortcut-badge', String(shortcutCounter.count));
      badge.setAttribute('data-agy-sidebar-shortcut', String(shortcutCounter.count));
      row.appendChild(badge);
    }

    row.appendChild(handle);
    if (session.isRunning) {
      row.appendChild(buildEl('span', 'agy-sb-dot'));
    }
    if (session.pinned) {
      const pinBadge = buildIconEl('span', 'agy-sb-pin-badge', ICON_PIN_SVG);
      pinBadge.setAttribute('data-badge', 'pinned');
      pinBadge.setAttribute('title', t('session.pinnedBadge'));
      row.appendChild(pinBadge);
    }

    const titleText = session.title || session.summary || session.cascadeId || t('session.untitled');
    const title = buildEl('span', 'agy-sb-label', titleText);
    title.setAttribute('title', titleText);
    row.appendChild(title);

    const meta = buildEl('span', 'agy-sb-meta');
    const statusBox = buildEl('span', 'agy-sb-session-status');
    if (!session.isRunning && session.unread) {
      const unreadDot = buildEl('span', 'agy-sb-unread-dot');
      unreadDot.setAttribute('data-unread', 'true');
      unreadDot.setAttribute('aria-label', t('session.unreadBadge'));
      unreadDot.setAttribute('title', t('session.unreadBadge'));
      statusBox.appendChild(unreadDot);
    }
    const timeSource = session.lastCompletedTime || session.lastModifiedTime || session.createdTime;
    const timeLabel = formatRelativeTime(timeSource, activeLocale);
    if (timeLabel) {
      const timeEl = buildEl('span', 'agy-sb-time', timeLabel);
      timeEl.setAttribute('data-role', 'session-time');
      if (timeSource) timeEl.setAttribute('title', String(timeSource));
      statusBox.appendChild(timeEl);
    }
    meta.appendChild(statusBox);

    const rowActions = buildEl('span', 'agy-sb-row-actions');
    const quickPinBtn = buildIconEl('button', 'agy-sb-icon-btn', ICON_PIN_SVG);
    quickPinBtn.type = 'button';
    quickPinBtn.setAttribute('data-action', 'toggle-pin-session');
    quickPinBtn.setAttribute('data-pinned', session.pinned ? 'true' : 'false');
    const pinLabel = session.pinned ? t('action.unpinSession') : t('action.pinSession');
    quickPinBtn.setAttribute('title', pinLabel);
    quickPinBtn.setAttribute('aria-label', pinLabel);
    quickPinBtn.addEventListener('click', async (e) => {
      e?.stopPropagation?.();
      openMenuKey = null;
      await ctx.bridge.post('/org/pin', { type: 'session', id: session.cascadeId, pinned: !session.pinned });
      await refreshBootstrap();
    });
    rowActions.appendChild(quickPinBtn);

    const moreBtn = buildIconEl('button', 'agy-sb-icon-btn', ICON_MORE_SVG);
    moreBtn.type = 'button';
    moreBtn.setAttribute('data-action', 'session-menu');
    moreBtn.setAttribute('aria-label', t('aria.sessionActions'));
    moreBtn.setAttribute('title', t('aria.sessionActions'));
    moreBtn.addEventListener('click', (e) => {
      e?.stopPropagation?.();
      openMenuKey = openMenuKey === menuKey ? null : menuKey;
      render();
    });
    rowActions.appendChild(moreBtn);
    meta.appendChild(rowActions);
    row.appendChild(meta);

    row.addEventListener('click', () => {
      openMenuKey = null;
      void activateSessionRow(session);
    });

    const wrap = buildEl('div', 'agy-sb-session-wrap');
    wrap.appendChild(row);

    if (openMenuKey === `session:${containerId}:${session.cascadeId}`) {
      const menu = buildEl('div', 'agy-sb-menu');
      menu.setAttribute('data-depth', String(d));
      const pinBtn = buildEl('button', 'agy-sb-menu-item', session.pinned ? t('action.unpinSession') : t('action.pinSession'));
      pinBtn.type = 'button';
      pinBtn.addEventListener('click', async () => {
        openMenuKey = null;
        await ctx.bridge.post('/org/pin', { type: 'session', id: session.cascadeId, pinned: !session.pinned });
        await refreshBootstrap();
      });
      const archBtn = buildEl('button', 'agy-sb-menu-item', session.archived ? t('action.unarchive') : t('action.archive'));
      archBtn.type = 'button';
      archBtn.addEventListener('click', async () => {
        openMenuKey = null;
        await ctx.bridge.post('/session/archive', {
          cascadeId: session.cascadeId,
          archived: !session.archived,
          stepCount: session.stepCount || 0,
          isRunning: Boolean(session.isRunning),
          projectId: session.projectId || null,
          titleSnapshot: session.title || session.summary || ''
        });
        await refreshBootstrap();
      });
      const delBtn = buildEl('button', 'agy-sb-menu-item', t('action.deleteSession'));
      delBtn.type = 'button';
      delBtn.addEventListener('click', async () => {
        openMenuKey = null;
        const delRes = await ctx.bridge.post('/session/delete', { cascadeId: session.cascadeId });
        if (delRes?.ok) {
          await refreshBootstrap();
        } else if (delRes?.canFallbackLocalHide) {
          toastBanner = {
            tone: 'warn',
            text: t('error.hostDeleteUnavailable'),
            localHideCascadeId: session.cascadeId
          };
          render();
        } else {
          toastBanner = { tone: 'error', text: translateError(delRes?.error, 'error.deleteSessionFailed') };
          render();
        }
      });
      menu.appendChild(pinBtn);
      menu.appendChild(archBtn);
      menu.appendChild(delBtn);
      wrap.appendChild(menu);
    }

    return wrap;
  }

  function renderDraftSessionRow(draft, depth) {
    const d = clampDepth(depth);
    const wrap = buildEl('div', 'agy-sb-session-wrap');
    const row = buildEl('div', `agy-sb-row ${indentClassForDepth(d)}`);
    row.setAttribute('data-node-type', 'session');
    row.setAttribute('data-draft', 'true');
    row.setAttribute('data-draft-id', draft.draftId);
    row.setAttribute('data-draft-status', draft.status);
    row.setAttribute('data-active', 'true');
    row.setAttribute('data-depth', String(d));

    row.appendChild(buildIconEl('span', 'agy-sb-node-icon', ICON_DRAFT_SVG));
    const label = buildEl('span', 'agy-sb-label', t('session.newDraft'));
    label.setAttribute('title', draft.worktreePath || t('session.newDraft'));
    row.appendChild(label);

    const meta = buildEl('span', 'agy-sb-meta');
    const badge = buildEl(
      'span',
      'agy-sb-badge',
      draft.status === 'committing' ? t('session.creatingBadge') : t('session.draftBadge')
    );
    badge.setAttribute('data-tone', 'accent');
    badge.setAttribute('data-badge', 'draft');
    meta.appendChild(badge);

    if (draft.status !== 'committing') {
      const closeBtn = buildIconEl('button', 'agy-sb-icon-btn', ICON_CLOSE_SVG);
      closeBtn.type = 'button';
      closeBtn.setAttribute('data-action', 'dismiss-draft');
      closeBtn.setAttribute('title', t('action.dismissDraft'));
      closeBtn.setAttribute('aria-label', t('action.dismissDraft'));
      closeBtn.addEventListener('click', (e) => {
        e?.stopPropagation?.();
        cancelDraftSession();
      });
      meta.appendChild(closeBtn);
    }
    row.appendChild(meta);
    row.addEventListener('click', () => {
      try { getComposerEditorEl()?.focus?.(); } catch {}
    });
    wrap.appendChild(row);
    return wrap;
  }

  function doesDraftMatchWorktree(draft, proj, wt) {
    if (!draft) return false;
    if (draft.worktreeId && wt.worktreeId && draft.worktreeId === wt.worktreeId) return true;
    if (draft.worktreePath && wt.path && isSameWorkspacePath(draft.worktreePath, wt.path)) return true;
    return Boolean(!draft.worktreeId && !draft.worktreePath && draft.projectId === proj.id && wt.isMain);
  }

  function doesDraftMatchFlatProject(draft, proj) {
    if (!draft || proj.isMultiWorktree) return false;
    if (draft.projectId && draft.projectId === proj.id) return true;
    return Boolean(draft.worktreePath && proj.rootPath && isSameWorkspacePath(draft.worktreePath, proj.rootPath));
  }

  function renderSessionList(sessions, containerId, depth, shortcutCounter, sortSessionsFn = null, draftForList = null) {
    const sorter = sortSessionsFn || ((list, orderIds) => sortByOrderIds(list, orderIds, (s) => s.cascadeId));
    const pinnedSessions = sorter(
      sessions.filter((s) => s.pinned),
      orgState.sessionOrder?.[containerId]?.pinned || []
    );
    const normalSessions = sorter(
      sessions.filter((s) => !s.pinned),
      orgState.sessionOrder?.[containerId]?.normal || []
    );
    const frag = buildEl('div', 'agy-sb-session-list');
    if (draftForList) {
      frag.appendChild(renderDraftSessionRow(draftForList, depth));
    }
    for (const s of [...pinnedSessions, ...normalSessions]) {
      frag.appendChild(renderSessionRow(s, containerId, depth, shortcutCounter));
    }
    return frag;
  }

  function renderWorktreeSubgroup(proj, wt, wtSessions, shortcutCounter, depth = 2, sortSessionsFn = null) {
    const d = clampDepth(depth);
    const wtWrap = buildEl('div', 'agy-sb-worktree-wrap');
    wtWrap.setAttribute('data-worktree-id', wt.worktreeId);
    const hasDraft = doesDraftMatchWorktree(draftSession, proj, wt);
    const isExpanded = searchQuery || hasDraft
      ? true
      : isNodeExpanded('worktree', wt.worktreeId);
    const isMissing = wt.status === 'missing' || wt.prunable;
    const isBare = Boolean(wt.bare);
    const isCurrentWindow = Boolean(
      wt.path && orgState.hostWindowWorkspace && isSameWorkspacePath(wt.path, orgState.hostWindowWorkspace)
    );
    const branchDisplay = isBare
      ? ''
      : (wt.detached
        ? t('wt.detachedHead', { commit: wt.headShort || (wt.head ? wt.head.slice(0, 7) : 'HEAD') })
        : String(wt.branch || '').trim());

    const row = buildEl('div', `agy-sb-row ${indentClassForDepth(d)}`);
    row.setAttribute('data-node-type', 'worktree');
    row.setAttribute('data-worktree-id', wt.worktreeId);
    row.setAttribute('data-worktree-status', wt.status || 'ready');
    if (branchDisplay) {
      row.setAttribute('data-worktree-branch', branchDisplay);
    }
    row.setAttribute('data-depth', String(d));
    row.setAttribute('data-active', isCurrentWindow ? 'true' : 'false');
    row.setAttribute('data-menu-open', openMenuKey === `wt:${wt.worktreeId}` ? 'true' : 'false');

    row.appendChild(buildCaretEl(isExpanded));
    row.appendChild(buildIconEl('span', 'agy-sb-node-icon', ICON_WORKTREE_SVG));
    const wtDirName = normalizePathForCompare(wt.path).split('/').filter(Boolean).pop() || '';
    const wtPrimaryBranch = branchDisplay || (isBare ? t('wt.bareBadge') : (wtDirName || wt.displayLabel || wt.path));
    const wtSubpathText = wt.displaySubpath && wt.displaySubpath !== 'Main'
      ? wt.displaySubpath
      : (wtDirName || wt.path || '');

    const stack = buildEl('div', 'agy-sb-wt-stack');
    const titleLine = buildEl('div', 'agy-sb-wt-title-line');
    const branchEl = buildEl('span', 'agy-sb-wt-branch', wtPrimaryBranch);
    if (branchDisplay) {
      branchEl.setAttribute('data-role', 'worktree-branch');
      branchEl.setAttribute('data-branch', branchDisplay);
      branchEl.setAttribute('title', t('wt.branchTitle', { branch: branchDisplay }));
    } else {
      branchEl.setAttribute('title', wt.path || wtPrimaryBranch);
    }
    titleLine.appendChild(branchEl);

    if (isCurrentWindow) {
      const curBadge = buildEl('span', 'agy-sb-tag', t('wt.currentWindowBadge'));
      curBadge.setAttribute('data-tone', 'accent');
      curBadge.setAttribute('data-badge', 'current-window');
      titleLine.appendChild(curBadge);
    }
    if (wt.isMain && !wt.bare) {
      titleLine.appendChild(buildEl('span', 'agy-sb-tag', t('wt.mainBadge')));
    }
    if (wt.locked) {
      const lockBadge = buildEl('span', 'agy-sb-tag', t('wt.lockedBadge'));
      lockBadge.setAttribute('data-tone', 'warn');
      titleLine.appendChild(lockBadge);
    }
    if (isMissing) {
      const missBadge = buildEl('span', 'agy-sb-tag', t('wt.missingBadge'));
      missBadge.setAttribute('data-tone', 'danger');
      titleLine.appendChild(missBadge);
    } else if (isBare) {
      titleLine.appendChild(buildEl('span', 'agy-sb-tag', t('wt.bareBadge')));
    }
    stack.appendChild(titleLine);

    if (settings.showWorktreePathHint && wtSubpathText) {
      const subEl = buildEl('span', 'agy-sb-wt-subpath', wtSubpathText);
      subEl.setAttribute('title', wt.path || wtSubpathText);
      stack.appendChild(subEl);
    }
    row.appendChild(stack);

    const meta = buildEl('span', 'agy-sb-meta');
    const metaIdle = buildEl('span', 'agy-sb-meta-idle');
    metaIdle.appendChild(buildEl('span', 'agy-sb-count', String(wtSessions.length)));
    meta.appendChild(metaIdle);

    const rowActions = buildEl('span', 'agy-sb-row-actions');
    if (!isBare) {
      const addBtn = buildIconEl('button', 'agy-sb-icon-btn', ICON_PLUS_SVG);
      addBtn.type = 'button';
      addBtn.disabled = isMissing;
      addBtn.setAttribute('data-action', 'new-worktree-session');
      addBtn.setAttribute('title', isMissing ? t('error.worktreeMissing') : t('action.newSession'));
      addBtn.setAttribute('aria-label', isMissing ? t('error.worktreeMissing') : t('action.newSession'));
      addBtn.addEventListener('click', (e) => {
        e?.stopPropagation?.();
        startDraftSession({
          projectId: proj.id,
          projectName: proj.name || proj.rootPath || proj.id,
          worktreeId: wt.worktreeId,
          worktreePath: wt.path,
          workspaceUri: wt.uri || '',
          branch: branchDisplay,
          isMissing,
          isBare
        });
      });
      rowActions.appendChild(addBtn);
    }

    const menuBtn = buildIconEl('button', 'agy-sb-icon-btn', ICON_MORE_SVG);
    menuBtn.type = 'button';
    menuBtn.setAttribute('data-action', 'worktree-menu');
    menuBtn.setAttribute('aria-label', t('aria.worktreeActions'));
    menuBtn.setAttribute('title', t('aria.worktreeActions'));
    menuBtn.addEventListener('click', (e) => {
      e?.stopPropagation?.();
      const mk = `wt:${wt.worktreeId}`;
      openMenuKey = openMenuKey === mk ? null : mk;
      render();
    });
    rowActions.appendChild(menuBtn);
    meta.appendChild(rowActions);
    row.appendChild(meta);

    row.addEventListener('click', () => {
      openMenuKey = null;
      void toggleCollapse('worktree', wt.worktreeId);
    });
    row.addEventListener('dragover', (e) => {
      if (dragState?.targetType !== 'session') return;
      e?.preventDefault?.();
      e?.stopPropagation?.();
      const crossWt = dragState.containerId !== wt.worktreeId
        || Boolean(dragState.worktreeId && dragState.worktreeId !== wt.worktreeId);
      if (e?.dataTransfer) {
        try { e.dataTransfer.dropEffect = crossWt ? 'none' : 'move'; } catch {}
      }
      if (crossWt) {
        setActiveDropTarget(row, 'forbidden');
      } else {
        scheduleHoverExpand('worktree', wt.worktreeId);
      }
    });
    row.addEventListener('dragleave', (e) => {
      if (e?.relatedTarget && row.contains?.(e.relatedTarget)) return;
      if (activeDropRowEl === row) clearActiveDropTarget();
      else row.removeAttribute('data-drop-position');
    });
    row.addEventListener('drop', (e) => {
      if (dragState?.targetType !== 'session') return;
      e?.preventDefault?.();
      e?.stopPropagation?.();
      clearActiveDropTarget();
      const crossWt = dragState.containerId !== wt.worktreeId
        || Boolean(dragState.worktreeId && dragState.worktreeId !== wt.worktreeId);
      if (crossWt) {
        void handleDropTarget({
          targetType: 'session',
          containerId: wt.worktreeId,
          projectId: proj.id,
          worktreeId: wt.worktreeId,
          zone: dragState.zone,
          forbiddenCrossContainer: true
        });
      } else {
        void handleDropTarget({
          targetType: 'session',
          containerId: wt.worktreeId,
          projectId: proj.id,
          worktreeId: wt.worktreeId,
          zone: dragState.zone
        });
      }
    });
    wtWrap.appendChild(row);

    if (openMenuKey === `wt:${wt.worktreeId}`) {
      const menu = buildEl('div', 'agy-sb-menu');
      menu.setAttribute('data-depth', String(d));
      if (!isBare && !isMissing) {
        menu.appendChild(buildMenuItemEl({
          label: t('action.newSession'),
          iconSvg: ICON_PLUS_SVG,
          action: 'new-worktree-session-menu',
          onClick: () => {
            openMenuKey = null;
            startDraftSession({
              projectId: proj.id,
              projectName: proj.name || proj.rootPath || proj.id,
              worktreeId: wt.worktreeId,
              worktreePath: wt.path,
              workspaceUri: wt.uri || '',
              branch: branchDisplay,
              isMissing,
              isBare
            });
          }
        }));

        menu.appendChild(buildMenuItemEl({
          label: t('action.openNewWindow'),
          iconSvg: ICON_WINDOW_SVG,
          action: 'open-worktree-window',
          onClick: () => {
            openMenuKey = null;
            void openWorkspaceWindow(wt.path);
          }
        }));

        if (wt.path) {
          menu.appendChild(buildMenuItemEl({
            label: t('action.revealInFinder'),
            iconSvg: ICON_FINDER_SVG,
            action: 'reveal-worktree-finder',
            onClick: () => {
              openMenuKey = null;
              void revealInFinder(wt.path);
            }
          }));
        }
      }
      if (!wt.isMain && !isBare) {
        const hasRunning = wtSessions.some((s) => s.isRunning);
        menu.appendChild(buildMenuItemEl({
          label: t('action.removeWorktree'),
          iconSvg: ICON_TRASH_SVG,
          action: 'remove-worktree',
          tone: 'danger',
          disabled: Boolean(wt.locked || hasRunning),
          onClick: () => {
            openMenuKey = null;
            inlineDialog = {
              kind: 'remove-worktree',
              repoRoot: proj.repoRootPath || proj.rootPath,
              path: wt.path,
              label: wt.displayLabel || wt.path
            };
            render();
          }
        }));
      }
      if (isMissing) {
        menu.appendChild(buildMenuItemEl({
          label: t('action.pruneWorktrees'),
          iconSvg: ICON_REFRESH_SVG,
          action: 'prune-worktrees',
          onClick: async () => {
            openMenuKey = null;
            const pruneRes = await ctx.bridge.post('/worktree/mutate', {
              root: proj.repoRootPath || proj.rootPath,
              action: 'prune'
            });
            if (pruneRes?.ok) {
              await refreshBootstrap({ refreshWorktrees: true });
            } else {
              toastBanner = { tone: 'error', text: translateError(pruneRes?.error, 'error.worktreePruneFailed') };
              render();
            }
          }
        }));
      }
      wtWrap.appendChild(menu);
    }

    if (isExpanded) {
      if (wtSessions.length > 0 || hasDraft) {
        wtWrap.appendChild(renderSessionList(
          wtSessions,
          wt.worktreeId,
          d + 1,
          shortcutCounter,
          sortSessionsFn,
          hasDraft ? draftSession : null
        ));
      } else if (!searchQuery) {
        const emptyEl = buildEl('div', 'agy-sb-empty', t('empty.sessions'));
        emptyEl.setAttribute('data-depth', String(clampDepth(d + 1)));
        wtWrap.appendChild(emptyEl);
      }
    }
    return wtWrap;
  }

  function renderProjectNode(proj, projSessions, shortcutCounter, depth = 1, sortSessionsFn = null, opts = {}) {
    const pinnedSection = Boolean(opts?.pinnedSection);
    const archivedSection = Boolean(opts?.archivedSection || proj.archived);
    const d = clampDepth(depth);
    const pWrap = buildEl('div', 'agy-sb-project-wrap');
    pWrap.setAttribute('data-project-id', proj.id);
    pWrap.setAttribute('data-multi-worktree', proj.isMultiWorktree ? 'true' : 'false');
    pWrap.setAttribute('data-archived', proj.archived ? 'true' : 'false');

    const hasDraftInProject = Boolean(
      draftSession && (
        draftSession.projectId === proj.id
        || (draftSession.worktreePath && proj.rootPath && isSameWorkspacePath(draftSession.worktreePath, proj.rootPath))
        || (Array.isArray(proj.worktrees) && proj.worktrees.some((w) => doesDraftMatchWorktree(draftSession, proj, w)))
      )
    );
    const isExpanded = searchQuery || hasDraftInProject
      ? true
      : isNodeExpanded('project', proj.id);
    const isCurrentProject = Boolean(
      !proj.isMultiWorktree
      && proj.rootPath
      && orgState.hostWindowWorkspace
      && isSameWorkspacePath(proj.rootPath, orgState.hostWindowWorkspace)
    );

    const row = buildEl('div', `agy-sb-row ${indentClassForDepth(d)}`);
    row.setAttribute('data-node-type', 'project');
    row.setAttribute('data-project-id', proj.id);
    row.setAttribute('data-depth', String(d));
    row.setAttribute('data-active', isCurrentProject ? 'true' : 'false');
    row.setAttribute('data-pinned', proj.pinned ? 'true' : 'false');
    row.setAttribute('data-archived', proj.archived ? 'true' : 'false');
    row.setAttribute('data-menu-open', openMenuKey === `proj:${proj.id}` ? 'true' : 'false');
    row.setAttribute('draggable', 'true');

    const projContainerId = pinnedSection ? '__pinned_projects__' : (proj.groupId || '__ungrouped__');
    const projZone = pinnedSection || proj.pinned ? 'pinned' : 'normal';
    const handle = buildIconEl('span', 'agy-sb-handle', ICON_GRIP_SVG);
    handle.setAttribute('role', 'button');
    handle.setAttribute('tabindex', '0');
    handle.setAttribute('aria-label', t('aria.reorderProject'));
    handle.addEventListener('click', (e) => { e?.stopPropagation?.(); });
    row.addEventListener('dragstart', (e) => {
      e?.stopPropagation?.();
      startDrag({
        targetType: 'project',
        id: proj.id,
        groupId: proj.groupId || null,
        containerId: projContainerId,
        zone: projZone,
        archived: Boolean(proj.archived),
        rootPath: proj.rootPath || '',
        projectName: proj.name || ''
      }, row, e);
    });
    row.addEventListener('dragend', () => endDrag());
    row.addEventListener('dragover', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      if (dragState?.targetType === 'project' && dragState.id !== proj.id) {
        if (e?.dataTransfer) {
          try { e.dataTransfer.dropEffect = 'move'; } catch {}
        }
        if (archivedSection) {
          setActiveDropTarget(row, 'inside');
        } else {
          setActiveDropTarget(row, computeDropPosition(e, row));
        }
      } else if (dragState?.targetType === 'session') {
        const crossProj = Boolean(dragState.projectId && dragState.projectId !== proj.id)
          || (!proj.isMultiWorktree && dragState.containerId !== proj.id);
        if (e?.dataTransfer) {
          try { e.dataTransfer.dropEffect = crossProj ? 'none' : 'move'; } catch {}
        }
        if (crossProj) {
          setActiveDropTarget(row, 'forbidden');
        } else {
          scheduleHoverExpand('project', proj.id);
        }
      } else if (e?.dataTransfer) {
        try { e.dataTransfer.dropEffect = 'move'; } catch {}
      }
    });
    row.addEventListener('dragleave', (e) => {
      if (e?.relatedTarget && row.contains?.(e.relatedTarget)) return;
      if (activeDropRowEl === row) clearActiveDropTarget();
      else row.removeAttribute('data-drop-position');
    });
    row.addEventListener('drop', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      const pos = archivedSection ? 'inside' : computeDropPosition(e, row);
      clearActiveDropTarget();
      if (dragState?.targetType === 'project') {
        if (archivedSection) {
          void handleDropTarget({ targetType: 'project', archiveProject: true });
          return;
        }
        void handleDropTarget({
          targetType: 'project',
          targetId: proj.id,
          toGroupId: pinnedSection ? '__pinned_projects__' : (proj.groupId || null),
          containerId: projContainerId,
          zone: projZone,
          position: pos
        });
      } else if (dragState?.targetType === 'session') {
        const crossProj = Boolean(dragState.projectId && dragState.projectId !== proj.id)
          || (!proj.isMultiWorktree && dragState.containerId !== proj.id);
        if (crossProj) {
          void handleDropTarget({
            targetType: 'session',
            containerId: proj.id,
            projectId: proj.id,
            zone: dragState.zone,
            forbiddenCrossContainer: true
          });
        } else {
          endDrag();
        }
      }
    });

    row.appendChild(handle);
    row.appendChild(buildCaretEl(isExpanded));
    row.appendChild(buildEntityIconEl(proj.icon, 'project'));
    if (proj.pinned && !archivedSection) {
      const pinBadge = buildIconEl('span', 'agy-sb-pin-badge', ICON_PIN_SVG);
      pinBadge.setAttribute('data-badge', 'pinned');
      pinBadge.setAttribute('title', t('session.pinnedBadge'));
      row.appendChild(pinBadge);
    }
    const projTitle = proj.name || proj.rootPath || proj.id;
    const labelEl = buildEl('span', 'agy-sb-label', projTitle);
    labelEl.setAttribute('title', proj.rootPath || projTitle);
    row.appendChild(labelEl);

    const meta = buildEl('span', 'agy-sb-meta');
    const metaIdle = buildEl('span', 'agy-sb-meta-idle');
    if (isCurrentProject) {
      const curBadge = buildEl('span', 'agy-sb-tag', t('wt.currentWindowBadge'));
      curBadge.setAttribute('data-tone', 'accent');
      curBadge.setAttribute('data-badge', 'current-window');
      metaIdle.appendChild(curBadge);
    }
    if (proj.isMultiWorktree && Array.isArray(proj.worktrees)) {
      metaIdle.appendChild(buildEl('span', 'agy-sb-tag', t('wt.countBadge', { count: proj.worktrees.length })));
    }
    metaIdle.appendChild(buildEl('span', 'agy-sb-count', String(projSessions.length)));
    meta.appendChild(metaIdle);

    const rowActions = buildEl('span', 'agy-sb-row-actions');
    if (!archivedSection) {
      const pinProjBtn = buildIconEl('button', 'agy-sb-icon-btn', ICON_PIN_SVG);
      pinProjBtn.type = 'button';
      pinProjBtn.setAttribute('data-action', 'toggle-pin-project');
      pinProjBtn.setAttribute('data-pinned', proj.pinned ? 'true' : 'false');
      const pinProjLabel = proj.pinned ? t('action.unpinProject') : t('action.pinProject');
      pinProjBtn.setAttribute('title', pinProjLabel);
      pinProjBtn.setAttribute('aria-label', pinProjLabel);
      pinProjBtn.addEventListener('click', async (e) => {
        e?.stopPropagation?.();
        openMenuKey = null;
        await ctx.bridge.post('/org/pin', {
          type: 'project',
          id: proj.id,
          pinned: !proj.pinned,
          rootPath: proj.rootPath,
          projectName: proj.name
        });
        await refreshBootstrap();
      });
      rowActions.appendChild(pinProjBtn);

      const addBtn = buildIconEl('button', 'agy-sb-icon-btn', ICON_PLUS_SVG);
      addBtn.type = 'button';
      addBtn.setAttribute('data-action', 'new-project-session');
      addBtn.setAttribute('title', t('action.newSession'));
      addBtn.setAttribute('aria-label', t('action.newSession'));
      addBtn.addEventListener('click', (e) => {
        e?.stopPropagation?.();
        const firstReadyWt = Array.isArray(proj.worktrees)
          ? proj.worktrees.find((w) => w.isMain && !w.bare && w.status !== 'missing')
            || proj.worktrees.find((w) => !w.bare && w.status !== 'missing')
          : null;
        startDraftSession({
          projectId: proj.id,
          projectName: proj.name || proj.rootPath || proj.id,
          worktreeId: firstReadyWt?.worktreeId || null,
          worktreePath: firstReadyWt?.path || proj.rootPath || '',
          workspaceUri: firstReadyWt?.uri || proj.uri || '',
          branch: firstReadyWt?.branch || ''
        });
      });
      rowActions.appendChild(addBtn);
    }

    const menuBtn = buildIconEl('button', 'agy-sb-icon-btn', ICON_MORE_SVG);
    menuBtn.type = 'button';
    menuBtn.setAttribute('data-action', 'project-menu');
    menuBtn.setAttribute('aria-label', t('aria.projectActions'));
    menuBtn.setAttribute('title', t('aria.projectActions'));
    menuBtn.addEventListener('click', (e) => {
      e?.stopPropagation?.();
      const mk = `proj:${proj.id}`;
      openMenuKey = openMenuKey === mk ? null : mk;
      render();
    });
    rowActions.appendChild(menuBtn);
    meta.appendChild(rowActions);
    row.appendChild(meta);

    row.addEventListener('click', () => {
      openMenuKey = null;
      void toggleCollapse('project', proj.id);
    });
    pWrap.appendChild(row);

    if (openMenuKey === `proj:${proj.id}`) {
      const menu = buildEl('div', 'agy-sb-menu');
      menu.setAttribute('data-depth', String(d));

      // Top 4 core items matching official reference menu
      menu.appendChild(buildMenuItemEl({
        label: t('action.copyProjectName'),
        iconSvg: ICON_COPY_SVG,
        action: 'copy-project-name',
        onClick: () => {
          openMenuKey = null;
          void copyProjectName(proj);
        }
      }));

      menu.appendChild(buildMenuItemEl({
        label: t('action.projectConfig'),
        iconSvg: ICON_CONFIG_SVG,
        action: 'project-config',
        onClick: () => {
          openMenuKey = null;
          inlineDialog = {
            kind: 'project-config',
            projectId: proj.id,
            name: proj.name || proj.rootPath || proj.id,
            icon: proj.icon || null,
            groupId: proj.groupId || '',
            rootPath: proj.rootPath || '',
            workspaceUri: proj.uri || ''
          };
          render();
        }
      }));

      menu.appendChild(buildMenuItemEl({
        label: t('action.revealInFinder'),
        iconSvg: ICON_FINDER_SVG,
        action: 'reveal-in-finder',
        disabled: !proj.rootPath,
        onClick: () => {
          openMenuKey = null;
          if (proj.rootPath) void revealInFinder(proj.rootPath);
        }
      }));

      menu.appendChild(buildMenuItemEl({
        label: proj.archived ? t('action.unarchiveProject') : t('action.archiveProject'),
        iconSvg: ICON_ARCHIVE_SVG,
        action: proj.archived ? 'unarchive-project' : 'archive-project',
        onClick: async () => {
          openMenuKey = null;
          const archRes = await ctx.bridge.post('/org/project', {
            action: proj.archived ? 'unarchive' : 'archive',
            id: proj.id,
            archived: !proj.archived,
            rootPath: proj.rootPath || '',
            projectName: proj.name || ''
          });
          if (archRes?.ok) {
            await refreshBootstrap();
          } else {
            toastBanner = { tone: 'error', text: translateError(archRes?.error, 'error.archiveProjectFailed') };
            render();
          }
        }
      }));

      menu.appendChild(buildMenuItemEl({
        label: t('action.deleteProject'),
        iconSvg: ICON_TRASH_SVG,
        action: 'delete-project',
        tone: 'danger',
        onClick: () => {
          openMenuKey = null;
          inlineDialog = {
            kind: 'delete-project',
            projectId: proj.id,
            projectName: proj.name || proj.rootPath || proj.id,
            rootPath: proj.rootPath || '',
            workspaceUri: proj.uri || ''
          };
          render();
        }
      }));

      menu.appendChild(buildEl('div', 'agy-sb-menu-divider'));

      menu.appendChild(buildMenuItemEl({
        label: t('action.customizeIcon'),
        iconSvg: ICON_PALETTE_SVG,
        action: 'customize-project-icon',
        onClick: () => {
          openMenuKey = null;
          inlineDialog = {
            kind: 'icon-picker',
            targetType: 'project',
            targetId: proj.id,
            name: proj.name || proj.rootPath || proj.id,
            rootPath: proj.rootPath || '',
            workspaceUri: proj.uri || '',
            currentIcon: proj.icon || null
          };
          render();
        }
      }));

      menu.appendChild(buildMenuItemEl({
        label: proj.pinned ? t('action.unpinProject') : t('action.pinProject'),
        iconSvg: ICON_PIN_SVG,
        action: 'pin-project',
        onClick: async () => {
          openMenuKey = null;
          await ctx.bridge.post('/org/pin', {
            type: 'project',
            id: proj.id,
            pinned: !proj.pinned,
            rootPath: proj.rootPath,
            projectName: proj.name
          });
          await refreshBootstrap();
        }
      }));

      if (proj.rootPath) {
        menu.appendChild(buildMenuItemEl({
          label: t('action.openProjectWindow'),
          iconSvg: ICON_WINDOW_SVG,
          action: 'open-project-window',
          onClick: () => {
            openMenuKey = null;
            void openWorkspaceWindow(proj.rootPath);
          }
        }));

        menu.appendChild(buildMenuItemEl({
          label: t('action.newWorktree'),
          iconSvg: ICON_WORKTREE_SVG,
          action: 'new-worktree',
          onClick: () => {
            openMenuKey = null;
            inlineDialog = {
              kind: 'new-worktree',
              repoRoot: proj.repoRootPath || proj.rootPath,
              projectName: proj.name || proj.rootPath
            };
            render();
          }
        }));
      }

      const moveHeader = buildEl('div', 'agy-sb-section-title', t('action.moveToGroup'));
      menu.appendChild(moveHeader);
      const ungroupedOpt = buildEl('button', 'agy-sb-menu-item', `${!proj.groupId ? '✓ ' : ''}${t('section.ungrouped')}`);
      ungroupedOpt.type = 'button';
      ungroupedOpt.addEventListener('click', () => void moveProjectToGroup(proj, null));
      menu.appendChild(ungroupedOpt);
      for (const g of orgState.groups) {
        const opt = buildEl('button', 'agy-sb-menu-item', `${proj.groupId === g.id ? '✓ ' : ''}${g.name}`);
        opt.type = 'button';
        opt.addEventListener('click', () => void moveProjectToGroup(proj, g.id));
        menu.appendChild(opt);
      }

      pWrap.appendChild(menu);
    }

    if (isExpanded) {
      const flatDraft = doesDraftMatchFlatProject(draftSession, proj) ? draftSession : null;
      if (proj.isMultiWorktree && Array.isArray(proj.worktrees) && proj.worktrees.length > 0) {
        let orderedWts = sortWorktreesForView(proj.worktrees, projSessions);
        if (settings.autoSortByLatestReply) {
          const wtOrderMap = new Map(orderedWts.map((w, i) => [w.worktreeId, i]));
          const wtLatestMs = new Map();
          for (const w of orderedWts) {
            let maxMs = 0;
            for (const s of projSessions) {
              if (s.worktreeId === w.worktreeId) {
                const ms = getLatestReplyMs(s);
                if (ms > maxMs) maxMs = ms;
              }
            }
            wtLatestMs.set(w.worktreeId, maxMs);
          }
          orderedWts = [...orderedWts].sort((a, b) => {
            const diff = (wtLatestMs.get(b.worktreeId) || 0) - (wtLatestMs.get(a.worktreeId) || 0);
            if (diff !== 0) return diff;
            return (wtOrderMap.get(a.worktreeId) || 0) - (wtOrderMap.get(b.worktreeId) || 0);
          });
        }
        for (const wt of orderedWts) {
          const wtSessions = projSessions.filter((s) => s.worktreeId === wt.worktreeId);
          pWrap.appendChild(renderWorktreeSubgroup(proj, wt, wtSessions, shortcutCounter, d + 1, sortSessionsFn));
        }
      } else if (projSessions.length > 0 || flatDraft) {
        // Single-repo or plain directory: strictly 2-level flat structure (zero redundant worktree subgroup)
        pWrap.appendChild(renderSessionList(projSessions, proj.id, d + 1, shortcutCounter, sortSessionsFn, flatDraft));
      } else if (!searchQuery) {
        const emptyEl = buildEl('div', 'agy-sb-empty', t('empty.sessions'));
        emptyEl.setAttribute('data-depth', String(clampDepth(d + 1)));
        emptyEl.addEventListener('dragover', (e) => {
          if (dragState?.targetType !== 'session') return;
          e?.preventDefault?.();
          e?.stopPropagation?.();
          const crossProj = dragState.containerId !== proj.id
            || Boolean(dragState.projectId && dragState.projectId !== proj.id);
          if (e?.dataTransfer) {
            try { e.dataTransfer.dropEffect = crossProj ? 'none' : 'move'; } catch {}
          }
          if (crossProj) {
            setActiveDropTarget(emptyEl, 'forbidden');
          }
        });
        emptyEl.addEventListener('dragleave', (e) => {
          if (e?.relatedTarget && emptyEl.contains?.(e.relatedTarget)) return;
          if (activeDropRowEl === emptyEl) clearActiveDropTarget();
          else emptyEl.removeAttribute('data-drop-position');
        });
        emptyEl.addEventListener('drop', (e) => {
          if (dragState?.targetType !== 'session') return;
          e?.preventDefault?.();
          e?.stopPropagation?.();
          clearActiveDropTarget();
          const crossProj = dragState.containerId !== proj.id
            || Boolean(dragState.projectId && dragState.projectId !== proj.id);
          if (crossProj) {
            void handleDropTarget({
              targetType: 'session',
              containerId: proj.id,
              projectId: proj.id,
              zone: dragState.zone,
              forbiddenCrossContainer: true
            });
          } else {
            endDrag();
          }
        });
        pWrap.appendChild(emptyEl);
      }
    }
    return pWrap;
  }

  function renderGroupNode(group, allProjects, sessionsByProj, shortcutCounter, sortProjectsFn = null, sortSessionsFn = null) {
    const gWrap = buildEl('div', 'agy-sb-group-wrap');
    gWrap.setAttribute('data-group-id', group.id);
    const groupProjects = allProjects.filter((p) => p.groupId === group.id);
    const hasDraftInGroup = Boolean(draftSession?.projectId && groupProjects.some((p) => p.id === draftSession.projectId));
    const isExpanded = (searchQuery || hasDraftInGroup) ? true : isNodeExpanded('group', group.id);

    const projectSorter = sortProjectsFn || ((list, orderIds) => sortByOrderIds(list, orderIds, (p) => p.id));
    const normalProjects = projectSorter(
      groupProjects.filter((p) => !p.pinned),
      orgState.projectOrder?.[group.id]?.normal || []
    );

    const row = buildEl('div', `agy-sb-row ${indentClassForDepth(0)}`);
    row.setAttribute('data-node-type', 'group');
    row.setAttribute('data-group-id', group.id);
    row.setAttribute('data-depth', '0');
    row.setAttribute('data-menu-open', openMenuKey === `group:${group.id}` ? 'true' : 'false');
    row.setAttribute('draggable', 'true');

    const handle = buildIconEl('span', 'agy-sb-handle', ICON_GRIP_SVG);
    handle.setAttribute('role', 'button');
    handle.setAttribute('tabindex', '0');
    handle.setAttribute('aria-label', t('aria.reorderGroup'));
    handle.addEventListener('click', (e) => { e?.stopPropagation?.(); });
    row.addEventListener('dragstart', (e) => {
      e?.stopPropagation?.();
      startDrag({ targetType: 'group', id: group.id, zone: group.pinned ? 'pinned' : 'normal' }, row, e);
    });
    row.addEventListener('dragend', () => endDrag());
    row.addEventListener('dragover', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      if (dragState?.targetType === 'project') {
        if (e?.dataTransfer) {
          try { e.dataTransfer.dropEffect = 'move'; } catch {}
        }
        setActiveDropTarget(row, 'inside');
        scheduleHoverExpand('group', group.id);
      } else if (dragState?.targetType === 'group' && dragState.id !== group.id) {
        if (e?.dataTransfer) {
          try { e.dataTransfer.dropEffect = 'move'; } catch {}
        }
        setActiveDropTarget(row, computeDropPosition(e, row));
      } else if (dragState?.targetType === 'session') {
        if (e?.dataTransfer) {
          try { e.dataTransfer.dropEffect = 'none'; } catch {}
        }
        setActiveDropTarget(row, 'forbidden');
      }
    });
    row.addEventListener('dragleave', (e) => {
      if (e?.relatedTarget && row.contains?.(e.relatedTarget)) return;
      if (activeDropRowEl === row) clearActiveDropTarget();
      else row.removeAttribute('data-drop-position');
    });
    row.addEventListener('drop', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      const pos = dragState?.targetType === 'group' ? computeDropPosition(e, row) : 'before';
      clearActiveDropTarget();
      if (dragState?.targetType === 'project') {
        void handleDropTarget({
          targetType: 'project',
          toGroupId: group.id,
          containerId: group.id,
          position: 'before'
        });
      } else if (dragState?.targetType === 'group') {
        void handleDropTarget({
          targetType: 'group',
          targetId: group.id,
          zone: group.pinned ? 'pinned' : 'normal',
          position: pos
        });
      } else if (dragState?.targetType === 'session') {
        void handleDropTarget({
          targetType: 'session',
          containerId: '__forbidden__',
          zone: dragState.zone,
          forbiddenCrossContainer: true
        });
      }
    });

    row.appendChild(handle);
    row.appendChild(buildCaretEl(isExpanded));
    row.appendChild(buildEntityIconEl(group.icon, 'group'));
    const nameEl = buildEl('span', 'agy-sb-label', group.name);
    nameEl.setAttribute('title', group.name);
    row.appendChild(nameEl);

    const meta = buildEl('span', 'agy-sb-meta');
    const metaIdle = buildEl('span', 'agy-sb-meta-idle');
    metaIdle.appendChild(buildEl('span', 'agy-sb-count', String(groupProjects.length)));
    meta.appendChild(metaIdle);

    const rowActions = buildEl('span', 'agy-sb-row-actions');
    const menuBtn = buildIconEl('button', 'agy-sb-icon-btn', ICON_MORE_SVG);
    menuBtn.type = 'button';
    menuBtn.setAttribute('data-action', 'group-menu');
    menuBtn.setAttribute('aria-label', t('aria.groupActions'));
    menuBtn.setAttribute('title', t('aria.groupActions'));
    menuBtn.addEventListener('click', (e) => {
      e?.stopPropagation?.();
      const mk = `group:${group.id}`;
      openMenuKey = openMenuKey === mk ? null : mk;
      render();
    });
    rowActions.appendChild(menuBtn);
    meta.appendChild(rowActions);
    row.appendChild(meta);

    row.addEventListener('click', () => {
      openMenuKey = null;
      void toggleCollapse('group', group.id);
    });
    gWrap.appendChild(row);

    if (openMenuKey === `group:${group.id}`) {
      const menu = buildEl('div', 'agy-sb-menu');
      menu.setAttribute('data-depth', '0');

      menu.appendChild(buildMenuItemEl({
        label: t('action.customizeIcon'),
        iconSvg: ICON_PALETTE_SVG,
        action: 'customize-group-icon',
        onClick: () => {
          openMenuKey = null;
          inlineDialog = {
            kind: 'icon-picker',
            targetType: 'group',
            targetId: group.id,
            name: group.name,
            currentIcon: group.icon || null
          };
          render();
        }
      }));

      menu.appendChild(buildMenuItemEl({
        label: group.pinned ? t('action.unpin') : t('action.pin'),
        iconSvg: ICON_PIN_SVG,
        action: 'pin-group',
        onClick: async () => {
          openMenuKey = null;
          await ctx.bridge.post('/org/pin', { type: 'group', id: group.id, pinned: !group.pinned });
          await refreshBootstrap();
        }
      }));

      menu.appendChild(buildMenuItemEl({
        label: t('action.rename'),
        iconSvg: ICON_EDIT_SVG,
        action: 'rename-group',
        onClick: () => {
          openMenuKey = null;
          inlineDialog = { kind: 'rename-group', groupId: group.id, currentName: group.name };
          render();
        }
      }));

      menu.appendChild(buildMenuItemEl({
        label: t('action.delete'),
        iconSvg: ICON_TRASH_SVG,
        action: 'delete-group',
        tone: 'danger',
        onClick: () => {
          void requestDeleteGroup(group, groupProjects);
        }
      }));

      gWrap.appendChild(menu);
    }

    if (isExpanded) {
      if (groupProjects.length === 0) {
        const emptySlot = buildEl('div', 'agy-sb-drop-slot', t('drop.emptyGroupHint'));
        emptySlot.setAttribute('data-slot', 'empty-group');
        emptySlot.setAttribute('data-group-id', group.id);
        emptySlot.addEventListener('dragover', (e) => {
          e?.preventDefault?.();
          e?.stopPropagation?.();
          if (dragState?.targetType === 'project') {
            if (e?.dataTransfer) {
              try { e.dataTransfer.dropEffect = 'move'; } catch {}
            }
            setActiveDropTarget(emptySlot, 'inside');
          } else if (dragState?.targetType === 'session') {
            if (e?.dataTransfer) {
              try { e.dataTransfer.dropEffect = 'none'; } catch {}
            }
            setActiveDropTarget(emptySlot, 'forbidden');
          }
        });
        emptySlot.addEventListener('dragleave', (e) => {
          if (e?.relatedTarget && emptySlot.contains?.(e.relatedTarget)) return;
          if (activeDropRowEl === emptySlot) clearActiveDropTarget();
          else emptySlot.removeAttribute('data-drop-position');
        });
        emptySlot.addEventListener('drop', (e) => {
          e?.preventDefault?.();
          e?.stopPropagation?.();
          clearActiveDropTarget();
          if (dragState?.targetType === 'project') {
            void handleDropTarget({ targetType: 'project', toGroupId: group.id, containerId: group.id });
          } else if (dragState?.targetType === 'session') {
            void handleDropTarget({
              targetType: 'session',
              containerId: '__forbidden__',
              zone: dragState.zone,
              forbiddenCrossContainer: true
            });
          }
        });
        gWrap.appendChild(emptySlot);
      } else {
        for (const p of normalProjects) {
          gWrap.appendChild(renderProjectNode(p, sessionsByProj.get(p.id) || [], shortcutCounter, 1, sortSessionsFn));
        }
      }
    }

    return gWrap;
  }

  function renderInlineDialog() {
    if (!inlineDialog) return null;
    const box = buildEl('div', 'agy-sb-banner');
    box.setAttribute('data-dialog', inlineDialog.kind);

    if (inlineDialog.kind === 'delete-group') {
      box.setAttribute('data-tone', 'warn');
      box.appendChild(buildEl('div', 'agy-sb-banner-text', t('confirm.deleteNonEmptyGroup', {
        name: inlineDialog.groupName,
        count: inlineDialog.projectCount
      })));
      const actions = buildEl('div', 'agy-sb-banner-actions');
      const okBtn = buildEl('button', 'agy-sb-btn agy-sb-btn-danger', t('action.confirm'));
      okBtn.type = 'button';
      okBtn.setAttribute('data-action', 'confirm-delete-group');
      okBtn.addEventListener('click', () => void confirmDeleteGroup(inlineDialog.groupId));
      const cancelBtn = buildEl('button', 'agy-sb-btn', t('action.cancel'));
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', () => { inlineDialog = null; render(); });
      actions.appendChild(okBtn);
      actions.appendChild(cancelBtn);
      box.appendChild(actions);
      return box;
    }

    if (inlineDialog.kind === 'delete-project') {
      box.setAttribute('data-tone', 'warn');
      box.appendChild(buildEl('div', 'agy-sb-banner-text', t('confirm.deleteProject', {
        name: inlineDialog.projectName || ''
      })));
      const actions = buildEl('div', 'agy-sb-banner-actions');
      const okBtn = buildEl('button', 'agy-sb-btn agy-sb-btn-danger', t('action.confirm'));
      okBtn.type = 'button';
      okBtn.setAttribute('data-action', 'confirm-delete-project');
      okBtn.addEventListener('click', () => {
        void confirmDeleteProject({
          id: inlineDialog.projectId,
          rootPath: inlineDialog.rootPath,
          uri: inlineDialog.workspaceUri
        });
      });
      const cancelBtn = buildEl('button', 'agy-sb-btn', t('action.cancel'));
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', () => { inlineDialog = null; render(); });
      actions.appendChild(okBtn);
      actions.appendChild(cancelBtn);
      box.appendChild(actions);
      return box;
    }

    if (inlineDialog.kind === 'icon-picker') {
      box.appendChild(buildEl('div', 'agy-sb-dialog-title', t('dialog.iconPickerTitle', {
        name: inlineDialog.name || ''
      })));
      const applyIcon = (nextIcon) => {
        if (inlineDialog.targetType === 'group') {
          void updateGroupIcon(inlineDialog.targetId, nextIcon);
        } else {
          void updateProjectConfig({
            id: inlineDialog.targetId,
            rootPath: inlineDialog.rootPath,
            uri: inlineDialog.workspaceUri
          }, { icon: nextIcon });
        }
      };
      box.appendChild(renderIconPickerSection({
        currentIcon: inlineDialog.currentIcon,
        testPrefix: `${inlineDialog.targetType}-icon`,
        onSelect: applyIcon,
        onClear: () => applyIcon(null)
      }));
      const actions = buildEl('div', 'agy-sb-banner-actions');
      const closeBtn = buildEl('button', 'agy-sb-btn', t('action.close'));
      closeBtn.type = 'button';
      closeBtn.addEventListener('click', () => { inlineDialog = null; render(); });
      actions.appendChild(closeBtn);
      box.appendChild(actions);
      return box;
    }

    if (inlineDialog.kind === 'project-config') {
      box.appendChild(buildEl('div', 'agy-sb-dialog-title', t('dialog.projectConfigTitle')));

      const nameField = buildEl('div', 'agy-sb-field');
      nameField.appendChild(buildEl('label', 'agy-sb-field-label', t('dialog.projectNameLabel')));
      const nameInput = buildEl('input', 'agy-sb-search');
      nameInput.type = 'text';
      nameInput.value = inlineDialog.name || '';
      nameInput.setAttribute('data-field', 'project-name');
      nameInput.addEventListener('input', (e) => {
        if (inlineDialog) inlineDialog.name = String(e?.target?.value ?? nameInput.value ?? '');
      });
      nameField.appendChild(nameInput);
      box.appendChild(nameField);

      const groupField = buildEl('div', 'agy-sb-field');
      groupField.appendChild(buildEl('label', 'agy-sb-field-label', t('dialog.projectGroupLabel')));
      const groupSelect = buildEl('select', 'agy-sb-select');
      groupSelect.setAttribute('data-field', 'project-group');
      const ungroupedOpt = buildEl('option', '', t('section.ungrouped'));
      ungroupedOpt.value = '';
      if (!inlineDialog.groupId) ungroupedOpt.selected = true;
      groupSelect.appendChild(ungroupedOpt);
      for (const g of orgState.groups) {
        const opt = buildEl('option', '', g.name);
        opt.value = g.id;
        if (inlineDialog.groupId === g.id) opt.selected = true;
        groupSelect.appendChild(opt);
      }
      groupSelect.value = inlineDialog.groupId || '';
      groupSelect.addEventListener('change', (e) => {
        if (inlineDialog) inlineDialog.groupId = String(e?.target?.value ?? groupSelect.value ?? '');
      });
      groupField.appendChild(groupSelect);
      box.appendChild(groupField);

      if (inlineDialog.rootPath) {
        const pathField = buildEl('div', 'agy-sb-field');
        pathField.appendChild(buildEl('label', 'agy-sb-field-label', t('dialog.projectPathLabel')));
        pathField.appendChild(buildEl('div', 'agy-sb-path-readonly', inlineDialog.rootPath));
        box.appendChild(pathField);
      }

      const iconField = buildEl('div', 'agy-sb-field');
      iconField.appendChild(buildEl('label', 'agy-sb-field-label', t('dialog.projectIconLabel')));
      iconField.appendChild(renderIconPickerSection({
        currentIcon: inlineDialog.icon,
        testPrefix: 'config-icon',
        onSelect: (nextIcon) => {
          if (inlineDialog) {
            inlineDialog.icon = nextIcon;
            render();
          }
        },
        onClear: () => {
          if (inlineDialog) {
            inlineDialog.icon = null;
            render();
          }
        }
      }));
      box.appendChild(iconField);

      const commitConfig = () => {
        void updateProjectConfig({
          id: inlineDialog.projectId,
          rootPath: inlineDialog.rootPath,
          uri: inlineDialog.workspaceUri
        }, {
          name: nameInput.value.trim(),
          icon: inlineDialog.icon || null,
          groupId: groupSelect.value || null
        });
      };
      nameInput.addEventListener('keydown', (e) => {
        if (e?.key === 'Enter') commitConfig();
        if (e?.key === 'Escape') { inlineDialog = null; render(); }
      });

      const actions = buildEl('div', 'agy-sb-banner-actions');
      const saveBtn = buildEl('button', 'agy-sb-btn', t('dialog.save'));
      saveBtn.type = 'button';
      saveBtn.setAttribute('data-action', 'save-project-config');
      saveBtn.addEventListener('click', commitConfig);
      const cancelBtn = buildEl('button', 'agy-sb-btn', t('action.cancel'));
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', () => { inlineDialog = null; render(); });
      actions.appendChild(saveBtn);
      actions.appendChild(cancelBtn);
      box.appendChild(actions);
      return box;
    }

    if (inlineDialog.kind === 'new-group' || inlineDialog.kind === 'rename-group') {
      box.appendChild(buildEl(
        'div',
        'agy-sb-dialog-title',
        inlineDialog.kind === 'new-group' ? t('dialog.newGroupTitle') : t('dialog.renameGroupTitle')
      ));
      const input = buildEl('input', 'agy-sb-search');
      input.type = 'text';
      input.value = inlineDialog.currentName || '';
      input.placeholder = inlineDialog.kind === 'new-group'
        ? t('dialog.newGroupPlaceholder')
        : t('dialog.renameGroupPlaceholder');
      input.addEventListener('input', (e) => {
        if (inlineDialog) inlineDialog.currentName = String(e?.target?.value ?? input.value ?? '');
      });
      if (inlineDialog.kind === 'new-group') {
        box.appendChild(renderIconPickerSection({
          currentIcon: inlineDialog.icon || null,
          testPrefix: 'new-group-icon',
          onSelect: (nextIcon) => {
            if (inlineDialog) {
              inlineDialog.icon = nextIcon;
              render();
            }
          },
          onClear: () => {
            if (inlineDialog) {
              inlineDialog.icon = null;
              render();
            }
          }
        }));
      }
      const commit = () => {
        if (inlineDialog.kind === 'new-group') void createGroup(input.value, inlineDialog.icon);
        else void renameGroup(inlineDialog.groupId, input.value);
      };
      input.addEventListener('keydown', (e) => {
        if (e?.key === 'Enter') commit();
        if (e?.key === 'Escape') { inlineDialog = null; render(); }
      });
      box.appendChild(input);
      const actions = buildEl('div', 'agy-sb-banner-actions');
      const okBtn = buildEl('button', 'agy-sb-btn', t('action.confirm'));
      okBtn.type = 'button';
      okBtn.addEventListener('click', commit);
      const cancelBtn = buildEl('button', 'agy-sb-btn', t('action.cancel'));
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', () => { inlineDialog = null; render(); });
      actions.appendChild(okBtn);
      actions.appendChild(cancelBtn);
      box.appendChild(actions);
      return box;
    }

    if (inlineDialog.kind === 'new-project') {
      box.appendChild(buildEl('div', 'agy-sb-dialog-title', t('dialog.newProjectTitle')));

      const nameField = buildEl('div', 'agy-sb-field');
      nameField.appendChild(buildEl('div', 'agy-sb-field-label', t('dialog.newProjectNameLabel')));
      const nameInput = buildEl('input', 'agy-sb-search');
      nameInput.setAttribute('data-field', 'project-name');
      nameInput.placeholder = t('dialog.newProjectNamePlaceholder');
      nameInput.value = String(inlineDialog.name || '');
      nameField.appendChild(nameInput);
      box.appendChild(nameField);

      const pathField = buildEl('div', 'agy-sb-field');
      pathField.appendChild(buildEl('div', 'agy-sb-field-label', t('dialog.newProjectPathLabel')));
      const pathInput = buildEl('input', 'agy-sb-search');
      pathInput.setAttribute('data-field', 'project-path');
      pathInput.placeholder = t('dialog.newProjectPathPlaceholder');
      pathInput.value = String(inlineDialog.rootPath || '');
      pathField.appendChild(pathInput);
      box.appendChild(pathField);

      const groupField = buildEl('div', 'agy-sb-field');
      groupField.appendChild(buildEl('div', 'agy-sb-field-label', t('dialog.projectGroupLabel')));
      const groupSelect = buildEl('select', 'agy-sb-select');
      groupSelect.setAttribute('data-field', 'project-group');
      const ungroupedOpt = buildEl('option', '', t('section.ungrouped'));
      ungroupedOpt.value = '';
      groupSelect.appendChild(ungroupedOpt);
      for (const g of orgState.groups) {
        const opt = buildEl('option', '', g.name);
        opt.value = g.id;
        groupSelect.appendChild(opt);
      }
      groupSelect.value = inlineDialog.groupId || '';
      groupField.appendChild(groupSelect);
      box.appendChild(groupField);

      const createDirLabel = buildEl('label', 'agy-sb-checkbox-row');
      const createDirCheckbox = buildEl('input');
      createDirCheckbox.type = 'checkbox';
      createDirCheckbox.checked = Boolean(inlineDialog.createDir);
      createDirCheckbox.setAttribute('data-field', 'project-create-dir');
      createDirLabel.appendChild(createDirCheckbox);
      createDirLabel.appendChild(buildEl('span', '', t('dialog.newProjectCreateDir')));
      box.appendChild(createDirLabel);

      const errEl = buildEl('div', 'agy-sb-field-error', inlineDialog.errorText || '');
      if (!inlineDialog.errorText) errEl.hidden = true;
      box.appendChild(errEl);

      const submitNewProject = async () => {
        const name = nameInput.value.trim();
        const rootPath = pathInput.value.trim();
        const groupId = groupSelect.value || '';
        const createDir = Boolean(createDirCheckbox.checked);
        inlineDialog.name = name;
        inlineDialog.rootPath = rootPath;
        inlineDialog.groupId = groupId;
        inlineDialog.createDir = createDir;

        if (!rootPath) {
          const msg = t('error.invalidPath');
          inlineDialog.errorText = msg;
          errEl.textContent = msg;
          errEl.hidden = false;
          return;
        }
        const pathCheck = validateClientWorktreePath(rootPath, { allowEmpty: false });
        if (!pathCheck.ok) {
          const msg = translateError(pathCheck.error, 'error.invalidPath');
          inlineDialog.errorText = msg;
          errEl.textContent = msg;
          errEl.hidden = false;
          return;
        }

        const res = await ctx.bridge.post('/org/project', {
          action: 'create',
          name,
          rootPath,
          groupId: groupId || null,
          createDir
        });
        if (res?.ok) {
          inlineDialog = null;
          await refreshBootstrap({ refreshWorktrees: true });
        } else {
          const msg = translateError(res?.error, 'error.updateProjectFailed');
          inlineDialog.errorText = msg;
          errEl.textContent = msg;
          errEl.hidden = false;
        }
      };

      const onKey = (e) => {
        if (e?.key === 'Enter') void submitNewProject();
        if (e?.key === 'Escape') { inlineDialog = null; render(); }
      };
      nameInput.addEventListener('keydown', onKey);
      pathInput.addEventListener('keydown', onKey);

      const actions = buildEl('div', 'agy-sb-banner-actions');
      const okBtn = buildEl('button', 'agy-sb-btn', t('action.confirm'));
      okBtn.type = 'button';
      okBtn.setAttribute('data-action', 'confirm-new-project');
      okBtn.addEventListener('click', () => void submitNewProject());
      const cancelBtn = buildEl('button', 'agy-sb-btn', t('action.cancel'));
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', () => { inlineDialog = null; render(); });
      actions.appendChild(okBtn);
      actions.appendChild(cancelBtn);
      box.appendChild(actions);
      return box;
    }

    if (inlineDialog.kind === 'new-worktree') {
      box.appendChild(buildEl('div', 'agy-sb-dialog-title', t('dialog.newWorktreeTitle', {
        project: inlineDialog.projectName || ''
      })));
      const configuredBase = String(settings.worktreeBasePath || '').trim();
      let useDefaultPath = Boolean(inlineDialog.useDefaultPath);
      let pathEditedManually = Boolean(inlineDialog.pathEditedManually);

      const branchInput = buildEl('input', 'agy-sb-search');
      branchInput.setAttribute('data-field', 'worktree-branch');
      branchInput.placeholder = t('dialog.worktreeBranchPlaceholder');
      branchInput.value = String(inlineDialog.branch || '');

      const pathInput = buildEl('input', 'agy-sb-search');
      pathInput.setAttribute('data-field', 'worktree-path');
      pathInput.placeholder = t('dialog.worktreePathPlaceholder');
      if (inlineDialog.path !== undefined) {
        pathInput.value = String(inlineDialog.path || '');
      } else if (branchInput.value.trim()) {
        pathInput.value = computeSuggestedWorktreePath(inlineDialog.repoRoot, branchInput.value.trim(), configuredBase, useDefaultPath);
      }

      const syncSuggestedPath = () => {
        if (pathEditedManually) return;
        const br = branchInput.value.trim();
        pathInput.value = br
          ? computeSuggestedWorktreePath(inlineDialog.repoRoot, br, configuredBase, useDefaultPath)
          : '';
        inlineDialog.path = pathInput.value;
      };

      branchInput.addEventListener('input', () => {
        inlineDialog.branch = branchInput.value;
        syncSuggestedPath();
      });
      pathInput.addEventListener('input', () => {
        pathEditedManually = true;
        inlineDialog.pathEditedManually = true;
        inlineDialog.path = pathInput.value;
      });

      box.appendChild(branchInput);
      box.appendChild(pathInput);

      if (configuredBase) {
        const hintEl = buildEl('div', 'agy-sb-field-hint', t('dialog.worktreeBaseHint', { path: configuredBase }));
        box.appendChild(hintEl);

        const defaultRow = buildEl('label', 'agy-sb-checkbox-row');
        const defaultCb = buildEl('input');
        defaultCb.type = 'checkbox';
        defaultCb.checked = useDefaultPath;
        defaultCb.setAttribute('data-field', 'worktree-use-default');
        defaultCb.addEventListener('change', () => {
          useDefaultPath = Boolean(defaultCb.checked);
          inlineDialog.useDefaultPath = useDefaultPath;
          pathEditedManually = false;
          inlineDialog.pathEditedManually = false;
          syncSuggestedPath();
        });
        defaultRow.appendChild(defaultCb);
        defaultRow.appendChild(buildEl('span', '', t('dialog.worktreeUseDefaultPath')));
        box.appendChild(defaultRow);
      }

      const errEl = buildEl('div', 'agy-sb-field-error', inlineDialog.errorText || '');
      if (!inlineDialog.errorText) errEl.hidden = true;
      box.appendChild(errEl);

      const submitNewWorktree = async () => {
        const branch = branchInput.value.trim();
        const wtPath = pathInput.value.trim();
        inlineDialog.branch = branch;
        inlineDialog.path = wtPath;
        if (!branch) {
          const msg = t('error.missingBranchOrPath');
          inlineDialog.errorText = msg;
          errEl.textContent = msg;
          errEl.hidden = false;
          return;
        }
        if (wtPath) {
          const pathCheck = validateClientWorktreePath(wtPath, { allowEmpty: true });
          if (!pathCheck.ok) {
            const msg = translateError(pathCheck.error, 'error.invalidWorktreePath');
            inlineDialog.errorText = msg;
            errEl.textContent = msg;
            errEl.hidden = false;
            return;
          }
        }
        const res = await ctx.bridge.post('/worktree/mutate', {
          root: inlineDialog.repoRoot,
          action: 'add',
          branch,
          path: wtPath,
          useDefaultPath,
          createBranch: true
        });
        if (res?.ok) {
          inlineDialog = null;
          await refreshBootstrap({ refreshWorktrees: true });
        } else {
          const msg = translateError(res?.error, 'error.worktreeAddFailed');
          inlineDialog.errorText = msg;
          errEl.textContent = msg;
          errEl.hidden = false;
        }
      };
      const onKey = (e) => {
        if (e?.key === 'Enter') void submitNewWorktree();
        if (e?.key === 'Escape') { inlineDialog = null; render(); }
      };
      branchInput.addEventListener('keydown', onKey);
      pathInput.addEventListener('keydown', onKey);

      const actions = buildEl('div', 'agy-sb-banner-actions');
      const okBtn = buildEl('button', 'agy-sb-btn', t('action.confirm'));
      okBtn.type = 'button';
      okBtn.setAttribute('data-action', 'confirm-new-worktree');
      okBtn.addEventListener('click', () => void submitNewWorktree());
      const cancelBtn = buildEl('button', 'agy-sb-btn', t('action.cancel'));
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', () => { inlineDialog = null; render(); });
      actions.appendChild(okBtn);
      actions.appendChild(cancelBtn);
      box.appendChild(actions);
      return box;
    }

    if (inlineDialog.kind === 'remove-worktree') {
      box.setAttribute('data-tone', 'warn');
      box.appendChild(buildEl('div', 'agy-sb-banner-text', t('confirm.removeWorktree', { label: inlineDialog.label })));
      const actions = buildEl('div', 'agy-sb-banner-actions');
      const okBtn = buildEl('button', 'agy-sb-btn agy-sb-btn-danger', t('action.confirm'));
      okBtn.type = 'button';
      okBtn.addEventListener('click', async () => {
        const res = await ctx.bridge.post('/worktree/mutate', {
          root: inlineDialog.repoRoot,
          action: 'remove',
          path: inlineDialog.path
        });
        inlineDialog = null;
        if (res?.ok) await refreshBootstrap({ refreshWorktrees: true });
        else {
          toastBanner = { tone: 'error', text: translateError(res?.error, 'error.worktreeRemoveFailed') };
          render();
        }
      });
      const cancelBtn = buildEl('button', 'agy-sb-btn', t('action.cancel'));
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', () => { inlineDialog = null; render(); });
      actions.appendChild(okBtn);
      actions.appendChild(cancelBtn);
      box.appendChild(actions);
      return box;
    }

    return null;
  }

  function render() {
    if (disposed || !contentEl) return;
    shellEl?.setAttribute?.('data-dragging-active', isDragging ? 'true' : 'false');
    const prevScrollTop = bodyElRef ? (Number(bodyElRef.scrollTop) || 0) : 0;
    activeDropRowEl = null;
    dragSourceRowEl = null;
    contentEl.textContent = '';

    // 1. Banners (toast, inline confirm, cross-workspace guidance)
    if (toastBanner) {
      const tb = buildEl('div', 'agy-sb-banner');
      tb.setAttribute('data-tone', toastBanner.tone || 'warn');
      tb.setAttribute('data-banner', 'toast');
      tb.appendChild(buildEl('div', 'agy-sb-banner-text', toastBanner.text));
      const actions = buildEl('div', 'agy-sb-banner-actions');
      if (toastBanner.localHideCascadeId) {
        const hideCid = toastBanner.localHideCascadeId;
        const localHideBtn = buildEl('button', 'agy-sb-btn', t('action.hideSessionLocal'));
        localHideBtn.type = 'button';
        localHideBtn.setAttribute('data-action', 'local-hide-session');
        localHideBtn.addEventListener('click', async () => {
          toastBanner = null;
          const hideRes = await ctx.bridge.post('/session/delete', { cascadeId: hideCid, mode: 'local_hide' });
          if (hideRes?.ok) await refreshBootstrap();
          else {
            toastBanner = { tone: 'error', text: translateError(hideRes?.error, 'error.deleteSessionFailed') };
            render();
          }
        });
        actions.appendChild(localHideBtn);
      }
      const closeBtn = buildIconEl('button', 'agy-sb-btn agy-sb-btn-icon', ICON_CLOSE_SVG);
      closeBtn.type = 'button';
      closeBtn.setAttribute('aria-label', t('action.close'));
      closeBtn.setAttribute('title', t('action.close'));
      closeBtn.addEventListener('click', () => { toastBanner = null; render(); });
      actions.appendChild(closeBtn);
      tb.appendChild(actions);
      contentEl.appendChild(tb);
    }

    const dlgEl = renderInlineDialog();
    if (dlgEl) contentEl.appendChild(dlgEl);

    if (guidanceBanner) {
      const gb = buildEl('div', 'agy-sb-banner');
      gb.setAttribute('data-tone', 'warn');
      gb.setAttribute('data-banner', 'cross-workspace');
      gb.appendChild(buildEl('div', 'agy-sb-banner-text', t('guidance.crossWorkspace', {
        worktreePath: guidanceBanner.worktreePath,
        windowPath: guidanceBanner.windowPath
      })));
      const actions = buildEl('div', 'agy-sb-banner-actions');
      const openWinBtn = buildEl('button', 'agy-sb-btn', t('action.openNewWindow'));
      openWinBtn.type = 'button';
      openWinBtn.setAttribute('data-action', 'open-new-window');
      openWinBtn.addEventListener('click', () => {
        void openWorkspaceWindow(guidanceBanner.worktreePath);
      });
      actions.appendChild(openWinBtn);

      if (guidanceBanner.pcWebUrl) {
        const openWebBtn = buildEl('button', 'agy-sb-btn', t('action.openInPcWeb'));
        openWebBtn.type = 'button';
        openWebBtn.setAttribute('data-action', 'open-pc-web');
        openWebBtn.addEventListener('click', () => {
          const base = String(guidanceBanner.pcWebUrl).replace(/\/+$/, '');
          const targetUrl = `${base}/?session=${encodeURIComponent(guidanceBanner.cascadeId)}`;
          if (typeof globalThis.open === 'function') {
            globalThis.open(targetUrl, '_blank', 'noopener,noreferrer');
          }
        });
        actions.appendChild(openWebBtn);
      }
      const dismissBtn = buildEl('button', 'agy-sb-btn', t('action.close'));
      dismissBtn.type = 'button';
      dismissBtn.setAttribute('data-action', 'dismiss-guidance');
      dismissBtn.addEventListener('click', () => {
        guidanceBanner = null;
        render();
      });
      actions.appendChild(dismissBtn);
      gb.appendChild(actions);
      contentEl.appendChild(gb);
    }

    // 2. Body Tree
    const body = buildEl('div', 'agy-sb-body');
    bodyElRef = body;
    if (isDragging && dragState) {
      syncBodyDragAttributes(dragState);
    }
    body.addEventListener('click', (e) => {
      if (e?.target === body && openMenuKey) {
        openMenuKey = null;
        render();
      }
    });

    const q = searchQuery.trim().toLowerCase();
    const filteredSessions = q
      ? orgState.sessions.filter((s) => {
          const hay = `${s.title || ''} ${s.summary || ''} ${s.projectName || ''} ${s.worktreeBranch || ''} ${s.worktreePath || ''}`.toLowerCase();
          return hay.includes(q);
        })
      : orgState.sessions;

    const sessionsByProj = new Map();
    const standaloneSessions = [];
    const pinnedGlobalSessions = [];
    const archivedSessions = [];

    for (const s of filteredSessions) {
      if (s.archived) {
        archivedSessions.push(s);
        continue;
      }
      if (s.pinned) pinnedGlobalSessions.push(s);
      if (s.projectId) {
        if (!sessionsByProj.has(s.projectId)) sessionsByProj.set(s.projectId, []);
        sessionsByProj.get(s.projectId).push(s);
      } else {
        standaloneSessions.push(s);
      }
    }

    const groupNameMatchedIds = new Set();
    if (q) {
      for (const g of orgState.groups) {
        if (String(g.name || '').toLowerCase().includes(q)) {
          groupNameMatchedIds.add(g.id);
        }
      }
    }

    const filteredProjects = q
      ? orgState.projects.filter((p) => {
          if (p.groupId && groupNameMatchedIds.has(p.groupId)) return true;
          const projMatch = `${p.name || ''} ${p.rootPath || ''}`.toLowerCase().includes(q);
          const wtMatch = Array.isArray(p.worktrees) && p.worktrees.some((w) => `${w.branch || ''} ${w.path || ''}`.toLowerCase().includes(q));
          const hasMatchedSessions = (sessionsByProj.get(p.id) || []).length > 0;
          return projMatch || wtMatch || hasMatchedSessions;
        })
      : orgState.projects;

    const activeProjects = filteredProjects.filter((p) => !p.archived);
    const archivedProjectsList = filteredProjects.filter((p) => Boolean(p.archived));

    const filteredProjByGroup = new Set(activeProjects.map((p) => p.groupId).filter(Boolean));
    const visibleGroups = q
      ? orgState.groups.filter((g) => groupNameMatchedIds.has(g.id) || filteredProjByGroup.has(g.id))
      : orgState.groups;

    const shortcutCounter = { count: 0 };

    const projLatestMsMap = new Map();
    for (const p of activeProjects) {
      let maxMs = parseIsoMs(p.lastModifiedTime);
      for (const s of (sessionsByProj.get(p.id) || [])) {
        const sms = getLatestReplyMs(s);
        if (sms > maxMs) maxMs = sms;
      }
      projLatestMsMap.set(p.id, maxMs);
    }

    const groupLatestMsMap = new Map();
    for (const g of visibleGroups) {
      let maxMs = 0;
      for (const p of activeProjects) {
        if (p.groupId === g.id) {
          const pms = projLatestMsMap.get(p.id) || 0;
          if (pms > maxMs) maxMs = pms;
        }
      }
      groupLatestMsMap.set(g.id, maxMs);
    }

    const sortSessionsForView = (list, orderIds = []) => {
      const base = sortByOrderIds(list, orderIds, (s) => s.cascadeId);
      if (!settings.autoSortByLatestReply) return base;
      const baseIdx = new Map(base.map((s, i) => [s.cascadeId, i]));
      return [...base].sort((a, b) => {
        const diff = getLatestReplyMs(b) - getLatestReplyMs(a);
        if (diff !== 0) return diff;
        return (baseIdx.get(a.cascadeId) || 0) - (baseIdx.get(b.cascadeId) || 0);
      });
    };

    const sortProjectsForView = (list, orderIds = []) => {
      const base = sortByOrderIds(list, orderIds, (p) => p.id);
      if (!settings.autoSortByLatestReply) return base;
      const baseIdx = new Map(base.map((p, i) => [p.id, i]));
      return [...base].sort((a, b) => {
        const diff = (projLatestMsMap.get(b.id) || 0) - (projLatestMsMap.get(a.id) || 0);
        if (diff !== 0) return diff;
        return (baseIdx.get(a.id) || 0) - (baseIdx.get(b.id) || 0);
      });
    };

    const sortGroupsForView = (list, orderIds = []) => {
      const base = sortByOrderIds(list, orderIds, (g) => g.id);
      if (!settings.autoSortByLatestReply) return base;
      const baseIdx = new Map(base.map((g, i) => [g.id, i]));
      return [...base].sort((a, b) => {
        const diff = (groupLatestMsMap.get(b.id) || 0) - (groupLatestMsMap.get(a.id) || 0);
        if (diff !== 0) return diff;
        return (baseIdx.get(a.id) || 0) - (baseIdx.get(b.id) || 0);
      });
    };

    // 2a. Pinned sessions section
    if (pinnedGlobalSessions.length > 0) {
      const pinnedSesSec = buildEl('div', 'agy-sb-pinned-section');
      pinnedSesSec.setAttribute('data-section', 'pinned-sessions');
      pinnedSesSec.appendChild(buildEl('div', 'agy-sb-section-title', t('section.pinned')));
      const orderedPinned = sortSessionsForView(
        pinnedGlobalSessions,
        orgState.sessionOrder?.__pinned__ || []
      );
      for (const ps of orderedPinned) {
        pinnedSesSec.appendChild(renderSessionRow(ps, '__pinned__', 0, shortcutCounter));
      }
      body.appendChild(pinnedSesSec);
    }

    // 2b. Pinned projects section
    const pinnedGlobalProjects = activeProjects.filter((p) => p.pinned);
    if (pinnedGlobalProjects.length > 0) {
      const pinnedProjSec = buildEl('div', 'agy-sb-pinned-section');
      pinnedProjSec.setAttribute('data-section', 'pinned-projects');
      pinnedProjSec.appendChild(buildEl('div', 'agy-sb-section-title', t('section.pinnedProjects')));
      const orderedPinnedProjects = sortProjectsForView(
        pinnedGlobalProjects,
        orgState.projectOrder?.__pinned_projects__?.pinned || orgState.pins?.projects || []
      );
      for (const pp of orderedPinnedProjects) {
        pinnedProjSec.appendChild(renderProjectNode(pp, sessionsByProj.get(pp.id) || [], shortcutCounter, 0, sortSessionsForView, { pinnedSection: true }));
      }
      body.appendChild(pinnedProjSec);
    }

    // 2c. Groups (pinned then normal)
    const pinnedGroups = sortGroupsForView(
      visibleGroups.filter((g) => g.pinned),
      orgState.groupOrder?.pinned || []
    );
    const normalGroups = sortGroupsForView(
      visibleGroups.filter((g) => !g.pinned),
      orgState.groupOrder?.normal || []
    );
    for (const g of [...pinnedGroups, ...normalGroups]) {
      body.appendChild(renderGroupNode(g, activeProjects, sessionsByProj, shortcutCounter, sortProjectsForView, sortSessionsForView));
    }

    // 2d. Ungrouped non-pinned projects + ungrouped drop slot (revealed via CSS on drag without DOM rebuild)
    const ungrouped = activeProjects.filter((p) => !p.groupId && !p.pinned);
    const ungroupedNormal = sortProjectsForView(
      ungrouped,
      orgState.projectOrder?.__ungrouped__?.normal || []
    );
    const ungroupedSection = buildEl('div', 'agy-sb-ungrouped-section');
    ungroupedSection.setAttribute('data-section', 'ungrouped-projects');
    if (ungrouped.length > 0) {
      ungroupedSection.appendChild(buildEl('div', 'agy-sb-section-title', t('section.ungrouped')));
    }
    const ungroupedSlot = buildEl('div', 'agy-sb-drop-slot', t('drop.ungroupedHint'));
    ungroupedSlot.setAttribute('data-slot', 'ungrouped');
    ungroupedSlot.addEventListener('dragover', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      if (dragState?.targetType === 'project') {
        if (e?.dataTransfer) {
          try { e.dataTransfer.dropEffect = 'move'; } catch {}
        }
        setActiveDropTarget(ungroupedSlot, 'inside');
      } else if (dragState?.targetType === 'session') {
        if (e?.dataTransfer) {
          try { e.dataTransfer.dropEffect = 'none'; } catch {}
        }
        setActiveDropTarget(ungroupedSlot, 'forbidden');
      }
    });
    ungroupedSlot.addEventListener('dragleave', (e) => {
      if (e?.relatedTarget && ungroupedSlot.contains?.(e.relatedTarget)) return;
      if (activeDropRowEl === ungroupedSlot) clearActiveDropTarget();
      else ungroupedSlot.removeAttribute('data-drop-position');
    });
    ungroupedSlot.addEventListener('drop', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      clearActiveDropTarget();
      if (dragState?.targetType === 'session') {
        void handleDropTarget({
          targetType: 'session',
          containerId: '__forbidden__',
          zone: dragState.zone,
          forbiddenCrossContainer: true
        });
        return;
      }
      void handleDropTarget({ targetType: 'project', toGroupId: null, containerId: '__ungrouped__' });
    });
    ungroupedSection.appendChild(ungroupedSlot);
    for (const p of ungroupedNormal) {
      ungroupedSection.appendChild(renderProjectNode(p, sessionsByProj.get(p.id) || [], shortcutCounter, 0, sortSessionsForView));
    }
    body.appendChild(ungroupedSection);

    // 2e. Standalone sessions
    const standaloneDraft = (draftSession && !draftSession.projectId && !draftSession.worktreeId && !draftSession.worktreePath)
      ? draftSession
      : null;
    if (standaloneSessions.length > 0 || standaloneDraft) {
      body.appendChild(buildEl('div', 'agy-sb-section-title', t('section.standalone')));
      body.appendChild(renderSessionList(
        standaloneSessions,
        '__standalone__',
        0,
        shortcutCounter,
        sortSessionsForView,
        standaloneDraft
      ));
    }

    // 2f. Fixed "已归档" project group at the bottom after ungrouped/standalone
    const archivedSec = buildEl('div', 'agy-sb-archived-section');
    archivedSec.setAttribute('data-section', 'archived-projects');
    const archivedExpanded = q ? archivedProjectsList.length > 0 : archivedProjectsExpanded;
    const archHeaderRow = buildEl('div', `agy-sb-row agy-sb-archived-header ${indentClassForDepth(0)}`);
    archHeaderRow.setAttribute('data-node-type', 'archived-group');
    archHeaderRow.setAttribute('data-action', 'toggle-archived-projects');
    archHeaderRow.setAttribute('data-expanded', archivedExpanded ? 'true' : 'false');
    archHeaderRow.setAttribute('data-depth', '0');
    archHeaderRow.appendChild(buildCaretEl(archivedExpanded));
    archHeaderRow.appendChild(buildIconEl('span', 'agy-sb-node-icon', ICON_ARCHIVE_SVG));
    archHeaderRow.appendChild(buildEl('span', 'agy-sb-label', t('section.archived')));
    const archMeta = buildEl('span', 'agy-sb-meta');
    archMeta.appendChild(buildEl('span', 'agy-sb-count', String(archivedProjectsList.length)));
    archHeaderRow.appendChild(archMeta);
    archHeaderRow.addEventListener('click', () => {
      archivedProjectsExpanded = !archivedProjectsExpanded;
      render();
    });
    archHeaderRow.addEventListener('dragover', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      if (dragState?.targetType === 'project' && !dragState.archived) {
        if (e?.dataTransfer) {
          try { e.dataTransfer.dropEffect = 'move'; } catch {}
        }
        setActiveDropTarget(archHeaderRow, 'inside');
      } else if (dragState?.targetType === 'session') {
        if (e?.dataTransfer) {
          try { e.dataTransfer.dropEffect = 'none'; } catch {}
        }
        setActiveDropTarget(archHeaderRow, 'forbidden');
      }
    });
    archHeaderRow.addEventListener('dragleave', (e) => {
      if (e?.relatedTarget && archHeaderRow.contains?.(e.relatedTarget)) return;
      if (activeDropRowEl === archHeaderRow) clearActiveDropTarget();
      else archHeaderRow.removeAttribute('data-drop-position');
    });
    archHeaderRow.addEventListener('drop', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      clearActiveDropTarget();
      if (dragState?.targetType === 'project' && !dragState.archived) {
        void handleDropTarget({ targetType: 'project', archiveProject: true });
      } else if (dragState?.targetType === 'session') {
        void handleDropTarget({
          targetType: 'session',
          containerId: '__forbidden__',
          zone: dragState.zone,
          forbiddenCrossContainer: true
        });
      }
    });
    archivedSec.appendChild(archHeaderRow);

    const archDropSlot = buildEl('div', 'agy-sb-drop-slot', t('drop.archivedHint'));
    archDropSlot.setAttribute('data-slot', 'archived');
    archDropSlot.addEventListener('dragover', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      if (e?.dataTransfer) {
        try { e.dataTransfer.dropEffect = 'move'; } catch {}
      }
      if (dragState?.targetType === 'project' && !dragState.archived) {
        setActiveDropTarget(archDropSlot, 'inside');
      }
    });
    archDropSlot.addEventListener('dragleave', (e) => {
      if (e?.relatedTarget && archDropSlot.contains?.(e.relatedTarget)) return;
      if (activeDropRowEl === archDropSlot) clearActiveDropTarget();
      else archDropSlot.removeAttribute('data-drop-position');
    });
    archDropSlot.addEventListener('drop', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      clearActiveDropTarget();
      if (dragState?.targetType === 'project' && !dragState.archived) {
        void handleDropTarget({ targetType: 'project', archiveProject: true });
      }
    });
    archivedSec.appendChild(archDropSlot);

    if (archivedExpanded) {
      if (archivedProjectsList.length === 0) {
        const emptyArchEl = buildEl('div', 'agy-sb-empty', t('empty.archivedProjects'));
        emptyArchEl.setAttribute('data-depth', '1');
        archivedSec.appendChild(emptyArchEl);
      } else {
        for (const ap of archivedProjectsList) {
          archivedSec.appendChild(renderProjectNode(
            ap,
            sessionsByProj.get(ap.id) || [],
            shortcutCounter,
            1,
            sortSessionsForView,
            { archivedSection: true }
          ));
        }
      }
    }
    body.appendChild(archivedSec);

    // 2g. Search empty state
    if (
      q
      && pinnedGlobalSessions.length === 0
      && pinnedGlobalProjects.length === 0
      && visibleGroups.length === 0
      && ungrouped.length === 0
      && archivedProjectsList.length === 0
      && standaloneSessions.length === 0
    ) {
      const noResultsEl = buildEl('div', 'agy-sb-empty', t('empty.searchResults'));
      noResultsEl.setAttribute('data-empty', 'search');
      body.appendChild(noResultsEl);
    }

    // 2h. Archived sessions toggle / list
    if (orgState.archivedCount > 0 || showArchived) {
      const archTitle = buildEl('div', 'agy-sb-section-title');
      const archBtn = buildEl('button', 'agy-sb-btn', t('section.archivedSessionsCount', {
        count: orgState.archivedCount || archivedSessions.length
      }));
      archBtn.type = 'button';
      archBtn.addEventListener('click', () => {
        showArchived = !showArchived;
        void refreshBootstrap();
      });
      archTitle.appendChild(archBtn);
      body.appendChild(archTitle);
      if (showArchived) {
        for (const as of archivedSessions) {
          body.appendChild(renderSessionRow(as, '__archived__', 0, shortcutCounter));
        }
      }
    }

    const scrollWrap = buildEl('div', 'agy-sb-scroll-wrap');
    scrollWrap.appendChild(body);
    const bottomFade = buildEl('div', 'agy-sb-bottom-fade');
    bottomFade.setAttribute('aria-hidden', 'true');
    scrollWrap.appendChild(bottomFade);
    contentEl.appendChild(scrollWrap);
    body.scrollTop = prevScrollTop;
    hasRenderedOnce = true;
  }

  function ensureMountedOnRoot(rootEl) {
    if (disposed || !rootEl || !doc?.createElement) return;
    if (anchorTimer) {
      clearTimeout(anchorTimer);
      anchorTimer = null;
    }
    if (sidebarRootEl === rootEl && hostContainerEl && hostContainerEl.parentElement === rootEl) {
      return;
    }
    const isReattach = hasMountedOnce && Boolean(hostContainerEl) && hasRenderedOnce;
    hasMountedOnce = true;
    sidebarRootEl = rootEl;

    if (!hostContainerEl) {
      const existing = rootEl.querySelector?.('#agy-sidebar-enhanced-root');
      hostContainerEl = existing || doc.createElement('div');
      hostContainerEl.id = 'agy-sidebar-enhanced-root';
      hostContainerEl.setAttribute('data-agy-plugin', ctx.pluginId || 'agy-daddy.sidebar');
      shadowRoot = hostContainerEl.shadowRoot || hostContainerEl.attachShadow({ mode: 'open' });
      shadowRoot.textContent = '';

      const styleEl = doc.createElement('style');
      styleEl.textContent = SHADOW_CSS;
      shadowRoot.appendChild(styleEl);

      shellEl = doc.createElement('div');
      shellEl.className = 'agy-sb-shell';
      shellEl.setAttribute('aria-label', t('aria.sidebar'));
      shadowRoot.appendChild(shellEl);

      headerEl = buildHeader();
      shellEl.appendChild(headerEl);

      contentEl = doc.createElement('div');
      contentEl.className = 'agy-sb-content';
      shellEl.appendChild(contentEl);

      footerEl = buildFooter();
      shellEl.appendChild(footerEl);
    }

    if (hostContainerEl.parentElement !== rootEl) {
      rootEl.appendChild(hostContainerEl);
    }

    if (rootChildObserver) {
      try { rootChildObserver.disconnect(); } catch {}
      rootChildObserver = null;
    }
    const ObserverCtor = globalThis.MutationObserver || win?.MutationObserver;
    if (typeof ObserverCtor === 'function') {
      rootChildObserver = new ObserverCtor(() => {
        if (disposed || !sidebarRootEl) return;
        const showEnhanced = Boolean(sidebarRootEl && settings.viewMode === 'enhanced' && healthStatus !== 'degraded');
        syncNativeHeaderSpacer(sidebarRootEl, showEnhanced);
      });
      try { rootChildObserver.observe(rootEl, { childList: true }); } catch {}
    }

    setHealth('ok', null);
    syncTopInset();
    applyVisibilityMode();
    syncHeaderLocale();
    if (!isReattach) {
      render();
      void refreshBootstrap();
    } else if (orgState.revision === 0 || (Date.now() - lastBootstrapAt >= 5000)) {
      if (bootstrapTimer) {
        clearTimeout(bootstrapTimer);
      }
      bootstrapTimer = setTimeout(() => {
        bootstrapTimer = null;
        if (!disposed && sidebarRootEl) {
          void refreshBootstrap();
        }
      }, 0);
    }
  }

  function syncTopInset() {
    if (!hostContainerEl?.style?.setProperty) return;
    const defaultInset = 40;
    try {
      const rootRect = sidebarRootEl?.getBoundingClientRect?.();
      const titlebarEl = doc?.querySelector?.('[class*="@container/titlebar"]');
      const titlebarRect = titlebarEl?.getBoundingClientRect?.();
      if (titlebarRect && titlebarRect.height > 0 && rootRect && rootRect.height > 0) {
        const overlap = Math.max(0, Math.ceil(titlebarRect.bottom - rootRect.top));
        hostContainerEl.style.setProperty('--agy-sb-top-inset', `${overlap}px`);
        return;
      }
      if (rootRect && rootRect.height > 0) {
        const inset = rootRect.top < 36 ? defaultInset : 0;
        hostContainerEl.style.setProperty('--agy-sb-top-inset', `${inset}px`);
        return;
      }
    } catch {}
    hostContainerEl.style.setProperty('--agy-sb-top-inset', `${defaultInset}px`);
  }

  function findSidebarRootFallback() {
    const direct = ctx?.anchors?.query?.('sidebar.root');
    if (direct) return direct;
    const rows = ctx?.anchors?.queryAll?.('sidebar.conversationRows') || [];
    if (rows.length > 0 && typeof rows[0]?.closest === 'function') {
      return rows[0].closest('aside, [data-testid="sidebar-panel"], [data-testid="left-sidebar"], .bg-sidebar');
    }
    return null;
  }

  function handleSidebarCollapsed() {
    sidebarRootEl = null;
    if (bootstrapTimer) {
      clearTimeout(bootstrapTimer);
      bootstrapTimer = null;
    }
    applyVisibilityMode();
  }

  function handleAnchorLoss() {
    sidebarRootEl = null;
    applyVisibilityMode();
    setHealth('degraded', 'ANCHOR_MISSING');
  }

  // Inject non-destructive Light DOM mode toggle stylesheet
  if (ctx?.styles?.inject) {
    disposers.push(ctx.styles.inject(HOST_TOGGLE_CSS, { scope: 'document', id: 'sidebar-mode-toggle' }));
  }

  // Subscribe to host locale state updates for runtime i18n switching
  const onLocaleState = (val) => {
    const extracted = extractLocaleFromState(val);
    if (!extracted) return;
    const next = normalizeLocaleTag(extracted);
    if (next === activeLocale) return;
    activeLocale = next;
    syncHeaderLocale();
    render();
  };
  if (typeof ctx?.state?.subscribe === 'function') {
    const stopHostLocaleSub = ctx.state.subscribe('state:host.locale@1', onLocaleState);
    if (typeof stopHostLocaleSub === 'function') disposers.push(stopHostLocaleSub);
    const stopZhLangSub = ctx.state.subscribe('state:zh-cn.lang@1', onLocaleState);
    if (typeof stopZhLangSub === 'function') disposers.push(stopZhLangSub);
  }
  // Observe sidebar.root and conversationRows fallback
  if (ctx?.anchors?.observe) {
    disposers.push(ctx.anchors.observe('sidebar.root', (el) => {
      if (disposed) return;
      if (el) {
        ensureMountedOnRoot(el);
      } else {
        const fb = findSidebarRootFallback();
        if (fb) ensureMountedOnRoot(fb);
        else if (sidebarRootEl) {
          if (hasMountedOnce) handleSidebarCollapsed();
          else handleAnchorLoss();
        }
      }
    }));

    disposers.push(ctx.anchors.observe('sidebar.conversationRows', () => {
      if (disposed || sidebarRootEl) return;
      const fb = findSidebarRootFallback();
      if (fb) ensureMountedOnRoot(fb);
    }));
  }

  const initialRoot = findSidebarRootFallback();
  if (initialRoot) {
    ensureMountedOnRoot(initialRoot);
  } else {
    anchorTimer = setTimeout(() => {
      anchorTimer = null;
      if (disposed || sidebarRootEl) return;
      const retryRoot = findSidebarRootFallback();
      if (retryRoot) {
        ensureMountedOnRoot(retryRoot);
      } else {
        handleAnchorLoss();
      }
    }, anchorTimeoutMs);
  }

  // Settings & bus subscriptions
  if (ctx?.settings?.onChange) {
    disposers.push(ctx.settings.onChange((nextVals) => {
      if (isPlainObject(nextVals)) {
        let autoExpandChanged = false;
        if (nextVals.viewMode === 'enhanced' || nextVals.viewMode === 'native') {
          settings.viewMode = nextVals.viewMode;
        }
        if (typeof nextVals.autoExpandActiveWorktree === 'boolean') {
          autoExpandChanged = settings.autoExpandActiveWorktree !== nextVals.autoExpandActiveWorktree;
          settings.autoExpandActiveWorktree = nextVals.autoExpandActiveWorktree;
          syncAutoExpandActiveWorktree();
        }
        if (typeof nextVals.showWorktreePathHint === 'boolean') {
          settings.showWorktreePathHint = nextVals.showWorktreePathHint;
        }
        if (typeof nextVals.autoSortByLatestReply === 'boolean') {
          settings.autoSortByLatestReply = nextVals.autoSortByLatestReply;
        }
        if (autoExpandChanged || settings.autoExpandActiveWorktree) {
          syncAutoExpandActiveWorktree({ force: autoExpandChanged && settings.autoExpandActiveWorktree });
        }
        if (typeof nextVals.worktreeBasePath === 'string') {
          settings.worktreeBasePath = nextVals.worktreeBasePath.trim();
        }
        applyVisibilityMode();
        if (healthStatus !== 'probing') {
          setHealth(healthStatus, healthReason);
        }
        render();
      }
    }));
  }

  // Refresh relative timestamps every 60s
  const timeTickTimer = setInterval(() => {
    if (!disposed && !isDragging && hostContainerEl && !hostContainerEl.hidden) {
      render();
    }
  }, 60_000);
  timeTickTimer.unref?.();
  disposers.push(() => clearInterval(timeTickTimer));

  if (ctx?.events?.on) {
    disposers.push(ctx.events.on('sidebar:view-mode-changed@1', (payload) => {
      if (payload?.viewMode === 'enhanced' || payload?.viewMode === 'native') {
        settings.viewMode = payload.viewMode;
        applyVisibilityMode();
        if (healthStatus !== 'probing') {
          setHealth(healthStatus, healthReason);
        }
        render();
      }
    }));
    disposers.push(ctx.events.on('sidebar:org-updated@1', () => {
      void refreshBootstrap();
    }));
    disposers.push(ctx.events.on('sidebar:worktree-updated@1', () => {
      void refreshBootstrap();
    }));
    disposers.push(ctx.events.on('sidebar:open-create-group@1', () => {
      openMenuKey = null;
      inlineDialog = { kind: 'new-group', currentName: '' };
      render();
    }));
  }

  // Coexist with agy-daddy-plugin-chat-nav Meta / ⌘1~⌘9 badges without intercepting keydown
  const onKeyDown = (e) => {
    if (!e || disposed) return;
    if (e.key === 'Escape' && (openMenuKey || inlineDialog)) {
      openMenuKey = null;
      inlineDialog = null;
      render();
      return;
    }
    if ((e.key === 'Meta' || (e.metaKey && !e.key)) && !e.shiftKey && !e.ctrlKey && !e.altKey) {
      if (!showShortcutBadges && settings.viewMode === 'enhanced' && healthStatus !== 'degraded') {
        showShortcutBadges = true;
        render();
      }
    }
  };
  const onKeyUp = (e) => {
    if (!e || disposed) return;
    if ((e.key === 'Meta' || !e.metaKey) && showShortcutBadges) {
      showShortcutBadges = false;
      render();
    }
  };
  const onBlur = () => {
    if (showShortcutBadges) {
      showShortcutBadges = false;
      render();
    }
  };

  if (doc?.addEventListener) {
    doc.addEventListener('keydown', onKeyDown, true);
    doc.addEventListener('keyup', onKeyUp, true);
    disposers.push(() => {
      doc.removeEventListener?.('keydown', onKeyDown, true);
      doc.removeEventListener?.('keyup', onKeyUp, true);
    });
  }
  if (win?.addEventListener) {
    const onResize = () => syncTopInset();
    win.addEventListener('blur', onBlur);
    win.addEventListener('resize', onResize);
    disposers.push(() => {
      win.removeEventListener?.('blur', onBlur);
      win.removeEventListener?.('resize', onResize);
    });
  }

  // Provide isolated-realm service API for diagnostics & deterministic tests
  if (ctx?.services?.provide) {
    disposers.push(ctx.services.provide('sidebar', {
      getSnapshot: () => ({
        viewMode: settings.viewMode,
        locale: activeLocale,
        healthStatus,
        healthReason,
        mounted: Boolean(hostContainerEl && sidebarRootEl),
        revision: orgState.revision,
        groups: orgState.groups,
        projects: orgState.projects,
        archivedProjects: orgState.archivedProjects,
        worktreeBasePath: settings.worktreeBasePath,
        sessions: orgState.sessions,
        draftSession: draftSession ? { ...draftSession } : null,
        lastCopiedProjectName,
        guidanceBanner,
        inlineDialog
      }),
      setViewMode,
      toggleViewMode,
      refresh: (opts) => refreshBootstrap(opts),
      startDrag: (desc) => startDrag(desc),
      dropOnTarget: (target) => handleDropTarget(target),
      startDraftSession: (opts) => startDraftSession(opts),
      commitDraftMessage: (text) => commitDraftSession(text),
      cancelDraftSession: () => cancelDraftSession(),
      clickSession: (cascadeId) => {
        const s = orgState.sessions.find((x) => x.cascadeId === cascadeId);
        return s ? activateSessionRow(s) : { ok: false, error: 'SESSION_NOT_FOUND' };
      }
    }));
  }

  activeInstance = {
    dispose() {
      if (disposed) return;
      disposed = true;
      unbindDraftComposerListeners();
      draftSession = null;
      if (anchorTimer) {
        clearTimeout(anchorTimer);
        anchorTimer = null;
      }
      if (bootstrapTimer) {
        clearTimeout(bootstrapTimer);
        bootstrapTimer = null;
      }
      if (rootChildObserver) {
        try { rootChildObserver.disconnect(); } catch {}
        rootChildObserver = null;
      }
      clearNativeHeaderMarker();
      clearHoverExpand();
      for (const fn of disposers.splice(0).reverse()) {
        try { if (typeof fn === 'function') fn(); } catch {}
      }
      if (sidebarRootEl) {
        try { sidebarRootEl.removeAttribute?.('data-agy-sidebar-mode'); } catch {}
      }
      if (hostContainerEl) {
        try { hostContainerEl.remove?.(); } catch {}
      }
      sidebarRootEl = null;
      hostContainerEl = null;
      shadowRoot = null;
      shellEl = null;
      headerEl = null;
      headerTitleEl = null;
      newGrpBtnEl = null;
      newProjBtnEl = null;
      refBtnEl = null;
      searchInputEl = null;
      contentEl = null;
      bodyElRef = null;
      dragSourceRowEl = null;
      activeDropRowEl = null;
      footerEl = null;
      settingsBtnEl = null;
      settingsBtnLabelEl = null;
      sidebarSettingsBtnEl = null;
    }
  };
}

function dispose() {
  if (activeInstance) {
    activeInstance.dispose();
    activeInstance = null;
  }
}

module.exports = {
  mount,
  dispose,
  sortWorktreesForView,
  reorderArray,
  normalizePathForCompare,
  formatRelativeTime,
  getLatestReplyMs
};
